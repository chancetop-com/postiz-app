import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { NotEnoughScopes } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { matchesIntegrationWhere } from './fixtures/integration-where';

type Row = {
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
  isBetweenSteps?: boolean;
};

let seq = 0;

const createInMemoryStore = () => {
  const rows: Row[] = [];

  const clone = (r: Row) => ({ ...r });
  const apply = (target: Row, data: Record<string, any>) => {
    for (const [k, v] of Object.entries(data)) {
      if (v !== undefined) (target as any)[k] = v;
    }
  };

  const integration = {
    findFirst: async (args: any = {}) => {
      const found = rows.find((r) => matchesIntegrationWhere(r, args?.where));
      return found ? clone(found) : null;
    },
    findUnique: async (args: any = {}) => {
      const orgId = args?.where?.organizationId_internalId?.organizationId;
      const internalId = args?.where?.organizationId_internalId?.internalId;
      const found = rows.find(
        (r) =>
          (orgId ? r.organizationId === orgId && r.internalId === internalId : r.id === args?.where?.id)
      );
      return found ? clone(found) : null;
    },
    findMany: async (args: any = {}) =>
      rows.filter((r) => matchesIntegrationWhere(r, args?.where)).map(clone),
    count: async (args: any = {}) =>
      rows.filter((r) => matchesIntegrationWhere(r, args?.where)).length,
    update: async (args: any) => {
      const target = rows.find((r) => matchesIntegrationWhere(r, args?.where));
      if (!target) throw new Error('Row not found');
      apply(target, args.data);
      return clone(target);
    },
    updateMany: async (args: any) => {
      const matches = rows.filter((r) => matchesIntegrationWhere(r, args?.where));
      for (const r of matches) apply(r, args.data);
      return { count: matches.length };
    },
    upsert: async (args: any) => {
      const key = args.where?.organizationId_internalId;
      const existing = rows.find(
        (r) => r.organizationId === key.organizationId && r.internalId === key.internalId
      );
      if (existing) {
        apply(existing, args.update);
        return clone(existing);
      }
      const created: Row = {
        id: `int-${++seq}`,
        organizationId: key.organizationId,
        internalId: key.internalId,
        rootInternalId: args.create.rootInternalId ?? key.internalId,
        providerIdentifier: args.create.providerIdentifier,
        name: args.create.name,
        picture: args.create.picture ?? null,
        profile: args.create.profile ?? null,
        token: args.create.token,
        refreshToken: args.create.refreshToken ?? '',
        tokenExpiration: args.create.tokenExpiration ?? null,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: !!args.create.inBetweenSteps,
        type: args.create.type ?? 'social',
        customInstanceDetails: args.create.customInstanceDetails ?? null,
        additionalSettings: args.create.additionalSettings ?? '[]',
        scopes: null,
        postingTimes: args.create.postingTimes ?? '[]',
        customerId: null,
      };
      rows.push(created);
      return clone(created);
    },
  };

  const model: any = {
    integration,
    $transaction: async (fn: (tx: any) => Promise<any>) =>
      fn({
        $queryRaw: async () => [{ id: 'org-a' }],
        integration,
      }),
  };

  return { rows, integration, model };
};

const makeHarness = (providers: Record<string, any>) => {
  const store = createInMemoryStore();
  const orgA = {
    id: 'org-a',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    isTrailing: false,
    apiKey: 'api-key-a',
    deletedAt: null,
  };
  const orgB = {
    id: 'org-b',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    isTrailing: false,
    apiKey: 'api-key-b',
    deletedAt: null,
  };
  const orgs: Record<string, typeof orgA> = { 'org-a': orgA, 'org-b': orgB };

  const repository = new IntegrationRepository(
    { model: store.model } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    new EncryptionService()
  );
  const manager = {
    getAllowedSocialsIntegrations: () => Object.keys(providers),
    getSocialIntegration: (identifier: string) => providers[identifier],
    getMigrationTarget: () => undefined,
    getMigrationSources: () => [],
    isDashboardCallable: () => false,
  } as any;
  const service = new IntegrationService(
    repository,
    {} as any,
    manager,
    { inAppNotification: vi.fn(async () => undefined) } as any,
    {} as any,
    {} as any,
    new EncryptionService(),
    {
      claimAuthorization: async () => undefined,
      storeSelection: async () => undefined,
    } as any
  );
  const refreshService = new RefreshIntegrationService(
    manager,
    service,
    {} as any
  );
  // stub temporal workflow start in unit test
  vi.spyOn(refreshService, 'startRefreshWorkflow').mockResolvedValue(false as any);

  const authController = new IntegrationsController(
    manager,
    service,
    {} as any,
    refreshService,
    { channelActions: () => [] } as any
  );
  const callbackController = new NoAuthIntegrationsController(
    manager,
    service,
    refreshService,
    { getOrgById: async (id: string) => orgs[id] || null } as any,
    { channelLimit: async () => undefined, check: async () => ({ can: () => true }) } as any
  );

  return {
    store,
    orgA,
    orgB,
    service,
    refreshService,
    authController,
    callbackController,
  };
};

