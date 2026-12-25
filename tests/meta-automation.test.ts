import 'reflect-metadata';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Module, ValidationPipe } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import express from 'express';
import dayjs from 'dayjs';
import { AutomationsController } from '@gitroom/backend/api/routes/automations.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { AutomationRepository } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { AgentGraphInsertService } from '@gitroom/nestjs-libraries/agent/agent.graph.insert.service';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { TemporalService } from 'nestjs-temporal-core';
import { SubscriptionExceptionFilter } from '@gitroom/backend/services/auth/permissions/subscription.exception';
import { HttpExceptionFilter } from '@gitroom/nestjs-libraries/services/exception.filter';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { InstagramStandaloneProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.standalone.provider';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { matchesIntegrationWhere } from './fixtures/integration-where';

process.env.JWT_SECRET = 'ticket-13-secret';
process.env.FRONTEND_URL = 'http://localhost:4200';
process.env.FACEBOOK_APP_ID = 'fb-app-1';
process.env.FACEBOOK_APP_SECRET = 'fb-app-secret';
process.env.INSTAGRAM_APP_ID = 'ig-app-1';
process.env.INSTAGRAM_APP_SECRET = 'ig-app-secret';

type IntegrationRow = {
  id: string;
  organizationId: string;
  internalId: string;
  rootInternalId: string | null;
  providerIdentifier: string;
  name: string;
  picture: string | null;
  profile: string | null;
  token: string;
  refreshToken: string;
  tokenExpiration: Date | null;
  disabled: boolean;
  deletedAt: Date | null;
  refreshNeeded: boolean;
  inBetweenSteps: boolean;
  type: string;
  customInstanceDetails: string | null;
  additionalSettings: string | null;
  scopes: string | null;
  postingTimes: string;
  customerId: string | null;
  customer?: any;
  browserBindingId?: string | null;
  browserBinding?: any;
  customName?: string | null;
};

type AutomationRow = {
  id: string;
  organizationId: string;
  name: string;
  platform: string;
  activated: boolean;
  data: string;
  channels: string[];
  deletedAt: Date | null;
  createdAt: Date;
};

type RunRow = {
  quotaReservedAt?: Date;
  dispatchingAction?: string | null;
  replyId?: string;
  messageId?: string;
  eventId?: string;
  id: string;
  organizationId: string;
  automationId: string;
  integrationId: string;
  postId: string | null;
  platform: string;
  commentId: string;
  senderId: string;
  senderName: string;
  text: string;
  status: 'QUEUED' | 'SENT' | 'FAILED' | 'SKIPPED';
  reason: string | null;
  createdAt: Date;
};

type OptOutRow = {
  platform: string;
  accountId: string;
  senderId: string;
};

const signMeta = (rawBody: string, secret: string) =>
  'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');

