import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getCorsOptions } from '@gitroom/backend/cors.config';
import {
  hasMoreArrayItemsThan,
  MAX_REQUEST_ARRAY_ITEMS,
} from '@gitroom/helpers/utils/array.items.limit';

vi.mock('../apps/backend/src/app.module', async () => {
  const { Body, Controller, HttpCode, Module, Post, Req } = await import(
    '@nestjs/common'
  );
  const { RootController } = await import(
    '../apps/backend/src/api/routes/root.controller'
  );
  const { ReadinessService } = await import(
    '../apps/backend/src/services/readiness.service'
  );

  const rawBodyProbe = (req: { rawBody?: Buffer }) => ({
    isBuffer: Buffer.isBuffer(req.rawBody),
    rawLen: req.rawBody?.length ?? 0,
  });

  class ProbeController {
    publicTrack() {
      return { ok: true };
    }
    copilotChat(body: unknown) {
      return { ok: true, hasBody: Boolean(body) };
    }
    metaWebhook(req: { rawBody?: Buffer }) {
      return rawBodyProbe(req);
    }
    tiktokPrivacyWebhook(req: { rawBody?: Buffer }) {
      return rawBodyProbe(req);
    }
    facebookPrivacyCallback(req: { body?: unknown }) {
      return {
        isRawBuffer: Buffer.isBuffer(req.body),
        signedRequest: (req.body as { signed_request?: unknown } | undefined)
          ?.signed_request,
      };
    }
  }
  Controller()(ProbeController);

  const registerPost = (
    method: keyof ProbeController,
    path: string,
    param?: ParameterDecorator
  ) => {
    const descriptor = Object.getOwnPropertyDescriptor(
      ProbeController.prototype,
      method
    )!;
    Post(path)(ProbeController.prototype, method, descriptor);
    HttpCode(200)(ProbeController.prototype, method, descriptor);
    param?.(ProbeController.prototype, method, 0);
  };

  registerPost('publicTrack', '/public/t');
  registerPost('copilotChat', '/copilot/chat', Body());
  registerPost('metaWebhook', '/public/webhooks/meta', Req());
  registerPost(
    'tiktokPrivacyWebhook',
    '/public/privacy/tiktok-business/data-deletion',
    Req()
  );
  registerPost(
    'facebookPrivacyCallback',
    '/public/privacy/facebook/data-deletion',
    Req()
  );

  class AppModule {}
  Module({
    controllers: [RootController, ProbeController],
    providers: [ReadinessService],
  })(AppModule);
  return { AppModule };
});

