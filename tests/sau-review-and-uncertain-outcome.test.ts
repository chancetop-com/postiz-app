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
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { BrowserReviewController } from '@gitroom/backend/api/routes/browser-review.controller';
import { BrowserPublishingService } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service';
import { BrowserPublishingRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.repository';
import { BrowserOccurrenceRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-occurrence.repository';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { TemporalService } from 'nestjs-temporal-core';

describe('SAU late receipt & manual review', () => {
  const ORG_ID = 'org-1';
  const USER_ID = 'reviewer-1';

  const posts = new Map<string, any>();
  const occurrences = new Map<string, any>();
  const notifications: any[] = [];
  const deliveries: any[] = [];
  const startWorkflowSpy = vi.fn(async () => {});
  const temporalStartSpy = vi.fn(async () => {});

  let app: INestApplication;
  let baseUrl: string;
  let occurrenceRepo: BrowserOccurrenceRepository;
  let publishingService: BrowserPublishingService;
  let gatewayMock: { status: number; body?: any };

  beforeAll(async () => {
    const fakeDb: any = {
      $transaction: async (fn: (tx: any) => Promise<any>) => fn(tx),
      browserPostOccurrence: {
        findUnique: async ({ where }: any) => {
          const run = occurrences.get(where.workflowId);
          if (!run) return null;
          const post = posts.get(run.postId);
          return {
            ...run,
            post: post
              ? {
                  ...post,
                  integration: {
                    id: 'int-sau',
                    name: 'TikTok SAU',
                    providerIdentifier: 'browser-tiktok',
                    disabled: false,
                    deletedAt: null,
                    browserBindingId: 'bind-1',
                  },
                }
              : null,
          };
        },
        findFirst: async ({ where }: any) => {
          const run = occurrences.get(where.workflowId);
          if (!run) return null;
          if (where.postId && run.postId !== where.postId) return null;
          const post = posts.get(run.postId);
          if (where.post?.organizationId && post?.organizationId !== where.post.organizationId) {
            return null;
          }
          return {
            ...run,
            post: {
              ...post,
              integration: {
                id: 'int-sau',
                name: 'TikTok SAU',
                providerIdentifier: 'browser-tiktok',
                picture: null,
                type: 'social',
                browserBinding: { name: 'Profile 1' },
              },
            },
          };
        },
        update: async ({ where, data }: any) => {
          const existing = occurrences.get(where.workflowId);
          const updated = { ...existing, ...data };
          occurrences.set(where.workflowId, updated);
          return updated;
        },
      },
      post: {
        findUnique: async ({ where }: any) => {
          const post = posts.get(where.id);
          if (!post || (where.organizationId && post.organizationId !== where.organizationId)) {
            return null;
          }
          return {
            ...post,
            integration: {
              id: 'int-sau',
              name: 'TikTok SAU',
              providerIdentifier: 'browser-tiktok',
              picture: null,
              type: 'social',
              browserBinding: { name: 'Profile 1' },
            },
          };
        },
        findFirst: async ({ where }: any) => {
          const post = posts.get(where.id);
          return post ? { ...post } : null;
        },
        update: async ({ where, data }: any) => {
          const existing = posts.get(where.id);
          const updated = { ...existing, ...data };
          posts.set(where.id, updated);
          return updated;
        },
      },
      notifications: {
        create: async ({ data }: any) => {
          const item = { id: `notif-${notifications.length + 1}`, ...data };
          notifications.push(item);
          return item;
        },
        createMany: async ({ data }: any) => {
          for (const row of data) {
            notifications.push({ id: `notif-${notifications.length + 1}`, ...row });
          }
          return { count: data.length };
        },
      },
      browserPublicationDelivery: {
        createMany: async ({ data }: any) => {
          for (const row of data) {
            deliveries.push({ ...row, deliveredAt: null });
          }
          return { count: data.length };
        },
      },
      organizationUsers: {
        findFirst: async () => ({ role: 'ADMIN' }),
      },
    };
    const tx = {
      ...fakeDb,
      $queryRaw: async () => [{ id: ORG_ID }],
    };

    occurrenceRepo = new BrowserOccurrenceRepository(fakeDb);
    const publishingRepo = {
      pendingDeliveries: async (_orgId?: string, workflowId?: string) =>
        deliveries.filter((d) => !d.deliveredAt && (!workflowId || d.workflowId === workflowId)),
      acknowledgeDelivery: async (workflowId: string) => {
        for (const d of deliveries) {
          if (d.workflowId === workflowId) d.deliveredAt = new Date();
        }
      },
    };

    const module = await Test.createTestingModule({
      controllers: [BrowserReviewController],
      providers: [
        BrowserPublishingService,
        { provide: BrowserPublishingRepository, useValue: publishingRepo },
        { provide: BrowserOccurrenceRepository, useValue: occurrenceRepo },
        { provide: NotificationService, useValue: {} },
        { provide: PostsService, useValue: { startWorkflow: startWorkflowSpy } },
        {
          provide: TemporalService,
          useValue: {
            client: {
              getRawClient: () => ({
                workflow: { start: temporalStartSpy },
              }),
            },
          },
        },
      ],
    })
      .useMocker(() => ({}))
      .compile();

    publishingService = module.get(BrowserPublishingService);
    vi.spyOn(publishingService as any, 'gateway').mockImplementation(async () => ({
      ok: gatewayMock.status >= 200 && gatewayMock.status < 300,
      status: gatewayMock.status,
      json: async () => gatewayMock.body,
    }));

    app = module.createNestApplication({ logger: false });
    app.use((req: any, _res: any, next: any) => {
      req.org = { id: ORG_ID };
      req.user = { id: USER_ID };
      next();
    });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  beforeEach(() => {
    posts.clear();
    occurrences.clear();
    notifications.length = 0;
    deliveries.length = 0;
    startWorkflowSpy.mockClear();
    temporalStartSpy.mockClear();
    gatewayMock = { status: 404 };

    posts.set('post-1', {
      id: 'post-1',
      organizationId: ORG_ID,
      integrationId: 'int-sau',
      state: 'QUEUE',
      browserLocked: true,
      browserWorkflowId: 'post_wf-1',
      content: 'SAU post',
      intervalInDays: null,
      deletedAt: null,
      releaseId: null,
      releaseURL: null,
    });
    occurrences.set('post_wf-1', {
      workflowId: 'post_wf-1',
      postId: 'post-1',
      dueAt: new Date('2026-12-01T10:00:00.000Z'),
      status: 'publishing',
      settledAt: null,
      reviewRequiredAt: null,
      reviewerId: null,
      reviewedAt: null,
      note: null,
      releaseId: null,
      url: null,
      reason: null,
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('reconciles a late Gateway receipt to the original SAU occurrence and unlocks the post', async () => {
    const ref = { organizationId: ORG_ID, workflowId: 'post_wf-1', postId: 'post-1' };
    await occurrenceRepo.settle(ref, 'unknown', { reason: 'Result timed out' });

    expect(occurrences.get('post_wf-1').status).toBe('needs_review');
    expect(posts.get('post-1').state).toBe('ERROR');
    expect(posts.get('post-1').browserLocked).toBe(true);
    expect(notifications.some((n) => n.content.includes('post_wf-1'))).toBe(true);

    gatewayMock = {
      status: 200,
      body: {
        workflowId: 'post_wf-1',
        receipt: {
          outcome: 'published',
          releaseId: 'tt-late-1',
          url: 'https://tiktok.com/@acme/video/late-1',
        },
        task: { organizationId: ORG_ID, postId: 'post-1' },
      },
    };

    const res = await fetch(`${baseUrl}/browser-publishing/review/post_wf-1`);
    expect(res.status).toBe(200);

    const run = occurrences.get('post_wf-1');
    expect(run.status).toBe('published');
    expect(run.releaseId).toBe('tt-late-1');
    expect(run.url).toBe('https://tiktok.com/@acme/video/late-1');
    expect(run.reviewerId).toBeNull();
    expect(posts.get('post-1').state).toBe('PUBLISHED');
    expect(posts.get('post-1').browserLocked).toBe(false);
    expect(posts.get('post-1').releaseId).toBe('tt-late-1');
    expect(deliveries.some((d) => d.workflowId === 'post_wf-1')).toBe(true);
  });

  it('records manual reviewer decision on the original occurrence and prevents late Gateway receipt from overwriting it', async () => {
    const ref = { organizationId: ORG_ID, workflowId: 'post_wf-1', postId: 'post-1' };
    await occurrenceRepo.settle(ref, 'unknown', { reason: 'Result timed out' });

    // Gateway has no settled receipt yet
    gatewayMock = {
      status: 200,
      body: {
        workflowId: 'post_wf-1',
        state: 'unknown',
        task: { organizationId: ORG_ID, postId: 'post-1' },
      },
    };
    const decideRes = await fetch(`${baseUrl}/browser-publishing/review/post_wf-1`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        outcome: 'published',
        releaseId: 'tt-manual-1',
        url: 'https://tiktok.com/@acme/video/manual-1',
        note: 'Verified on TikTok profile',
      }),
    });
    expect(decideRes.status).toBe(200);

    const runAfterReview = occurrences.get('post_wf-1');
    expect(runAfterReview.status).toBe('published');
    expect(runAfterReview.reviewerId).toBe(USER_ID);
    expect(runAfterReview.reviewedAt).toBeInstanceOf(Date);
    expect(runAfterReview.note).toBe('Verified on TikTok profile');
    expect(posts.get('post-1').state).toBe('PUBLISHED');
    expect(posts.get('post-1').browserLocked).toBe(false);
    expect(deliveries.some((d) => d.workflowId === 'post_wf-1')).toBe(true);

    // Late receipt arriving after manual review cannot overwrite the settled occurrence
    await (publishingService as any).applyGateway(ref, {
      workflowId: 'post_wf-1',
      receipt: { outcome: 'failed', reason: 'Late failure' },
      task: { organizationId: ORG_ID, postId: 'post-1' },
    });
    expect(occurrences.get('post_wf-1').status).toBe('published');
    expect(occurrences.get('post_wf-1').reviewerId).toBe(USER_ID);
    expect(posts.get('post-1').state).toBe('PUBLISHED');
  });
});
