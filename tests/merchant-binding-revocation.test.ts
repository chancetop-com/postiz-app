import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AdminMerchantsController } from '@gitroom/backend/api/routes/admin-merchants.controller';
import { BrowserPublishingController } from '@gitroom/backend/api/routes/browser-publishing.controller';
import { MerchantCatalogRepository } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.repository';
import { MerchantCatalogService } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.service';
import { BrowserPublishingRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.repository';
import { BrowserOccurrenceRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-occurrence.repository';
import { BrowserPublishingService } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService as Session } from '@gitroom/helpers/auth/auth.service';
import cookieParser from 'cookie-parser';

const url = process.env.BROWSER_CHANNEL_TEST_DATABASE_URL;

interface BindingResponse {
  id: string;
  name: string;
  channels: {
    id: string;
    name: string;
    providerIdentifier: string;
  }[];
}

interface DetailResponse {
  organizationId: string;
  merchantId: string;
  name: string;
  configured: boolean;
  enabled: boolean | null;
  version: string;
  bindings: {
    id: string;
    provider: string;
    profileId: string;
    name: string;
    active: boolean;
    platforms: string[];
    channels: {
      id: string;
      name: string;
      providerIdentifier: string;
      disabled: boolean;
    }[];
  }[];
}

// The revoked reason the existing browser-publishing path records. Written as a
// literal on purpose: the test observes the stored value, not the constant.
const REVOCATION_REASON = 'authorization_declined';

describe.skipIf(!url)('merchant binding revocation API', () => {
  let db: PrismaService;
  let app: INestApplication;
  let operatorId = randomUUID();
  const operatorOrg = randomUUID();
  const createdOrgs: string[] = [];
  const createdUsers: string[] = [];

  const request = async (
    method: string,
    path: string,
    body?: unknown,
    actor = operatorId
  ) => {
    const response = await fetch((await app.getUrl()) + path, {
      method,
      headers: {
        'content-type': 'application/json',
        auth: Session.signJWT({
          id: actor,
          email: actor + '@example.test',
          providerName: 'LOCAL',
          activated: true,
        }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  const seedBinding = async (
    organizationId: string,
    input: {
      provider: string;
      profileId: string;
      name: string;
      platforms: string[];
    }
  ) => {
    const { status, body } = await request(
      'PUT',
      '/admin/browser-publishing/' + organizationId + '/bindings',
      input
    );
    expect(status).toBe(200);
    return body as BindingResponse;
  };

  const save = (
    organizationId: string,
    body: {
      bindings: unknown[];
      removedBindingIds?: unknown[];
      expectedVersion?: unknown;
    }
  ) => request('PUT', '/admin/merchants/' + organizationId + '/bindings', body);

  const detail = async (organizationId: string) =>
    (await request('GET', '/admin/merchants/' + organizationId))
      .body as DetailResponse;

  const createMerchant = async (
    name: string,
    state: 'enabled' | 'disabled' | 'unconfigured'
  ) => {
    const organizationId = randomUUID();
    const merchantId = randomUUID();
    const memberId = randomUUID();
    createdOrgs.push(organizationId);
    createdUsers.push(memberId);
    await db.user.create({
      data: {
        id: memberId,
        providerName: 'GENERIC',
 email: merchantId + '@sso.merchant',
        providerId: merchantId,
        timezone: 0,
      },
    });
    await db.organization.create({
      data: { id: organizationId, apiKey: organizationId, name },
    });
    await db.userOrganization.create({
      data: { userId: memberId, organizationId, role: 'SUPERADMIN' },
    });
    if (state !== 'unconfigured') {
      await db.browserPublishingMerchant.create({
        data: {
          organizationId,
          merchantId,
          enabled: state === 'enabled',
        },
      });
    }
    return { organizationId, merchantId, memberId };
  };

  const channelIds = (binding: DetailResponse['bindings'][number]) =>
    Object.fromEntries(
      binding.channels.map((channel) => [
        channel.providerIdentifier,
        channel.id,
      ])
    );

  const channel = (binding: BindingResponse, providerIdentifier: string) =>
    binding.channels.find(
      (row) => row.providerIdentifier === providerIdentifier
    )!;

  // A queued post whose workflow already has a pending occurrence: nothing has
  // been claimed for upload yet.
  const queuedPost = async (organizationId: string, integrationId: string) => {
    const workflowId = 'post_' + randomUUID();
    const dueAt = new Date(Date.now() + 60_000);
    const post = await db.post.create({
      data: {
        organizationId,
        integrationId,
        content: 'queued before the revocation',
        group: randomUUID(),
        publishDate: dueAt,
        state: 'QUEUE',
        browserWorkflowId: workflowId,
      },
    });
    await db.browserPostOccurrence.create({
      data: { workflowId, postId: post.id, dueAt, status: 'pending' },
    });
    return { post, workflowId, dueAt };
  };

  // A post the worker already claimed: the upload boundary was crossed, so the
  // occurrence carries startedAt and the post is locked.
  const startedPost = async (
    organizationId: string,
    integrationId: string,
    status = 'publishing',
    state: 'QUEUE' | 'ERROR' = 'QUEUE'
  ) => {
    const workflowId = 'post_' + randomUUID();
    const dueAt = new Date(Date.now() + 60_000);
    const startedAt = new Date(Date.now() - 30_000);
    const post = await db.post.create({
      data: {
        organizationId,
        integrationId,
        content: 'upload already started',
        group: randomUUID(),
        publishDate: dueAt,
        state,
        browserWorkflowId: workflowId,
        browserLocked: true,
      },
    });
    await db.browserPostOccurrence.create({
      data: {
        workflowId,
        postId: post.id,
        dueAt,
        status,
        startedAt,
        ...(status !== 'publishing' && { reviewReason: 'late replay' }),
      },
    });
    return { post, workflowId, startedAt };
  };

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', url!);
    vi.stubEnv('JWT_SECRET', 'merchant-binding-revocation-test-only');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
    const nestModule = await Test.createTestingModule({
      controllers: [AdminMerchantsController, BrowserPublishingController],
      providers: [
        AuthMiddleware,
        UsersService,
        UsersRepository,
        OrganizationService,
        OrganizationRepository,
        PrismaService,
        PrismaRepository,
        MerchantCatalogRepository,
        MerchantCatalogService,
        BrowserPublishingRepository,
        BrowserOccurrenceRepository,
        BrowserPublishingService,
        NotificationService,
        NotificationsRepository,
      ],
    })
      .useMocker(() => ({}))
      .compile();
    db = nestModule.get(PrismaService);

    operatorId = randomUUID();
    createdUsers.push(operatorId);
    const operator = await db.user.create({
      data: {
        id: operatorId,
        providerName: 'LOCAL',
        email: operatorId + '@example.test',
        timezone: 0,
        isSuperAdmin: true,
      },
    });
    await db.organization.create({
      data: { id: operatorOrg, apiKey: operatorOrg, name: 'Operator home' },
    });
    await db.userOrganization.create({
      data: {
        userId: operator.id,
        organizationId: operatorOrg,
        role: 'SUPERADMIN',
      },
    });

    app = nestModule.createNestApplication({ logger: false });
    app.use(cookieParser());
    const auth = nestModule.get(AuthMiddleware);
    app.use((req: any, res: any, next: any) =>
      auth.use(req, res, next).catch(next)
    );
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    if (db) {
      const tenants = { in: [...createdOrgs, operatorOrg] };
      await db.browserPostOccurrence.deleteMany({
        where: { post: { organizationId: tenants } },
      });
      await db.browserPublicationDelivery.deleteMany({
        where: { organizationId: tenants },
      });
      await db.notifications.deleteMany({ where: { organizationId: tenants } });
      await db.post.deleteMany({ where: { organizationId: tenants } });
      await db.integration.deleteMany({ where: { organizationId: tenants } });
      await db.browserProfileBinding.deleteMany({
        where: { organizationId: tenants },
      });
      await db.browserPublishingMerchant.deleteMany({
        where: { organizationId: tenants },
      });
      await db.userOrganization.deleteMany({
        where: { organizationId: tenants },
      });
      await db.organization.deleteMany({ where: { id: tenants } });
      await db.user.deleteMany({ where: { id: { in: createdUsers } } });
    }
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('terminates a not-yet-started occurrence and keeps a started one running', async () => {
    const merchant = await createMerchant('Timing Merchant', 'enabled');
    const seeded = await seedBinding(merchant.organizationId, {
      provider: 'bitbrowser',
      profileId: 'window-timing',
      name: 'Timing store',
      platforms: ['tiktok', 'instagram'],
    });
    const instagram = channel(seeded, 'browser-instagram');
    const before = channelIds(seeded);
    const queued = await queuedPost(merchant.organizationId, instagram.id);
    const started = await startedPost(merchant.organizationId, instagram.id);
    const needsReview = await startedPost(
      merchant.organizationId,
      instagram.id,
      'needs_review',
      'ERROR'
    );

    const { status, body } = await save(merchant.organizationId, {
      bindings: [
        {
          provider: 'bitbrowser',
          profileId: 'window-timing',
          name: 'Timing store',
          platforms: ['tiktok'],
        },
      ],
      removedBindingIds: [],
    });
    expect(status).toBe(200);

    // The kept platform still uses its original channel id.
    expect(channelIds(body.bindings[0])).toEqual({
      'browser-tiktok': before['browser-tiktok'],
    });

    // Occurrence that never crossed the upload boundary is terminated with the
    // existing revoked reason, and its post is failed.
    expect(
      (await db.post.findUniqueOrThrow({ where: { id: queued.post.id } })).state
    ).toBe('ERROR');
    const terminated = await db.browserPostOccurrence.findUniqueOrThrow({
      where: { workflowId: queued.workflowId },
    });
    expect(terminated.status).toBe('failed');
    expect(terminated.reason).toBe(REVOCATION_REASON);
    expect(terminated.settledAt).not.toBeNull();
    expect(terminated.startedAt).toBeNull();

    // The occurrence already uploading continues under the normal flow: not
    // failed, not re-settled, still owned by the worker.
    const runningPost = await db.post.findUniqueOrThrow({
      where: { id: started.post.id },
    });
    expect(runningPost.state).toBe('QUEUE');
    expect(runningPost.browserLocked).toBe(true);
    const running = await db.browserPostOccurrence.findUniqueOrThrow({
      where: { workflowId: started.workflowId },
    });
    expect(running.status).toBe('publishing');
    expect(running.reason).toBeNull();
    expect(running.settledAt).toBeNull();
    expect(running.startedAt?.toISOString()).toBe(
      started.startedAt.toISOString()
    );

    // Same rule for a started occurrence that later needs review: the upload
    // boundary was already crossed, so revocation leaves it to the existing
    // review flow instead of force-failing it.
    const reviewPost = await db.post.findUniqueOrThrow({
      where: { id: needsReview.post.id },
    });
    expect(reviewPost.state).toBe('ERROR');
    expect(reviewPost.browserLocked).toBe(true);
    const review = await db.browserPostOccurrence.findUniqueOrThrow({
      where: { workflowId: needsReview.workflowId },
    });
    expect(review.status).toBe('needs_review');
    expect(review.reason).toBeNull();
    expect(review.settledAt).toBeNull();
    expect(review.startedAt?.toISOString()).toBe(
      needsReview.startedAt.toISOString()
    );
  });

  it('revokes only the editing merchant when two merchants share one physical window', async () => {
    const a = await createMerchant('Isolation A Merchant', 'enabled');
    const b = await createMerchant('Isolation B Merchant', 'enabled');
    const shared = {
      provider: 'bitbrowser',
      profileId: 'window-shared',
      name: 'Shared store',
      platforms: ['tiktok', 'instagram'],
    };
    const bindingA = await seedBinding(a.organizationId, shared);
    const bindingB = await seedBinding(b.organizationId, shared);
    const bBefore = channelIds(bindingB);
    const aQueued = await queuedPost(
      a.organizationId,
      channel(bindingA, 'browser-instagram').id
    );
    const bQueued = await queuedPost(
      b.organizationId,
      channel(bindingB, 'browser-instagram').id
    );

    const { status } = await save(a.organizationId, {
      bindings: [
        {
          provider: 'bitbrowser',
          profileId: 'window-shared',
          name: 'Shared store',
          platforms: ['tiktok'],
        },
      ],
      removedBindingIds: [],
    });
    expect(status).toBe(200);

    expect(
      (await db.post.findUniqueOrThrow({ where: { id: aQueued.post.id } }))
        .state
    ).toBe('ERROR');

    // B keeps its binding, every channel id, and its queued schedule.
    const bDetail = await detail(b.organizationId);
    expect(bDetail.enabled).toBe(true);
    expect(bDetail.bindings).toHaveLength(1);
    expect(bDetail.bindings[0].active).toBe(true);
    expect(bDetail.bindings[0].platforms.sort()).toEqual([
      'instagram',
      'tiktok',
    ]);
    expect(channelIds(bDetail.bindings[0])).toEqual(bBefore);
    expect(
      (await db.post.findUniqueOrThrow({ where: { id: bQueued.post.id } }))
        .state
    ).toBe('QUEUE');
    const bRun = await db.browserPostOccurrence.findUniqueOrThrow({
      where: { workflowId: bQueued.workflowId },
    });
    expect(bRun.status).toBe('pending');
    expect(bRun.settledAt).toBeNull();
    expect(bRun.reason).toBeNull();
  });

  it('reaches the same result when a removal save is retried', async () => {
    // Removing a platform: the identical body is safe to replay.
    const platform = await createMerchant('Retry platform Merchant', 'enabled');
    const seeded = await seedBinding(platform.organizationId, {
      provider: 'bitbrowser',
      profileId: 'window-retry',
      name: 'Retry store',
      platforms: ['tiktok', 'instagram'],
    });
    const kept = channelIds(seeded);
    const queued = await queuedPost(
      platform.organizationId,
      channel(seeded, 'browser-instagram').id
    );
    const removal = {
      bindings: [
        {
          provider: 'bitbrowser',
          profileId: 'window-retry',
          name: 'Retry store',
          platforms: ['tiktok'],
        },
      ],
      removedBindingIds: [],
    };

    expect((await save(platform.organizationId, removal)).status).toBe(200);
    const first = await db.browserPostOccurrence.findUniqueOrThrow({
      where: { workflowId: queued.workflowId },
    });
    expect(first.status).toBe('failed');

    const retried = await save(platform.organizationId, removal);
    expect(retried.status).toBe(200);
    expect(channelIds(retried.body.bindings[0])).toEqual({
      'browser-tiktok': kept['browser-tiktok'],
    });
    // No resurrected channel and no second termination row.
    expect(
      await db.integration.count({
        where: {
          browserBindingId: seeded.id,
          providerIdentifier: 'browser-instagram',
          deletedAt: null,
        },
      })
    ).toBe(0);
    expect(
      await db.browserPostOccurrence.count({
        where: { postId: queued.post.id },
      })
    ).toBe(1);
    const second = await db.browserPostOccurrence.findUniqueOrThrow({
      where: { workflowId: queued.workflowId },
    });
    expect(second.status).toBe('failed');
    expect(second.settledAt?.toISOString()).toBe(
      first.settledAt?.toISOString()
    );

    // Unbinding: retrying the exact same payload (with original expectedVersion
    // and removedBindingIds) after a dropped response succeeds idempotently.
    const unbind = await createMerchant('Retry unbind Merchant', 'enabled');
    const unbindSeeded = await seedBinding(unbind.organizationId, {
      provider: 'adspower',
      profileId: 'window-retry-unbind',
      name: 'Retry unbind store',
      platforms: ['tiktok'],
    });
    const beforeUnbindVersion = (await detail(unbind.organizationId)).version;
    const unbindQueued = await queuedPost(
      unbind.organizationId,
      unbindSeeded.channels[0].id
    );
    const unbindPayload = {
      bindings: [],
      removedBindingIds: [unbindSeeded.id],
      expectedVersion: beforeUnbindVersion,
    };
    expect((await save(unbind.organizationId, unbindPayload)).status).toBe(
      200
    );

    const exactRetriedUnbind = await save(unbind.organizationId, unbindPayload);
    expect(exactRetriedUnbind.status).toBe(200);
    expect(exactRetriedUnbind.body.bindings).toEqual([]);
    expect(exactRetriedUnbind.body.enabled).toBe(true);

    const retriedUnbind = await save(unbind.organizationId, {
      bindings: [],
      removedBindingIds: [],
    });
    expect(retriedUnbind.status).toBe(200);
    expect(retriedUnbind.body.bindings).toEqual([]);
    expect(retriedUnbind.body.enabled).toBe(true);
    expect(
      await db.integration.count({
        where: { browserBindingId: unbindSeeded.id, deletedAt: null },
      })
    ).toBe(0);
    expect(
      await db.browserPostOccurrence.count({
        where: { postId: unbindQueued.post.id },
      })
    ).toBe(1);
  });
});
