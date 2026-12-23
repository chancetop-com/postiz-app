'use client';

import { PrivateReplies } from './comment.private';
import { usePreview } from './use.moderation.preview';

import { useInboxUpload } from '../ui/use.inbox.upload';
import { PlatformIcon } from '../ui/platform.icon.component';
import { FiCornerUpLeft, FiEdit2, FiSend } from '@meronex/icons/fi';
import {
  createContext,
  useLayoutEffect,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { useAdvance, AdvanceHold } from './discussion.advance';
import { useHandling } from './discussion.handling';
import { Moderation } from './comment.moderation';
import {
  ReactionScope,
  ReactionHistory,
  type ReactionRequest,
} from './comment.reaction';
import { QuickReplies } from './quick.replies';
import { checkImage, CommentAttachment } from './comment.image';
import useSWR from 'swr';
import useSWRMutation from 'swr/mutation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  instagramCommentLimit,
  facebookCommentLimit,
  tiktokCommentLimit,
  type SocialComment,
  type CommentCapabilities,
  type Discussion,
  type SocialPost,
} from '@gitroom/helpers/utils/social-comments';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';

export type CommentDraft = {
  key: string;
  text: string;
  image?: File;
  uploadId?: string;
  checking?: boolean;
  invalidImage?: boolean;
  lastSeenVisitorCommentId?: string | null;
  pending?: boolean;
  failed?: boolean;
  hidden?: boolean;
  audience?: 'friends_only';
  audienceChanged?: boolean;
  uncertain?: boolean;
  completion?: { generation: string; remaining: string[] };
};

type Target = { rootId?: string; childId?: string; liveChild?: SocialComment };
type Selection = { reply: Target; edit?: Target };
type DraftStore = {
  targets: Map<string, Selection>;
  select: (scope: string, selection: Selection, previous?: Selection) => void;
  drafts: Map<string, CommentDraft>;
  save: (address: string, draft?: CommentDraft) => void;
};
export const Drafts = createContext<DraftStore | null>(null);

// Lives above the channel caches but below the signed-in workspace boundary.
export function CommentDrafts({ children }: { children: ReactNode }) {
  // A temporary queue has independent reply/edit targets, even for the
  // original discussion. Confirmed sends must clear the same personal draft.
  const parent = useContext(Drafts);
  const [drafts, setDrafts] = useState(() => new Map<string, CommentDraft>());
  const [targets, setTargets] = useState(() => new Map<string, Selection>());
  function select(scope: string, selection: Selection, previous?: Selection) {
    setTargets((current) =>
      previous && current.get(scope) !== previous
        ? current
        : new Map(current).set(scope, selection)
    );
  }
  function save(address: string, draft?: CommentDraft) {
    setDrafts((previous) => {
      const next = new Map(previous);
      if (draft) next.set(address, draft);
      else next.delete(address);
      return next;
    });
  }
  return (
    <Drafts.Provider
      value={{
        drafts: parent?.drafts ?? drafts,
        save: parent?.save ?? save,
        targets,
        select,
      }}
    >
      {parent ? children : <ReactionHistory>{children}</ReactionHistory>}
    </Drafts.Provider>
  );
}

type Send =
  | ReactionRequest
  | {
      key: string;
      postId: string;
      targetId?: string;
      audience?: 'friends_only';
      text: string;
      edit?: true;
      uploadId?: string;
    }
  | { key: string; postId: string; commentingEnabled: boolean };
