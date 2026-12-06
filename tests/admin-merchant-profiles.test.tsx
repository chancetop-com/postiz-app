// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { SWRConfig } from 'swr';
import enTranslations from '@gitroom/react/translation/locales/en/translation.json';
import { AdminMerchantProfilesComponent } from '@gitroom/frontend/components/admin/admin-merchant-profiles.component';

const dict = enTranslations as Record<string, string>;

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string, options?: any) => {
    const value = dict[key] || fallback || key;
    if (!options) return value;
    return Object.keys(options).reduce(
      (text, name) => text.replace('{{' + name + '}}', String(options[name])),
      value
    );
  },
}));

const user = { isSuperAdmin: true };
vi.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => user,
}));

type Call = { url: string; method: string; body?: any };
const calls: Call[] = [];
let alphaEnabled = false;

const catalog = () => ({
  merchants: [
    {
      organizationId: 'org-alpha',
      merchantId: 'merchant-alpha',
      name: 'Alpha Merchant',
      configured: alphaEnabled,
      enabled: alphaEnabled ? true : null,
      bindingCount: 0,
    },
    {
      organizationId: 'org-beta',
      merchantId: 'merchant-beta',
      name: 'Beta Merchant',
      configured: true,
      enabled: true,
      bindingCount: 1,
    },
    {
      organizationId: 'org-gamma',
      merchantId: 'merchant-gamma',
      name: 'Gamma Merchant',
      configured: true,
      enabled: false,
      bindingCount: 0,
    },
  ],
});

const detail = (organizationId: string) => {
  if (organizationId === 'org-alpha') {
    return {
      organizationId,
      merchantId: 'merchant-alpha',
      name: 'Alpha Merchant',
      configured: alphaEnabled,
      enabled: alphaEnabled ? true : null,
      version: 'ver-alpha',
      bindings: [],
    };
  }
  if (organizationId === 'org-beta') {
    return {
      organizationId,
      merchantId: 'merchant-beta',
      name: 'Beta Merchant',
      configured: true,
      enabled: true,
      version: 'ver-secret-beta',
      bindings: [
        {
          id: 'binding-beta',
          provider: 'bitbrowser',
          profileId: 'profile-secret-1',
          name: 'Storefront',
          active: true,
          platforms: ['instagram', 'tiktok'],
          channels: [
            {
              id: 'channel-1',
              name: 'Storefront · TikTok',
              providerIdentifier: 'browser-tiktok',
              disabled: false,
            },
          ],
        },
      ],
    };
  }
  return {
    organizationId,
    merchantId: 'merchant-gamma',
    name: 'Gamma Merchant',
    configured: true,
    enabled: false,
    version: 'ver-gamma',
    bindings: [],
  };
};

const fetchMock = vi.fn(async (url: string, options: any = {}) => {
  const method = options.method || 'GET';
  calls.push({ url, method, body: options.body });
  if (url === '/admin/merchants') {
    return Response.json(catalog());
  }
  if (url.startsWith('/admin/merchants/')) {
    return Response.json(detail(url.split('/').at(-1)!));
  }
  if (url.startsWith('/admin/browser-publishing/') && method === 'PUT') {
    alphaEnabled = JSON.parse(options.body).enabled;
    return Response.json({ enabled: alphaEnabled });
  }
  throw new Error('Unexpected request: ' + method + ' ' + url);
});

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => (url: string, options: any) => fetchMock(url, options),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  alphaEnabled = false;
  vi.clearAllMocks();
});

const renderPage = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <AdminMerchantProfilesComponent />
    </SWRConfig>
  );

const row = (name: string) =>
  screen.getByText(name).closest('button') as HTMLButtonElement;

it('narrows the merchant list with the search box and restores it when cleared', async () => {
  const { container } = renderPage();
  await screen.findByText('Alpha Merchant');
  const picker = () =>
    Array.from(container.querySelectorAll('aside button[aria-pressed]')).map(
      (button) => (button.querySelector('.truncate')?.textContent || '').trim()
    );
  expect(picker()).toEqual([
    'Alpha Merchant',
    'Beta Merchant',
    'Gamma Merchant',
  ]);
  expect(screen.getByText('3 merchants')).toBeTruthy();

  const search = screen.getByLabelText('Filter merchants by name');
  fireEvent.change(search, { target: { value: 'bet' } });
  expect(picker()).toEqual(['Beta Merchant']);
  expect(screen.getByText('1 merchants')).toBeTruthy();

  fireEvent.change(search, { target: { value: 'nothing matches' } });
  expect(picker()).toEqual([]);
  expect(screen.getByText('No merchants match this search.')).toBeTruthy();

  fireEvent.change(search, { target: { value: '' } });
  expect(picker()).toEqual([
    'Alpha Merchant',
    'Beta Merchant',
    'Gamma Merchant',
  ]);
});

