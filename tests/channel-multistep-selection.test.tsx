// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

/**
 * Ticket 08: the intermediate single-select step.
 *
 * YouTube, Facebook Page and Instagram (Facebook Business) finish OAuth with a
 * list of accounts. The popup asks for exactly one of them and saves it
 * explicitly. Nothing is reported to the opener before that save succeeds, and
 * a failed save keeps the popup open with the platform error.
 */

const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ extensionId: '', backendUrl: '' }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));
vi.mock('@gitroom/frontend/components/layout/redirect', () => ({
  Redirect: ({ url }: { url: string }) => (
    <div data-testid="redirect">{url}</div>
  ),
}));

import IntegrationLayout from '@gitroom/frontend/app/(app)/integrations/social/layout';
import { ContinueIntegration } from '@gitroom/frontend/components/launches/continue.integration';

const events: string[] = [];

const opener = () => {
  const windowOpener = {
    closed: false,
    postMessage: vi.fn((message: unknown) => {
      events.push(`message:${JSON.stringify(message)}`);
    }),
  };
  Object.defineProperty(window, 'opener', {
    value: windowOpener,
    configurable: true,
  });
  return windowOpener;
};

const closeSpy = () => {
  (window as any).close = vi.fn(() => events.push('close'));
  return (window as any).close as ReturnType<typeof vi.fn>;
};

interface Call {
  url: string;
  body: any;
  headers: Record<string, string>;
}

const respond = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status });

const callback = (pages: any[]) =>
  respond(200, {
    id: 'integration-1',
    inBetweenSteps: true,
    pages,
  });

const youtubePages = [
  { id: 'channel-1', name: 'First channel' },
  { id: 'channel-2', name: 'Second channel' },
];

const facebookPages = [
  {
    id: 'page-1',
    name: 'Shop page',
    picture: { data: { url: 'https://cdn.test/page-1.png' } },
  },
  {
    id: 'page-2',
    name: 'Brand page',
    picture: { data: { url: 'https://cdn.test/page-2.png' } },
  },
];

const instagramPages = [
  {
    id: 'ig-1',
    pageId: 'page-1',
    name: 'Main account',
    picture: { data: { url: 'https://cdn.test/ig-1.png' } },
  },
  {
    id: 'ig-2',
    pageId: 'page-2',
    name: 'Second account',
    picture: { data: { url: 'https://cdn.test/ig-2.png' } },
  },
];

/**
 * Routes the real `fetch` used by `useFetch` by URL, and records every call so
 * a test can tell the candidate callback apart from the save request.
 */
const api = (routes: {
  callback: (url: string) => Response;
  save?: (url: string, init: any) => Response;
}) => {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, init: any = {}) => {
    calls.push({
      url,
      body: init.body ? JSON.parse(init.body) : undefined,
      headers: (init.headers || {}) as Record<string, string>,
    });
    if (url === '/user/self') return respond(200, { totalChannels: 2 });
    if (url === '/integrations/list') {
      return respond(200, { integrations: [{ id: 'login', refreshNeeded: false }] });
    }
    if (url.includes('social-connect')) {
      return routes.callback(url);
    }
    if (url.includes('/provider/') && routes.save) {
      return routes.save(url, init);
    }
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
};

const renderContinue = (
  provider: string,
  searchParams: Record<string, string> = { code: 'code-1', state: 'state-1' }
) =>
  render(<ContinueIntegration provider={provider} searchParams={searchParams} />);

const saveCalls = (calls: Call[]) =>
  calls.filter((call) => call.url.includes('/provider/'));

// The save body carries the callback params plus the single picked account.
const savedSelection = (body: any) => {
  const { code, state, timezone, ...selection } = body || {};
  return selection;
};

beforeEach(() => {
  events.length = 0;
  push.mockReset();
  window.sessionStorage.clear();
  window.sessionStorage.setItem('auth', 'jwt-popup');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as any).close;
});

