import {
  ReactionAlternative,
  useReactionFailureToast,
} from './comment.reaction';
import { FiHeart, FiCheckCircle, FiSend } from '@meronex/icons/fi';
import { useHandling } from './discussion.handling';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import { useRef, useState, useContext } from 'react';
import useSWRMutation from 'swr/mutation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import {
  instagramCommentLimit,
  tiktokCommentLimit,
} from '@gitroom/helpers/utils/social-comments';
import type {
  SocialMention,
  MentionWrite,
  MentionScope,
} from '@gitroom/helpers/utils/social-mentions';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import { QuickReplies } from './quick.replies';
import {
  Drafts,
  ReplyAccount,
  replyBox,
  replyInput,
  type CommentDraft,
} from './comment.composer';

const button =
  'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-50';
type Props = {
  item: SocialMention;
  channel: Integrations;
  refresh: () => Promise<unknown>;
  clear: () => void;
};

export function useMentionOrder(channelId: string) {
  const fetch = useFetch();
  return useSWRMutation(
    '/social-comments/' + channelId + '/mentions/order',
    async (url: string, { arg }: { arg: string }) => {
      const response = await fetch(
        url + '?' + arg,
        { cache: 'no-store' },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw response;
      return (await response.json()) as string[];
    }
  );
}

function useMentionWrite(channel: string) {
  const fetch = useFetch();
  return useSWRMutation(
    '/social-comments/' + channel + '/mentions/send',
    async (url: string, { arg }: { arg: MentionWrite }) => {
      const result = await fetch(
        url,
        { method: 'POST', body: JSON.stringify(arg) },
        { returnHandledResponse: true }
      );
      if (!result.ok) throw result;
      return (await result.json()) as { status: 'confirmed' | 'uncertain' };
    }
  );
}

export type Advance = {
  prepare: (id: string) => Promise<NonNullable<CommentDraft['completion']>>;
  finish: (item: SocialMention, draft: CommentDraft) => Promise<void>;
};
export function MentionComposer({
  item,
  channel,
  refresh,
  clear,
  advance,
}: Props & { advance?: Advance }) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const input = useRef<HTMLTextAreaElement>(null);
  const { drafts, save } = useContext(Drafts)!;
  const address = JSON.stringify([
    'mention',
    channel.id,
    channel.internalId,
    item.id,
  ]);
  const draft = drafts.get(address);
  const { trigger } = useMentionWrite(channel.id);
  const limit =
    channel.identifier === 'tiktok-business'
      ? tiktokCommentLimit
      : instagramCommentLimit;
  const text = draft?.text ?? '';
  const length = [...text].length;
  const locked = !!(draft?.pending || draft?.uncertain);
  const destination =
    item.type === 'caption'
      ? t('social_comments_new_comment', 'New comment')
      : t('social_comments_public_reply', 'Public reply');
  const disabled = !text.trim() || length > limit || draft?.pending;
  function edit(value: string) {
    if (locked) return;
    const start: CommentDraft = draft ?? {
      text: '',
      key: crypto.randomUUID(),
      lastSeenVisitorCommentId: item.lastSeenVisitorCommentId,
    };
    save(address, value ? { ...start, text: value, failed: false } : undefined);
  }
  async function send(andHandle = false) {
    if (disabled || !draft) return;
    save(address, { ...draft, pending: true });
    // An uncertain delivery keeps its key and pre-send queue. Checking
    // the same receipt must not send again or capture a different visitor.
    let completion = draft.uncertain ? draft.completion : undefined;
    if (andHandle) {
      try {
        completion = await advance?.prepare(item.id);
      } catch (error) {
        save(address, { ...draft, failed: true });
        if (error instanceof Response && [403, 409].includes(error.status))
          clear();
        return;
      }
    }
    const submitted = { ...draft, completion };
    save(address, { ...submitted, pending: true });
    try {
      const result = await trigger({
        key: draft.key,
        mentionId: item.id,
        text,
      });
      if (result.status !== 'confirmed') {
        save(address, { ...submitted, uncertain: true });
        return;
      }
    } catch (error) {
      const status = error instanceof Response ? error.status : 0;
      save(address, {
        ...submitted,
        failed: true,
        uncertain: draft.uncertain || !status || status >= 500,
      });
      if ([403, 409, 422].includes(status)) clear();
      return;
    }
    // Confirmation consumes the submitted draft even if handling conflicts.
    save(address);
    if (completion && advance) await advance.finish(item, submitted);
    else await refresh().catch(clear);
  }
  return (
    <div className="sticky bottom-0 shrink-0 space-y-2 border-t border-newTableBorder bg-newBgColorInner px-6 py-4 [@media(max-width:1024px)]:px-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="font-semibold">
          {item.type === 'comment' ? t('reply', 'Reply') : destination}{' '}
          {item.author && <bdi>{item.author}</bdi>}
        </span>
        {!locked && (
          <QuickReplies
            channel={channel}
            input={input}
            limit={limit}
            visitor={{
              id: item.id,
              author: { name: item.author },
              ownership: 'visitor',
            }}
            onInsert={edit}
            onDenied={clear}
          />
        )}
        <ReplyAccount channel={channel} />
      </div>
      <div className={replyBox}>
        <textarea
          ref={input}
          rows={2}
          aria-label={[destination, channel.name, item.author]
            .filter(Boolean)
            .join(' · ')}
          placeholder={
            item.type === 'comment'
              ? t('social_comments_write_reply', 'Write a public reply…')
              : t('social_comments_write_comment', 'Comment on this post…')
          }
          className={replyInput}
          readOnly={locked}
          value={text}
          onChange={(event) => edit(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing &&
              !locked
            ) {
              event.preventDefault();
              void send();
            }
          }}
        />

        <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
          <span
            className={
              length ? 'text-xs text-[#686b78] dark:text-zinc-400' : 'sr-only'
            }
          >
            {length.toLocaleString(language)} / {limit.toLocaleString(language)}
          </span>
          <button
            type="button"
            className={
              button +
              ' order-last bg-btnPrimary text-white enabled:hover:bg-btnPrimary'
            }
            disabled={disabled}
            onClick={() => void send()}
          >
            <FiSend aria-hidden="true" />
            {draft?.uncertain
              ? t('social_comments_check_delivery', 'Check delivery')
              : t('dm_reply_send', 'Send')}
          </button>
          {advance && !draft?.uncertain && (
            <button
              type="button"
              className={
                button +
                ' border border-btnPrimary/25 text-btnPrimary dark:text-violet-300'
              }
              disabled={
                disabled || draft?.lastSeenVisitorCommentId === undefined
              }
              onClick={() => void send(true)}
            >
              {t(
                'social_comments_send_handle_next',
                'Send, handle and go to next'
              )}
            </button>
          )}
        </div>
      </div>{' '}
      {(draft?.uncertain || draft?.failed) && (
        <p role="alert">
          {draft.uncertain
            ? t(
                'social_comments_uncertain',
                'Delivery is unconfirmed. Check before sending again.'
              )
            : t(
                'social_comments_write_failed',
                'Could not save this change. Try again.'
              )}
        </p>
      )}
    </div>
  );
}

