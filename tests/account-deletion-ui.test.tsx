// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const uiState = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  cookiesValue: undefined as string | undefined,
  legacySession: false,
  deleteDialogResult: true,
  href: 'http://localhost:4200/delete-account/tok',
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'auth' && uiState.cookiesValue !== undefined
        ? { name: 'auth', value: uiState.cookiesValue }
        : undefined,
  }),
}));

vi.mock('@gitroom/react/helpers/mantine.wrapper', () => ({
  MantineWrapper: ({ children }: any) => <>{children}</>,
}));

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => uiState.fetchMock,
  FetchWrapperComponent: ({ children }: any) => <>{children}</>,
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string, vars?: Record<string, string>) => {
    let text = fallback || key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        if (k !== 'interpolation') {
          text = text.replace(`{{${k}}}`, v);
        }
      }
    }
    return text;
  },
}));

vi.mock('@gitroom/react/form/button', () => ({
  Button: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
}));

vi.mock('@gitroom/react/helpers/delete.dialog', () => ({
  deleteDialog: vi.fn(async () => uiState.deleteDialogResult),
}));

vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: vi.fn() }),
}));

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isSecured: false, backendUrl: 'http://backend.test' }),
}));

vi.mock('@gitroom/frontend/app/(app)/auth/return.url.component', () => ({
  useReturnUrl: () => ({ getAndClear: () => undefined }),
}));

vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useDecisionModal: () => ({ open: vi.fn() }),
}));

vi.mock('@gitroom/frontend/components/layout/loading', () => ({
  LoadingComponent: () => <div>loading...</div>,
}));

vi.mock('@gitroom/frontend/components/ui/icons', () => ({
  TrashIcon: () => null,
}));

const renderWithSWR = (node: React.ReactElement) =>
  render(<SWRConfig value={{ provider: () => new Map() }}>{node}</SWRConfig>);

import Page from '@gitroom/frontend/app/(app)/(preview)/delete-account/[token]/page';
import { DeleteAccountLink } from '@gitroom/frontend/components/settings/delete-account.link';
import DeleteAccountComponent from '@gitroom/frontend/components/settings/delete-account.component';
import LayoutContext from '@gitroom/frontend/components/layout/layout.context';

let locationHref = 'http://localhost:4200/';

beforeEach(() => {
  uiState.fetchMock.mockReset();
  uiState.cookiesValue = undefined;
  uiState.legacySession = false;
  uiState.deleteDialogResult = true;
  window.sessionStorage.clear();
  locationHref = 'http://localhost:4200/';
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      pathname: '/delete-account/tok',
      get href() {
        return locationHref;
      },
      set href(val: string) {
        locationHref = val;
      },
    },
  });
});

afterEach(() => {
  cleanup();
});

describe('delete-account/[token] page and DeleteAccountLink (S-F-3)', () => {
  it('passes hasLegacySession (not cookie logged) from page.tsx', async () => {
    uiState.cookiesValue = 'legacy-jwt';
    const element = (await Page({
      params: Promise.resolve({ token: 'tok-123' }),
    })) as React.ReactElement<any>;
    const child = element.props.children as React.ReactElement<any>;
    expect(child.props.token).toBe('tok-123');
    expect(child.props.hasLegacySession).toBe(true);
    expect(child.props.logged).toBeUndefined();

    uiState.cookiesValue = '';
    const emptyElement = (await Page({
      params: Promise.resolve({ token: 'tok-123' }),
    })) as React.ReactElement<any>;
    expect(emptyElement.props.children.props.hasLegacySession).toBe(false);
  });

  it('detects login from tab sessionStorage when hasLegacySession is false', async () => {
    uiState.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ deleted: false, valid: false }), { status: 200 })
    );
    window.sessionStorage.setItem('auth', 'tab-jwt');

    renderWithSWR(<DeleteAccountLink token="expired-tok" hasLegacySession={false} />);
    const dashboardBtn = await screen.findByRole('button', { name: 'Go to dashboard' });
    fireEvent.click(dashboardBtn);
    expect(locationHref).toBe('/');
  });

  it('shows Sign In when neither sessionStorage nor legacy cookie is present', async () => {
    uiState.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ deleted: false, valid: false }), { status: 200 })
    );

    renderWithSWR(<DeleteAccountLink token="expired-tok" hasLegacySession={false} />);
    const signInBtn = await screen.findByRole('button', { name: 'Sign In' });
    fireEvent.click(signInBtn);
    expect(locationHref).toBe('/auth/login');
  });

  it('calls clearSessionAuth() after deleting via link', async () => {
    window.sessionStorage.setItem('auth', 'tab-jwt');
    window.sessionStorage.setItem('showorg', 'org-1');
    window.sessionStorage.setItem('impersonate', 'uo-1');
    uiState.fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            deleted: false,
            valid: true,
            expires: '2026-12-24T10:20:00.000Z',
            email: 'alice@example.test',
            providerName: 'LOCAL',
            hasSubscription: false,
            hasAdditionalMembers: false,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response('', { status: 201 }));

    renderWithSWR(<DeleteAccountLink token="valid-tok" hasLegacySession={false} />);
    const btn = await screen.findByRole('button', { name: 'Delete Account' });
    fireEvent.click(btn);

    expect(await screen.findByText('Your account has been deleted.')).toBeTruthy();
    expect(window.sessionStorage.getItem('auth')).toBeNull();
    expect(window.sessionStorage.getItem('showorg')).toBeNull();
    expect(window.sessionStorage.getItem('impersonate')).toBeNull();
  });
});

describe('DeleteAccountComponent clears sessionStorage without writing expired auth cookie', () => {
  it('clears sessionStorage and redirects to /auth/login when no legacy session', async () => {
    window.sessionStorage.setItem('auth', 'tab-jwt');
    window.sessionStorage.setItem('showorg', 'org-1');
    window.sessionStorage.setItem('impersonate', 'uo-1');
    document.cookie = 'auth=still-present; path=/';
    uiState.fetchMock.mockImplementation(async (url: string) =>
      url === '/user/delete-account-info'
        ? new Response(JSON.stringify({ hasSubscription: false, hasAdditionalMembers: false }), { status: 200 })
        : new Response('', { status: 200 })
    );

    renderWithSWR(
      <LayoutContext hasLegacySession={false}>
        <DeleteAccountComponent />
      </LayoutContext>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
    await waitFor(() => {
      expect(locationHref).toBe('/auth/login');
    });
    expect(window.sessionStorage.getItem('auth')).toBeNull();
    expect(window.sessionStorage.getItem('showorg')).toBeNull();
    expect(window.sessionStorage.getItem('impersonate')).toBeNull();
    // Must not clear legacy auth cookie directly via document.cookie
    expect(document.cookie).toContain('auth=still-present');
  });

  it('redirects to /auth/logout when hasLegacySession is true', async () => {
    window.sessionStorage.setItem('auth', 'tab-jwt');
    uiState.fetchMock.mockImplementation(async (url: string) =>
      url === '/user/delete-account-info'
        ? new Response(JSON.stringify({ hasSubscription: false, hasAdditionalMembers: false }), { status: 200 })
        : new Response('', { status: 200 })
    );

    renderWithSWR(
      <LayoutContext hasLegacySession={true}>
        <DeleteAccountComponent />
      </LayoutContext>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
    await waitFor(() => {
      expect(locationHref).toBe('/auth/logout');
    });
    expect(window.sessionStorage.getItem('auth')).toBeNull();
  });
});