describe('a failed save keeps the popup on the selection', () => {
  beforeEach(() => {
    window.sessionStorage.setItem('channel_popup_mode', 'true');
  });

  it('shows the platform error, reports nothing and stays open', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    api({
      callback: () => callback(youtubePages),
      save: () => respond(500, { message: 'Channel has no permission' }),
    });

    const { findByText, getByText, queryByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));
    fireEvent.click(getByText('Save'));

    expect(await findByText('Channel has no permission')).toBeTruthy();
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(push).not.toHaveBeenCalled();
    // the choice is still there, so the merchant can pick again and retry
    expect(queryByText('Second channel')).toBeTruthy();
  });

  it('treats a 412 on the save as the same non-binding failure', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    api({
      callback: () => callback(facebookPages),
      save: () => respond(412, { message: 'Precondition failed' }),
    });

    const { findByText, getByText } = renderContinue('facebook');

    fireEvent.click(await findByText('Brand page'));
    fireEvent.click(getByText('Save'));

    expect(await findByText('Precondition failed')).toBeTruthy();
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('recovers when the save request itself throws', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('social-connect')) {
          return callback(instagramPages);
        }
        throw new Error('network down');
      })
    );

    const { findByText, getByText } = renderContinue('instagram');

    fireEvent.click(await findByText('Second account'));
    fireEvent.click(getByText('Save'));

    expect(
      await findByText('Failed to save channel configuration')
    ).toBeTruthy();
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('clears the previous error when the save is retried', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    let attempt = 0;
    api({
      callback: () => callback(youtubePages),
      save: () =>
        ++attempt === 1
          ? respond(500, { message: 'Channel has no permission' })
          : respond(200, { success: true }),
    });

    const { findByText, getByText, queryByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));
    fireEvent.click(getByText('Save'));
    expect(await findByText('Channel has no permission')).toBeTruthy();

    fireEvent.click(getByText('Save'));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(queryByText('Channel has no permission')).toBeNull();
    expect(windowOpener.postMessage).toHaveBeenCalledTimes(1);
  });
});

describe('a successful save is the only thing that reports completion', () => {
  beforeEach(() => {
    window.sessionStorage.setItem('channel_popup_mode', 'true');
  });

  it('reports once with type and provider, then closes, then nothing else', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    const { calls } = api({
      callback: () => callback(youtubePages),
      save: () => respond(200, { success: true }),
    });

    const { findByText, getByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));
    fireEvent.click(getByText('Save'));

    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(windowOpener.postMessage).toHaveBeenCalledTimes(1);
    expect(windowOpener.postMessage).toHaveBeenCalledWith(
      { type: 'CHANNEL_UPDATED', provider: 'youtube' },
      '*'
    );
    expect(events).toEqual([
      'message:{"type":"CHANNEL_UPDATED","provider":"youtube"}',
      'close',
    ]);
    expect(push).not.toHaveBeenCalled();
    // the save carried the picked channel, not the first candidate
    const save = saveCalls(calls)[0];
    expect(savedSelection(save.body)).toEqual({ id: 'channel-2' });
  });

  it('sends nothing until Save, even after a candidate was picked', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    api({
      callback: () => callback(youtubePages),
      save: () => respond(200, { success: true }),
    });

    const { findByText, getByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));

    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(getByText('Save'));
    await waitFor(() => expect(close).toHaveBeenCalled());
  });

  it('submits one save even when Save is clicked twice', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    const { calls } = api({
      callback: () => callback(youtubePages),
      save: () => respond(200, { success: true }),
    });

    const { findByText, getByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));
    const save = getByText('Save').closest('button')!;
    fireEvent.click(save);
    fireEvent.click(save);

    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(saveCalls(calls)).toHaveLength(1);
    expect(windowOpener.postMessage).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      provider: 'youtube',
      pages: youtubePages,
      pick: 'Second channel',
      expected: { id: 'channel-2' },
    },
    {
      provider: 'facebook',
      pages: facebookPages,
      pick: 'Brand page',
      expected: { page: 'page-2' },
    },
    {
      provider: 'instagram',
      pages: instagramPages,
      pick: 'Second account',
      expected: { id: 'ig-2', pageId: 'page-2' },
    },
  ])(
    'saves exactly the picked account for $provider',
    async ({ provider, pages, pick, expected }) => {
      opener();
      closeSpy();
      const { calls } = api({
        callback: () => callback(pages),
        save: () => respond(200, { success: true }),
      });

      const { findByText, getByText } = renderContinue(provider);

      fireEvent.click(await findByText(pick));
      fireEvent.click(getByText('Save'));

      await waitFor(() => expect(saveCalls(calls)).toHaveLength(1));
      expect(savedSelection(saveCalls(calls)[0].body)).toEqual(expected);
      expect(saveCalls(calls)[0].url).toBe(
        '/integrations/provider/integration-1/connect'
      );
    }
  );
});

