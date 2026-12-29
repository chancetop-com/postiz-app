'use client';

import { MuteScope } from './comment.mute';
import {
  ModerationPreview,
  useModerationPreview,
  usePreview,
  usePreviewReplies,
  useVisibleReplies,
} from './use.moderation.preview';
import { FilterDialog } from './inbox.dialog';
import { ManageRules } from './comment.rules';
import { DirectPageAccess } from './direct.page.access';
import { QueueNavigation, useNavigation } from './comment.navigation';
import { FiLayers } from '@meronex/icons/fi';
import { InboxTabs, ViewActions } from './mentions';

import { subscribeToChannelUpdates } from '@gitroom/frontend/components/launches/channel.popup';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import {
  type CommentQuery,
  type CommentTarget,
  type CommentSort,
  type SocialCommentFeatures,
  socialCommentViews,
  commentSorts,
} from '@gitroom/helpers/utils/social-comments';
import {
  FilterContext,
  type FilterLabels,
  CommentFilters,
  FilterButton,
  Visibility,
  queryString,
  Activity,
} from './comment.filters';
import {
  useSentReply,
  useAdjacent,
  CommentDrafts,
  PublicConversation,
  ReplyButton,
} from './comment.composer';
import {
  Cover,
  PostSummary,
  postText,
  CommentCounts,
  hasNonVisibleComments,
} from './post.summary';
import { CommentRun } from './comment.run';
import { Message } from './comment.message';
import { ChevronRightIcon } from '@gitroom/frontend/components/ui/icons';
import {
  PostDirectory,
  PostDetail,
  type PostTarget,
  useLocate,
} from './post.directory';
import { SWRConfig } from 'swr';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import {
  Channels,
  useInboxChannels,
} from '@gitroom/frontend/components/ui/channels';
import {
  ListState,
  Sentinel,
} from '@gitroom/frontend/components/collaboration/paginated.list';
import { AccessReason } from '@gitroom/frontend/components/ui/access.reason';
import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import type {
  Discussion,
  SocialPost,
  SocialComment,
} from '@gitroom/helpers/utils/social-comments';
import {
  DiscussionChoice,
  SelectionToolbar,
  useDiscussionSelection,
} from './discussion.selection';
import { useAdvance, type AdvanceHold } from './discussion.advance';
import { HandlingAction } from './discussion.handling';
import { CommentOrder, HandlingSelect } from './comment.order';
import { TikTokAccess } from './tiktok.access';
import { useCommentEvents } from './use.comment.events';
import {
  BusinessRoleError,
  useCommentPages,
  useInboxItem,
} from './use.comment.pages';

type InboxProps = {
  features: SocialCommentFeatures & { alerts: boolean };
};
type InboxChannel = Integrations & { socialComments?: boolean };

function channelViews(channel: InboxChannel, features: InboxProps['features']) {
  if (channel.identifier === 'tiktok-business' && !channel.socialComments)
    return { commentsEnabled: false, mentionsEnabled: false };
  return socialCommentViews(channel.identifier, features);
}

export function SocialComments({ features }: InboxProps) {
  const user = useUser();
  if (!user?.orgId) return null;
  return (
    <SWRConfig
      key={user.id + ':' + user.orgId}
      value={{ provider: () => new Map(), shouldRetryOnError: false }}
    >
      <div className="relative min-h-0 min-w-0 flex-1 overflow-clip bg-newBgColorInner text-[#191923] dark:text-newTextColor">
        <div className="absolute inset-0 flex mobile:flex-col">
          <CommentDrafts>
            <Inbox features={features} />
          </CommentDrafts>
        </div>
      </div>
    </SWRConfig>
  );
}

function readCommentLink() {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const target = params.get('target');
  const channel = params.get('channel');
  if (target && channel)
    return { target, channel, mentions: params.get('view') === 'mentions' };
  const generation = params.get('generation');
  if (channel && generation && params.get('handling') === 'unhandled')
    return { channel, alertGeneration: generation };
}

