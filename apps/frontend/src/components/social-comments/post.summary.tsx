import {
  FiArrowUpRight,
  FiMessageCircle,
  FiImage,
  FiFilter,
} from '@meronex/icons/fi';
import { MutePost } from './comment.mute';
import { useContext, useState, type ReactNode } from 'react';
import { FilterContext } from './comment.filters';
import { Highlight } from './comment.highlight';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import {
  MediaViewer,
  ViewerMedia,
} from '@gitroom/frontend/components/ui/media.viewer';
import { PlayIcon } from '@gitroom/frontend/components/ui/icons';
import SafeImage from '@gitroom/react/helpers/safe.image';
import type { SocialPost } from '@gitroom/helpers/utils/social-comments';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';

type Gallery = NonNullable<SocialPost['media']>;
const focus = 'rounded-md focus-visible:ring-2 focus-visible:ring-btnPrimary';
function GalleryViewer({
  items,
  dismiss,
}: {
  items: Gallery;
  dismiss: () => void;
}) {
  const t = useT();
  const [index, select] = useState(0);
  const [failed, fail] = useState<number>();
  const item = items[index] ?? items[0];
  const source = item.url ?? item.thumbnail;
  const kind = item.url ? item.type : 'image';
  return (
    <MediaViewer
      kind={kind}
      label={t('social_comments_preview', 'Preview media')}
      onClose={dismiss}
      navigation={
        items.length > 1 ? { index, count: items.length, select } : undefined
      }
    >
      {source && failed !== index ? (
        <ViewerMedia
          key={index}
          kind={kind}
          src={source}
          ephemeral
          onError={() => fail(index)}
        />
      ) : (
        <p role="status">
          {t('social_comments_unavailable', 'Preview unavailable.')}
        </p>
      )}
    </MediaViewer>
  );
}

export function Cover({
  items,
  variant,
}: {
  items: Gallery;
  variant?: 'compact' | 'featured' | 'mention' | 'directory';
}) {
  const t = useT();
  const [open, toggle] = useState(false);
  const [expired, fail] = useState<string>();
  const first = items[0];
  const url =
    first.thumbnail || (first.type === 'image' ? first.url : undefined);
  return (
    <>
      <button
        className={
          focus +
          ' relative flex shrink-0 items-center justify-center overflow-hidden bg-btnSimple text-btnText ' +
          (variant === 'compact'
            ? 'size-5 !rounded-[5px]'
            : variant === 'directory'
            ? 'h-[72px] w-[76px] !rounded-[10px]'
            : variant === 'mention'
            ? 'h-[140px] w-[185px] !rounded-xl [@media(max-width:1024px)]:w-28 [@media(max-width:1024px)]:h-24'
            : variant === 'featured'
            ? 'h-[94px] w-36 !rounded-[10px] [@media(max-width:1100px)]:h-16 [@media(max-width:1100px)]:w-24'
            : 'size-16')
        }
        type="button"
        aria-label={t('social_comments_preview', 'Preview media')}
        onClick={() => toggle(true)}
      >
        {url && url !== expired ? (
          <SafeImage
            src={url}
            alt={t('social_comments_preview', 'Preview media')}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-full object-cover"
            onError={() => fail(url)}
          />
        ) : (
          first.type === 'image' && <FiImage aria-label={t('media', 'Media')} />
        )}
        {variant === 'featured' && items.length > 1 && (
          <span className="absolute bottom-1 end-1 rounded bg-black/60 px-1 text-xs text-white">
            {items.every((entry) => entry.type === 'image')
              ? t('social_comments_images', '{{value}} images', {
                  count: items.length,
                  value: String(items.length),
                })
              : items.length}
          </span>
        )}
        {variant !== 'compact' && first.type === 'video' && (
          <span
            aria-hidden="true"
            className="absolute rounded-full bg-black/60 text-white p-1"
          >
            <PlayIcon />
          </span>
        )}
      </button>
      {open && <GalleryViewer items={items} dismiss={() => toggle(false)} />}
    </>
  );
}

