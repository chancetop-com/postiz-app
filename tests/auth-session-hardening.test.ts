import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';
import { Provider } from '@prisma/client';

const makeUser = (overrides: Record<string, unknown> = {}) => ({
  id: 'user-1',
  email: 'merchant@example.test',
  providerName: Provider.GENERIC,
  activated: true,
  isSuperAdmin: false,
  sessionsValidAfter: null,
  ...overrides,
});

const makeMiddleware = (user = makeUser()) => {
  const organizations = {
    getOrgsByUserId: vi.fn().mockResolvedValue([
      {
        id: 'org-1',
        apiKey: 'key-1',
        paymentId: null,
        users: [{ userId: user.id, disabled: false, role: 'SUPERADMIN' }],
      },
    ]),
    updateApiKey: vi.fn(),
    getUserOrg: vi.fn().mockResolvedValue(null),
  };
  const users = {
    getUserById: vi.fn().mockResolvedValue(user),
  };
  return {
    middleware: new AuthMiddleware(organizations as never, users as never),
    users,
    organizations,
  };
};

const makeRes = () => {
  const headers: Record<string, string> = {};
  const cookies: Array<{ name: string; value: string; options: unknown }> = [];
  let statusCode: number | undefined;
  let jsonBody: unknown;
  let sent = false;
  const res = {
    headers,
    cookies,
    get statusCode() {
      return statusCode;
    },
    get jsonBody() {
      return jsonBody;
    },
    get sent() {
      return sent;
    },
    header(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    cookie(name: string, value: string, options: unknown) {
      cookies.push({ name, value, options });
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: unknown) {
      jsonBody = body;
      sent = true;
      return res;
    },
    send() {
      sent = true;
      return res;
    },
  };
  return res;
};

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', 'ticket-03-hardening-secret');
  vi.stubEnv('FRONTEND_URL', 'https://app.example.test/');
  vi.stubEnv('MAIN_URL', 'https://www.example.test/');
  vi.stubEnv('NOT_SECURED', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('S-27-1 legacy-cookie CSRF, optional chaining, and session type claim', () => {
  it('refuses legacy-cookie-only cross-site writes with 403 and no logout header', async () => {
    const token = AuthChecker.signJWT(makeUser());
    const { middleware, users } = makeMiddleware();
    const req: any = {
      method: 'POST',
      originalUrl: '/posts?draft=1',
      headers: { origin: 'https://evil.example' },
      cookies: { auth: token },
    };
    const res = makeRes();
    const next = vi.fn();

    await middleware.use(req, res as never, next);

    expect(res.statusCode).toBe(403);
    expect(res.jsonBody).toEqual({ msg: 'Cross-site request refused' });
    expect(res.headers.logout).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
    expect(users.getUserById).not.toHaveBeenCalled();
  });

  it('refuses legacy-cookie-only writes with sec-fetch-site=cross-site and no Origin', async () => {
    const token = AuthChecker.signJWT(makeUser());
    const { middleware } = makeMiddleware();
    const req: any = {
      method: 'DELETE',
      originalUrl: '/integrations/1',
      headers: { 'sec-fetch-site': 'cross-site' },
      cookies: { auth: token },
    };
    const res = makeRes();
    const next = vi.fn();

    await middleware.use(req, res as never, next);

    expect(res.statusCode).toBe(403);
    expect(res.jsonBody).toEqual({ msg: 'Cross-site request refused' });
    expect(res.headers.logout).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses MAIN_URL legacy-cookie write on non-/public/t routes and allows normalized FRONTEND_URL', async () => {
    const token = AuthChecker.signJWT(makeUser());
    const { middleware } = makeMiddleware();

    const blockedRes = makeRes();
    const blockedNext = vi.fn();
    await middleware.use(
      {
        method: 'POST',
        originalUrl: '/posts',
        headers: { origin: 'https://www.example.test' },
        cookies: { auth: token },
      } as never,
      blockedRes as never,
      blockedNext
    );
    expect(blockedRes.statusCode).toBe(403);
    expect(blockedNext).not.toHaveBeenCalled();

    const allowedRes = makeRes();
    const allowedNext = vi.fn();
    await middleware.use(
      {
        method: 'POST',
        originalUrl: '/posts',
        headers: { origin: 'https://app.example.test' },
        cookies: { auth: token },
      } as never,
      allowedRes as never,
      allowedNext
    );
    expect(allowedNext).toHaveBeenCalledOnce();
  });

  it('allows header-authenticated tab requests across origins even if a legacy cookie rides along', async () => {
    const token = AuthChecker.signJWT(makeUser());
    const { middleware } = makeMiddleware();
    const req: any = {
      method: 'POST',
      originalUrl: '/posts',
      headers: { auth: token, origin: 'https://evil.example' },
      cookies: { auth: token },
    };
    const res = makeRes();
    const next = vi.fn();

    await middleware.use(req, res as never, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.statusCode).toBeUndefined();
  });

  it('allows legacy-cookie GET and same-origin writes without blocking', async () => {
    const token = AuthChecker.signJWT(makeUser());
    const { middleware } = makeMiddleware();

    const getNext = vi.fn();
    await middleware.use(
      {
        method: 'GET',
        originalUrl: '/posts',
        headers: { origin: 'https://evil.example' },
        cookies: { auth: token },
      } as never,
      makeRes() as never,
      getNext
    );
    expect(getNext).toHaveBeenCalledOnce();

    const sameOriginNext = vi.fn();
    await middleware.use(
      {
        method: 'POST',
        originalUrl: '/posts',
        headers: {
          origin: 'https://evil.example',
          'sec-fetch-site': 'same-origin',
        },
        cookies: { auth: token },
      } as never,
      makeRes() as never,
      sameOriginNext
    );
    expect(sameOriginNext).toHaveBeenCalledOnce();
  });

  it('handles missing req.cookies safely on stale selection and impersonation paths', async () => {
    const admin = makeUser({ isSuperAdmin: true });
    const token = AuthChecker.signJWT(admin);
    const { middleware } = makeMiddleware(admin);
    const res = makeRes();
    const next = vi.fn();

    await middleware.use(
      {
        method: 'GET',
        originalUrl: '/posts',
        headers: { auth: token, impersonate: 'missing-uo' },
      } as never,
      res as never,
      next
    );

    expect(res.statusCode).toBe(403);
    expect(res.headers['stale-selection']).toBe('impersonate');
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects session JWTs containing a type claim in verifySessionJWT and middleware', async () => {
    const typedToken = AuthChecker.signJWT({
      ...makeUser(),
      type: 'delete-account',
    });

    expect(() => AuthChecker.verifySessionJWT(typedToken)).toThrow(
      'Invalid session token'
    );

    const { middleware, users } = makeMiddleware();
    await expect(
      middleware.use(
        {
          method: 'GET',
          originalUrl: '/posts',
          headers: { auth: typedToken },
          cookies: {},
        } as never,
        makeRes() as never,
        vi.fn()
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(users.getUserById).not.toHaveBeenCalled();
  });
});

const makeAuthService = ({
  userByEmail = null as any,
  userByProvider = null as any,
  provider = {} as any,
  canRegister = true,
} = {}) => {
  const userService = {
    getUserByEmail: vi.fn().mockResolvedValue(userByEmail),
    getUserByProvider: vi.fn().mockResolvedValue(userByProvider),
    activateUser: vi.fn().mockResolvedValue(undefined),
    loadProviderToken: vi.fn().mockResolvedValue('provider-token'),
    storeProviderToken: vi.fn().mockResolvedValue('stored-token'),
  };
  const organizationService = {
    getCount: vi.fn().mockResolvedValue(0),
    createOrgAndUser: vi.fn().mockResolvedValue({
      id: 'org-new',
      users: [
        {
          user: {
            id: 'user-new',
            email: 'new@example.test',
            providerName: Provider.LOCAL,
            activated: true,
          },
        },
      ],
    }),
    addUserToOrg: vi.fn().mockResolvedValue(false),
    activationInvitation: vi.fn().mockResolvedValue({ addedOrg: false }),
    getActiveMembership: vi.fn().mockResolvedValue(false),
  };
  const emailService = {
    hasProvider: () => false,
    sendEmailSync: vi.fn().mockResolvedValue(undefined),
  };
  const service = new AuthService(
    userService as never,
    organizationService as never,
    emailService as never,
    { getProvider: () => provider } as never,
    {} as never,
    { lead: vi.fn().mockResolvedValue(undefined), queryParams: vi.fn() } as never,
    { identify: vi.fn(), track: vi.fn().mockResolvedValue(undefined) } as never
  );
  vi.spyOn(service, 'canRegister').mockResolvedValue(canRegister);
  const controller = new AuthController(
    service,
    emailService as never,
    { lead: vi.fn(), queryParams: vi.fn() } as never,
    { identify: vi.fn(), track: vi.fn() } as never
  );
  return { service, controller, userService, organizationService, emailService };
};

describe('S-31-4 empty provider tokens and missing user IDs', () => {
  it('rejects empty token without calling getUser in checkExists', async () => {
    const getUser = vi.fn();
    const { service } = makeAuthService({
      provider: { getToken: vi.fn().mockResolvedValue(''), getUser },
    });
    const stateToken = service.createOAuthStateToken('github', 's1');

    await expect(
      service.checkExists('github', 'code', undefined, 's1', stateToken)
    ).rejects.toMatchObject({ status: 400 });
    expect(getUser).not.toHaveBeenCalled();
  });

  it.each([null, undefined, { id: '', email: 'a@example.test' }])(
    'rejects invalid provider user %j with 400 in checkExists and loginOrRegisterProvider',
    async (providerUser) => {
      const { service } = makeAuthService({
        provider: {
          getToken: vi.fn().mockResolvedValue('valid-token'),
          getUser: vi.fn().mockResolvedValue(providerUser),
        },
      });
      const stateToken = service.createOAuthStateToken('github', 's1');

      await expect(
        service.checkExists('github', 'code', undefined, 's1', stateToken)
      ).rejects.toMatchObject({ status: 400 });

      const dto = Object.assign(new CreateOrgUserDto(), {
        email: 'a@example.test',
        company: 'Acme',
        provider: Provider.GITHUB,
        providerToken: 'handoff',
      });
      await expect(
        service.routeAuth(Provider.GITHUB, dto, '127.0.0.1', 'test')
      ).rejects.toMatchObject({ status: 400 });
    }
  );
});

describe('S-30-2 activation hardening', () => {
  it.each([
    ['missing code', () => ''],
    ['malformed token', () => 'not-a-jwt'],
    ['expired token', () => AuthChecker.signJWT({ id: 'u1', email: 'u1@example.test', activated: false }, { expiresIn: -10 })],
    ['non-string id', () => AuthChecker.signJWT({ id: 123, email: 'u1@example.test', activated: false })],
    ['empty email', () => AuthChecker.signJWT({ id: 'u1', email: '', activated: false })],
    ['missing activated=false', () => AuthChecker.signJWT({ id: 'u1', email: 'u1@example.test' })],
    ['purpose claim', () => AuthChecker.signJWT({ id: 'u1', email: 'u1@example.test', activated: false, purpose: 'oauth-state' })],
    ['timeLimit claim', () => AuthChecker.signJWT({ id: 'u1', email: 'u1@example.test', activated: false, timeLimit: '2099-01-01' })],
    ['expires claim', () => AuthChecker.signJWT({ id: 'u1', email: 'u1@example.test', activated: false, expires: '2099-01-01' })],
    ['type claim', () => AuthChecker.signJWT({ id: 'u1', email: 'u1@example.test', activated: false, type: 'delete-account' })],
  ])('returns 200 { can: false } for %s without crashing', async (_label, makeCode) => {
    const { controller, userService } = makeAuthService({
      userByEmail: { id: 'u1', email: 'u1@example.test', activated: false },
    });
    const res = makeRes();

    await controller.activate(
      { headers: {}, cookies: {} } as never,
      makeCode(),
      '',
      res as never
    );

    expect(res.statusCode).toBe(200);
    expect(res.jsonBody).toEqual({ can: false });
    expect(userService.activateUser).not.toHaveBeenCalled();
  });

  it('rejects activation when queried DB user ID does not match the token user ID', async () => {
    const { controller, userService } = makeAuthService({
      userByEmail: { id: 'different-user', email: 'u1@example.test', activated: false },
    });
    const code = AuthChecker.signJWT({
      id: 'u1',
      email: 'u1@example.test',
      activated: false,
    });
    const res = makeRes();

    await controller.activate(
      { headers: {}, cookies: {} } as never,
      code,
      '',
      res as never
    );

    expect(res.statusCode).toBe(200);
    expect(res.jsonBody).toEqual({ can: false });
    expect(userService.activateUser).not.toHaveBeenCalled();
  });

  it('re-signs the session JWT from the queried DB row and ignores tampered claims', async () => {
    const dbRow = {
      id: 'u1',
      email: 'u1@example.test',
      providerName: Provider.LOCAL,
      activated: false,
      isSuperAdmin: false,
      inviteId: 'inv-1',
    };
    const { controller, userService, organizationService } = makeAuthService({
      userByEmail: dbRow,
    });
    organizationService.activationInvitation.mockResolvedValue({
      addedOrg: { organizationId: 'org-invited' },
    });
    const code = AuthChecker.signJWT({
      id: 'u1',
      email: 'u1@example.test',
      activated: false,
      isSuperAdmin: true,
    });
    const res = makeRes();

    await controller.activate(
      { headers: {}, cookies: {} } as never,
      code,
      '',
      res as never
    );

    expect(res.statusCode).toBe(200);
    expect(res.jsonBody).toEqual({ can: true });
    expect(res.headers.showorg).toBe('org-invited');
    expect(userService.activateUser).toHaveBeenCalledWith('u1');
    const session = AuthChecker.verifyJWT(res.headers.auth) as Record<string, unknown>;
    expect(session.id).toBe('u1');
    expect(session.activated).toBe(true);
    expect(session.isSuperAdmin).toBe(false);
    expect(dbRow.activated).toBe(false);
  });
});

describe('S-30-4 DISALLOW_PLUS and S-30-3 DISALLOW_DISPOSABLE_EMAILS', () => {
  afterEach(() => {
    delete process.env.DISALLOW_PLUS;
    delete process.env.DISALLOW_DISPOSABLE_EMAILS;
  });

  it('treats DISALLOW_PLUS="false" as disabled on registration', async () => {
    process.env.DISALLOW_PLUS = 'false';
    const { service, organizationService } = makeAuthService();
    const dto = Object.assign(new CreateOrgUserDto(), {
      email: 'alice+tag@example.test',
      password: 'strong-password',
      company: 'Acme',
      provider: Provider.LOCAL,
    });

    await service.routeAuth(Provider.LOCAL, dto, '127.0.0.1', 'test');
    expect(organizationService.createOrgAndUser).toHaveBeenCalledOnce();
  });

  it('blocks + sign-up when DISALLOW_PLUS="true" while still allowing existing + logins', async () => {
    process.env.DISALLOW_PLUS = 'true';
    const hash = AuthChecker.hashPassword('strong-password');
    const { service } = makeAuthService({
      userByEmail: {
        id: 'u-plus',
        email: 'alice+tag@example.test',
        password: hash,
        providerName: Provider.LOCAL,
        activated: true,
      },
    });
    const registerDto = Object.assign(new CreateOrgUserDto(), {
      email: 'bob+tag@example.test',
      password: 'strong-password',
      company: 'Acme',
      provider: Provider.LOCAL,
    });

    await expect(
      service.routeAuth(Provider.LOCAL, registerDto, '127.0.0.1', 'test')
    ).rejects.toMatchObject({
      status: 400,
      message: 'Email with plus sign is not allowed',
    });

    const loginDto = Object.assign(new LoginUserDto(), {
      email: 'alice+tag@example.test',
      password: 'strong-password',
      provider: Provider.LOCAL,
    });
    await expect(
      service.routeAuth(Provider.LOCAL, loginDto, '127.0.0.1', 'test')
    ).resolves.toMatchObject({ jwt: expect.any(String) });
  });

  it('blocks disposable domains and subdomains on new sign-ups when enabled, checks registration gate first, and allows existing users and non-@ wallet IDs', async () => {
    // Default off allows disposable domain
    delete process.env.DISALLOW_DISPOSABLE_EMAILS;
    const defaultOff = makeAuthService();
    const localDto = (email: string) =>
      Object.assign(new CreateOrgUserDto(), {
        email,
        password: 'strong-password',
        company: 'Acme',
        provider: Provider.LOCAL,
      });
    await defaultOff.service.routeAuth(
      Provider.LOCAL,
      localDto('user@mailinator.com'),
      '127.0.0.1',
      'test'
    );
    expect(defaultOff.organizationService.createOrgAndUser).toHaveBeenCalledOnce();

    // Enabled blocks domain & subdomain on local sign-up
    process.env.DISALLOW_DISPOSABLE_EMAILS = 'true';
    const localBlocked = makeAuthService();
    for (const email of ['user@mailinator.com', 'user@sub.mailinator.com']) {
      await expect(
        localBlocked.service.routeAuth(
          Provider.LOCAL,
          localDto(email),
          '127.0.0.1',
          'test'
        )
      ).rejects.toMatchObject({
        status: 400,
        message: 'This email domain is not allowed',
      });
    }

    // Registration gate (403) runs BEFORE disposable check
    const regDisabled = makeAuthService({
      canRegister: false,
      provider: {
        getUser: vi.fn().mockResolvedValue({
          id: 'gh-1',
          email: 'user@mailinator.com',
        }),
      },
    });
    await expect(
      regDisabled.service.routeAuth(
        Provider.GITHUB,
        Object.assign(new CreateOrgUserDto(), {
          email: 'user@mailinator.com',
          company: 'Acme',
          provider: Provider.GITHUB,
          providerToken: 'tok',
        }),
        '127.0.0.1',
        'test'
      )
    ).rejects.toMatchObject({ status: 403 });

    // Existing disposable provider user can still log in
    const existing = makeAuthService({
      userByProvider: {
        id: 'u-disp',
        email: 'user@mailinator.com',
        providerName: Provider.GITHUB,
        activated: true,
      },
      provider: {
        getUser: vi.fn().mockResolvedValue({
          id: 'gh-1',
          email: 'user@mailinator.com',
        }),
      },
    });
    await expect(
      existing.service.routeAuth(
        Provider.GITHUB,
        Object.assign(new CreateOrgUserDto(), {
          email: 'user@mailinator.com',
          company: 'Acme',
          provider: Provider.GITHUB,
          providerToken: 'tok',
        }),
        '127.0.0.1',
        'test'
      )
    ).resolves.toMatchObject({ jwt: expect.any(String) });

    // New disposable provider sign-up blocked when registration is enabled
    const oauthBlocked = makeAuthService({
      provider: {
        getUser: vi.fn().mockResolvedValue({
          id: 'gh-2',
          email: 'user@sub.mailinator.com',
        }),
      },
    });
    await expect(
      oauthBlocked.service.routeAuth(
        Provider.GITHUB,
        Object.assign(new CreateOrgUserDto(), {
          email: 'user@sub.mailinator.com',
          company: 'Acme',
          provider: Provider.GITHUB,
          providerToken: 'tok',
        }),
        '127.0.0.1',
        'test'
      )
    ).rejects.toMatchObject({
      status: 400,
      message: 'This email domain is not allowed',
    });

    // Non-@ wallet identifier is not falsely classified as disposable
    const walletAllowed = makeAuthService({
      provider: {
        getUser: vi.fn().mockResolvedValue({
          id: 'wallet_mailinator.com',
          email: 'wallet_mailinator.com',
        }),
      },
    });
    await walletAllowed.service.routeAuth(
      Provider.WALLET,
      Object.assign(new CreateOrgUserDto(), {
        email: 'wallet_mailinator.com',
        company: 'Wallet Co',
        provider: Provider.WALLET,
        providerToken: 'tok',
      }),
      '127.0.0.1',
      'test'
    );
    expect(walletAllowed.organizationService.createOrgAndUser).toHaveBeenCalledOnce();
  });
});
