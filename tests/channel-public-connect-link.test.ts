import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { HttpException } from '@nestjs/common';

/**
 * Ticket 06: public connect links.
 *
 * The API and MCP issue a one-hour link for any platform the upstream
 * eligibility allows, including platforms outside the dashboard list.
 * The signing organisation lives in the link, not in the browser that opens it.
 * Opening the page is read-only; only pressing continue creates OAuth state.
 */

const redis = vi.hoisted(() => {
  const store = new Map<string, { value: string; ex?: string; ttl?: number }>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key)?.value ?? null),
    set: vi.fn(
      async (key: string, value: string, ex?: string, ttl?: number) => {
        store.set(key, { value, ex, ttl });
        return 'OK';
      }
    ),
    replaceIfEqual: async (key: string, expected: string, replacement: string) => {
      const current = store.get(key);
      if (current?.value !== expected) return 0;
      store.set(key, { ...current, value: replacement });
      return 1;
    },
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
  };
});

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: redis,
}));

import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationConnectTool } from '@gitroom/nestjs-libraries/chat/tools/integration.connect.tool';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { ALLOWED_ADD_CHANNEL_IDENTIFIERS } from '@gitroom/frontend/components/launches/allowed.channels';

const OUTSIDE_DASHBOARD = ['x', 'reddit', 'linkedin-page', 'threads', 'pinterest'];

const repository = () => ({
  createOrUpdateIntegration: vi.fn(),
  getIntegrationById: vi.fn(),
});

const provider = () => {
  let sequence = 0;
  return {
    identifier: 'x',
    name: 'X',
    generateAuthUrl: vi.fn(async () => {
      sequence++;
      return {
        url: `https://platform.example/oauth?state=state-${sequence}`,
        codeVerifier: `verifier-${sequence}`,
        state: `state-${sequence}`,
      };
    }),
  };
};

const manager = (linkable: string[]) => {
  const platform = provider();
  return {
    getAllowedSocialsIntegrations: () => linkable,
    getLinkableSocialsIntegrations: () => linkable,
    isHiddenProvider: () => false,
    getSocialIntegration: () => platform,
  } as any;
};

const service = (
  linkable: string[] = ['x', 'youtube'],
  repo = repository()
) =>
  new IntegrationService(
    repo as any,
    {} as any,
    manager(linkable),
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    new ConnectLinkRepository()
  );

const create = (
  instance: IntegrationService,
  integration = 'x',
  redirectUrl?: string
) => instance.createConnectLink('org-a', integration, redirectUrl);

beforeEach(() => {
  redis.store.clear();
  redis.get.mockClear();
  redis.set.mockClear();
  redis.del.mockClear();
  process.env.FRONTEND_URL = 'https://postiz.example';
  delete process.env.HIDDEN_PROVIDERS;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.FRONTEND_URL;
  delete process.env.HIDDEN_PROVIDERS;
});

describe('upstream eligibility', () => {
  it('can link every dashboard platform', () => {
    const linkable = new IntegrationManager().getLinkableSocialsIntegrations();
    expect(linkable).toEqual(
      expect.arrayContaining([...ALLOWED_ADD_CHANNEL_IDENTIFIERS])
    );
  });

  it('can link eligible platforms outside the dashboard list', () => {
    const linkable = new IntegrationManager().getLinkableSocialsIntegrations();
    expect(linkable).toEqual(expect.arrayContaining(OUTSIDE_DASHBOARD));
  });

  it('refuses platforms that need fields, an instance, web3 or an extension', () => {
    const linkable = new IntegrationManager().getLinkableSocialsIntegrations();

    for (const identifier of [
      'bluesky',
      'devto',
      'medium',
      'wordpress',
      'nostr',
      'lemmy',
      'telegram',
      'wrapcast',
      'skool',
      'mastodon-custom',
      'unknown-platform',
    ]) {
      expect(linkable, identifier).not.toContain(identifier);
    }
  });

  it('follows HIDDEN_PROVIDERS', () => {
    process.env.HIDDEN_PROVIDERS = 'tiktok';
    const linkable = new IntegrationManager().getLinkableSocialsIntegrations();
    expect(linkable).not.toContain('tiktok');
    expect(linkable).toContain('x');
  });
});