export function MentionActions({
  item,
  channel,
  refresh,
  clear,
  scope,
}: Props & { scope: MentionScope & { generation?: string } }) {
  const t = useT();
  const toast = useToaster();
  const handling = useHandling(channel.id, true);
  const generation = scope.actionGeneration ?? scope.generation;
  const blocked = (error: unknown) => {
    if (error instanceof Response && [403, 409, 422].includes(error.status))
      clear();
  };
  async function change() {
    if (!generation) return;
    const handled = !item.handled;
    try {
      const { changed, skipped } = await handling.trigger({
        generation,
        handled,
        items: [
          {
            mentionId: item.id,
            ...(handled && {
              lastSeenVisitorCommentId: item.lastSeenVisitorCommentId,
            }),
          },
        ],
      });
      if (skipped || !changed) {
        toast.show(
          t(
            'social_mentions_handling_skipped',
            'Status unchanged. Review the latest mention.'
          ),
          'warning'
        );
      } else {
        toast.show(
          handled
            ? t('social_mentions_marked_handled', 'Marked as handled')
            : t('social_mentions_marked_unhandled', 'Marked as unhandled')
        );
      }
    } catch (error) {
      blocked(error);
      toast.show(
        t(
          'social_comments_write_failed',
          'Could not save this change. Try again.'
        ),
        'warning'
      );
      return;
    }
    await refresh().catch(blocked);
  }

  if (!generation) return null;
  return (
    <button
      type="button"
      className={button + ' border border-newTableBorder'}
      disabled={
        handling.isMutating ||
        (!item.handled && item.lastSeenVisitorCommentId === undefined)
      }
      onClick={() => void change()}
    >
      <FiCheckCircle aria-hidden="true" />
      {item.handled
        ? t('social_comments_mark_unhandled', 'Mark as unhandled')
        : t('social_comments_mark_handled', 'Mark as handled')}
    </button>
  );
}

