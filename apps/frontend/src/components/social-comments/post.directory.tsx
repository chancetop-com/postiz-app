import { usePreview } from './use.moderation.preview';
import { useNavigation } from './comment.navigation';
import {
  useEffect,
  useRef,
  useLayoutEffect,
  useState,
  type RefObject,
} from 'react';
import clsx from 'clsx';
import { SWRConfig } from 'swr';
import {
  ListState,
  Sentinel,
} from '@gitroom/frontend/components/collaboration/paginated.list';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import type {
  CommentCapabilities,
  Discussion,
  CommentQuery,
  CommentSort,
  SocialPost,
} from '@gitroom/helpers/utils/social-comments';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { commentSorts } from '@gitroom/helpers/utils/social-comments';
import { Activity, queryString } from './comment.filters';
import {
  CommentSwitch,
  useAdjacent,
  PublicConversation,
  ReplyButton,
} from './comment.composer';
import { CommentOrder } from './comment.order';
import { Message } from './comment.message';
import {
  DiscussionChoice,
  SelectionToolbar,
  useDiscussionSelection,
} from './discussion.selection';
import { useAdvance, type AdvanceHold } from './discussion.advance';
import { HandlingAction } from './discussion.handling';
import { useCommentPages, useInboxItem } from './use.comment.pages';
import {
  Cover,
  PostSummary,
  PostRow,
  CommentCounts,
  hasNonVisibleComments,
} from './post.summary';
import { TikTokAccess } from './tiktok.access';
import { PostReplies } from './post.replies';

export type PostTarget = { postId: string; rootId: string; replyId: string };
type Scope = {
  holdRef: AdvanceHold;
  target?: PostTarget;
  channel: Integrations;
  filters: CommentQuery;
  block: (status: number) => void;
};
type Pages<T extends { id: string }> = ReturnType<typeof useCommentPages<T>>;
const action =
  'rounded-md px-3 py-2 text-sm bg-btnSimple text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary';

export function useLocate<T extends { id: string }>(
  pages: Pages<T>,
  id?: string
) {
  const { rows, cursor, isValidating, error, next, setSize } = pages;
  const missing = !!id && !rows.some((row) => row.id === id);
  useEffect(() => {
    if (missing && cursor && !isValidating && !error) void setSize(next);
  }, [missing, cursor, isValidating, error, next, setSize]);
}

function Continuation<T extends { id: string }>({
  pages,
  root,
}: {
  pages: Pages<T>;
  root: RefObject<HTMLDivElement | null>;
}) {
  const t = useT();
  const footer = useRef<HTMLDivElement>(null);
  function retry() {
    // A shorter loading state or final page must not clamp the old scroll position.
    if (footer.current)
      footer.current.style.minHeight = footer.current.offsetHeight + 'px';
    root.current?.focus({ preventScroll: true });
    pages.retry();
  }
  useLayoutEffect(() => {
    const pane = root.current;
    const placeholder = footer.current;
    if (
      pane &&
      placeholder?.style.minHeight &&
      !pages.isValidating &&
      !pages.error
    ) {
      const below = pane.scrollHeight - pane.scrollTop - pane.clientHeight;
      placeholder.style.minHeight =
        Math.max(0, placeholder.offsetHeight - below) + 'px';
    }
  }, [pages.isValidating, pages.error, root]);
  return (
    <div ref={footer}>
      {pages.isValidating ? (
        <ListState />
      ) : pages.error ? (
        <ListState
          message={t('social_comments_failed', 'Could not load comments.')}
          retry={retry}
        />
      ) : (
        pages.cursor && (
          <Sentinel
            key={pages.next}
            root={root}
            setSize={pages.setSize}
            next={pages.next}
          />
        )
      )}
    </div>
  );
}

