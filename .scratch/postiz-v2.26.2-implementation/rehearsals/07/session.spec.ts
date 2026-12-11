import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { build } from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright';
import dayjs from 'dayjs';
import express from 'express';
import cookieParser from 'cookie-parser';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { SsoService } from '@gitroom/backend/services/auth/sso.service';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import { AuthService as Tokens } from '@gitroom/helpers/auth/auth.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';

const rehearsal = '.scratch/postiz-v2.26.2-implementation/rehearsals/07';
const url = new URL(process.env.DATABASE_URL!);
if (!['localhost', '127.0.0.1'].includes(url.hostname))
  throw Error('Expected a loopback test database');
const schema = 'merchant_session_' + randomUUID().replaceAll('-', '');
url.searchParams.set('schema', schema);
const db = new PrismaClient({ datasourceUrl: url.toString() });
let app: INestApplication;
let browser: Browser;
let origin: string;
let createdSchema = false;
const outbox = new Map<string, string>();

beforeAll(async () => {
  await db.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  createdSchema = true;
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
  const assets = await build({
    entryPoints: [rehearsal + '/page.tsx'],
    bundle: true,
    write: false,
    tsconfig: 'apps/frontend/tsconfig.json',
    jsx: 'automatic',
    platform: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    alias: { 'react-use-cookie': 'react-use-cookie/index.js' },
    loader: { '.css': 'empty' },
    // This rehearsal exercises the configured OAuth login, not the optional wallets.
    plugins: [
      {
        name: 'unused-wallets',
        setup(plugin) {
          plugin.onResolve(
            { filter: /\/auth\/providers\/(wallet|farcaster)\.provider$/ },
            () => ({ path: 'unused', namespace: 'wallet' })
          );
          plugin.onLoad({ filter: /.*/, namespace: 'wallet' }, () => ({
            contents:
              'export const FarcasterProvider = () => null; export default () => null;',
          }));
        },
      },
    ],
  });
  const module = await Test.createTestingModule({
    imports: [
      ThrottlerModule.forRoot({ throttlers: [{ ttl: 60000, limit: 1000 }] }),
    ],
    controllers: [
      AuthController,
      UsersController,
      IntegrationsController,
      PostsController,
    ],
    providers: [
      AuthService,
      SsoService,
      AuthMiddleware,
      OrganizationService,
      OrganizationRepository,
      UsersService,
      UsersRepository,
      PostsService,
      PostsRepository,
      IntegrationService,
      IntegrationRepository,
      {
        provide: EmailService,
        useValue: {
          hasProvider: () => true,
          sendEmailSync: async (to: string, _subject: string, html: string) =>
            outbox.set(to, html),
        },
      },
      { provide: PrismaRepository, useValue: { model: db } },
      {
        provide: IntegrationManager,
        useValue: {
          getSocialIntegration: () => ({
            identifier: 'instagram',
            editor: 'normal',
          }),
        },
      },
      { provide: AutomationService, useValue: { channelActions: () => [] } },
      {
        provide: AuthProviderManager,
        useValue: {
          getProvider: () => ({
            generateLink: ({ state }: { state: string }) =>
              origin + '/fixture/oauth?state=' + state,
            getToken: async (code: string) =>
              code === 'local-code' && 'local-provider-session',
            getUser: async (token: string) =>
              token === 'local-provider-session' && {
                id: 'google-user',
                email: 'oauth@example.test',
              },
          }),
        },
      },
    ],
  })
    .useMocker(() => ({}))
    .compile();
  app = module.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  app.use(cookieParser());
  const middleware = module.get(AuthMiddleware);
  app.use(
    ['/api/user', '/api/integrations', '/api/posts'],
    middleware.use.bind(middleware)
  );
  const server: express.Express = app.getHttpAdapter().getInstance();
  server.get('/fixture/app.js', (_req, res) =>
    res.type('js').send(assets.outputFiles[0].text)
  );
  server.get('/fixture/oauth', (req, res) =>
    res.redirect(
      '/auth?provider=GOOGLE&code=local-code&state=' + req.query.state
    )
  );
  const codes = new Set(['first', 'return', 'other-tab']);
  server.post('/fixture/sso', express.json(), (req, res) => {
    if (!codes.delete(req.body.auth_code)) return res.sendStatus(400);
    res.json({
      merchant_id: 'merchant-parent-id',
      merchant_name: 'Merchant team',
    });
  });
  server.get(/^\/(sso|auth|launches|analytics)(\/.*)?$/, (_req, res) =>
    res
      .type('html')
      .send(
        '<!doctype html><main></main><script src="/fixture/app.js"></script>'
      )
  );
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  process.env.SSO_SERVER_URL = origin + '/fixture/sso';
  process.env.FRONTEND_URL = origin;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  console.log(
    'Chromium',
    browser.version(),
    'PostgreSQL',
    (await db.$queryRaw<{ version: string }[]>`select version()`)[0].version
  );
  for (const id of ['merchant-org', 'selected', 'other', 'admin-org', 'team']) {
    await db.organization.create({
      data: { id, name: id, apiKey: 'local-' + id },
    });
  }
  await db.user.create({
    data: {
      id: 'merchant',
      email: 'merchant@sso.merchant',
      providerName: 'GENERIC',
      providerId: 'merchant-parent-id',
      activated: true,
      timezone: 0,
      organizations: {
        create: {
          id: 'original-member',
          organizationId: 'merchant-org',
          role: 'SUPERADMIN',
        },
      },
    },
  });
  await db.integration.create({
    data: {
      id: 'existing-channel',
      organizationId: 'merchant-org',
      providerIdentifier: 'instagram',
      name: 'Historical channel',
      type: 'social',
      internalId: 'existing-page',
      token: 'local',
      scopes: '[]',
    },
  });
  await db.post.create({
    data: {
      id: 'scheduled',
      organizationId: 'merchant-org',
      integrationId: 'existing-channel',
      group: 'original-group',
      publishDate: new Date('2030-01-14T12:00:00Z'),
      content: 'Existing schedule',
    },
  });
}, 60000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  if (createdSchema)
    await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
  await db.$disconnect();
});

