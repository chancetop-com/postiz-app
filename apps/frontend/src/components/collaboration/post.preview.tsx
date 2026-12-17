'use client';

import { useState } from 'react';
import clsx from 'clsx';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PlayIcon,
} from '@gitroom/frontend/components/ui/icons';
import {
  MediaViewer,
  ViewerMedia,
} from '@gitroom/frontend/components/ui/media.viewer';

function PreviewUnavailable() {
  const t = useT();
  return (
    <p className="grid h-full place-items-center px-4 text-center text-sm">
      {t('collaboration_unavailable', 'Media preview unavailable.')}
    </p>
  );
}

type PreviewMediaProps = {
  src: string | null;
  videoSrc?: string;
  imageSrc?: string;
  pending?: boolean;
  additionalMediaUrls?: string[];
};

export function PostPreview({
  caption,
  ...media
}: PreviewMediaProps & { caption: string }) {
  return (
    <>
      {/* Keep room for two caption lines, invitation metadata and the action row. */}
      <div className="h-[45vh] max-h-[max(8rem,100%_-_11.5rem)] w-full rounded-lg bg-newBgColor">
        <PreviewMedia {...media} />
      </div>
      <p className="my-2 min-h-[2lh] whitespace-pre-wrap break-words sm:my-3">
        {caption}
      </p>
    </>
  );
}

const arrowClass =
  'absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-white hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-white aria-disabled:cursor-default aria-disabled:opacity-40';

function PreviewMedia({
  src,
  videoSrc,
  imageSrc,
  pending,
  additionalMediaUrls = [],
}: PreviewMediaProps) {
  const t = useT();
  const [selected, setSelected] = useState(0);
  // Update the preview as the dialog starts fading out. This avoids showing
  // the old cover on exit or loading a second video on every slide change.
  const [viewerIndex, setViewerIndex] = useState<number>();
  const [loaded, setLoaded] = useState<string>();
  const [failedCover, setFailedCover] = useState<string>();
  const [unavailable, setUnavailable] = useState<string>();
  const [failedMedia, setFailedMedia] = useState<string>();
  const label = pending
    ? t('collaboration_preview', 'Invitation preview')
    : t('post_preview', 'Post Preview');
  const original = videoSrc || imageSrc || src;
  if (!original) return <PreviewUnavailable />;

  // Pending invites have no media_type. Try a video frame if the signed
  // URL has no recognizable suffix and the image decoder rejects it.
  const firstVideo =
    !!videoSrc ||
    (pending && (hasExtension(src, 'mp4') || failedCover === src));
  const urls = [original, ...additionalMediaUrls];
  const isVideo = (i: number) =>
    i === 0 ? firstVideo : hasExtension(urls[i], 'mp4');
  const index = selected < urls.length ? selected : 0;
  const item = urls[index];
  const video = isVideo(index);
  const cover =
    index === 0 && src !== failedCover && !(pending && video) ? src : null;
  const thumbnail = cover || (!video ? item : null);
  const preview = thumbnail ?? item;
  const current = viewerIndex === undefined ? undefined : urls[viewerIndex];
  const kind =
    viewerIndex !== undefined && isVideo(viewerIndex) ? 'video' : 'image';
  const multiple = urls.length > 1;
  function move(by: number) {
    const target = index + by;
    if (target >= 0 && target < urls.length) setSelected(target);
  }
  const loading = loaded !== preview;
  const className = clsx(
    'absolute inset-0 size-full object-contain motion-safe:transition-opacity motion-safe:duration-150',
    loading && 'opacity-0'
  );
  return (
    <>
      <div
        className="relative size-full"
        role={multiple ? 'group' : undefined}
        onKeyDown={
          multiple
            ? (event) => {
                if (event.key === 'ArrowLeft') move(-1);
                else if (event.key === 'ArrowRight') move(1);
                else return;
                event.preventDefault();
                event.stopPropagation();
              }
            : undefined
        }
      >
        {unavailable === item ? (
          <PreviewUnavailable />
        ) : (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-busy={loading}
            onLoadCapture={() => setLoaded(preview)}
            onLoadedDataCapture={() => setLoaded(preview)}
            aria-label={
              video ? t('play', 'Play') : t('open_media', 'Open media')
            }
            className={`group relative grid size-full place-items-center overflow-hidden rounded-lg focus-visible:ring-2 focus-visible:ring-btnPrimary ${
              video ? 'cursor-pointer' : 'cursor-zoom-in'
            }`}
            onClick={() => {
              setFailedMedia(undefined);
              setViewerIndex(index);
            }}
          >
            {thumbnail ? (
              <SafeImage
                key={thumbnail}
                src={thumbnail}
                alt={label}
                onError={() => {
                  if (thumbnail === item && !pending) setUnavailable(item);
                  else setFailedCover(thumbnail);
                }}
                className={className}
              />
            ) : (
              <VideoFrame
                key={item}
                url={item}
                label={label}
                onError={() => setUnavailable(item)}
                className={className}
              />
            )}
            {video && (
              <span
                aria-hidden="true"
                className="absolute grid size-14 place-items-center rounded-full bg-black/60 text-white group-hover:bg-black/75"
              >
                <PlayIcon size={28} />
              </span>
            )}
          </button>
        )}
        {multiple && (
          <>
            <span
              aria-live="polite"
              className="pointer-events-none absolute end-2 top-2 rounded-md bg-black/60 px-2 py-1 text-xs text-white"
            >
              {index + 1} / {urls.length}
            </span>
            <button
              type="button"
              className={clsx(arrowClass, 'left-2')}
              aria-label={t('previous', 'Previous')}
              aria-disabled={index === 0}
              onClick={() => move(-1)}
            >
              <ChevronLeftIcon />
            </button>
            <button
              type="button"
              className={clsx(arrowClass, 'right-2')}
              aria-label={t('next', 'Next')}
              aria-disabled={index === urls.length - 1}
              onClick={() => move(1)}
            >
              <ChevronRightIcon />
            </button>
          </>
        )}
      </div>
      {current && viewerIndex !== undefined && (
        <MediaViewer
          label={label}
          kind={kind}
          navigation={
            multiple
              ? {
                  index: viewerIndex,
                  count: urls.length,
                  select: setViewerIndex,
                }
              : undefined
          }
          onCloseStart={() => setSelected(viewerIndex)}
          onClose={() => setViewerIndex(undefined)}
        >
          {failedMedia === current ? (
            <span role="status">
              {t('collaboration_unavailable', 'Media preview unavailable.')}
            </span>
          ) : (
            <ViewerMedia
              key={current}
              kind={kind}
              src={current}
              onError={() => setFailedMedia(current)}
            />
          )}
        </MediaViewer>
      )}
    </>
  );
}