/**
 * A two-step link can be completed from a tab that is signed into another
 * organization (or anonymously). The chooser always belongs to the
 * organization stored under the OAuth state, so the save must reach it even
 * when the current tab first tries its own organization.
 */
describe('the two-step save keeps the link organization', () => {
  const routed = (routes: {
    callback: Response;
    authenticated?: (url: string) => Response;
    public?: (url: string) => Response;
  }) => {
    const calls: Call[] = [];
    const fetchMock = vi.fn(async (url: string, init: any = {}) => {
      calls.push({
        url,
        body: init.body ? JSON.parse(init.body) : undefined,
        headers: (init.headers || {}) as Record<string, string>,
      });
      if (url.includes('social-connect')) {
        return routes.callback;
      }
      if (url === '/integrations/provider/integration-1/connect') {
        if (!routes.authenticated) {
          throw new Error('authenticated save not expected');
        }
        return routes.authenticated(url);
      }
      if (url === '/integrations/public/provider/integration-1/connect') {
        if (!routes.public) {
          throw new Error('public save not expected');
        }
        return routes.public(url);
      }
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return { calls, fetchMock };
  };

  it('falls back to the public save by state when the tab organization does not own the channel', async () => {
    window.sessionStorage.setItem('auth', 'jwt-b');
    window.sessionStorage.setItem('showorg', 'org-b');
    const { calls } = routed({
      callback: callback(facebookPages),
      authenticated: () => respond(404, { message: 'Integration not found' }),
      public: () => respond(200, { success: true }),
    });

    const { findByText, getByText } = renderContinue('facebook');

    fireEvent.click(await findByText('Brand page'));
    fireEvent.click(getByText('Save'));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        '/launches?added=facebook&msg=Channel Added'
      )
    );
    expect(push).toHaveBeenCalledTimes(1);
    // the current-organization save is tried first, then the state-bound one
    expect(saveCalls(calls).map((call) => call.url)).toEqual([
      '/integrations/provider/integration-1/connect',
      '/integrations/public/provider/integration-1/connect',
    ]);
    // the fallback is not a second guess: it carries the state the platform
    // returned and the account the merchant picked
    expect(saveCalls(calls)[1].body).toMatchObject({
      state: 'state-1',
      page: 'page-2',
    });
  });

  it('keeps the chooser and retries only the state-bound save after a failed fallback', async () => {
    window.sessionStorage.setItem('auth', 'jwt-b');
    window.sessionStorage.setItem('showorg', 'org-b');
    let publicAttempts = 0;
    const { calls } = routed({
      callback: callback(youtubePages),
      authenticated: () => respond(404, { message: 'Integration not found' }),
      public: () =>
        ++publicAttempts === 1
          ? respond(500, { message: 'Page not found in your accounts' })
          : respond(200, { success: true }),
    });

    const { findByText, getByText, queryByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));
    fireEvent.click(getByText('Save'));

    expect(await findByText('Page not found in your accounts')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    // the picked channel is still there for another try
    expect(queryByText('Second channel')).toBeTruthy();

    fireEvent.click(getByText('Save'));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        '/launches?added=youtube&msg=Channel Added'
      )
    );
    expect(push).toHaveBeenCalledTimes(1);
    expect(
      saveCalls(calls).filter((call) =>
        call.url.startsWith('/integrations/public/provider/')
      )
    ).toHaveLength(2);
    expect(
      saveCalls(calls).every((call) => call.url.includes('/provider/'))
    ).toBe(true);
  });

  it('saves an anonymous recipient only through the public endpoint', async () => {
    window.sessionStorage.removeItem('auth');
    window.sessionStorage.removeItem('showorg');
    const { calls } = routed({
      callback: callback(instagramPages),
      public: () => respond(200, { success: true }),
    });

    const view = renderContinue('instagram');

    fireEvent.click(await view.findByText('Second account'));
    fireEvent.click(view.getByText('Save'));

    // anonymous without a return address stays on the page
    expect(await view.findByText('Channel Added')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(saveCalls(calls)).toHaveLength(1);
    expect(saveCalls(calls)[0].url).toBe(
      '/integrations/public/provider/integration-1/connect'
    );
    expect(savedSelection(saveCalls(calls)[0].body)).toEqual({
      id: 'ig-2',
      pageId: 'page-2',
    });
  });

  it('saves a recipient signed into the link organization through its own endpoint', async () => {
    window.sessionStorage.setItem('auth', 'jwt-a');
    window.sessionStorage.setItem('showorg', 'org-a');
    const { calls } = routed({
      callback: callback(youtubePages),
      authenticated: () => respond(200, { success: true }),
    });

    const { findByText, getByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));
    fireEvent.click(getByText('Save'));

    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(saveCalls(calls)).toHaveLength(1);
    expect(saveCalls(calls)[0].url).toBe(
      '/integrations/provider/integration-1/connect'
    );
    expect(saveCalls(calls)[0].headers).toMatchObject({
      auth: 'jwt-a',
      showorg: 'org-a',
    });
  });
});

