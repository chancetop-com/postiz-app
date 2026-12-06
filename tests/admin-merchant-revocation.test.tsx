// @vitest-environment jsdom
import React, { useEffect } from 'react';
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
import zhTranslations from '@gitroom/react/translation/locales/zh/translation.json';
import { AdminMerchantProfilesComponent } from '@gitroom/frontend/components/admin/admin-merchant-profiles.component';
import {
  ModalManagerInner,
  useModals,
} from '@gitroom/frontend/components/layout/new-modal';

let dict: Record<string, string> = enTranslations as Record<string, string>;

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

type Channel = {
  id: string;
  name: string;
  providerIdentifier: string;
  disabled: boolean;
};

type Binding = {
  id: string;
  provider: string;
  profileId: string;
  name: string;
  active: boolean;
  platforms: string[];
  channels: Channel[];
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

const versionOf = (bindings: Binding[]) =>
  'v-' +
  bindings
    .map(
      (row) =>
        `${row.id}:${row.name}:${[...row.platforms].sort().join(',')}`
    )
    .sort()
    .join('|');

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
  channels: platforms.map((platform) => ({
    id: 'channel-' + id + '-' + platform,
    name: name + ' · ' + platform,
    providerIdentifier: 'browser-' + platform,
    disabled: false,
  })),
});

const world: Record<string, Detail> = {};

