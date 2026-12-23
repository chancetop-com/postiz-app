'use client';

import { createPortal } from 'react-dom';
import { Tooltip } from 'react-tooltip';
import {
  FiAtSign,
  FiMessageSquare,
  FiSearch,
  FiArrowUpRight,
  FiArrowLeft,
  FiInfo,
} from '@meronex/icons/fi';
import { useNavigation } from './comment.navigation';
import { FilterButton, useInboxSearch } from './comment.filters';
import { ManageRules } from './comment.rules';
import { DirectPageAccess } from './direct.page.access';
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { SWRConfig } from 'swr';
import clsx from 'clsx';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import type {
  MentionFilters,
  MentionScope,
  MentionType,
  SocialMention,
} from '@gitroom/helpers/utils/social-mentions';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import {
  ListState,
  Sentinel,
} from '@gitroom/frontend/components/collaboration/paginated.list';
import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import { subscribeToChannelUpdates } from '@gitroom/frontend/components/launches/channel.popup';
import { useMentionSelection, SelectionToolbar } from './discussion.selection';
import { useHandling } from './discussion.handling';
import {
  type Advance,
  MentionComposer,
  MentionActions,
  MentionReactions,
  useMentionOrder,
} from './mention.actions';
import { Cover, InboxThumbnail, postText, PostTitle } from './post.summary';
import { useAdjacent } from './comment.composer';
import { MentionControls, MentionSort } from './mention.filters';
import {
  BusinessRoleError,
  useCommentPages,
  useInboxItem,
} from './use.comment.pages';
import { useCommentEvents } from './use.comment.events';

const control =
  'min-w-0 max-w-full rounded-md bg-btnSimple text-btnText px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-btnPrimary';

const ViewSlot = createContext<HTMLDivElement | null>(null);

export function ViewActions({ children }: { children: ReactNode }) {
  const slot = useContext(ViewSlot);
  const { suspended } = useNavigation();
  // Keep the header's height when navigating away from a scrolled queue.
  // A shorter header would clamp scrollTop at the bottom of the list.
  return slot
    ? createPortal(
        <div
          className={clsx(
            'col-start-1 row-start-1 flex min-w-0 flex-wrap items-center justify-end gap-1',
            suspended && 'invisible'
          )}
        >
          {children}
        </div>,
        slot
      )
    : null;
}

