import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { TemporalService } from 'nestjs-temporal-core';
import { BrowserPublishingController } from '@gitroom/backend/api/routes/browser-publishing.controller';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { PublicAuthMiddleware } from '@gitroom/backend/services/auth/public.auth.middleware';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { AuthService as Session } from '@gitroom/helpers/auth/auth.service';
import { runWithContext } from '@gitroom/nestjs-libraries/chat/async.storage';
import { resolveMcpAuth } from '@gitroom/nestjs-libraries/chat/start.mcp';
import { IntegrationListTool } from '@gitroom/nestjs-libraries/chat/tools/integration.list.tool';
import { IntegrationSchedulePostTool } from '@gitroom/nestjs-libraries/chat/tools/integration.schedule.post';
import { IntegrationTriggerTool } from '@gitroom/nestjs-libraries/chat/tools/integration.trigger.tool';
import { PostAttachmentsTool } from '@gitroom/nestjs-libraries/chat/tools/post.attachments.tool';
import { PostSettingsTool } from '@gitroom/nestjs-libraries/chat/tools/post.settings.tool';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { BrowserOccurrenceRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-occurrence.repository';
import { BrowserPublishingRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.repository';
import { BrowserPublishingService } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { OAuthRepository } from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.repository';
import { OAuthService } from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import {
  PrismaRepository,
  PrismaService,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

vi.hoisted(() => {
  process.env.STORAGE_PROVIDER = 'local';
  process.env.UPLOAD_DIRECTORY = process.env.TMPDIR || '/tmp';
});

const url = process.env.BROWSER_CHANNEL_TEST_DATABASE_URL;

describe.skipIf(!url)('merchant OAuth and MCP delegation access', () => {
  const organizationId = randomUUID();
  const foreignOrg = randomUUID();
  const ownerMerchantId = randomUUID();
  const foreignMerchantId = randomUUID();
  const apiKey = 'orgkey_' + randomUUID();
  const tokens = {
    owner: 'pos_' + randomUUID(),
    member: 'pos_' + randomUUID(),
    foreignMerchant: 'pos_' + randomUUID(),
    disabledOwner: 'pos_' + randomUUID(),
  };
  const actors = {
    operator: randomUUID(),
    owner: randomUUID(),
    member: randomUUID(),
    foreignMerchant: randomUUID(),
    disabledOwner: randomUUID(),
  };

  let db: PrismaService;
  let app: INestApplication;
  let oauthService: OAuthService;
  let organizationService: OrganizationService;
  let postsService: PostsService;
  let listTool: any;
  let scheduleTool: any;
  let triggerTool: any;
  let settingsTool: any;
  let attachmentsTool: any;
  let oauthAppId: string;
  let browserChannelId: string;
  let officialChannelId: string;
  let browserPostId: string;
  let media: { id: string; path: string };

  const adminRequest = async (method: string, path: string, body?: unknown) => {
    const response = await fetch((await app.getUrl()) + path, {
      method,
      headers: {
        'content-type': 'application/json',
        auth: Session.signJWT({
          id: actors.operator,
          email: actors.operator + '@example.test',
          providerName: 'LOCAL',
          activated: true,
        }),
        authorization: organizationId,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  const publicRequest = async (
    method: string,
    path: string,
    token: string,
    body?: unknown
  ) => {
    const response = await fetch((await app.getUrl()) + '/public/v1' + path, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: token,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  const publicPostBody = (
    channelId: string,
    type: 'schedule' | 'draft' = 'schedule'
  ) => ({
    type,
    date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    shortLink: false,
    tags: [],
    posts: [
      {
        integration: { id: channelId },
        settings: { __type: 'browser-tiktok' },
        value: [
          {
            content: 'OAuth delegated post',
            image: [{ id: media.id, path: media.path }],
          },
        ],
      },
    ],
  });

  const makeContext = () => {
    const map = new Map<string, any>();
    return {
      requestContext: {
        get: (key: string) => map.get(key),
        set: (key: string, value: any) => map.set(key, value),
      },
    } as any;
  };

  const runMcpWithToken = async <T>(
    token: string,
    fn: (context: any) => Promise<T>
  ): Promise<T> => {
    const resolved = await resolveMcpAuth(
      token,
      oauthService,
      organizationService
    );
    expect(resolved).toBeTruthy();
    return runWithContext(
      {
        requestId: token,
        auth: resolved!.organization,
        actor: resolved!.actor,
      },
      async () => {
        const context = makeContext();
        return fn(context);
      }
    );
  };

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', url!);
    vi.stubEnv('JWT_SECRET', 'merchant-oauth-delegation-test-secret');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
    vi.stubEnv('BROWSER_PUBLISHING_DISCOVERY', 'true');

    const testingModule = await Test.createTestingModule({
      controllers: [BrowserPublishingController, PublicIntegrationsController],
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
        PublicAuthMiddleware,
        UsersService,
        UsersRepository,
        OrganizationService,
        OrganizationRepository,
        OAuthService,
        OAuthRepository,
        PrismaService,
        PrismaRepository,
        IntegrationManager,
        IntegrationRepository,
        IntegrationService,
        NotificationService,
        NotificationsRepository,
        BrowserPublishingRepository,
        BrowserOccurrenceRepository,
        BrowserPublishingService,
        MediaRepository,
        MediaService,
        PostsService,
        PostsRepository,
        EncryptionService,
        { provide: EmailService, useValue: { sendEmail: vi.fn() } },
        { provide: AutomationService, useValue: { channelActions: () => [] } },
        { provide: APP_GUARD, useClass: PoliciesGuard },
        {
          provide: PermissionsService,
          useValue: { check: () => ({ can: () => true }) },
        },
        IntegrationListTool,
        IntegrationSchedulePostTool,
        IntegrationTriggerTool,
        PostSettingsTool,
        PostAttachmentsTool,
      ],
    })
      .useMocker(() => ({}))
      .compile();

    db = testingModule.get(PrismaService);
    oauthService = testingModule.get(OAuthService);
    organizationService = testingModule.get(OrganizationService);
    postsService = testingModule.get(PostsService);
    listTool = await testingModule.get(IntegrationListTool).run();
    scheduleTool = await testingModule.get(IntegrationSchedulePostTool).run();
    triggerTool = await testingModule.get(IntegrationTriggerTool).run();
    settingsTool = await testingModule.get(PostSettingsTool).run();
    attachmentsTool = await testingModule.get(PostAttachmentsTool).run();

    await db.organization.create({
      data: {
        id: organizationId,
        apiKey,
        name: 'OAuth Merchant Workspace',
      },
    });
    await db.organization.create({
      data: {
        id: foreignOrg,
        apiKey: 'foreign_' + apiKey,
        name: 'Foreign Merchant Workspace',
      },
    });

    await db.user.create({
      data: {
        id: actors.owner,
        activated: true,
        providerName: 'GENERIC',
        providerId: ownerMerchantId,
        email: ownerMerchantId + '@sso.merchant',
        timezone: 0,
        organizations: { create: { organizationId, role: 'SUPERADMIN' } },
      },
    });
    await db.user.create({
      data: {
        id: actors.operator,
        activated: true,
        isSuperAdmin: true,
        providerName: 'LOCAL',
        email: actors.operator + '@example.test',
        timezone: 0,
        organizations: { create: { organizationId, role: 'SUPERADMIN' } },
      },
    });
    await db.user.create({
      data: {
        id: actors.member,
        activated: true,
        providerName: 'LOCAL',
        email: actors.member + '@example.test',
        timezone: 0,
        organizations: { create: { organizationId, role: 'USER' } },
      },
    });
    await db.user.create({
      data: {
        id: actors.foreignMerchant,
        activated: true,
        providerName: 'GENERIC',
        providerId: foreignMerchantId,
        email: foreignMerchantId + '@sso.merchant',
        timezone: 0,
        organizations: {
          create: [
            { organizationId: foreignOrg, role: 'SUPERADMIN' },
            { organizationId, role: 'USER' },
          ],
        },
      },
    });
    await db.user.create({
      data: {
        id: actors.disabledOwner,
        activated: true,
        providerName: 'GENERIC',
        providerId: ownerMerchantId,
        email: ownerMerchantId + '.disabled@sso.merchant',
        timezone: 0,
        organizations: {
          create: { organizationId, role: 'ADMIN', disabled: true },
        },
      },
    });

    const appRow = await db.oAuthApp.create({
      data: {
        name: 'Test OAuth Client',
        redirectUrl: 'http://localhost:4200/callback',
        redirectUris: JSON.stringify(['http://localhost:4200/callback']),
        clientId: 'client_' + randomUUID(),
      },
    });
    oauthAppId = appRow.id;

    for (const [key, userId] of [
      ['owner', actors.owner],
      ['member', actors.member],
      ['foreignMerchant', actors.foreignMerchant],
      ['disabledOwner', actors.disabledOwner],
    ] as const) {
      await db.oAuthAuthorization.create({
        data: {
          oauthAppId,
          userId,
          organizationId,
          accessToken: Session.fixedEncryption(tokens[key]),
        },
      });
    }

    app = testingModule.createNestApplication({ logger: ['error'] });
    app.use(cookieParser());
    const dashboardAuth = testingModule.get(AuthMiddleware);
    const publicAuth = testingModule.get(PublicAuthMiddleware);
    app.use((req: any, res: any, next: any) =>
      (req.path.startsWith('/public/v1/') ? publicAuth : dashboardAuth)
        .use(req, res, next)
        .catch(next)
    );
    await app.listen(0, '127.0.0.1');

    const enabled = await adminRequest(
      'PUT',
      '/admin/browser-publishing/' + organizationId,
      { merchantId: ownerMerchantId, enabled: true }
    );
    expect(enabled.status).toBe(200);

    const bound = await adminRequest(
      'PUT',
      '/admin/browser-publishing/' + organizationId + '/bindings',
      {
        provider: 'bitbrowser',
        profileId: 'oauth-window',
        name: 'OAuth storefront',
        platforms: ['tiktok'],
      }
    );
    expect(bound.status, JSON.stringify(bound.body)).toBe(200);
    browserChannelId = bound.body.channels[0].id;

    officialChannelId = (
      await db.integration.create({
        data: {
          organizationId,
          internalId: randomUUID(),
          name: 'Official X',
          providerIdentifier: 'x',
          type: 'social',
          token: '',
        },
      })
    ).id;

    media = await db.media.create({
      data: {
        organizationId,
        name: 'oauth-video.mp4',
        type: 'video',
        path: 'https://media.example.test/oauth-video.mp4',
      },
    });

    const createdDraft = await postsService.createPost(
      organizationId,
      {
        type: 'draft',
        date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        shortLink: false,
        tags: [],
        posts: [
          {
            integration: { id: browserChannelId },
            settings: { __type: 'browser-tiktok' } as any,
            value: [
              {
                content: 'Existing draft',
                image: [{ id: media.id, path: media.path }],
              },
            ],
          },
        ],
      },
      'API'
    );
    browserPostId = createdDraft[0].postId;
  });

  afterAll(async () => {
    if (db) {
      const tenants = { in: [organizationId, foreignOrg] };
      await db.post.deleteMany({ where: { organizationId: tenants } });
      await db.media.deleteMany({ where: { organizationId: tenants } });
      await db.integration.deleteMany({ where: { organizationId: tenants } });
      await db.browserProfileBinding.deleteMany({
        where: { organizationId: tenants },
      });
      await db.browserPublishingMerchant.deleteMany({
        where: { organizationId: tenants },
      });
      await db.notifications.deleteMany({ where: { organizationId: tenants } });
      await db.oAuthAuthorization.deleteMany({ where: { oauthAppId } });
      if (oauthAppId) {
        await db.oAuthApp.deleteMany({ where: { id: oauthAppId } });
      }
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

  it('blocks invited members and foreign merchants from browser channels, and rejects disabled memberships on Public API OAuth tokens', async () => {
    for (const tokenKey of [
      'member',
      'foreignMerchant',
    ] as const) {
      const token = tokens[tokenKey];

      const list = await publicRequest('GET', '/integrations', token);
      expect(list.status, `${tokenKey} list`).toBe(200);
      const ids = list.body.map((item: any) => item.id);
      expect(ids, `${tokenKey} official visible`).toContain(officialChannelId);
      expect(ids, `${tokenKey} browser hidden`).not.toContain(browserChannelId);

      const post = await publicRequest(
        'POST',
        '/posts',
        token,
        publicPostBody(browserChannelId)
      );
      expect(post.status, `${tokenKey} POST /posts`).toBe(400);

      const settings = await publicRequest(
        'GET',
        '/integration-settings/' + browserChannelId,
        token
      );
      expect(settings.status, `${tokenKey} GET settings`).toBe(404);

      const trigger = await publicRequest(
        'POST',
        '/integration-trigger/' + browserChannelId,
        token,
        { methodName: 'anything', data: {} }
      );
      expect(trigger.status, `${tokenKey} trigger`).toBe(404);
      expect(trigger.body?.msg).toBe('Integration not found');

      const updateSettings = await publicRequest(
        'PUT',
        '/posts/' + browserPostId + '/settings',
        token,
        { settings: { __type: 'browser-tiktok' } }
      );
      expect(updateSettings.status, `${tokenKey} PUT settings`).toBe(400);

      const updateAttachments = await publicRequest(
        'PUT',
        '/posts/' + browserPostId + '/attachments',
        token,
        { attachments: [{ id: media.id, path: media.path }] }
      );
      expect(updateAttachments.status, `${tokenKey} PUT attachments`).toBe(400);

      const changeStatus = await publicRequest(
        'PUT',
        '/posts/' + browserPostId + '/status',
        token,
        { status: 'schedule' }
      );
      expect(changeStatus.status, `${tokenKey} PUT status`).toBe(400);
    }

    // S-V2: disabled membership invalidates the OAuth token at middleware level
    for (const [method, path, body] of [
      ['GET', '/integrations', undefined],
      ['POST', '/posts', publicPostBody(browserChannelId)],
      ['GET', '/integration-settings/' + browserChannelId, undefined],
      [
        'POST',
        '/integration-trigger/' + browserChannelId,
        { methodName: 'anything', data: {} },
      ],
      [
        'PUT',
        '/posts/' + browserPostId + '/settings',
        { settings: { __type: 'browser-tiktok' } },
      ],
      [
        'PUT',
        '/posts/' + browserPostId + '/attachments',
        { attachments: [{ id: media.id, path: media.path }] },
      ],
      ['PUT', '/posts/' + browserPostId + '/status', { status: 'schedule' }],
    ] as const) {
      const disabledRes = await publicRequest(
        method,
        path,
        tokens.disabledOwner,
        body
      );
      expect(disabledRes.status, `disabledOwner ${method} ${path}`).toBe(401);
    }
  });

  it('allows the active owner merchant OAuth token and org API keys on Public API', async () => {
    for (const credential of [tokens.owner, apiKey]) {
      const list = await publicRequest('GET', '/integrations', credential);
      expect(list.status).toBe(200);
      expect(list.body.map((item: any) => item.id)).toContain(browserChannelId);

      const scheduled = await publicRequest(
        'POST',
        '/posts',
        credential,
        publicPostBody(browserChannelId)
      );
      expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(201);

      const settings = await publicRequest(
        'GET',
        '/integration-settings/' + browserChannelId,
        credential
      );
      expect(settings.status).toBe(200);

      const updatedSettings = await publicRequest(
        'PUT',
        '/posts/' + browserPostId + '/settings',
        credential,
        { settings: { __type: 'browser-tiktok' } }
      );
      expect(updatedSettings.status).toBe(200);
    }
  });

  it('enforces OAuth delegation actor across MCP tools, rejects disabled memberships, and preserves org API key access', async () => {
    for (const tokenKey of [
      'member',
      'foreignMerchant',
    ] as const) {
      const token = tokens[tokenKey];

      const listResult = await runMcpWithToken(token, (ctx) =>
        listTool.execute({}, ctx)
      );
      const ids = (listResult as any).output.map((item: any) => item.id);
      expect(ids).toContain(officialChannelId);
      expect(ids).not.toContain(browserChannelId);

      await expect(
        runMcpWithToken(token, (ctx) =>
          scheduleTool.execute(
            {
              socialPost: [
                {
                  integrationId: browserChannelId,
                  isPremium: false,
                  date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
                  shortLink: false,
                  type: 'draft',
                  postsAndComments: [
                    { content: '<p>mcp</p>', attachments: [] },
                  ],
                  settings: [],
                },
              ],
            },
            ctx
          )
        )
      ).rejects.toThrow(/unavailable in this organization/);

      await expect(
        runMcpWithToken(token, (ctx) =>
          triggerTool.execute(
            {
              integrationId: browserChannelId,
              methodName: 'anything',
              dataSchema: [],
            },
            ctx
          )
        )
      ).rejects.toThrow(/Integration not found/);

      const settingsRes = await runMcpWithToken(token, (ctx) =>
        settingsTool.execute(
          { id: browserPostId, settings: [] },
          ctx
        )
      );
      expect((settingsRes as any).output.errors).toMatch(
        /unavailable in this organization/
      );

      const attachRes = await runMcpWithToken(token, (ctx) =>
        attachmentsTool.execute(
          { id: browserPostId, attachments: [media.path] },
          ctx
        )
      );
      expect((attachRes as any).output.errors).toMatch(
        /unavailable in this organization/
      );
    }

    // S-V2: disabled membership invalidates MCP OAuth auth resolution
    expect(
      await resolveMcpAuth(
        tokens.disabledOwner,
        oauthService,
        organizationService
      )
    ).toBeNull();

    for (const credential of [tokens.owner, apiKey]) {
      const listResult = await runMcpWithToken(credential, (ctx) =>
        listTool.execute({}, ctx)
      );
      expect((listResult as any).output.map((item: any) => item.id)).toContain(
        browserChannelId
      );

      const scheduled = await runMcpWithToken(credential, (ctx) =>
        scheduleTool.execute(
          {
            socialPost: [
              {
                integrationId: browserChannelId,
                isPremium: false,
                date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
                shortLink: false,
                type: 'draft',
                postsAndComments: [{ content: '<p>mcp ok</p>', attachments: [] }],
                settings: [],
              },
            ],
          },
          ctx
        )
      );
      expect(Array.isArray((scheduled as any).output)).toBe(true);

      const settingsRes = await runMcpWithToken(credential, (ctx) =>
        settingsTool.execute(
          { id: browserPostId, settings: [] },
          ctx
        )
      );
      expect((settingsRes as any).output.postId).toBe(browserPostId);
    }
  });
});