export function PostDirectory({
  pages,
  ...scope
}: Scope & { pages: Pages<SocialPost> }) {
  const t = useT();
  const { restore } = useNavigation();
  const preview = usePreview();
  const rows = preview.directory;
  const [chosen, select] = useInboxItem(rows, scope.target?.postId);
  const { holdRef } = scope;
  useAdjacent(rows, chosen, select, holdRef);
  useLocate(pages, preview.queue ? undefined : chosen);
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const post = rows.find((row) => row.id === chosen);
  useLayoutEffect(() => {
    if (!chosen) opener.current?.focus({ preventScroll: true });
    else if (back.current?.offsetWidth)
      back.current.focus({ preventScroll: true });
  }, [chosen]);
  return (
    <section
      aria-label={scope.channel.name}
      className="flex min-w-0 min-h-0 flex-1 flex-col"
    >
      <header className="hidden items-center gap-3 px-4 py-2 [@media(max-width:760px)]:flex">
        {!restore && post && (
          <button
            type="button"
            ref={back}
            className={clsx(action, 'hidden [@media(max-width:760px)]:block')}
            onClick={() => {
              holdRef.current = undefined;
              select(undefined);
            }}
          >
            {t('back', 'Back')}
          </button>
        )}
        <h2 className="truncate font-semibold">
          <bdi>{scope.channel.name}</bdi>
        </h2>
      </header>
      <div className="flex min-h-0 flex-1">
        <div
          ref={list}
          tabIndex={-1}
          className={clsx(
            'w-full overflow-y-auto',
            post && '[@media(max-width:760px)]:hidden'
          )}
        >
          {rows.map((row) => (
            <div
              key={row.id}
              role="group"
              aria-label={row.title || row.caption || row.id}
              className={clsx(
                'relative border-b border-newTableBorder',
                post === row
                  ? 'bg-[#f3f0ff] dark:bg-violet-950/50'
                  : 'hover:bg-boxHover'
              )}
            >
              <button
                type="button"
                className="group block w-full border-s-[3px] border-transparent py-[17px] ps-[14px] pe-[17px] text-start aria-pressed:border-s-btnPrimary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary"
                aria-label={t(
                  'social_comments_view_post',
                  'View comments on this post'
                )}
                aria-pressed={post === row}
                onClick={(event) => {
                  holdRef.current = undefined;
                  opener.current = event.currentTarget;
                  select(row.id);
                }}
              >
                <PostRow post={row} search={scope.filters.q} />
                {row.match && (
                  <span className="mt-3 block">
                    <Message
                      item={row.match}
                      platform={scope.channel.identifier}
                      compact
                      search={scope.filters.q}
                    />
                  </span>
                )}
              </button>
              {!!row.media?.length && (
                <div className="absolute start-[17px] top-[17px]">
                  <Cover items={row.media} variant="directory" />
                </div>
              )}
            </div>
          ))}
          <Continuation pages={pages} root={list} />
        </div>
        {post ? (
          <PostDetail
            {...scope}
            access={pages.data?.[0]?.access}
            refreshDirectory={pages.mutate}
            post={post}
            key={post.id}
            version={pages.data?.[0]?.version}
            generation={pages.data?.[0]?.generation}
          />
        ) : (
          <div className="absolute inset-y-0 start-[var(--queue)] end-0 flex items-center justify-center text-sm text-[#686b78] dark:text-zinc-400 [@media(max-width:760px)]:hidden">
            <ListState
              message={t(
                'social_comments_select_post',
                'Select a post to read its comments.'
              )}
            />
          </div>
        )}
      </div>
    </section>
  );
}

type Detail = Scope & {
  access?: CommentCapabilities;
  refreshDirectory: () => Promise<unknown>;
  post: SocialPost;
  generation?: string;
  version?: string;
  onCollapse?: () => void;
};
export function PostDetail(props: Detail) {
  const { destination } = useNavigation();
  const [order, choose] = useState<string | undefined>(
    destination?.sorts?.detail
  );
  const [expanded, expand] = useState(false);
  const all = !!props.onCollapse || expanded;
  const orders = props.post.nativeOrder
    ? props.channel.identifier === 'tiktok-business'
      ? ['smart', 'newest', 'oldest', 'likes', 'replies']
      : ['newest', 'original']
    : props.access?.mode === 'on-demand'
    ? props.access.orders
    : props.generation
    ? commentSorts.detail
    : [];
  const toggleAll =
    props.onCollapse ??
    (expanded ||
    (props.filters.visibility !== 'all' && hasNonVisibleComments(props.post))
      ? () => expand(!expanded)
      : undefined);
  return (
    <SWRConfig
      key={JSON.stringify([order, all])}
      value={{ provider: () => new Map() }}
    >
      <OrderedPost
        {...props}
        filters={all ? { visibility: 'all' } : props.filters}
        target={all ? undefined : props.target}
        orders={orders}
        order={order}
        choose={choose}
        all={all}
        toggleAll={toggleAll}
      />
    </SWRConfig>
  );
}