export function InboxTabs({
  active,
  commentsEnabled,
  mentionsEnabled,
  linkedId,
  onChange,
  channel,
  children,
}: {
  active: boolean;
  commentsEnabled: boolean;
  mentionsEnabled: boolean;
  linkedId?: string;
  onChange: (active: boolean) => void;
  channel: Integrations;
  children: ReactNode;
}) {
  const t = useT();
  const id = useId();
  const [target, focus] = useState(linkedId);
  const [opened, show] = useState(!active);
  const [filters, change] = useState<MentionFilters>({});
  const select = (mentions: boolean) => {
    if (!mentions) show(true);
    onChange(mentions);
  };
  const mentions = (
    <Mentions
      target={target}
      restore={() => focus(undefined)}
      channel={channel}
      commentsEnabled={commentsEnabled}
      filters={filters}
      change={change}
    />
  );
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const both = commentsEnabled && mentionsEnabled;
  const [mentionSlot, setMentionSlot] = useState<HTMLDivElement | null>(null);
  const viewingMentions = active || !commentsEnabled;
  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col border-s border-newTableBorder [--queue:min(clamp(348px,30vw,460px),48%)] [@media(max-width:760px)]:[--queue:100%] mobile:border-s-0">
      <header className="flex min-h-[58px] w-[var(--queue)] shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-e border-newTableBorder px-4">
        {both && (
          <div
            className="flex max-w-full flex-wrap items-center gap-2.5 self-stretch"
            role="tablist"
            aria-label={channel.name}
          >
            {[t('comments', 'Comments'), t('social_mentions', 'Mentions')].map(
              (label, index) => {
                const selected = Number(active) === index;
                return (
                  <button
                    key={index}
                    type="button"
                    role="tab"
                    id={id + 'tab' + index}
                    aria-selected={selected}
                    aria-controls={id + index}
                    tabIndex={selected ? 0 : -1}
                    className={clsx(
                      'inline-flex h-full items-center gap-1 border-b-2 py-2 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-btnPrimary',
                      selected
                        ? 'border-btnPrimary text-btnPrimary dark:text-violet-300'
                        : 'border-transparent text-[#686b78] hover:text-btnPrimary dark:text-zinc-400'
                    )}
                    onClick={() => select(!!index)}
                    onKeyDown={(event) => {
                      if (
                        !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(
                          event.key
                        )
                      )
                        return;
                      event.preventDefault();
                      const next =
                        event.key === 'Home'
                          ? false
                          : event.key === 'End'
                          ? true
                          : !active;
                      select(next);
                      document
                        .getElementById(id + 'tab' + Number(next))
                        ?.focus();
                    }}
                  >
                    {index ? (
                      <FiAtSign aria-hidden="true" />
                    ) : (
                      <FiMessageSquare aria-hidden="true" />
                    )}
                    {label}
                  </button>
                );
              }
            )}
          </div>
        )}
        {mentionsEnabled && viewingMentions && (
          <>
            {!commentsEnabled && (
              <span className="inline-flex items-center gap-1 text-sm font-semibold">
                <FiAtSign aria-hidden="true" />
                {t('social_mentions', 'Mentions')}
              </span>
            )}
            <MentionCoverage platform={channel.identifier} />
          </>
        )}
        <div
          ref={setSlot}
          hidden={viewingMentions}
          className={clsx(
            !viewingMentions && 'grid max-w-full py-1',
            both && 'ms-auto'
          )}
        />
        <div
          ref={setMentionSlot}
          className={
            viewingMentions ? 'ms-auto flex items-center gap-1' : 'hidden'
          }
        />
      </header>
      <div
        role={both ? 'tabpanel' : undefined}
        id={id + '0'}
        aria-labelledby={both ? id + 'tab0' : undefined}
        hidden={viewingMentions}
        className={viewingMentions ? 'hidden' : 'flex min-h-0 flex-1'}
      >
        {opened && commentsEnabled && (
          <ViewSlot.Provider value={slot}>{children}</ViewSlot.Provider>
        )}
      </div>
      {mentionsEnabled && (
        <div
          role={both ? 'tabpanel' : undefined}
          id={id + '1'}
          aria-labelledby={both ? id + 'tab1' : undefined}
          hidden={!viewingMentions}
          className={
            viewingMentions
              ? 'flex min-h-0 flex-1 flex-col w-[var(--queue)] border-e border-newTableBorder'
              : 'hidden'
          }
        >
          {viewingMentions && (
            <ViewSlot.Provider value={mentionSlot}>
              {mentions}
            </ViewSlot.Provider>
          )}
        </div>
      )}
    </section>
  );
}

function MentionCoverage({ platform }: { platform: string }) {
  const t = useT();
  const id = useId();
  const coverage =
    platform === 'tiktok-business'
      ? [
          t(
            'social_mentions_tiktok_scope',
            'TikTok lists mentions on public posts published in the last 90 days. Each list shows up to 1,000 mentions. These limits do not affect saved mentions.'
          ),
          t(
            'social_mentions_tiktok_delay',
            'TikTok notifications can take 2–3 hours.'
          ),
        ].join('\n')
      : platform === 'facebook'
      ? t(
          'social_mentions_facebook',
          'New Page references and available tagged posts. Older comment mentions may be missing.'
        )
      : platform === 'instagram'
      ? t(
          'social_mentions_instagram_page',
          'Instagram via Facebook shows new mentions from connection and available media tags.'
        )
      : t(
          'social_mentions_instagram',
          'Instagram notifications start at connection. Media tags load on demand.'
        );

  return (
    <>
      <button
        className="-ms-2 inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-[#686b78] hover:bg-boxHover hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-zinc-300"
        type="button"
        aria-label={t('social_mentions_scope', 'Mention coverage')}
        data-tooltip-id={id}
      >
        <FiInfo aria-hidden="true" size={15} />
      </button>
      <Tooltip
        id={id}
        content={coverage}
        place="bottom"
        positionStrategy="fixed"
        openEvents={{ mouseenter: true, focus: true, click: true }}
        closeEvents={{ mouseleave: true, blur: true }}
        globalCloseEvents={{ escape: true, clickOutsideAnchor: true }}
        className="!z-[200] max-w-[min(21rem,85vw)] whitespace-pre-line break-words !rounded-lg !text-sm !leading-5 shadow-lg"
      />
    </>
  );
}

