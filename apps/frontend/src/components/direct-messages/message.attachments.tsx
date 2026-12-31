'use client';

import { isExpiredMediaStatus } from '@gitroom/helpers/utils/direct-message.files';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  MediaViewer,
  ViewerMedia,
} from '@gitroom/frontend/components/ui/media.viewer';
import useSWR, { SWRConfig } from 'swr';
import useSWRMutation from 'swr/mutation';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { MessageMediaCache, maxCachedImageBytes } from './message.media.cache';
import { useMediaWindow } from './use.media.window';
import { messagePlaceholder } from './message.placeholder';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { FiFileText, FiDownload, FiLoader } from '@meronex/icons/fi';
import { PlayIcon } from '@gitroom/frontend/components/ui/icons';
import type { Message, useHistory } from './use.inbox';

export interface Attachment {
  ordinal?: number;
  id: string;
  state:
    | 'stored'
    | 'remote'
    | 'pending'
    | 'retryable'
    | 'retentionExpired'
    | 'unsupportedFormat'
    | 'sourceExpired';
  kind: 'image' | 'video' | 'audio' | 'file';
  mimeType?: string;
  fileName?: string;
  byteSize?: number;
  width?: number;
  height?: number;
  animated?: boolean;
  hasPreview?: boolean;
  retentionExpiresAt?: number;
}

type Item = Attachment & {
  path: string;
  cache?: MessageMediaCache;
  expired?: boolean;
  expire: (status?: number) => void;
};

// Scope display failures to the open conversation. The thumbnail, viewer
// and download action share the result without changing server history.
export function useMessageFiles(
  integrationId: string,
  conversationId: string,
  { messages, policy, mutate }: ReturnType<typeof useHistory>,
  invalidate: (denied?: boolean) => void
) {
  // The server timestamps the retention boundary and the reply window
  // together. Anchor both to the same local observation, even on skewed clocks.
  const offset =
    policy?.observedAt != null
      ? Date.parse(policy.serverTime) - policy.observedAt || 0
      : 0;
  const [localNow, tick] = useState(() => Date.now());
  const now = localNow + offset;
  // A drawer can stay open beyond the server's retention deadline. Use
  // one timer for all rows, including the file open in the full viewer.
  let next = Infinity;
  for (const message of messages) {
    for (const file of message.attachments ?? []) {
      if (file.retentionExpiresAt && file.retentionExpiresAt > now)
        next = Math.min(next, file.retentionExpiresAt);
    }
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => tick(Date.now()),
      Math.min(2_147_483_647, Math.max(0, next - offset - Date.now()))
    );
    return () => clearTimeout(timer);
  }, [next, offset, localNow]);
  const [cache] = useState(() => new MessageMediaCache());
  useEffect(() => () => cache.clear(), [cache]);
  const previous = useRef(new Set<string>());
  useEffect(() => {
    const visible = new Set(
      messages.flatMap((m) => m.attachments?.map((f) => f.id) ?? [])
    );
    if ([...previous.current].some((id) => !visible.has(id))) cache.clear();
    previous.current = visible;
  }, [messages, cache]);
  const [expired, setExpired] = useState(() => new Set<string>());
  return (message: Message): Item[] => {
    const prefix =
      '/direct-messages/conversations/' +
      encodeURIComponent(conversationId) +
      '/messages/' +
      encodeURIComponent(message.id) +
      '/attachments/';
    return (message.attachments ?? []).map((file) => ({
      ...file,
      cache,
      ...(file.retentionExpiresAt &&
        file.retentionExpiresAt <= now && {
          state: 'retentionExpired' as const,
        }),
      expired: expired.has(file.id),
      expire: (status?: number) => {
        setExpired((current) => new Set(current).add(file.id));
        if (status === 401 || status === 403) {
          cache.clear();
          invalidate(true);
          return;
        }
        // A 404 can mean either a missing file or lost access. Recheck the
        // conversation without aborting requests for unrelated attachments.
        cache.removeImage(file.id);
        if (status === 404) void mutate().catch(() => {});
      },
      path:
        prefix +
        encodeURIComponent(file.id) +
        '?' +
        new URLSearchParams({ integrationId }),
    }));
  };
}

type RemoteFile = { src: string; preview?: string };

