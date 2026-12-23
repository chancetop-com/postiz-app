import 'reflect-metadata';
import { buildCommentFixture } from './social-comment-ui';
import { it, expect, vi } from 'vitest';
import { dmDatabase } from './direct-message-harness';
import { graph, instagram, startComments } from './social-comment-harness';

it.runIf(!!dmDatabase && !!process.env.CHROME_PATH)(
  'opens a collaborator discussion from the narrow list, reads replies and returns to the same row',
  async () => {
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
    const { chromium } = await import('playwright');
    const { bundle, css } = await buildCommentFixture();

    const inbox = await startComments();
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
    });
    try {
      const shop = await instagram(inbox);
      const backup = await shop.channel('4588', 'instagram-standalone');
      await inbox.db.integration.update({
        where: { id: backup },
        data: { name: 'Backup', scopes: '[]' },
      });
      graph(({ pathname }) => {
        if (pathname.endsWith('/media'))
          return {
            data: [
              { id: '90', owner: { id: 'other' }, caption: 'Autumn studio' },
            ],
          };
        if (pathname.endsWith('/90/comments'))
          return {
            data: Array.from({ length: 20 }, (_, i) => ({
              id: String(100 + i),
              text: 'Visitor question ' + i,
              from: { id: '88', username: 'Skye' },
              timestamp: '2026-12-11T10:00:00+0000',
              replies: {
                data: [{ id: String(200 + i), text: 'Studio answer ' + i }],
              },
            })),
          };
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
      const picker = page.getByRole('complementary', { name: 'Channels' });
      const current = picker.getByRole('button', { name: 'Shop (Instagram)' });
      const other = picker.getByRole('button', { name: 'Backup (Instagram)' });
      await current.click();
      expect((await picker.boundingBox())?.width).toBe(
        page.viewportSize()!.width
      );
      expect((await current.boundingBox())?.y).toBe(
        (await other.boundingBox())?.y
      );
      expect(await current.getByText('Shop').isVisible()).toBe(false);
      const item = page.getByRole('button', { name: /Visitor question 14/ });
      await item.scrollIntoViewIfNeeded();
      const before = await item.boundingBox();
      expect(await page.getByText('Studio answer 14').isVisible()).toBe(false);
      await item.click();
      await page.getByText('Studio answer 14').waitFor();
      await page
        .getByText(
          'Collaborators can read this discussion. Only the post owner can manage comments.'
        )
        .waitFor();
      expect(await page.getByRole('combobox').count()).toBe(0);
      expect(
        await page
          .getByRole('button', { name: /Reconnect|Reauthorize/ })
          .count()
      ).toBe(0);
      expect(await item.isVisible()).toBe(false);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expect.poll(() => item.boundingBox()).toEqual(before);
      expect(
        await item.evaluate((element) => document.activeElement === element)
      ).toBe(true);
      await page.setViewportSize({ width: 1250, height: 770 });
      await item.click();
      await page.getByText('Studio answer 14').waitFor();
      expect(await item.isVisible()).toBe(true);
      await expect
        .poll(async () => (await picker.boundingBox())?.width)
        .toBe(260);
      expect((await current.boundingBox())?.y).not.toBe(
        (await other.boundingBox())?.y
      );
      expect(await current.getByText('Shop').isVisible()).toBe(true);
      await page.getByRole('button', { name: 'Channels' }).click();
      await expect
        .poll(async () => (await picker.boundingBox())?.width)
        .toBe(100);
      expect(await page.getByText('Studio answer 14').isVisible()).toBe(true);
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
  'shows signed activity in the open inbox and withdraws the selected thread without a reload',
  async () => {
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
    const { chromium } = await import('playwright');
    const { bundle } = await buildCommentFixture();
    const inbox = await startComments();
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-browser');
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
    });
    try {
      const id = Date.now().toString();
      const shop = await instagram(inbox, id);
      graph(({ pathname }) => {
        if (pathname.endsWith('/me')) return { user_id: id };
        if (pathname.endsWith('/subscribed_apps'))
          return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
      });
      const page = await browser.newPage();
      page.setDefaultTimeout(4000);
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== inbox.base) return route.abort();
        if (url.pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><div id="root"></div>',
          });
        return route.continue();
      });
      await page.goto(inbox.base);
      await page.evaluate((headers) => {
        sessionStorage.setItem('auth', headers.auth);
        sessionStorage.setItem('showorg', headers.showorg);
      }, shop.headers);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const empty = page.getByText('No comments yet.');
      await empty.waitFor();
      const send = (verb: string, time: number) =>
        inbox.deliver(
          {
            object: 'instagram',
            entry: [
              {
                id,
                time,
                field: 'comments',
                value: {
                  id: '701',
                  text: 'New visitor',
                  media: { id: '801', caption: 'Today' },
                  timestamp: '2026-01-01T00:00:00Z',
                  verb,
                },
              },
            ],
          },
          'instagram-standalone',
          'local-browser'
        );
      expect((await send('add', 1775712300)).ok).toBe(true);
      await page
        .getByRole('button', { name: /New visitor/, pressed: true })
        .waitFor();
      await page.getByRole('article').getByText('New visitor').waitFor();
      const replyBatch = (values: object[], time: number) =>
        inbox.deliver(
          {
            object: 'instagram',
            entry: [
              {
                id,
                time,
                changes: values.map((value) => ({ field: 'comments', value })),
              },
            ],
          },
          'instagram-standalone',
          'local-browser'
        );
      const replies = Array.from({ length: 22 }, (_, index) => ({
        id: String(900 + index),
        media: { id: '801' },
        parent_id: '701',
        text: 'Visitor reply ' + index,
        timestamp: '2026-01-01T00:00:00Z',
      }));
      await replyBatch(replies, 1775712301);
      const removed = page.getByText('Visitor reply 21', { exact: true });
      await removed.waitFor();
      await replyBatch([{ ...replies[21], verb: 'delete' }], 1775712302);
      await removed.waitFor({ state: 'detached' });
      await page.getByText('Visitor reply 20', { exact: true }).waitFor();
      await send('delete', 1775712400);
      await empty.waitFor();
      expect(await page.getByText('New visitor').count()).toBe(0);
    } finally {
      await browser.close();
      await inbox.close();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  },
  30000
);
