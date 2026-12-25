import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import dns from 'node:dns/promises';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { BlockBlobClient } from '@azure/storage-blob';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { streamDependency } from './fixtures/public-stream';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { ssrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { startDirectBlobOrigin } from './azure-direct-blob.fixture';
import { startAzureMediaStorage } from './azure-media-storage.fixture';

const blueMp4 = readFileSync(
  new URL('./fixtures/playback/blue.mp4', import.meta.url)
);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('S-M5: storage isStoredUrl predicate', () => {
  it('accepts Azure own-container URLs (streaming upload, legacy no-basepath, SAS/fragment) and rejects external, sibling-prefix, and foreign account/container URLs', async () => {
    const blob = await startAzureMediaStorage();
    try {
      const storage = UploadFactory.createStorage() as any;

      const streamed = await storage.uploadStream(
        Readable.from([blueMp4]),
        'video/mp4',
        'mp4',
        'merchant-1'
      );
      expect(storage.isStoredUrl(streamed.path)).toBe(true);

      const legacyUrl = `${blob.origin}/postiz/merchant-legacy/video.mp4`;
      expect(storage.isStoredUrl(legacyUrl)).toBe(true);

      expect(
        storage.isStoredUrl(
          `${streamed.path}?sv=2023-11-03&sig=abc%2Bdef#t=5`
        )
      ).toBe(true);
      expect(storage.isStoredUrl(`${legacyUrl}#t=1,10`)).toBe(true);

      const base = storage.publicUrl('').replace(/\/+$/, '');
      expect(base).toBe(`${blob.origin}/postiz`);
      expect(storage.isStoredUrl('https://cdn.example.com/clip.mp4')).toBe(false);
      expect(storage.isStoredUrl(`${base}-evil/x.mp4`)).toBe(false);
      expect(storage.isStoredUrl(`${blob.origin}/othercontainer/dev/m1/x.mp4`)).toBe(
        false
      );
      expect(
        storage.isStoredUrl(
          'https://otheraccount.blob.core.windows.net/postiz/dev/m1/x.mp4'
        )
      ).toBe(false);
      expect(storage.isStoredUrl(base)).toBe(false);
      expect(storage.isStoredUrl('')).toBe(false);
    } finally {
      await blob.close();
    }
  });

  it('confirms real direct upload and accepts the confirmed URL across account and SAS endpoint forms', async () => {
    const origin = await startDirectBlobOrigin();
    try {
      const accountKey = Buffer.alloc(32, 1).toString('base64');
      vi.stubEnv('STORAGE_PROVIDER', 'azure');
      vi.stubEnv('AZURE_CONTAINER', 'postiz');
      vi.stubEnv('AZURE_BASEPATH', 'dev');
      vi.stubEnv(
        'AZURE_CONNECTIONURL',
        `DefaultEndpointsProtocol=https;AccountName=testaccount;AccountKey=${accountKey};BlobEndpoint=${origin.url}`
      );
      const storage = UploadFactory.createStorage() as any;
      const grantReq = {
        name: 'clip.mp4',
        size: blueMp4.length,
        contentType: 'video/mp4',
        purpose: 'media' as const,
      };
      const grant = await storage.createDirectUpload('merchant-1', grantReq, 'mp4');
      await new BlockBlobClient(grant.uploadUrl).uploadData(blueMp4);
      const confirmed = await storage.confirmDirectUpload(
        'merchant-1',
        grant.uploadId,
        grantReq,
        'mp4'
      );
      const expectedStem = createHash('sha256')
        .update(
          JSON.stringify([
            grant.uploadId,
            grantReq.purpose,
            grantReq.name,
            grantReq.contentType,
            grantReq.size,
          ])
        )
        .digest('hex');
      expect(confirmed.path).toBe(
        `${origin.url}/postiz/dev/merchant-1/${expectedStem}.mp4`
      );
      expect(storage.isStoredUrl(confirmed.path)).toBe(true);

      vi.stubEnv(
        'AZURE_CONNECTIONURL',
        'DefaultEndpointsProtocol=https;AccountName=fbrdevstorage;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net'
      );
      const acctStorage = UploadFactory.createStorage();
      expect(
        acctStorage.isStoredUrl(
          'https://fbrdevstorage.blob.core.windows.net/postiz/dev/merchant-1/a.mp4'
        )
      ).toBe(true);
      expect(
        acctStorage.isStoredUrl(
          'https://fbrdevstorage.blob.core.windows.net/postiz/merchant-1/a.mp4'
        )
      ).toBe(true);
      expect(
        acctStorage.isStoredUrl(
          'https://fbrdevstorage.blob.core.windows.net/postiz-evil/a.mp4'
        )
      ).toBe(false);
      expect(
        acctStorage.isStoredUrl(
          'https://other.blob.core.windows.net/postiz/dev/merchant-1/a.mp4'
        )
      ).toBe(false);

      vi.stubEnv(
        'AZURE_CONNECTIONURL',
        'BlobEndpoint=https://blob.example.test:8443/account;SharedAccessSignature=sv=2023-11-03&sig=test'
      );
      const sasStorage = UploadFactory.createStorage();
      expect(
        sasStorage.isStoredUrl(
          'https://blob.example.test:8443/account/postiz/dev/m1/a.mp4'
        )
      ).toBe(true);
      expect(
        sasStorage.isStoredUrl(
          'https://blob.example.test:8443/account/postiz-evil/a.mp4'
        )
      ).toBe(false);
    } finally {
      await origin.close();
    }
  });

  it('keeps Cloudflare and Local storage isStoredUrl parity', () => {
    vi.stubEnv('STORAGE_PROVIDER', 'cloudflare');
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'acc');
    vi.stubEnv('CLOUDFLARE_ACCESS_KEY', 'key');
    vi.stubEnv('CLOUDFLARE_SECRET_ACCESS_KEY', 'secret');
    vi.stubEnv('CLOUDFLARE_REGION', 'auto');
    vi.stubEnv('CLOUDFLARE_BUCKETNAME', 'bucket');
    vi.stubEnv('CLOUDFLARE_BUCKET_URL', 'https://cdn.example.test/');
    const cf = UploadFactory.createStorage();
    expect(cf.isStoredUrl('https://cdn.example.test/video.mp4')).toBe(true);
    expect(cf.isStoredUrl('https://cdn.example.test-evil/video.mp4')).toBe(false);
    expect(cf.isStoredUrl('https://other.example.test/video.mp4')).toBe(false);

    vi.stubEnv('STORAGE_PROVIDER', 'local');
    vi.stubEnv('UPLOAD_DIRECTORY', '/tmp');
    vi.stubEnv('FRONTEND_URL', 'https://app.example.test');
    const local = UploadFactory.createStorage();
    expect(local.isStoredUrl('https://app.example.test/uploads/2026/a.mp4')).toBe(
      true
    );
    expect(local.isStoredUrl('https://app.example.test/uploads-evil/a.mp4')).toBe(
      false
    );
    expect(local.isStoredUrl('https://other.example.test/uploads/a.mp4')).toBe(
      false
    );
  });
});

