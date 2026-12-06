'use client';

import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import {
  addDraftBinding,
  BindingDraft,
  BindingValidationError,
  diffDraft,
  draftFromBindings,
  hasDraftValidationErrors,
  removeDraftBinding,
  removalSummary,
  providerLabel,
  renameDraftBinding,
  revertDraftBinding,
  savePayload,
  toggleDraftPlatform,
  validateDraftBinding,
} from './merchant-binding-draft';
import { AdminMerchantCandidatePicker } from './admin-merchant-candidate-picker.component';
import {
  DangerNotice,
  PlatformCheckboxes,
} from './admin-merchant-binding-ui.component';
import { useRevocationConfirmation } from './merchant-binding-revocation-modal';

export interface MerchantCatalogItem {
  organizationId: string;
  merchantId: string;
  name: string;
  configured: boolean;
  enabled: boolean | null;
  bindingCount: number;
}

export interface MerchantCatalogChannel {
  id: string;
  name: string;
  providerIdentifier: string;
  disabled: boolean;
}

export interface MerchantCatalogBinding {
  id: string;
  provider: string;
  profileId: string;
  name: string;
  active: boolean;
  platforms: string[];
  channels: MerchantCatalogChannel[];
}

export interface MerchantCatalogDetail {
  organizationId: string;
  merchantId: string;
  name: string;
  configured: boolean;
  enabled: boolean | null;
  version: string;
  bindings: MerchantCatalogBinding[];
}

export const merchantCatalogKey = '/admin/merchants';
export const merchantDetailKey = (organizationId: string) =>
  '/admin/merchants/' + organizationId;

export const useMerchantCatalog = () => {
  const fetch = useFetch();
  return useSWR<{ merchants: MerchantCatalogItem[] }>(
    merchantCatalogKey,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error('Failed to load merchants');
      return res.json();
    },
    { revalidateOnFocus: false, revalidateOnReconnect: false }
  );
};

export const useMerchantDetail = (organizationId?: string) => {
  const fetch = useFetch();
  return useSWR<MerchantCatalogDetail>(
    organizationId ? merchantDetailKey(organizationId) : null,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error('Failed to load merchant');
      return res.json();
    },
    { revalidateOnFocus: false, revalidateOnReconnect: false }
  );
};

type Status = 'enabled' | 'disabled' | 'none';

const statusOf = (merchant?: { enabled: boolean | null }): Status => {
  if (!merchant || merchant.enabled === null) return 'none';
  return merchant.enabled ? 'enabled' : 'disabled';
};

const STATUS_TONE: Record<Status, string> = {
  enabled: 'bg-[#edf8f1] text-[#256544] border-[#cce7d7]',
  disabled: 'bg-[#fcf4f5] text-[#8b3a4a] border-[#f0d7dc]',
  none: 'bg-newTableHeader text-newTableText border-newTableBorder',
};

const useStatusLabel = () => {
  const t = useT();
  return useCallback(
    (status: Status) =>
      ({
        enabled: t('merchant_profiles_enabled', 'Enabled'),
        disabled: t('merchant_profiles_disabled', 'Disabled'),
        none: t('merchant_profiles_not_enabled', 'Not enabled yet'),
      }[status]),
    [t]
  );
};

const StatusPill: FC<{ status: Status }> = ({ status }) => {
  const label = useStatusLabel();
  return (
    <span
      data-status={status}
      className={clsx(
        'inline-flex items-center gap-[6px] rounded-full border px-[10px] py-[2px] text-[12px]',
        STATUS_TONE[status]
      )}
    >
      <i
        aria-hidden="true"
        className={clsx('h-[7px] w-[7px] rounded-full', {
          'bg-[#287257]': status === 'enabled',
          'bg-[#99552f]': status === 'disabled',
          'bg-newTableText': status === 'none',
        })}
      />
      {label(status)}
    </span>
  );
};

const monogram = (name?: string) =>
  (name?.trim()?.charAt(0) || '?').toUpperCase();

