'use client';

import { FC, ReactNode, useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useProviderSearch } from '@gitroom/frontend/components/new-launch/providers/page.search.hooks';
import { searchModeButtonClass } from '@gitroom/frontend/components/new-launch/providers/search.ui';

// Location picker shared by TikTok Business, Instagram (Facebook Login) and Facebook Pages.
// An optional `manualEntry` slot enables a manual/search mode switcher
// (defaulting to manual mode) without embedding provider-specific logic.
export interface SelectedLocation {
  id: string;
  name: string;
  address?: string;
  // Display-only identifiers for telling same-name Pages apart in search
  // results. They are never stored in the Location setting.
  username?: string;
  link?: string;
}

/** Manual location selection with an optional display-only subtitle. */
export interface ManualLocationSelection {
  location: SelectedLocation;
  subtitle?: string;
}

/** Provider-specific manual Location ID form slot passed into LocationSelector. */
export interface ManualLocationEntry {
  tabLabel: string;
  renderForm: (actions: {
    onSelect: (selection: ManualLocationSelection) => void;
    onCancel: () => void;
  }) => ReactNode;
}

export const LocationSelector: FC<{
  name: string;
  label: string;
  value?: SelectedLocation;
  // Provider function invoked by the search tab (defaults to Instagram's).
  searchFunction?: string;
  // Optional distinct copy for each unavailable-search state. Defaults keep
  // the existing shared wording for providers that do not distinguish them.
  searchEmptyMessage?: string;
  searchPermissionMessage?: string;
  searchErrorMessage?: string;
  manualEntry?: ManualLocationEntry;
  onChange: (event: {
    target: {
      value: SelectedLocation | undefined;
      name: string;
    };
  }) => void;
}> = (props) => {
  const {
    onChange,
    name,
    label,
    value,
    manualEntry,
    searchFunction = 'locationSearch',
    searchEmptyMessage,
    searchPermissionMessage,
    searchErrorMessage,
  } = props;
  const t = useT();
  const defaultMode: 'search' | 'manual' = manualEntry ? 'manual' : 'search';
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'search' | 'manual'>(defaultMode);
  const [query, setQuery] = useState('');
  const [manualSubtitle, setManualSubtitle] = useState<{
    locationId: string;
    text: string;
  } | null>(null);
  const isManualMode = Boolean(manualEntry) && mode === 'manual';

  const { results, status, loading } = useProviderSearch<SelectedLocation>({
    query: open && !isManualMode && !value?.id ? query : '',
    searchFunction,
  });

  const closePanel = () => {
    setOpen(false);
    setMode(defaultMode);
  };

  const applyLocation = (location?: SelectedLocation) => {
    closePanel();
    onChange({ target: { name, value: location } });
  };

  // The stored Location keeps the same shape as manual entry: display-only
  // identifiers never become part of the setting.
  const selectSearchLocation = (location: SelectedLocation) => {
    setManualSubtitle(null);
    applyLocation({
      id: location.id,
      name: location.name,
      ...(location.address ? { address: location.address } : {}),
    });
  };

  const selectManualLocation = ({
    location,
    subtitle,
  }: ManualLocationSelection) => {
    setManualSubtitle(
      subtitle ? { locationId: location.id, text: subtitle } : null
    );
    applyLocation(location);
  };

  const clearLocation = () => {
    setManualSubtitle(null);
    applyLocation(undefined);
  };

  const selectedSubtitle =
    value?.address ||
    (value?.id && manualSubtitle?.locationId === value.id
      ? manualSubtitle.text
      : undefined);

  const noResultsMessage = (): string => {
    if (status === 'no_permission') {
      return (
        searchPermissionMessage ||
        t('tiktok_no_location_found', 'No location found')
      );
    }
    if (status === 'error') {
      return (
        searchErrorMessage || t('tiktok_no_location_found', 'No location found')
      );
    }
    return (
      searchEmptyMessage || t('tiktok_no_location_found', 'No location found')
    );
  };

  return (
    <div className="flex flex-col gap-[6px]">
      <div className="text-[14px]">{label}</div>
      {value?.id ? (
        <div className="flex items-center gap-[12px] bg-newBgColorInner border-newTableBorder border rounded-[8px] p-[12px]">
          <div className="flex-1 flex flex-col">
            <div className="text-[14px]">{value.name}</div>
            {selectedSubtitle && (
              <div className="text-[12px] opacity-70">{selectedSubtitle}</div>
            )}
          </div>
          <div
            className="cursor-pointer text-[14px] opacity-70 hover:opacity-100"
            onClick={clearLocation}
          >
            X
          </div>
        </div>
      ) : !open ? (
        <div>
          <div
            className="h-[42px] px-[16px] inline-flex items-center cursor-pointer bg-newBgColorInner border-newTableBorder border rounded-[8px] text-[14px]"
            onClick={() => setOpen(true)}
          >
            {t('tiktok_add_location', 'Add location')}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-[6px]">
          {manualEntry && (
            <div className="flex gap-[6px]">
              <button
                type="button"
                aria-pressed={isManualMode}
                className={searchModeButtonClass(isManualMode)}
                onClick={() => setMode('manual')}
              >
                {manualEntry.tabLabel}
              </button>
              <button
                type="button"
                aria-pressed={!isManualMode}
                className={searchModeButtonClass(!isManualMode)}
                onClick={() => setMode('search')}
              >
                {t('location_mode_search', 'Search')}
              </button>
            </div>
          )}

          {!isManualMode ? (
            <>
              <div className="flex gap-[6px]">
                <div className="flex-1 h-[42px] bg-newBgColorInner border-newTableBorder border rounded-[8px] flex items-center">
                  <input
                    className="h-full w-full bg-transparent outline-none px-[16px] text-[14px] text-textColor placeholder-textColor"
                    placeholder={t('tiktok_search_location', 'Search location')}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="h-[42px] px-[16px] flex items-center cursor-pointer bg-newBgColorInner border-newTableBorder border rounded-[8px] text-[14px]"
                  onClick={closePanel}
                >
                  {t('cancel', 'Cancel')}
                </button>
              </div>
              {!!query && (
                <div className="max-h-[250px] overflow-y-auto flex flex-col bg-newBgColorInner border-newTableBorder border rounded-[8px]">
                  {loading ? (
                    <div className="p-[12px] text-[14px] opacity-70">
                      {t('loading', 'Loading...')}
                    </div>
                  ) : !results.length ? (
                    <div className="p-[12px] text-[14px] opacity-70">
                      {noResultsMessage()}
                    </div>
                  ) : (
                    results.map((location) => (
                      <div
                        key={location.id}
                        className="flex flex-col p-[8px] hover:bg-newTableBorder cursor-pointer"
                        onClick={() => selectSearchLocation(location)}
                      >
                        <div className="text-[14px]">{location.name}</div>
                        {(location.username || location.link) && (
                          <div className="text-[12px] opacity-70">
                            {location.username || location.link}
                          </div>
                        )}
                        {!!location.address && (
                          <div className="text-[12px] opacity-70">
                            {location.address}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          ) : (
            manualEntry &&
            manualEntry.renderForm({
              onSelect: selectManualLocation,
              onCancel: closePanel,
            })
          )}
        </div>
      )}
    </div>
  );
};