async function switchContext(page: Page, target: string, action: string) {
  await page
    .getByRole('textbox', { name: 'Target membership or organization' })
    .fill(target);
  await Promise.all([
    page.waitForNavigation(),
    page.getByRole('button', { name: action }).click(),
  ]);
}
type Workspace = {
  id: string;
  orgId: string;
  channels: string[];
  posts: string[];
  impersonate: boolean;
};
async function visible(page: Page): Promise<Workspace> {
  return JSON.parse(
    await page.locator('output:not(:empty)').innerText({ timeout: 10000 })
  );
}
async function login(page: Page, email: string, password: string) {
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await page.locator('button[type=submit]').click();
}
const storage = (page: Page, key: string) =>
  page.evaluate((key) => sessionStorage.getItem(key), key);
const invite = (email: string, id: string) =>
  Tokens.signJWT({
    email,
    id,
    role: 'ADMIN',
    orgId: 'team',
    timeLimit: dayjs().add(1, 'hour').toISOString(),
  });

it('returns the merchant to existing channels and posts, and recovers the affected Chrome tab', async () => {
  const context = await browser.newContext();
  const first = await context.newPage();
  const second = await context.newPage();
  first.on('pageerror', (err) => console.error(err.message));
  for (const [page, code] of [
    [first, 'first'],
    [first, 'return'],
    [second, 'other-tab'],
  ] as const) {
    await page.goto(origin + '/sso?auth_code=' + code);
    expect(await visible(page)).toMatchObject({
      id: 'merchant',
      orgId: 'merchant-org',
      channels: ['existing-channel'],
      posts: ['scheduled'],
    });
  }
  expect(
    await db.user.count({ where: { providerId: 'merchant-parent-id' } })
  ).toBe(1);
  expect(
    await db.post.findUniqueOrThrow({ where: { id: 'scheduled' } })
  ).toMatchObject({
    state: 'QUEUE',
    integrationId: 'existing-channel',
    organizationId: 'merchant-org',
    publishDate: new Date('2030-01-14T12:00:00Z'),
  });
  for (const [page, org] of [
    [first, 'selected'],
    [second, 'other'],
  ] as const) {
    await db.userOrganization.create({
      data: { id: org + '-member', userId: 'merchant', organizationId: org },
    });
    await switchContext(page, org, 'Change workspace');
    expect((await visible(page)).orgId).toBe(org);
  }
  await db.userOrganization.update({
    where: { id: 'selected-member' },
    data: { disabled: true },
  });
  await first.reload();
  expect((await visible(first)).orgId).toBe('merchant-org');
  expect(await storage(first, 'showorg')).toBeNull();
  expect(await storage(second, 'showorg')).toBe('other');
  await second.reload();
  expect((await visible(second)).orgId).toBe('other');

  await db.user.create({
    data: {
      id: 'operator',
      email: 'operator@example.test',
      providerName: 'LOCAL',
      activated: true,
      timezone: 0,
      isSuperAdmin: true,
      password: Tokens.hashPassword('local-password'),
      organizations: {
        create: { organizationId: 'admin-org', role: 'SUPERADMIN' },
      },
    },
  });
  const operator = await browser.newContext();
  const active = await operator.newPage();
  const retained = await operator.newPage();
  for (const [page, membership] of [
    [active, 'other-member'],
    [retained, 'original-member'],
  ] as const) {
    await page.goto(origin + '/auth/login');
    await login(page, 'operator@example.test', 'local-password');
    expect((await visible(page)).id).toBe('operator');
    await switchContext(page, membership, 'Impersonate member');
    expect(await visible(page)).toMatchObject({
      id: 'merchant',
      impersonate: true,
    });
  }
  await db.userOrganization.update({
    where: { id: 'other-member' },
    data: { disabled: true },
  });
  await active.reload();
  expect(await visible(active)).toMatchObject({
    id: 'operator',
    orgId: 'admin-org',
    impersonate: false,
  });
  expect(await storage(active, 'impersonate')).toBeNull();
  await retained.reload();
  expect(await visible(retained)).toMatchObject({
    id: 'merchant',
    orgId: 'merchant-org',
    impersonate: true,
  });
  await db.organization.update({
    where: { id: 'merchant-org' },
    data: { deletedAt: new Date() },
  });
  await retained.reload();
  expect(await visible(retained)).toMatchObject({
    id: 'operator',
    orgId: 'admin-org',
    impersonate: false,
  });
  console.log(
    'SSO returned merchant/merchant-org; existing-channel and scheduled retained. Two tabs recovered org and impersonation separately.'
  );
  await context.close();
  await operator.close();
}, 60000);