function OrderedPost({
  holdRef,
  access,
  refreshDirectory,
  channel,
  post,
  filters,
  block,
  generation,
  version,
  target,
  orders,
  order,
  choose,
  all,
  toggleAll,
  onCollapse,
}: Detail & {
  orders: readonly string[];
  order?: string;
  choose: (value: string) => void;
  all: boolean;
  toggleAll?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const t = useT();
  const query = new URLSearchParams({ post: post.reference ?? post.id });

  if (order) query.set('order', order);
  if (filters.visibility) query.set('visibility', filters.visibility);
  const detailQuery = { ...filters, sort: order as CommentSort };
  const path = post.nativeOrder
    ? '/native-post/' +
      encodeURIComponent(post.nativeOrder) +
      '/' +
      (order ?? orders[0]) +
      queryString({ visibility: filters.visibility })
    : generation
    ? '/discussions' + queryString(detailQuery, post.id)
    : '/discussions?' + query;
  const pages = useCommentPages<Discussion>(
    '/social-comments/' + channel.id + path,
    undefined,
    post.nativeOrder ? undefined : generation
  );
  const { mutate } = pages;
  const selection = useDiscussionSelection(channel, pages, block, {
    view: 'detail',
    post: post.id,
    query: detailQuery,
  });
  const preview = usePreview();
  const rows = selection.active
    ? pages.rows
    : preview.discussions(pages.rows, all);
  const [nextRoot, select] = useState<string>();
  const advance = useAdvance(
    channel.id,
    pages,
    detailQuery,
    select,
    holdRef,
    post.id
  );
  const rootId = nextRoot ?? target?.rootId;
  useLocate(pages, rootId && preview.threads.has(rootId) ? undefined : rootId);
  const rootTarget = useRef<HTMLElement>(null);
  const showRoot =
    !!rootId &&
    (!!nextRoot || target?.replyId === rootId) &&
    pages.rows.some((row) => row.id === rootId);
  useLayoutEffect(() => {
    if (!showRoot) return;
    rootTarget.current?.focus({ preventScroll: true });
    rootTarget.current?.scrollIntoView?.({ block: 'nearest' });
  }, [showRoot, rootId]);
  const previous = useRef(version);
  useEffect(() => {
    if (version !== previous.current) void mutate();
    previous.current = version;
  }, [version, mutate]);
  return (
    <div
      role="region"
      aria-label={t('comments', 'Comments')}
      className="absolute inset-y-0 start-[var(--queue)] end-0 flex flex-col min-w-0 overflow-y-auto [&>*]:shrink-0 bg-newBgColorInner px-6 pt-[18px] [@media(max-width:1050px)]:px-4 [@media(max-width:760px)]:static [@media(max-width:760px)]:flex-1"
    >
      <PostSummary
        channel={channel}
        post={post}
        search={filters.q}
        collapseText={selection.active}
      />
      <TikTokAccess channel={channel} access={access} inline />
      <PublicConversation
        temporary={!!onCollapse}
        version={pages.data?.[0]?.version}
        advance={advance}
        byPost
        complete={!!pages.data && !pages.cursor && !pages.error}
        selecting={selection.active}
        channel={channel}
        post={post}
        rows={rows}
        access={access}
        refresh={() => Promise.all([refreshDirectory(), mutate()])}
        block={block}
      >
        <div className="mt-[18px] -mx-6 flex min-h-[56px] flex-wrap items-center justify-end gap-3 border-y px-6 [@media(max-width:1050px)]:-mx-4 [@media(max-width:1050px)]:px-4 border-newTableBorder bg-newBgColorInner py-2 text-[13px]">
          <div className="me-auto flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-semibold">
              {t('comments', 'Comments')}
            </h3>
            {toggleAll && !selection.active && (
              <>
                <span className="text-[#686b78] dark:text-zinc-400">
                  <CommentCounts post={post} />
                </span>
                <button
                  type="button"
                  aria-expanded={all}
                  onClick={toggleAll}
                  className="rounded py-1 text-[13px] text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
                >
                  {all
                    ? t('collapse', 'Collapse')
                    : t('social_comments_show_all', 'Show all')}
                </button>
              </>
            )}
          </div>
          <CommentOrder
            outlined
            orders={orders}
            order={order}
            onChange={(value) => {
              holdRef.current = undefined;
              choose(value);
            }}
          />
          {post.access === 'owner' &&
            access?.manage &&
            ['instagram', 'instagram-standalone'].includes(
              channel.identifier
            ) &&
            !selection.active &&
            post.commentingEnabled !== undefined && (
              <CommentSwitch
                key={String(post.commentingEnabled)}
                channel={channel}
                post={post}
                block={block}
                refresh={() => Promise.all([refreshDirectory(), mutate()])}
              />
            )}
          {post.access === 'owner' && selection.enabled && (
            <div className="min-w-0">
              <SelectionToolbar selection={selection} />
            </div>
          )}
        </div>
        <div
          ref={root}
          tabIndex={-1}
          className="relative min-h-[120px] flex-1 overflow-y-auto [@media(max-height:620px)]:flex-none [@media(max-height:620px)]:overflow-visible"
        >
          {rows.map((row) => (
            <article
              key={row.id}
              tabIndex={-1}
              ref={row.id === rootId ? rootTarget : undefined}
              className="border-b border-newTableBorder py-[22px] space-y-3 focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-btnPrimary"
            >
              {selection.active ? (
                <DiscussionChoice selection={selection} row={row}>
                  <Message
                    item={row.root}
                    search={filters.q}
                    platform={channel.identifier}
                    compact
                  />
                  <Activity item={row} />
                </DiscussionChoice>
              ) : (
                <>
                  <Message
                    actions={<ReplyButton row={row} />}
                    post={post}
                    channelId={channel.id}
                    item={row.root}
                    search={filters.q}
                    platform={channel.identifier}
                  />

                  {row.handling?.canManage && (
                    <div className="ms-12">
                      <HandlingAction
                        channelId={channel.id}
                        discussionId={row.id}
                        handling={row.handling}
                        refresh={mutate}
                        block={block}
                      />
                    </div>
                  )}
                </>
              )}
              <SWRConfig key={row.id} value={{ provider: () => new Map() }}>
                <PostReplies
                  version={preview.replyVersion(
                    row.id,
                    pages.data?.[0]?.version
                  )}
                  search={filters.q}
                  targetId={
                    target?.rootId === row.id
                      ? target.replyId === row.id
                        ? undefined
                        : target.replyId
                      : row.match?.id !== row.id
                      ? row.match?.id
                      : undefined
                  }
                  channel={channel}
                  discussion={row}
                  order={generation || post.nativeOrder ? undefined : order}
                />
              </SWRConfig>
            </article>
          ))}
          {pages.data && !pages.cursor && !rows.length && !pages.error && (
            <ListState
              message={
                (post.totalCommentCount === 0 ||
                  (!Object.values(filters).some(Boolean) &&
                    post.totalCommentCount === undefined)) &&
                !pages.data.some((page) => page.hasHiddenRoots)
                  ? t('social_comments_empty', 'No comments yet.')
                  : t(
                      'social_comments_no_matches',
                      'No discussions match this filter.'
                    )
              }
            />
          )}
          <Continuation pages={pages} root={root} />
        </div>
      </PublicConversation>
    </div>
  );
}