function Inbox({ features }: InboxProps) {
  const [navigation, restart] = useState(0);
  const [link, setLink] = useState(readCommentLink);
  const [mentions, switchTab] = useState(!!link?.mentions);
  useEffect(() => {
    function update() {
      const next = readCommentLink();
      setLink(next);
      restart((n) => n + 1);
      switchTab(!!next?.mentions);
    }
    window.addEventListener('popstate', update);
    window.addEventListener('postiz:comment-alert', update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener('postiz:comment-alert', update);
    };
  }, []);
  const t = useT();
  const {
    active,
    channels,
    current: chosen,
    select,
    isLoading,
    error,
    refresh,
  } = useInboxChannels<InboxChannel>((channel) => {
    const views = channelViews(channel, features);
    return views.commentsEnabled || views.mentionsEnabled;
  });
  if (isLoading) return <ListState />;
  if (error)
    return (
      <ListState
        message={t('collaboration_channels_error', 'Could not load channels.')}
        retry={refresh}
      />
    );
  const current = link
    ? active.find((channel) => channel.id === link.channel)
    : chosen;
  if (!current)
    return (
      <ListState
        message={
          link
            ? t(
                'social_comments_denied',
                'Ask a workspace administrator for access to this channel.'
              )
            : !features.meta && !features.tiktokComments
            ? t('connect_channels', 'Connect Channels')
            : t(
                'social_comments_connect',
                'Connect a channel to read comments.'
              )
        }
      />
    );
  const { commentsEnabled, mentionsEnabled } = channelViews(current, features);
  const showingMentions = !commentsEnabled || (mentionsEnabled && mentions);
  const linkEnabled = link?.mentions
    ? mentionsEnabled
    : commentsEnabled && (!link?.alertGeneration || features.alerts);
  if (link && !linkEnabled)
    return (
      <ListState
        message={
          <>
            {link.mentions
              ? t(
                  'social_mentions_missing',
                  'This mention is unavailable or has not synced yet.'
                )
              : t(
                  'social_comments_link_missing',
                  'This comment is unavailable or has not synced yet.'
                )}
            <a
              className="mt-2 block underline focus-visible:ring-2 focus-visible:ring-btnPrimary"
              href="/social-comments"
            >
              {t('back', 'Back')}
            </a>
          </>
        }
      />
    );
  return (
    <>
      <Channels
        compactRail
        channels={channels}
        current={current}
        select={(channel) => {
          select(channel);
          if (channel.id === current.id) return;
          setLink(undefined);
          switchTab(
            showingMentions && channelViews(channel, features).mentionsEnabled
          );
        }}
      />
      <InboxTabs
        key={JSON.stringify([
          current.id,
          current.internalId,
          link?.target,
          navigation,
        ])}
        commentsEnabled={commentsEnabled}
        mentionsEnabled={mentionsEnabled}
        active={showingMentions}
        linkedId={link?.mentions ? link.target : undefined}
        onChange={switchTab}
        channel={current}
      >
        <Channel
          channel={current}
          linkedId={link?.mentions ? undefined : link?.target}
          alertGeneration={link?.alertGeneration}
        />
      </InboxTabs>
    </>
  );
}

function Channel({
  alertGeneration,
  channel,
  linkedId,
}: {
  channel: Integrations;
  alertGeneration?: string;
  linkedId?: string;
}) {
  const t = useT();
  const [generation, reset] = useState(0);
  const clear = useCallback(() => reset((value) => value + 1), []);
  const [blocked, block] = useState<number | BusinessRoleError>();
  useEffect(() => subscribeToChannelUpdates(() => block(undefined)), []);
  if (blocked instanceof BusinessRoleError) return <DirectPageAccess />;
  if (blocked === 403)
    return (
      <ListState
        message={
          <AccessReason
            channel={channel}
            message={t(
              'social_comments_denied',
              'Ask a workspace administrator for access to this channel.'
            )}
          />
        }
      />
    );
  if (blocked === 409)
    return (
      <div className="min-w-0 flex-1 p-4">
        <ReconnectChannel
          channel={channel}
          purpose="social-comments"
          message={
            <AccessReason
              channel={channel}
              message={t(
                'social_comments_consent',
                'Allow access to read comments on this channel.'
              )}
            />
          }
        />
      </div>
    );
  return (
    <SWRConfig
      key={generation}
      value={{
        provider: () => new Map(),
        onError: (error: Response | BusinessRoleError) => {
          if (error instanceof BusinessRoleError) return block(error);
          if (error.status === 403 || error.status === 409) block(error.status);
        },
      }}
    >
      <QueueNavigation>
        <SWRConfig value={{ provider: () => new Map() }}>
          <Queue
            alertGeneration={alertGeneration}
            linkedId={linkedId}
            block={block}
            channel={channel}
            clear={clear}
          />
        </SWRConfig>
      </QueueNavigation>
    </SWRConfig>
  );
}

type QueueProps = {
  alertGeneration?: string;
  linkedId?: string;
  channel: Integrations;
  clear: () => void;
  block: (status: number) => void;
};

