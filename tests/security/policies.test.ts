import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { validate } from 'class-validator';
import { JSDOM } from 'jsdom';
import { parse } from 'yaml';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { OAuthService } from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service';
import { CreateOAuthAppDto } from '@gitroom/nestjs-libraries/dtos/oauth/create-oauth-app.dto';
import { UpdateOAuthAppDto } from '@gitroom/nestjs-libraries/dtos/oauth/update-oauth-app.dto';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { SuperAdminGuard } from '@gitroom/backend/services/auth/super.admin.guard';

describe('06 OAuth redirect policy', () => {
  for (const url of [
    'https://client.example.test/return',
    'http://localhost/return',
    'ftp://client.example.test/return',
  ]) {
    it(`checks create, update and an existing static app with ${url}`, async () => {
      const allowed = !url.startsWith('ftp:');
      for (const Dto of [CreateOAuthAppDto, UpdateOAuthAppDto]) {
        const dto = Object.assign(new Dto(), {
          name: 'Local client',
          redirectUrl: url,
        });
        const errors = await validate(dto);
        expect(errors.map((error) => error.property)).toEqual(
          allowed ? [] : ['redirectUrl']
        );
      }
      const app = {
        clientId: 'local-client',
        // getAppByClientId includes the relation even when no logo is configured.
        picture: null,
        dynamic: false,
        redirectUrl: url,
      };
      const service = new OAuthService({
        getAppByClientId: async () => app,
      } as never);
      const request = service.validateAuthorizationRequest(app.clientId);
      if (allowed) await expect(request).resolves.toEqual(app);
      else await expect(request).rejects.toMatchObject({ status: 400 });
    });
  }
});

describe('07 privileged organization API', () => {
  let app: INestApplication;
  let orgRole: string;

  beforeAll(async () => {
    // Model one active membership with a platform-super-admin user. Apply the
    // actual repository predicate to that row at the Prisma boundary.
    const findFirst = async ({ where }: any) => {
      if (
        where.organizationId !== 'org-a' ||
        where.disabled !== false ||
        !where.user.isSuperAdmin
      )
        return null;
      return !where.role || where.role === orgRole ? { role: orgRole } : null;
    };
    const repository = new OrganizationRepository(
      undefined!,
      { model: { userOrganization: { findFirst } } } as never,
      undefined!,
      undefined!
    );
    const module = await Test.createTestingModule({
      controllers: [PublicIntegrationsController],
      providers: [
        SuperAdminGuard,
        {
          provide: OrganizationService,
          useValue: new OrganizationService(repository, undefined!),
        },
        {
          provide: UsersService,
          useValue: {
            getImpersonateUser: async (name: string) =>
              name === 'Example' ? [{ id: 'local-user', name }] : [],
          },
        },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    app = module.createNestApplication({ logger: false });
    app.use((req, _res, next) => {
      req.org = { id: 'org-a' };
      next();
    });
    await app.listen(0, '127.0.0.1');
  });
  afterAll(async () => {
    await app?.close();
  });

  it.each(['USER', 'ADMIN', 'SUPERADMIN'])(
    'checks membership role %s for the public user directory',
    async (role) => {
      orgRole = role;
      const response = await fetch(
        (await app.getUrl()) + '/public/v1/users?name=Example'
      );
      console.log('User directory', role, response.status);
      if (role === 'SUPERADMIN') {
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual([
          { id: 'local-user', name: 'Example' },
        ]);
      } else {
        expect(response.status).toBe(403);
      }
    }
  );
});

it('09 resolves the fixed ws from the root and each overridden consumer', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const lock = parse(readFileSync('pnpm-lock.yaml', 'utf8'));
  const require = createRequire(new URL('../../package.json', import.meta.url));
  const resolved = lock.importers['.'].dependencies.ws.version.split('(')[0];
  expect(resolved).toBe('8.23.2');
  expect(manifest.dependencies.ws).toBe(resolved);
  expect(lock.importers['.'].dependencies.ws.specifier).toBe(resolved);
  expect(require('ws/package.json').version).toBe(resolved);
  for (const [consumer, selector] of [
    ['engine.io-client', 'engine.io-client>ws'],
    ['viem', 'viem>ws'],
    ['@copilotkit/runtime', '@copilotkit/runtime>ws@8'],
  ]) {
    expect(manifest.pnpm.overrides[selector]).toBe(resolved);
    expect(lock.overrides[selector]).toBe(resolved);
    const version = createRequire(require.resolve(consumer))(
      'ws/package.json'
    ).version;
    console.log('Installed ws', consumer, version);
    expect(version).toBe(resolved);
  }
  const legacy = createRequire(
    require.resolve('@walletconnect/jsonrpc-ws-connection')
  );
  expect(legacy('ws/package.json').version).toBe('7.5.14');
  for (const [name, versions] of Object.entries({
    ws: ['7.5.14', '8.23.2'],
    dompurify: ['3.5.1'],
    'follow-redirects': ['1.16.3'],
    'node-forge': ['1.4.4'],
    'cross-spawn': ['7.1.2'],
  })) {
    const installed = Object.keys(lock.packages)
      .filter((key) => key.startsWith(name + '@'))
      .map((key) => key.slice(name.length + 1));
    expect(installed.sort()).toEqual(versions);
  }
});

it('10 keeps angle brackets in a post attribute encoded and preserves the formatted body and mention', () => {
  const post =
    '<p><strong>Update</strong> <a href="https://docs.example.test" title="Q &lt; R &gt; S">table</a> <span data-mention-id="local-team">@team</span></p>';
  const output = stripHtmlValidation(
    'html',
    post,
    false,
    false,
    false,
    (id, label) => `${id}:${label}`
  );
  expect(output).toContain('title="Q &lt; R &gt; S"');
  expect(output).toContain('<strong>Update</strong>');
  expect(output).toContain('local-team:@team');
});

it('10 preserves the HTML reader’s link title, query and visible comparison text', () => {
  const input =
    '<p>Tea &amp; coffee &lt; 5 <a href="https://docs.example.test/?a=1&amp;b=2" title="A&nbsp;B &amp; &quot;C&quot;">Notes</a></p>';
  const output = stripHtmlValidation('html', input);
  const document = JSDOM.fragment(output);
  const link = document.querySelector('a');
  expect(link?.getAttribute('title')).toBe('A\u00a0B & "C"');
  expect(link?.getAttribute('href')).toBe('https://docs.example.test/?a=1&b=2');
  expect(document.textContent).toBe('Tea & coffee < 5 Notes');
});
