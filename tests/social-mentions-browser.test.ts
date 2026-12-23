import 'reflect-metadata';
import { buildCommentFixture } from './social-comment-ui';
import { it, expect, vi } from 'vitest';
import { dmDatabase } from './direct-message-harness';
import { graph, instagram, startComments } from './social-comment-harness';

it.runIf(!!dmDatabase && !!process.env.CHROME_PATH)(
  'keeps a verified original and queue position after a preview expires, including a read-only tag without a link',
  async () => {
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
    const { chromium } = await import('playwright');
    const { bundle, css } = await buildCommentFixture();

    const inbox = await startComments();
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
    });
    try {
      vi.stubEnv('INSTAGRAM_APP_ID', '600');
      vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
      const shop = await instagram(inbox, '3618');
      graph((url) => {
        if (url.pathname.endsWith('/me'))
          return { user_id: '3618', username: 'cafe' };
        if (url.pathname.endsWith('/subscribed_apps'))
          return {
            data: [{ id: '600', subscribed_fields: ['comments', 'mentions'] }],
          };
        if (url.pathname.endsWith('/tags'))
          return {
            data: [
              {
                id: '222',
                caption: 'Plain tag',
                username: 'Pat',
                timestamp: '2026-01-01T00:00:00Z',
                media_type: 'IMAGE',
                media_url: 'https://expired.test/no.png',
              },
            ],
          };
      });
      await shop.http(shop.path + 'mentions');
      await inbox.deliver(
        {
          object: 'instagram',
          entry: [
            {
              id: '3618',
              time: 1775712300,
              changes: Array.from({ length: 20 }, (_, i) => ({
                field: 'mentions',
                value: {
                  media: {
                    id: String(9000 + i),
                    media_type: 'IMAGE',
                    media_url: 'https://expired.test/no.png',
                    permalink: 'https://www.instagram.com/p/' + i + '/',
                  },
                  from: { id: '903', username: 'Poster' },
                  caption: 'Morning ' + i,
                  timestamp: new Date(
                    Date.UTC(2026, 1, 1, 0, 0, i)
                  ).toISOString(),
                },
              })),
            },
          ],
        },
        'instagram',
        'local-instagram'
      );
      const page = await browser.newPage({
        viewport: { width: 390, height: 700 },
      });
      page.setDefaultTimeout(4000);
      await page.route('**/*', (route) => {
        const { origin, pathname } = new URL(route.request().url());
        if (origin !== inbox.base) return route.abort();
        if (pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><div id="root" style="height:100dvh;display:flex"></div>',
          });
        if (
          pathname.startsWith('/integrations/') ||
          pathname.startsWith('/social-comments/')
        )
          return route.continue();
        return route.abort();
      });
      await page.goto(inbox.base);
      await page.evaluate((headers) => {
        sessionStorage.setItem('auth', headers.auth);
        sessionStorage.setItem('showorg', headers.showorg);
      }, shop.headers);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.getByRole('tab', { name: 'Mentions' }).click();
      const article = page
        .getByRole('article')
        .filter({ hasText: 'Morning 4' });
      await article.getByRole('button', { name: /Morning 4/ }).click();
      expect(
        (
          await shop.http(shop.path + 'templates', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              title: 'Greeting',
              body: 'Welcome {Nickname}!',
            }),
          })
        ).ok
      ).toBe(true);
      await article.getByRole('button', { name: 'Quick replies' }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Insert' })
        .click();
      await expect
        .poll(() => article.getByRole('textbox').inputValue())
        .toBe('Welcome Poster!');
      await article.scrollIntoViewIfNeeded();
      const link = article.getByRole('link', { name: 'View original' });
      expect(await link.getAttribute('href')).toBe(
        'https://www.instagram.com/p/4/'
      );
      expect(await article.getByText('Can reply here').count()).toBe(0);
      const cover = article.getByRole('button', { name: 'Preview media' });
      const before = await article.boundingBox();
      await cover.click();
      await page.getByText('Preview unavailable.').waitFor();
      await page.keyboard.press('Escape');
      await expect.poll(() => article.boundingBox()).toEqual(before);
      expect(await article.getByRole('textbox').inputValue()).toBe(
        'Welcome Poster!'
      );
      expect(await link.isVisible()).toBe(true);
      await article.getByRole('button', { name: 'Back' }).click();
      await expect.poll(() => article.getByRole('textbox').count()).toBe(0);
      await page.setViewportSize({ width: 1250, height: 780 });
      await page
        .getByRole('article')
        .first()
        .getByRole('button', { pressed: true })
        .waitFor();
      const tag = page.getByRole('article').filter({ hasText: 'Plain tag' });
      await tag.getByRole('button', { name: /Plain tag/ }).click();
      await tag.getByText('Reply on the platform', { exact: true }).waitFor();
      expect(
        await tag.getByRole('button', { name: /Reply on the platform/ }).count()
      ).toBe(0);
      expect(await tag.getByRole('link').count()).toBe(0);
      const preview = tag.getByRole('button', { name: 'Preview media' });
      await preview.waitFor();
      expect(
        await tag.getByRole('button', { name: /Copy link/i }).count()
      ).toBe(0);
    } finally {
      await browser.close();
      await inbox.close();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  },
  30000
);