describe('link creation', () => {
  it('issues a one-hour link for a platform outside the dashboard list', async () => {
    const module = await Test.createTestingModule({
      controllers: [PublicIntegrationsController],
      providers: [{ provide: IntegrationService, useValue: service() }],
    }).useMocker(() => ({})).compile();
    const controller = module.get(PublicIntegrationsController);
    const result = await controller.createConnectLink({ id: 'org-a' } as never, {
      integration: 'x',
      redirectUrl: 'https://merchant.example/done?keep=1&lang=en',
    });
    await module.close();

    expect(result.url).toMatch(
      /^https:\/\/postiz\.example\/integrations\/connect\/[a-f0-9]{64}$/
    );
    const token = result.url.split('/').pop()!;
    expect(redis.set).toHaveBeenCalledWith(
      `connectLink:${token}`,
      JSON.stringify({
        org: 'org-a',
        integration: 'x',
        redirectUrl: 'https://merchant.example/done?keep=1&lang=en',
        redirectTo: 'merchant.example',
      }),
      'EX',
      3600
    );
  });

  it('refuses a redirect URL with a fragment or without http(s)', async () => {
    const instance = service();
    for (const redirectUrl of [
      'https://merchant.example/done#step',
      'ftp://merchant.example/done',
      'merchant.example/done',
    ]) {
      await expect(create(instance, 'x', redirectUrl)).rejects.toBeInstanceOf(
        HttpException
      );
    }
  });
});

