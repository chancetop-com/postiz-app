import { PrivateMessage } from './comment.private';
import { CommentReaction } from './comment.reaction';
import { CommentRun } from './comment.run';
import { CommentActions } from './comment.actions';
import { VisitorHistory } from './comment.history';
import {
  profileByUsername,
  SocialProfileLink,
} from '@gitroom/frontend/components/ui/social.profile.link';
import { CommentImage } from './comment.image';
import { useContext, useId, type ReactNode } from 'react';
import { FilterContext } from './comment.filters';
import { Highlight } from './comment.highlight';
import clsx from 'clsx';
import {
  Avatar,
  identity,
} from '@gitroom/frontend/components/direct-messages/correspondent';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import type {
  SocialComment,
  SocialPost,
} from '@gitroom/helpers/utils/social-comments';

export function Message({
  item,
  badge,
  activityAt,
  actions,
  platform,
  post,
  channelId,
  compact,
  search,
}: {
  item: SocialComment;
  badge?: ReactNode;
  actions?: ReactNode;
  activityAt?: string;
  platform: string;
  channelId?: string;
  post?: SocialPost;
  compact?: boolean;
  search?: string;
}) {
  const t = useT();
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const context = useContext(FilterContext);
  const filter = post ? context : null;
  const authorId = item.author?.id;
  const authorLabelId = useId();
  const profile = {
    ...item.author,
    platform,
    picture: item.author?.avatar,
    correspondentId:
      item.author?.id || t('social_comments_unknown', 'Unknown commenter'),
  };
  const handle = profile.username && '@' + profile.username.replace(/^@/, '');
  const name = identity(profile);
  const timestamp = activityAt || item.publishedAt;
  const date = timestamp && new Date(timestamp);
  const author = (
    <>
      <Highlight text={name} search={search} />
      {handle &&
        name !== handle &&
        search &&
        handle.toLowerCase().includes(search.toLowerCase()) && (
          <>
            {' '}
            <Highlight text={handle} search={search} />
          </>
        )}
    </>
  );
  const authorProfile =
    platform === 'facebook' && item.ownership === 'channel'
      ? { facebookPageId: authorId }
      : profileByUsername(platform, profile.username, authorId);
  return (
    <>
      <span
        className={
          compact
            ? 'grid min-w-0 grid-cols-[26px_minmax(0,1fr)] items-start gap-x-2 gap-y-1.5'
            : 'flex min-w-0 items-start gap-3'
        }
      >
        <span
          className={clsx(
            'shrink-0 [&>span]:!bg-[#f3f0ff] [&>span]:!text-btnPrimary dark:[&>span]:!bg-violet-950 dark:[&>span]:!text-violet-200',
            compact
              ? '[&>span]:!size-[26px] [&>span]:!text-[11px]'
              : '[&>span]:!size-[37px] [&>span]:!text-[13px]'
          )}
        >
          <Avatar row={profile} source="comment" decorative />
        </span>
        <span className={compact ? 'contents' : 'min-w-0 flex-1'}>
          <span className="flex min-h-[26px] min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <bdi
              id={authorLabelId}
              className="min-w-0 truncate text-sm font-semibold"
            >
              {compact ? (
                author
              ) : (
                <SocialProfileLink {...authorProfile}>
                  {author}
                </SocialProfileLink>
              )}
            </bdi>
            {filter && !compact && authorId && item.ownership === 'visitor' && (
              <VisitorHistory
                authorLabelId={authorLabelId}
                channelId={filter.channelId}
                generation={filter.generation}
                visit={filter.visit}
                version={filter.version}
                commenter={authorId}
                name={name}
              />
            )}
            {badge}
            {item.origin === 'automated' && (
              <span className="text-xs rounded bg-btnSimple px-2 py-1 text-btnText">
                {t('social_comments_automated', 'Automated')}
              </span>
            )}
            {item.blocked && (
              <span className="text-xs rounded bg-btnSimple px-2 py-1 text-btnText">
                {t('social_comments_blocked', 'Blocked')}
              </span>
            )}
            {item.hidden && (
              <span className="text-xs rounded bg-btnSimple px-2 py-1 text-btnText">
                {t('social_comments_page_hidden', 'Hidden')}
              </span>
            )}
            {item.editedAt && (
              <span className="text-xs">
                {t('social_comments_edited', 'Edited')}
              </span>
            )}
            {date && Number.isFinite(date.getTime()) && (
              <time
                className="ms-auto whitespace-nowrap text-xs tabular-nums text-[#686b78] dark:text-zinc-400"
                title={date.toLocaleString(locale)}
                aria-label={
                  activityAt
                    ? t(
                        'social_comments_last_activity',
                        'Last activity {{time}}',
                        {
                          time: date.toLocaleString(locale, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          }),
                        }
                      )
                    : date.toLocaleString(locale)
                }
                dateTime={date.toISOString()}
              >
                {date.toDateString() === new Date().toDateString()
                  ? date.toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })
                  : date.toLocaleDateString(locale, {
                      month: 'short',
                      day: 'numeric',
                    })}
              </time>
            )}
          </span>
          <bdi
            className={clsx(
              '[overflow-wrap:anywhere]',
              compact
                ? 'col-span-2 line-clamp-2 text-sm leading-[21px]'
                : 'mt-2 block whitespace-pre-wrap text-[15px] leading-[25px]'
            )}
          >
            {item.visibility === 'friends_only' && (
              <span className="block font-semibold">
                {t('social_comments_friends', 'Friends only')}
              </span>
            )}
            {item.text?.trim() ? (
              <Highlight text={item.text} search={search} compact={compact} />
            ) : (
              t('collaboration_image', 'Image')
            )}
          </bdi>
          {!compact &&
            item.attachments?.map(({ url }) => (
              <CommentImage key={url} src={url} />
            ))}
          {!compact && !!item.matchedKeywords?.length && (
            <span className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[#686b78] dark:text-zinc-400">
              {t('social_comments_matched_keywords', 'Matched keywords')}
              {item.matchedKeywords.map((phrase) => (
                <bdi
                  key={phrase}
                  className="max-w-full rounded bg-btnSimple px-2 py-1 text-btnText [overflow-wrap:anywhere]"
                >
                  {phrase}
                </bdi>
              ))}
            </span>
          )}
          {!compact && (
            <span className="mt-2.5 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#686b78] empty:hidden dark:text-zinc-400">
              {actions}
              {post &&
                channelId &&
                !item.hidden &&
                !item.blocked &&
                item.privateReply && (
                  <PrivateMessage
                    postId={post.id}
                    name={name}
                    item={item}
                    target={item.privateReply.target}
                  />
                )}
              <CommentReaction item={item} />
              {post && channelId && (
                <CommentActions key={item.id} item={item} name={name} />
              )}
            </span>
          )}
          {!compact && item.run && (
            <CommentRun
              run={item.run}
              excerpt={
                item.text && (
                  <>
                    <bdi>{name}</bdi> · <bdi>{item.text}</bdi>
                  </>
                )
              }
            />
          )}
        </span>
      </span>
    </>
  );
}
