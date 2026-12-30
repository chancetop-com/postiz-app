import { createServer, Server } from 'node:http';
import { localAuthService } from './fixtures/merchant-auth-service';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MiddlewareConsumer, Module, ValidationPipe,
  type INestApplication, type NestModule,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import { Provider, Role } from '@prisma/client';
import { authOrganizations } from './fixtures/auth-organizations';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { SsoService } from '@gitroom/backend/services/auth/sso.service';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { HttpExceptionFilter } from '@gitroom/nestjs-libraries/services/exception.filter';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { getCorsOptionsDelegate } from '@gitroom/backend/cors.config';

process.env.JWT_SECRET = 'ticket-02-http-secret';
process.env.FRONTEND_URL = 'http://localhost:4302';
process.env.NOT_SECURED = 'true';

type User = {
  id: string;
  email: string;
  providerName: Provider;
  providerId?: string;
  activated: boolean;
  isSuperAdmin?: boolean;
};

const buildWorld = () => {
  const users = new Map<string, User>();
  const memberships = new Map<string, { id: string; userId: string; organizationId: string; role: Role; disabled: boolean }>();
  const orgs = new Map<string, { id: string; name: string; apiKey?: string; paymentId?: string }>();
  const byProvider = new Map<string, User>();

  const userService = {
    getUserByProvider: vi.fn(async (providerId: string, provider: Provider) => {
      return byProvider.get(`${provider}:${providerId}`) || null;
    }),
    getUserById: vi.fn(async (id: string) => users.get(id) || null),
  };

  const organizationService = Object.assign(authOrganizations(users, orgs, memberships), {
    createOrgAndUser: vi.fn(
      async (
        body: {
          company: string;
          email: string;
          provider: Provider;
          providerId?: string;
        },
        _ip: string,
        _userAgent: string
      ) => {
        const user: User = {
          id: `user-${body.providerId}`,
          email: body.email,
          providerName: body.provider,
          providerId: body.providerId,
          activated: body.provider !== 'LOCAL',
        };
        const org = { id: `org-${body.providerId}`, name: body.company };
        users.set(user.id, user);
        orgs.set(org.id, org);
        const membership = {
          id: `uo-${body.providerId}`,
          userId: user.id,
          organizationId: org.id,
          role: Role.SUPERADMIN,
          disabled: false,
        };
        memberships.set(membership.id, membership);
        byProvider.set(`${body.provider}:${body.providerId}`, user);
        return { id: org.id, users: [{ user }] };
      }
    ),
  });

  return { users, orgs, memberships, byProvider, userService, organizationService };
};

const startExchange = () => {
  const consumed = new Set<string>();
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const code = JSON.parse(body).auth_code as string;
      if (consumed.has(code) || code.startsWith('invalid')) {
        res.writeHead(401).end();
        return;
      }
      consumed.add(code);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ merchant_id: 'merchant-acme', merchant_name: 'Acme Ltd' }));
    });
  });
  return new Promise<{ server: Server; restore: () => void }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        restore: localAuthService(server).restore,
      });
    });
  });
};

const world = buildWorld();

@Module({
  imports: [ThrottlerModule.forRoot({ throttlers: [{ ttl: 60000, limit: 1000 }] })],
  controllers: [AuthController, UsersController],
  providers: [
    AuthService,
    SsoService,
    AuthMiddleware,
    { provide: UsersService, useValue: world.userService },
    { provide: OrganizationService, useValue: world.organizationService },
  ],
})
class MerchantSessionModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthMiddleware).forRoutes(UsersController);
  }
}

let app: INestApplication;
let exchange: Awaited<ReturnType<typeof startExchange>>;
let baseUrl = '';

