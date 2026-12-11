import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

// Use the same disposable PostgreSQL database as the credential matrix.
const dbUrl = process.env.TICKET11_DATABASE_URL || process.env.DATABASE_URL;
describe.runIf(!!dbUrl)(
  'dashboard page selection over HTTP and PostgreSQL',
  () => {
    let prisma: PrismaClient;
    let app: INestApplication;
    let org: { id: string };
    let manager: IntegrationManager;
    let refresh: RefreshIntegrationService;
    let service: IntegrationService;
    let base: string;
    const http = globalThis.fetch;
    const ids = ['101', '102', '103', '104', '105', '106'];
    const provider = 'linkedin-page';
    const create = (
      internalId: string,
      pending = false,
      deletedAt: Date | null = null
    ) =>
      prisma.integration.create({
        data: {
          organizationId: org.id,
          internalId,
          rootInternalId: internalId,
          name: internalId,
          providerIdentifier: provider,
          type: 'social',
          token: 'login-access',
          refreshToken: 'login-refresh',
          inBetweenSteps: pending,
          deletedAt,
        },
      });
    const save = async (login: string, pages: string[]) => {
      const response = await http(
        base + '/integrations/provider/' + login + '/connect',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pages: pages.map((page) => ({ page })) }),
        }
      );
      expect(response.status).toBe(201);
      return response.json();
    };

    beforeAll(async () => {
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(new URL(dbUrl!).hostname)
      ) {
        throw new Error(
          'Dashboard acceptance requires a disposable loopback database'
        );
      }
      prisma = new PrismaClient({ datasourceUrl: dbUrl });
      org = await prisma.organization.create({
        data: { name: 'Synthetic dashboard selection' },
      });
      const table = { model: prisma } as any;
      manager = new IntegrationManager();
      const repository = new IntegrationRepository(
        table,
        table,
        table,
        table,
        table,
        table,
        new EncryptionService()
      );
      service = new IntegrationService(
        repository,
        {} as any,
        manager,
        {} as any,
        {
          startRefreshWorkflow: async () => false,
        } as any,
        {} as any,
        new EncryptionService(),
        {} as any
      );
      refresh = new RefreshIntegrationService(manager, service, {} as any);
      const module = await Test.createTestingModule({
        controllers: [IntegrationsController],
      })
        .useMocker(() => ({}))
        .compile();
      Object.assign(module.get(IntegrationsController), {
        _integrationService: service,
        _permissionsService: { channelLimit: async () => 3 },
      });
      app = module.createNestApplication({ logger: false });
      app.use((req, _res, next) => {
        req.org = org;
        next();
      });
      await app.listen(0, '127.0.0.1');
      base = await app.getUrl();
      vi.stubGlobal('fetch', async (input: string) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/organizationalEntityAcls')) {
          return Response.json({
            elements: ids.map((id) => ({
              role: 'ADMINISTRATOR',
              organizationalTarget: 'urn:li:organization:' + id,
              'organizationalTarget~': { localizedName: 'Page ' + id },
            })),
          });
        }
        const id = url.pathname.split('/').pop();
        if (id && ids.includes(id))
          return Response.json({ id, localizedName: 'Page ' + id });
        throw new Error('Unexpected provider request');
      });
    });

    afterAll(async () => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      await app?.close();
      if (org) {
        await prisma.integration.deleteMany({
          where: { organizationId: org.id },
        });
        await prisma.organization.delete({ where: { id: org.id } });
      }
      await prisma?.$disconnect();
    });

    it('keeps historical rows, connects the first page on the login and refreshes both pages from one grant', async () => {
      const login = await create('member-a', true);
      const removed = await Promise.all(
        ['101', '102'].map((id) => create(id, false, new Date()))
      );
      const result = await save(login.id, ['101', '102']);
      expect(result.failed).toEqual([]);
      expect(result.saved.map((p) => p.id)).toEqual(['101', '102']);
      const scope = { organizationId: org.id };
      const active = await prisma.integration.findMany({
        where: { ...scope, deletedAt: null },
        orderBy: { internalId: 'asc' },
      });
      expect(active).toHaveLength(2);
      expect(active[0].id).toBe(login.id);
      expect(active.map((row) => row.rootInternalId)).toEqual([
        'member-a',
        'member-a',
      ]);
      for (const old of removed) {
        const historical = await prisma.integration.findUniqueOrThrow({
          where: { id: old.id },
        });
        expect(historical.deletedAt).toEqual(old.deletedAt);
        expect(historical.internalId).not.toBe(old.internalId);
      }
      vi.spyOn(
        manager.getSocialIntegration(provider),
        'refreshToken'
      ).mockResolvedValue({
        id: 'member-a',
        name: 'Member A',
        username: '',
        accessToken: 'rotated-access',
        refreshToken: 'rotated-refresh',
        expiresIn: 3600,
      });
      expect(await refresh.refresh(active[1])).toMatchObject({
        refreshToken: 'rotated-refresh',
      });
      for (const page of active) {
        expect(await service.getIntegrationById(org.id, page.id)).toMatchObject(
          {
            internalId: page.internalId,
            rootInternalId: 'member-a',
            token: 'rotated-access',
            refreshToken: 'rotated-refresh',
          }
        );
      }
      // Both existing pages retain their IDs and consume no new slots on reconnect.
      const reconnect = await create('member-b', true);
      expect((await save(reconnect.id, ['101', '102'])).failed).toEqual([]);
      expect(
        (
          await prisma.integration.findMany({
            where: { ...scope, deletedAt: null },
          })
        )
          .map((p) => p.id)
          .sort()
      ).toEqual(active.map((p) => p.id).sort());
    });

    it('two dashboard selections competing for the last extra slot connect only one additional page', async () => {
      // Give this case its own issuer and quota independently of earlier test results.
      const issuer = await prisma.organization.create({
        data: { name: 'Synthetic last slot' },
      });
      const original = org;
      org = issuer;
      try {
        const [left, right] = await Promise.all([
          create('member-left', true),
          create('member-right', true),
        ]);
        const results = await Promise.all([
          save(left.id, ['103', '104']),
          save(right.id, ['105', '106']),
        ]);
        expect(results.flatMap((result) => result.saved)).toHaveLength(3);
        expect(results.flatMap((result) => result.failed)).toEqual([
          { index: 1, error: 'This workspace has reached its channel limit' },
        ]);
        expect(
          await prisma.integration.count({
            where: { organizationId: org.id, deletedAt: null },
          })
        ).toBe(3);
      } finally {
        org = original;
        await prisma.integration.deleteMany({
          where: { organizationId: issuer.id },
        });
        await prisma.organization.delete({ where: { id: issuer.id } });
      }
    });
  }
);