function Queue({
  alertGeneration,
  linkedId,
  channel,
  clear,
  block,
}: QueueProps) {
  const [order, changeOrder] = useState<string>();
  const { destination, jump, restore, suspended, original } = useNavigation();
  const [nativeFilters, toggleNativeFilters] = useState(false);
  const [filters, setFilters] = useState<CommentQuery>(
    destination?.filters ?? (alertGeneration ? { handling: 'unhandled' } : {})
  );
  const [labels, setLabels] = useState<FilterLabels>(destination?.labels ?? {});
  const [revision, restart] = useState(0);
  const [advanceNotice, announce] = useState(destination?.notice);
  const [sorts, setSorts] = useState<{
    list?: CommentSort;
    posts?: CommentSort;
  }>(destination?.sorts ?? {});
  const filtered = Object.values(filters).some(Boolean);
  const [byPost, setByPost] = useState(destination?.byPost ?? false);
  // A confirmed write still finishes if its row leaves the filter. Only
  // navigate when the member has not moved on to another queue or target.
  const holdRef = useRef<AdvanceHold['current']>(undefined);
  useLayoutEffect(
    () => () => {
      holdRef.current = undefined;
    },
    [revision, byPost, suspended]
  );
  const [target, setTarget] = useState<PostTarget | undefined>(
    destination?.target
  );
  function viewPost(target: PostTarget) {
    jump(byPost, {
      target,
      generation: activeGeneration,
      byPost: true,
      filters: { visibility: filters.visibility },
    });
  }
  const [generation, setGeneration] = useState<string | undefined>(
    destination?.generation ?? alertGeneration
  );
  const path = '/social-comments/' + channel.id;
  const view = byPost ? 'posts' : 'list';
  const query = queryString({ ...filters, sort: sorts[view] });
  function apply(next: CommentQuery) {
    announce(undefined);
    clearPreview();
    setGeneration(activeGeneration);
    setTarget(undefined);
    setFilters(next);
    restart((n) => n + 1);
  }
  const discussions = useCommentPages<Discussion>(
    path +
      '/discussions' +
      (order
        ? '?order=' +
          encodeURIComponent(order) +
          (query ? '&' + query.slice(1) : '')
        : query),
    byPost ? null : undefined,
    generation,
    revision
  );
  const posts = useCommentPages<SocialPost>(
    path + '/posts' + query,
    byPost ? undefined : null,
    generation,
    revision
  );
  const pages = byPost ? posts : discussions;
  const preview = useModerationPreview({
    list: discussions.rows,
    posts: posts.rows,
    byPost,
  });
  const { clear: clearPreview } = preview;
  useLayoutEffect(() => {
    if (suspended) clearPreview();
  }, [suspended, clearPreview]);
  const t = useT();
  const { data, error, isValidating, cursor, rows, retry } = pages;
  useCommentEvents(channel.id, data?.[0]?.version, pages.mutate, clear);
  const refresh = pages.mutate;
  useEffect(
    () =>
      subscribeToChannelUpdates(() => {
        void refresh().catch(() => {});
      }),
    [refresh]
  );
  const activeGeneration = data?.[0]?.generation ?? generation;
  const opening = !!linkedId && !byPost && !destination && revision === 0;
  const resolving = opening && !!activeGeneration;
  const linked = useCommentPages<CommentTarget>(
    path + '/target?target=' + encodeURIComponent(linkedId ?? ''),
    resolving ? undefined : null,
    activeGeneration
  );
  const entry = linked.rows[0];
  const located = entry ? { ...entry, replyId: entry.id } : target;
  const access = data?.[0]?.access;
  const nativeOrders =
    !byPost && access?.mode === 'on-demand' ? access.orders : [];
  const quickFilters = activeGeneration ? (
    <>
      <HandlingSelect
        className="max-w-[36%]"
        value={filters.handling}
        onChange={(handling) => apply({ ...filters, handling })}
      />
      <CommentOrder
        orders={commentSorts[view]}
        posts={byPost}
        order={sorts[view]}
        onChange={(value) => {
          setSorts({ ...sorts, [view]: value });
          apply(filters);
        }}
      />
    </>
  ) : (
    data && (
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 pt-2">
        <CommentOrder
          orders={nativeOrders}
          order={order}
          onChange={(value) => {
            changeOrder(value === nativeOrders[0] ? undefined : value);
            apply(filters);
          }}
        />
        <div className="ms-auto flex items-center gap-2">
          {(filters.visibility || filters.mute) && (
            <button
              type="button"
              className="text-[13px] text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
              onClick={() => apply({})}
            >
              {t('direct_messages_clear_filters', 'Clear filters')}
            </button>
          )}
          <FilterButton
            open={nativeFilters}
            toggle={() => toggleNativeFilters(!nativeFilters)}
          />
        </div>
      </div>
    )
  );
  return (
    <div
      hidden={suspended}
      className={
        suspended
          ? 'hidden'
          : 'flex w-[var(--queue)] min-h-0 min-w-0 flex-col border-e border-newTableBorder [@media(max-width:760px)]:border-e-0'
      }
    >
      <ViewActions>
        <div
          role="group"
          aria-label={t('comments', 'Comments')}
          className="flex max-w-full items-center rounded-[9px] bg-[#f0eff5] p-[3px] dark:bg-newBgColor"
        >
          {[t('list', 'List'), t('social_comments_by_post', 'By post')].map(
            (label, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={byPost === !!i}
                className="rounded-[7px] px-2 py-1 text-[13px] font-semibold text-[#686b78] focus-visible:ring-2 focus-visible:ring-btnPrimary aria-pressed:bg-newBgColorInner aria-pressed:text-btnPrimary aria-pressed:shadow-sm dark:text-zinc-400 dark:aria-pressed:text-violet-300"
                onClick={() => {
                  const value = !!i;
                  if (value === byPost) return;
                  if (value === original) return restore?.();
                  setTarget(undefined);
                  setGeneration(activeGeneration);
                  if (preview.queue) restart((n) => n + 1);
                  clearPreview();
                  setByPost(value);
                }}
              >
                {label}
              </button>
            )
          )}
        </div>
        <ModerationPreview.Provider value={preview}>
          <ManageRules
            channel={channel}
            pending={!data && !error && !activeGeneration}
            subscribed={!!activeGeneration}
            refresh={refresh}
          />
        </ModerationPreview.Provider>
      </ViewActions>
      <TikTokAccess channel={channel} access={data?.[0]?.access} />
      {restore && (
        <button
          type="button"
          onClick={restore}
          autoFocus
          className="self-start px-4 py-1.5 text-[13px] text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
        >
          {t('back', 'Back')}
        </button>
      )}
      {!activeGeneration && data && nativeFilters && (
        <FilterDialog
          kind="live"
          query={filters}
          apply={apply}
          dismiss={() => toggleNativeFilters(false)}
        >
          {(query, apply) => (
            <Visibility
              facebook={channel.identifier === 'facebook'}
              query={query}
              apply={apply}
            />
          )}
        </FilterDialog>
      )}
      {activeGeneration && (
        <div className="flex max-h-[45%] flex-wrap items-center gap-2 overflow-y-auto px-4 pt-[13px] pb-1.5">
          <CommentFilters
            byPost={byPost}
            facebook={channel.identifier === 'facebook'}
            labels={labels}
            query={filters}
            apply={apply}
            total={data?.[0]?.total}
          />
        </div>
      )}
      {(byPost ||
        !data ||
        (resolving && !linked.data) ||
        (!rows.length && !cursor && !preview.queue)) &&
        quickFilters && (
          <div className="flex flex-wrap items-center justify-between gap-1 border-b border-newTableBorder px-4 pb-2">
            {quickFilters}
          </div>
        )}
      {opening && data && (!activeGeneration || (linked.data && !entry)) && (
        <p role="status" className="px-4 py-3 text-sm bg-newTableHeader">
          {linked.data?.[0]?.filtered
            ? t(
                'social_comments_link_filtered',
                'Open Filters → Visibility to find this comment.'
              )
            : t(
                'social_comments_link_missing',
                'This comment is unavailable or has not synced yet.'
              )}
        </p>
      )}
      {advanceNotice && (
        <p role="status" className="px-4 py-2 text-sm bg-newTableHeader">
          {advanceNotice}
        </p>
      )}
      <MuteScope.Provider
        value={
          data?.[0]?.access?.manage
            ? {
                generation: activeGeneration,
                changed: (id, muted) => {
                  if (activeGeneration) return refresh();
                  // Update on-demand pages without starting any new provider reads.
                  const keep =
                    !filters.mute ||
                    filters.mute === 'all' ||
                    muted === (filters.mute === 'muted');
                  if (byPost)
                    return posts.mutate(
                      (current) =>
                        current?.map((page) => ({
                          ...page,
                          rows: page.rows.flatMap((post) =>
                            post.id !== id
                              ? [post]
                              : keep
                              ? [{ ...post, muted }]
                              : []
                          ),
                        })),
                      { revalidate: false }
                    );
                  return discussions.mutate(
                    (current) =>
                      current?.map((page) => ({
                        ...page,
                        rows: page.rows.flatMap((row) =>
                          row.post.id !== id
                            ? [row]
                            : keep
                            ? [{ ...row, post: { ...row.post, muted } }]
                            : []
                        ),
                      })),
                    { revalidate: false }
                  );
                },
              }
            : null
        }
      >
        <ModerationPreview.Provider value={preview}>
          <FilterContext.Provider
            value={
              activeGeneration
                ? {
                    channelId: channel.id,
                    generation: activeGeneration,
                    version: data?.[0]?.version,
                    announce,
                    review: (target, message, detail) =>
                      jump(byPost, {
                        target,
                        notice: message,
                        generation: activeGeneration,
                        byPost,
                        filters: { ...filters, reply: undefined },
                        sorts: { ...sorts, detail },
                        labels,
                      }),
                    visibility: filters.visibility,
                    visit: (item, commenter, name, opener) =>
                      jump(
                        byPost,
                        {
                          byPost: false,
                          generation: activeGeneration,
                          labels: { commenter: name },
                          filters: {
                            commenter,
                            visibility: filters.visibility,
                          },
                          target: {
                            postId: item.postId,
                            rootId: item.rootId,
                            replyId: item.id,
                          },
                        },
                        opener
                      ),
                    byAuthor: (id, label) => {
                      setLabels({ ...labels, commenter: label });
                      apply({ ...filters, commenter: id });
                    },
                    byPost: (post) => {
                      setLabels({
                        ...labels,
                        postId: post.title || post.caption || post.id,
                      });
                      apply({ ...filters, postId: post.id });
                    },
                  }
                : null
            }
          >
            {!data ? (
              error && !isValidating ? (
                <ListState
                  message={t(
                    'social_comments_failed',
                    'Could not load comments.'
                  )}
                  retry={retry}
                />
              ) : (
                <ListState />
              )
            ) : resolving && !linked.data ? (
              linked.error && !linked.isValidating ? (
                <ListState
                  message={t(
                    'social_comments_failed',
                    'Could not load comments.'
                  )}
                  retry={linked.retry}
                />
              ) : (
                <ListState />
              )
            ) : !rows.length && !cursor && !preview.queue ? (
              <ListState
                message={
                  !filtered
                    ? byPost
                      ? t('no_posts_found', 'No posts found')
                      : t('social_comments_empty', 'No comments yet.')
                    : t(
                        'social_comments_no_matches',
                        'No discussions match this filter.'
                      )
                }
              />
            ) : byPost ? (
              <PostDirectory
                holdRef={holdRef}
                target={target}
                key={revision}
                channel={channel}
                pages={posts}
                filters={filters}
                block={block}
              />
            ) : (
              <Discussions
                quickFilters={quickFilters}
                holdRef={holdRef}
                target={located}
                missingTarget={opening && !entry}
                viewPost={viewPost}
                query={{ ...filters, sort: sorts.list }}
                order={order}
                key={revision}
                channel={channel}
                pages={discussions}
                block={block}
              />
            )}
          </FilterContext.Provider>
        </ModerationPreview.Provider>
      </MuteScope.Provider>
    </div>
  );
}