describe('reading the link', () => {
  it('shows only the platform and the return host, never the signing organisation', async () => {
    const instance = service();
    const { url } = await create(
      instance,
      'x',
      'https://merchant.example/done?keep=1'
    );
    const token = url.split('/').pop()!;

    const details = await instance.getConnectLink(token);
    expect(details).toEqual({
      identifier: 'x',
      name: 'X',
      redirectTo: 'merchant.example',
    });
    expect(JSON.stringify(details)).not.toContain('org-a');
    expect(JSON.stringify(details)).not.toContain('keep=1');
  });

  it('rejects a missing or expired token', async () => {
    const instance = service();
    const { url } = await create(instance, 'x');
    const token = url.split('/').pop()!;

    expect(await instance.getConnectLinkOrganization(token)).toBe('org-a');
    redis.store.clear();

    await expect(instance.getConnectLink(token)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      instance.getConnectLinkOrganization(token)
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('start and retry', () => {
  it('writes the signing organisation into each state and keeps the link for a retry', async () => {
    const instance = service();
    const { url } = await create(
      instance,
      'x',
      'https://merchant.example/done?keep=1'
    );
    const token = url.split('/').pop()!;
    const before = redis.store.get(`connectLink:${token}`)?.value;

    const first = await instance.startConnectLink(token);
    const second = await instance.startConnectLink(token);

    expect(first.url).toBe('https://platform.example/oauth?state=state-1');
    expect(second.url).toBe('https://platform.example/oauth?state=state-2');
    for (const n of [1, 2]) {
      expect(redis.store.get(`provider:state-${n}`)).toEqual({
        value: 'x', ex: 'EX', ttl: 3600,
      });
      expect(
        JSON.parse(redis.store.get(`connectOAuth:state-${n}`)!.value)
      ).toEqual({ token, codeVerifier: `verifier-${n}` });
    }
    // retrying inside the hour does not consume the link
    expect(redis.store.get(`connectLink:${token}`)?.value).toBe(before);
  });
});

describe('the provider callback', () => {
  const providerForCallback = () => ({
    identifier: 'tiktok',
    name: 'TikTok',
    isBetweenSteps: false,
    isChromeExtension: false,
    oneTimeToken: false,
    authenticate: vi.fn(async () => ({
      id: 'platform-1',
      name: 'My channel',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresIn: 3600,
      username: 'mychannel',
      picture: 'https://merchant.example/picture.png',
      additionalSettings: [],
    })),
  });

  const controller = (
    integrationService: any,
    permissionsService: any = {
      check: vi.fn(async () => ({ can: () => true })),
      channelLimit: vi.fn(async () => undefined),
    }
  ) =>
    new NoAuthIntegrationsController(
      {
        getAllowedSocialsIntegrations: () => ['tiktok'],
        getSocialIntegration: () => providerForCallback(),
      } as any,
      Object.assign(service(['tiktok']), {
        claimConnectAuthorization: async () => undefined,
        ...integrationService,
      }),
      { startRefreshWorkflow: vi.fn(async () => undefined) } as any,
      {
        getOrgById: vi.fn(async () => ({ id: 'org-a', isTrailing: false })),
      } as any,
      permissionsService
    );

  const callbackState = () => {
    redis.store.set('login:state-1', { value: 'verifier' });
    redis.store.set('organization:state-1', { value: 'org-a' });
    redis.store.set('redirect:state-1', {
      value: 'https://merchant.example/done?keep=1',
    });
  };

  it('writes the binding into the organisation that signed the link', async () => {
    callbackState();
    const integrationService = {
      getIntegrationByInternalId: vi.fn(async () => null),
      checkPreviousConnections: vi.fn(async () => false),
      findMigrationOnConnect: vi.fn(async () => undefined),
      createOrUpdateIntegration: vi.fn(async () => ({ id: 'integration-1' })),
    };

    const result = await controller(integrationService).connectSocialMedia(
      'tiktok',
      { state: 'state-1', code: 'code-1', timezone: 0 } as any
    );

    expect(integrationService.createOrUpdateIntegration).toHaveBeenCalledTimes(
      1
    );
    const args =
      integrationService.createOrUpdateIntegration.mock.calls[0];
    // additionalSettings, oneTimeToken, organisation, ...
    expect(args[2]).toBe('org-a');
    expect(result).toMatchObject({
      id: 'integration-1',
      returnURL: 'https://merchant.example/done?keep=1',
    });
    // the OAuth state is single-use, the link itself stays valid for a retry
    expect(redis.store.has('login:state-1')).toBe(false);
    expect(redis.store.has('redirect:state-1')).toBe(false);
  });

  it('returns a callback error when the issuing Connect Link expires during consent', async () => {
    const links = new ConnectLinkRepository();
    await links.storeLink('expiring-token', { org: 'org-a', integration: 'tiktok' });
    await links.startAuthorization('expiring-state', 'expiring-token', 'verifier', 'tiktok');
    await redis.del('connectLink:expiring-token');
    await expect(links.claimAuthorization('expiring-state', 'tiktok')).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a new single-step link callback when the signing org is at its channel limit', async () => {
    const instance = service(['tiktok']);
    const { url } = await instance.createConnectLink(
      'org-a',
      'tiktok',
      'https://merchant.example/done?keep=1'
    );
    const token = url.split('/').pop()!;
    redis.store.set('connectOAuth:state-limit', {
      value: JSON.stringify({ token, codeVerifier: 'verifier-1' }),
    });

    const integrationService = {
      claimConnectAuthorization: (state: string, provider: string) =>
        instance.claimConnectAuthorization(state, provider),
      getIntegrationByInternalId: vi.fn(async () => null),
      checkPreviousConnections: vi.fn(async () => false),
      createOrUpdateIntegration: vi.fn(),
    };
    const permissionsService = {
      check: vi.fn(async () => ({ can: () => false })),
      channelLimit: vi.fn(async () => 1),
    };

    await expect(
      controller(integrationService, permissionsService).connectSocialMedia(
        'tiktok',
        { state: 'state-limit', code: 'code-1', timezone: 0 } as any
      )
    ).rejects.toMatchObject({
      status: 409,
      response: {
        message: expect.stringContaining('channel limit'),
        returnURL: 'https://merchant.example/done?keep=1',
      },
    });
    expect(integrationService.createOrUpdateIntegration).not.toHaveBeenCalled();
  });

  it('allows reconnecting an existing single-step channel even when the signing org is at its channel limit', async () => {
    const instance = service(['tiktok']);
    const { url } = await instance.createConnectLink(
      'org-a',
      'tiktok',
      'https://merchant.example/done?keep=1'
    );
    const token = url.split('/').pop()!;
    redis.store.set('connectOAuth:state-reconnect', {
      value: JSON.stringify({ token, codeVerifier: 'verifier-1' }),
    });

    const integrationService = {
      claimConnectAuthorization: (state: string, provider: string) =>
        instance.claimConnectAuthorization(state, provider),
      getIntegrationByInternalId: vi.fn(async () => ({
        id: 'existing-1',
        internalId: 'platform-1',
        refreshNeeded: false,
      })),
      checkPreviousConnections: vi.fn(async () => false),
      createOrUpdateIntegration: vi.fn(async () => ({ id: 'existing-1' })),
    };
    const permissionsService = {
      check: vi.fn(async () => ({ can: () => false })),
      channelLimit: vi.fn(async () => 1),
    };

    const result = await controller(
      integrationService,
      permissionsService
    ).connectSocialMedia('tiktok', {
      state: 'state-reconnect',
      code: 'code-1',
      timezone: 0,
    } as any);

    expect(permissionsService.check).not.toHaveBeenCalled();
    expect(integrationService.createOrUpdateIntegration).toHaveBeenCalledWith(
      expect.anything(),
      false,
      'org-a',
      'My channel',
      'https://merchant.example/picture.png',
      'social',
      'platform-1',
      'tiktok',
      'access-token',
      'refresh-token',
      3600,
      'mychannel',
      false,
      undefined,
      0,
      undefined,
      { channelLimit: 1 }
    );
    expect(result).toMatchObject({
      id: 'existing-1',
      returnURL: 'https://merchant.example/done?keep=1',
    });
  });

  it('rejects a state that was never issued or already used', async () => {
    const integrationService = {
      getIntegrationByInternalId: vi.fn(async () => null),
      checkPreviousConnections: vi.fn(async () => false),
      findMigrationOnConnect: vi.fn(async () => undefined),
      createOrUpdateIntegration: vi.fn(async () => ({ id: 'integration-1' })),
    };

    await expect(
      controller(integrationService).connectSocialMedia('tiktok', {
        state: 'unknown',
        code: 'code-1',
        timezone: 0,
      } as any)
    ).rejects.toMatchObject({ status: 400 });
    expect(integrationService.createOrUpdateIntegration).not.toHaveBeenCalled();
  });
});

describe('link-bound page selection', () => {
  const setup = async () => {
    const auth = {
      id: 'root',
      name: 'Account',
      username: 'account',
      accessToken: 'root-token',
      refreshToken: 'refresh',
      scopes: [] as string[],
    };
    const platform = {
      ...provider(),
      identifier: 'youtube',
      isBetweenSteps: true,
      authenticate: vi.fn(async () => auth),
      pages: vi.fn(async () => [
        { id: 'page-1', name: 'One', access_token: 'private' },
      ]),
      fetchPageInformation: vi.fn(async () => ({
        id: 'page-1',
        name: 'One',
        access_token: 'page-token',
        username: 'one',
        picture: '',
      })),
    };
    const mgr = {
      ...manager(['youtube']),
      getSocialIntegration: () => platform,
    };
    const repo = repository();
    repo.createOrUpdateIntegration.mockResolvedValue({ id: 'bound' });
    const refresh = {
      startRefreshWorkflow: vi.fn().mockResolvedValue(undefined),
    };
    const instance = new IntegrationService(
      repo as never,
      {} as never,
      mgr,
      {} as never,
      refresh as never,
      {} as never,
      {
        encrypt: async (s: string) => s,
        decrypt: async (s: string) => s,
      } as never,
      new ConnectLinkRepository()
    );
    const quota = {
      check: async () => ({ can: () => true }),
      channelLimit: async () => undefined,
    };
    const controller = new NoAuthIntegrationsController(
      mgr,
      instance,
      refresh as never,
      { getOrgById: async () => ({ id: 'org-a' }) } as never,
      quota as never
    );
    const returnURL = 'https://merchant.example/done?keep=1';
    const { url } = await create(instance, 'youtube', returnURL);
    const token = url.split('/').pop()!;
    const callback = (state: string, route = 'youtube', code = 'consent') =>
      controller.connectSocialMedia(route, { state, code, timezone: '0' });
    return { token, returnURL, platform, repo, controller, callback };
  };

  it('allows an abandoned chooser to restart and commits only the confirmed page', async () => {
    const { token, repo, controller, callback, platform } = await setup();
    await controller.startConnectLink(token);
    await expect(callback('state-1', 'facebook')).rejects.toMatchObject({
      status: 400,
    });
    expect(platform.authenticate).not.toHaveBeenCalled();
    const first = await callback('state-1');
    expect(first.pages).toEqual([{ id: 'page-1', name: 'One' }]);
    await controller.startConnectLink(token);
    const second = await callback('state-2');
    expect(repo.createOrUpdateIntegration).not.toHaveBeenCalled();
    await expect(
      controller.saveProviderPage(first.id, { state: 'state-2', id: 'page-1' })
    ).rejects.toMatchObject({ status: 400 });
    await controller.saveProviderPage(second.id, {
      state: 'state-2',
      id: 'page-1',
    });
    expect(repo.createOrUpdateIntegration.mock.calls[0]).toEqual(
      expect.arrayContaining([
        'org-a',
        'page-1',
        'page-token',
        { rootInternalId: 'root', channelLimit: undefined, scopes: [] },
      ])
    );
    await expect(
      controller.saveProviderPage(second.id, { state: 'state-2', id: 'page-1' })
    ).rejects.toMatchObject({ status: 400 });
    expect(repo.createOrUpdateIntegration).toHaveBeenCalledTimes(1);
  });

  it('exposes the disabled reason and rejects selecting an ungranted page', async () => {
    const { token, controller, callback, platform, repo } = await setup();
    platform.pages.mockResolvedValueOnce([
      { id: 'page-1', name: 'Page', disabledReason: 'not_granted' },
    ] as any);
    await controller.startConnectLink(token);
    const selection = await callback('state-1');
    expect(selection.pages[0].disabledReason).toBe('not_granted');
    await expect(
      controller.saveProviderPage(selection.id, {
        state: 'state-1',
        id: 'page-1',
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(platform.fetchPageInformation).not.toHaveBeenCalled();
    expect(repo.createOrUpdateIntegration).not.toHaveBeenCalled();
  });

  it('returns the signed address when the provider has no manageable pages', async () => {
    const { token, returnURL, controller, callback, platform, repo } = await setup();
    platform.pages.mockResolvedValueOnce([]);
    await controller.startConnectLink(token);
    await expect(callback('state-1')).rejects.toMatchObject({ status: 400, response: { returnURL } });
    expect(repo.createOrUpdateIntegration).not.toHaveBeenCalled();
  });

  it('returns the configured address on a cancelled provider callback', async () => {
    const { token, returnURL, controller, callback, platform } = await setup();
    await controller.startConnectLink(token);
    await expect(callback('state-1', 'youtube', '')).rejects.toMatchObject({
      status: 400,
      response: { returnURL },
    });
    expect(platform.authenticate).not.toHaveBeenCalled();
  });

  it('serializes two concurrent multi-step confirmations racing for the last slot and restores the rejected selection for retry', async () => {
    const orgChannels = new Map<string, Map<string, { id: string; refreshNeeded: boolean }>>([
      ['org-a', new Map()],
      ['org-b', new Map()],
    ]);
    let lock = Promise.resolve();
    const withOrgLock = async <T>(fn: () => Promise<T>): Promise<T> => {
      const prev = lock;
      let release!: () => void;
      lock = new Promise<void>((r) => (release = r));
      await prev;
      try {
        return await fn();
      } finally {
        release();
      }
    };

    const platform = {
      ...provider(),
      identifier: 'youtube',
      isBetweenSteps: true,
      authenticate: vi.fn(async () => ({
        id: 'root',
        name: 'Account',
        username: 'account',
        accessToken: 'root-token',
        refreshToken: 'refresh',
      })),
      pages: vi.fn(async () => [
        { id: 'page-1', name: 'One', access_token: 'private' },
        { id: 'page-2', name: 'Two', access_token: 'private' },
      ]),
      fetchPageInformation: vi.fn(async (_token: string, page: any) => ({
        id: page.id,
        name: page.name,
        access_token: `${page.id}-token`,
        username: page.id,
        picture: '',
      })),
    };
    const mgr = {
      ...manager(['youtube']),
      getSocialIntegration: () => platform,
    };
    const repo = {
      ...repository(),
      createOrUpdateIntegration: vi.fn(
        async (
          _add: any,
          _oneTime: boolean,
          org: string,
          _name: string,
          _pic: any,
          _type: any,
          internalId: string,
          _prov: string,
          _tok: string,
          _ref: any,
          _exp: any,
          _user: any,
          _steps: any,
          _refId: any,
          _tz: any,
          _custom: any,
          binding?: { channelLimit?: number }
        ) =>
          withOrgLock(async () => {
            const store = orgChannels.get(org)!;
            const existing = store.get(internalId);
            const added = existing && !existing.refreshNeeded ? 0 : 1;
            const activeCount = [...store.values()].filter((c) => !c.refreshNeeded).length;
            if (
              binding?.channelLimit !== undefined &&
              added &&
              activeCount + added > binding.channelLimit
            ) {
              throw new HttpException('This workspace has reached its channel limit', 400);
            }
            const id = existing?.id ?? `bound-${internalId}`;
            store.set(internalId, { id, refreshNeeded: false });
            return { id };
          })
      ),
    };
    const refresh = { startRefreshWorkflow: vi.fn().mockResolvedValue(undefined) };
    const instance = new IntegrationService(
      repo as never,
      {} as never,
      mgr,
      {} as never,
      refresh as never,
      {} as never,
      { encrypt: async (s: string) => s, decrypt: async (s: string) => s } as never,
      new ConnectLinkRepository()
    );
    const quota = {
      check: async () => ({ can: () => true }),
      channelLimit: async () => 1,
    };
    const controller = new NoAuthIntegrationsController(
      mgr,
      instance,
      refresh as never,
      { getOrgById: async () => ({ id: 'org-a' }) } as never,
      quota as never
    );

    const { url } = await create(instance, 'youtube', 'https://merchant.example/done?keep=1');
    const token = url.split('/').pop()!;
    await controller.startConnectLink(token);
    await controller.startConnectLink(token);
    const first = await controller.connectSocialMedia('youtube', {
      state: 'state-1',
      code: 'consent-1',
      timezone: '0',
    });
    const second = await controller.connectSocialMedia('youtube', {
      state: 'state-2',
      code: 'consent-2',
      timezone: '0',
    });

    const results = await Promise.allSettled([
      controller.saveProviderPage(first.id, { state: 'state-1', id: 'page-1' }),
      controller.saveProviderPage(second.id, { state: 'state-2', id: 'page-2' }),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({
      status: 400,
      message: 'This workspace has reached its channel limit',
    });
    expect(orgChannels.get('org-a')!.size).toBe(1);
    expect(orgChannels.get('org-b')!.size).toBe(0);

    // The rejected confirmation restored its selection in Redis so retrying an
    // existing channel (reconnect) succeeds without consuming an extra slot.
    const winnerPage = orgChannels.get('org-a')!.has('page-1') ? 'page-1' : 'page-2';
    const loser = orgChannels.get('org-a')!.has('page-1')
      ? { id: second.id, state: 'state-2' }
      : { id: first.id, state: 'state-1' };
    expect(redis.store.has(`connectSelection:${loser.state}:${loser.id}`)).toBe(true);

    await expect(
      controller.saveProviderPage(loser.id, { state: loser.state, id: winnerPage })
    ).resolves.toEqual({ success: true });
    expect(orgChannels.get('org-a')!.size).toBe(1);
    expect(orgChannels.get('org-b')!.size).toBe(0);
  });
});

describe('the MCP tool', () => {
  const context = () => ({
    requestContext: new Map<string, string>([
      ['organization', JSON.stringify({ id: 'org-a' })],
    ]),
  });

  const realService = () =>
    new IntegrationService(
      repository() as any,
      {} as any,
      new IntegrationManager(),
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      new ConnectLinkRepository()
    );

  it('returns a link for an eligible outside-six platform', async () => {
    const tool = new IntegrationConnectTool(
      realService(),
      new IntegrationManager()
    );

    const result: any = await (tool.run().execute as any)(
      { platform: 'x', redirectUrl: 'https://merchant.example/done?keep=1' },
      context()
    );

    expect(result.output.url).toMatch(/\/integrations\/connect\//);
    const token = result.output.url.split('/').pop()!;
    expect(redis.store.get(`connectLink:${token}`)?.value).toContain('org-a');
  });

  it('returns an error for an unsupported platform instead of a link', async () => {
    const tool = new IntegrationConnectTool(
      realService(),
      new IntegrationManager()
    );

    const result: any = await (tool.run().execute as any)(
      { platform: 'devto' },
      context()
    );

    expect(result.output.errors).toBe(
      'This integration cannot be connected with a link'
    );
    expect(result.output.url).toBeUndefined();
    expect(redis.set).not.toHaveBeenCalled();
  });
});