function useCommentWrite(channelId: string) {
  const fetch = useFetch();
  return useSWRMutation(
    '/social-comments/' + channelId + '/send',
    async (url: string, { arg }: { arg: Send }) => {
      const response = await fetch(
        url,
        { method: 'POST', body: JSON.stringify(arg) },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw response;
      return (await response.json()) as {
        status: 'confirmed' | 'uncertain';
        id?: string;
      };
    }
  );
}

const Sent = createContext<{ rootId: string; replyId: string } | undefined>(
  undefined
);
export function useSentReply(rootId: string) {
  const sent = useContext(Sent);
  return sent?.rootId === rootId ? sent.replyId : undefined;
}

const Choose = createContext<{
  context: Pick<Props, 'channel' | 'access' | 'refresh' | 'block'>;
  retire?: (id: string) => void;
  choose?: (row: Discussion, child?: SocialComment, edit?: boolean) => void;
  canEdit: boolean;
} | null>(null);
const button =
  'rounded-md px-3 py-2 bg-btnSimple text-btnText text-sm focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60';
export function ReplyButton({
  row,
  child,
}: {
  row: Discussion;
  child?: SocialComment;
}) {
  const actions = useContext(Choose);
  const t = useT();
  if (!actions) return null;
  const message = child ?? row.root;
  return (
    <span className="contents">
      {actions.choose &&
        !message.blocked &&
        !row.root.blocked &&
        !message.hidden &&
        !row.root.hidden && (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded py-1.5 text-[13px] hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary dark:hover:text-violet-300"
            onClick={() => actions.choose?.(row, child)}
          >
            <FiCornerUpLeft aria-hidden="true" size={16} />
            {t('reply', 'Reply')}
          </button>
        )}
      {actions.canEdit &&
        message.ownership === 'channel' &&
        !row.root.blocked &&
        !message.hidden &&
        !row.root.hidden && (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded py-1.5 text-[13px] hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary dark:hover:text-violet-300"
            onClick={() => actions.choose?.(row, child, true)}
          >
            <FiEdit2 aria-hidden="true" size={15} />
            {t('edit', 'Edit')}
          </button>
        )}
      <Moderation
        key={message.id}
        row={row}
        item={message}
        {...actions.context}
        retire={() => actions.retire?.(message.id)}
      />
    </span>
  );
}

type Props = {
  channel: Integrations;
  post: SocialPost;
  rows: Discussion[];
  access?: CommentCapabilities;
  byPost?: boolean;
  temporary?: boolean;
  complete?: boolean;
  version?: string;
  selecting?: boolean;
  advance: ReturnType<typeof useAdvance>;
  refresh: () => Promise<unknown>;
  block: (status: number) => void;
  children: ReactNode;
};

// The row at the old position is the next neighbour. Fall back to the
// preceding one at the end. Never override a new member selection.
export function useAdjacent(
  rows: { id: string }[],
  id: string | undefined,
  select: (id?: string) => void,
  holdRef?: AdvanceHold
) {
  const previous = useRef<{ id: string; index: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const index = rows.findIndex((row) => row.id === id);
    if (
      id &&
      index < 0 &&
      previous.current?.id === id &&
      holdRef?.current?.id !== id
    ) {
      select(rows[Math.min(previous.current.index, rows.length - 1)]?.id);
    }
    previous.current = id && index >= 0 ? { id, index } : undefined;
  }, [rows, id, select, holdRef]);
}

export function PublicConversation(props: Props) {
  const { trigger } = useCommentWrite(props.channel.id);
  const { clear } = usePreview();
  useLayoutEffect(
    () => (props.temporary ? undefined : clear),
    [clear, props.temporary]
  );
  return (
    <ReactionScope.Provider
      value={props.selecting ? null : { ...props, send: trigger }}
    >
      <PrivateReplies
        channel={
          props.selecting || props.post.access !== 'owner'
            ? null
            : props.channel
        }
      >
        <Conversation {...props} />
      </PrivateReplies>
    </ReactionScope.Provider>
  );
}

function Conversation(props: Props) {
  const t = useT();
  const { identifier } = props.channel;
  if (
    ![
      'instagram',
      'instagram-standalone',
      'facebook',
      'tiktok-business',
    ].includes(identifier) ||
    props.post.access !== 'owner' ||
    !props.access?.manage
  )
    return <>{props.children}</>;
  const page = identifier === 'facebook';
  const actions = props.access.actions;
  if (page && actions?.reply !== 'allowed')
    return (
      <>
        {actions?.reply === 'role' && (
          <p role="status">
            {t(
              'social_comments_no_create',
              'Your Page role does not allow posting or editing comments.'
            )}
          </p>
        )}
        <Choose.Provider
          value={props.selecting ? null : { context: props, canEdit: false }}
        >
          {props.children}
        </Choose.Provider>
      </>
    );
  return (
    <>
      {page && actions?.hide === 'role' && (
        <p role="status">
          {t(
            'social_comments_no_moderation',
            'Your Page role does not allow moderating visitor comments.'
          )}
        </p>
      )}
      <Composer {...props} />
    </>
  );
}

