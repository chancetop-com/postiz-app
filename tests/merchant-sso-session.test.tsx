// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
}));

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({
    backendUrl: '',
    isGeneral: false,
    ssoParentOrigins: '',
  }),
}));

import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import SsoLoginPage from '@gitroom/frontend/app/(app)/sso/page';

function renderShell(page?: React.ReactNode) {
  return renderHook(useFetch, {
    wrapper: ({ children }) => (
      <LayoutContext>
        {page}
        {children}
      </LayoutContext>
    ),
  }).result;
}

beforeEach(() => {
  replace.mockReset();
  push.mockReset();
  window.history.replaceState(null, '', '/sso?auth_code=url-code');
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('sessionStorage contract', () => {
  it('sends the stored session on every request', async () => {
    window.sessionStorage.setItem('auth', 'jwt-a');
    window.sessionStorage.setItem('showorg', 'org-a');
    window.sessionStorage.setItem('impersonate', 'imp-a');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    const request = renderShell();

    await request.current('/posts', { method: 'GET' });

    const [, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('auth')).toBe('jwt-a');
    expect(headers.get('showorg')).toBe('org-a');
    expect(headers.get('impersonate')).toBe('imp-a');
  });

  it('a manual organisation switch changes the organisation of the next request', async () => {
    window.sessionStorage.setItem('auth', 'jwt-a');
    window.sessionStorage.setItem('showorg', 'org-old');
    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce(
      new Response(null, { headers: { showorg: 'org-new' } })
    );
    fetchMock.mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    const request = renderShell();

    await request.current('/user/change-org', {
      method: 'POST',
      body: JSON.stringify({ id: 'org-new' }),
    });
    expect(window.sessionStorage.getItem('showorg')).toBe('org-new');

    await request.current('/posts');
    const [, init] = fetchMock.mock.calls[1];
    expect(new Headers(init?.headers).get('showorg')).toBe('org-new');
  });

  it('sends no identity headers when the tab has no session', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ register: false }));
    vi.stubGlobal('fetch', fetchMock);
    const request = renderShell();

    await request.current('/auth/can-register');

    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    for (const name of ['auth', 'showorg', 'impersonate']) {
      expect(headers.has(name)).toBe(false);
    }
  });
});

describe('SSO with an existing session', () => {
  const seed = () => {
    window.sessionStorage.setItem('auth', 'jwt-previous');
    window.sessionStorage.setItem('showorg', 'org-previous');
    window.sessionStorage.setItem('impersonate', 'imp-previous');
  };

  it.each([
    [
      'missing identity',
      () => Response.json({ login: true }, { headers: { showorg: 'org-b' } }),
    ],
    [
      'missing workspace',
      () => Response.json({ login: true }, { headers: { auth: 'jwt-b' } }),
    ],
    [
      'rejected login',
      () =>
        Response.json(
          { login: false },
          { headers: { auth: 'jwt-b', showorg: 'org-b' } }
        ),
    ],
    ['invalid code', () => new Response('invalid code', { status: 400 })],
  ] as const)('clears the previous identity on %s', async (_, response) => {
    seed();
    const exchange = vi.fn(async () => response());
    vi.stubGlobal('fetch', exchange);

    render(
      <LayoutContext>
        <SsoLoginPage />
      </LayoutContext>
    );

    await screen.findByRole('alert');
    expect(exchange).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('auth')).toBeNull();
    expect(window.sessionStorage.getItem('showorg')).toBeNull();
    expect(window.sessionStorage.getItem('impersonate')).toBeNull();
  });

  it('moves the tab from merchant A to merchant B on a successful exchange', async () => {
    seed();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => {
        expect(window.sessionStorage.getItem('auth')).toBeNull();
        return Response.json(
          { login: true },
          {
            headers: { auth: 'jwt-b', showorg: 'org-b' },
          }
        );
      })
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal('fetch', fetchMock);

    const request = renderShell(<SsoLoginPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/analytics'));
    expect(window.sessionStorage.getItem('auth')).toBe('jwt-b');
    expect(window.sessionStorage.getItem('showorg')).toBe('org-b');
    expect(window.localStorage.getItem('auth')).toBeNull();
    expect(window.localStorage.getItem('showorg')).toBeNull();
    await request.current('/posts');
    const headers = new Headers(fetchMock.mock.calls[1][1]?.headers);
    expect(headers.has('impersonate')).toBe(false);
    expect(headers.get('auth')).toBe('jwt-b');
    expect(headers.get('showorg')).toBe('org-b');
  });
});
