import { usePreviewReplies, useVisibleReplies } from './use.moderation.preview';
import { useEffect, useState, useRef, useLayoutEffect } from 'react';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import type {
  Discussion,
  SocialComment,
} from '@gitroom/helpers/utils/social-comments';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import { ReplyButton, useSentReply } from './comment.composer';
import { Message } from './comment.message';
import { useCommentPages } from './use.comment.pages';

const button =
  'rounded-md text-sm font-semibold underline underline-offset-4 py-2 focus-visible:ring-2 focus-visible:ring-btnPrimary';

export function PostReplies({
  version,
  channel,
  discussion,
  order,
  targetId: jumpId,
  search,
}: {
  version?: string;
  order?: string;
  targetId?: string;
  search?: string;
  channel: Integrations;
  discussion: Discussion;
}) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const [requested, show] = useState<number>();
  const sentId = useSentReply(discussion.id);
  const targetId = sentId ?? jumpId;
  const [dismissed, dismiss] = useState<string>();
  const locating =
    !!targetId && (sentId ? dismissed !== sentId : requested === undefined);
  const target = useRef<HTMLDivElement>(null);
  const { rows, cursor, next, isValidating, error, retry, setSize, data } =
    useCommentPages<SocialComment>(
      '/social-comments/' +
        channel.id +
        '/replies' +
        (order ? '?order=' + encodeURIComponent(order) : ''),
      (requested !== undefined &&
        requested > 1 &&
        requested > discussion.replies.length) ||
        (locating && !discussion.replies.some((row) => row.id === targetId))
        ? discussion.replyCursor
        : null,
      discussion.handling?.generation,
      version,
      true
    );
  const replies = usePreviewReplies(discussion, rows);
  const pending = data ? cursor : discussion.replyCursor;
  const position = locating
    ? replies.findIndex((row) => row.id === targetId)
    : -1;
  const limit = Math.max(requested ?? 1, position + 1);
  useVisibleReplies(discussion, replies.slice(0, limit));
  const loading =
    !!pending &&
    (locating ? position < 0 : limit > 1 && limit > replies.length);
  useLayoutEffect(() => {
    if (!locating || loading || sentId) return;
    const item = target.current;
    if (item) {
      item.focus({ preventScroll: true });
      item.scrollIntoView({ block: 'nearest' });
    }
  }, [locating, loading, targetId, sentId]);
  useEffect(() => {
    if (loading && cursor && !isValidating && !error) void setSize(next);
  }, [loading, cursor, isValidating, error, next, setSize]);
  const more = !!pending || replies.length > limit;
  const count =
    discussion.visibleReplyCount === undefined
      ? undefined
      : discussion.visibleReplyCount -
        (replies[0]?.id === discussion.replies[0]?.id ? 1 : 0);
  const collapse = t('collapse', 'Collapse');
  if (!replies.length && !pending) return null;
  return (
    <div className="ms-4 ps-4 border-s border-newTableBorder space-y-3">
      {replies.slice(0, limit).map((reply) => (
        <div
          key={reply.id}
          ref={reply.id === targetId ? target : undefined}
          tabIndex={-1}
          className="rounded-md focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-btnPrimary"
        >
          <Message
            actions={<ReplyButton row={discussion} child={reply} />}
            channelId={channel.id}
            post={discussion.post}
            item={reply}
            search={search}
            platform={channel.identifier}
          />
        </div>
      ))}
      {error && !isValidating && (
        <p role="alert">
          {t('social_comments_failed', 'Could not load comments.')}
        </p>
      )}
      {(more || limit > 1) && (
        <div className="flex flex-wrap gap-x-4">
          <button
            className={button}
            type="button"
            aria-expanded={limit > 1}
            aria-disabled={loading && !error}
            onClick={() => {
              if (error && !isValidating) return retry();
              if (!loading) {
                dismiss(sentId);
                show(more ? limit + 10 : 1);
              }
            }}
          >
            {error && !isValidating
              ? t('collaboration_retry', 'Retry')
              : loading
              ? t('loading', 'Loading')
              : !more
              ? collapse
              : limit > 1
              ? t('show_more', '+ Show more')
              : count !== undefined && count > 0
              ? t('social_comments_remaining', 'Show {{value}} more replies', {
                  count,
                  value: count.toLocaleString(language),
                })
              : t(
                  'social_comments_remaining_unknown',
                  'Show remaining replies'
                )}
          </button>
          {limit > 1 && more && (
            <button
              type="button"
              className={button}
              onClick={() => {
                dismiss(sentId);
                show(1);
              }}
            >
              {collapse}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