async function fetchAttachment(
  fetch: ReturnType<typeof useFetch>,
  url: string,
  signal: AbortSignal,
  expire: Item['expire']
): Promise<Response | RemoteFile> {
  const response = await fetch(
    url,
    {
      signal,
      cache: 'no-store',
      headers: { Accept: '*/*' },
    },
    { returnHandledResponse: true }
  );
  if (!response.ok) {
    if (!signal.aborted && isExpiredMediaStatus(response.status))
      expire(response.status);
    throw Error('Attachment unavailable');
  }
  if (response.headers.get('content-type')?.startsWith('application/json')) {
    const { url: src, previewUrl } = await response.json();
    if (typeof src !== 'string' || !src.startsWith('https://'))
      throw Error('Invalid attachment');
    return {
      src,
      preview:
        typeof previewUrl === 'string' && previewUrl.startsWith('https://')
          ? previewUrl
          : undefined,
    };
  }

  return response;
}

// Signed CDN images can lack a byte count. Preload ordinary photos,
// but defer unbounded animations until visible unless a preview exists.
function smallImage(item: Attachment) {
  if (item.kind !== 'image') return false;
  if (item.byteSize == null)
    return !item.animated && item.mimeType !== 'image/gif';
  return item.byteSize <= maxCachedImageBytes;
}

function useFile(item: Item) {
  const fetch = useFetch();
  const controller = useRef<AbortController | null>(null);
  const blobUrl = useRef<string | undefined>(undefined);
  const path = item.state === 'remote' ? item.path + '&preview=1' : item.path;
  const { data, error } = useSWR(
    path,
    async (url) => {
      const request = new AbortController();
      controller.current = request;
      const { signal } = request;
      if (item.state === 'remote') {
        const response = await fetchAttachment(fetch, url, signal, item.expire);
        if (!('src' in response)) throw Error('Expected remote media');
        return { ...response, cached: false };
      }
      const load = async (abort: AbortSignal) => {
        const response = await fetchAttachment(fetch, url, abort, item.expire);
        if ('src' in response) throw Error('Expected private media');
        return response.blob();
      };
      const { blob, cached } =
        item.cache && smallImage(item)
          ? await item.cache.image(item.id, load)
          : { blob: await load(signal), cached: false };
      signal.throwIfAborted();
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
      blobUrl.current = URL.createObjectURL(blob);
      return { src: blobUrl.current, cached, preview: undefined };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: item.kind === 'audio',
      shouldRetryOnError: false,
    }
  );
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const request = controller.current;
      queueMicrotask(() => {
        if (!mounted.current) {
          request?.abort();
          if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
        }
      });
    };
  }, []);
  return { ...data, error };
}

const stickerImageClass =
  'block h-auto max-h-28 w-auto max-w-28 object-contain';
const mediaClass = 'block size-full object-contain';

type Dimensions = { width: number; height: number };
type PreviewProps = {
  item: Item;
  thumbnail?: boolean;
  sticker?: boolean;
  visible?: boolean;
  onMediaLoad?: (size: Dimensions) => void;
  release?: () => void;
};

// The shared cache holds only small image bytes. SWR state and temporary
// URLs belong to the mounted consumer, including the separate full viewer.
function Preview(props: PreviewProps) {
  const { id, state, hasPreview, animated } = props.item;
  return (
    <SWRConfig
      key={JSON.stringify([id, state, hasPreview, animated])}
      value={{ provider: () => new Map() }}
    >
      <Media {...props} />
    </SWRConfig>
  );
}

function ThumbnailImage({
  src,
  cached,
  sticker,
  label,
  onLoad,
  onError,
}: {
  src: string;
  cached?: boolean;
  sticker?: boolean;
  label: string;
  onLoad?: (size: Dimensions) => void;
  onError: () => void;
}) {
  const [ready, setReady] = useState(false);
  return (
    <SafeImage
      src={src}
      alt={label}
      referrerPolicy="no-referrer"
      onError={onError}
      onLoad={async ({ currentTarget: image }) => {
        onLoad?.({ width: image.naturalWidth, height: image.naturalHeight });
        if (image.decode) await image.decode().catch(() => {});
        if (image.isConnected) setReady(true);
      }}
      className={
        (sticker ? stickerImageClass : mediaClass) +
        (cached
          ? ''
          : ' transition-opacity duration-150 motion-reduce:transition-none ' +
            (ready ? 'opacity-100' : 'opacity-0'))
      }
    />
  );
}

