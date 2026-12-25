// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

/**
 * Ticket 07: the OAuth callback page.
 *
 * In a popup, completion means "tell the opener to refresh, then close". The
 * same message is sent for 200/201, 412 and 406, so it is a refresh request,
 * never proof that the channel was bound. Other failures stay on the page and
 * notify nobody. Ordinary windows navigate in place.
 */

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ extensionId: '', backendUrl: '' }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

vi.mock('@gitroom/frontend/components/layout/redirect', () => ({
  Redirect: ({ url, delay }: { url: string; delay: number }) => (
    <div data-testid="redirect" data-delay={delay}>
      {url}
    </div>
  ),
}));
import { ContinueIntegration } from '@gitroom/frontend/components/launches/continue.integration';
import ChannelCallbackPage from '@gitroom/frontend/app/(app)/integrations/social/[provider]/page';

const events: string[] = [];

const opener = (options: { closed?: boolean } = {}) => {
  const windowOpener = {
    closed: !!options.closed,
    postMessage: vi.fn(() => events.push('message')),
  };
  Object.defineProperty(window, 'opener', {
    value: windowOpener,
    configurable: true,
  });
  return windowOpener;
};

const lostOpener = () => {
  Object.defineProperty(window, 'opener', {
    value: null,
    configurable: true,
  });
};

const closeSpy = () => {
  (window as any).close = vi.fn(() => events.push('close'));
  return (window as any).close as ReturnType<typeof vi.fn>;
};

const respond = (status: number, body: unknown = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

const renderContinue = (provider = 'tiktok') =>
  render(
    <ContinueIntegration
      provider={provider}
      searchParams={{ code: 'code-1', state: 'state-1' }}
    />
  );

beforeEach(() => {
  events.length = 0;
  push.mockReset();
  replace.mockReset();
  window.sessionStorage.clear();
  window.sessionStorage.setItem('auth', 'jwt-a');
  opener();
  closeSpy();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as any).close;
});

describe('the callback inside the popup', () => {
  beforeEach(() => {
    window.sessionStorage.setItem('channel_popup_mode', 'true');
    window.sessionStorage.setItem('auth', 'jwt-a');
  });

  it('refreshes the opener and then closes, without navigating', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    vi.stubGlobal('fetch', respond(200, { id: 'integration-1' }));

    renderContinue('instagram-standalone');

    await waitFor(() => expect(close).toHaveBeenCalled());
    // the identifier travels in the message, not the display name
    expect(windowOpener.postMessage).toHaveBeenCalledWith(
      { type: 'CHANNEL_UPDATED', provider: 'instagram-standalone' },
      '*'
    );
    expect(events).toEqual(['message', 'close']);
    expect(push).not.toHaveBeenCalled();
  });

  it('still refreshes on 412 without claiming success', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    vi.stubGlobal('fetch', respond(412, {}));

    renderContinue();

    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(windowOpener.postMessage).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(events).toEqual(['message', 'close']);
  });
});