it('shows the selected merchant status and its bindings with name, provider and platforms', async () => {
  renderPage();
  await screen.findByText('Beta Merchant');
  fireEvent.click(row('Beta Merchant'));

  // Ticket03 turned the read-only row into the draft editor: the window name is
  // the rename field and the platforms are its labelled toggles.
  const card = (await screen.findByDisplayValue('Storefront')).closest(
    '[data-merchant-binding]'
  ) as HTMLElement;
  expect(screen.getByText('BitBrowser')).toBeTruthy();
  expect(
    (within(card).getByLabelText('Instagram') as HTMLInputElement).checked
  ).toBe(true);
  expect(
    (within(card).getByLabelText('TikTok') as HTMLInputElement).checked
  ).toBe(true);
  expect(screen.getByText('Enabled')).toBeTruthy();
  expect(screen.getByText('Disable browser publishing')).toBeTruthy();

  fireEvent.click(row('Gamma Merchant'));
  await waitFor(() => expect(screen.getByText('Disabled')).toBeTruthy());
  expect(screen.getByText('No bindings yet.')).toBeTruthy();
});

it('enables a merchant with its own button and flips the status after refetching', async () => {
  renderPage();
  await screen.findByText('Alpha Merchant');
  expect(screen.getByText('Not enabled yet')).toBeTruthy();
  expect(
    screen.getByText('No bindings yet. Enable browser publishing first.')
  ).toBeTruthy();

  fireEvent.click(screen.getByText('Enable browser publishing'));

  await waitFor(() => expect(screen.getByText('Enabled')).toBeTruthy());
  const put = calls.find(
    (call) =>
      call.method === 'PUT' &&
      call.url === '/admin/browser-publishing/org-alpha'
  );
  expect(put).toBeTruthy();
  expect(JSON.parse(put!.body)).toEqual({
    merchantId: 'merchant-alpha',
    enabled: true,
  });
  expect(screen.getByText('Disable browser publishing')).toBeTruthy();
  expect(screen.getByText('No bindings yet.')).toBeTruthy();
});

// The enable button comes first: "Add binding" is disabled with the
// enable-first hint until the merchant is enabled, and it never opens the
// picker while disabled.
it('keeps add binding disabled with the enable-first hint until enabled', async () => {
  renderPage();
  await screen.findByText('Gamma Merchant');
  fireEvent.click(row('Gamma Merchant'));
  await waitFor(() => expect(screen.getByText('Disabled')).toBeTruthy());

  const add = screen.getByRole('button', {
    name: 'Add binding',
  }) as HTMLButtonElement;
  expect(add.disabled).toBe(true);
  expect(add.getAttribute('title')).toBe('Enable browser publishing first');
  fireEvent.click(add);
  expect(screen.queryByRole('dialog')).toBeNull();

  // An enabled merchant still offers the picker.
  fireEvent.click(row('Beta Merchant'));
  await screen.findByDisplayValue('Storefront');
  expect(
    (
      screen.getByRole('button', {
        name: 'Add binding',
      }) as HTMLButtonElement
    ).disabled
  ).toBe(false);
});

it('never renders merchant or profile identifiers', async () => {
  const { container } = renderPage();
  await screen.findByText('Beta Merchant');
  fireEvent.click(row('Beta Merchant'));
  await screen.findByDisplayValue('Storefront');

  const text = container.textContent || '';
  for (const secret of [
    'merchant-alpha',
    'merchant-beta',
    'merchant-gamma',
    'profile-secret-1',
    'org-alpha',
    'org-beta',
    'ver-secret-beta',
    'binding-beta',
    'channel-1',
  ]) {
    expect(text).not.toContain(secret);
  }
  expect(text).not.toContain('window offline');
  expect(text).not.toContain('bindings synced');
});