it('uses an existing reset link and accepts invitations for password, OAuth and activation logins', async () => {
  for (const [id, providerName] of [
    ['password', 'LOCAL'],
    ['oauth', 'GOOGLE'],
    ['activation', 'LOCAL'],
  ] as const) {
    await db.user.create({
      data: {
        id,
        providerName,
        providerId: id === 'oauth' ? 'google-user' : null,
        email: id + '@example.test',
        timezone: 0,
        activated: id !== 'activation',
        password: Tokens.hashPassword('previous password'),
      },
    });
  }
  const closed = await fetch(origin + '/api/auth/can-register');
  expect(await closed.json()).toEqual({ register: false });
  for (const id of ['password', 'oauth', 'activation']) {
    const page = await browser.newPage();
    page.on('pageerror', (err) => console.error(err.message));
    const email = id + '@example.test';
    const token = invite(email, 'invite-' + id);
    if (id === 'password') {
      const reset = Tokens.signJWT({
        id,
        expires: dayjs().add(10, 'minutes').format('YYYY-MM-DD HH:mm:ss'),
      });
      await page.goto(origin + '/auth/forgot/' + reset);
      await page.locator('input[name=password]').fill('updated password');
      await page.locator('input[name=repeatPassword]').fill('updated password');
      await page.locator('button[type=submit]').click();
      await page.getByText(/successfully reset your password/i).waitFor();
    }
    await page.goto(origin + '/auth/login?org=' + token);
    if (id === 'oauth') {
      await page.getByText('Google', { exact: true }).click();
    } else {
      await login(
        page,
        email,
        id === 'password' ? 'updated password' : 'previous password'
      );
      if (id === 'activation') {
        await page.getByText(/not activated yet/i).waitFor();
        const sent = await page.request.post(
          origin + '/api/auth/resend-activation',
          { data: { email } }
        );
        expect(await sent.json()).toEqual({ success: true });
        const link = outbox.get(email)?.match(/href="([^"]+)"/)?.[1];
        expect(link).toMatch(/\/auth\/activate\//);
        await page.goto(link!);
      }
    }
    expect(await visible(page)).toMatchObject({ id, orgId: 'team' });
    expect(await storage(page, 'org-invite')).toBeNull();
    expect(await storage(page, 'showorg')).toBe('team');
    const membership = await db.userOrganization.findUniqueOrThrow({
      where: { userId_organizationId: { userId: id, organizationId: 'team' } },
    });
    expect(membership).toMatchObject({ role: 'ADMIN', disabled: false });
    expect(
      await db.acceptedOrganizationInvite.count({ where: { userId: id } })
    ).toBe(1);
    console.log(
      id,
      'visible org team, persisted ADMIN and one invitation receipt; tab invite cleared'
    );
    await page.close();
  }
}, 60000);
