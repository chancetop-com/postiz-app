import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { EnterpriseController } from '@gitroom/backend/api/routes/enterprise.controller';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { NotEnoughScopes } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { makeDashboardHarness } from './fixtures/dashboard-harness';

vi.hoisted(() => {
  vi.stubEnv('REDIS_URL', '');
});

const makeResponseRecorder = () => {
  const headers = new Map<string, string>();
  return {
    headers,
    setHeader: vi.fn((key: string, value: string) => {
      headers.set(key.toLowerCase(), value);
    }),
    cookie: vi.fn(),
  };
};

const makeOAuthProvider = (identifier = 'x', name = 'X') => ({
  identifier,
  name,
  isBetweenSteps: false,
  scopes: ['tweet.read'],
  features: [
    {
      key: 'media_post_links',
      title: 'Post links',
      description: 'Add links to media posts',
      scopes: ['history'],
      pages: ['calendar'],
    },
  ],
  generateAuthUrl: vi.fn(async () => {
    const state = randomUUID();
    return {
      url: `https://provider.example/oauth?state=${state}`,
      state,
      codeVerifier: `verifier-${state}`,
    };
  }),
  authenticate: vi.fn(async () => ({
    id: `acct-${randomUUID().slice(0, 8)}`,
    name: 'Test Account',
    username: 'testacct',
    accessToken: 'tok-access',
    refreshToken: 'tok-refresh',
    expiresIn: 3600,
  })),
  migrationMatch: vi.fn(() => false),
});

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', 'ticket-05-test-secret');
  vi.stubEnv('FRONTEND_URL', 'https://postiz.example');
  vi.stubEnv('NOT_SECURED', 'true');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('S-28-6 zero-cookie connect-browser-token confirmation', () => {
  it('mints connect-browser-token on dashboard OAuth start without setting cookies and accepts matching callback even when NOT_SECURED is true', async () => {
    const provider = makeOAuthProvider();
    const h = makeDashboardHarness({ x: provider });
    const res = makeResponseRecorder();

    const start = await h.authController.getIntegrationUrl(
      'x',
      '',
      '',
      '',
      '',
      h.orgA as any,
      undefined,
      res as any
    );
    const token = res.headers.get('connect-browser-token');
    expect(token).toMatch(/^[A-Za-z0-9_-]{24,}$/);
    expect(res.cookie).not.toHaveBeenCalled();

    const state = new URL(start.url!).searchParams.get('state')!;
    expect(await ioRedis.get(`browser:${state}`)).toBe(token);

    const saved = await h.callbackController.connectSocialMedia(
      'x',
      { state, code: 'oauth-code', timezone: '0' } as any,
      { headers: { 'connect-browser-token': token } } as any
    );
    expect(saved.providerIdentifier).toBe('x');
    expect(provider.authenticate).toHaveBeenCalledOnce();
  });

  it('returns 428 before consuming state on missing/mismatched token even under NOT_SECURED=true, then completes on confirmed retry', async () => {
    const provider = makeOAuthProvider('x', 'X');
    const h = makeDashboardHarness({ x: provider });
    (h.orgA as any).name = 'Workspace A';
    const res = makeResponseRecorder();

    const start = await h.authController.getIntegrationUrl(
      'x',
      '',
      '',
      'https://merchant.example/done',
      '',
      h.orgA as any,
      undefined,
      res as any
    );
    const state = new URL(start.url!).searchParams.get('state')!;
    const validToken = res.headers.get('connect-browser-token')!;

    await expect(
      h.callbackController.connectSocialMedia(
        'x',
        { state, code: 'oauth-code', timezone: '0' } as any,
        { headers: { 'connect-browser-token': validToken + '-wrong' } } as any
      )
    ).rejects.toMatchObject({
      status: 428,
      response: { confirm: { platform: 'X', workspace: h.orgA.name } },
    });

    // State must remain completely unconsumed and provider uncontacted
    expect(await ioRedis.get(`login:${state}`)).toBeTruthy();
    expect(await ioRedis.get(`browser:${state}`)).toBe(validToken);
    expect(provider.authenticate).not.toHaveBeenCalled();

    const confirmed = await h.callbackController.connectSocialMedia(
      'x',
      { state, code: 'oauth-code', timezone: '0', confirmed: true } as any,
      { headers: {} } as any
    );
    expect(confirmed.providerIdentifier).toBe('x');
    expect(provider.authenticate).toHaveBeenCalledOnce();
  });

  it('mints connect-browser-token on Connect Link start and preserves 428 payload outside link.redirectUrl error wrapping', async () => {
    const provider = makeOAuthProvider('x', 'X');
    const h = makeDashboardHarness({ x: provider });
    (h.orgA as any).name = 'Workspace A';
    (h.manager as any).isHiddenProvider = () => false;
    (h.manager as any).getLinkableSocialsIntegrations = () => ['x'];
    const { url } = await h.service.createConnectLink(
      h.orgA.id,
      'x',
      'https://merchant.example/done'
    );
    const linkToken = new URL(url).pathname.split('/').pop()!;
    const res = makeResponseRecorder();

    const start = await h.callbackController.startConnectLink(
      linkToken,
      res as any
    );
    const browserToken = res.headers.get('connect-browser-token');
    expect(browserToken).toMatch(/^[A-Za-z0-9_-]{24,}$/);
    expect(res.cookie).not.toHaveBeenCalled();
    const state = new URL(start.url).searchParams.get('state')!;

    await expect(
      h.callbackController.connectSocialMedia(
        'x',
        { state, code: 'oauth-code', timezone: '0' } as any,
        { headers: {} } as any
      )
    ).rejects.toMatchObject({
      status: 428,
      response: { confirm: { platform: 'X', workspace: h.orgA.name } },
    });

    // connectOAuth state must NOT have been deleted by the 428 rejection
    expect(await ioRedis.get(`connectOAuth:${state}`)).toBeTruthy();

    // Retry with the matching header (unconfirmed) now succeeds
    const result = await h.callbackController.connectSocialMedia(
      'x',
      { state, code: 'oauth-code', timezone: '0' } as any,
      { headers: { 'connect-browser-token': browserToken } } as any
    );
    expect(result.returnURL).toBe('https://merchant.example/done');
    expect(provider.authenticate).toHaveBeenCalledOnce();
  });

  it('mints no browser token for Public API and Enterprise links so their callbacks require confirmation', async () => {
    const provider = makeOAuthProvider('x', 'X');
    const h = makeDashboardHarness({ x: provider });
    (h.orgA as any).name = 'Workspace A';
    const pub = new PublicIntegrationsController(
      h.service,
      undefined!,
      undefined!,
      undefined!,
      h.manager,
      h.refreshService,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!
    );
    const ent = new EnterpriseController(
      h.manager,
      { getOrgByApiKey: async () => h.orgA } as any,
      h.service,
      undefined!
    );

    const pubUrl = (
      await pub.getIntegrationUrl('x', '', h.orgA as any, undefined!)
    ).url!;
    const entUrl = (await ent.redirectParams(
      AuthService.signJWT({
        apiKey: 'local-key',
        provider: 'x',
        redirectUrl: 'https://merchant.example/done',
      })
    ))!;

    for (const authUrl of [pubUrl, entUrl]) {
      const state = new URL(authUrl).searchParams.get('state')!;
      expect(await ioRedis.get(`browser:${state}`)).toBeFalsy();
      await expect(
        h.callbackController.connectSocialMedia(
          'x',
          { state, code: 'oauth-code', timezone: '0' } as any,
          { headers: {} } as any
        )
      ).rejects.toMatchObject({
        status: 428,
        response: { confirm: { platform: 'X', workspace: h.orgA.name } },
      });
    }
  });

  it('returns 400 (never 428) for an expired or unknown state', async () => {
    const provider = makeOAuthProvider('x', 'X');
    const h = makeDashboardHarness({ x: provider });

    await expect(
      h.callbackController.connectSocialMedia(
        'x',
        { state: 'nonexistent-state', code: 'oauth-code', timezone: '0' } as any,
        { headers: {} } as any
      )
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('S-F-4 redirectUrl validation, NotEnoughScopes.returnURL, !body.code, and extensionRefreshCookies', () => {
  it('enforces fragment-free http(s) on Connect Link and Enterprise, and additionally exact postiz://integrations on dashboard', async () => {
    const provider = makeOAuthProvider('x', 'X');
    const h = makeDashboardHarness({ x: provider });
    const ent = new EnterpriseController(
      h.manager,
      { getOrgByApiKey: async () => h.orgA } as any,
      h.service,
      undefined!
    );

    // Dashboard allows exact postiz://integrations and fragment-free https
    const mobileStart = await h.authController.getIntegrationUrl(
      'x',
      '',
      '',
      'postiz://integrations',
      '',
      h.orgA as any
    );
    expect(mobileStart.url).toContain('provider.example/oauth');

    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,hi',
      'https://merchant.example/done#frag',
      'postiz://integrations?extra=1',
      'postiz://other',
    ]) {
      await expect(
        h.authController.getIntegrationUrl('x', '', '', bad, '', h.orgA as any)
      ).rejects.toBeInstanceOf(HttpException);
    }

    // Enterprise rejects postiz://integrations, javascript:, data:, and fragments with 400
    for (const bad of [
      'postiz://integrations',
      'javascript:alert(1)',
      'data:text/html,hi',
      'https://merchant.example/done#frag',
    ]) {
      await expect(
        ent.redirectParams(
          AuthService.signJWT({
            apiKey: 'local-key',
            provider: 'x',
            redirectUrl: bad,
          })
        )
      ).rejects.toMatchObject({ status: 400 });
    }

    // Enterprise rejects cross-purpose tokens carrying purpose, type, or timeLimit
    for (const extra of [
      { purpose: 'oauth-state' },
      { type: 'delete-account' },
      { timeLimit: Date.now() + 60_000 },
    ]) {
      const url = await ent.redirectParams(
        AuthService.signJWT({
          apiKey: 'local-key',
          provider: 'x',
          redirectUrl: 'https://merchant.example/done',
          ...extra,
        })
      );
      expect(url).toBeUndefined();
    }
  });

  it('propagates returnURL on dashboard NotEnoughScopes and rejects missing body.code early', async () => {
    const provider = makeOAuthProvider('x', 'X');
    const h = makeDashboardHarness({ x: provider });
    (h.orgA as any).name = 'Workspace A';
    const res = makeResponseRecorder();
    const start = await h.authController.getIntegrationUrl(
      'x',
      '',
      '',
      'https://merchant.example/return',
      '',
      h.orgA as any,
      undefined,
      res as any
    );
    const state = new URL(start.url!).searchParams.get('state')!;
    const browserToken = res.headers.get('connect-browser-token')!;

    await expect(
      h.callbackController.connectSocialMedia(
        'x',
        { state, code: '', timezone: '0' } as any,
        { headers: { 'connect-browser-token': browserToken } } as any
      )
    ).rejects.toMatchObject({
      message: 'Authentication failed',
      returnURL: 'https://merchant.example/return',
    });
    expect(provider.authenticate).not.toHaveBeenCalled();
  });

  it('rejects cross-purpose tokens carrying purpose or type in extensionRefreshCookies', async () => {
    const provider = makeOAuthProvider('x', 'X');
    const h = makeDashboardHarness({ x: provider });

    for (const claim of [
      { purpose: 'delete-account' },
      { type: 'refresh' },
    ]) {
      const jwt = AuthService.signJWT({
        integrationId: 'int-1',
        organizationId: h.orgA.id,
        internalId: 'ext-1',
        provider: 'x',
        ...claim,
      });
      await expect(
        h.callbackController.extensionRefreshCookies({ jwt, cookies: 'abc' })
      ).rejects.toMatchObject({ status: 400 });
    }
  });
});

describe('reauthorization helpers and findReconnectMigration', () => {
  it('deducts feature scopes from fallback getGrantedScopes and skips disabled/refreshNeeded/inBetweenSteps channels', async () => {
    const provider = {
      ...makeOAuthProvider('reddit', 'Reddit'),
      scopes: ['read', 'history'],
      features: [
        {
          key: 'media_post_links',
          title: 'Media post links',
          description: 'Link media posts',
          scopes: ['history'],
          pages: ['calendar'],
        },
      ],
    };
    const h = makeDashboardHarness({ reddit: provider });

    expect(
      h.service.getGrantedScopes({
        providerIdentifier: 'reddit',
        scopes: null,
      })
    ).toEqual(['read']);

    expect(
      h.service.missingFeatures({
        providerIdentifier: 'reddit',
        scopes: null,
      })
    ).toEqual([
      {
        key: 'media_post_links',
        title: 'Media post links',
        description: 'Link media posts',
        pages: ['calendar'],
      },
    ]);

    expect(
      h.service.reconnectSuggested({
        providerIdentifier: 'reddit',
        scopes: null,
        disabled: false,
        refreshNeeded: false,
        inBetweenSteps: false,
        internalId: 'r-1',
        rootInternalId: 'r-1',
      })
    ).toBe(true);

    expect(
      h.service.reconnectSuggested({
        providerIdentifier: 'reddit',
        scopes: null,
        disabled: false,
        refreshNeeded: true,
        inBetweenSteps: false,
        internalId: 'r-1',
        rootInternalId: 'r-1',
      })
    ).toBe(false);

    expect(
      h.service.reconnectSuggested({
        providerIdentifier: 'reddit',
        scopes: JSON.stringify(['read', 'history']),
        disabled: false,
        refreshNeeded: false,
        inBetweenSteps: false,
        internalId: 'r-1',
        rootInternalId: 'r-1',
      })
    ).toBe(false);
  });

  it('splits !existing vs mismatched migration target naming @profile in findReconnectMigration', async () => {
    const provider = makeOAuthProvider('instagram', 'Instagram');
    const h = makeDashboardHarness({ instagram: provider });

    await expect(
      h.service.findReconnectMigration(h.orgA.id, 'missing', 'instagram-standalone', {
        id: 'new-1',
        username: 'other',
      })
    ).rejects.toThrow('Please refresh the channel that needs to be refreshed');

    await h.store.integration.upsert({
      where: {
        organizationId_internalId: {
          organizationId: h.orgA.id,
          internalId: 'old-1',
        },
      },
      create: {
        providerIdentifier: 'instagram',
        name: 'Shop IG',
        profile: 'shop_handle',
        token: 'tok',
      },
      update: {},
    });

    await expect(
      h.service.findReconnectMigration(h.orgA.id, 'old-1', 'instagram-standalone', {
        id: 'new-1',
        username: 'wrong_handle',
      })
    ).rejects.toThrow(
      'Please connect the same account (@shop_handle) that needs to be refreshed'
    );
  });
});
