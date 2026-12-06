import { browserPlatforms } from '@gitroom/helpers/utils/browser-publishing';
import type { useT } from '@gitroom/react/translation/get.transation.service.client';

// A draft binding is keyed by provider + profileId, exactly like the server's
// unique key, so a draft can be compared to server truth without using binding
// ids: new bindings have no id until they are saved.

export interface BindingDraft {
  key: string;
  id?: string;
  provider: string;
  profileId: string;
  name: string;
  platforms: string[];
}

export interface BindingSource {
  id: string;
  provider: string;
  profileId: string;
  name: string;
  platforms: string[];
}

export interface RemovedBindingDraft {
  id: string;
  key: string;
  name: string;
  provider: string;
  platforms: string[];
}

export interface RemovedPlatformDraft {
  key: string;
  name: string;
  provider: string;
  platforms: string[];
}

export interface DraftDiff {
  // Draft bindings that differ from server truth (renamed, platform changed,
  // or brand new). This is the pending count the footer shows.
  changedKeys: string[];
  removedBindings: RemovedBindingDraft[];
  removedPlatforms: RemovedPlatformDraft[];
  // True when the merchant is not enabled and the draft adds or modifies a
  // binding; the save is refused server side, so the button must stay disabled.
  additionsWhileDisabled: boolean;
}

export const bindingKey = (provider: string, profileId: string) =>
  provider + ':' + profileId;

// Provider labels are copy, not identifiers: every place that shows a provider
// to an operator (binding card, picker, revocation summary) goes through this
// table, so a translated page never leaks "bitbrowser" / "adspower".
const providerLabels: Record<string, { key: string; fallback: string }> = {
  bitbrowser: {
    key: 'merchant_profiles_provider_bitbrowser',
    fallback: 'BitBrowser',
  },
  adspower: {
    key: 'merchant_profiles_provider_adspower',
    fallback: 'AdsPower',
  },
  'local-chrome': {
    key: 'merchant_profiles_provider_local_chrome',
    fallback: 'Local Chrome',
  },
};

// The translator the app hands out; the exact type comes from `useT`, so call
// sites can pass it straight through without a cast.
export type Translate = ReturnType<typeof useT>;

export const providerLabel = (provider: string, t: Translate) => {
  const label = providerLabels[provider];
  return label ? t(label.key, label.fallback) : provider;
};

export const platformLabel = (platform: string) =>
  browserPlatforms[platform as keyof typeof browserPlatforms] || platform;

// Data separators, not copy: they read the same in every locale, so they stay
// here beside the summary instead of in the translation files.
const fieldSeparator = ' · ';
const platformSeparator = '、';

export const draftFromBindings = (bindings: BindingSource[]): BindingDraft[] =>
  [...bindings]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((binding) => ({
      key: bindingKey(binding.provider, binding.profileId),
      id: binding.id,
      provider: binding.provider,
      profileId: binding.profileId,
      name: binding.name,
      platforms: [...binding.platforms].sort(),
    }));

export const addDraftBinding = (
  draft: BindingDraft[],
  binding: {
    provider: string;
    profileId: string;
    name: string;
    platforms: string[];
  }
): BindingDraft[] => {
  const key = bindingKey(binding.provider, binding.profileId);
  const existing = draft.find((row) => row.key === key);
  if (existing) {
    return draft.map((row) =>
      row.key === key
        ? {
            ...row,
            name: binding.name,
            platforms: [...binding.platforms].sort(),
          }
        : row
    );
  }
  return [
    ...draft,
    {
      key,
      provider: binding.provider,
      profileId: binding.profileId,
      name: binding.name,
      platforms: [...binding.platforms].sort(),
    },
  ];
};

export const renameDraftBinding = (
  draft: BindingDraft[],
  key: string,
  name: string
) => draft.map((row) => (row.key === key ? { ...row, name } : row));

export const toggleDraftPlatform = (
  draft: BindingDraft[],
  key: string,
  platform: string
) =>
  draft.map((row) => {
    if (row.key !== key) return row;
    const platforms = row.platforms.includes(platform)
      ? row.platforms.filter((value) => value !== platform)
      : [...row.platforms, platform].sort();
    return { ...row, platforms };
  });