describe('the chooser follows the candidate list', () => {
  beforeEach(() => {
    window.sessionStorage.setItem('channel_popup_mode', 'true');
  });

  it('shows the provider empty state for no candidates and reports nothing', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    const { calls } = api({ callback: () => callback([]) });

    const { findByText, queryByText } = renderContinue('youtube');

    expect(
      await findByText(
        "We couldn't find any YouTube channels connected to your account."
      )
    ).toBeTruthy();
    expect(queryByText('Save')).toBeNull();
    expect(saveCalls(calls)).toHaveLength(0);
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('still asks for an explicit save when only one candidate exists', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    const { calls } = api({
      callback: () => callback([{ id: 'channel-only', name: 'Only channel' }]),
      save: () => respond(200, { success: true }),
    });

    const { findByText, getByText } = renderContinue('youtube');

    expect(await findByText('Only channel')).toBeTruthy();
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(saveCalls(calls)).toHaveLength(0);

    fireEvent.click(await findByText('Only channel'));
    fireEvent.click(getByText('Save'));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(savedSelection(saveCalls(calls)[0].body)).toEqual({
      id: 'channel-only',
    });
  });

  it('closes without pretending to notify when the opener is gone', async () => {
    Object.defineProperty(window, 'opener', { value: null, configurable: true });
    const close = closeSpy();
    api({
      callback: () => callback(youtubePages),
      save: () => respond(200, { success: true }),
    });

    const { findByText, getByText, queryByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));
    fireEvent.click(getByText('Save'));

    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(events).toEqual(['close']);
    expect(queryByText('Failed to save channel configuration')).toBeNull();
  });

  it('keeps the popup session identity on the save request', async () => {    opener();
    closeSpy();
    window.sessionStorage.setItem('showorg', 'org-42');
    window.sessionStorage.setItem('impersonate', 'user-7');
    const { calls } = api({
      callback: () => callback(youtubePages),
      save: () => respond(200, { success: true }),
    });

    const { findByText, getByText } = renderContinue('youtube');

    fireEvent.click(await findByText('Second channel'));
    fireEvent.click(getByText('Save'));

    await waitFor(() => expect(saveCalls(calls)).toHaveLength(1));
    const save = saveCalls(calls)[0];
    expect(save.headers.auth).toBe('jwt-popup');
    expect(save.headers.showorg).toBe('org-42');
    expect(save.headers.impersonate).toBe('user-7');
  });
});

