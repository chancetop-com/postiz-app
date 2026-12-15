import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  MiddlewareConsumer,
  Module,
  ValidationPipe,
  type INestApplication,
  type NestModule,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Provider, Role } from '@prisma/client';
import { authOrganizations } from './fixtures/auth-organizations';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { HttpExceptionFilter } from '@gitroom/nestjs-libraries/services/exception.filter';

process.env.JWT_SECRET = 'ticket-03-dual-credentials-secret';

type TestUser = {
  id: string;
  email: string;
  providerName: Provider;
  activated: boolean;
  isSuperAdmin?: boolean;
};

const usersMap = new Map<string, TestUser>();
const orgsMap = new Map<string, { id: string; name: string; apiKey: string }>();
const memberships = new Map<
  string,
  { id: string; userId: string; organizationId: string; role: Role; disabled: boolean }
>();

const switchUserMock = vi.fn(
  async (currentUserId: string, targetUserId: string) => ({
    kept: { id: currentUserId, email: `${currentUserId}@example.test` },
    switched: { id: targetUserId, email: `${targetUserId}@example.test` },
  })
);
const syncCustomerEmailsAfterSwitchMock = vi.fn();

const userServiceStub = {
  getUserById: vi.fn(async (id: string) => usersMap.get(id) ?? null),
  switchUser: switchUserMock,
};

const organizationServiceStub = authOrganizations(usersMap, orgsMap, memberships);

const paymentServiceStub = {
  syncCustomerEmailsAfterSwitch: syncCustomerEmailsAfterSwitchMock,
};

@Module({
  controllers: [UsersController],
  providers: [
    AuthMiddleware,
    { provide: UsersService, useValue: userServiceStub },
    { provide: OrganizationService, useValue: organizationServiceStub },
    { provide: PaymentService, useValue: paymentServiceStub },
  ],
})
class DualCredTestModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthMiddleware).forRoutes(UsersController);
  }
}

let app: INestApplication;
let baseUrl = '';

const signSession = (u: TestUser, extra: Record<string, unknown> = {}) =>
  AuthChecker.signJWT({
    id: u.id,
    email: u.email,
    providerName: u.providerName,
    activated: u.activated,
    ...extra,
  });

const seedUsers = () => {
  usersMap.clear();
  orgsMap.clear();
  memberships.clear();

  const alice: TestUser = {
    id: 'user-alice',
    email: 'alice@example.test',
    providerName: Provider.LOCAL,
    activated: true,
    isSuperAdmin: false,
  };
  const bob: TestUser = {
    id: 'user-bob',
    email: 'bob@example.test',
    providerName: Provider.GENERIC,
    activated: true,
    isSuperAdmin: false,
  };
  const admin: TestUser = {
    id: 'user-admin',
    email: 'admin@example.test',
    providerName: Provider.GENERIC,
    activated: true,
    isSuperAdmin: true,
  };
  const target: TestUser = {
    id: 'user-target',
    email: 'target@example.test',
    providerName: Provider.LOCAL,
    activated: true,
    isSuperAdmin: false,
  };

  for (const u of [alice, bob, admin, target]) {
    usersMap.set(u.id, u);
  }
  orgsMap.set('org-alice', { id: 'org-alice', name: 'Alice Org', apiKey: 'k-a' });
  orgsMap.set('org-bob', { id: 'org-bob', name: 'Bob Org', apiKey: 'k-b' });
  orgsMap.set('org-admin', { id: 'org-admin', name: 'Admin Org', apiKey: 'k-ad' });
  orgsMap.set('org-target', { id: 'org-target', name: 'Target Org', apiKey: 'k-t' });

  memberships.set('uo-alice', {
    id: 'uo-alice',
    userId: alice.id,
    organizationId: 'org-alice',
    role: Role.SUPERADMIN,
    disabled: false,
  });
  memberships.set('uo-bob', {
    id: 'uo-bob',
    userId: bob.id,
    organizationId: 'org-bob',
    role: Role.SUPERADMIN,
    disabled: false,
  });
  memberships.set('uo-admin', {
    id: 'uo-admin',
    userId: admin.id,
    organizationId: 'org-admin',
    role: Role.SUPERADMIN,
    disabled: false,
  });
  memberships.set('uo-target', {
    id: 'uo-target',
    userId: target.id,
    organizationId: 'org-target',
    role: Role.SUPERADMIN,
    disabled: false,
  });

  return { alice, bob, admin, target };
};

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [DualCredTestModule],
  })
    .useMocker(() => ({}))
    .compile();

  app = moduleRef.createNestApplication({ logger: false });
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

beforeEach(() => {
  vi.stubEnv('FRONTEND_URL', 'https://postiz.example.com');
  vi.stubEnv('NOT_SECURED', '');
  switchUserMock.mockClear();
  syncCustomerEmailsAfterSwitchMock.mockClear();
  userServiceStub.getUserById.mockClear();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.close();
});