export function CommentSwitch({
  channel,
  post,
  block,
  refresh,
}: Pick<Props, 'channel' | 'post' | 'block' | 'refresh'>) {
  const t = useT();
  const { trigger, isMutating, error, data } = useCommentWrite(channel.id);
  const retry = useRef<string | undefined>(undefined);
  async function toggle() {
    if (
      post.commentingEnabled &&
      !retry.current &&
      !window.confirm(
        t(
          'social_comments_confirm_close',
          'Turn off new comments and replies on this post?'
        )
      )
    )
      return;
    const key = retry.current ?? crypto.randomUUID();
    retry.current = key;
    try {
      const result = await trigger({
        key,
        postId: post.id,
        commentingEnabled: !post.commentingEnabled,
      });
      if (result.status === 'confirmed') {
        retry.current = undefined;
        void refresh().catch(() => {});
      }
    } catch (error) {
      if (error instanceof Response) {
        if (error.status < 500) retry.current = undefined;
        if ([403, 409].includes(error.status)) block(error.status);
        if (error.status === 422) void refresh().catch(() => {});
      }
    }
  }
  return (
    <div className="flex flex-wrap gap-2 items-center">
      <button
        role="switch"
        aria-checked={post.commentingEnabled}
        type="button"
        className="inline-flex flex-row-reverse items-center gap-2 rounded focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-50"
        disabled={isMutating}
        onClick={toggle}
      >
        <span
          className={
            'flex w-9 rounded-full p-1 ' +
            (post.commentingEnabled
              ? 'justify-end bg-btnPrimary'
              : 'justify-start bg-gray-500')
          }
        >
          <span className="size-3 rounded-full bg-white" />
        </span>
        {t('social_comments_allow', 'Allow comments')}
      </button>
      {error && (
        <p role="alert">
          {t(
            'social_comments_write_failed',
            'Could not save this change. Try again.'
          )}
        </p>
      )}
      {data?.status === 'uncertain' && (
        <p role="alert">
          {t(
            'social_comments_uncertain',
            'Delivery is unconfirmed. Check before sending again.'
          )}
        </p>
      )}
    </div>
  );
}

