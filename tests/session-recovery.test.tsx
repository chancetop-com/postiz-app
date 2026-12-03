// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

let pendingReturnUrl: string | null = null;
let isSecured = true;

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ backendUrl: '', isGeneral: false, isSecured }),
}));

vi.mock('@gitroom/frontend/app/(app)/auth/return.url.component', () => ({
  useReturnUrl: () => ({
    getAndClear: () => {
      const value = pendingReturnUrl;
      pendingReturnUrl = null;
      return value;
    },
  }),
}));

vi.mock('@gitroom/react/helpers/delete.dialog', () => ({
  deleteDialog: vi.fn(async () => false),
}));

import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

type FetchFn = (url: string, options?: RequestInit) => Promise<Response>;

let request: FetchFn | undefined;
const Harness = () => {
  const fetch = useFetch();
  useEffect(() => {
    request = fetch as FetchFn;
  }, [fetch]);
  return null;
};

const renderShell = () =>
  render(
    <LayoutContext>
      <Harness />
    </LayoutContext>
  );

const stubLocation = (initial = 'http://localhost:4200/calendar') => {
  let currentHref = initial;
  const snapshots: Array<{
    action: 'reload' | 'href';
    href?: string;
    showorg: string | null;
    impersonate: string | null;
    cookie: string;
  }> = [];
  const reload = vi.fn(() => {
    snapshots.push({
      action: 'reload',
      showorg: window.sessionStorage.getItem('showorg'),
      impersonate: window.sessionStorage.getItem('impersonate'),
      cookie: document.cookie,
    });
  });
  const location = {
    get href() {
      return currentHref;
    },
    set href(val: string) {
      currentHref = val;
      snapshots.push({
        action: 'href',
        href: val,
        showorg: window.sessionStorage.getItem('showorg'),
        impersonate: window.sessionStorage.getItem('impersonate'),
        cookie: document.cookie,
      });
    },
    pathname: new URL(initial).pathname,
    reload,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (window as any).location;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).location = location;
  return { location, reload, snapshots };
};