const createHarness = () => {
  const integrations: IntegrationRow[] = [];
  const automations: AutomationRow[] = [];
  const runs: RunRow[] = [];
  const optOuts: OptOutRow[] = [];
  const posts: Array<{
    id: string;
    organizationId: string;
    integrationId: string;
    releaseId: string | null;
    automationId: string | null;
    content: string;
    deletedAt: Date | null;
  }> = [];
  const redisMap = new Map<string, string>();

  let currentOrg = {
    id: 'org-a',
    apiKey: 'api-a',
    users: [{ role: 'ADMIN' as 'USER' | 'ADMIN' | 'SUPERADMIN', disabled: false, user: { id: 'user-1' } }],
  };
  let currentSub: any = { subscriptionTier: 'STANDARD' };

  const temporalSignals: Array<{ workflowId: string; signal: string; args: any[] }> = [];
  const notifications: Array<{ orgId: string; message: string }> = [];

  const replySpy = vi.fn(async () => ({ id: 'reply-1' }));
  const dmSpy = vi.fn(async () => ({ id: 'dm-1' }));
  const grantedScopesSpy = vi.fn(async (integration: any) => {
    if (integration.providerIdentifier === 'facebook') {
      return ['pages_show_list', 'pages_manage_posts', 'pages_manage_metadata', 'pages_messaging'];
    }
    if (integration.providerIdentifier === 'instagram') {
      return ['pages_show_list', 'instagram_basic', 'pages_manage_metadata', 'instagram_manage_messages'];
    }
    return undefined;
  });

  const fbProvider = Object.assign(new FacebookProvider(), {
    grantedScopes: grantedScopesSpy,
  });
  const igProvider = Object.assign(new InstagramProvider(), {
    grantedScopes: grantedScopesSpy,
  });
  const igStandaloneProvider = new InstagramStandaloneProvider();

  // Attach test-controlled webhook/action methods onto providers while preserving
  // real FacebookProvider.metaWebhookVerification / metaMessageEvents / scopes / optionalScopes
  const patchProviderActions = (provider: any, accountKey: string) => {
    provider.automationCommentExists = vi.fn(async () => true);
    provider.automationReply = replySpy;
    provider.automationDm = dmSpy;
    provider.automationSubscribe = vi.fn(async () => {});
    provider.automationEvents = (payload: any) => {
      const msgs = FacebookProvider.metaMessageEvents(payload);
      const comments = (payload?.entry || []).flatMap((entry: any) =>
        (entry?.changes || [])
          .filter((c: any) => c?.field === 'feed' || c?.field === 'comments')
          .map((c: any) => ({
            type: 'comment' as const,
            accountId: String(entry.id || accountKey),
            postIds: [String(c.value?.post_id || c.value?.media?.id || '111_222')],
            commentId: String(c.value?.comment_id || c.value?.id || '999'),
            senderId: String(c.value?.from?.id || 'commenter-1'),
            senderName: String(c.value?.from?.name || 'Commenter'),
            text: String(c.value?.message || c.value?.text || ''),
          }))
      );
      return [...msgs, ...comments];
    };
  };
  patchProviderActions(fbProvider, 'fb');
  patchProviderActions(igProvider, 'ig');
  patchProviderActions(igStandaloneProvider, 'ig-standalone');

  const integrationManager = {
    getAllAutomations: () =>
      [fbProvider, igProvider, igStandaloneProvider].map((p) => ({
        identifier: p.identifier,
        name: p.name,
        actions:
          p.identifier === 'facebook'
            ? [
                { type: 'reply', label: 'Reply', methodName: 'automationReply', scopes: ['pages_manage_engagement'] },
                { type: 'dm', label: 'DM', methodName: 'automationDm', scopes: ['pages_messaging'] },
              ]
            : p.identifier === 'instagram'
            ? [
                { type: 'reply', label: 'Reply', methodName: 'automationReply', scopes: ['instagram_manage_comments'] },
                { type: 'dm', label: 'DM', methodName: 'automationDm', scopes: ['instagram_manage_messages'] },
              ]
            : [
                { type: 'reply', label: 'Reply', methodName: 'automationReply', scopes: ['instagram_business_manage_comments'] },
                { type: 'dm', label: 'DM', methodName: 'automationDm', scopes: ['instagram_business_manage_messages'] },
              ],
      })),
    getSocialIntegration: (identifier: string) => {
      if (identifier === 'facebook') return fbProvider;
      if (identifier === 'instagram') return igProvider;
      if (identifier === 'instagram-standalone') return igStandaloneProvider;
      throw new Error(`Unknown provider ${identifier}`);
    },
    getMigrationSources: () => [],
    getAllowedSocialsIntegrations: () => ['facebook', 'instagram', 'instagram-standalone'],
    isHiddenProvider: () => false,
  } as unknown as IntegrationManager;

  const prismaIntegration = {
    model: {
      $transaction: async (write: Function) => write(prismaIntegration.model),
      $queryRaw: async () => [{id: 'org-a'}],
      integration: {
        findFirst: async (args: any = {}) => {
          const r = integrations.find((row) => matchesIntegrationWhere(row, args?.where));
          return r ? { ...r } : null;
        },
        findUnique: async (args: any = {}) => {
          const orgId = args?.where?.organizationId_internalId?.organizationId;
          const internalId = args?.where?.organizationId_internalId?.internalId;
          const r = integrations.find((row) =>
            orgId
              ? row.organizationId === orgId && row.internalId === internalId
              : row.id === args?.where?.id
          );
          return r ? { ...r } : null;
        },
        findMany: async (args: any = {}) =>
          integrations.filter((row) => matchesIntegrationWhere(row, args?.where)).map((r) => ({ ...r })),
        count: async (args: any = {}) =>
          integrations.filter((row) => matchesIntegrationWhere(row, args?.where)).length,
        upsert: async (args: any) => {
          const { internalId, organizationId } = args.where.organizationId_internalId;
          const row = integrations.find(i => i.internalId === internalId && i.organizationId === organizationId);
          if (!row) return prismaIntegration.model.integration.create({data: args.create});
          Object.assign(row, args.update);
          return {...row};
        },
        create: async (args: any) => {
          const row: IntegrationRow = {
            id: args.data.id || `int-${integrations.length + 1}`,
            organizationId: args.data.organizationId,
            internalId: args.data.internalId,
            rootInternalId: args.data.rootInternalId ?? null,
            providerIdentifier: args.data.providerIdentifier,
            name: args.data.name,
            picture: args.data.picture ?? null,
            profile: args.data.profile ?? null,
            token: args.data.token,
            refreshToken: args.data.refreshToken ?? '',
            tokenExpiration: args.data.tokenExpiration ?? null,
            disabled: args.data.disabled ?? false,
            deletedAt: null,
            refreshNeeded: args.data.refreshNeeded ?? false,
            inBetweenSteps: args.data.inBetweenSteps ?? false,
            type: args.data.type ?? 'social',
            customInstanceDetails: args.data.customInstanceDetails ?? null,
            additionalSettings: args.data.additionalSettings ?? null,
            scopes: args.data.scopes ?? null,
            postingTimes: args.data.postingTimes ?? '[]',
            customerId: null,
          };
          integrations.push(row);
          return { ...row };
        },
        update: async (args: any) => {
          const row = integrations.find((r) => matchesIntegrationWhere(r, args?.where));
          if (!row) throw new Error('Row not found');
          Object.assign(row, args.data);
          return { ...row };
        },
        updateMany: async (args: any) => {
          const matches = integrations.filter((r) => matchesIntegrationWhere(r, args?.where));
          for (const m of matches) {
            Object.assign(m, args.data);
          }
          return { count: matches.length };
        },
      },
    },
  };

  const encryptionService = new EncryptionService();
  const integrationRepo = new IntegrationRepository(
    prismaIntegration as any,
    { model: { post: { count: async () => 0 } } } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    encryptionService
  );
  const integrationService = new IntegrationService(
    integrationRepo,
    {} as any,
    integrationManager,
    { inAppNotification: async () => {} } as any,
    { refreshTokens: async () => {} } as any,
    { addTemporal: async () => {} } as any,
    encryptionService,
    {} as any
  );

  const automationRepo = {
    acquireLock: AutomationRepository.prototype.acquireLock,
    releaseLock: AutomationRepository.prototype.releaseLock,
    getAutomations: async (orgId: string) =>
      automations.filter((a) => a.organizationId === orgId && !a.deletedAt),
    getAutomation: async (orgId: string, id: string) =>
      automations.find((a) => a.organizationId === orgId && a.id === id && !a.deletedAt) || null,
    countAutomations: async (orgId: string) =>
      automations.filter((a) => a.organizationId === orgId && !a.deletedAt).length,
    existingIntegrationIds: async (_orgId: string, _platform: string, ids: string[]) => ids,
    createOrUpdateAutomation: async (
      orgId: string,
      data: { name: string; platform: string; data: string; channels: string[] },
      id?: string,
      activated = true
    ) => {
      if (id) {
        const existing = automations.find((a) => a.organizationId === orgId && a.id === id);
        if (!existing) throw new Error('Not found');
        Object.assign(existing, { ...data, activated });
        return { ...existing };
      }
      const created: AutomationRow = {
        id: `auto-${automations.length + 1}`,
        organizationId: orgId,
        ...data,
        activated,
        deletedAt: null,
        createdAt: new Date(),
      };
      automations.push(created);
      return { ...created };
    },
    changeActivation: async (orgId: string, id: string, status: boolean) => {
      const existing = automations.find((a) => a.organizationId === orgId && a.id === id);
      if (existing) existing.activated = status;
      return existing ? { ...existing } : null;
    },
    deleteAutomation: async (orgId: string, id: string) => {
      const existing = automations.find((a) => a.organizationId === orgId && a.id === id);
      if (existing) existing.deletedAt = new Date();
    },
    runStats: async () => [],
    reserveRun: async (
      orgId: string,
      id: string,
      from: Date,
      limit: number
    ) => {
      const run = runs.find((r) => r.organizationId === orgId && r.id === id);
      if (!run) return false;
      if (run.quotaReservedAt && run.quotaReservedAt >= from) return true;
      if (
        runs.filter(
          (r) =>
            r.organizationId === orgId &&
            (r.status === 'SENT' || r.quotaReservedAt)
        ).length >= limit
      )
        return false;
      run.quotaReservedAt = new Date();
      return true;
    },
    countSentRuns: async (orgId: string) =>
      runs.filter((r) => r.organizationId === orgId && r.status === 'SENT').length,
    getIntegrationIdsByPlatform: async (orgId: string, platform: string) =>
      integrations
        .filter((i) => i.organizationId === orgId && i.providerIdentifier === platform && !i.deletedAt)
        .map((i) => i.id),
    hasActiveAutomations: async (orgId: string, platform: string) =>
      automations.some(
        (a) => a.organizationId === orgId && a.platform === platform && a.activated && !a.deletedAt
      ),
    getIntegrationsByInternalId: async (platforms: string[], internalId: string) =>
      integrations
        .filter((i) => platforms.includes(i.providerIdentifier) && i.internalId === internalId && !i.deletedAt)
        .map((i) => ({
          id: i.id,
          name: i.name,
          organizationId: i.organizationId,
          providerIdentifier: i.providerIdentifier,
        })),
    countLiveAutomations: async (orgIds: string[]) =>
      automations.filter(
        (a) => orgIds.includes(a.organizationId) && a.activated && !a.deletedAt
      ).length,
    optOut: async (platform: string, accountId: string, senderId: string) => {
      if (
        !optOuts.some(
          (o) =>
            o.platform === platform &&
            o.accountId === accountId &&
            o.senderId === senderId
        )
      ) {
        optOuts.push({ platform, accountId, senderId });
      }
    },
    isOptedOut: async (platforms: string[], accountId: string, senderId: string) =>
      optOuts.some(
        (o) =>
          platforms.includes(o.platform) &&
          o.accountId === accountId &&
          senderId === o.senderId
      ),
    getPostByReleaseIds: async () => null,
    getActiveAutomation: async (orgId: string, id: string) =>
      automations.find(
        (a) => a.organizationId === orgId && a.id === id && a.activated && !a.deletedAt
      ) || null,
    getChannelAutomations: async (integrationIds: string[], platforms: string[]) =>
      automations.filter(
        (a) =>
          platforms.includes(a.platform) &&
          a.activated &&
          !a.deletedAt &&
          a.channels.some((c) => integrationIds.includes(c))
      ),
    hasRecentRun: async () => false,
    countSenderRuns: async () => 0,
    createRun: async (data: Omit<RunRow, 'id' | 'status' | 'reason' | 'createdAt'>) => {
      const row: RunRow = {
        ...data,
        id: `run-${runs.length + 1}`,
        status: 'QUEUED',
        reason: null,
        createdAt: new Date(),
      };
      runs.push(row);
      return row.id;
    },
    runForEvent: async (ids: string[], event: string) =>
      runs.find((r) => ids.includes(r.integrationId) && r.eventId === event),
    getRun: async (runId: string) => {
      const run = runs.find((r) => r.id === runId);
      if (!run) return null;
      const integration = integrations.find((i) => i.id === run.integrationId) || null;
      const automation = automations.find((a) => a.id === run.automationId) || null;
      return { ...run, integration, automation };
    },
    claimAction: async (id: string, action: 'reply' | 'dm') => {
      const run = runs.find((r) => r.id === id);
      if (!run || run.status !== 'QUEUED' || run.dispatchingAction || (action === 'reply' ? run.replyId : run.messageId)) return false;
      run.dispatchingAction = action;
      return true;
    },
    updateRun: async (runId: string, data: Partial<RunRow>, expected: string | null = null) => {
      const run = runs.find((r) => r.id === runId);
      if (!run || run.status !== 'QUEUED' || (run.dispatchingAction ?? null) !== expected) return {count: 0};
      Object.assign(run, data);
      return { count: 1 };
    },
    isPostActive: async () => true,
    getPostRuns: async () => [],
    countPostRuns: async () => [],
  } as unknown as AutomationRepository;

  const signalWithStart = vi.fn(async (_wf: string, opts: any) => {
    temporalSignals.push({workflowId: opts.workflowId, signal: opts.signal, args: opts.signalArgs});
  });
  const temporalService = {
    client: {
      getRawClient: () => ({
        workflow: {
          signalWithStart,
        },
      }),
    },
  } as unknown as TemporalService;

  const notificationService = {
    inAppNotification: vi.fn(async (orgId: string, _s: string, message: string) => {
      notifications.push({ orgId, message });
    }),
  } as unknown as NotificationService;

  const organizationService = {
    getOrgById: async (id: string) => ({ id, name: 'Org A' }),
    getOrgByIdWithSubscription: async (id: string) => ({
      id,
      name: 'Org A',
      subscription: currentSub,
    }),
  } as unknown as OrganizationService;

  const subscriptionService = {
    getSubscriptionByOrganizationId: async () => currentSub,
    currentPeriodStart: () => dayjs('2026-01-01T00:00:00.000Z'),
  } as unknown as SubscriptionService;

  const automationService = new AutomationService(
    automationRepo,
    integrationManager,
    integrationService,
    notificationService,
    organizationService,
    subscriptionService,
    temporalService
  );

  return {
    integrations,
    automations,
    runs,
    optOuts,
    posts,
    redisMap,
    temporalSignals,
    signalWithStart,
    notifications,
    replySpy,
    dmSpy,
    grantedScopesSpy,
    fbProvider,
    igProvider,
    igStandaloneProvider,
    integrationManager,
    integrationService,
    automationService,
    setOrg: (org: typeof currentOrg) => {
      currentOrg = org;
    },
    getOrg: () => currentOrg,
    setSub: (sub: any) => {
      currentSub = sub;
    },
  };
};

