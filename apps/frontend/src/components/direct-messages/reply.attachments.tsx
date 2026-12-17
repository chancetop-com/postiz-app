'use client';

import { hint, toolStyle } from './drawer.hint';
import { PlusIcon } from '@gitroom/frontend/components/ui/icons';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReplyPolicy } from './reply.composer';
import type { useImageAccess } from './tiktok.composer';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  replyFile,
  replyFileLimitMB,
  replyFormats,
  ReplyFileKind,
  likeStickerId,
} from '@gitroom/helpers/utils/direct-message.files';

const extensions: Record<string, string> = {
  'image/jpeg': 'JPG',
  'audio/mp4': 'M4A',
  'audio/mpeg': 'MP3',
  'video/quicktime': 'MOV',
  'video/vnd.avi': 'AVI',
};

export function attachmentLimits(platform: string) {
  const groups = new Map<ReplyFileKind, string[]>();
  for (const [mime, kind] of Object.entries(replyFormats(platform))) {
    const extension = extensions[mime] ?? mime.split('/')[1].toUpperCase();
    const formats = groups.get(kind) ?? [];
    formats.push(extension);
    groups.set(kind, formats);
  }
  return Array.from(
    groups,
    ([kind, formats]) =>
      formats.join(' / ') + ' · ' + replyFileLimitMB(platform, kind) + ' MB'
  ).join('\n');
}

interface Selection {
  key: string;
  file: File;
  kind?: ReplyFileKind;
  error?: string;
  uploadId?: string;
}

function Preview({ file, kind }: Pick<Selection, 'file' | 'kind'>) {
  const preview = useCallback(
    (node: HTMLImageElement | HTMLMediaElement | null) => {
      if (!node) return;
      const url = URL.createObjectURL(file);
      node.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file]
  );
  if (!kind || kind === 'file') return null;
  if (kind === 'image')
    return (
      <img
        className="size-14 shrink-0 rounded-lg object-contain"
        ref={preview}
        alt={file.name}
      />
    );
  if (kind === 'video')
    return (
      <video
        className="h-20 w-32 shrink-0"
        controls
        playsInline
        aria-label={file.name}
        ref={preview}
      />
    );
  return (
    <audio
      controls
      className="h-10 max-w-[50%]"
      aria-label={file.name}
      ref={preview}
    />
  );
}

export async function sniff(file: File) {
  const { fileTypeFromBuffer } = await import('file-type');
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reject;
    reader.readAsArrayBuffer(file.slice(0, 65536));
  });
  return (await fileTypeFromBuffer(new Uint8Array(bytes)))?.mime;
}

