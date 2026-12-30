import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  Controller,
  Get,
  Global,
  type INestApplication,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaClient, type Organization } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { verify as verifyJwt } from 'jsonwebtoken';
import { TemporalService } from 'nestjs-temporal-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.REDIS_URL = '';
  process.env.STORAGE_PROVIDER = 'local';
  process.env.UPLOAD_DIRECTORY = process.env.TMPDIR || '/tmp';
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'ticket-06-oauth-org-permissions-secret';
  process.env.FRONTEND_URL = 'http://127.0.0.1:4200';
  process.env.NEXT_PUBLIC_BACKEND_URL = 'http://127.0.0.1:3000';
  process.env.CHATBASE_TOKEN = 'ticket-06-chatbase-secret';
  process.env.NOT_SECURED = 'true';
  process.env.BROWSER_PUBLISHING_DISCOVERY = 'true';
});

import { ApprovedAppsController } from '@gitroom/backend/api/routes/approved-apps.controller';
import { AutopostController } from '@gitroom/backend/api/routes/autopost.controller';
import { BillingController } from '@gitroom/backend/api/routes/billing.controller';
import { OAuthAppController } from '@gitroom/backend/api/routes/oauth-app.controller';
import {
  OAuthAuthorizedController,
  OAuthController,
} from '@gitroom/backend/api/routes/oauth.controller';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { SettingsController } from '@gitroom/backend/api/routes/settings.controller';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { SubscriptionExceptionFilter } from '@gitroom/backend/services/auth/permissions/subscription.exception';
import { PublicAuthMiddleware } from '@gitroom/backend/services/auth/public.auth.middleware';
import { SuperAdminGuard } from '@gitroom/backend/services/auth/super.admin.guard';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { DatabaseModule } from '@gitroom/nestjs-libraries/database/prisma/database.module';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { HttpExceptionFilter } from '@gitroom/nestjs-libraries/services/exception.filter';
import { PaymentProviderManager } from '@gitroom/nestjs-libraries/services/payment/payment.provider.manager';
import { GetOAuthActorFromRequest } from '@gitroom/nestjs-libraries/user/oauth.actor.from.request';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';

@Controller('/public/v1/test-probe')
class PublicProbeController {
  @Get('/context')
  context(
    @GetOrgFromRequest() org: Organization & { users: Array<{ role: string }> },
    @GetOAuthActorFromRequest() actor: unknown
  ) {
    return {
      orgId: org.id,
      role: org.users[0].role,
      actor: actor ?? null,
    };
  }

  @Get('/admin-policy')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  adminPolicy() {
    return { ok: true };
  }
}

const dbUrl = process.env.DATABASE_URL;