// Marking a binding for removal means dropping it from the draft: the payload
// carries the complete desired set, so absence is the removal. Nothing touches
// the server until save.
export const removeDraftBinding = (draft: BindingDraft[], key: string) =>
  draft.filter((row) => row.key !== key);

export const diffDraft = (
  draft: BindingDraft[],
  baseline: BindingSource[],
  enabled: boolean
): DraftDiff => {
  const baselineByKey = new Map(
    baseline.map((binding) => [
      bindingKey(binding.provider, binding.profileId),
      binding,
    ])
  );
  const draftByKey = new Map(draft.map((row) => [row.key, row]));
  const changedKeys: string[] = [];
  const removedBindings: RemovedBindingDraft[] = [];
  const removedPlatforms: RemovedPlatformDraft[] = [];
  const additions: boolean[] = [];

  for (const [key, binding] of baselineByKey) {
    const next = draftByKey.get(key);
    if (!next) {
      changedKeys.push(key);
      removedBindings.push({
        id: binding.id,
        key,
        name: binding.name,
        provider: binding.provider,
        platforms: [...binding.platforms].sort(),
      });
      additions.push(false);
      continue;
    }
    const renamed = binding.name.trim() !== next.name.trim();
    const lost = binding.platforms.filter(
      (platform) => !next.platforms.includes(platform)
    );
    const gained = next.platforms.some(
      (platform) => !binding.platforms.includes(platform)
    );
    if (lost.length)
      removedPlatforms.push({
        key,
        name: binding.name,
        provider: binding.provider,
        platforms: lost.sort(),
      });
    const changed = renamed || gained || lost.length > 0;
    if (changed) changedKeys.push(key);
    additions.push(renamed || gained);
  }

  for (const row of draft) {
    if (baselineByKey.has(row.key)) continue;
    changedKeys.push(row.key);
    additions.push(true);
  }

  return {
    changedKeys,
    removedBindings,
    removedPlatforms,
    additionsWhileDisabled: !enabled && additions.some(Boolean),
  };
};

export interface BindingValidationError {
  name?: 'required';
  platforms?: 'required';
}

export const validateDraftBinding = (
  binding: BindingDraft
): BindingValidationError => ({
  ...(!binding.name.trim() ? { name: 'required' as const } : {}),
  ...(!binding.platforms.length ? { platforms: 'required' as const } : {}),
});

export const hasDraftValidationErrors = (draft: BindingDraft[]) =>
  draft.some((row) => {
    const errors = validateDraftBinding(row);
    return Boolean(errors.name || errors.platforms);
  });

export const revertDraftBinding = (
  draft: BindingDraft[],
  key: string,
  baseline: BindingSource[]
): BindingDraft[] => {
  const original = baseline.find(
    (binding) => bindingKey(binding.provider, binding.profileId) === key
  );
  if (!original) return draft;
  return draft.map((row) =>
    row.key === key
      ? {
          ...row,
          name: original.name,
          platforms: [...original.platforms].sort(),
        }
      : row
  );
};

// The exact body the bulk save endpoint accepts: the complete desired set of
// bindings plus the ids the operator confirmed removing.
export const savePayload = (
  draft: BindingDraft[],
  baseline: BindingSource[],
  expectedVersion?: string
) => {
  const draftKeys = new Set(draft.map((row) => row.key));
  return {
    bindings: draft.map((row) => ({
      provider: row.provider,
      profileId: row.profileId,
      name: row.name.trim(),
      platforms: [...row.platforms],
    })),
    removedBindingIds: baseline
      .filter(
        (binding) =>
          !draftKeys.has(bindingKey(binding.provider, binding.profileId))
      )
      .map((binding) => binding.id),
    ...(expectedVersion !== undefined ? { expectedVersion } : {}),
  };
};

// Human-readable lines for the revocation confirmation (ticket05). Window names
// render verbatim; provider labels and platform names are localized, so a
// Chinese operator never reads an internal provider token (the provider helper
// below is shared with the binding card and the picker).
export const removalSummary = (diff: DraftDiff, t: Translate) => {
  const line = (entry: {
    name: string;
    provider: string;
    platforms: string[];
  }) =>
    entry.name +
    fieldSeparator +
    providerLabel(entry.provider, t) +
    fieldSeparator +
    entry.platforms.map(platformLabel).join(platformSeparator);
  return [
    ...diff.removedPlatforms.map(line),
    ...diff.removedBindings.map(line),
  ];
};
