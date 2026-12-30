import { BlockBlobClient } from '@azure/storage-blob';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { AzureBlobStorage } from '@gitroom/nestjs-libraries/upload/azure.storage';
import { startDirectUploadApp } from './azure-direct-app.fixture';

async function checkAnonymousAccess(path: string, bytes: Buffer) {
  const url = new URL(path);
  if (url.search || url.username || url.password)
    throw new Error('expected an unsigned preview URL');
  const options = { credentials: 'omit', redirect: 'error' } as const;
  const preview = await fetch(url, options);
  if (
    preview.status !== 200 ||
    !Buffer.from(await preview.arrayBuffer()).equals(bytes)
  )
    throw new Error('anonymous object read failed');
  const listing = await fetch(
    new URL('/postiz?restype=container&comp=list&maxresults=1', url),
    { ...options, headers: { 'x-ms-version': '2023-11-03' } }
  );
  await listing.body?.cancel();
  if (listing.ok) throw new Error('anonymous listing enabled');
  const challenge = listing.headers.get('www-authenticate') || '';
  if (
    listing.status !== 401 ||
    !/^Bearer\s/i.test(challenge) ||
    !/\bresource_id="?https:\/\/storage\.azure\.com\/?"?(?:\s|,|$)/i.test(
      challenge
    )
  )
    throw new Error('unverified listing policy');
  return preview.headers;
}

it.each([
  { policy: 'declared', failure: null },
  { policy: 'container', failure: 'anonymous listing enabled' },
  { policy: 'private', failure: 'anonymous object read failed' },
] as const)(
  'checks unsigned object access and listing under the $policy policy',
  async ({ policy, failure }) => {
    const app = await startDirectUploadApp({
      publicAccess: policy === 'declared' ? undefined : policy,
    });
    try {
      const bytes = Buffer.from('synthetic image fixture');
      const grant = await app.post('', {
        purpose: 'media',
        name: 'fixture.png',
        contentType: 'image/png',
        size: bytes.length,
      });
      expect(grant.status).toBe(201);
      const { uploadUrl } = await grant.json();
      await new BlockBlobClient(uploadUrl).uploadData(bytes);
      const { origin, pathname } = new URL(uploadUrl);
      const probe = checkAnonymousAccess(origin + pathname, bytes);
      if (failure) await expect(probe).rejects.toThrow(failure);
      else await probe;
    } finally {
      await app.close();
    }
  },
  30000
);

it.runIf(process.env.AZURE_CONFIRM_TEST_DATABASE_URL)(
  'confirms a UAT block upload, returns an unsigned URL and keeps DEV intact during cleanup',
  async () => {
    const app = await startDirectUploadApp({ basePath: 'uat' });
    try {
      const { merchantId, otherMerchantId, post, origin } = app;
      const clip = readFileSync(
        new URL('./fixtures/playback/blue.mp4', import.meta.url)
      );
      const video = Buffer.concat([clip, Buffer.alloc(5 * 1024 * 1024, 9)]);
      const request = {
        purpose: 'media' as const,
        name: 'fixture.mp4',
        contentType: 'video/mp4',
        size: video.length,
      };
      const uat = new AzureBlobStorage();
      vi.stubEnv('AZURE_BASEPATH', 'dev');
      const dev = new AzureBlobStorage();
      const old = await dev.createDirectUpload(merchantId, request, 'mp4');
      await new BlockBlobClient(old.uploadUrl).uploadData(video);
      const preserved = await dev.confirmDirectUpload(
        merchantId,
        old.uploadId,
        request,
        'mp4'
      );
      vi.stubEnv('AZURE_BASEPATH', 'uat');
      const confirm = (id: string) => post('/' + id + '/confirm', request);
      expect((await confirm(old.uploadId)).status).toBe(404);
      const { uploadUrl, uploadId } = await (await post('', request)).json();
      const signed = new URL(uploadUrl);
      expect(
        signed.origin === origin.url &&
          signed.pathname.startsWith('/postiz/uat/' + merchantId + '/')
      ).toBe(true);
      const blob = new BlockBlobClient(uploadUrl);
      const blockSize = 4 * 1024 * 1024;
      await blob.uploadData(video, {
        blockSize,
        maxSingleShotSize: blockSize,
      });
      const response = await confirm(uploadId);
      expect(response.status).toBe(201);
      const { id, path } = await response.json();
      expect(path).toBe(signed.origin + signed.pathname);
      const status = (org: string) =>
        fetch(app.baseUrl + '/media/' + id + '/status', {
          headers: { auth: app.sessions[org], showorg: org },
        });
      expect((await status(merchantId)).status).toBe(200);
      expect((await status(otherMerchantId)).status).toBe(404);
      const headers = await checkAnonymousAccess(path, video);
      expect(headers.get('content-type')).toBe('video/mp4');
      // Read across the upload boundary using the URL returned by Postiz.
      const first = blockSize - 4;
      const last = blockSize + 6;
      const partial = await fetch(path, {
        headers: { range: `bytes=${first}-${last}` },
      });
      expect(partial.status).toBe(206);
      expect(Buffer.from(await partial.arrayBuffer())).toEqual(
        video.subarray(first, last + 1)
      );
      await uat.removeFile(preserved.path);
      await uat.removeFile(path);
      expect((await fetch(path)).status).toBe(404);
      const remaining = await fetch(preserved.path);
      expect(Buffer.from(await remaining.arrayBuffer()).equals(video)).toBe(
        true
      );
    } finally {
      await app.close();
    }
  },
  30000
);
