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

type Binding = {
  id: string;
  provider: string;
  profileId: string;
  name: string;
  active: boolean;
  platforms: string[];
  channels: {
    id: string;
    name: string;
    providerIdentifier: string;
    disabled: boolean;
  }[];
};

type Detail = {
  organizationId: string;
  merchantId: string;
  name: string;
  configured: boolean;
  enabled: boolean | null;
  version: string;
  bindings: Binding[];
};

type CandidateWindow = { provider: string; profileId: string; name: string };

const channel = (platform: string, name: string) => ({
  id: 'channel-' + name.replace(/\s+/g, '-') + '-' + platform,
  name: name + ' · ' + platform,
  providerIdentifier: 'browser-' + platform,
  disabled: false,
});

const binding = (
  id: string,
  provider: string,
  profileId: string,
  name: string,
  platforms: string[]
): Binding => ({
  id,
  provider,
  profileId,
  name,
  active: true,
  platforms,
  channels: platforms.map((platform) => channel(platform, name)),
});

const world: Record<string, Detail> = {};

const resetWorld = () => {
  world['org-alpha'] = {
    organizationId: 'org-alpha',
    merchantId: 'merchant-alpha',
    name: 'Alpha Merchant',
    configured: true,
    enabled: true,
    version: 'ver-picker-alpha',
    bindings: [
      binding('binding-a1', 'bitbrowser', 'profile-alpha-1', 'Alpha store', [
        'tiktok',
      ]),
    ],
  };
  world['org-beta'] = {
    organizationId: 'org-beta',
    merchantId: 'merchant-beta',
    name: 'Beta Merchant',
    configured: true,
    enabled: true,
    version: 'ver-picker-beta',
    bindings: [],
  };
};

const catalog = () => ({
  merchants: Object.values(world).map((detail) => ({
    organizationId: detail.organizationId,
    merchantId: detail.merchantId,
    name: detail.name,
    configured: detail.configured,
    enabled: detail.enabled,
    bindingCount: detail.bindings.length,
  })),
});

let candidateScenario: 'ok' | 'empty' | 'unavailable' = 'ok';
let candidates: CandidateWindow[] = [];

const resetCandidates = () => {
  candidateScenario = 'ok';
  candidates = [
    {
      provider: 'bitbrowser',
      profileId: 'profile-alpha-2',
      name: 'Brand window',
    },
    { provider: 'adspower', profileId: 'profile-alpha-3', name: 'Ads window' },
    // Already bound to Alpha, so it must render disabled.
    {
      provider: 'bitbrowser',
      profileId: 'profile-alpha-1',
      name: 'Alpha store',
    },
  ];
};

const fetchMock = vi.fn(async (url: string, options: any = {}) => {
  const method = options.method || 'GET';
  calls.push({ url, method, body: options.body });
  if (url === '/admin/merchants') {
    return Response.json(catalog());
  }
  if (url.endsWith('/candidates')) {
    if (candidateScenario === 'unavailable') {
      return new Response(JSON.stringify({ error: 'gateway_unavailable' }), {
        status: 503,
      });
    }
    return Response.json({
      windows: candidateScenario === 'empty' ? [] : candidates,
      unavailable: false,
    });
  }
  if (url.endsWith('/bindings') && method === 'PUT') {
    const organizationId = url.split('/')[3];
    const body = JSON.parse(options.body);
    const detail = world[organizationId];
    for (const next of body.bindings) {
      const existing = detail.bindings.find(
        (row) =>
          row.provider === next.provider && row.profileId === next.profileId
      );
      if (!existing) {
        detail.bindings.push(
          binding(
            'binding-new-' + next.profileId,
            next.provider,
            next.profileId,
            next.name,
            next.platforms
          )
        );
        continue;
      }
      existing.name = next.name;
      existing.platforms = [...next.platforms];
      existing.channels = next.platforms.map((platform: string) =>
        channel(platform, next.name)
      );
    }
    detail.bindings = detail.bindings.filter(
      (row) => !body.removedBindingIds.includes(row.id)
    );
    return Response.json(detail);
  }
  if (url.startsWith('/admin/merchants/')) {
    return Response.json(world[url.split('/').at(-1)!]);
  }
  throw new Error('Unexpected request: ' + method + ' ' + url);
});

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => (url: string, options: any) => fetchMock(url, options),
}));

resetWorld();
resetCandidates();

afterEach(() => {
  cleanup();
  calls.length = 0;
  resetWorld();
  resetCandidates();
  vi.clearAllMocks();
});