describe('the two-step provider in an ordinary window', () => {
  it('navigates the current window after the save instead of messaging a popup', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    api({
      callback: () => callback(facebookPages),
      save: () => respond(200, { success: true }),
    });

    const { findByText, getByText } = renderContinue('facebook');

    fireEvent.click(await findByText('Brand page'));
    fireEvent.click(getByText('Save'));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        '/launches?added=facebook&msg=Channel Added'
      )
    );
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });
});

describe('a provider-side cancel or callback failure in the popup', () => {
  beforeEach(() => {
    window.sessionStorage.setItem('channel_popup_mode', 'true');
  });

  it('shows the callback error, reports nothing and does not redirect or close', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    api({
      callback: () => respond(500, { message: 'invalid_grant' }),
    });

    const { findByText, queryByTestId } = renderContinue('youtube');

    expect(await findByText('invalid_grant')).toBeTruthy();
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    // a popup has no dashboard to return to and no binding to report
    expect(queryByTestId('redirect')).toBeNull();
  });

  it('treats a provider cancel as the same non-binding failure', async () => {
    const windowOpener = opener();
    const close = closeSpy();
    const { calls } = api({
      callback: () => respond(400, { message: 'access_denied' }),
    });

    const { findByText, queryByTestId } = renderContinue('facebook', {
      error: 'access_denied',
      state: 'state-1',
    });

    expect(await findByText('access_denied')).toBeTruthy();
    // the cancel came back to the callback, never to the chooser
    expect(calls.filter((call) => call.url.includes('social-connect'))).toHaveLength(1);
    expect(calls[0].body.error).toBe('access_denied');
    expect(windowOpener.postMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(queryByTestId('redirect')).toBeNull();
  });
});