beforeEach(() => {
  pendingReturnUrl = null;
  isSecured = true;
  request = undefined;
  window.sessionStorage.clear();
  window.localStorage.clear();
  document.cookie = 'showorg=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  document.cookie = 'impersonate=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('stale organisation recovery (Ticket 12)', () => {
  it('tab-only: clears stale showorg before reload, preserves auth/impersonate, does not resend rejected write, and enters valid org next', async () => {
    const { reload, snapshots } = stubLocation();
    window.sessionStorage.setItem('auth', 'jwt-merchant');
    window.sessionStorage.setItem('showorg', 'org-c');
    window.sessionStorage.setItem('impersonate', 'imp-valid');

    document.cookie = 'showorg=org-b; path=/';
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 403,
          headers: { reload: 'true', 'stale-selection': 'showorg' },
        })
      )
      .mockResolvedValueOnce(Response.json({ orgId: 'org-a', channels: [] }));
    vi.stubGlobal('fetch', fetchMock);
    renderShell();

    await request!('/posts', {
      method: 'POST',
      body: JSON.stringify({ content: 'write-to-stale-org' }),
    });

    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.cookie).toContain('showorg=org-b');
    expect(snapshots[0]).toMatchObject({
      action: 'reload',
      showorg: null,
      impersonate: 'imp-valid',
    });
    expect(window.sessionStorage.getItem('auth')).toBe('jwt-merchant');
    expect(window.sessionStorage.getItem('showorg')).toBeNull();
    expect(window.sessionStorage.getItem('impersonate')).toBe('imp-valid');
    // Rejected write was NOT resent.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await request!('/integrations/list');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const nextHeaders = new Headers(fetchMock.mock.calls[1][1]?.headers);
    expect(nextHeaders.get('auth')).toBe('jwt-merchant');
    expect(nextHeaders.has('showorg')).toBe(false);
  });

  it('cookie-only: expires stale showorg cookie before reload without wiping auth', async () => {
    const { reload, snapshots } = stubLocation();
    window.sessionStorage.setItem('auth', 'jwt-merchant');
    document.cookie = 'showorg=org-c; path=/';

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, {
            status: 403,
            headers: {
              reload: 'true',
              'stale-selection': 'showorg',
              'stale-selection-value': 'org-c',
            },
          })
      )
    );
    renderShell();

    await request!('/integrations/list');

    expect(reload).toHaveBeenCalledTimes(1);
    expect(snapshots[0].cookie).not.toContain('showorg=org-c');
    expect(document.cookie).not.toContain('showorg=org-c');
    expect(window.sessionStorage.getItem('auth')).toBe('jwt-merchant');
  });

  it('both tab and cookie: clears sessionStorage.showorg and expires showorg cookie before reload', async () => {
    const { reload, snapshots } = stubLocation();
    window.sessionStorage.setItem('auth', 'jwt-merchant');
    window.sessionStorage.setItem('showorg', 'org-c');
    document.cookie = 'showorg=org-c; path=/';

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, {
            status: 403,
            headers: { reload: 'true', 'stale-selection': 'showorg' },
          })
      )
    );
    renderShell();

    await request!('/integrations/list');

    expect(reload).toHaveBeenCalledTimes(1);
    expect(snapshots[0]).toMatchObject({
      action: 'reload',
      showorg: null,
    });
    expect(snapshots[0].cookie).not.toContain('showorg=org-c');
    expect(window.sessionStorage.getItem('auth')).toBe('jwt-merchant');
  });

  it('returnUrl branch: clears stale showorg and expires cookie before redirecting to returnUrl', async () => {
    const { location, reload, snapshots } = stubLocation();
    pendingReturnUrl = '/launches';
    window.sessionStorage.setItem('auth', 'jwt-merchant');
    window.sessionStorage.setItem('showorg', 'org-c');
    document.cookie = 'showorg=org-c; path=/';

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, {
            status: 403,
            headers: { reload: 'true', 'stale-selection': 'showorg' },
          })
      )
    );
    renderShell();

    await request!('/integrations/list');

    expect(reload).not.toHaveBeenCalled();
    expect(location.href).toBe('/launches');
    expect(snapshots[0]).toMatchObject({
      action: 'href',
      href: '/launches',
      showorg: null,
    });
    expect(snapshots[0].cookie).not.toContain('showorg=org-c');
  });

  it('ordinary 403 without reload header preserves showorg and does not reload', async () => {
    const { reload } = stubLocation();
    window.sessionStorage.setItem('auth', 'jwt-merchant');
    window.sessionStorage.setItem('showorg', 'org-b');
    document.cookie = 'showorg=org-b; path=/';

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Forbidden', { status: 403 }))
    );
    renderShell();

    const res = await request!('/posts', { method: 'POST' });

    expect(res.status).toBe(403);
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('showorg')).toBe('org-b');
    expect(document.cookie).toContain('showorg=org-b');
  });

  it('late stale response: preserves newer valid showorg if tab already switched before 403+reload arrived', async () => {
    const { reload } = stubLocation();
    window.sessionStorage.setItem('auth', 'jwt-merchant');
    window.sessionStorage.setItem('showorg', 'org-c');

    let resolveLate!: (res: Response) => void;
    let markStarted!: () => void;
    const started = new Promise<void>((res) => {
      markStarted = res;
    });
    const latePromise = new Promise<Response>((res) => {
      resolveLate = res;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        markStarted();
        return latePromise;
      })
    );
    renderShell();

    const inFlight = request!('/integrations/list');
    await started;
    // Tab switches to org-a while the old org-c request is still in flight.
    window.sessionStorage.setItem('showorg', 'org-a');

    resolveLate(
      new Response(null, {
        status: 403,
        headers: { reload: 'true', 'stale-selection': 'showorg' },
      })
    );
    await inFlight;

    expect(window.sessionStorage.getItem('showorg')).toBe('org-a');
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('stale impersonation recovery (Ticket 15)', () => {
  it('tab-only: clears stale impersonate, preserves auth and showorg, reloads, and next request returns to admin identity', async () => {
    const { reload, snapshots } = stubLocation();
    window.sessionStorage.setItem('auth', 'jwt-admin');
    window.sessionStorage.setItem('showorg', 'org-admin');
    window.sessionStorage.setItem('impersonate', 'imp-stale');

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 403,
          headers: { reload: 'true', 'stale-selection': 'impersonate' },
        })
      )
      .mockResolvedValueOnce(Response.json({ id: 'admin', orgId: 'org-admin' }));
    vi.stubGlobal('fetch', fetchMock);
    renderShell();

    await request!('/integrations/list');

    expect(reload).toHaveBeenCalledTimes(1);
    expect(snapshots[0]).toMatchObject({
      action: 'reload',
      impersonate: null,
      showorg: 'org-admin',
    });
    expect(window.sessionStorage.getItem('auth')).toBe('jwt-admin');
    expect(window.sessionStorage.getItem('showorg')).toBe('org-admin');
    expect(window.sessionStorage.getItem('impersonate')).toBeNull();

    await request!('/integrations/list');
    const nextHeaders = new Headers(fetchMock.mock.calls[1][1]?.headers);
    expect(nextHeaders.get('auth')).toBe('jwt-admin');
    expect(nextHeaders.get('showorg')).toBe('org-admin');
    expect(nextHeaders.has('impersonate')).toBe(false);
  });

  it('cookie-only and both: expires legacy impersonate cookie and clears tab impersonate before reload', async () => {
    for (const mode of ['cookie-only', 'both'] as const) {
      cleanup();
      window.sessionStorage.clear();
      const { reload, snapshots } = stubLocation();
      window.sessionStorage.setItem('auth', 'jwt-admin');
      window.sessionStorage.setItem('showorg', 'org-admin');
      if (mode === 'both') {
        window.sessionStorage.setItem('impersonate', 'imp-stale');
      }
      document.cookie = 'impersonate=imp-stale; path=/';

      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(null, {
              status: 403,
              headers: {
                reload: 'true',
                'stale-selection': 'impersonate',
                'stale-selection-value': 'imp-stale',
              },
            })
        )
      );
      renderShell();

      await request!('/integrations/list');

      expect(reload).toHaveBeenCalledTimes(1);
      expect(snapshots[0]).toMatchObject({
        action: 'reload',
        impersonate: null,
        showorg: 'org-admin',
      });
      expect(snapshots[0].cookie).not.toContain('impersonate=imp-stale');
      expect(document.cookie).not.toContain('impersonate=imp-stale');
    }
  });

  it('late stale response: preserves newer valid impersonate if tab already switched before 403+reload arrived', async () => {
    const { reload } = stubLocation();
    window.sessionStorage.setItem('auth', 'jwt-admin');
    window.sessionStorage.setItem('impersonate', 'imp-stale');

    let resolveLate!: (res: Response) => void;
    let markStarted!: () => void;
    const started = new Promise<void>((res) => {
      markStarted = res;
    });
    const latePromise = new Promise<Response>((res) => {
      resolveLate = res;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        markStarted();
        return latePromise;
      })
    );
    renderShell();

    const inFlight = request!('/integrations/list');
    await started;
    window.sessionStorage.setItem('impersonate', 'imp-valid');

    resolveLate(
      new Response(null, {
        status: 403,
        headers: { reload: 'true', 'stale-selection': 'impersonate' },
      })
    );
    await inFlight;

    expect(window.sessionStorage.getItem('impersonate')).toBe('imp-valid');
    expect(reload).not.toHaveBeenCalled();
  });
});
