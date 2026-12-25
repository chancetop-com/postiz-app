import 'reflect-metadata';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TemporalService } from 'nestjs-temporal-core';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { ShortLinkService } from '@gitroom/nestjs-libraries/short-linking/short.link.service';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';

interface StoredPost {
  id: string;
  organizationId: string;
  integrationId: string;
  group: string;
  batchId: string | null;
  state: 'DRAFT' | 'QUEUE' | 'PUBLISHED' | 'ERROR';
  publishDate: Date;
  releaseId: string | null;
  releaseURL: string | null;
  publishedAt?: Date | null;
  content: string;
  image: string | null;
  settings: string | null;
  delay: number;
  intervalInDays: number | null;
  deletedAt: Date | null;
  parentPostId: string | null;
  browserLocked: boolean;
  browserWorkflowId: string | null;
  browserDueAt: Date | null;
  browserClaimDeadlineAt: Date | null;
  browserImmediate: boolean;
  browserDraftEditor: string | null;
  automationId: string | null;
  creationMethod: string | null;
  updatedAt: Date;
}

interface StoredIntegration {
  id: string;
  organizationId: string;
  name: string;
  providerIdentifier: string;
  disabled: boolean;
  deletedAt: Date | null;
  browserBindingId: string | null;
}

function createInMemoryPrisma(
  posts: Map<string, StoredPost>,
  integrations: Map<string, StoredIntegration>
) {
  const tx = {
    browserPostOccurrence: { updateMany: async () => ({ count: 0 }) },
    $queryRaw: async (strings: TemplateStringsArray, ...values: any[]) => {
      const sql = strings.join('?');
      if (sql.includes('FROM "Organization"')) {
        return [{ id: values[0] }];
      }
      if (sql.includes('FROM "Post"')) {
        const orgId = values[0];
        const matched: any[] = [];
        for (const post of posts.values()) {
          if (post.organizationId !== orgId || post.deletedAt !== null) continue;
          const flatIds = values
            .slice(1)
            .flatMap((v: any) =>
              Array.isArray(v) ? v : v?.values ? v.values : [v]
            )
            .filter((v: any) => typeof v === 'string');
          if (flatIds.includes(post.id) || flatIds.includes(post.group)) {
            const integration = integrations.get(post.integrationId);
            matched.push({
              id: post.id,
              group: post.group,
              browserLocked: post.browserLocked,
              name: integration?.name || 'Channel',
            });
          }
        }
        return matched;
      }
      return [];
    },
    integration: {
      findMany: async ({ where }: any) => {
        const ids: string[] = where?.id?.in || [];
        return [...integrations.values()].filter(
          (i) =>
            i.organizationId === where.organizationId &&
            i.deletedAt === null &&
            ids.includes(i.id)
        );
      },
    },
    post: {
      findUnique: async ({ where, include }: any) => {
        const post = posts.get(where.id);
        if (!post || (where.organizationId && post.organizationId !== where.organizationId)) {
          return null;
        }
        const integration = integrations.get(post.integrationId);
        return include?.integration ? { ...post, integration } : { ...post };
      },
      findUniqueOrThrow: async (args: any) => {
        const post = await tx.post.findUnique(args);
        if (!post) throw new Error(`Post ${args.where.id} not found`);
        return post;
      },
      findFirst: async ({ where }: any) => {
        for (const post of posts.values()) {
          if (post.organizationId !== where.organizationId || post.deletedAt !== null) {
            continue;
          }
          if (where.batchId?.not === null && !post.batchId) continue;
          const orList = where.OR || [];
          const matches = orList.some(
            (cond: any) =>
              (cond.group && post.group === cond.group) ||
              (cond.id?.in && cond.id.in.includes(post.id))
          );
          if (matches) return { ...post };
        }
        return null;
      },
      update: async ({ where, data }: any) => {
        const existing = posts.get(where.id);
        if (!existing || (where.organizationId && existing.organizationId !== where.organizationId)) {
          throw new Error(`Post ${where.id} not found`);
        }
        const updated: StoredPost = {
          ...existing,
          ...data,
          updatedAt: new Date(),
        };
        posts.set(existing.id, updated);
        return { ...updated };
      },
      upsert: async ({ where, create, update }: any) => {
        const existing = posts.get(where.id);
        if (existing) {
          const { lastMessage, submittedForOrder, integration, parentPost, organization, tags, ...rest } = update;
          const updated: StoredPost = {
            ...existing,
            ...rest,
            updatedAt: new Date(),
          };
          posts.set(existing.id, updated);
          return { ...updated };
        }
        const { integration, parentPost, organization, tags, ...rest } = create;
        const created: StoredPost = {
          id: where.id,
          organizationId: where.organizationId,
          integrationId: integration?.connect?.id || 'int-1',
          group: rest.group,
          batchId: rest.batchId ?? null,
          state: rest.state || 'QUEUE',
          publishDate: rest.publishDate,
          releaseId: null,
          releaseURL: null,
          content: rest.content,
          image: rest.image ?? null,
          settings: rest.settings ?? null,
          delay: rest.delay ?? 0,
          intervalInDays: rest.intervalInDays ?? null,
          deletedAt: null,
          parentPostId: null,
          browserLocked: false,
          browserWorkflowId: rest.browserWorkflowId ?? null,
          browserDueAt: rest.browserDueAt ?? null,
          browserClaimDeadlineAt: rest.browserClaimDeadlineAt ?? null,
          browserImmediate: rest.browserImmediate ?? false,
          browserDraftEditor: rest.browserDraftEditor ?? null,
          automationId: rest.automationId ?? null,
          creationMethod: rest.creationMethod ?? null,
          updatedAt: new Date(),
        };
        posts.set(created.id, created);
        return { ...created };
      },
    },
    tagsPosts: {
      deleteMany: async () => ({ count: 0 }),
    },
    tags: {
      findMany: async () => [],
    },
  };

  return {
    $transaction: async (fn: (client: any) => Promise<any>) => fn(tx),
    post: {
      ...tx.post,
      findMany: async ({ where }: any) => {
        return [...posts.values()].filter(
          (p) =>
            (!where.organizationId || p.organizationId === where.organizationId) &&
            (!where.id?.in || where.id.in.includes(p.id)) &&
            (where.deletedAt !== null || p.deletedAt === null)
        );
      },
      count: async () => 0,
    },
    media: {
      findMany: async ({ where }: any) => [
        {
          id: 'media-1',
          path: 'https://example.com/video.mp4',
          organizationId: where.organizationId,
          deletedAt: null,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
          type: 'video',
          fileSize: 1000,
        },
      ],
    },
  };
}

