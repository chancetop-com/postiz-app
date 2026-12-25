import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decode, sign, verify } from 'jsonwebtoken';
import { Provider } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import {
  AuthService,
  cancelBillingAndDeleteAccount,
} from '@gitroom/backend/services/auth/auth.service';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { canSeeBillingAccount } from '@gitroom/nestjs-libraries/database/prisma/organizations/billing-visibility';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { AgentGraphInsertService } from '@gitroom/nestjs-libraries/agent/agent.graph.insert.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';

describe('delete-account token helper (domain separation, 20m TTL, version binding)', () => {
  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', 'ticket-04-deletion-link-secret');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('signs a 20-minute HS256 token with independent HMAC domain key and verifies claims', () => {
    const validAfter = new Date('2026-12-24T09:00:00.123Z');
    const token = AuthChecker.signDeleteAccountToken('user-1', validAfter);

    const expectedKey = crypto
      .createHmac('sha256', 'ticket-04-deletion-link-secret')
      .update('postiz:user-auth:v1:delete-account')
      .digest();
    const raw = verify(token, expectedKey, {
      algorithms: ['HS256'],
      issuer: 'postiz',
      audience: 'delete-account',
    }) as Record<string, unknown>;

    expect(raw.sub).toBe('user-1');
    expect(raw.purpose).toBe('delete-account');
    expect(raw.deleteVersion).toBe(validAfter.getTime());
    expect((raw.exp as number) - (raw.iat as number)).toBe(20 * 60);

    const decoded = AuthChecker.verifyDeleteAccountToken(token);
    expect(decoded).toMatchObject({
      id: 'user-1',
      deleteVersion: validAfter.getTime(),
    });
    expect(decoded.exp - decoded.iat).toBe(20 * 60);
    expect(decode(token, { complete: true })?.header.alg).toBe('HS256');
  });

  it('rejects cross-purpose tokens and cannot be accepted by session, reset, or raw JWT verifiers', () => {
    const deleteToken = AuthChecker.signDeleteAccountToken('user-1', null);
    const resetToken = AuthChecker.signPasswordResetToken('user-1', null);
    const sessionToken = AuthChecker.signJWT({
      id: 'user-1',
      email: 'u@example.test',
      providerName: 'LOCAL',
      activated: true,
    });
    const upstreamStyleToken = sign(
      { id: 'user-1', type: 'delete-account', expires: new Date(Date.now() + 60_000).toISOString() },
      'ticket-04-deletion-link-secret',
      { algorithm: 'HS256', expiresIn: '24h' }
    );

    expect(() => AuthChecker.verifyJWT(deleteToken)).toThrow();
    expect(() => AuthChecker.verifySessionJWT(deleteToken)).toThrow();
    expect(() => AuthChecker.verifyPasswordResetToken(deleteToken)).toThrow();

    expect(() => AuthChecker.verifyDeleteAccountToken(resetToken)).toThrow();
    expect(() => AuthChecker.verifyDeleteAccountToken(sessionToken)).toThrow();
    expect(() => AuthChecker.verifyDeleteAccountToken(upstreamStyleToken)).toThrow();
  });

  it('rejects expired tokens strictly after 20 minutes', () => {
    const token = AuthChecker.signDeleteAccountToken('user-1', null);
    vi.advanceTimersByTime(20 * 60 * 1000 + 1000);
    expect(() => AuthChecker.verifyDeleteAccountToken(token)).toThrow();
  });
});