beforeEach(() => {
  seq = 0;
  vi.restoreAllMocks();
});

describe('Ticket 05: YouTube 0-channel OAuth', () => {
  it('rejects 0-channel YouTube OAuth without creating a row or consuming a slot, then succeeds on retry when channel exists', async () => {
    const provider = new YoutubeProvider();
    let channelsForAccount: Array<{ id: string; snippet: { title: string } }> = [];

    vi.spyOn(provider, 'generateAuthUrl').mockResolvedValue({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?state=yt-state-1',
      codeVerifier: 'yt-verifier-1',
      state: 'yt-state-1',
    });
    vi.spyOn(provider, 'authenticate').mockResolvedValue({
      id: 'google-user-1',
      name: 'Google User',
      picture: 'https://example.test/avatar.png',
      username: '',
      accessToken: 'yt-access-1',
      refreshToken: 'yt-refresh-1',
      expiresIn: 3600,
    });
    vi.spyOn(provider, 'pages').mockImplementation(async () => {
      if (!channelsForAccount.length) {
        throw new NotEnoughScopes(
          'This Google account has no YouTube channel, please create one or connect the Google account that owns your channel'
        );
      }
      return channelsForAccount.map((ch) => ({
        id: ch.id,
        name: ch.snippet.title,
        picture: { data: { url: 'https://example.test/ch.png' } },
        username: '@channel',
        subscriberCount: '10',
      }));
    });

    const { store, orgA, authController, callbackController } = makeHarness({
      youtube: provider,
    });
    const createSpy = vi.spyOn(
      IntegrationService.prototype,
      'createOrUpdateIntegration'
    );

    await authController.getIntegrationUrl('youtube', '', '', '', '', orgA as any);

    await expect(
      callbackController.connectSocialMedia('youtube', {
        state: 'yt-state-1',
        code: 'google-code-1',
        timezone: '0',
      } as any)
    ).rejects.toThrow(
      'This Google account has no YouTube channel, please create one or connect the Google account that owns your channel'
    );

    expect(createSpy).not.toHaveBeenCalled();
    expect(store.rows).toHaveLength(0);

    // Retry from dashboard after creating a channel
    channelsForAccount = [{ id: 'yt-chan-1', snippet: { title: 'My Channel' } }];
    vi.spyOn(provider, 'generateAuthUrl').mockResolvedValue({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?state=yt-state-2',
      codeVerifier: 'yt-verifier-2',
      state: 'yt-state-2',
    });
    await authController.getIntegrationUrl('youtube', '', '', '', '', orgA as any);

    const res = await callbackController.connectSocialMedia('youtube', {
      state: 'yt-state-2',
      code: 'google-code-2',
      timezone: '0',
    } as any);

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].organizationId).toBe('org-a');
    expect(res.pages).toHaveLength(1);
    expect(res.pages[0].id).toBe('yt-chan-1');
  });
});

