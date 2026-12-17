// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';

/**
 * Ticket 04: the three entry points a parent app may use.
 *
 * - `/auth/sso?token=...` is the legacy handoff. It must forward the token to
 *   the new page as `auth_code`, encoded.
 * - `/sso?auth_code=...` exchanges on mount.
 * - `/sso` also accepts an `SSO_TOKEN` message from a configured parent origin.
 *
 * The URL code is authoritative: a message arriving on the same page load must
 * not start a second exchange. The parent app is external and unchanged, so
 * these are the only shapes we accept.
 */

const replace = vi.fn();
const push = vi.fn();
const fetchMock = vi.fn();
let search = '';
let isGeneral = false;
let ssoParentOrigins = '';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
  useSearchParams: () => new URLSearchParams(search),
  redirect: (url: string): never => {
    throw new Error('NEXT_REDIRECT:' + url);
  },
}));

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => fetchMock,
}));

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isGeneral, ssoParentOrigins }),
}));

import SsoRedirectPage from '@gitroom/frontend/app/(app)/auth/sso/page';
import SsoLoginPage from '@gitroom/frontend/app/(app)/sso/page';

const exchangeBodies = () =>
  fetchMock.mock.calls
    .filter(([url]) => url === '/auth/sso')
    .map(([, init]) => JSON.parse(init.body).auth_code);

beforeEach(() => {
  replace.mockReset();
  push.mockReset();
  fetchMock.mockReset();
  search = '';
  isGeneral = false;
  ssoParentOrigins = '';
});

afterEach(() => {
  cleanup();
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
      ).rejects.toThrow(new Error('NEXT_REDIRECT:' + target));
    }
  );
});

describe('/sso URL code precedence', () => {
  it('exchanges the URL code once and ignores parent messages', async () => {
    search = 'auth_code=url-code';
    ssoParentOrigins = 'https://parent.example';
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 200 })
    );

    render(<SsoLoginPage />);

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://parent.example',
        data: { type: 'SSO_TOKEN', auth_code: 'message-code' },
      })
    );

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/analytics'));
    expect(exchangeBodies()).toEqual(['url-code']);
  });

  it('falls back to a parent message when the URL code is blank', async () => {
    search = 'auth_code=';
    ssoParentOrigins = 'https://parent.example';
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 200 })
    );

    render(<SsoLoginPage />);

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://parent.example',
        data: { type: 'SSO_TOKEN', auth_code: 'message-code' },
      })
    );

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/analytics'));
    expect(exchangeBodies()).toEqual(['message-code']);
  });

  it.each([
    ['another message type', { type: 'OTHER', auth_code: 'nope' }],
    ['a missing code', { type: 'SSO_TOKEN' }],
    ['a blank code', { type: 'SSO_TOKEN', auth_code: '' }],
    ['a bare string payload', 'SSO_TOKEN'],
  ])('ignores %s', async (_label, data) => {
    ssoParentOrigins = 'https://parent.example';
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 200 })
    );

    render(<SsoLoginPage />);

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://parent.example',
        data,
      })
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
