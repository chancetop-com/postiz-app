import { createServer } from 'node:http';
import https from 'node:https';
import axios from 'axios';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SsoService } from '@gitroom/backend/services/auth/sso.service';
import { localAuthService } from './fixtures/merchant-auth-service';

const destination = 'https://auth-service/auth/code/redeem';
const account = { merchant_id: 'store-1', merchant_name: 'Cafe' };
const code = randomUUID();
const requests: unknown[] = [];
let reply: unknown;
let status: number;
const server = createServer(async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  requests.push({
    host: req.headers.host,
    method: req.method,
    path: req.url,
    correctBody: body === JSON.stringify({ auth_code: code }),
    contentType: req.headers['content-type'],
  });
  res.writeHead(status, {
    'Content-Type': 'application/json',
    Connection: 'close',
    ...(status === 307 && {
      Location: 'https://auth-service.dev.svc.cluster.local/auth/code/redeem',
    }),
  });
  res.end(JSON.stringify(reply));
});

let fixture: ReturnType<typeof localAuthService>;
beforeEach(async () => {
  vi.stubEnv('SSO_NAMESPACE', 'uat');
  vi.stubEnv('FRONTEND_URL', 'https://postiz.connexup-uat.net');
  vi.stubEnv('SSO_SERVER_URL', destination);
  vi.stubGlobal(
    'fetch',
    vi.fn().mockRejectedValue(new Error('Unexpected outbound fetch'))
  );
  requests.length = 0;
  reply = account;
  status = 200;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fixture = localAuthService(server);
});