describe('dashboard OAuth guidance and batch receipts', () => {
  it('submits the TikTok Business auth_code when the merchant reconnects', async () => {
    const { calls } = api({ callback: () => respond(200, { id: 'existing-channel' }) });
    renderContinue('tiktok-business', {
      state: 'business-state', auth_code: 'business-code', refresh: 'existing-account',
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith('/launches?added=tiktok-business&msg=Channel Updated'));
    expect(calls.find(call => call.url.endsWith('/social-connect/tiktok-business'))?.body).toMatchObject({
      code: 'business-code', state: 'business-state', refresh: 'existing-account',
    });
  });

  it('shows the YouTube zero-channel recovery guidance without announcing a connection', async () => {
    const help =
      'This Google account has no YouTube channel, please create one or connect the Google account that owns your channel';
    const { calls } = api({ callback: () => respond(409, { msg: help }) });
    const { findByText } = renderContinue('youtube');
    expect(await findByText(help)).toBeTruthy();
    expect(saveCalls(calls)).toEqual([]);
    expect(push).not.toHaveBeenCalled();
  });

  const saveFacebookBatch = async (
    pages: typeof facebookPages,
    save: () => Response,
    options: { publicSelection?: boolean } = {}
  ) => {
    const { calls } = api({
      callback: () =>
        respond(200, {
          id: 'login',
          inBetweenSteps: true,
          multiAdd: true,
          maxNew: pages.length,
          pages,
          ...options,
        }),
      save,
    });
    const view = render(
      await IntegrationLayout({
        children: (
          <ContinueIntegration
            provider="facebook"
            searchParams={{ code: 'code-1', state: 'state-1' }}
          />
        ),
      })
    );
    for (const { name } of pages) {
      fireEvent.click(await view.findByText(name));
    }
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    return { view, calls };
  };

  const partialSave = () =>
    respond(200, {
      success: false,
      saved: [{ index: 0, id: 'page-1', name: 'Shop page' }],
      failed: [{ index: 1, error: 'The workspace is full' }],
    });

  it('shows both page names and the failure reason before reporting partial completion', async () => {
    const { view, calls } = await saveFacebookBatch(facebookPages, partialSave);
    expect((await view.findByRole('status')).textContent).toBe(
      'Connected: Shop page. Could not connect: Brand page (The workspace is full).'
    );
    expect(view.container.querySelector('.text-amber-400')).toBeTruthy();
    expect(savedSelection(saveCalls(calls)[0].body)).toEqual({
      pages: [{ page: 'page-1' }, { page: 'page-2' }],
    });
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps the partial warning after Done on an anonymous link without a redirect', async () => {
    window.sessionStorage.clear();
    const { view } = await saveFacebookBatch(facebookPages, partialSave, {
      publicSelection: true,
    });
    const message = (await view.findByRole('status')).textContent!;
    fireEvent.click(view.getByRole('button', { name: 'Done' }));

    expect(view.queryByText('Channel Connected!')).toBeNull();
    expect(view.getByText(message)).toBeTruthy();
    expect(view.container.querySelector('.text-amber-400')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps the chooser open for retry when no page connects', async () => {
    window.sessionStorage.setItem('channel_popup_mode', 'true');
    opener();
    closeSpy();
    const { view } = await saveFacebookBatch([facebookPages[0]], () =>
      respond(200, {
        success: false,
        saved: [],
        failed: [{ index: 0, error: 'Permission denied' }],
      })
    );

    expect((await view.findByRole('alert')).textContent).toBe(
      'Could not connect: Shop page (Permission denied).'
    );
    expect(view.queryByRole('status')).toBeNull();
    expect(
      view.getByRole('button', { name: 'Save' }).hasAttribute('disabled')
    ).toBe(false);
    expect(events).toEqual([]);
    expect(push).not.toHaveBeenCalled();
  });

  it('reports a successful batch to the opener once and closes only after Done', async () => {
    window.sessionStorage.setItem('channel_popup_mode', 'true');
    const windowOpener = opener();
    const close = closeSpy();
    const { view } = await saveFacebookBatch([facebookPages[0]], () =>
      respond(200, {
        success: true,
        saved: [{ index: 0, id: 'page-1', name: 'Shop page' }],
        failed: [],
      })
    );

    expect((await view.findByRole('status')).textContent).toBe(
      'Connected: Shop page.'
    );
    expect(view.container.querySelector('.text-green-500')).toBeTruthy();
    expect(events).toEqual([]);

    fireEvent.click(view.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(windowOpener.postMessage).toHaveBeenCalledTimes(1);
    expect(windowOpener.postMessage).toHaveBeenCalledWith(
      { type: 'CHANNEL_UPDATED', provider: 'facebook' },
      '*'
    );
    expect(windowOpener.postMessage).toHaveBeenCalledBefore(close);
    expect(push).not.toHaveBeenCalled();
  });

  // jsdom doesn't lay out flex items. Measure the rendered route with Tailwind in Chromium.
  it.runIf(process.env.CHROME_PATH)(
    'centers the receipt without clipping unbroken page names or failure reasons',
    async () => {
      const { chromium } = await import('playwright');
      const { default: postcss } = await import('postcss');
      const { default: tailwindcss } = await import('tailwindcss');
      const name = '上海店 MyBusinessSingaporeInternationalShoppingMall';
      const error = 'PERMISSIONS_ERROR_INVALID_MANAGE_PAGES_SCOPE';
      const pages = [
        { ...facebookPages[0], name },
        { ...facebookPages[1], name: 'דף' },
      ];
      const save = vi
        .fn()
        .mockReturnValueOnce(
          respond(200, {
            saved: [],
            failed: [
              { index: 0, error },
              { index: 1, error },
            ],
          })
        )
        .mockReturnValueOnce(
          respond(200, {
            saved: [{ index: 0, id: 'page-1', name }],
            failed: [{ index: 1, error }],
          })
        );
      const { view } = await saveFacebookBatch(pages, save);
      await view.findByRole('alert');
      const chooser = view.container.innerHTML;
      fireEvent.click(view.getByRole('button', { name: 'Save' }));
      await view.findByRole('status');
      const screens = [
        { role: 'alert', html: chooser },
        { role: 'status', html: view.container.innerHTML },
      ] as const;
      const { css } = await postcss([
        tailwindcss({
          content: screens.map(({ html }) => ({
            raw: html,
            extension: 'html',
          })),
        }),
      ]).process('@tailwind base; @tailwind utilities;', { from: undefined });

      const browser = await chromium.launch({
        executablePath: process.env.CHROME_PATH,
      });
      try {
        const page = await browser.newPage();
        await page.route('**/*', (route) => route.abort());
        for (const { role, html } of screens) {
          await page.setContent('<!doctype html>' + html);
          await page.addStyleTag({ content: css });
          for (const width of [320, 375, 600]) {
            await page.setViewportSize({ width, height: 700 });
            await page.evaluate(
              (dir) => {
                document.documentElement.dir = dir;
              },
              width === 375 ? 'rtl' : 'ltr'
            );
            const textMetrics = await page
              .getByRole(role)
              .evaluate((element) => {
                const range = document.createRange();
                range.selectNodeContents(element);
                const { left, right } = range.getBoundingClientRect();
                const { direction, textAlign } = getComputedStyle(element);
                return { left, right, direction, textAlign };
              });
            expect(textMetrics.left, role).toBeGreaterThanOrEqual(0);
            expect(textMetrics.right, role).toBeLessThanOrEqual(width);
            expect(textMetrics.direction).toBe('ltr');
            if (role === 'alert') continue;

            expect(textMetrics.textAlign).toBe('center');
            const receiptBounds = await page
              .getByRole('group', { name: 'Results' })
              .boundingBox();
            const doneBounds = await page
              .getByRole('button', { name: 'Done' })
              .boundingBox();
            expect(receiptBounds!.x + receiptBounds!.width / 2).toBeCloseTo(
              width / 2,
              0
            );
            expect(doneBounds!.x + doneBounds!.width / 2).toBeCloseTo(
              width / 2,
              0
            );
            expect(receiptBounds!.y + receiptBounds!.height / 2).toBeCloseTo(
              350,
              0
            );
          }
        }
      } finally {
        await browser.close();
      }
    },
    15000
  );
});

describe('a Connect Link batch in the recipient’s picker', () => {
  it.each(['anonymous', 'signed into the other merchant'])(
    'uses the public save route and reports page results when %s',
    async session => {
      if (session === 'anonymous') window.sessionStorage.clear();
      else window.sessionStorage.setItem('showorg', 'other-merchant');
      const { calls } = api({
        callback: () => respond(200, {
          id: 'selection-from-issuer', inBetweenSteps: true, publicSelection: true,
          multiAdd: true, maxNew: 2, pages: facebookPages,
          returnURL: 'https://merchant.example/complete',
        }),
        save: () => respond(201, {
          success: false, saved: [{ index: 0, id: 'page-1', name: 'Shop page' }],
          failed: [{ index: 1, error: 'The workspace is full' }],
        }),
      });
      const view = renderContinue('facebook');
      fireEvent.click(await view.findByText('Shop page'));
      fireEvent.click(view.getByText('Brand page'));
      fireEvent.click(view.getByText('Save'));
      expect((await view.findByRole('status')).textContent).toMatch(/Shop page.*Brand page.*The workspace is full/);
      expect(saveCalls(calls).map(c => c.url)).toEqual([
        '/integrations/public/provider/selection-from-issuer/connect',
      ]);
      expect(savedSelection(saveCalls(calls)[0].body)).toEqual({
        pages: [{ page: 'page-1' }, { page: 'page-2' }],
      });
      expect(calls.some(c => c.url === '/user/self' || c.url === '/integrations/list')).toBe(false);
      fireEvent.click(view.getByText('Done'));
      expect(push.mock.calls[0][0]).toContain('https://merchant.example/complete?added=facebook');
      expect(window.sessionStorage.getItem('showorg')).toBe(
        session === 'anonymous' ? null : 'other-merchant'
      );
    }
  );
});