function Mentions({
  channel,
  commentsEnabled,
  target,
  restore,
  filters,
  change,
}: {
  channel: Integrations;
  commentsEnabled: boolean;
  target?: string;
  restore: () => void;
  filters: MentionFilters;
  change: (filters: MentionFilters) => void;
}) {
  const t = useT();
  const labels = useTypeLabels();
  const [scope, setScope] =
    useState<Pick<MentionScope, 'types' | 'commentSubscribed'>>();
  const [review, setReview] = useState<string>();
  const [expanded, toggle] = useState(false);
  const slot = useContext(ViewSlot);
  const { input, reset: resetSearch } = useInboxSearch(filters.q, (term) =>
    change({ ...filters, q: term || undefined })
  );
  const [generation, reset] = useState(0);
  const clear = useCallback(() => {
    setScope(undefined);
    reset((value) => value + 1);
  }, []);
  useEffect(() => subscribeToChannelUpdates(clear), [clear]);
  const params = new URLSearchParams();
  if (target) params.set('target', target);
  else
    for (const [key, value] of Object.entries(filters))
      if (value) params.set(key, value);
  const relaxed = new URLSearchParams(params);
  relaxed.delete('reply');
  const back = () => (review ? setReview(undefined) : restore());
  return (
    <>
      {slot &&
        commentsEnabled &&
        !target &&
        !review &&
        createPortal(
          <ManageRules
            channel={channel}
            pending={!scope}
            subscribed={!!scope?.commentSubscribed}
          />,
          slot
        )}
      {target || review ? (
        <div className="p-3">
          <button type="button" className={control} onClick={back}>
            {t('back', 'Back')}
          </button>
        </div>
      ) : (
        <div className="flex w-full min-w-0 items-center gap-2 px-4 pt-[13px] pb-2">
          <div className="relative flex min-w-0 flex-1 items-center">
            <FiSearch
              aria-hidden="true"
              className="pointer-events-none absolute start-3 size-4 text-[#686b78] dark:text-zinc-300"
            />
            <input
              type="search"
              className="h-9 w-full min-w-0 rounded-lg bg-[#f5f7f9] ps-9 pe-2 text-[13px] placeholder:text-[#747684] focus:ring-2 focus:ring-btnPrimary dark:bg-newBgColor"
              {...input}
              maxLength={256}
              aria-label={t('social_mentions_search', 'Search mentions')}
              placeholder={t('social_mentions_search', 'Search mentions')}
            />
          </div>
          <FilterButton
            open={expanded}
            toggle={() => toggle((value) => !value)}
          />
        </div>
      )}
      {expanded && !review && (
        <MentionControls
          types={scope?.types ?? []}
          labels={labels}
          filters={filters}
          change={(next) => {
            if (!next.q) resetSearch();
            change(next);
          }}
          dismiss={() => toggle(false)}
        />
      )}
      <div className={review ? 'hidden' : 'min-h-0 flex flex-1 flex-col'}>
        <SWRConfig
          key={params.toString() + ':' + generation}
          value={{ provider: () => new Map() }}
        >
          <MentionList
            setScope={setScope}
            channel={channel}
            clear={clear}
            params={params}
            filters={filters}
            review={setReview}
            change={target ? undefined : change}
          />
        </SWRConfig>
      </div>
      {review && (
        <SWRConfig
          key={'review:' + generation}
          value={{ provider: () => new Map() }}
        >
          <MentionList
            setScope={setScope}
            channel={channel}
            clear={clear}
            params={relaxed}
            filters={{ ...filters, reply: undefined }}
            focusId={review}
          />
        </SWRConfig>
      )}
    </>
  );
}

