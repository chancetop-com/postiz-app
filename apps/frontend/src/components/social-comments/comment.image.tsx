'use client';

import { FiImage } from '@meronex/icons/fi';
import { useCallback, useRef, useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  commentImageFormats,
  validCommentImage,
} from '@gitroom/helpers/utils/social-comments';
import {
  MediaViewer,
  ViewerMedia,
} from '@gitroom/frontend/components/ui/media.viewer';
import SafeImage from '@gitroom/react/helpers/safe.image';

export function CommentImage({ src }: { src: string }) {
  const t = useT();
  const [open, show] = useState(false);
  const [failed, fail] = useState(false);
  const label = t('social_comments_view_image', 'View image');
  const unavailable = (
    <span role="status" className="text-sm">
      {src.startsWith('https://')
        ? t('dm_file_expired', 'Source expired')
        : t('social_comments_unavailable', 'Preview unavailable.')}
    </span>
  );
  return (
    <>
      {failed ? (
        unavailable
      ) : (
        <button
          type="button"
          className="mt-2 block rounded-md focus-visible:ring-2 focus-visible:ring-btnPrimary"
          onClick={() => show(true)}
          aria-label={label}
        >
          <SafeImage
            src={src}
            alt={t('collaboration_image', 'Image')}
            referrerPolicy="no-referrer"
            className="size-24 rounded-md object-contain"
            onError={() => fail(true)}
          />
        </button>
      )}
      {open && (
        <MediaViewer kind="image" label={label} onClose={() => show(false)}>
          {failed ? (
            unavailable
          ) : (
            <ViewerMedia
              kind="image"
              src={src}
              ephemeral
              onError={() => fail(true)}
            />
          )}
        </MediaViewer>
      )}
    </>
  );
}

function LocalImage({ file }: { file: File }) {
  const [src, setSrc] = useState<string>();
  const preview = useCallback(
    (node: HTMLSpanElement | null) => {
      if (!node) return;
      const url = URL.createObjectURL(file);
      setSrc(url);
      return () => URL.revokeObjectURL(url);
    },
    [file]
  );
  return (
    <span ref={preview}>{src && <CommentImage key={src} src={src} />}</span>
  );
}

export async function checkImage(platform: string, file: File) {
  if (
    !commentImageFormats(platform).includes(file.type) ||
    !file.size ||
    file.size > 8 * 1024 * 1024
  )
    return false;
  try {
    const { fileTypeFromBuffer } = await import('file-type');
    const header = await file.slice(0, 65536).arrayBuffer();
    if ((await fileTypeFromBuffer(new Uint8Array(header)))?.mime !== file.type)
      return false;
    const image = await createImageBitmap(file);
    const valid = validCommentImage(
      platform,
      file.type,
      file.size,
      image.width,
      image.height
    );
    image.close();
    return valid;
  } catch {
    return false;
  }
}

export function CommentAttachment({
  file,
  platform,
  disabled,
  invalid,
  change,
}: {
  file?: File;
  platform: string;
  disabled: boolean;
  invalid?: boolean;
  change: (file?: File) => void;
}) {
  const t = useT();
  const picker = useRef<HTMLInputElement>(null);
  const label = t('social_comments_attach_image', 'Attach image');
  const button =
    'rounded-md bg-btnSimple text-btnText px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60';
  return (
    <div className="flex flex-wrap items-center gap-2">
      {file ? (
        <>
          <LocalImage file={file} />
          <button
            type="button"
            disabled={disabled}
            className={button}
            onClick={() => change()}
          >
            {t('remove', 'Remove')}
          </button>
        </>
      ) : (
        <>
          <input
            ref={picker}
            hidden
            disabled={disabled}
            type="file"
            accept={commentImageFormats(platform).join(',')}
            aria-label={label}
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              if (selected) change(selected);
            }}
          />
          <button
            type="button"
            disabled={disabled}
            className="flex items-center gap-1 rounded px-1.5 py-1 text-xs text-[#686b78] hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60 dark:text-zinc-300"
            onClick={() => picker.current?.click()}
          >
            <FiImage aria-hidden="true" />
            {label}
          </button>
        </>
      )}
      {invalid && (
        <span role="alert">
          {t(
            'social_comments_bad_photo',
            'This image is invalid or exceeds the channel limits. Choose another image.'
          )}
        </span>
      )}
    </div>
  );
}
