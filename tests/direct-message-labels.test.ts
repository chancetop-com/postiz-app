import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import {
  dmDatabase,
  events,
  InboxHarness,
  startInbox,
} from './direct-message-harness';

const delivery = (id: string, count: number) => ({
  object: 'page',
  entry: [
    {
      id,
      messaging: Array.from({ length: count }, (_, i) => ({
        sender: { id: String(4000 + i) },
        recipient: { id },
        timestamp: 1700000000000 + i,
        message: { mid: id + '-' + i, text: 'Newest ' + i },
      })),
    },
  ],
});

type Shop = Awaited<ReturnType<InboxHarness['workspace']>>;
function channel(shop: Shop, integrationId: string) {
  const query = '?integrationId=' + integrationId;
  const list = (filter = '') => shop.get('conversations' + query + filter);
  const write = (method: string, path: string, name?: string) =>
    shop.http('/direct-messages/' + path + query, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: name === undefined ? undefined : JSON.stringify({ name }),
    });
  const create = async (name: string) => {
    const response = await write('POST', 'labels', name);
    expect(response.status).toBe(201);
    return response.json();
  };
  return { query, list, write, create };
}

describe.runIf(!!dmDatabase)('Finding conversations and sharing labels', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    inbox = await startInbox();
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  it('searches past the first page and latest preview, matching literal text, name and username within one channel', async () => {
    const shop = await inbox.workspace();
    const integrationId = await shop.channel('11101');
    const sibling = await shop.channel('11102');
    for (const id of [integrationId, sibling]) {
      const scope = await inbox.db.directMessageCapability.findUniqueOrThrow({
        where: { integrationId: id },
      });
      await inbox.archive.archive(scope, {
        accountId: scope.internalId,
        correspondentId: '4000',
        platformMessageId: 'older',
        direction: 'inbound',
        type: 'text',
        occurredAt: new Date(1600000000000),
        name: 'Chloe Davis',
        username: 'ski_shop',
        text: 'Apply 25% discount',
      });
    }
    expect((await inbox.deliver(delivery('11101', 51))).status).toBe(200);
    const base = 'conversations?integrationId=' + integrationId;
    const first = await shop.get(base);
    expect(first.conversations).toHaveLength(50);
    const last = await shop.get(base + '&cursor=' + first.cursor);
    expect(last.conversations).toMatchObject([{ preview: 'Newest 0' }]);
    for (const term of ['DAVIS', 'Ski_', 'DISCOUNT', '%', '_']) {
      const result = await shop.get(
        base + '&keyword=' + encodeURIComponent(term)
      );
      expect(result.conversations.map((row) => row.id)).toEqual([
        last.conversations[0].id,
      ]);
    }
    await expect(
      shop.get(base + '&keyword=old&cursor=' + first.cursor)
    ).rejects.toThrow('404');
  }, 30000);

  it('shares one trimmed definition across channels and serializes competing creates and renames per workspace', async () => {
    const shop = await inbox.workspace(),
      other = await inbox.workspace();
    const a = channel(shop, await shop.channel('11103'));
    const b = channel(shop, await shop.channel('11104'));
    const foreign = channel(other, await other.channel('11103'));
    const race = await Promise.all([
      a.write('POST', 'labels', ' Returns '),
      b.write('POST', 'labels', 'Returns'),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    const label = await race.find((r) => r.ok)!.json();
    expect(label).toEqual({ id: expect.any(String), name: 'Returns' });
    expect((await b.list()).labels).toEqual([label]);
    const local = await foreign.create('Returns');
    expect(local.id).not.toBe(label.id);
    const second = await b.create('Orders');
    const edits = await Promise.all([
      a.write('PATCH', 'labels/' + second.id, 'VIP'),
      b.write('PATCH', 'labels/' + label.id, 'VIP'),
    ]);
    expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      (await a.list()).labels
        .map((item) => item.name)
        .filter((name) => name === 'VIP')
    ).toEqual(['VIP']);
    expect((await a.write('POST', 'labels', '  ')).status).toBe(400);
    expect(
      (await a.write('PATCH', 'labels/' + local.id, 'Elsewhere')).status
    ).toBe(404);
    expect((await foreign.list()).labels).toEqual([local]);
  });

  it('adds one scoped link, removes it without deleting its label, and combines all filters for the same conversation', async () => {
    const shop = await inbox.workspace(),
      foreign = await inbox.workspace();
    const id = await shop.channel('11105');
    const a = channel(shop, id);
    const b = channel(shop, await shop.channel('11106'));
    const outside = await foreign.channel('11105');
    const label = await a.create('Orders');
    const other = await channel(foreign, outside).create('Orders');
    expect((await inbox.deliver(delivery('11105', 4))).status).toBe(200);
    const [match, read, spam, absent] = (await a.list()).conversations;
    await inbox.db.directConversation.updateMany({
      where: { integrationId: id },
      data: { folder: 'requests' },
    });
    await inbox.db.directConversation.update({
      where: { id: read.id },
      data: { unreadCount: 0 },
    });
    await inbox.db.directConversation.update({
      where: { id: spam.id },
      data: { folder: 'spam' },
    });
    const link = (conversationId: string, tag = label.id) =>
      'conversations/' + conversationId + '/labels/' + tag;
    const links = await Promise.all(
      [match, read, spam, match].map((row) => a.write('PUT', link(row.id)))
    );
    expect(links.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const filter =
      '&keyword=new&unreadOnly=true&folder=requests&tag=' + label.id;
    const filtered = await a.list(filter);
    expect(filtered.conversations).toMatchObject([
      { id: match.id, labels: [label], folder: 'requests' },
    ]);
    expect((await a.list('&folder=spam')).conversations).toMatchObject([
      { id: spam.id },
    ]);
    expect((await a.list('&folder=inbox')).conversations).toEqual([]);
    expect((await a.list('&folder=all')).conversations).toHaveLength(4);
    await expect(a.list('&folder=trash')).rejects.toThrow('404');
    await expect(a.list('&tag=' + other.id)).rejects.toThrow('404');
    expect((await a.write('PUT', link(absent.id, other.id))).status).toBe(404);
    expect((await b.write('PUT', link(absent.id))).status).toBe(404);
    expect(
      (await channel(shop, outside).write('PUT', link(absent.id))).status
    ).toBe(404);
    const history = () =>
      shop.get('conversations/' + match.id + '/messages' + a.query);
    expect((await history()).conversation.labels).toEqual([label]);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    try {
      expect((await a.write('DELETE', link(match.id))).status).toBe(403);
      expect((await a.write('PATCH', 'labels/' + label.id, 'New')).status).toBe(
        403
      );
      expect((await history()).conversation.labels).toEqual([label]);
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    }
    expect((await a.write('DELETE', link(match.id))).status).toBe(200);
    expect(await a.list(filter)).toMatchObject({
      labels: [label],
      conversations: [],
    });
    const delta = await shop.get(
      'conversations/changes' +
        a.query +
        filter +
        '&checkpoint=' +
        filtered.checkpoint +
        '&sinceVersion=' +
        filtered.version
    );
    expect(delta).toMatchObject({ conversations: [], removedIds: [match.id] });
    const detail = await shop.get(
      'conversations/changes' +
        a.query +
        '&conversationId=' +
        match.id +
        '&sinceVersion=' +
        filtered.version
    );
    expect(detail.conversation).toMatchObject({ id: match.id, labels: [] });
  });

  it('notifies another channel after commit and versions all affected rows through a deep-page rename and deletion', async () => {
    const shop = await inbox.workspace();
    const id = await shop.channel('11107');
    const a = channel(shop, id);
    const b = channel(shop, await shop.channel('11108'));
    const label = await b.create('Returns');
    expect((await inbox.deliver(delivery('11107', 51))).status).toBe(200);
    const first = await a.list();
    const deep = await a.list('&cursor=' + first.cursor);
    const all = [...first.conversations, ...deep.conversations];
    await inbox.db.directConversationLabel.createMany({
      data: all.map(({ id }) => ({
        organizationId: shop.organization.id,
        conversationId: id,
        labelId: label.id,
      })),
    });
    const filter = '&tag=' + label.id;
    const baseline = await a.list(filter);
    const writer = await startInbox();
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const abort = new AbortController();
    try {
      const next = events(
        await shop.http('/direct-messages/events' + a.query, {
          signal: abort.signal,
        })
      );
      expect((await next())?.event).toBe('ready');
      const edit = async (method: string) => {
        const response = await fetch(
          writer.base + '/direct-messages/labels/' + label.id + b.query,
          {
            method,
            headers: { ...shop.headers, 'Content-Type': 'application/json' },
            body:
              method === 'PATCH'
                ? JSON.stringify({ name: 'Priority' })
                : undefined,
          }
        );
        expect(response.status).toBe(200);
      };
      await edit('PATCH');
      const changes = (
        since: { version: string; checkpoint: string },
        cursor = ''
      ) =>
        shop.get(
          'conversations/changes' +
            a.query +
            filter +
            '&sinceVersion=' +
            since.version +
            '&checkpoint=' +
            since.checkpoint +
            (cursor ? '&cursor=' + cursor : '')
        );
      const page1 = await changes(baseline);
      expect(page1.conversations).toHaveLength(50);
      expect(await next()).toEqual({
        event: 'change',
        id: page1.version,
        data: { version: page1.version },
      });
      const page2 = await changes(baseline, page1.cursor);
      expect(page2.cursor).toBeNull();
      const updated = [...page1.conversations, ...page2.conversations];
      expect(updated.map((r) => r.id).sort()).toEqual(
        all.map((r) => r.id).sort()
      );
      const renamed = { id: label.id, name: 'Priority' };
      for (const row of updated) expect(row.labels).toEqual([renamed]);
      expect(page2.labels).toEqual([renamed]);
      await edit('DELETE');
      const removed = await changes(page2);
      expect(removed.removedIds).toHaveLength(50);
      expect(await next()).toEqual({
        event: 'change',
        id: removed.version,
        data: { version: removed.version },
      });
      const last = await changes(page2, removed.cursor);
      expect([...removed.removedIds, ...last.removedIds].sort()).toEqual(
        all.map((r) => r.id).sort()
      );
      expect(last.labels).toEqual([]);
      expect((await a.list()).conversations[0].labels).toEqual([]);
      await expect(a.list(filter)).rejects.toThrow('404');
      await expect(
        shop.get('conversations/changes' + a.query + filter + '&sinceVersion=0')
      ).rejects.toThrow('404');
    } finally {
      abort.abort();
      await writer.close();
    }
  }, 30000);

  it('creates and assigns in one edit, declining stale drawer submissions after a generation change without leaving a definition', async () => {
    const shop = await inbox.workspace();
    const integrationId = await shop.channel('11109');
    const { list, query } = channel(shop, integrationId);
    await inbox.deliver(delivery('11109', 1));
    const before = await list();
    const [row] = before.conversations;
    const create = (name: string) =>
      shop.http('/direct-messages/labels' + query, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, conversationId: row.id }),
      });
    const label = await (await create('Orders')).json();
    const after = await list();
    expect(after.conversations).toMatchObject([
      { id: row.id, labels: [label], version: after.version },
    ]);
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: { archiveGeneration: 'rebound' },
    });
    expect((await create('Unexpected')).status).toBe(404);
    expect(await list()).toMatchObject({ conversations: [], labels: [label] });
  });
});
