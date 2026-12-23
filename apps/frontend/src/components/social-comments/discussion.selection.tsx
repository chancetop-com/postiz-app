import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { queryString } from './comment.filters';
import { type ReactNode, useState } from 'react';
import type {
  Discussion,
  DiscussionScope,
  HandlingItem,
} from '@gitroom/helpers/utils/social-comments';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import { BulkHide } from './discussion.bulk.hide';
import type {
  MentionFilters,
  SocialMention,
  MentionScope,
} from '@gitroom/helpers/utils/social-mentions';
import { useNavigation } from './comment.navigation';
import { useHandling } from './discussion.handling';
import { useModal } from '@gitroom/frontend/components/ui/use.modal';
import type { useCommentPages } from './use.comment.pages';

// After a live refresh a missing identity might have moved to an unloaded
// page or left the query. Only consult the archive for ambiguous selections.
function useOffscreenMatches(
  channelId: string,
  scope: DiscussionScope | undefined,
  generation: string | undefined,
  version: string | undefined
) {
  const fetch = useFetch();
  const params = new URLSearchParams(
    scope && queryString(scope.query, scope.post)
  );
  if (generation) params.set('generation', generation);
  return useSWR(
    generation
      ? [
          '/social-comments/' + channelId + '/discussion-order?' + params,
          version,
        ]
      : null,
    async ([url]) => {
      const response = await fetch(
        url,
        { cache: 'no-store' },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw response;
      return new Set<string>(await response.json());
    },
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
}

export function useDiscussionSelection(
  channel: { id: string; identifier: string },
  pages: ReturnType<typeof useCommentPages<Discussion>>,
  block: (status: number) => void,
  scope: DiscussionScope
) {
  const canHide =
    channel.identifier !== 'facebook' ||
    pages.data?.[0]?.access?.actions?.hide === 'allowed';
  return useQueueSelection(channel.id, pages, block, scope, canHide);
}

type Selectable = {
  id: string;
  handling?: { canManage: boolean; lastSeenVisitorCommentId?: string | null };
};
export function useMentionSelection(
  channelId: string,
  scope: (MentionScope & { total?: number; generation?: string }) | undefined,
  query: MentionFilters,
  rows: SocialMention[],
  hasNext: boolean,
  mutate: () => Promise<unknown>,
  block: () => void
) {
  const generation = scope?.actionGeneration ?? scope?.generation;
  const items = rows.map((row) => ({
    id: row.id,
    handling: {
      canManage: !!scope?.manage,
      lastSeenVisitorCommentId: row.lastSeenVisitorCommentId,
    },
  }));
  const selection = useQueueSelection(
    channelId,
    {
      rows: items,
      hasNext,
      data: [
        {
          access: {
            manage: scope?.manage,
            mode: scope?.generation ? 'archive' : 'on-demand',
          },
          total: scope?.total,
          generation,
        },
      ],
      mutate,
    },
    block,
    { view: 'mentions', query }
  );
  return { ...selection, items };
}

function useQueueSelection(
  channelId: string,
  pages: {
    rows: Selectable[];
    hasNext?: boolean;
    cursor?: string | null;
    data?: {
      access?: { manage?: boolean; mode: string };
      total?: number;
      selectableTotal?: number;
      version?: string;
      generation?: string;
    }[];
    mutate: () => Promise<unknown>;
  },
  block: (status: number) => void,
  scope: DiscussionScope | { view: 'mentions'; query: MentionFilters },
  canHide = false
) {
  const mentions = scope.view === 'mentions';
  const [choices, setChoices] = useState<Map<string, HandlingItem>>();
  // An empty set still means all matches. Choices retain only visitor
  // evidence captured by a deliberate selection for conditional operations.
  const [excluded, setExcluded] = useState<Set<string>>();
  const page = pages.data?.[0];
  const { trigger, isMutating, data, error, reset } = useHandling(
    channelId,
    mentions
  );
  const suspended = useNavigation()?.suspended;
  // Keep the toolbar mounted while suspended. Changing the pane height
  // can clamp the scroll position before the queue becomes visible again.
  const enabled = !!page?.generation && !!page.access?.manage;
  const active = enabled && !!choices;
  const { rows, cursor } = pages;
  const total =
    page?.total === undefined ? undefined : page.selectableTotal ?? page.total;
  const canSelectAll =
    enabled &&
    page?.access?.mode === 'archive' &&
    total !== undefined &&
    total > 0;
  const available = new Map(
    rows.map((row) => [row.id, row.handling?.canManage])
  );
  const offscreen =
    cursor &&
    [...(excluded ?? choices?.keys() ?? [])].some((id) => !available.has(id));
  const { data: matching } = useOffscreenMatches(
    channelId,
    mentions ? undefined : scope,
    offscreen ? page?.generation : undefined,
    page?.version
  );
  const stillMatches = (id: string) =>
    available.has(id)
      ? available.get(id)
      : !!pages.hasNext || (!!cursor && (!matching || matching.has(id)));
  const exceptions = excluded ? [...excluded].filter(stillMatches).length : 0;
  const count = excluded
    ? Math.max(0, (total ?? 0) - exceptions)
    : choices?.size ?? 0;
  const checked = !!excluded && !exceptions;
  const selected = (row: Selectable) =>
    !!row.handling?.canManage &&
    (excluded ? !excluded.has(row.id) : !!choices?.has(row.id));
  if (choices && (!enabled || suspended)) {
    setChoices(undefined);
    setExcluded(undefined);
  } else if (
    excluded &&
    (!canSelectAll || (!count && (!offscreen || matching)))
  ) {
    setChoices(new Map());
    setExcluded(undefined);
  } else if (choices?.size) {
    // Live activity can move a choice to another page. Discard it only
    // when we know it no longer belongs to this query.
    const remaining = [...choices].filter(([id]) => stillMatches(id));
    if (remaining.length !== choices.size) setChoices(new Map(remaining));
  }
  function capture(row: Selectable): HandlingItem {
    return {
      discussionId: row.id,
      lastSeenVisitorCommentId: row.handling?.lastSeenVisitorCommentId,
    };
  }
  function toggleAll() {
    if (!active || !canSelectAll || isMutating) return;
    reset();
    const next = new Map<string, HandlingItem>();
    if (!checked) {
      for (const row of rows)
        if (row.handling?.canManage)
          next.set(row.id, choices?.get(row.id) ?? capture(row));
    }
    setChoices(next);
    setExcluded(checked ? undefined : new Set());
  }
  function toggle(row: Selectable) {
    if (!active || !row.handling?.canManage || isMutating) return;
    reset();
    const next = new Map(choices);
    const remove = selected(row);
    if (remove) next.delete(row.id);
    else next.set(row.id, capture(row));
    if (excluded) {
      const ids = new Set(excluded);
      if (remove) ids.add(row.id);
      else ids.delete(row.id);
      setExcluded(ids);
    } else if (
      !remove &&
      canSelectAll &&
      next.size === total &&
      rows.filter((item) => item.handling?.canManage && next.has(item.id))
        .length === total
    ) {
      // Only a deliberate check can promote a manual subset.
      setExcluded(new Set());
    }
    setChoices(next);
  }
  async function submit(handled: boolean) {
    if (!active || !choices || !count || isMutating || !page?.generation)
      return;
    try {
      const target = { generation: page.generation, handled };
      await trigger(
        excluded
          ? {
              ...target,
              ...scope,
              allMatching: true,
              excludedIds: [...excluded],
            }
          : mentions
          ? {
              ...target,
              items: [...choices.values()].map(
                ({ discussionId, lastSeenVisitorCommentId }) => ({
                  mentionId: discussionId,
                  lastSeenVisitorCommentId,
                })
              ),
            }
          : { ...target, items: [...choices.values()] }
      );
      await pages.mutate();
    } catch (error) {
      if (error instanceof Response && [403, 409].includes(error.status))
        block(error.status);
    }
  }
  return {
    enabled,
    mentions,
    active,
    choices,
    total,
    count,
    selected,
    checked,
    canSelectAll,
    bulkHide:
      page?.generation && choices && !mentions && canHide
        ? {
            channelId,
            choices,
            scope: {
              ...scope,
              generation: page.generation,
              ...(excluded && { allMatching: true as const }),
            },
            refresh: pages.mutate,
            block,
          }
        : undefined,
    allMatching: !!excluded,
    crossPage: (page?.total ?? 0) > 20,
    toggleAll,
    toggle,
    submit,
    data,
    error,
    isMutating,
    switchMode() {
      reset();
      setChoices(active ? undefined : new Map());
      setExcluded(undefined);
    },
  };
}

type Selection = ReturnType<typeof useDiscussionSelection>;
const button =
  'rounded-md bg-btnSimple px-3 py-2 text-sm text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60';

function ConfirmHandling({
  action,
  mentions,
  selected,
  dismiss,
  confirm,
}: {
  action: string;
  mentions: boolean;
  selected: string;
  dismiss: () => void;
  confirm: () => void;
}) {
  const { dialog, onBackdropClick, close } = useModal({ dismiss });
  const t = useT();
  return (
    <dialog
      ref={dialog}
      onClick={onBackdropClick}
      aria-label={action}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      className="m-auto w-[min(90vw,28rem)] rounded-2xl p-5 text-newTextColor bg-newBgColorInner shadow-xl backdrop:bg-popup [overflow-wrap:anywhere] space-y-4"
    >
      <h2 className="font-semibold text-base">{action}</h2>
      <p role="status">{selected}</p>
      <p>
        {mentions
          ? t(
              'social_mentions_confirm',
              'New matches are included. Excluded mentions stay unchanged.'
            )
          : t(
              'social_comments_confirm_all',
              'New matches and follow-ups are included. Manually excluded discussions stay unchanged.'
            )}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button} onClick={close}>
          {t('cancel', 'Cancel')}
        </button>
        <button
          type="button"
          className="rounded-md bg-btnPrimary px-3 py-2 text-sm text-white focus-visible:ring-2 focus-visible:ring-btnPrimary"
          onClick={confirm}
        >
          {action}
        </button>
      </div>
    </dialog>
  );
}

export function SelectionToolbar({ selection }: { selection: Selection }) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const { active, count, total, submit, data, isMutating, error } = selection;
  const quantity = (count: number) => ({
    count,
    value: count.toLocaleString(language),
  });
  const [pending, setPending] = useState<boolean>();
  if (pending !== undefined && (!active || !count)) setPending(undefined);
  if (!selection.enabled) return null;
  const selected =
    total === undefined
      ? t('social_comments_selected', '{{value}} selected', quantity(count))
      : t('social_comments_selected_total', '{{value}} / {{total}} selected', {
          ...quantity(count),
          total: total.toLocaleString(language),
        });
  const handleLabel = t('social_comments_mark_handled', 'Mark as handled');
  const restoreLabel = t('social_comments_mark_unhandled', 'Mark as unhandled');
  function request(handled: boolean) {
    if (selection.allMatching && selection.crossPage) setPending(handled);
    else void submit(handled);
  }
  return (
    <div
      className={
        active
          ? 'flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-newTableBorder pt-1 text-xs'
          : 'ms-auto text-[13px]'
      }
    >
      <button
        type="button"
        className="rounded-md py-1 font-semibold text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
        disabled={isMutating}
        onClick={selection.switchMode}
      >
        {active
          ? t('cancel', 'Cancel')
          : selection.mentions
          ? t('social_mentions_select', 'Select mentions')
          : t('social_comments_select_discussions', 'Select discussions')}
      </button>
      {active && (
        <>
          <div className="inline-flex items-center gap-2 whitespace-nowrap">
            {(!selection.mentions || selection.canSelectAll) && (
              <label className="inline-flex items-center gap-2 py-2">
                <input
                  type="checkbox"
                  className="size-4 accent-btnPrimary"
                  ref={(input) => {
                    if (input)
                      input.indeterminate = count > 0 && !selection.checked;
                  }}
                  checked={selection.checked}
                  onChange={selection.toggleAll}
                  disabled={!selection.canSelectAll || isMutating}
                />
                {t('select_all', 'Select all')}
              </label>
            )}
            {count > 0 && (
              <span className="whitespace-nowrap" role="status">
                {selected}
              </span>
            )}
          </div>
          <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                className="rounded py-1.5 font-medium text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-40 dark:text-violet-300"
                disabled={!count || isMutating}
                onClick={() => request(true)}
              >
                {handleLabel}
              </button>
              <button
                type="button"
                className="rounded py-1.5 font-medium text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-40 dark:text-violet-300"
                disabled={!count || isMutating}
                onClick={() => request(false)}
              >
                {restoreLabel}
              </button>
            </div>
            {selection.bulkHide &&
              !(selection.allMatching && selection.crossPage) && (
                <BulkHide
                  {...selection.bulkHide}
                  disabled={!count || isMutating}
                />
              )}
          </div>
          {pending !== undefined && (
            <ConfirmHandling
              mentions={selection.mentions}
              action={pending ? handleLabel : restoreLabel}
              selected={selected}
              dismiss={() => setPending(undefined)}
              confirm={() => {
                setPending(undefined);
                void submit(pending);
              }}
            />
          )}
          {!isMutating &&
            (error ? (
              <p role="alert">
                {t(
                  'social_comments_write_failed',
                  'Could not save this change. Try again.'
                )}
              </p>
            ) : (
              data &&
              (selection.mentions ? (
                <span role="status">
                  {t('social_mentions_updated', 'Updated {{changed}}', {
                    changed: data.changed.toLocaleString(language),
                  })}
                  {data.skipped > 0 && (
                    <>
                      {' · '}
                      {t('social_mentions_skipped', 'Skipped {{skipped}}', {
                        skipped: data.skipped.toLocaleString(language),
                      })}
                    </>
                  )}
                </span>
              ) : (
                <div role="status" className="flex flex-wrap gap-x-2">
                  <span>
                    {t(
                      'social_comments_updated',
                      data.changed === 1
                        ? '{{value}} discussion updated.'
                        : '{{value}} discussions updated.',
                      quantity(data.changed)
                    )}
                  </span>
                  {data.skipped > 0 && (
                    <span>
                      {t(
                        'social_comments_skipped',
                        data.skipped === 1
                          ? '{{value}} discussion skipped. Review the latest visitor comments.'
                          : '{{value}} discussions skipped. Review the latest visitor comments.',
                        quantity(data.skipped)
                      )}
                    </span>
                  )}
                </div>
              ))
            ))}
        </>
      )}
    </div>
  );
}

export function DiscussionChoice({
  selection,
  row,
  children,
}: {
  selection: Selection;
  row: Discussion;
  children: ReactNode;
}) {
  return (
    <label className="flex w-full cursor-pointer items-start gap-3 p-4 focus-within:ring-2 focus-within:ring-inset focus-within:ring-btnPrimary">
      <input
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-btnPrimary"
        checked={selection.selected(row)}
        disabled={!row.handling?.canManage || selection.isMutating}
        onChange={() => selection.toggle(row)}
      />
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}
