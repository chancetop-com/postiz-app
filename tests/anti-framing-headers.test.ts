import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@gitroom/frontend/proxy';
import { buildFrameAncestorsCsp } from '@gitroom/frontend/utils/frame-ancestors';

const repoRoot = path.resolve(import.meta.dirname, '..');

afterEach(() => vi.unstubAllEnvs());

const requestRoute = (route: string) =>
  proxy(new NextRequest(new URL(route, 'http://localhost:4200')));

describe('buildFrameAncestorsCsp', () => {
  it('defaults to frame-ancestors self when unset or blank', () => {
    expect(buildFrameAncestorsCsp(undefined)).toBe("frame-ancestors 'self'");
    expect(buildFrameAncestorsCsp('')).toBe("frame-ancestors 'self'");
    expect(buildFrameAncestorsCsp('  \t\n  ')).toBe("frame-ancestors 'self'");
  });

  it('accepts valid space-separated http/https origins with optional ports and deduplicates preserving order', () => {
    expect(
      buildFrameAncestorsCsp(
        'https://merchant.connexup-dev.net   http://localhost:3000\thttps://merchant.connexup-dev.net https://admin.example.com:8443'
      )
    ).toBe(
      "frame-ancestors 'self' https://merchant.connexup-dev.net http://localhost:3000 https://admin.example.com:8443"
    );
  });

  it('rejects wildcards, paths, trailing slashes, queries, hashes, credentials, schemes, and CSP separators', () => {
    const invalidInputs = [
      '*',
      'https://*.connexup-dev.net',
      'https://merchant.connexup-dev.net/',
      'https://merchant.connexup-dev.net/embed',
      'https://merchant.connexup-dev.net?a=1',
      'https://merchant.connexup-dev.net#frag',
      'https://user:pass@merchant.connexup-dev.net',
      'https://user@merchant.connexup-dev.net',
      'ftp://merchant.connexup-dev.net',
      'javascript:alert(1)',
      'https:merchant.connexup-dev.net',
      'merchant.connexup-dev.net',
      "'none'",
      "'self'",
      'https://evil.com;script-src',
      'https://evil.com,https://other.com',
    ].join(' ');

    expect(buildFrameAncestorsCsp(invalidInputs)).toBe(
      "frame-ancestors 'self'"
    );
    expect(
      buildFrameAncestorsCsp(
        `https://evil.com/path https://merchant.connexup-dev.net *`
      )
    ).toBe("frame-ancestors 'self' https://merchant.connexup-dev.net");
  });
});

describe('proxy runtime anti-framing headers', () => {
  it.each([
    '/',
    '/oauth/authorize?client_id=abc&response_type=code',
    '/modal/dark/all',
    '/auth/logout',
    '/provider/google',
    '/sso?auth_code=test-code',
    '/?org=invite-token',
    '/integrations/social/youtube?state=login-nonce&code=provider-code',
    '/integrations/connect/token-1',
    '/delete-account/sample-token',
    '/launches',
  ])(
    'emits frame-ancestors self without X-Frame-Options or modal exception on %s when env is unset',
    async (route) => {
      vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
      vi.stubEnv('FRAME_ANCESTORS_EXTRA', '');

      const response = await requestRoute(route);
      const csp = response.headers.get('Content-Security-Policy');

      expect(csp).toBe("frame-ancestors 'self'");
      expect(response.headers.get('X-Frame-Options')).toBeNull();
      if (route.startsWith('/delete-account/')) {
        expect(response.headers.get('location')).toBeNull();
      }
    }
  );

  it.each([
    ['https://postiz.connexup-dev.net', 'https://merchant.connexup-dev.net'],
    ['https://postiz.connexup-uat.net', 'https://am.connexup-uat.net'],
  ])('keeps SSO handoffs private and limits embedding at %s', async (site, parents) => {
    vi.stubEnv('FRONTEND_URL', site);
    vi.stubEnv('FRAME_ANCESTORS_EXTRA', parents);
    for (const path of ['/sso?auth_code=synthetic&org=unrelated', '/auth/sso?token=synthetic']) {
      const response = await proxy(new NextRequest(new URL(path, site)));
      expect(response.headers.has('location')).toBe(false);
      expect(response.headers.get('content-security-policy')).toBe(
        "frame-ancestors 'self' " + parents
      );
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      expect(response.headers.get('cache-control')).toContain('no-store');
    }
  });

  it('emits configured parent origins dynamically at request time across routes and updates when env changes', async () => {
    vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
    vi.stubEnv('DISABLE_REGISTRATION', 'true');
    vi.stubEnv('FRAME_ANCESTORS_EXTRA', 'https://merchant.connexup-dev.net');

    for (const route of [
      '/',
      '/oauth/authorize',
      '/modal/dark/all',
      '/auth/logout',
      '/auth/register',
      '/sso',
    ]) {
      const response = await requestRoute(route);
      expect(response.headers.get('Content-Security-Policy')).toBe(
        "frame-ancestors 'self' https://merchant.connexup-dev.net"
      );
      expect(response.headers.get('X-Frame-Options')).toBeNull();
    }

    vi.stubEnv('FRAME_ANCESTORS_EXTRA', '');
    const afterUnset = await requestRoute('/oauth/authorize');
    expect(afterUnset.headers.get('Content-Security-Policy')).toBe(
      "frame-ancestors 'self'"
    );
  });
});

describe('nginx anti-framing configuration (var/docker/nginx.conf)', () => {
  it('removes wildcard frame-ancestors * while keeping /uploads/ frame-ancestors none', () => {
    const conf = fs.readFileSync(
      path.join(repoRoot, 'var/docker/nginx.conf'),
      'utf8'
    );

    const active = conf.replace(/#.*$/gm, '');
    expect(active).not.toMatch(/frame-ancestors\s+\*/i);
    const uploads = active.match(
      /location\s+\/uploads\/\s*\{((?:[^{}]|\{[^{}]*\})*)\}/
    )?.[1];
    const policy = uploads?.match(
      /add_header\s+Content-Security-Policy\s+"([^"]+)"\s+always\s*;/i
    )?.[1];
    const directives = policy?.split(';')
      .map((value) => value.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    expect(directives?.sort()).toEqual([
      "default-src 'none'",
      "frame-ancestors 'none'",
      "img-src 'self'",
      "media-src 'self'",
      'sandbox',
      "script-src 'none'",
      "style-src 'none'",
    ]);
  });
});
