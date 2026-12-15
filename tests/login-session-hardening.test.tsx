// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { customFetch } from '@gitroom/helpers/utils/custom.fetch.func';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { proxy } from '@gitroom/frontend/proxy';

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ backendUrl: 'https://api.postiz.example', isGeneral: false, isSecured: true }),
}));

vi.mock('@gitroom/frontend/app/(app)/auth/return.url.component', () => ({
  useReturnUrl: () => ({ getAndClear: () => null }),
}));

vi.mock('@gitroom/react/helpers/delete.dialog', () => ({
  deleteDialog: vi.fn(async () => false),
}));

import LayoutContext from '@gitroom/frontend/components/layout/layout.context';

const stubBrowserUrl = (href: string) => {
  const parsed = new URL(href);
  vi.stubGlobal('window', {
    location: {
      href: parsed.href,
      pathname: parsed.pathname,
      search: parsed.search,
    },
    sessionStorage: window.sessionStorage,
  });
};

describe('S-C1: loggedAuth is honored only on /provider/ pages', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it.each([
    'https://postiz.example/launches?loggedAuth=attacker-jwt',
    'https://postiz.example/auth/login?loggedAuth=attacker-jwt',
    'https://postiz.example/provider?loggedAuth=attacker-jwt',
    'https://postiz.example/provider-evil/tiktok?loggedAuth=attacker-jwt',
  ])('omits loggedAuth on non-provider page %s', async (href) => {
    stubBrowserUrl(href);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const client = customFetch({ baseUrl: 'https://api.postiz.example' });
    await client('/user/self');

    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get('auth')).toBeNull();
  });

  it('uses own sessionStorage.auth instead of loggedAuth on non-provider pages', async () => {
    stubBrowserUrl('https://postiz.example/launches?loggedAuth=attacker-jwt');
    window.sessionStorage.setItem('auth', 'merchant-session-jwt');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const client = customFetch({ baseUrl: 'https://api.postiz.example' });
    await client('/user/self');

    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get('auth')).toBe('merchant-session-jwt');
  });

  it('attaches loggedAuth on /provider/ mobile bridge pages', async () => {
    stubBrowserUrl(
      'https://postiz.example/provider/tiktok?loggedAuth=mobile-user-jwt'
    );
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const client = customFetch({ baseUrl: 'https://api.postiz.example' });
    await client('/integrations/list');

    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get('auth')).toBe('mobile-user-jwt');
  });

  it('keeps fork priority on /provider/ pages (explicit auth and sessionStorage override loggedAuth)', async () => {
    stubBrowserUrl(
      'https://postiz.example/provider/instagram?loggedAuth=url-jwt'
    );
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    window.sessionStorage.setItem('auth', 'tab-session-jwt');
    await customFetch({ baseUrl: 'https://api.postiz.example' })('/posts');
    expect(
      new Headers(fetchMock.mock.calls[0][1]?.headers).get('auth')
    ).toBe('tab-session-jwt');

    await customFetch(
      { baseUrl: 'https://api.postiz.example' },
      'explicit-arg-jwt'
    )('/posts');
    expect(
      new Headers(fetchMock.mock.calls[1][1]?.headers).get('auth')
    ).toBe('explicit-arg-jwt');
  });

  it('does not convert a provider loggedAuth into a shared cookie', async () => {
    vi.stubEnv('FRONTEND_URL', 'https://postiz.example');

    const providerReq = new NextRequest(
      'https://postiz.example/provider/tiktok?loggedAuth=mobile-user-jwt'
    );
    const providerRes = await proxy(providerReq);
    expect(providerRes.status).toBe(200);
    expect(providerRes.cookies.get('auth')).toBeUndefined();
  });

  it('handles location objects omitting pathname and keeps LayoutContext /provider/ bridge requests working', async () => {
    vi.stubGlobal('window', {
      location: { href: 'https://postiz.example/launches?loggedAuth=attacker-jwt' },
      sessionStorage: window.sessionStorage,
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);

    await customFetch({ baseUrl: 'https://api.postiz.example' })('/user/self');
    expect(
      new Headers(fetchMock.mock.calls[0][1]?.headers).get('auth')
    ).toBeNull();

    stubBrowserUrl('https://postiz.example/provider/tiktok?loggedAuth=webview-jwt');
    let bridgeFetch: ((url: string, init?: RequestInit) => Promise<Response>) | undefined;
    const Probe = () => {
      const f = useFetch();
      useEffect(() => {
        bridgeFetch = f;
      }, [f]);
      return null;
    };
    render(
      <LayoutContext>
        <Probe />
      </LayoutContext>
    );

    const res = await bridgeFetch!('/integrations/list');
    expect(res.status).toBe(401);
    expect(
      new Headers(fetchMock.mock.calls[1][1]?.headers).get('auth')
    ).toBe('webview-jwt');
    // /provider/ pages stay on the form even on 401 rather than redirecting away
    expect(window.location.href).toBe(
      'https://postiz.example/provider/tiktok?loggedAuth=webview-jwt'
    );
  });
});