export function MentionReactions({
  item,
  channel,
  refresh,
  clear,
  scope,
}: Props & { scope: MentionScope }) {
  const t = useT();
  const showFailure = useReactionFailureToast();
  const reaction = useMentionWrite(channel.id);
  const [denied, deny] = useState(false);
  async function react(liked: boolean) {
    try {
      const result = await reaction.trigger({
        key: crypto.randomUUID(),
        mentionId: item.id,
        liked,
      });
      if (result.status !== 'confirmed') return;
    } catch (error) {
      if (
        error instanceof Response &&
        error.status === 422 &&
        (await error.json().catch(() => null))?.reason === 'missing_consent'
      )
        deny(true);
      else if (
        error instanceof Response &&
        [403, 409, 422].includes(error.status)
      )
        clear();
      else showFailure();
      return;
    }
    await refresh().catch(clear);
  }
  const comment = item.type === 'comment';
  const unlike = (
    <button
      className={button}
      type="button"
      disabled={reaction.isMutating}
      onClick={() => void react(false)}
    >
      {item.liked && (
        <FiHeart className="fill-current text-rose-600" aria-hidden="true" />
      )}
      {comment
        ? t('social_mentions_unlike_comment', 'Unlike')
        : t('social_mentions_unlike_post', 'Unlike')}
    </button>
  );
  const instagram = channel.identifier === 'instagram';

  const unknown = comment && item.lastSeenVisitorCommentId == null;
  return (
    <>
      {instagram &&
        !unknown &&
        (denied ||
        scope.like === 'missing_consent' ||
        scope.unlike === 'missing_consent' ? (
          <>
            <span>
              {t(
                'social_comments_like_consent',
                'Likes need additional permission.'
              )}
            </span>
            <ReconnectChannel
              inline
              channel={channel}
              purpose="social-comments"
            />
          </>
        ) : reaction.data?.status === 'uncertain' ? (
          <span role="alert">
            {t(
              'social_comments_check_instagram',
              'Reaction unconfirmed. Check on Instagram.'
            )}
          </span>
        ) : (
          <>
            {scope.like === 'allowed' && !item.liked && (
              <button
                className={button}
                type="button"
                disabled={reaction.isMutating}
                onClick={() => void react(true)}
              >
                <FiHeart aria-hidden="true" />
                {comment
                  ? t('social_mentions_like_comment', 'Like')
                  : t('social_mentions_like_post', 'Like')}
              </button>
            )}
            {scope.unlike === 'allowed' &&
              item.liked !== false &&
              (item.liked === undefined && scope.like === 'allowed' ? (
                <ReactionAlternative>{unlike}</ReactionAlternative>
              ) : (
                unlike
              ))}
          </>
        ))}
    </>
  );
}
