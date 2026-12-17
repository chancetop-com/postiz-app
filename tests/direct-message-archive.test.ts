import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';

const at = 1700000000000;
const message = (page: string, id: string, person = '88', timestamp = at) => ({
  sender: { id: person },
  recipient: { id: page },
  timestamp,
  message: { mid: id, text: 'Customer ' + id },
});
const delivery = (id: string, ...messaging: unknown[]) => ({
  object: 'page',
  entry: [{ id, messaging }],
});

describe.runIf(!!dmDatabase)('Signed Page inbox', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    inbox = await startInbox();
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });
  it('verifies bytes before parsing, then serves a received message locally to its workspace', async () => {
    const shop = await inbox.workspace();
    const id = await shop.channel('3101');
    expect((await inbox.deliver('{', 'facebook', 'incorrect')).status).toBe(
      403
    );
    expect((await inbox.deliver('{')).status).toBe(400);
    const payload = delivery('3101', message('3101', 'm1'));
    expect((await inbox.deliver(payload, 'facebook', 'incorrect')).status).toBe(
      403
    );
    const list = () => shop.get('conversations?integrationId=' + id);
    expect((await list()).conversations).toEqual([]);
    expect((await inbox.deliver(payload)).status).toBe(200);
    const result = await list();
    expect(result).toMatchObject({
      version: '1',
      conversations: [
        {
          correspondentId: '88',
          unreadCount: 1,
          preview: 'Customer m1',
          lastActivityAt: '2023-11-14T22:13:20.000Z',
          version: '1',
        },
      ],
    });
    const detail = await shop.get(
      'conversations/' +
        result.conversations[0].id +
        '/messages?integrationId=' +
        id
    );
    expect(detail).toMatchObject({
      serverTime: expect.any(String),
      capabilities: { status: 'ready' },
      eligibility: { allowed: false },
      remainingQuota: null,
      messages: [
        {
          direction: 'inbound',
          type: 'text',
          version: '1',
          text: 'Customer m1',
          readAt: null,
          deliveredAt: null,
          attachments: [],
        },
      ],
    });
    expect(JSON.stringify([result, detail])).not.toContain('synthetic-token');
  });
  it('fans out valid siblings once per eligible workspace despite malformed items and competing retries', async () => {
    const one = await inbox.workspace(),
      two = await inbox.workspace();
    const a = await one.channel('102'),
      b = await two.channel('102'),
      other = await one.channel('103');
    const payload = {
      object: 'page',
      entry: [
        null,
        { id: '102', changes: 'malformed', messaging: {} },
        { id: { toString: 1 }, messaging: [message('102', 'invalid-entry')] },
        {
          id: '102',
          messaging: [
            null,
            message('102', 'm2'),
            message('103', 'wrong'),
            { ...message('102', 'invalid'), sender: { id: { toString: 1 } } },
            message('102', 'm3', '89'),
            {
              ...message('102', 'missing-mid'),
              message: { text: 'same words' },
            },
            {
              ...message('102', 'missing-mid', '88', at + 1),
              message: { text: 'same words' },
            },
          ],
        },
      ],
    };
    const responses = await Promise.all([
      inbox.deliver(payload),
      inbox.deliver(payload),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    for (const [shop, id] of [
      [one, a],
      [two, b],
    ] as const) {
      const result = await shop.get('conversations?integrationId=' + id);
      expect(result.version).toBe('4');
      expect(result.conversations).toMatchObject([
        { preview: 'same words', unreadCount: 3 },
        { preview: 'Customer m3', unreadCount: 1 },
      ]);
    }
    expect(
      (await one.get('conversations?integrationId=' + other)).conversations
    ).toEqual([]);
  });
  it('rolls back an interrupted item, commits its siblings before retry and restores only the missing item', async () => {
    const shop = await inbox.workspace(),
      other = await inbox.workspace();
    const a = await shop.channel('104'),
      b = await other.channel('104');
    const payload = delivery(
      '104',
      message('104', 'before'),
      message('104', 'interrupted'),
      message('104', 'after')
    );
    const list = () => shop.get('conversations?integrationId=' + a);
    const otherList = () => other.get('conversations?integrationId=' + b);
    // Fail the actual INSERT at the persistence boundary for one workspace only.
    await inbox.db
      .$executeRaw`CREATE FUNCTION dm_fault() RETURNS TRIGGER AS $$ BEGIN
    IF NEW."platformMessageId"='interrupted' AND NEW."integrationId"=TG_ARGV[0] THEN
      RAISE EXCEPTION 'transient storage failure';
    END IF;
    RETURN NEW;
  END; $$ LANGUAGE plpgsql`;
    await inbox.db.$executeRawUnsafe(
      `CREATE TRIGGER dm_interrupt BEFORE INSERT ON "DirectMessage" FOR EACH ROW EXECUTE FUNCTION dm_fault('${a}')`
    );
    try {
      expect((await inbox.deliver(payload)).status).toBe(500);
      expect(await list()).toMatchObject({
        version: '2',
        conversations: [{ unreadCount: 2 }],
      });
      expect(await otherList()).toMatchObject({
        version: '3',
        conversations: [{ unreadCount: 3 }],
      });
    } finally {
      await inbox.db.$executeRaw`DROP TRIGGER dm_interrupt ON "DirectMessage"`;
      await inbox.db.$executeRaw`DROP FUNCTION dm_fault()`;
    }
    expect((await inbox.deliver(payload)).status).toBe(200);
    for (const result of [await list(), await otherList()])
      expect(result).toMatchObject({
        version: '3',
        conversations: [{ unreadCount: 3 }],
      });
  });
  it('binds a placeholder in place under concurrent delivery, retaining newer identity, activity and action across older imports', async () => {
    const shop = await inbox.workspace();
    const integrationId = await shop.channel('105');
    const scope = await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: { syncSeq: BigInt('9007199254740992') },
    });
    const list = () => shop.get('conversations?integrationId=' + integrationId);
    const payload = delivery('105', message('105', 'latest'));
    expect((await inbox.deliver(payload)).status).toBe(200);
    const [first] = (await list()).conversations;
    expect(first.version).toBe('9007199254740993');
    // Replay the normalized platform observation used by a recovery worker.
    const event = {
      accountId: '105',
      correspondentId: '88',
      platformMessageId: 'latest',
      platformConversationId: 'thread-1',
      text: 'Customer latest',
      direction: 'inbound' as const,
      type: 'text' as const,
      occurredAt: new Date(at),
      name: 'New name',
    };
    await Promise.all([
      inbox.deliver(payload),
      inbox.archive.archive(scope, event),
      inbox.archive.archive(scope, event),
    ]);
    await inbox.archive.archive(scope, {
      ...event,
      occurredAt: new Date(at - 1000),
      text: 'old',
      name: 'Old name',
      platformMessageId: 'early',
    });
    expect((await list()).conversations).toMatchObject([
      {
        id: first.id,
        preview: 'Customer latest',
        unreadCount: 2,
        name: 'New name',
      },
    ]);
    const history = await shop.get(
      'conversations/' + first.id + '/messages?integrationId=' + integrationId
    );
    expect(history.conversation).toMatchObject({
      firstInboundAt: '2023-11-14T22:13:19.000Z',
      latestActionAt: '2023-11-14T22:13:20.000Z',
    });
    expect(history.messages.map((m: any) => m.text)).toEqual([
      'old',
      'Customer latest',
    ]);
    await inbox.archive.archive(scope, {
      ...event,
      platformConversationId: 'thread-2',
      platformMessageId: 'distinct',
      text: 'Different thread',
      occurredAt: new Date(at + 1),
    });
    expect((await list()).conversations).toMatchObject([
      { preview: 'Different thread', unreadCount: 1 },
      { id: first.id, unreadCount: 2 },
    ]);
  });
  it('previews media-only messages and applies late captions only to the latest one', async () => {
    const shop = await inbox.workspace();
    const integrationId = await shop.channel('1059');
    const scope = await inbox.db.directMessageCapability.findUniqueOrThrow({
      where: { integrationId },
    });
    const list = () => shop.get('conversations?integrationId=' + integrationId);
    const first = {
      accountId: '1059',
      correspondentId: '88',
      platformMessageId: 'a',
      direction: 'inbound' as const,
      type: 'image' as const,
      occurredAt: new Date(at),
    };
    await inbox.archive.archive(scope, first);
    const baseline = await list();
    expect(baseline.conversations).toMatchObject([
      { previewType: 'image', unreadCount: 1 },
    ]);
    const second = {
      ...first,
      platformMessageId: 'b',
      type: 'audio' as const,
      occurredAt: new Date(at + 1),
    };
    await inbox.archive.archive(scope, second);
    await inbox.archive.archive(scope, { ...first, text: 'Older caption' });
    const changes = await shop.get(
      'conversations/changes?integrationId=' +
        integrationId +
        '&sinceVersion=' +
        baseline.version
    );
    expect(changes.conversations).toMatchObject([
      { previewType: 'audio', preview: null, unreadCount: 2 },
    ]);
    await inbox.archive.archive(scope, { ...second, text: 'Latest caption' });
    expect((await list()).conversations).toMatchObject([
      { preview: 'Latest caption', unreadCount: 2 },
    ]);
  });

  it('merges a resolved placeholder into its existing conversation, carrying the furthest read point and all label memberships', async () => {
    const shop = await inbox.workspace();
    const integrationId = await shop.channel('106');
    const scope = await inbox.db.directMessageCapability.findUniqueOrThrow({
      where: { integrationId },
    });
    const list = () => shop.get('conversations?integrationId=' + integrationId);
    const event = {
      accountId: '106',
      correspondentId: '88',
      platformMessageId: 'first',
      platformConversationId: 'thread-1',
      text: 'First',
      direction: 'inbound' as const,
      type: 'text' as const,
      occurredAt: new Date(at),
      name: 'Sam',
    };
    await inbox.archive.archive(scope, event);
    await inbox.deliver(
      delivery(
        '106',
        message('106', 'second', '88', at + 1000),
        message('106', 'third', '88', at + 2000)
      )
    );
    const [pending, bound] = (await list()).conversations;
    const history = (id: string) =>
      shop.get(
        'conversations/' + id + '/messages?integrationId=' + integrationId
      );
    const [second] = (await history(pending.id)).messages;
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const platform = vi.fn();
    vi.stubGlobal('fetch', platform);
    try {
      const result = await shop.http(
        '/direct-messages/conversations/' +
          pending.id +
          '/read?integrationId=' +
          integrationId,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messageId: second.id }),
        }
      );
      expect(result.status).toBe(204);
      expect(platform).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    }
    const organizationId = shop.organization.id;
    for (const name of ['New', 'Shared', 'History']) {
      const label = await inbox.db.directMessageLabel.create({
        data: { organizationId, name },
      });
      for (const conversation of name === 'Shared'
        ? [pending, bound]
        : name === 'New'
        ? [pending]
        : [bound]) {
        await inbox.db.directConversationLabel.create({
          data: {
            organizationId,
            labelId: label.id,
            conversationId: conversation.id,
          },
        });
      }
    }
    const resolve = () =>
      inbox.archive.archive(scope, {
        ...event,
        name: undefined,
        platformMessageId: 'second',
        occurredAt: new Date(at + 1000),
      });
    await Promise.all([resolve(), resolve()]);
    expect((await list()).conversations).toMatchObject([
      { id: bound.id, preview: 'Customer third', name: 'Sam', unreadCount: 1 },
    ]);
    const archive = await history(bound.id);
    expect(archive.messages.map((m: any) => m.text)).toEqual([
      'First',
      'Customer second',
      'Customer third',
    ]);
    expect(
      archive.conversation.labels.map((tag: any) => tag.name).sort()
    ).toEqual(['History', 'New', 'Shared']);
    expect(archive.conversation.readThroughId).toBe(second.id);
    await expect(history(pending.id)).rejects.toThrow('404');
  });
  it('pages equal-time rows and 21 local messages exclusively, rejecting foreign channels, conversations and cursors', async () => {
    const shop = await inbox.workspace(),
      other = await inbox.workspace();
    const a = await shop.channel('107'),
      b = await shop.channel('108'),
      foreign = await other.channel('107');
    const history = Array.from({ length: 21 }, (_, i) =>
      message('107', 'history' + i, '88', at + 1)
    );
    const more = Array.from({ length: 50 }, (_, i) =>
      message('107', 'conversation' + i, String(1000 + i))
    );
    expect(
      (await inbox.deliver(delivery('107', ...history, ...more))).status
    ).toBe(200);
    const path = 'conversations?integrationId=' + a;
    const first = await shop.get(path);
    expect(first.conversations).toHaveLength(50);
    const [top, second] = first.conversations;
    expect(top.unreadCount).toBe(21);
    const boundary = first.conversations[49];
    await inbox.deliver(
      delivery(
        '107',
        message('107', 'boundary moved', boundary.correspondentId, at + 5)
      )
    );
    const last = await shop.get(path + '&cursor=' + first.cursor);
    expect(last.conversations).toHaveLength(1);
    expect(last.cursor).toBeNull();
    expect(last.conversations[0].id < boundary.id).toBe(true);
    const messages = (id: string, channel = a) =>
      'conversations/' + id + '/messages?integrationId=' + channel;
    const recent = await shop.get(messages(top.id));
    expect(recent.messages).toHaveLength(20);
    const old = await shop.get(messages(top.id) + '&before=' + recent.before);
    expect(old.messages).toHaveLength(1);
    expect(old.hasOlder).toBe(false);
    const resume = await shop.get(messages(top.id) + '&after=' + old.after);
    expect(resume.messages).toEqual(recent.messages);
    const ids = [old.messages[0], ...recent.messages].map((m: any) => m.id);
    expect(ids).toEqual([...new Set(ids)].sort());
    for (const bad of [
      'conversations?integrationId=' + foreign,
      messages(top.id, b),
      messages(top.id, foreign),
      'conversations?integrationId=' + b + '&cursor=' + first.cursor,
      path + '&cursor=' + first.cursor + 'x',
      path + '&cursor=' + first.cursor + '&keyword=other',
      messages(second.id) + '&before=' + recent.before,
      messages(top.id) + '&before=' + recent.before + '&after=' + old.after,
    ])
      await expect(shop.get(bad)).rejects.toThrow('404');
    await expect(other.get(messages(top.id, foreign))).rejects.toThrow('404');
    await expect(
      other.get(
        'conversations?integrationId=' + foreign + '&cursor=' + first.cursor
      )
    ).rejects.toThrow('404');
    await inbox.db.integration.update({
      where: { id: a },
      data: { disabled: true },
    });
    await expect(shop.get(messages(top.id))).rejects.toThrow('404');
    await expect(shop.get(path)).rejects.toThrow('404');
  }, 30000);
  it('records only authenticated inbound and outbound text under an eligible binding, without echo unread or a forged recipient', async () => {
    const shop = await inbox.workspace(),
      other = await inbox.workspace();
    const a = await shop.channel('109'),
      b = await other.channel('109');
    const list = () => shop.get('conversations?integrationId=' + a);
    const revoke = async (status: 'missing_consent' | 'ready') =>
      inbox.db.directMessageCapability.update({
        where: { integrationId: b },
        data: { status },
      });
    await revoke('missing_consent');
    const echo = {
      sender: { id: '109' },
      recipient: { id: '88' },
      timestamp: at + 100,
      message: { mid: 'reply', text: 'On its way', is_echo: true },
    };
    const payload = delivery('109', message('109', 'new'), echo, {
      ...echo,
      sender: { id: '110' },
      message: { ...echo.message, mid: 'foreign' },
    });
    expect((await inbox.deliver(payload)).status).toBe(200);
    expect((await inbox.deliver(payload)).status).toBe(200);
    const result = await list();
    expect(result.conversations).toMatchObject([
      {
        correspondentId: '88',
        preview: 'On its way',
        unreadCount: 1,
        latestActionAt: '2023-11-14T22:13:20.000Z',
      },
    ]);
    const history = await shop.get(
      'conversations/' +
        result.conversations[0].id +
        '/messages?integrationId=' +
        a
    );
    expect(history.messages).toMatchObject([
      { direction: 'inbound' },
      { direction: 'outbound', text: 'On its way', origin: null },
    ]);
    await expect(other.get('conversations?integrationId=' + b)).rejects.toThrow(
      '404'
    );
    await revoke('ready');
    expect(
      (await other.get('conversations?integrationId=' + b)).conversations
    ).toEqual([]);
  });
});
