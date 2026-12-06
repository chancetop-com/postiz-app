import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AdminMerchantsController } from '@gitroom/backend/api/routes/admin-merchants.controller';
import { BrowserPublishingController } from '@gitroom/backend/api/routes/browser-publishing.controller';
import { MerchantCatalogRepository } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.repository';
import { MerchantCatalogService } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.service';
import { BrowserPublishingRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.repository';
import { BrowserOccurrenceRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-occurrence.repository';
import { BrowserPublishingService } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService as Session } from '@gitroom/helpers/auth/auth.service';
import cookieParser from 'cookie-parser';

const url = process.env.BROWSER_CHANNEL_TEST_DATABASE_URL;

interface WindowCandidate {
  provider: string;
  profileId: string;
  name: string;
}

interface CandidateResponse {
  windows: WindowCandidate[];
  unavailable: boolean;
}

const realFetch = globalThis.fetch;

// The Postiz app answers on loopback; everything under the Gateway base is
// answered by the scenario in `gateway`.
let gateway: {
  status: number;
  body?: unknown;
  rawBody?: string;
  throws?: boolean;
} = {
  status: 200,
  body: { count: 0, windows: [] },
};

const gatewayFetch = vi.fn(async (input: any, init?: any) => {
  const requestUrl = typeof input === 'string' ? input : input.url;
  if (requestUrl.startsWith('http://gateway.test/')) {
    if (gateway.throws) throw new TypeError('fetch failed');
    return new Response(
      gateway.rawBody !== undefined
        ? gateway.rawBody
        : JSON.stringify(gateway.body ?? {}),
      {
        status: gateway.status,
        headers: { 'content-type': 'application/json' },
      }
    );
  }
  return realFetch(input, init);
});

describe.skipIf(!url)('merchant candidate windows API', () => {
  let db: PrismaService;
  let app: INestApplication;
  let operatorId = randomUUID();
  const operatorOrg = randomUUID();
  const createdOrgs: string[] = [];
  const createdUsers: string[] = [];

  const request = async (
    method: string,
    path: string,
    body?: unknown,
    actor = operatorId
  ) => {
    const response = await realFetch((await app.getUrl()) + path, {
      method,
      headers: {
        'content-type': 'application/json',
        auth: Session.signJWT({
          id: actor,
          email: actor + '@example.test',
          providerName: 'LOCAL',
          activated: true,
        }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  const candidates = (organizationId: string) =>
    request('GET', '/admin/merchants/' + organizationId + '/candidates');

  const createMerchant = async (
    name: string,
    state: 'enabled' | 'disabled' | 'unconfigured'
  ) => {
    const organizationId = randomUUID();
    const merchantId = randomUUID();
    const memberId = randomUUID();
    createdOrgs.push(organizationId);
    createdUsers.push(memberId);
    await db.user.create({
      data: {
        id: memberId,
        providerName: 'GENERIC',
        email: merchantId + '@sso.merchant',
        providerId: merchantId,
        timezone: 0,
      },
    });
    await db.organization.create({
      data: { id: organizationId, apiKey: organizationId, name },
    });
    await db.userOrganization.create({
      data: { userId: memberId, organizationId, role: 'SUPERADMIN' },
    });
    if (state !== 'unconfigured') {
      await db.browserPublishingMerchant.create({
        data: { organizationId, merchantId, enabled: state === 'enabled' },
      });
    }
    return { organizationId, merchantId, memberId };
  };

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', url!);
    vi.stubEnv('JWT_SECRET', 'merchant-candidate-windows-test-only');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
    vi.stubEnv('SAU_GATEWAY_URL', 'http://gateway.test');
    vi.stubEnv('BROWSER_PUBLISHING_DEV_TEST_TARGETS', '');
    vi.stubGlobal('fetch', gatewayFetch);
    const nestModule = await Test.createTestingModule({
      controllers: [AdminMerchantsController, BrowserPublishingController],
      providers: [
        AuthMiddleware,
        UsersService,
        UsersRepository,
        OrganizationService,
        OrganizationRepository,
        PrismaService,
        PrismaRepository,
        MerchantCatalogRepository,
        MerchantCatalogService,
        BrowserPublishingRepository,
        BrowserOccurrenceRepository,
        BrowserPublishingService,
        NotificationService,
        NotificationsRepository,
      ],
    })
      .useMocker(() => ({}))
      .compile();
    db = nestModule.get(PrismaService);

    operatorId = randomUUID();
    createdUsers.push(operatorId);
    const operator = await db.user.create({
      data: {
        id: operatorId,
        providerName: 'LOCAL',
        email: operatorId + '@example.test',
        timezone: 0,
        isSuperAdmin: true,
      },
    });
    await db.organization.create({
      data: { id: operatorOrg, apiKey: operatorOrg, name: 'Operator home' },
    });
    await db.userOrganization.create({
      data: {
        userId: operator.id,
        organizationId: operatorOrg,
        role: 'SUPERADMIN',
      },
    });

    app = nestModule.createNestApplication({ logger: false });
    app.use(cookieParser());
    const auth = nestModule.get(AuthMiddleware);
    app.use((req: any, res: any, next: any) =>
      auth.use(req, res, next).catch(next)
    );
    await app.listen(0, '127.0.0.1');
  });

  afterEach(() => {
    gateway = { status: 200, body: { count: 0, windows: [] } };
    vi.stubEnv('SAU_GATEWAY_URL', 'http://gateway.test');
    vi.stubEnv('BROWSER_PUBLISHING_DEV_TEST_TARGETS', '');
    gatewayFetch.mockClear();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (db) {
      const tenants = { in: [...createdOrgs, operatorOrg] };
      await db.browserPostOccurrence.deleteMany({
        where: { post: { organizationId: tenants } },
      });
      await db.browserPublicationDelivery.deleteMany({
        where: { organizationId: tenants },
      });
      await db.notifications.deleteMany({ where: { organizationId: tenants } });
      await db.post.deleteMany({ where: { organizationId: tenants } });
      await db.integration.deleteMany({ where: { organizationId: tenants } });
      await db.browserProfileBinding.deleteMany({
        where: { organizationId: tenants },
      });
      await db.browserPublishingMerchant.deleteMany({
        where: { organizationId: tenants },
      });
      await db.userOrganization.deleteMany({
        where: { organizationId: tenants },
      });
      await db.organization.deleteMany({ where: { id: tenants } });
      await db.user.deleteMany({ where: { id: { in: createdUsers } } });
    }
    await app?.close();
  });

  it('collapses two workers reporting the same window and keeps cross-provider ids apart', async () => {
    const { organizationId } = await createMerchant('Candidate Co', 'enabled');
    gateway = {
      status: 200,
      body: {
        // The Gateway answers sorted by provider, name, profileId.
        count: 3,
        windows: [
          // The same profile id under another provider is a different window.
          { provider: 'adspower', profileId: 'w-1', name: 'Brand (Ads)' },
          // Two workers disagree on the name; the freshest one comes first.
          { provider: 'bitbrowser', profileId: 'w-1', name: 'Brand newest' },
          { provider: 'bitbrowser', profileId: 'w-1', name: 'Brand older' },
        ],
      },
    };

    const { status, body } = await candidates(organizationId);
    expect(status).toBe(200);
    expect(body as CandidateResponse).toEqual({
      windows: [
        { provider: 'adspower', profileId: 'w-1', name: 'Brand (Ads)' },
        { provider: 'bitbrowser', profileId: 'w-1', name: 'Brand newest' },
      ],
      unavailable: false,
    });
  });

  it('filters local-chrome unless browser test targets are enabled', async () => {
    const { organizationId } = await createMerchant('Dev Co', 'enabled');
    gateway = {
      status: 200,
      body: {
        count: 2,
        windows: [
          { provider: 'bitbrowser', profileId: 'w-1', name: 'Brand' },
          {
            provider: 'local-chrome',
            profileId: 'dev-alias',
            name: 'Dev alias',
          },
        ],
      },
    };

    const hidden = await candidates(organizationId);
    expect(hidden.status).toBe(200);
    expect((hidden.body as CandidateResponse).windows).toEqual([
      { provider: 'bitbrowser', profileId: 'w-1', name: 'Brand' },
    ]);

    vi.stubEnv('BROWSER_PUBLISHING_DEV_TEST_TARGETS', 'true');
    const shown = await candidates(organizationId);
    expect((shown.body as CandidateResponse).windows).toEqual([
      { provider: 'bitbrowser', profileId: 'w-1', name: 'Brand' },
      { provider: 'local-chrome', profileId: 'dev-alias', name: 'Dev alias' },
    ]);
  });

  it('returns an empty list when the Gateway has no online windows', async () => {
    const { organizationId } = await createMerchant('Empty Co', 'enabled');
    const { status, body } = await candidates(organizationId);
    expect(status).toBe(200);
    expect(body as CandidateResponse).toEqual({
      windows: [],
      unavailable: false,
    });
  });

  it('maps an unconfigured, failing or timed-out Gateway to one stable503', async () => {
    const { organizationId } = await createMerchant('Broken Co', 'enabled');

    for (const arrange of [
      () => vi.stubEnv('SAU_GATEWAY_URL', ''),
      () => {
        gateway = { status: 500, body: { detail: 'boom' } };
      },
      () => {
        gateway = { status: 200, throws: true };
      },
      () => {
        gateway = { status: 200, rawBody: '{truncated' };
      },
      () => {
        gateway = { status: 200, body: { windows: 'not-an-array' } };
      },
      () => {
        gateway = { status: 200, body: {} };
      },
    ]) {
      vi.stubEnv('SAU_GATEWAY_URL', 'http://gateway.test');
      gateway = { status: 200, body: { count: 0, windows: [] } };
      arrange();
      const { status, body } = await candidates(organizationId);
      expect(status).toBe(503);
      expect(body).toEqual({ error: 'gateway_unavailable' });
    }
    vi.stubEnv('SAU_GATEWAY_URL', 'http://gateway.test');
    gateway = { status: 200, body: { count: 0, windows: [] } };
  });

  it('requires a super admin and a merchant workspace', async () => {
    const { organizationId, memberId } = await createMerchant(
      'Guarded Co',
      'enabled'
    );

    const asOperator = await candidates(organizationId);
    expect(asOperator.status).toBe(200);

    const asMember = await request(
      'GET',
      '/admin/merchants/' + organizationId + '/candidates',
      undefined,
      memberId
    );
    expect(asMember.status).toBe(403);

    const plainOrg = randomUUID();
    createdOrgs.push(plainOrg);
    await db.organization.create({
      data: { id: plainOrg, apiKey: plainOrg, name: 'Plain workspace' },
    });
    const notMerchant = await candidates(plainOrg);
    expect(notMerchant.status).toBe(404);
  });

  // The picker only exists behind the enable button: candidates are refused
  // with the same code the save path uses while the merchant is not enabled,
  // so the button and the API agree.
  it('refuses the candidate list until the merchant is enabled', async () => {
    const disabled = await createMerchant('Disabled Co', 'disabled');
    const refused = await candidates(disabled.organizationId);
    expect(refused.status).toBe(403);
    expect((refused.body as any).message).toContain(
      'Browser publishing is disabled for this organization'
    );

    const unconfigured = await createMerchant(
      'Unconfigured Co',
      'unconfigured'
    );
    const alsoRefused = await candidates(unconfigured.organizationId);
    expect(alsoRefused.status).toBe(403);

    const enabled = await createMerchant('Candidate Ready Co', 'enabled');
    const allowed = await candidates(enabled.organizationId);
    expect(allowed.status).toBe(200);
    expect((allowed.body as CandidateResponse).unavailable).toBe(false);
  });

  it('blocks a new binding until the merchant is enabled with the separate button', async () => {
    const { organizationId, merchantId } = await createMerchant(
      'Pending Co',
      'unconfigured'
    );

    const refused = await request(
      'PUT',
      '/admin/merchants/' + organizationId + '/bindings',
      {
        bindings: [
          {
            provider: 'bitbrowser',
            profileId: 'w-1',
            name: 'Brand',
            platforms: ['tiktok', 'xiaohongshu'],
          },
        ],
        removedBindingIds: [],
      }
    );
    expect(refused.status).toBe(403);

    const enabled = await request(
      'PUT',
      '/admin/browser-publishing/' + organizationId,
      { merchantId, enabled: true }
    );
    expect(enabled.status).toBe(200);

    const accepted = await request(
      'PUT',
      '/admin/merchants/' + organizationId + '/bindings',
      {
        bindings: [
          {
            provider: 'bitbrowser',
            profileId: 'w-1',
            name: 'Brand',
            platforms: ['tiktok', 'xiaohongshu'],
          },
        ],
        removedBindingIds: [],
      }
    );
    expect(accepted.status).toBe(200);
    expect((accepted.body as any).bindings[0].platforms.sort()).toEqual([
      'tiktok',
      'xiaohongshu',
    ]);
  });
});