const renderPage = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <AdminMerchantProfilesComponent />
    </SWRConfig>
  );

const merchantRow = (name: string) => {
  const rail = document.querySelector('aside') as HTMLElement;
  return within(rail).getByText(name).closest('button') as HTMLButtonElement;
};

const openMerchant = async (name: string) => {
  await screen.findByText(name);
  fireEvent.click(merchantRow(name));
};

const openPicker = async () => {
  await screen.findByRole('button', { name: 'Add binding' });
  fireEvent.click(screen.getByRole('button', { name: 'Add binding' }));
  await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
  return screen.getByRole('dialog') as HTMLElement;
};

const windowRadio = (dialog: HTMLElement, name: string) =>
  within(dialog)
    .getByText(name)
    .closest('label')
    ?.querySelector('input') as HTMLInputElement;

const saveButton = () =>
  screen.getByRole('button', {
    name: /Save changes|Retry save/,
  }) as HTMLButtonElement;

const saveCalls = () =>
  calls.filter(
    (call) => call.method === 'PUT' && call.url.endsWith('/bindings')
  );

it('adds a picked window with two platforms to the draft without saving', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');
  const dialog = await openPicker();

  // Only the name and provider are visible, never the internal profile id.
  expect(within(dialog).queryByText(/profile-alpha-2/)).toBeNull();
  expect(within(dialog).getByText('Brand window')).toBeTruthy();
  expect(within(dialog).getAllByText('BitBrowser')).toHaveLength(2);

  fireEvent.click(windowRadio(dialog, 'Brand window'));
  const nameField = within(dialog).getByLabelText(
    'Display name'
  ) as HTMLInputElement;
  await waitFor(() => expect(nameField.value).toBe('Brand window'));
  fireEvent.change(nameField, { target: { value: 'Brand flagship' } });
  fireEvent.click(within(dialog).getByLabelText('TikTok'));
  fireEvent.click(within(dialog).getByLabelText('Instagram'));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add to draft' }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  // The new binding is staged in the draft, so it has no id yet and the page
  // offers to save it rather than having written anything.
  await screen.findByDisplayValue('Brand flagship');
  expect(screen.getByText('1 pending profile changes')).toBeTruthy();
  expect(saveCalls()).toHaveLength(0);
  expect(world['org-alpha'].bindings).toHaveLength(1);

  fireEvent.click(saveButton());
  await waitFor(() => expect(saveCalls()).toHaveLength(1));
  const payload = JSON.parse(saveCalls()[0].body);
  expect(
    payload.bindings.map((row: any) => [row.name, row.platforms.sort()])
  ).toEqual([
    ['Alpha store', ['tiktok']],
    ['Brand flagship', ['instagram', 'tiktok']],
  ]);
});

it('disables a window that is already bound to this merchant', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');
  const dialog = await openPicker();

  await waitFor(() =>
    expect(within(dialog).getByText('Already bound')).toBeTruthy()
  );
  expect(windowRadio(dialog, 'Alpha store').disabled).toBe(true);
  expect(windowRadio(dialog, 'Brand window').disabled).toBe(false);
});

it('tells an empty candidate list apart from an unavailable Gateway', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  candidateScenario = 'empty';
  let dialog = await openPicker();
  await waitFor(() =>
    expect(
      within(dialog).getByText(
        'No windows are available right now. Make sure a worker is online and reporting.'
      )
    ).toBeTruthy()
  );
  expect(
    within(dialog).queryByText('Could not read the window list. Try again.')
  ).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  candidateScenario = 'unavailable';
  dialog = await openPicker();
  await waitFor(() =>
    expect(
      within(dialog).getByText('Could not read the window list. Try again.')
    ).toBeTruthy()
  );
  expect(
    within(dialog).queryByText(
      'No windows are available right now. Make sure a worker is online and reporting.'
    )
  ).toBeNull();

  // Retry recovers once the Gateway answers again.
  candidateScenario = 'ok';
  fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
  await waitFor(() =>
    expect(within(dialog).getByText('Brand window')).toBeTruthy()
  );
});

it('keeps the draft empty when the picker is cancelled', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');
  const dialog = await openPicker();
  await within(dialog).findByText('Ads window');
  fireEvent.click(windowRadio(dialog, 'Ads window'));
  fireEvent.click(within(dialog).getByLabelText('TikTok'));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByText('1 pending profile changes')).toBeNull();
  expect(saveButton().disabled).toBe(true);
});