export function useReplyAttachments(
  platform: string,
  disabled: boolean,
  images?: ReturnType<typeof useImageAccess>,
  restriction?: string
) {
  const canChoose = !disabled && (!images || images.allowed);
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const t = useT();
  const fetch = useFetch();
  const [sticker, setSticker] = useState<string>();
  const [items, setItems] = useState<Selection[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const [hintDismissed, dismissHint] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const formats = Object.keys(replyFormats(platform));
  const label = t('dm_attachments', 'Attachments');
  const description = useId();
  const limits = attachmentLimits(platform);
  const detail = [
    restriction || (!canChoose && images?.reason),
    limits,
    !restriction &&
      images?.observedAt &&
      new Date(images.observedAt).toLocaleString(locale),
  ]
    .filter(Boolean)
    .join('\n');
  function remove(key: string) {
    setItems((old) => old.filter((item) => item.key !== key));
  }
  function update(key: string, change: Partial<Selection>) {
    setItems((old) =>
      old.map((item) => (item.key === key ? { ...item, ...change } : item))
    );
  }
  async function add(files: File[]) {
    const selected = files.map((file) => ({ key: crypto.randomUUID(), file }));
    setItems((old) => [...old, ...selected]);
    for (const { file, key } of selected) {
      const declared = replyFile(platform, file.type, file.size);
      if ('error' in declared) {
        update(key, {
          error:
            declared.error === 'too_large'
              ? t('dm_file_limit', 'Maximum file size') +
                ' · ' +
                declared.limit +
                ' MB'
              : t('dm_unsupported_file', 'Unsupported file type'),
        });
        continue;
      }
      const mime = await sniff(file).catch(() => undefined);
      if (!active.current) return;
      const checked = replyFile(platform, file.type, file.size, mime ?? '');
      update(
        key,
        checked.kind
          ? { kind: checked.kind }
          : {
              error: t(
                'dm_file_mismatch',
                'File content does not match its type'
              ),
            }
      );
    }
  }
  async function sendFiles(
    uploadPath: string,
    canContinue: () => boolean,
    postItem: (body: object) => Promise<boolean>,
    onBlocked: (policy: ReplyPolicy) => void
  ) {
    if (sticker && active.current && canContinue()) {
      if (
        !(await postItem({
          clientIdempotencyKey: sticker,
          stickerId: likeStickerId,
        }))
      )
        return;
      setSticker(undefined);
    }
    for (const item of items) {
      if (!active.current || !canContinue()) return;
      if (!item.kind) continue;
      let uploadId = item.uploadId;
      if (!uploadId) {
        if (images && (!images.allowed || !(await images.check(onBlocked))))
          return;
        if (!active.current || !canContinue()) return;
        const form = new FormData();
        form.append('file', item.file);
        try {
          const response = await fetch(
            uploadPath,
            { method: 'POST', body: form },
            { returnHandledResponse: true }
          );
          const result = await response.json();
          if (
            !response.ok &&
            result?.eligibility &&
            (images || result.eligibility.allowed === false)
          ) {
            onBlocked(result);
            return;
          }
          if (!response.ok || !result?.uploadId) throw new Error();
          uploadId = result.uploadId;
          update(item.key, { uploadId, error: undefined });
        } catch {
          update(item.key, {
            error: t('dm_upload_failed', 'Upload failed. Try again.'),
          });
          return;
        }
      }
      if (!active.current || !canContinue()) return;
      if (!(await postItem({ clientIdempotencyKey: item.key, uploadId })))
        return;
      remove(item.key);
    }
  }
  return {
    sendFiles,
    ready:
      !!sticker || ((!images || images.allowed) && items.some((i) => !!i.kind)),
    checking: items.some((i) => !i.kind && !i.error),
    signature: (sticker ?? '') + items.map((i) => i.key).join(','),
    control: formats.length ? (
      <>
        <input
          hidden
          ref={input}
          disabled={!canChoose}
          type="file"
          multiple
          accept={formats.join(',')}
          aria-label={label}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            void add(files);
          }}
        />
        <span
          className="inline-flex shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-btnPrimary"
          {...(!canChoose && hint(detail))}
          tabIndex={!canChoose ? 0 : undefined}
          aria-label={!canChoose ? label + ' · ' + detail : undefined}
        >
          <button
            type="button"
            aria-label={label}
            {...(canChoose && hint(label + '\n' + detail))}
            aria-describedby={description}
            aria-busy={(images?.checking && !disabled) || undefined}
            className={toolStyle + ' disabled:pointer-events-none'}
            disabled={!canChoose}
            data-tooltip-hidden={hintDismissed}
            onMouseEnter={() => dismissHint(false)}
            onFocus={() => dismissHint(false)}
            onClick={() => {
              dismissHint(true);
              input.current?.click();
            }}
          >
            <PlusIcon size={20} />
          </button>
          <span hidden id={description}>
            {!canChoose && images && !restriction ? detail : limits}
          </span>
        </span>
      </>
    ) : null,
    stickers: platform === 'facebook' && (
      <div className="basis-full border-t border-newTableBorder pt-1">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={!!sticker}
          className="flex items-center gap-2 rounded-lg p-2 text-sm hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary aria-pressed:ring-2 aria-pressed:ring-btnPrimary"
          onClick={() => setSticker(sticker ? undefined : crypto.randomUUID())}
        >
          <span aria-hidden="true" className="text-3xl">
            👍
          </span>
          {t('dm_like_sticker', 'Like sticker')}
        </button>
      </div>
    ),
    previews: (!!sticker || items.length > 0) && (
      <ul
        className="mb-2 max-h-44 space-y-1 overflow-y-auto"
        aria-label={label}
      >
        {sticker && (
          <li className="flex items-center gap-2 rounded-lg bg-btnSimple px-2 py-1 text-xs">
            <span className="text-3xl">👍</span>
            {t('dm_like_sticker', 'Like sticker')}
            <button
              type="button"
              aria-label={t('remove', 'Remove')}
              {...hint(t('remove', 'Remove'))}
              className="ms-auto size-8 rounded-full text-xl hover:bg-boxHover"
              onClick={() => setSticker(undefined)}
              disabled={disabled}
            >
              ×
            </button>
          </li>
        )}
        {items.map((item) => (
          <li
            key={item.key}
            className="flex min-w-0 items-center gap-2 rounded-lg bg-btnSimple p-2 text-xs"
          >
            <Preview file={item.file} kind={item.kind} />
            <div className="min-w-0 flex-1">
              <div className="truncate" title={item.file.name}>
                {item.file.name}
              </div>
              <span className="text-newTextColor/70">
                {Math.ceil(item.file.size / 1024)} KB
              </span>
              {item.error && (
                <div role="alert" className="font-medium">
                  {item.error}
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={disabled}
              aria-label={t('remove', 'Remove') + ' ' + item.file.name}
              {...hint(t('remove', 'Remove') + ' ' + item.file.name)}
              className="size-8 shrink-0 rounded-full text-xl hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
              onClick={() => remove(item.key)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    ),
  };
}
