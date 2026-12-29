// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { SWRConfig } from 'swr';
import { ContinueProvider } from '@gitroom/frontend/components/layout/continue.provider';
import { ModalManagerInner } from '@gitroom/frontend/components/layout/new-modal';

// Leave router.replace pending to model a slow navigation on immediate reopen.
const router = { replace: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ totalChannels: 3 }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: vi.fn() }),
}));

const pages = vi.fn();
const save = vi.fn();
const list = vi.fn();
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list') return Response.json(list());
    const body = JSON.parse(String(init?.body));
    if (url === '/integrations/function') return Response.json(pages(body.id));
    return Response.json(await save(url, body));
  },
}));

const page = {
  id: 'new-page',
  name: 'New Page',
  picture: { data: { url: '/page.png' } },
};

function Dashboard() {
  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 60_000 }}>
      <ModalManagerInner />
      <ContinueProvider />
    </SWRConfig>
  );
}

function openPicker() {
  list.mockReturnValue({ integrations: [{ id: 'login', internalId: 'user' }] });
  const { rerender } = render(<Dashboard />);
  // Next.js propagates native history updates to useSearchParams.
  const replace = window.history.replaceState.bind(window.history);
  vi.spyOn(window.history, 'replaceState').mockImplementation((...args) => {
    replace(...args);
    rerender(<Dashboard />);
  });
  // The red badge pushes this same route on every click.
  const resume = (id = 'login', provider = 'facebook') => {
    window.history.pushState(
      null,
      '',
      `/launches?view=week&added=${provider}&continue=${id}#today`
    );
    rerender(<Dashboard />);
  };
  resume();
  return resume;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  vi.resetAllMocks();
});

it.each(['close button', 'Escape', 'backdrop'])(
  'can resume the same Facebook login with fresh pages after dismissal via %s',
  async (method) => {
    pages.mockReturnValueOnce([]).mockReturnValue([page]);
    const resume = openPicker();
    await screen.findByText(/couldn't find any business/i);

    if (method === 'close button') fireEvent.click(screen.getByRole('button'));
    if (method === 'Escape')
      fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    if (method === 'backdrop')
      fireEvent.click(document.querySelector('.bg-popup')!);

    expect(screen.queryByText('Configure Channel')).toBeNull();
    expect(window.location.search + window.location.hash).toBe(
      '?view=week#today'
    );
    expect(save).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledTimes(1);

    resume();
    fireEvent.click(await screen.findByText('New Page'));
    expect(pages.mock.calls).toEqual([['login'], ['login']]);
    save.mockReturnValue({ saved: [page], failed: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(screen.queryByText('Configure Channel')).toBeNull()
    );
    expect(save).toHaveBeenCalledExactlyOnceWith(
      '/integrations/provider/login/connect',
      {
        pages: [{ page: 'new-page' }],
      }
    );
    expect(window.history.replaceState).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledTimes(2);
    expect(window.location.search + window.location.hash).toBe(
      '?view=week#today'
    );
  }
);

it('keeps a second login open when a dismissed picker finishes saving', async () => {
  pages
    .mockReturnValueOnce([page])
    .mockReturnValue([{ ...page, name: 'Other Page' }]);
  let finish!: () => void;
  save.mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve({ saved: [page], failed: [] });
    })
  );
  const resume = openPicker();
  fireEvent.click(await screen.findByText('New Page'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(screen.getByRole('button', { name: '' }));

  resume('other');
  await screen.findByText('Other Page');
  await act(async () => finish());
  expect(list).toHaveBeenCalledTimes(2);
  expect(window.location.search).toContain('continue=other');
  expect(screen.queryByText('New Page')).toBeNull();
  expect(screen.getByText('Other Page')).toBeTruthy();
});

it('replaces an open picker when the pending channel changes', async () => {
  pages
    .mockReturnValueOnce([page])
    .mockReturnValue([
      { id: 'company', name: 'Company Page', picture: '/logo.png' },
    ]);
  const resume = openPicker();
  await screen.findByText('New Page');
  resume('company-login', 'linkedin-page');
  await screen.findByText('Company Page');
  expect(screen.queryByText('New Page')).toBeNull();
  expect(screen.getAllByText('Configure Channel')).toHaveLength(1);
  expect(window.history.replaceState).not.toHaveBeenCalled();
});