// The by-post preview can still have a cursor after a withdrawn reply.
// Retain only its ID for archived discussions. A new version must verify the
// current author, body, visibility and parent before enabling a reply.
function useArchivedQuote(
  channelId: string,
  generation?: string,
  version?: string,
  id?: string
) {
  const fetch = useFetch();
  return useSWR(
    generation && id
      ? [
          '/social-comments/' +
            channelId +
            '/target?' +
            new URLSearchParams({ generation, target: id, quote: '1' }),
          version,
        ]
      : null,
    async ([url]: [string, string | undefined]) => {
      const response = await fetch(
        url,
        { cache: 'no-store' },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw response;
      const { rows } = await response.json();
      return (rows[0]?.quote as SocialComment | undefined) ?? null;
    },
    { keepPreviousData: false, revalidateOnFocus: false }
  );
}

export function ReplyAccount({ channel }: { channel: Integrations }) {
  return (
    <span className="ms-auto inline-flex min-w-0 items-center gap-1 text-xs text-[#686b78] dark:text-zinc-400">
      <PlatformIcon
        identifier={channel.identifier}
        size={18}
        iconClassName="rounded"
      />
      <bdi className="truncate">{channel.name}</bdi>
    </span>
  );
}

export const replyBox =
  'flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-newTableBorder bg-newBgColorInner px-3 py-2.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-btnPrimary';
export const replyInput =
  'block min-w-[min(100%,170px)] flex-1 resize-none bg-transparent text-sm leading-[21px] outline-none placeholder:text-[#848799] focus:ring-0';

function Composer({
  complete = true,
  version,
  channel,
  post,
  rows,
  byPost,
  selecting,
  advance,
  access,
  children,
  refresh,
  block,
}: Props) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const store = useContext(Drafts)!;
  const facebook = channel.identifier === 'facebook';
  const instagram = ['instagram', 'instagram-standalone'].includes(
    channel.identifier
  );
  const limit = facebook
    ? facebookCommentLimit
    : instagram
    ? instagramCommentLimit
    : tiktokCommentLimit;
  const scope = JSON.stringify([
    channel.id,
    channel.internalId,
    post.id,
    byPost ? null : rows[0]?.id,
  ]);
  const savedSelection = store.targets.get(scope);
  const selection: Selection = savedSelection ?? {
    reply: { rootId: byPost ? undefined : rows[0]?.id },
  };
  const { rootId, childId, liveChild } = selection.edit ?? selection.reply;
  const editing = !!selection.edit;
  const targetId = childId ?? rootId;
  const [childRoot, guide] = useState<string>();
  const [sent, setSent] = useState<{ rootId: string; replyId: string }>();
  const target = rows.find((row) => row.id === rootId);
  const preview = target?.replies.find((reply) => reply.id === childId);
  const offPage = !!(childId && !preview && target?.replyCursor);
  const generation = target?.handling?.generation;
  const quote = useArchivedQuote(
    channel.id,
    generation,
    version,
    offPage ? childId : undefined
  );
  const verified =
    quote.data && quote.data.rootId === rootId && quote.data.id === childId
      ? quote.data
      : undefined;
  const message = !childId
    ? target?.root
    : preview ?? (offPage ? (generation ? verified : liveChild) : undefined);
  const canEdit = facebook && access?.actions?.edit === 'allowed';
  // Suppress the quote and sending during verification. Retire only the
  // selection on a confirmed miss. Drafts are keyed by the original target.
  const checking = offPage && generation && quote.data === undefined;
  const missing = target
    ? target.root.blocked ||
      target.root.hidden ||
      (!checking &&
        (!message ||
          message.hidden ||
          message.blocked ||
          (editing && (!canEdit || message.ownership !== 'channel'))))
    : complete;
  useLayoutEffect(() => {
    // A blocked or hidden root remains the default List destination while
    // reading recovered history. Do not repeatedly reset it to itself.
    if (
      rootId &&
      missing &&
      savedSelection &&
      (byPost ||
        savedSelection.edit ||
        savedSelection.reply.childId ||
        rootId !== rows[0]?.id)
    ) {
      store.select(
        scope,
        { reply: { rootId: byPost ? undefined : rows[0]?.id } },
        savedSelection
      );
    }
  }, [rootId, missing, byPost, rows, scope, store, savedSelection]);
  const input = useRef<HTMLTextAreaElement>(null);
  const upload = useInboxUpload();
  const { trigger } = useCommentWrite(channel.id);
  const addressOf = (id?: string, edit = false) =>
    JSON.stringify([
      channel.id,
      channel.internalId,
      post.id,
      edit ? 'edit' : 'public',
      id,
    ]);
  const address = addressOf(targetId, editing);
  const draft = store.drafts.get(address);
  const friendsOnly =
    target?.root.visibility === 'friends_only' ||
    message?.visibility === 'friends_only';
  const audienceWarning = t(
    'social_comments_audience_changed',
    'This reply would be public. Review the audience before sending.'
  );
  function start(row?: Discussion, recipient?: SocialComment): CommentDraft {
    return {
      key: crypto.randomUUID(),
      text: '',
      audience:
        row?.root.visibility === 'friends_only' ||
        recipient?.visibility === 'friends_only'
          ? 'friends_only'
          : undefined,
      lastSeenVisitorCommentId: row?.handling?.lastSeenVisitorCommentId,
    };
  }
  function choose(row?: Discussion, child?: SocialComment, edit = false) {
    advance.cancelNavigation();
    const needsRoot = instagram && !!child;
    guide(needsRoot ? row?.id : undefined);
    if (!needsRoot) {
      const destination = {
        rootId: row?.id,
        childId: child?.id,
        liveChild: row?.handling?.generation ? undefined : child,
      };
      const key = addressOf(child?.id ?? row?.id, edit);
      if (row && !store.drafts.has(key)) {
        store.save(
          key,
          edit
            ? { key: crypto.randomUUID(), text: (child ?? row.root).text ?? '' }
            : start(row, child)
        );
      }
      store.select(
        scope,
        edit ? { ...selection, edit: destination } : { reply: destination }
      );
    }
    input.current?.focus();
  }
  function finishEdit() {
    store.select(scope, { reply: selection.reply }, selection);
  }
  async function attach(image?: File) {
    const current = draft ?? start(target, message);
    if (image)
      store.save(address, { ...current, checking: true, invalidImage: false });
    const valid = !image || (await checkImage(channel.identifier, image));
    store.save(address, {
      ...current,
      checking: false,
      invalidImage: !valid,
      image: valid ? image : undefined,
      uploadId: undefined,
      failed: false,
    });
  }
  const text = draft?.text ?? '';
  const length = [...text].length;
  const disabled =
    !!childRoot ||
    !!draft?.pending ||
    !!draft?.checking ||
    post.commentingEnabled === false ||
    (!!targetId &&
      (!target ||
        !message ||
        target.root.blocked ||
        message.blocked ||
        target.root.hidden ||
        message.hidden)) ||
    (editing && (!canEdit || message?.ownership !== 'channel'));
  const canSend =
    !disabled && (!!text.trim() || !!draft?.image) && length <= limit;
  const handling = useHandling(channel.id);
  const canHandle =
    !editing &&
    target?.handling?.canManage &&
    !target.handling.handled &&
    (draft ?? target.handling).lastSeenVisitorCommentId !== undefined;
  async function send(complete = false) {
    if (!draft || !canSend) return;
    if (
      draft.audience &&
      !friendsOnly &&
      !draft.uncertain &&
      !window.confirm(audienceWarning)
    )
      return;
    const audience = draft.uncertain
      ? draft.audience
      : friendsOnly
      ? ('friends_only' as const)
      : undefined;
    store.save(address, { ...draft, audience, pending: true });
    try {
      let replyId: string | undefined;
      // Freeze the queue before sending. On an uncertain delivery the same
      // key checks the receipt, even if a teammate has since reordered it.
      let completion = draft.completion;
      if ((complete || completion) && target?.handling) {
        try {
          completion = {
            generation: completion?.generation ?? target.handling.generation,
            remaining: await advance.capture(target.id, completion?.remaining),
          };
        } catch (error) {
          store.save(address, { ...draft, failed: true });
          if (error instanceof Response && [403, 409].includes(error.status))
            block(error.status);
          return;
        }
      }
      let uploadId = draft.uploadId;
      if (draft.image && !uploadId) {
        try {
          uploadId = await upload(
            '/social-comments/' + channel.id + '/uploads',
            draft.image
          );
        } catch (error) {
          // No provider write was attempted. Keep this draft editable.
          store.save(address, { ...draft, failed: true });
          if (error instanceof Response && [403, 409].includes(error.status))
            block(error.status);
          return;
        }
      }
      try {
        const result = await trigger({
          key: draft.key,
          postId: post.id,
          targetId,
          text,
          audience,
          uploadId,
          ...(editing && { edit: true as const }),
        });
        if (result.status !== 'confirmed') {
          store.save(address, {
            ...draft,
            uploadId,
            audience,
            uncertain: true,
            completion,
          });
          return;
        }
        // A confirmed send consumes only this target's draft. A conflict
        // in the separate handling step must never trigger another send.
        replyId = result.id;
        store.save(address);
        if (editing) finishEdit();
        else if (rootId && result.id) setSent({ rootId, replyId: result.id });
      } catch (error) {
        const reason =
          error instanceof Response && error.status === 400
            ? (await error.json().catch(() => null))?.reason
            : undefined;
        // The server reports an unavailable upload only when no send
        // reservation matches. A fresh upload requires another user action.
        const uncertain =
          reason !== 'upload_unavailable' &&
          (draft.uncertain ||
            !(error instanceof Response) ||
            error.status >= 500);
        store.save(address, {
          ...draft,
          uploadId: reason === 'upload_unavailable' ? undefined : uploadId,
          audience,
          completion: uncertain ? completion : undefined,
          failed: reason !== 'hidden' && reason !== 'audience_changed',
          hidden: reason === 'hidden',
          audienceChanged: reason === 'audience_changed',
          uncertain,
        });
        if (error instanceof Response) {
          if ([403, 409].includes(error.status)) block(error.status);
          if (error.status === 422) void refresh().catch(() => {});
        }
        return;
      }
      if (completion && target?.handling) {
        try {
          const result = await handling.trigger({
            generation: completion.generation,
            discussionId: target.id,
            handled: true,
            lastSeenVisitorCommentId: draft.lastSeenVisitorCommentId,
          });
          if (!result.skipped) {
            const next = await advance.next(completion.remaining);
            if (byPost && next)
              store.select(scope, { reply: { rootId: next } });
          }
          if (result.skipped) {
            const message = t(
              'social_comments_handling_conflict',
              'A new visitor comment arrived. Review it before marking this discussion as handled.'
            );
            await advance.conflict(target, message, replyId);
          }
        } catch (error) {
          if (error instanceof Response && [403, 409].includes(error.status))
            block(error.status);
          advance.interrupted();
        }
      }
      await refresh().catch(() => {});
    } finally {
      if (complete || draft.completion) advance.release();
    }
  }
  const destination = editing
    ? t('social_comments_edit_comment', 'Edit comment')
    : friendsOnly
    ? t('social_comments_friends_reply', 'Reply to friends only')
    : targetId
    ? t('social_comments_public_reply', 'Public reply')
    : t('social_comments_new_comment', 'New comment');
  return (
    <Choose.Provider
      value={
        selecting
          ? null
          : {
              choose,
              canEdit,
              context: { channel, access, refresh, block },
              retire: (id) => {
                guide(undefined);
                if (savedSelection && (id === targetId || id === rootId))
                  store.select(
                    scope,
                    { reply: { rootId: byPost ? undefined : rows[0]?.id } },
                    savedSelection
                  );
              },
            }
      }
    >
      <Sent.Provider value={sent}>
        {children}
        <div
          hidden={selecting}
          data-comment-editing={editing || undefined}
          className="sticky bottom-0 z-[5] !mt-auto -mx-6 px-6 shrink-0 space-y-2.5 border-t border-newTableBorder bg-newBgColorInner py-4 text-sm max-h-[48%] [@media(max-width:1050px)]:mx-0 [@media(max-width:1050px)]:px-0 overflow-y-auto"
        >
          <div className="flex flex-wrap gap-2 items-center">
            <span className="text-[13px] font-semibold">
              {message &&
              !editing &&
              !friendsOnly &&
              (message.author?.name || message.author?.username) ? (
                <>
                  {t('reply', 'Reply')}{' '}
                  <bdi>{message.author.username ?? message.author.name}</bdi>
                </>
              ) : (
                destination
              )}
            </span>{' '}
            {!editing && !disabled && !draft?.uncertain && (
              <QuickReplies
                key={address}
                channel={channel}
                input={input}
                limit={limit}
                visitor={message}
                onDenied={(status) => {
                  if (status === 422) void refresh().catch(() => {});
                  else block(status);
                }}
                onInsert={(value) =>
                  store.save(address, {
                    ...(draft ?? start(target, message)),
                    text: value,
                    failed: false,
                  })
                }
              />
            )}
            {!instagram && !editing && (
              <CommentAttachment
                key={'attachment:' + address}
                platform={channel.identifier}
                file={draft?.image}
                invalid={draft?.invalidImage}
                disabled={
                  !!draft?.pending || !!draft?.checking || !!draft?.uncertain
                }
                change={attach}
              />
            )}
            <ReplyAccount channel={channel} />
            {editing && (
              <button
                type="button"
                className={button}
                disabled={draft?.pending}
                onClick={() => {
                  if (!draft?.uncertain) store.save(address);
                  finishEdit();
                  input.current?.focus();
                }}
              >
                {t('cancel', 'Cancel')}
              </button>
            )}
            {targetId && !editing && (
              <button
                className="rounded py-1 text-xs text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
                type="button"
                onClick={() => choose()}
              >
                {t('social_comments_comment_on_post', 'Comment on post')}
              </button>
            )}
          </div>
          {message &&
            (byPost ||
              message.id !== rows[0]?.root.id ||
              editing ||
              (!message.author?.name && !message.author?.username)) && (
              <div className="line-clamp-1 border-s-2 border-btnPrimary ps-2 [overflow-wrap:anywhere]">
                <bdi className="font-medium">
                  {message.author?.username ?? message.author?.name}
                </bdi>{' '}
                <bdi>{message.text || t('collaboration_image', 'Image')}</bdi>
              </div>
            )}
          {childRoot && (
            <div role="status" className="flex flex-wrap gap-2 items-center">
              <p>
                {t(
                  'social_comments_two_levels',
                  'Instagram supports two levels. Choose the original comment to reply.'
                )}
              </p>
              <button
                type="button"
                className={button}
                onClick={() => {
                  const row = rows.find((item) => item.id === childRoot);
                  if (row) choose(row);
                }}
              >
                {t('social_comments_reply_root', 'Reply to original comment')}
              </button>
              <button
                type="button"
                className={button}
                onClick={() => guide(undefined)}
              >
                {t('cancel', 'Cancel')}
              </button>
            </div>
          )}
          {draft?.audienceChanged && <p role="alert">{audienceWarning}</p>}
          {draft?.failed && !draft.uncertain && (
            <p role="alert">
              {t(
                'social_comments_write_failed',
                'Could not save this change. Try again.'
              )}
            </p>
          )}
          {(target?.root.hidden || message?.hidden || draft?.hidden) && (
            <p role="status">
              {t(
                'social_comments_restore_first',
                'Restore the hidden comment before replying.'
              )}
            </p>
          )}
          {draft?.uncertain && (
            <p role="alert">
              {t(
                'social_comments_uncertain',
                'Delivery is unconfirmed. Check before sending again.'
              )}
            </p>
          )}
          <div className={replyBox}>
            <textarea
              dir="auto"
              ref={input}
              aria-label={destination}
              rows={2}
              placeholder={
                editing || friendsOnly
                  ? destination
                  : targetId
                  ? t('social_comments_write_reply', 'Write a public reply…')
                  : t('social_comments_write_comment', 'Comment on this post…')
              }
              className={replyInput}
              value={text}
              readOnly={
                !!draft?.pending ||
                !!draft?.checking ||
                !!draft?.uncertain ||
                !!childRoot
              }
              onChange={(event) =>
                store.save(address, {
                  ...(draft ?? start(target, message)),
                  text: event.target.value,
                  failed: false,
                })
              }
              onKeyDown={(event) => {
                if (
                  !event.nativeEvent.isComposing &&
                  event.key === 'Enter' &&
                  (event.metaKey || event.ctrlKey)
                ) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
              <bdi
                className={
                  length
                    ? 'text-xs text-[#686b78] dark:text-zinc-400'
                    : 'sr-only'
                }
              >
                {length.toLocaleString(language)} /{' '}
                {limit.toLocaleString(language)}
              </bdi>
              {canHandle && !draft?.uncertain && (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={() => void send(true)}
                  className="rounded-lg border border-btnPrimary/25 px-2.5 py-2 text-[13px] font-semibold text-btnPrimary hover:bg-violet-50 focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-50 dark:text-violet-300 dark:hover:bg-violet-950"
                >
                  {t(
                    'social_comments_send_handle_next',
                    'Send, handle and go to next'
                  )}
                </button>
              )}
              <button
                type="button"
                disabled={!canSend}
                onClick={() => void send()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-btnPrimary text-[13px] font-semibold text-white px-3 py-2 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-btnPrimary"
              >
                <FiSend aria-hidden="true" />
                {draft?.uncertain
                  ? t('social_comments_check_delivery', 'Check delivery')
                  : editing
                  ? t('save', 'Save')
                  : t('dm_reply_send', 'Send')}
              </button>
            </div>
          </div>
        </div>{' '}
      </Sent.Provider>
    </Choose.Provider>
  );
}
