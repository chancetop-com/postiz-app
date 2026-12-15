import { describe, expect, it, vi } from 'vitest';
import { Provider, Role } from '@prisma/client';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';

/**
 * Ticket 04: what a merchant account looks like and which organisation a
 * request actually runs in.
 *
 * The SSO account is an organisation-scoped SUPERADMIN, never a global admin.
 * Organisation selection keeps the historical order: the requested/SSO-chosen
 * organisation wins, disabled or foreign memberships are skipped, and the
 * first usable membership is the fallback. A missing organisation is not
 * repaired here.
 */

process.env.JWT_SECRET = 'ticket-04-org-secret';

describe('first-time merchant provisioning', () => {
  const run = async () => {
    let captured: any;
    const create = vi.fn(async ({ data }: { data: any }) => {
      captured = data;
      return { id: 'org-new', users: [{ user: { id: 'user-new' } }] };
    });
    const repository = new OrganizationRepository(
      { model: { organization: { create } } } as never,
      {} as never,
      {} as never,
      {} as never
    );

    await repository.createOrgAndUser(
      {
        company: 'Acme Ltd',
        email: 'merchant-9@sso.merchant',
        password: '',
        provider: Provider.GENERIC,
        providerId: 'merchant-9',
        datafast_visitor_id: undefined,
      },
      false,
      '203.0.113.7',
      'ticket-04'
    );

    return { create, data: captured };
  };

  it('creates exactly one organisation with one SUPERADMIN membership', async () => {
    const { create, data } = await run();

    expect(create).toHaveBeenCalledTimes(1);
    expect(data.name).toBe('Acme Ltd');
    expect(data.users.create.role).toBe(Role.SUPERADMIN);
  });
});

describe('merchant organisation selection', () => {
  it('does not replace an existing merchant selection when the first membership is disabled', async () => {
    const service = new AuthService(
      { getUserByProvider: async () => ({ id: 'user-1' }) } as never,
      {
        getOrgsByUserId: async () => [
          { id: 'org-disabled', users: [{ disabled: true, role: Role.USER }] },
          { id: 'org-enabled', users: [{ disabled: false, role: Role.USER }] },
        ],
      } as never,
      {} as never,
      {} as never,
      { verifyToken: async () => ({ merchantId: 'merchant-9', merchantName: 'Acme' }) } as never
    );

    // selection stays orgs[0]; request-time membership validity is applied by
    // the auth middleware, not by rewriting the stored selection
    const result = await service.ssoLogin('code');
    expect(result.orgId).toBe('org-disabled');
  });
});

describe('request-time organisation resolution', () => {
  const run = async (
    orgs: any[],
    { showorg, activated = true } = { showorg: undefined as string | undefined, activated: true }
  ) => {
    const updateApiKey = vi.fn();
    const middleware = new AuthMiddleware(
      {
        getOrgsByUserId: vi.fn().mockResolvedValue(orgs),
        updateApiKey,
      } as never,
      {
        getUserById: vi
          .fn()
          .mockResolvedValue({ id: 'user-1', activated, isSuperAdmin: false }),
      } as never
    );
    const auth = AuthChecker.signJWT({ id: 'user-1', email: 'merchant@example.test', providerName: 'GENERIC', activated: true });
    const req: any = {
      headers: { auth, ...(showorg ? { showorg } : {}) },
      cookies: {},
    };
    const res: any = {
      cookie: vi.fn(),
      header: vi.fn(),
      status: vi.fn().mockReturnThis(),
      send: vi.fn(),
    };
    const next = vi.fn();

    await middleware.use(req, res, next);
    return { req, res, next };
  };

  const org = (id: string, extra: any = {}) => ({
    id,
    apiKey: `key-${id}`,
    users: [{ disabled: false }],
    ...extra,
  });

  it('refuses a disabled membership with 403 and reload header instead of falling back', async () => {
    const { req, res, next } = await run(
      [
        org('org-disabled', { users: [{ disabled: true }] }),
        org('org-enabled'),
      ],
      { showorg: 'org-disabled' }
    );

    expect(req.org).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.header).toHaveBeenCalledWith('reload', 'true');
    expect(res.header).toHaveBeenCalledWith('stale-selection', 'showorg');
    expect(res.cookie).not.toHaveBeenCalled();
  });
});