describe('Ticket 05: Dashboard OAuth for all 6 channels preserves initiating org', () => {
  const sixChannels = [
    { id: 'youtube', isBetweenSteps: true },
    { id: 'linkedin', isBetweenSteps: false },
    { id: 'tiktok', isBetweenSteps: false },
    { id: 'facebook', isBetweenSteps: true, pageRequiredToPost: true },
    { id: 'instagram', isBetweenSteps: true, pageRequiredToPost: true },
    { id: 'instagram-standalone', isBetweenSteps: false },
  ] as const;

  it.each(sixChannels)(
    'attributes $id callback to initiating org-a even after switching to org-b mid-flow',
    async ({ id, isBetweenSteps, pageRequiredToPost }: any) => {
      const state = `state-${id}`;
      const provider: any = {
        identifier: id,
        editor: 'normal',
        isBetweenSteps,
        pageRequiredToPost: !!pageRequiredToPost,
        generateAuthUrl: async () => ({
          url: `https://oauth.example/${id}?state=${state}`,
          codeVerifier: `verifier-${id}`,
          state,
        }),
        authenticate: async () => ({
          id: `native-${id}`,
          name: `Channel ${id}`,
          picture: `https://cdn.example/${id}.png`,
          username: `user_${id}`,
          accessToken: `token-${id}`,
          refreshToken: `refresh-${id}`,
          expiresIn: 3600,
        }),
        ...(isBetweenSteps
          ? {
              pages: async () => [
                {
                  id: `page-${id}`,
                  name: `Page ${id}`,
                  picture: { data: { url: `https://cdn.example/${id}.png` } },
                },
              ],
            }
          : {}),
      };

      const { orgA, orgB, authController, callbackController } = makeHarness({
        [id]: provider,
      });

      // Org A initiates OAuth
      const { url } = await authController.getIntegrationUrl(
        id,
        '',
        '',
        '',
        '',
        orgA as any
      );
      expect(url).toContain(state);

      // User switches to Org B mid-flow (represented by Org B querying list before/after)
      expect((await authController.getIntegrationList(orgB as any)).integrations).toHaveLength(0);

      // Callback completes without active org header — must bind to Org A
      const saved = await callbackController.connectSocialMedia(id, {
        state,
        code: `code-${id}`,
        timezone: '0',
      } as any);

      expect(saved.organizationId).toBe('org-a');
      const listA = await authController.getIntegrationList(orgA as any);
      const listB = await authController.getIntegrationList(orgB as any);
      expect(listA.integrations).toHaveLength(1);
      expect(listA.integrations[0].identifier).toBe(id);
      expect(listB.integrations).toHaveLength(0);
    }
  );
});

describe('Ticket 05: Reconnect preserves ID/posts and wins over interleaved stale refresh', () => {
  it.each(['root-old', 'root-new'])('preserves the reconnect to %s during an in-flight refresh', async (freshRoot) => {
    let resolveStaleRefresh!: (v: any) => void;
    const staleRefreshPromise = new Promise((res) => {
      resolveStaleRefresh = res;
    });

    const provider: any = {
      identifier: 'instagram',
      editor: 'normal',
      isBetweenSteps: true,
      pageRequiredToPost: true,
      oneTimeToken: true,
      generateAuthUrl: async () => ({
        url: 'https://oauth.example/ig?state=reconn-1',
        codeVerifier: 'ver-reconn-1',
        state: 'reconn-1',
      }),
      authenticate: async () => ({
        id: freshRoot,
        name: 'New Root',
        picture: '',
        username: 'rootnew',
        accessToken: 'fresh-user-token',
        refreshToken: 'fresh-refresh-token',
        expiresIn: 7200,
      }),
      reConnect: async (rootId: string, requiredId: string, accessToken: string) => {
        expect(requiredId).toBe('page-1');
        return {
          id: 'page-1',
          name: 'Page One',
          accessToken:
            accessToken === 'fresh-user-token' ? 'fresh-page-token' : 'stale-page-token',
          picture: 'https://cdn.example/page1.png',
          username: 'pageone',
        };
      },
      refreshToken: async () => staleRefreshPromise,
    };

    const { store, orgA, refreshService, authController, callbackController } =
      makeHarness({ instagram: provider });

    // Seed org-a channel with scheduled post, and same platform account in org-b
    store.rows.push(
      {
        id: 'existing-int-1',
        organizationId: 'org-a',
        internalId: 'page-1',
        rootInternalId: 'root-old',
        providerIdentifier: 'instagram',
        name: 'Page One',
        picture: 'https://cdn.example/page1.png',
        profile: 'pageone',
        token: 'old-page-token',
        refreshToken: 'old-refresh-token',
        tokenExpiration: new Date(Date.now() - 60_000),
        disabled: false,
        deletedAt: null,
        refreshNeeded: true,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: '[]',
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      },
      {
        id: 'other-org-int-2',
        organizationId: 'org-b',
        internalId: 'page-1',
        rootInternalId: 'root-old',
        providerIdentifier: 'instagram',
        name: 'Page One (Org B)',
        picture: null,
        profile: 'pageone',
        token: 'org-b-token',
        refreshToken: 'org-b-refresh',
        tokenExpiration: new Date(Date.now() + 3600_000),
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: '[]',
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      }
    );

    const staleSnapshot = { ...store.rows[0] };

    // 1. Start stale refresh in background (paused on controlled platform)
    const inflightRefresh = refreshService.refresh(staleSnapshot as any);

    // 2. User initiates & completes fresh reconnect in org-a
    await authController.getIntegrationUrl(
      'instagram',
      'page-1',
      '',
      '',
      '',
      orgA as any
    );
    await callbackController.connectSocialMedia('instagram', {
      state: 'reconn-1',
      code: 'fresh-code',
      refresh: 'page-1',
      timezone: '0',
    } as any);

    // 3. Stale refresh finally resolves with old tokens
    resolveStaleRefresh({
      id: 'page-1',
      name: 'Page One',
      accessToken: 'stale-page-token',
      refreshToken: 'stale-refresh-token',
      expiresIn: 3600,
    });
    expect(await inflightRefresh).toMatchObject({ accessToken: 'fresh-page-token', refreshToken: 'fresh-refresh-token' });

    // Verify existing id & scheduled post preserved, fresh credentials won, org-b untouched
    const orgARow = store.rows.find((r) => r.id === 'existing-int-1')!;
    const orgBRow = store.rows.find((r) => r.id === 'other-org-int-2')!;
    expect(orgARow.id).toBe('existing-int-1');
    expect(orgARow.organizationId).toBe('org-a');
    expect(orgARow.internalId).toBe('page-1');
    expect(orgARow.rootInternalId).toBe(freshRoot);
    expect(orgARow.token).toBe('fresh-page-token');
    expect(orgARow.refreshToken).toBe('fresh-refresh-token');
    expect(orgARow.refreshNeeded).toBe(false);
    expect(orgBRow.token).toBe('org-b-token');
    expect(orgBRow.refreshToken).toBe('org-b-refresh');
  });
});

