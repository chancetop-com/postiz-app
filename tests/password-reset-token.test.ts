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

const user = {
  id: 'user-reset',
  email: 'reset@example.test',
  providerName: Provider.LOCAL,
  activated: true,
  isSuperAdmin: false,
};
const now = new Date('2026-11-13T04:00:00Z');
// bcrypt hashing is deliberately slow; one pre-upgrade password hash is enough
// for every login assertion in this file.
const oldPasswordHash = AuthChecker.hashPassword('old-password');
const emptyAttribution = { lead: vi.fn() };

const build = () => {
  const password = { hash: oldPasswordHash };
  const users = {
    getUserByEmail: vi.fn(async () => ({ ...user, password: password.hash })),
    getUserById: vi.fn(async () => ({ ...user, password: password.hash })),
    updatePassword: vi.fn(async (_id: string, value: string) => {
      // Mirror UsersRepository.updatePassword, which hashes before writing.
      password.hash = AuthChecker.hashPassword(value);
      return { id: user.id };
    }),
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

  it.each([-60, 0, 20])(
    'rejects legacy reset tokens with expiry offset %s minutes',
    async (minutes) => {
      const { request, users } = build();
      const token = AuthChecker.signJWT({
        id: user.id,
        expires: dayjs().add(minutes, 'minutes').format('YYYY-MM-DD HH:mm:ss'),
      });
      for (const cookie of [false, true]) {
        await expect(request(token, cookie).run()).rejects.toMatchObject({
          status: 403,
        });
      }
      expect(users.getUserById).not.toHaveBeenCalled();
    }
  );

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
        controller.forgotReturn({ token, password: 'new-password' })
      ).resolves.toEqual({ reset: accepted });
      expect(users.updatePassword).toHaveBeenCalledTimes(accepted ? 1 : 0);
    }
  );

  it.each([
    ['one second before expiry', -1, true],
    ['exactly at expiry', 0, false],
    ['one second after expiry', 1, false],
  ])(
    'handles a pre-upgrade reset link %s',
    async (_label, offsetSeconds, accepted) => {
      const { controller, users } = build();
      const expires = dayjs(now).add(20, 'minutes').format('YYYY-MM-DD HH:mm:ss');
      const token = AuthChecker.signJWT({ id: user.id, expires });
      vi.setSystemTime(
        new Date(dayjs(expires).valueOf() + offsetSeconds * 1000)
      );
      await expect(
        controller.forgotReturn({ token, password: 'new-password' })
      ).resolves.toEqual({ reset: accepted });
      expect(users.updatePassword).toHaveBeenCalledTimes(accepted ? 1 : 0);
    }
  );

  it.each([
    { id: user.id, expires: '2020-01-01 00:00:00' },
    { id: user.id, expires: dayjs(now).format('YYYY-MM-DD HH:mm:ss') },
    { id: user.id, expires: 'invalid' },
    { id: user.id, expires: '2099-02-31 00:00:00' },
    { id: user.id },
    { ...user },
    { id: user.id, expires: '2099-01-01 00:00:00', purpose: 'session' },
  ])('rejects a non-reset or invalid legacy token: %j', async (claims) => {
    const { controller, users } = build();
    await expect(
      controller.forgotReturn({
        token: AuthChecker.signJWT(claims),
        password: 'new-password',
      })
    ).resolves.toEqual({ reset: false });
    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it('rejects invalid signatures without changing the password', async () => {
    const { controller, users } = build();
    const token = sign(
      { id: user.id, expires: '2099-01-01 00:00:00' },
      'wrong-secret'
    );
    await expect(
      controller.forgotReturn({ token, password: 'new-password' })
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
        controller.forgotReturn({ token, password: 'new-password' })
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
      const token = AuthChecker.signJWT({ ...user, providerName });
      const call = request(token, false, { showorg: 'org-chosen' });
      await call.run();
      expect(call.req.org.id).toBe('org-chosen');
      expect(call.next).toHaveBeenCalledOnce();
      expect(call.response.cookie).not.toHaveBeenCalled();
    }
  );

  it('accepts a current session from the same signJwt path used by SSO and OAuth', async () => {
    const { service, request } = build();
    const token = await service.signJwt({ ...user, password: 'hash' } as never);
    const call = request(token);
    await call.run();
    expect(call.req.user.id).toBe(user.id);
    expect(decode(token)).not.toHaveProperty('password');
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
    users.getUserById.mockResolvedValueOnce({ ...user, activated: false });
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

  it.each([-60, 0, 20])(
    'rejects a legacy reset token with expiry offset %s minutes (both transports)',
    async (minutes) => {
      const { switchUser, switchTo } = buildSwitch();
      const token = AuthChecker.signJWT({
        id: user.id,
        expires: dayjs().add(minutes, 'minutes').format('YYYY-MM-DD HH:mm:ss'),
      });
      for (const cookie of [false, true]) {
        await expect(switchTo(token, cookie)).rejects.toMatchObject({
          message: 'Invalid user to switch to',
          status: 400,
        });
      }
      expect(switchUser).not.toHaveBeenCalled();
    }
  );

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