function Media({
  item,
  thumbnail,
  sticker,
  visible,
  onMediaLoad,
  release,
}: PreviewProps) {
  const t = useT();
  const remote = item.state === 'remote';
  const { src, error, preview, cached } = useFile(item);
  const [failed, fail] = useState(false);
  const [previewFailed, failPreview] = useState(false);
  const isVideo = item.kind === 'video';
  const poster =
    !previewFailed && (!item.animated || !visible) ? preview : undefined;
  const showFrame =
    thumbnail && isVideo && !poster && (!item.hasPreview || visible);
  useEffect(() => {
    if (showFrame && src && !failed && !visible && release)
      return item.cache?.retainFrame(item.id, release);
  }, [showFrame, src, failed, visible, item.cache, item.id, release]);

  function unavailable() {
    if (remote) item.expire();
    else {
      item.cache?.removeImage(item.id);
      fail(true);
    }
  }
  if (error || failed)
    return (
      <span
        role="status"
        className={
          thumbnail
            ? 'inline-grid size-full place-items-center px-2 text-center'
            : undefined
        }
      >
        {messagePlaceholder(t('dm_file_unavailable', 'Attachment unavailable'))}
      </span>
    );
  if (!src)
    return (
      <span
        aria-label={t('loading', 'Loading...')}
        role="status"
        className="block size-full motion-safe:animate-pulse"
      />
    );
  if (item.kind === 'audio')
    return (
      <audio
        controls
        aria-label={t('dm_audio_message', 'Audio message')}
        className="h-full w-full min-w-0"
        preload="metadata"
        src={src}
        onError={unavailable}
      />
    );
  if (!thumbnail)
    return (
      <ViewerMedia
        ephemeral={remote}
        kind={isVideo ? 'video' : 'image'}
        src={src}
        onError={unavailable}
      />
    );
  const label = isVideo
    ? t('collaboration_video', 'Video')
    : t('collaboration_image', 'Image');
  // A missing or broken poster must not trigger a large offscreen
  // download. Delay the original until the row enters the viewport.
  const imageSrc =
    poster ??
    (!isVideo && (!item.hasPreview || visible || smallImage(item))
      ? src
      : undefined);
  return (
    <>
      {showFrame ? (
        <VideoFrame
          url={src}
          label={label}
          className={mediaClass}
          onError={unavailable}
          onLoadedMetadata={({ currentTarget: video }) =>
            onMediaLoad?.({
              width: video.videoWidth,
              height: video.videoHeight,
            })
          }
        />
      ) : (
        imageSrc && (
          <ThumbnailImage
            key={imageSrc}
            src={imageSrc}
            label={label}
            cached={cached}
            sticker={sticker}
            onLoad={onMediaLoad}
            onError={poster ? () => failPreview(true) : unavailable}
          />
        )
      )}
      {isVideo && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute grid size-10 place-items-center rounded-full bg-black/60 text-white group-hover:bg-black/75"
        >
          <PlayIcon size={22} />
        </span>
      )}
    </>
  );
}

function thumbnailSize(size: Dimensions | undefined, sticker: boolean) {
  if (!size)
    return sticker ? { width: 96, height: 96 } : { width: 192, height: 144 };
  const { width, height } = size;
  const scale = Math.min(
    1,
    (sticker ? 112 : 240) / width,
    (sticker ? 112 : 320) / height
  );
  return { width: width * scale, height: height * scale };
}

function ThumbnailSlot({
  width,
  height,
  sticker,
  preload,
  watchVisibility,
  children,
}: {
  width?: number;
  height?: number;
  sticker: boolean;
  preload: boolean;
  watchVisibility: boolean;
  children: (
    props: Pick<PreviewProps, 'visible' | 'release' | 'onMediaLoad'>
  ) => ReactNode;
}) {
  const [measured, measure] = useState<Dimensions>();
  const { ref, active, visible, release } = useMediaWindow(
    preload,
    watchVisibility
  );
  const dimensions = width && height ? { width, height } : measured;
  const size = thumbnailSize(dimensions, sticker);
  return (
    <span
      ref={ref}
      style={{
        width: size.width,
        aspectRatio: size.width + ' / ' + size.height,
      }}
      className="relative grid min-h-0 max-w-full place-items-center overflow-hidden"
    >
      {active && (
        <span className="absolute inset-0 grid min-h-0 min-w-0 grid-cols-1 grid-rows-1 place-items-center">
          {children({
            visible,
            release,
            onMediaLoad: (value) => {
              if (!dimensions && value.width && value.height) measure(value);
            },
          })}
        </span>
      )}
    </span>
  );
}

