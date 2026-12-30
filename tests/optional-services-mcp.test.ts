import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterEach, expect, it, vi } from 'vitest';

// Run the backend entry point with its shipped health route, an ephemeral HTTP
// listener and a failing MCP transport. No merchant database is needed here.
vi.mock('../apps/backend/src/app.module', async () => {
  const { Module } = await import('@nestjs/common');
  const { RootController } = await import('../apps/backend/src/api/routes/root.controller');
  const { ReadinessService } = await import('../apps/backend/src/services/readiness.service');
  class AppModule {}
  Module({ controllers: [RootController], providers: [ReadinessService] })(AppModule);
  return { AppModule };
});
vi.mock('@gitroom/nestjs-libraries/chat/start.mcp', () => ({
  startMcp: vi.fn().mockRejectedValue(new Error('local MCP transport refused')),
}));
vi.mock('@temporalio/worker', () => ({ Runtime: { install: vi.fn() } }));
vi.mock('@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service',
  () => ({ BrowserPublishingService: class {} }));
vi.mock('../apps/backend/src/api/browser-publishing-callback', () => ({
  startBrowserPublishingCallback: vi.fn(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('continues to serve the health route when MCP startup rejects', async () => {
  vi.stubEnv('PORT', '0');
  vi.stubEnv('SAU_GATEWAY_URL', '');
  vi.stubEnv('FRONTEND_URL', 'http://127.0.0.1');
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
  const error = vi.spyOn(Logger, 'error');
  const listeners = process.listeners('unhandledRejection');
  const create = NestFactory.create.bind(NestFactory);
  let app: INestApplication | undefined;
  vi.spyOn(NestFactory, 'create').mockImplementation(async (module, options) => {
    app = await create(module, { ...options, logger: false, abortOnError: false });
    const localApp = app;
    return new Proxy(localApp, {
      get(target, key) {
        if (key === 'listen') return (port: string) => localApp.listen(port, '127.0.0.1');
        return Reflect.get(target, key);
      },
    });
  });
  try {
    await import('../apps/backend/src/main');
    await vi.waitFor(() => expect(app?.getHttpServer().listening).toBe(true), { timeout: 5000 });
    const response = await fetch(await app!.getUrl());
    expect([response.status, await response.text()]).toEqual([200, 'App is running!']);
    expect(error).toHaveBeenCalledWith('MCP startup failed (non-fatal)',
      expect.objectContaining({ message: 'local MCP transport refused' }));
  } finally {
    await app?.close();
    for (const listener of process.listeners('unhandledRejection')) {
      if (!listeners.includes(listener)) process.off('unhandledRejection', listener);
    }
  }
}, 15000);
