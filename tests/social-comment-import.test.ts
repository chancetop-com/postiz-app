import 'reflect-metadata';
import type { Discussion } from '@gitroom/helpers/utils/social-comments';
import { AutomationsController } from '@gitroom/backend/api/routes/automations.controller';
import { expandPosts } from '@gitroom/helpers/utils/posts.list.minify';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { ThrottlerModule } from '@nestjs/throttler';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
import { dmDatabase, type InboxHarness } from './direct-message-harness';
import {
  graph,
  instagram,
  startComments,
  subscriptionDenied,
  commentJobs,
  scheduleComments,
} from './social-comment-harness';

describe.runIf(!!dmDatabase)('Import subscribed comment history', () => {
  const prefix = Date.now().toString();
  let inbox: InboxHarness;
  let worker: SocialCommentImportActivity;

  beforeAll(async () => {
    inbox = await startComments({
      imports: [ThrottlerModule.forRoot([{ ttl: 3600000, limit: 1000 }])],
      controllers: [PostsController, AutomationsController],
      providers: [PostsService, PostsRepository],
    });
    worker = inbox.app.get(SocialCommentImportActivity);
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '');
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  async function channel(id: string, respond: (url: URL) => unknown) {
    const account = prefix + id;
    const shop = await instagram(inbox, account);
    let subscribed = true;
    const requests = graph((url) => {
      if (!subscribed && url.searchParams.has('subscribed_fields'))
        return subscriptionDenied();
      if (url.pathname.endsWith('/me')) return { user_id: account };
      if (url.pathname.endsWith('/subscribed_apps'))
        return {
          data: [
            {
              id: '808',
              subscribed_fields: subscribed ? ['comments'] : ['mentions'],
            },
          ],
        };
      return respond(url);
    });
    const read = async (path: string) => {
      const response = await shop.http(shop.path + path);
      expect(response.status).toBe(200);
      return response.json();
    };
    const pending = async () =>
      (await commentJobs(worker)).find((job) => job.integrationId === shop.id);
    return {
      ...shop,
      account,
      requests,
      read,
      pending,
      setSubscription: (value: boolean) => {
        subscribed = value;
      },
    };
  }

  const recent = new Date(Date.now() - 86400000).toISOString();

  it('starts only after verifying the comment subscription and publishes the first directory page immediately', async () => {
    const shop = await channel('171', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return { data: [{ id: '801', caption: 'Native', timestamp: recent }] };
    });
    shop.setSubscription(false);
    expect(await shop.read('capabilities')).toMatchObject({
      read: true,
      mode: 'on-demand',
    });
    expect(await shop.pending()).toBeUndefined();

    shop.setSubscription(true);
    expect(await shop.read('capabilities')).toMatchObject({ mode: 'archive' });
    const job = await shop.pending();
    expect(job).toBeDefined();
    await worker.importSocialComments(job!);
    expect((await shop.read('posts')).rows).toMatchObject([
      { id: '801', caption: 'Native' },
    ]);
    expect(
      shop.requests
        .filter((u) => u.pathname.endsWith('/me/media'))
        .map((u) => u.searchParams.get('limit'))
    ).toEqual(['20']);

    shop.setSubscription(false);
    await shop.read('capabilities');
    expect(await shop.pending()).toBeUndefined();
    const before = shop.requests.length;
    await worker.importSocialComments(job!);
    expect(shop.requests).toHaveLength(before);
  });

  const old = new Date(Date.now() - 60 * 86400000).toISOString();
  const paging = (after: string) => ({ next: 'untrusted', cursors: { after } });
  type Shop = Awaited<ReturnType<typeof channel>>;
  async function connect(shop: Shop) {
    await shop.read('capabilities');
    const job = await shop.pending();
    expect(job).toBeDefined();
    return job!;
  }
  async function drain(job: Awaited<ReturnType<typeof connect>>) {
    for (let i = 0; i < 30; i++)
      if (!(await worker.importSocialComments(job))) return;
    throw Error('Import never reached the last page');
  }
  function deliver(shop: Shop, value: unknown) {
    return inbox.deliver(
      {
        object: 'instagram',
        entry: [
          { id: shop.account, time: Date.now(), field: 'comments', value },
        ],
      },
      'instagram',
      'local-instagram'
    );
  }

  it('pauses queued imports and ignores signed comments without erasing saved work while Meta is off', async () => {
    const shop = await channel('17301', ({ pathname }) => {
      if (
        pathname.endsWith('/801/comments') ||
        pathname.endsWith('/899/comments')
      )
        return { data: [] };
      if (pathname.endsWith('/me/media'))
        return {
          data: [{ id: '899', timestamp: recent, caption: 'After restart' }],
        };
    });
    const job = await connect(shop);
    const comment = {
      text: 'Question',
      timestamp: recent,
      from: { id: '555' },
      media: {
        id: '801',
        caption: 'Sale',
        owner: { id: shop.account },
        timestamp: recent,
      },
    };
    await deliver(shop, { ...comment, id: '701' });
    const list = 'discussions?generation=' + job.generation;
    expect((await shop.read(list)).rows).toMatchObject([{ id: '701' }]);
    const before = shop.requests.length;
    vi.stubEnv('META_COMMENTS_ENABLED', 'false');
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    try {
      expect(await shop.pending()).toBeUndefined();
      await worker.importSocialComments(job);
      expect((await deliver(shop, { ...comment, id: '702' })).status).toBe(200);
      expect((await shop.http(shop.path + list)).status).toBe(403);
      expect(shop.requests).toHaveLength(before);
    } finally {
      vi.stubEnv('META_COMMENTS_ENABLED', '1');
      vi.stubEnv('TIKTOK_COMMENTS_ENABLED', undefined);
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    }
    expect((await shop.read(list)).rows).toMatchObject([{ id: '701' }]);
    expect(await shop.pending()).toMatchObject({ generation: job.generation });
    await drain(job);
    expect((await shop.read('posts')).rows).toContainEqual(
      expect.objectContaining({ id: '899', caption: 'After restart' })
    );
  });

  it('delivers an old-post event during backfill and imports recent first pages before older history and short-page continuations', async () => {
    const native = { id: '802', timestamp: recent, caption: 'No comments yet' };
    const older = { id: '803', timestamp: old, caption: '60 days ago' };
    const live = {
      id: '710',
      text: 'Sale still on?',
      timestamp: new Date().toISOString(),
      media: older,
    };
    const shop = await channel('172', ({ pathname, searchParams }) => {
      const after = searchParams.get('after');
      if (pathname.endsWith('/me/media'))
        return after === 'next-media'
          ? { data: [native] }
          : {
              data: [older, { id: '801', timestamp: recent }],
              paging: paging('next-media'),
            };
      if (pathname.endsWith('/801/comments'))
        return after === 'more'
          ? {
              data: [
                {
                  id: '702',
                  text: 'Earlier',
                  timestamp: old,
                  replies: { data: [] },
                },
              ],
            }
          : {
              data: [
                {
                  id: '701',
                  text: 'First batch',
                  timestamp: recent,
                  replies: { data: [] },
                },
              ],
              paging: paging('more'),
            };
      if (pathname.endsWith('/802/comments')) return { data: [] };
      if (pathname.endsWith('/803/comments'))
        return {
          data: [
            {
              id: '709',
              text: 'History',
              timestamp: recent,
              replies: { data: [] },
            },
            { ...live, replies: { data: [] } },
          ],
        };
    });
    const job = await connect(shop);
    await worker.importSocialComments(job);
    await worker.importSocialComments(job);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { root: { text: 'First batch' } },
    ]);
    expect((await deliver(shop, live)).status).toBe(200);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '710' },
      { id: '701' },
    ]);
    await drain(job);
    expect(await shop.pending()).toBeUndefined();
    expect((await shop.read('posts')).rows).toHaveLength(3);
    expect(
      (await shop.read('discussions')).rows
        .map((row: { id: string }) => row.id)
        .sort()
    ).toEqual(['701', '702', '709', '710']);
    const requests = shop.requests.filter((u) =>
      u.pathname.endsWith('/comments')
    );
    expect(requests).toHaveLength(4);
    expect(
      requests.slice(0, 2).map((u) => u.pathname.split('/').at(-2))
    ).toEqual(['801', '802']);
    expect(requests.every((u) => u.searchParams.get('limit') === '50')).toBe(
      true
    );
    expect(
      shop.requests.filter((u) => u.pathname.endsWith('/me/media'))
    ).toHaveLength(2);
  });

  it('archives every included reply, continues short reply pages independently and checks missing expansions', async () => {
    const replies = Array.from({ length: 23 }, (_, i) => ({
      id: String(900 + i),
      text: 'Answer ' + i,
      timestamp: new Date(Date.parse(recent) + i).toISOString(),
    }));
    const shop = await channel('173', ({ pathname, searchParams }) => {
      if (pathname.endsWith('/me/media'))
        return { data: [{ id: '801', timestamp: recent }] };
      if (pathname.endsWith('/801/comments'))
        return {
          data: [
            {
              id: '700',
              timestamp: recent,
              replies: { data: replies.slice(0, 21), paging: paging('part2') },
            },
            { id: '701', timestamp: old },
          ],
        };
      if (pathname.endsWith('/700/replies'))
        return searchParams.get('after') === 'part2'
          ? { data: [replies[21]], paging: paging('part3') }
          : { data: [replies[22]] };
      if (pathname.endsWith('/701/replies')) return { data: [] };
    });
    const job = await connect(shop);
    await worker.importSocialComments(job);
    await worker.importSocialComments(job);
    const page = await shop.read('discussions');
    expect(page.rows[0].replies).toHaveLength(20);
    expect(page.rows[0].repliesComplete).toBe(false);
    const continuation =
      'replies?cursor=' + encodeURIComponent(page.rows[0].replyCursor);
    expect((await shop.read(continuation)).rows).toMatchObject([
      { id: '920', parentId: '700' },
    ]);
    await drain(job);
    expect((await shop.read(continuation)).rows).toMatchObject([
      { id: '920' },
      { id: '921' },
      { id: '922', rootId: '700' },
    ]);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { repliesComplete: true },
      { repliesComplete: true },
    ]);
    const reads = shop.requests.filter((u) => u.pathname.endsWith('/replies'));
    expect(reads.every((u) => u.searchParams.get('limit') === '25')).toBe(true);
    expect(reads.map((u) => u.searchParams.get('after'))).toEqual(
      expect.arrayContaining(['part2', 'part3', null])
    );
    expect(reads).toHaveLength(3);
  });

  it('joins published releases to event or directory posts and checks omitted releases without duplicating calendar items', async () => {
    const shop = await channel('174', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            { id: '801', timestamp: recent },
            { id: '802', timestamp: recent },
          ],
        };
      if (pathname.endsWith('/803'))
        return { id: '803', caption: 'Release only', timestamp: recent };
      if (pathname.endsWith('/comments')) return { data: [] };
    });
    const release = (releaseId: string) => ({
      releaseId,
      group: releaseId,
      content: 'Campaign',
      publishDate: new Date(recent),
      integrationId: shop.id,
      organizationId: shop.organization.id,
      state: 'PUBLISHED' as const,
    });
    const published = await inbox.db.post.create({ data: release('801') });
    const omitted = await inbox.db.post.create({ data: release('803') });
    await inbox.db.post.create({ data: { ...release('802'), state: 'DRAFT' } });
    const calendar = async () => {
      const response = await shop.http(
        '/posts?startDate=' + old + '&endDate=' + new Date().toISOString()
      );
      expect(response.status).toBe(200);
      return expandPosts(await response.json()).posts;
    };
    const before = await calendar();
    expect(before).toHaveLength(3);
    const job = await connect(shop);
    await deliver(shop, {
      id: '720',
      timestamp: recent,
      text: 'From a visitor',
      media: { id: '801', timestamp: recent },
    });
    await drain(job);
    const posts = (await shop.read('posts')).rows;
    expect(posts).toHaveLength(3);
    expect(posts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: '801',
          source: 'postiz',
          calendarPostId: published.id,
        }),
        expect.objectContaining({ id: '802', source: 'native' }),
        expect.objectContaining({
          id: '803',
          source: 'postiz',
          calendarPostId: omitted.id,
          caption: 'Release only',
        }),
      ])
    );
    expect(await calendar()).toEqual(before);
    expect(
      shop.requests.filter((u) => u.pathname.endsWith('/801/comments'))
    ).toHaveLength(1);
  });

  it('recovers a failed webhook lookup after import without another delivery or directory scan', async () => {
    let unavailable = true;
    const shop = await channel('175', ({ pathname }) => {
      if (pathname.endsWith('/me/media')) return { data: [] };
      if (pathname.endsWith('/731')) {
        if (unavailable)
          return Response.json(
            { error: { is_transient: true } },
            { status: 503 }
          );
        return { id: '731', text: 'Recovered visitor', timestamp: recent };
      }
    });
    await drain(await connect(shop));
    expect(await shop.pending()).toBeUndefined();
    await deliver(shop, {
      id: '731',
      media: { id: '801', caption: 'Event only' },
    });
    unavailable = false;
    const job = await shop.pending();
    expect(job).toBeDefined();
    await drain(job!);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '731', root: { text: 'Recovered visitor' } },
    ]);
    expect(await shop.pending()).toBeUndefined();
    expect(
      shop.requests.filter((u) => u.pathname.endsWith('/me/media'))
    ).toHaveLength(1);
  });

  it('keeps the last committed page through a failed continuation and resumes only that cursor after a restart', async () => {
    let unavailable = true;
    const shop = await channel('176', ({ pathname, searchParams }) => {
      if (pathname.endsWith('/me/media'))
        return { data: [{ id: '810', timestamp: recent }] };
      if (pathname.endsWith('/810/comments')) {
        if (!searchParams.has('after'))
          return {
            data: [{ id: '720', timestamp: recent, replies: { data: [] } }],
            paging: paging('again'),
          };
        if (unavailable)
          return Response.json(
            { error: { is_transient: true } },
            { status: 503 }
          );
        return { data: [{ id: '721', timestamp: old, replies: { data: [] } }] };
      }
    });
    const job = await connect(shop);
    await drain(job);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '720' },
    ]);
    expect(
      shop.requests.filter((u) => u.searchParams.get('after') === 'again')
    ).toHaveLength(1);
    unavailable = false;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 120000);
    const restarted = await startComments();
    try {
      const next = restarted.app.get(SocialCommentImportActivity);
      const jobs = await commentJobs(next);
      expect(jobs).toContainEqual(job);
      await next.importSocialComments(job);
    } finally {
      await restarted.close();
      vi.useRealTimers();
    }
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '720' },
      { id: '721' },
    ]);
    expect(
      shop.requests
        .filter((u) => u.pathname.endsWith('/810/comments'))
        .map((u) => u.searchParams.get('after'))
    ).toEqual([null, 'again', 'again']);
  });

  it('coalesces concurrent jobs and drops an in-flight response after the subscription is revoked', async () => {
    let started!: () => void;
    const requested = new Promise<void>((resolve) => {
      started = resolve;
    });
    let release!: () => void;
    const response = new Promise<void>((resolve) => {
      release = resolve;
    });
    const shop = await channel('177', async ({ pathname }) => {
      if (pathname.endsWith('/me/media')) {
        started();
        await response;
        return { data: [{ id: '850', timestamp: recent }] };
      }
    });
    const job = await connect(shop);
    const first = worker.importSocialComments(job);
    await requested;
    const duplicate = worker.importSocialComments(job);
    shop.setSubscription(false);
    await shop.read('capabilities');
    release();
    await Promise.all([first, duplicate]);
    shop.setSubscription(true);
    await shop.read('capabilities');
    expect((await shop.read('posts')).rows).toEqual([]);
    expect(
      shop.requests.filter((u) => u.pathname.endsWith('/me/media'))
    ).toHaveLength(1);
    expect(await shop.pending()).toEqual(job);
  });

  it('prioritizes an expanded discussion and a newly active one over other unfinished chains', async () => {
    const shop = await channel('178', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return { data: [{ id: '820', timestamp: recent }] };
      if (pathname.endsWith('/820/comments'))
        return {
          data: ['700', '701', '702'].map((id) => ({
            id,
            timestamp: old,
            replies: {
              data:
                id === '702'
                  ? Array.from({ length: 21 }, (_, n) => ({
                      id: String(900 + n),
                      timestamp: recent,
                    }))
                  : [],
              paging: paging('cursor-' + id),
            },
          })),
        };
      if (pathname.endsWith('/replies')) return { data: [] };
    });
    const job = await connect(shop);
    await worker.importSocialComments(job);
    await worker.importSocialComments(job);
    await deliver(shop, {
      id: '810',
      parent_id: '701',
      timestamp: recent,
      text: 'Another question',
      media: { id: '820' },
    });
    const page = await shop.read('discussions');
    await shop.read(
      'replies?cursor=' + encodeURIComponent(page.rows[0].replyCursor)
    );
    for (
      let i = 0;
      i < 5 && !shop.requests.some((u) => u.pathname.endsWith('/replies'));
      i++
    ) {
      await worker.importSocialComments(job);
    }
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '702', repliesComplete: true },
      { id: '701', repliesComplete: false },
      { id: '700', repliesComplete: false },
    ]);
    await worker.importSocialComments(job);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '702', repliesComplete: true },
      { id: '701', repliesComplete: true },
      { id: '700', repliesComplete: false },
    ]);
    await drain(job);
  });

  it('stops pending reads when the provider confirms that comment consent has been lost', async () => {
    const shop = await channel('179', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return Response.json(
          {
            error: {
              code: 200,
              message: 'Requires instagram_business_manage_comments',
            },
          },
          { status: 403 }
        );
    });
    const job = await connect(shop);
    await worker.importSocialComments(job);
    expect(await shop.pending()).toBeUndefined();
    await worker.importSocialComments(job);
    expect(
      shop.requests.filter((u) => u.pathname.endsWith('/me/media'))
    ).toHaveLength(1);
  });

  it('saves a full expanded Instagram page even when it spans many local batches', async () => {
    const shop = await channel('1710', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return { data: [{ id: '820', timestamp: recent }] };
      if (pathname.endsWith('/820/comments'))
        return {
          data: Array.from({ length: 50 }, (_, root) => ({
            id: String(700 + root),
            timestamp: old,
            replies: {
              data: Array.from({ length: 25 }, (_, reply) => ({
                id: String(10000 + 25 * root + reply),
                timestamp: recent,
                text: 'Included',
              })),
            },
          })),
        };
    });
    await drain(await connect(shop));
    const first = await shop.read('discussions');
    expect(first.rows).toHaveLength(20);
    const second = await shop.read(
      'discussions?cursor=' + encodeURIComponent(first.cursor)
    );
    const last = await shop.read(
      'discussions?cursor=' + encodeURIComponent(second.cursor)
    );
    expect(last.rows).toHaveLength(10);
    expect(last.rows[9].replies).toHaveLength(20);
    expect(
      (
        await shop.read(
          'replies?cursor=' + encodeURIComponent(last.rows[9].replyCursor)
        )
      ).rows
    ).toHaveLength(5);
    expect(await shop.pending()).toBeUndefined();
    expect(
      shop.requests.filter((u) => u.pathname.endsWith('/820/comments'))
    ).toHaveLength(1);
  }, 60000);

  it('links late receipts and keeps active automation quiet through import and recovery of expired access', async () => {
    let recovered = false;
    const shop = await channel('1711', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [{ id: '891', owner: { id: shop.account }, timestamp: recent }],
        };
      if (pathname.endsWith('/891/comments'))
        return {
          data: [
            {
              id: recovered ? '723' : '721',
              text: 'guide',
              from: { id: '502' },
              timestamp: recent,
              replies: { data: [] },
            },
          ],
        };
      // A missing list item is still readable by ID after reauthorization.
      if (pathname.endsWith('/721'))
        return {
          id: '721',
          text: 'guide',
          from: { id: '502' },
          timestamp: recent,
        };
      if (pathname.endsWith('/892/comments')) return { data: [] };
    });
    const job = await connect(shop);
    await deliver(shop, {
      id: '722',
      text: 'live',
      timestamp: recent,
      media: { id: '892', timestamp: recent },
    });
    const org = shop.organization.id;
    const automation = await inbox.db.automation.create({
      data: {
        organizationId: org,
        name: 'Guide',
        platform: 'instagram-standalone',
        channels: [shop.id],
        data: JSON.stringify({
          trigger: { match: 'any' },
          reply: ['Thanks!'],
          dm: ['Guide'],
        }),
      },
    });
    const publish = (releaseId: string) =>
      inbox.db.post.create({
        data: {
          organizationId: org,
          integrationId: shop.id,
          group: releaseId,
          content: 'Campaign',
          publishDate: new Date(recent),
          state: 'PUBLISHED',
          releaseId,
          automationId: automation.id,
        },
      });
    const campaign = await publish('891');
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'local-trigger');
    try {
      await drain(job);
      const late = await publish('892');
      const posts = await shop.read('posts');
      expect(posts.rows).toContainEqual(
        expect.objectContaining({
          id: '892',
          calendarPostId: late.id,
          source: 'postiz',
        })
      );
      expect((await shop.read('discussions')).rows).toHaveLength(2);
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { refreshNeeded: true },
      });
      expect(await shop.read('capabilities')).toMatchObject({
        read: false,
        reason: 'expired',
      });
      shop.setSubscription(false);
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { refreshNeeded: false },
      });
      expect(await shop.read('capabilities')).toMatchObject({
        mode: 'on-demand',
      });
      expect(await shop.pending()).toBeUndefined();
      shop.setSubscription(true);
      recovered = true;
      await shop.read('capabilities');
      expect(await shop.pending()).toEqual(job);
      await drain(job);
      expect((await shop.read('discussions')).rows).toHaveLength(3);
      expect(await shop.pending()).toBeUndefined();
      const runs = await shop.http('/automations/post/' + campaign.id);
      expect(runs.status).toBe(200);
      expect(await runs.json()).toMatchObject({
        runs: [],
        stats: { queued: 0, sent: 0 },
      });
      expect(
        shop.requests.filter((url) => url.pathname.endsWith('/721'))
      ).toHaveLength(1);
      expect(
        shop.requests.every((url) =>
          /\/(me|subscribed_apps|comments|media|721)$/.test(url.pathname)
        )
      ).toBe(true);
    } finally {
      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '');
    }
  });

  it('skips an explicitly inaccessible release while continuing unrelated history', async () => {
    const shop = await channel('1712', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return { data: [{ id: '811', timestamp: old }] };
      if (pathname.endsWith('/810'))
        return Response.json(
          {
            error: { code: 100, error_subcode: 33 },
          },
          { status: 400 }
        );
      if (pathname.endsWith('/811/comments'))
        return {
          data: [
            {
              id: '799',
              text: 'Earlier visitor',
              timestamp: old,
              replies: { data: [] },
            },
          ],
        };
    });
    await inbox.db.post.create({
      data: {
        organizationId: shop.organization.id,
        integrationId: shop.id,
        group: '810',
        content: 'Private',
        state: 'PUBLISHED',
        releaseId: '810',
        publishDate: new Date(recent),
      },
    });
    await drain(await connect(shop));
    expect((await shop.read('posts')).rows).toMatchObject([{ id: '811' }]);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '799' },
    ]);
    expect(await shop.pending()).toBeUndefined();
  });

  it('preserves an edit delivered while an older provider page is in flight', async () => {
    let started!: () => void;
    const loading = new Promise<void>((resolve) => {
      started = resolve;
    });
    let release!: () => void;
    const response = new Promise<void>((resolve) => {
      release = resolve;
    });
    const shop = await channel('1713', async ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return { data: [{ id: '812', timestamp: recent }] };
      if (pathname.endsWith('/812/comments')) {
        started();
        await response;
        return {
          data: [
            {
              id: '771',
              text: 'Prior',
              timestamp: recent,
              replies: { data: [] },
            },
          ],
        };
      }
    });
    const job = await connect(shop);
    await worker.importSocialComments(job);
    const page = worker.importSocialComments(job);
    await loading;
    const edit = {
      id: shop.account,
      time: Math.floor((Date.now() - 3000) / 1000),
      field: 'comments',
      value: {
        verb: 'edit',
        id: '771',
        media: { id: '812' },
        text: 'Changed',
        timestamp: recent,
      },
    };
    await inbox.deliver(
      { object: 'instagram', entry: [edit] },
      'instagram',
      'local-instagram'
    );
    release();
    await page;
    await drain(job);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '771', root: { text: 'Changed' } },
    ]);
  });

  it('seeds the initial visitor from embedded replies and leaves completed work closed on subsequent import pages', async () => {
    const shop = await channel('1714', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [{ id: '810', timestamp: recent, owner: { id: shop.account } }],
        };
      if (pathname.endsWith('/810/comments'))
        return {
          data: [
            {
              id: '730',
              timestamp: old,
              from: { id: '555' },
              replies: {
                data: [
                  {
                    id: '731',
                    text: 'Second question',
                    timestamp: recent,
                    from: { id: '555' },
                  },
                ],
                paging: paging('later'),
              },
            },
          ],
        };
      if (pathname.endsWith('/730/replies'))
        return {
          data: [
            { id: '732', text: 'History', timestamp: old, from: { id: '556' } },
          ],
        };
    });
    const job = await connect(shop);
    await worker.importSocialComments(job);
    await worker.importSocialComments(job);
    const [first] = (await shop.read('discussions')).rows;
    expect(first.handling.lastSeenVisitorCommentId).toBe('731');
    const change = await shop.http(shop.path + 'handling', {
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        generation: first.handling.generation,
        discussionId: first.id,
        handled: true,
        lastSeenVisitorCommentId: '731',
      }),
    });
    expect(await change.json()).toEqual({ changed: 1, skipped: 0 });
    await drain(job);
    expect((await shop.read('discussions')).rows).toMatchObject([
      {
        handling: { handled: true, lastSeenVisitorCommentId: '731' },
        replies: [{ id: '732' }, { id: '731' }],
      },
    ]);
  });

  it('respects the latest reset on a throttled continuation while the prior page remains readable', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const reset = Math.ceil(Date.now() / 1000) * 1000 + 900000;
    const shop = await channel('181', ({ pathname, searchParams }) => {
      if (!pathname.endsWith('/me/media')) return { data: [] };
      if (!searchParams.has('after'))
        return {
          data: [{ id: '810', timestamp: recent }],
          paging: paging('limited'),
        };
      if (Date.now() < reset)
        return Response.json(
          {},
          {
            status: 429,
            headers: {
              'Retry-After': '120',
              'X-RateLimit-Reset': String(reset / 1000),
            },
          }
        );
      return { data: [{ id: '811', timestamp: old }] };
    });
    const job = await connect(shop);
    await drain(job);
    vi.setSystemTime(reset - 1);
    await drain(job);
    const reads = () =>
      shop.requests
        .filter((url) => url.pathname.endsWith('/me/media'))
        .map((url) => url.searchParams.get('after'));
    expect(reads()).toEqual([null, 'limited']);
    expect((await shop.read('posts')).rows).toMatchObject([{ id: '810' }]);
    vi.setSystemTime(reset);
    await drain(job);
    expect(reads()).toEqual([null, 'limited', 'limited']);
    expect((await shop.read('posts')).rows).toHaveLength(2);
  });

  it('ends the run after four rate-limited calls with 1, 2, 4 minute gaps even across restart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const sent: number[] = [];
    const shop = await channel('182', ({ pathname }) => {
      if (pathname.endsWith('/me/media')) {
        sent.push((Date.now() - start) / 60000);
        return { error: { code: 80002 } };
      }
    });
    const job = await connect(shop);
    await worker.importSocialComments(job);
    vi.setSystemTime(start + 60000);
    await Promise.all([
      worker.importSocialComments(job),
      worker.importSocialComments(job),
    ]);
    const restarted = await startComments();
    try {
      const next = restarted.app.get(SocialCommentImportActivity);
      for (const minute of [2, 3, 4, 6, 7, 11, 17]) {
        vi.setSystemTime(start + minute * 60000);
        await next.importSocialComments(job);
      }
      expect(sent).toEqual([0, 1, 3, 7]);
      expect(await commentJobs(next)).not.toContainEqual(job);
    } finally {
      await restarted.close();
    }
  });

  it('shares an account cooldown with required event lookups and accepts complete events while other accounts progress', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const shop = await channel('183', ({ pathname }) => {
      if (pathname.endsWith('/me/media') && Date.now() === start)
        return Response.json(
          { error: { code: 80002 } },
          {
            headers: {
              'Retry-After': new Date(start + 120000).toUTCString(),
              'X-Business-Use-Case-Usage': JSON.stringify({
                [shop.account]: [
                  { type: 'instagram', estimated_time_to_regain_access: 3 },
                ],
              }),
            },
          }
        );
      if (pathname.endsWith('/730'))
        return { id: '730', text: 'Looked up', timestamp: recent };
      return { data: [] };
    });
    const job = await connect(shop);
    await worker.importSocialComments(job);
    const media = { id: '813', timestamp: recent };
    const missing = { id: '730', media };
    await deliver(shop, missing);
    await deliver(shop, missing);
    await deliver(shop, {
      id: '731',
      media,
      text: 'Live message',
      timestamp: recent,
    });
    expect((await shop.read('discussions')).rows).toContainEqual(
      expect.objectContaining({ id: '731' })
    );
    const original = fetch;
    const other = await channel('184', () => ({ data: [] }));
    await drain(await connect(other));
    expect(await other.pending()).toBeUndefined();
    vi.stubGlobal('fetch', original);
    vi.setSystemTime(start + 179999);
    await drain(job);
    const lookups = () =>
      shop.requests.filter((url) => url.pathname.endsWith('/730'));
    expect(lookups()).toHaveLength(0);
    vi.setSystemTime(start + 180000);
    await worker.importSocialComments(job);
    expect(lookups()).toHaveLength(1);
    expect((await shop.read('discussions')).rows).toContainEqual(
      expect.objectContaining({
        id: '730',
        root: expect.objectContaining({ text: 'Looked up' }),
      })
    );
  });

  it('coalesces replayed lookups and preserves the attempt budget after the worker loses a lease', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const sent: number[] = [];
    let finish!: () => void;
    let began!: () => void;
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    const released = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const shop = await channel('185', async ({ pathname }) => {
      if (!pathname.endsWith('/735')) return { data: [] };
      sent.push((Date.now() - start) / 60000);
      if (sent.length === 1) {
        began();
        await released;
      }
      return Response.json({}, { status: 429 });
    });
    const job = await connect(shop);
    await drain(job);
    const missing = { id: '735', media: { id: '818', timestamp: recent } };
    const first = deliver(shop, missing);
    await started;
    try {
      await deliver(shop, missing);
      for (const minute of [2, 3, 4, 6, 8, 20]) {
        vi.setSystemTime(start + minute * 60000);
        await worker.importSocialComments(job);
      }
      expect(sent).toEqual([0, 2, 4, 8]);
      expect(await shop.pending()).toBeUndefined();
    } finally {
      finish();
      await first;
    }
  });

  it('fences a lost page lease before the request leaves the worker', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const sent: number[] = [];
    let finish!: () => void;
    let began!: () => void;
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    const released = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const shop = await channel('186', async ({ pathname }) => {
      if (!pathname.endsWith('/me/media')) return { data: [] };
      sent.push((Date.now() - start) / 60000);
      if (sent.length === 1) {
        began();
        await released;
      }
      return Response.json({}, { status: 429 });
    });
    const job = await connect(shop);
    const first = worker.importSocialComments(job);
    await started;
    try {
      for (const minute of [3, 4, 5, 6, 7, 8, 9, 20]) {
        vi.setSystemTime(start + minute * 60000);
        await worker.importSocialComments(job);
      }
      expect(sent).toEqual([0, 3, 5, 9]);
      expect(await shop.pending()).toBeUndefined();
    } finally {
      finish();
      await first;
    }
  });

  it('does not throttle the account or retry an invalid parameter as a temporary error', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const shop = await channel('187', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            { id: '820', timestamp: recent },
            { id: '821', timestamp: recent },
          ],
        };
      if (pathname.endsWith('/820/comments'))
        return Response.json(
          { error: { code: 100, message: 'Invalid parameter' } },
          { status: 400 }
        );
      return { data: [] };
    });
    const job = await connect(shop);
    await drain(job);
    vi.setSystemTime(Date.now() + 600000);
    await drain(job);
    expect(
      shop.requests.filter((url) => url.pathname.endsWith('/820/comments'))
    ).toHaveLength(1);
    expect(
      shop.requests.filter((url) => url.pathname.endsWith('/821/comments'))
    ).toHaveLength(1);
    expect(await shop.pending()).toBeUndefined();
  });

  it('puts a due lookup ahead of another channel’s long import in the same app', async () => {
    const backlog = await channel('188', () => ({ data: [] }));
    const earlier = await connect(backlog);
    const current = await channel('189', ({ pathname }) =>
      pathname.endsWith('/732')
        ? Response.json({}, { status: 503 })
        : { data: [] }
    );
    const urgent = await connect(current);
    await deliver(current, {
      id: '732',
      media: { id: '820', timestamp: recent },
    });
    const lookups = await commentJobs(worker, ['instagram-standalone'], true);
    expect(lookups).toContainEqual(urgent);
    expect(lookups).not.toContainEqual(earlier);
    const pages = await commentJobs(worker, ['instagram-standalone']);
    expect(pages).toContainEqual(earlier);
    expect(await commentJobs(worker, ['facebook'])).not.toContainEqual(earlier);
  });

  it('gives each competing import one page before dispatching any continuation', async () => {
    const first = await connect(await channel('1891', () => undefined));
    const second = await connect(await channel('1892', () => undefined));
    const reads = graph(({ searchParams }) =>
      searchParams.has('after')
        ? { data: [] }
        : { data: [], paging: paging('next') }
    );
    const { importCommentPages } = await import(
      '@gitroom/orchestrator/workflows/social-comment-round'
    );
    const jobs = [first, second];
    expect(await importCommentPages(worker, jobs)).toBe(true);
    expect(reads.map((url) => url.searchParams.get('after'))).toEqual([
      null,
      null,
    ]);
    await importCommentPages(worker, jobs);
    expect(reads.map((url) => url.searchParams.get('after'))).toEqual([
      null,
      null,
      'next',
      'next',
    ]);
  });

  it('resumes an exhausted continuation on restored consent alongside a distinct fresh directory', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    let available = false;
    const shop = await channel('1893', ({ pathname, searchParams }) => {
      if (!pathname.endsWith('/me/media')) return { data: [] };
      if (!searchParams.has('after'))
        return available
          ? {
              data: [
                {
                  id: '889',
                  caption: 'Just published',
                  timestamp: new Date().toISOString(),
                },
              ],
            }
          : { data: [], paging: paging('saved') };
      if (!available) return Response.json({ error: { code: 80002 } });
      return { data: [{ id: '888', caption: 'Recovered' }] };
    });
    const job = await connect(shop);
    for (const minutes of [0, 1, 3, 7]) {
      vi.setSystemTime(start + minutes * 60000);
      await drain(job);
    }
    available = true;
    vi.setSystemTime(start + 20 * 60000);
    await shop.read('capabilities');
    expect(await shop.pending()).toBeUndefined();
    const grants = async (scopes: string[]) => {
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { scopes: JSON.stringify(scopes) },
      });
      return shop.read('capabilities');
    };
    expect((await grants([])).read).toBe(false);
    expect(
      (
        await grants([
          'instagram_business_basic',
          'instagram_business_manage_comments',
        ])
      ).read
    ).toBe(true);
    expect(await shop.pending()).toEqual(job);
    await drain(job);
    expect(
      shop.requests
        .filter((url) => url.pathname.endsWith('/me/media'))
        .map((url) => url.searchParams.get('after'))
    ).toEqual([null, 'saved', 'saved', 'saved', 'saved', null, 'saved']);
    expect(
      (await shop.read('posts')).rows.map((p: { id: string }) => p.id).sort()
    ).toEqual(['888', '889']);
  });

  it.each(['routine', 'restored access'])(
    'refreshes from page one for %s during an unfinished import and keeps the old cursor',
    async (trigger) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2027-03-14T12:59:00Z'));
      let refresh = false;
      const shop = await channel(
        trigger === 'routine' ? '2091' : '2092',
        ({ pathname, searchParams }) => {
          if (pathname.endsWith('/me/media')) {
            if (searchParams.has('after'))
              return {
                data: [{ id: '820', timestamp: '2026-04-01T00:00:00Z' }],
              };
            return refresh
              ? {
                  data: [
                    {
                      id: '821',
                      owner: { id: shop.account },
                      timestamp: '2027-03-13T11:00:00Z',
                    },
                  ],
                }
              : { data: [], paging: paging('older') };
          }
          if (pathname.endsWith('/comments')) return { data: [] };
        }
      );
      const job = await connect(shop);
      await worker.importSocialComments(job);
      refresh = true;
      if (trigger === 'routine') {
        await scheduleComments(worker);
        await scheduleComments(worker);
      } else {
        for (const refreshNeeded of [true, false, false]) {
          await inbox.db.integration.update({
            where: { id: shop.id },
            data: { refreshNeeded },
          });
          await shop.read('capabilities');
        }
      }
      await drain(job);
      const cursors = shop.requests
        .filter((u) => u.pathname.endsWith('/me/media'))
        .map((u) => u.searchParams.get('after'));
      expect(cursors.filter((c) => c === null)).toHaveLength(2);
      expect(cursors.filter((c) => c === 'older')).toHaveLength(1);
      expect(
        (await shop.read('posts')).rows.map((p: { id: string }) => p.id).sort()
      ).toEqual(['820', '821']);
    }
  );

  it('starts one daily check across each Los Angeles clock change and continues after 06:00', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const at = (iso: string) =>
      vi.setSystemTime(new Date('2027-' + iso + ':00Z'));
    at('03-13T20:00');
    const shop = await channel('2001', ({ pathname }) => {
      if (pathname.endsWith('/me/media')) return { data: [] };
    });
    const job = await connect(shop);
    await drain(job);
    const dispatch = async (iso: string) => {
      at(iso);
      await scheduleComments(worker);
      if (await shop.pending()) await drain(job);
    };
    const checks = () =>
      shop.requests.filter((url) => url.pathname.endsWith('/me/media')).length;
    await dispatch('03-14T07:59'); // 23:59 PST
    expect(checks()).toBe(1);
    await dispatch('03-14T09:59');
    await dispatch('03-14T10:00'); // 03:00 PDT
    at('03-14T12:59');
    await Promise.all([scheduleComments(worker), scheduleComments(worker)]);
    at('03-14T13:01');
    if (await shop.pending()) await drain(job);
    expect(checks()).toBe(2);
    await dispatch('03-15T13:00'); // no late routine start
    expect(checks()).toBe(2);
    await dispatch('11-07T08:59'); // 01:59 PDT
    await dispatch('11-07T09:59'); // 01:59 PST
    await dispatch('11-07T13:59');
    await dispatch('11-07T13:59');
    expect(checks()).toBe(3);
    await dispatch('11-08T13:59');
    expect(checks()).toBe(4);
  });

  it('reconciles recent owned posts at exactly 30 days, including empty and omitted releases, independent of later activity', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const today = Date.parse('2027-01-10T13:59:00Z');
    const day = 86400000;
    vi.setSystemTime(today - day);
    const posts = [
      { id: '801', timestamp: new Date(today - day * 30).toISOString() },
      { id: '802', timestamp: new Date(today - day * 30 - 1).toISOString() },
      { id: '803', timestamp: new Date(today - day).toISOString() },
      { id: '804', timestamp: new Date(today - day).toISOString() },
    ];
    const shop = await channel('2002', ({ pathname }) => {
      const owner = { id: shop.account };
      if (pathname.endsWith('/me/media'))
        return {
          data: (Date.now() < today ? posts.slice(0, 2) : posts).map(
            (post) => ({
              ...post,
              owner: post.id === '804' ? { id: '2000' } : owner,
              comments_count: 0,
            })
          ),
        };
      if (pathname.endsWith('/805'))
        return { id: '805', owner, timestamp: posts[2].timestamp };
      if (pathname.endsWith('/comments'))
        return {
          data:
            pathname.endsWith('/803/comments') && Date.now() > today
              ? [
                  {
                    id: '630',
                    from: { id: '551' },
                    text: 'New comment',
                    timestamp: new Date().toISOString(),
                    replies: { data: [] },
                  },
                ]
              : [],
        };
    });
    const job = await connect(shop);
    await drain(job);
    await inbox.db.post.create({
      data: {
        releaseId: '805',
        group: 'launch',
        content: 'Campaign',
        publishDate: new Date(today - day),
        publishedAt: new Date(today - day),
        state: 'PUBLISHED',
        integrationId: shop.id,
        organizationId: shop.organization.id,
      },
    });
    await deliver(shop, {
      id: '629',
      media: posts[1],
      timestamp: new Date().toISOString(),
      text: 'Still received',
    });
    const check = async (now: number) => {
      vi.setSystemTime(now);
      shop.requests.length = 0;
      await scheduleComments(worker);
      await drain(job);
      return shop.requests
        .filter((url) => url.pathname.endsWith('/comments'))
        .map((url) => url.pathname.split('/').at(-2))
        .sort();
    };
    expect(await check(today)).toEqual(['801', '803', '805']);
    expect((await shop.read('posts')).rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: '803', source: 'native' }),
        expect.objectContaining({ id: '805', source: 'postiz' }),
      ])
    );
    expect(await check(today + day)).toEqual(['803', '805']);
    expect(
      (await shop.read('discussions')).rows
        .map((row: { id: string }) => row.id)
        .sort()
    ).toEqual(['629', '630']);
  });

  it('reopens only for a later-page visitor reply published strictly after handling and ignores duplicates after completion', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const timestamp = (hhmm: string) => '2027-05-10T' + hhmm + ':00.000Z';
    vi.setSystemTime(new Date(timestamp('10:00')));
    const shop = await channel('2003', ({ pathname, searchParams }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            {
              id: '821',
              owner: { id: shop.account },
              timestamp: timestamp('08:00'),
            },
          ],
        };
      if (pathname.endsWith('/821/comments')) {
        const root = (id: string) => ({
          id,
          from: { id: '601' },
          timestamp: timestamp('09:00'),
          text: 'Question',
          replies: { data: [], paging: paging('more') },
        });
        return searchParams.has('after')
          ? {
              data: [
                root('705'),
                root('706'),
                root('707'),
                root('708'),
                root('709'),
              ],
            }
          : { data: [root('703'), root('704')], paging: paging('later') };
      }
      if (pathname.endsWith('/replies')) {
        const i = Number(pathname.split('/').at(-2)) - 703;
        if (Date.now() === Date.parse(timestamp('10:00'))) return { data: [] };
        return {
          data: [
            {
              id: String(803 + i),
              from: { id: i === 3 ? shop.account : '601' },
              timestamp: timestamp(
                ['09:58', '10:00', '10:05', '10:06', '10:06', '10:05', '10:07'][
                  i
                ]
              ),
              hidden: i === 4,
              text: 'Follow-up',
            },
          ],
        };
      }
    });
    const job = await connect(shop);
    await drain(job);
    const handle = async (
      discussionId: string,
      lastSeenVisitorCommentId: string,
      stale = false
    ) => {
      const response = await shop.http(shop.path + 'handling', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          generation: job.generation,
          discussionId,
          lastSeenVisitorCommentId,
          handled: true,
        }),
      });
      expect(await response.json()).toEqual(
        stale ? { changed: 0, skipped: 1 } : { changed: 1, skipped: 0 }
      );
    };
    for (const id of ['703', '704', '705', '706', '707']) await handle(id, id);
    vi.setSystemTime(new Date(timestamp('10:10')));
    await handle('708', '708');
    vi.setSystemTime(new Date(timestamp('12:59')));
    await scheduleComments(worker);
    await drain(job);
    await handle('709', '709', true);
    await handle('709', '809');
    const statuses = async () =>
      (await shop.read('discussions?generation=' + job.generation)).rows;
    expect(
      (await statuses()).filter((row: Discussion) => !row.handling?.handled)
    ).toMatchObject([
      {
        id: '705',
        handling: {
          lastSeenVisitorCommentId: '805',
          unhandledSince: timestamp('12:59'),
          changedBy: null,
        },
        replies: [{ id: '805' }],
      },
    ]);
    await handle('705', '805');
    vi.setSystemTime(Date.now() + 86400000);
    await scheduleComments(worker);
    await drain(job);
    expect(
      (await statuses()).filter((row: Discussion) => !row.handling?.handled)
    ).toEqual([]);
    expect(
      shop.requests.filter((url) => url.pathname.endsWith('/705/replies'))
    ).toHaveLength(3);
  });

  it('resolves missing visitor or publication evidence once and rechecks handling after the lookup', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const timestamp = (hhmm: string) => '2027-03-01T' + hhmm + ':00.000Z';
    vi.setSystemTime(new Date(timestamp('10:00')));
    const visitor = { id: '451' };
    const ids = ['901', '902', '903', '904'];
    const shop = await channel('2004', async ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            {
              id: '871',
              owner: { id: shop.account },
              timestamp: timestamp('09:00'),
            },
          ],
        };
      if (pathname.endsWith('/871/comments'))
        return {
          data: ids.map((id, i) => ({
            id,
            from: visitor,
            timestamp: timestamp('09:59'),
            replies: {
              data:
                Date.now() === Date.parse(timestamp('10:00'))
                  ? []
                  : [
                      {
                        id: String(911 + i),
                        text: 'New?',
                        from: i === 0 || i === 2 ? undefined : visitor,
                        timestamp:
                          i === 1 || i === 3 ? undefined : timestamp('10:05'),
                      },
                    ],
            },
          })),
        };
      const id = pathname.split('/').at(-1)!;
      if (id === '914') {
        await change('904', false);
        await change('904', true);
      }
      return {
        id,
        from: id === '913' ? undefined : visitor,
        timestamp: timestamp('10:05'),
      };
    });
    const job = await connect(shop);
    async function change(id: string, handled: boolean) {
      const response = await shop.http(shop.path + 'handling', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          discussionId: id,
          generation: job.generation,
          handled,
          ...(handled && { lastSeenVisitorCommentId: id }),
        }),
      });
      expect(await response.json()).toEqual({ changed: 1, skipped: 0 });
    }
    await drain(job);
    for (const id of ids) await change(id, true);
    for (let day = 0; day < 2; day++) {
      vi.setSystemTime(Date.parse(timestamp('13:59')) + day * 86400000);
      await scheduleComments(worker);
      await drain(job);
      const { rows } = await shop.read(
        'discussions?generation=' + job.generation
      );
      const open = rows.filter((row: Discussion) => !row.handling?.handled);
      expect(
        open
          .map((row: Discussion) => row.handling?.lastSeenVisitorCommentId)
          .sort()
      ).toEqual(['911', '912']);
    }
    expect(
      shop.requests.filter((url) => /\/91[1-4]$/.test(url.pathname))
    ).toHaveLength(4);
  });

  it('refreshes the directory on day two after a rate-limited daily continuation', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const day = 86400000;
    const start = Date.parse('2027-03-01T13:59:00Z');
    vi.setSystemTime(start);
    const shop = await channel('3077', ({ pathname, searchParams }) => {
      if (pathname.endsWith('/me/media')) {
        if (Date.now() < start + day) return { data: [] };
        if (Date.now() < start + 2 * day) {
          if (!searchParams.has('after'))
            return { data: [], paging: paging('yesterday') };
          return Response.json({ error: { code: 80002 } });
        }
        if (searchParams.has('after')) return { data: [] };
        return {
          data: [
            {
              id: '998',
              owner: { id: shop.account },
              timestamp: new Date().toISOString(),
              caption: 'Today',
            },
          ],
        };
      }
      if (pathname.endsWith('/998/comments')) return { data: [] };
    });
    const job = await connect(shop);
    await drain(job);
    shop.requests.length = 0;
    vi.setSystemTime(start + day);
    await scheduleComments(worker);
    for (const min of [0, 1, 3, 7]) {
      vi.setSystemTime(start + day + min * 60000);
      await drain(job);
    }
    const calls = () =>
      shop.requests
        .filter((r) => r.pathname.endsWith('/me/media'))
        .map((r) => r.searchParams.get('after'));
    expect(calls()).toEqual([
      null,
      'yesterday',
      'yesterday',
      'yesterday',
      'yesterday',
    ]);
    shop.requests.length = 0;
    vi.setSystemTime(start + 2 * day);
    await scheduleComments(worker);
    await drain(job);
    await scheduleComments(worker);
    await drain(job);
    expect(calls()).toEqual([null, 'yesterday']);
    const ids = (await shop.read('posts')).rows.map((r: any) => r.id);
    expect(ids).toContain('998');
  });
  it('compares full pages when an addition and a removal keep the count constant', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.parse('2027-03-01T13:59:00Z');
    vi.setSystemTime(start);
    const shop = await channel('3078', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            {
              id: '777',
              comments_count: 1,
              owner: { id: shop.account },
              timestamp: new Date(start).toISOString(),
            },
          ],
        };
      if (pathname.endsWith('/777/comments'))
        return {
          data: [
            {
              id: Date.now() === start ? '451' : '452',
              text: Date.now() === start ? 'Removed' : 'Replacement',
              from: { id: '351' },
              timestamp: new Date().toISOString(),
              hidden: false,
              replies: { data: [] },
            },
          ],
        };
      if (pathname.endsWith('/451'))
        return Response.json(
          { error: { code: 100, error_subcode: 33 } },
          { status: 400 }
        );
    });
    const job = await connect(shop);
    await drain(job);
    expect((await shop.read('discussions')).rows.map((r: any) => r.id)).toEqual(
      ['451']
    );
    shop.requests.length = 0;
    for (const d of [1, 2, 3]) {
      vi.setSystemTime(start + d * 86400000);
      await scheduleComments(worker);
      await drain(job);
    }
    const ids = (await shop.read('discussions')).rows.map((r: any) => r.id);
    expect(
      shop.requests.filter((url) => url.pathname.endsWith('/451'))
    ).toHaveLength(1);
    expect(ids).toEqual(['452']);
  });

  it('recovers a missing ancestor of an older post after initial backfill', async () => {
    const shop = await channel('3079', ({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            {
              id: '777',
              caption: 'Old post',
              owner: { id: shop.account },
              timestamp: old,
            },
          ],
        };
      const root = {
        id: '451',
        text: 'Missing question',
        timestamp: recent,
        from: { id: '351' },
        hidden: false,
        replies: { data: [] },
      };
      if (pathname.endsWith('/777/comments'))
        return { data: delivered ? [root] : [] };
      if (pathname.endsWith('/451'))
        return { ...root, media: { id: '777', owner: { id: shop.account } } };
      if (pathname.endsWith('/451/replies')) return { data: [] };
    });
    let delivered = false;
    const job = await connect(shop);
    await drain(job);
    expect(await shop.pending()).toBeUndefined();
    shop.requests.length = 0;
    delivered = true;
    await deliver(shop, {
      id: '452',
      text: 'Second question',
      parent_id: '451',
      timestamp: new Date().toISOString(),
      from: { id: '351' },
      hidden: false,
      media: {
        id: '777',
        owner: { id: shop.account },
        caption: 'Old post',
        timestamp: old,
      },
    });
    await drain(job);
    const page = await shop.read('discussions');
    expect(
      shop.requests.filter((url) => url.pathname.endsWith('/451'))
    ).toHaveLength(1);
    expect(page.rows).toMatchObject([{ id: '451', replies: [{ id: '452' }] }]);
  });

  it('does not let a rejected continuation block the next daily first page or a visibility change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.parse('2027-03-01T13:59:00Z');
    vi.setSystemTime(start);
    const shop = await channel('2005', ({ pathname, searchParams }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            {
              id: '777',
              owner: { id: shop.account },
              timestamp: new Date(start).toISOString(),
            },
          ],
        };
      if (!pathname.endsWith('/777/comments')) return;
      if (searchParams.has('after'))
        return Response.json(
          { error: { code: 100, message: 'Invalid cursor' } },
          { status: 400 }
        );
      const stale = Date.now() === start + 86400000;
      return {
        data: [
          {
            id: '451',
            text: 'Sale',
            from: { id: '351' },
            timestamp: new Date(start).toISOString(),
            hidden: Date.now() <= start + 86400000,
            replies: { data: [] },
          },
        ],
        ...(stale && { paging: paging('stale') }),
      };
    });
    const job = await connect(shop);
    await drain(job);
    for (const day of [1, 2]) {
      vi.setSystemTime(start + day * 86400000);
      await scheduleComments(worker);
      await drain(job);
      expect(await shop.pending()).toBeUndefined();
    }
    expect(
      shop.requests
        .filter((url) => url.pathname.endsWith('/777/comments'))
        .map((url) => url.searchParams.get('after'))
    ).toEqual([null, null, 'stale', null]);
    expect((await shop.read('discussions')).rows).toMatchObject([
      { id: '451', root: { hidden: false } },
    ]);
  });

  it('resumes a delayed directory cursor after 06:00 and checks the newly discovered post without replaying history', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = Date.parse('2027-04-01T12:59:00Z');
    vi.setSystemTime(now - 3600000);
    const shop = await channel('2006', ({ pathname, searchParams }) => {
      if (pathname.endsWith('/me/media')) {
        if (Date.now() < now) return { data: [] };
        if (!searchParams.has('after'))
          return { data: [], paging: paging('next') };
        if (Date.now() === now)
          return Response.json(
            { error: { is_transient: true } },
            { status: 503 }
          );
        return {
          data: [
            {
              id: '880',
              owner: { id: shop.account },
              timestamp: new Date(now - 1000).toISOString(),
            },
          ],
        };
      }
      if (pathname.endsWith('/880/comments')) return { data: [] };
    });
    const job = await connect(shop);
    await drain(job);
    shop.requests.length = 0;
    vi.setSystemTime(now);
    await scheduleComments(worker);
    await drain(job);
    await drain(job);
    const restarted = await startComments();
    try {
      const next = restarted.app.get(SocialCommentImportActivity);
      vi.setSystemTime(now + 2 * 60000);
      await scheduleComments(next);
      for (let i = 0; i < 10 && (await next.importSocialComments(job)); i++) {}
      expect(await shop.pending()).toBeUndefined();
      expect(
        shop.requests
          .filter((url) => url.pathname.endsWith('/me/media'))
          .map((url) => url.searchParams.get('after'))
      ).toEqual([null, 'next', 'next']);
      expect(
        shop.requests.filter((url) => url.pathname.endsWith('/880/comments'))
      ).toHaveLength(1);
    } finally {
      await restarted.close();
    }
  });
});
