import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import dns from 'node:dns/promises';
import { once } from 'node:events';
import {
  Body,
  Controller,
  Module,
  Post,
  type INestApplication,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { chromium, type Browser } from 'playwright';
import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { streamDependency } from '../fixtures/public-stream';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';

// Keep the HTTP bootstrap, global middleware, CORS and stream controller from
// the product. The synthetic content source and agent handler are local doubles.
vi.mock('@gitroom/backend/app.module', () => ({ AppModule: class {} }));
vi.mock('@gitroom/helpers/swagger/load.swagger', () => ({
  loadSwagger: () => {},
}));
vi.mock('@gitroom/backend/public-api/public.post.schemas', () => ({
  publicPostSchemas: () => ({}),
}));
vi.mock('@gitroom/nestjs-libraries/chat/start.mcp', () => ({
  startMcp: async () => {},
}));
vi.mock('@gitroom/nestjs-libraries/sentry/initialize.sentry', () => ({
  initializeSentry: () => {},
}));
vi.mock('@temporalio/worker', () => ({ Runtime: { install: () => {} } }));
vi.mock('@gitroom/backend/api/browser-publishing-callback', () => ({
  startBrowserPublishingCallback: async () => {},
}));
const messages: unknown[] = [];
@Controller('copilot')
class LocalAgent {
  @Post('chat')
  read(@Body() body: unknown) {
    messages.push(body);
    return { received: body };
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 3600000, limit: 1000 }],
    }),
  ],
  controllers: [PublicController, LocalAgent],
  providers: (
    Reflect.getMetadata('design:paramtypes', PublicController) || []
  ).map(streamDependency),
})
class BrowserFixture {}

let ui: Server;
let app: INestApplication;
let browser: Browser;
let uiOrigin: string;
let apiOrigin: string;
const methods: string[] = [];
const origin = (server: Server) =>
  'http://127.0.0.1:' + (server.address() as AddressInfo).port;