function MentionList({
  change,
  review,
  focusId,
  channel,
  clear,
  params,
  filters,
  setScope,
}: {
  change?: (filters: MentionFilters) => void;
  review?: (id: string) => void;
  focusId?: string;
  setScope: (value: Pick<MentionScope, 'types' | 'commentSubscribed'>) => void;
  channel: Integrations;
  clear: () => void;
  params: URLSearchParams;
  filters: MentionFilters;
}) {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  const base = '/social-comments/' + channel.id + '/mentions';
  const pages = useCommentPages<SocialMention>(
    base + (params.size ? '?' + params : '')
  );
  const scope = pages.data?.[0] as
    | (NonNullable<typeof pages.data>[number] & MentionScope)
    | undefined;
  useEffect(() => {
    if (scope || pages.error)
      setScope({
        types: scope?.types ?? [],
        commentSubscribed: scope?.commentSubscribed,
      });
  }, [scope, pages.error, setScope]);
  const hasTags = scope?.directory && (!filters.type || filters.type === 'tag');
  const tags = useCommentPages<SocialMention>(
    base + '?source=directory' + (params.size ? '&' + params : ''),
    hasTags ? undefined : null,
    scope?.generation
  );
  const context = new Map(tags.rows.map((row) => [row.reference, row]));
  const mentions = pages.rows.map((row) => {
    const tag = context.get(row.reference);
    // A tag may supply the cover, never the text or author of an unknown comment.
    if (!tag) return row;
    return {
      ...row,
      media: row.media ?? tag.media,
      permalink: row.permalink ?? tag.permalink,
      ...(row.type === 'caption' && {
        text: row.text ?? tag.text,
        author: row.author ?? tag.author,
      }),
    };
  });
  const rows = [...mentions, ...(hasTags ? tags.rows : [])].sort((a, b) => {
    const diff =
      Date.parse(a.publishedAt ?? '') - Date.parse(b.publishedAt ?? '');
    return (filters.order === 'oldest' ? 1 : -1) * (diff || 0);
  });
  // A separate caption, post or tag with the same reference can supply
  // original post context. Keep its author distinct from the commenter.
  const originals = new Map(context);
  for (const row of mentions) {
    if (!row.reference || row.type === 'comment' || !(row.text || row.author))
      continue;
    // A direct post or caption takes precedence over a tag, in either sort order.
    if (row.type !== 'tag' || !originals.has(row.reference)) {
      originals.set(row.reference, row);
    }
  }
  const loading = pages.isValidating || tags.isValidating;
  const hasNext = !!pages.cursor || !!tags.cursor;
  const { mutate: reload } = pages;
  const { mutate: reloadTags } = tags;
  const refresh = useCallback(
    () => Promise.all([reload(), ...(hasTags ? [reloadTags()] : [])]),
    [reload, reloadTags, hasTags]
  );
  useCommentEvents(channel.id, scope?.version, refresh, clear, true);
  const selection = useMentionSelection(
    channel.id,
    params.has('target') ? undefined : scope,
    filters,
    rows,
    hasNext,
    refresh,
    clear
  );
  const order = useMentionOrder(channel.id);
  const handling = useHandling(channel.id, true);
  const generation = scope?.actionGeneration ?? scope?.generation;
  const warning = t(
    'social_comments_check_handling',
    'Reply sent. Check the handling status before continuing.'
  );
  const [notice, announce] = useState(focusId ? warning : '');
  const [focus, move] = useState(focusId);
  // A newer media tag may precede the first archived result.
  const awaitingTags = hasTags && !tags.data && !tags.error;
  const [selected, select] = useInboxItem(
    awaitingTags ? [] : rows,
    focusId ?? params.get('target') ?? undefined
  );
  useAdjacent(rows, selected, select);
  useEffect(() => {
    if (!focus || !list.current) return;
    const row = Array.from(list.current.querySelectorAll('article')).find(
      (entry) => entry.dataset.mention === focus
    );
    if (!row) return;
    select(focus);
    row.focus();
    row.scrollIntoView?.({ block: 'nearest' });
    move(undefined);
  }, [focus, rows, select]);
  const [destination, seek] = useState<{
    remaining: string[];
    loaded: Set<string>;
  }>();
  const candidates = new Set(
    rows.filter((row) => !row.handled).map((row) => row.id)
  );
  // Preserve the pre-send order across refreshes. A live tag can only
  // become a candidate once paging discovers it. Never jump backwards to
  // an earlier loaded mention just because the completed row disappeared.
  const next =
    destination &&
    (destination.remaining.find((id) => candidates.has(id)) ??
      rows.find(
        (row) =>
          !row.handled &&
          !destination.loaded.has(row.id) &&
          (!scope?.generation || row.type === 'tag')
      )?.id);
  const failed = !!(pages.error || tags.error);
  const waiting =
    !!destination && !loading && !failed && !selection.active && !next;
  if (destination && !loading) {
    if (selection.active || failed || next || !hasNext) {
      seek(undefined);
      if (!selection.active) {
        if (next) move(next);
        else
          announce(
            failed
              ? warning
              : t(
                  'social_mentions_end',
                  'No more unhandled mentions in this queue.'
                )
          );
      }
    }
  }
  useEffect(() => {
    if (!waiting) return;
    if (pages.cursor) void pages.setSize(pages.next);
    else if (tags.cursor) void tags.setSize(tags.next);
  }, [waiting, pages, tags]);
  const advance: Advance | undefined =
    generation && scope?.manage
      ? {
          async prepare(id) {
            announce('');
            const loaded = rows.map((row) => row.id);
            const remaining = loaded.slice(loaded.indexOf(id) + 1);
            // An archived next item can be beyond the loaded page. Capture
            // identities before handling removes this row from the filter.
            if (scope.generation && pages.cursor) {
              const query = new URLSearchParams(params);
              query.set('generation', scope.generation);
              const full = await order.trigger(query.toString());
              const known = new Set(loaded);
              const last = pages.rows.at(-1)?.id;
              remaining.push(
                ...full
                  .slice(full.indexOf(last!) + 1)
                  .filter((id) => !known.has(id))
              );
            }
            return { generation, remaining };
          },
          async finish(item, draft) {
            const { generation, remaining } = draft.completion!;
            try {
              const { skipped } = await handling.trigger({
                generation,
                handled: true,
                items: [
                  {
                    mentionId: item.id,
                    lastSeenVisitorCommentId: draft.lastSeenVisitorCommentId,
                  },
                ],
              });
              const result = await refresh();
              if (!list.current) return;
              const matches = result.flatMap((chain) =>
                (chain ?? []).flatMap((page) => page.rows)
              );
              if (skipped) {
                if (
                  filters.reply &&
                  !matches.some((row) => row.id === item.id) &&
                  review
                )
                  review(item.id);
                else {
                  announce(warning);
                  move(item.id);
                }
                return;
              }
              seek({ remaining, loaded: new Set(rows.map((row) => row.id)) });
            } catch (error) {
              announce(warning);
              if (
                error instanceof Response &&
                [403, 409].includes(error.status)
              )
                clear();
            }
          },
        }
      : undefined;
  const error = pages.error ?? tags.error;
  const unavailable = t(
    'social_mentions_missing',
    'This mention is unavailable or has not synced yet.'
  );
  if (
    error?.status === 404 &&
    (params.has('target') || filters.type === 'comment')
  )
    return <ListState message={unavailable} />;
  if (error?.status === 409)
    return (
      <div className="min-w-0 flex-1 p-4">
        <ReconnectChannel
          channel={channel}
          purpose="social-comments"
          message={t(
            'social_mentions_consent',
            'Allow access to read mentions on this channel.'
          )}
        />
      </div>
    );
  if (error instanceof BusinessRoleError) return <DirectPageAccess />;
  if (error?.status === 403)
    return (
      <ListState
        message={t(
          'social_comments_denied',
          'Ask a workspace administrator for access to this channel.'
        )}
      />
    );
  if (error?.status === 412 && channel.identifier === 'tiktok-business')
    return (
      <ListState
        message={t(
          'social_mentions_tiktok_disabled',
          'TikTok mentions are disabled.'
        )}
      />
    );
  if (error?.status === 422)
    return (
      <ListState
        message={
          channel.identifier === 'tiktok-business'
            ? t(
                'social_mentions_tiktok_ineligible',
                'TikTok mentions require advanced access or a verified business account.'
              )
            : t(
                'social_mentions_ineligible',
                'This account is not eligible for mentions.'
              )
        }
      />
    );

  return (
    <>
      {notice && (
        <p role="status" className="px-4 py-2 text-sm">
          {notice}
        </p>
      )}
      {scope?.manage === false && (
        <div className="px-4 pb-2 text-sm">
          <p>
            {t(
              'social_mentions_read_only',
              'You can only view mentions on this channel.'
            )}
          </p>
          {scope.needsManagementConsent && (
            <ReconnectChannel
              inline
              channel={channel}
              purpose="social-comments"
            />
          )}
        </div>
      )}
      {(change || selection.enabled) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-newTableBorder px-4 pb-2.5">
          {change && <MentionSort filters={filters} change={change} />}
          {selection.enabled && <SelectionToolbar selection={selection} />}
        </div>
      )}
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto">
        {scope?.needsCommentConsent && (
          <p className="p-4 text-sm">
            {t(
              'social_mentions_tiktok_comments',
              'Allow comment access to see mentions in comments.'
            )}{' '}
            <ReconnectChannel
              inline
              channel={channel}
              purpose="social-comments"
            />
          </p>
        )}
        {rows.map((item, index) => (
          <MentionCard
            key={item.id}
            item={item}
            source={
              item.type === 'comment' && item.reference
                ? originals.get(item.reference)
                : undefined
            }
            open={selected === item.id}
            choose={select}
            q={filters.q}
            handle={scope?.handle || channel.name}
            channel={channel}
            scope={scope}
            advance={advance}
            refresh={refresh}
            choice={
              selection.active
                ? {
                    selected: selection.selected(selection.items[index]),
                    toggle: () => selection.toggle(selection.items[index]),
                    pending: selection.isMutating,
                  }
                : undefined
            }
            clear={clear}
          />
        ))}
        {error && (
          <ListState
            message={t('social_mentions_failed', 'Could not load mentions.')}
            retry={pages.error ? pages.retry : tags.retry}
          />
        )}
        {!error && !loading && !hasNext && !rows.length && (
          <ListState
            message={
              params.has('target')
                ? unavailable
                : params.size
                ? t(
                    'social_mentions_filtered',
                    'No mentions match these filters.'
                  )
                : t('social_mentions_empty', 'No mentions yet.')
            }
          />
        )}
        {loading && <ListState />}
        {pages.cursor &&
          !pages.isValidating &&
          !pages.error &&
          (scope?.generation ? (
            <Sentinel
              key={pages.next}
              root={list}
              next={pages.next}
              setSize={pages.setSize}
            />
          ) : (
            <button
              className={control}
              type="button"
              onClick={() => pages.setSize(pages.next)}
            >
              {t('load_more', 'Load more')}
            </button>
          ))}
        {tags.cursor && !tags.isValidating && !tags.error && (
          <button
            className={control}
            type="button"
            onClick={() => tags.setSize(tags.next)}
          >
            {t('load_more', 'Load more')} ·{' '}
            {t('social_mentions_tag', 'Media tag')}
          </button>
        )}
      </div>
    </>
  );
}