describe('AuthService deletion-link lifecycle and shared billing-cancellation helper (S-F-3)', () => {
  const buildAuth = (overrides?: {
    providerName?: Provider;
    email?: string;
    sessionsValidAfter?: Date | null;
    withPayment?: boolean;
  }) => {
    const state = {
      row: {
        id: 'user-del-1',
        email: overrides?.email ?? 'alice+tag@example.test',
        providerName: overrides?.providerName ?? Provider.LOCAL,
        timezoneName: 'Invalid/Zone',
        sessionsValidAfter: overrides?.sessionsValidAfter ?? null,
        deletedAt: null as Date | null,
      },
      ownedOrgs: [{ id: 'org-1' }],
      events: [] as string[],
    };
    const isAccountDeleted = vi.fn(async () => !!state.row.deletedAt);
    const userService = {
      getUserById: vi.fn(async (id: string) =>
        id === state.row.id && !state.row.deletedAt ? { ...state.row } : null
      ),
      isAccountDeleted,
      getDeleteAccountInfo: vi.fn(async () => ({
        hasSubscription: true,
        hasAdditionalMembers: false,
      })),
      getOrgsToDeleteForAccount: vi.fn(async () => state.ownedOrgs),
      deleteAccount: vi.fn(async () => {
        state.events.push('deleteAccount');
        state.row.deletedAt = new Date();
      }),
    };
    const paymentService =
      overrides?.withPayment === false
        ? undefined
        : {
            cancelAllSubscriptions: vi.fn(async (orgId: string) => {
              state.events.push(`cancel:${orgId}`);
            }),
          };
    const emailService = {
      sendEmailSync: vi.fn(async () => undefined),
    };
    const service = new AuthService(
      userService as never,
      {} as never,
      emailService as never,
      {} as never,
      {} as never,
      { lead: vi.fn() } as never,
      {} as never,
      paymentService as never
    );
    return { state, service, userService, paymentService, emailService, isAccountDeleted };
  };

  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', 'ticket-04-deletion-link-secret');
    vi.stubEnv('FRONTEND_URL', 'https://app.example.test/');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('sends a 20-minute link with HTML-escaped email and rejects Provider.GENERIC with 400', async () => {
    const html = buildAuth({ email: 'a<script>&"\'@example.test' });
    await html.service.sendDeletionLink(html.state.row as never);

    expect(html.emailService.sendEmailSync).toHaveBeenCalledTimes(1);
    const [to, subject, body] = html.emailService.sendEmailSync.mock.calls[0] as unknown as string[];
    expect(to).toBe('a<script>&"\'@example.test');
    expect(subject).toBe('Confirm your account deletion');
    expect(body).toContain('20 minutes');
    expect(body).not.toContain('24 hours');
    expect(body).toContain('a&lt;script&gt;&amp;&quot;&#39;@example.test');
    expect(body).not.toContain('<script>');
    expect(body).toContain('https://app.example.test/delete-account/');

    const generic = buildAuth({ providerName: Provider.GENERIC, email: 'm@sso.merchant' });
    await expect(generic.service.sendDeletionLink(generic.state.row as never)).rejects.toMatchObject({
      status: 400,
    });
    expect(generic.emailService.sendEmailSync).not.toHaveBeenCalled();
  });

  it('returns metadata for a valid token and uniform non-oracle { deleted: false, valid: false } otherwise', async () => {
    const { state, service, emailService, isAccountDeleted } = buildAuth();
    await service.sendDeletionLink(state.row as never);
    const body = (emailService.sendEmailSync.mock.calls[0] as unknown as string[])[2];
    const token = body.match(/\/delete-account\/([^"]+)/)![1];

    const valid = await service.getDeletionLink(token);
    expect(valid).toEqual({
      deleted: false,
      valid: true,
      expires: new Date('2026-12-24T10:20:00.000Z').toISOString(),
      email: 'alice+tag@example.test',
      providerName: Provider.LOCAL,
      hasSubscription: true,
      hasAdditionalMembers: false,
    });

    // Forged & cross-purpose tokens return uniform invalid payload
    expect(await service.getDeletionLink('not-a-jwt')).toEqual({ deleted: false, valid: false });
    expect(
      await service.getDeletionLink(AuthChecker.signPasswordResetToken(state.row.id, null))
    ).toEqual({ deleted: false, valid: false });

    // Password change / reactivation (sessionsValidAfter bumped) invalidates the link
    state.row.sessionsValidAfter = new Date('2026-12-24T10:05:00.000Z');
    expect(await service.getDeletionLink(token)).toEqual({ deleted: false, valid: false });
    state.row.sessionsValidAfter = null;

    // Expired token returns { deleted: false, valid: false } (never exposes deleted: true)
    vi.advanceTimersByTime(20 * 60 * 1000 + 1000);
    state.row.deletedAt = new Date();
    expect(await service.getDeletionLink(token)).toEqual({ deleted: false, valid: false });
    expect(isAccountDeleted).not.toHaveBeenCalled();
  });

  it('deletes once after cancelling billing, rejects replay and GENERIC tokens, and fails closed without PaymentService', async () => {
    const { state, service, emailService, isAccountDeleted } = buildAuth();
    await service.sendDeletionLink(state.row as never);
    const body = (emailService.sendEmailSync.mock.calls[0] as unknown as string[])[2];
    const token = body.match(/\/delete-account\/([^"]+)/)![1];

    await service.deleteAccountFromLink(token);
    expect(state.events).toEqual(['cancel:org-1', 'deleteAccount']);

    // Replay returns 400 and status check never leaks deleted: true
    expect(await service.getDeletionLink(token)).toEqual({ deleted: false, valid: false });
    await expect(service.deleteAccountFromLink(token)).rejects.toMatchObject({ status: 400 });
    expect(isAccountDeleted).not.toHaveBeenCalled();

    // Shared helper fails closed when payment service is omitted and orgs exist
    const noPay = buildAuth({ withPayment: false });
    await expect(
      cancelBillingAndDeleteAccount(noPay.userService as never, noPay.paymentService, noPay.state.row.id)
    ).rejects.toMatchObject({ status: 400 });
    expect(noPay.state.row.deletedAt).toBeNull();

    // GENERIC token crafted out-of-band is still refused
    const generic = buildAuth({ providerName: Provider.GENERIC, email: 'm@sso.merchant' });
    const genericToken = AuthChecker.signDeleteAccountToken(generic.state.row.id, null);
    expect(await generic.service.getDeletionLink(genericToken)).toEqual({
      deleted: false,
      valid: false,
    });
    await expect(generic.service.deleteAccountFromLink(genericToken)).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe('UsersController impersonation, orgName, deletion-link auth, and optional chaining (S-F-3, S-F-9, S-M2, S-V3)', () => {
  const buildController = () => {
    const events: string[] = [];
    const sendDeletionLink = vi.fn(async () => undefined);
    const canSeeApiKey = vi.fn(async (_orgId: string, isSuperAdmin: boolean, role: string) =>
      role === 'SUPERADMIN' || (role === 'ADMIN' && isSuperAdmin)
    );
    const userService = {
      getOrgsToDeleteForAccount: vi.fn(async () => [{ id: 'org-owned' }]),
      deleteAccount: vi.fn(async () => {
        events.push('deleteAccount');
      }),
    };
    const paymentService = {
      cancelAllSubscriptions: vi.fn(async (orgId: string) => {
        events.push(`cancel:${orgId}`);
      }),
    };
    // Intentionally leave AuthService without cancelBillingAndDeleteAccount to
    // prove UsersController.deleteAccount stays compatible with tests (e.g.
    // direct-message-deletion.test.ts) that do not wire AuthService.
    const authService = { sendDeletionLink };
    const controller = new UsersController(
      {} as never,
      paymentService as never,
      authService as never,
      { canSeeApiKey } as never,
      userService as never,
      {} as never
    );
    return { controller, sendDeletionLink, canSeeApiKey, userService, paymentService, events };
  };

  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', 'ticket-04-deletion-link-secret');
    vi.stubEnv('CHATBASE_TOKEN', 'chatbase-secret');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const adminSessionToken = () =>
    AuthChecker.signJWT({
      id: 'admin-1',
      email: 'admin@example.test',
      providerName: Provider.LOCAL,
      activated: true,
    });

  it('returns orgName on GET /user/self, tolerates missing req.cookies, and preserves canSeeApiKey/canSeeBillingAccount', async () => {
    const { controller, canSeeApiKey } = buildController();
    const self = await controller.getSelf(
      { id: 'u1', email: 'u1@example.test', providerName: Provider.LOCAL, isSuperAdmin: false } as never,
      {
        id: 'org-1',
        name: 'Acme Workspace',
        apiKey: 'secret-api-key',
        users: [{ role: 'ADMIN' }],
      } as never,
      { headers: { impersonate: 'uo-1' } } as never // req.cookies intentionally undefined
    );

    expect(self.orgId).toBe('org-1');
    expect(self.orgName).toBe('Acme Workspace');
    expect(self.impersonate).toBe(true);
    expect(self.providerName).toBe(Provider.LOCAL);
    expect(self.publicApi).toBe(''); // non-superadmin admin in superadmin org
    expect(canSeeApiKey).toHaveBeenCalledWith('org-1', false, 'ADMIN');

    expect(canSeeBillingAccount(false, 'USER')).toBe(false);
    expect(canSeeBillingAccount(false, 'ADMIN')).toBe(true);
    expect(canSeeBillingAccount(false, 'SUPERADMIN')).toBe(true);
    expect(canSeeBillingAccount(true, 'USER')).toBe(true);

    const userChatbase = await controller.getChatbaseToken(
      { id: 'u1', email: 'u1@example.test', isSuperAdmin: false } as never,
      { id: 'org-1', name: 'Acme', paymentId: 'cus_123', users: [{ role: 'USER' }] } as never
    );
    const adminChatbase = await controller.getChatbaseToken(
      { id: 'a1', email: 'a1@example.test', isSuperAdmin: false } as never,
      { id: 'org-1', name: 'Acme', paymentId: 'cus_123', users: [{ role: 'ADMIN' }] } as never
    );
    expect(decode(userChatbase.token)).not.toHaveProperty('stripe_accounts');
    expect(decode(adminChatbase.token)).toMatchObject({
      stripe_accounts: [{ label: 'Acme', stripe_id: 'cus_123' }],
    });
  });

  it('authorizes send-deletion-link header-first, tolerates missing req.cookies, and hard-rejects GENERIC with 400', async () => {
    const { controller, sendDeletionLink } = buildController();
    const targetUser = {
      id: 'target-1',
      email: 'target@example.test',
      providerName: Provider.LOCAL,
      isSuperAdmin: true, // set by AuthMiddleware during impersonation
    };

    // Valid impersonation via header only (req.cookies undefined)
    await controller.sendDeletionLink(
      targetUser as never,
      'target-1',
      { headers: { auth: adminSessionToken(), impersonate: 'uo-target' } } as never
    );
    expect(sendDeletionLink).toHaveBeenCalledWith(targetUser);

    // Rejects Provider.GENERIC shared merchant account with 400
    sendDeletionLink.mockClear();
    await expect(
      controller.sendDeletionLink(
        { ...targetUser, providerName: Provider.GENERIC, email: 'm@sso.merchant' } as never,
        'target-1',
        { headers: { auth: adminSessionToken(), impersonate: 'uo-target' }, cookies: {} } as never
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(sendDeletionLink).not.toHaveBeenCalled();

    // Rejects conflicting header/cookie auth (adminId === null) and self-targeting
    await expect(
      controller.sendDeletionLink(
        targetUser as never,
        'target-1',
        {
          headers: { auth: adminSessionToken(), impersonate: 'uo-target' },
          cookies: {
            auth: AuthChecker.signJWT({
              id: 'other-user',
              email: 'other@example.test',
              providerName: Provider.LOCAL,
              activated: true,
            }),
          },
        } as never
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it('delete-account tolerates undefined req.cookies and uses shared cancelBillingAndDeleteAccount helper', async () => {
    const { controller, events } = buildController();
    const response = { header: vi.fn(), status: vi.fn().mockReturnThis(), send: vi.fn() };
    await controller.deleteAccount(
      { id: 'u-del', isSuperAdmin: false } as never,
      { headers: {} } as never, // req.cookies undefined
      response as never
    );
    expect(events).toEqual(['cancel:org-owned', 'deleteAccount']);
    expect(response.header).toHaveBeenCalledWith('logout', 'true');
  });
});

describe('PublicController deletion-link endpoints, 30/hour/IP throttling, and modifySubscription claim checks (S-F-3)', () => {
  const startServer = async () => {
    const getDeletionLink = vi.fn(async (token: string) =>
      token === 'good-token'
        ? {
            deleted: false,
            valid: true,
            expires: '2026-12-24T10:20:00.000Z',
            email: 'alice@example.test',
            providerName: Provider.LOCAL,
            hasSubscription: false,
            hasAdditionalMembers: false,
          }
        : { deleted: false, valid: false }
    );
    const deleteAccountFromLink = vi.fn(async (token: string) => {
      if (token !== 'good-token') {
        const { HttpException } = await import('@nestjs/common');
        throw new HttpException('expired', 400);
      }
    });
    const modifySubscriptionByOrg = vi.fn(async () => undefined);

    const mod = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [{ ttl: 3600000, limit: 90 }],
        }),
      ],
      controllers: [PublicController],
      providers: [
        { provide: TrackService, useValue: {} },
        { provide: AgentGraphInsertService, useValue: {} },
        { provide: PostsService, useValue: {} },
        { provide: SubscriptionService, useValue: { modifySubscriptionByOrg } },
        { provide: AutomationService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: MediaService, useValue: {} },
        { provide: AuthService, useValue: { getDeletionLink, deleteAccountFromLink } },
      ],
    }).compile();

    const app = mod.createNestApplication({ logger: false });
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl();
    return { app, url, getDeletionLink, deleteAccountFromLink, modifySubscriptionByOrg };
  };

  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', 'ticket-04-deletion-link-secret');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('throttles both deletion-link endpoints at 30 requests/hour/IP via real IP', async () => {
    const server = await startServer();
    try {
      for (const endpoint of ['/public/delete-account-link', '/public/delete-account-link/delete']) {
        for (let i = 0; i < 30; i++) {
          const res = await fetch(`${server.url}${endpoint}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': '203.0.113.10',
            },
            body: JSON.stringify({ token: 'good-token' }),
          });
          expect([200, 201]).toContain(res.status);
        }
        const blocked = await fetch(`${server.url}${endpoint}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '203.0.113.10',
          },
          body: JSON.stringify({ token: 'good-token' }),
        });
        expect(blocked.status).toBe(429);

        // Distinct IP is still allowed
        const otherIp = await fetch(`${server.url}${endpoint}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '203.0.113.11',
          },
          body: JSON.stringify({ token: 'good-token' }),
        });
        expect([200, 201]).toContain(otherIp.status);
      }
    } finally {
      await server.app.close();
    }
  });

  it('rejects cross-purpose tokens carrying purpose or type in POST /public/modify-subscription', async () => {
    const server = await startServer();
    try {
      const validParams = AuthChecker.signJWT({ orgId: 'org-1', billing: 'PRO' });
      const withPurpose = AuthChecker.signJWT({
        orgId: 'org-1',
        billing: 'PRO',
        purpose: 'delete-account',
      });
      const withType = AuthChecker.signJWT({
        orgId: 'org-1',
        billing: 'PRO',
        type: 'delete-account',
      });

      const rejectedPurpose = await fetch(`${server.url}/public/modify-subscription`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ params: withPurpose }),
      });
      expect(await rejectedPurpose.json()).toEqual({ success: false });

      const rejectedType = await fetch(`${server.url}/public/modify-subscription`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ params: withType }),
      });
      expect(await rejectedType.json()).toEqual({ success: false });
      expect(server.modifySubscriptionByOrg).not.toHaveBeenCalled();

      const accepted = await fetch(`${server.url}/public/modify-subscription`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ params: validParams }),
      });
      expect(await accepted.json()).toEqual({ success: true });
      expect(server.modifySubscriptionByOrg).toHaveBeenCalledWith('org-1', expect.any(Number), 'PRO');
    } finally {
      await server.app.close();
    }
  });
});
