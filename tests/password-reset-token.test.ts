import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decode, sign, verify } from 'jsonwebtoken';
import crypto from 'crypto';
import dayjs from 'dayjs';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { Provider } from '@prisma/client';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';

const user = {
  id: 'user-reset',
  email: 'reset@example.test',
  providerName: Provider.LOCAL,
  activated: true,
  isSuperAdmin: false,
};
const now = new Date('2026-11-13T04:00:00Z');
const emptyAttribution = { lead: vi.fn() };
const legacyReset = () => sign(
  { id: user.id, expires: dayjs(now).add(20, 'minutes').format('YYYY-MM-DD HH:mm:ss') },
  process.env.JWT_SECRET!
);

const resetBody = (token: string, password = 'new-password') => ({
  token,
  password,
  repeatPassword: password,
});

const build = () => {
  const row = { ...user, sessionsValidAfter: null as Date | null };
  // Keep the repository's conditional write and return value. PostgreSQL
  // concurrency is exercised separately in session-revocation-db.
  const updateMany = vi.fn(async ({ where, data }) => {
    if (
      where.id !== row.id ||
      where.sessionsValidAfter?.getTime() !== row.sessionsValidAfter?.getTime()
    ) {
      return { count: 0 };
    }
    Object.assign(row, data);
    return { count: 1 };
  });
  const repository = new UsersRepository(
    { model: { user: { updateMany } } } as never,
    undefined!
  );
  const users = {
    getUserByEmail: vi.fn(async (email: string) =>
      email === row.email ? { ...row } : null
    ),
    getUserById: vi.fn(async (id: string) =>
      id === row.id ? { ...row } : null
    ),
    updatePassword: vi.fn(repository.updatePassword.bind(repository)),
  };
  const organizations = {
    getOrgsByUserId: vi.fn().mockResolvedValue([
      { id: 'org-first', apiKey: 'key-first', users: [{ disabled: false }] },
      { id: 'org-chosen', apiKey: 'key-chosen', users: [{ disabled: false }] },
    ]),
    getUserOrg: vi.fn(),
  };
  const email = { sendEmailSync: vi.fn() };
  const service = new AuthService(
    users as never,
    organizations as never,
    email as never,
    {} as never,
    {} as never,
    emptyAttribution as never
  );
  const middleware = new AuthMiddleware(organizations as never, users as never);
  const controller = new AuthController(service, email as never);
  const issueReset = async () => {
    await service.forgot(user.email);
    const message = email.sendEmailSync.mock.calls.at(-1)![2] as string;
    return message.match(/\/auth\/forgot\/([^\"]+)/)![1];
  };
  const request = (auth: string, cookies = false, extraHeaders = {}) => {
    const req: any = {
      headers: { ...(cookies ? {} : { auth }), ...extraHeaders },
      cookies: cookies ? { auth } : {},
    };
    const next = vi.fn();
    const response = { header: vi.fn(), cookie: vi.fn() };
    return {
      req,
      next,
      response,
      run: () => middleware.use(req, response as never, next),
    };
  };
  return {
    users,
    updateMany,
    organizations,
    service,
    controller,
    issueReset,
    request,
  };
};

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', 'password-reset-regression-secret');
  vi.stubEnv('FRONTEND_URL', 'https://postiz.example.test');
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('password reset tokens cannot become login sessions', () => {
  it.each([false, true])(
    'rejects a newly issued reset token (cookie=%s)',
    async (cookie) => {
      const { issueReset, request, users } = build();
      const call = request(await issueReset(), cookie);
      await expect(call.run()).rejects.toMatchObject({ status: 403 });
      expect(call.next).not.toHaveBeenCalled();
      expect(users.getUserById).not.toHaveBeenCalled();
    }
  );

  it.each([false, true])(
    'rejects a new expired reset token (cookie=%s)',
    async (cookie) => {
      const { issueReset, request } = build();
      const token = await issueReset();
      vi.setSystemTime(new Date(now.getTime() + 20 * 60 * 1000));
      await expect(request(token, cookie).run()).rejects.toMatchObject({
        status: 403,
      });
    }
  );

  it('rejects an unexpired legacy reset as a session on both transports', async () => {
    const { request, users } = build();
    const token = legacyReset();
    for (const cookie of [false, true]) {
      await expect(request(token, cookie).run()).rejects.toMatchObject({ status: 403 });
    }
    expect(users.getUserById).not.toHaveBeenCalled();
  });

  it('rejects a reset token even if it includes user-shaped claims', async () => {
    const { request } = build();
    const token = AuthChecker.signJWT({
      ...user,
      expires: '2099-01-01 00:00:00',
    });
    await expect(request(token).run()).rejects.toMatchObject({ status: 403 });
  });

  it.each([
    {
      id: user.id,
      email: user.email,
      orgId: 'org-first',
      role: 'ADMIN',
      timeLimit: '2099-01-01',
    },
    { id: user.id, apiKey: 'provisioning-key', provider: 'GENERIC' },
    { ...user, purpose: 'oauth-state' },
  ])('rejects a signed token for a different purpose: %j', async (claims) => {
    const { request } = build();
    await expect(
      request(AuthChecker.signJWT(claims)).run()
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('reset endpoint validates purpose and expiry', () => {
  it('signs the new link with HS256, the derived reset key and the full claim set', async () => {
    const { issueReset } = build();
    const token = await issueReset();
    const decoded = decode(token, { complete: true })!;
    expect(decoded.header.alg).toBe('HS256');
    expect(() =>
      verify(token, process.env.JWT_SECRET!, { algorithms: ['HS256'] })
    ).toThrow();

    const resetKey = crypto
      .createHmac('sha256', process.env.JWT_SECRET!)
      .update('postiz:user-auth:v1:password-reset')
      .digest();
    const payload = verify(token, resetKey, {
      algorithms: ['HS256'],
      issuer: 'postiz',
      audience: 'password-reset',
    }) as Record<string, unknown>;
    expect(payload).toMatchObject({
      purpose: 'password-reset',
      sub: user.id,
      iss: 'postiz',
      aud: 'password-reset',
    });
    // Standard exp, not the legacy custom `expires` field: twenty minutes flat.
    expect(payload.exp as number).toBe((payload.iat as number) + 20 * 60);
    expect(payload).not.toHaveProperty('expires');
  });

  it.each([
    ['one second before expiry', 20 * 60 - 1, true],
    ['exactly at expiry', 20 * 60, false],
    ['one second after expiry', 20 * 60 + 1, false],
  ])(
    'handles a new reset link %s',
    async (_label, offsetSeconds, accepted) => {
      const { issueReset, controller, users } = build();
      const token = await issueReset();
      vi.setSystemTime(new Date(now.getTime() + offsetSeconds * 1000));
      await expect(
        controller.forgotReturn(resetBody(token))
      ).resolves.toEqual({ reset: accepted });
      expect(users.updatePassword).toHaveBeenCalledTimes(accepted ? 1 : 0);
    }
  );

  it('rejects a still-valid legacy reset without changing the password', async () => {
    const { controller, users } = build();
    await expect(
      controller.forgotReturn(resetBody(legacyReset()))
    ).resolves.toEqual({ reset: false });
    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it('does not report success if the reset lost the conditional write', async () => {
    const { issueReset, controller, updateMany } = build();
    updateMany.mockResolvedValueOnce({ count: 0 });
    const token = await issueReset();
    await expect(
      controller.forgotReturn(resetBody(token))
    ).resolves.toEqual({ reset: false });
    expect(updateMany).toHaveBeenCalledOnce();
  });

  it('accepts an in-flight domain-separated reset without a version only once', async () => {
    const { controller } = build();
    const resetKey = crypto
      .createHmac('sha256', process.env.JWT_SECRET!)
      .update('postiz:user-auth:v1:password-reset')
      .digest();
    const token = sign({ purpose: 'password-reset' }, resetKey, {
      algorithm: 'HS256',
      issuer: 'postiz',
      audience: 'password-reset',
      subject: user.id,
      expiresIn: 1200,
    });
    const redeem = () => controller.forgotReturn(resetBody(token));
    await expect(redeem()).resolves.toEqual({ reset: true });
    await expect(redeem()).resolves.toEqual({ reset: false });
  });

  it('rejects reuse during the exact issuance second', async () => {
    const { issueReset, controller } = build();
    const token = await issueReset();
    const redeem = () => controller.forgotReturn(resetBody(token));
    await expect(redeem()).resolves.toEqual({ reset: true });
    await expect(redeem()).resolves.toEqual({ reset: false });
  });

  it('allows a new reset link once within 20 minutes and rejects a second redemption', async () => {
    const { issueReset, controller, users } = build();
    const token = await issueReset();
    vi.setSystemTime(new Date(now.getTime() + 5 * 1000));

    await expect(
      controller.forgotReturn(resetBody(token, 'new-password-1'))
    ).resolves.toEqual({ reset: true });
    await expect(
      controller.forgotReturn(resetBody(token, 'new-password-2'))
    ).resolves.toEqual({ reset: false });
    expect(users.updatePassword).toHaveBeenCalledTimes(1);
  });

  it.each([
    { id: user.id },
    { ...user },
    { id: user.id, expires: '2099-01-01 00:00:00', purpose: 'session' },
  ])('rejects an ordinary signed token as a reset: %j', async (claims) => {
    const { controller, users } = build();
    await expect(
      controller.forgotReturn(resetBody(AuthChecker.signJWT(claims)))
    ).resolves.toEqual({ reset: false });
    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it('rejects a correctly shaped reset from a different signing key', async () => {
    const { controller, users, issueReset } = build();
    const token = await issueReset();
    vi.stubEnv('JWT_SECRET', 'rotated-test-secret');
    await expect(
      controller.forgotReturn(resetBody(token))
    ).resolves.toEqual({ reset: false });
    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it.each(['purpose', 'issuer', 'audience', 'expiry', 'subject', 'algorithm'])(
    'rejects a new token with invalid %s',
    async (invalid) => {
      const { controller, users } = build();
      const key = crypto
        .createHmac('sha256', process.env.JWT_SECRET!)
        .update('postiz:user-auth:v1:password-reset')
        .digest();
      const token = sign(
        {
          purpose: invalid === 'purpose' ? 'session' : 'password-reset',
          ...(invalid === 'expiry' ? {} : { exp: now.getTime() / 1000 + 1200 }),
        },
        key,
        {
          algorithm: invalid === 'algorithm' ? 'HS384' : 'HS256',
          issuer: invalid === 'issuer' ? 'other' : 'postiz',
          audience: invalid === 'audience' ? 'session' : 'password-reset',
          subject: invalid === 'subject' ? '' : user.id,
        }
      );
      await expect(
        controller.forgotReturn(resetBody(token))
      ).resolves.toEqual({ reset: false });
      expect(users.updatePassword).not.toHaveBeenCalled();
    }
  );
});

describe('existing session compatibility', () => {
  it.each(Object.values(Provider))(
    'preserves the full-User session format used by the old commits for %s',
    async (providerName) => {
      const { request } = build();
      // Both f042c177 and 6fdf7cb5 sign the User object, minus its password.
      const token = sign({ ...user, providerName }, process.env.JWT_SECRET!);
      const call = request(token, false, { showorg: 'org-chosen' });
      await call.run();
      expect(call.req.org.id).toBe('org-chosen');
      expect(call.next).toHaveBeenCalledOnce();
      expect(call.response.cookie).not.toHaveBeenCalled();
    }
  );

  it('accepts a current session from the same signJwt path used by SSO and OAuth with a 365d expiry', async () => {
    const { service, request } = build();
    const token = await service.signJwt({
      ...user,
      password: 'hash',
      iat: 1000,
      exp: 2000,
    } as never);
    const call = request(token);
    await call.run();
    expect(call.req.user.id).toBe(user.id);
    const decoded = decode(token) as Record<string, unknown>;
    expect(decoded).not.toHaveProperty('password');
    expect(decoded.iat).toBe(Math.floor(now.getTime() / 1000));
    expect(decoded.exp).toBe(
      Math.floor(now.getTime() / 1000) + 365 * 24 * 60 * 60
    );
  });

  it('rejects session tokens issued before sessionsValidAfter while passing no-exp historical tokens when null', async () => {
    const { service, controller, request, users } = build();
    const noExpToken = AuthChecker.signJWT({ ...user });
    const oldSessionToken = await service.signJwt({ ...user } as never);

    // Pre-upgrade NULL sessionsValidAfter: historical no-exp token passes.
    await expect(request(noExpToken).run()).resolves.toBeUndefined();
    expect(
      AuthChecker.verifySessionJWT(oldSessionToken)
    ).toEqual({ id: user.id, iat: Math.floor(now.getTime() / 1000) });

    // Advance 5 seconds, redeem a reset link -> sessionsValidAfter is written.
    vi.setSystemTime(new Date(now.getTime() + 5 * 1000));
    await expect(
      controller.forgotReturn(
        resetBody(AuthChecker.signPasswordResetToken(user.id), 'rotated-password')
      )
    ).resolves.toEqual({ reset: true });

    // Prior no-exp and 365d tokens (header & cookie) are now rejected with 403.
    await expect(request(noExpToken, false).run()).rejects.toMatchObject({
      status: 403,
    });
    await expect(request(oldSessionToken, false).run()).rejects.toMatchObject({
      status: 403,
    });
    await expect(request(oldSessionToken, true).run()).rejects.toMatchObject({
      status: 403,
    });

    // A token without iat is also rejected once sessionsValidAfter is non-null.
    const noIatToken = sign(
      { ...user },
      process.env.JWT_SECRET!,
      { algorithm: 'HS256', noTimestamp: true }
    );
    await expect(request(noIatToken).run()).rejects.toMatchObject({
      status: 403,
    });

    // Fresh token issued at/after sessionsValidAfter passes.
    const freshToken = await service.signJwt({ ...user } as never);
    const freshCall = request(freshToken);
    await freshCall.run();
    expect(freshCall.next).toHaveBeenCalledOnce();

    // Activation token (activated: false) is rejected as a session even in the same second.
    const activationToken = AuthChecker.signJWT({ ...user, activated: false });
    const callsBefore = users.getUserById.mock.calls.length;
    await expect(request(activationToken).run()).rejects.toMatchObject({
      status: 403,
    });
    expect(users.getUserById.mock.calls.length).toBe(callsBefore);
  });

  it('keeps an admin impersonation session alive across target password change while checking admin revocation line', async () => {
    const adminUser = {
      id: 'admin-imp',
      email: 'admin@example.test',
      providerName: Provider.GENERIC,
      activated: true,
      isSuperAdmin: true,
      sessionsValidAfter: null as Date | null,
    };
    const targetUser = {
      id: 'target-local',
      email: 'target@example.test',
      providerName: Provider.LOCAL,
      activated: true,
      isSuperAdmin: false,
      sessionsValidAfter: new Date(now.getTime() + 60 * 1000),
    };
    const users = {
      getUserById: vi.fn(async (id: string) =>
        id === adminUser.id ? adminUser : targetUser
      ),
    };
    const organizations = {
      getOrgsByUserId: vi.fn(),
      getUserOrg: vi.fn(async () => ({
        user: { ...targetUser },
        organization: {
          id: 'org-target',
          apiKey: 'k-target',
          paymentId: null,
          users: [{ userId: targetUser.id, disabled: false, role: 'SUPERADMIN' }],
        },
      })),
    };
    const middleware = new AuthMiddleware(organizations as never, users as never);
    const adminToken = AuthChecker.signJWT(adminUser);

    const runImp = async () => {
      const req: any = {
        headers: { auth: adminToken, impersonate: 'uo-target' },
        cookies: {},
      };
      const next = vi.fn();
      await middleware.use(
        req,
        { header: vi.fn(), cookie: vi.fn() } as never,
        next
      );
      return { req, next };
    };

    // Target user's sessionsValidAfter is in the future, yet admin impersonation survives.
    const { req, next } = await runImp();
    expect(next).toHaveBeenCalledOnce();
    expect(req.user.id).toBe(targetUser.id);

    // When admin's own sessionsValidAfter moves past adminToken's iat, admin is rejected before impersonation.
    adminUser.sessionsValidAfter = new Date(now.getTime() + 5 * 1000);
    await expect(runImp()).rejects.toMatchObject({ status: 403 });
  });

  it('uses current database activation and privileges rather than old JWT claims', async () => {
    const { request, users, organizations } = build();
    const call = request(
      AuthChecker.signJWT({ ...user, isSuperAdmin: true }),
      false,
      { impersonate: 'target' }
    );
    await call.run();
    expect(organizations.getUserOrg).not.toHaveBeenCalled();
    users.getUserById.mockResolvedValueOnce({ ...user, activated: false, sessionsValidAfter: null });
    await expect(
      request(AuthChecker.signJWT(user)).run()
    ).rejects.toMatchObject({ status: 403 });
  });

  it('resolves a pre-upgrade session into the database user, organisation and role', async () => {
    const { request, organizations } = build();
    organizations.getOrgsByUserId.mockResolvedValueOnce([
      {
        id: 'org-chosen',
        apiKey: 'key-chosen',
        users: [{ disabled: false, role: 'ADMIN' }],
      },
    ]);
    // The old session carries claims; the request must use the database values.
    const call = request(
      AuthChecker.signJWT({ ...user, isSuperAdmin: true, role: 'SUPERADMIN' }),
      false,
      { showorg: 'org-chosen' }
    );
    await call.run();
    expect(call.req.user).toMatchObject({
      id: user.id,
      email: user.email,
      providerName: user.providerName,
    });
    expect(call.req.org).toMatchObject({
      id: 'org-chosen',
      users: [{ role: 'ADMIN' }],
    });
    expect(call.next).toHaveBeenCalledOnce();
  });
});

describe('the original administrator lookup accepts only real sessions', () => {
  // POST /user/switch reads the signing-in administrator from the request
  // token (the request user is the impersonated account), so it exposes
  // getRequestUserId to both transports.
  const buildSwitch = () => {
    const switchUser = vi.fn().mockResolvedValue({
      kept: { id: 'impersonated-user' },
      switched: { id: 'target-user' },
    });
    const syncCustomerEmailsAfterSwitch = vi.fn();
    const controller = new UsersController(
      {} as never,
      { syncCustomerEmailsAfterSwitch } as never,
      {} as never,
      {} as never,
      { switchUser } as never,
      {} as never
    );
    const impersonated = {
      ...user,
      id: 'impersonated-user',
      isSuperAdmin: true,
    };
    const switchTo = (auth: string, cookies = false) =>
      controller.switchUser(
        impersonated as never,
        'target-user',
        {
          headers: cookies ? {} : { auth },
          cookies: cookies ? { auth } : {},
        } as never
      );
    return { switchUser, syncCustomerEmailsAfterSwitch, switchTo };
  };

  it.each([false, true])(
    'resolves the administrator from a real session (cookie=%s)',
    async (cookie) => {
      const { switchUser, switchTo } = buildSwitch();
      await expect(switchTo(AuthChecker.signJWT(user), cookie)).resolves.toEqual({
        success: true,
      });
      expect(switchUser).toHaveBeenCalledWith(
        'impersonated-user',
        'target-user',
        user.id
      );
    }
  );

  it.each([false, true])(
    'rejects a newly issued reset token (cookie=%s)',
    async (cookie) => {
      const { issueReset } = build();
      const { switchUser, switchTo } = buildSwitch();
      await expect(switchTo(await issueReset(), cookie)).rejects.toMatchObject({
        message: 'Invalid user to switch to',
        status: 400,
      });
      expect(switchUser).not.toHaveBeenCalled();
    }
  );

  it.each([false, true])(
    'rejects an expired new reset token (cookie=%s)',
    async (cookie) => {
      const { issueReset } = build();
      const token = await issueReset();
      vi.setSystemTime(new Date(now.getTime() + 20 * 60 * 1000));
      const { switchUser, switchTo } = buildSwitch();
      await expect(switchTo(token, cookie)).rejects.toMatchObject({
        message: 'Invalid user to switch to',
        status: 400,
      });
      expect(switchUser).not.toHaveBeenCalled();
    }
  );

  it('rejects an unexpired legacy reset for account switches on both transports', async () => {
    const { switchUser, switchTo } = buildSwitch();
    const token = legacyReset();
    for (const cookie of [false, true]) {
      await expect(switchTo(token, cookie)).rejects.toMatchObject({
        message: 'Invalid user to switch to',
        status: 400,
      });
    }
    expect(switchUser).not.toHaveBeenCalled();
  });

  it('rejects a reset-shaped token that also carries full user claims', async () => {
    const { switchUser, switchTo } = buildSwitch();
    const token = AuthChecker.signJWT({
      ...user,
      expires: dayjs().add(20, 'minutes').format('YYYY-MM-DD HH:mm:ss'),
    });
    await expect(switchTo(token)).rejects.toMatchObject({
      message: 'Invalid user to switch to',
      status: 400,
    });
    expect(switchUser).not.toHaveBeenCalled();
  });
});
