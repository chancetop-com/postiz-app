import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const mcpMock = vi.hoisted(() => ({
  servers: [] as Array<{
    config: any;
    startHTTP: ReturnType<typeof vi.fn>;
    startSSE: ReturnType<typeof vi.fn>;
  }>,
  storagePublicUrl: 'https://storage.example.test/',
  clippingEnabled: true,
}));

vi.mock('@mastra/mcp', () => ({
  MCPServer: vi.fn(function (this: any, config: any) {
    const startHTTP = vi.fn(async (_opts: any) => {
      _opts.res.status(200).json({ ok: true, httpPath: _opts.httpPath });
    });
    const startSSE = vi.fn(async (_opts: any) => {
      _opts.res.status(200).json({ ok: true, ssePath: _opts.ssePath });
    });
    this.config = config;
    this.startHTTP = startHTTP;
    this.startSSE = startSSE;
    mcpMock.servers.push({ config, startHTTP, startSSE });
  }),
}));

vi.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: {
    createStorage: () => ({
      publicUrl: () => mcpMock.storagePublicUrl,
    }),
    clippingEnabled: () => mcpMock.clippingEnabled,
  },
}));

import { startMcp, resolveMcpAuth } from '@gitroom/nestjs-libraries/chat/start.mcp';
import { ANALYTICS_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/analytics.widget';
import { POSTS_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/posts.widget';
import { UPLOAD_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/upload.widget';
import { CLIPPING_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/clipping.widget';
import { getActor, getAuth } from '@gitroom/nestjs-libraries/chat/async.storage';

const createMcpHarness = async ({
  orgs = {} as Record<string, any>,
  oauthOrgs = {} as Record<string, any>,
  selfHosted = {} as Record<string, any>,
} = {}) => {
  const expressApp = express();
  expressApp.use(express.json());
  const services = new Map<any, any>();
  const agent = {
    listTools: vi.fn(async () => ({ integrationList: {} })),
  };
  const organizationService = {
    getOrgByApiKey: vi.fn(async (key: string) => orgs[key] ?? null),
    getActiveMembership: vi.fn(async (userId: string, orgId: string) => ({
      role: 'USER',
      disabled: false,
      userId,
      organizationId: orgId,
    })),
  };
  const oauthService = {
    getOrgByOAuthToken: vi.fn(async (token: string) => oauthOrgs[token] ?? null),
    getSelfHostedByAccessToken: vi.fn(async (token: string) => selfHosted[token] ?? null),
  };
  const app = {
    get: vi.fn((token: any) => {
      const name = token?.name;
      if (name === 'MastraService') {
        return { mastra: async () => ({ getAgent: () => agent }) };
      }
      if (name === 'OrganizationService') return organizationService;
      if (name === 'OAuthService') return oauthService;
      if (name === 'LoadToolsService') {
        return { loadTools: async () => ({ uploadWidgetTool: {} }) };
      }
      if (name === 'McpRelayService') {
        return { tools: (t: any) => t };
      }
      return services.get(token);
    }),
    use: (...args: any[]) => (expressApp as any).use(...args),
  };

  await startMcp(app as any);

  const server = http.createServer(expressApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    organizationService,
    oauthService,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
};

describe('Ticket 10 Slice 1: startMcp keyed 402 (S-27-3), widgets, CSP, and FRONTEND_URL fallback', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    mcpMock.servers.length = 0;
    mcpMock.storagePublicUrl = 'https://blob.account.core.windows.net/';
    mcpMock.clippingEnabled = true;
    process.env.FRONTEND_URL = 'https://app.example.test';
    process.env.NEXT_PUBLIC_BACKEND_URL = 'https://api.example.test';
    delete process.env.NEXT_PUBLIC_OVERRIDE_BACKEND_URL;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.POSTIZ_SELF_HOSTED_RELAY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('enforces 402 No subscription found strictly on keyed /mcp, /mcp/:id, /sse/:id, and /message/:id when STRIPE_SECRET_KEY is set', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_s27_3';
    const noSubOrg = { id: 'org-no-sub', subscription: null };
    const subOrg = { id: 'org-sub', subscription: { subscriptionTier: 'STANDARD' } };
    const harness = await createMcpHarness({
      orgs: { 'key-no-sub': noSubOrg, 'key-sub': subOrg },
      oauthOrgs: {
        pos_no_sub: {
          userId: 'user-1',
          user: { id: 'user-1', isSuperAdmin: false },
          organization: noSubOrg,
        },
      },
    });
    try {
      // /mcp with Bearer API key -> 402 after token check
      const r1 = await fetch(`${harness.baseUrl}/mcp`, {
        headers: { authorization: 'Bearer key-no-sub' },
      });
      expect(r1.status).toBe(402);
      expect(await r1.text()).toBe('No subscription found');

      // /mcp with invalid token -> still 401 before 402
      const rInvalid = await fetch(`${harness.baseUrl}/mcp`, {
        headers: { authorization: 'Bearer bad-key' },
      });
      expect(rInvalid.status).toBe(401);

      // /mcp with subscribed org -> 200
      const rSub = await fetch(`${harness.baseUrl}/mcp`, {
        headers: { authorization: 'Bearer key-sub' },
      });
      expect(rSub.status).toBe(200);

      // /mcp/:id -> 402 for unsubscribed, 400 for invalid, 200 for subscribed
      const rId = await fetch(`${harness.baseUrl}/mcp/key-no-sub`);
      expect(rId.status).toBe(402);
      expect(await rId.text()).toBe('No subscription found');
      expect((await fetch(`${harness.baseUrl}/mcp/unknown`)).status).toBe(400);
      expect((await fetch(`${harness.baseUrl}/mcp/key-sub`)).status).toBe(200);

      // /sse/:id and /message/:id -> 402 for unsubscribed, 200 for subscribed
      const rSse = await fetch(`${harness.baseUrl}/sse/key-no-sub`);
      expect(rSse.status).toBe(402);
      expect(await rSse.text()).toBe('No subscription found');
      const rMsg = await fetch(`${harness.baseUrl}/message/key-no-sub`, {
        method: 'POST',
      });
      expect(rMsg.status).toBe(402);
      expect(await rMsg.text()).toBe('No subscription found');
      expect((await fetch(`${harness.baseUrl}/sse/key-sub`)).status).toBe(200);

      // OAuth tokens (pos_) on /mcp-oauth* stay untouched (do NOT enforce keyed 402),
      // while raw org API keys sent to /mcp-oauth* must NOT bypass keyed 402.
      const rOauth = await fetch(`${harness.baseUrl}/mcp-oauth-chatgpt`, {
        headers: { authorization: 'Bearer pos_no_sub' },
      });
      expect(rOauth.status).toBe(200);

      for (const oauthPath of [
        '/mcp-oauth',
        '/mcp-oauth-chatgpt',
        '/mcp-oauth-claude',
        '/mcp-oauth-dynamic',
      ]) {
        const rBypass = await fetch(`${harness.baseUrl}${oauthPath}`, {
          headers: { authorization: 'Bearer key-no-sub' },
        });
        expect(rBypass.status, oauthPath).toBe(402);
        expect(await rBypass.text()).toBe('No subscription found');

        const rSubOauth = await fetch(`${harness.baseUrl}${oauthPath}`, {
          headers: { authorization: 'Bearer key-sub' },
        });
        expect(rSubOauth.status, oauthPath).toBe(200);
      }
    } finally {
      await harness.close();
    }
  });

  it('remains inert on keyed endpoints when STRIPE_SECRET_KEY is unset', async () => {
    const harness = await createMcpHarness({
      orgs: { 'key-no-sub': { id: 'org-no-sub', subscription: null } },
    });
    try {
      expect((await fetch(`${harness.baseUrl}/mcp`, {
        headers: { authorization: 'Bearer key-no-sub' },
      })).status).toBe(200);
      expect((await fetch(`${harness.baseUrl}/mcp/key-no-sub`)).status).toBe(200);
      expect((await fetch(`${harness.baseUrl}/sse/key-no-sub`)).status).toBe(200);
    } finally {
      await harness.close();
    }
  });

  it('registers fullscreen analytics & posts widgets with guarded CSP, withOpenAiMeta dual registration, and Claude appResources-only', async () => {
    const harness = await createMcpHarness();
    try {
      const [mainServer, oauthServer, claudeOauthServer] = mcpMock.servers;
      expect(mainServer.config.appResources[UPLOAD_WIDGET_URI].meta.preferredDisplayMode).toBe('fullscreen');
      expect(mainServer.config.appResources[CLIPPING_WIDGET_URI].meta.preferredDisplayMode).toBe('fullscreen');
      expect(mainServer.config.appResources[ANALYTICS_WIDGET_URI].meta).toMatchObject({
        csp: { resourceDomains: ['https://app.example.test'] },
        prefersBorder: true,
        preferredDisplayMode: 'fullscreen',
      });
      expect(mainServer.config.appResources[POSTS_WIDGET_URI].meta).toMatchObject({
        csp: {
          resourceDomains: [
            'https://app.example.test',
            'https://blob.account.core.windows.net',
            'https://imagedelivery.net',
          ],
        },
        prefersBorder: false,
        preferredDisplayMode: 'fullscreen',
      });

      // withOpenAiMeta dual registration on main & oauthServer, absent on claudeOauthServer
      expect(mainServer.config.resources).toBeDefined();
      expect(oauthServer.config.resources).toBeDefined();
      expect(claudeOauthServer.config.resources).toBeUndefined();
      expect(claudeOauthServer.config.appResources[CLIPPING_WIDGET_URI]).toBeUndefined();
      expect(claudeOauthServer.config.appResources[ANALYTICS_WIDGET_URI]).toBeDefined();
      expect(claudeOauthServer.config.appResources[POSTS_WIDGET_URI]).toBeDefined();

      const listed = await oauthServer.config.resources.listResources();
      const postsItem = listed.find((i: any) => i.uri === POSTS_WIDGET_URI);
      expect(postsItem.mimeType).toBe('text/html;profile=mcp-app');
      expect(postsItem._meta['openai/ui']).toEqual({ preferredDisplayMode: 'fullscreen' });
      expect(postsItem._meta.ui).toEqual(mainServer.config.appResources[POSTS_WIDGET_URI].meta);
      const html = await oauthServer.config.resources.getResourceContent({ uri: ANALYTICS_WIDGET_URI });
      expect(html.text).toContain('postiz-analytics');
    } finally {
      await harness.close();
    }
  });

  it('deduplicates storageOrigin when equal to frontendOrigin and does not crash when FRONTEND_URL is missing', async () => {
    mcpMock.storagePublicUrl = 'https://app.example.test/';
    const h1 = await createMcpHarness();
    try {
      expect(
        mcpMock.servers[0].config.appResources[POSTS_WIDGET_URI].meta.csp.resourceDomains
      ).toEqual(['https://app.example.test', 'https://imagedelivery.net']);
    } finally {
      await h1.close();
    }

    mcpMock.servers.length = 0;
    delete process.env.FRONTEND_URL;
    const h2 = await createMcpHarness();
    try {
      expect(
        mcpMock.servers[0].config.appResources[ANALYTICS_WIDGET_URI].meta.csp.resourceDomains
      ).toEqual([]);
      expect(
        mcpMock.servers[0].config.appResources[POSTS_WIDGET_URI].meta.csp.resourceDomains
      ).toEqual(['https://app.example.test', 'https://imagedelivery.net']);
    } finally {
      await h2.close();
    }
  });

  it('preserves resolveMcpAuth actor resolution and runWithContext propagation', async () => {
    const oauthService = {
      getOrgByOAuthToken: vi.fn(async () => ({
        userId: 'u-1',
        user: {
          providerName: 'GENERIC',
          providerId: 'm-1',
          email: 'm-1@sso.merchant',
          activated: true,
          deletedAt: null,
        },
        organization: { id: 'org-1' },
      })),
    };
    const orgService = {
      getActiveMembership: vi.fn(async () => ({ role: 'USER', disabled: false })),
      getOrgByApiKey: vi.fn(async () => ({ id: 'org-api' })),
    };

    const oauthRes = await resolveMcpAuth('pos_abc', oauthService as any, orgService as any);
    expect(oauthRes?.organization).toEqual({ id: 'org-1' });
    expect(oauthRes?.actor).toEqual({
      providerName: 'GENERIC',
      providerId: 'm-1',
      email: 'm-1@sso.merchant',
    });

    const keyRes = await resolveMcpAuth('api_xyz', oauthService as any, orgService as any);
    expect(keyRes?.organization).toEqual({ id: 'org-api' });
    expect(keyRes?.actor).toBeUndefined();

    // Context propagation inside /mcp
    const harness = await createMcpHarness({
      oauthOrgs: {
        pos_ctx: {
          userId: 'u-ctx',
          user: {
            providerName: 'GENERIC',
            providerId: 'm-ctx',
            email: 'm-ctx@sso.merchant',
            activated: true,
            deletedAt: null,
          },
          organization: { id: 'org-ctx' },
        },
      },
    });
    try {
      let seenAuth: any;
      let seenActor: any;
      mcpMock.servers[0].startHTTP.mockImplementationOnce(async (opts: any) => {
        seenAuth = getAuth();
        seenActor = getActor();
        opts.res.status(200).json({ ok: true });
      });
      await fetch(`${harness.baseUrl}/mcp`, {
        headers: { authorization: 'Bearer pos_ctx' },
      });
      expect(seenAuth).toEqual({ id: 'org-ctx' });
      expect(seenActor).toEqual({
        providerName: 'GENERIC',
        providerId: 'm-ctx',
        email: 'm-ctx@sso.merchant',
      });
    } finally {
      await harness.close();
    }
  });
});