beforeAll(async () => {
  ui = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Local merchant</title>');
  });
  ui.listen(0, '127.0.0.1');
  await once(ui, 'listening');
  uiOrigin = origin(ui);
  vi.stubEnv('FRONTEND_URL', uiOrigin);
  vi.stubEnv('PORT', '0');
  vi.stubEnv('SAU_GATEWAY_URL', '');
  vi.stubEnv('STORAGE_PROVIDER', 'azure');
  vi.stubEnv('AZURE_CONTAINER', 'postiz');
  vi.stubEnv('AZURE_BASEPATH', 'dev');
  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    'BlobEndpoint=https://media.example.test;SharedAccessSignature=sv=2023-11-03&sig=test'
  );
  const create = NestFactory.create.bind(NestFactory);
  vi.spyOn(NestFactory, 'create').mockImplementation(
    async (_module, options: any) => {
      app = await create(BrowserFixture, {
        ...options,
        logger: ['error'],
        abortOnError: false,
      });
      app.getHttpServer().prependListener('request', (req: any) => {
        if (req.url === '/copilot/chat') methods.push(req.method);
      });
      return new Proxy(app, {
        get(target, property) {
          return property === 'listen'
            ? () => target.listen(0, '127.0.0.1')
            : Reflect.get(target, property);
        },
      });
    }
  );
  await import('@gitroom/backend/main');
  await vi.waitFor(() => expect(app?.getHttpServer().listening).toBe(true), {
    timeout: 10000,
  });
  apiOrigin = origin(app.getHttpServer());

  vi.spyOn(dns, 'lookup').mockImplementation((async (hostname: string) => {
    if (
      hostname !== 'media.example.test' &&
      hostname !== 'external.example.test'
    )
      throw new Error('unexpected DNS lookup');
    return [{ address: '192.0.2.1', family: 4 }];
  }) as typeof dns.lookup);
  const bytes = Buffer.from('0123456789');
  vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
    if (new URL(url).origin !== 'https://media.example.test')
      throw new Error('unexpected fixture origin');
    const clip = /^\/postiz\/dev\/playback\/blue\.(mp4|mov|m4v|webm)$/.exec(
      new URL(url).pathname
    );
    if (clip) {
      const bytes = readFileSync(
        new URL(`../fixtures/playback/blue.${clip[1]}`, import.meta.url)
      );
      return new Response(bytes, {
        headers: { 'content-length': String(bytes.length) },
      });
    }
    if (url.endsWith('/postiz/dev/document.mp4')) {
      return new Response(
        '<p id="fixture-document">Inert document marker</p>',
        { headers: { 'content-type': 'text/html' } }
      );
    }
    const range = new Headers(opts.headers).get('range');
    const headers = {
      'content-type': 'application/octet-stream',
      'accept-ranges': 'bytes',
    };
    if (range === 'bytes=2-5')
      return new Response(bytes.subarray(2, 6), {
        status: 206,
        headers: { ...headers, 'content-range': 'bytes 2-5/10' },
      });
    if (range)
      return new Response(null, {
        status: 416,
        headers: { 'content-range': 'bytes */10' },
      });
    return new Response(bytes, { headers });
  });
  const macChrome =
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath =
    process.env.CHROME_PATH || (existsSync(macChrome) ? macChrome : undefined);
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--disable-background-networking'],
  });
  console.log('Headless Chromium', browser.version());
}, 45000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  if (ui?.listening)
    await new Promise<void>((resolve) => ui.close(() => resolve()));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('04 serves the four video extensions, fixed headers, partial bytes and an unsatisfiable range to Chromium', async () => {
  const page = await browser.newPage();
  try {
    // Same-origin fetch exposes all stream response headers to the browser.
    await page.goto(apiOrigin);
    for (const extension of ['mp4', 'mov', 'm4v', 'webm']) {
      const path =
        '/public/stream?url=https://media.example.test/postiz/dev/sample.' +
        extension;
      const result = await page.evaluate(async (path) => {
        const response = await fetch(path);
        return {
          status: response.status,
          type: response.headers.get('content-type'),
          sniff: response.headers.get('x-content-type-options'),
          policy: response.headers.get('content-security-policy'),
          body: await response.text(),
        };
      }, path);
      console.log(extension, result);
      expect(result).toEqual({
        status: 200,
        type: 'video/mp4',
        sniff: 'nosniff',
        policy: "default-src 'none'; sandbox",
        body: '0123456789',
      });
    }
    for (const rejectedUrl of [
      'https://external.example.test/sample.mp4',
      'https://media.example.test/other/sample.mp4',
    ]) {
      const rejected = await page.evaluate(async (url) => {
        const response = await fetch(
          '/public/stream?url=' + encodeURIComponent(url)
        );
        return {
          status: response.status,
          body: await response.text(),
        };
      }, rejectedUrl);
      expect(rejected).toEqual({
        status: 400,
        body: 'Invalid video URL',
      });
    }
    for (const [range, status, contentRange, body] of [
      ['bytes=2-5', 206, 'bytes 2-5/10', '2345'],
      ['bytes=20-', 416, 'bytes */10', ''],
    ] as const) {
      const result = await page.evaluate(async (range) => {
        const response = await fetch(
          '/public/stream?url=https://media.example.test/postiz/dev/sample.mp4',
          { headers: { Range: range } }
        );
        return [
          response.status,
          response.headers.get('content-range'),
          await response.text(),
        ];
      }, range);
      console.log(range, result);
      expect(result).toEqual([status, contentRange, body]);
    }
    await page.goto(
      apiOrigin +
        '/public/stream?url=https://media.example.test/postiz/dev/document.mp4',
      { waitUntil: 'domcontentloaded' }
    );
    expect(await page.locator('#fixture-document').count()).toBe(0);
    const documentType = await page.evaluate(() => document.contentType);
    console.log('Browser document type', documentType);
    expect(documentType).toBe('video/mp4');
  } finally {
    await page.close();
  }
});

it.each(['mp4', 'mov', 'm4v', 'webm'])(
  '04 plays a complete synthetic %s clip through the public stream',
  async (extension) => {
    const page = await browser.newPage();
    try {
      await page.goto(apiOrigin);
      const observed = await page.evaluate(async (extension) => {
        const video = document.createElement('video');
        document.body.append(video);
        video.muted = true;
        video.src =
          '/public/stream?url=https://media.example.test/postiz/dev/playback/blue.' +
          extension;
        const ended = new Promise<void>((resolve, reject) => {
          video.onended = () => resolve();
          video.onerror = () =>
            reject(new Error(video.error?.message || 'Playback failed'));
        });
        await Promise.all([ended, video.play()]);
        return {
          ended: video.ended,
          time: video.currentTime,
          duration: video.duration,
          width: video.videoWidth,
          height: video.videoHeight,
        };
      }, extension);
      console.log('Complete playback', extension, observed);
      expect(observed).toEqual({
        ended: true,
        time: 0.5,
        duration: 0.5,
        width: 32,
        height: 24,
      });
    } finally {
      await page.close();
    }
  },
  15000
);

it('05 Chromium receives 415 for plain text and preflights a supported JSON request from the configured frontend', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(apiOrigin);
    const plain = await page.evaluate(async () => {
      const response = await fetch('/copilot/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'local',
      });
      return response.status;
    });
    await page.goto(uiOrigin);
    const json = await page.evaluate(async (api) => {
      const response = await fetch(api + '/copilot/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'local' }),
      });
      return response.status;
    }, apiOrigin);
    console.log('Copilot', { plain, json, methods, messages });
    expect([plain, json]).toEqual([415, 201]);
    expect(methods).toEqual(['POST', 'OPTIONS', 'POST']);
    expect(messages).toEqual([{ message: 'local' }]);
  } finally {
    await page.close();
  }
});