const resetWorld = () => {
  const alphaBindings = [
    binding('binding-a1', 'bitbrowser', 'profile-alpha-1', 'Alpha store', [
      'tiktok',
      'instagram',
    ]),
  ];
  const betaBindings = [
    binding('binding-b1', 'adspower', 'profile-beta-1', 'Beta store', [
      'tiktok',
    ]),
  ];
  world['org-alpha'] = {
    organizationId: 'org-alpha',
    merchantId: 'merchant-alpha',
    name: 'Alpha Merchant',
    configured: true,
    enabled: true,
    version: versionOf(alphaBindings),
    bindings: alphaBindings,
  };
  world['org-beta'] = {
    organizationId: 'org-beta',
    merchantId: 'merchant-beta',
    name: 'Beta Merchant',
    configured: true,
    enabled: true,
    version: versionOf(betaBindings),
    bindings: betaBindings,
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

// Mirrors the server contract: the payload is the complete desired set, kept
// platforms reuse their channel rows, and removed binding ids lose the row.
const applySave = (organizationId: string, body: any) => {
  const detail = world[organizationId];
  const desiredKeys = new Set(
    body.bindings.map((next: any) => next.provider + ':' + next.profileId)
  );
  const removed = new Set(body.removedBindingIds || []);
  const unconfirmed = detail.bindings.some(
    (row) =>
      !desiredKeys.has(row.provider + ':' + row.profileId) &&
      !removed.has(row.id)
  );
  if (
    (body.expectedVersion !== undefined &&
      body.expectedVersion !== detail.version) ||
    unconfirmed
  ) {
    return { status: 409 as const, body: { message: 'Version conflict' } };
  }
  for (const next of body.bindings) {
    const existing = detail.bindings.find(
      (row) =>
        row.provider === next.provider && row.profileId === next.profileId
    );
    if (!existing) continue;
    const kept = existing.channels.filter((channel) =>
      next.platforms.includes(
        channel.providerIdentifier.replace('browser-', '')
      )
    );
    existing.name = next.name;
    existing.platforms = [...next.platforms];
    existing.channels = kept;
  }
  detail.bindings = detail.bindings.filter(
    (row) => !body.removedBindingIds.includes(row.id)
  );
  detail.version = versionOf(detail.bindings);
  return { status: 200 as const, body: detail };
};

let failSave = false;

const fetchMock = vi.fn(async (url: string, options: any = {}) => {
  const method = options.method || 'GET';
  calls.push({ url, method, body: options.body });
  if (url === '/admin/merchants') {
    return Response.json(catalog());
  }
  if (url.endsWith('/bindings') && method === 'PUT') {
    const organizationId = url.split('/')[3];
    if (failSave) {
      failSave = false;
      return new Response(JSON.stringify({ message: 'Save failed' }), {
        status: 500,
      });
    }
    const result = applySave(organizationId, JSON.parse(options.body));
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { 'content-type': 'application/json' },
    });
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

afterEach(() => {
  cleanup();
  calls.length = 0;
  failSave = false;
  dict = enTranslations as Record<string, string>;
  resetWorld();
  vi.clearAllMocks();
});

// The modal store is module-level, so a dialog left open by a previous test
// would stack here. Close leftovers when the page mounts.
const ResetModals = () => {
  const { closeAll } = useModals();
  useEffect(() => {
    closeAll();
  }, [closeAll]);
  return null;
};

const renderPage = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <AdminMerchantProfilesComponent />
      <ResetModals />
      <ModalManagerInner />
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

const card = (value: string) =>
  (screen.getByDisplayValue(value) as HTMLElement).closest(
    '[data-merchant-binding]'
  ) as HTMLElement;

const nameInput = (value: string) =>
  within(card(value)).getByRole('textbox') as HTMLInputElement;

const saveButton = () =>
  screen.getByRole('button', {
    name: /Save changes|Retry save/,
  }) as HTMLButtonElement;

const isSaveDisabled = () =>
  saveButton().disabled ||
  saveButton().getAttribute('aria-disabled') === 'true';

const putCalls = () =>
  calls.filter(
    (call) => call.method === 'PUT' && call.url.endsWith('/bindings')
  );

const dialog = () => screen.getByRole('dialog');

const confirmButton = () =>
  within(dialog()).getByRole('button', { name: 'Save and revoke' });

const cancelButton = () =>
  within(dialog()).getByRole('button', { name: 'Cancel' });

it('asks for confirmation before a platform removal and sends nothing first', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.click(within(card('Alpha store')).getByLabelText('Instagram'));
  ensureRemovalPending();

  fireEvent.click(saveButton());

  await waitFor(() => expect(dialog()).toBeTruthy());
  expect(screen.getByText('Save changes and revoke access?')).toBeTruthy();
  expect(
    within(dialog()).getByText(
      'Schedules that have not started uploading may be terminated.'
    )
  ).toBeTruthy();
  expect(confirmButton()).toBeTruthy();
  expect(cancelButton()).toBeTruthy();
  expect(putCalls()).toHaveLength(0);
});

it('opens a single confirmation even if save is clicked twice', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.click(within(card('Alpha store')).getByLabelText('Instagram'));
  ensureRemovalPending();

  fireEvent.click(saveButton());
  fireEvent.click(saveButton());
  await waitFor(() => expect(dialog()).toBeTruthy());
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(putCalls()).toHaveLength(0);

  fireEvent.click(confirmButton());
  await waitFor(() => expect(putCalls()).toHaveLength(1));
});

it('keeps the draft and the server authorization when the dialog is cancelled', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.click(within(card('Alpha store')).getByLabelText('Instagram'));
  ensureRemovalPending();

  fireEvent.click(saveButton());
  await waitFor(() => expect(dialog()).toBeTruthy());
  fireEvent.click(cancelButton());

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(putCalls()).toHaveLength(0);
  // The pending edit survives, so the operator can continue editing.
  expect(
    within(card('Alpha store')).getByLabelText('Instagram')
  ).toHaveProperty('checked', false);
  expect(isSaveDisabled()).toBe(false);
  expect(screen.getByText('1 pending profile changes')).toBeTruthy();
  // Server truth was never touched.
  const detailReads = calls.filter(
    (call) => call.method === 'GET' && call.url === '/admin/merchants/org-alpha'
  );
  expect(detailReads.length).toBeGreaterThan(0);
  expect(world['org-alpha'].bindings[0].platforms.sort()).toEqual([
    'instagram',
    'tiktok',
  ]);
});

