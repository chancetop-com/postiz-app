import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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

describe.skipIf(!url)('admin merchant catalog API', () => {
  const unconfiguredOrg = randomUUID();
  const configuredOrg = randomUUID();
  const localOrg = randomUUID();
  const noMerchantOrg = randomUUID();
  // A generic OAuth login shares the GENERIC provider name with the SSO
  // merchant account, so the provider name alone would leak it into the
  // catalog. Its ordinary email is what keeps it out of the merchant member
  // predicate.
  const oauthOrg = randomUUID();
  // A configured workspace carrying a second SSO account, and an unconfigured
  // workspace with two of them: the merchant id must not come from row order.
  const configuredTwinOrg = randomUUID();
  const unconfiguredTwinOrg = randomUUID();
  const ordinaryInvitedOrg = randomUUID();
  const ambiguousOrg = randomUUID();
  const twinMerchant = randomUUID();
  const invitedMerchant = randomUUID();
  const unconfiguredTwinOwner = randomUUID();
  const unconfiguredTwinInvited = randomUUID();
  const ordinaryInvitedMerchant = randomUUID();
  // The twin workspace owns its own configured merchant, while an invited SSO
  // account of another merchant also belongs to it.
  const ambiguousMerchants = [randomUUID(), randomUUID()].sort();
  const unconfiguredMerchant = randomUUID();
  const configuredMerchant = randomUUID();
  let db: PrismaService;
  let app: INestApplication;
  const actors: Record<string, string> = {
    operator: randomUUID(),
    member: randomUUID(),
    workspaceAdmin: randomUUID(),
  };

  const request = async (
    method: string,
    path: string,
    actor = 'operator',
    body?: unknown
  ) => {
    const response = await fetch((await app.getUrl()) + path, {
      method,
      headers: {
        'content-type': 'application/json',
        auth: Session.signJWT({
          id: actors[actor],
          email: actors[actor] + '@example.test',
          providerName: 'LOCAL',
          activated: true,
        }),
        authorization: localOrg,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', url!);
    vi.stubEnv('JWT_SECRET', 'merchant-catalog-test-only');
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

    const user = (
      providerName: 'LOCAL' | 'GENERIC' | 'GOOGLE',
      providerId?: string,
      extra: Record<string, unknown> = {}
    ) =>
      db.user.create({
        data: {
          id: randomUUID(),
          providerName,
          email: providerId
            ? providerId + '@sso.merchant'
            : randomUUID() + '@example.test',
          providerId,
          timezone: 0,
          ...extra,
        },
      });
    const organization = (id: string, name: string) =>
      db.organization.create({ data: { id, apiKey: id, name } });
    const join = (userId: string, organizationId: string, role = 'USER') =>
      db.userOrganization.create({
        data: { userId, organizationId, role },
      });

    // A crashed previous run can leave these workspaces behind and the catalog
    // would then list two merchants under one fixture name. Remove this suite's
    // own fixture names before seeding, in foreign-key order.
    const stale = (
      await db.organization.findMany({
        where: {
          name: {
            in: [
              'Alpha Merchant',
              'Beta Merchant',
              'Zeta Local',
              'Yonder Google',
              'Oauth Generic',
              'Twin Merchant',
              'Unconfigured Twin Merchant',
              'Ordinary Invited Workspace',
              'Ambiguous Merchant',
            ],
          },
        },
        select: { id: true },
      })
    ).map((organizationRow) => organizationRow.id);
    if (stale.length) {
      const staleTenants = { in: stale };
      const staleMembers = await db.userOrganization.findMany({
        where: { organizationId: staleTenants },
        select: { userId: true },
      });
      await db.notifications.deleteMany({
        where: { organizationId: staleTenants },
      });
      await db.integration.deleteMany({
        where: { organizationId: staleTenants },
      });
      await db.browserProfileBinding.deleteMany({
        where: { organizationId: staleTenants },
      });
      await db.browserPublishingMerchant.deleteMany({
        where: { organizationId: staleTenants },
      });
      await db.userOrganization.deleteMany({
        where: { organizationId: staleTenants },
      });
      await db.organization.deleteMany({ where: { id: staleTenants } });
      await db.user.deleteMany({
        where: { id: { in: staleMembers.map((row) => row.userId) } },
      });
    }

    // A merchant workspace without any browser publishing configuration.
    const alphaUser = await user('GENERIC', unconfiguredMerchant);
    await organization(unconfiguredOrg, 'Alpha Merchant');
    await join(alphaUser.id, unconfiguredOrg, 'SUPERADMIN');

    // A merchant workspace whose browser publishing was turned off.
    const betaUser = await user('GENERIC', configuredMerchant);
    await organization(configuredOrg, 'Beta Merchant');
    await join(betaUser.id, configuredOrg, 'SUPERADMIN');
    await db.browserPublishingMerchant.create({
      data: {
        organizationId: configuredOrg,
        merchantId: configuredMerchant,
        enabled: false,
      },
    });

    // An ordinary email account workspace, and one with a Google user only.
    for (const [id, name, providerName] of [
      [localOrg, 'Zeta Local', 'LOCAL'],
      [noMerchantOrg, 'Yonder Google', 'GOOGLE'],
    ] as const) {
      const member = await user(providerName);
      await organization(id, name);
      await join(member.id, id);
    }

    // A generic OAuth login: the provider name is GENERIC, exactly like the SSO
    // merchant account, but the login is an ordinary OAuth login, so this
    // workspace is not a merchant.
    const oauthUser = await user('GENERIC', randomUUID(), {
      email: 'oauth-' + randomUUID() + '@example.test',
    });
    await organization(oauthOrg, 'Oauth Generic');
    await join(oauthUser.id, oauthOrg, 'SUPERADMIN');

    // A configured workspace that also carries an invited SSO account whose
    // user id sorts before the configured one. The configuration still owns the
    // merchant id.
    const twinInvited = await user('GENERIC', invitedMerchant, {
      id: 'mppm-aaa-' + randomUUID(),
    });
    const twinOwner = await user('GENERIC', twinMerchant, {
      id: 'mppm-zzz-' + randomUUID(),
    });
    await organization(configuredTwinOrg, 'Twin Merchant');
    await join(twinOwner.id, configuredTwinOrg, 'SUPERADMIN');
    await join(twinInvited.id, configuredTwinOrg);
    await db.browserPublishingMerchant.create({
      data: {
        organizationId: configuredTwinOrg,
        merchantId: twinMerchant,
        enabled: true,
      },
    });

    // An unconfigured workspace with its SSO owner (SUPERADMIN) sorting after
    // an invited SSO member (USER): only the SUPERADMIN owner counts.
    const twinUnconfiguredInvited = await user('GENERIC', unconfiguredTwinInvited, {
      id: 'mppm-aaa-' + randomUUID(),
    });
    const twinUnconfiguredOwner = await user('GENERIC', unconfiguredTwinOwner, {
      id: 'mppm-zzz-' + randomUUID(),
    });
    await organization(unconfiguredTwinOrg, 'Unconfigured Twin Merchant');
    await join(twinUnconfiguredOwner.id, unconfiguredTwinOrg, 'SUPERADMIN');
    await join(twinUnconfiguredInvited.id, unconfiguredTwinOrg, 'USER');

    // An ordinary LOCAL owner workspace with an invited SSO merchant member:
    // not a merchant workspace.
    const ordinaryOwner = await user('LOCAL');
    const ordinaryInvited = await user('GENERIC', ordinaryInvitedMerchant);
    await organization(ordinaryInvitedOrg, 'Ordinary Invited Workspace');
    await join(ordinaryOwner.id, ordinaryInvitedOrg, 'SUPERADMIN');
    await join(ordinaryInvited.id, ordinaryInvitedOrg, 'USER');

    // An unconfigured workspace with two SSO merchant SUPERADMIN accounts:
    // ambiguous ownership must be excluded from list and rejected with 409.
    for (const [suffix, merchant] of [
      ['bbb', ambiguousMerchants[1]],
      ['aaa', ambiguousMerchants[0]],
    ] as const) {
      const member = await user('GENERIC', merchant, {
        id: 'mppm-amb-' + suffix + '-' + randomUUID(),
      });
      if (suffix === 'bbb')
        await organization(ambiguousOrg, 'Ambiguous Merchant');
      await join(member.id, ambiguousOrg, 'SUPERADMIN');
    }

    const operator = await user('LOCAL', undefined, { isSuperAdmin: true });
    actors.operator = operator.id;
    await join(operator.id, unconfiguredOrg, 'SUPERADMIN');
    for (const [actor, role] of [
      ['member', 'USER'],
      ['workspaceAdmin', 'SUPERADMIN'],
    ] as const) {
      const member = await user('LOCAL');
      actors[actor] = member.id;
      await join(member.id, unconfiguredOrg, role);
    }

    app = nestModule.createNestApplication({ logger: false });
    app.use(cookieParser());
    const auth = nestModule.get(AuthMiddleware);
    app.use((req: any, res: any, next: any) =>
      auth.use(req, res, next).catch(next)
    );
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    if (db) {
      const tenants = {
        in: [
          unconfiguredOrg,
          configuredOrg,
          localOrg,
          noMerchantOrg,
          oauthOrg,
          configuredTwinOrg,
          unconfiguredTwinOrg,
          ordinaryInvitedOrg,
          ambiguousOrg,
        ],
      };
      const members = await db.userOrganization.findMany({
        where: { organizationId: tenants },
        select: { userId: true },
      });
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
      await db.user.deleteMany({
        where: {
          id: {
            in: [
              ...members.map((member) => member.userId),
              ...Object.values(actors),
            ],
          },
        },
      });
    }
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('lists merchant workspaces without a configuration and keeps ordinary accounts out', async () => {
    const { status, body } = await request('GET', '/admin/merchants');
    expect(status).toBe(200);
    const byName = Object.fromEntries(
      body.merchants.map((merchant: any) => [merchant.name, merchant])
    );
    expect(byName['Alpha Merchant']).toEqual({
      organizationId: unconfiguredOrg,
      merchantId: unconfiguredMerchant,
      name: 'Alpha Merchant',
      configured: false,
      enabled: null,
      bindingCount: 0,
    });
    expect(byName['Beta Merchant']).toMatchObject({
      organizationId: configuredOrg,
      merchantId: configuredMerchant,
      configured: true,
      enabled: false,
    });
    expect(byName['Zeta Local']).toBeUndefined();
    expect(byName['Yonder Google']).toBeUndefined();
    expect(body.merchants.map((merchant: any) => merchant.name)).toEqual(
      [...body.merchants.map((merchant: any) => merchant.name)].sort()
    );
  });

  it('shows active bindings and the platforms of their live channels only', async () => {
    await db.browserPublishingMerchant.update({
      where: { organizationId: configuredOrg },
      data: { enabled: true },
    });
    const live = await db.browserProfileBinding.create({
      data: {
        organizationId: configuredOrg,
        provider: 'bitbrowser',
        profileId: 'window-live',
        name: 'Storefront',
        active: true,
      },
    });
    const retired = await db.browserProfileBinding.create({
      data: {
        organizationId: configuredOrg,
        provider: 'adspower',
        profileId: 'window-retired',
        name: 'Retired window',
        active: false,
      },
    });
    const channel = (identifier: string) =>
      db.integration.create({
        data: {
          organizationId: configuredOrg,
          internalId: randomUUID(),
          name: 'Channel',
          providerIdentifier: identifier,
          type: 'social',
          token: '',
          browserBindingId: live.id,
        },
      });
    await channel('browser-tiktok');
    await channel('browser-instagram');
    await channel('x');
    await db.integration.create({
      data: {
        organizationId: configuredOrg,
        internalId: randomUUID(),
        name: 'Retired channel',
        providerIdentifier: 'browser-xiaohongshu',
        type: 'social',
        token: '',
        browserBindingId: live.id,
        deletedAt: new Date(),
      },
    });

    const { status, body } = await request(
      'GET',
      '/admin/merchants/' + configuredOrg
    );
    expect(status).toBe(200);
    expect(body).toEqual({
      organizationId: configuredOrg,
      merchantId: configuredMerchant,
      name: 'Beta Merchant',
      configured: true,
      enabled: true,
      version: expect.any(String),
      bindings: [
        {
          id: live.id,
          provider: 'bitbrowser',
          profileId: 'window-live',
          name: 'Storefront',
          active: true,
          platforms: ['instagram', 'tiktok'],
          channels: [
            {
              id: expect.any(String),
              name: 'Channel',
              providerIdentifier: 'browser-instagram',
              disabled: false,
            },
            {
              id: expect.any(String),
              name: 'Channel',
              providerIdentifier: 'browser-tiktok',
              disabled: false,
            },
            {
              id: expect.any(String),
              name: 'Channel',
              providerIdentifier: 'x',
              disabled: false,
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain(retired.id);

    expect(
      (await request('GET', '/admin/merchants/' + randomUUID())).status
    ).toBe(404);
    expect((await request('GET', '/admin/merchants/' + localOrg)).status).toBe(
      404
    );

    const catalog = await request('GET', '/admin/merchants');
    expect(
      catalog.body.merchants.find(
        (merchant: any) => merchant.organizationId === configuredOrg
      )
    ).toMatchObject({ enabled: true, bindingCount: 1 });
  });

  it('rejects ordinary members and workspace admins on management endpoints', async () => {
    for (const actor of ['member', 'workspaceAdmin']) {
      expect((await request('GET', '/admin/merchants', actor)).status).toBe(
        403
      );
      expect(
        (await request('GET', '/admin/merchants/' + unconfiguredOrg, actor))
          .status
      ).toBe(403);
      expect(
        (
          await request(
            'PUT',
            '/admin/browser-publishing/' + unconfiguredOrg,
            actor,
            { merchantId: unconfiguredMerchant, enabled: true }
          )
        ).status
      ).toBe(403);
    }
  });
  // A generic OAuth login shares the GENERIC provider name with the SSO
  // merchant account, so the provider name alone would leak it into the
  // catalog. Its ordinary email is what keeps it out.
  it('keeps generic OAuth logins out of the merchant catalog', async () => {
    const { status, body } = await request('GET', '/admin/merchants');
    expect(status).toBe(200);
    expect(
      body.merchants.find(
        (merchant: any) => merchant.organizationId === oauthOrg
      )
    ).toBeUndefined();
    expect((await request('GET', '/admin/merchants/' + oauthOrg)).status).toBe(
      404
    );
  });

  it('takes the merchant id from the configuration instead of a member', async () => {
    // The configured merchant id wins even though an invited SSO account of
    // this workspace has the lower user id.
    const configuredDetail = await request(
      'GET',
      '/admin/merchants/' + configuredTwinOrg
    );
    expect(configuredDetail.status).toBe(200);
    expect(configuredDetail.body.merchantId).toBe(twinMerchant);
    const configuredList = await request('GET', '/admin/merchants');
    expect(
      configuredList.body.merchants.find(
        (merchant: any) => merchant.organizationId === configuredTwinOrg
      ).merchantId
    ).toBe(twinMerchant);

    // Without a configuration, the SUPERADMIN SSO owner resolves even when an
    // invited SSO USER has a lower user id, and enabling for the invited
    // merchant is refused while the real owner succeeds.
    const unconfiguredTwinDetail = await request(
      'GET',
      '/admin/merchants/' + unconfiguredTwinOrg
    );
    expect(unconfiguredTwinDetail.status).toBe(200);
    expect(unconfiguredTwinDetail.body.merchantId).toBe(unconfiguredTwinOwner);
    expect(
      configuredList.body.merchants.find(
        (merchant: any) => merchant.organizationId === unconfiguredTwinOrg
      ).merchantId
    ).toBe(unconfiguredTwinOwner);
    expect(
      (
        await request(
          'PUT',
          '/admin/browser-publishing/' + unconfiguredTwinOrg,
          'operator',
          { merchantId: unconfiguredTwinInvited, enabled: true }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await request(
          'PUT',
          '/admin/browser-publishing/' + unconfiguredTwinOrg,
          'operator',
          { merchantId: unconfiguredTwinOwner, enabled: true }
        )
      ).status
    ).toBe(200);

    // An ordinary LOCAL owner workspace with an invited SSO member stays out
    // of the catalog and cannot be configured for the invited merchant.
    expect(
      configuredList.body.merchants.find(
        (merchant: any) => merchant.organizationId === ordinaryInvitedOrg
      )
    ).toBeUndefined();
    expect(
      (await request('GET', '/admin/merchants/' + ordinaryInvitedOrg)).status
    ).toBe(404);
    expect(
      (
        await request(
          'PUT',
          '/admin/browser-publishing/' + ordinaryInvitedOrg,
          'operator',
          { merchantId: ordinaryInvitedMerchant, enabled: true }
        )
      ).status
    ).toBe(404);

    // Multiple SSO SUPERADMINs in an unconfigured workspace make ownership
    // ambiguous: exclude from list and fail closed with 409 everywhere.
    expect(
      configuredList.body.merchants.find(
        (merchant: any) => merchant.organizationId === ambiguousOrg
      )
    ).toBeUndefined();
    expect(
      (await request('GET', '/admin/merchants/' + ambiguousOrg)).status
    ).toBe(409);
    expect(
      (
        await request(
          'GET',
          '/admin/merchants/' + ambiguousOrg + '/candidates'
        )
      ).status
    ).toBe(409);
    expect(
      (
        await request(
          'PUT',
          '/admin/browser-publishing/' + ambiguousOrg,
          'operator',
          { merchantId: ambiguousMerchants[0], enabled: true }
        )
      ).status
    ).toBe(409);
  });
});
