import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { RootController } from '../apps/backend/src/api/routes/root.controller';
import { ReadinessService } from '../apps/backend/src/services/readiness.service';

@Module({ controllers: [RootController], providers: [ReadinessService] })
class ProbeApp {}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ['Next redirects to login', 307, 200, 200, 200],
  ['Next serves the page', 200, 200, 200, 200],
  ['Next cannot serve a page', 204, 200, 200, 503],
  ['Next is down', 502, 200, 200, 503],
  ['API redirects', 307, 302, 200, 503],
  ['API fails', 307, 500, 200, 503],
  ['Temporal namespace is unavailable', 307, 200, 500, 503],
  ['orchestrator redirects', 307, 200, 307, 503],
  ['orchestrator is draining', 307, 200, 0, 503],
] as const)('%s', async (_, frontend, backend, worker, expected) => {
  const upstream = createServer((req, res) => {
    if (req.url === '/') res.writeHead(frontend, { location: '/login' });
    else if (req.url === '/api/') res.writeHead(backend);
    else if (req.url === '/health/status' && worker) res.writeHead(worker);
    else if (req.url === '/health/status') return res.destroy();
    else res.writeHead(404);
    res.end();
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const port = (upstream.address() as AddressInfo).port;
  vi.stubEnv('ORCHESTRATOR_PORT', String(port));
  // macOS reserves 5000 for AirPlay. Move the container's nginx listener
  // to a disposable loopback port while keeping redirect behavior intact.
  const http = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, options: RequestInit) =>
    http(
      String(url).replace('127.0.0.1:5000/', '127.0.0.1:' + port + '/'),
      options
    )
  );
  const app = await NestFactory.create(ProbeApp, { logger: false });
  try {
    await app.listen(0, '127.0.0.1');
    const response = await http((await app.getUrl()) + '/health-check');
    expect(response.status).toBe(expected);
    if (expected === 200)
      expect(await response.json()).toEqual({ status: 'ok' });
  } finally {
    upstream.close();
    await app.close();
  }
});