it('saves exactly once with the confirmed removal payload', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.click(within(card('Alpha store')).getByLabelText('Instagram'));
  ensureRemovalPending();

  const expectedVersion = world['org-alpha'].version;
  fireEvent.click(saveButton());
  await waitFor(() => expect(dialog()).toBeTruthy());
  fireEvent.click(confirmButton());

  await waitFor(() => expect(putCalls()).toHaveLength(1));
  expect(putCalls()[0].url).toBe('/admin/merchants/org-alpha/bindings');
  expect(JSON.parse(putCalls()[0].body)).toEqual({
    bindings: [
      {
        provider: 'bitbrowser',
        profileId: 'profile-alpha-1',
        name: 'Alpha store',
        platforms: ['tiktok'],
      },
    ],
    removedBindingIds: [],
    expectedVersion,
  });
  // One save means one dialog invocation, not one per platform.
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('lists window names, provider and platforms without any identifier', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.click(screen.getByRole('button', { name: 'Unbind' }));
  await waitFor(() =>
    expect(screen.queryByDisplayValue('Alpha store')).toBeNull()
  );

  fireEvent.click(saveButton());
  await waitFor(() => expect(dialog()).toBeTruthy());

  expect(
    within(dialog()).getByText('Alpha store · BitBrowser · Instagram、TikTok')
  ).toBeTruthy();
  expect(
    within(dialog()).getByText('Affected windows and platforms')
  ).toBeTruthy();
  expect(dialog().getAttribute('aria-label')).toBe('Revocation confirmation');

  const text = dialog().textContent || '';
  for (const identifier of [
    'org-alpha',
    'merchant-alpha',
    'profile-alpha-1',
    'binding-a1',
    'channel-binding-a1',
  ]) {
    expect(text).not.toContain(identifier);
  }
});

it('skips the dialog when nothing is removed', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.change(nameInput('Alpha store'), {
    target: { value: 'Alpha flagship' },
  });
  expect(isSaveDisabled()).toBe(false);

  fireEvent.click(saveButton());

  await waitFor(() => expect(putCalls()).toHaveLength(1));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(JSON.parse(putCalls()[0].body)).toMatchObject({
    removedBindingIds: [],
  });
});

it('keeps the draft and offers a retry when the confirmed save fails', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.click(within(card('Alpha store')).getByLabelText('Instagram'));
  ensureRemovalPending();
  const detailReads = () =>
    calls.filter(
      (call) =>
        call.method === 'GET' && call.url === '/admin/merchants/org-alpha'
    ).length;
  const readsBeforeSave = detailReads();

  failSave = true;
  fireEvent.click(saveButton());
  await waitFor(() => expect(dialog()).toBeTruthy());
  fireEvent.click(confirmButton());

  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toContain(
    'Could not save the changes.'
  );
  expect(
    within(card('Alpha store')).getByLabelText('Instagram')
  ).toHaveProperty('checked', false);
  expect(screen.getByRole('button', { name: 'Retry save' })).toBeTruthy();
  await waitFor(() => expect(detailReads()).toBeGreaterThan(readsBeforeSave));
  // The failure produced one attempt only.
  expect(putCalls()).toHaveLength(1);

  // Retrying asks for confirmation again, because a removal is still pending.
  fireEvent.click(screen.getByRole('button', { name: 'Retry save' }));
  await waitFor(() => expect(dialog()).toBeTruthy());
  fireEvent.click(confirmButton());
  await waitFor(() => expect(putCalls()).toHaveLength(2));
});

it('shows localized provider labels on cards and in the revocation dialog without raw provider tokens', async () => {
  dict = zhTranslations as Record<string, string>;
  world['org-alpha'].bindings = [
    binding('binding-a1', 'bitbrowser', 'profile-alpha-1', 'Alpha store', [
      'tiktok',
    ]),
    binding('binding-a2', 'adspower', 'profile-alpha-2', 'Alpha ads', [
      'tiktok',
    ]),
  ];
  world['org-alpha'].version = versionOf(world['org-alpha'].bindings);

  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  const bitbrowserCard = card('Alpha store');
  const adspowerCard = card('Alpha ads');
  expect(within(bitbrowserCard).getByText('BitBrowser指纹浏览器')).toBeTruthy();
  expect(within(adspowerCard).getByText('AdsPower指纹浏览器')).toBeTruthy();
  expect(bitbrowserCard.textContent).not.toContain('bitbrowser');
  expect(adspowerCard.textContent).not.toContain('adspower');

  fireEvent.click(within(bitbrowserCard).getByRole('button', { name: '解绑' }));
  fireEvent.click(within(adspowerCard).getByRole('button', { name: '解绑' }));
  fireEvent.click(screen.getByRole('button', { name: /保存|重试保存/ }));
  await waitFor(() => expect(dialog()).toBeTruthy());
  const text = dialog().textContent || '';
  expect(text).toContain('BitBrowser指纹浏览器');
  expect(text).toContain('AdsPower指纹浏览器');
  expect(text).not.toContain('bitbrowser');
  expect(text).not.toContain('adspower');
});

function ensureRemovalPending() {
  expect(screen.getByText('1 pending profile changes')).toBeTruthy();
  expect(isSaveDisabled()).toBe(false);
}
