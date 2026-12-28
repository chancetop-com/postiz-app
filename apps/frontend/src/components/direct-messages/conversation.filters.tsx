'use client';

import { supportsConversationFolders } from '@gitroom/helpers/utils/direct-message-recovery';
import { SearchIcon } from '@gitroom/frontend/components/ui/icons';
import { Slider } from '@gitroom/react/form/slider';
import { Button } from '@gitroom/react/form/button';
import { SegmentedControl } from '@gitroom/frontend/components/ui/segmented.control';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useCallback, useState } from 'react';
import { useDebounce } from 'use-debounce';
import type { Label } from './use.inbox';

export function useConversationFilters(initial: string, platform?: string) {
  const [{ params, labels }, setState] = useState(() => ({
    params: new URLSearchParams(initial),
    labels: [] as Label[],
  }));
  const setLabels = useCallback((labels: Label[]) => {
    setState((state) => ({ ...state, labels }));
  }, []);
  const keyword = params.get('keyword') ?? '';
  const [debounced] = useDebounce(keyword.trim(), 300);
  const query = new URLSearchParams(params);
  if (platform && !supportsConversationFolders(platform))
    query.delete('folder');
  if (keyword.trim() && debounced) query.set('keyword', debounced);
  else query.delete('keyword');
  function update(name: string, value: string) {
    setState(({ params, labels }) => {
      const next = new URLSearchParams(params);
      // Keep a deleted label's view empty until the merchant acts. Don't
      // silently replace it with the full inbox or reuse the deleted ID.
      const tag = next.get('tag');
      if (tag && !labels.some((item) => item.id === tag)) next.delete('tag');
      if (value) next.set(name, value);
      else next.delete(name);
      return { params: next, labels };
    });
  }
  return {
    filters: query.toString(),
    labels,
    setLabels,
    keyword,
    unread: params.get('unreadOnly') === 'true',
    tag: params.get('tag'),
    folder: params.get('folder') ?? '',
    update,
    clear: () => setState({ params: new URLSearchParams(), labels }),
  };
}

export function ConversationFilters({
  platform,
  state,
}: {
  platform?: string;
  state: ReturnType<typeof useConversationFilters>;
}) {
  const t = useT();
  const { keyword, unread, tag, labels, folder, update } = state;
  const unreadLabel = t('direct_messages_unread', 'Unread only');
  const search = t(
    'direct_messages_search',
    'Search names, usernames or messages'
  );
  return (
    <div className="mb-2 flex shrink-0 flex-col gap-2 border-b border-newTableBorder pb-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex h-11 min-w-0 flex-1 basis-56 items-center gap-2 rounded-lg border border-newTableBorder px-3 focus-within:ring-2 focus-within:ring-btnPrimary mobile:basis-full">
          <SearchIcon size={18} className="shrink-0 text-newTextColor/70" />
          <input
            type="search"
            aria-label={search}
            placeholder={search}
            value={keyword}
            onChange={(event) => update('keyword', event.target.value)}
            className="min-w-0 flex-1 bg-transparent placeholder:text-newTextColor/60"
          />
        </label>
        {supportsConversationFolders(platform) && (
          <SegmentedControl
            label={t('direct_messages_folder', 'Folder')}
            value={folder}
            onChange={(value) => update('folder', value)}
            options={[
              { value: '', label: t('all', 'All') },
              { value: 'inbox', label: t('direct_messages_inbox', 'Inbox') },
              {
                value: 'requests',
                label: t('direct_messages_requests', 'Requests'),
              },
              { value: 'spam', label: t('direct_messages_spam', 'Spam') },
            ]}
          />
        )}
        <div className="flex shrink-0 items-center gap-2">
          {unreadLabel}
          <Slider
            label={unreadLabel}
            fill
            value={unread ? 'on' : 'off'}
            onChange={(value) =>
              update('unreadOnly', value === 'on' ? 'true' : '')
            }
          />
        </div>
      </div>
      {!!labels.length && (
        <div className="flex gap-1.5 overflow-x-auto p-1">
          {labels.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === tag}
              onClick={() => update('tag', id === tag ? '' : id)}
              className="max-w-52 shrink-0 truncate rounded-full bg-btnSimple px-3 py-1.5 text-xs font-medium text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary aria-pressed:bg-btnPrimary aria-pressed:text-white"
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function NoMatches({ clear }: { clear: () => void }) {
  const t = useT();
  return (
    <div className="m-auto flex flex-col items-center gap-3 p-4 text-center">
      <p role="status">
        {t(
          'direct_messages_no_matches',
          'No conversations match your filters.'
        )}
      </p>
      <Button className="rounded-lg !bg-btnPrimary" onClick={clear}>
        {t('direct_messages_clear_filters', 'Clear filters')}
      </Button>
    </div>
  );
}
