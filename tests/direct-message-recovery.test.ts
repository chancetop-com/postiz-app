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
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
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
  const syncService = () => server.app.get(DirectMessageSyncService);
  const channelRetry = (
    result: Awaited<ReturnType<DirectMessageSyncService['run']>>
  ) => ({
    ...jobs[0].args[0],
    retryVersion: result.retryVersion,
    folderFailures: result.folderFailures,
    continuing: false,
  });
  const loadRecords = (ids: string[]) => {
    graph = (url) =>
      url.pathname.endsWith('/conversations')
        ? url.searchParams.get('folder') === 'inbox' ||
          !url.searchParams.has('folder')
          ? page('one')
          : page()
        : url.searchParams.has('ids')
        ? Object.fromEntries(ids.map((mid) => [mid, message(mid)]))
        : { messages: { data: ids.map((id) => ({ id })) } };
  };

  it.each(['write failure', 'lease loss'])(
    'retries a partial history after crossing 20 local records during %s',
    async (interruption) => {
      account += '1';
      id = await shop.channel(account, 'instagram-standalone');
      loadRecords(Array.from({ length: 19 }, (_, i) => 'old' + i));
      await recover();
      expect((await run()).outcome).toBe('completed');
      const row = (await list()).conversations[0];
      const count = () =>
        server.db.directMessage.count({ where: { conversationId: row.id } });
      expect(await count()).toBe(19);
      await recover('detail&conversationId=' + row.id);
      const job = jobs.at(-1).args[0];
      loadRecords([
        'missing-1',
        'missing-2',
        'missing-3',
        ...Array.from({ length: 17 }, (_, i) => 'old' + i),
      ]);
      const arc = server.archive;
      const save = arc.archive.bind(arc);
      let writes = 0;
      const spy = vi
        .spyOn(arc, 'archive')
        .mockImplementation(async (...args) => {
          if (++writes === 2) {
            if (interruption === 'write failure')
              throw Error('simulated transient store error');
            await server.db.directMessageCapability.update({
              where: { integrationId: id },
              data: {
                syncLeaseId: 'next-owner',
                syncLeaseUntil: new Date(Date.now() + 60_000),
              },
            });
          }
          return save(...args);
        });
      try {
        const first = await run();
        expect(first.outcome).toBe(
          interruption === 'write failure' ? 'failed' : 'busy'
        );
        expect(await count()).toBe(20);
        if (interruption === 'lease loss') {
          const released = await server.db.directMessageCapability.updateMany({
            where: { integrationId: id, syncLeaseId: 'next-owner' },
            data: { syncLeaseId: null, syncLeaseUntil: null },
          });
          expect(released.count).toBe(1);
        }
      } finally {
        spy.mockRestore();
      }
      requests.length = 0;
      const retried = await syncService().run({
        ...job,
        failures: interruption === 'write failure' ? 1 : 0,
      });
      const after = await history(row.id);
      expect(retried.outcome).toBe('completed');
      expect(after.conversation.recoveryStatus).toBe('completed');
      expect(await count()).toBe(22);
    }
  );

  it('entering another short conversation during throttling should queue it for later', async () => {
    graph = (url) => {
      if (url.pathname.endsWith('/conversations'))
        return url.searchParams.get('folder') === 'inbox'
          ? { data: ['a', 'b'].map((id) => ({ id, updated_time: timestamp })) }
          : page();
      const mid = url.searchParams.get('ids');
      return mid
        ? { [mid]: message(mid, mid === 'a' ? '701' : '702') }
        : { messages: { data: [{ id: url.pathname.split('/').pop() }] } };
    };
    await recover();
    expect((await run()).outcome).toBe('completed');
    const [a, b] = (await list()).conversations;
    await recover('detail&conversationId=' + a.id);
    const available = graph;
    graph = () =>
      new Response('{}', { status: 429, headers: { 'Retry-After': '60' } });
    expect((await run()).outcome).toBe('throttled');
    const before = jobs.length;
    const baseline = await history(b.id);
    const res = await (await recover('detail&conversationId=' + b.id)).json();
    const bHistory = await history(b.id);
    expect(res.queued).toBe(true);
    expect(jobs).toHaveLength(before + 1);
    expect(bHistory.conversation.recoveryStatus).toBe('running');
    const changes = await shop.get(
      'conversations/changes?' +
        new URLSearchParams({
          integrationId: id,
          conversationId: b.id,
          sinceVersion: baseline.version,
          checkpoint: baseline.checkpoint,
        })
    );
    expect(BigInt(changes.version)).toBeGreaterThan(BigInt(baseline.version));
    expect(changes.conversation.recoveryStatus).toBe('running');
    requests.length = 0;
    expect(await run()).toMatchObject({
      outcome: 'throttled',
      waitingForBackoff: true,
    });
    expect(requests).toHaveLength(0);
    graph = available;
    vi.setSystemTime(Date.now() + 61_000);
    try {
      expect((await run()).outcome).toBe('completed');
      expect((await history(b.id)).conversation.recoveryStatus).toBe(
        'completed'
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([false, true])(
    'queues a manual retry behind a detail even after a dispatch failure (%s)',
    async (rejectOnce) => {
      loadRecords(['original']);
      const firstList = graph;
      graph = (url) =>
        url.searchParams.get('folder') === 'spam'
          ? new Response('{}', { status: 503 })
          : firstList(url);
      await recover();
      let failure = await run();
      expect(failure.outcome).toBe('failed');
      // Emulate elapsed time and the final delivery after three workflow retries.
      for (let failures = 1; failures <= 3; failures++) {
        failure = await syncService().run(channelRetry(failure));
        expect(failure.outcome).toBe('failed');
      }
      await server.db.directMessageCapability.update({
        where: { integrationId: id },
        data: { syncRequestedAt: new Date(Date.now() - 8 * 60_000) },
      });
      const row = (await list()).conversations[0];
      await recover('detail&conversationId=' + row.id);
      let release!: () => void, signal!: () => void;
      const ready = new Promise<void>((resolve) => (signal = resolve));
      const wait = new Promise<void>((resolve) => (release = resolve));
      graph = async (url) => {
        signal();
        await wait;
        return firstList(url);
      };
      const detailJob = run();
      await Promise.race([ready, detailJob]);
      const before = jobs.length;
      let res;
      try {
        if (rejectOnce) {
          vi.spyOn(temporal.client, 'getRawClient').mockImplementationOnce(
            () => {
              throw Error('dispatch rejected');
            }
          );
          expect((await recover('retry')).status).toBe(503);
        }
        res = await (await recover('retry')).json();
      } finally {
        release();
        await detailJob;
        vi.restoreAllMocks();
      }
      expect(res.queued).toBe(true);
      expect(jobs).toHaveLength(before + 1);
      expect((await run()).outcome).toBe('completed');
      expect(
        (await list()).sync.every((row: any) => row.status === 'completed')
      ).toBe(true);
    }
  );

  it.each(['detail', 'backoff', 'newer scan'])(
    'queues a due entry behind %s and only scans if still needed',
    async (kind) => {
      loadRecords(['before']);
      await recover();
      await run();
      const base = jobs[0].args[0];
      const now = Date.now();
      const yesterday = new Date(now - 90_000_000);
      await server.db.directMessageSync.updateMany({
        where: { integrationId: id },
        data: { completedThrough: yesterday },
      });
      await server.db.directMessageCapability.update({
        where: { integrationId: id },
        data: {
          syncRequestedAt: yesterday,
          ...(kind === 'backoff'
            ? { syncBackoffUntil: new Date(now + 30_000) }
            : {
                syncLeaseUntil: new Date(now + 30_000),
                syncLeaseId: randomUUID(),
              }),
        },
      });
      expect(await (await recover()).json()).toEqual({ queued: true });
      requests.length = 0;
      expect((await run()).outcome).toBe(
        kind === 'backoff' ? 'throttled' : 'busy'
      );
      expect(requests).toHaveLength(0);
      vi.setSystemTime(now + 31_000);
      try {
        if (kind === 'newer scan') {
          expect(
            (await syncService().run({ ...base, correlationId: randomUUID() }))
              .outcome
          ).toBe('completed');
          requests.length = 0;
        }
        expect((await run()).outcome).toBe(
          kind === 'newer scan' ? 'skipped' : 'completed'
        );
        expect(
          requests.some((url) => url.pathname.endsWith('/conversations'))
        ).toBe(kind !== 'newer scan');
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('does not block an immediate retry when a newer page supersedes a deferred entry', async () => {
    graph = (url) =>
      url.searchParams.get('folder') === 'spam'
        ? page()
        : new Response('{}', { status: 503 });
    await recover();
    let failure = await run();
    for (let retry = 1; retry <= 2; retry++)
      failure = await syncService().run(channelRetry(failure));
    await server.db.directMessageCapability.update({
      where: { integrationId: id },
      data: { syncRequestedAt: new Date(Date.now() - 480_000) },
    });
    let release!: () => void, signal!: () => void;
    const ready = new Promise<void>((resolve) => (signal = resolve));
    const wait = new Promise<void>((resolve) => (release = resolve));
    graph = async (url) => {
      if (url.searchParams.get('folder') === 'inbox')
        return new Response('{}', { status: 503 });
      signal();
      await wait;
      return page();
    };
    const active = syncService().run(channelRetry(failure));
    await Promise.race([ready, active]);
    vi.setSystemTime(Date.now() + 1000);
    try {
      const response = await recover().finally(release);
      const exhausted = await active;
      expect(exhausted.outcome).toBe('failed');
      expect(exhausted.retryVersion).toBeUndefined();
      expect(await response.json()).toEqual({ queued: true });
      const deferred = jobs.at(-1).args[0];
      expect((await run()).outcome).toBe('skipped');
      vi.setSystemTime(Date.now() + 50);
      expect(await (await recover('retry')).json()).toEqual({ queued: true });
      // A delayed redelivery must not release the newer manual reservation.
      expect((await syncService().run(deferred)).outcome).toBe('skipped');
      expect(await (await recover('retry')).json()).toEqual({ queued: false });
    } finally {
      release();
      vi.useRealTimers();
    }
  });

  it('failing inbox must not strand a healthy folder at the pass limit', async () => {
    graph = (url) => {
      if (url.pathname.endsWith('/conversations')) {
        const folder = url.searchParams.get('folder');
        if (folder === 'spam') return page();
        if (folder === 'inbox') return page('bad');
        const n = Number(url.searchParams.get('after') ?? 1);
        return {
          data: Array.from({ length: 100 }, (_, i) => ({
            id: 'thread' + (n * 100 + i),
            updated_time: timestamp,
          })),
          ...(n < 4 && {
            paging: { next: 'not-followed', cursors: { after: String(n + 1) } },
          }),
        };
      }
      if (url.pathname.endsWith('/bad'))
        return new Response('{}', { status: 503 });
      const mid = url.searchParams.get('ids');
      return mid
        ? { [mid]: message(mid, mid.slice(6)) }
        : { messages: { data: [{ id: url.pathname.split('/').pop() }] } };
    };
    await recover();
    const attempts: string[] = [];
    const sleeps: number[] = [];
    vi.doMock('@temporalio/workflow', () => ({
      sleep: async (delay: number) => {
        sleeps.push(delay);
      },
      continueAsNew: async (next: any) => ({ next }),
      proxyActivities: () => ({
        syncDirectMessages: async (job: any) => {
          const r = await syncService().run(job);
          attempts.push(r.outcome);
          return r;
        },
      }),
    }));
    try {
      const { directMessageSyncWorkflow } = await import(
        '@gitroom/orchestrator/workflows/direct-message-sync.workflow'
      );
      let job = jobs[0].args[0];
      while (job && attempts.length < 15) {
        const res: any = await directMessageSyncWorkflow(job);
        job = res.next;
      }
      const sync = (await list()).sync;
      expect(job).toBeUndefined();
      expect(sleeps.filter((delay) => delay >= 60_000)).toEqual([
        60_000, 120_000, 240_000,
      ]);
      expect(
        requests.filter((url) => url.pathname.endsWith('/bad'))
      ).toHaveLength(4);
      expect(sync.find((f: any) => f.folder === 'inbox')?.status).toBe(
        'failed'
      );
      expect(sync.find((f: any) => f.folder === 'requests')).toMatchObject({
        status: 'completed',
        scanned: 400,
      });
    } finally {
      vi.doUnmock('@temporalio/workflow');
    }
  }, 60_000);

  it('reauthorization during detail should not leave a permanent loading status', async () => {
    account += '1';
    id = await shop.channel(account, 'instagram-standalone');
    loadRecords(['old']);
    await recover();
    expect((await run()).outcome).toBe('completed');
    const row = (await list()).conversations[0];
    const scan = jobs[0].args[0];
    await recover('detail&conversationId=' + row.id);
    const base = graph;
    const nextRevision = randomUUID();
    let switched = false;
    graph = async (url) => {
      if (url.searchParams.has('ids')) {
        const integration = await server.db.integration.update({
          where: { id },
          data: { credentialRevision: nextRevision },
        });
        const repo = server.app.get(IntegrationRepository);
        const claim = await repo.claimDirectMessageProbe(integration);
        const saved = await repo.finishDirectMessageProbe(
          claim!,
          nextRevision,
          {
            status: 'ready',
            grants: ['instagram_business_manage_messages'],
            accountFields: ['messages', 'messaging_postbacks'],
          },
          new Date()
        );
        switched = !!saved?.count;
      }
      return base(url);
    };
    const detail = await run();
    expect(switched).toBe(true);
    expect(detail.outcome).toBe('skipped');
    loadRecords(Array.from({ length: 20 }, (_, i) => 'new' + i));
    const data = graph;
    graph = (url) =>
      url.pathname.endsWith('/conversations')
        ? { data: [{ id: 'one', updated_time: '2026-02-01T00:00:00Z' }] }
        : data(url);
    const fresh = await syncService().run({
      ...scan,
      correlationId: randomUUID(),
    });
    expect(fresh.outcome).toBe('completed');
    const current = await history(row.id);
    expect(current.messages.length).toBe(20);
    expect(current.conversation.recoveryStatus).toBeNull();
  });

  it('keep a valid message if a single Graph fallback returns an object error', async () => {
    account += '1';
    id = await shop.channel(account, 'instagram-standalone');
    const err = {
      error: { code: 100, error_subcode: 33, message: 'object unavailable' },
    };
    graph = (url) => {
      if (url.pathname.endsWith('/conversations')) return page('one');
      if (url.searchParams.has('ids')) return { ok: message('ok'), gone: err };
      if (url.pathname.endsWith('/gone'))
        return Response.json(err, { status: 400 });
      return { messages: { data: [{ id: 'ok' }, { id: 'gone' }] } };
    };
    await recover();
    const result = await run();
    const rows = (await list()).conversations;
    expect(result.outcome).toBe('completed');
    expect(rows).toMatchObject([{ preview: 'Order ok' }]);
  });

  it('charges only the throttled folder and gives the parked folders their own retries', async () => {
    const calls: string[] = [];
    graph = (url) => {
      const folder = url.searchParams.get('folder')!;
      calls.push(folder);
      if (folder === 'inbox')
        return new Response('{}', {
          status: 429,
          headers: { 'Retry-After': '5' },
        });
      if (folder === 'requests') return new Response('{}', { status: 503 });
      return page();
    };
    await recover();
    const job = jobs[0].args[0];
    const worker = syncService();
    let result = await worker.run(job);
    const start = Date.now();
    try {
      for (let i = 1; i <= 4; i++) {
        expect(result).toMatchObject({
          outcome: 'throttled',
          folderFailures: { inbox: i },
        });
        expect(result.retryVersion).toBeTruthy();
        vi.setSystemTime(start + i * 6_000);
        result = await worker.run(channelRetry(result));
      }
      for (const delay of [60_000, 120_000, 240_000]) {
        expect(result).toMatchObject({
          outcome: 'failed',
          retryAfterMs: delay,
        });
        expect(result.retryVersion).toBeTruthy();
        result = await worker.run(channelRetry(result));
      }
      expect(result.retryVersion).toBeUndefined();
      expect(calls.filter((f) => f === 'inbox')).toHaveLength(4);
      expect(calls.filter((f) => f === 'requests')).toHaveLength(4);
      expect(calls.filter((f) => f === 'spam')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([403, 503])(
    'does not discard a Graph fallback failure with status %i',
    async (status) => {
      account += '1';
      id = await shop.channel(account, 'instagram-standalone');
      graph = (url) => {
        if (url.pathname.endsWith('/conversations')) return page('one');
        if (url.searchParams.has('ids')) return {};
        if (url.pathname.endsWith('/missing'))
          return Response.json(
            { error: { code: status === 403 ? 200 : 2 } },
            { status }
          );
        return { messages: { data: [{ id: 'missing' }] } };
      };
      await recover();
      expect((await run()).outcome).toBe('failed');
      expect((await list()).sync[0].completedThrough).toBeNull();
    }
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
  it('replaces obsolete Standalone checkpoints with a single unclassified stream and skips invalid siblings', async () => {
    account += '1';
    id = await shop.channel(account, 'instagram-standalone');
    const binding = await server.db.directMessageCapability.findUniqueOrThrow({
      where: { integrationId: id },
    });
    await server.db.directMessageSync.createMany({
      data: (['inbox', 'requests', 'spam'] as const).map((folder) => ({
        integrationId: id,
        organizationId: shop.organization.id,
        archiveGeneration: binding.archiveGeneration,
        folder,
        status: 'failed' as const,
        startedAt: new Date(),
        cursor: 'legacy',
        syncSeq: 0n,
      })),
    });
    graph = (url) => {
      if (url.pathname.endsWith('/conversations'))
        return {
          data: ['invalid', 'good'].map((id) => ({
            id,
            updated_time: timestamp,
          })),
        };
      if (url.searchParams.has('ids'))
        return {
          bad: { ...message('bad'), to: { data: [] } },
          ok: message('ok'),
        };
      return {
        messages: {
          data: url.pathname.endsWith('/invalid')
            ? [{ id: 'bad' }]
            : [{ id: 'bad' }, { id: 'ok' }],
        },
      };
    };
    await recover();
    expect(await run()).toMatchObject({
      outcome: 'completed',
      scanned: 2,
      details: 2,
    });
    const lists = requests.filter((u) => u.pathname.endsWith('/conversations'));
    expect(lists).toHaveLength(1);
    expect([...lists[0].searchParams.keys()]).toEqual([
      'platform',
      'fields',
      'limit',
    ]);
    const result = await list();
    expect(result.sync).toMatchObject([{ status: 'completed' }]);
    expect(result.conversations).toMatchObject([
      { folder: null, preview: 'Order ok', unreadCount: 1 },
    ]);
  });

  it.each(['facebook', 'instagram'])(
    'deduplicates overlapping %s folders without classifying ambiguous conversations as spam',
    async (login) => {
      if (login !== 'facebook') {
        account += '1';
        id = await shop.channel(account, login);
      }
      graph = (url) => {
        if (url.pathname.endsWith('/me'))
          return { id: '222', instagram_business_account: { id: account } };
        if (url.pathname.endsWith('/conversations')) {
          const ids =
            url.searchParams.get('folder') === 'requests'
              ? ['one', 'other', 'other']
              : ['one'];
          return { data: ids.map((id) => ({ id, updated_time: timestamp })) };
        }
        const mid = url.searchParams.get('ids');
        if (mid) return { [mid]: message(mid, mid === 'one' ? '700' : '701') };
        return { messages: { data: [{ id: url.pathname.split('/').pop() }] } };
      };
      await recover();
      expect(await run()).toMatchObject({ outcome: 'completed', details: 2 });
      expect(requests.filter((u) => u.searchParams.has('ids'))).toHaveLength(2);
      expect((await list()).conversations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            preview: 'Order one',
            folder: null,
            unreadCount: 1,
          }),
          expect.objectContaining({
            preview: 'Order other',
            folder: 'requests',
            unreadCount: 1,
          }),
        ])
      );
    }
  );

  it('keeps healthy siblings, retries only the interrupted thread and fences a superseded automatic retry', async () => {
    let fail = true;
    graph = (url) => {
      if (url.pathname.endsWith('/conversations'))
        return url.searchParams.get('folder') === 'inbox'
          ? {
              data: ['broken', 'healthy'].map((id) => ({
                id,
                updated_time:
                  new Date().toISOString().slice(0, 10) + 'T00:00:00Z',
              })),
            }
          : page();
      if (fail && url.pathname.endsWith('/broken'))
        return new Response('{}', { status: 503 });
      const mid = url.searchParams.get('ids');
      if (mid) return { [mid]: message(mid, mid === 'broken' ? '700' : '701') };
      return { messages: { data: [{ id: url.pathname.split('/').pop() }] } };
    };
    await recover();
    const before = await run();
    expect(before).toMatchObject({
      outcome: 'failed',
      retryVersion: expect.any(String),
    });
    expect((await list()).conversations).toMatchObject([
      { preview: 'Order healthy' },
    ]);
    fail = false;
    expect(await (await recover('retry')).json()).toEqual({ queued: true });
    expect(await run()).toMatchObject({ outcome: 'completed', details: 1 });
    expect(
      requests.filter((u) => u.pathname.endsWith('/healthy'))
    ).toHaveLength(1);
    expect((await list()).conversations).toHaveLength(2);
    const stale = await server.app
      .get(DirectMessageSyncService)
      .run(channelRetry(before));
    expect(stale.outcome).toBe('skipped');
  });

  it('checkpoints the successful prefix before throttling and resumes the same retry after a worker restart', async () => {
    let limited = true;
    graph = (url) => {
      if (url.pathname.endsWith('/conversations'))
        return url.searchParams.get('folder') === 'inbox'
          ? {
              data: ['good', 'later'].map((id) => ({
                id,
                updated_time: timestamp,
              })),
            }
          : page();
      if (limited && url.pathname.endsWith('/later'))
        return new Response('{}', {
          status: 429,
          headers: { 'retry-after': '60' },
        });
      const mid = url.searchParams.get('ids');
      return mid
        ? { [mid]: message(mid, mid === 'good' ? '701' : '702') }
        : { messages: { data: [{ id: url.pathname.split('/').pop() }] } };
    };
    await recover();
    const result = await run();
    expect(result.outcome).toBe('throttled');
    const again = channelRetry(result);
    const worker = server.app.get(DirectMessageSyncService);
    // The same Temporal activity can be re-delivered after it claims its rows.
    await server.db.directMessageSync.updateMany({
      where: { integrationId: id },
      data: {
        status: 'running',
        syncSeq: { increment: 1 },
        recoveryRunId: again.correlationId,
      },
    });
    limited = false;
    vi.setSystemTime(Date.now() + 61_000);
    try {
      expect((await worker.run(again)).outcome).toBe('completed');
      expect(requests.filter((u) => u.pathname.endsWith('/good'))).toHaveLength(
        1
      );
      expect((await list()).conversations).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a queued manual retry if automatic recovery finishes first', async () => {
    graph = () => new Response('{}', { status: 503 });
    await recover();
    const first = await run();
    const automatic = channelRetry(first);
    expect(await (await recover('retry')).json()).toEqual({ queued: true });
    graph = () => page();
    const worker = server.app.get(DirectMessageSyncService);
    expect((await worker.run(automatic)).outcome).toBe('completed');
    requests.length = 0;
    expect((await run()).outcome).toBe('skipped');
    expect(requests).toHaveLength(0);
  });

  it('ends the history indicator without importing a mismatched correspondent', async () => {
    graph = (url) =>
      url.pathname.endsWith('/conversations')
        ? page('thread')
        : url.searchParams.has('ids')
        ? { m: message('m') }
        : { messages: { data: [{ id: 'm' }] } };
    await recover();
    await run();
    const row = (await list()).conversations[0];
    await recover('detail&conversationId=' + row.id);
    graph = (url) =>
      url.searchParams.has('ids')
        ? { other: message('other', '800') }
        : { messages: { data: [{ id: 'other' }] } };
    await run();
    const result = await history(row.id);
    expect(result.conversation.recoveryStatus).toBe('failed');
    expect(result.messages).toHaveLength(1);
  });

  it('honors Retry-After across manual retries and reports remaining time', async () => {
    graph = () =>
      new Response('{}', { status: 429, headers: { 'Retry-After': '90' } });
    await recover();
    const result = await run();
    expect(result.outcome).toBe('throttled');
    expect(result.retryAfterMs).toBeGreaterThan(88_000);
    expect(result.retryAfterMs).toBeLessThanOrEqual(90_000);
    expect((await list()).sync[0]).toMatchObject({
      error: 'throttled',
      retryAt: expect.any(String),
    });
    expect(await (await recover('retry')).json()).toEqual({ queued: false });
    expect(requests).toHaveLength(1);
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
            !linked || url.searchParams.get('folder') === 'inbox'
              ? 'topic'
              : undefined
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
  it('retains page one on interruption, resumes only failed folders immediately, and replays an expired cursor', async () => {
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
    const now = Date.now();
    try {
      retry = true;
      seen.length = 0;
      const retries = await Promise.all([recover('retry'), recover('retry')]);
      expect(await Promise.all(retries.map((r) => r.json()))).toEqual(
        expect.arrayContaining([{ queued: true }, { queued: false }])
      );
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
    expect(await (await recover(detail)).json()).toMatchObject({
      queued: true,
      historyRequestedAt: expect.any(Number),
    });
    expect(jobs[0].args[0]).toMatchObject({ conversationId: row.id });
    expect((await history(row.id)).conversation.recoveryStatus).toBe('running');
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
    expect(stored.conversation.recoveryStatus).toBe('completed');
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
