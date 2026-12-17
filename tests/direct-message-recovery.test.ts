import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { DirectMessageSyncActivity } from '@gitroom/orchestrator/activities/direct-message-sync.activity';
import { DirectMessageSyncService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/sync.service';
import { InfiniteWorkflowRegister } from '@gitroom/nestjs-libraries/temporal/infinite.workflow.register';
import { TemporalService } from 'nestjs-temporal-core';
import { randomUUID } from 'node:crypto';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';

describe.skipIf(!dmDatabase)('Inbox recovery', () => {
  let server: InboxHarness;
  let shop: Awaited<ReturnType<InboxHarness['workspace']>>;
  let id: string;
  let account: string;
  let requests: URL[];
  let graph: (url: URL) => unknown;
  const list = () => shop.get('conversations?integrationId=' + id);
  const history = (row: string) =>
    shop.get('conversations/' + row + '/messages?integrationId=' + id);
  const run = () =>
    server.app
      .get(DirectMessageSyncActivity)
      .syncDirectMessages(jobs.at(-1).args[0]);
  const timestamp = '2026-01-01T00:00:00Z';
  function message(id: string, from = '700') {
    return {
      id,
      created_time: timestamp,
      message: 'Order ' + id,
      from: { id: from, name: 'John' },
      to: { data: [{ id: account }] },
    };
  }
  function page(id?: string) {
    return { data: id ? [{ id, updated_time: timestamp }] : [] };
  }
  const jobs: any[] = [];
  const temporal = {
    client: {
      getRawClient: () => ({
        workflow: {
          start: async (workflow: string, options: any) => {
            jobs.push({ workflow, ...options });
          },
        },
      }),
    },
  };
  beforeAll(async () => {
    server = await startInbox({
      providers: [
        DirectMessageSyncActivity,
        DirectMessageSyncService,
        EncryptionService,
        { provide: TemporalService, useValue: temporal },
      ],
    });
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
  });
  beforeEach(async () => {
    jobs.length = 0;
    shop = await server.workspace();
    account = String(BigInt('0x' + randomUUID().replaceAll('-', '')));
    id = await shop.channel(account);
    requests = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      const value = await graph(url);
      return value instanceof Response ? value : Response.json(value);
    });
  });
  afterAll(async () => {
    await server.close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const recover = (mode = 'entry', workspace = shop) =>
    workspace.http(
      '/direct-messages/recovery?integrationId=' + id + '&mode=' + mode,
      { method: 'POST' }
    );
  it('queues one channel job on empty entry across concurrent tabs, protecting retry and ownership', async () => {
    expect((await recover('entry', await server.workspace())).status).toBe(404);
    expect(await (await recover('retry')).json()).toEqual({ queued: false });
    const replies = await Promise.all([recover(), recover()]);
    expect(await Promise.all(replies.map((r) => r.json()))).toEqual(
      expect.arrayContaining([{ queued: true }, { queued: false }])
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      workflow: 'directMessageSyncWorkflow',
      taskQueue: 'main',
      args: [
        {
          integrationId: id,
          organizationId: shop.organization.id,
          archiveGeneration: expect.any(String),
        },
      ],
    });
    expect(JSON.stringify(jobs)).not.toContain('synthetic-token');
  });
  it('imports three Facebook folders with independent summaries and batched detail reads', async () => {
    graph = (url) => {
      const query = url.searchParams;
      if (url.pathname.endsWith('/conversations'))
        return page(query.get('folder')!);
      if (query.has('ids')) {
        const mid = query.get('ids')!;
        return { [mid]: message(mid, String(requests.length)) };
      }
      return {
        messages: { data: [{ id: 'm-' + url.pathname.split('/').pop() }] },
      };
    };
    await recover();
    await run();
    const inbox = await list();
    expect(inbox.sync).toMatchObject(
      ['inbox', 'requests', 'spam'].map((folder) => ({
        folder,
        status: 'completed',
        scanned: 1,
      }))
    );
    expect(inbox.conversations).toHaveLength(3);
    for (const row of inbox.conversations) {
      expect((await history(row.id)).messages).toMatchObject([
        { text: row.preview, direction: 'inbound' },
      ]);
    }
    const pages = requests.filter((u) => u.pathname.endsWith('/conversations'));
    expect(pages.map((u) => u.searchParams.get('folder'))).toEqual([
      'inbox',
      'requests',
      'spam',
    ]);
    for (const u of pages) {
      expect(u.pathname).toMatch('/' + account + '/conversations');
      expect(Object.fromEntries(u.searchParams)).toMatchObject({
        limit: '100',
        fields: 'id,updated_time',
        platform: 'messenger',
      });
    }
    expect(requests.filter((u) => u.searchParams.has('ids'))).toHaveLength(3);
  });
  it.each(['instagram', 'instagram-standalone'])(
    'routes %s through the correct login and recovers Story context after batch rejection',
    async (login) => {
      account = account + '1';
      id = await shop.channel(account, login);
      const linked = login === 'instagram';
      await server.db.integration.update({
        where: { id },
        data: { token: linked ? 'page___ig' : 'standalone___token' },
      });
      const auth: string[] = [];
      const story = {
        id: '123',
        url: 'https://scontent.cdninstagram.com/story.jpg',
      };
      graph = (url) => {
        if (url.pathname.endsWith('/me'))
          return { id: '222', instagram_business_account: { id: account } };
        if (url.pathname.endsWith('/conversations'))
          return page(
            url.searchParams.get('folder') === 'inbox' ? 'topic' : undefined
          );
        if (url.pathname.endsWith('/topic'))
          return { messages: { data: [{ id: 'story-message' }] } };
        if (url.searchParams.has('ids'))
          return Response.json({ error: { code: 100 } }, { status: 400 });
        return {
          ...message('story-message'),
          from: { id: '700', username: 'jane' },
          story: { reply_to: story },
        };
      };
      const simulate = globalThis.fetch;
      vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
        auth.push(new Headers(init.headers).get('authorization')!);
        return simulate(input, init);
      });
      await recover();
      await run();
      const inbox = await list();
      expect(inbox.conversations).toMatchObject([
        {
          username: 'jane',
          correspondentId: '700',
          preview: 'Order story-message',
        },
      ]);
      expect((await history(inbox.conversations[0].id)).messages).toMatchObject(
        [{ story, attachments: [] }]
      );
      expect(
        auth.every(
          (h) => h === 'Bearer ' + (linked ? 'page' : 'standalone___token')
        )
      ).toBe(true);
      expect(
        requests.every(
          (u) =>
            u.hostname ===
            (linked ? 'graph.facebook.com' : 'graph.instagram.com')
        )
      ).toBe(true);
      expect(
        requests.find((u) => u.pathname.endsWith('/conversations'))?.pathname
      ).toContain(linked ? '/222/' : '/me/');
      expect(
        requests
          .find((u) => u.pathname.endsWith('/story-message'))
          ?.searchParams.get('fields')
      ).toContain('story');
    }
  );
  it('retains page one on interruption, resumes only failed folders after cooldown, and replays an expired cursor', async () => {
    const seen: string[] = [];
    let retry = false;
    graph = (url) => {
      const q = url.searchParams;
      if (url.pathname.endsWith('/conversations')) {
        const folder = q.get('folder')!;
        seen.push(folder + '/' + (q.get('after') ?? 'first'));
        if (folder !== 'inbox') return page();
        if (q.has('after'))
          return retry
            ? Response.json(
                { error: { code: 100, message: 'expired cursor' } },
                { status: 400 }
              )
            : Response.json(
                { error: { message: 'private-upstream' } },
                { status: 503 }
              );
        if (retry) return page('restored');
        return {
          ...page('first'),
          paging: {
            next: 'https://invalid.test/?access_token=private',
            cursors: { after: 'cursor' },
          },
        };
      }
      if (q.has('ids')) return { [q.get('ids')!]: message(q.get('ids')!) };
      return { messages: { data: [{ id: url.pathname.split('/').pop() }] } };
    };
    await recover();
    await run();
    const partial = await list();
    expect(partial.sync).toMatchObject([
      {
        status: 'failed',
        scanned: 1,
        error: 'unavailable',
        completedThrough: null,
      },
      { status: 'completed' },
      { status: 'completed' },
    ]);
    expect(JSON.stringify(partial)).not.toMatch(
      /private-upstream|invalid\.test|access_token/
    );
    expect(partial.conversations).toHaveLength(1);
    expect(await (await recover('retry')).json()).toEqual({ queued: false });
    const now = Date.now();
    vi.setSystemTime(now + 300001);
    try {
      retry = true;
      seen.length = 0;
      expect(await (await recover('retry')).json()).toEqual({ queued: true });
      await run();
      expect(seen).toEqual(['inbox/cursor', 'inbox/first']);
      const recovered = await list();
      expect(recovered.sync[0]).toMatchObject({
        status: 'completed',
        completedThrough: expect.any(String),
      });
      expect(recovered.conversations).toHaveLength(2);
      vi.setSystemTime(now + 610000);
      expect(await (await recover()).json()).toEqual({ queued: false });
      vi.setSystemTime(now + 26 * 3600000);
      expect(await (await recover()).json()).toEqual({ queued: true });
    } finally {
      vi.useRealTimers();
    }
  });
  it('continues bounded passes across folders and scans beyond old pages without refetching unchanged old details', async () => {
    const folders: string[] = [];
    let details = 0;
    graph = (url) => {
      const q = url.searchParams;
      if (q.has('folder')) {
        const folder = q.get('folder')!;
        const first = ['inbox', 'requests', 'spam'].indexOf(folder) * 200;
        const offset = Number(q.get('after') || 0);
        folders.push(folder);
        return {
          data: Array.from({ length: 100 }, (_, i) => ({
            id: String(first + offset + i + 1),
            updated_time: timestamp,
          })),
          ...(offset
            ? {}
            : { paging: { next: 'more', cursors: { after: '100' } } }),
        };
      }
      if (q.has('ids'))
        return { [q.get('ids')!]: message(q.get('ids')!, q.get('ids')!) };
      details++;
      return { messages: { data: [{ id: url.pathname.split('/').pop() }] } };
    };
    // Seed unchanged old local summaries. A hole at the end of the list must still be repaired.
    const binding = await server.db.directMessageCapability.findUniqueOrThrow({
      where: { integrationId: id },
    });
    const seed = Array.from({ length: 499 }, (_, i) => ({
      integrationId: id,
      organizationId: shop.organization.id,
      archiveGeneration: binding.archiveGeneration,
      correspondentId: String(i + 1),
      platformConversationId: String(i + 1),
      lastActivityAt: new Date(timestamp),
      recoveredThrough: new Date(timestamp),
      platform: 'facebook',
      accountId: account,
      lastMessageId: randomUUID(),
      syncSeq: 0n,
    }));
    await server.db.directConversation.createMany({ data: seed });
    await recover();
    expect(await run()).toMatchObject({
      outcome: 'continue',
      scanned: 500,
      details: 1,
    });
    expect(folders).toEqual(['inbox', 'requests', 'spam', 'inbox', 'requests']);
    expect(await run()).toMatchObject({
      outcome: 'completed',
      scanned: 100,
      details: 100,
    });
    expect(details).toBe(101);
    expect((await list()).sync.map((f: any) => f.scanned)).toEqual([
      200, 200, 200,
    ]);
  }, 30000);
  it('serializes workers, backs off without per-message fallback on throttling and discards stale jobs', async () => {
    let resume!: () => void;
    const paused = new Promise<void>((r) => {
      resume = r;
    });
    graph = async (url) => {
      if (url.searchParams.has('ids')) {
        await paused;
        return Response.json(
          { error: { code: 613, message: 'sensitive' } },
          { status: 429 }
        );
      }
      if (url.pathname.endsWith('/conversations')) return page('throttle');
      return { messages: { data: [{ id: 'rate-limited' }] } };
    };
    await recover();
    const first = run();
    await vi.waitFor(() => expect(requests).toHaveLength(3));
    const duplicate = run();
    resume();
    const result = await Promise.all([first, duplicate]);
    expect(result).toMatchObject([
      { outcome: 'throttled', retryAfterMs: expect.any(Number) },
      { outcome: 'busy' },
    ]);
    expect((await run())?.outcome).toBe('throttled');
    expect(requests).toHaveLength(3);
    expect(JSON.stringify(await list())).not.toContain('sensitive');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    try {
      expect((await run())?.outcome).toBe('skipped');
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    }
    await server.db.directMessageCapability.update({
      where: { integrationId: id },
      data: { archiveGeneration: randomUUID() },
    });
    expect((await run())?.outcome).toBe('skipped');
    expect(requests).toHaveLength(3);
  });
  it('targets only local short histories, resolves a placeholder, and preserves a 21st message while a webhook races the import', async () => {
    const deliver = (mid: string, time: number) =>
      server.deliver({
        object: 'page',
        entry: [
          {
            id: account,
            messaging: [
              {
                sender: { id: '700' },
                recipient: { id: account },
                timestamp: time,
                message: { mid, text: 'Order ' + mid },
              },
            ],
          },
        ],
      });
    expect((await deliver('old', Date.parse(timestamp) - 5000)).ok).toBe(true);
    const [row] = (await list()).conversations;
    const detail = 'detail&conversationId=' + row.id;
    expect((await recover('detail&conversationId=other')).status).toBe(404);
    expect(await (await recover(detail)).json()).toEqual({ queued: true });
    expect(jobs[0].args[0]).toMatchObject({ conversationId: row.id });
    graph = async (url) => {
      const q = url.searchParams;
      if (q.has('user_id')) return page('thread');
      if (!q.has('ids'))
        return {
          messages: {
            data: Array.from({ length: 25 }, (_, i) => ({ id: String(i) })),
          },
        };
      await deliver('0', Date.parse(timestamp));
      return Object.fromEntries(
        q
          .get('ids')!
          .split(',')
          .map((mid) => [mid, message(mid)])
      );
    };
    await run();
    expect(requests[0].searchParams.get('user_id')).toBe('700');
    expect(requests.at(-1)!.searchParams.get('ids')!.split(',')).toHaveLength(
      20
    );
    expect((await list()).conversations).toMatchObject([
      { id: row.id, unreadCount: 21 },
    ]);
    const stored = await history(row.id);
    expect(stored.messages).toHaveLength(20);
    const older = await shop.get(
      'conversations/' +
        row.id +
        '/messages?integrationId=' +
        id +
        '&before=' +
        encodeURIComponent(stored.before)
    );
    expect(older.messages).toMatchObject([{ text: 'Order old' }]);
    expect(await (await recover(detail)).json()).toEqual({ queued: false });
    await run();
    expect(requests).toHaveLength(3);
  });
  it('registers one stable daily reconciliation on main under RUN_CRON and skips disabled channels', async () => {
    const register = new InfiniteWorkflowRegister(temporal as never);
    const daily = () =>
      jobs.filter((j) => j.workflow === 'directMessageReconciliationWorkflow');
    await register.onModuleInit();
    vi.stubEnv('RUN_CRON', '1');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    await register.onModuleInit();
    expect(daily()).toHaveLength(0);
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    await register.onModuleInit();
    await register.onModuleInit();
    expect(daily()).toMatchObject(
      [1, 2].map(() => ({
        taskQueue: 'main',
        workflowId: 'direct-message-reconciliation',
        cronSchedule: '0 3 * * *',
      }))
    );
    const disabled = await shop.channel('disabled');
    await server.db.integration.update({
      where: { id: disabled },
      data: { disabled: true },
    });
    let cursor: string | null = null;
    do {
      cursor = await server.app
        .get(DirectMessageSyncActivity)
        .reconcileDirectMessages({ cursor });
    } while (cursor);
    const queued = jobs
      .filter((j) => j.workflow === 'directMessageSyncWorkflow')
      .map((j) => j.args[0].integrationId);
    expect(queued).toContain(id);
    expect(queued).not.toContain(disabled);
  });
  it('revisits successful folders on the next day even if Requests stays unavailable, including an unchanged recent summary in the overlap', async () => {
    const day = 86_400_000;
    const start = Date.now();
    const recent = new Date(start - 3600000).toISOString();
    let batches = 0;
    graph = (url) => {
      const folder = url.searchParams.get('folder');
      if (folder === 'requests')
        return Response.json({ error: { code: 200 } }, { status: 403 });
      if (folder === 'spam') return page();
      if (folder === 'inbox')
        return { data: [{ id: 'recent', updated_time: recent }] };
      if (url.searchParams.has('ids')) {
        batches++;
        return { recent: message('recent') };
      }
      return { messages: { data: [{ id: 'recent' }] } };
    };
    await recover();
    expect((await run()).outcome).toBe('failed');
    vi.setSystemTime(start + day + 300000);
    try {
      expect(await (await recover()).json()).toEqual({ queued: true });
      expect((await run()).outcome).toBe('failed');
      expect(batches).toBe(2);
      expect((await list()).conversations).toMatchObject([{ unreadCount: 1 }]);
    } finally {
      vi.useRealTimers();
    }
  });
  it('waits for the prior binding to drain before scanning the new generation', async () => {
    graph = () => page();
    await recover();
    await server.db.integration.update({
      where: { id },
      data: { directMessageCleanup: true },
    });
    expect((await run()).outcome).toBe('busy');
    expect(requests).toHaveLength(0);
    await server.db.integration.update({
      where: { id },
      data: { directMessageCleanup: false },
    });
    expect((await run()).outcome).toBe('completed');
    expect(requests).toHaveLength(3);
  });
});
