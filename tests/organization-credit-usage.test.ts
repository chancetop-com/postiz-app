import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import dayjs from 'dayjs';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BillingController } from '@gitroom/backend/api/routes/billing.controller';
import { CopilotController } from '@gitroom/backend/api/routes/copilot.controller';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { databaseCreditService } from './media-credit.fixture';
import { bundleDirectUploadPage } from './azure-direct-picker.fixture';

// Copilot exposes the credit balance alongside optional AI chat.
vi.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class {},
}));

const databaseUrl = process.env.CREDIT_USAGE_TEST_DATABASE_URL;
describe.runIf(databaseUrl)('selected organization credit usage', () => {
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  const account = (name: string) => ({
    name,
    org: randomUUID(),
    user: randomUUID(),
    membership: randomUUID(),
  });
  const admin = account('Billing Administrator');
  const alpha = account('Alpha Merchant');
  const beta = account('Beta Merchant');
  const free = account('Free Merchant');
  const accounts = [admin, alpha, beta, free];
  let token: string;
  let app: INestApplication;
  let origin: string;
  let browser: Browser;

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'usage-test-session');
    vi.stubEnv('FRONTEND_URL', 'http://127.0.0.1');
    vi.stubEnv('NOT_SECURED', 'true');
    const month = dayjs().startOf('month');
    for (const owner of accounts) {
      await db.organization.create({
        data: {
          id: owner.org,
          name: owner.name,
          apiKey: randomUUID(),
          users: {
            create: {
              id: owner.membership,
              role: 'SUPERADMIN',
              user: {
                create: {
                  id: owner.user,
                  email: owner.user + '@example.test',
                  name: owner.name,
                  isSuperAdmin: owner === admin,
                  providerName: 'LOCAL',
                  timezone: 0,
                },
              },
            },
          },
        },
      });
    }
    for (const [owner, amount] of [
      [alpha, 11],
      [beta, 21],
    ] as const) {
      await db.subscription.create({
        data: {
          organizationId: owner.org,
          createdAt: month.subtract(3, 'month').toDate(),
          subscriptionTier: 'TEAM',
          totalChannels: 10,
          period: 'MONTHLY',
        },
      });
      const media = await db.media.create({
        data: {
          organizationId: owner.org,
          name: 'Saved design',
          path: '/uploads/' + owner.org + '.png',
        },
      });
      await db.credits.createMany({
        data: [
          {
            organizationId: owner.org,
            credits: amount,
            createdAt: month.toDate(),
            source: 'design_editor',
            mediaId: media.id,
          },
          {
            organizationId: owner.org,
            credits: amount + 1,
            createdAt: month.subtract(1, 'day').toDate(),
          },
        ],
      });
    }
    token = AuthService.signJWT({
      id: admin.user,
      email: admin.user + '@example.test',
      providerName: 'LOCAL',
      activated: true,
    });
    const models = new PrismaRepository(db as PrismaService);
    const orgRepo = new OrganizationRepository(models, models, models, models);
    const orgs = new OrganizationService(orgRepo, undefined!);
    const users = new UsersService(
      new UsersRepository(models, new PrismaTransaction(db as PrismaService)),
      orgRepo,
      undefined!,
      undefined!
    );
    const controllers = [BillingController, UsersController, CopilotController];
    const providers = new Map<any, unknown>();
    for (const controller of controllers) {
      for (const dependency of Reflect.getMetadata(
        'design:paramtypes',
        controller
      )) {
        providers.set(dependency, {});
      }
    }
    providers.set(SubscriptionService, databaseCreditService(db));
    providers.set(UsersService, users);
    providers.set(OrganizationService, orgs);
    const module = await Test.createTestingModule({
      controllers,
      providers: Array.from(providers, ([provide, useValue]) => ({
        provide,
        useValue,
      })),
    }).compile();
    app = module.createNestApplication({ logger: false });
    const bundle = await bundleDirectUploadPage(
      'tests/credit-usage-browser.fixture.tsx'
    );
    const fixture = app.getHttpAdapter().getInstance();
    fixture.get('/fixture', (_req, res) =>
      res
        .type('html')
        .send('<main id="root"></main><script src="/fixture.js"></script>')
    );
    fixture.get('/fixture.js', (_req, res) => res.type('js').send(bundle));
    app.use(cookieParser());
    const auth = new AuthMiddleware(orgs, users);
    app.use(auth.use.bind(auth));
    await app.listen(0, '127.0.0.1');
    origin = await app.getUrl();
  }, 90000);

  afterAll(async () => {
    await browser?.close();
    await app?.close();
    const organizationId = { in: accounts.map((owner) => owner.org) };
    await db.$transaction([
      db.credits.deleteMany({ where: { organizationId } }),
      db.media.deleteMany({ where: { organizationId } }),
      db.subscription.deleteMany({ where: { organizationId } }),
      db.userOrganization.deleteMany({ where: { organizationId } }),
      db.organization.deleteMany({ where: { id: organizationId } }),
      db.user.deleteMany({
        where: { id: { in: accounts.map((owner) => owner.user) } },
      }),
    ]);
    await db.$disconnect();
    vi.unstubAllEnvs();
  });

  it('reconciles both merchants across the current and previous periods through HTTP', async () => {
    const usage = (owner: typeof alpha, page: number) =>
      fetch(origin + '/billing/credits-usage?page=' + page, {
        headers: { auth: token, impersonate: owner.membership },
      });
    for (const [owner, amount] of [
      [alpha, 11],
      [beta, 21],
    ] as const) {
      const current = await usage(owner, 0);
      expect(current.status).toBe(200);
      const body = await current.json();
      expect(body).toMatchObject({
        hasMore: true,
        rows: [
          {
            credits: amount,
            source: 'design_editor',
            path: '/uploads/' + owner.org + '.png',
          },
        ],
      });
      const previous = await usage(owner, 1);
      expect(previous.status).toBe(200);
      const older = await previous.json();
      expect(older).toMatchObject({
        to: body.from,
        hasMore: false,
        rows: [{ credits: amount + 1, source: null, path: null }],
      });
      console.info(
        owner.name,
        'HTTP 200, current and previous:',
        JSON.stringify([body, older])
      );
    }
    const denied = await usage(free, 0);
    expect(denied.status).toBe(404);
    console.info(free.name, 'HTTP', denied.status, await denied.text());
  });

  it('switches impersonated organizations and shows each source and saved media on the right period', async () => {
    const chrome =
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    browser = await chromium.launch({
      executablePath:
        process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
    });
    const page = await browser.newPage();
    page.on('pageerror', (error) => console.error(error.message));
    await page.addInitScript(
      (value) => sessionStorage.setItem('auth', value),
      token
    );
    await page.goto(origin + '/fixture');
    for (const [owner, amount] of [
      [alpha, 11],
      [beta, 21],
    ] as const) {
      await page.getByPlaceholder('Write the user details').fill(owner.name);
      await page.getByText(owner.name, { exact: false }).last().click();
      const request = (index: number) =>
        page.waitForResponse((response) =>
          response.url().endsWith('/billing/credits-usage?page=' + index)
        );
      const current = request(0);
      await page.getByText('AI Credits', { exact: true }).click();
      expect((await current).request().headers().impersonate).toBe(
        owner.membership
      );
      const row = page.locator('tbody tr');
      await row.waitFor();
      expect(await row.count()).toBe(1);
      expect(await row.getByRole('link').getAttribute('href')).toBe(
        '/uploads/' + owner.org + '.png'
      );
      expect(await row.getByRole('cell').allTextContents()).toContain(
        String(amount)
      );
      expect(await row.getByRole('cell').allTextContents()).toContain(
        'Design editor'
      );
      const previous = request(1);
      await page.getByRole('button', { name: 'Previous period' }).click();
      expect((await previous).request().headers().impersonate).toBe(
        owner.membership
      );
      await row.getByText(String(amount + 1), { exact: true }).waitFor();
      expect(await row.count()).toBe(1);
      expect(await row.getByRole('link').count()).toBe(0);
      expect(await row.getByRole('cell').allTextContents()).toEqual([
        expect.any(String),
        'AI images',
        String(amount + 1),
        '-',
        '-',
      ]);
      expect(
        await page.getByRole('button', { name: 'Previous period' }).isDisabled()
      ).toBe(true);
      console.info(
        owner.name,
        browser.version(),
        'displayed',
        amount,
        'and',
        amount + 1,
        'using membership',
        owner.membership
      );
      await page.keyboard.press('Escape');
      await page.getByText('X', { exact: true }).click();
    }
  }, 80000);
});
