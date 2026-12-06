'use client';

import { FC, useCallback, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { bindingKey, providerLabel } from './merchant-binding-draft';
import {
  DangerNotice,
  PlatformCheckboxes,
} from './admin-merchant-binding-ui.component';

export interface CandidateWindow {
  provider: string;
  profileId: string;
  name: string;
}

export interface PickedWindow {
  provider: string;
  profileId: string;
  name: string;
  platforms: string[];
}

interface Props {
  organizationId: string;
  // Keys ('provider:profileId') that are already part of this merchant's draft
  // or saved bindings. Those windows stay visible but cannot be picked twice.
  boundKeys: string[];
  onPick: (window: PickedWindow) => void;
  onClose: () => void;
}

export const merchantCandidatesKey = (organizationId: string) =>
  '/admin/merchants/' + organizationId + '/candidates';

export const useMerchantCandidates = (organizationId?: string) => {
  const fetch = useFetch();
  return useSWR<{
    windows: CandidateWindow[];
    unavailable?: boolean;
  }>(
    organizationId ? merchantCandidatesKey(organizationId) : null,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Candidate windows unavailable');
      return response.json();
    },
    { revalidateOnFocus: false, revalidateOnReconnect: false }
  );
};

export const AdminMerchantCandidatePicker: FC<Props> = ({
  organizationId,
  boundKeys,
  onPick,
  onClose,
}) => {
  const t = useT();
  const { data, error, isLoading, mutate } =
    useMerchantCandidates(organizationId);
  const windows = data?.windows ?? [];
  // A Gateway that cannot be read is503 (the hook rejects). If the list ever
  // comes back200 with `unavailable` set, that still means "could not load",
  // which stays distinct from "no windows".
  const unavailable = !!error || !!data?.unavailable;
  const loading = isLoading && !data;
  const [selected, setSelected] = useState<CandidateWindow | null>(null);
  const [name, setName] = useState('');
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [invalid, setInvalid] = useState(false);

  const bound = new Set(boundKeys);

  const choose = useCallback((window: CandidateWindow) => {
    setSelected(window);
    // A worker may report an empty name; the operator still has to type one.
    setName(window.name || '');
    setPlatforms([]);
    setInvalid(false);
  }, []);

  const togglePlatform = useCallback((platform: string) => {
    setInvalid(false);
    setPlatforms((current) =>
      current.includes(platform)
        ? current.filter((value) => value !== platform)
        : [...current, platform]
    );
  }, []);

  const confirm = useCallback(() => {
    if (!selected) return;
    const trimmed = name.trim();
    if (!trimmed || !platforms.length) {
      setInvalid(true);
      return;
    }
    onPick({
      provider: selected.provider,
      profileId: selected.profileId,
      name: trimmed,
      platforms,
    });
  }, [selected, name, platforms, onPick]);

  const title = t('merchant_profiles_picker_title', 'Add binding');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="merchant-candidate-picker-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-popup backdrop-blur-[8px] p-[16px]"
    >
      <div className="w-full max-w-[520px] rounded-[14px] border border-newTableBorder bg-newBgColorInner p-[18px] shadow-xl">
        <h2
          id="merchant-candidate-picker-title"
          className="m-0 text-[16px] font-[670]"
        >
          {title}
        </h2>

        {loading && (
          <p className="mt-[14px] text-[13px] text-newTableText">
            {t('merchant_profiles_candidates_loading', 'Loading windows…')}
          </p>
        )}

        {!loading && unavailable && (
          <div className="mt-[14px]">
            <DangerNotice className="m-0">
              {t(
                'merchant_profiles_candidates_unavailable',
                'Could not read the window list. Try again.'
              )}
            </DangerNotice>
            <button
              type="button"
              onClick={() => mutate()}
              className="mt-[10px] rounded-[7px] border border-newTableBorder px-[11px] py-[6px] text-[12px] font-[560] hover:bg-newTableHeader"
            >
              {t('merchant_profiles_candidates_retry', 'Retry')}
            </button>
          </div>
        )}

        {!loading && !unavailable && windows?.length === 0 && (
          <p
            role="status"
            className="mt-[14px] rounded-[8px] bg-newTableHeader px-[12px] py-[18px] text-center text-[13px] text-newTableText"
          >
            {t(
              'merchant_profiles_candidates_empty',
              'No windows are available right now. Make sure a worker is online and reporting.'
            )}
          </p>
        )}

        {!loading && !unavailable && windows.length > 0 && (
          <div className="mt-[12px]">
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-[6px] text-[12px] text-newTableText">
                {t('merchant_profiles_picker_window', 'Online worker window')}
              </legend>
              <div className="grid max-h-[220px] gap-[6px] overflow-y-auto">
                {windows.map((window) => {
                  const key = bindingKey(window.provider, window.profileId);
                  const isBound = bound.has(key);
                  const isSelected =
                    selected !== null &&
                    bindingKey(selected.provider, selected.profileId) === key;
                  return (
                    <label
                      key={key}
                      className="flex items-center gap-[8px] rounded-[7px] border border-newTableBorder px-[10px] py-[7px] text-[13px]"
                    >
                      <input
                        type="radio"
                        name="merchant-candidate-window"
                        value={key}
                        checked={isSelected}
                        disabled={isBound}
                        onChange={() => choose(window)}
                      />
                      <span className="font-[560]">
                        {window.name.trim() ||
                          t(
                            'merchant_profiles_picker_unnamed',
                            'Unnamed window'
                          )}
                      </span>
                      <span className="text-[12px] text-newTableText">
                        {providerLabel(window.provider, t)}
                      </span>
                      {isBound && (
                        <span className="ml-auto rounded-full border border-newTableBorder px-[8px] py-[1px] text-[11px] text-newTableText">
                          {t(
                            'merchant_profiles_picker_already_bound',
                            'Already bound'
                          )}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {selected && (
              <div className="mt-[12px]">
                <label className="block text-[12px] text-newTableText">
                  {t('merchant_profiles_picker_name', 'Display name')}
                  <input
                    value={name}
                    maxLength={100}
                    aria-label={t(
                      'merchant_profiles_picker_name',
                      'Display name'
                    )}
                    onChange={(event) => {
                      setName(event.target.value);
                      setInvalid(false);
                    }}
                    className="mt-[4px] w-full rounded-[7px] border border-newTableBorder bg-newBgColorInner px-[10px] py-[7px] text-[13px] text-newTextColor"
                  />
                </label>

                <fieldset className="m-0 mt-[10px] border-0 p-0">
                  <legend className="mb-[6px] text-[12px] text-newTableText">
                    {t('merchant_profiles_platforms_label', 'Platforms')}
                  </legend>
                  <div className="flex flex-wrap gap-[10px]">
                    <PlatformCheckboxes
                      selected={platforms}
                      onToggle={togglePlatform}
                      name="merchant-platform"
                    />
                  </div>
                </fieldset>

                {invalid && (
                  <p
                    role="status"
                    className="mt-[10px] text-[12px] text-[#8b3a4a]"
                  >
                    {t(
                      'merchant_profiles_picker_error',
                      'Enter a display name and pick at least one platform.'
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <div className="mt-[16px] flex items-center justify-end gap-[8px]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[7px] border border-newTableBorder px-[11px] py-[6px] text-[12px] font-[560] hover:bg-newTableHeader"
          >
            {t('cancel', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={!selected}
            onClick={confirm}
            className="rounded-[7px] bg-btnPrimary px-[12px] py-[6px] text-[12px] font-[560] text-white disabled:bg-btnSimple disabled:text-textItemBlur"
          >
            {t('merchant_profiles_picker_add', 'Add to draft')}
          </button>
        </div>
      </div>
    </div>
  );
};
