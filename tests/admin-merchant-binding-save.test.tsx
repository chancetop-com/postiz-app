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
import { AdminMerchantProfilesComponent } from '@gitroom/frontend/components/admin/admin-merchant-profiles.component';
import {
  ModalManagerInner,
  useModals,
} from '@gitroom/frontend/components/layout/new-modal';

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
    ]),
  ];
  const betaBindings = [
    binding('binding-b1', 'bitbrowser', 'profile-beta-1', 'Beta store', [
      'instagram',
    ]),
  ];
  const gammaBindings = [
    binding('binding-g1', 'adspower', 'profile-gamma-1', 'Gamma store', [
      'tiktok',
      'xiaohongshu',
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
  world['org-gamma'] = {
    organizationId: 'org-gamma',
    merchantId: 'merchant-gamma',
    name: 'Gamma Merchant',
    configured: true,
    enabled: false,
    version: versionOf(gammaBindings),
    bindings: gammaBindings,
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
// platforms reuse their channel rows, removed binding ids lose the row, and
// stale versions or unconfirmed active removals reject with 409.
const applySave = (organizationId: string, body: any) => {
  const detail = world[organizationId];
  const desiredKeys = new Set(
    body.bindings.map((next: any) => next.provider + ':' + next.profileId)
  );
  const removed = new Set(body.removedBindingIds || []);
  const matchesCurrent =
    detail.bindings.length === body.bindings.length &&
    body.bindings.every((next: any) => {
      const existing = detail.bindings.find(
        (row) =>
          row.provider === next.provider && row.profileId === next.profileId
      );
      return (
        !!existing &&
        existing.name.trim() === next.name.trim() &&
        [...existing.platforms].sort().join(',') ===
          [...next.platforms].sort().join(',')
      );
    });
  const unconfirmed = detail.bindings.some(
    (row) =>
      !desiredKeys.has(row.provider + ':' + row.profileId) &&
      !removed.has(row.id)
  );
  if (
    !matchesCurrent &&
    ((body.expectedVersion !== undefined &&
      body.expectedVersion !== detail.version) ||
      unconfirmed)
  ) {
    return {
      status: 409 as const,
      body: { message: 'Merchant profile bindings changed' },
    };
  }
  for (const next of body.bindings) {
    const existing = detail.bindings.find(
      (row) =>
        row.provider === next.provider && row.profileId === next.profileId
    );
    if (!existing) {
      detail.bindings.push({
        id: 'binding-new-' + next.profileId,
        provider: next.provider,
        profileId: next.profileId,
        name: next.name,
        active: true,
        platforms: [...next.platforms],
        channels: next.platforms.map((platform: string) => ({
          id: 'channel-new-' + next.profileId + '-' + platform,
          name: next.name + ' · ' + platform,
          providerIdentifier: 'browser-' + platform,
          disabled: false,
        })),
      });
      continue;
    }
    const kept = existing.channels.filter((channel) =>
      next.platforms.includes(
        channel.providerIdentifier.replace('browser-', '')
      )
    );
    const created = next.platforms
      .filter(
        (platform: string) =>
          !kept.some(
            (channel) => channel.providerIdentifier === 'browser-' + platform
          )
      )
      .map((platform: string) => ({
        id: 'channel-new-' + existing.id + '-' + platform,
        name: next.name + ' · ' + platform,
        providerIdentifier: 'browser-' + platform,
        disabled: false,
      }));
    existing.name = next.name;
    existing.platforms = [...next.platforms];
    existing.channels = [...kept, ...created];
  }
  detail.bindings = detail.bindings.filter(
    (row) => !body.removedBindingIds.includes(row.id)
  );
  detail.version = versionOf(detail.bindings);
  return { status: 200 as const, body: detail };
};

let failSave = false;
let truthAfterFailure: Detail | null = null;
let holdPut: (() => void) | null = null;
let heldPutStarted: (() => void) | null = null;

const fetchMock = vi.fn(async (url: string, options: any = {}) => {
  const method = options.method || 'GET';
  calls.push({ url, method, body: options.body });
  if (url === '/admin/merchants') {
    return Response.json(catalog());
  }
  if (url.endsWith('/bindings') && method === 'PUT') {
    const organizationId = url.split('/')[3];
    if (holdPut) {
      const release = holdPut;
      await new Promise<void>((resolve) => {
        holdPut = () => {
          holdPut = null;
          release();
          resolve();
        };
        heldPutStarted?.();
      });
    }
    if (failSave) {
      failSave = false;
      if (truthAfterFailure) {
        truthAfterFailure.version = versionOf(truthAfterFailure.bindings);
        world[organizationId] = truthAfterFailure;
      }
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
  truthAfterFailure = null;
  holdPut = null;
  heldPutStarted = null;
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
  // The selected merchant's name is also the detail heading, so scope the row
  // lookup to the merchant rail.
  const rail = document.querySelector('aside') as HTMLElement;
  return within(rail).getByText(name).closest('button') as HTMLButtonElement;
};

const openMerchant = async (name: string) => {
  await screen.findByText(name);
  fireEvent.click(merchantRow(name));
};

// Rows carry no identifiers in the DOM; a row is found by the display name the
// operator sees in its rename field.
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

it('keeps an independent draft per merchant and restores it when switching back', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.change(nameInput('Alpha store'), {
    target: { value: 'Alpha flagship' },
  });
  expect(screen.getByText('1 pending profile changes')).toBeTruthy();

  fireEvent.click(merchantRow('Beta Merchant'));
  await screen.findByDisplayValue('Beta store');
  // Beta starts clean, so its draft is untouched by Alpha's edit.
  expect(isSaveDisabled()).toBe(true);
  expect(screen.queryByText('1 pending profile changes')).toBeNull();

  fireEvent.click(merchantRow('Alpha Merchant'));
  await waitFor(() =>
    expect(screen.getByDisplayValue('Alpha flagship')).toBeTruthy()
  );
  expect(screen.getByText('1 pending profile changes')).toBeTruthy();
});

it('disables save and hides pending copy while the draft matches server truth', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  expect(isSaveDisabled()).toBe(true);
  expect(screen.queryByText('1 pending profile changes')).toBeNull();
  expect(screen.queryByText('Pending save')).toBeNull();
});

it('marks the edited row and posts the complete desired set on save', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.change(nameInput('Alpha store'), {
    target: { value: 'Alpha flagship' },
  });
  fireEvent.click(within(card('Alpha flagship')).getByLabelText('Instagram'));

  expect(screen.getByText('1 pending profile changes')).toBeTruthy();
  expect(screen.getByText('Pending save')).toBeTruthy();
  expect(isSaveDisabled()).toBe(false);

  const initialVersion = world['org-alpha'].version;
  fireEvent.click(saveButton());

  await waitFor(() => expect(putCalls()).toHaveLength(1));
  expect(putCalls()[0].url).toBe('/admin/merchants/org-alpha/bindings');
  expect(JSON.parse(putCalls()[0].body)).toEqual({
    bindings: [
      {
        provider: 'bitbrowser',
        profileId: 'profile-alpha-1',
        name: 'Alpha flagship',
        platforms: ['instagram', 'tiktok'],
      },
    ],
    removedBindingIds: [],
    expectedVersion: initialVersion,
  });
});

it('replaces the draft with the server result and revalidates the merchant list', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.change(nameInput('Alpha store'), {
    target: { value: 'Alpha flagship' },
  });
  fireEvent.click(saveButton());

  await screen.findByText('Saved');
  await waitFor(() =>
    expect(screen.getByDisplayValue('Alpha flagship')).toBeTruthy()
  );
  expect(screen.queryByText('Pending save')).toBeNull();
  expect(isSaveDisabled()).toBe(true);
  expect(
    calls.filter(
      (call) => call.method === 'GET' && call.url === '/admin/merchants'
    ).length
  ).toBeGreaterThan(1);
});

it('discards every pending change for the selected merchant without calling the server', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.change(nameInput('Alpha store'), {
    target: { value: 'Alpha flagship' },
  });
  fireEvent.click(within(card('Alpha flagship')).getByLabelText('TikTok'));
  expect(screen.getByText('1 pending profile changes')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));

  await waitFor(() =>
    expect(screen.getByDisplayValue('Alpha store')).toBeTruthy()
  );
  expect(within(card('Alpha store')).getByLabelText('TikTok')).toHaveProperty(
    'checked',
    true
  );
  expect(isSaveDisabled()).toBe(true);
  expect(putCalls()).toHaveLength(0);
});

it('keeps the draft, reports the failure and refreshes truth before a retry', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  const detailReads = () =>
    calls.filter(
      (call) =>
        call.method === 'GET' && call.url === '/admin/merchants/org-alpha'
    ).length;
  const readsBeforeSave = detailReads();

  fireEvent.change(nameInput('Alpha store'), {
    target: { value: 'Alpha flagship' },
  });

  failSave = true;
  // Another session bound a second window while this save was in flight. A
  // retry must diff against that refreshed truth, so the payload has to name
  // the new binding as removed instead of leaving it active behind the draft.
  truthAfterFailure = {
    ...world['org-alpha'],
    bindings: [
      ...world['org-alpha'].bindings,
      binding('binding-a2', 'adspower', 'profile-alpha-2', 'Alpha second', [
        'rednote',
      ]),
    ],
  };

  fireEvent.click(saveButton());

  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toContain(
    'Could not save the changes.'
  );
  // The operator's work survives the failure.
  expect(screen.getByDisplayValue('Alpha flagship')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Retry save' })).toBeTruthy();
  // Server truth was re-read before the retry is allowed.
  await waitFor(() => expect(detailReads()).toBeGreaterThan(readsBeforeSave));

  const before = calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Retry save' }));
  await screen.findByRole('dialog');
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Save and revoke',
    })
  );
  await waitFor(() => expect(putCalls().length).toBeGreaterThan(1));

  const retry = calls.slice(before).find((call) => call.method === 'PUT')!;
  const payload = JSON.parse(retry.body);
  expect(payload.bindings).toEqual([
    {
      provider: 'bitbrowser',
      profileId: 'profile-alpha-1',
      name: 'Alpha flagship',
      platforms: ['tiktok'],
    },
  ]);
  // Computed from the refreshed truth, not from the stale baseline.
  expect(payload.removedBindingIds).toEqual(['binding-a2']);
});