export function hasNonVisibleComments(post: SocialPost) {
  return (
    post.totalCommentCount !== undefined &&
    post.visibleCommentCount !== undefined &&
    post.totalCommentCount > post.visibleCommentCount
  );
}

export function CommentCounts({ post }: { post: SocialPost }) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const { totalCommentCount: total, visibleCommentCount: visible } = post;
  if (total === undefined || visible === undefined) return null;
  return (
    <span className="block text-xs">
      {total === visible
        ? t('social_comments_total', '{{total}} comments', {
            count: total,
            total: total.toLocaleString(language),
          })
        : t(
            'social_comments_counts',
            '{{total}} comments · {{visible}} visible',
            {
              count: total,
              total: total.toLocaleString(language),
              visible: visible.toLocaleString(language),
            }
          )}
    </span>
  );
}

export function InboxThumbnail({ media }: { media: SocialPost['media'] }) {
  const [failed, fail] = useState<string>();
  const first = media?.[0];
  const src =
    first?.thumbnail || (first?.type === 'image' ? first.url : undefined);
  if (!src || src === failed) return null;
  return (
    <SafeImage
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className="size-5 shrink-0 rounded-md object-cover"
      onError={() => fail(src)}
    />
  );
}

// A caption can be the only text a network supplies. Never repeat its
// first line under the title or invent an excerpt for an empty post.
export function postText(post: Pick<SocialPost, 'title' | 'caption'>) {
  const caption = post.caption?.trim() || '';
  const title = post.title?.trim() || caption.split(/\r?\n/, 1)[0];
  const body =
    title &&
    caption.startsWith(title) &&
    (caption.length === title.length ||
      /^[\r\n\s·–—-]/.test(caption.slice(title.length)))
      ? caption
          .slice(title.length)
          .replace(/^[ \t]*[·–—-]?[ \t]*/, '')
          .trim()
      : caption;
  return { title, body };
}

export function PostRow({
  post,
  search,
}: {
  post: SocialPost;
  search?: string;
}) {
  const t = useT();
  const title =
    postText(post).title || t('social_comments_details', 'Post details');
  return (
    <span className="flex min-w-0 items-center gap-3.5">
      <span
        aria-hidden="true"
        className="flex h-[72px] w-[76px] shrink-0 items-center justify-center rounded-[10px] bg-newTableHeader text-[#686b78]"
      >
        {!post.media?.length && <FiImage />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <bdi className="truncate text-sm font-semibold">
          <Highlight text={title} search={search} compact />
        </bdi>
        {search &&
          post.title &&
          post.caption &&
          post.caption !== title &&
          post.caption.toLowerCase().includes(search.toLowerCase()) && (
            <bdi className="line-clamp-2 text-xs">
              <Highlight text={post.caption} search={search} compact />
            </bdi>
          )}
        <Metadata post={post} directory />
      </span>
    </span>
  );
}

function Metadata({
  post,
  directory,
  account,
}: {
  account?: string;
  post: SocialPost;
  directory?: boolean;
}) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const date = post.publishedAt && new Date(post.publishedAt);
  const videos =
    post.media?.filter((item) => item.type === 'video').length ?? 0;
  const images = (post.media?.length ?? 0) - videos;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#686b78] dark:text-zinc-400">
      {account && <bdi className="max-w-[55%] truncate">{account}</bdi>}
      {account && date && <span aria-hidden="true">·</span>}
      {date && Number.isFinite(date.getTime()) && (
        <time dateTime={date.toISOString()}>
          {date.toLocaleString(language, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            ...(date.getFullYear() !== new Date().getFullYear() && {
              year: 'numeric' as const,
            }),
          })}
        </time>
      )}
      {!account && images > 0 && (
        <span>
          {t('social_comments_images', '{{value}} images', {
            count: images,
            value: images.toLocaleString(language),
          })}
        </span>
      )}
      {!account && videos > 0 && (
        <span>
          {t('social_comments_videos', '{{value}} videos', {
            count: videos,
            value: videos.toLocaleString(language),
          })}
        </span>
      )}
      <span
        className={
          directory
            ? 'flex w-full flex-wrap items-center gap-x-3 gap-y-1'
            : account
            ? 'sr-only'
            : 'contents'
        }
      >
        <span
          className={
            directory
              ? 'rounded bg-black/[0.04] px-1.5 py-0.5 text-[11px] dark:bg-white/10'
              : undefined
          }
        >
          {post.source === 'native'
            ? t('social_comments_native', 'Published on the platform')
            : post.source === 'postiz'
            ? directory
              ? 'Postiz'
              : t('social_comments_postiz', 'Published with Postiz')
            : t('social_comments_unknown_source', 'Unknown source')}
        </span>
        {directory &&
          post.totalCommentCount !== undefined &&
          post.visibleCommentCount !== undefined && (
            <span className="inline-flex items-center gap-1 group-aria-pressed:text-btnPrimary dark:group-aria-pressed:text-violet-300">
              <FiMessageCircle aria-hidden="true" size={13} />
              <CommentCounts post={post} />
            </span>
          )}
      </span>
      {post.muted && (
        <span className="font-semibold">
          {t('social_comments_post_muted', 'Muted')}
        </span>
      )}
      {post.commentingEnabled === false && (
        <span className="font-semibold">
          {t('social_comments_closed', 'Comments closed')}
        </span>
      )}
    </span>
  );
}

