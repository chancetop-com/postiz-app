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
import { configureTrustedProxies } from '@gitroom/backend/trusted-proxies';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { Organization, PrismaClient } from '@prisma/client';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { IntegrationConnectTool } from '@gitroom/nestjs-libraries/chat/tools/integration.connect.tool';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { PublicAuthMiddleware } from '@gitroom/backend/services/auth/public.auth.middleware';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { LinkedinPageProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.page.provider';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

const dbUrl = process.env.TICKET05_DATABASE_URL;
describe.runIf(!!dbUrl)(
  'issuer-owned Connect Links over HTTP, PostgreSQL and Redis',
  () => {
    let db: PrismaClient;
    let app: INestApplication;
    let service: IntegrationService;
    let manager: IntegrationManager;
    let provider: LinkedinPageProvider;
    let base: string;
    let issuer: Organization;
    let recipient: Organization;
    let recipientSession: string;
    let ip: string;
    let limit: number;
    const orgs: string[] = [];
    const users: string[] = [];
    const login = 'synthetic-linkedin-member';
    const ids = ['501', '502', '503', '504'];

    const post = (
      path: string,
      body: any,
      session = '',
      egress = ip,
      extraHeaders: Record<string, string> = {}
    ) =>
      fetch(base + path, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': egress,
          ...extraHeaders,
          ...(session &&
            (path.startsWith('/public/v1/')
              ? { authorization: session }
              : { auth: session, showorg: recipient.id })),
        },
        body: JSON.stringify(body),
      });

    async function issue(
      entry: 'API' | 'MCP',
      allowMultiple?: boolean,
      org = issuer
    ) {
      let url: string;
      if (entry === 'API') {
        const response = await post(
          '/public/v1/integrations/connect',
          {
            integration: provider.identifier,
            allowMultiple,
          },
          org.apiKey!
        );
        expect(response.status).toBe(201);
        url = (await response.json()).url;
      } else {
        const tool = new IntegrationConnectTool(service, manager).run();
        const result = await (tool.execute as any)(
          { platform: provider.identifier, allowMultiple },
          {
            requestContext: new Map([
              ['organization', JSON.stringify({ id: org.id })],
            ]),
          }
        );
        url = result.output.url;
      }
      return new URL(url).pathname.split('/').pop()!;
    }

    async function choose(token: string, session = '', egress = ip) {
      const start = await post(
        '/integrations/public/connect/' + token,
        {},
        session,
        egress
      );
      expect(start.status).toBe(201);
      const browserToken = start.headers.get('connect-browser-token') || '';
      const state = new URL((await start.json()).url).searchParams.get(
        'state'
      )!;
      const callback = await post(
        '/integrations/social-connect/' + provider.identifier,
        { state, code: 'local-consent', timezone: '0' },
        session,
        egress,
        browserToken ? { 'connect-browser-token': browserToken } : {}
      );
      expect(callback.status).toBe(201);
      const picker = await callback.json();
      const save = (body: any, saveIp = egress) =>
        post(
          '/integrations/public/provider/' + picker.id + '/connect',
          { state, ...body },
          session,
          saveIp
        );
      return { picker, save };
    }

    beforeAll(async () => {
      for (const url of [dbUrl, process.env.REDIS_URL]) {
        if (
          !url ||
          !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
        ) {
          throw new Error(
            'Connect Link acceptance requires disposable loopback PostgreSQL and Redis.'
          );
        }
      }
      vi.stubEnv('JWT_SECRET', 'local-connect-link-sessions');
      vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
      vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 5).toString('base64'));
      db = new PrismaClient({ datasourceUrl: dbUrl });
      const encryption = new EncryptionService();
      const repo = new IntegrationRepository(
        new PrismaRepository(db as never),
        undefined!,
        undefined!,
        undefined!,
        undefined!,
        undefined!,
        encryption
      );
      manager = new IntegrationManager();
      provider = manager.getSocialIntegration(
        'linkedin-page'
      ) as LinkedinPageProvider;
      vi.spyOn(provider, 'generateAuthUrl').mockImplementation(async () => {
        const state = randomUUID();
        return {
          state,
          codeVerifier: 'local-verifier',
          url: 'http://localhost/consent?state=' + state,
        };
      });
      vi.spyOn(provider, 'authenticate').mockResolvedValue({
        id: login,
        name: 'Synthetic member',
        username: 'member',
        accessToken: 'local-access',
        refreshToken: 'local-refresh',
        expiresIn: 3600,
        scopes: [],
        picture: '',
      } as any);
      vi.spyOn(provider, 'companies').mockImplementation(async () =>
        ids.map((id) => ({
          id,
          name: 'Page ' + id,
          page: id,
          picture: '',
          username: id,
        }))
      );
      vi.spyOn(provider, 'fetchPageInformation').mockImplementation(
        async (token, { page }) => ({
          id: page,
          name: 'Page ' + page,
          access_token: token,
          picture: '',
          username: page,
        })
      );
      const refresh = { startRefreshWorkflow: async () => false };
      service = new IntegrationService(
        repo,
        undefined!,
        manager,
        undefined!,
        refresh as never,
        undefined!,
        encryption,
        new ConnectLinkRepository()
      );
      const module = await Test.createTestingModule({
        imports: [
          ThrottlerModule.forRoot({
            throttlers: [{ limit: 90, ttl: 3600000 }],
            storage: new ThrottlerStorageRedisService(ioRedis),
          }),
        ],
        controllers: [
          NoAuthIntegrationsController,
          PublicIntegrationsController,
        ],
        providers: [{ provide: IntegrationService, useValue: service }],
      })
        .useMocker(() => ({}))
        .compile();
      Object.assign(module.get(NoAuthIntegrationsController), {
        _integrationManager: manager,
        _refreshIntegrationService: refresh,
        _organizationService: {
          getOrgById: (id: string) =>
            db.organization.findUnique({ where: { id } }),
        },
        _permissionsService: {
          check: async () => ({ can: () => true }),
          channelLimit: async (org: string) => (org === issuer.id ? limit : 1),
        },
      });
      app = module.createNestApplication({ logger: false });
      configureTrustedProxies(
        app.getHttpAdapter().getInstance(),
        '192.0.2.0/24'
      );
      const organizations = {
        getOrgByApiKey: (apiKey: string) =>
          db.organization.findFirst({ where: { apiKey } }),
        getOrgsByUserId: (userId: string) =>
          db.organization.findMany({
            where: { users: { some: { userId } } },
            include: { users: { where: { userId } } },
          }),
      };
      const publicAuth = new PublicAuthMiddleware(
        organizations as never,
        undefined!
      );
      const sessionAuth = new AuthMiddleware(
        organizations as never,
        {
          getUserById: (id: string) => db.user.findUnique({ where: { id } }),
        } as never
      );
      app.use((req, res, next) => {
        req.cookies = {};
        if (req.path.startsWith('/public/v1/'))
          return publicAuth.use(req, res, next);
        if (req.headers.auth) return sessionAuth.use(req, res, next);
        next();
      });
      await app.listen(0, '127.0.0.1');
      base = await app.getUrl();
      vi.stubEnv('FRONTEND_URL', base);
    });

    beforeEach(async () => {
      limit = 3;
      ip =
        '2001:db8::' +
        randomUUID().slice(0, 4) +
        ':' +
        randomUUID().slice(0, 4);
      [issuer, recipient] = await Promise.all(
        ['Issuer', 'Recipient'].map((name) =>
          db.organization.create({
            data: { name: 'Synthetic ' + name, apiKey: randomUUID() },
          })
        )
      );
      orgs.push(issuer.id, recipient.id);
      const member = await db.user.create({
        data: {
          email: randomUUID() + '@example.test',
          providerName: 'LOCAL',
          timezone: 0,
          organizations: { create: { organizationId: recipient.id } },
        },
      });
      users.push(member.id);
      recipientSession = AuthService.signJWT(member);
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        await db.integration.deleteMany({
          where: { organizationId: { in: orgs } },
        });
        await db.userOrganization.deleteMany({
          where: { userId: { in: users } },
        });
        await db.user.deleteMany({ where: { id: { in: users } } });
        await db.organization.deleteMany({ where: { id: { in: orgs } } });
        await db.$disconnect();
      }
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    it.each(['API', 'MCP'] as const)(
      'offers the issuer-authorized multi-page picker for a link issued by %s',
      async (entry) => {
        const { picker } = await choose(await issue(entry, true));
        expect(picker).toMatchObject({
          publicSelection: true,
          multiAdd: true,
          maxNew: 3,
        });
        expect(picker.pages.map((page) => page.id)).toEqual(ids);
      }
    );
    it.each(['anonymous', 'signed into another organization'])(
      'saves and refreshes the issuer’s pages for a recipient who is %s',
      async (sessionType) => {
        const session = sessionType === 'anonymous' ? '' : recipientSession;
        const { save } = await choose(await issue('API', true), session);
        const response = await save({
          pages: [{ page: '501' }, { page: '501' }, { page: '502' }],
        });
        expect(response.status).toBe(201);
        expect(await response.json()).toEqual({
          success: true,
          saved: [
            { index: 0, id: '501', name: 'Page 501' },
            { index: 2, id: '502', name: 'Page 502' },
          ],
          failed: [],
        });
        expect(await service.getIntegrationsList(recipient.id)).toEqual([]);
        const channels = await service.getIntegrationsList(issuer.id);
        expect(channels.map((c) => c.internalId).sort()).toEqual([
          '501',
          '502',
        ]);
        const channel = await service.getIntegrationById(
          issuer.id,
          channels[0].id
        );
        const refresh = new RefreshIntegrationService(
          manager,
          service,
          undefined!
        );
        vi.spyOn(provider, 'refreshToken').mockResolvedValueOnce({
          id: login,
          name: 'Synthetic member',
          username: '',
          accessToken: 'rotated-access',
          refreshToken: 'rotated-refresh',
          expiresIn: 3600,
        });
        expect(await refresh.refresh(channel!)).toMatchObject({
          refreshToken: 'rotated-refresh',
        });
        for (const row of channels) {
          expect(
            await service.getIntegrationById(issuer.id, row.id)
          ).toMatchObject({
            rootInternalId: login,
            refreshToken: 'rotated-refresh',
            token: 'rotated-access',
          });
        }
      }
    );

    it.each(['historical', 'explicit single', 'default single'] as const)(
      'enforces one selected page for %s links',
      async (kind) => {
        let token: string;
        if (kind === 'historical') {
          token = randomUUID();
          await ioRedis.set(
            'connectLink:' + token,
            JSON.stringify({
              org: issuer.id,
              integration: provider.identifier,
            }),
            'EX',
            3600
          );
        } else {
          token = await issue(
            'API',
            kind === 'explicit single' ? false : undefined
          );
        }
        const { picker, save } = await choose(token, recipientSession);
        expect(picker.multiAdd).toBeUndefined();
        expect(
          (await save({ pages: [{ page: '501' }, { page: '502' }] })).status
        ).toBe(400);
        expect(await service.getIntegrationsList(issuer.id)).toEqual([]);
        expect(await (await save({ page: '501' })).json()).toEqual({
          success: true,
        });
        expect((await save({ page: '502' })).status).toBe(400);
      }
    );

    it('keeps successes, returns the original failed indices and consumes a partial batch', async () => {
      limit = 1;
      const { save } = await choose(await issue('MCP', true), recipientSession);
      const response = await save({
        pages: [{ page: 'not-listed' }, { page: '501' }, { page: '502' }],
      });
      expect(await response.json()).toEqual({
        success: false,
        saved: [{ index: 1, id: '501', name: 'Page 501' }],
        failed: [
          { index: 0, error: 'Select an available page' },
          { index: 2, error: 'This workspace has reached its channel limit' },
        ],
      });
      expect((await save({ page: '502' })).status).toBe(400);
      expect(
        (await service.getIntegrationsList(issuer.id)).map(
          (row) => row.internalId
        )
      ).toEqual(['501']);
      expect(await service.getIntegrationsList(recipient.id)).toEqual([]);
    });

    it('validates the batch size and provider-confirmed page identity before consuming the selection', async () => {
      const { save } = await choose(await issue('API', true));
      for (const pages of [
        [],
        Array.from({ length: 101 }, () => ({ page: '501' })),
      ]) {
        expect((await save({ pages })).status).toBe(400);
      }
      vi.mocked(provider.fetchPageInformation).mockResolvedValueOnce({
        id: '503',
        name: 'Changed page',
        access_token: 'local-access',
        picture: '',
        username: 'changed',
      });
      const pages = [{ page: '501' }];
      expect(await (await save({ pages })).json()).toMatchObject({
        saved: [],
        failed: [
          {
            index: 0,
            error: 'The selected page changed. Please select it again.',
          },
        ],
      });
      expect(await service.getIntegrationsList(issuer.id)).toEqual([]);
      expect(await (await save({ pages })).json()).toMatchObject({
        saved: [{ id: '501' }],
      });
    });

    it('reopens the chooser after a completely failed batch and accepts the same pages on retry', async () => {
      const { save } = await choose(await issue('API', true));
      const pages = [{ page: '501' }, { page: '502' }];
      limit = 0;
      const first = await save({ pages });
      expect(await first.json()).toEqual({
        success: false,
        saved: [],
        failed: [
          { index: 0, error: 'This workspace has reached its channel limit' },
          { index: 1, error: 'This workspace has reached its channel limit' },
        ],
      });
      expect(await service.getIntegrationsList(issuer.id)).toEqual([]);
      limit = 2;
      expect(await (await save({ pages })).json()).toMatchObject({
        success: true,
        saved: [{ id: '501' }, { id: '502' }],
      });
      expect((await save({ pages })).status).toBe(400);
    });

    it('grants only one confirmation of a selection submitted concurrently', async () => {
      const { save } = await choose(await issue('MCP', true));
      const requests = [
        [{ page: '501' }, { page: '502' }],
        [{ page: '503' }, { page: '504' }],
      ];
      const responses = await Promise.all(
        requests.map((pages) => save({ pages }))
      );
      expect(responses.map((r) => r.status).sort()).toEqual([201, 400]);
      const winner = responses.findIndex((r) => r.status === 201);
      expect(await responses[winner].json()).toMatchObject({
        success: true,
        failed: [],
      });
      const connected = await service.getIntegrationsList(issuer.id);
      expect(connected.map((c) => c.internalId).sort()).toEqual(
        requests[winner].map((p) => p.page)
      );
    });

    it('shares the issuer’s last slots across concurrent links and keeps the recipient’s slots free', async () => {
      const token = await issue('API', true);
      const [anon, signedIn] = await Promise.all([
        choose(token),
        choose(token, recipientSession),
      ]);
      const responses = await Promise.all([
        anon.save({ pages: [{ page: '501' }, { page: '502' }] }),
        signedIn.save({ pages: [{ page: '503' }, { page: '504' }] }),
      ]);
      expect(responses.map((r) => r.status)).toEqual([201, 201]);
      const results = await Promise.all(responses.map((r) => r.json()));
      expect(results.flatMap((r) => r.saved)).toHaveLength(3);
      const losers = results.flatMap((r) => r.failed);
      expect(losers).toHaveLength(1);
      expect(losers[0]).toMatchObject({
        error: 'This workspace has reached its channel limit',
      });
      expect(await service.getIntegrationsList(issuer.id)).toHaveLength(3);
      expect(await service.getIntegrationsList(recipient.id)).toHaveLength(0);
    });

    it('applies one 30-per-hour save allowance to two merchants sharing an egress address', async () => {
      const tokens = [
        await issue('API', false),
        await issue('API', false, recipient),
      ];
      // Two merchants authorize through their own networks, then save from the same egress.
      for (let n = 0; n < 31; n++) {
        const merchant = n % 2;
        const { save } = await choose(
          tokens[merchant],
          '',
          ip + ':' + (merchant + 1)
        );
        // The ingress and local image proxy append their observed peers.
        const address = n % 2 ? ip.replace('::', ':0:0:0:0:') : ip;
        const chain = [`2001:db8:1::${n + 1}`, address, '192.0.2.10'].join(
          ', '
        );
        const result = await save({ page: '501' }, chain);
        if (n < 30) {
          expect(result.status).toBe(201);
          expect(await result.json()).toEqual({ success: true });
        } else {
          expect(result.status).toBe(429);
          expect(Number(result.headers.get('retry-after'))).toBeGreaterThan(
            3500
          );
          expect((await save({ page: '501' }, ip + ':3')).status).toBe(201);
        }
      }
      for (const org of [issuer, recipient]) {
        expect(
          (await service.getIntegrationsList(org.id)).map(
            (row) => row.internalId
          )
        ).toEqual(['501']);
      }
    });
  }
);
