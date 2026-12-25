// @vitest-environment jsdom
import React, { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Register, RegisterAfter } from '@gitroom/frontend/components/auth/register';

const query = vi.hoisted(() => ({ value: '' }));
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(query.value),
  useRouter: () => ({ push }),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ facebookPixel: 'test-pixel' }),
}));
vi.mock('@gitroom/frontend/components/auth/providers/google.provider', () => ({
  GoogleProvider: () => null,
}));
vi.mock('@gitroom/frontend/components/auth/providers/github.provider', () => ({
  GithubProvider: () => null,
}));
vi.mock('@gitroom/frontend/components/auth/providers/oauth.provider', () => ({
  OauthProvider: () => null,
}));
vi.mock('@gitroom/frontend/components/auth/providers/apple.provider', () => ({
  AppleProvider: () => null,
}));
vi.mock(
  '@gitroom/frontend/components/auth/providers/farcaster.provider',
  () => ({ FarcasterProvider: () => null })
);
vi.mock('@gitroom/frontend/components/auth/providers/wallet.provider', () => ({
  default: () => null,
}));
vi.mock('@gitroom/frontend/components/layout/loading', () => ({
  LoadingComponent: () => <div>Loading</div>,
}));

beforeEach(() => {
  push.mockClear();
  window.sessionStorage.clear();
  query.value = 'provider=GITHUB&code=provider-code&state=login-nonce';
});

it.each([
  { activate: true, next: '/auth/activate', invite: 'signed-invite' },
  { activate: false, next: '/auth/login', invite: null },
])('uses the server signup event and follows $next', async ({ activate, next, invite }) => {
  const fbq = vi.fn();
  vi.stubGlobal('fbq', fbq);
  window.sessionStorage.setItem('org-invite', 'signed-invite');
  const api = vi.fn(async () => Response.json(
    { track: 'registration-id' },
    { headers: activate ? { activate: 'true' } : {} }
  ));
  vi.stubGlobal('fetch', api);
  render(<RegisterAfter token="" provider="LOCAL" />);
  for (const [field, value] of Object.entries({
    email: 'invited@example.test', password: 'sample-password', company: 'Test team',
  })) {
    fireEvent.change(document.querySelector(`input[name="${field}"]`)!, { target: { value } });
  }
  fireEvent.submit(document.querySelector('form')!);

  await waitFor(() => expect(push).toHaveBeenCalledWith(next));
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith('/auth/register', expect.objectContaining({
    headers: expect.objectContaining({ 'org-invite': 'signed-invite' }),
    body: expect.stringContaining('"trackSignup":true'),
  }));
  expect(fbq).toHaveBeenCalledWith('track', 'CompleteRegistration', undefined, { eventID: 'registration-id' });
  expect(window.sessionStorage.getItem('org-invite')).toBe(invite);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the OAuth login callback UI', () => {
  it.each(['', 'provider=GENERIC'])(
    'hides the registration form on direct visits (%s)',
    (params) => {
      query.value = params;
      render(<Register />);
      expect(screen.getByRole('alert').textContent).toContain(
        'Registration is disabled'
      );
      expect(document.querySelector('form')).toBeNull();
    }
  );

  it('explains when registration is disabled for a new OAuth user', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 403 }))
    );
    render(<Register />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Registration is disabled'
    );
    expect(document.querySelector('form')).toBeNull();
  });
  it('exchanges once in StrictMode with the proof from this tab', async () => {
    window.sessionStorage.setItem('oauth_state:GITHUB', 'signed-proof');
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ login: true }))
    );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <StrictMode>
        <Register />
      </StrictMode>
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit
    ];
    expect(url).toBe('/auth/oauth/GITHUB/exists');
    expect(init.headers).toEqual(
      expect.objectContaining({ 'oauth-state-token': 'signed-proof' })
    );
    expect(JSON.parse(init.body as string)).toEqual({
      code: 'provider-code',
      state: 'login-nonce',
    });
    await waitFor(() =>
      expect(window.sessionStorage.getItem('oauth_state:GITHUB')).toBeNull()
    );
  });

  it('sends the pending tab invitation with the OAuth exchange', async () => {
    window.sessionStorage.setItem('oauth_state:GITHUB', 'signed-proof');
    window.sessionStorage.setItem('org-invite', 'signed-invite');
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ login: true }))
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<Register />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit
    ];
    expect(url).toBe('/auth/oauth/GITHUB/exists');
    expect(init.headers).toEqual(
      expect.objectContaining({
        'oauth-state-token': 'signed-proof',
        'org-invite': 'signed-invite',
      })
    );
    await waitFor(() =>
      expect(window.sessionStorage.getItem('org-invite')).toBeNull()
    );
  });

  it('keeps the invite and hides the form if an older backend returns a registration token', async () => {
    window.sessionStorage.setItem('oauth_state:GITHUB', 'signed-proof');
    window.sessionStorage.setItem('org-invite', 'signed-invite');
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ token: 'provider-token' }))
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<Register />);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Registration is disabled'
    );
    expect(document.querySelector('form')).toBeNull();
    expect(window.sessionStorage.getItem('org-invite')).toBe('signed-invite');
  });

  it('offers sign-in again with the localized retry message when the state exchange is rejected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ message: 'Invalid state' }), {
            status: 400,
          })
      )
    );
    render(<Register />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      'We could not sign you in. The sign-in may have expired or continued in another browser. Please try again.'
    );
    expect(
      screen.getByRole('link', { name: 'Sign in again' }).getAttribute('href')
    ).toBe('/auth/login');
  });

  it('shows provider denial without attempting a code exchange', async () => {
    query.value = 'provider=GITHUB&state=login-nonce&error=access_denied';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<Register />);
    expect(screen.getByRole('alert').textContent).toContain(
      'cancelled or denied'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
