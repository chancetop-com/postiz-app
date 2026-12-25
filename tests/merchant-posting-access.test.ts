import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { TemporalService } from 'nestjs-temporal-core';
import { AdminMerchantsController } from '@gitroom/backend/api/routes/admin-merchants.controller';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { BrowserPublishingController } from '@gitroom/backend/api/routes/browser-publishing.controller';
import { MerchantCatalogRepository } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.repository';
import { MerchantCatalogService } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.service';
import { BrowserPublishingRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.repository';
import { BrowserPublishingService } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service';
import { BrowserOccurrenceRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-occurrence.repository';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import {
  PrismaRepository,
  PrismaService,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { AuthService as Session } from '@gitroom/helpers/auth/auth.service';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';

vi.hoisted(() => {
  process.env.STORAGE_PROVIDER = 'local';
  process.env.UPLOAD_DIRECTORY = process.env.TMPDIR || '/tmp';
});

const url = process.env.BROWSER_CHANNEL_TEST_DATABASE_URL;
describe.skipIf(!url)('merchant posting access', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const extraOrgs: string[] = [];
  const merchantIdA = randomUUID();
  const merchantIdB = randomUUID();
  const actors: Record<string, string> = Object.fromEntries(
    [
      'operator',
      'member',
      'admin',
      'merchantA',
      'merchantB',
      'merchantC',
      'oauthCollision',
    ].map((key) => [key, randomUUID()])
  );
  let db: PrismaService;
  let app: INestApplication;
  let bindingA: { id: string; channel: string };
  let bindingB: { id: string; channel: string };
  let official: { id: string };
  let mediaA: { id: string; path: string };
  let mediaB: { id: string; path: string };
  let impersonateA: string;
  let impersonateMember: string;

  const opsA = '/admin/browser-publishing/' + orgA;
  const opsB = '/admin/browser-publishing/' + orgB;

  const request = async (
    method: string,
    path: string,
    body?: unknown,
    actor = 'merchantA',
    options: { impersonate?: string; org?: string } = {}
  ) => {
    const response = await fetch((await app.getUrl()) + path, {
      method,
      headers: {
        'content-type': 'application/json',
        auth: Session.signJWT({
          id: actors[actor],
          email: actors[actor] + '@example.test',
          providerName: [
            'merchantA',
            'merchantB',
            'merchantC',
            'oauthCollision',
          ].includes(actor)
            ? 'GENERIC'
            : 'LOCAL',
          activated: true,
        }),
        ...(options.org && { showorg: options.org }),
        ...(options.impersonate && { impersonate: options.impersonate }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };

  const bind = async (
    ops: string,
    merchantId: string,
    name = 'Shared',
    provider = 'bitbrowser',
    profileId = 'bb-same'
  ) => {
    await request('PUT', ops, { merchantId, enabled: true }, 'operator');
    return request(
      'PUT',
      ops + '/bindings',
      { provider, profileId, name, platforms: ['tiktok'] },
      'operator'
    );
  };

  const schedule = (
    channel: string,
    bindingId: string | undefined,
    state: 'schedule' | 'now' | 'draft' = 'schedule',
    media = mediaA
  ) => ({
    type: state,
    date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    shortLink: false,
    tags: [],
    posts: [
      {
        integration: { id: channel, ...(bindingId && { bindingId }) },
        settings: { __type: 'browser-tiktok' },
        value: [
          {
            content: 'Merchant window post',
            image: [{ id: media.id, path: media.path }],
          },
        ],
      },
    ],
  });

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', url!);
    vi.stubEnv('JWT_SECRET', 'merchant-posting-access-test');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
    const testingModule = await Test.createTestingModule({
      controllers: [
        AdminMerchantsController,
        BrowserPublishingController,
        IntegrationsController,
        PostsController,
      ],
      providers: [
        {
          provide: TemporalService,
          useValue: {
            client: {
              getRawClient: () => undefined,
              getWorkflowHandle: () => undefined,
            },
          },
        },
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
        IntegrationManager,
        IntegrationRepository,
        IntegrationService,
        NotificationService,
        NotificationsRepository,
        { provide: EmailService, useValue: { sendEmail: vi.fn() } },
        {
          provide: AutomationService,
          useValue: { channelActions: () => [] },
        },
        MediaRepository,
        MediaService,
        PostsService,
        PostsRepository,
        EncryptionService,
        { provide: APP_GUARD, useClass: PoliciesGuard },
        {
          provide: PermissionsService,
          useValue: { check: () => ({ can: () => true }) },
        },
      ],
    })
      .overrideGuard(ThrottlerRealIpGuard)
      .useValue({ canActivate: () => true })
      .useMocker(() => ({}))
      .compile();
    db = testingModule.get(PrismaService);

    for (const [organizationId, merchantId, userId] of [
      [orgA, merchantIdA, actors.merchantA],
      [orgB, merchantIdB, actors.merchantB],
    ]) {
      await db.organization.create({
        data: {
          id: organizationId,
          apiKey: organizationId,
          name: 'Merchant workspace',
          users: {
            create: {
              role: 'SUPERADMIN',
              user: {
                create: {
                  id: userId,
                  providerName: 'GENERIC',
                  providerId: merchantId,
                  email: merchantId + '@sso.merchant',
                  timezone: 0,
                },
              },
            },
          },
        },
      });
    }

    for (const [actor, role] of [
      ['operator', 'USER'],
      ['member', 'USER'],
      ['admin', 'ADMIN'],
    ] as const) {
      await db.user.create({
        data: {
          id: actors[actor],
          activated: true,
          providerName: 'LOCAL',
          email: actors[actor] + '@example.test',
          timezone: 0,
          isSuperAdmin: actor === 'operator',
          organizations: { create: { organizationId: orgA, role } },
        },
      });
    }

    await db.user.create({
      data: {
        id: actors.oauthCollision,
        activated: true,
        providerName: 'GENERIC',
        providerId: merchantIdA,
        email: 'oauth-collision-' + randomUUID() + '@example.test',
        timezone: 0,
        organizations: { create: { organizationId: orgA, role: 'USER' } },
      },
    });

    app = testingModule.createNestApplication({ logger: ['error'] });
    app.use(cookieParser());
    const dashboardAuth = testingModule.get(AuthMiddleware);
    app.use((req: any, res: any, next: any) =>
      dashboardAuth.use(req, res, next).catch(next)
    );
    await app.listen(0, '127.0.0.1');

    const boundA = (await bind(opsA, merchantIdA)).body;
    bindingA = { id: boundA.id, channel: boundA.channels[0].id };
    const boundB = (await bind(opsB, merchantIdB)).body;
    bindingB = { id: boundB.id, channel: boundB.channels[0].id };

    official = await db.integration.create({
      data: {
        organizationId: orgA,
        internalId: randomUUID(),
        name: 'Official',
        providerIdentifier: 'x',
        type: 'social',
        token: '',
      },
    });

    mediaA = await db.media.create({
      data: {
        organizationId: orgA,
        name: 'merchant.mp4',
        type: 'video',
        path: 'https://media.example.test/merchant.mp4',
      },
    });
    mediaB = await db.media.create({
      data: {
        organizationId: orgB,
        name: 'merchant.mp4',
        type: 'video',
        path: 'https://media.example.test/merchant.mp4',
      },
    });

    impersonateA = (
      await db.userOrganization.findFirstOrThrow({
        where: { organizationId: orgA, userId: actors.merchantA },
        select: { id: true },
      })
    ).id;
    impersonateMember = (
      await db.userOrganization.findFirstOrThrow({
        where: { organizationId: orgA, userId: actors.member },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    if (db) {
      const tenants = { in: [orgA, orgB, ...extraOrgs] };
      await db.browserPostOccurrence.deleteMany({
        where: { post: { organizationId: tenants } },
      });
      await db.post.deleteMany({ where: { organizationId: tenants } });
      await db.media.deleteMany({ where: { organizationId: tenants } });
      await db.integration.deleteMany({ where: { organizationId: tenants } });
      await db.browserProfileBinding.deleteMany({
        where: { organizationId: tenants },
      });
      await db.browserPublishingMerchant.deleteMany({
        where: { organizationId: tenants },
      });
      await db.notifications.deleteMany({
        where: { organizationId: tenants },
      });
      await db.userOrganization.deleteMany({
        where: { organizationId: tenants },
      });
      await db.organization.deleteMany({ where: { id: tenants } });
      await db.user.deleteMany({
        where: { id: { in: Object.values(actors) } },
      });
    }
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('keeps two merchants that were granted the same physical window isolated', async () => {
    vi.stubEnv('BROWSER_PUBLISHING_DISCOVERY', 'true');
    const listA = await request(
      'GET',
      '/integrations/list',
      undefined,
      'merchantA'
    );
    const listB = await request(
      'GET',
      '/integrations/list',
      undefined,
      'merchantB',
      { org: orgB }
    );
    expect(listA.status, JSON.stringify(listA.body)).toBe(200);
    const idsA = listA.body.integrations.map((c: any) => c.id);
    expect(listB.status, JSON.stringify(listB.body)).toBe(200);
    const idsB = listB.body.integrations.map((c: any) => c.id);
    expect(idsA).toContain(bindingA.channel);
    expect(idsA).not.toContain(bindingB.channel);
    expect(idsB).toContain(bindingB.channel);
    expect(idsB).not.toContain(bindingA.channel);
    expect(bindingA.id).not.toBe(bindingB.id);

    const postedA = await request(
      'POST',
      '/posts',
      schedule(bindingA.channel, bindingA.id),
      'merchantA'
    );
    expect(postedA.status, JSON.stringify(postedA.body)).toBe(201);
    const postedB = await request(
      'POST',
      '/posts',
      schedule(bindingB.channel, bindingB.id, 'schedule', mediaB),
      'merchantB',
      {
        org: orgB,
      }
    );
    expect(postedB.status, JSON.stringify(postedB.body)).toBe(201);
    for (const [postId, org, channel] of [
      [postedA.body[0].postId, orgA, bindingA.channel],
      [postedB.body[0].postId, orgB, bindingB.channel],
    ]) {
      const stored = await db.post.findUniqueOrThrow({ where: { id: postId } });
      expect(stored.organizationId).toBe(org);
      expect(stored.integrationId).toBe(channel);
      expect(stored.state).toBe('QUEUE');
    }

    // the other merchant's channel, and a channel paired with a foreign
    // binding, are refused with the existing unavailable-integration answer
    for (const body of [
      schedule(bindingB.channel, bindingB.id),
      schedule(bindingA.channel, bindingB.id),
      schedule(bindingB.channel, bindingA.id),
    ]) {
      const rejected = await request('POST', '/posts', body, 'merchantA');
      expect(rejected.status, JSON.stringify(rejected.body)).toBe(400);
      expect(rejected.body.message).toContain(
        'unavailable in this organization'
      );
    }
  });

  it('hides merchant profile channels from an invited member or workspace admin', async () => {
    vi.stubEnv('BROWSER_PUBLISHING_DISCOVERY', 'true');
    for (const actor of ['member', 'admin']) {
      const list = await request('GET', '/integrations/list', undefined, actor);
      expect(list.status, JSON.stringify(list.body)).toBe(200);
      const ids = list.body.integrations.map((c: any) => c.id);
      expect(ids).toContain(official.id);
      expect(ids).not.toContain(bindingA.channel);

      const direct = await request(
        'POST',
        '/posts',
        schedule(bindingA.channel, bindingA.id),
        actor
      );
      expect(direct.status, JSON.stringify(direct.body)).toBe(400);
      expect(direct.body.message).toContain('unavailable in this organization');

      const valid = await request(
        'POST',
        '/posts/valid',
        schedule(bindingA.channel, bindingA.id),
        actor
      );
      expect(valid.status, JSON.stringify(valid.body)).toBe(400);

      // rescheduling an existing merchant-profile post follows the same gate
      const saved = await request(
        'POST',
        '/posts',
        schedule(bindingA.channel, bindingA.id),
        'merchantA'
      );
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);
      const reschedule = (actor: string) =>
        request(
          'PUT',
          '/posts/' + saved.body[0].postId + '/date',
          {
            date: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
            action: 'update',
          },
          actor
        );
      expect((await reschedule('member')).status).toBe(400);
      expect((await reschedule('admin')).status).toBe(400);
      expect((await reschedule('merchantA')).status).toBe(200);

      // official API channels keep working for a member exactly as before
      const officialPost = await request(
        'POST',
        '/posts',
        {
          type: 'draft',
          date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          shortLink: false,
          tags: [],
          posts: [
            {
              integration: { id: official.id },
              settings: {},
              value: [{ content: 'Official channel draft', image: [] }],
            },
          ],
        },
        actor
      );
      expect(officialPost.status, JSON.stringify(officialPost.body)).toBe(201);
      const officialValid = await request(
        'POST',
        '/posts/valid',
        {
          posts: [
            {
              integration: { id: official.id },
              settings: {},
              value: [{ content: 'Official channel draft', image: [] }],
            },
          ],
        },
        actor
      );
      // the entry means the channel resolved for a member; its provider
      // settings are x's own business, not the merchant-profile gate
      expect(officialValid.status, JSON.stringify(officialValid.body)).toBe(
        201
      );
      expect(officialValid.body[0].id, JSON.stringify(officialValid.body)).toBe(
        official.id
      );
    }
  });

  it('makes a disabled or fully unbound merchant unusable without touching the other merchant', async () => {
    vi.stubEnv('BROWSER_PUBLISHING_DISCOVERY', 'true');
    expect(
      (
        await request(
          'PUT',
          opsA,
          { merchantId: merchantIdA, enabled: false },
          'operator'
        )
      ).status
    ).toBe(200);
    const listA = await request(
      'GET',
      '/integrations/list',
      undefined,
      'merchantA'
    );
    expect(
      listA.body.integrations.map((c: any) => c.id),
      JSON.stringify(listA.body)
    ).not.toContain(bindingA.channel);
    const disabledPost = await request(
      'POST',
      '/posts',
      schedule(bindingA.channel, bindingA.id),
      'merchantA'
    );
    expect(disabledPost.status, JSON.stringify(disabledPost.body)).toBe(400);

    const listB = await request(
      'GET',
      '/integrations/list',
      undefined,
      'merchantB',
      { org: orgB }
    );
    expect(
      listB.body.integrations.map((c: any) => c.id),
      JSON.stringify(listB.body)
    ).toContain(bindingB.channel);
    const postedB = await request(
      'POST',
      '/posts',
      schedule(bindingB.channel, bindingB.id, 'schedule', mediaB),
      'merchantB',
      { org: orgB }
    );
    expect(postedB.status, JSON.stringify(postedB.body)).toBe(201);

    await request(
      'PUT',
      opsA,
      { merchantId: merchantIdA, enabled: true },
      'operator'
    );
    expect(
      (
        await request(
          'DELETE',
          opsA + '/bindings/' + bindingA.id,
          undefined,
          'operator'
        )
      ).status
    ).toBe(200);
    const unboundList = await request(
      'GET',
      '/integrations/list',
      undefined,
      'merchantA'
    );
    expect(
      unboundList.body.integrations.map((c: any) => c.id),
      JSON.stringify(unboundList.body)
    ).not.toContain(bindingA.channel);
    const unboundPost = await request(
      'POST',
      '/posts',
      schedule(bindingA.channel, bindingA.id),
      'merchantA'
    );
    expect(unboundPost.status, JSON.stringify(unboundPost.body)).toBe(400);
    const unboundSchedule = await request(
      'POST',
      '/posts',
      { ...schedule(bindingA.channel, bindingA.id), type: 'update' },
      'merchantA'
    );
    expect(unboundSchedule.status).toBe(400);

    const postedBAfter = await request(
      'POST',
      '/posts',
      schedule(bindingB.channel, bindingB.id, 'schedule', mediaB),
      'merchantB',
      { org: orgB }
    );
    expect(postedBAfter.status, JSON.stringify(postedBAfter.body)).toBe(201);
  });

  it('lets a Super Admin impersonating the merchant post, and keeps the post on the merchant channel afterwards', async () => {
    vi.stubEnv('BROWSER_PUBLISHING_DISCOVERY', 'true');
    const again = await bind(opsA, merchantIdA);
    const channel = again.body.channels[0].id;
    const bindingId = again.body.id;

    const impersonatedList = await request(
      'GET',
      '/integrations/list',
      undefined,
      'operator',
      {
        impersonate: impersonateA,
      }
    );
    expect(impersonatedList.status, JSON.stringify(impersonatedList.body)).toBe(
      200
    );
    expect(impersonatedList.body.integrations.map((c: any) => c.id)).toEqual(
      expect.arrayContaining([channel])
    );

    const created = await request(
      'POST',
      '/posts',
      schedule(channel, bindingId),
      'operator',
      { impersonate: impersonateA }
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const postId = created.body[0].postId;
    // ending impersonation leaves the scheduled post owned by A's channel
    const stamped = await db.post.findUniqueOrThrow({
      where: { id: postId },
      include: {
        integration: {
          select: { organizationId: true, browserBindingId: true },
        },
      },
    });
    expect(stamped.organizationId).toBe(orgA);
    expect(stamped.integrationId).toBe(channel);
    expect(stamped.integration.organizationId).toBe(orgA);
    expect(stamped.integration.browserBindingId).toBe(bindingId);
    expect(stamped.state).toBe('QUEUE');

    // impersonating a plain member does not hand over the merchant channels
    const memberList = await request(
      'GET',
      '/integrations/list',
      undefined,
      'operator',
      {
        impersonate: impersonateMember,
      }
    );
    expect(memberList.body.integrations.map((c: any) => c.id)).not.toContain(
      channel
    );
    const memberPost = await request(
      'POST',
      '/posts',
      schedule(channel, bindingId),
      'operator',
      { impersonate: impersonateMember }
    );
    expect(memberPost.status, JSON.stringify(memberPost.body)).toBe(400);
  });

  it('blocks a generic OAuth user whose providerId collides with the merchant id', async () => {
    const live = await bind(opsA, merchantIdA);
    const channel = live.body.channels[0].id;
    const bindingId = live.body.id;

    const list = await request(
      'GET',
      '/integrations/list',
      undefined,
      'oauthCollision'
    );
    expect(list.status).toBe(200);
    const ids = list.body.integrations.map((c: any) => c.id);
    expect(ids).toContain(official.id);
    expect(ids).not.toContain(channel);

    const beforePosts = await db.post.count({
      where: { organizationId: orgA, integrationId: channel },
    });
    const post = await request(
      'POST',
      '/posts',
      schedule(channel, bindingId),
      'oauthCollision'
    );
    expect(post.status).toBe(400);
    expect(
      await db.post.count({
        where: { organizationId: orgA, integrationId: channel },
      })
    ).toBe(beforePosts);
  });

  it('allows workspace members to adjust calendar dates on published posts and historical receipts while blocking schedule and queue changes', async () => {
    const live = await bind(opsA, merchantIdA);
    const channel = live.body.channels[0].id;
    const wfCurrent = 'wf_current_' + randomUUID();
    const wfHistorical = 'wf_hist_' + randomUUID();
    const oldDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const histDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);

    const publishedPost = await db.post.create({
      data: {
        organizationId: orgA,
        integrationId: channel,
        content: 'Published browser post',
        group: randomUUID(),
        publishDate: oldDate,
        browserDueAt: oldDate,
        browserWorkflowId: wfCurrent,
        state: 'PUBLISHED',
      },
    });
    await db.browserPostOccurrence.createMany({
      data: [
        {
          workflowId: wfCurrent,
          postId: publishedPost.id,
          dueAt: oldDate,
          status: 'published',
          settledAt: new Date(oldDate.getTime() + 60_000),
        },
        {
          workflowId: wfHistorical,
          postId: publishedPost.id,
          dueAt: histDate,
          status: 'published',
          settledAt: new Date(histDate.getTime() + 60_000),
        },
      ],
    });
    const queuedPost = await db.post.create({
      data: {
        organizationId: orgA,
        integrationId: channel,
        content: 'Queued browser post',
        group: randomUUID(),
        publishDate: new Date(Date.now() + 2 * 60 * 60 * 1000),
        state: 'QUEUE',
      },
    });

    const newPublishedDate = new Date(
      Date.now() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();
    const movePublished = await request(
      'PUT',
      '/posts/' + publishedPost.id + '/date',
      { date: newPublishedDate, action: 'update' },
      'member'
    );
    expect(movePublished.status, JSON.stringify(movePublished.body)).toBe(200);

    const newHistoricalDate = new Date(
      Date.now() - 4 * 24 * 60 * 60 * 1000
    ).toISOString();
    const moveHistorical = await request(
      'PUT',
      '/posts/' + publishedPost.id + '/date',
      {
        date: newHistoricalDate,
        action: 'update',
        workflowId: wfHistorical,
      },
      'member'
    );
    expect(moveHistorical.status, JSON.stringify(moveHistorical.body)).toBe(
      200
    );
    const updatedOccurrence = await db.browserPostOccurrence.findUniqueOrThrow({
      where: { workflowId: wfHistorical },
    });
    expect(updatedOccurrence.calendarDate?.toISOString()).toBe(
      newHistoricalDate
    );

    const reschedulePublished = await request(
      'PUT',
      '/posts/' + publishedPost.id + '/date',
      {
        date: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
        action: 'schedule',
      },
      'member'
    );
    expect(reschedulePublished.status).toBe(400);

    const moveQueued = await request(
      'PUT',
      '/posts/' + queuedPost.id + '/date',
      {
        date: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
        action: 'update',
      },
      'member'
    );
    expect(moveQueued.status).toBe(400);
  });

  it('exposes bulk-saved merchant bindings in the merchant editor channel list', async () => {
    vi.stubEnv('BROWSER_PUBLISHING_DISCOVERY', 'true');
    const orgC = randomUUID();
    const merchantIdC = randomUUID();
    extraOrgs.push(orgC);

    await db.organization.create({
      data: {
        id: orgC,
        apiKey: orgC,
        name: 'Bulk Editor Workspace',
        users: {
          create: [
            {
              role: 'SUPERADMIN',
              user: {
                create: {
                  id: actors.merchantC,
                  providerName: 'GENERIC',
                  providerId: merchantIdC,
                  email: merchantIdC + '@sso.merchant',
                  timezone: 0,
                },
              },
            },
            { role: 'USER', user: { connect: { id: actors.operator } } },
            { role: 'USER', user: { connect: { id: actors.member } } },
          ],
        },
      },
    });

    const enabled = await request(
      'PUT',
      '/admin/browser-publishing/' + orgC,
      { merchantId: merchantIdC, enabled: true },
      'operator',
      { org: orgC }
    );
    expect(enabled.status).toBe(200);

    const before = await request(
      'GET',
      '/integrations/list',
      undefined,
      'merchantC',
      { org: orgC }
    );
    expect(before.status).toBe(200);
    expect(
      before.body.integrations.filter((integration: any) =>
        String(integration.identifier || '').startsWith('browser-')
      )
    ).toEqual([]);

    const saved = await request(
      'PUT',
      '/admin/merchants/' + orgC + '/bindings',
      {
        bindings: [
          {
            provider: 'bitbrowser',
            profileId: 'bulk-editor-window',
            name: 'Brand',
            platforms: ['tiktok', 'xiaohongshu'],
          },
        ],
        removedBindingIds: [],
      },
      'operator',
      { org: orgC }
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.bindings).toHaveLength(1);
    const savedChannels = saved.body.bindings[0].channels;
    expect(
      savedChannels.map((c: any) => c.providerIdentifier).sort()
    ).toEqual(['browser-tiktok', 'browser-xiaohongshu']);

    const afterMerchant = await request(
      'GET',
      '/integrations/list',
      undefined,
      'merchantC',
      { org: orgC }
    );
    expect(afterMerchant.status).toBe(200);
    const merchantChannelIds = afterMerchant.body.integrations
      .filter((integration: any) =>
        String(integration.identifier || '').startsWith('browser-')
      )
      .map((integration: any) => integration.id)
      .sort();
    expect(merchantChannelIds).toEqual(
      savedChannels.map((c: any) => c.id).sort()
    );

    const afterMember = await request(
      'GET',
      '/integrations/list',
      undefined,
      'member',
      { org: orgC }
    );
    expect(afterMember.status).toBe(200);
    const memberIds = afterMember.body.integrations.map(
      (integration: any) => integration.id
    );
    for (const channel of savedChannels) {
      expect(memberIds).not.toContain(channel.id);
    }
  });
});