beforeAll(async () => {
  exchange = await startExchange();
  vi.stubEnv('SSO_SERVER_URL', 'https://auth-service/auth/code/redeem');
  const moduleRef = await Test.createTestingModule({
    imports: [MerchantSessionModule],
  })
    .useMocker(() => ({}))
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  app.enableCors(getCorsOptionsDelegate());
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

beforeEach(() => {
  world.users.clear();
  world.orgs.clear();
  world.memberships.clear();
  world.byProvider.clear();
  world.organizationService.createOrgAndUser.mockClear();
});

afterAll(async () => {
  await app?.close();
  if (exchange) {
    exchange.restore();
    await new Promise<void>((resolve) => {
      exchange.server.close(() => resolve());
      exchange.server.closeAllConnections();
    });
  }
  vi.unstubAllEnvs();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const postSso = (auth_code: string) =>
  post('/auth/sso', { auth_code }, { Origin: 'http://localhost:4302' });

describe('merchant SSO over HTTP', () => {
  it('creates the shared account once and reuses it on the next exchange', async () => {
    const first = await postSso('code-first');
    expect(first.status).toBe(200);
    const firstAuth = first.headers.get('auth')!;
    const firstOrg = first.headers.get('showorg')!;
    expect(JSON.parse(await first.text())).toEqual({ login: true });
    expect(AuthChecker.verifyJWT(firstAuth)).toEqual(
      expect.objectContaining({ email: 'merchant-acme@sso.merchant', providerName: 'GENERIC' })
    );

    const second = await postSso('code-second');
    expect(second.status).toBe(200);
    expect(AuthChecker.verifyJWT(second.headers.get('auth')!)).toEqual(
      expect.objectContaining({ id: AuthChecker.verifyJWT(firstAuth).id })
    );
    expect(second.headers.get('showorg')).toBe(firstOrg);
    expect(world.organizationService.createOrgAndUser).toHaveBeenCalledTimes(1);
  });

  it('rejects an invalid code without a session', async () => {
    const invalid = await postSso('invalid-code');
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get('auth')).toBeNull();
    expect(invalid.headers.get('showorg')).toBeNull();
    expect(await invalid.text()).toMatch(/Invalid or expired SSO token/);
  });

  it('rejects a missing or blank auth_code at the request boundary', async () => {
    for (const payload of [{}, { auth_code: '' }, { auth_code: '   ' }]) {
      const res = await post('/auth/sso', payload, { Origin: 'http://localhost:4302' });
      expect(res.status).toBe(400);
      expect(res.headers.get('auth')).toBeNull();
      expect(res.headers.get('showorg')).toBeNull();
    }
  });

  it('refuses the session when an existing merchant has no workspace', async () => {
    const user: User = {
      id: 'user-no-org',
      providerId: 'merchant-acme',
      email: 'merchant-acme@sso.merchant',
      providerName: Provider.GENERIC,
      activated: true,
    };
    world.users.set(user.id, user);
    world.byProvider.set(`${Provider.GENERIC}:merchant-acme`, user);

    const res = await postSso('code-no-org');
    expect(res.status).toBe(400);
    expect(res.headers.get('auth')).toBeNull();
    expect(res.headers.get('showorg')).toBeNull();
    expect(world.organizationService.createOrgAndUser).not.toHaveBeenCalled();
  });

  it('does not accept another merchant account with the same generic provider ID', async () => {
    const original = await postSso(randomUUID());
    const user = world.byProvider.get('GENERIC:merchant-acme')!;
    user.email = 'other@sso.merchant';
    const next = await post('/auth/sso', { auth_code: randomUUID() }, {
      auth: original.headers.get('auth')!, showorg: original.headers.get('showorg')!,
    });
    expect(next.status).toBe(400);
    expect(next.headers.has('auth')).toBe(false);
    expect(next.headers.has('showorg')).toBe(false);
  });

  it('keeps rejected or repeated codes and transport details out of logs and the response', async () => {
    const input = randomUUID();
    const logs: unknown[] = [];
    const spies = (['log', 'error', 'warn', 'debug', 'info'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...values) => { logs.push(...values); })
    );
    try {
      const first = await postSso(input);
      expect(first.status).toBe(200);
      const replay = await post('/auth/sso', { auth_code: input }, {
        auth: first.headers.get('auth')!, showorg: first.headers.get('showorg')!,
      });
      expect(replay.status).toBe(400);
      expect(replay.headers.has('auth')).toBe(false);
      expect(replay.headers.has('showorg')).toBe(false);
      expect(replay.headers.get('cache-control')).toContain('no-store');
      expect((await replay.text()).includes(input)).toBe(false);
      expect(JSON.stringify(logs).includes(input)).toBe(false);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it.each([
    ['https://postiz.connexup-dev.net', 'https://postiz.connexup-uat.net'],
    ['https://postiz.connexup-uat.net', 'https://postiz.connexup-dev.net'],
  ])('grants browser CORS to %s independently of frame permission', async (site, other) => {
    const saved = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = site;
    try {
      for (const origin of [site, other, 'https://am.connexup-uat.net', 'https://merchant.connexup-dev.net',
        'https://merchant.connexup-uat.net', 'http://localhost:6274']) {
        const preflight = await fetch(baseUrl + '/auth/sso', {
          method: 'OPTIONS',
          headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
        });
        expect(preflight.headers.get('access-control-allow-origin')).toBe(
          origin === site ? site : null
        );
      }
    } finally {
      process.env.FRONTEND_URL = saved;
    }
  });

  it('exposes the session headers to a cross-origin caller and allows them on requests', async () => {
    const preflight = await fetch(baseUrl + '/user/self', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:4302',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers':
          'auth,showorg,impersonate,idempotency-key',
      },
    });

    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(
      'http://localhost:4302'
    );
    expect(preflight.headers.get('access-control-allow-headers')).toContain('auth');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('showorg');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('impersonate');
    expect(
      preflight.headers.get('access-control-allow-headers')?.toLowerCase()
    ).toContain('idempotency-key');

    const exchange = await postSso('code-cors');
    expect(exchange.headers.get('access-control-expose-headers')).toContain('auth');
    expect(exchange.headers.get('access-control-expose-headers')).toContain('showorg');
    expect(exchange.headers.get('access-control-expose-headers')).toContain('impersonate');
    expect(exchange.headers.get('access-control-expose-headers')).toContain('logout');
  });
});

describe('tab session and request identity over HTTP', () => {
  const merchant = () => world.byProvider.get(`${Provider.GENERIC}:merchant-acme`)!;
  const authHeader = () => AuthChecker.signJWT(merchant());

  beforeEach(async () => {
    expect((await postSso(randomUUID())).status).toBe(200);
    world.orgs.set('org-b', { id: 'org-b', name: 'Tab B' });
    world.memberships.set('uo-b', {
      id: 'uo-b',
      userId: merchant().id,
      organizationId: 'org-b',
      role: Role.USER,
      disabled: false,
    });
  });

  const self = (headers: Record<string, string>) =>
    fetch(baseUrl + '/user/self', { headers });

  it('ignores an invitation and refuses to guess between two owned workspaces', async () => {
    const withInvite = await postSso(randomUUID());
    expect(withInvite.status).toBe(200);
    expect(withInvite.headers.get('showorg')).toBe('org-merchant-acme');
    world.memberships.get('uo-b')!.role = Role.SUPERADMIN;
    const ambiguous = await postSso(randomUUID());
    expect(ambiguous.status).toBe(400);
    expect(ambiguous.headers.has('auth')).toBe(false);
    expect(ambiguous.headers.has('showorg')).toBe(false);
  });

  it('selects the organisation sent by the tab header, independently per tab', async () => {
    const auth = authHeader();
    const home = [...world.memberships.values()].find(
      (membership) => membership.userId === merchant().id && membership.organizationId !== 'org-b'
    )!;

    // Both organizations have a key. Only this user's role differs.
    world.orgs.get(home.organizationId)!.apiKey = 'home-key';
    world.orgs.get('org-b')!.apiKey = 'private-b-key';
    const tabA = await self({ auth, showorg: home.organizationId });
    const tabB = await self({ auth, showorg: 'org-b' });

    expect(await tabA.json()).toMatchObject({
      orgId: home.organizationId,
      role: Role.SUPERADMIN,
      publicApi: 'home-key',
    });
    expect(await tabB.json()).toMatchObject({
      orgId: 'org-b',
      role: Role.USER,
      publicApi: '',
    });
  });

  it('falls back to the first usable membership for a missing selection', async () => {
    const auth = authHeader();

    const response = await self({ auth });
    const body = await response.json();

    expect(body.orgId).toBe('org-merchant-acme');
  });

  it('refuses a stale explicit organisation with 403, reload and expired showorg cookie across tab, cookie and both', async () => {
    const auth = authHeader();

    for (const headers of [
      { auth, showorg: 'org-not-mine' },
      { auth, showorg: 'org-not-mine', cookie: 'showorg=org-b' },
      { cookie: `auth=${auth}; showorg=org-not-mine` },
      { auth, showorg: 'org-not-mine', cookie: `auth=${auth}; showorg=org-not-mine` },
    ]) {
      const response = await self(headers);

      expect(response.status).toBe(403);
      expect(response.headers.get('reload')).toBe('true');
      expect(response.headers.get('stale-selection')).toBe('showorg');
      const cookie = response.headers.get('set-cookie');
      if (headers.cookie?.includes('showorg=org-not-mine')) {
        expect(cookie).toContain('showorg=;');
        expect(cookie).toMatch(/Max-Age=(?:0|-\d+)(?:;|$)/i);
      } else {
        expect(cookie).toBeNull();
      }
    }

    const recovered = await self({ auth });
    expect(recovered.status).toBe(200);
    expect((await recovered.json()).orgId).toBe('org-merchant-acme');
  });

  it('keeps accepting the legacy cookie when no headers are present', async () => {
    const auth = authHeader();

    const response = await self({
      cookie: `auth=${auth}; showorg=org-b`,
    });

    expect((await response.json()).orgId).toBe('org-b');
  });

  it('lets the tab header win over a stale shared cookie', async () => {
    const auth = authHeader();

    const response = await self({
      auth,
      showorg: 'org-b',
      cookie: `auth=${auth}; showorg=org-merchant-acme`,
    });

    expect((await response.json()).orgId).toBe('org-b');
  });

  it('answers an invalid identity with 401, a logout header and an expired cookie', async () => {
    const response = await self({ auth: 'not-a-session' });

    expect(response.status).toBe(401);
    expect(response.headers.get('logout')).toBe('true');
    const cookie = response.headers.get('set-cookie');
    expect(cookie).toContain('auth=;');
    expect(cookie).toMatch(/Max-Age=(?:0|-\d+)(?:;|$)/i);
  });

  it('signals ordinary logout with the logout header', async () => {
    const response = await post('/user/logout', {}, { auth: authHeader() });

    expect(response.status).toBe(200);
    expect(response.headers.get('logout')).toBe('true');
    expect(response.headers.has('set-cookie')).toBe(false);
  });

  it('switches the next request through the change-org response header', async () => {
    const auth = authHeader();

    const switched = await post(
      '/user/change-org',
      { id: 'org-b' },
      { auth, showorg: 'org-merchant-acme' }
    );
    expect(switched.headers.get('showorg')).toBe('org-b');

    const next = await self({ auth, showorg: switched.headers.get('showorg')! });
    expect((await next.json()).orgId).toBe('org-b');
  });

  it('resolves an administrator impersonation to the target account and organisation', async () => {
    world.users.set('admin-user', {
      id: 'admin-user',
      email: 'admin@ticket02.test',
      providerName: Provider.GENERIC,
      activated: true,
      isSuperAdmin: true,
    });
    world.orgs.set('org-admin', { id: 'org-admin', name: 'Admin Org' });
    world.memberships.set('uo-admin', {
      id: 'uo-admin',
      userId: 'admin-user',
      organizationId: 'org-admin',
      role: Role.SUPERADMIN,
      disabled: false,
    });
    const adminAuth = AuthChecker.signJWT(world.users.get('admin-user')!);

    const response = await self({
      auth: adminAuth,
      showorg: 'org-admin',
      impersonate: 'uo-b',
    });
    const body = await response.json();

    expect(body.id).toBe(merchant().id);
    expect(body.orgId).toBe('org-b');
    expect(body.admin).toBe(true);
    expect(body.impersonate).toBe(true);

    const start = await post(
      '/user/impersonate',
      { id: 'uo-b' },
      { auth: adminAuth, showorg: 'org-admin' }
    );
    expect(start.status).toBe(201);
    expect(start.headers.get('impersonate')).toBe('uo-b');

    const stop = await post(
      '/user/impersonate',
      { id: '' },
      { auth: adminAuth, showorg: 'org-admin', impersonate: 'uo-b' }
    );
    expect(stop.status).toBe(201);
    expect(stop.headers.get('impersonate')).toBe('');
  });

  it('refuses a stale impersonation target with 403, reload and expired impersonate cookie while another tab keeps its valid impersonation', async () => {
    world.users.set('admin-user', {
      id: 'admin-user',
      email: 'admin@ticket02.test',
      providerName: Provider.GENERIC,
      activated: true,
      isSuperAdmin: true,
    });
    world.orgs.set('org-admin', { id: 'org-admin', name: 'Admin Org' });
    world.memberships.set('uo-admin', {
      id: 'uo-admin',
      userId: 'admin-user',
      organizationId: 'org-admin',
      role: Role.SUPERADMIN,
      disabled: false,
    });
    const adminAuth = AuthChecker.signJWT(world.users.get('admin-user')!);

    for (const headers of [
      { auth: adminAuth, showorg: 'org-admin', impersonate: 'uo-removed' },
      { cookie: `auth=${adminAuth}; showorg=org-admin; impersonate=uo-removed` },
      {
        auth: adminAuth,
        showorg: 'org-admin',
        impersonate: 'uo-removed',
        cookie: `auth=${adminAuth}; showorg=org-admin; impersonate=uo-removed`,
      },
    ]) {
      const response = await self(headers);

      expect(response.status).toBe(403);
      expect(response.headers.get('reload')).toBe('true');
      expect(response.headers.get('stale-selection')).toBe('impersonate');
      const cookie = response.headers.get('set-cookie');
      if (headers.cookie?.includes('impersonate=uo-removed')) {
        expect(cookie).toContain('impersonate=;');
        expect(cookie).toMatch(/Max-Age=(?:0|-\d+)(?:;|$)/i);
      } else {
        expect(cookie).toBeNull();
      }
    }

    const adminRecovered = await self({ auth: adminAuth, showorg: 'org-admin' });
    const adminBody = await adminRecovered.json();
    expect(adminRecovered.status).toBe(200);
    expect(adminBody.id).toBe('admin-user');
    expect(adminBody.orgId).toBe('org-admin');
    expect(adminBody.impersonate).toBe(false);

    const otherTab = await self({
      auth: adminAuth,
      showorg: 'org-admin',
      impersonate: 'uo-b',
    });
    const otherBody = await otherTab.json();
    expect(otherTab.status).toBe(200);
    expect(otherBody.id).toBe(merchant().id);
    expect(otherBody.orgId).toBe('org-b');
    expect(otherBody.impersonate).toBe(true);
  });

  it('does not issue a session when the redemption URL is absent', async () => {
    const previous = process.env.SSO_SERVER_URL;
    try {
      delete process.env.SSO_SERVER_URL;
      const response = await postSso(randomUUID());
      expect(response.status).toBe(400);
      expect(response.headers.has('auth')).toBe(false);
    } finally {
      process.env.SSO_SERVER_URL = previous;
    }
  });
});
