import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ExecutionContext,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';

describe('S-C4: PoliciesGuard skips only /auth/ prefix routes', () => {
  class ProtectedController {
    @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
    adminAction() {
      return true;
    }
  }

  const buildGuard = () => {
    const permissions = new PermissionsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never
    );
    const guard = new PoliciesGuard(
      new Reflector(),
      {} as never,
      permissions
    );
    return { guard, permissions };
  };

  const contextFor = (
    path: string,
    role?: 'USER' | 'ADMIN' | 'SUPERADMIN'
  ): ExecutionContext =>
    ({
      getHandler: () => ProtectedController.prototype.adminAction,
      getClass: () => ProtectedController,
      switchToHttp: () => ({
        getRequest: () => ({
          path,
          query: {},
          org: role
            ? {
                id: 'org-1',
                createdAt: new Date('2026-01-01T00:00:00Z'),
                users: [{ role }],
              }
            : undefined,
        }),
      }),
    }) as unknown as ExecutionContext;

  it.each([
    '/posts/auth-x/comments',
    '/threads/auth/messages',
    '/auth-bypass/admin',
  ])(
    'does NOT skip policy enforcement when non-/auth/ path contains auth (%s)',
    async (path) => {
      vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');
      try {
        const { guard } = buildGuard();
        await expect(
          guard.canActivate(contextFor(path, 'USER'))
        ).rejects.toBeInstanceOf(SubscriptionException);
        await expect(
          guard.canActivate(contextFor(path, 'ADMIN'))
        ).resolves.toBe(true);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  );

  it.each([
    '/auth/login',
    '/auth/sso',
    '/integrations/social-connect/x',
    '/integrations/provider/x',
  ])('skips policy check for %s', async (path) => {
    const { guard, permissions } = buildGuard();
    const checkSpy = vi.spyOn(permissions, 'check');

    await expect(guard.canActivate(contextFor(path))).resolves.toBe(true);
    expect(checkSpy).not.toHaveBeenCalled();
  });
});

describe('S-L6: CreateOrgUserDto validates LOCAL email/password regardless of providerToken while public registration stays closed', () => {
  const pipe = new ValidationPipe({ transform: true });
  const validateDto = (body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype: CreateOrgUserDto });

  it.each([
    {
      label: 'missing email with providerToken placeholder',
      body: {
        provider: 'LOCAL',
        providerToken: 'placeholder',
        password: 'valid-password',
        company: 'Acme Ltd',
      },
    },
    {
      label: 'invalid email with providerToken placeholder',
      body: {
        provider: 'LOCAL',
        providerToken: 'placeholder',
        email: 'not-an-email',
        password: 'valid-password',
        company: 'Acme Ltd',
      },
    },
    {
      label: 'empty password with providerToken placeholder',
      body: {
        provider: 'LOCAL',
        providerToken: 'placeholder',
        email: 'merchant@example.test',
        password: '',
        company: 'Acme Ltd',
      },
    },
    {
      label: 'missing password with providerToken placeholder',
      body: {
        provider: 'LOCAL',
        providerToken: 'placeholder',
        email: 'merchant@example.test',
        company: 'Acme Ltd',
      },
    },
  ])('rejects LOCAL payload with 400 when $label', async ({ body }) => {
    await expect(validateDto(body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts valid LOCAL DTO payload and OAuth providerToken payload, while AuthController keeps public registration closed (403)', async () => {
    const localDto = await validateDto({
      provider: 'LOCAL',
      email: 'merchant@example.test',
      password: 'valid-password',
      company: 'Acme Ltd',
    });
    expect(localDto).toBeInstanceOf(CreateOrgUserDto);

    const providerDto = await validateDto({
      provider: 'GENERIC',
      providerToken: 'handoff-ref',
      company: 'Acme Ltd',
    });
    expect(providerDto).toBeInstanceOf(CreateOrgUserDto);

    const organizationService = {
      getCount: vi.fn().mockResolvedValue(0),
      createOrgAndUser: vi.fn(),
    };
    const authService = new AuthService(
      {} as never,
      organizationService as never,
      { hasProvider: () => false } as never,
      {} as never,
      {} as never,
      { lead: vi.fn(), queryParams: vi.fn() } as never
    );
    const controller = new AuthController(
      authService,
      { hasProvider: () => false } as never,
      { lead: vi.fn(), queryParams: vi.fn() } as never
    );

    const state = { status: 200, sent: '' };
    const response = {
      status(code: number) {
        state.status = code;
        return response;
      },
      type() {
        return response;
      },
      send(msg: string) {
        state.sent = msg;
        return response;
      },
    };

    await controller.register(
      { headers: {}, cookies: {} } as never,
      localDto,
      response as never,
      '127.0.0.1',
      'vitest'
    );

    expect(state.status).toBe(403);
    expect(state.sent).toContain('Register in the parent application');
    expect(organizationService.createOrgAndUser).not.toHaveBeenCalled();
  });
});