// URL-only stickers use the browser's CDN cache, just like remote photos.
export function InlineSticker({
  src,
  label,
  onError,
}: {
  src: string;
  label: string;
  onError: () => void;
}) {
  return (
    <ThumbnailSlot sticker preload watchVisibility={false}>
      {({ onMediaLoad }) => (
        <ThumbnailImage
          src={src}
          label={label}
          sticker
          onLoad={onMediaLoad}
          onError={onError}
        />
      )}
    </ThumbnailSlot>
  );
}

function Thumbnail({ item, sticker }: { item: Item; sticker: boolean }) {
  const { id, cache, kind, width, height, hasPreview, animated } = item;
  // The row outlives offscreen previews. Discard bytes when its attachment
  // actually disappears, expires or changes from stored to remote.
  useEffect(() => () => cache?.removeImage(id), [cache, id, item.state]);

  const small = smallImage(item);
  return (
    <ThumbnailSlot
      width={width}
      height={height}
      sticker={sticker}
      preload={!!hasPreview || small}
      watchVisibility={
        kind === 'video' || !!animated || (!!hasPreview && !small)
      }
    >
      {(props) => (
        <Preview {...props} item={item} thumbnail sticker={sticker} />
      )}
    </ThumbnailSlot>
  );
}

export function MessageAttachments({
  items,
  open,
  sticker = false,
}: {
  items: Item[];
  open: (id: string) => void;
  sticker?: boolean;
}) {
  const t = useT();
  return (
    <>
      {items.map((item) => {
        if (
          item.expired ||
          (item.state !== 'stored' && item.state !== 'remote')
        )
          return (
            <span
              key={item.id}
              className="rounded-xl bg-btnSimple px-3 py-2 text-sm text-btnText"
            >
              {messagePlaceholder(
                item.state === 'unsupportedFormat'
                  ? t('dm_unknown_attachment', 'Unknown attachment format')
                  : item.state === 'pending'
                  ? t('dm_file_waiting', 'Waiting for attachment')
                  : item.state === 'retryable'
                  ? t('dm_file_retrying', 'Retrying attachment transfer')
                  : item.state === 'retentionExpired'
                  ? t('dm_file_retention', 'Removed by retention policy')
                  : item.state === 'stored'
                  ? t('dm_file_unavailable', 'Attachment unavailable')
                  : t('dm_file_expired', 'Source expired')
              )}
            </span>
          );
        if (item.kind === 'audio')
          // Reserve the native player's height while the file loads.
          return (
            <div
              key={item.id}
              className="flex h-[54px] w-72 max-w-full items-center text-sm"
            >
              <Preview item={item} />
            </div>
          );
        if (item.kind === 'file') return <Download key={item.id} item={item} />;
        const label =
          item.kind === 'image'
            ? t('collaboration_image', 'Image')
            : t('collaboration_video', 'Video');
        const isSticker = sticker && item.kind === 'image';
        return (
          <button
            type="button"
            key={item.id}
            aria-label={label}
            aria-haspopup="dialog"
            onClick={() => open(item.id)}
            className={
              'group inline-grid min-h-0 max-w-full cursor-pointer place-items-center overflow-hidden rounded-xl text-sm focus-visible:ring-2 focus-visible:ring-btnPrimary ' +
              (isSticker ? 'bg-transparent' : 'bg-btnSimple')
            }
          >
            <Thumbnail item={item} sticker={isSticker} />
          </button>
        );
      })}
    </>
  );
}

export function AttachmentViewer({
  items,
  id,
  select,
}: {
  items: Item[];
  id: string;
  select: (id?: string) => void;
}) {
  const gallery = items.filter(
    (item) =>
      (!item.expired || item.id === id) &&
      (item.state === 'stored' || item.state === 'remote') &&
      ['image', 'video'].includes(item.kind)
  );
  const index = gallery.findIndex((item) => item.id === id);
  const item = gallery[index];
  const t = useT();
  if (!item) return null;
  return (
    <MediaViewer
      label={t('dm_attachments', 'Attachments')}
      kind={item.kind === 'video' ? 'video' : 'image'}
      actions={!item.expired && <Download key={item.id} item={item} />}
      navigation={{
        index,
        count: gallery.length,
        select: (next) => select(gallery[next].id),
      }}
      onClose={() => select()}
    >
      {item.expired ? (
        <span role="status">
          {messagePlaceholder(
            item.state === 'stored'
              ? t('dm_file_unavailable', 'Attachment unavailable')
              : t('dm_file_expired', 'Source expired')
          )}
        </span>
      ) : (
        <Preview item={item} />
      )}
    </MediaViewer>
  );
}