it('blocks additions on a disabled merchant and still allows removal-only saves', async () => {
  renderPage();
  await openMerchant('Gamma Merchant');
  await screen.findByDisplayValue('Gamma store');

  fireEvent.change(nameInput('Gamma store'), {
    target: { value: 'Gamma flagship' },
  });
  expect(
    screen.getByText(
      'Enable browser publishing first, then save window changes.'
    )
  ).toBeTruthy();
  expect(isSaveDisabled()).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
  await waitFor(() =>
    expect(screen.getByDisplayValue('Gamma store')).toBeTruthy()
  );

  fireEvent.click(screen.getByRole('button', { name: 'Unbind' }));
  await waitFor(() =>
    expect(screen.queryByDisplayValue('Gamma store')).toBeNull()
  );
  expect(
    screen.queryByText(
      'Enable browser publishing first, then save window changes.'
    )
  ).toBeNull();
  expect(isSaveDisabled()).toBe(false);

  const gammaVersion = world['org-gamma'].version;
  fireEvent.click(saveButton());
  await screen.findByRole('dialog');
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Save and revoke',
    })
  );
  await waitFor(() => expect(putCalls()).toHaveLength(1));
  expect(JSON.parse(putCalls()[0].body)).toEqual({
    bindings: [],
    removedBindingIds: ['binding-g1'],
    expectedVersion: gammaVersion,
  });
});

