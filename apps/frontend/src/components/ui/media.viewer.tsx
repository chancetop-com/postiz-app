'use client';

import { type ReactNode, type SyntheticEvent, useRef, useState } from 'react';
import {
  type ReactZoomPanPinchRef,
  TransformComponent,
  TransformWrapper,
} from 'react-zoom-pan-pinch';
import { canAnimate, useModal } from './use.modal';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  PlusIcon,
} from '@gitroom/frontend/components/ui/icons';

type MediaKind = 'image' | 'video';

function fadeIn(element: HTMLElement, duration: number) {
  if (!canAnimate(element)) return;
  return element.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration,
    easing: 'ease-out',
  });
}

// The original image or first video frame can arrive after the dialog opens.
function revealMedia({ target }: SyntheticEvent) {
  if (target instanceof HTMLImageElement || target instanceof HTMLVideoElement)
    fadeIn(target, 120);
}

export function ViewerMedia({
  kind,
  src,
  ephemeral,
  onError,
}: {
  kind: MediaKind;
  src: string;
  ephemeral?: boolean;
  onError: () => void;
}) {
  const t = useT();
  if (kind === 'video')
    return (
      <video
        controls
        controlsList={ephemeral ? 'nodownload' : undefined}
        src={src}
        playsInline
        autoPlay
        onError={onError}
        className="max-h-full max-w-full"
      />
    );
  return (
    <SafeImage
      src={src}
      referrerPolicy={ephemeral ? 'no-referrer' : undefined}
      alt={t('collaboration_image', 'Image')}
      onError={onError}
      className="max-h-[100cqh] max-w-[100cqw] select-none object-contain"
    />
  );
}

const control =
  'grid size-10 shrink-0 place-items-center rounded-full text-white hover:bg-white/20 focus-visible:ring-2 disabled:opacity-30 aria-disabled:opacity-30';

export function MediaViewer({
  kind,
  label,
  children,
  actions,
  navigation,
  onCloseStart,
  onClose,
}: {
  kind: MediaKind;
  label: string;
  children: ReactNode;
  actions?: ReactNode;
  navigation?: {
    index: number;
    count: number;
    select: (index: number) => void;
  };
  onCloseStart?: () => void;
  onClose: () => void;
}) {
  const index = navigation?.index ?? 0;
  const count = navigation?.count ?? 1;
  const t = useT();
  const { dialog, close, isClosing } = useModal({
    dismiss: onClose,
    exitDuration: 140,
    onCloseStart(element) {
      onCloseStart?.();
      const video = element.querySelector('video');
      if (video && !video.paused) video.pause();
    },
  });
  const [scale, setScale] = useState(1);
  const transform = useRef<ReactZoomPanPinchRef>(null);
  const backdropPress = useRef<{ x: number; y: number } | null>(null);

  // Keep focus on the zoom controls at either limit so the next keyboard
  // shortcut still reaches the dialog.
  function zoomIn() {
    if (scale < 4) void transform.current?.zoomIn(0.5, 0);
  }
  function zoomOut() {
    if (scale > 1) void transform.current?.zoomOut(0.5, 0);
  }
  const move = (by: number) => {
    const target = index + by;
    if (!isClosing() && navigation && target >= 0 && target < count) {
      dialog.current?.querySelector('video')?.pause();
      // A focused zoom or navigation button may disappear or become disabled.
      dialog.current?.focus({ preventScroll: true });
      setScale(1);
      navigation.select(target);
    }
  };
  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 m-0 h-full max-h-full w-full max-w-full bg-black/95 p-0 text-white backdrop:bg-transparent"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
        else if (navigation && event.key === 'ArrowRight') move(1);
        else if (navigation && event.key === 'ArrowLeft') move(-1);
        else if (kind === 'image' && ['+', '='].includes(event.key)) zoomIn();
        else if (kind === 'image' && event.key === '-') zoomOut();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center gap-2 p-3">
          <span aria-live="polite" className="mr-auto tabular-nums">
            {navigation && `${index + 1} / ${count}`}
          </span>
          {actions}
          <button
            type="button"
            className={control}
            onClick={close}
            aria-label={t('close', 'Close')}
          >
            <CloseIcon />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 items-center">
          {navigation && (
            <button
              type="button"
              className={control}
              disabled={!index}
              onClick={() => move(-1)}
              aria-label={t('previous', 'Previous')}
            >
              <ChevronLeftIcon />
            </button>
          )}
          <div
            className="flex h-full min-w-0 flex-1 items-center justify-center overflow-hidden [container-type:size]"
            onLoadCapture={revealMedia}
            onLoadedDataCapture={revealMedia}
            onPointerDownCapture={(event) => {
              backdropPress.current =
                event.isPrimary && event.target === event.currentTarget
                  ? { x: event.clientX, y: event.clientY }
                  : null;
            }}
            onPointerMove={(event) => {
              const start = backdropPress.current;
              if (
                start &&
                Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5
              )
                backdropPress.current = null;
            }}
            onPointerCancel={() => {
              backdropPress.current = null;
            }}
            onClick={(event) => {
              if (backdropPress.current && event.target === event.currentTarget)
                close();
              backdropPress.current = null;
            }}
          >
            {kind === 'video' ? (
              children
            ) : (
              <TransformWrapper
                key={index}
                ref={transform}
                minScale={1}
                maxScale={4}
                limitToBounds
                disablePadding
                smooth={false}
                zoomAnimation={{ disabled: true }}
                doubleClick={{ mode: 'toggle', step: 1, animationTime: 0 }}
                wheel={{ step: 0.15 }}
                pinch={{ step: 5 }}
                panning={{ velocityDisabled: true }}
                onTransform={(_, state) => setScale(state.scale)}
              >
                {/* Bound panning to the photo, not its letterboxing. The outer
                    viewport clips the enlarged image and owns empty clicks. */}
                <TransformComponent
                  wrapperStyle={{
                    overflow: 'visible',
                    touchAction: 'none',
                    cursor: scale === 1 ? 'zoom-in' : 'grab',
                  }}
                >
                  {children}
                </TransformComponent>
              </TransformWrapper>
            )}
          </div>
          {navigation && (
            <button
              type="button"
              className={control}
              disabled={index === count - 1}
              onClick={() => move(1)}
              aria-label={t('next', 'Next')}
            >
              <ChevronRightIcon />
            </button>
          )}
        </div>
        <footer className="flex h-16 shrink-0 items-center justify-center gap-3">
          {kind === 'image' && (
            <>
              <button
                type="button"
                className={control}
                aria-disabled={scale <= 1}
                aria-label={t('dm_zoom_out', 'Zoom out')}
                onClick={zoomOut}
              >
                −
              </button>
              <button
                type="button"
                className="w-14 text-sm tabular-nums"
                onClick={() => void transform.current?.resetTransform(0)}
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                className={control}
                aria-disabled={scale >= 4}
                aria-label={t('dm_zoom_in', 'Zoom in')}
                onClick={zoomIn}
              >
                <PlusIcon />
              </button>
            </>
          )}
        </footer>
      </div>
    </dialog>
  );
}