const MerchantRow: FC<{
  merchant: MerchantCatalogItem;
  selected: boolean;
  onSelect: () => void;
}> = ({ merchant, selected, onSelect }) => {
  const label = useStatusLabel();
  const status = statusOf(merchant);
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={clsx(
        'flex w-full items-center gap-[10px] rounded-[9px] border px-[8px] py-[9px] text-start',
        selected
          ? 'border-[#e4d8fa] bg-boxFocused'
          : 'border-transparent hover:bg-boxHover'
      )}
    >
      <span
        aria-hidden="true"
        className="grid h-[32px] w-[32px] flex-none place-items-center rounded-[9px] bg-newTableHeader text-[14px] font-[700]"
      >
        {monogram(merchant.name)}
      </span>
      <span className="min-w-0 flex-1 truncate font-[630]">
        {merchant.name}
      </span>
      <span
        title={label(status)}
        aria-label={label(status)}
        className={clsx('h-[7px] w-[7px] flex-none rounded-full', {
          'bg-[#287257]': status === 'enabled',
          'bg-[#99552f]': status === 'disabled',
          'bg-newTableText': status === 'none',
        })}
      />
    </button>
  );
};

const LoadError: FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const t = useT();
  return (
    <div className="flex flex-col items-start gap-[10px] p-[20px]">
      <div>
        {t('merchant_profiles_load_error', 'Could not load merchants.')}
      </div>
      <Button onClick={onRetry}>{t('merchant_profiles_retry', 'Retry')}</Button>
    </div>
  );
};

