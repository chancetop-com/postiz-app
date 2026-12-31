import { FiFilter, FiSearch, FiX } from '@meronex/icons/fi';
import { FilterDialog } from './inbox.dialog';
import { HandlingSelect, InboxSelect } from './comment.order';
import {
  createContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
} from 'react';
import { useDebouncedCallback } from 'use-debounce';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import type {
  CommentQuery,
  CommentSort,
  Interaction,
  Discussion,
  SocialPost,
} from '@gitroom/helpers/utils/social-comments';

// Keep the raw input (including IME composition) separate from the applied
// query. A pending edit always merges into the latest sort and filters.
export function useInboxSearch(query = '', apply: (term: string) => void) {
  const [draft, setDraft] = useState({ query, text: query });
  const composing = useRef(false);
  const submit = useDebouncedCallback((text: string) => {
    const term = text.trim();
    setDraft({ query: term, text });
    apply(term);
  }, 300);
  useEffect(() => () => submit.cancel(), [query, submit]);

  function edit(text: string) {
    const term = text.trim();
    setDraft({ query, text });
    if (composing.current || term === query || !term) {
      submit.cancel();
      if (!composing.current && !term && query) apply('');
      return;
    }
    submit(text);
  }

  const input = {
    value: draft.query === query ? draft.text : query,
    onCompositionStart: () => {
      composing.current = true;
      submit.cancel();
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      composing.current = false;
      edit(event.currentTarget.value);
    },
    onChange: (event: ChangeEvent<HTMLInputElement>) =>
      edit(event.currentTarget.value),
    onBlur: () => submit.flush(),
  };

  function reset() {
    submit.cancel();
    composing.current = false;
    setDraft({ query: '', text: '' });
  }
  return { input, reset };
}

export function queryString(query: CommentQuery, post?: string) {
  const params = new URLSearchParams();
  if (post) params.set('post', post);
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value);
  }
  return params.size ? '?' + params : '';
}

export type FilterLabels = { commenter?: string; postId?: string };
export const FilterContext = createContext<{
  channelId: string;
  generation: string;
  version?: string;
  announce: (message?: string) => void;
  review: (
    target: { postId: string; rootId: string; replyId: string },
    message: string,
    detailSort?: CommentSort
  ) => void;
  visibility?: CommentQuery['visibility'];
  visit: (
    item: Interaction,
    commenter: string,
    name: string,
    opener: HTMLElement | null
  ) => void;
  byAuthor: (id: string, label: string) => void;
  byPost: (post: SocialPost) => void;
} | null>(null);

function useMuteLabels() {
  const t = useT();
  return {
    muted: t('social_comments_muted_only', 'Muted only'),
    unmuted: t('social_comments_unmuted_only', 'Unmuted only'),
  };
}

