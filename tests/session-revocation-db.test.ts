import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { localAuthService } from './fixtures/merchant-auth-service';
import {
  MiddlewareConsumer,
  Module,
  ValidationPipe,
  type INestApplication,
  type NestModule,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import { decode, sign } from 'jsonwebtoken';
import { PrismaClient, Provider, Role } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import { SsoService } from '@gitroom/backend/services/auth/sso.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { HttpExceptionFilter } from '@gitroom/nestjs-libraries/services/exception.filter';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';

const YEAR_SECONDS = 365 * 24 * 60 * 60;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!process.env.DATABASE_URL)(
  'Ticket 05: session revocation line and single-use reset lifecycle (Postgres 17)',
  () => {
    const schema = 'revocation_test_' + randomUUID().replaceAll('-', '');
    const adminDb = new PrismaClient();
    let createdSchema = false;
    let db: PrismaClient;
    let usersRepo: UsersRepository;
    let orgRepo: OrganizationRepository;
    let usersService: UsersService;
    let orgService: OrganizationService;
    let authMiddleware: AuthMiddleware;
    let app: INestApplication;
    let ssoServer: Server;
    let ssoFixture: ReturnType<typeof localAuthService>;
    let baseUrl = '';

    const sentEmails: Array<{ to: string; subject: string; html: string }> = [];
    let currentSsoMerchant = { id: 'merchant-sso-1', name: 'Acme Merchant' };
    let oauthProviderUser = { id: 'gh-user-1', email: 'oauth@example.test' };

    const startSsoStub = () =>
      new Promise<Server>((resolve) => {
        const server = createServer((req, res) => {
          let body = '';
          req.on('data', (chunk) => (body += chunk));
          req.on('end', () => {
            const parsed = JSON.parse(body || '{}');
            if (!parsed.auth_code || String(parsed.auth_code).startsWith('bad')) {
              res.writeHead(401).end();
              return;
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                merchant_id: currentSsoMerchant.id,
                merchant_name: currentSsoMerchant.name,
              })
            );
          });
        });
        server.listen(0, '127.0.0.1', () => {
          resolve(server);
        });
      });

    beforeAll(async () => {
      await adminDb.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      createdSchema = true;

      const url = new URL(process.env.DATABASE_URL!);
      url.searchParams.set('schema', schema);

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
          env: { ...process.env, DATABASE_URL: url.toString() },
          stdio: 'pipe',
        }
      );

      db = new PrismaClient({ datasourceUrl: url.toString() });
      const repoWrapper = { model: db } as never;
      usersRepo = new UsersRepository(repoWrapper, repoWrapper);
      orgRepo = new OrganizationRepository(repoWrapper, repoWrapper, repoWrapper, repoWrapper);
      const notificationStub = {
        hasEmailProvider: () => true,
        sendEmail: vi.fn(),
      } as never;
      usersService = new UsersService(
        usersRepo,
        orgRepo,
        {} as never,
        notificationStub
      );
      orgService = new OrganizationService(orgRepo, notificationStub);

      ssoServer = await startSsoStub();
      ssoFixture = localAuthService(ssoServer);

      vi.stubEnv('JWT_SECRET', 'ticket-05-postgres-secret');
      vi.stubEnv('FRONTEND_URL', 'https://postiz.example.com');
      vi.stubEnv('NOT_SECURED', '');
      vi.stubEnv('SSO_SERVER_URL', 'https://auth-service/auth/code/redeem');

      const emailServiceStub = {
        hasProvider: () => true,
        sendEmailSync: vi.fn(async (to: string, subject: string, html: string) => {
          sentEmails.push({ to, subject, html });
        }),
      };

      const providerManagerStub = {
        getProvider: () => ({
          generateLink: ({ state }: { state: string }) =>
            `https://provider.example/auth?state=${state}`,
          getToken: async () => 'oauth-access-token',
          getUser: async () => oauthProviderUser,
        }),
      };

      const attributionStub = {
        lead: vi.fn().mockResolvedValue(undefined),
        queryParams: vi.fn().mockReturnValue([]),
      };
      const trackStub = {
        identify: vi.fn(),
        track: vi.fn().mockResolvedValue(undefined),
        trackBrowserEvent: vi.fn(),
      };
      const paymentStub = {
        syncCustomerEmailsAfterSwitch: vi.fn(),
      };

      @Module({
        imports: [
          ThrottlerModule.forRoot({
            throttlers: [{ ttl: 60000, limit: 1000 }],
          }),
        ],
        controllers: [AuthController, UsersController],
        providers: [
          AuthService,
          SsoService,
          AuthMiddleware,
          { provide: UsersService, useValue: usersService },
          { provide: OrganizationService, useValue: orgService },
          { provide: EmailService, useValue: emailServiceStub },
          { provide: AuthProviderManager, useValue: providerManagerStub },
          { provide: AttributionService, useValue: attributionStub },
          { provide: TrackService, useValue: trackStub },
          { provide: PaymentService, useValue: paymentStub },
        ],
      })
      class RevocationTestModule implements NestModule {
        configure(consumer: MiddlewareConsumer) {
          consumer.apply(AuthMiddleware).forRoutes(UsersController);
        }
      }

      const moduleRef = await Test.createTestingModule({
        imports: [RevocationTestModule],
      })
        .useMocker(() => ({}))
        .compile();

      app = moduleRef.createNestApplication({ logger: false });
      app.use(cookieParser());
      app.useGlobalPipes(new ValidationPipe({ transform: true }));
      app.useGlobalFilters(new HttpExceptionFilter());
      await app.listen(0, '127.0.0.1');
      baseUrl = await app.getUrl();

      authMiddleware = moduleRef.get(AuthMiddleware);
    }, 45000);

    beforeEach(() => {
      sentEmails.length = 0;
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      await app?.close();
      ssoFixture?.restore();
      if (ssoServer) {
        await new Promise<void>((resolve) => {
          ssoServer.close(() => resolve());
          ssoServer.closeAllConnections();
        });
      }
      await db?.$disconnect();
      if (createdSchema) {
        await adminDb.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      }
      await adminDb.$disconnect();
    });

    const postJson = (
      path: string,
      body: unknown,
      headers: Record<string, string> = {}
    ) =>
      fetch(baseUrl + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });

    const getSelf = (headers: Record<string, string>) =>
      fetch(baseUrl + '/user/self', { headers });

    const postForgotReturn = (token: string, password: string) =>
      postJson('/auth/forgot-return', {
        token,
        password,
        repeatPassword: password,
      });

    const assertMiddlewareRejects = async (
      headers: Record<string, string>,
      cookies: Record<string, string> = {}
    ) => {
      const req: any = { headers, cookies };
      const res: any = { header: vi.fn(), cookie: vi.fn(), status: vi.fn(() => res), send: vi.fn() };
      const next = vi.fn();
      await expect(authMiddleware.use(req, res, next)).rejects.toMatchObject({
        status: 403,
      });
      expect(next).not.toHaveBeenCalled();
    };

    const seedLocalUser = async (
      email: string,
      passwordPlain: string,
      overrides: {
        activated?: boolean;
        isSuperAdmin?: boolean;
        sessionsValidAfter?: Date | null;
      } = {}
    ) => {
      const org = await db.organization.create({
        data: {
          name: `Org ${email}`,
          apiKey: AuthChecker.fixedEncryption(`api-${randomUUID()}`),
        },
      });
      const user = await db.user.create({
        data: {
          email,
          password: AuthChecker.hashPassword(passwordPlain),
          providerName: Provider.LOCAL,
          providerId: '',
          timezone: 0,
          activated: overrides.activated ?? true,
          isSuperAdmin: overrides.isSuperAdmin ?? false,
          sessionsValidAfter: overrides.sessionsValidAfter ?? null,
          organizations: {
            create: {
              organizationId: org.id,
              role: Role.SUPERADMIN,
            },
          },
        },
        include: {
          organizations: true,
        },
      });
      return { user, org, userOrgId: user.organizations[0].id };
    };

    it('Scenario 1: passes legacy no-exp tokens while sessionsValidAfter is NULL, issues 365d tokens, and never writes sessionsValidAfter on login/OAuth/SSO/resend', async () => {
      const { user } = await seedLocalUser('scenario1@example.test', 'pw-1');
      const unactivated = await seedLocalUser(
        'scenario1-unact@example.test',
        'pw-unact',
        { activated: false }
      );

      // OAuth user for checkExists issuance test.
      const oauthId = `gh-${randomUUID()}`;
      oauthProviderUser = { id: oauthId, email: 'oauth-s1@example.test' };
      const oauthOrg = await db.organization.create({
        data: {
          name: 'OAuth Org',
          apiKey: AuthChecker.fixedEncryption(`api-${randomUUID()}`),
        },
      });
      const oauthUser = await db.user.create({
        data: {
          email: oauthProviderUser.email,
          password: '',
          providerName: Provider.GITHUB,
          providerId: oauthId,
          timezone: 0,
          activated: true,
          organizations: {
            create: { organizationId: oauthOrg.id, role: Role.SUPERADMIN },
          },
        },
      });

      // Legacy pre-upgrade token without `exp`.
      const legacyNoExp = AuthChecker.signJWT({
        id: user.id,
        email: user.email,
        providerName: user.providerName,
        activated: true,
      });
      expect(decode(legacyNoExp)).not.toHaveProperty('exp');

      const legacyRes = await getSelf({ auth: legacyNoExp });
      expect(legacyRes.status).toBe(200);
      expect((await legacyRes.json()).id).toBe(user.id);

      // 1) Password login (routeAuth)
      const loginRes = await postJson('/auth/login', {
        email: user.email,
        password: 'pw-1',
        provider: 'LOCAL',
        providerToken: '',
      });
      expect(loginRes.status).toBe(200);
      const loginJwt = loginRes.headers.get('auth')!;
      const decodedLogin = decode(loginJwt) as { iat: number; exp: number };
      expect(decodedLogin.exp - decodedLogin.iat).toBe(YEAR_SECONDS);

      // 2) OAuth login (checkExists)
      const oauthStart = await fetch(baseUrl + '/auth/oauth/GITHUB');
      const state = oauthStart.headers.get('oauth-state')!;
      const stateToken = oauthStart.headers.get('oauth-state-token')!;
      const oauthRes = await postJson(
        '/auth/oauth/GITHUB/exists',
        { code: 'code-1', state },
        { 'oauth-state-token': stateToken }
      );
      expect(oauthRes.status).toBe(200);
      const oauthJwt = oauthRes.headers.get('auth')!;
      const decodedOAuth = decode(oauthJwt) as { iat: number; exp: number };
      expect(decodedOAuth.exp - decodedOAuth.iat).toBe(YEAR_SECONDS);

      // 3) Resend activation email (resendActivationEmail)
      const resendRes = await postJson('/auth/resend-activation', {
        email: unactivated.user.email,
      });
      expect(resendRes.status).toBe(201);
      expect(await resendRes.json()).toEqual({ success: true });
      const resendToken = sentEmails
        .at(-1)!
        .html.match(/\/auth\/activate\/([^"]+)/)![1];
      const decodedResend = decode(resendToken) as { iat: number; exp: number };
      expect(decodedResend.exp - decodedResend.iat).toBe(YEAR_SECONDS);

      // 4) Merchant SSO (ssoLogin)
      currentSsoMerchant = {
        id: `m-${randomUUID()}`,
        name: 'Scenario 1 Merchant',
      };
      const ssoRes = await postJson('/auth/sso', { auth_code: 'code-sso-1' });
      expect(ssoRes.status).toBe(200);
      const ssoJwt = ssoRes.headers.get('auth')!;
      const decodedSso = decode(ssoJwt) as { iat: number; exp: number };
      expect(decodedSso.exp - decodedSso.iat).toBe(YEAR_SECONDS);

      // Confirm NONE of these issuance paths wrote sessionsValidAfter in Postgres.
      const dbLocal = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      const dbUnact = await db.user.findUniqueOrThrow({
        where: { id: unactivated.user.id },
      });
      const dbOAuth = await db.user.findUniqueOrThrow({
        where: { id: oauthUser.id },
      });
      const dbSso = await db.user.findFirstOrThrow({
        where: {
          providerId: currentSsoMerchant.id,
          providerName: Provider.GENERIC,
        },
      });
      expect(dbLocal.sessionsValidAfter).toBeNull();
      expect(dbUnact.sessionsValidAfter).toBeNull();
      expect(dbOAuth.sessionsValidAfter).toBeNull();
      expect(dbSso.sessionsValidAfter).toBeNull();
    });

    it('Scenario 2: password change writes sessionsValidAfter in Postgres and rejects all prior tabs/mobile/cookie/no-exp tokens while fresh login passes', async () => {
      const { user } = await seedLocalUser('scenario2@example.test', 'old-pw');
      const other = await seedLocalUser('scenario2-other@example.test', 'other-pw');

      const tab1Login = await postJson('/auth/login', {
        email: user.email,
        password: 'old-pw',
        provider: 'LOCAL',
        providerToken: '',
      });
      const tab1Jwt = tab1Login.headers.get('auth')!;
      const mobileJwt = (
        await postJson('/auth/login', {
          email: user.email,
          password: 'old-pw',
          provider: 'LOCAL',
          providerToken: '',
        })
      ).headers.get('auth')!;
      const noExpJwt = AuthChecker.signJWT({
        id: user.id,
        email: user.email,
        providerName: Provider.LOCAL,
        activated: true,
      });

      // Wait across 1s boundary so prior tokens' iat < floor(sessionsValidAfter/1000).
      await sleep(1150);

      const forgotRes = await postJson('/auth/forgot', { email: user.email });
      expect(forgotRes.status).toBe(201);
      const resetToken = sentEmails
        .at(-1)!
        .html.match(/\/auth\/forgot\/([^"]+)/)![1];

      const resetRes = await postForgotReturn(resetToken, 'new-pw-rotated');
      expect(resetRes.status).toBe(201);
      expect(await resetRes.json()).toEqual({ reset: true });

      const updatedUser = await db.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(updatedUser.sessionsValidAfter).toBeInstanceOf(Date);

      // Direct AuthMiddleware checks (403) prove regenerated Prisma client enforces sessionsValidAfter.
      await assertMiddlewareRejects({ auth: tab1Jwt });
      await assertMiddlewareRejects({ auth: mobileJwt });
      await assertMiddlewareRejects({ auth: noExpJwt });
      await assertMiddlewareRejects({}, { auth: tab1Jwt });

      // Full HTTP checks with HttpExceptionFilter emit 401 + logout: true + cleared legacy cookie.
      for (const headers of [
        { auth: tab1Jwt },
        { auth: mobileJwt },
        { auth: noExpJwt },
        { cookie: `auth=${tab1Jwt}` },
      ]) {
        const denied = await getSelf(headers);
        expect(denied.status).toBe(401);
        expect(denied.headers.get('logout')).toBe('true');
        expect(denied.headers.get('set-cookie')).toContain('auth=;');
      }

      // Fresh login with the new password issues a working token.
      const freshLogin = await postJson('/auth/login', {
        email: user.email,
        password: 'new-pw-rotated',
        provider: 'LOCAL',
        providerToken: '',
      });
      expect(freshLogin.status).toBe(200);
      const freshJwt = freshLogin.headers.get('auth')!;
      const okRes = await getSelf({ auth: freshJwt });
      expect(okRes.status).toBe(200);
      expect((await okRes.json()).id).toBe(user.id);

      // Dual-credential conflict on unrevoked freshJwt STILL returns 403 without logout: true.
      const otherJwt = AuthChecker.signJWT({
        id: other.user.id,
        email: other.user.email,
        providerName: Provider.LOCAL,
        activated: true,
      });
      const conflictRes = await getSelf({
        auth: freshJwt,
        cookie: `auth=${otherJwt}`,
      });
      expect(conflictRes.status).toBe(403);
      expect(conflictRes.headers.get('logout')).toBeNull();
      expect(conflictRes.headers.get('set-cookie')).toContain('auth=;');
    });

    it('consumes each reset version once even across concurrent requests in one second', async () => {
      const { user } = await seedLocalUser('reset-race@example.test', 'pw-start');
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const getLink = async () => {
          await postJson('/auth/forgot', { email: user.email });
          return sentEmails.at(-1)!.html.match(/\/auth\/forgot\/([^"]+)/)![1];
        };
        const redeem = async (token: string) =>
          (await (await postForgotReturn(token, 'new-password')).json()).reset;
        const first = await getLink();
        const results = await Promise.all([redeem(first), redeem(first)]);
        expect(results.sort()).toEqual([false, true]);
        expect(await redeem(first)).toBe(false);
        // A fresh link issued immediately after the change must work.
        const fresh = await getLink();
        expect(await redeem(fresh)).toBe(true);
        expect(await redeem(fresh)).toBe(false);
        expect(await usersRepo.updatePassword(user.id, 'stale', null)).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('Scenario 3: reset link works once within 20m, rejects 2nd use, rejects session/activation/legacy tokens, and rejects expired reset tokens', async () => {
      const { user } = await seedLocalUser('scenario3@example.test', 'pw-start');
      const activeSessionJwt = (
        await postJson('/auth/login', {
          email: user.email,
          password: 'pw-start',
          provider: 'LOCAL',
          providerToken: '',
        })
      ).headers.get('auth')!;
      const activationLikeJwt = AuthChecker.signJWT({
        id: user.id,
        email: user.email,
        providerName: Provider.LOCAL,
        activated: false,
      });
      const legacyResetJwt = AuthChecker.signJWT({
        id: user.id,
        expires: '2099-01-01 00:00:00',
      });

      // Session, activation, and legacy {id, expires} tokens are rejected at forgot-return.
      for (const badToken of [activeSessionJwt, activationLikeJwt, legacyResetJwt]) {
        const res = await postForgotReturn(badToken, 'hijacked-password');
        expect(res.status).toBe(201);
        expect(await res.json()).toEqual({ reset: false });
      }
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: user.id } }))
          .sessionsValidAfter
      ).toBeNull();

      // Request real reset link and wait across 1s boundary before redeeming.
      await postJson('/auth/forgot', { email: user.email });
      const resetToken = sentEmails
        .at(-1)!
        .html.match(/\/auth\/forgot\/([^"]+)/)![1];

      // Reset token itself cannot be used as a session.
      await assertMiddlewareRejects({ auth: resetToken });
      expect((await getSelf({ auth: resetToken })).status).toBe(401);

      await sleep(1150);

      // 1st redemption succeeds.
      const firstUse = await postForgotReturn(resetToken, 'pw-first-reset');
      expect(firstUse.status).toBe(201);
      expect(await firstUse.json()).toEqual({ reset: true });

      // The stored version changed, so the same reset cannot be consumed twice.
      const secondUse = await postForgotReturn(resetToken, 'pw-second-attempt');
      expect(secondUse.status).toBe(201);
      expect(await secondUse.json()).toEqual({ reset: false });

      // Verify password remained 'pw-first-reset'.
      expect(
        (
          await postJson('/auth/login', {
            email: user.email,
            password: 'pw-first-reset',
            provider: 'LOCAL',
            providerToken: '',
          })
        ).status
      ).toBe(200);
      expect(
        (
          await postJson('/auth/login', {
            email: user.email,
            password: 'pw-second-attempt',
            provider: 'LOCAL',
            providerToken: '',
          })
        ).status
      ).toBe(400);

      // Expired domain-separated reset token is rejected.
      const resetKey = (await import('node:crypto'))
        .createHmac('sha256', process.env.JWT_SECRET!)
        .update('postiz:user-auth:v1:password-reset')
        .digest();
      const expiredReset = sign(
        {
          purpose: 'password-reset',
          iat: Math.floor(Date.now() / 1000) - 3600,
          exp: Math.floor(Date.now() / 1000) - 60,
        },
        resetKey,
        {
          algorithm: 'HS256',
          issuer: 'postiz',
          audience: 'password-reset',
          subject: user.id,
        }
      );
      const expiredRes = await postForgotReturn(expiredReset, 'pw-expired');
      expect(expiredRes.status).toBe(201);
      expect(await expiredRes.json()).toEqual({ reset: false });
    });

    it('Scenario 4: in-flight activation token activates, same-second self-issued 365d token passes, and activation token fails as session and re-activation', async () => {
      const { user } = await seedLocalUser(
        'scenario4@example.test',
        'pw-activate',
        { activated: false, sessionsValidAfter: null }
      );
      // Pre-upgrade in-flight activation token: full User shape, activated=false, no exp.
      const inFlightActivation = AuthChecker.signJWT({
        id: user.id,
        email: user.email,
        providerName: Provider.LOCAL,
        activated: false,
      });
      expect(decode(inFlightActivation)).not.toHaveProperty('exp');

      // Before activation, it cannot act as a session.
      await assertMiddlewareRejects({ auth: inFlightActivation });

      // Activate in-flight token.
      const actRes = await postJson('/auth/activate', {
        code: inFlightActivation,
      });
      expect(actRes.status).toBe(200);
      expect(await actRes.json()).toEqual({ can: true });
      const freshSessionJwt = actRes.headers.get('auth')!;
      const decodedFresh = decode(freshSessionJwt) as {
        iat: number;
        exp: number;
      };
      expect(decodedFresh.exp - decodedFresh.iat).toBe(YEAR_SECONDS);

      const dbAfter = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(dbAfter.activated).toBe(true);
      expect(dbAfter.sessionsValidAfter).toBeInstanceOf(Date);
      expect(decodedFresh.iat).toBeGreaterThanOrEqual(
        Math.floor(dbAfter.sessionsValidAfter!.getTime() / 1000)
      );

      // Same-second self-issued session token passes immediately (strict < check).
      const selfOk = await getSelf({ auth: freshSessionJwt });
      expect(selfOk.status).toBe(200);
      expect((await selfOk.json()).id).toBe(user.id);

      // Immediately after activation (even in same second), activation token fails as session and re-activation.
      await assertMiddlewareRejects({ auth: inFlightActivation });
      expect((await getSelf({ auth: inFlightActivation })).status).toBe(401);
      const reactivateRes = await postJson('/auth/activate', {
        code: inFlightActivation,
      });
      expect(await reactivateRes.json()).toEqual({ can: false });

      // And after waiting >1s, issuedBefore also rejects the old activation iat independently.
      await sleep(1150);
      const freshAfterWait = AuthChecker.signJWT({
        id: user.id,
        email: user.email,
        providerName: Provider.LOCAL,
        activated: true,
        iat: decodedFresh.iat - 5,
      });
      await assertMiddlewareRejects({ auth: freshAfterWait });
    });

    it('does not silently create a fresh identity for an already bound merchant', async () => {
      currentSsoMerchant = { id: randomUUID(), name: 'Studio' };
      await db.organization.create({
        data: {
          name: 'Original Studio',
          browserPublishing: { create: { merchantId: currentSsoMerchant.id } },
        },
      });
      const response = await postJson('/auth/sso', { auth_code: randomUUID() });
      expect(response.status).toBe(400);
      expect(response.headers.has('auth')).toBe(false);
      expect(response.headers.has('showorg')).toBe(false);
    });

    it('rejects a workspace bound to a different merchant even with a valid older session', async () => {
      currentSsoMerchant = { id: randomUUID(), name: 'Studio' };
      const first = await postJson('/auth/sso', { auth_code: randomUUID() });
      expect(first.status).toBe(200);
      const org = first.headers.get('showorg')!;
      await db.browserPublishingMerchant.create({
        data: { organizationId: org, merchantId: randomUUID(), enabled: false },
      });
      const next = await postJson(
        '/auth/sso',
        { auth_code: randomUUID() },
        { auth: first.headers.get('auth')!, showorg: org }
      );
      expect(next.status).toBe(400);
      expect(next.headers.has('auth')).toBe(false);
      expect(next.headers.has('showorg')).toBe(false);
    });

    it('Scenario 5: merchant GENERIC SSO account keeps sessionsValidAfter NULL across tabs and blocks updatePassword', async () => {
      currentSsoMerchant = {
        id: `merchant-${randomUUID()}`,
        name: 'Shared Merchant Co',
      };
      const tab1Res = await postJson('/auth/sso', { auth_code: 'sso-tab-1' });
      expect(tab1Res.status).toBe(200);
      const tab1Jwt = tab1Res.headers.get('auth')!;

      await sleep(1150);

      const tab2Res = await postJson('/auth/sso', { auth_code: 'sso-tab-2' });
      expect(tab2Res.status).toBe(200);
      const tab2Jwt = tab2Res.headers.get('auth')!;

      const merchantUser = await db.user.findFirstOrThrow({
        where: {
          providerId: currentSsoMerchant.id,
          providerName: Provider.GENERIC,
        },
      });
      expect(merchantUser.sessionsValidAfter).toBeNull();

      // Both Tab 1 (earlier iat) and Tab 2 work concurrently.
      expect((await getSelf({ auth: tab1Jwt })).status).toBe(200);
      expect((await getSelf({ auth: tab2Jwt })).status).toBe(200);

      // Forgot password ignores GENERIC accounts; repository updatePassword rejects non-LOCAL rows.
      await postJson('/auth/forgot', { email: merchantUser.email });
      expect(sentEmails).toHaveLength(0);
      await expect(
        usersRepo.updatePassword(merchantUser.id, 'should-not-update', null)
      ).resolves.toBe(false);
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: merchantUser.id } }))
          .sessionsValidAfter
      ).toBeNull();
    });

    it('Scenario 6: admin impersonation survives target password change while admin own revocation line still applies', async () => {
      const admin = await seedLocalUser('admin-s6@example.test', 'admin-pw', {
        isSuperAdmin: true,
      });
      const merchant = await seedLocalUser(
        'merchant-s6@example.test',
        'merchant-pw'
      );

      const adminJwt = (
        await postJson('/auth/login', {
          email: admin.user.email,
          password: 'admin-pw',
          provider: 'LOCAL',
          providerToken: '',
        })
      ).headers.get('auth')!;
      const merchantOldJwt = (
        await postJson('/auth/login', {
          email: merchant.user.email,
          password: 'merchant-pw',
          provider: 'LOCAL',
          providerToken: '',
        })
      ).headers.get('auth')!;

      await sleep(1150);

      // Target merchant resets password.
      await postJson('/auth/forgot', { email: merchant.user.email });
      const merchantReset = sentEmails
        .at(-1)!
        .html.match(/\/auth\/forgot\/([^"]+)/)![1];
      expect(
        await (await postForgotReturn(merchantReset, 'merchant-pw-2')).json()
      ).toEqual({ reset: true });

      // Merchant's own old token is rejected, while admin's impersonation session survives.
      await assertMiddlewareRejects({ auth: merchantOldJwt });
      const impRes = await getSelf({
        auth: adminJwt,
        impersonate: merchant.userOrgId,
      });
      expect(impRes.status).toBe(200);
      const impBody = await impRes.json();
      expect(impBody.id).toBe(merchant.user.id);
      expect(impBody.impersonate).toBe(true);

      // Now revoke admin's own session via password reset -> admin's old token fails before impersonation.
      await postJson('/auth/forgot', { email: admin.user.email });
      const adminReset = sentEmails
        .at(-1)!
        .html.match(/\/auth\/forgot\/([^"]+)/)![1];
      expect(
        await (await postForgotReturn(adminReset, 'admin-pw-2')).json()
      ).toEqual({ reset: true });

      await assertMiddlewareRejects({
        auth: adminJwt,
        impersonate: merchant.userOrgId,
      });
      const deniedImp = await getSelf({
        auth: adminJwt,
        impersonate: merchant.userOrgId,
      });
      expect(deniedImp.status).toBe(401);
      expect(deniedImp.headers.get('logout')).toBe('true');
    });
  }
);