describe('S-M5 + S-V9: PublicController /public/stream guard and upstream HTTP behavior', () => {
  const payload = Buffer.from('POSTIZ-STREAM-PAYLOAD-0123456789ABCDEF-'.repeat(120));
  const gzippedPayload = gzipSync(payload);

  let upstreamServer: Server;
  let upstreamOrigin: string;
  let app: INestApplication;
  let appOrigin: string;
  const upstreamHits: Array<{
    host: string;
    path: string;
    acceptEncoding: string | string[] | undefined;
    range: string | string[] | undefined;
  }> = [];
  const fetchCallHeaders: Array<{
    host: string;
    acceptEncoding: string | null;
    range: string | null;
  }> = [];
  const dnsLookups: string[] = [];

  beforeAll(async () => {
    vi.stubEnv('STORAGE_PROVIDER', 'azure');
    vi.stubEnv('AZURE_CONTAINER', 'postiz');
    vi.stubEnv('AZURE_BASEPATH', 'dev');
    vi.stubEnv(
      'AZURE_CONNECTIONURL',
      'BlobEndpoint=https://media.example.test;SharedAccessSignature=sv=2023-11-03&sig=test'
    );

    upstreamServer = createServer((req, res) => {
      const host = String(req.headers['x-stub-host'] || '');
      const url = new URL(req.url!, 'http://127.0.0.1');
      upstreamHits.push({
        host,
        path: url.pathname + url.search,
        acceptEncoding: req.headers['accept-encoding'],
        range: req.headers.range,
      });

      if (url.pathname === '/postiz/dev/m1/gzip.mp4') {
        res.writeHead(200, {
          'content-type': 'video/mp4',
          'content-encoding': 'gzip',
          'content-length': String(gzippedPayload.length),
          'accept-ranges': 'bytes',
        });
        res.end(gzippedPayload);
        return;
      }

      if (url.pathname === '/postiz/dev/m1/identity.mp4') {
        res.writeHead(200, {
          'content-type': 'video/mp4',
          'content-encoding': 'identity',
          'content-length': String(payload.length),
        });
        res.end(payload);
        return;
      }

      if (url.pathname === '/postiz/dev/m1/redirect-ok.mp4') {
        res.writeHead(302, {
          location: 'https://redirect-target.example.test/final.mp4',
        });
        res.end();
        return;
      }

      if (
        host === 'redirect-target.example.test' &&
        url.pathname === '/final.mp4'
      ) {
        res.writeHead(200, {
          'content-length': String(payload.length),
        });
        res.end(payload);
        return;
      }

      if (url.pathname === '/postiz/dev/m1/redirect-ssrf.mp4') {
        res.writeHead(302, {
          location: 'https://169.254.169.254/latest.mp4',
        });
        res.end();
        return;
      }

      const rangeHeader = req.headers.range;
      if (typeof rangeHeader === 'string') {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
        if (!match) {
          res.writeHead(416, {
            'content-range': `bytes */${payload.length}`,
          });
          res.end();
          return;
        }
        const start = Number(match[1]);
        const end = match[2] ? Number(match[2]) : payload.length - 1;
        if (start >= payload.length || start > end) {
          res.writeHead(416, {
            'content-range': `bytes */${payload.length}`,
          });
          res.end();
          return;
        }
        const slice = payload.subarray(start, end + 1);
        res.writeHead(206, {
          'content-range': `bytes ${start}-${start + slice.length - 1}/${payload.length}`,
          'content-length': String(slice.length),
          'accept-ranges': 'bytes',
        });
        res.end(slice);
        return;
      }

      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(payload.length),
        'accept-ranges': 'bytes',
      });
      res.end(payload);
    });
    upstreamServer.listen(0, '127.0.0.1');
    await once(upstreamServer, 'listening');
    upstreamOrigin =
      'http://127.0.0.1:' + (upstreamServer.address() as AddressInfo).port;

    vi.spyOn(dns, 'lookup').mockImplementation((async (hostname: string) => {
      dnsLookups.push(hostname);
      if (
        hostname === 'media.example.test' ||
        hostname === 'external.example.test' ||
        hostname === 'redirect-target.example.test'
      ) {
        return [{ address: '192.0.2.1', family: 4 }];
      }
      throw new Error(`unexpected DNS lookup: ${hostname}`);
    }) as typeof dns.lookup);

    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, opts?: RequestInit & { dispatcher?: unknown }) => {
      const target = new URL(
        input instanceof Request ? input.url : input.toString()
      );
      if (
        target.hostname === 'media.example.test' ||
        target.hostname === 'external.example.test' ||
        target.hostname === 'redirect-target.example.test'
      ) {
        expect(opts?.dispatcher).toBe(ssrfSafeDispatcher);
        const forwardedHeaders = new Headers(opts?.headers);
        fetchCallHeaders.push({
          host: target.hostname,
          acceptEncoding: forwardedHeaders.get('accept-encoding'),
          range: forwardedHeaders.get('range'),
        });
        forwardedHeaders.set('x-stub-host', target.hostname);
        return realFetch(upstreamOrigin + target.pathname + target.search, {
          method: opts?.method,
          headers: forwardedHeaders,
          signal: opts?.signal,
          redirect: opts?.redirect,
        });
      }
      return realFetch(input, opts);
    });

    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [{ ttl: 3600000, limit: 1000 }],
        }),
      ],
      controllers: [PublicController],
      providers: (
        Reflect.getMetadata('design:paramtypes', PublicController) || []
      ).map(streamDependency),
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.listen(0, '127.0.0.1');
    appOrigin = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    if (upstreamServer?.listening) {
      await new Promise<void>((resolve) =>
        upstreamServer.close(() => resolve())
      );
    }
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('rejects external, sibling-prefix, other-container, and disallowed-extension URLs with 400 Invalid video URL before upstream fetch', async () => {
    const beforeHits = upstreamHits.length;
    for (const candidate of [
      'https://external.example.test/video.mp4',
      'https://media.example.test/postiz-evil/video.mp4',
      'https://media.example.test/othercontainer/dev/m1/video.mp4',
      'https://media.example.test/postiz/dev/m1/image.png',
      'https://media.example.test/postiz/dev/m1/clip.mkv',
    ]) {
      const res = await fetch(
        `${appOrigin}/public/stream?url=${encodeURIComponent(candidate)}`
      );
      expect(res.status, candidate).toBe(400);
      expect(await res.text(), candidate).toBe('Invalid video URL');
    }
    expect(upstreamHits.length).toBe(beforeHits);
  });

  it('forwards accept-encoding: identity upstream, strips compressed Content-Length on gzip responses, and forwards Content-Length on identity responses', async () => {
    const gzipUrl = 'https://media.example.test/postiz/dev/m1/gzip.mp4';
    const gzipRes = await fetch(
      `${appOrigin}/public/stream?url=${encodeURIComponent(gzipUrl)}`,
      { headers: { 'accept-encoding': 'gzip, deflate, br' } }
    );
    expect(gzipRes.status).toBe(200);
    expect(gzipRes.headers.get('content-type')).toBe('video/mp4');
    expect(gzipRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(gzipRes.headers.get('content-security-policy')).toBe(
      "default-src 'none'; sandbox"
    );
    // Must not forward the compressed Content-Length header when upstream uses gzip
    expect(gzipRes.headers.get('content-length')).toBeNull();
    expect(gzippedPayload.length).toBeLessThan(payload.length);
    const receivedGzip = Buffer.from(await gzipRes.arrayBuffer());
    expect(receivedGzip).toEqual(payload);
    expect(upstreamHits.at(-1)).toMatchObject({
      host: 'media.example.test',
      path: '/postiz/dev/m1/gzip.mp4',
      acceptEncoding: 'identity',
      range: undefined,
    });

    const identityUrl = 'https://media.example.test/postiz/dev/m1/identity.mp4';
    const idRes = await fetch(
      `${appOrigin}/public/stream?url=${encodeURIComponent(identityUrl)}`
    );
    expect(idRes.status).toBe(200);
    expect(idRes.headers.get('content-length')).toBe(String(payload.length));
    // Fork customization: Accept-Ranges only forwarded when upstream sends it
    expect(idRes.headers.get('accept-ranges')).toBeNull();
    expect(Buffer.from(await idRes.arrayBuffer())).toEqual(payload);
  });

  it('merges Range and accept-encoding: identity, returns byte-accurate 206/416, and accepts query/case extensions', async () => {
    const url =
      'https://media.example.test/postiz/merchant-legacy/Clip.MOV?sv=2023-11-03&sig=abc#t=1';
    const partial = await fetch(
      `${appOrigin}/public/stream?url=${encodeURIComponent(url)}`,
      { headers: { Range: 'bytes=100-199' } }
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(
      `bytes 100-199/${payload.length}`
    );
    expect(partial.headers.get('content-length')).toBe('100');
    expect(partial.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(
      payload.subarray(100, 200)
    );
    expect(fetchCallHeaders.at(-1)).toEqual({
      host: 'media.example.test',
      acceptEncoding: 'identity',
      range: 'bytes=100-199',
    });
    expect(
      String(upstreamHits.at(-1)?.acceptEncoding)
        .split(',')
        .map((s) => s.trim())
        .every((s) => s === 'identity')
    ).toBe(true);
    expect(upstreamHits.at(-1)).toMatchObject({
      range: 'bytes=100-199',
    });

    const unsatisfiable = await fetch(
      `${appOrigin}/public/stream?url=${encodeURIComponent(url)}`,
      { headers: { Range: `bytes=${payload.length + 10}-` } }
    );
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get('content-range')).toBe(
      `bytes */${payload.length}`
    );
    expect(await unsatisfiable.text()).toBe('');

    for (const ext of ['mp4', 'mov', 'm4v', 'webm']) {
      const ok = await fetch(
        `${appOrigin}/public/stream?url=${encodeURIComponent(
          `https://media.example.test/postiz/dev/m1/clip.${ext}`
        )}`
      );
      expect(ok.status, ext).toBe(200);
      await ok.arrayBuffer();
    }
  });

  it('rechecks SSRF on every redirect hop without re-running isStoredUrl on redirect targets', async () => {
    dnsLookups.length = 0;
    const okRedirect = await fetch(
      `${appOrigin}/public/stream?url=${encodeURIComponent(
        'https://media.example.test/postiz/dev/m1/redirect-ok.mp4'
      )}`
    );
    expect(okRedirect.status).toBe(200);
    expect(Buffer.from(await okRedirect.arrayBuffer())).toEqual(payload);
    expect(dnsLookups).toContain('redirect-target.example.test');

    const beforeHits = upstreamHits.length;
    const blockedRedirect = await fetch(
      `${appOrigin}/public/stream?url=${encodeURIComponent(
        'https://media.example.test/postiz/dev/m1/redirect-ssrf.mp4'
      )}`
    );
    expect(blockedRedirect.status).toBe(400);
    expect(await blockedRedirect.text()).toBe('Blocked URL');
    // Only the initial stored URL hit upstream; the 169.254.169.254 redirect was blocked before fetch
    expect(upstreamHits.length).toBe(beforeHits + 1);
  });
});
