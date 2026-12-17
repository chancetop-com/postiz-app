import { expect, it } from 'vitest';

// Geometry, hit testing and multi-touch need a real layout engine.
it.runIf(process.env.CHROME_PATH)(
  'keeps the zoom target under the pointer, bounds panning and resets before pinching the next photo',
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
          'apps/frontend/src/components/direct-messages/message.attachments.tsx',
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
      await page.route('**/*', (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><div id="root"></div>',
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
    } finally {
      await browser.close();
    }
  },
  30000
);
