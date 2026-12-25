// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ extensionId: '', backendUrl: '' }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string, vars?: Record<string, any>) => {
    let text = fallback || key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        if (k !== 'interpolation') {
          text = text.replaceAll(`{{${k}}}`, String(v));
        }
      }
    }
    return text;
  },
}));
vi.mock('@gitroom/frontend/components/layout/redirect', () => ({
  Redirect: ({ url, delay }: { url: string; delay: number }) => (
    <div data-testid="redirect" data-delay={delay}>
      {url}
    </div>
  ),
}));
vi.mock('@gitroom/frontend/components/new-layout/logo', () => ({
  Logo: () => <div data-testid="custom-logo">Logo</div>,
}));

import { customFetch } from '@gitroom/helpers/utils/custom.fetch.func';
import {
  CHANNEL_SESSION_KEYS,
  buildChannelRelayUrl,
  openChannelOAuth,
} from '@gitroom/frontend/components/launches/channel.popup';
import { ContinueIntegration } from '@gitroom/frontend/components/launches/continue.integration';

beforeEach(() => {
  push.mockReset();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as any).close;
});

describe('S-28-6 frontend zero-cookie connect_browser_token propagation', () => {
  it('stores connect-browser-token header from auth-start routes, forwards it on social-connect, and keeps it on 428', async () => {
    const sentHeaders: Record<string, string>[] = [];
    const transport = vi.fn(async (url: string, init: RequestInit) => {
      sentHeaders.push((init.headers || {}) as Record<string, string>);
      if (url.endsWith('/integrations/social/x')) {
        return new Response(JSON.stringify({ url: 'https://x.test/oauth' }), {
          status: 200,
          headers: { 'connect-browser-token': 'tok-dash-1' },
        });
      }
      if (url.endsWith('/integrations/public/connect/abc')) {
        return new Response(JSON.stringify({ url: 'https://x.test/oauth2' }), {
          status: 201,
          headers: { 'connect-browser-token': 'tok-link-2' },
        });
      }
      if (url.endsWith('/integrations/social-connect/x') && sentHeaders.length === 3) {
        return new Response(JSON.stringify({ confirm: { platform: 'X', workspace: 'W' } }), {
          status: 428,
        });
      }
      return new Response(JSON.stringify({ id: 'ch-1' }), { status: 200 });
    });

    const f = customFetch({ baseUrl: 'https://api.example' });
    await f('/integrations/social/x', { method: 'GET' }, { transport });
    expect(window.sessionStorage.getItem('connect_browser_token')).toBe('tok-dash-1');

    await f('/integrations/public/connect/abc', { method: 'POST' }, { transport });
    expect(window.sessionStorage.getItem('connect_browser_token')).toBe('tok-link-2');

    await f('/integrations/social-connect/x', { method: 'POST', body: '{}' }, { transport });
    expect(sentHeaders[2]['connect-browser-token']).toBe('tok-link-2');
    // Retained on non-ok response (e.g. 428 / 400 retry)
    expect(window.sessionStorage.getItem('connect_browser_token')).toBe('tok-link-2');

    await f('/integrations/social-connect/x', { method: 'POST', body: '{}' }, { transport });
    expect(sentHeaders[3]['connect-browser-token']).toBe('tok-link-2');
    expect(window.sessionStorage.getItem('connect_browser_token')).toBeNull();
  });

  it('includes connect_browser_token in relay hash and same-origin popup sessionStorage', () => {
    expect(CHANNEL_SESSION_KEYS).toContain('connect_browser_token');

    const relayUrl = new URL(
      buildChannelRelayUrl('https://provider.example/auth', {
        auth: 'jwt-1',
        connect_browser_token: 'tok-relay-1',
      }),
      'https://app.example'
    );
    expect(new URLSearchParams(relayUrl.hash.slice(1)).get('connect_browser_token')).toBe(
      'tok-relay-1'
    );

    window.sessionStorage.setItem('connect_browser_token', 'tok-popup-1');
    const popupStorage = new Map<string, string>();
    const fakePopup = {
      sessionStorage: {
        setItem: (k: string, v: string) => popupStorage.set(k, v),
      },
      location: { href: '' },
    };
    vi.spyOn(window, 'open').mockReturnValue(fakePopup as any);
    expect(openChannelOAuth('https://provider.example/auth', true)).toBe('popup');
    expect(popupStorage.get('connect_browser_token')).toBe('tok-popup-1');
  });

  it('renders 428 confirmation in ConnectionScreen, prevents query spoof, and honors popup close', async () => {
    window.sessionStorage.setItem('auth', 'jwt-a');
    window.sessionStorage.setItem('channel_popup_mode', 'true');
    const postMessage = vi.fn();
    Object.defineProperty(window, 'opener', {
      value: { closed: false, postMessage },
      configurable: true,
    });
    const close = vi.fn();
    (window as any).close = close;

    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (!body.confirmed) {
          return new Response(
            JSON.stringify({
              confirm: { platform: 'X', workspace: 'Acme Merchant' },
            }),
            { status: 428 }
          );
        }
        return new Response(JSON.stringify({ id: 'ch-1' }), { status: 200 });
      })
    );

    const view = render(
      <ContinueIntegration
        provider="x"
        searchParams={{ denied: 'x-state-1', confirmed: true }}
      />
    );

    expect(
      await view.findByText('Connect your X to the Postiz workspace "Acme Merchant"?')
    ).toBeTruthy();
    // Spoofed query parameter confirmed=true must be overridden to false
    expect(bodies[0]).toMatchObject({ state: 'x-state-1', confirmed: false });
    expect(postMessage).not.toHaveBeenCalled();

    const confirmBtn = view.getByRole('button', {
      name: 'Yes, connect my account',
    });
    expect(confirmBtn.getAttribute('type')).toBe('button');
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(bodies[1]).toMatchObject({ state: 'x-state-1', confirmed: true });
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'CHANNEL_UPDATED', provider: 'x' },
      '*'
    );
    expect(push).not.toHaveBeenCalled();
  });

  it.each([
    [
      409,
      { msg: 'Missing read & write', returnURL: 'https://merchant.example/done?keep=1' },
      'https://merchant.example/done?keep=1&failed=x&msg=Missing%20read%20%26%20write',
    ],
    [
      400,
      { message: 'Sign-in cancelled', returnURL: 'https://merchant.example/done?keep=1' },
      'https://merchant.example/done?keep=1&failed=x&msg=Sign-in%20cancelled',
    ],
  ])(
    'redirects non-popup %i errors with returnURL to failed=<provider>&msg= after 3s',
    async (status, payload, expectedUrl) => {
      window.sessionStorage.clear();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify(payload), { status }))
      );

      const view = render(
        <ContinueIntegration provider="x" searchParams={{ code: '', state: 's1' }} />
      );

      const redirect = await view.findByTestId('redirect');
      expect(redirect.textContent).toBe(expectedUrl);
      expect(redirect.getAttribute('data-delay')).toBe('3000');
      expect(push).not.toHaveBeenCalled();
    }
  );
});