vi.mock('@gitroom/nestjs-libraries/chat/start.mcp', () => ({
  startMcp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@temporalio/worker', () => ({ Runtime: { install: vi.fn() } }));
vi.mock(
  '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service',
  () => ({ BrowserPublishingService: class {} })
);
vi.mock('../apps/backend/src/api/browser-publishing-callback', () => ({
  startBrowserPublishingCallback: vi.fn(),
}));

const FRONTEND = 'https://app.example.test';
const MAIN = 'https://marketing.example.test';
const FRAME_EXTRA = 'https://parent.example.test';
const CANVA = 'https://app-canva.canva-apps.com';

let app: INestApplication | undefined;
let baseUrl = '';
const initialListeners = process.listeners('unhandledRejection');

beforeAll(async () => {
  vi.stubEnv('PORT', '0');
  vi.stubEnv('SAU_GATEWAY_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
  vi.stubEnv('NOT_SECURED', '');
  vi.stubEnv('FRONTEND_URL', `${FRONTEND}/`);
  vi.stubEnv('MAIN_URL', `${MAIN}/`);
  vi.stubEnv('FRAME_ANCESTORS_EXTRA', FRAME_EXTRA);
  vi.stubEnv('CANVA_APP_ORIGIN', 'https://App-Canva.canva-apps.com/');

  const create = NestFactory.create.bind(NestFactory);
  vi.spyOn(NestFactory, 'create').mockImplementation(async (module, options) => {
    app = await create(module, {
      ...options,
      logger: false,
      abortOnError: false,
    });
    const localApp = app;
    return new Proxy(localApp, {
      get(target, key) {
        if (key === 'listen') {
          return (port: string) => localApp.listen(port, '127.0.0.1');
        }
        return Reflect.get(target, key);
      },
    });
  });

  await import('../apps/backend/src/main');
  await vi.waitFor(() => expect(app?.getHttpServer().listening).toBe(true), {
    timeout: 5000,
  });
  baseUrl = await app!.getUrl();
}, 15000);

afterAll(async () => {
  await app?.close();
  for (const listener of process.listeners('unhandledRejection')) {
    if (!initialListeners.includes(listener)) {
      process.off('unhandledRejection', listener);
    }
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const preflight = (path: string, origin: string, method = 'POST') =>
  fetch(`${baseUrl}${path}`, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': method,
      'Access-Control-Request-Headers': 'Content-Type, connect-browser-token',
    },
  });

describe('backend CORS single-source per-path delegation (S-28-4)', () => {
  it('keeps getCorsOptions() compatible while normalizing origins and adding connect-browser-token', () => {
    const opts = getCorsOptions();
    expect(opts.origin).toEqual([FRONTEND, 'http://localhost:6274', CANVA]);
    expect(opts.origin).not.toContain(MAIN);
    expect(opts.origin).not.toContain(FRAME_EXTRA);
    expect(opts.allowedHeaders).toContain('connect-browser-token');
    expect(opts.exposedHeaders).toContain('connect-browser-token');
    expect(opts.credentials).toBe(true);
  });

  it('allows normalized MAIN_URL only on /public/t and exposes connect-browser-token', async () => {
    const allowedPreflight = await preflight('/public/t', MAIN);
    expect(allowedPreflight.headers.get('access-control-allow-origin')).toBe(
      MAIN
    );
    expect(
      allowedPreflight.headers.get('access-control-allow-credentials')
    ).toBe('true');
    expect(
      allowedPreflight.headers.get('access-control-allow-headers')
    ).toContain('connect-browser-token');

    const actual = await fetch(`${baseUrl}/public/t?src=nav`, {
      method: 'POST',
      headers: { Origin: MAIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'page_view' }),
    });
    expect(actual.status).toBe(200);
    expect(actual.headers.get('access-control-allow-origin')).toBe(MAIN);
    expect(actual.headers.get('access-control-expose-headers')).toContain(
      'connect-browser-token'
    );
  });

  it('rejects MAIN_URL on /, /copilot/chat, and /public/t/extra while allowing normalized FRONTEND_URL and CANVA_APP_ORIGIN', async () => {
    for (const deniedPath of ['/', '/copilot/chat', '/public/t/extra']) {
      const res = await preflight(deniedPath, MAIN);
      expect(
        res.headers.get('access-control-allow-origin'),
        deniedPath
      ).toBeNull();
    }

    const frontendRes = await preflight('/copilot/chat', FRONTEND);
    expect(frontendRes.headers.get('access-control-allow-origin')).toBe(
      FRONTEND
    );

    const frameExtraRes = await preflight('/public/t', FRAME_EXTRA);
    expect(frameExtraRes.headers.get('access-control-allow-origin')).toBeNull();

    const canvaRes = await preflight('/public/t', CANVA);
    expect(canvaRes.headers.get('access-control-allow-origin')).toBe(CANVA);
  });
});

describe('Copilot array item limit and raw-body webhook preservation (S-31-1)', () => {
  it('counts array items iteratively without overflowing on deeply nested values', () => {
    expect(MAX_REQUEST_ARRAY_ITEMS).toBe(10_000);
    expect(hasMoreArrayItemsThan(new Array(10_000).fill(0))).toBe(false);
    expect(hasMoreArrayItemsThan(new Array(10_001).fill(0))).toBe(true);
    expect(hasMoreArrayItemsThan({ s: 'x'.repeat(25_000), a: ['a', 'b'] })).toBe(
      false
    );

    let deepObj: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 5_000; i++) {
      deepObj = { next: deepObj };
    }
    expect(hasMoreArrayItemsThan(deepObj)).toBe(false);

    let deepArr: unknown[] = [];
    for (let i = 0; i < 10_001; i++) {
      deepArr = [deepArr];
    }
    expect(hasMoreArrayItemsThan(deepArr)).toBe(true);
  });

  it('rejects /copilot/chat payloads over 10,000 array items with 413 and preserves the 415 guard', async () => {
    const nonJson = await fetch(`${baseUrl}/copilot/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;application/json' },
      body: '{}',
    });
    expect(nonJson.status).toBe(415);

    const atLimit = await fetch(`${baseUrl}/copilot/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: new Array(10_000).fill('ok') }),
    });
    expect(atLimit.status).toBe(200);

    const overLimit = await fetch(`${baseUrl}/copilot/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: new Array(10_001).fill('x') }),
    });
    expect(overLimit.status).toBe(413);
    expect(await overLimit.json()).toEqual({
      message: 'Too many items in the request',
    });

    const largeString = await fetch(`${baseUrl}/copilot/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachment: 'a'.repeat(50_000), items: ['one'] }),
    });
    expect(largeString.status).toBe(200);

    const nestedObjJson =
      '{"a":'.repeat(5_000) + '1' + '}'.repeat(5_000);
    const nestedObjRes = await fetch(`${baseUrl}/copilot/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: nestedObjJson,
    });
    expect(nestedObjRes.status).toBe(200);

    const nestedArrJson = '['.repeat(5_000) + ']' .repeat(5_000);
    const nestedArrRes = await fetch(`${baseUrl}/copilot/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: nestedArrJson,
    });
    expect(nestedArrRes.status).toBe(200);
  });

  it('leaves raw-body webhook routes untouched even with > 10,000 JSON array items', async () => {
    const payload = JSON.stringify({ items: new Array(10_001).fill(1) });
    for (const path of [
      '/public/webhooks/meta',
      '/public/privacy/tiktok-business/data-deletion',
    ]) {
      const res = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      expect(res.status, path).toBe(200);
      expect(await res.json(), path).toEqual({
        isBuffer: true,
        rawLen: Buffer.byteLength(payload),
      });
    }
  });

  it('keeps Meta privacy callbacks on Nest body parsers for form and JSON payloads', async () => {
    const path = '/public/privacy/facebook/data-deletion';
    const formRes = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      body: new URLSearchParams({ signed_request: 'sig.payload' }),
    });
    expect(formRes.status).toBe(200);
    expect(await formRes.json()).toEqual({
      isRawBuffer: false,
      signedRequest: 'sig.payload',
    });

    const dupForm = new URLSearchParams();
    dupForm.append('signed_request', 'first.payload');
    dupForm.append('signed_request', 'second.payload');
    const dupRes = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      body: dupForm,
    });
    expect(dupRes.status).toBe(200);
    expect(await dupRes.json()).toEqual({
      isRawBuffer: false,
      signedRequest: ['first.payload', 'second.payload'],
    });

    const jsonRes = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signed_request: 'json.payload' }),
    });
    expect(jsonRes.status).toBe(200);
    expect(await jsonRes.json()).toEqual({
      isRawBuffer: false,
      signedRequest: 'json.payload',
    });
  });
});
