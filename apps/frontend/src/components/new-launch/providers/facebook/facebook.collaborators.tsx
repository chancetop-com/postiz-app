'use client';

import { FC, useCallback, useState } from 'react';
import clsx from 'clsx';
import { useWatch } from 'react-hook-form';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  FACEBOOK_PAGE_ID_PATTERN,
  MANUAL_INPUT_CLASS,
} from '@gitroom/frontend/components/new-launch/providers/page.id.field';
import { SearchOutcome } from '@gitroom/frontend/components/new-launch/providers/search.outcome';
import {
  isSubmitEnter,
  searchModeButtonClass,
} from '@gitroom/frontend/components/new-launch/providers/search.ui';
import { useProviderSearch } from '@gitroom/frontend/components/new-launch/providers/page.search.hooks';
import { FacebookCollaboratorGuide } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.collaborator.guide';

export interface FacebookCollaboratorSelection {
  id: string;
  name?: string;
}

interface CollaboratorSearchResult {
  id: string;
  name: string;
  username?: string;
  link?: string;
}

type CollaboratorSearchOutcome = SearchOutcome<CollaboratorSearchResult>;

// Collaborator search reuses the Facebook channel's provider function route.
// Unlike Location search it asks for Pages without location data too, because
// brand and creator Pages usually have no physical address. The key is scoped
// by channel and query so a channel switch never reuses another channel's
// results.
/**
 * Facebook Reel collaborators. Manual mode accepts any number of numeric Page
 * IDs with optional display-only names and never looks a Page up. Search mode
 * finds public Pages by name through the Facebook channel's provider function
 * route; it is not filtered by physical address, and unavailable search leaves
 * manual entry usable. Saved selections are a deduplicated list of Page IDs.
 */
