import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { chargesOnSavedMedia } from './media-credit.fixture';
import { startDirectUploadApp } from './azure-direct-app.fixture';
import {
  bundleDirectUploadPage,
  openDirectUploadPage,
} from './azure-direct-picker.fixture';

it.runIf(
  process.env.AZURE_CONFIRM_TEST_DATABASE_URL &&
    process.env.AZURE_UPLOAD_TEST_CHROMIUM
)(
  'carries designer credit IDs through Azure grant and confirmation, preserving keys, SAS and zero-charge ordinary uploads',
  async () => {
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');
    const server = await startDirectUploadApp();
    const browser = await chromium.launch({
      executablePath: process.env.AZURE_UPLOAD_TEST_CHROMIUM,
      headless: true,
    });
    try {
      const page = await browser.newPage({ ignoreHTTPSErrors: true });
      const requests: { creditIds?: string }[] = [];
      page.on('request', (req) => {
        if (req.url().startsWith(server.baseUrl + '/media/azure/uploads'))
          requests.push(req.postDataJSON());
      });
      const bundle = await bundleDirectUploadPage(
        'tests/designer-upload-browser.fixture.tsx'
      );
      await openDirectUploadPage(page, server, bundle);
      const rows = () =>
        server.db!.credits.findMany({
          where: { organizationId: server.merchantId },
        });
      for (const generated of [true, false]) {
        const grantResponse = page.waitForResponse(
          server.baseUrl + '/media/azure/uploads'
        );
        await page
          .getByText(
            generated ? 'Save generated canvas' : 'Save ordinary canvas'
          )
          .click();
        const grant = await grantResponse;
        const { uploadUrl, uploadId } = await grant.json();
        await page.waitForFunction(
          (id) => document.querySelector('output')?.textContent?.includes(id),
          uploadId
        );
        const { saved, creditIds, pixel } = JSON.parse(
          await page.locator('output').innerText()
        );
        const grantBody = grant.request().postDataJSON();
        const { name, contentType, purpose, size } = grantBody;
        const digest = createHash('sha256')
          .update(JSON.stringify([uploadId, purpose, name, contentType, size]))
          .digest('hex');
        const sas = new URL(uploadUrl);
        expect(sas.pathname).toBe(
          '/postiz/dev/' + server.merchantId + '/' + digest + '.png'
        );
        expect(Object.fromEntries(sas.searchParams)).toMatchObject({
          sr: 'b',
          sp: 'c',
          spr: 'https',
        });
        const ttl = Date.parse(sas.searchParams.get('se')!) - Date.now();
        expect(ttl).toBeGreaterThan(119 * 60000);
        expect(ttl).toBeLessThanOrEqual(120 * 60000);
        expect(saved.path).toBe(sas.origin + sas.pathname);
        const stored = await fetch(saved.path);
        expect(stored.status).toBe(200);
        const pixels = await sharp(Buffer.from(await stored.arrayBuffer()))
          .ensureAlpha()
          .raw()
          .toBuffer();
        if (generated) {
          expect(creditIds).toEqual([expect.any(String)]);
          expect(requests.map((request) => request.creditIds)).toEqual([
            creditIds[0],
            creditIds[0],
          ]);
          expect(pixel).toEqual([18, 52, 86, 255]);
          expect([...pixels]).toEqual([...pixel, ...pixel]);
          expect(await chargesOnSavedMedia(server.db!, saved.id)).toMatchObject(
            [
              {
                id: creditIds[0],
                organizationId: server.merchantId,
                mediaOwner: server.merchantId,
                source: 'design_editor',
                credits: 1,
                mediaId: saved.id,
              },
            ]
          );
        } else {
          expect(
            requests.every((request) => request.creditIds === undefined)
          ).toBe(true);
          expect(await rows()).toHaveLength(1);
          expect(await chargesOnSavedMedia(server.db!, saved.id)).toEqual([]);
        }
        requests.length = 0;
      }
    } finally {
      await browser.close();
      await server.close();
    }
  },
  60000
);

it.runIf(process.env.AZURE_UPLOAD_TEST_CHROMIUM)(
  'exports only the first page and its credits from a two-page Polotno design',
  async () => {
    const bundle = await bundleDirectUploadPage(
      'tests/designer-multipage-browser.fixture.tsx'
    );
    const browser = await chromium.launch({
      executablePath: process.env.AZURE_UPLOAD_TEST_CHROMIUM,
      headless: true,
    });
    try {
      const page = await browser.newPage();
      await page.route('**/*', (route) => route.abort());
      await page.setContent('<html><body></body></html>');
      await page.addScriptTag({ content: bundle });
      await page
        .getByRole('button', { name: 'Export design' })
        .click({ timeout: 5000 });
      await page.waitForFunction(
        () => !!document.querySelector('output')?.textContent
      );
      expect(JSON.parse(await page.locator('output').innerText())).toEqual({
        width: 80,
        height: 60,
        creditIds: ['exported'],
      });
    } finally {
      await browser.close();
    }
  },
  45000
);
