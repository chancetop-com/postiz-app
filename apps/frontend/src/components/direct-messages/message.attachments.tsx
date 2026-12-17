'use client';

import { useEffect, useRef, useState } from 'react';
import {
  MediaViewer,
  ViewerMedia,
} from '@gitroom/frontend/components/ui/media.viewer';
import useSWR, { SWRConfig } from 'swr';
import useSWRMutation from 'swr/mutation';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { FiFileText, FiDownload, FiLoader } from '@meronex/icons/fi';
import { PlayIcon } from '@gitroom/frontend/components/ui/icons';
import type { Message } from './use.inbox';

export interface Attachment {
  id: string;
  state:
    | 'stored'
    | 'pending'
    | 'retryable'
    | 'retentionExpired'
    | 'sourceExpired';
  kind: 'image' | 'video' | 'audio' | 'file';
  mimeType?: string;
  fileName?: string;
  byteSize?: number;
}

type Item = Attachment & { path: string };

export function messageFiles(
  integrationId: string,
  conversationId: string,
  message: Message
): Item[] {
  const prefix =
    '/direct-messages/conversations/' +
    encodeURIComponent(conversationId) +
    '/messages/' +
    encodeURIComponent(message.id) +
    '/attachments/';
  return (message.attachments ?? []).map((file) => ({
    ...file,
    path:
      prefix +
      encodeURIComponent(file.id) +
      '?' +
      new URLSearchParams({ integrationId }),
  }));
}

function useFile(path: string) {
  const fetch = useFetch();
  const controller = useRef<AbortController | null>(null);
  const blobUrl = useRef<string | undefined>(undefined);
  const { data, error } = useSWR(
    path,
    async (url) => {
      const request = new AbortController();
      controller.current = request;
      const response = await fetch(
        url,
        { signal: request.signal, headers: { Accept: '*/*' } },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw Error('Attachment unavailable');
      const blob = await response.blob();
      request.signal.throwIfAborted();
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
      blobUrl.current = URL.createObjectURL(blob);
      return blobUrl.current;
    },
    { revalidateOnFocus: false, shouldRetryOnError: false }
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
  return { src: data, error };
}

// Scope binary data to the visible item. The drawer's history cache must not
// retain a gallery of large blobs after the viewer closes.
function Preview({
  item,
  thumbnail = false,
}: {
  item: Item;
  thumbnail?: boolean;
}) {
  return (
    <SWRConfig key={item.id} value={{ provider: () => new Map() }}>
      <Media item={item} thumbnail={thumbnail} />
    </SWRConfig>
  );
}

function Media({ item, thumbnail }: { item: Item; thumbnail: boolean }) {
  const t = useT();
  const { src, error } = useFile(item.path);
  const [failed, fail] = useState(false);
  if (error || failed)
    return (
      <span role="status">
        {t('dm_file_unavailable', 'Attachment unavailable')}
      </span>
    );
  if (!src)
    return <span className="animate-pulse">{t('loading', 'Loading...')}</span>;
  if (item.kind === 'audio')
    return (
      <audio
        controls
        aria-label={t('dm_audio_message', 'Audio message')}
        className="h-full w-full min-w-0"
        preload="metadata"
        src={src}
        onError={() => fail(true)}
      />
    );
  if (thumbnail && item.kind === 'video')
    return (
      <span className="relative grid size-full place-items-center">
        <VideoFrame
          url={src}
          label={t('collaboration_video', 'Video')}
          className="absolute size-full object-cover"
          onError={() => fail(true)}
        />
        <span
          aria-hidden="true"
          className="relative grid size-10 place-items-center rounded-full bg-black/60 text-white group-hover:bg-black/75"
        >
          <PlayIcon size={22} />
        </span>
      </span>
    );
  if (thumbnail)
    return (
      <SafeImage
        src={src}
        alt={t('collaboration_image', 'Image')}
        onError={() => fail(true)}
        className="size-full object-cover"
      />
    );
  return (
    <ViewerMedia
      kind={item.kind === 'video' ? 'video' : 'image'}
      src={src}
      onError={() => fail(true)}
    />
  );
}

function Thumbnail({ item }: { item: Item }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );
  useEffect(() => {
    if (!window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry.isIntersecting)
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={ref} className="grid size-full place-items-center">
      {visible && <Preview item={item} thumbnail />}
    </span>
  );
}

export function MessageAttachments({
  items,
  open,
}: {
  items: Item[];
  open: (id: string) => void;
}) {
  const t = useT();
  return (
    <>
      {items.map((item) => {
        if (item.state !== 'stored')
          return (
            <span
              key={item.id}
              className="rounded-xl bg-btnSimple px-3 py-2 text-sm text-btnText"
            >
              {item.state === 'pending'
                ? t('dm_file_waiting', 'Waiting for attachment')
                : item.state === 'retryable'
                ? t('dm_file_retrying', 'Retrying attachment transfer')
                : item.state === 'retentionExpired'
                ? t('dm_file_retention', 'Removed by retention policy')
                : t('dm_file_expired', 'Source expired')}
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
        return (
          <button
            type="button"
            key={item.id}
            aria-label={label}
            aria-haspopup="dialog"
            onClick={() => open(item.id)}
            className="group grid h-36 w-60 max-w-full cursor-pointer place-items-center overflow-hidden rounded-xl bg-btnSimple text-sm focus-visible:ring-2 focus-visible:ring-btnPrimary"
          >
            <Thumbnail item={item} />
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
    (item) => item.state === 'stored' && ['image', 'video'].includes(item.kind)
  );
  const index = gallery.findIndex((item) => item.id === id);
  const item = gallery[index];
  const t = useT();
  if (!item) return null;
  return (
    <MediaViewer
      label={t('dm_attachments', 'Attachments')}
      kind={item.kind === 'video' ? 'video' : 'image'}
      actions={<Download key={item.id} item={item} />}
      navigation={{
        index,
        count: gallery.length,
        select: (next) => select(gallery[next].id),
      }}
      onClose={() => select()}
    >
      <Preview item={item} />
    </MediaViewer>
  );
}

function useDownload({ path, fileName }: Item) {
  const fetch = useFetch();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), [path]);
  // Consume the blob inside the mutation. Neither SWR nor the browser
  // should retain a private download for the next request.
  return useSWRMutation(
    path + '&download=1',
    async (url) => {
      controller.current?.abort();
      const { signal } = (controller.current = new AbortController());
      const response = await fetch(
        url,
        { signal, cache: 'no-store', headers: { Accept: '*/*' } },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw Error('Attachment unavailable');
      const blob = await response.blob();
      if (signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download =
        response.headers
          .get('content-disposition')
          ?.match(/filename="([\w.-]+)"/)?.[1] ??
        fileName ??
        'attachment';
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
          {t('dm_file_unavailable', 'Attachment unavailable')}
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
