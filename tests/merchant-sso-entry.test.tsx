// @vitest-environment jsdom
import React from 'react';
import { redirect } from 'next/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { merchantLoginResponse } from './merchant-login-response';

const replace = vi.fn();
const push = vi.fn();
const fetchMock = vi.fn();
let isGeneral = false;
let ssoParentOrigins = '';

vi.mock('next/navigation', async (importOriginal) => {
  const navigation = await importOriginal<typeof import('next/navigation')>();
  return {
    ...navigation,
    useRouter: () => ({ replace, push }),
    redirect: vi.fn(navigation.redirect),
  };
});

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({
    isGeneral,
    ssoParentOrigins,
    backendUrl: 'https://wrong.example.invalid/api',
  }),
}));

import SsoRedirectPage from '@gitroom/frontend/app/(app)/auth/sso/page';
import SsoLoginPage from '@gitroom/frontend/app/(app)/sso/page';

beforeEach(() => {
  vi.mocked(redirect).mockClear();
  replace.mockReset();
  push.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState(null, '', '/sso');
  document.cookie = 'mode=dark;path=/';
  isGeneral = false;
  ssoParentOrigins = '';
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  document.cookie = 'mode=;path=/;max-age=0';
  vi.unstubAllGlobals();
});

describe('/auth/sso legacy handoff', () => {
  it.each([
    [
      'encoded token',
      { token: 'code with/slash+plus' },
      '/sso?auth_code=code%20with%2Fslash%2Bplus',
    ],
    ['missing token', {}, '/sso'],
    ['repeated token', { token: ['first', 'second'] }, '/sso'],
  ] satisfies [string, { token?: string | string[] }, string][])(
    'redirects the legacy entry with a %s',
    async (_, params, target) => {
      await expect(
        SsoRedirectPage({ searchParams: Promise.resolve(params) })
      ).rejects.toThrow();
      expect(redirect).toHaveBeenCalledWith(target);
    }
  );
});

describe('/sso URL code precedence', () => {
  it('removes the query before surrounding telemetry effects can read the page URL', async () => {
    const captured: boolean[] = [];
    function PageView(): null {
      React.useEffect(() => {
        captured.push(Boolean(window.location.search));
      }, []);
      return null;
    }
    window.history.replaceState(null, '', '/sso?auth_code=url-code');
    fetchMock.mockResolvedValue(new Response(null, { status: 400 }));
    const view = render(
      <>
        <PageView />
        <SsoLoginPage />
      </>
    );
    await view.findByRole('alert');
    expect(captured).toEqual([false]);
    expect(document.cookie).toContain('mode=dark');
  });

  it.each([
    { general: false, target: '/analytics' },
    { general: true, target: '/launches' },
  ])(
    'exchanges the URL once and opens $target in light mode',
    async ({ general, target }) => {
      window.history.replaceState(null, '', '/sso?auth_code=url-code');
      isGeneral = general;
      ssoParentOrigins = 'https://parent.example';
      fetchMock.mockImplementation(async () => merchantLoginResponse());

      render(
        <React.StrictMode>
          <SsoLoginPage />
        </React.StrictMode>
      );
      sendLoginMessage(ssoParentOrigins);

      await waitFor(() => expect(replace).toHaveBeenCalledWith(target));
      expect(window.location.search).toBe('');
      expect(document.cookie).toContain('mode=light');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, request] = fetchMock.mock.calls[0];
      expect(url).toBe('/api/auth/sso');
      expect(request).toMatchObject({
        credentials: 'omit',
        redirect: 'error',
        method: 'POST',
        referrerPolicy: 'no-referrer',
      });
      expect(JSON.parse(request.body)).toEqual({ auth_code: 'url-code' });
    }
  );

  it.each(['', '?auth_code=', '?auth_code=a&auth_code=b'])(
    'rejects an absent or ambiguous URL code and ignores message login (%s)',
    async (query) => {
      window.history.replaceState(null, '', '/sso' + query);
      ssoParentOrigins = 'https://parent.example';
      fetchMock.mockImplementation(async () => merchantLoginResponse());

      const page = render(<SsoLoginPage />);
      sendLoginMessage(ssoParentOrigins);
      sendLoginMessage('https://untrusted.example');

      await page.findByRole('alert');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      expect(document.cookie).toContain('mode=dark');
    }
  );
});

function sendLoginMessage(origin: string) {
  window.dispatchEvent(
    new MessageEvent('message', {
      origin,
      data: { type: 'SSO_TOKEN', auth_code: 'message-code' },
    })
  );
}
