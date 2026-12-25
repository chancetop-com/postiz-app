import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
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
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { TemporalService } from 'nestjs-temporal-core';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { PublicAuthMiddleware } from '@gitroom/backend/services/auth/public.auth.middleware';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import {
  PrismaRepository,
  PrismaService,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

const dbUrl = process.env.DATABASE_URL;

describe.skipIf(!dbUrl)('S-F-7 & S-F-8 Public API DB/HTTP integration', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const apiKeyA = `key-${randomUUID()}`;
  const apiKeyB = `key-${randomUUID()}`;
  const userA = randomUUID();
  const userB = randomUUID();
  const browserIntId = randomUUID();
  const xIntId = randomUUID();
  const bindingId = randomUUID();

  let db: PrismaService;
  let app: INestApplication;
  let baseUrl: string;
  let postingAllowed = true;
  const start = vi.fn().mockResolvedValue({});
  const signalWithStart = vi.fn().mockResolvedValue({});

  const req = async (
    method: string,
    path: string,
    apiKey: string,
    body?: unknown
  ) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: apiKey,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  };

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'ticket-06-public-scheduling-test-secret');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
    vi.stubEnv('STORAGE_PROVIDER', 'local');
    vi.stubEnv('UPLOAD_DIRECTORY', process.env.TMPDIR || '/tmp');

    const mod = await Test.createTestingModule({
      controllers: [PublicIntegrationsController],
      providers: [
        {
          provide: TemporalService,
          useValue: {
            client: {
              getRawClient: () => ({
                workflow: {
                  list: () => (async function* () {})(),
                  start,
                  signalWithStart,
                },
              }),
            },
          },
        },
        PublicAuthMiddleware,
        PrismaService,
        PrismaRepository,
        PostsService,
        PostsRepository,
        IntegrationManager,
        IntegrationService,
        IntegrationRepository,
        OrganizationService,
        OrganizationRepository,
        UsersService,
        UsersRepository,
        MediaService,
        MediaRepository,
        EncryptionService,
        { provide: AutomationService, useValue: { channelActions: () => [] } },
        { provide: APP_GUARD, useClass: PoliciesGuard },
        {
          provide: PermissionsService,
          useValue: { check: () => ({ can: () => postingAllowed }) },
        },
      ],
    })
      .useMocker(() => ({}))
      .compile();

    db = mod.get(PrismaService);
    app = mod.createNestApplication({ logger: false });
    app.use(cookieParser());
    const publicAuth = mod.get(PublicAuthMiddleware);
    app.use((request: any, response: any, next: any) =>
      publicAuth.use(request, response, next).catch(next)
    );
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();

    await db.organization.create({
      data: {
        id: orgA,
        apiKey: apiKeyA,
        name: 'Org A',
        users: {
          create: {
            role: 'SUPERADMIN',
            user: {
              create: {
                id: userA,
                email: `${userA}@example.test`,
                providerName: 'LOCAL',
                activated: true,
                timezone: 0,
              },
            },
          },
        },
      },
    });
    await db.organization.create({
      data: {
        id: orgB,
        apiKey: apiKeyB,
        name: 'Org B',
        users: {
          create: {
            role: 'SUPERADMIN',
            user: {
              create: {
                id: userB,
                email: `${userB}@example.test`,
                providerName: 'LOCAL',
                activated: true,
                timezone: 0,
              },
            },
          },
        },
      },
    });
    await db.browserPublishingMerchant.create({
      data: {
        organizationId: orgA,
        merchantId: `merchant-${orgA}`,
        enabled: true,
        bindings: {
          create: {
            id: bindingId,
            provider: 'sau',
            profileId: `profile-${randomUUID()}`,
            name: 'Browser Profile A',
            active: true,
          },
        },
      },
    });
    await db.integration.create({
      data: {
        id: browserIntId,
        organizationId: orgA,
        name: 'Browser TikTok A',
        providerIdentifier: 'browser-tiktok',
        type: 'social',
        internalId: randomUUID(),
        token: 'unused',
        browserBindingId: bindingId,
      },
    });
    await db.integration.create({
      data: {
        id: xIntId,
        organizationId: orgA,
        name: 'X Channel A',
        providerIdentifier: 'x',
        type: 'social',
        internalId: randomUUID(),
        token: 'unused',
      },
    });
  }, 30_000);

  beforeEach(() => {
    postingAllowed = true;
    start.mockClear();
    signalWithStart.mockClear();
  });

  afterAll(async () => {
    if (db) {
      const tenants = { in: [orgA, orgB] };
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
      await db.user.deleteMany({ where: { id: { in: [userA, userB] } } });
    }
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('enforces dual-org isolation, sau 409 lock, browser quota, timezone rules, browserWorkflowId rotation, and V113 signaling on PUT /public/v1/posts/:id/date', async () => {
    const initialDue = new Date(Date.now() + 7 * 86_400_000);
    const oldBrowserWf = `post_${randomUUID()}`;
    const browserPost = await db.post.create({
      data: {
        organizationId: orgA,
        integrationId: browserIntId,
        group: randomUUID(),
        content: 'browser post',
        settings: '{}',
        image: '[]',
        publishDate: initialDue,
        browserDueAt: initialDue,
        browserWorkflowId: oldBrowserWf,
        browserLocked: true,
        state: 'QUEUE',
      },
    });
    const ordinaryPost = await db.post.create({
      data: {
        organizationId: orgA,
        integrationId: xIntId,
        group: randomUUID(),
        content: 'ordinary post',
        settings: '{}',
        image: JSON.stringify([
          {
            id: 'm-1',
            path: 'https://cdn.example/pic.png',
            alt: 'cover',
            secretExtra: 'strip-me',
          },
        ]),
        note: 'keep-on-update',
        publishDate: initialDue,
        state: 'QUEUE',
      },
    });

    // Dual-org isolation
    const foreign = await req(
      'PUT',
      `/public/v1/posts/${browserPost.id}/date`,
      apiKeyB,
      { date: '2027-06-15T10:00:00', timezone: 'America/New_York' }
    );
    expect(foreign.status).toBe(404);

    // Offset forbidden with timezone
    const withOffset = await req(
      'PUT',
      `/public/v1/posts/${browserPost.id}/date`,
      apiKeyA,
      { date: '2027-06-15T10:00:00Z', timezone: 'America/New_York' }
    );
    expect(withOffset.status).toBe(400);

    // Past date rejected
    const past = await req(
      'PUT',
      `/public/v1/posts/${browserPost.id}/date`,
      apiKeyA,
      { date: '2020-01-01T00:00:00Z' }
    );
    expect(past.status).toBe(400);

    // SAU uploading/review-pending lock returns 409
    const locked = await req(
      'PUT',
      `/public/v1/posts/${browserPost.id}/date`,
      apiKeyA,
      { date: '2027-06-15T10:00:00', timezone: 'America/New_York' }
    );
    expect(locked.status).toBe(409);

    // Unlock, then test browser schedule quota check
    await db.post.update({
      where: { id: browserPost.id },
      data: { browserLocked: false },
    });
    postingAllowed = false;
    const quota = await req(
      'PUT',
      `/public/v1/posts/${browserPost.id}/date`,
      apiKeyA,
      { date: '2027-06-15T10:00:00', timezone: 'America/New_York' }
    );
    expect(quota.status).toBe(402);

    // Unlocked + quota allowed rotates browserWorkflowId and starts browserPostWorkflow
    postingAllowed = true;
    const moved = await req(
      'PUT',
      `/public/v1/posts/${browserPost.id}/date`,
      apiKeyA,
      { date: '2027-06-15T10:00:00', timezone: 'America/New_York' }
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toEqual({
      postId: browserPost.id,
      publishDate: '2027-06-15T14:00:00',
    });
    const updatedBrowser = await db.post.findUniqueOrThrow({
      where: { id: browserPost.id },
    });
    expect(updatedBrowser.browserWorkflowId).toBeTruthy();
    expect(updatedBrowser.browserWorkflowId).not.toBe(oldBrowserWf);
    expect(start).toHaveBeenCalledWith(
      'browserPostWorkflow',
      expect.objectContaining({
        workflowId: updatedBrowser.browserWorkflowId,
        workflowIdConflictPolicy: 'USE_EXISTING',
      })
    );

    // Ordinary post reschedule preserves Post.note and signals postWorkflowV113 with USE_EXISTING
    const movedOrdinary = await req(
      'PUT',
      `/public/v1/posts/${ordinaryPost.id}/date`,
      apiKeyA,
      { date: '2027-06-16T09:00:00Z' }
    );
    expect(movedOrdinary.status).toBe(200);
    expect(
      (await db.post.findUniqueOrThrow({ where: { id: ordinaryPost.id } })).note
    ).toBe('keep-on-update');
    expect(signalWithStart).toHaveBeenCalledWith(
      'postWorkflowV113',
      expect.objectContaining({
        workflowId: `post_${ordinaryPost.id}`,
        signal: 'postScheduleChanged',
        workflowIdConflictPolicy: 'USE_EXISTING',
      })
    );

    // S-F-8 HTTP pagination and attachment projection
    const badPage = await req(
      'GET',
      '/public/v1/posts?startDate=2027-06-01T00:00:00Z&endDate=2027-06-30T00:00:00Z&page=1.5',
      apiKeyA
    );
    expect(badPage.status).toBe(400);

    const paged = await req(
      'GET',
      '/public/v1/posts?startDate=2027-06-01T00:00:00Z&endDate=2027-06-30T00:00:00Z&page=0&includeAttachments=true',
      apiKeyA
    );
    expect(paged.status).toBe(200);
    expect(paged.body).toMatchObject({
      total: 2,
      page: 0,
      limit: 100,
      hasMore: false,
    });
    const ordItem = paged.body.posts.find((p: any) => p.id === ordinaryPost.id);
    expect(ordItem.note).toBe('keep-on-update');
    expect(ordItem).not.toHaveProperty('image');
    expect(ordItem.attachments).toEqual([
      {
        id: 'm-1',
        path: 'https://cdn.example/pic.png',
        alt: 'cover',
      },
    ]);
  });
});