describe.skipIf(!dbUrl)(
  'Ticket 06: OAuth and organization permission gates (HTTP + Postgres)',
  () => {
    const schema = 'ticket06_test_' + randomUUID().replaceAll('-', '');
    let admin: PrismaClient;
    let db: PrismaClient;
    let schemaCreated = false;
    let app: INestApplication;
    let baseUrl = '';

    const signSession = (user: {
      id: string;
      email: string;
      providerName?: 'LOCAL' | 'GENERIC';
    }) =>
      AuthChecker.signJWT(
        {
          id: user.id,
          email: user.email,
          providerName: user.providerName || 'LOCAL',
          activated: true,
        },
        { expiresIn: '365d' }
      );

    const request = async (
      method: string,
      path: string,
      options: {
        auth?: string;
        showorg?: string;
        headers?: Record<string, string>;
        body?: unknown;
      } = {}
    ) => {
      const headers: Record<string, string> = {
        ...(options.body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
        ...(options.auth ? { auth: options.auth } : {}),
        ...(options.showorg ? { showorg: options.showorg } : {}),
        ...(options.headers || {}),
      };
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        ...(options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {}),
      });
      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      return { status: res.status, body: json, headers: res.headers };
    };

    const syncProviderMock = vi.fn(async () => ({ synced: true }));

    beforeAll(async () => {
      const parsed = new URL(dbUrl!);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
        throw new Error('Ticket 06 DB tests require a loopback database');
      }

      admin = new PrismaClient({ datasourceUrl: dbUrl });
      await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      schemaCreated = true;

      const schemaUrl = new URL(dbUrl!);
      schemaUrl.searchParams.set('schema', schema);
      execFileSync(
        'pnpm',
        [
          'exec',
          'prisma',
          'db',
          'push',
          '--skip-generate',
          '--schema',
          'libraries/nestjs-libraries/src/database/prisma/schema.prisma',
        ],
        {
          env: { ...process.env, DATABASE_URL: schemaUrl.toString() },
          stdio: 'pipe',
        }
      );

      process.env.DATABASE_URL = schemaUrl.toString();
      db = new PrismaClient({ datasourceUrl: schemaUrl.toString() });

      const dashboardControllers = [
        UsersController,
        SettingsController,
        OAuthAppController,
        ApprovedAppsController,
        OAuthAuthorizedController,
        BillingController,
        AutopostController,
        PostsController,
      ];
      const publicApiControllers = [
        PublicIntegrationsController,
        PublicProbeController,
      ];

      @Global()
      @Module({
        providers: [
          {
            provide: TemporalService,
            useValue: {
              client: {
                getRawClient: () => undefined,
                getWorkflowHandle: () => undefined,
              },
              terminateWorkflow: async () => undefined,
            },
          },
        ],
        exports: [TemporalService],
      })
      class StubTemporalModule {}

      @Module({
        imports: [
          StubTemporalModule,
          DatabaseModule,
          ThrottlerModule.forRoot([{ ttl: 3600000, limit: 1000 }]),
        ],
        controllers: [
          OAuthController,
          PublicController,
          ...dashboardControllers,
          ...publicApiControllers,
        ],
        providers: [
          AuthService,
          AuthMiddleware,
          PublicAuthMiddleware,
          PermissionsService,
          PoliciesGuard,
          SuperAdminGuard,
          { provide: APP_GUARD, useClass: PoliciesGuard },
        ],
      })
      class Ticket06TestModule implements NestModule {
        configure(consumer: MiddlewareConsumer) {
          consumer.apply(AuthMiddleware).forRoutes(...dashboardControllers);
          consumer
            .apply(PublicAuthMiddleware)
            .forRoutes(...publicApiControllers);
        }
      }

      const moduleRef = await Test.createTestingModule({
        imports: [Ticket06TestModule],
      })
        .useMocker(() => ({}))
        .overrideProvider(EmailService)
        .useValue({
          sendEmail: vi.fn(),
          hasProvider: () => false,
        })
        .overrideProvider(PaymentProviderManager)
        .useValue({
          getDefaultProvider: () => ({
            name: 'stripe',
            provider: {
              platform: 'web',
              syncSubscription: syncProviderMock,
            },
          }),
          getProvider: () => ({
            platform: 'web',
            syncSubscription: syncProviderMock,
          }),
        })
        .compile();

      app = moduleRef.createNestApplication({ logger: ['error'] });
      app.useGlobalPipes(new ValidationPipe({ transform: true }));
      app.use(cookieParser());
      app.useGlobalFilters(
        new SubscriptionExceptionFilter(),
        new HttpExceptionFilter()
      );
      await app.listen(0, '127.0.0.1');
      baseUrl = await app.getUrl();
    }, 60000);

    afterAll(async () => {
      await app?.close();
      await db?.$disconnect();
      if (schemaCreated && admin) {
        await admin.$executeRawUnsafe(
          `DROP SCHEMA IF EXISTS "${schema}" CASCADE`
        );
      }
      await admin?.$disconnect();
    });

    it('S-V1/S-V2: revokes OAuth authorizations on member removal and re-add, enforces active membership with real role, preserves API-key SUPERADMIN & x-postiz-org override, and restores oauthActor select fields', async () => {
      const orgId = randomUUID();
      const targetOrgId = randomUUID();
      const memberPersonalOrgId = randomUUID();
      const superAdminOrgId = randomUUID();
      const ownerId = randomUUID();
      const memberId = randomUUID();
      const ssoMerchantId = randomUUID();
      const platformSuperId = randomUUID();
      const clientId = 'pca_' + randomUUID().replaceAll('-', '');

      const orgApiKey = 'org_api_' + randomUUID();
      const superOrgApiKey = 'super_api_' + randomUUID();

      await db.organization.createMany({
        data: [
          { id: orgId, name: 'Primary Workspace', apiKey: orgApiKey },
          { id: targetOrgId, name: 'Override Target', apiKey: 'target_' + randomUUID() },
          { id: memberPersonalOrgId, name: 'Member Personal Org', apiKey: 'member_' + randomUUID() },
          { id: superAdminOrgId, name: 'Platform Super Org', apiKey: superOrgApiKey },
        ],
      });

      await db.user.createMany({
        data: [
          {
            id: ownerId,
            email: `owner-${ownerId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: memberId,
            email: `member-${memberId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: ssoMerchantId,
            email: `merchant-${ssoMerchantId}@sso.merchant`,
            providerName: 'GENERIC',
            providerId: `merch-${ssoMerchantId}`,
            activated: true,
            timezone: 0,
          },
          {
            id: platformSuperId,
            email: `super-${platformSuperId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            isSuperAdmin: true,
            timezone: 0,
          },
        ],
      });

      await db.userOrganization.createMany({
        data: [
          { userId: ownerId, organizationId: orgId, role: 'SUPERADMIN' },
          { userId: memberId, organizationId: orgId, role: 'USER' },
          { userId: memberId, organizationId: memberPersonalOrgId, role: 'SUPERADMIN' },
          { userId: ssoMerchantId, organizationId: orgId, role: 'SUPERADMIN' },
          {
            userId: platformSuperId,
            organizationId: superAdminOrgId,
            role: 'SUPERADMIN',
          },
        ],
      });

      const oauthApp = await db.oAuthApp.create({
        data: {
          organizationId: orgId,
          name: 'Workspace App',
          redirectUrl: 'https://client.example.test/cb',
          clientId,
          clientSecret: AuthChecker.fixedEncryption('pcs_secret_' + randomUUID()),
        },
      });

      const ownerAuth = AuthChecker.signJWT({
        id: ownerId,
        email: `owner-${ownerId}@example.test`,
        providerName: 'LOCAL',
        activated: true,
      });
      const memberAuth = signSession({
        id: memberId,
        email: `member-${memberId}@example.test`,
      });
      const ssoAuth = signSession({
        id: ssoMerchantId,
        email: `merchant-${ssoMerchantId}@sso.merchant`,
        providerName: 'GENERIC',
      });
      const superAuth = signSession({
        id: platformSuperId,
        email: `super-${platformSuperId}@example.test`,
      });

      // The iframe's browser session and allowed parent never substitute
      // for a public API key or an authorized OAuth bearer token.
      const sessionOnly = await request('GET', '/public/v1/me', {
        auth: ssoAuth,
        showorg: orgId,
        headers: { origin: 'https://am.connexup-uat.net' },
      });
      expect(sessionOnly.status).toBe(401);

      const approveAndExchange = async (sessionToken: string) => {
        const approveRes = await request('POST', '/oauth/authorize', {
          auth: sessionToken,
          showorg: orgId,
          body: {
            client_id: clientId,
            action: 'approve',
            organization_id: orgId,
          },
        });
        expect(approveRes.status).toBe(201);
        const code = new URL(approveRes.body.redirect).searchParams.get('code');
        expect(code).toBeTruthy();

        const tokenRes = await request('POST', '/oauth/token', {
          body: {
            grant_type: 'authorization_code',
            code,
            client_id: clientId,
            client_secret: undefined,
          },
          headers: {
            authorization:
              'Basic ' +
              Buffer.from(
                `${clientId}:${AuthChecker.fixedDecryption(oauthApp.clientSecret!)}`
              ).toString('base64'),
          },
        });
        expect(tokenRes.status).toBe(200);
        return tokenRes.body.access_token as string;
      };

      // 1. Active USER member OAuth token executes with real USER role (not SUPERADMIN) and is rejected on ADMIN policy
      const memberPosToken = await approveAndExchange(memberAuth);
      const memberContext = await request('GET', '/public/v1/test-probe/context', {
        headers: { authorization: memberPosToken },
      });
      expect(memberContext.status).toBe(200);
      expect(memberContext.body).toEqual({
        orgId,
        role: 'USER',
        actor: {
          providerName: 'LOCAL',
          providerId: null,
          email: `member-${memberId}@example.test`,
        },
      });

      const memberAdminPolicy = await request(
        'GET',
        '/public/v1/test-probe/admin-policy',
        { headers: { authorization: memberPosToken } }
      );
      expect(memberAdminPolicy.status).toBe(402);

      // Role changes take effect on the next request with the same token.
      for (const [role, status] of [['ADMIN', 200], ['USER', 402]] as const) {
        await db.userOrganization.updateMany({
          where: { organizationId: orgId, userId: memberId },
          data: { role },
        });
        const res = await request('GET', '/public/v1/test-probe/admin-policy', {
          headers: { authorization: memberPosToken },
        });
        expect(res.status).toBe(status);
      }

      const memberSuperAdmin = await request('GET', '/public/v1/debug/account', {
        headers: { authorization: memberPosToken },
      });
      expect(memberSuperAdmin.status).toBe(403);

      // 2. SSO merchant OAuth token preserves fork's providerName / providerId / deletedAt select fields for oauthActor
      const ssoPosToken = await approveAndExchange(ssoAuth);
      const ownerPolicy = await request(
        'GET',
        '/public/v1/test-probe/admin-policy',
        { headers: { authorization: ssoPosToken } }
      );
      expect.soft(
        ownerPolicy.status,
        'An active organization SUPERADMIN should pass the ADMIN policy'
      ).toBe(200);
      const ssoContext = await request('GET', '/public/v1/test-probe/context', {
        headers: { authorization: ssoPosToken },
      });
      expect(ssoContext.status).toBe(200);
      expect(ssoContext.body).toEqual({
        orgId,
        role: 'SUPERADMIN',
        actor: {
          providerName: 'GENERIC',
          providerId: `merch-${ssoMerchantId}`,
          email: `merchant-${ssoMerchantId}@sso.merchant`,
        },
      });

      // 3. Remove member -> old OAuth token is rejected immediately (401)
      const removeRes = await request('DELETE', `/settings/team/${memberId}`, {
        auth: ownerAuth,
        showorg: orgId,
      });
      expect(removeRes.status).toBe(200);

      const afterRemove = await request('GET', '/public/v1/me', {
        headers: { authorization: memberPosToken },
      });
      expect(afterRemove.status).toBe(401);

      // 4. Re-add member via invite -> old OAuth token stays revoked (401); new authorization passes
      const inviteRes = await request('POST', '/settings/team', {
        auth: ownerAuth,
        showorg: orgId,
        body: {
          email: `member-${memberId}@example.test`,
          role: 'USER',
          sendEmail: false,
        },
      });
      expect(inviteRes.status).toBe(201);
      const orgTokenParam = new URL(inviteRes.body.url).searchParams.get('org');
      const joinRes = await request('POST', '/user/join-org', {
        auth: memberAuth,
        body: { org: orgTokenParam },
      });
      expect(joinRes.status).toBe(200);
      expect(joinRes.body).toEqual({ id: orgId });

      const afterReAdd = await request('GET', '/public/v1/me', {
        headers: { authorization: memberPosToken },
      });
      expect(afterReAdd.status).toBe(401);

      const reAuthPosToken = await approveAndExchange(memberAuth);
      const reAuthMe = await request('GET', '/public/v1/me', {
        headers: { authorization: reAuthPosToken },
      });
      expect(reAuthMe.status).toBe(200);
      expect(reAuthMe.body.organization.id).toBe(orgId);

      // Also verify admin-add path (POST /settings/team/add) revokes prior OAuth tokens on re-add
      const removeAgain = await request('DELETE', `/settings/team/${memberId}`, {
        auth: ownerAuth,
        showorg: orgId,
      });
      expect(removeAgain.status).toBe(200);
      const ownerMembership = await db.userOrganization.findUniqueOrThrow({
        where: {
          userId_organizationId: { userId: ownerId, organizationId: orgId },
        },
      });
      const adminReAdd = await request('POST', '/settings/team/add', {
        auth: superAuth,
        headers: { impersonate: ownerMembership.id },
        body: { email: `member-${memberId}@example.test`, role: 'ADMIN' },
      });
      expect(adminReAdd.status).toBe(201);
      const afterAdminReAdd = await request('GET', '/public/v1/me', {
        headers: { authorization: reAuthPosToken },
      });
      expect(afterAdminReAdd.status).toBe(401);

      // 5. API key keeps synthetic SUPERADMIN & super-admin x-postiz-org override untouched
      const apiKeyPolicy = await request('GET', '/public/v1/test-probe/admin-policy', {
        headers: { authorization: orgApiKey },
      });
      expect(apiKeyPolicy.status).toBe(200);
      const apiKeyCtx = await request('GET', '/public/v1/test-probe/context', {
        headers: { authorization: orgApiKey },
      });
      expect(apiKeyCtx.status).toBe(200);
      expect(apiKeyCtx.body).toEqual({
        orgId,
        role: 'SUPERADMIN',
        actor: null,
      });

      const overrideCtx = await request('GET', '/public/v1/test-probe/context', {
        headers: {
          authorization: superOrgApiKey,
          'x-postiz-org': targetOrgId,
        },
      });
      expect(overrideCtx.status).toBe(200);
      expect(overrideCtx.body).toEqual({
        orgId: targetOrgId,
        role: 'SUPERADMIN',
        actor: null,
      });

      // 6. Disabled membership, deleted user, and deleted org invalidate existing pos_ tokens immediately
      const disabledMemberId = randomUUID();
      const deletedUserId = randomUUID();
      const deletedOrgId = randomUUID();
      await db.organization.create({
        data: { id: deletedOrgId, name: 'Deleted Org', deletedAt: new Date() },
      });
      await db.user.createMany({
        data: [
          {
            id: disabledMemberId,
            email: `disabled-${disabledMemberId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: deletedUserId,
            email: `deleted-${deletedUserId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            deletedAt: new Date(),
            timezone: 0,
          },
        ],
      });
      await db.userOrganization.createMany({
        data: [
          {
            userId: disabledMemberId,
            organizationId: orgId,
            role: 'ADMIN',
            disabled: true,
          },
          {
            userId: deletedUserId,
            organizationId: orgId,
            role: 'ADMIN',
            disabled: false,
          },
          {
            userId: ownerId,
            organizationId: deletedOrgId,
            role: 'SUPERADMIN',
            disabled: false,
          },
        ],
      });

      const disabledToken = 'pos_disabled_' + randomUUID();
      const deletedUserToken = 'pos_deluser_' + randomUUID();
      const deletedOrgToken = 'pos_delorg_' + randomUUID();
      await db.oAuthAuthorization.createMany({
        data: [
          {
            oauthAppId: oauthApp.id,
            userId: disabledMemberId,
            organizationId: orgId,
            accessToken: AuthChecker.fixedEncryption(disabledToken),
          },
          {
            oauthAppId: oauthApp.id,
            userId: deletedUserId,
            organizationId: orgId,
            accessToken: AuthChecker.fixedEncryption(deletedUserToken),
          },
          {
            oauthAppId: oauthApp.id,
            userId: ownerId,
            organizationId: deletedOrgId,
            accessToken: AuthChecker.fixedEncryption(deletedOrgToken),
          },
        ],
      });

      for (const badToken of [disabledToken, deletedUserToken, deletedOrgToken]) {
        const res = await request('GET', '/public/v1/me', {
          headers: { authorization: badToken },
        });
        expect(res.status).toBe(401);
      }
    });

    it('S-V3/S-V4/S-V5/S-M2: enforces unified admin definition for Chatbase stripe_accounts, OAuth cus, billing read vs sync, and canSeeApiKey 4-role matrix', async () => {
      const regularOrgId = randomUUID();
      const superOrgId = randomUUID();
      const regularOwnerId = randomUUID();
      const regularAdminId = randomUUID();
      const regularUserId = randomUUID();
      const platformSuperOwnerId = randomUUID();
      const superOrgNonSuperAdminId = randomUUID();
      const superOrgMemberSuperFlagId = randomUUID();
      const superOrgUserId = randomUUID();

      const regularApiKey = 'reg_key_' + randomUUID();
      const superApiKey = 'sup_key_' + randomUUID();
      const regularPaymentId = 'cus_reg_' + randomUUID();
      const superPaymentId = 'cus_sup_' + randomUUID();

      await db.organization.createMany({
        data: [
          {
            id: regularOrgId,
            name: 'Merchant Org',
            apiKey: regularApiKey,
            paymentId: regularPaymentId,
          },
          {
            id: superOrgId,
            name: 'Platform Super Admin Org',
            apiKey: superApiKey,
            paymentId: superPaymentId,
          },
        ],
      });

      await db.subscription.create({
        data: {
          organizationId: regularOrgId,
          subscriptionTier: 'PRO',
          totalChannels: 30,
          period: 'MONTHLY',
          isLifetime: false,
          identifier: 'sub_reg_' + randomUUID(),
          provider: 'stripe',
        },
      });

      await db.user.createMany({
        data: [
          {
            id: regularOwnerId,
            email: `reg-owner-${regularOwnerId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: regularAdminId,
            email: `reg-admin-${regularAdminId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: regularUserId,
            email: `reg-user-${regularUserId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: platformSuperOwnerId,
            email: `plat-super-${platformSuperOwnerId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            isSuperAdmin: true,
            timezone: 0,
          },
          {
            id: superOrgNonSuperAdminId,
            email: `sup-admin-${superOrgNonSuperAdminId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            isSuperAdmin: false,
            timezone: 0,
          },
          {
            id: superOrgMemberSuperFlagId,
            email: `sup-flag-user-${superOrgMemberSuperFlagId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            isSuperAdmin: true,
            timezone: 0,
          },
          {
            id: superOrgUserId,
            email: `sup-user-${superOrgUserId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            isSuperAdmin: false,
            timezone: 0,
          },
        ],
      });

      await db.userOrganization.createMany({
        data: [
          { userId: regularOwnerId, organizationId: regularOrgId, role: 'SUPERADMIN' },
          { userId: regularAdminId, organizationId: regularOrgId, role: 'ADMIN' },
          { userId: regularUserId, organizationId: regularOrgId, role: 'USER' },
          { userId: platformSuperOwnerId, organizationId: superOrgId, role: 'SUPERADMIN' },
          { userId: superOrgNonSuperAdminId, organizationId: superOrgId, role: 'ADMIN' },
          { userId: superOrgMemberSuperFlagId, organizationId: superOrgId, role: 'USER' },
          { userId: superOrgUserId, organizationId: superOrgId, role: 'USER' },
        ],
      });

      const oauthClientId = 'pca_billing_' + randomUUID().replaceAll('-', '');
      const oauthClientSecret = 'pcs_billing_' + randomUUID();
      await db.oAuthApp.create({
        data: {
          organizationId: regularOrgId,
          name: 'Billing Visibility Client',
          redirectUrl: 'https://client.example.test/cb',
          clientId: oauthClientId,
          clientSecret: AuthChecker.fixedEncryption(oauthClientSecret),
        },
      });

      const sessionFor = (id: string) =>
        signSession({ id, email: `${id}@example.test` });

      const regOwnerAuth = sessionFor(regularOwnerId);
      const regAdminAuth = sessionFor(regularAdminId);
      const regUserAuth = sessionFor(regularUserId);
      const platSuperAuth = sessionFor(platformSuperOwnerId);
      const supPlainAdminAuth = sessionFor(superOrgNonSuperAdminId);
      const supFlagUserAuth = sessionFor(superOrgMemberSuperFlagId);
      const supPlainUserAuth = sessionFor(superOrgUserId);

      // S-V3: Chatbase SSO stripe_accounts visibility
      const chatUser = await request('GET', '/user/chatbase-token', {
        auth: regUserAuth,
        showorg: regularOrgId,
      });
      expect(chatUser.status).toBe(200);
      const chatUserClaims = verifyJwt(
        chatUser.body.token,
        process.env.CHATBASE_TOKEN!
      ) as Record<string, unknown>;
      expect(chatUserClaims.stripe_accounts).toBeUndefined();

      for (const [authToken, targetOrg, expectedStripeId] of [
        [regAdminAuth, regularOrgId, regularPaymentId],
        [regOwnerAuth, regularOrgId, regularPaymentId],
        [supFlagUserAuth, superOrgId, superPaymentId],
      ] as const) {
        const res = await request('GET', '/user/chatbase-token', {
          auth: authToken,
          showorg: targetOrg,
        });
        expect(res.status).toBe(200);
        const claims = verifyJwt(
          res.body.token,
          process.env.CHATBASE_TOKEN!
        ) as any;
        expect(claims.stripe_accounts).toEqual([
          { label: expect.any(String), stripe_id: expectedStripeId },
        ]);
      }

      // S-M2: canSeeApiKey 4-role matrix (org without vs with platform superadmin) + rotate non-leakage
      const selfExpectations: Array<[string, string, string]> = [
        [regUserAuth, regularOrgId, ''],
        [regAdminAuth, regularOrgId, regularApiKey],
        [regOwnerAuth, regularOrgId, regularApiKey],
        [supPlainUserAuth, superOrgId, ''],
        [supPlainAdminAuth, superOrgId, ''],
        [supFlagUserAuth, superOrgId, ''],
        [platSuperAuth, superOrgId, superApiKey],
      ];
      for (const [authToken, targetOrg, expectedKey] of selfExpectations) {
        const selfRes = await request('GET', '/user/self', {
          auth: authToken,
          showorg: targetOrg,
        });
        expect(selfRes.status).toBe(200);
        expect(selfRes.body.publicApi).toBe(expectedKey);
      }

      // Platform superadmin with ADMIN role in superOrg (or non-superadmin SUPERADMIN in superOrg) sees key
      await db.userOrganization.update({
        where: {
          userId_organizationId: {
            userId: superOrgMemberSuperFlagId,
            organizationId: superOrgId,
          },
        },
        data: { role: 'ADMIN' },
      });
      const superFlagAdminSelf = await request('GET', '/user/self', {
        auth: supFlagUserAuth,
        showorg: superOrgId,
      });
      expect(superFlagAdminSelf.status).toBe(200);
      expect(superFlagAdminSelf.body.publicApi).toBe(superApiKey);

      const nonSuperOwnerId = randomUUID();
      await db.user.create({
        data: {
          id: nonSuperOwnerId,
          email: `sup-nonsup-owner-${nonSuperOwnerId}@example.test`,
          providerName: 'LOCAL',
          activated: true,
          isSuperAdmin: false,
          timezone: 0,
          organizations: {
            create: { organizationId: superOrgId, role: 'SUPERADMIN' },
          },
        },
      });
      const nonSuperOwnerSelf = await request('GET', '/user/self', {
        auth: sessionFor(nonSuperOwnerId),
        showorg: superOrgId,
      });
      expect(nonSuperOwnerSelf.status).toBe(200);
      expect(nonSuperOwnerSelf.body.publicApi).toBe(superApiKey);

      // Rotate API key: USER rejected, ADMIN allowed and response excludes apiKey
      const rotateUser = await request('POST', '/user/api-key/rotate', {
        auth: regUserAuth,
        showorg: regularOrgId,
      });
      expect(rotateUser.status).toBe(402);

      const rotateAdmin = await request('POST', '/user/api-key/rotate', {
        auth: regAdminAuth,
        showorg: regularOrgId,
      });
      expect(rotateAdmin.status).toBe(201);
      expect(rotateAdmin.body).toEqual({ id: regularOrgId });
      expect(rotateAdmin.body.apiKey).toBeUndefined();

      // S-V4: OAuth token exchange `cus` field gated by unified admin definition
      const approveForOrg = async (authToken: string, targetOrg: string) => {
        const approveRes = await request('POST', '/oauth/authorize', {
          auth: authToken,
          showorg: targetOrg,
          body: {
            client_id: oauthClientId,
            action: 'approve',
            organization_id: targetOrg,
          },
        });
        expect(approveRes.status).toBe(201);
        return new URL(approveRes.body.redirect).searchParams.get('code')!;
      };
      const exchange = (code: string) =>
        request('POST', '/oauth/token', {
          body: {
            grant_type: 'authorization_code',
            code,
            client_id: oauthClientId,
            client_secret: oauthClientSecret,
          },
        });
      const exchangeForOrg = async (authToken: string, targetOrg: string) => {
        const tokenRes = await exchange(await approveForOrg(authToken, targetOrg));
        expect(tokenRes.status).toBe(200);
        return tokenRes.body;
      };

      const pending = await approveForOrg(regAdminAuth, regularOrgId);
      const membership = { userId: regularAdminId, organizationId: regularOrgId };
      await db.userOrganization.updateMany({ where: membership, data: { disabled: true } });
      const disabled = await exchange(pending);
      expect(disabled.status).toBe(400);
      expect(disabled.body.error).toBe('invalid_grant');
      expect(disabled.body).not.toHaveProperty('access_token');
      expect(disabled.body).not.toHaveProperty('cus');
      await db.userOrganization.updateMany({ where: membership, data: { disabled: false } });

      const fresh = await approveForOrg(regAdminAuth, regularOrgId);
      const concurrent = await Promise.all([exchange(fresh), exchange(fresh)]);
      expect(concurrent.map((r) => r.status).sort()).toEqual([200, 400]);
      expect(concurrent.find((r) => r.status === 400)?.body.error).toBe('invalid_grant');
      expect(concurrent.find((r) => r.status === 200)?.body.cus).toBe(regularPaymentId);

      const userOAuthTokenBody = await exchangeForOrg(regUserAuth, regularOrgId);
      expect('cus' in userOAuthTokenBody).toBe(false);
      expect(userOAuthTokenBody.access_token).toMatch(/^pos_/);

      const adminOAuthTokenBody = await exchangeForOrg(regAdminAuth, regularOrgId);
      expect(adminOAuthTokenBody.cus).toBe(regularPaymentId);

      const ownerOAuthTokenBody = await exchangeForOrg(regOwnerAuth, regularOrgId);
      expect(ownerOAuthTokenBody.cus).toBe(regularPaymentId);

      // Restore superOrgMemberSuperFlagId to USER to verify isSuperAdmin overrides USER role in OAuth cus
      await db.userOrganization.update({
        where: {
          userId_organizationId: {
            userId: superOrgMemberSuperFlagId,
            organizationId: superOrgId,
          },
        },
        data: { role: 'USER' },
      });
      const superFlagUserOAuthTokenBody = await exchangeForOrg(
        supFlagUserAuth,
        superOrgId
      );
      expect(superFlagUserOAuthTokenBody.cus).toBe(superPaymentId);

      // S-V5: GET /billing/ requires ADMIN while POST /billing/sync stays member-open (both with and without Stripe)
      for (const stripeKey of ['', 'pk_test_ticket06_billing']) {
        vi.stubEnv('STRIPE_PUBLISHABLE_KEY', stripeKey);
        try {
          const readUser = await request('GET', '/billing/', {
            auth: regUserAuth,
            showorg: regularOrgId,
          });
          expect(readUser.status).toBe(402);

          const syncUser = await request('POST', '/billing/sync', {
            auth: regUserAuth,
            showorg: regularOrgId,
            body: { provider: 'stripe' },
          });
          expect(syncUser.status).toBe(201);

          const readAdmin = await request('GET', '/billing/', {
            auth: regAdminAuth,
            showorg: regularOrgId,
          });
          expect(readAdmin.status).toBe(200);
          expect(readAdmin.body.organizationId).toBe(regularOrgId);
        } finally {
          vi.unstubAllEnvs();
        }
      }
    });

    it('S-V7: isolates member commenting by organization (404 cross-org, 201 same-org) while public preview commenting stays unaffected', async () => {
      const orgAId = randomUUID();
      const orgBId = randomUUID();
      const userAId = randomUUID();
      const userBId = randomUUID();

      await db.organization.createMany({
        data: [
          { id: orgAId, name: 'Comment Org A' },
          { id: orgBId, name: 'Comment Org B' },
        ],
      });
      await db.user.createMany({
        data: [
          {
            id: userAId,
            email: `comment-a-${userAId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: userBId,
            email: `comment-b-${userBId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
        ],
      });
      await db.userOrganization.createMany({
        data: [
          { userId: userAId, organizationId: orgAId, role: 'USER' },
          { userId: userBId, organizationId: orgBId, role: 'USER' },
        ],
      });

      const integrationB = await db.integration.create({
        data: {
          organizationId: orgBId,
          internalId: randomUUID(),
          name: 'Channel B',
          providerIdentifier: 'x',
          type: 'social',
          token: 'tok',
        },
      });
      const postBId = randomUUID();
      await db.post.create({
        data: {
          id: postBId,
          organizationId: orgBId,
          integrationId: integrationB.id,
          content: '<p>Org B post content</p>',
          publishDate: new Date(),
          group: 'grp-' + randomUUID(),
          state: 'DRAFT',
        },
      });

      const authA = signSession({
        id: userAId,
        email: `comment-a-${userAId}@example.test`,
      });
      const authB = signSession({
        id: userBId,
        email: `comment-b-${userBId}@example.test`,
      });

      const crossOrg = await request('POST', `/posts/${postBId}/comments`, {
        auth: authA,
        showorg: orgAId,
        body: { content: 'Cross-tenant comment attempt' },
      });
      expect(crossOrg.status).toBe(404);

      const sameOrg = await request('POST', `/posts/${postBId}/comments`, {
        auth: authB,
        showorg: orgBId,
        body: { content: 'Same-org member comment' },
      });
      expect(sameOrg.status).toBe(201);
      expect(sameOrg.body.content).toBe('Same-org member comment');

      const publicPreview = await request(
        'POST',
        `/public/posts/${postBId}/comments`,
        {
          body: {
            content: 'External reviewer comment',
            displayName: 'External Reviewer',
          },
        }
      );
      expect(publicPreview.status).toBe(201);
      expect(publicPreview.body.content).toBe('External reviewer comment');
    });

    it('S-V6: enforces Auto Post entitlement on create, update, and activate when Stripe gate is enabled while always allowing pause', async () => {
      const standardOrgId = randomUUID();
      const proOrgId = randomUUID();
      const standardUserId = randomUUID();
      const proUserId = randomUUID();

      await db.organization.createMany({
        data: [
          { id: standardOrgId, name: 'Standard Plan Org' },
          { id: proOrgId, name: 'Pro Plan Org' },
        ],
      });
      await db.subscription.createMany({
        data: [
          {
            organizationId: standardOrgId,
            subscriptionTier: 'STANDARD',
            totalChannels: 5,
            period: 'MONTHLY',
            isLifetime: false,
            identifier: 'sub_std_' + randomUUID(),
            provider: 'stripe',
          },
          {
            organizationId: proOrgId,
            subscriptionTier: 'PRO',
            totalChannels: 30,
            period: 'MONTHLY',
            isLifetime: false,
            identifier: 'sub_pro_' + randomUUID(),
            provider: 'stripe',
          },
        ],
      });
      await db.user.createMany({
        data: [
          {
            id: standardUserId,
            email: `std-${standardUserId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: proUserId,
            email: `pro-${proUserId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
        ],
      });
      await db.userOrganization.createMany({
        data: [
          { userId: standardUserId, organizationId: standardOrgId, role: 'SUPERADMIN' },
          { userId: proUserId, organizationId: proOrgId, role: 'SUPERADMIN' },
        ],
      });

      const existingStandardFeed = await db.autoPost.create({
        data: {
          organizationId: standardOrgId,
          title: 'Legacy Feed',
          url: 'https://93.184.216.34/legacy.xml',
          lastUrl: '',
          integrations: '[]',
          active: true,
          syncLast: false,
          onSlot: false,
          addPicture: false,
          generateContent: true,
        },
      });

      const feedPayload = {
        title: 'Engineering Blog',
        content: '',
        lastUrl: '',
        onSlot: false,
        syncLast: true,
        url: 'https://93.184.216.34/rss.xml',
        active: true,
        addPicture: false,
        generateContent: true,
        integrations: [],
      };

      const stdAuth = signSession({
        id: standardUserId,
        email: `std-${standardUserId}@example.test`,
      });
      const proAuth = signSession({
        id: proUserId,
        email: `pro-${proUserId}@example.test`,
      });

      vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_autopost_gate');
      try {
        // Without Auto Post entitlement (STANDARD has webhooks:2, autoPost:false)
        const stdCreate = await request('POST', '/autopost/', {
          auth: stdAuth,
          showorg: standardOrgId,
          body: feedPayload,
        });
        expect(stdCreate.status).toBe(402);
        expect(stdCreate.body.message).toContain('Auto Post');

        const stdUpdate = await request(
          'PUT',
          `/autopost/${existingStandardFeed.id}`,
          {
            auth: stdAuth,
            showorg: standardOrgId,
            body: feedPayload,
          }
        );
        expect(stdUpdate.status).toBe(402);
        expect(stdUpdate.body.message).toContain('Auto Post');

        const stdActivate = await request(
          'POST',
          `/autopost/${existingStandardFeed.id}/active`,
          {
            auth: stdAuth,
            showorg: standardOrgId,
            body: { active: true },
          }
        );
        expect(stdActivate.status).toBe(402);
        expect(stdActivate.body.message).toContain('Auto Post');

        // Pausing (active: false) is always allowed
        const stdPause = await request(
          'POST',
          `/autopost/${existingStandardFeed.id}/active`,
          {
            auth: stdAuth,
            showorg: standardOrgId,
            body: { active: false },
          }
        );
        expect(stdPause.status).toBe(201);
        expect(stdPause.body.active).toBe(false);

        // With Auto Post entitlement (PRO has webhooks:30, autoPost:true)
        const proCreate = await request('POST', '/autopost/', {
          auth: proAuth,
          showorg: proOrgId,
          body: feedPayload,
        });
        expect(proCreate.status).toBe(201);
        expect(proCreate.body.id).toBeTruthy();

        const proUpdate = await request(
          'PUT',
          `/autopost/${proCreate.body.id}`,
          {
            auth: proAuth,
            showorg: proOrgId,
            body: { ...feedPayload, title: 'Updated Blog' },
          }
        );
        expect(proUpdate.status).toBe(200);
        expect(proUpdate.body.id).toBe(proCreate.body.id);
        const proList = await request('GET', '/autopost', {
          auth: proAuth,
          showorg: proOrgId,
        });
        expect(proList.status).toBe(200);
        expect(proList.body.find((f: any) => f.id === proCreate.body.id)?.title).toBe(
          'Updated Blog'
        );

        const proPause = await request(
          'POST',
          `/autopost/${proCreate.body.id}/active`,
          {
            auth: proAuth,
            showorg: proOrgId,
            body: { active: false },
          }
        );
        expect(proPause.status).toBe(201);

        const proReactivate = await request(
          'POST',
          `/autopost/${proCreate.body.id}/active`,
          {
            auth: proAuth,
            showorg: proOrgId,
            body: { active: true },
          }
        );
        expect(proReactivate.status).toBe(201);
        expect(proReactivate.body.active).toBe(true);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('S-L2/S-L3/S-L4: narrows consent picture to path-only, restricts OAuth app pictureId to owning org, and strips credentials from approved-apps', async () => {
      const orgAId = randomUUID();
      const orgBId = randomUUID();
      const adminAId = randomUUID();
      const approverId = randomUUID();

      await db.organization.createMany({
        data: [
          { id: orgAId, name: 'OAuth Media Org A' },
          { id: orgBId, name: 'OAuth Media Org B' },
        ],
      });
      await db.user.createMany({
        data: [
          {
            id: adminAId,
            email: `oauth-admin-${adminAId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: approverId,
            email: `oauth-approver-${approverId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
        ],
      });
      await db.userOrganization.createMany({
        data: [
          { userId: adminAId, organizationId: orgAId, role: 'SUPERADMIN' },
          { userId: approverId, organizationId: orgAId, role: 'USER' },
        ],
      });

      const mediaA = await db.media.create({
        data: {
          organizationId: orgAId,
          name: 'logo-a.png',
          type: 'image',
          path: 'https://cdn.example.test/org-a/logo-a.png',
        },
      });
      const mediaB = await db.media.create({
        data: {
          organizationId: orgBId,
          name: 'logo-b.png',
          type: 'image',
          path: 'https://cdn.example.test/org-b/logo-b.png',
        },
      });

      const adminAuth = signSession({
        id: adminAId,
        email: `oauth-admin-${adminAId}@example.test`,
      });
      const approverAuth = signSession({
        id: approverId,
        email: `oauth-approver-${approverId}@example.test`,
      });

      // S-L3: cross-org pictureId rejected on create (404)
      const crossCreate = await request('POST', '/user/oauth-app', {
        auth: adminAuth,
        showorg: orgAId,
        body: {
          name: 'App A',
          redirectUrl: 'https://app.example.test/cb',
          pictureId: mediaB.id,
        },
      });
      expect(crossCreate.status).toBe(404);

      // S-L3: own-org pictureId accepted on create
      const ownCreate = await request('POST', '/user/oauth-app', {
        auth: adminAuth,
        showorg: orgAId,
        body: {
          name: 'App A',
          description: 'Own app',
          redirectUrl: 'https://app.example.test/cb',
          pictureId: mediaA.id,
        },
      });
      expect(ownCreate.status).toBe(201);
      const createdClientId = ownCreate.body.clientId as string;

      // S-L3: cross-org pictureId rejected on update (404); no-pictureId update passes
      const crossUpdate = await request('PUT', '/user/oauth-app', {
        auth: adminAuth,
        showorg: orgAId,
        body: {
          name: 'App A Updated',
          pictureId: mediaB.id,
        },
      });
      expect(crossUpdate.status).toBe(404);

      const okUpdate = await request('PUT', '/user/oauth-app', {
        auth: adminAuth,
        showorg: orgAId,
        body: {
          name: 'App A Updated',
          description: 'Updated own app',
        },
      });
      expect(okUpdate.status).toBe(200);

      // Simulate an old row which predates picture ownership checks.
      await db.oAuthApp.updateMany({
        where: { organizationId: orgAId, clientId: createdClientId },
        data: { pictureId: mediaB.id },
      });
      const legacy = await request('GET', '/user/oauth-app', {
        auth: adminAuth,
        showorg: orgAId,
      });
      expect(legacy.body).toMatchObject({ picture: null, pictureId: null });
      const legacyConsent = await request(
        'GET',
        '/oauth/authorize?client_id=' + encodeURIComponent(createdClientId) + '&response_type=code'
      );
      expect(legacyConsent.body.app.picture).toBeNull();
      const edit = (body: Record<string, unknown>) =>
        request('PUT', '/user/oauth-app', { auth: adminAuth, showorg: orgAId, body });
      expect((await edit({ name: 'Keep invalid picture' })).status).toBe(404);
      const cleared = await edit({ pictureId: null });
      expect(cleared.status).toBe(200);
      expect(cleared.body.pictureId).toBeNull();
      expect((await edit({ pictureId: mediaA.id })).status).toBe(200);

      // S-L2: GET /oauth/authorize returns picture with ONLY `{ path }` (never full media row or organizationId), and null when absent
      const consentRes = await request(
        'GET',
        `/oauth/authorize?client_id=${encodeURIComponent(createdClientId)}&response_type=code`
      );
      expect(consentRes.status).toBe(200);
      expect(consentRes.body.app.picture).toEqual({
        path: 'https://cdn.example.test/org-a/logo-a.png',
      });
      expect(Object.keys(consentRes.body.app.picture)).toEqual(['path']);

      const noPicClientId = 'pca_nopic_' + randomUUID().replaceAll('-', '');
      await db.oAuthApp.create({
        data: {
          organizationId: orgBId,
          name: 'No Picture App',
          redirectUrl: 'https://app.example.test/cb',
          clientId: noPicClientId,
        },
      });
      const noPicConsent = await request(
        'GET',
        `/oauth/authorize?client_id=${encodeURIComponent(noPicClientId)}&response_type=code`
      );
      expect(noPicConsent.status).toBe(200);
      expect(noPicConsent.body.app.picture).toBeNull();

      // Approve and exchange code so user has an active approved app
      const approveRes = await request('POST', '/oauth/authorize', {
        auth: approverAuth,
        showorg: orgAId,
        body: {
          client_id: createdClientId,
          action: 'approve',
          organization_id: orgAId,
        },
      });
      expect(approveRes.status).toBe(201);
      const code = new URL(approveRes.body.redirect).searchParams.get('code');
      const tokenRes = await request('POST', '/oauth/token', {
        body: {
          grant_type: 'authorization_code',
          code,
          client_id: createdClientId,
          client_secret: ownCreate.body.clientSecret,
        },
      });
      expect(tokenRes.status).toBe(200);

      // S-L4: GET /user/approved-apps returns strict whitelist without tokens or secrets
      const approvedRes = await request('GET', '/user/approved-apps', {
        auth: approverAuth,
        showorg: orgAId,
      });
      expect(approvedRes.status).toBe(200);
      expect(approvedRes.body).toHaveLength(1);
      const entry = approvedRes.body[0];
      expect(Object.keys(entry).sort()).toEqual(['createdAt', 'id', 'oauthApp']);
      expect(Object.keys(entry.oauthApp).sort()).toEqual([
        'description',
        'name',
        'picture',
      ]);
      expect(entry.oauthApp).toEqual({
        name: 'App A Updated',
        description: 'Updated own app',
        picture: { path: 'https://cdn.example.test/org-a/logo-a.png' },
      });
      expect(entry.accessToken).toBeUndefined();
      expect(entry.oauthApp.clientSecret).toBeUndefined();
      expect(entry.oauthApp.clientId).toBeUndefined();

      await db.oAuthApp.updateMany({
        where: { organizationId: orgAId, clientId: createdClientId },
        data: { pictureId: mediaB.id },
      });
      const staleApproval = await request('GET', '/user/approved-apps', {
        auth: approverAuth,
        showorg: orgAId,
      });
      expect(staleApproval.body[0].oauthApp.picture).toBeNull();
    });

    it('S-V10: denies Sections.ADMIN to non-admin members in no-billing mode while preserving fork channelLimit quota behavior', async () => {
      const noBillOrgId = randomUUID();
      const userId = randomUUID();
      const adminId = randomUUID();

      await db.organization.create({
        data: { id: noBillOrgId, name: 'No Billing Org' },
      });
      await db.user.createMany({
        data: [
          {
            id: userId,
            email: `nobill-user-${userId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
          {
            id: adminId,
            email: `nobill-admin-${adminId}@example.test`,
            providerName: 'LOCAL',
            activated: true,
            timezone: 0,
          },
        ],
      });
      await db.userOrganization.createMany({
        data: [
          { userId, organizationId: noBillOrgId, role: 'USER' },
          { userId: adminId, organizationId: noBillOrgId, role: 'ADMIN' },
        ],
      });

      const userAuth = signSession({
        id: userId,
        email: `nobill-user-${userId}@example.test`,
      });
      const adminAuth = signSession({
        id: adminId,
        email: `nobill-admin-${adminId}@example.test`,
      });

      vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');
      try {
        // S-V10: USER rejected on ADMIN endpoints even without STRIPE_PUBLISHABLE_KEY; ADMIN passes
        expect(
          (
            await request('GET', '/user/oauth-app', {
              auth: userAuth,
              showorg: noBillOrgId,
            })
          ).status
        ).toBe(402);
        expect(
          (
            await request('GET', '/user/oauth-app', {
              auth: adminAuth,
              showorg: noBillOrgId,
            })
          ).status
        ).toBe(200);

        expect(
          (
            await request('GET', '/settings/team', {
              auth: userAuth,
              showorg: noBillOrgId,
            })
          ).status
        ).toBe(402);
        expect(
          (
            await request('GET', '/settings/team', {
              auth: adminAuth,
              showorg: noBillOrgId,
            })
          ).status
        ).toBe(200);

        // Non-ADMIN sections (e.g. AUTO_POST + WEBHOOKS) are still granted in no-billing mode
        const userAutopost = await request('POST', '/autopost/', {
          auth: userAuth,
          showorg: noBillOrgId,
          body: {
            title: 'No-billing Feed',
            content: '',
            lastUrl: '',
            onSlot: false,
            syncLast: true,
            url: 'https://93.184.216.34/nobill.xml',
            active: true,
            addPicture: false,
            generateContent: true,
            integrations: [],
          },
        });
        expect(userAutopost.status).toBe(201);

        // Fork channelLimit behavior without Stripe: undefined
        const permissions = app.get(PermissionsService);
        expect(await permissions.channelLimit(noBillOrgId)).toBeUndefined();
      } finally {
        vi.unstubAllEnvs();
      }

      // Fork channelLimit behavior with Stripe enabled: Math.max(baseChannels, subscription.totalChannels)
      vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_channel_limit');
      try {
        const permissions = app.get(PermissionsService);
        expect(await permissions.channelLimit(noBillOrgId)).toBe(0);

        await db.subscription.create({
          data: {
            organizationId: noBillOrgId,
            subscriptionTier: 'STANDARD',
            totalChannels: 2,
            period: 'MONTHLY',
            isLifetime: false,
            identifier: 'sub_quota_' + randomUUID(),
            provider: 'stripe',
          },
        });
        // pricing.STANDARD uses baseChannels = -10 (non-FREE tier), so channelLimit uses subscription.totalChannels (2)
        expect(await permissions.channelLimit(noBillOrgId)).toBe(2);

        await db.integration.createMany({
          data: [
            {
              organizationId: noBillOrgId,
              internalId: 'active-1',
              name: 'Active 1',
              providerIdentifier: 'x',
              type: 'social',
              token: 't1',
              refreshNeeded: false,
            },
            {
              organizationId: noBillOrgId,
              internalId: 'stale-ignored',
              name: 'Stale Ignored',
              providerIdentifier: 'x',
              type: 'social',
              token: 't2',
              refreshNeeded: true,
            },
          ],
        });

        const underQuota = await permissions.check(
          noBillOrgId,
          new Date(),
          'USER',
          [[AuthorizationActions.Create, Sections.CHANNEL]]
        );
        expect(underQuota.can(AuthorizationActions.Create, Sections.CHANNEL)).toBe(
          true
        );

        await db.integration.create({
          data: {
            organizationId: noBillOrgId,
            internalId: 'active-2',
            name: 'Active 2',
            providerIdentifier: 'x',
            type: 'social',
            token: 't3',
            refreshNeeded: false,
          },
        });

        const atQuota = await permissions.check(
          noBillOrgId,
          new Date(),
          'USER',
          [[AuthorizationActions.Create, Sections.CHANNEL]]
        );
        expect(atQuota.can(AuthorizationActions.Create, Sections.CHANNEL)).toBe(
          false
        );

        const refreshOwn = await permissions.check(
          noBillOrgId,
          new Date(),
          'USER',
          [[AuthorizationActions.Create, Sections.CHANNEL]],
          'active-1'
        );
        expect(refreshOwn.can(AuthorizationActions.Create, Sections.CHANNEL)).toBe(
          true
        );
      } finally {
        vi.unstubAllEnvs();
      }
    });
  }
);