function Discussions({
  missingTarget,
  quickFilters,
  holdRef,
  target,
  viewPost,
  query,
  channel,
  pages,
  block,
  order,
}: {
  holdRef: AdvanceHold;
  target?: PostTarget;
  missingTarget: boolean;
  viewPost: (target: PostTarget) => void;
  quickFilters: ReactNode;
  query: CommentQuery;
  block: (status: number) => void;
  order?: string;
  channel: Integrations;
  pages: ReturnType<typeof useCommentPages<Discussion>>;
}) {
  const { cursor, next, error, setSize, isValidating, retry } = pages;
  const preview = usePreview();
  const rows = preview.list;
  const { restore, suspended } = useNavigation();
  const thread = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const t = useT();
  const [selected, select] = useInboxItem(
    missingTarget ? [] : rows,
    target?.rootId
  );
  const detailRows = preview.discussions(pages.rows);
  const advance = useAdvance(channel.id, pages, query, select, holdRef);
  useLocate(
    pages,
    selected && preview.threads.has(selected) ? undefined : selected
  );
  const access = pages.data?.[0]?.access;
  const search = query.q;
  const selection = useDiscussionSelection(channel, pages, block, {
    view: 'list',
    query,
  });
  useAdjacent(rows, selected, select, holdRef);
  const current = detailRows.find((row) => row.id === selected);
  const chosen = useRef<HTMLButtonElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const position = rows.findIndex((row) => row.id === selected);
  const following = rows.slice(position + 1).find((row) => row.needsReply);
  const [seeking, seek] = useState<{ from?: string }>();
  const [expandedId, expand] = useState<string>();
  const showAll =
    !!expandedId &&
    expandedId === current?.id &&
    !selection.active &&
    !suspended;
  if (expandedId && !showAll) expand(undefined);
  const shortcuts =
    selection.enabled && !selection.active && !suspended && !showAll;
  // SWR may resolve setSize with the previously cached chain. Navigate only
  // after the requested page has actually become part of the visible queue.
  if (seeking) {
    if (!shortcuts || selected !== seeking.from || error) seek(undefined);
    else if (following || !cursor) {
      seek(undefined);
      if (following) select(following.id);
    }
  }
  useEffect(() => {
    if (seeking && !following && cursor && !error && !isValidating)
      void setSize(next);
  }, [seeking, following, cursor, error, isValidating, next, setSize]);
  useEffect(() => {
    if (!shortcuts) return;
    function inactive() {
      return (
        !list.current ||
        !!list.current.closest('[hidden]') ||
        !!thread.current?.parentElement?.querySelector(
          '[data-comment-editing]'
        ) ||
        !!document.querySelector(
          'dialog[open], [role="dialog"], [role="alertdialog"]'
        )
      );
    }
    function cancel() {
      seek(undefined);
    }
    function navigate(event: KeyboardEvent) {
      if (
        (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        inactive() ||
        (event.target instanceof Element &&
          event.target.closest(
            'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="menu"]'
          ))
      )
        return;
      event.preventDefault();
      holdRef.current = undefined;
      const forward = event.key === 'ArrowDown';
      const item = forward
        ? following
        : rows
            .slice(0, position < 0 ? rows.length : position)
            .reverse()
            .find((row) => row.needsReply);
      seek(
        forward && !item && cursor && !error ? { from: selected } : undefined
      );
      if (item) select(item.id);
    }
    window.addEventListener('keydown', navigate);
    window.addEventListener('focusin', cancel);
    return () => {
      window.removeEventListener('keydown', navigate);
      window.removeEventListener('focusin', cancel);
    };
  }, [
    shortcuts,
    rows,
    position,
    following,
    selected,
    cursor,
    error,
    holdRef,
    select,
  ]);
  const located = current?.id && current.id === target?.rootId;
  const previousSelection = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const initial = !previousSelection.current;
    previousSelection.current = current?.id;
    if (initial && !located) return;
    active.current?.focus({ preventScroll: true });
    active.current?.scrollIntoView?.({ block: 'nearest' });
  }, [current?.id, located]);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!selected) chosen.current?.focus({ preventScroll: true });
    else if (located && target?.replyId === selected) {
      root.current?.focus({ preventScroll: true });
      root.current?.scrollIntoView?.({ block: 'nearest' });
    } else if (!located && back.current?.offsetWidth) back.current.focus();
  }, [selected, located, target?.replyId]);
  return (
    <section
      className="flex min-w-0 min-h-0 flex-1 flex-col"
      aria-label={channel.name}
    >
      <header className="flex shrink-0 flex-wrap items-center gap-1 px-4 pb-2 border-b border-newTableBorder empty:hidden">
        {!restore && current && !selection.active && (
          <button
            ref={back}
            type="button"
            onClick={() => {
              holdRef.current = undefined;
              select(undefined);
            }}
            className="hidden [@media(max-width:760px)]:block rounded-md bg-btnSimple text-btnText px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-btnPrimary"
          >
            {t('back', 'Back')}
          </button>
        )}
        <h2 className="sr-only">
          <bdi>{channel.name}</bdi>
        </h2>
        {quickFilters}
        <SelectionToolbar selection={selection} />
      </header>
      {channel.identifier === 'facebook' && access?.manage === false && (
        <p role="status" className="bg-newTableHeader px-4 py-2 text-sm">
          {access.actions?.reply === 'role'
            ? t(
                'social_comments_page_role',
                'Read-only. Your Page role does not allow managing comments.'
              )
            : t(
                'social_comments_page_read_only',
                'Read-only. Comment management is unavailable for this Page.'
              )}
        </p>
      )}
      {channel.identifier === 'instagram' &&
        pages.data?.[0]?.access?.manage === false && (
          <p
            role="status"
            className="border-b border-newTableBorder px-4 py-3 text-sm"
          >
            {t(
              'social_comments_page_reader',
              'Your Page role allows you to read comments only.'
            )}
          </p>
        )}
      <div className="flex min-h-0 flex-1">
        <div
          ref={list}
          className={clsx(
            'min-w-0 w-full overflow-y-auto',
            current && !selection.active && '[@media(max-width:760px)]:hidden'
          )}
        >
          {rows.map((row) => {
            const visitor =
              (selection.active || row.replyStatus === 'followup') &&
              row.replies.find(
                (reply) =>
                  !reply.hidden &&
                  reply.id === row.handling?.lastSeenVisitorCommentId
              );
            // Only preview an observed follow-up. A paginated discussion may
            // not contain the latest reply, and a search match takes priority.
            const preview =
              row.match ??
              (!selection.active &&
              !search &&
              visitor &&
              !visitor.blocked &&
              visitor.publishedAt &&
              visitor.publishedAt === row.lastActivityAt
                ? visitor
                : row.root);
            const content = (
              <>
                <Message
                  item={preview}
                  badge={<Activity item={row} badge />}
                  activityAt={
                    search && row.match ? undefined : row.lastActivityAt
                  }
                  search={search}
                  platform={channel.identifier}
                  compact
                />
                {search &&
                  row.match &&
                  row.lastActivityAt !== row.match.publishedAt && (
                    <Activity item={row} timeOnly />
                  )}
                {selection.active && visitor && visitor.id !== preview.id && (
                  <span className="mt-2 block border-s-2 border-btnPrimary ps-3">
                    <Message
                      item={visitor}
                      platform={channel.identifier}
                      compact
                    />
                  </span>
                )}
                {row.handling && (
                  <span
                    className={
                      row.handling.handled
                        ? 'mt-1 inline-block rounded bg-emerald-50 px-1.5 text-xs text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'sr-only'
                    }
                  >
                    {row.handling.handled
                      ? t('social_comments_handled', 'Handled')
                      : t('social_comments_unhandled', 'Unhandled')}
                  </span>
                )}
                {row.root.run && (!row.handling || selection.active) && (
                  <CommentRun run={row.root.run} compact />
                )}
                {(!row.handling || selection.active) &&
                  (row.post.title || row.post.caption) && (
                    <span className="mt-2 block truncate text-xs opacity-75">
                      <bdi>{row.post.title || row.post.caption}</bdi>
                    </span>
                  )}
                {!row.handling && <CommentCounts post={row.post} />}
              </>
            );
            return (
              <div
                key={row.id}
                className={clsx(
                  'relative border-b border-newTableBorder transition-colors',
                  (
                    selection.active
                      ? selection.selected(row)
                      : row.id === current?.id
                  )
                    ? 'bg-[#f4f1ff] shadow-[inset_3px_0_0_#612bd3] rtl:shadow-[inset_-3px_0_0_#612bd3] dark:bg-violet-950/50'
                    : 'hover:bg-boxHover'
                )}
              >
                {selection.active ? (
                  <DiscussionChoice row={row} selection={selection}>
                    {content}
                  </DiscussionChoice>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={(event) => {
                        holdRef.current = undefined;
                        chosen.current = event.currentTarget;
                        select(row.id);
                      }}
                      ref={row.id === current?.id ? active : undefined}
                      aria-pressed={row.id === current?.id}
                      className={clsx(
                        'block w-full px-[17px] pt-[14px] text-start focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-btnPrimary',
                        row.handling ? 'pb-3.5' : 'pb-3'
                      )}
                    >
                      {content}
                      {row.handling && (
                        <span className="mt-1.5 flex items-center gap-2 text-xs text-[#686b78] dark:text-zinc-400">
                          {!!row.post.media?.length && (
                            <span
                              aria-hidden="true"
                              className="size-5 shrink-0"
                            />
                          )}
                          <bdi className="truncate">
                            {postText(row.post).title ||
                              t('social_comments_details', 'Post details')}
                          </bdi>
                          {row.root.run && (
                            <CommentRun run={row.root.run} compact />
                          )}
                          <span className="sr-only">
                            <CommentCounts post={row.post} />
                          </span>
                        </span>
                      )}
                    </button>
                    {row.handling && !!row.post.media?.length && (
                      <div className="absolute start-[17px] bottom-3.5 flex">
                        <Cover items={row.post.media} variant="compact" />
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
          {cursor &&
            (isValidating ? (
              <ListState />
            ) : error ? (
              <ListState
                message={t(
                  'social_comments_failed',
                  'Could not load comments.'
                )}
                retry={retry}
              />
            ) : (
              <Sentinel key={next} root={list} next={next} setSize={setSize} />
            ))}
        </div>
        {showAll && current && (
          <PostDetail
            onCollapse={() => expand(undefined)}
            key={'all:' + current.id}
            channel={channel}
            access={access}
            holdRef={holdRef}
            filters={{ visibility: 'all' }}
            block={block}
            refreshDirectory={pages.mutate}
            post={current.post}
            generation={pages.data?.[0]?.generation}
            version={pages.data?.[0]?.version}
          />
        )}
        {current ? (
          <div
            role="article"
            key={current.id}
            className={clsx(
              showAll && '!hidden',
              'absolute inset-y-0 start-[var(--queue)] end-0 flex min-w-0 flex-col bg-newBgColorInner px-6 [&>*]:shrink-0 [@media(max-width:760px)]:static [@media(max-width:760px)]:flex-1 [@media(max-width:760px)]:px-4 overflow-y-auto',
              selection.active && '[@media(max-width:760px)]:hidden'
            )}
          >
            <div className="-mx-6 border-b border-newTableBorder px-6 py-[18px] [@media(max-width:760px)]:-mx-4 [@media(max-width:760px)]:px-4">
              <PostSummary post={current.post} channel={channel} />
            </div>
            {current.post.access === 'collaborator' && (
              <p
                className="mt-4 rounded-md bg-newTableHeader p-3 text-sm"
                role="status"
              >
                {t(
                  'social_comments_collaborator',
                  'Collaborators can read this discussion. Only the post owner can manage comments.'
                )}
              </p>
            )}
            <div className="!mt-0 -mx-6 flex min-h-[56px] flex-wrap items-center justify-end gap-3 border-b border-newTableBorder px-6 py-2.5 [@media(max-width:760px)]:-mx-4 [@media(max-width:760px)]:px-4">
              <div className="me-auto flex items-center gap-2">
                <h3 className="text-[15px] font-semibold">
                  {t('social_comments_discussion_title', 'Discussion')}
                </h3>
                <span className="text-[#686b78] dark:text-zinc-400">
                  <CommentCounts post={current.post} />
                </span>
                {!selection.active && hasNonVisibleComments(current.post) && (
                  <button
                    type="button"
                    onClick={() => expand(current.id)}
                    className="rounded py-1 text-[13px] text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
                  >
                    {t('social_comments_show_all', 'Show all')}
                  </button>
                )}
              </div>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md text-[13px] text-[#686b78] hover:text-btnPrimary dark:text-zinc-300 focus-visible:ring-2 focus-visible:ring-btnPrimary"
                onClick={() =>
                  viewPost({
                    postId: current.post.id,
                    rootId: current.id,
                    replyId: current.id,
                  })
                }
              >
                <FiLayers aria-hidden="true" size={15} />
                {t('social_comments_view_post', 'View comments on this post')}
              </button>
              {!selection.active && current.handling?.canManage && (
                <HandlingAction
                  channelId={channel.id}
                  discussionId={current.id}
                  handling={current.handling}
                  refresh={pages.mutate}
                  block={block}
                />
              )}
            </div>
            <PublicConversation
              version={pages.data?.[0]?.version}
              advance={selection.active ? undefined : advance}
              channel={channel}
              post={current.post}
              rows={[current]}
              access={access}
              refresh={pages.mutate}
              block={block}
            >
              <div
                ref={thread}
                className="relative min-h-[120px] flex-1 space-y-4 overflow-y-auto py-6 [@media(max-height:620px)]:flex-none [@media(max-height:620px)]:overflow-visible"
              >
                <div
                  ref={root}
                  tabIndex={-1}
                  className="rounded-md focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-btnPrimary"
                >
                  <Message
                    post={current.post}
                    channelId={channel.id}
                    actions={<ReplyButton row={current} />}
                    item={current.root}
                    search={search}
                    platform={channel.identifier}
                  />
                </div>
                {/* A withdrawn later reply can leave the preceding cursor unchanged.
                Discard its pages without remounting the thread or selection. */}
                <SWRConfig
                  key={current.id}
                  value={{ provider: () => new Map() }}
                >
                  <Replies
                    version={preview.replyVersion(
                      current.id,
                      pages.data?.[0]?.version
                    )}
                    targetId={
                      target?.rootId === current.id ? target.replyId : undefined
                    }
                    viewPost={viewPost}
                    search={search}
                    order={order}
                    channel={channel}
                    discussion={current}
                    thread={thread}
                  />
                </SWRConfig>
              </div>
            </PublicConversation>
            <TikTokAccess
              channel={channel}
              access={pages.data?.[0]?.access}
              inline
            />
          </div>
        ) : (
          !selection.active && (
            <div className="absolute inset-y-0 start-[var(--queue)] end-0 flex items-center justify-center text-sm text-[#686b78] dark:text-zinc-400 [@media(max-width:760px)]:hidden">
              <ListState
                message={t(
                  'social_comments_choose',
                  'Select a discussion to read the replies.'
                )}
              />
            </div>
          )
        )}
      </div>
    </section>
  );
}

function Replies({
  version,
  targetId,
  search,
  channel,
  discussion,
  thread,
  order,
  viewPost,
}: {
  search?: string;
  targetId?: string;
  viewPost?: (target: PostTarget) => void;
  order?: string;
  channel: Integrations;
  discussion: Discussion;
  version?: string;
  thread: React.RefObject<HTMLDivElement | null>;
}) {
  const t = useT();
  const { rows, cursor, error, isValidating, retry, setSize, next } =
    useCommentPages<SocialComment>(
      '/social-comments/' +
        channel.id +
        '/replies' +
        (order ? '?order=' + encodeURIComponent(order) : ''),
      discussion.replyCursor,
      discussion.handling?.generation,
      version,
      true
    );
  const sentId = useSentReply(discussion.id);
  const replies = usePreviewReplies(discussion, rows);
  useVisibleReplies(discussion, replies);
  const target = useRef<HTMLDivElement>(null);
  const match = sentId ?? targetId ?? discussion.match?.id;
  const locating = !!match && match !== discussion.id;
  const found = !!match && replies.some((reply) => reply.id === match);
  useEffect(() => {
    if (!locating) return;
    if (found) {
      if (match === targetId) target.current?.focus({ preventScroll: true });
      target.current?.scrollIntoView?.({ block: 'nearest' });
    } else if (cursor && !error && !isValidating) void setSize(next);
  }, [
    locating,
    found,
    match,
    cursor,
    error,
    isValidating,
    setSize,
    next,
    targetId,
  ]);
  return (
    <div className="ms-[50px] border-s-2 border-newTableBorder ps-4 space-y-4 [@media(max-width:760px)]:ms-5">
      {replies.map((reply) => (
        <div
          key={reply.id}
          tabIndex={-1}
          ref={reply.id === match ? target : undefined}
          className="flex items-start gap-1 rounded-md focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-btnPrimary"
        >
          <div className="min-w-0 flex-1">
            <Message
              post={discussion.post}
              channelId={channel.id}
              actions={<ReplyButton row={discussion} child={reply} />}
              item={reply}
              search={search}
              platform={channel.identifier}
            />
          </div>
          {!!viewPost && (
            <button
              type="button"
              className="rounded-md p-2 hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary rtl:rotate-180"
              title={t(
                'social_comments_view_post',
                'View comments on this post'
              )}
              aria-label={t(
                'social_comments_view_post',
                'View comments on this post'
              )}
              onClick={() =>
                viewPost({
                  postId: discussion.post.id,
                  rootId: discussion.id,
                  replyId: reply.id,
                })
              }
            >
              <ChevronRightIcon />
            </button>
          )}
        </div>
      ))}
      {isValidating ? (
        <ListState />
      ) : error ? (
        <ListState
          message={t('social_comments_failed', 'Could not load comments.')}
          retry={retry}
        />
      ) : (
        cursor && (
          <Sentinel key={next} root={thread} next={next} setSize={setSize} />
        )
      )}
    </div>
  );
}
