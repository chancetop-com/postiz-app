// @vitest-environment jsdom
import React from 'react';
import { render, cleanup, waitFor } from '@testing-library/react';
import SsoLoginPage from '@gitroom/frontend/app/(app)/sso/page';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const nginx = process.env.NGINX_BIN;
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isGeneral: true }),
}));

it.skipIf(!nginx)(
  'serves the iframe and API without passing URL codes to frontend logs or access logs',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nginx-'));
    const listener = join(dir, 'public.sock');
    const upstream = join(dir, 'app.sock');
    const code = randomUUID();
    const expired = randomUUID();
    const legacy = randomUUID();
    const legacyPath = '/auth/sso?token=' + legacy;
    const seen: string[] = [];
    const referrers: string[] = [];
    const app = createServer(async (req, res) => {
      referrers.push(req.headers.referer || '');
      seen.push(req.method + ' ' + req.url);
      if (req.url !== '/auth/sso') {
        res.end('OK');
        return;
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      if (JSON.parse(body).auth_code === code) {
        res.writeHead(200, { auth: 'fresh', showorg: 'own' });
        res.end(JSON.stringify({ login: true }));
      } else {
        res.writeHead(400);
        res.end('Invalid or expired token');
      }
    });
    try {
      app.listen(upstream);
      await once(app, 'listening');
      mkdirSync(join(dir, 'logs'));
      // Keep the shipping routes and log format. Substitute only runtime
      // resources and ports so all traffic stays on private Unix sockets.
      const config = readFileSync('var/docker/nginx.conf', 'utf8')
        .replace('worker_processes                auto;', 'worker_processes 1;')
        .replace('/tmp/nginx.pid', 'nginx.pid')
        .replace('/etc/nginx/mime.types', 'mime.types')
        .replace('/dev/stdout', 'logs/access.log')
        .replace('/dev/stderr', 'logs/error.log')
        .replace('http://localhost:4200;', 'http://unix:' + upstream + ':;')
        .replace('listen 5000;', 'listen unix:' + listener + ';')
        .replace(
          'listen 5001;',
          'listen unix:' + join(dir, 'private.sock') + ';'
        )
        .replaceAll(
          /http:\/\/(?:localhost|127\.0\.0\.1):(?:3000|3001|4200)\//g,
          'http://unix:' + upstream + ':/'
        );
      writeFileSync(
        join(dir, 'mime.types'),
        'types { application/javascript js; }'
      );
      const file = join(dir, 'nginx.conf');
      writeFileSync(file, config);
      const args = ['-p', dir + '/', '-c', file];
      execFileSync(nginx!, [...args, '-t'], { stdio: 'pipe' });
      const server = spawn(nginx!, [
        ...args,
        '-g',
        'daemon off; master_process off;',
      ]);
      const closed = once(server, 'close');
      const send = (path: string, body?: string) =>
        new Promise<Response>((resolve, reject) => {
          const req = request(
            {
              socketPath: listener,
              path,
              method: body ? 'POST' : 'GET',
              headers: {
                referer: 'https://postiz.example.invalid/sso?auth_code=' + code,
              },
            },
            (res) => {
              let text = '';
              res.on('data', (chunk) => {
                text += chunk;
              });
              res.on('end', () =>
                resolve(
                  new Response(text, {
                    status: res.statusCode,
                    headers: res.headers as Record<string, string>,
                  })
                )
              );
            }
          );
          req.on('error', reject);
          req.end(body);
        });
      try {
        await vi.waitFor(() => expect(existsSync(listener)).toBe(true));
        vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
          send(path, String(init.body))
        );
        const navigate = async (value: string) => {
          const path = '/sso?auth_code=' + value;
          expect((await send(path)).status).toBe(200);
          window.history.replaceState(null, '', path);
          return render(
            <React.StrictMode>
              <SsoLoginPage />
            </React.StrictMode>
          );
        };
        // Next needs the legacy token to redirect. Nginx must omit it from logs.
        expect((await send(legacyPath)).status).toBe(200);
        const first = await navigate(code);
        await waitFor(() => expect(replace).toHaveBeenCalledWith('/launches'));
        expect(window.sessionStorage.getItem('showorg')).toBe('own');
        expect(window.location.search.length).toBe(0);
        expect((await send('/_next/static/session.js')).status).toBe(200);
        first.unmount();

        const second = await navigate(expired);
        await second.findByRole('alert');
        expect(replace).toHaveBeenCalledTimes(1);
        expect(window.sessionStorage.getItem('auth')).toBeNull();
        expect(window.sessionStorage.getItem('showorg')).toBeNull();
        expect(window.location.search.length).toBe(0);
        app.close();
        expect((await send('/sso?auth_code=' + code)).status).toBe(502);
        expect((await send(legacyPath)).status).toBe(502);
      } finally {
        cleanup();
        vi.unstubAllGlobals();
        server.kill('SIGTERM');
        await closed;
      }
      const access = readFileSync(join(dir, 'logs/access.log'), 'utf8');
      const errors = readFileSync(join(dir, 'logs/error.log'), 'utf8');
      for (const value of [code, expired]) {
        expect((access + errors).includes(value)).toBe(false);
        expect(referrers.some((referer) => referer.includes(value))).toBe(
          false
        );
        expect(seen.some((url) => url.includes(value))).toBe(false);
      }
      expect((access + errors).includes(legacy)).toBe(false);
      expect(access).toContain('/auth/sso');
      expect(access).toMatch(/\b400\b/);
      expect(access).toMatch(/\b502\b/);
      expect(seen).toEqual([
        'GET ' + legacyPath,
        'GET /sso',
        'POST /auth/sso',
        'GET /_next/static/session.js',
        'GET /sso',
        'POST /auth/sso',
      ]);
    } finally {
      app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
