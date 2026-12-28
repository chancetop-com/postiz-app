import { createHmac, randomUUID } from 'node:crypto';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { TemporalService } from 'nestjs-temporal-core';
import { DirectMessageSyncActivity } from '@gitroom/orchestrator/activities/direct-message-sync.activity';
import { DirectMessageSyncService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/sync.service';
import type { RecoveryJob } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/recovery.job';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';

describe.runIf(!!dmDatabase)('TikTok Business recovery', () => {
  let server: InboxHarness;
  let shop: Awaited<ReturnType<InboxHarness['workspace']>>;
  let account: string;
  let id: string;
  let provider: (query: URLSearchParams) => unknown;
  const requests: Request[] = [];
  const jobs: RecoveryJob[] = [];
  let rejectDispatch = false;
  const captures: unknown[] = [];
  const review = {
    read: 'message.list.read',
    accountType: 'user.account.type',
  };
  const at = Date.now() - 10000;
  const thread = 'abc+02==';
  const history = (row: string, before?: string) =>
    shop.get(
      'conversations/' +
        row +
        '/messages?integrationId=' +
        id +
        (before ? '&before=' + encodeURIComponent(before) : '')
    );
  const list = () => shop.get('conversations?integrationId=' + id);
  const recover = (mode = 'entry') =>
    shop.http(
      '/direct-messages/recovery?integrationId=' + id + '&mode=' + mode,
      { method: 'POST' }
    );
  const run = (worker = server) =>
    worker.app.get(DirectMessageSyncActivity).syncDirectMessages(jobs.at(-1)!);
  const page = (conversation_id?: string, update_time = at) => ({
    conversations: conversation_id ? [{ conversation_id, update_time }] : [],
    has_more: false,
  });
  function message(
    message_id: string,
    timestamp = at,
    conversation_id = thread
  ) {
    return {
      message_id,
      conversation_id,
      timestamp,
      message_type: 'TEXT',
      text: { body: 'Order ' + message_id },
      from_user: { id: 'buyer', role: 'PERSONAL_ACCOUNT' },
      to_user: { id: account, role: 'BUSINESS_ACCOUNT' },
      sender: 'shopper',
      recipient: 'shop',
    };
  }

  const start = () =>
    startInbox({
      providers: [
        DirectMessageSyncActivity,
        DirectMessageSyncService,
        EncryptionService,
        {
          provide: TemporalService,
          useValue: {
            client: {
              getRawClient: () => ({
                workflow: {
                  start: async (
                    workflow: string,
                    { args }: { args: RecoveryJob[] }
                  ) => {
                    if (workflow === 'directMessageMediaWorkflow') {
                      captures.push(args[0]);
                      return;
                    }
                    if (rejectDispatch) throw Error('Temporal unavailable');
                    jobs.push(args[0]);
                  },
                },
              }),
            },
          },
        },
      ],
    });
  beforeAll(async () => {
    server = await start();
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'app');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
  });
  beforeEach(async () => {
    jobs.length = 0;
    captures.length = 0;
    requests.length = 0;
    shop = await server.workspace();
    account = 'open+' + randomUUID();
    id = await shop.channel(account, 'tiktok-business');
    await server.db.directMessageCapability.update({
      where: { integrationId: id },
      data: {
        tiktokEligible: true,
        tiktokAppId: 'app',
        grants: Object.values(review),
      },
    });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      requests.push(new Request(url, init));
      const data = await provider(new URL(url).searchParams);
      return data instanceof Response ? data : Response.json({ code: 0, data });
    });
  });
  afterAll(async () => {
    await server.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('imports both TikTok conversation types as one inbox through the reviewed read grant', async () => {
    provider = (q) =>
      q.has('conversation_type')
        ? page(q.get('conversation_type') === 'SINGLE' ? thread : undefined)
        : { messages: [message('one')] };
    expect(await (await recover()).json()).toEqual({ queued: true });
    expect(await run()).toMatchObject({
      outcome: 'completed',
      scanned: 1,
      details: 1,
    });
    const inbox = await list();
    expect(inbox.sync).toMatchObject([
      { folder: 'inbox', status: 'completed', scanned: 1 },
    ]);
    expect(inbox.conversations).toMatchObject([
      {
        correspondentId: 'buyer',
        username: 'shopper',
        unreadCount: 1,
        preview: 'Order one',
        cycleAnchor: new Date(at).toISOString(),
      },
    ]);
    expect(requests.map((req) => req.method)).toEqual(['GET', 'GET', 'GET']);
    for (const req of requests) {
      const url = new URL(req.url);
      expect(url.origin).toBe('https://business-api.tiktok.com');
      expect(url.searchParams.get('business_id')).toBe(account);
      expect(req.headers.get('Access-Token')).toBe('synthetic-token');
      expect(req.redirect).toBe('error');
    }
    const path = '/open_api/v1.3/business/message/';
    const urls = requests.map((req) => new URL(req.url));
    expect(
      urls
        .filter((url) => url.pathname === path + 'conversation/list/')
        .map((url) => url.searchParams.get('conversation_type'))
        .sort()
    ).toEqual(['SINGLE', 'STRANGER']);
    expect(
      urls
        .find((url) => url.pathname === path + 'content/list/')
        ?.searchParams.get('conversation_id')
    ).toBe(thread);
    expect(JSON.stringify(jobs)).not.toContain('synthetic-token');
  });

  it('resumes each real provider cursor after partial failure and skips unchanged recent details', async () => {
    let interrupt = true;
    const pages: string[] = [];
    const contents: string[] = [];
    const times: number[] = [];
    provider = (q) => {
      times.push(performance.now());
      if (q.has('conversation_id')) {
        const key = q.get('conversation_id')!;
        contents.push(key);
        return { messages: [message(key, at, key)] };
      }
      const type = q.get('conversation_type');
      const cursor = q.get('cursor');
      pages.push(type + '/' + cursor);
      if (type === 'STRANGER') return page();
      if (!cursor) return { ...page(thread), has_more: true, cursor: 314 };
      if (interrupt)
        return Response.json({ code: 50000, message: 'private-response' });
      return { ...page('restored'), cursor: 777 };
    };
    await recover();
    expect((await run()).outcome).toBe('failed');
    const partial = await list();
    expect(partial.sync).toMatchObject([
      {
        status: 'failed',
        scanned: 1,
        error: 'unavailable',
        completedThrough: null,
      },
    ]);
    expect(JSON.stringify(partial)).not.toContain('private-response');
    expect((await history(partial.conversations[0].id)).messages).toMatchObject(
      [{ text: 'Order ' + thread }]
    );
    const second = await start();
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    try {
      interrupt = false;
      expect(await (await recover('retry')).json()).toEqual({ queued: true });
      expect((await run(second)).outcome).toBe('completed');
      expect(pages).toEqual([
        'SINGLE/null',
        'STRANGER/null',
        'SINGLE/314',
        'SINGLE/314',
      ]);
      const complete = await list();
      expect(complete.sync).toMatchObject([
        {
          status: 'completed',
          scanned: 2,
          completedThrough: expect.any(String),
        },
      ]);
      expect(BigInt(complete.sync[0].version)).toBeGreaterThan(
        BigInt(partial.sync[0].version)
      );
      expect(complete.conversations).toHaveLength(2);
      // A delayed copy of the successful retry must not start another scan.
      expect((await run(second)).outcome).toBe('skipped');
      const fresh = await second.app
        .get(DirectMessageSyncActivity)
        .syncDirectMessages({ ...jobs[0], correlationId: randomUUID() });
      expect(fresh).toMatchObject({ outcome: 'completed', details: 0 });
      expect(contents).toEqual([thread, 'restored']);
      expect(times[1] - times[0]).toBeGreaterThanOrEqual(90);
      expect(times[2] - times[1]).toBeGreaterThanOrEqual(90);
    } finally {
      vi.useRealTimers();
      await second.close();
    }
  });

  it('caps the shared comparison at 100 recent conversations across pages and excludes expired summaries', async () => {
    const entries = Array.from({ length: 101 }, (_, index) => ({
      conversation_id: String(index + 1),
      update_time: at,
    }));
    const binding = await server.db.directMessageCapability.findUniqueOrThrow({
      where: { integrationId: id },
    });
    await server.db.directConversation.createMany({
      data: entries.map((row) => ({
        integrationId: id,
        organizationId: shop.organization.id,
        archiveGeneration: binding.archiveGeneration,
        accountId: account,
        platform: 'tiktok-business',
        correspondentId: row.conversation_id,
        platformConversationId: row.conversation_id,
        lastMessageId: randomUUID(),
        lastActivityAt: new Date(at),
        recoveredThrough: new Date(at),
        syncSeq: 0n,
      })),
    });
    const limits: string[] = [];
    provider = (q) => {
      if (q.has('conversation_id')) throw Error('Unexpected detail');
      limits.push(q.get('limit')!);
      if (q.get('conversation_type') === 'STRANGER')
        return { conversations: entries.slice(49, 99) };
      if (q.has('cursor'))
        return {
          conversations: entries.slice(99),
          has_more: true,
          cursor: 800,
        };
      return {
        conversations: [
          ...entries.slice(0, 49),
          { conversation_id: 'expired', update_time: at - 91 * 86400000 },
        ],
        has_more: true,
        cursor: 700,
      };
    };
    await recover();
    expect(await run()).toMatchObject({
      outcome: 'completed',
      scanned: 100,
      details: 0,
    });
    expect(limits).toEqual(['50', '50', '1']);
    expect((await list()).sync).toMatchObject([
      { status: 'completed', scanned: 100 },
    ]);
  });

  async function deliver(key: string, timestamp: number) {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'tt-secret');
    const body = JSON.stringify({
      client_key: 'app',
      event: 'im_receive_msg',
      user_openid: account,
      content: JSON.stringify({
        type: 'text',
        message_id: key,
        conversation_id: thread,
        timestamp,
        text: { body: 'Order ' + key },
        from_user: { id: 'buyer', role: 'personal_account' },
        to_user: { id: account, role: 'business_account' },
        from: 'updated',
        is_mutual_follow: true,
      }),
    });
    const t = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', 'tt-secret')
      .update(t + '.' + body)
      .digest('hex');
    const response = await shop.http('/public/webhooks/tiktok-business', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'tiktok-signature': 't=' + t + ',s=' + signature,
      },
      body,
    });
    expect(response.ok).toBe(true);
  }
  it('merges the latest twenty with signed deliveries, retaining cycle, reads and local message 21 after omission', async () => {
    await deliver('old', at - 91 * 86400000);
    await deliver('20', at);
    const [row] = (await list()).conversations;
    const messageId = (await history(row.id)).messages[1].id;
    expect(
      (
        await shop.http(
          '/direct-messages/conversations/' +
            row.id +
            '/read?integrationId=' +
            id,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messageId }),
          }
        )
      ).ok
    ).toBe(true);
    // Existing successful replies belong to this inbound cycle.
    await server.db.directConversation.update({
      where: { id: row.id },
      data: { activeSends: 4 },
    });
    const detail = 'detail&conversationId=' + row.id;
    expect(await (await recover(detail)).json()).toMatchObject({
      queued: true,
      historyRequestedAt: expect.any(Number),
    });
    provider = async (q) => {
      if (q.get('conversation_id') !== thread)
        throw Error('Unexpected conversation');
      await deliver('20', at);
      return {
        messages: Array.from({ length: 21 }, (_, i) => ({
          ...message(String(i), at - 20 + i),
          is_mutual_follow: false,
        })),
      };
    };
    expect((await run()).outcome).toBe('completed');
    expect(await (await recover(detail)).json()).toEqual({ queued: false });
    vi.setSystemTime(at + 95 * 86400000);
    try {
      provider = () => page();
      await recover();
      expect(await run()).toMatchObject({ outcome: 'completed', details: 0 });
      expect((await list()).conversations).toMatchObject([
        {
          id: row.id,
          readThroughId: messageId,
          unreadCount: 0,
          preview: 'Order 20',
          username: 'updated',
          mutualFollow: true,
          cycleAnchor: new Date(at).toISOString(),
          activeSends: 4,
          inactiveSends: 0,
        },
      ]);
      const stored = await history(row.id);
      expect(stored.messages).toHaveLength(20);
      expect(stored.messages[0].text).toBe('Order 1');
      expect((await history(row.id, stored.before)).messages).toMatchObject([
        { text: 'Order old' },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('queues recovered image and video IDs once and never treats private shares as downloadable media', async () => {
    provider = (q) =>
      q.has('conversation_type')
        ? page(q.get('conversation_type') === 'SINGLE' ? thread : undefined)
        : {
            messages: [
              {
                ...message('photo', at - 2),
                message_type: 'IMAGE',
                image: { media_id: 'private-image' },
              },
              {
                ...message('clip', at - 1),
                message_type: 'VIDEO',
                video: { media_id: 'private-video' },
              },
              {
                ...message('post', at),
                message_type: 'SHARE_POST',
                share_post: { is_private: true },
                // Only message_type discriminates content/list items.
                type: 'image',
                image: { media_id: 'private-preview' },
              },
            ],
          };
    await recover();
    expect((await run()).outcome).toBe('completed');
    const [row] = (await list()).conversations;
    const { messages } = await history(row.id);
    expect(messages).toMatchObject([
      { type: 'image', attachments: [{ kind: 'image', state: 'pending' }] },
      { type: 'video', attachments: [{ kind: 'video', state: 'pending' }] },
      {
        type: 'sharedPost',
        display: { cards: [{ unavailable: true }] },
        attachments: [],
      },
    ]);
    expect(captures).toEqual([
      { attachmentId: messages[0].attachments[0].id },
      { attachmentId: messages[1].attachments[0].id },
    ]);
    expect(JSON.stringify(messages)).not.toContain('private-');
  });

  it('recovers named participants, shares, QA cards, quotes and native replies without copying profile URLs', async () => {
    const inbound = message('question', at);
    const business = {
      from_user: inbound.to_user,
      to_user: inbound.from_user,
      sender: 'shop',
      recipient: 'shopper',
    };
    provider = (q) =>
      q.has('conversation_type')
        ? page(q.get('conversation_type') === 'STRANGER' ? thread : undefined)
        : {
            participants: [
              { ...inbound.to_user, display_name: 'Business' },
              {
                ...inbound.from_user,
                display_name: 'Alice',
                is_follower: true,
                profile_image: 'https://example.test/temporary',
              },
            ],
            messages: [
              {
                ...message('post', at - 1),
                message_type: 'SHARE_POST',
                share_post: { embed_url: 'https://www.tiktok.com/embed/1' },
              },
              { ...inbound, is_mutual_follow: false },
              {
                ...message('yes', at + 1),
                ...business,
                message_type: 'TEMPLATE',
                template: {
                  type: 'QA_BUTTON_CARD',
                  title: 'Delivered?',
                  buttons: [{ title: 'Yes' }],
                },
              },
              {
                ...message('answer', at + 2),
                ...business,
                auto_message_type: 'AUTO_REPLY',
                is_marketing_message: true,
                referenced_message_info: { referenced_message_id: 'question' },
              },
              {
                ...message('welcome', at + 3),
                ...business,
                auto_message_type: 'WELCOME_MESSAGE',
              },
            ],
          };
    await recover();
    expect((await run()).outcome).toBe('completed');
    const [row] = (await list()).conversations;
    const stored = await history(row.id);
    expect(stored.conversation).toMatchObject({
      name: 'Alice',
      username: 'shopper',
      mutualFollow: false,
      unreadCount: 2,
      cycleAnchor: new Date(at).toISOString(),
    });
    expect(stored.messages).toMatchObject([
      {
        type: 'sharedPost',
        display: { cards: [{ url: 'https://www.tiktok.com/embed/1' }] },
      },
      { type: 'text', text: 'Order question' },
      {
        type: 'template',
        display: {
          cards: [{ kind: 'qa', title: 'Delivered?', buttons: ['Yes'] }],
        },
      },
      {
        direction: 'outbound',
        origin: 'platformAutomation',
        display: { automation: 'AUTO_REPLY', marketing: true },
        quote: { text: 'Order question' },
      },
      {
        direction: 'outbound',
        origin: 'platformAutomation',
        display: { automation: 'WELCOME_MESSAGE' },
      },
    ]);
    expect(JSON.stringify(stored)).not.toContain('temporary');
  });

  it('backs off on platform and HTTP throttling and safely replays an expired cursor', async () => {
    let attempt = 0;
    provider = (q) => {
      if (q.get('conversation_type') === 'STRANGER') return page();
      if (!q.has('cursor'))
        return attempt < 2 ? { ...page(), has_more: true, cursor: 80 } : page();
      attempt++;
      return attempt === 1
        ? Response.json({ code: 40100, message: 'private throttle' })
        : attempt === 2
        ? new Response('private throttle', { status: 429 })
        : Response.json({ code: 40002, message: 'Invalid cursor' });
    };
    await recover();
    const now = Date.now();
    try {
      for (const next of [now + 310000, now + 620000]) {
        expect(await run()).toMatchObject({
          outcome: 'throttled',
          retryAfterMs: 300000,
        });
        const count = requests.length;
        expect((await run()).outcome).toBe('throttled');
        expect(requests).toHaveLength(count);
        const rows = await list();
        expect(rows.sync).toMatchObject([
          { status: 'failed', error: 'throttled' },
        ]);
        expect(JSON.stringify(rows)).not.toContain('private throttle');
        vi.setSystemTime(next);
      }
      expect((await run()).outcome).toBe('completed');
      expect(attempt).toBe(3);
      expect((await list()).sync).toMatchObject([{ status: 'completed' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rechecks eligibility on daily scans and discards responses from a superseded credential', async () => {
    const permit = async (approved: boolean) =>
      server.db.directMessageCapability.update({
        where: { integrationId: id },
        data: {
          grants: approved ? Object.values(review) : [review.accountType],
        },
      });
    const daily = async () => {
      jobs.length = 0;
      let cursor: string | null = null;
      do {
        cursor = await server.app
          .get(DirectMessageSyncActivity)
          .reconcileDirectMessages({ cursor });
      } while (cursor);
      return jobs.filter((job) => job.integrationId === id);
    };
    await permit(false);
    expect(await daily()).toEqual([]);
    expect((await recover()).status).toBe(404);
    await permit(true);
    const queued = await daily();
    expect(queued).toHaveLength(1);
    jobs.push(queued[0]);
    await permit(false);
    expect((await run()).outcome).toBe('skipped');
    expect(requests).toHaveLength(0);
    await permit(true);
    provider = async (q) => {
      if (q.has('conversation_type')) return page(thread);
      const credentialRevision = randomUUID();
      await server.db.integration.update({
        where: { id },
        data: {
          credentialRevision,
          directMessageCapability: { update: { credentialRevision } },
        },
      });
      return { messages: [message('superseded')] };
    };
    expect((await run()).outcome).toBe('skipped');
    expect((await list()).conversations).toEqual([]);
  });

  it('imports TikTok reactions from the same conversation as their original message', async () => {
    provider = (query) =>
      query.has('conversation_type')
        ? page(query.get('conversation_type') === 'SINGLE' ? thread : undefined)
        : {
            messages: [
              message('two', at + 10),
              {
                ...message('one'),
                reactions: [
                  {
                    type: 'EMOJI',
                    emoji: '🔥',
                    unique_identifier: 'buyer',
                    timestamp: at + 50,
                    original_msg_id: 'one',
                  },
                  {
                    type: 'EMOJI',
                    emoji: '❌',
                    unique_identifier: 'buyer',
                    timestamp: at + 60,
                    original_msg_id: 'two',
                  },
                ],
              },
            ],
          };
    await recover();
    expect((await run()).outcome).toBe('completed');
    const [conversation] = (await list()).conversations;
    expect((await history(conversation.id)).messages).toMatchObject([
      {
        text: 'Order one',
        reactions: [{ actor: 'correspondent', emoji: '🔥' }],
      },
      { text: 'Order two', reactions: [] },
    ]);
  });
  it('DM review - explicit retry after dispatch failure with 100 summaries from the previous scan', async () => {
    const retryAt = new Date(Date.now() - 360000);
    provider = () => page();
    const binding = await server.db.directMessageCapability.findUniqueOrThrow({
      where: { integrationId: id },
    });
    await server.db.directMessageSync.create({
      data: {
        organizationId: shop.organization.id,
        archiveGeneration: binding.archiveGeneration,
        integrationId: id,
        folder: 'inbox',
        status: 'completed',
        scanned: 100,
        syncSeq: 0n,
        startedAt: new Date(+retryAt - 5000),
        completedThrough: new Date(+retryAt - 5000),
        endedAt: new Date(+retryAt - 3000),
      },
    });
    rejectDispatch = true;
    try {
      expect((await recover()).ok).toBe(false);
    } finally {
      rejectDispatch = false;
    }
    expect((await list()).sync[0]).toMatchObject({
      status: 'failed',
      scanned: 0,
      completedThrough: new Date(+retryAt - 5000).toISOString(),
    });
    expect(await (await recover('retry')).json()).toEqual({ queued: true });
    expect(await (await recover('retry')).json()).toEqual({ queued: false });
    requests.length = 0;
    expect(await run()).toMatchObject({ outcome: 'completed' });
    expect(requests.length).toBeGreaterThan(0);
    expect((await list()).sync[0].status).toBe('completed');
  });
});