describe('the two-step callback keeps the link destination', () => {
  const api = (routes: {
    pages: any[];
    returnURL?: string;
    publicSelection?: boolean;
    authenticated?: number;
    public?: number;
  }) => {
    const calls: Array<{ url: string; body: any }> = [];
    const fetchMock = vi.fn(async (url: string, init: any = {}) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : undefined });
      if (url.includes('social-connect')) {
        return new Response(
          JSON.stringify({
            id: 'integration-1',
            inBetweenSteps: true,
            publicSelection: routes.publicSelection,
            pages: routes.pages,
            ...(routes.returnURL ? { returnURL: routes.returnURL } : {}),
          }),
          { status: 200 }
        );
      }
      if (url === '/integrations/provider/integration-1/connect') {
        return new Response(
          JSON.stringify(
            routes.authenticated === 404
              ? { message: 'Integration not found' }
              : { success: true }
          ),
          { status: routes.authenticated || 200 }
        );
      }
      if (url === '/integrations/public/provider/integration-1/connect') {
        return new Response(
          JSON.stringify(
            routes.public === 500
              ? { message: 'Page not found in your accounts' }
              : { success: true }
          ),
          { status: routes.public || 200 }
        );
      }
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return calls;
  };

  it('keeps the query string of a custom return address after a two-step save', async () => {
    window.sessionStorage.setItem('auth', 'jwt-b');
    window.sessionStorage.setItem('showorg', 'org-b');
    const returnURL = 'https://merchant.example/done?keep=1&lang=en';
    const calls = api({
      pages: [
        {
          id: 'page-2',
          name: 'Brand page',
          picture: { data: { url: 'https://cdn.test/page-2.png' } },
        },
      ],
      returnURL,
      authenticated: 404,
    });

    const { findByText, getByText } = renderContinue('facebook');

    fireEvent.click(await findByText('Brand page'));
    fireEvent.click(getByText('Save'));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        `${returnURL}&added=facebook&msg=Channel Added`
      )
    );
    expect(calls.map((call) => call.url)).toEqual([
      '/integrations/social-connect/facebook',
      '/integrations/provider/integration-1/connect',
      '/integrations/public/provider/integration-1/connect',
    ]);
  });

  it('uses the signed link state for a signed-in recipient', async () => {
    window.sessionStorage.setItem('auth', 'jwt-b');
    const calls = api({
      publicSelection: true,
      pages: [
        { id: 'page-2', name: 'Brand page', picture: { data: { url: '' } } },
      ],
    });
    const view = renderContinue('facebook');
    fireEvent.click(await view.findByText('Brand page'));
    fireEvent.click(view.getByText('Save'));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(calls.map(({ url }) => url)).toEqual([
      '/integrations/social-connect/facebook',
      '/integrations/public/provider/integration-1/connect',
    ]);
  });

  it('keeps the chooser open with page feedback on last-slot rejection and preserves Org B session on retry', async () => {
    window.sessionStorage.setItem('auth', 'jwt-b');
    window.sessionStorage.setItem('showorg', 'org-b');
    let saveAttempt = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('social-connect')) {
          return new Response(
            JSON.stringify({
              id: 'selection-1',
              inBetweenSteps: true,
              publicSelection: true,
              pages: [
                { id: 'page-1', name: 'Shop page', picture: { data: { url: '' } } },
                { id: 'page-2', name: 'Brand page', picture: { data: { url: '' } } },
              ],
            }),
            { status: 200 }
          );
        }
        saveAttempt++;
        if (saveAttempt === 1) {
          return new Response(
            JSON.stringify({ message: 'This workspace has reached its channel limit' }),
            { status: 400 }
          );
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      })
    );

    const view = renderContinue('facebook');
    fireEvent.click(await view.findByText('Brand page'));
    fireEvent.click(view.getByText('Save'));

    expect(
      (await view.findByRole('alert')).textContent
    ).toBe('This workspace has reached its channel limit');
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(view.getByText('Save'));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        '/launches?added=facebook&msg=Channel Added'
      )
    );
    expect(window.sessionStorage.getItem('auth')).toBe('jwt-b');
    expect(window.sessionStorage.getItem('showorg')).toBe('org-b');
  });

  it('redirects to returnURL with the rejection message and keeps Org B session intact', async () => {
    window.sessionStorage.setItem('auth', 'jwt-b');
    window.sessionStorage.setItem('showorg', 'org-b');
    const returnURL = 'https://merchant.example/done?keep=1';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('social-connect')) {
          return new Response(
            JSON.stringify({
              id: 'selection-1',
              inBetweenSteps: true,
              publicSelection: true,
              returnURL,
              pages: [
                { id: 'page-2', name: 'Brand page', picture: { data: { url: '' } } },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({ message: 'This workspace has reached its channel limit' }),
          { status: 400 }
        );
      })
    );

    const view = renderContinue('facebook');
    fireEvent.click(await view.findByText('Brand page'));
    fireEvent.click(view.getByText('Save'));

    const redirect = await view.findByTestId('redirect');
    expect(redirect.textContent).toBe(
      `${returnURL}&failed=facebook&msg=This%20workspace%20has%20reached%20its%20channel%20limit`
    );
    expect(redirect.getAttribute('data-delay')).toBe('3000');
    expect(push).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('auth')).toBe('jwt-b');
    expect(window.sessionStorage.getItem('showorg')).toBe('org-b');
  });
});

