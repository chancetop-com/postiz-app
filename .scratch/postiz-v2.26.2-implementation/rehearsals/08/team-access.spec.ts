import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient, type User } from '@prisma/client';
import { chromium, type Browser, type Page } from 'playwright';
import { bundleDirectUploadPage as bundlePage } from '../../../../tests/azure-direct-picker.fixture';
import cookieParser from 'cookie-parser';
import { SettingsController } from '@gitroom/backend/api/routes/settings.controller';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { AuthService as Sessions } from '@gitroom/helpers/auth/auth.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';

const dbUrl = process.env.TEAM_SETTINGS_DATABASE_URL;
describe('team settings with PostgreSQL and a local mail provider', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;
  let orgId: string;
  let personalOrgId: string;
  let owner: User;
  let recipient: User;
  let member: User;
  let admin: User;
  let browser: Browser;
  let bundle: string;
  const mail = vi.fn();
  const fixture = randomUUID();

  async function request(
    user: User,
    org: string,
    path: string,
    method = 'GET',
    body?: object
  ) {
    return fetch(base + path, {
      method,
      headers: {
        auth: Sessions.signJWT(user),
        showorg: org,
        'content-type': 'application/json',
      },
      body: body && JSON.stringify(body),
    });
  }

  async function addUser(
    org: string,
    role: 'USER' | 'ADMIN' | 'SUPERADMIN',
    name: string,
    merchant = false
  ) {
    return prisma.user.create({
      data: {
        email: merchant
          ? fixture + '@sso.merchant'
          : name + '-' + fixture + '@example.test',
        providerName: merchant ? 'GENERIC' : 'LOCAL',
        providerId: merchant ? fixture : null,
        timezone: 0,
        organizations: { create: { organizationId: org, role } },
      },
    });
  }

  beforeAll(async () => {
    if (
      !dbUrl ||
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(dbUrl!).hostname)
    ) {
      throw new Error('Use a disposable loopback team settings database');
    }
    vi.stubEnv('JWT_SECRET', 'synthetic-team-settings-session');
    vi.stubEnv('EMAIL_PROVIDER', '');
    vi.stubEnv('EMAIL_FROM_ADDRESS', 'postiz@example.test');
    vi.stubEnv('EMAIL_FROM_NAME', 'Local Postiz');
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');
    prisma = new PrismaClient({ datasourceUrl: dbUrl });
    orgId = (
      await prisma.organization.create({
        data: { name: 'Synthetic merchant', apiKey: randomUUID() },
      })
    ).id;
    personalOrgId = (
      await prisma.organization.create({
        data: { name: 'Synthetic personal', apiKey: randomUUID() },
      })
    ).id;
    owner = await addUser(orgId, 'SUPERADMIN', 'owner', true);
    recipient = await addUser(personalOrgId, 'SUPERADMIN', 'recipient');
    member = await addUser(orgId, 'USER', 'member');
    admin = await addUser(orgId, 'ADMIN', 'admin');
    const tables = { model: prisma } as never;
    const orgs = new OrganizationRepository(tables, tables, tables);
    const email = new EmailService({
      client: {
        getRawClient: () => ({ workflow: { start: async () => ({}) } }),
      },
    } as never);
    email.emailService = {
      name: 'Local mail',
      validateEnvKeys: [],
      sendEmail: mail,
    };
    const notifications = new NotificationService(
      undefined,
      email,
      orgs,
      undefined
    );
    const service = new OrganizationService(orgs, notifications);
    const users = new UsersService(
      new UsersRepository(tables, tables),
      orgs,
      undefined,
      notifications
    );
    const auth = new AuthService(
      users,
      service,
      email,
      undefined,
      undefined,
      undefined
    );
    const module = await Test.createTestingModule({
      controllers: [SettingsController, UsersController],
      providers: [
        { provide: OrganizationService, useValue: service },
        { provide: UsersService, useValue: users },
        { provide: AuthService, useValue: auth },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    app = module.createNestApplication({ logger: false });
    app.use(cookieParser());
    const middleware = new AuthMiddleware(service, users);
    app.use(middleware.use.bind(middleware));
    const permissions = new PermissionsService(
      undefined,
      undefined,
      undefined,
      undefined
    );
    app.useGlobalGuards(
      new PoliciesGuard(new Reflector(), undefined, permissions)
    );
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    vi.stubEnv('FRONTEND_URL', base);
    bundle = await bundlePage(
      '.scratch/postiz-v2.26.2-implementation/rehearsals/08/page.tsx'
    );
    browser = await chromium.launch({
      channel: process.platform === 'darwin' ? 'chrome' : undefined,
      executablePath: process.env.CHROME_PATH || undefined,
      headless: true,
    });
  }, 60000);

  async function openTeam() {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    await page.route(base + '/team-settings-fixture', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><div id="app"></div>',
      })
    );
    await page.goto(base + '/team-settings-fixture');
    await page.evaluate(
      ({ auth, org }) => {
        sessionStorage.setItem('auth', auth);
        sessionStorage.setItem('showorg', org);
      },
      { auth: Sessions.signJWT(owner), org: orgId }
    );
    await page.addScriptTag({ content: bundle });
    return page;
  }

  async function inviteFromPage(page: Page, user: User) {
    await page.getByRole('button', { name: 'Add another member' }).click();
    await page.getByPlaceholder('Enter email').fill(user.email);
    await page.locator('select[name=role]').selectOption('ADMIN');
    const response = page.waitForResponse(
      (res) =>
        res.url() === base + '/settings/team' &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Send Invitation Link' }).click();
    return response;
  }

  afterAll(async () => {
    await browser?.close();
    await app?.close();
    if (prisma && orgId) {
      const ids = (
        await prisma.userOrganization.findMany({
          where: { organizationId: { in: [orgId, personalOrgId] } },
          select: { userId: true },
        })
      ).map((row) => row.userId);
      await prisma.userOrganization.deleteMany({
        where: { organizationId: { in: [orgId, personalOrgId] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.organization.deleteMany({
        where: { id: { in: [orgId, personalOrgId] } },
      });
    }
    await prisma?.$disconnect();
    vi.unstubAllEnvs();
  });

  it('returns a usable link when the invitation mail provider declines delivery', async () => {
    mail.mockRejectedValue(new Error('synthetic provider unavailable'));
    const page = await openTeam();
    const response = await inviteFromPage(page, recipient);
    expect(response.status()).toBe(201);
    const result = await response.json();
    expect(result.emailFailed).toBe(true);
    const visibleLink = await page
      .getByRole('textbox', { name: 'Link' })
      .inputValue();
    expect(visibleLink).toBe(result.url);
    const link = new URL(visibleLink);
    await page.close();
    expect(link.origin).toBe(base);
    const joined = await request(
      recipient,
      personalOrgId,
      '/user/join-org',
      'POST',
      { org: link.searchParams.get('org') }
    );
    expect(joined.status).toBe(200);
    expect(joined.headers.get('showorg')).toBe(orgId);
    const roster = await (await request(owner, orgId, '/settings/team')).json();
    expect(roster.users).toContainEqual(
      expect.objectContaining({
        role: 'ADMIN',
        user: expect.objectContaining({ id: recipient.id }),
      })
    );
  });
  it('sends the same recipient-bound invitation URL through a healthy provider', async () => {
    mail.mockReset().mockResolvedValue({ accepted: true });
    const invited = await addUser(personalOrgId, 'USER', 'success');
    const page = await openTeam();
    const response = await inviteFromPage(page, invited);
    expect(response.status()).toBe(201);
    const result = await response.json();
    expect(result.emailFailed).toBeUndefined();
    expect(mail).toHaveBeenCalledTimes(1);
    const [to, subject, html] = mail.mock.calls[0];
    expect(to).toBe(invited.email);
    expect(subject).toContain('Synthetic merchant');
    expect(html).toContain('href="' + result.url + '"');
    await page.getByText('Invitation link sent').waitFor();
    await page.close();
    const joined = await request(
      invited,
      personalOrgId,
      '/user/join-org',
      'POST',
      { org: new URL(result.url).searchParams.get('org') }
    );
    expect(joined.headers.get('showorg')).toBe(orgId);
  }, 30000);

  it('changes an ordinary member both ways from Team Settings and displays each stored role after a reload', async () => {
    mail.mockReset().mockResolvedValue({ accepted: true });
    const page = await openTeam();
    const select = page.locator('select[name="role-' + member.id + '"]');
    expect(await select.inputValue()).toBe('USER');
    for (const role of ['ADMIN', 'USER']) {
      if (role === 'USER')
        mail.mockRejectedValue(
          new Error('synthetic role notification failure')
        );
      await select.selectOption(role);
      const response = page.waitForResponse(
        (res) =>
          res.url() === base + '/settings/team/' + member.id &&
          res.request().method() === 'PUT'
      );
      await page.getByRole('button', { name: 'Yes, change it!' }).click();
      const updated = await response;
      expect(updated.status()).toBe(200);
      expect(await updated.json()).toEqual(
        role === 'USER' ? { role, emailFailed: true } : { role }
      );
      const membership = await prisma.userOrganization.findUniqueOrThrow({
        where: {
          userId_organizationId: { userId: member.id, organizationId: orgId },
        },
      });
      expect(membership.role).toBe(role);
      await page.reload();
      await page.addScriptTag({ content: bundle });
      expect(await select.inputValue()).toBe(role);
    }
    await page.close();
  }, 30000);

  it('protects the owner membership and rejects ordinary role changes by ineligible callers', async () => {
    const edit = (who: User, target: User, role: string) =>
      request(who, orgId, '/settings/team/' + target.id, 'PUT', { role });
    expect((await edit(member, admin, 'USER')).status).toBe(400);
    expect((await edit(admin, member, 'ADMIN')).status).toBe(400);
    expect((await edit(owner, owner, 'USER')).status).toBe(400);
    expect((await edit(owner, member, 'SUPERADMIN')).status).toBe(400);
    const roster = await (await request(owner, orgId, '/settings/team')).json();
    for (const [user, role] of [
      [owner, 'SUPERADMIN'],
      [admin, 'ADMIN'],
      [member, 'USER'],
    ] as const) {
      expect(roster.users).toContainEqual(
        expect.objectContaining({
          role,
          user: expect.objectContaining({ id: user.id }),
        })
      );
    }
  });
});