export const FacebookCollaborators: FC<{
  name: string;
  label: string;
  onChange: (event: {
    target: {
      value: FacebookCollaboratorSelection[];
      name: string;
    };
  }) => void;
}> = ({ name, label, onChange }) => {
  const t = useT();
  // Subscribe to the form value instead of reading it once at mount, so a
  // saved selection that arrives later (e.g. a draft still loading) renders
  // and the next add never overwrites it.
  const watched = useWatch({ name });
  const selected: FacebookCollaboratorSelection[] = Array.isArray(watched)
    ? watched
    : [];
  const [open, setOpen] = useState(false);
  // Manual entry is the default every time the panel opens.
  const [mode, setMode] = useState<'manual' | 'search'>('manual');
  const [manualId, setManualId] = useState('');
  const [manualName, setManualName] = useState('');
  const [query, setQuery] = useState('');

  const { results, status, loading } =
    useProviderSearch<CollaboratorSearchResult>({
      query: open && mode === 'search' ? query : '',
      searchFunction: 'searchPages',
      key: 'collaborators',
      params: { includeWithoutLocation: true },
    });

  const commit = useCallback(
    (next: FacebookCollaboratorSelection[]) => {
      onChange({ target: { value: next, name } });
    },
    [name, onChange]
  );

  const closePanel = () => {
    setOpen(false);
    setMode('manual');
    setQuery('');
  };

  const trimmedId = manualId.trim();
  const isNumericId = FACEBOOK_PAGE_ID_PATTERN.test(trimmedId);
  const duplicate = selected.some(
    (collaborator) => collaborator.id === trimmedId
  );
  const showFormatError = trimmedId.length > 0 && !isNumericId;
  const showDuplicateError = isNumericId && duplicate;
  const canAdd = isNumericId && !duplicate;

  const resetEntry = () => {
    setManualId('');
    setManualName('');
  };

  const cancelEntry = () => {
    resetEntry();
    closePanel();
  };

  const addCollaborator = () => {
    if (!canAdd) {
      return;
    }
    const trimmedName = manualName.trim();
    commit([
      ...selected,
      ...(trimmedName
        ? [{ id: trimmedId, name: trimmedName }]
        : [{ id: trimmedId }]),
    ]);
    resetEntry();
    closePanel();
  };

  // A searched result becomes the same shape as manual entry: display-only
  // identifiers (username/link) are never stored in the setting.
  const addSearchResult = (
    result: CollaboratorSearchOutcome['data'][number]
  ) => {
    if (selected.some((collaborator) => collaborator.id === result.id)) {
      return;
    }
    commit([...selected, { id: result.id, name: result.name }]);
    closePanel();
  };

  const removeCollaborator = (id: string) => {
    commit(selected.filter((collaborator) => collaborator.id !== id));
  };

  const idPlaceholder = t(
    'facebook_collaborator_id_placeholder',
    'Collaborator Page ID (e.g.820882001277849)'
  );
  const namePlaceholder = t(
    'facebook_collaborator_name_placeholder',
    'Collaborator display name (optional)'
  );
  const searchPlaceholder = t(
    'facebook_collaborator_search_placeholder',
    'Search Facebook Pages'
  );

  const noResultsMessage = (): string => {
    if (status === 'no_permission') {
      return t(
        'facebook_collaborator_search_no_permission',
        'Page search is unavailable because this app has not been approved for Facebook public Page metadata access. Enter the Page ID manually instead.'
      );
    }
    if (status === 'error') {
      return t(
        'facebook_collaborator_search_error',
        'Facebook Page search could not be completed right now. Enter the Page ID manually instead.'
      );
    }
    return t(
      'facebook_collaborator_search_empty',
      'No Facebook Pages matched this search. Enter the Page ID manually instead.'
    );
  };

  return (
    <div className="flex flex-col gap-[6px]">
      <div className="text-[14px]">{label}</div>

      {selected.length > 0 && (
        <div className="flex flex-col gap-[6px]">
          {selected.map((collaborator) => {
            const display = collaborator.name || collaborator.id;
            return (
              <div
                key={collaborator.id}
                className="flex items-center gap-[12px] bg-newBgColorInner border-newTableBorder border rounded-[8px] p-[12px]"
              >
                <div className="flex-1 flex flex-col">
                  <div className="text-[14px]">{display}</div>
                  {collaborator.name && (
                    <div className="text-[12px] opacity-70">
                      {t('facebook_collaborator_id_prefix', 'ID')}:{' '}
                      {collaborator.id}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`${t(
                    'facebook_remove_collaborator',
                    'Remove'
                  )} ${display}`}
                  className="cursor-pointer text-[14px] opacity-70 hover:opacity-100"
                  onClick={() => removeCollaborator(collaborator.id)}
                >
                  X
                </button>
              </div>
            );
          })}
        </div>
      )}

      {!open ? (
        <div>
          <button
            type="button"
            className="h-[42px] px-[16px] inline-flex items-center cursor-pointer bg-newBgColorInner border-newTableBorder border rounded-[8px] text-[14px]"
            onClick={() => setOpen(true)}
          >
            {t('facebook_add_collaborator', 'Add collaborator')}
          </button>
        </div>
      ) : (
        <div className="bg-newBgColorInner border-newTableBorder border rounded-[8px] p-[12px] flex flex-col gap-[8px]">
          <div className="flex gap-[6px]">
            <button
              type="button"
              aria-pressed={mode === 'manual'}
              className={searchModeButtonClass(mode === 'manual')}
              onClick={() => setMode('manual')}
            >
              {t('facebook_collaborator_mode_manual', 'Enter Page ID')}
            </button>
            <button
              type="button"
              aria-pressed={mode === 'search'}
              className={searchModeButtonClass(mode === 'search')}
              onClick={() => setMode('search')}
            >
              {t('facebook_collaborator_mode_search', 'Search')}
            </button>
          </div>

          {mode === 'manual' ? (
            <>
              <input
                inputMode="numeric"
                aria-label={idPlaceholder}
                className={MANUAL_INPUT_CLASS}
                placeholder={idPlaceholder}
                value={manualId}
                onChange={(e) => setManualId(e.target.value)}
                onKeyDown={(event) => {
                  if (isSubmitEnter(event)) {
                    event.preventDefault();
                    addCollaborator();
                  }
                }}
              />
              {showFormatError && (
                <div className="text-[12px] text-red-400">
                  {t(
                    'facebook_collaborator_id_invalid',
                    'Page ID must contain digits only.'
                  )}
                </div>
              )}
              {showDuplicateError && (
                <div className="text-[12px] text-red-400">
                  {t(
                    'facebook_collaborator_id_duplicate',
                    'This Page is already in the collaborators list.'
                  )}
                </div>
              )}
              <input
                aria-label={namePlaceholder}
                className={MANUAL_INPUT_CLASS}
                placeholder={namePlaceholder}
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                onKeyDown={(event) => {
                  if (isSubmitEnter(event)) {
                    event.preventDefault();
                    addCollaborator();
                  }
                }}
              />
              <div className="text-[12px] opacity-70">
                {t(
                  'facebook_collaborator_hint',
                  'The collaborator Page does not need a physical address; this is not a Location. The display name is only shown in Postiz.'
                )}
              </div>

              <FacebookCollaboratorGuide />

              <div className="flex gap-[8px]">
                <button
                  type="button"
                  disabled={!canAdd}
                  className={clsx(
                    'h-[34px] px-[14px] rounded-[6px] text-[13px]',
                    canAdd
                      ? 'bg-btnPrimary text-white cursor-pointer'
                      : 'bg-btnSimple text-textItemBlur cursor-not-allowed opacity-60'
                  )}
                  onClick={addCollaborator}
                >
                  {t('facebook_add_collaborator_confirm', 'Add')}
                </button>
                <button
                  type="button"
                  className="h-[34px] px-[14px] rounded-[6px] text-[13px] bg-btnSimple text-btnText border border-newTableBorder hover:bg-boxHover cursor-pointer"
                  onClick={cancelEntry}
                >
                  {t('cancel', 'Cancel')}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex gap-[6px]">
                <div className="flex-1 h-[42px] bg-newBgColor border-newTableBorder border rounded-[8px] flex items-center">
                  <input
                    className="h-full w-full bg-transparent outline-none px-[16px] text-[14px] text-textColor placeholder-textColor"
                    placeholder={searchPlaceholder}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="h-[42px] px-[16px] flex items-center cursor-pointer bg-newBgColor border-newTableBorder border rounded-[8px] text-[14px]"
                  onClick={cancelEntry}
                >
                  {t('cancel', 'Cancel')}
                </button>
              </div>
              {!!query && (
                <div className="max-h-[250px] overflow-y-auto flex flex-col bg-newBgColor border-newTableBorder border rounded-[8px]">
                  {loading ? (
                    <div className="p-[12px] text-[14px] opacity-70">
                      {t('loading', 'Loading...')}
                    </div>
                  ) : !results.length ? (
                    <div className="p-[12px] text-[14px] opacity-70">
                      {noResultsMessage()}
                    </div>
                  ) : (
                    results.map((result) => {
                      const alreadyAdded = selected.some(
                        (collaborator) => collaborator.id === result.id
                      );
                      return (
                        <button
                          type="button"
                          key={result.id}
                          disabled={alreadyAdded}
                          onClick={() => addSearchResult(result)}
                          className={clsx(
                            'flex flex-col items-start text-left p-[8px] bg-transparent border-0',
                            alreadyAdded
                              ? 'opacity-60 cursor-not-allowed'
                              : 'hover:bg-newTableBorder cursor-pointer'
                          )}
                        >
                          <div className="text-[14px]">{result.name}</div>
                          {(result.username || result.link) && (
                            <div className="text-[12px] opacity-70">
                              {result.username || result.link}
                            </div>
                          )}
                          {alreadyAdded && (
                            <div className="text-[12px] opacity-70">
                              {t(
                                'facebook_collaborator_already_added',
                                'Already added'
                              )}
                            </div>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