describe('Published post reschedule & SAU lock', () => {
  const ORG_ID = 'org-1';
  const postsStore = new Map<string, StoredPost>();
  const integrationsStore = new Map<string, StoredIntegration>();
  const signalWithStart = vi.fn(async () => {});
  const startWorkflowSpy = vi.fn(async () => {});
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const fakePrisma = createInMemoryPrisma(postsStore, integrationsStore);
    const postModel = { model: fakePrisma };
    const postsRepo = new PostsRepository(
      postModel as any,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      { decryptFields: (x: any) => x } as any
    );

    const module = await Test.createTestingModule({
      controllers: [PostsController, PublicIntegrationsController],
      providers: [
        PostsService,
        {
          provide: TemporalService,
          useValue: {
            client: { getRawClient: () => ({ workflow: { signalWithStart } }) },
          },
        },
        IntegrationManager,
        { provide: PostsRepository, useValue: postsRepo },
        {
          provide: IntegrationService,
          useValue: {
            getIntegrationById: async (orgId: string, id: string) => {
              const found = integrationsStore.get(id);
              return found && found.organizationId === orgId ? found : null;
            },
          },
        },
        {
          provide: ShortLinkService,
          useValue: {
            convertTextToShortLinks: async (_org: string, msgs: string[]) => msgs,
          },
        },
        {
          provide: AutomationService,
          useValue: {
            canAttach: async () => false,
            subscribeIntegration: async () => {},
          },
        },
      ],
    })
      .overrideGuard(ThrottlerRealIpGuard)
      .useValue({ canActivate: () => true })
      .useMocker(() => ({}))
      .compile();

    const postsService = module.get(PostsService);
    vi.spyOn(postsService, 'startWorkflow').mockImplementation(startWorkflowSpy);
    vi.spyOn(postsService, 'validateBrowserSchedules').mockResolvedValue(undefined as any);
    vi.spyOn(postsService, 'detachStaleAnchors').mockResolvedValue(undefined as any);

    app = module.createNestApplication({ logger: false });
    app.use((req: any, _res: any, next: any) => {
      req.org = { id: ORG_ID };
      req.user = { id: 'user-1' };
      req.assertBrowserScheduleAllowed = async () => {};
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  beforeEach(() => {
    signalWithStart.mockClear();
    postsStore.clear();
    integrationsStore.clear();
    startWorkflowSpy.mockClear();

    integrationsStore.set('int-x', {
      id: 'int-x',
      organizationId: ORG_ID,
      name: 'Acme X',
      providerIdentifier: 'x',
      disabled: false,
      deletedAt: null,
      browserBindingId: null,
    });
    integrationsStore.set('int-sau', {
      id: 'int-sau',
      organizationId: ORG_ID,
      name: 'Acme TikTok SAU',
      providerIdentifier: 'browser-tiktok',
      disabled: false,
      deletedAt: null,
      browserBindingId: 'bind-1',
    });

    postsStore.set('post-x-pub', {
      id: 'post-x-pub',
      organizationId: ORG_ID,
      integrationId: 'int-x',
      group: 'grp-x',
      batchId: 'batch-x',
      state: 'PUBLISHED',
      publishDate: new Date('2026-12-01T10:00:00.000Z'),
      releaseId: 'rel-x-1',
      publishedAt: new Date('2026-12-01T10:00:32.123Z'),
      releaseURL: 'https://x.com/acme/status/1',
      content: '<p>Hello X</p>',
      image: '[]',
      settings: JSON.stringify({ __type: 'x', who_can_reply_post: 'everyone' }),
      delay: 0,
      intervalInDays: null,
      deletedAt: null,
      parentPostId: null,
      browserLocked: false,
      browserWorkflowId: null,
      browserDueAt: null,
      browserClaimDeadlineAt: null,
      browserImmediate: false,
      browserDraftEditor: null,
      automationId: null,
      creationMethod: 'WEB',
      updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    });

    postsStore.set('post-sau-pub', {
      id: 'post-sau-pub',
      organizationId: ORG_ID,
      integrationId: 'int-sau',
      group: 'grp-sau',
      batchId: 'batch-sau',
      state: 'PUBLISHED',
      publishDate: new Date('2026-12-01T10:00:00.000Z'),
      releaseId: 'rel-sau-1',
      releaseURL: 'https://tiktok.com/@acme/video/1',
      content: '<p>Hello SAU</p>',
      image: '[]',
      settings: JSON.stringify({ __type: 'browser-tiktok' }),
      delay: 0,
      intervalInDays: null,
      deletedAt: null,
      parentPostId: null,
      browserLocked: false,
      browserWorkflowId: 'post_old-sau-wf',
      browserDueAt: new Date('2026-12-01T10:00:00.000Z'),
      browserClaimDeadlineAt: new Date('2026-12-01T10:30:00.000Z'),
      browserImmediate: false,
      browserDraftEditor: null,
      automationId: null,
      creationMethod: 'WEB',
      updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    });

    postsStore.set('post-sau-locked', {
      id: 'post-sau-locked',
      organizationId: ORG_ID,
      integrationId: 'int-sau',
      group: 'grp-sau-locked',
      batchId: 'batch-sau-locked',
      state: 'ERROR',
      publishDate: new Date('2026-12-01T10:00:00.000Z'),
      releaseId: null,
      releaseURL: null,
      content: '<p>Locked SAU</p>',
      image: '[]',
      settings: JSON.stringify({ __type: 'browser-tiktok' }),
      delay: 0,
      intervalInDays: null,
      deletedAt: null,
      parentPostId: null,
      browserLocked: true,
      browserWorkflowId: 'post_locked-wf',
      browserDueAt: new Date('2026-12-01T10:00:00.000Z'),
      browserClaimDeadlineAt: new Date('2026-12-01T10:30:00.000Z'),
      browserImmediate: false,
      browserDraftEditor: null,
      automationId: null,
      creationMethod: 'WEB',
      updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('re-arms a future ordinary queue on a default edit and preserves its precise recurring schedule', async () => {
    const post = postsStore.get('post-x-pub')!;
    Object.assign(post, {
      state: 'QUEUE',
      releaseId: null,
      releaseURL: null,
      intervalInDays: 7,
      publishDate: new Date(Date.now() + 86_400_000),
    });
    const date = new Date(Date.now() + 172_800_000);
    date.setUTCMilliseconds(123);
    const response = await fetch(`${baseUrl}/posts/${post.id}/date`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      publishDate: date.toISOString(),
      intervalInDays: 7,
      state: 'QUEUE',
    });
    expect(signalWithStart).toHaveBeenCalledWith(
      'postWorkflowV113',
      expect.objectContaining({
        workflowId: 'post_' + post.id,
        workflowIdConflictPolicy: 'USE_EXISTING',
      })
    );
  });

  it('returns 404 when changing the date of an unknown post', async () => {
    const response = await fetch(`${baseUrl}/posts/missing/date`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: new Date(Date.now() + 86_400_000) }),
    });
    expect(response.status).toBe(404);
    expect(startWorkflowSpy).not.toHaveBeenCalled();
  });

  it('PUT /posts/:id/date defaults to update (keeps PUBLISHED & release info) and reschedules both regular and unlocked SAU posts with action=schedule without republish', async () => {
    // 1. Default update on regular published post
    const updateRes = await fetch(`${baseUrl}/posts/post-x-pub/date`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-10T10:00:00.000Z' }),
    });
    expect(updateRes.status, await updateRes.clone().text()).toBe(200);
    const updatedX = postsStore.get('post-x-pub')!;
    expect(updatedX.state).toBe('PUBLISHED');
    expect(updatedX.releaseId).toBe('rel-x-1');
    expect(updatedX.releaseURL).toBe('https://x.com/acme/status/1');
    expect(startWorkflowSpy).not.toHaveBeenCalled();

    // 2. Explicit schedule on regular published post without republish
    const schedXRes = await fetch(`${baseUrl}/posts/post-x-pub/date`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-11T10:00:00.000Z', action: 'schedule' }),
    });
    expect(schedXRes.status).toBe(200);
    const schedX = postsStore.get('post-x-pub')!;
    expect(schedX.state).toBe('QUEUE');
    expect(schedX.releaseId).toBeNull();
    expect(schedX.releaseURL).toBeNull();
    expect(startWorkflowSpy).toHaveBeenCalledTimes(1);

    // 3. Explicit schedule on unlocked SAU published post without republish -> allocates new workflow ID
    startWorkflowSpy.mockClear();
    const schedSauRes = await fetch(`${baseUrl}/posts/post-sau-pub/date`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-12T10:00:00.000Z',
        action: 'schedule',
        republish: false,
      }),
    });
    expect(schedSauRes.status).toBe(200);
    const schedSau = postsStore.get('post-sau-pub')!;
    expect(schedSau.state).toBe('QUEUE');
    expect(schedSau.releaseId).toBeNull();
    expect(schedSau.releaseURL).toBeNull();
    expect(schedSau.browserWorkflowId).toBeTruthy();
    expect(schedSau.browserWorkflowId).not.toBe('post_old-sau-wf');
    expect(startWorkflowSpy).toHaveBeenCalledWith(
      'browser',
      'post-sau-pub',
      ORG_ID,
      'QUEUE',
      schedSau.browserWorkflowId
    );

    // 4. Locked SAU post (uploading or needs_review) rejects reschedule
    startWorkflowSpy.mockClear();
    const lockedRes = await fetch(`${baseUrl}/posts/post-sau-locked/date`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-12T10:00:00.000Z', action: 'schedule' }),
    });
    expect(lockedRes.status).toBe(409);
    expect(postsStore.get('post-sau-locked')!.browserWorkflowId).toBe('post_locked-wf');
    expect(startWorkflowSpy).not.toHaveBeenCalled();
  });

  it('POST /public/v1/posts reusing existing post ID handles update, schedule, now without republish, clears release info, and allocates new SAU workflow ID while rejecting locked SAU', async () => {
    const publicCreate = (
      type: 'update' | 'schedule' | 'now',
      postId: string,
      integrationId: string,
      providerIdentifier: string,
      republish?: boolean
    ) =>
      fetch(`${baseUrl}/public/v1/posts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type,
          shortLink: false,
          date: '2026-12-15T10:00:00.000Z',
          tags: [],
          ...(republish !== undefined ? { republish } : {}),
          posts: [
            {
              integration: { id: integrationId },
              value: [
                {
                  id: postId,
                  content: 'Updated content',
                  image:
                    providerIdentifier === 'x'
                      ? []
                      : [{ id: 'media-1', path: 'https://example.com/video.mp4' }],
                },
              ],
              settings:
                providerIdentifier === 'x'
                  ? { __type: 'x', who_can_reply_post: 'everyone' }
                  : { __type: 'browser-tiktok' },
            },
          ],
        }),
      });

    // 1. Regular channel: update keeps PUBLISHED & releaseId/releaseURL
    const xUpdate = await publicCreate('update', 'post-x-pub', 'int-x', 'x');
    expect(xUpdate.status, await xUpdate.clone().text()).toBe(201);
    expect(postsStore.get('post-x-pub')!.state).toBe('PUBLISHED');
    expect(postsStore.get('post-x-pub')!.releaseId).toBe('rel-x-1');
    expect(postsStore.get('post-x-pub')!.publishedAt?.toISOString()).toBe(
      '2026-12-01T10:00:32.123Z'
    );
    expect(postsStore.get('post-x-pub')!.releaseURL).toBe('https://x.com/acme/status/1');
    expect(startWorkflowSpy).not.toHaveBeenCalled();

    // 2. Regular channel: schedule with omitted republish clears release info & queues
    const xSched = await publicCreate('schedule', 'post-x-pub', 'int-x', 'x');
    expect(xSched.status, await xSched.clone().text()).toBe(201);
    expect(postsStore.get('post-x-pub')!.state).toBe('QUEUE');
    expect(postsStore.get('post-x-pub')!.releaseId).toBeNull();
    expect(postsStore.get('post-x-pub')!.publishedAt).toBeNull();
    expect(postsStore.get('post-x-pub')!.releaseURL).toBeNull();
    expect(startWorkflowSpy).toHaveBeenCalledTimes(1);

    // 3. Regular channel: now with republish=false on PUBLISHED post clears release info & queues
    postsStore.set('post-x-pub', {
      ...postsStore.get('post-x-pub')!,
      state: 'PUBLISHED',
      releaseId: 'rel-x-2',
      releaseURL: 'https://x.com/acme/status/2',
    });
    startWorkflowSpy.mockClear();
    const xNow = await publicCreate('now', 'post-x-pub', 'int-x', 'x', false);
    expect(xNow.status, await xNow.clone().text()).toBe(201);
    expect(postsStore.get('post-x-pub')!.state).toBe('QUEUE');
    expect(postsStore.get('post-x-pub')!.releaseId).toBeNull();
    expect(postsStore.get('post-x-pub')!.publishedAt).toBeNull();
    expect(postsStore.get('post-x-pub')!.releaseURL).toBeNull();
    expect(startWorkflowSpy).toHaveBeenCalledTimes(1);

    // 4. SAU unlocked: update keeps PUBLISHED, release info, and prior workflow ID
    startWorkflowSpy.mockClear();
    const sauUpdate = await publicCreate('update', 'post-sau-pub', 'int-sau', 'browser-tiktok');
    expect(sauUpdate.status, await sauUpdate.clone().text()).toBe(201);
    expect(postsStore.get('post-sau-pub')!.state).toBe('PUBLISHED');
    expect(postsStore.get('post-sau-pub')!.releaseId).toBe('rel-sau-1');
    expect(postsStore.get('post-sau-pub')!.releaseURL).toBe('https://tiktok.com/@acme/video/1');
    expect(postsStore.get('post-sau-pub')!.browserWorkflowId).toBe('post_old-sau-wf');
    expect(startWorkflowSpy).not.toHaveBeenCalled();

    // 5. SAU unlocked: schedule with omitted republish clears release info & allocates new workflow ID
    const sauSched = await publicCreate('schedule', 'post-sau-pub', 'int-sau', 'browser-tiktok');
    expect(sauSched.status, await sauSched.clone().text()).toBe(201);
    const afterSauSched = postsStore.get('post-sau-pub')!;
    expect(afterSauSched.state).toBe('QUEUE');
    expect(afterSauSched.releaseId).toBeNull();
    expect(afterSauSched.releaseURL).toBeNull();
    expect(afterSauSched.browserImmediate).toBe(false);
    expect(afterSauSched.browserWorkflowId).toBeTruthy();
    expect(afterSauSched.browserWorkflowId).not.toBe('post_old-sau-wf');
    expect(startWorkflowSpy).toHaveBeenCalledWith(
      'browser',
      'post-sau-pub',
      ORG_ID,
      'QUEUE',
      afterSauSched.browserWorkflowId
    );

    // 6. SAU unlocked: now with republish=false clears release info & allocates new workflow ID with browserImmediate=true
    postsStore.set('post-sau-pub', {
      ...afterSauSched,
      state: 'PUBLISHED',
      releaseId: 'rel-sau-2',
      releaseURL: 'https://tiktok.com/@acme/video/2',
    });
    startWorkflowSpy.mockClear();
    const sauNow = await publicCreate('now', 'post-sau-pub', 'int-sau', 'browser-tiktok', false);
    expect(sauNow.status, await sauNow.clone().text()).toBe(201);
    const afterSauNow = postsStore.get('post-sau-pub')!;
    expect(afterSauNow.state).toBe('QUEUE');
    expect(afterSauNow.releaseId).toBeNull();
    expect(afterSauNow.releaseURL).toBeNull();
    expect(afterSauNow.browserImmediate).toBe(true);
    expect(afterSauNow.browserWorkflowId).toBeTruthy();
    expect(afterSauNow.browserWorkflowId).not.toBe(afterSauSched.browserWorkflowId);

    // 7. Locked SAU: rejects schedule/now with 409
    startWorkflowSpy.mockClear();
    const sauLocked = await publicCreate('now', 'post-sau-locked', 'int-sau', 'browser-tiktok', false);
    expect(sauLocked.status).toBe(409);
    expect(postsStore.get('post-sau-locked')!.browserWorkflowId).toBe('post_locked-wf');
    expect(startWorkflowSpy).not.toHaveBeenCalled();

    // 8. PUT /public/v1/posts/:id/status: regular allows schedule, SAU preserves published guard
    postsStore.set('post-x-pub', {
      ...postsStore.get('post-x-pub')!,
      state: 'PUBLISHED',
    });
    const xStatus = await fetch(`${baseUrl}/public/v1/posts/post-x-pub/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'schedule' }),
    });
    expect(xStatus.status).toBe(200);
    expect(postsStore.get('post-x-pub')!.state).toBe('QUEUE');

    postsStore.set('post-sau-pub', {
      ...afterSauNow,
      state: 'PUBLISHED',
    });
    const sauStatus = await fetch(`${baseUrl}/public/v1/posts/post-sau-pub/status`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'schedule' }),
    });
    expect(sauStatus.status).toBe(409);
  });
});