it('keeps per-merchant SWR caches and editing locks isolated while saving in flight', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });
  let releasePut!: () => void;
  const released = new Promise<void>((resolve) => {
    releasePut = resolve;
  });
  heldPutStarted = notifyStarted;
  holdPut = releasePut;

  fireEvent.change(nameInput('Alpha store'), {
    target: { value: 'Alpha flagship' },
  });
  fireEvent.click(saveButton());
  await started;

  // Same merchant: inputs, platform checkboxes, unbind, and add are locked while saving.
  expect(nameInput('Alpha flagship').disabled).toBe(true);
  expect(
    (within(card('Alpha flagship')).getByLabelText('TikTok') as HTMLInputElement)
      .disabled
  ).toBe(true);
  expect(
    (
      within(card('Alpha flagship')).getByRole('button', {
        name: 'Unbind',
      }) as HTMLButtonElement
    ).disabled
  ).toBe(true);

  // Switching to Beta while Alpha's save is in flight keeps Beta unlocked and unaffected.
  fireEvent.click(merchantRow('Beta Merchant'));
  await screen.findByDisplayValue('Beta store');
  expect(nameInput('Beta store').disabled).toBe(false);

  // Release Alpha's response while Beta is still selected.
  holdPut?.();
  await released;
  await waitFor(() =>
    expect(world['org-alpha'].bindings[0].name).toBe('Alpha flagship')
  );

  // Beta stays selected and still displays Beta's bindings cleanly.
  const section = document.querySelector('section') as HTMLElement;
  expect(within(section).getByRole('heading', { level: 2 }).textContent).toBe(
    'Beta Merchant'
  );
  expect(screen.getByDisplayValue('Beta store')).toBeTruthy();
  expect(screen.queryByDisplayValue('Alpha flagship')).toBeNull();

  // Switching back to Alpha reflects Alpha's cached updated response.
  const readsBeforeSwitchBack = calls.filter(
    (call) => call.method === 'GET' && call.url === '/admin/merchants/org-alpha'
  ).length;
  fireEvent.click(merchantRow('Alpha Merchant'));
  await screen.findByDisplayValue('Alpha flagship');
  expect(
    calls.filter(
      (call) =>
        call.method === 'GET' && call.url === '/admin/merchants/org-alpha'
    ).length
  ).toBe(readsBeforeSwitchBack);
});

