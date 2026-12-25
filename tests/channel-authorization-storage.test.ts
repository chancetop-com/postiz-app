import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient, Organization } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { EnterpriseController } from '@gitroom/backend/api/routes/enterprise.controller';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { Test } from '@nestjs/testing';
import { Controller, INestApplication } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';

const databaseUrl =
  process.env.TICKET03_DATABASE_URL || process.env.DATABASE_URL;
describe.skipIf(!databaseUrl)(
  'channel authorization through HTTP with PostgreSQL',
  () => {
    const db = new PrismaClient({ datasourceUrl: databaseUrl });
    const orgId = randomUUID();
    let identity = randomUUID();
    let channelLimit: number | undefined;
    let app: INestApplication;
    let dashboard: IntegrationsController;
    let pub: PublicIntegrationsController;
    let enterprise: EnterpriseController;
    let org: Organization;
    let http: string;
    const provider = (identifier: string) => ({
      identifier,
      customFields: async () => [],
      generateAuthUrl: async () => {
        const state = randomUUID();
        return {
          url: 'http://localhost/consent?state=' + state,
          state,
          codeVerifier: randomUUID(),
        };
      },
      authenticate: async ({ code }: { code: string }) => ({
        id: identity,
        name: identifier,
        username: 'local-channel',
        accessToken: Buffer.from(code, 'base64').toString(),
      }),
    });
    const pageProvider = {
      ...provider('youtube'),
      customFields: undefined,
      isBetweenSteps: true,
      pages: async () => [{ id: 'local-page', name: 'Local page' }],
      fetchPageInformation: async () => ({
        id: 'local-page',
        name: 'Local page',
        access_token: 'synthetic-page-token',
      }),
    };
    const providers = [provider('wordpress'), provider('devto'), pageProvider];
    beforeAll(async () => {
      vi.stubEnv('JWT_SECRET', 'channel-auth-storage-test');
      vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
      vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
      org = await db.organization.create({
        data: { id: orgId, name: 'Authorization fixture' },
      });
      const encryption = new EncryptionService();
      const repository = new IntegrationRepository(
        new PrismaRepository(db as never),
        undefined!,
        undefined!,
        undefined!,
        undefined!,
        undefined!,
        encryption
      );
      const manager = {
        getAllowedSocialsIntegrations: () => providers.map((p) => p.identifier),
        getSocialIntegration: (id: string) =>
          providers.find((p) => p.identifier === id),
        getMigrationSources: () => [],
        isHiddenProvider: () => false,
        getLinkableSocialsIntegrations: () => [pageProvider.identifier],
      } as any;
      const refresh = { startRefreshWorkflow: async () => false } as any;
      const service = new IntegrationService(
        repository,
        undefined!,
        manager,
        undefined!,
        refresh,
        undefined!,
        encryption,
        new ConnectLinkRepository()
      );
      dashboard = new IntegrationsController(
        manager,
        service,
        undefined!,
        refresh,
        undefined!
      );
      pub = new PublicIntegrationsController(
        service,
        undefined!,
        undefined!,
        undefined!,
        manager,
        refresh,
        undefined!,
        undefined!,
        undefined!,
        undefined!,
        undefined!
      );
      enterprise = new EnterpriseController(
        manager,
        { getOrgByApiKey: async () => org } as any,
        service,
        undefined!
      );
      @Controller('/integrations')
      class LocalCallbackController extends NoAuthIntegrationsController {
        constructor() {
          super(
            manager,
            service,
            refresh,
            {
              getOrgById: (id: string) =>
                db.organization.findUnique({ where: { id } }),
            } as any,
            {
              channelLimit: async () => channelLimit,
              check: async () => ({ can: () => true }),
            } as any
          );
        }
      }
      const module = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot([{ limit: 30, ttl: 3600000 }])],
        controllers: [LocalCallbackController],
      }).compile();
      app = module.createNestApplication();
      await app.listen(0, '127.0.0.1');
      http = await app.getUrl();
      vi.stubEnv('FRONTEND_URL', http);
    });
    afterAll(async () => {
      await app?.close();
      await db.integration.deleteMany({ where: { organizationId: orgId } });
      await db.organization.deleteMany({ where: { id: orgId } });
      await db.$disconnect();
      vi.unstubAllEnvs();
    });
    const submitState = (
      platform: string,
      state: string,
      credential: string,
      opts: { browserToken?: string; confirmed?: boolean } = {}
    ) => {
      return fetch(http + '/integrations/social-connect/' + platform, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(opts.browserToken
            ? { 'connect-browser-token': opts.browserToken }
            : {}),
        },
        body: JSON.stringify({
          state,
          timezone: '0',
          code: Buffer.from(credential).toString('base64'),
          ...(opts.confirmed ? { confirmed: true } : {}),
        }),
      });
    };

    const issueDashboard = async (platform: string) => {
      let browserToken = '';
      const { url } = await dashboard.getIntegrationUrl(
        platform,
        '',
        '',
        '',
        '',
        org,
        undefined,
        {
          setHeader: (k: string, v: string) => {
            if (k.toLowerCase() === 'connect-browser-token') browserToken = v;
          },
        } as any
      );
      return {
        state: new URL(url!).searchParams.get('state')!,
        browserToken,
      };
    };

    const submit = async (platform: string, credential: string) => {
      const { state, browserToken } = await issueDashboard(platform);
      return submitState(platform, state, credential, { browserToken });
    };

    it.each(['public API', 'enterprise'])(
      'completes an authorization issued by the %s for the issuing organization',
      async (entry) => {
        identity = randomUUID();
        const url =
          entry === 'enterprise'
            ? await enterprise.redirectParams(
                AuthService.signJWT({
                  apiKey: 'synthetic-org-key',
                  provider: 'wordpress',
                  redirectUrl: http + '/return',
                  webhookUrl: '',
                })
              )
            : (await pub.getIntegrationUrl('wordpress', '', org, undefined!))
                .url;
        const state = new URL(url!).searchParams.get('state')!;
        const response = await submitState(
          'wordpress',
          state,
          'synthetic-issued',
          { confirmed: true }
        );
        expect(response.status).toBe(201);
        expect(await response.json()).toMatchObject({
          providerIdentifier: 'wordpress',
          organizationId: org.id,
          internalId: identity,
        });
      }
    );

    it.each(['current', 'pre-upgrade'])(
      'continues a %s Connect Link through encrypted page selection',
      async (version) => {
        identity = randomUUID();
        const { url } = await pub.createConnectLink(org, {
          integration: 'youtube',
        });
        const token = url.split('/').pop()!;
        const start = await fetch(
          http + '/integrations/public/connect/' + token,
          { method: 'POST' }
        );
        expect(start.status).toBe(201);
        const browserToken = start.headers.get('connect-browser-token') || '';
        const state = new URL((await start.json()).url).searchParams.get(
          'state'
        )!;
        expect(await ioRedis.get(`provider:${state}`)).toBe('youtube');
        if (version === 'pre-upgrade') await ioRedis.del(`provider:${state}`);
        const callback = await submitState(
          'youtube',
          state,
          'synthetic-consent',
          { browserToken }
        );
        expect(callback.status).toBe(201);
        const selection = await callback.json();
        expect(selection.pages).toMatchObject([{ id: 'local-page' }]);
        expect(
          await ioRedis.get(`connectSelection:${state}:${selection.id}`)
        ).toMatch(/^enc:v1:/);
        const complete = await fetch(
          http + '/integrations/public/provider/' + selection.id + '/connect',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ state, id: 'local-page' }),
          }
        );
        expect(complete.status).toBe(201);
        const bound = await db.integration.findUniqueOrThrow({
          where: {
            organizationId_internalId: {
              organizationId: org.id,
              internalId: 'local-page',
            },
          },
        });
        expect(bound).toMatchObject({
          providerIdentifier: 'youtube',
          rootInternalId: identity,
        });
        expect(await new EncryptionService().decrypt(bound.token)).toBe(
          'synthetic-page-token'
        );
      }
    );

    it('rejects an unknown state and leaves a provider-bound receipt usable by its issuer', async () => {
      identity = randomUUID();
      expect(
        (await submitState('wordpress', randomUUID(), 'synthetic')).status
      ).toBe(400);
      const { state, browserToken } = await issueDashboard('wordpress');
      if (process.env.REDIS_URL) {
        const ttl = await ioRedis.ttl(`login:${state}`);
        expect(ttl).toBeGreaterThanOrEqual(3599);
        expect(ttl).toBeLessThanOrEqual(3600);
      }
      expect(
        (await submitState('devto', state, 'synthetic', { browserToken }))
          .status
      ).toBe(400);
      expect(
        (await submitState('wordpress', state, 'synthetic', { browserToken }))
          .status
      ).toBe(201);
    });

    it('allows the same custom-fields receipt to retry a rejected save once', async () => {
      identity = randomUUID();
      const { state, browserToken } = await issueDashboard('wordpress');
      channelLimit = 0;
      try {
        expect(
          (await submitState('wordpress', state, 'synthetic', { browserToken }))
            .status
        ).toBe(400);
      } finally {
        channelLimit = undefined;
      }
      expect(
        (await submitState('wordpress', state, 'synthetic', { browserToken }))
          .status
      ).toBe(201);
      expect(
        (await submitState('wordpress', state, 'synthetic', { browserToken }))
          .status
      ).toBe(400);
      expect(
        await db.integration.count({
          where: { organizationId: org.id, internalId: identity },
        })
      ).toBe(1);
    });

    it('preserves the stored channel and its encrypted credentials on a conflicting save, then reconnects the owner', async () => {
      identity = randomUUID();
      expect((await submit('wordpress', 'synthetic-original')).status).toBe(
        201
      );
      const row = () =>
        db.integration.findUniqueOrThrow({
          where: {
            organizationId_internalId: {
              organizationId: org.id,
              internalId: identity,
            },
          },
        });
      const before = await row();
      expect((await submit('devto', 'synthetic-other')).status).toBe(409);
      expect(await row()).toEqual(before);
      expect((await submit('wordpress', 'synthetic-renewed')).status).toBe(201);
      const after = await row();
      expect(after).toMatchObject({
        id: before.id,
        organizationId: org.id,
        providerIdentifier: 'wordpress',
        internalId: identity,
      });
      expect(after.token).toMatch(/^enc:v1:/);
      expect(await new EncryptionService().decrypt(after.token)).toBe(
        'synthetic-renewed'
      );
    });

    it('serializes two credential-based registrations for one identity', async () => {
      identity = randomUUID();
      const results = await Promise.all([
        submit('devto', 'synthetic-devto'),
        submit('wordpress', 'synthetic-wordpress'),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      const rows = await db.integration.findMany({
        where: { organizationId: org.id, internalId: identity },
      });
      expect(rows).toHaveLength(1);
      const winner = results[0].status === 201 ? 'devto' : 'wordpress';
      expect(rows[0].providerIdentifier).toBe(winner);
      expect(await new EncryptionService().decrypt(rows[0].token)).toBe(
        'synthetic-' + winner
      );
    });
  }
);