// Do not forward workspace headers to a CDN. Cross-origin playback can
// succeed even when the browser is not allowed to read the download bytes.
async function directDownload(
  src: string,
  kind: Item['kind'],
  signal: AbortSignal
) {
  const response = await globalThis.fetch(src, {
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  });
  if (isExpiredMediaStatus(response.status)) {
    await response.body?.cancel();
    return;
  }
  const type = response.headers.get('content-type')?.split(';')[0];
  const size = Number(response.headers.get('content-length'));
  if (
    !response.ok ||
    !type?.startsWith(kind + '/') ||
    !size ||
    size > 100 * 1024 * 1024
  ) {
    await response.body?.cancel();
    throw Error('Attachment unavailable');
  }
  const blob = await response.blob();
  const { fileTypeFromBuffer } = await import('file-type');
  const detected = await fileTypeFromBuffer(
    new Uint8Array(await blob.slice(0, 65536).arrayBuffer())
  );
  if (detected?.mime !== type || blob.size !== size)
    throw Error('Invalid attachment');
  return { blob, name: 'attachment.' + detected.ext };
}

function useDownload({ path, fileName, kind, state, expire }: Item) {
  const fetch = useFetch();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), [path]);
  // Consume the blob inside the mutation. Neither SWR nor the browser
  // should retain a private download for the next request.
  return useSWRMutation(
    state === 'remote' ? path + '&preview=1' : path + '&download=1',
    async (url) => {
      controller.current?.abort();
      const { signal } = (controller.current = new AbortController());
      const response = await fetchAttachment(fetch, url, signal, expire);
      let download;
      if ('src' in response) {
        download = await directDownload(response.src, kind, signal);
        if (!download) {
          if (!signal.aborted) expire();
          return;
        }
      } else {
        download = {
          blob: await response.blob(),
          name:
            response.headers
              .get('content-disposition')
              ?.match(/filename="([\w.-]+)"/)?.[1] ??
            fileName ??
            'attachment',
        };
      }
      if (signal.aborted) return;
      const objectUrl = URL.createObjectURL(download.blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = download.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    },
    { populateCache: false, revalidate: false, throwOnError: false }
  );
}

function Download({ item }: { item: Item }) {
  const t = useT();
  const { trigger, isMutating: pending, error: failed } = useDownload(item);
  const label = t('dm_download', 'Download');
  const name = item.fileName || 'attachment';
  const file = item.kind === 'file';
  return (
    <>
      {failed && (
        <span role="alert">
          {messagePlaceholder(
            t('dm_file_unavailable', 'Attachment unavailable')
          )}
        </span>
      )}
      <button
        type="button"
        disabled={pending}
        aria-busy={pending}
        aria-label={file ? label + ' ' + name : label}
        title={file ? label + ' ' + name : undefined}
        className={
          file
            ? 'group/file flex w-40 max-w-full flex-col items-center gap-1 rounded-2xl bg-btnSimple p-3 text-sm text-btnText transition-colors hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60'
            : 'rounded-lg px-2 py-1 text-sm underline hover:opacity-80 disabled:opacity-50'
        }
        onClick={() => void trigger()}
      >
        {file ? (
          <>
            <span
              aria-hidden="true"
              className="relative mb-1 grid size-11 place-items-center rounded-xl bg-newBgColorInner text-btnPrimary"
            >
              <FiFileText size={24} />
              <span className="absolute -bottom-1 -end-1 grid size-5 place-items-center rounded-full bg-btnPrimary text-white">
                {pending ? (
                  <FiLoader className="animate-spin" size={12} />
                ) : (
                  <FiDownload size={12} />
                )}
              </span>
            </span>
            <bdi className="max-w-full truncate font-medium group-hover/file:underline">
              {name}
            </bdi>
            {!!item.byteSize && (
              <span className="text-xs text-newTextColor/70">
                {item.byteSize < 1024 * 1024
                  ? Math.ceil(item.byteSize / 1024) + ' KB'
                  : (item.byteSize / (1024 * 1024)).toFixed(1) + ' MB'}
              </span>
            )}
          </>
        ) : (
          label
        )}
      </button>
    </>
  );
}
