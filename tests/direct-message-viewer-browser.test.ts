import { expect, it } from 'vitest';

// Geometry, hit testing and multi-touch need a real layout engine.
it.runIf(process.env.CHROME_PATH)(
  'supports zoom and pan in the viewer and keeps media, avatars and times aligned in history',
  async () => {
    const { chromium } = await import('playwright');
    const { build } = await import('esbuild');
    const { default: postcss } = await import('postcss');
    const { default: tailwind } = await import('tailwindcss');
    const { default: sharp } = await import('sharp');
    const { default: config } = await import(
      '../apps/frontend/tailwind.config.cjs'
    );
    const bundle = await build({
      entryPoints: ['tests/direct-message-viewer-browser.fixture.tsx'],
      bundle: true,
      write: false,
      tsconfig: 'apps/frontend/tsconfig.json',
      jsx: 'automatic',
      alias: { 'react-use-cookie': 'react-use-cookie/index.js' },
      define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
      loader: { '.css': 'empty' },
    });
    const { css } = await postcss([
      tailwind({
        ...config,
        content: [
          'apps/frontend/src/components/direct-messages/*.tsx',
          'apps/frontend/src/components/ui/media.viewer.tsx',
        ],
      }),
    ]).process('@tailwind base; @tailwind utilities;', { from: undefined });
    const body = await sharp({
      create: { width: 240, height: 180, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1000, height: 740 },
        hasTouch: true,
      });
      page.setDefaultTimeout(4000);
      const portrait = await sharp({
        create: { width: 540, height: 960, channels: 3, background: 'blue' },
      })
        .png()
        .toBuffer();
      const square = await sharp({
        create: {
          width: 240,
          height: 240,
          channels: 4,
          background: 'transparent',
        },
      })
        .png()
        .toBuffer();
      let videoRequests = 0;
      let photoRequests = 0;
      let releasePhoto!: () => void;
      const ready = new Promise<void>((resolve) => {
        releasePhoto = resolve;
      });
      await page.route('**/*', async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><div id="root"></div>',
          });
        if (
          pathname.startsWith(
            '/direct-messages/conversations/conversation/messages/'
          )
        ) {
          if (pathname.endsWith('/video')) {
            videoRequests++;
            return route.fulfill({
              contentType: 'video/mp4',
              path: 'tests/fixtures/playback/blue.mp4',
            });
          }
          if (pathname.endsWith('/image')) {
            photoRequests++;
            await ready;
          }
          return route.fulfill({
            contentType: 'image/png',
            body: pathname.endsWith('sticker') ? square : portrait,
          });
        }
        if (pathname.endsWith('/conversation/messages'))
          return route.fulfill({
            json: {
              version: '1',
              hasOlder: false,
              messages: [
                {
                  id: 'video',
                  type: 'video',
                  version: '1',
                  direction: 'inbound',
                  occurredAt: new Date(0).toISOString(),
                  attachments: [
                    {
                      id: 'video',
                      kind: 'video',
                      state: 'stored',
                      mimeType: 'video/mp4',
                    },
                  ],
                },
                ...Array.from({ length: 30 }, (_, i) => ({
                  id: 'prior-' + i,
                  type: 'text',
                  text: 'Earlier message',
                  direction: 'outbound',
                  version: '1',
                  occurredAt: new Date(i).toISOString(),
                })),
                ...['image', 'sticker'].map((type) => ({
                  id: type,
                  type,
                  version: '1',
                  direction: 'inbound',
                  occurredAt: new Date().toISOString(),
                  attachments: [
                    {
                      id: type,
                      kind: 'image',
                      state: 'stored',
                      mimeType: 'image/png',
                      ...(type === 'image' && { width: 540, height: 960 }),
                    },
                  ],
                })),
              ],
            },
          });
        if (pathname.startsWith('/attachments/'))
          return route.fulfill({ contentType: 'image/png', body });
        return route.abort();
      });
      await page.goto('http://127.0.0.1/');
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const photo = page.getByRole('img', { name: 'Image', exact: true });
      await photo.evaluate((element) => (element as HTMLImageElement).decode());
      const original = (await photo.boundingBox())!;
      const x = original.x + 30;
      const y = original.y + 30;
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, -100);
      await expect
        .poll(async () => (await photo.boundingBox())?.width)
        .toBeGreaterThan(original.width);
      await page.getByRole('button', { name: /%$/ }).click();
      await expect.poll(() => photo.boundingBox()).toEqual(original);
      await page.mouse.dblclick(x, y);
      const zoomed = (await photo.boundingBox())!;
      expect(zoomed.width).toBeGreaterThan(original.width);
      const ratio = zoomed.width / original.width;
      expect(zoomed.x + 30 * ratio).toBeCloseTo(x, 0);
      expect(zoomed.y + 30 * ratio).toBeCloseTo(y, 0);

      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(993, 737, { steps: 8 });
      await page.mouse.up();
      const dragged = (await photo.boundingBox())!;
      expect(dragged.x).toBeGreaterThan(zoomed.x);
      expect(dragged.x).toBeLessThanOrEqual(original.x);
      expect(dragged.y).toBeLessThanOrEqual(original.y);
      const zoomIn = page.getByRole('button', { name: 'Zoom in' });
      for (let i = 0; i < 4; i++) await zoomIn.click();
      expect((await photo.boundingBox())?.width).toBe(4 * original.width);
      await page.keyboard.press('-');
      expect((await photo.boundingBox())?.width).toBeLessThan(
        4 * original.width
      );
      await page.keyboard.press('ArrowRight');
      await page.getByText('2 / 2').waitFor();
      await expect.poll(() => photo.boundingBox()).toEqual(original);
      const cdp = await page.context().newCDPSession(page);
      const points = (distance: number) =>
        [-1, 1].map((sign, id) => ({
          x: original.x + original.width / 2 + sign * distance,
          y: original.y + original.height / 2,
          id,
        }));
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: points(20),
      });
      for (const distance of [30, 44, 60]) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: points(distance),
        });
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
      await expect
        .poll(async () => (await photo.boundingBox())?.width)
        .toBeGreaterThan(original.width);
      await page.mouse.move(95, 100);
      await page.mouse.down();
      await page.mouse.move(130, 150, { steps: 3 });
      await page.mouse.up();
      expect(await photo.isVisible()).toBe(true);
      await page.mouse.click(130, 150);
      await page.getByRole('dialog').waitFor({ state: 'detached' });

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('http://127.0.0.1/?conversation');
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const log = page.getByRole('log');
      const photoRow = log.locator('[data-message-id="image"]');
      const slot = photoRow.getByRole('button', { name: 'Image' });
      await slot.waitFor();
      await expect.poll(() => photoRequests).toBe(1);
      const waiting = {
        text: await slot.innerText(),
        height: (await slot.boundingBox())!.height,
      };
      releasePhoto();
      for (const width of [1000, 360]) {
        await page.setViewportSize({ width, height: 740 });
        for (const [id, w, h] of [
          ['image', 180, 320],
          ['sticker', 112, 112],
        ] as const) {
          const row = page.locator('[data-message-id="' + id + '"]');
          const thumbnail = row.getByRole('img');
          await thumbnail.evaluate((element) =>
            (element as HTMLImageElement).decode()
          );
          const media = (await thumbnail.boundingBox())!;
          const avatar = (await row
            .locator('span[aria-hidden].size-7')
            .boundingBox())!;
          const time = (await row.locator('time').boundingBox())!;
          expect(media.width).toBeCloseTo(w, 0);
          expect(media.height).toBeCloseTo(h, 0);
          expect(avatar.y + avatar.height).toBeCloseTo(
            media.y + media.height,
            0
          );
          expect(time.x).toBeCloseTo(media.x, 0);
          expect(time.y).toBeGreaterThan(avatar.y + avatar.height);
          expect(media.x + media.width).toBeLessThanOrEqual(width);
        }
      }
      // Push the photo offscreen briefly, then revisit it.
      expect(waiting.text).toBe('');
      expect(waiting.height).toBeCloseTo(320, 0);
      await page.setViewportSize({ width: 360, height: 236 });
      await log.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await expect
        .poll(async () => {
          const media = await slot.boundingBox();
          const viewport = await log.boundingBox();
          return media!.y + media!.height < viewport!.y;
        })
        .toBe(true);
      await slot.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          )
      );
      expect((await slot.boundingBox())?.height).toBeCloseTo(320, 0);
      await slot.evaluate((node) => node.scrollIntoView({ block: 'start' }));
      await photoRow
        .getByRole('img')
        .evaluate((el) => (el as HTMLImageElement).decode());
      expect((await slot.boundingBox())?.height).toBeCloseTo(320, 0);
      expect(photoRequests).toBe(1);
      expect(videoRequests).toBe(0);
      // Go well outside the retention margin. The image element is
      // released but its small bytes and dimensions can still be reused.
      await log.evaluate((node) => {
        node.scrollTop = 0;
      });
      await slot.locator('img').waitFor({ state: 'detached' });
      expect((await slot.boundingBox())!.height).toBeCloseTo(320, 0);
      expect(await log.evaluate((node) => node.scrollTop)).toBe(0);
      const video = log.locator('[data-message-id="video"] video');
      await expect
        .poll(() =>
          video.evaluate((el) => (el as HTMLVideoElement).videoHeight)
        )
        .toBe(24);
      const frame = await video.getAttribute('src');
      await log.evaluate((node) => {
        node.scrollTop = 200;
      });
      await expect
        .poll(async () => (await video.boundingBox())!.y)
        .toBeLessThan(0);
      await log.evaluate((node) => {
        node.scrollTop = 0;
      });
      expect(await video.getAttribute('src')).toBe(frame);
      expect(videoRequests).toBe(1);
      await slot.evaluate((node) => node.scrollIntoView({ block: 'start' }));
      await slot.locator('img').evaluate((el) => el.decode());
      await video.waitFor({ state: 'detached' });
      expect((await slot.boundingBox())!.height).toBeCloseTo(320, 0);
      expect(
        await slot.locator('img').evaluate((el) => getComputedStyle(el).opacity)
      ).toBe('1');
      expect(photoRequests).toBe(1);
    } finally {
      await browser.close();
    }
  },
  30000
);