it.runIf(!!dmDatabase && !!process.env.CHROME_PATH)(
  'preserves position and verified originals when only TikTok captions have consent',
  async () => {
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    const { chromium } = await import('playwright');
    const { bundle, css } = await buildCommentFixture();

    const inbox = await startComments();
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
    });
    try {
      vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'local-browser');
      vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', '');
      const shop = await inbox.workspace();
      const id = await shop.channel('browser-37', 'tiktok-business');
      const scope = ['biz.brand.insights', 'user.account.type'];
      await inbox.db.integration.update({
        where: { id },
        data: { scopes: JSON.stringify(scope) },
      });
      vi.stubGlobal('fetch', async (input: string) => {
        const url = new URL(input);
        if (url.origin !== 'https://business-api.tiktok.com')
          throw Error('Unexpected provider');
        const path = url.pathname;
        const data = path.endsWith('/token_info/get/')
          ? { scope }
          : path.endsWith('/business/get/')
          ? { is_business_account: true }
          : path.endsWith('/mention/video/list/')
          ? {
              videos: Array.from({ length: 20 }, (_, i) => ({
                item_id: String(9200 + i),
                create_time: Math.floor(Date.now() / 1000) - i,
                caption: 'Visit number ' + i,
                thumbnail_url: 'https://expired.test/no.png',
                video_link: 'https://www.tiktok.com/@/video/' + (9200 + i),
              })),
              has_more: false,
            }
          : undefined;
        if (!data) throw Error('Unexpected read');
        return Response.json({ code: 0, data });
      });
      const page = await browser.newPage({
        viewport: { width: 390, height: 700 },
      });
      page.setDefaultTimeout(4000);
      await page.route('**/*', (route) => {
        const { origin, pathname } = new URL(route.request().url());
        if (origin !== inbox.base) return route.abort();
        if (pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><div id="root" style="height:100dvh;display:flex"></div>',
          });
        if (
          pathname.startsWith('/integrations/') ||
          pathname.startsWith('/social-comments/')
        )
          return route.continue();
        return route.abort();
      });
      await page.goto(inbox.base);
      await page.evaluate((headers) => {
        sessionStorage.setItem('auth', headers.auth);
        sessionStorage.setItem('showorg', headers.showorg);
      }, shop.headers);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.getByRole('tab', { name: 'Mentions' }).click();

      await page
        .getByText('Allow comment access to see mentions in comments.')
        .waitFor();
      expect(
        await page.getByRole('button', { name: 'Reauthorize Shop' }).isVisible()
      ).toBe(true);
      const article = page
        .getByRole('article')
        .filter({ hasText: 'Visit number 16' });
      await article.getByRole('button', { name: /Visit number 16/ }).click();
      await article.scrollIntoViewIfNeeded();
      const cover = article.getByRole('button', { name: 'Preview media' });
      const link = article.getByRole('link', { name: 'View original' });
      expect(await link.getAttribute('href')).toBe(
        'https://www.tiktok.com/@/video/9216'
      );
      const before = await article.boundingBox();
      await cover.click();
      await page.getByText('Preview unavailable.').waitFor();
      await page.keyboard.press('Escape');
      await expect.poll(() => article.boundingBox()).toEqual(before);
      expect(await link.isVisible()).toBe(true);
      expect(
        await article
          .getByRole('link', { name: /Reply on the platform/ })
          .isVisible()
      ).toBe(true);
      expect(await page.getByText('Can reply here').count()).toBe(0);
    } finally {
      await browser.close();
      await inbox.close();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  },
  30000
);