describe('the callback in an ordinary window', () => {
  it('forwards the TikTok Business auth_code from a tab session without an auth cookie', async () => {
    document.cookie = 'auth=;max-age=0;path=/';
    const request = vi.fn<typeof fetch>(async () => Response.json({ id: 'integration-1' }));
    vi.stubGlobal('fetch', request);
    render(
      await ChannelCallbackPage({
        params: Promise.resolve({ provider: 'tiktok-business' }),
        searchParams: Promise.resolve({ auth_code: 'code-1', state: 'state-1' }),
      })
    );
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(push.mock.calls[0][0]).toContain('/launches?added=tiktok-business');
    const [url, init] = request.mock.calls[0];
    expect(url).toContain('/integrations/social-connect/tiktok-business');
    expect(JSON.parse(String(init?.body))).toMatchObject({ code: 'code-1', state: 'state-1' });
  });

  it('keeps anonymous public callbacks inline even with a stale auth cookie', async () => {
    window.sessionStorage.removeItem('auth');
    document.cookie = 'auth=legacy-jwt;path=/';
    vi.stubGlobal('fetch', respond(200, { id: 'integration-1' }));
    const view = render(
      await ChannelCallbackPage({
        params: Promise.resolve({ provider: 'tiktok' }),
        searchParams: Promise.resolve({ code: 'code-1', state: 'state-1' }),
      })
    );
    expect(await view.findByText('Channel Updated')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    document.cookie = 'auth=;max-age=0;path=/';
  });

  it('navigates the current window after a successful connect', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    vi.stubGlobal('fetch', respond(200, { id: 'integration-1' }));

    renderContinue();

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        '/launches?added=tiktok&msg=Channel Updated'
      )
    );
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('navigates the current window on 412', async () => {
    vi.stubGlobal('fetch', respond(412, {}));

    renderContinue();

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith('/launches?precondition=true')
    );
  });

  it('shows an anonymous precondition refusal as an error', async () => {
    window.sessionStorage.removeItem('auth');
    vi.stubGlobal('fetch', respond(412, {}));
    const view = renderContinue();
    expect(await view.findByText('This channel could not be connected to the workspace.')).toBeTruthy();
    expect(view.queryByText('Channel Connected!')).toBeNull();
  });

  it('returns an authorization failure without letting its message alter the merchant query', async () => {
    const returnURL = 'https://merchant.example/done?keep=1';
    vi.stubGlobal(
      'fetch',
      respond(409, { returnURL, message: 'Missing read & write' })
    );
    const view = renderContinue();
    const redirect = await view.findByTestId('redirect');
    expect(redirect.textContent).toBe(
      returnURL + '&failed=tiktok&msg=Missing%20read%20%26%20write'
    );
    expect(redirect.getAttribute('data-delay')).toBe('3000');
    expect(push).not.toHaveBeenCalled();
  });

  it('honours a returnURL without leaving a popup behind', async () => {
    vi.stubGlobal('fetch', respond(412, { returnURL: '/oauth/done' }));

    renderContinue();

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith('/oauth/done?precondition=true')
    );
  });

  it('keeps the query string already on a custom return address', async () => {
    const returnURL = 'https://merchant.example/done?keep=1&lang=en';
    vi.stubGlobal('fetch', respond(200, { id: 'integration-1', returnURL }));

    renderContinue();

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        `${returnURL}&added=tiktok&msg=Channel Updated`
      )
    );
  });

  it('sends an anonymous recipient with a return address away from Postiz', async () => {
    window.sessionStorage.removeItem('auth');
    vi.stubGlobal(
      'fetch',
      respond(200, {
        id: 'integration-1',
        returnURL: 'https://merchant.example/done?keep=1',
      })
    );

    const view = renderContinue();

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        'https://merchant.example/done?keep=1&added=tiktok&msg=Channel Updated'
      )
    );
    expect(view.queryByText('Channel Updated')).toBeNull();
  });

  it('sends the stored merchant timezoneName offset in the connect payload on cold callback load', async () => {
    const fetchMock = respond(200, { id: 'integration-1' });
    vi.stubGlobal('fetch', fetchMock);
    window.localStorage.setItem('timezoneName', 'Asia/Tokyo');
    vi.resetModules();
    try {
      const { ContinueIntegration: ColdContinueIntegration } = await import(
        '@gitroom/frontend/components/launches/continue.integration'
      );
      render(
        <ColdContinueIntegration
          provider="linkedin"
          searchParams={{ code: 'code-1', state: 'state-1' }}
        />
      );

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const [, init] = fetchMock.mock.calls[0] as any;
      const body = JSON.parse(init.body);
      expect(body.timezone).toBe('540');
      expect(body.code).toBe('code-1');
      expect(body.state).toBe('state-1');
    } finally {
      window.localStorage.removeItem('timezoneName');
      vi.resetModules();
    }
  });
});
