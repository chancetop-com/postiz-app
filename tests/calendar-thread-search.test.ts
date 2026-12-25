import 'reflect-metadata';
import type { Page } from 'playwright';
import { build } from 'esbuild';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { ShortLinkService } from '@gitroom/nestjs-libraries/short-linking/short.link.service';
import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { expandPosts } from '@gitroom/helpers/utils/posts.list.minify';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

const databaseUrl = process.env.CALENDAR_SEARCH_TEST_DATABASE_URL;

describe.runIf(databaseUrl)('Calendar thread search', () => {
  const [first, second] = [randomUUID(), randomUUID()];
  const orgs = [first, second];
  const orgFilter = { organizationId: { in: orgs } };
  const statuses = ['publishing', 'unknown', 'prepared'];
  const date = new Date('2030-01-15T15:00:00Z');
  let app: INestApplication;
  let db: PrismaClient;
  let baseUrl: string;
  let auth: string;

  const post = (org: string, id: string, content: string) => ({
    id: org + id,
    integrationId: org,
    organizationId: org,
    group: org + id,
    publishDate: date,
    content,
  });
  async function get(org: string, path: string) {
    const res = await fetch(baseUrl + path, {
      headers: { auth, showorg: org },
    });
    expect(res.status).toBe(200);
    return res.json();
  }
  const search = (org: string, keywords: string, cursor = 0) =>
    get(
      org,
      '/posts/search?' +
        new URLSearchParams({ keywords, cursor: String(cursor) })
    );

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'local-calendar-search-sessions');
    const user = {
      id: randomUUID(),
      activated: true,
      providerName: 'LOCAL',
      email: 'calendar@example.test',
    };
    auth = AuthService.signJWT(user);
    db = new PrismaClient({ datasourceUrl: databaseUrl });
    await db.organization.createMany({
      data: orgs.map((id) => ({ id, name: id })),
    });
    await db.integration.createMany({
      data: orgs.map((id) => ({
        id,
        organizationId: id,
        internalId: id,
        providerIdentifier: 'x',
        type: 'social',
        name: 'Calendar channel',
        token: 'local',
      })),
    });
    await db.post.createMany({
      data: [
        { ...post(first, '-root', 'First thread'), state: 'DRAFT' },
        {
          ...post(first, '-reply', 'Shared keyword'),
          group: first + '-root',
          parentPostId: first + '-root',
        },
        {
          ...post(first, '-settings', 'Plain content'),
          settings: '{"location":"SettingsOnly"}',
        },
        post(second, '-other', 'Shared keyword in second organization'),
      ],
    });
    const channel = first + '-browser';
    await db.integration.create({
      data: {
        id: channel,
        organizationId: first,
        internalId: channel,
        providerIdentifier: 'browser-tiktok',
        type: 'social',
        name: 'Browser channel',
        token: 'local',
      },
    });

    for (const status of statuses) {
      const item = post(first, '-' + status, 'Browser status ' + status);
      const workflowId = item.id + '-run';
      await db.post.create({
        data: {
          ...item,
          integrationId: channel,
          browserWorkflowId: workflowId,
          browserOccurrences: { create: { workflowId, dueAt: date, status } },
        },
      });
    }
    const mod = await Test.createTestingModule({
      controllers: [PostsController],
      providers: [
        PostsService,
        PostsRepository,
        EncryptionService,
        IntegrationRepository,
        IntegrationService,
        IntegrationManager,
        ShortLinkService,
        { provide: PrismaRepository, useValue: { model: db } },
      ],
    })
      .overrideGuard(ThrottlerRealIpGuard)
      .useValue({ canActivate: () => true })
      .useMocker(() => ({}))
      .compile();
    app = mod.createNestApplication({ logger: false });
    app.use(
      '/calendar-test',
      (_req: unknown, res: import('express').Response) =>
        res
          .type('html')
          .send('<!doctype html><html><head></head><body></body></html>')
    );
    app.use(cookieParser());
    const middleware = new AuthMiddleware(
      {
        getOrgsByUserId: async () =>
          orgs.map((id) => ({
            id,
            users: [{ disabled: false }],
            apiKey: 'local',
          })),
      } as never,
      { getUserById: async () => user } as never
    );
    app.use(middleware.use.bind(middleware));
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    if (db) {
      await db.post.deleteMany({ where: orgFilter });
      await db.integration.deleteMany({ where: orgFilter });
      await db.organization.deleteMany({ where: { id: { in: orgs } } });
      await db.$disconnect();
    }
    vi.unstubAllEnvs();
  });

  it('returns the current organization’s thread root when only a reply matches and opens the full thread', async () => {
    const [a, b] = await Promise.all(
      orgs.map((org) => search(org, 'shared keyword'))
    );
    expect(a.posts.map((p: { id: string }) => p.id)).toEqual([first + '-root']);
    expect(b.posts.map((p: { id: string }) => p.id)).toEqual([
      second + '-other',
    ]);
    const thread = await get(first, '/posts/group/' + a.posts[0].group);
    expect(thread.posts.map((p: { content: string }) => p.content)).toEqual([
      'First thread',
      'Shared keyword',
    ]);
    expect((await search(first, 'SettingsOnly')).posts).toEqual([]);
  });

  it('filters a matching reply by its rescheduled root date and returns that root once', async () => {
    const root = post(first, '-moved', 'Moved thread');
    await db.post.create({
      data: { ...root, publishDate: new Date('2030-01-22') },
    });
    await db.post.createMany({
      data: ['a', 'b'].map((id) => ({
        ...post(first, '-moved-' + id, 'Rescheduled reply'),
        group: root.group,
        parentPostId: root.id,
      })),
    });
    const range = (day: string) =>
      get(
        first,
        '/posts/search?' +
          new URLSearchParams({
            keywords: 'Rescheduled reply',
            startDate: day + 'T00:00:00Z',
            endDate: day + 'T23:59:59Z',
          })
      );
    const filter = (field: string, value: string) =>
      get(
        first,
        '/posts/search?' +
          new URLSearchParams({
            keywords: 'Rescheduled reply',
            [field]: value,
          })
      );
    expect(
      (await filter('integrations', first)).posts.map(
        (p: { id: string }) => p.id
      )
    ).toEqual([root.id]);
    expect((await filter('integrations', second)).posts).toEqual([]);
    expect((await filter('customer', second)).posts).toEqual([]);
    expect((await range('2030-01-15')).posts).toEqual([]);
    expect(
      (await range('2030-01-22')).posts.map((p: { id: string }) => p.id)
    ).toEqual([root.id]);
  });

  it('matches a phrase and a word across inline formatting in a reply', async () => {
    await db.post.create({
      data: {
        ...post(first, '-formatted', 'spring <strong>sa</strong>le'),
        group: first + '-root',
        parentPostId: first + '-root',
      },
    });
    const result = await search(first, 'spring sale');
    expect(result.posts.map((item: { id: string }) => item.id)).toEqual([
      first + '-root',
    ]);
    expect((await search(second, 'spring sale')).posts).toEqual([]);
  });

  it('continues after an entire matching thread when the scan limit falls between replies', async () => {
    const root = post(first, '-boundary', 'Ordinary root');
    await db.post.create({ data: root });
    await db.post.createMany({
      data: [
        ...Array.from({ length: 999 }, (_, i) => ({
          ...post(
            first,
            '-boundary-markup-' + i,
            '<a href="/BoundaryWord">link</a>'
          ),
          publishDate: new Date('2030-02-01'),
        })),
        ...['1', '2'].map((i) => ({
          ...post(first, '-boundary-reply-' + i, 'BoundaryWord'),
          group: root.group,
          parentPostId: root.id,
        })),
      ],
    });
    const page = await search(first, 'BoundaryWord');
    expect(page.posts.map((p: { id: string }) => p.id)).toEqual([root.id]);
    expect((await search(first, 'BoundaryWord', page.cursor)).posts).toEqual(
      []
    );
    await db.post.deleteMany({
      where: { organizationId: first, id: { startsWith: first + '-boundary' } },
    });

  });

  it('returns the active publishing, review and prepared badges shown in the calendar', async () => {
    const calendar = expandPosts(
      await get(first, '/posts?startDate=2030-01-15&endDate=2030-01-16')
    );
    const results = await search(first, 'Browser status');
    const expected = statuses.map((status) => ({
      id: first + '-' + status,
      browserWorkflowId: first + '-' + status + '-run',
      browserStatus: status === 'unknown' ? 'needs_review' : status,
    }));
    for (const row of expected) {
      expect(calendar.posts).toContainEqual(expect.objectContaining(row));
      expect(results.posts).toContainEqual(expect.objectContaining(row));
    }
  });

  it.runIf(process.env.CALENDAR_SEARCH_TEST_CHROMIUM)(
    'searches in two tabs, saves the thread and continues an empty page in Chinese',
    async () => {
      const { chromium } = await import('playwright');
      const filler = Array.from({ length: 1000 }, (_, index) => ({
        ...post(
          first,
          '-markup-' + index,
          '<a href="/LaterNeedle/EmptyTail">Plain</a>'
        ),
        publishDate: new Date('2030-02-01'),
      }));
      await db.post.createMany({
        data: [
          ...filler,
          { ...post(first, '-later', 'LaterNeedle in text'), state: 'DRAFT' },
        ],
      });
      const bundle = await build({
        entryPoints: ['tests/calendar-search-browser.fixture.tsx'],
        bundle: true,
        write: false,
        minify: true,
        tsconfig: 'apps/frontend/tsconfig.json',
        jsx: 'automatic',
        platform: 'browser',
        format: 'iife',
        alias: { 'react-use-cookie': 'react-use-cookie/index.js' },
        define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
        loader: { '.css': 'empty' },
      });
      const browser = await chromium.launch({
        executablePath: process.env.CALENDAR_SEARCH_TEST_CHROMIUM,
        headless: true,
      });
      try {
        const context = await browser.newContext();
        await context.route('**/*', (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== baseUrl) return route.abort();
          if (
            url.pathname.startsWith('/posts') ||
            url.pathname === '/calendar-test'
          )
            return route.continue();
          if (url.pathname === '/copilot/chat')
            return route.fulfill({
              json: {
                agents: {
                  default: { name: 'default', description: 'Local fixture' },
                },
                actions: [],
                version: 'local',
              },
            });
          if (url.pathname.includes('shortlink'))
            return route.fulfill({ json: { shortlink: 'NO' } });
          if (url.pathname.includes('plugs'))
            return route.fulfill({ json: { internalPlugs: [] } });
          return route.fulfill({ json: [] });
        });
        async function open(org: string, lang: string) {
          const page = await context.newPage();
          page.setDefaultTimeout(7000);
          page.on('pageerror', (error) => console.error('UI:', error.message));
          page.on('response', (res) => {
            if (new URL(res.url()).pathname.startsWith('/posts') && !res.ok())
              console.error(res.status(), new URL(res.url()).pathname);
          });
          await page.goto(
            baseUrl +
              '/calendar-test?startDate=2030-01-15&endDate=2030-01-16&lang=' +
              lang
          );
          await page.evaluate(
            ({ org, auth }) => {
              sessionStorage.setItem('auth', auth);
              sessionStorage.setItem('showorg', org);
            },
            { org, auth }
          );
          await page.addScriptTag({ content: bundle.outputFiles[0].text });
          const label = lang === 'en' ? 'Search posts' : '搜索帖子';
          await page.locator('[data-tooltip-content="' + label + '"]').click();
          return page;
        }
        const a = await open(first, 'en');
        const b = await open(second, 'en');
        const field = (page: Page) =>
          page.getByPlaceholder('Search posts by keywords');
        const results = (page: Page) =>
          page.locator('.whitespace-pre-line').filter({ has: field(page) });
        await Promise.all(
          [a, b].map((page) => field(page).fill('shared keyword'))
        );
        await results(a).getByText('First thread', { exact: true }).waitFor();
        await results(b)
          .getByText('Shared keyword in second organization', { exact: true })
          .waitFor();
        expect(
          await a
            .getByText('Shared keyword in second organization', { exact: true })
            .count()
        ).toBe(0);
        expect(await b.getByText('First thread', { exact: true }).count()).toBe(
          0
        );

        await a.route('**/posts/search?*', (route) =>
          route.fulfill({ status: 500, json: { message: 'Unavailable' } })
        );
        await field(a).fill('Browser status');
        await results(a).getByRole('alert').waitFor();
        await a.unroute('**/posts/search?*');
        await results(a).getByRole('button', { name: 'Try again' }).click();

        await a.getByText('Publishing', { exact: true }).waitFor();
        await a.getByRole('button', { name: 'Needs review' }).waitFor();
        await a
          .getByText('Prepared without publishing', { exact: true })
          .waitFor();

        const workflowId = first + '-unknown-run';
        await a.route('**/browser-publishing/review/*', async (route) => {
          if (route.request().method() === 'PUT') {
            await db.browserPostOccurrence.update({
              where: { workflowId },
              data: { status: 'published' },
            });
            return route.fulfill({ json: { status: 'published' } });
          }
          return route.fulfill({ json: { status: 'needs_review' } });
        });
        await results(a).getByRole('button', { name: 'Needs review' }).click();
        await a.getByLabel('Published', { exact: true }).check();
        await a.getByRole('button', { name: 'Record outcome' }).click();
        await a
          .getByText('Publication confirmed', { exact: true })
          .first()
          .waitFor();
        await a.keyboard.press('Escape');
        await results(a)
          .getByRole('button', { name: 'Needs review' })
          .waitFor({ state: 'detached' });

        await field(a).fill('shared keyword');
        await a.locator('input[type=date]').first().fill('2029-01-01');
        await results(a).getByText('First thread', { exact: true }).click();
        const edit = a.locator('[contenteditable=true]');
        await edit.first().waitFor();
        expect(await edit.allTextContents()).toContain('Shared keyword');
        await edit.first().fill('Edited thread root');
        const saved = a.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === '/posts' &&
            res.request().method() === 'POST'
        );
        await a
          .getByRole('button', { name: /^Save as draft$/i })
          .last()
          .click();
        expect((await saved).ok()).toBe(true);
        await edit.first().waitFor({ state: 'detached' });
        expect(await field(a).inputValue()).toBe('shared keyword');
        expect(await a.locator('input[type=date]').first().inputValue()).toBe(
          '2029-01-01'
        );
        await results(a)
          .getByText('Edited thread root', { exact: true })
          .waitFor();
        expect(await a.locator('output').textContent()).toContain(
          'Edited thread root'
        );

        await results(a)
          .getByText('Edited thread root', { exact: true })
          .click();
        await edit.first().waitFor();
        await a.keyboard.press('Escape');
        await a.getByRole('button', { name: 'Yes', exact: true }).click();
        await edit.first().waitFor({ state: 'detached' });
        expect(await field(a).inputValue()).toBe('shared keyword');
        expect(await a.locator('input[type=date]').first().inputValue()).toBe(
          '2029-01-01'
        );

        await field(a).fill('LaterNeedle');
        await results(a).getByText('Load more').click();
        await results(a).getByText('LaterNeedle in text').click();
        await edit.first().fill('LaterNeedle after editing the second page');
        const secondPageSave = a.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === '/posts' &&
            res.request().method() === 'POST'
        );
        await a
          .getByRole('button', { name: /^Save as draft$/i })
          .last()
          .click();
        expect((await secondPageSave).ok()).toBe(true);
        await edit.first().waitFor({ state: 'detached' });
        await results(a)
          .getByText('LaterNeedle after editing the second page')
          .waitFor();
        expect(await results(a).getByText('Load more').count()).toBe(0);

        const zh = await open(first, 'zh');
        await zh.getByText('请输入至少 2 个字符来搜索你的帖子').waitFor();
        const input = zh.getByPlaceholder('按关键词搜索帖子');
        await zh.getByText('从', { exact: true }).waitFor();
        await zh.getByText('到', { exact: true }).waitFor();
        await input.fill('SettingsOnly');
        await zh.getByText('未找到帖子').waitFor();
        const firstPage = zh.waitForResponse((res) => {
          const url = new URL(res.url());
          return (
            url.pathname === '/posts/search' &&
            url.searchParams.get('keywords') === 'LaterNeedle'
          );
        });
        await input.fill('LaterNeedle');
        expect(await (await firstPage).json()).toEqual({
          posts: [],
          hasMore: true,
          cursor: 1000,
        });
        await zh.getByText('加载更多').click();
        await zh
          .locator('.whitespace-pre-line')
          .getByText('LaterNeedle after editing the second page', {
            exact: true,
          })
          .waitFor();
        expect(await zh.getByText('加载更多').count()).toBe(0);
        await input.fill('EmptyTail');
        await zh.getByText('加载更多').click();
        await zh.getByText('没有更多帖子了').waitFor();
      } finally {
        await browser.close();
      }
    },
    90000
  );
});