function Original({ post }: { post: SocialPost }) {
  const t = useT();
  if (!post.permalink) return null;
  return (
    <a
      className={
        focus +
        ' inline-flex items-center gap-0.5 text-xs font-semibold text-btnPrimary hover:underline dark:text-violet-300'
      }
      href={post.permalink}
      target="_blank"
      rel="noopener noreferrer"
    >
      {t('social_comments_original', 'View original')}
      <FiArrowUpRight aria-hidden="true" size={14} />
    </a>
  );
}

type Summary = {
  collapseText?: boolean;
  search?: string;
  post: SocialPost;
  channel: Integrations;
};
export function PostTitle({
  permalink,
  children,
}: {
  permalink?: string;
  children: ReactNode;
}) {
  return permalink ? (
    <a
      href={permalink}
      target="_blank"
      rel="noopener noreferrer"
      className={focus + ' hover:underline'}
    >
      {children}
    </a>
  ) : (
    <>{children}</>
  );
}

export function PostSummary({ post, channel, search, collapseText }: Summary) {
  const t = useT();
  const filter = useContext(FilterContext);
  const { title: heading, body } = postText(post);
  const title = heading || t('social_comments_details', 'Post details');
  const links = (
    <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-[#686b78] dark:text-zinc-400">
      <Original post={post} />
      <MutePost key={post.id} channel={channel.id} post={post} />
      {filter && (
        <button
          type="button"
          className={focus + ' p-1 hover:text-btnPrimary'}
          title={t('social_comments_by_publication', 'Filter by post')}
          aria-label={t('social_comments_by_publication', 'Filter by post')}
          onClick={() => filter.byPost(post)}
        >
          <FiFilter size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
  return (
    <div className="flex items-start gap-4">
      {!!post.media?.length && <Cover items={post.media} variant="featured" />}
      <div
        className={
          'min-w-0 flex-1 space-y-1.5 ' +
          (collapseText ? '[@media(max-width:760px)]:hidden' : '')
        }
      >
        <div className="flex flex-wrap-reverse items-end gap-x-3 gap-y-1">
          <h3
            title={title}
            className="min-w-0 max-w-full text-start line-clamp-2 grow basis-24 text-[16px] leading-[23px] font-semibold [overflow-wrap:anywhere]"
          >
            <PostTitle permalink={post.permalink}>
              <bdi>
                <Highlight text={title} search={search} compact />
              </bdi>
            </PostTitle>
          </h3>
          {links}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 text-[#686b78] dark:text-zinc-400">
          <Metadata post={post} account={channel.name} />
        </div>
        {body && (
          <bdi className="line-clamp-2 text-[13px] leading-5 text-[#555969] [overflow-wrap:anywhere] dark:text-zinc-300">
            <Highlight text={body} search={search} compact />
          </bdi>
        )}
      </div>
    </div>
  );
}