export function Visibility({
  facebook,
  query,
  apply,
}: {
  facebook?: boolean;
  query: CommentQuery;
  apply: (next: CommentQuery) => void;
}) {
  const t = useT();
  const title = t('social_comments_visibility', 'Visibility');
  const muteTitle = t('social_comments_mute_filter', 'Muted posts');
  const labels = useMuteLabels();
  return (
    <>
      <label>
        {title}
        <InboxSelect
          aria-label={title}
          value={query.visibility ?? ''}
          onChange={(event) =>
            apply({
              ...query,
              visibility: (event.target.value ||
                undefined) as CommentQuery['visibility'],
            })
          }
        >
          <option value="">
            {t('social_comments_not_hidden', 'Not hidden')}
          </option>
          <option value="hidden">
            {t('social_comments_page_hidden', 'Hidden')}
          </option>
          {facebook && (
            <option value="blocked">
              {t('social_comments_blocked_users', 'Blocked users')}
            </option>
          )}
          <option value="all">
            {t('social_comments_all_visibility', 'All visibility states')}
          </option>
        </InboxSelect>
      </label>
      <label>
        {muteTitle}
        <InboxSelect
          aria-label={muteTitle}
          value={query.mute ?? 'all'}
          onChange={(event) =>
            apply({
              ...query,
              mute:
                event.target.value === 'all'
                  ? undefined
                  : (event.target.value as CommentQuery['mute']),
            })
          }
        >
          <option value="all">{t('all', 'All')}</option>
          {Object.entries(labels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </InboxSelect>
      </label>
    </>
  );
}

export function FilterButton({
  open,
  toggle,
}: {
  open: boolean;
  toggle: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-newTableBorder px-2.5 text-[13px] font-semibold hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary aria-expanded:text-btnPrimary dark:aria-expanded:text-violet-300"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={toggle}
    >
      <FiFilter aria-hidden="true" size={14} />
      {t('filter', 'Filter')}
    </button>
  );
}

export function CommentFilters({
  facebook,
  byPost,
  query,
  apply,
  total,
  labels,
}: {
  query: CommentQuery;
  facebook?: boolean;
  labels: FilterLabels;
  byPost?: boolean;
  apply: (query: CommentQuery) => void;
  total?: number;
}) {
  const t = useT();
  const { input, reset } = useInboxSearch(query.q, (term) =>
    apply({ ...query, q: term || undefined })
  );
  const [open, toggle] = useState(false);
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const replies = useReplyStatus();
  const outcomes = {
    public_failed: t(
      'social_comments_run_public_failed',
      'Public reply failed'
    ),
    private_failed: t(
      'social_comments_run_private_failed',
      'Private message failed'
    ),
    waiting: t('run_waiting', 'Waiting'),
    skipped: t('run_skipped', 'Skipped'),
  };
  const origins = {
    manual: t('social_comments_manual', 'Manual'),
    automated: t('social_comments_automated', 'Automated'),
  };
  const label = byPost
    ? t('social_comments_post_search', 'Search posts, comments or authors')
    : t('social_comments_search', 'Search comments');
  const active: { key: keyof CommentQuery; value: string }[] = [];
  if (query.q) active.push({ key: 'q', value: query.q });
  if (query.handling)
    active.push({
      key: 'handling',
      value:
        query.handling === 'handled'
          ? t('social_comments_handled', 'Handled')
          : t('social_comments_unhandled', 'Unhandled'),
    });
  const muteLabels = useMuteLabels();
  if (query.mute && query.mute !== 'all')
    active.push({ key: 'mute', value: muteLabels[query.mute] });
  if (query.visibility)
    active.push({
      key: 'visibility',
      value:
        query.visibility === 'blocked'
          ? t('social_comments_blocked_users', 'Blocked users')
          : query.visibility === 'hidden'
          ? t('social_comments_page_hidden', 'Hidden')
          : t('social_comments_all_visibility', 'All visibility states'),
    });
  if (query.reply) active.push({ key: 'reply', value: replies[query.reply] });
  if (query.automation)
    active.push({ key: 'automation', value: outcomes[query.automation] });
  if (query.origin)
    active.push({ key: 'origin', value: origins[query.origin] });
  if (query.commenter)
    active.push({
      key: 'commenter',
      value: labels.commenter ?? query.commenter,
    });
  if (query.postId)
    active.push({ key: 'postId', value: labels.postId ?? query.postId });
  if (query.from)
    active.push({
      key: 'from',
      value: t('social_comments_since', 'From {{date}}', {
        date: new Date(query.from).toLocaleDateString(language),
      }),
    });
  if (query.to)
    active.push({
      key: 'to',
      value: t('social_comments_until', 'Through {{date}}', {
        date: new Date(query.to).toLocaleDateString(language),
      }),
    });
  return (
    <>
      <div className="flex w-full min-w-0 items-center gap-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <FiSearch
            aria-hidden="true"
            className="pointer-events-none absolute start-3 size-4 text-[#686b78] dark:text-zinc-300"
          />
          <input
            type="search"
            className="h-9 w-full min-w-0 rounded-lg bg-[#f5f7f9] ps-9 pe-2 text-[13px] placeholder:text-[#747684] focus:ring-2 focus:ring-btnPrimary dark:bg-newBgColor"
            maxLength={1024}
            placeholder={label}
            aria-label={label}
            {...input}
          />
        </div>
        <FilterButton open={open} toggle={() => toggle(!open)} />
      </div>
      {total !== undefined && (
        <span
          role="status"
          className={
            query.q || active.length
              ? 'text-xs text-[#686b78] dark:text-zinc-300'
              : 'sr-only'
          }
        >
          {t(
            'social_comments_results',
            total === 1 ? '{{value}} result' : '{{value}} results',
            { count: total, value: total.toLocaleString(language) }
          )}
        </span>
      )}
      {open && (
        <FilterDialog
          kind="comments"
          query={query}
          apply={(next) => {
            if (!next.q) reset();
            apply(next);
          }}
          dismiss={() => toggle(false)}
        >
          {(query, apply) => (
            <>
              <HandlingSelect
                value={query.handling}
                onChange={(handling) => apply({ ...query, handling })}
              />
              <Visibility facebook={facebook} query={query} apply={apply} />
              <label>
                {t('social_comments_reply_status', 'Reply status')}
                <InboxSelect
                  value={query.reply ?? ''}
                  onChange={(e) =>
                    apply({
                      ...query,
                      reply: (e.target.value ||
                        undefined) as CommentQuery['reply'],
                    })
                  }
                >
                  <option value="">{t('all', 'All')}</option>
                  {Object.entries(replies).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </InboxSelect>
              </label>
              <label>
                {t('social_comments_origin', 'Reply origin')}
                <InboxSelect
                  value={query.origin ?? ''}
                  onChange={(e) =>
                    apply({
                      ...query,
                      origin: (e.target.value ||
                        undefined) as CommentQuery['origin'],
                    })
                  }
                >
                  <option value="">{t('all', 'All')}</option>
                  {Object.entries(origins).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </InboxSelect>
              </label>
              <label>
                {t('social_comments_run_outcome', 'Automation outcome')}
                <InboxSelect
                  value={query.automation ?? ''}
                  onChange={(e) =>
                    apply({
                      ...query,
                      automation: (e.target.value ||
                        undefined) as CommentQuery['automation'],
                    })
                  }
                >
                  <option value="">{t('all', 'All')}</option>
                  {Object.entries(outcomes).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </InboxSelect>
              </label>
            </>
          )}
        </FilterDialog>
      )}
      {!!active.length && (
        <div className="flex min-w-0 items-center gap-2 basis-full order-1 overflow-x-auto py-1">
          {active.map(({ key, value }) => (
            <button
              type="button"
              key={key}
              className="inline-flex h-[26px] max-w-44 shrink-0 items-center justify-center gap-1.5 rounded-full border border-newTableBorder px-2.5 text-xs hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
              aria-label={t('social_comments_remove', 'Remove {{value}}', {
                value,
              })}
              onClick={() => apply({ ...query, [key]: undefined })}
            >
              <bdi className="truncate">{value}</bdi>
              <FiX size={14} className="shrink-0" aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            className="inline-flex h-[26px] shrink-0 items-center text-xs text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
            onClick={() => {
              reset();
              apply({});
            }}
          >
            {t('direct_messages_clear_filters', 'Clear filters')}
          </button>
        </div>
      )}
    </>
  );
}

export function useReplyStatus() {
  const t = useT();
  return {
    needs: t('social_comments_needs', 'Needs reply'),
    unanswered: t('social_comments_unanswered', 'Unanswered'),
    answered: t('social_comments_answered', 'Answered'),
    followup: t('social_comments_followup', 'New follow-up'),
    channel: t('social_comments_by_channel', 'Posted by the channel'),
    unknown: t('social_comments_reply_unknown', 'Unknown'),
  };
}

export function Activity({
  item,
  badge,
  timeOnly,
}: {
  item: Discussion | SocialPost;
  badge?: boolean;
  timeOnly?: boolean;
}) {
  const t = useT();
  const labels = useReplyStatus();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const status =
    'replyStatus' in item && item.replyStatus && item.replyStatus !== 'unknown'
      ? item.replyStatus
      : undefined;
  if (badge) {
    if (!status) return null;
    const color =
      status === 'followup'
        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
        : status === 'answered'
        ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
        : 'bg-[#ede9ff] text-[#5935b9] dark:bg-violet-900 dark:text-violet-200';
    return (
      <span
        className={
          'shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-4 ' +
          color
        }
      >
        {labels[status]}
      </span>
    );
  }
  const visibleStatus = timeOnly ? undefined : status;
  if (!visibleStatus && !item.lastActivityAt) return null;
  return (
    <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {visibleStatus && (
        <span className="font-semibold">{labels[visibleStatus]}</span>
      )}
      {item.lastActivityAt && (
        <time className="opacity-80" dateTime={item.lastActivityAt}>
          {t('social_comments_last_activity', 'Last activity {{time}}', {
            time: new Date(item.lastActivityAt).toLocaleString(language, {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          })}
        </time>
      )}
    </span>
  );
}