it('reloads server truth and clears stale draft on a 409 conflict without losing new bindings', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  fireEvent.change(nameInput('Alpha store'), {
    target: { value: 'Alpha stale edit' },
  });

  // Concurrent operator binds a second window before our save reaches the server.
  world['org-alpha'].bindings.push(
    binding('binding-a2', 'adspower', 'profile-alpha-2', 'Alpha concurrent', [
      'rednote',
    ])
  );
  world['org-alpha'].version = versionOf(world['org-alpha'].bindings);

  fireEvent.click(saveButton());
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toContain(
    'Another change was saved while you were editing'
  );
  // Stale draft is dropped so reloaded concurrent window is shown cleanly.
  await screen.findByDisplayValue('Alpha concurrent');
  expect(screen.getByDisplayValue('Alpha store')).toBeTruthy();
  expect(screen.queryByDisplayValue('Alpha stale edit')).toBeNull();
  expect(isSaveDisabled()).toBe(true);
});

it('shows inline validation errors on empty name or platforms, disables save, never opens revocation modal, and resets a single row', async () => {
  renderPage();
  await openMerchant('Alpha Merchant');
  await screen.findByDisplayValue('Alpha store');

  // Empty display name -> inline error, disabled save, single-row Reset restores it.
  const rowCard = card('Alpha store');
  fireEvent.change(nameInput('Alpha store'), { target: { value: '   ' } });
  expect(within(rowCard).getByText('Enter a display name.')).toBeTruthy();
  expect(isSaveDisabled()).toBe(true);
  fireEvent.click(within(rowCard).getByRole('button', { name: 'Reset' }));
  await waitFor(() =>
    expect(screen.getByDisplayValue('Alpha store')).toBeTruthy()
  );
  expect(screen.queryByText('Enter a display name.')).toBeNull();

  // Uncheck the last platform -> inline error, disabled save, no revocation dialog.
  fireEvent.click(within(card('Alpha store')).getByLabelText('TikTok'));
  expect(
    within(card('Alpha store')).getByText(
      'Select at least one platform, or click Unbind to remove the window.'
    )
  ).toBeTruthy();
  expect(isSaveDisabled()).toBe(true);
  fireEvent.click(saveButton());
  expect(screen.queryByRole('dialog')).toBeNull();

  fireEvent.click(
    within(card('Alpha store')).getByRole('button', { name: 'Reset' })
  );
  await waitFor(() =>
    expect(within(card('Alpha store')).getByLabelText('TikTok')).toHaveProperty(
      'checked',
      true
    )
  );
  expect(isSaveDisabled()).toBe(true);
});