afterEach(async () => {
  fixture?.restore();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function expectRedactedFailure() {
  const error = await new SsoService().verifyToken(code).catch((err) => err);
  expect(error).toBeInstanceOf(Error);
  expect(String(error).includes(code)).toBe(false);
}

describe('Merchant redemption over HTTPS', () => {
  it('sends one in-namespace POST using the approved UAT trust exception', async () => {
    await expect(new SsoService().verifyToken(code)).resolves.toEqual({
      merchantId: 'store-1',
      merchantName: 'Cafe',
    });
    expect(fixture.attempts).toEqual([
      { host: 'auth-service', port: 443, verify: false },
    ]);
    expect(requests).toEqual([
      {
        host: 'auth-service',
        method: 'POST',
        path: '/auth/code/redeem',
        correctBody: true,
        contentType: 'application/json',
      },
    ]);
  });

  it('uses the configured HTTPS host, path and normal trust for standalone installations', async () => {
    vi.stubEnv('SSO_NAMESPACE', undefined);
    vi.stubEnv('FRONTEND_URL', 'https://dashboard.example.invalid');
    vi.stubEnv(
      'SSO_SERVER_URL',
      'https://identity.example.invalid:9443/redeem?site=one'
    );
    await expect(new SsoService().verifyToken(code)).resolves.toEqual({
      merchantId: 'store-1',
      merchantName: 'Cafe',
    });
    expect(fixture.attempts).toEqual([
      { host: 'identity.example.invalid', port: 9443, verify: true },
    ]);
    expect(requests).toEqual([
      {
        host: 'identity.example.invalid:9443',
        method: 'POST',
        path: '/redeem?site=one',
        correctBody: true,
        contentType: 'application/json',
      },
    ]);
  });

  it('keeps standalone targets separate from managed environments and rejects unsafe URLs', async () => {
    const custom = 'https://identity.example.invalid/redeem';
    const standalone = 'https://dashboard.example.invalid';
    for (const [namespace, frontend, target] of [
      [undefined, standalone, 'http://127.0.0.1:1/redeem'],
      [undefined, standalone, 'https://name@identity.example.invalid/redeem'],
      [undefined, standalone, custom + '#fragment'],
      [undefined, standalone, 'invalid'],
      ['unknown', undefined, destination],
      ['dev', 'https://postiz.connexup-dev.net', custom],
      [undefined, 'https://postiz.connexup-uat.net', custom],
    ]) {
      vi.stubEnv('SSO_NAMESPACE', namespace);
      vi.stubEnv('FRONTEND_URL', frontend);
      vi.stubEnv('SSO_SERVER_URL', target);
      await expect(new SsoService().verifyToken(code)).rejects.toThrow();
    }
    expect(fixture.attempts).toEqual([]);
    expect(requests).toEqual([]);
  });

  it.each([
    undefined,
    '',
    'not a URL',
    'file:///dashboard',
    'https://name@dashboard.example.invalid',
    'https://postiz.connexup-dev.net/',
    'https://postiz.connexup-uat.net:443',
    'HTTPS://POSTIZ.CONNEXUP-DEV.NET:443/',
    'https://postiz.connexup-uat.net./',
    'https://postiz.connexup-dev.net/sso',
    'https://postiz.connexup-uat.net:8443',
  ])(
    'requires a distinct standalone frontend without a namespace (%s)',
    async (frontend) => {
      vi.stubEnv('SSO_NAMESPACE', undefined);
      vi.stubEnv('FRONTEND_URL', frontend);
      vi.stubEnv('SSO_SERVER_URL', 'https://identity.example.invalid/redeem');
      await expect(new SsoService().verifyToken(code)).rejects.toThrow(
        /environment/
      );
      expect(fixture.attempts).toEqual([]);
      expect(requests).toEqual([]);
    }
  );

  it('refuses a misconfigured destination before sending the code', async () => {
    const local = server.address();
    if (!local || typeof local === 'string')
      throw new Error('Missing fixture port');
    for (const target of [
      'http://127.0.0.1:' + local.port + '/auth/code/redeem',
      'https://auth-service.dev.svc.cluster.local/auth/code/redeem',
      'https://auth-service.example.invalid/auth/code/redeem',
      'https://auth-service:8443/auth/code/redeem',
      destination + '/old',
      destination + '?forward=1',
      destination + '#test',
    ]) {
      vi.stubEnv('SSO_SERVER_URL', target);
      await expect(new SsoService().verifyToken(code)).rejects.toThrow();
    }
    expect(fixture.attempts).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('requires a usable string merchant identity even on a successful status', async () => {
    for (reply of [
      { ...account, merchant_name: '  ' },
      { ...account, merchant_name: 10 },
      { ...account, merchant_id: ' ' },
      { ...account, merchant_id: {} },
      { ...account, merchant_id: ' store-1' },
      { ...account, merchant_id: 'store@example.test' },
      { merchant_id: 'store-1' },
      null,
      'not the expected object',
    ]) {
      await expect(new SsoService().verifyToken(code)).rejects.toThrow(
        /incomplete/
      );
    }
  });

  it('keeps DEV, OAuth, media and process trust strict, including after UAT', async () => {
    const original = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    const globalTrust = https.globalAgent.options.rejectUnauthorized;
    const service = new SsoService();
    await service.verifyToken(code);
    await axios.get('https://oauth.example.invalid/authorize', {
      proxy: false,
    });
    await axios.get('https://media.example.invalid/object', { proxy: false });
    vi.stubEnv('SSO_NAMESPACE', 'dev');
    vi.stubEnv('FRONTEND_URL', 'https://postiz.connexup-dev.net');
    await service.verifyToken(code);
    expect(fixture.attempts).toEqual([
      { host: 'auth-service', port: 443, verify: false },
      { host: 'oauth.example.invalid', port: 443, verify: true },
      { host: 'media.example.invalid', port: 443, verify: true },
      { host: 'auth-service', port: 443, verify: true },
    ]);
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe(original);
    expect(https.globalAgent.options.rejectUnauthorized).toBe(globalTrust);
  });

  it.each([204, 307, 401, 500])(
    'stops after the first %i reply, without forwarding or echoing',
    async (result) => {
      status = result;
      reply = { ...account, error: code };
      await expectRedactedFailure();
      expect(requests).toHaveLength(1);
      expect(fixture.attempts).toEqual([
        { host: 'auth-service', port: 443, verify: false },
      ]);
    }
  );

  it.each(['dev', 'uat'])(
    'does not retry or expose TLS diagnostics for %s',
    async (env) => {
      vi.stubEnv('SSO_NAMESPACE', env);
      vi.stubEnv('FRONTEND_URL', 'https://postiz.connexup-' + env + '.net');
      fixture.failTls(new Error('TLS handshake failed for ' + code));
      await expectRedactedFailure();
      expect(fixture.attempts).toEqual([
        { host: 'auth-service', port: 443, verify: env === 'dev' },
      ]);
      expect(requests).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['dev', 'https://postiz.connexup-uat.net'],
    ['uat', 'https://postiz.connexup-dev.net'],
  ])(
    'does not send a code when the %s Pod has a different frontend environment',
    async (namespace, origin) => {
      vi.stubEnv('SSO_NAMESPACE', namespace);
      vi.stubEnv('FRONTEND_URL', origin);
      await expect(new SsoService().verifyToken(code)).rejects.toThrow();
      expect(fixture.attempts).toHaveLength(0);
      expect(requests).toHaveLength(0);
    }
  );
});