describe('S-C2: dual header/cookie credential conflict rule', () => {
  it('rejects conflicting header and cookie users with 403 and clears legacy auth cookie (without logout header)', async () => {
    const { alice, bob } = seedUsers();
    const bobHeader = signSession(bob);
    const aliceCookie = signSession(alice);

    const res = await fetch(`${baseUrl}/user/self`, {
      headers: {
        auth: bobHeader,
        cookie: `auth=${aliceCookie}`,
      },
    });

    expect(res.status).toBe(403);
    expect(res.headers.get('logout')).toBeNull();
    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toBeTruthy();
    expect(setCookie).toContain('auth=;');
    expect(setCookie).toMatch(/Max-Age=(?:0|-\d+)(?:;|$)/i);
    expect(setCookie).toContain('Domain=.example.com');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toMatch(/SameSite=None/i);
  });

  it('allows header-only, cookie-only, and same-user dual credentials', async () => {
    const { alice, bob } = seedUsers();
    const aliceHeader = signSession(alice, { tab: 't1' });
    const aliceCookie = signSession(alice, { tab: 't2' });
    const bobHeader = signSession(bob);

    const headerOnly = await fetch(`${baseUrl}/user/self`, {
      headers: { auth: bobHeader },
    });
    expect(headerOnly.status).toBe(200);
    expect((await headerOnly.json()).id).toBe(bob.id);
    expect(headerOnly.headers.get('set-cookie')).toBeNull();

    const cookieOnly = await fetch(`${baseUrl}/user/self`, {
      headers: { cookie: `auth=${aliceCookie}` },
    });
    expect(cookieOnly.status).toBe(200);
    expect((await cookieOnly.json()).id).toBe(alice.id);

    const sameUserDual = await fetch(`${baseUrl}/user/self`, {
      headers: {
        auth: aliceHeader,
        cookie: `auth=${aliceCookie}`,
      },
    });
    expect(sameUserDual.status).toBe(200);
    expect((await sameUserDual.json()).id).toBe(alice.id);
    expect(sameUserDual.headers.get('set-cookie')).toBeNull();
  });

  it('rejects invalid auth header even when a valid auth cookie is present', async () => {
    const { alice } = seedUsers();
    const res = await fetch(`${baseUrl}/user/self`, {
      headers: {
        auth: 'not-a-valid-session-jwt',
        cookie: `auth=${signSession(alice)}`,
      },
    });

    expect(res.status).toBe(401);
  });

  it('allows a valid header when the legacy cookie does not resolve to an active user', async () => {
    const { bob } = seedUsers();
    const deletedToken = signSession({
      id: 'deleted-user',
      email: 'gone@example.test',
      providerName: Provider.LOCAL,
      activated: true,
    });

    for (const badCookie of ['garbage-cookie', deletedToken]) {
      const res = await fetch(`${baseUrl}/user/self`, {
        headers: {
          auth: signSession(bob),
          cookie: `auth=${badCookie}`,
        },
      });
      expect(res.status).toBe(200);
      expect((await res.json()).id).toBe(bob.id);
    }
  });

  it('keeps impersonation independent for valid sessions, while rejecting conflicting dual auth before impersonation', async () => {
    const { alice, admin, target } = seedUsers();
    const adminAuth = signSession(admin);

    const allowed = await fetch(`${baseUrl}/user/self`, {
      headers: {
        auth: adminAuth,
        cookie: `auth=${adminAuth}`,
        impersonate: 'uo-target',
      },
    });
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.id).toBe(target.id);
    expect(body.impersonate).toBe(true);

    const conflicted = await fetch(`${baseUrl}/user/self`, {
      headers: {
        auth: adminAuth,
        cookie: `auth=${signSession(alice)}`,
        impersonate: 'uo-target',
      },
    });
    expect(conflicted.status).toBe(403);
    expect(conflicted.headers.get('set-cookie')).toContain('auth=;');
  });

  it('POST /user/switch rejects dual-credential conflict over HTTP and in UsersController.getRequestUserId', async () => {
    const { alice, bob, admin } = seedUsers();
    const adminAuth = signSession(admin);
    const aliceCookie = signSession(alice);

    // HTTP request with conflicting header & cookie rejects 403 + clears cookie before swap runs
    const conflictHttp = await fetch(`${baseUrl}/user/switch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        auth: adminAuth,
        cookie: `auth=${aliceCookie}`,
        impersonate: 'uo-alice',
      },
      body: JSON.stringify({ id: bob.id }),
    });
    expect(conflictHttp.status).toBe(403);
    expect(conflictHttp.headers.get('set-cookie')).toContain('auth=;');
    expect(switchUserMock).not.toHaveBeenCalled();

    // Direct controller seam: getRequestUserId returns null on conflict, rejecting switch
    const controller = new UsersController(
      {} as never,
      paymentServiceStub as never,
      {} as never,
      {} as never,
      userServiceStub as never,
      {} as never
    );
    await expect(
      controller.switchUser(
        { ...alice, isSuperAdmin: true } as never,
        bob.id,
        {
          headers: { auth: adminAuth },
          cookies: { auth: signSession(bob) },
        } as never
      )
    ).rejects.toMatchObject({ status: 400, message: 'Invalid user to switch to' });
    expect(switchUserMock).not.toHaveBeenCalled();

    // Single-channel and same-user dual /user/switch requests still succeed
    const sameUserHttp = await fetch(`${baseUrl}/user/switch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        auth: adminAuth,
        cookie: `auth=${signSession(admin, { tab: 't2' })}`,
        impersonate: 'uo-alice',
      },
      body: JSON.stringify({ id: bob.id }),
    });
    expect(sameUserHttp.status).toBe(201);
    expect(await sameUserHttp.json()).toEqual({ success: true });
    expect(switchUserMock).toHaveBeenCalledWith(alice.id, bob.id, admin.id);
  });
});
