'use client';

import type { InvitationStatus } from '@gitroom/helpers/utils/collaboration';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import SafeImage from '@gitroom/react/helpers/safe.image';
import clsx from 'clsx';
import { useMemo, useState } from 'react';
import {
  fromUtc,
  getTimezone,
} from '@gitroom/frontend/components/layout/set.timezone';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';

export function PostTime({ publishedAt }: { publishedAt: string }) {
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const timeZone = getTimezone();
  const format = useMemo(
    () =>
      new Intl.DateTimeFormat(language, {
        timeZone,
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [language, timeZone]
  );
  const date = fromUtc(publishedAt);
  if (!date.isValid()) return null;
  return <time dateTime={publishedAt}>{format.format(date.toDate())}</time>;
}

export function PostLink({ permalink }: { permalink: string }) {
  const t = useT();
  if (!/^https?:\/\//i.test(permalink)) return null;
  return (
    <a
      className="inline-block underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-btnPrimary"
      href={permalink}
      target="_blank"
      rel="noopener noreferrer"
    >
      {t('open_post', 'Open Post')}
    </a>
  );
}

export function PreviewUnavailable() {
  const t = useT();
  return (
    <p className="rounded-lg bg-newBgColor p-8 text-center text-sm">
      {t('collaboration_unavailable', 'Media preview unavailable.')}
    </p>
  );
}

export function PostThumbnail({
  src,
  videoSrc,
}: {
  src: string | null;
  videoSrc?: string;
}) {
  const t = useT();
  const [failed, setFailed] = useState<string>();
  const url = src || videoSrc;
  if (!url || failed === url) return <PreviewUnavailable />;
  const label = t('post_preview', 'Post Preview');
  const className =
    'w-full max-h-[45vh] rounded-lg object-contain bg-newBgColor';
  const onError = () => setFailed(url);
  return src ? (
    <SafeImage src={src} alt={label} onError={onError} className={className} />
  ) : (
    <VideoFrame
      url={url}
      label={label}
      onError={onError}
      className={className}
    />
  );
}

export function MediaType({ type }: { type: string }) {
  const t = useT();
  switch (type) {
    case 'IMAGE':
      return t('collaboration_image', 'Image');
    case 'VIDEO':
      return t('collaboration_video', 'Video');
    case 'CAROUSEL_ALBUM':
      return t('collaboration_carousel', 'Carousel');
    case 'REEL':
      return t('collaboration_reel', 'Reel');
    case 'STORY':
      return t('collaboration_story', 'Story');
    default:
      return t('media', 'Media');
  }
}

const badgeColors = {
  Pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100',
  Accepted:
    'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100',
  Declined: 'bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-100',
};

export function StatusBadge({ status }: { status: InvitationStatus }) {
  const t = useT();
  const labels = {
    Pending: t('collaboration_pending', 'Pending'),
    Accepted: t('collaboration_agreed', 'Accepted'),
    Declined: t('collaboration_declined', 'Declined'),
  };
  return (
    <span
      className={clsx(
        'inline-block min-w-0 max-w-full [overflow-wrap:anywhere] rounded-full px-3 py-1',
        status ? badgeColors[status] : 'bg-newTableHeader'
      )}
    >
      {status
        ? labels[status]
        : t('collaboration_not_queryable', 'Status unavailable')}
    </span>
  );
}
