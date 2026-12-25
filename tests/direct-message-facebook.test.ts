import 'reflect-metadata';
import { startInbox } from './direct-message-harness';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { Organization, PrismaClient } from '@prisma/client';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { IntegrationsActivity } from '@gitroom/orchestrator/activities/integrations.activity';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

const dbUrl = process.env.DIRECT_MESSAGES_TEST_DATABASE_URL;
const publish = [
  'pages_show_list',
  'business_management',
  'pages_manage_posts',
  'pages_manage_engagement',
  'pages_read_engagement',
  'read_insights',
];
const messaging = ['pages_messaging', 'pages_manage_metadata'];
const http = globalThis.fetch;

describe.runIf(!!dbUrl)('Facebook Page messaging via workspace OAuth', () => {
  let db: PrismaClient;
  let app: INestApplication;
  let base: string;
  let org: Organization;
  let auth: string;
  let worker: IntegrationsActivity;
  let manager: IntegrationManager;
  let grants: string[];
  let pageId: string;
  let pageToken: string;
  let delayDebug: (() => Promise<Response>) | undefined;
  let pageGrants: string[];
  let pageFields: string[];
  let keepFeedOnly: boolean;
  let appFields: string[];
  const starts: any[] = [];
  const unexpected: string[] = [];

  async function workspace() {
    const organization = await db.organization.create({
      data: { name: 'Shop', apiKey: randomUUID() },
    });
    const member = await db.user.create({
      data: {
        email: randomUUID() + '@example.test',
        providerName: 'LOCAL',
        activated: true,
        timezone: 0,
        organizations: { create: { organizationId: organization.id } },
      },
    });
    return { org: organization, auth: AuthService.signJWT(member) };
  }

  async function request(path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const response = await http(base + '/integrations/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { auth, showorg: org.id, 'content-type': 'application/json', ...extraHeaders },
      body: body ? JSON.stringify(body) : undefined,
    });
    expect(response.status).toBe(body ? 201 : 200);
    return response.json();
  }
  const list = async () => (await request('list')).integrations;

  async function connect(refresh?: string) {
    const authStart = await http(
      base + '/integrations/social/facebook' + (refresh ? '?refresh=' + refresh : ''),
      { headers: { auth, showorg: org.id, 'content-type': 'application/json' } }
    );
    expect(authStart.status).toBe(200);
    const browserToken = authStart.headers.get('connect-browser-token') || '';
    const { url } = await authStart.json();
    const state = new URL(url).searchParams.get('state');
    const result = await request(
      'social-connect/facebook',
      {
        state,
        code: 'synthetic-login',
        timezone: '0',
        refresh,
      },
      browserToken ? { 'connect-browser-token': browserToken } : {}
    );
    if (!refresh)
      await request('provider/' + result.id + '/connect', { page: pageId });
    return result.id;
  }

  beforeAll(async () => {
    for (const url of [dbUrl, process.env.REDIS_URL]) {
      if (
        !url ||
        !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
      )
        throw Error('Expected isolated local PostgreSQL and Redis');
    }
    vi.stubEnv('JWT_SECRET', 'local-dm-session');
    vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 5).toString('base64'));
    vi.stubEnv('FACEBOOK_APP_ID', '500');
    vi.stubEnv('FACEBOOK_APP_SECRET', 'local-app');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    db = new PrismaClient({ datasourceUrl: dbUrl });
    const encryption = new EncryptionService();
    const repo = new IntegrationRepository(
      new PrismaRepository(db as never),
      new PrismaRepository(db as never),
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      encryption
    );
    manager = new IntegrationManager();
    const refresh = { startRefreshWorkflow: async () => false };
    const service = new IntegrationService(
      repo,
      undefined!,
      manager,
      undefined!,
      refresh as never,
      {
        client: {
          getRawClient: () => ({
            workflow: {
              start: async (workflow: string, options: any) => {
                starts.push({ workflow, ...options });
              },
            },
          }),
        },
      } as never,
      encryption,
      new ConnectLinkRepository()
    );
    worker = new IntegrationsActivity(
      service,
      new RefreshIntegrationService(manager, service, undefined!)
    );
    const testingModule = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60_000 }])],
      controllers: [IntegrationsController, NoAuthIntegrationsController],
      providers: [{ provide: IntegrationService, useValue: service }],
    })
      .useMocker(() => ({}))
      .compile();
    const organizations = {
      getOrgById: (id: string) => db.organization.findUnique({ where: { id } }),
      getOrgsByUserId: (userId: string) =>
        db.organization.findMany({
          where: { users: { some: { userId } } },
          include: { users: { where: { userId } } },
        }),
    };
    const dependencies = {
      _integrationManager: manager,
      _integrationService: service,
      _organizationService: organizations,
      _automationService: new AutomationService(
        undefined!,
        manager,
        service,
        undefined!,
        undefined!,
        undefined!,
        undefined!
      ),
      _refreshIntegrationService: refresh,
      _permissionsService: {
        check: async () => ({ can: () => true }),
        channelLimit: async () => 10,
      },
    };
    Object.assign(testingModule.get(IntegrationsController), dependencies);
    Object.assign(
      testingModule.get(NoAuthIntegrationsController),
      dependencies
    );
    const middleware = new AuthMiddleware(
      organizations as never,
      {
        getUserById: (id: string) => db.user.findUnique({ where: { id } }),
      } as never
    );
    app = testingModule.createNestApplication({ logger: false });
    app.use((req, res, next) => {
      if (req.path.startsWith('/integrations/social-connect/')) return next();
      req.cookies = {};
      return middleware.use(req, res, next);
    });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    vi.stubEnv('FRONTEND_URL', base);
  });

  beforeEach(async () => {
    starts.length = 0;
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    ({ org, auth } = await workspace());
    grants = [...publish, ...messaging];
    pageId = '101';
    pageToken = 'synthetic-page';
    pageGrants = publish;
    keepFeedOnly = false;
    pageFields = ['feed', 'ratings'];
    appFields = [
      'messages',
      'messaging_postbacks',
      'messaging_referrals',
      'message_echoes',
      'message_reactions',
      'message_reads',
      'message_deliveries',
    ];
    unexpected.length = 0;
    vi.stubGlobal('fetch', async (input: string, options?: RequestInit) => {
      const url = new URL(input);
      const page = { id: pageId, name: 'Shop', access_token: pageToken };
      const path = url.pathname.replace(/^\/v[\d.]+/, '');
      if (url.hostname !== 'graph.facebook.com')
        throw Error('Unexpected provider');
      switch (path) {
        case '/oauth/access_token':
          return Response.json({ access_token: 'synthetic-user' });
        case '/me/permissions':
          return Response.json({
            data: grants.map((permission) => ({
              permission,
              status: 'granted',
            })),
          });
        case '/me':
          return Response.json({ id: '201', name: 'Owner' });
        case '/me/businesses':
          return Response.json({ data: [] });
        case '/me/accounts':
          return Response.json({ data: [page] });
        case '/debug_token':
          if (url.searchParams.get('input_token') !== pageToken)
            unexpected.push('wrong token');
          if (delayDebug) {
            const response = delayDebug;
            delayDebug = undefined;
            return response();
          }
          return Response.json({
            data: { app_id: '500', is_valid: true, scopes: pageGrants },
          });
        case '/500/subscriptions':
          if (url.searchParams.get('access_token') !== '500|local-app')
            unexpected.push('wrong app');
          if (options?.method === 'POST')
            unexpected.push('changed app callback');
          return Response.json({
            data: [
              {
                object: 'page',
                active: true,
                fields: appFields.map((name) => ({ name })),
              },
            ],
          });
        case '/me/subscribed_apps':
          if (url.searchParams.get('access_token') !== pageToken)
            unexpected.push('wrong page');
          if (options?.method === 'POST') {
            if (!keepFeedOnly)
              pageFields = url.searchParams
                .get('subscribed_fields')!
                .split(',');
            return Response.json({ success: true });
          }
          return Response.json({
            data: [{ id: '500', subscribed_fields: pageFields }],
          });
        default:
          unexpected.push(path);
          throw Error('Unexpected provider request');
      }
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    // An explicit allowlist also catches any Messenger profile or menu access.
    expect(unexpected).toEqual([]);
  });
  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  it('keeps publishing connected when the Facebook user declines messaging', async () => {
    grants = publish;
    const id = await connect();
    const channels = await list();
    expect(channels).toMatchObject([
      {
        id,
        identifier: 'facebook',
        refreshNeeded: false,
        directMessages: { status: 'missing_consent', reconnect: true },
      },
    ]);
    expect(JSON.stringify(channels)).not.toMatch(
      /synthetic-(page|user)|credentialRevision/
    );
  });
  it('checks the selected Page token and isolates declined consent from the same Page in another workspace', async () => {
    const first = { org, auth };
    const id = await connect();
    expect(await list()).toMatchObject([
      {
        id,
        directMessages: { status: 'missing_consent', reconnect: true },
        refreshNeeded: false,
      },
    ]);
    ({ org, auth } = await workspace());
    pageGrants = grants;
    const otherId = await connect();
    expect(otherId).not.toBe(id);
    expect(await list()).toMatchObject([
      { id: otherId, directMessages: { status: 'ready', reconnect: false } },
    ]);
    expect(
      (
        await http(base + '/integrations/list', {
          headers: { auth, showorg: first.org.id },
        })
      ).status
    ).toBe(403);
    ({ org, auth } = first);
    expect((await request('list?org=' + otherId)).integrations).toMatchObject([
      { id, directMessages: { status: 'missing_consent' } },
    ]);
  });
  it.each(['facebook', 'instagram-standalone'])(
    'blocks a Page replacing another %s account on the same row until deletion finishes',
    async (providerIdentifier) => {
      const organizationId = org.id;
      const prior = await db.integration.create({
        data: {
          organizationId,
          internalId: '201',
          name: 'Previous account',
          providerIdentifier,
          token: 'old',
          type: 'social',
          directMessageCapability: {
            create: {
              organizationId,
              internalId: '201',
              providerIdentifier,
              status: 'ready',
              probeId: randomUUID(),
              probedAt: new Date(),
            },
          },
        },
      });
      pageGrants = grants;
      const id = await connect();
      expect(id).toBe(prior.id);
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'unavailable' } },
      ]);
    }
  );
  it('preserves an authorized Page archive across reauthorization but ignores pre-unlink events on a new local row', async () => {
    const inbox = await startInbox();
    vi.stubEnv('JWT_SECRET', 'local-dm-session');
    vi.stubEnv('FACEBOOK_APP_SECRET', 'local-app');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    try {
      pageGrants = grants;
      const previous = await connect();
      const headers = { auth, showorg: org.id };
      const conversations = async (id: string) => {
        const result = await http(
          inbox.base + '/direct-messages/conversations?integrationId=' + id,
          { headers }
        );
        expect(result.status).toBe(200);
        return (await result.json()).conversations;
      };
      const payload = {
        object: 'page',
        entry: [
          {
            id: '101',
            messaging: [
              {
                sender: { id: '8806' },
                recipient: { id: '101' },
                timestamp: Date.now() - 25 * 3600_000,
                message: { mid: 'old-page-message', text: 'Prior binding' },
              },
            ],
          },
        ],
      };
      const deliver = () => inbox.deliver(payload, 'facebook', 'local-app');
      expect((await deliver()).status).toBe(200);
      vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', 'true');
      // Legacy DB Human Agent fields must no longer block env-enabled access.
      await db.directMessageCapability.update({
        where: { integrationId: previous },
        data: {
          humanAgentApproved: false,
          humanAgentEnabled: false,
          humanAgentRejectedAt: new Date(),
        },
      });
      await connect('101');
      const [retained] = await conversations(previous);
      expect(retained.preview).toBe('Prior binding');
      const history = await http(
        inbox.base +
          '/direct-messages/conversations/' +
          retained.id +
          '/messages?integrationId=' +
          previous,
        { headers }
      );
      expect(await history.json()).toMatchObject({
        capabilities: { send: true, humanAgent: true },
        eligibility: { allowed: true, source: 'human_agent' },
      });
      const unlink = await http(base + '/integrations', {
        method: 'DELETE',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ id: previous }),
      });
      expect(unlink.status).toBe(200);
      const current = await connect();
      expect(current).not.toBe(previous);
      expect((await deliver()).status).toBe(200);
      expect(await conversations(current)).toEqual([]);
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', undefined);
      await inbox.close();
    }
  });
  it('queues backfill for each ready connection and reauthorization without leaking the Page token', async () => {
    pageGrants = grants;
    const id = await connect();
    await connect('101');
    pageGrants = publish;
    await connect('101');
    expect(starts).toMatchObject(
      [0, 1].map(() => ({
        workflow: 'directMessageSyncWorkflow',
        taskQueue: 'main',
        args: [{ integrationId: id, organizationId: org.id }],
      }))
    );
    expect(JSON.stringify(starts)).not.toContain(pageToken);
  });
  it('installs only app-supported Page fields alongside existing subscriptions without comment rules', async () => {
    pageGrants = grants;
    const id = await connect();
    expect(pageFields.sort()).toEqual(['feed', 'ratings', ...appFields].sort());
    expect(await list()).toMatchObject([
      { id, directMessages: { status: 'ready', reconnect: false } },
    ]);
  });
  it('reauthorizes the original channel and rechecks both sides of the subscription after revocation', async () => {
    grants = publish;
    const id = await connect();
    const rename = await http(base + '/integrations/' + id + '/custom-name', {
      headers: { auth, showorg: org.id, 'content-type': 'application/json' },
      method: 'PUT',
      body: JSON.stringify({ name: 'London shop' }),
    });
    expect(rename.ok).toBe(true);
    pageGrants = grants = [...publish, ...messaging];
    pageToken = 'new-page';
    appFields = ['messages'];
    await connect('101');
    expect(await list()).toMatchObject([
      { id, name: 'London shop', directMessages: { status: 'unavailable' } },
    ]);
    appFields.push('messaging_postbacks');
    await connect('101');
    expect(pageFields.sort()).toEqual(
      ['feed', 'ratings', 'messages', 'messaging_postbacks'].sort()
    );
    expect(await list()).toMatchObject([
      { id, name: 'London shop', directMessages: { status: 'ready' } },
    ]);
    pageGrants = publish;
    await connect('101');
    expect(await list()).toMatchObject([
      {
        id,
        refreshNeeded: false,
        directMessages: { status: 'missing_consent', reconnect: true },
      },
    ]);
  });
  it('rechecks a refreshed credential without accepting new consent from a token rotation', async () => {
    grants = publish;
    const id = await connect();
    pageGrants = [...publish, ...messaging];
    pageFields = [...appFields];
    // Facebook does not normally rotate. Simulate a provider returning a new
    // token and expanded permissions through the shared refresh activity.
    const rotate = vi
      .spyOn(manager.getSocialIntegration('facebook'), 'refreshToken')
      .mockImplementation(async () => ({
        id: '101',
        name: 'Shop',
        username: 'shop',
        accessToken: pageToken,
        refreshToken: 'other-user',
        expiresIn: 3600,
        scopes: [...publish, ...messaging],
      }));
    try {
      pageToken = 'rotated';
      await worker.refreshToken(await worker.getIntegrationsById(id, org.id));
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'missing_consent' } },
      ]);
      grants = pageGrants;
      await connect('101');
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'ready' } },
      ]);
      pageGrants = publish;
      pageToken = 'revoked';
      await worker.refreshToken(await worker.getIntegrationsById(id, org.id));
      expect(await list()).toMatchObject([
        {
          id,
          refreshNeeded: false,
          directMessages: { status: 'missing_consent' },
        },
      ]);
    } finally {
      rotate.mockRestore();
    }
  });
  it('ignores a late grant and an unsuccessful Page readback after a newer login', async () => {
    pageGrants = grants;
    pageFields = ['feed', ...appFields];
    const id = await connect();
    let entered!: () => void;
    const pending = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let resume!: () => void;
    const blocked = new Promise<void>((resolve) => {
      resume = resolve;
    });
    delayDebug = async () => {
      entered();
      await blocked;
      return Response.json({
        data: { is_valid: true, app_id: '500', scopes: grants },
      });
    };
    const previous = connect('101');
    await pending;
    pageToken = 'new-credential';
    pageGrants = publish;
    await connect('101');
    resume();
    await previous;
    expect(await list()).toMatchObject([
      { id, directMessages: { status: 'missing_consent' } },
    ]);
    pageGrants = grants;
    pageFields = ['feed'];
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    await connect('101');
    expect(pageFields).toEqual(['feed']);
    expect(await list()).toMatchObject([
      {
        id,
        refreshNeeded: false,
        directMessages: { status: 'unavailable', reconnect: false },
      },
    ]);
    pageFields.push('messages', 'messaging_postbacks');
    await connect('101');
    expect(await list()).toMatchObject([
      { id, directMessages: { status: 'ready' } },
    ]);
    delayDebug = async () =>
      Response.json(
        { data: { is_valid: true, app_id: '500', scopes: grants } },
        { status: 503 }
      );
    await connect('101');
    expect(await list()).toMatchObject([
      { id, refreshNeeded: false, directMessages: { status: 'unavailable' } },
    ]);
  });
  it('requires a grant for this Page and a confirmed installation even when the platform acknowledges the write', async () => {
    pageGrants = grants;
    delayDebug = async () =>
      Response.json({
        data: {
          is_valid: true,
          app_id: '500',
          scopes: grants,
          granular_scopes: [{ scope: 'pages_messaging', target_ids: ['102'] }],
        },
      });
    const id = await connect();
    expect(await list()).toMatchObject([
      { id, directMessages: { status: 'missing_consent' } },
    ]);
    expect(pageFields).toEqual(['feed', 'ratings']);
    keepFeedOnly = true;
    await connect('101');
    expect(await list()).toMatchObject([
      { id, refreshNeeded: false, directMessages: { status: 'unavailable' } },
    ]);
    expect(pageFields).toEqual(['feed', 'ratings']);
  }, 15000);
  it('DM review - incoming message during credential refresh', async () => {
    pageId = '83903';
    const inbox = await startInbox();
    vi.stubEnv('JWT_SECRET', 'local-dm-session');
    vi.stubEnv('FACEBOOK_APP_SECRET', 'local-app');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    pageGrants = grants;
    pageFields = ['feed', ...appFields];
    const id = await connect();
    const deliver = (mid: string) =>
      inbox.deliver(
        {
          object: 'page',
          entry: [
            {
              id: pageId,
              messaging: [
                {
                  sender: { id: '83904' },
                  recipient: { id: pageId },
                  timestamp: Date.now() - 100,
                  message: { mid, text: mid },
                },
              ],
            },
          ],
        },
        'facebook',
        'local-app'
      );
    const rows = async () =>
      db.directMessage.count({ where: { integrationId: id } });
    const rotate = vi
      .spyOn(manager.getSocialIntegration('facebook'), 'refreshToken')
      .mockImplementation(async () => ({
        id: pageId,
        name: 'Shop',
        username: 'shop',
        accessToken: pageToken,
        refreshToken: 'other-user',
        expiresIn: 3600,
        scopes: grants,
      }));
    let resume!: () => void;
    const blocked = new Promise<void>((resolve) => {
      resume = resolve;
    });
    try {
      expect((await deliver('before')).status).toBe(200);
      expect(await rows()).toBe(1);
      let entered!: () => void;
      const pending = new Promise<void>((resolve) => {
        entered = resolve;
      });
      delayDebug = async () => {
        entered();
        await blocked;
        return Response.json({
          data: { is_valid: true, app_id: '500', scopes: grants },
        });
      };
      pageToken = 'rotated';
      const before = starts.length;
      const refreshing = worker.refreshToken(
        await worker.getIntegrationsById(id, org.id)
      );
      await pending;
      const during = (await list())[0].directMessages.status;
      const ack = (await deliver('during')).status;
      const n = await rows();
      resume();
      await refreshing;
      const restored = (await list())[0].directMessages.status;
      expect((await deliver('after')).status).toBe(200);
      expect(during).toBe('unverified');
      expect(ack).toBe(500);
      expect(n).toBe(1);
      expect(restored).toBe('ready');
      expect((await deliver('during')).status).toBe(200);
      expect((await deliver('during')).status).toBe(200);
      expect(await rows()).toBe(3);
      expect(starts.length).toBe(before);
      // A transient provider outage retains the retry obligation, while
      // an authoritative denial retires it without using stale grants.
      pageToken = 'unverifiable';
      delayDebug = async () => Response.json({}, { status: 503 });
      await worker.refreshToken(await worker.getIntegrationsById(id, org.id));
      expect((await deliver('retry-later')).status).toBe(500);
      pageToken = 'revoked';
      pageGrants = publish;
      delayDebug = undefined;
      await worker.refreshToken(await worker.getIntegrationsById(id, org.id));
      expect((await list())[0].directMessages.status).toBe('missing_consent');
      expect((await deliver('retry-later')).status).toBe(200);
      expect(await rows()).toBe(3);
    } finally {
      resume();
      rotate.mockRestore();
      await inbox.close();
    }
  });
  it('rotates a hidden Page publishing credential without probing or installing messaging subscriptions', async () => {
    pageGrants = grants;
    pageFields = ['feed', ...appFields];
    const id = await connect();
    expect((await list())[0].directMessages.status).toBe('ready');
    const rotate = vi
      .spyOn(manager.getSocialIntegration('facebook'), 'refreshToken')
      .mockImplementation(async () => ({
        id: pageId,
        name: 'Shop',
        username: 'shop',
        accessToken: pageToken,
        refreshToken: 'other-user',
        expiresIn: 3600,
        scopes: grants,
      }));
    try {
      pageToken = 'rotated';
      pageFields = ['feed'];
      const graph = vi.fn(globalThis.fetch);
      vi.stubGlobal('fetch', graph);
      vi.stubEnv('HIDDEN_PROVIDERS', 'facebook');
      await worker.refreshToken(await worker.getIntegrationsById(id, org.id));
      expect((await worker.getIntegrationsById(id, org.id)).token).toBe(
        pageToken
      );
      // Reconnect still needs the Page list for the new publishing token.
      expect(
        graph.mock.calls.map(([url]) => new URL(String(url)).pathname)
      ).toEqual([expect.stringMatching(/\/me\/accounts$/)]);
      expect(pageFields).toEqual(['feed']);
    } finally {
      rotate.mockRestore();
      vi.stubEnv('HIDDEN_PROVIDERS', '');
    }
  });

  it('DM review - that a hidden provider is not offered as a ready inbox', async () => {
    const inbox = await startInbox();
    vi.stubEnv('JWT_SECRET', 'local-dm-session');
    vi.stubEnv('FACEBOOK_APP_SECRET', 'local-app');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    pageGrants = grants;
    pageFields = ['feed', ...appFields];
    try {
      const id = await connect();
      vi.stubEnv('HIDDEN_PROVIDERS', 'facebook');
      const listed = (await list())[0]?.directMessages?.status;
      const detail = (
        await http(
          inbox.base + '/direct-messages/conversations?integrationId=' + id,
          { headers: { auth, showorg: org.id } }
        )
      ).status;
      expect(detail).toBe(404);
      expect(listed).not.toBe('ready');
    } finally {
      vi.stubEnv('HIDDEN_PROVIDERS', '');
      await inbox.close();
    }
  });
});