describe('Ticket 05: Historical YouTube pending-selection rows', () => {
  it('classifies legacy YouTube inBetweenSteps=true row as non-pending while preserving name, picture, id, and refreshNeeded', async () => {
    const provider = new YoutubeProvider();
    const { store, orgA, authController } = makeHarness({ youtube: provider });

    store.rows.push(
      {
        id: 'legacy-yt-1',
        organizationId: 'org-a',
        internalId: 'google-account-legacy-1',
        rootInternalId: 'google-account-legacy-1',
        providerIdentifier: 'youtube',
        name: 'Legacy Google Account',
        picture: 'https://cdn.example/legacy-yt.png',
        profile: '',
        token: 'legacy-token',
        refreshToken: 'legacy-refresh',
        tokenExpiration: new Date(Date.now() + 3600_000),
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: true,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: '[]',
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      },
      {
        id: 'legacy-yt-2',
        organizationId: 'org-a',
        internalId: 'google-account-legacy-2',
        rootInternalId: 'google-account-legacy-2',
        providerIdentifier: 'youtube',
        name: 'Legacy Expired YT',
        picture: 'https://cdn.example/legacy-yt-2.png',
        profile: '',
        token: 'legacy-token-2',
        refreshToken: 'legacy-refresh-2',
        tokenExpiration: new Date(Date.now() - 3600_000),
        disabled: false,
        deletedAt: null,
        refreshNeeded: true,
        inBetweenSteps: true,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: '[]',
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      }
    );

    const { integrations } = await authController.getIntegrationList(orgA as any);
    expect(integrations).toHaveLength(2);
    expect(integrations[0]).toMatchObject({
      id: 'legacy-yt-1',
      name: 'Legacy Google Account',
      picture: 'https://cdn.example/legacy-yt.png',
      inBetweenSteps: false,
      refreshNeeded: false,
    });
    expect(integrations[1]).toMatchObject({
      id: 'legacy-yt-2',
      name: 'Legacy Expired YT',
      picture: 'https://cdn.example/legacy-yt-2.png',
      inBetweenSteps: false,
      refreshNeeded: true,
    });
  });
});