const BindingEditor: FC<{
  draft: BindingDraft;
  changed: boolean;
  canReset: boolean;
  disabled: boolean;
  errors: BindingValidationError;
  platformsLabel: string;
  renameLabel: string;
  resetLabel: string;
  unbindLabel: string;
  pendingLabel: string;
  onRename: (name: string) => void;
  onTogglePlatform: (platform: string) => void;
  onReset: () => void;
  onRemove: () => void;
}> = ({
  draft,
  changed,
  canReset,
  disabled,
  errors,
  platformsLabel,
  renameLabel,
  resetLabel,
  unbindLabel,
  pendingLabel,
  onRename,
  onTogglePlatform,
  onReset,
  onRemove,
}) => {
  const t = useT();
  return (
    <div
      data-merchant-binding=""
      className="rounded-[9px] border border-newTableBorder p-[12px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-[8px]">
        <label className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="text-[11px] text-newTableText">{renameLabel}</span>
          <input
            type="text"
            aria-label={renameLabel}
            aria-invalid={Boolean(errors.name)}
            disabled={disabled}
            value={draft.name}
            onChange={(event) => onRename(event.target.value)}
            className="w-full min-w-0 rounded-[7px] border border-newTableBorder bg-newBgColorInner px-[8px] py-[6px] text-[13px] outline-none disabled:opacity-60"
          />
          {errors.name && (
            <span className="text-[11px] text-[#8b3a4a]">
              {t('merchant_profiles_name_required', 'Enter a display name.')}
            </span>
          )}
        </label>
        {changed && (
          <span className="rounded-[5px] border border-[#eacd98] bg-[#fff7e6] px-[6px] py-[2px] text-[10px] text-[#8a5c1a]">
            {pendingLabel}
          </span>
        )}
        <span className="text-[11px] text-newTableText">
          {providerLabel(draft.provider, t)}
        </span>
      </div>
      <div className="mt-[8px] flex flex-wrap items-center justify-between gap-[8px]">
        <fieldset className="flex flex-wrap gap-[6px]">
          <legend className="sr-only">{platformsLabel}</legend>
          <PlatformCheckboxes
            selected={draft.platforms}
            disabled={disabled}
            onToggle={onTogglePlatform}
          />
        </fieldset>
        <div className="flex items-center gap-[4px]">
          {canReset && (
            <button
              type="button"
              disabled={disabled}
              onClick={onReset}
              className="rounded-[4px] px-[6px] py-[3px] text-[12px] text-newTableText hover:bg-newTableHeader disabled:opacity-50"
            >
              {resetLabel}
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={onRemove}
            className="rounded-[4px] px-[6px] py-[3px] text-[12px] text-[#98606a] hover:bg-newTableHeader disabled:opacity-50"
          >
            {unbindLabel}
          </button>
        </div>
      </div>
      {errors.platforms && (
        <div className="mt-[6px] text-[11px] text-[#8b3a4a]">
          {t(
            'merchant_profiles_platforms_required',
            'Select at least one platform, or click Unbind to remove the window.'
          )}
        </div>
      )}
    </div>
  );
};

export const AdminMerchantProfilesComponent: FC = () => {
  const t = useT();
  const user = useUser();
  const fetch = useFetch();
  const { mutate: mutateCache } = useSWRConfig();
  const { data, error, isLoading, mutate } = useMerchantCatalog();
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [togglingByOrg, setTogglingByOrg] = useState<Record<string, boolean>>(
    {}
  );
  const [actionErrorsByOrg, setActionErrorsByOrg] = useState<
    Record<string, string>
  >({});
  // Drafts are kept per merchant so switching the selection never discards the
  // edits of the merchant you just left.
  const [drafts, setDrafts] = useState<Record<string, BindingDraft[]>>({});
  const [savingByOrg, setSavingByOrg] = useState<Record<string, boolean>>({});
  // True while a revocation confirmation is open, so a double click cannot
  // stack two dialogs over the same pending diff.
  const [confirming, setConfirming] = useState(false);
  const [saveErrorsByOrg, setSaveErrorsByOrg] = useState<
    Record<string, string>
  >({});
  // The picker is pinned to the merchant it was opened for, so switching the
  // selection closes it instead of carrying candidates across merchants.
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  // Saved feedback is scoped to the merchant that was saved so switching the
  // selection never shows another merchant's confirmation.
  const [savedFor, setSavedFor] = useState<string | null>(null);
  const draftRevisionRef = useRef<Record<string, number>>({});

  const merchants = useMemo(() => data?.merchants || [], [data]);
  const selected =
    merchants.find((merchant) => merchant.organizationId === selectedId) ||
    merchants[0];
  const selectedOrgId = selected?.organizationId;

  const {
    data: detail,
    error: detailError,
    isLoading: detailLoading,
  } = useMerchantDetail(selectedOrgId);

  const activeDetail =
    detail && detail.organizationId === selectedOrgId ? detail : undefined;

  const pending = Boolean(selectedOrgId && togglingByOrg[selectedOrgId]);
  const saving = Boolean(selectedOrgId && savingByOrg[selectedOrgId]);
  const actionError = selectedOrgId
    ? actionErrorsByOrg[selectedOrgId] || ''
    : '';
  const saveError = selectedOrgId ? saveErrorsByOrg[selectedOrgId] || '' : '';

  const draft = useMemo(() => {
    if (!selectedOrgId || !activeDetail) return [];
    return drafts[selectedOrgId] || draftFromBindings(activeDetail.bindings);
  }, [drafts, selectedOrgId, activeDetail]);

  const baseline = useMemo(
    () => activeDetail?.bindings || [],
    [activeDetail]
  );
  const enabled = activeDetail?.enabled === true;
  const diff = useMemo(
    () => diffDraft(draft, baseline, enabled),
    [draft, baseline, enabled]
  );
  const pendingCount = diff.changedKeys.length;
  const hasDraftErrors = useMemo(
    () => hasDraftValidationErrors(draft),
    [draft]
  );
  const canSave =
    pendingCount > 0 &&
    !diff.additionsWhileDisabled &&
    !hasDraftErrors &&
    !saving;

  const shown = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return merchants;
    return merchants.filter((merchant) =>
      merchant.name.toLowerCase().includes(term)
    );
  }, [merchants, query]);

  const updateDraft = useCallback(
    (
      organizationId: string,
      baselineBindings: MerchantCatalogBinding[],
      next: (rows: BindingDraft[]) => BindingDraft[]
    ) => {
      if (savingByOrg[organizationId]) return;
      draftRevisionRef.current[organizationId] =
        (draftRevisionRef.current[organizationId] ?? 0) + 1;
      setSavedFor((current) =>
        current === organizationId ? null : current
      );
      setSaveErrorsByOrg((current) => ({
        ...current,
        [organizationId]: '',
      }));
      setDrafts((current) => ({
        ...current,
        [organizationId]: next(
          current[organizationId] || draftFromBindings(baselineBindings)
        ),
      }));
    },
    [savingByOrg]
  );

  const toggle = useCallback(async () => {
    if (!selected || !activeDetail) return;
    const organizationId = selected.organizationId;
    const next = activeDetail.enabled !== true;
    const merchantId = activeDetail.merchantId;
    setTogglingByOrg((current) => ({ ...current, [organizationId]: true }));
    setActionErrorsByOrg((current) => ({ ...current, [organizationId]: '' }));
    try {
      const response = await fetch(
        '/admin/browser-publishing/' + organizationId,
        {
          method: 'PUT',
          body: JSON.stringify({
            merchantId,
            enabled: next,
          }),
        }
      );
      if (!response.ok) throw new Error('Failed to update');
      await Promise.all([
        mutateCache(merchantCatalogKey),
        mutateCache(merchantDetailKey(organizationId)),
      ]);
    } catch {
      setActionErrorsByOrg((current) => ({
        ...current,
        [organizationId]: t(
          'merchant_profiles_update_error',
          'Could not update browser publishing. Try again.'
        ),
      }));
    } finally {
      setTogglingByOrg((current) => ({ ...current, [organizationId]: false }));
    }
  }, [selected, activeDetail, fetch, mutateCache, t]);

  // Seam for ticket04: the candidate-window picker calls this with a window it
  // read from the Gateway list to stage a new binding in the open draft.
  const addBinding = useCallback(
    (binding: {
      provider: string;
      profileId: string;
      name: string;
      platforms: string[];
    }) => {
      if (!selected || !activeDetail) return;
      updateDraft(selected.organizationId, activeDetail.bindings, (rows) =>
        addDraftBinding(rows, binding)
      );
    },
    [selected, activeDetail, updateDraft]
  );

  const saveDraft = useCallback(async () => {
    if (!selected || !activeDetail || !canSave) return;
    const organizationId = selected.organizationId;
    const submittedRevision = draftRevisionRef.current[organizationId] ?? 0;
    const payload = savePayload(draft, baseline, activeDetail.version);
    setSavingByOrg((current) => ({ ...current, [organizationId]: true }));
    setSaveErrorsByOrg((current) => ({ ...current, [organizationId]: '' }));
    setSavedFor((current) => (current === organizationId ? null : current));
    try {
      const response = await fetch(
        '/admin/merchants/' + organizationId + '/bindings',
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
      if (response.status === 409) {
        if ((draftRevisionRef.current[organizationId] ?? 0) === submittedRevision) {
          setDrafts((current) => {
            const copy = { ...current };
            delete copy[organizationId];
            return copy;
          });
        }
        await Promise.all([
          mutateCache(merchantCatalogKey),
          mutateCache(merchantDetailKey(organizationId)),
        ]);
        setSaveErrorsByOrg((current) => ({
          ...current,
          [organizationId]: t(
            'merchant_profiles_save_conflict',
            'Another change was saved while you were editing. Server truth was reloaded; review your changes and retry.'
          ),
        }));
        return;
      }
      if (!response.ok) throw new Error('Failed to save');
      const server: MerchantCatalogDetail = await response.json();
      if ((draftRevisionRef.current[organizationId] ?? 0) === submittedRevision) {
        setDrafts((current) => ({
          ...current,
          [organizationId]: draftFromBindings(server.bindings),
        }));
      }
      await Promise.all([
        mutateCache(merchantCatalogKey),
        mutateCache(merchantDetailKey(organizationId), server, {
          revalidate: false,
        }),
      ]);
      setSavedFor(organizationId);
    } catch {
      // A stale draft could resurrect a removed platform under a new channel id,
      // so the server truth is refreshed before the operator may retry.
      await mutateCache(merchantDetailKey(organizationId));
      setSaveErrorsByOrg((current) => ({
        ...current,
        [organizationId]: t(
          'merchant_profiles_save_error',
          'Could not save the changes. The list was refreshed; review your edits and retry.'
        ),
      }));
    } finally {
      setSavingByOrg((current) => ({ ...current, [organizationId]: false }));
    }
  }, [
    selected,
    activeDetail,
    canSave,
    fetch,
    draft,
    baseline,
    mutateCache,
    t,
  ]);

  // Removals are the only destructive save. They are confirmed first; a
  // cancelled dialog leaves both the draft and the server authorization as
  // they were, because no request is made.
  const confirmRevocation = useRevocationConfirmation();

  const requestSave = useCallback(async () => {
    if (!canSave || confirming) return;
    const revokes =
      diff.removedBindings.length > 0 || diff.removedPlatforms.length > 0;
    if (revokes) {
      setConfirming(true);
      let confirmed = false;
      try {
        confirmed = await confirmRevocation(removalSummary(diff, t));
      } finally {
        setConfirming(false);
      }
      if (!confirmed) return;
    }
    await saveDraft();
  }, [canSave, confirming, confirmRevocation, diff, saveDraft, t]);

  const discardDraft = useCallback(() => {
    if (!selected || saving) return;
    const organizationId = selected.organizationId;
    draftRevisionRef.current[organizationId] =
      (draftRevisionRef.current[organizationId] ?? 0) + 1;
    setSaveErrorsByOrg((current) => ({ ...current, [organizationId]: '' }));
    setSavedFor((current) => (current === organizationId ? null : current));
    setDrafts((current) => ({
      ...current,
      [organizationId]: draftFromBindings(baseline),
    }));
  }, [selected, saving, baseline]);

  useEffect(() => {
    if (!savedFor) return;
    const timer = setTimeout(() => setSavedFor(null), 3000);
    return () => clearTimeout(timer);
  }, [savedFor]);

  if (!user?.isSuperAdmin) {
    return (
      <div className="text-textColor p-[20px]">
        {t('no_access', 'You do not have access to this page.')}
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-[40px]">
        <LoadingComponent />
      </div>
    );
  }

  if (error) return <LoadError onRetry={() => mutate()} />;

  const status = statusOf(activeDetail);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-[14px] text-textColor">
      <h1 className="m-0 text-[clamp(23px,3vw,32px)] font-[680]">
        {t('merchant_profiles_title', 'Merchant Profiles')}
      </h1>

      <div className="grid items-start gap-[14px] grid-cols-[clamp(180px,24%,240px)_minmax(0,1fr)] max-[490px]:grid-cols-1 max-[490px]:gap-[9px]">
        <aside className="min-w-0 rounded-[14px] border border-newTableBorder bg-newBgColorInner px-[12px] py-[16px]">
          <div className="flex items-center justify-between px-[4px]">
            <h2 className="m-0 text-[15px] font-[670]">
              {t('merchant_profiles_merchants', 'Merchants')}
            </h2>
            <span className="text-[12px] text-newTableText">
              {t('merchant_profiles_count', '{{count}} merchants', {
                count: shown.length,
              })}
            </span>
          </div>

          <label className="mx-[2px] my-[12px] flex items-center gap-[8px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[10px]">
            <span aria-hidden="true" className="text-textItemBlur">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <circle
                  cx="5"
                  cy="5"
                  r="3.6"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="M7.87 8.8L10.4 10.4"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
              </svg>
            </span>
            <input
              type="search"
              aria-label={t(
                'merchant_profiles_search_label',
                'Filter merchants by name'
              )}
              placeholder={t(
                'merchant_profiles_search_label',
                'Filter merchants by name'
              )}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full min-w-0 bg-transparent py-[8px] text-[13px] outline-none"
            />
          </label>

          <div className="grid gap-[4px] max-[490px]:max-h-[102px] max-[490px]:overflow-auto max-[490px]:grid-cols-2">
            {shown.map((merchant) => (
              <MerchantRow
                key={merchant.organizationId}
                merchant={merchant}
                selected={merchant.organizationId === selected?.organizationId}
                onSelect={() => setSelectedId(merchant.organizationId)}
              />
            ))}
            {!shown.length && (
              <div className="p-[10px] text-[13px] text-newTableText">
                {t(
                  'merchant_profiles_no_matches',
                  'No merchants match this search.'
                )}
              </div>
            )}
          </div>
        </aside>

        <section className="min-w-0 rounded-[14px] border border-newTableBorder bg-newBgColorInner">
          {!selected ? (
            <div className="p-[20px] text-newTableText">
              {t(
                'merchant_profiles_no_merchants',
                'No merchant workspaces yet.'
              )}
            </div>
          ) : detailError ? (
            <LoadError
              onRetry={() => mutateCache(merchantDetailKey(selected.organizationId))}
            />
          ) : detailLoading || !activeDetail ? (
            <div className="flex items-center justify-center p-[40px]">
              <LoadingComponent />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-[10px] border-b border-newTableBorder px-[18px] py-[15px]">
                <span
                  aria-hidden="true"
                  className="grid h-[36px] w-[36px] flex-none place-items-center rounded-[9px] bg-newTableHeader text-[15px] font-[700]"
                >
                  {monogram(activeDetail.name)}
                </span>
                <h2 className="m-0 min-w-0 truncate text-[19px] font-[680]">
                  {activeDetail.name}
                </h2>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-[10px] border-b border-newTableBorder px-[18px] py-[12px]">
                <div className="flex items-center gap-[9px]">
                  <strong>
                    {t('browser_publishing', 'Browser publishing')}
                  </strong>
                  <StatusPill status={status} />
                </div>
                <Button
                  onClick={toggle}
                  loading={pending}
                  className="h-[36px] rounded-[8px] px-[16px]"
                >
                  {status === 'enabled'
                    ? t(
                        'merchant_profiles_disable',
                        'Disable browser publishing'
                      )
                    : t(
                        'merchant_profiles_enable',
                        'Enable browser publishing'
                      )}
                </Button>
              </div>

              {actionError && (
                <DangerNotice role="status" className="mx-[18px] mt-[12px]">
                  {actionError}
                </DangerNotice>
              )}

              <div className="flex items-center justify-between px-[18px] py-[14px]">
                <h3 className="m-0 text-[15px] font-[670]">
                  {t('merchant_profiles_bindings', 'Profile bindings')}{' '}
                  <span className="text-[12px] font-[400] text-newTableText">
                    ({draft.length})
                  </span>
                </h3>
                <Button
                  secondary
                  disabled={!enabled || saving}
                  title={
                    !enabled
                      ? t(
                          'merchant_profiles_enable_before_binding',
                          'Enable browser publishing first'
                        )
                      : undefined
                  }
                  onClick={() => setPickerFor(selected.organizationId)}
                  className="h-[32px] rounded-[8px] px-[12px] text-[12px]"
                >
                  {t('merchant_profiles_add_binding', 'Add binding')}
                </Button>
              </div>

              <div className="grid gap-[8px] px-[18px]">
                {draft.map((row) => (
                  <BindingEditor
                    key={row.key}
                    draft={row}
                    changed={diff.changedKeys.includes(row.key)}
                    canReset={diff.changedKeys.includes(row.key) && Boolean(row.id)}
                    disabled={saving}
                    errors={validateDraftBinding(row)}
                    platformsLabel={t(
                      'merchant_profiles_platforms_label',
                      'Platforms'
                    )}
                    renameLabel={t(
                      'merchant_profiles_rename_label',
                      'Display name'
                    )}
                    resetLabel={t('merchant_profiles_reset_row', 'Reset')}
                    unbindLabel={t('merchant_profiles_unbind', 'Unbind')}
                    pendingLabel={t(
                      'merchant_profiles_pending_chip',
                      'Pending save'
                    )}
                    onRename={(name) =>
                      updateDraft(
                        selected.organizationId,
                        activeDetail.bindings,
                        (rows) => renameDraftBinding(rows, row.key, name)
                      )
                    }
                    onTogglePlatform={(platform) =>
                      updateDraft(
                        selected.organizationId,
                        activeDetail.bindings,
                        (rows) => toggleDraftPlatform(rows, row.key, platform)
                      )
                    }
                    onReset={() =>
                      updateDraft(
                        selected.organizationId,
                        activeDetail.bindings,
                        (rows) =>
                          revertDraftBinding(
                            rows,
                            row.key,
                            activeDetail.bindings
                          )
                      )
                    }
                    onRemove={() =>
                      updateDraft(
                        selected.organizationId,
                        activeDetail.bindings,
                        (rows) => removeDraftBinding(rows, row.key)
                      )
                    }
                  />
                ))}
                {!draft.length && (
                  <div className="rounded-[9px] border border-dashed border-newTableBorder p-[18px] text-center text-[13px] text-newTableText">
                    {status === 'none'
                      ? t(
                          'merchant_profiles_enable_first',
                          'No bindings yet. Enable browser publishing first.'
                        )
                      : t('merchant_profiles_no_bindings', 'No bindings yet.')}
                  </div>
                )}
              </div>

              {saveError && (
                <DangerNotice className="mx-[18px] mt-[12px]">
                  {saveError}
                </DangerNotice>
              )}

              <div className="mt-[16px] flex flex-wrap items-center justify-between gap-[8px] border-t border-newTableBorder px-[18px] py-[12px]">
                <span
                  role="status"
                  className={clsx(
                    'text-[11px]',
                    diff.additionsWhileDisabled
                      ? 'text-[#8a5c1a]'
                      : 'text-newTableText'
                  )}
                >
                  {diff.additionsWhileDisabled
                    ? t(
                        'merchant_profiles_disabled_save_warning',
                        'Enable browser publishing first, then save window changes.'
                      )
                    : pendingCount
                    ? t(
                        'merchant_profiles_pending_count',
                        '{{count}} pending profile changes',
                        {
                          count: pendingCount,
                        }
                      )
                    : savedFor === selected.organizationId
                    ? t('merchant_profiles_saved', 'Saved')
                    : ''}
                </span>
                <div className="flex items-center gap-[8px]">
                  {pendingCount > 0 && (
                    <Button
                      secondary
                      disabled={saving}
                      onClick={discardDraft}
                      className="h-[36px] rounded-[8px] px-[14px]"
                    >
                      {t('merchant_profiles_discard', 'Discard changes')}
                    </Button>
                  )}
                  <Button
                    disabled={!canSave}
                    loading={saving}
                    onClick={requestSave}
                    className="h-[36px] rounded-[8px] px-[14px]"
                    title={
                      hasDraftErrors
                        ? t(
                            'merchant_profiles_fix_errors',
                            'Fix the highlighted window fields before saving.'
                          )
                        : !pendingCount
                        ? t(
                            'merchant_profiles_nothing_to_save',
                            'No changes to save.'
                          )
                        : undefined
                    }
                  >
                    {saving
                      ? t('merchant_profiles_saving', 'Saving…')
                      : saveError
                      ? t('merchant_profiles_save_retry', 'Retry save')
                      : t('merchant_profiles_save', 'Save changes')}
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>
        {pickerFor === selected?.organizationId && (
          <AdminMerchantCandidatePicker
            organizationId={selected.organizationId}
            boundKeys={draft.map((row) => row.key)}
            onClose={() => setPickerFor(null)}
            onPick={(window) => {
              addBinding(window);
              setPickerFor(null);
            }}
          />
        )}
      </div>
    </div>
  );
};