describe('Ticket 13: Meta Comment Automation & Legacy Channel Permissions', () => {
  let app: INestApplication;
  let baseUrl: string;
  let harness: ReturnType<typeof createHarness>;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    harness = createHarness();

    vi.spyOn(ioRedis, 'set').mockImplementation((async (key: string, val: string, ...args: any[]) => {
      if (args.includes('NX') && harness.redisMap.has(key)) {
        return null;
      }
      harness.redisMap.set(key, String(val));
      return 'OK';
    }) as any);
    vi.spyOn(ioRedis, 'get').mockImplementation((async (key: string) => {
      return harness.redisMap.get(key) ?? null;
    }) as any);
    vi.spyOn(ioRedis, 'del').mockImplementation((async (key: string) => {
      return harness.redisMap.delete(key) ? 1 : 0;
    }) as any);

    @Module({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
      controllers: [
        AutomationsController,
        PublicController,
        IntegrationsController,
        NoAuthIntegrationsController,
      ],
      providers: [
        { provide: MediaService, useValue: {} },
        { provide: AutomationService, useValue: harness.automationService },
        { provide: IntegrationService, useValue: harness.integrationService },
        { provide: IntegrationManager, useValue: harness.integrationManager },
        {
          provide: RefreshIntegrationService,
          useValue: { startRefreshWorkflow: vi.fn(async () => {}) },
        },
        { provide: PostsService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: OrganizationService, useValue: { getOrgById: async (id: string) => ({ id, name: 'Org A' }) } },
        { provide: PermissionsService, useValue: { channelLimit: async () => 10 } },
        { provide: TrackService, useValue: { track: vi.fn(async () => {}) } },
        { provide: AgentGraphInsertService, useValue: {} },
        {
          provide: SubscriptionService,
          useValue: { getSubscriptionByOrganizationId: async () => ({ subscriptionTier: 'STANDARD' }) },
        },
      ],
    })
    class TestModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [TestModule],
    })
      .overrideGuard(PoliciesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication(undefined, { rawBody: true });
    app.use(
      express.json({
        verify: (req: any, _res, buf) => {
          req.rawBody = buf;
        },
      })
    );
    app.use((req: any, _res: any, next: any) => {
      req.org = harness.getOrg();
      req.user = { id: 'user-1', email: 'a@b.com' };
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter(), new SubscriptionExceptionFilter());
    await app.init();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    process.env = originalEnv;
    vi.restoreAllMocks();
    await app?.close();
  });

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.JWT_SECRET = 'ticket-13-secret';
    process.env.FRONTEND_URL = 'http://localhost:4200';
    process.env.FACEBOOK_APP_ID = 'fb-app-1';
    process.env.FACEBOOK_APP_SECRET = 'fb-app-secret';
    process.env.INSTAGRAM_APP_ID = 'ig-app-1';
    process.env.INSTAGRAM_APP_SECRET = 'ig-app-secret';
    delete process.env.STRIPE_PUBLISHABLE_KEY;
    harness.integrations.length = 0;
    harness.automations.length = 0;
    harness.runs.length = 0;
    harness.optOuts.length = 0;
    harness.posts.length = 0;
    harness.redisMap.clear();
    harness.temporalSignals.length = 0;
    harness.notifications.length = 0;
    vi.clearAllMocks();
    harness.setOrg({
      id: 'org-a',
      apiKey: 'api-a',
      users: [{ role: 'ADMIN', disabled: false, user: { id: 'user-1' } }],
    });
    harness.setSub({ subscriptionTier: 'STANDARD' });
  });

  describe('1. Three server-configured modes', () => {
    it('keeps comment execution independent of DM verification and defaults to full comments with a token', async () => {
      process.env.AUTOMATIONS_VERIFY_TOKEN = 'verify-secret';
      process.env.DIRECT_MESSAGES_ENABLED = '1';
      process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY = 'yes';
      process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = 'staging';
      const types = async () => (await fetch(`${baseUrl}/automations/types`)).json();

      expect(await types()).toEqual([]);
      const handshake = await fetch(
        `${baseUrl}/public/automations/facebook?hub.mode=subscribe&hub.verify_token=verify-secret&hub.challenge=dm`
      );
      expect(await handshake.text()).toBe('dm');
      expect((await harness.fbProvider.generateAuthUrl()).url).not.toContain('pages_messaging');

      for (const value of ['', '0', ' false ']) {
        process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = value;
        expect(await types()).toHaveLength(3);
      }
      delete process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY;
      expect(await types()).toHaveLength(3);
    });

    it('keeps publishing grants and requests messaging once for either full mode', async () => {
      for (const comments of ['off', 'receive', 'full']) {
        if (comments === 'off') delete process.env.AUTOMATIONS_VERIFY_TOKEN;
        else process.env.AUTOMATIONS_VERIFY_TOKEN = 'verify-secret';
        process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = comments === 'receive' ? '1' : '0';

        for (const inbox of ['off', 'receive', 'full']) {
          process.env.DIRECT_MESSAGES_ENABLED = inbox === 'off' ? '0' : 'on';
          process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY = inbox === 'receive' ? 'STAGED' : 'false';
          const types = await (await fetch(`${baseUrl}/automations/types`)).json();
          expect(types).toHaveLength(comments === 'full' ? 3 : 0);
          const { url } = await harness.fbProvider.generateAuthUrl();
          const scopes = new URL(url).searchParams.get('scope')!.split(',');
          expect(scopes).toContain('pages_manage_posts');
          const optional = comments === 'full' || inbox === 'full' ? 1 : 0;
          for (const name of ['pages_messaging', 'pages_manage_metadata']) {
            expect(scopes.filter((scope) => scope === name)).toHaveLength(optional);
          }
        }
      }
    });

    it('(a) Default off: types=[], rule create/toggle 403, webhook GET 403 / POST 404, OAuth base scopes only', async () => {
      delete process.env.AUTOMATIONS_VERIFY_TOKEN;
      delete process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY;

      const typesRes = await fetch(`${baseUrl}/automations/types`);
      expect(typesRes.status).toBe(200);
      expect(await typesRes.json()).toEqual([]);

      const createRes = await fetch(`${baseUrl}/automations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Test',
          platform: 'facebook',
          activated: true,
          trigger: { match: 'word', keywords: ['hi'], exclude: [] },
          reply: ['hello'],
          dm: [],
          channels: [],
        }),
      });
      expect(createRes.status).toBe(403);

      const getWebhook = await fetch(
        `${baseUrl}/public/automations/facebook?hub.mode=subscribe&hub.verify_token=any&hub.challenge=ch1`
      );
      expect(getWebhook.status).toBe(403);

      const postWebhook = await fetch(`${baseUrl}/public/automations/facebook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entry: [] }),
      });
      expect(postWebhook.status).toBe(404);

      const fbAuth = await harness.fbProvider.generateAuthUrl();
      expect(fbAuth.url).not.toContain('pages_manage_metadata');
      expect(fbAuth.url).not.toContain('pages_messaging');

      const igStandaloneAuth = await harness.igStandaloneProvider.generateAuthUrl();
      expect(igStandaloneAuth.url).not.toContain('instagram_business_manage_messages');
    });

    it('(b) Webhook-only: types=[], rule create 403, GET challenge 200, signed STOP persists optOut, regular comment does not trigger', async () => {
      process.env.AUTOMATIONS_VERIFY_TOKEN = 'verify-secret';
      process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = 'true';

      harness.integrations.push({
        id: 'int-fb-1',
        organizationId: 'org-a',
        internalId: '1001',
        rootInternalId: null,
        providerIdentifier: 'facebook',
        name: 'FB Page',
        picture: null,
        profile: null,
        token: 'tok',
        refreshToken: '',
        tokenExpiration: null,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: null,
        scopes: JSON.stringify(['pages_show_list', 'pages_manage_engagement', 'pages_messaging']),
        postingTimes: '[]',
        customerId: null,
      });

      const typesRes = await fetch(`${baseUrl}/automations/types`);
      expect(await typesRes.json()).toEqual([]);

      const getWebhook = await fetch(
        `${baseUrl}/public/automations/facebook?hub.mode=subscribe&hub.verify_token=verify-secret&hub.challenge=chal-ok`
      );
      expect(getWebhook.status).toBe(200);
      expect(await getWebhook.text()).toBe('chal-ok');

      // Unsigned webhook rejected with 403
      const unsignedPost = await fetch(`${baseUrl}/public/automations/facebook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entry: [] }),
      });
      expect(unsignedPost.status).toBe(403);

      // Signed DM STOP stores opt-out
      const stopBody = JSON.stringify({
        entry: [
          {
            id: '1001',
            messaging: [
              { sender: { id: '2002' }, message: { text: 'STOP' } },
            ],
          },
        ],
      });
      const stopRes = await fetch(`${baseUrl}/public/automations/facebook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(stopBody, 'fb-app-secret'),
        },
        body: stopBody,
      });
      expect(stopRes.status).toBe(200);
      expect(harness.optOuts).toEqual([
        {
          platform: 'facebook',
          accountId: '1001',
          senderId: '2002',
        },
      ]);

      // Signed regular comment in webhook-only mode does NOT queue runs or trigger actions
      const commentBody = JSON.stringify({
        entry: [
          {
            id: '1001',
            changes: [
              {
                field: 'feed',
                value: {
                  post_id: '1001_555',
                  comment_id: '1001_666',
                  from: { id: '3003', name: 'Alice' },
                  message: 'GUIDE',
                },
              },
            ],
          },
        ],
      });
      const commentRes = await fetch(`${baseUrl}/public/automations/facebook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(commentBody, 'fb-app-secret'),
        },
        body: commentBody,
      });
      expect(commentRes.status).toBe(200);
      expect(harness.runs).toHaveLength(0);
      expect(harness.temporalSignals).toHaveLength(0);
    });

    it('(c) Full enabled: returns automation types and includes optional scopes + auth_type=rerequest on FB/IG-FB', async () => {
      process.env.AUTOMATIONS_VERIFY_TOKEN = 'verify-secret';
      process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = 'false';

      const typesRes = await fetch(`${baseUrl}/automations/types`);
      expect(typesRes.status).toBe(200);
      const types = await typesRes.json();
      expect(types.map((t: any) => t.identifier)).toEqual([
        'facebook',
        'instagram',
        'instagram-standalone',
      ]);

      const fbAuth = await harness.fbProvider.generateAuthUrl();
      expect(fbAuth.url).toContain('pages_manage_metadata');
      expect(fbAuth.url).toContain('pages_messaging');
      expect(fbAuth.url).toContain('auth_type=rerequest');

      const igAuth = await harness.igProvider.generateAuthUrl();
      expect(igAuth.url).toContain('instagram_manage_messages');
      expect(igAuth.url).toContain('auth_type=rerequest');

      const igStandaloneAuth = await harness.igStandaloneProvider.generateAuthUrl();
      expect(igStandaloneAuth.url).toContain('instagram_business_manage_messages');
    });
  });

  describe('2. Legacy 24h scopes probe, standalone IG DM scope, and stale probe protection', () => {
    beforeEach(() => {
      process.env.AUTOMATIONS_VERIFY_TOKEN = 'verify-secret';
      process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = 'false';
    });

    it('probes only eligible legacy FB & IG-FB channels at most once per 24h and updates on reload', async () => {
      harness.integrations.push(
        {
          id: 'fb-eligible',
          organizationId: 'org-a',
          internalId: 'fb-1',
          rootInternalId: null,
          providerIdentifier: 'facebook',
          name: 'Eligible FB',
          picture: null,
          profile: null,
          token: 'tok-fb',
          refreshToken: '',
          tokenExpiration: null,
          disabled: false,
          deletedAt: null,
          refreshNeeded: false,
          inBetweenSteps: false,
          type: 'social',
          customInstanceDetails: null,
          additionalSettings: null,
          scopes: null,
          postingTimes: '[]',
          customerId: null,
        },
        {
          id: 'ig-eligible',
          organizationId: 'org-a',
          internalId: 'ig-1',
          rootInternalId: null,
          providerIdentifier: 'instagram',
          name: 'Eligible IG FB',
          picture: null,
          profile: null,
          token: 'tok-ig',
          refreshToken: '',
          tokenExpiration: null,
          disabled: false,
          deletedAt: null,
          refreshNeeded: false,
          inBetweenSteps: false,
          type: 'social',
          customInstanceDetails: null,
          additionalSettings: null,
          scopes: null,
          postingTimes: '[]',
          customerId: null,
        },
        {
          id: 'fb-disabled',
          organizationId: 'org-a',
          internalId: 'fb-dis',
          rootInternalId: null,
          providerIdentifier: 'facebook',
          name: 'Disabled FB',
          picture: null,
          profile: null,
          token: 'tok',
          refreshToken: '',
          tokenExpiration: null,
          disabled: true,
          deletedAt: null,
          refreshNeeded: false,
          inBetweenSteps: false,
          type: 'social',
          customInstanceDetails: null,
          additionalSettings: null,
          scopes: null,
          postingTimes: '[]',
          customerId: null,
        },
        {
          id: 'fb-refresh',
          organizationId: 'org-a',
          internalId: 'fb-ref',
          rootInternalId: null,
          providerIdentifier: 'facebook',
          name: 'Refresh FB',
          picture: null,
          profile: null,
          token: 'tok',
          refreshToken: '',
          tokenExpiration: null,
          disabled: false,
          deletedAt: null,
          refreshNeeded: true,
          inBetweenSteps: false,
          type: 'social',
          customInstanceDetails: null,
          additionalSettings: null,
          scopes: null,
          postingTimes: '[]',
          customerId: null,
        },
        {
          id: 'ig-standalone-legacy',
          organizationId: 'org-a',
          internalId: 'igs-1',
          rootInternalId: null,
          providerIdentifier: 'instagram-standalone',
          name: 'Legacy Standalone IG',
          picture: null,
          profile: null,
          token: 'tok-igs',
          refreshToken: '',
          tokenExpiration: null,
          disabled: false,
          deletedAt: null,
          refreshNeeded: false,
          inBetweenSteps: false,
          type: 'social',
          customInstanceDetails: null,
          additionalSettings: null,
          scopes: null,
          postingTimes: '[]',
          customerId: null,
        }
      );

      // Immediate response returns before background probe completes
      const firstListRes = await fetch(`${baseUrl}/integrations/list`);
      expect(firstListRes.status).toBe(200);
      const firstList = await firstListRes.json();
      const firstStandalone = firstList.integrations.find(
        (i: any) => i.id === 'ig-standalone-legacy'
      );
      expect(firstStandalone.automations).toEqual(['reply']);

      // Wait for async background probe to settle
      await new Promise((r) => setTimeout(r, 30));

      expect(harness.grantedScopesSpy).toHaveBeenCalledTimes(2);
      expect(harness.redisMap.get('fill_scopes:fb-eligible')).toBe('1');
      expect(harness.redisMap.get('fill_scopes:ig-eligible')).toBe('1');
      expect(harness.redisMap.has('fill_scopes:fb-disabled')).toBe(false);
      expect(harness.redisMap.has('fill_scopes:fb-refresh')).toBe(false);
      expect(harness.redisMap.has('fill_scopes:ig-standalone-legacy')).toBe(false);

      // Reload reflects probed scopes & actions
      const secondListRes = await fetch(`${baseUrl}/integrations/list`);
      const secondList = await secondListRes.json();
      const probedFb = secondList.integrations.find((i: any) => i.id === 'fb-eligible');
      expect(probedFb.automations).toContain('dm');

      // Calling list again within 24h does NOT re-probe
      await new Promise((r) => setTimeout(r, 20));
      expect(harness.grantedScopesSpy).toHaveBeenCalledTimes(2);
    });

    it('saves optional DM scope on instagram-standalone reconnect and blocks stale background probe overwrite', async () => {
      harness.integrations.push({
        id: 'ig-standalone-1',
        organizationId: 'org-a',
        internalId: 'igs-1',
        rootInternalId: null,
        providerIdentifier: 'instagram-standalone',
        name: 'Standalone IG',
        picture: null,
        profile: null,
        token: 'tok-igs',
        refreshToken: '',
        tokenExpiration: null,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: null,
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      });

      const reconnect = (id: string, scopes: string[]) => {
        const channel = harness.integrations.find((i) => i.id === id)!;
        return harness.integrationService.createOrUpdateIntegration(
          undefined,
          false,
          channel.organizationId,
          channel.name,
          undefined,
          'social',
          channel.internalId,
          channel.providerIdentifier,
          'replacement-token',
          '',
          undefined,
          undefined,
          false,
          channel.internalId,
          undefined,
          undefined,
          { scopes }
        );
      };
      // Reconnect standalone IG saves optional DM scope
      await reconnect('ig-standalone-1', [
        'instagram_business_basic',
        'instagram_business_content_publish',
        'instagram_business_manage_comments',
        'instagram_business_manage_messages',
      ]);
      const listAfterReconnect = await (await fetch(`${baseUrl}/integrations/list`)).json();
      const standaloneAfter = listAfterReconnect.integrations.find(
        (i: any) => i.id === 'ig-standalone-1'
      );
      expect(standaloneAfter.automations).toEqual(['reply', 'dm']);

      // Simulate slow background probe returning stale scopes while reconnect wrote fresher scopes
      harness.integrations.push({
        id: 'fb-race',
        organizationId: 'org-a',
        internalId: 'fb-race-1',
        rootInternalId: null,
        providerIdentifier: 'facebook',
        name: 'Race FB',
        picture: null,
        profile: null,
        token: 'tok-race',
        refreshToken: '',
        tokenExpiration: null,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: null,
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      });
      let resolveProbe!: (scopes: string[]) => void;
      harness.grantedScopesSpy.mockImplementationOnce(
        () =>
          new Promise<string[]>((resolve) => {
            resolveProbe = resolve;
          })
      );

      const probePromise = harness.integrationService.fillMissingScopes('org-a', [
        harness.integrations.find((i) => i.id === 'fb-race')!,
      ]);

      // Wait until probe is awaiting Meta
      await new Promise((r) => setTimeout(r, 10));

      // Concurrent reconnect saves fresher scopes
      const fresherScopes = [
        'pages_show_list',
        'pages_manage_engagement',
        'pages_manage_metadata',
        'pages_messaging',
      ];
      await reconnect('fb-race', fresherScopes);

      // Stale probe finishes with older scopes (no DM)
      resolveProbe(['pages_show_list', 'pages_manage_engagement']);
      await probePromise;

      const fbRow = harness.integrations.find((i) => i.id === 'fb-race')!;
      expect(JSON.parse(fbRow.scopes!)).toEqual(fresherScopes);
    });
  });

  describe('3. Comment triggering, plan/quota/permissions/STOP execution, and member vs admin 402 billing', () => {
    beforeEach(() => {
      process.env.AUTOMATIONS_VERIFY_TOKEN = 'verify-secret';
      process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = 'false';
    });

    it('returns 402 with canManageBillingUi=false for USER and true for ADMIN on FREE plan', async () => {
      process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_123';
      harness.setSub({ subscriptionTier: 'FREE' });

      const payload = JSON.stringify({
        name: 'Welcome',
        platform: 'facebook',
        activated: true,
        trigger: { match: 'word', keywords: ['guide'], exclude: [] },
        reply: ['Thanks!'],
        dm: ['Here is your guide'],
        channels: [],
      });

      // Member (USER)
      harness.setOrg({
        id: 'org-a',
        apiKey: 'api-a',
        users: [{ role: 'USER', disabled: false, user: { id: 'member-1' } }],
      });
      const memberRes = await fetch(`${baseUrl}/automations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      });
      expect(memberRes.status).toBe(402);
      const memberJson = await memberRes.json();
      expect(memberJson.canManageBillingUi).toBe(false);

      // Admin (ADMIN)
      harness.setOrg({
        id: 'org-a',
        apiKey: 'api-a',
        users: [{ role: 'ADMIN', disabled: false, user: { id: 'admin-1' } }],
      });
      const adminRes = await fetch(`${baseUrl}/automations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      });
      expect(adminRes.status).toBe(402);
      const adminJson = await adminRes.json();
      expect(adminJson.canManageBillingUi).toBe(true);
    });

    it.each(['comments', 'DM'])('runs comment rules and respects genuine STOP delivered via %s intake', async (intake) => {
      process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_123';
      harness.setSub({ subscriptionTier: 'STANDARD' });

      harness.integrations.push({
        id: 'int-fb-live',
        organizationId: 'org-a',
        internalId: '1001',
        rootInternalId: null,
        providerIdentifier: 'facebook',
        name: 'Live FB',
        picture: null,
        profile: null,
        token: 'tok-live',
        refreshToken: '',
        tokenExpiration: null,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: null,
        scopes: JSON.stringify([
          'pages_show_list',
          'pages_manage_engagement',
          'pages_manage_metadata',
          'pages_messaging',
        ]),
        postingTimes: '[]',
        customerId: null,
      });

      const created = await (
        await fetch(`${baseUrl}/automations`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'Guide Reply + DM',
            platform: 'facebook',
            activated: true,
            trigger: { match: 'word', keywords: ['guide'], exclude: [] },
            reply: ['Check your messages!'],
            dm: ['Here is the link: https://example.com'],
            channels: ['int-fb-live'],
          }),
        })
      ).json();

      expect(created.id).toBeTruthy();

      const deliverMessages = async (messaging: unknown[]) => {
        if (intake === 'DM') {
          delete process.env.AUTOMATIONS_VERIFY_TOKEN;
          process.env.DIRECT_MESSAGES_ENABLED = '1';
          process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY = '1';
        }
        const body = JSON.stringify({ entry: [{ id: '1001', messaging }] });
        const result = await fetch(`${baseUrl}/public/automations/facebook`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signMeta(body, 'fb-app-secret'),
          },
          body,
        });
        expect(result.status).toBe(200);
        process.env.AUTOMATIONS_VERIFY_TOKEN = 'verify-secret';
      };
      const sender = { id: '4001' };
      await deliverMessages([
        { sender, message: { text: 'STOP', is_echo: true } },
        { sender, message: { text: 'stop please' } },
        { sender, recipient: { id: '9999' }, message: { text: 'STOP' } },
      ]);

      // 1. Normal commenter triggers both public reply and DM
      const comment1 = JSON.stringify({
        entry: [
          {
            id: '1001',
            changes: [
              {
                field: 'feed',
                value: {
                  post_id: '1001_555',
                  comment_id: '1001_777',
                  from: { id: '4001', name: 'Bob' },
                  message: 'Send me the guide please',
                },
              },
            ],
          },
        ],
      });
      const deliver = () => fetch(`${baseUrl}/public/automations/facebook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(comment1, 'fb-app-secret'),
        },
        body: comment1,
      });
      harness.signalWithStart.mockRejectedValueOnce(new Error('Temporal acknowledgment lost'));
      expect((await deliver()).ok).toBe(false);
      const firstRunId = harness.runs[0].id;
      const res1 = await deliver();
      expect(harness.runs[0].id).toBe(firstRunId);
      expect(res1.status).toBe(200);
      expect(harness.runs).toHaveLength(1);
      expect(harness.temporalSignals).toHaveLength(1);

      await harness.automationService.runAutomation(harness.runs[0].id);
      expect(harness.replySpy).toHaveBeenCalledTimes(1);
      expect(harness.dmSpy).toHaveBeenCalledTimes(1);
      expect(harness.runs[0].status).toBe('SENT');

      // A previous activity crossed the dispatch boundary without a durable receipt.
      for (const dispatchingAction of ['reply', 'dm']) {
        const run = {...harness.runs[0], id:'unknown-' + dispatchingAction,
          status:'QUEUED' as const, dispatchingAction, messageId:undefined,
          replyId:dispatchingAction === 'dm' ? 'sent-reply' : undefined};
        harness.runs.push(run);
        await expect(harness.automationService.runAutomation(run.id)).rejects.toThrow(/could not be confirmed/);
        await harness.automationService.failRun(run.id, 'attempts exhausted');
        expect(run.status).toBe('FAILED');
        expect(run.reason).toContain('Check the reply');
        harness.runs.pop();
      }
      expect(harness.replySpy).toHaveBeenCalledTimes(1);
      expect(harness.dmSpy).toHaveBeenCalledTimes(1);

      const extraRun = (id: string) => ({
        ...harness.runs[0],
        id,
        senderId: id,
        status: 'QUEUED' as const,
        dispatchingAction: null,
        replyId: undefined,
        messageId: undefined,
      });
      const stopped = extraRun('opted-out-during-reply');
      harness.runs.push(stopped);
      harness.replySpy.mockImplementationOnce(async () => {
        harness.optOuts.push({
          platform: 'facebook',
          accountId: '1001',
          senderId: stopped.senderId,
        });
        return { id: 'successful-reply' };
      });
      await harness.automationService.runAutomation(stopped.id);
      expect(stopped).toMatchObject({
        status: 'SENT',
        replyId: 'successful-reply',
      });
      expect(harness.dmSpy).toHaveBeenCalledTimes(1);
      harness.runs.pop();

      const refused = extraRun('permission-refused');
      harness.runs.push(refused);
      harness.replySpy.mockRejectedValueOnce(
        Object.assign(new Error('Missing permission'), {
          type: 'bad_body',
          details: [{ outcome: 'rejected' }],
        })
      );
      await harness.automationService.runAutomation(refused.id);
      expect(refused).toMatchObject({
        status: 'FAILED',
        reason: 'Missing permission',
        dispatchingAction: null,
      });
      harness.runs.pop();
      harness.replySpy.mockClear();
      harness.dmSpy.mockClear();

      // 2. Commenter 4002 sends STOP, then comments "guide": public reply runs, DM is skipped!
      await deliverMessages([
        { sender: { id: '4002' }, recipient: { id: '1001' }, message: { text: ' sTOp ' } },
      ]);

      const comment2 = JSON.stringify({
        entry: [
          {
            id: '1001',
            changes: [
              {
                field: 'feed',
                value: {
                  post_id: '1001_555',
                  comment_id: '1001_888',
                  from: { id: '4002', name: 'Carol' },
                  message: 'guide',
                },
              },
            ],
          },
        ],
      });
      await fetch(`${baseUrl}/public/automations/facebook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(comment2, 'fb-app-secret'),
        },
        body: comment2,
      });
      expect(harness.runs).toHaveLength(2);
      await harness.automationService.runAutomation(harness.runs[1].id);
      expect(harness.replySpy).toHaveBeenCalledTimes(1);
      expect(harness.dmSpy).toHaveBeenCalledTimes(0); // DM NOT sent to opted-out user!
    });

    it('blocks runs when monthly quota is exhausted, skips DM without scope on legacy standalone IG, and allows unlimited runs when Stripe is unconfigured', async () => {
      // 1. Without STRIPE_PUBLISHABLE_KEY, even FREE plan has unlimited automation runs
      delete process.env.STRIPE_PUBLISHABLE_KEY;
      harness.setSub({ subscriptionTier: 'FREE' });
      expect(await harness.automationService.hasAutomationsPlan('org-a')).toBe(true);
      expect(await harness.automationService.runsQuota('org-a')).toBe(Infinity);

      // 2. With STRIPE_PUBLISHABLE_KEY and exhausted STANDARD quota (1000 SENT), comment is ignored
      process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_123';
      harness.setSub({ subscriptionTier: 'STANDARD' });

      harness.integrations.push({
        id: 'int-fb-quota',
        organizationId: 'org-a',
        internalId: '1002',
        rootInternalId: null,
        providerIdentifier: 'facebook',
        name: 'Quota FB',
        picture: null,
        profile: null,
        token: 'tok-q',
        refreshToken: '',
        tokenExpiration: null,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: null,
        scopes: JSON.stringify([
          'pages_show_list',
          'pages_manage_engagement',
          'pages_manage_metadata',
          'pages_messaging',
        ]),
        postingTimes: '[]',
        customerId: null,
      });

      await fetch(`${baseUrl}/automations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Quota Rule',
          platform: 'facebook',
          activated: true,
          trigger: { match: 'any', keywords: [], exclude: [] },
          reply: ['Thanks!'],
          dm: [],
          channels: ['int-fb-quota'],
        }),
      });

      // Seed 1000 SENT runs for this month
      for (let i = 0; i < 1000; i++) {
        harness.runs.push({
          id: `seed-${i}`,
          organizationId: 'org-a',
          automationId: 'auto-1',
          integrationId: 'int-fb-quota',
          postId: null,
          platform: 'facebook',
          commentId: `c-${i}`,
          senderId: `s-${i}`,
          senderName: 'User',
          text: 'hi',
          status: 'SENT',
          reason: null,
          createdAt: new Date(),
        });
      }

      const quotaComment = JSON.stringify({
        entry: [
          {
            id: '1002',
            changes: [
              {
                field: 'feed',
                value: {
                  post_id: '1002_1',
                  comment_id: '1002_2',
                  from: { id: '5001', name: 'Eve' },
                  message: 'hello',
                },
              },
            ],
          },
        ],
      });
      const quotaRes = await fetch(`${baseUrl}/public/automations/facebook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(quotaComment, 'fb-app-secret'),
        },
        body: quotaComment,
      });
      expect(quotaRes.status).toBe(200);
      expect(harness.runs).toHaveLength(1000); // no new run queued
      expect(harness.notifications.some((n) => n.message.includes('automation runs'))).toBe(true);

      // 3. Legacy instagram-standalone (scopes=null) runs public reply, skips DM
      harness.integrations.push({
        id: 'int-igs-legacy',
        organizationId: 'org-a',
        internalId: '2001',
        rootInternalId: null,
        providerIdentifier: 'instagram-standalone',
        name: 'Legacy Standalone',
        picture: null,
        profile: null,
        token: 'tok-igs',
        refreshToken: '',
        tokenExpiration: null,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: null,
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      });
      const igAuto = await (
        await fetch(`${baseUrl}/automations`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'IG Reply + DM',
            platform: 'instagram-standalone',
            activated: true,
            trigger: { match: 'any', keywords: [], exclude: [] },
            reply: ['Public reply'],
            dm: ['Private DM'],
            channels: ['int-igs-legacy'],
          }),
        })
      ).json();

      // Clear seeded runs so quota is available again
      harness.runs.length = 0;

      const igRunId = await (harness.automationService as any)._automationRepository.createRun({
        organizationId: 'org-a',
        automationId: igAuto.id,
        integrationId: 'int-igs-legacy',
        platform: 'instagram-standalone',
        accountId: '2001',
        postId: undefined,
        releaseId: '2001_1',
        eventId: '2001_2',
        senderId: '6001',
        senderName: 'Frank',
        text: 'hello',
      });

      await harness.automationService.runAutomation(igRunId);
      expect(harness.replySpy).toHaveBeenCalledTimes(1);
      expect(harness.dmSpy).toHaveBeenCalledTimes(0);
    });
  });
});