function Highlight({
  body,
  handle,
  q,
}: {
  body: string;
  handle?: string;
  q?: string;
}) {
  const text = body.toLowerCase();
  const marks = [q, handle && '@' + handle.replace(/^@/, '')]
    .flatMap((value) => {
      if (!value) return [];
      const start = text.indexOf(value.toLowerCase());
      return start < 0 ? [] : [{ start, end: start + value.length }];
    })
    .sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let next = 0;
  for (const { start, end } of marks) {
    if (end <= next) continue;
    if (start > next) parts.push(body.slice(next, start));
    parts.push(
      <mark
        key={start}
        className="rounded-sm bg-amber-200/80 font-semibold text-zinc-900"
      >
        {body.slice(Math.max(start, next), end)}
      </mark>
    );
    next = end;
  }
  return (
    <bdi>
      {parts}
      {body.slice(next)}
    </bdi>
  );
}

function useTypeLabels(): Record<MentionType, string> {
  const t = useT();
  return {
    comment: t('social_mentions_comment', 'Comment mention'),
    caption: t('social_mentions_caption', 'Caption mention'),
    post: t('social_mentions_post', 'Post mention'),
    tag: t('social_mentions_tag', 'Media tag'),
  };
}

function MentionCard({
  source,
  open,
  choose,
  channel,
  refresh,
  clear,
  item,
  choice,
  scope,
  advance,
  handle,
  q,
}: {
  source?: SocialMention;
  open: boolean;
  choose: (id?: string) => void;
  scope?: MentionScope & { generation?: string };
  advance?: Advance;
  choice?: { selected: boolean; toggle: () => void; pending: boolean };
  channel: Integrations;
  refresh: () => Promise<unknown>;
  clear: () => void;
  item: SocialMention;
  handle?: string;
  q?: string;
}) {
  const t = useT();
  const types = useTypeLabels();
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const date = item.publishedAt && new Date(item.publishedAt);
  const media = item.media?.some((entry) => entry.url || entry.thumbnail)
    ? item.media.filter((entry) => entry.url || entry.thumbnail)
    : source?.media?.filter((entry) => entry.url || entry.thumbnail);
  const excerptId = useId();
  const label = types[item.type];
  const name = item.author || label;
  const trigger = useRef<HTMLButtonElement>(null);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const relativeDay =
    date &&
    (date.toDateString() === today.toDateString()
      ? 0
      : date.toDateString() === yesterday.toDateString()
      ? -1
      : undefined);
  const time = date && Number.isFinite(date.getTime()) && (
    <time
      className="ms-auto shrink-0 text-xs tabular-nums text-[#686b78] dark:text-zinc-400"
      dateTime={date.toISOString()}
      title={date.toLocaleString(locale)}
    >
      {relativeDay !== undefined &&
        new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
          relativeDay,
          'day'
        ) + ' '}
      {date.toLocaleString(locale, {
        ...(relativeDay === undefined && {
          month: 'short' as const,
          day: 'numeric' as const,
        }),
        hour: '2-digit',
        minute: '2-digit',
      })}
    </time>
  );
  const avatar = (large = false, author = item.author) => (
    <span
      aria-hidden="true"
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-[#f3f0ff] font-semibold text-btnPrimary dark:bg-violet-950 dark:text-violet-300',
        large ? 'size-[37px] text-[13px]' : 'size-[26px] text-[11px]'
      )}
    >
      {Array.from(author || '@')[0]?.toUpperCase()}
    </span>
  );
  // A caption or media tag is the post itself. A comment can only use
  // the text of a separate post with the same provider reference.
  const comment = item.type === 'comment';
  const originalText = postText({
    caption: comment ? source?.text : item.text,
  });
  const separateTitle = comment || !!originalText.body;
  const excerpt =
    (!comment && originalText.body) ||
    item.text?.trim() ||
    (media?.length ? t('media', 'Media') : '');
  const title = separateTitle ? originalText.title : '';
  const summary = (
    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span
        id={excerpt ? undefined : excerptId}
        className="flex items-center gap-2"
      >
        {avatar()}
        {item.author && (
          <strong className="min-w-0 truncate">
            <Highlight body={item.author} q={q} />
          </strong>
        )}
        <span className="shrink-0 rounded bg-black/[0.04] px-1.5 py-0.5 text-[11px] text-[#686b78] dark:bg-white/10 dark:text-zinc-300">
          {label}
        </span>
        {time}
      </span>
      {excerpt && (
        <span className="flex min-w-0 items-center gap-1.5">
          {!title && <InboxThumbnail media={media} />}
          <span id={excerptId} className="line-clamp-2 leading-[21px]">
            <Highlight body={excerpt} q={q} />
          </span>
        </span>
      )}
      {(title || item.handled) && (
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-[#686b78] dark:text-zinc-400">
          {title && (
            <>
              <InboxThumbnail media={media} />
              <bdi className="truncate">
                <Highlight body={title} q={q} />
              </bdi>
            </>
          )}
          {item.handled && (
            <span className="ms-auto shrink-0 text-emerald-700 dark:text-emerald-300">
              {t('social_comments_handled', 'Handled')}
            </span>
          )}
        </span>
      )}
      {item.handled === false && (
        <span className="sr-only">
          {t('social_comments_unhandled', 'Unhandled')}
        </span>
      )}
    </span>
  );
  const hasSource = !!(source?.author || source?.text);
  const showOriginal =
    item.type === 'comment' && (hasSource || !!media?.length);
  const permalink = item.permalink ?? source?.permalink;
  const original = permalink && (
    <a
      className="inline-flex items-center gap-1 font-semibold text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
      target="_blank"
      rel="noopener noreferrer"
      href={permalink}
    >
      {t('social_comments_original', 'View original')}
      <FiArrowUpRight aria-hidden="true" />
    </a>
  );
  return (
    <article
      tabIndex={-1}
      aria-labelledby={excerptId}
      data-mention={item.id}
      className="border-b border-newTableBorder text-sm [overflow-wrap:anywhere]"
    >
      {choice ? (
        <label className="flex cursor-pointer items-center gap-2 px-4 py-3.5 hover:bg-boxHover">
          <input
            type="checkbox"
            className="size-4 accent-btnPrimary"
            aria-label={name}
            checked={choice.selected}
            onChange={choice.toggle}
            disabled={choice.pending}
          />
          {summary}
        </label>
      ) : (
        <button
          type="button"
          ref={trigger}
          aria-pressed={open}
          onClick={() => choose(item.id)}
          className={clsx(
            'flex w-full border-s-[3px] py-3.5 ps-[14px] pe-[17px] text-start focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary',
            open
              ? 'border-s-btnPrimary bg-[#f3f0ff] dark:bg-violet-950/50'
              : 'border-s-transparent hover:bg-boxHover'
          )}
        >
          {summary}
        </button>
      )}
      {open && (
        <section
          aria-label={label}
          className={clsx(
            'absolute inset-y-0 start-[var(--queue)] end-0 flex min-w-0 flex-col overflow-y-auto bg-newBgColorInner [@media(max-width:760px)]:start-0 [@media(max-width:760px)]:z-10',
            choice && '[@media(max-width:760px)]:hidden'
          )}
        >
          <header className="flex min-h-[58px] shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 border-b border-newTableBorder px-6 py-2 text-[13px] [@media(max-width:1024px)]:px-4">
            <button
              type="button"
              aria-label={t('back', 'Back')}
              className="hidden rounded p-1.5 hover:bg-boxHover [@media(max-width:760px)]:inline-flex"
              onClick={() => {
                choose();
                trigger.current?.focus({ preventScroll: true });
              }}
            >
              <FiArrowLeft aria-hidden="true" />
            </button>
            <h2 className="me-auto text-[15px] font-semibold">{label}</h2>
            {!choice && scope?.manage && (
              <MentionActions
                channel={channel}
                scope={scope}
                item={item}
                refresh={refresh}
                clear={clear}
              />
            )}
            {original}
          </header>
          <div className="flex min-h-[42px] shrink-0 flex-wrap items-center justify-end gap-4 border-b border-newTableBorder px-6 py-1.5 text-[13px] text-[#686b78] empty:hidden dark:text-zinc-300 [@media(max-width:1024px)]:px-4">
            {scope?.manage && (
              <MentionReactions
                channel={channel}
                scope={scope}
                item={item}
                refresh={refresh}
                clear={clear}
              />
            )}
          </div>
          <div className="min-h-[124px] flex-1 space-y-6 overflow-y-auto p-6 [@media(max-width:1024px)]:p-4">
            {showOriginal && (
              <div className="flex flex-wrap items-start gap-[18px] border-b border-newTableBorder pb-6">
                {!!media?.length && <Cover items={media} variant="mention" />}
                {hasSource && (
                  <div className="min-w-[min(100%,170px)] flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {source?.author && (
                        <strong>
                          <bdi>{source.author}</bdi>
                        </strong>
                      )}
                      <span className="text-xs text-[#686b78] dark:text-zinc-400">
                        {t('social_comments_source_post', 'Original post')}
                      </span>
                    </div>
                    {originalText.title && (
                      <h3 className="text-base font-semibold">
                        <PostTitle permalink={permalink}>
                          <bdi>{originalText.title}</bdi>
                        </PostTitle>
                      </h3>
                    )}
                    {originalText.body && (
                      <p className="whitespace-pre-wrap text-[15px] leading-[25px]">
                        <bdi>{originalText.body}</bdi>
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-start gap-4">
              {!showOriginal && !!media?.length && (
                <Cover items={media} variant="mention" />
              )}
              <div className="flex min-w-[min(100%,190px)] flex-1 items-start gap-3">
                {avatar(true)}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>
                      <bdi>{name}</bdi>
                    </strong>
                    {time}
                  </div>
                  {!comment && title && (
                    <h3 className="mt-2.5 text-base font-semibold">
                      <PostTitle permalink={permalink}>
                        <Highlight body={title} handle={handle} q={q} />
                      </PostTitle>
                    </h3>
                  )}
                  {excerpt && (
                    <p className="mt-2 whitespace-pre-wrap text-[15px] leading-[25px]">
                      <Highlight body={excerpt} handle={handle} q={q} />
                    </p>
                  )}
                </div>
              </div>
            </div>
            {item.responses?.map((response) => {
              const at = response.publishedAt && new Date(response.publishedAt);
              return (
                <div
                  key={response.id}
                  className="ms-12 flex items-start gap-3 border-s-2 border-newTableBorder ps-4 [@media(max-width:760px)]:ms-4"
                >
                  {avatar(false, response.author || channel.name)}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>
                        <Highlight
                          body={response.author || channel.name}
                          q={q}
                        />
                      </strong>
                      <span className="rounded bg-violet-50 px-1.5 text-xs text-btnPrimary dark:bg-violet-950 dark:text-violet-300">
                        {t('social_comments_public_reply', 'Public reply')}
                      </span>
                      {at && Number.isFinite(at.getTime()) && (
                        <time
                          dateTime={at.toISOString()}
                          className="ms-auto text-xs text-[#686b78] dark:text-zinc-400"
                        >
                          {at.toLocaleString(locale, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </time>
                      )}
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-[15px] leading-[25px]">
                      <Highlight body={response.text} handle={handle} q={q} />
                    </p>
                  </div>
                </div>
              );
            })}
            {item.type === 'comment' && (
              <p className="pt-1 text-xs leading-5 text-[#686b78] dark:text-zinc-400">
                {t(
                  'social_mentions_context',
                  'Only the mention and your replies are shown here. See the original post for the full discussion.'
                )}
              </p>
            )}
          </div>
          {item.canReply ? (
            <MentionComposer
              advance={advance}
              channel={channel}
              item={item}
              refresh={refresh}
              clear={clear}
            />
          ) : (
            <footer className="flex shrink-0 items-center gap-2 border-t border-newTableBorder px-6 py-4 text-[13px] text-[#686b78] dark:text-zinc-300">
              {permalink ? (
                <a
                  href={permalink}
                  className="inline-flex items-center gap-1 text-btnPrimary hover:underline dark:text-violet-300"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('social_mentions_external', 'Reply on the platform')}
                  <FiArrowUpRight aria-hidden="true" />
                </a>
              ) : (
                <span>
                  {t('social_mentions_external', 'Reply on the platform')}
                </span>
              )}
            </footer>
          )}
        </section>
      )}
    </article>
  );
}
