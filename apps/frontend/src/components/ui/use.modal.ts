'use client';
import { useLayoutEffect, useRef, type DialogHTMLAttributes } from 'react';

// A dialog can open on top of a conversation. Restore the original
// body lock only when the last modal leaves, even on route teardown.
const modals = new Set<HTMLDialogElement>();
let ownsLock = false;

export function canAnimate(element: HTMLElement) {
  return (
    typeof element.animate === 'function' &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

export function useModal({
  dismiss,
  opener,
  motion = 'fade',
  lock,
  onCloseStart,
  exitDuration = 160,
}: {
  dismiss: () => void;
  opener?: HTMLElement;
  motion?: 'slide' | 'fade';
  lock?: (active: boolean) => void;
  onCloseStart?: (element: HTMLDialogElement) => void;
  exitDuration?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const exit = useRef<Animation | null>(null);
  function close() {
    const element = dialog.current;
    if (exit.current || !element) return;
    onCloseStart?.(element);
    if (!canAnimate(element)) return dismiss();
    // Dismissing during entry continues from the current frame.
    const style = getComputedStyle(element);
    const animation = element.animate(
      motion === 'fade'
        ? [{ opacity: style.opacity }, { opacity: 0 }]
        : [{ transform: style.transform }, { transform: 'translateX(100%)' }],
      { duration: exitDuration, easing: 'ease-in', fill: 'forwards' }
    );
    exit.current = animation;
    animation.onfinish = dismiss;
  }
  useLayoutEffect(() => {
    const element = dialog.current!;
    const previous = opener ?? document.activeElement;
    if (!modals.size)
      ownsLock = !document.body.classList.contains('bottomSheetOpen');
    modals.add(element);
    lock?.(true);
    if (element.showModal) element.showModal();
    else element.open = true;
    document.body.classList.add('bottomSheetOpen');
    const entry = canAnimate(element)
      ? element.animate(
          motion === 'fade'
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { transform: 'translateX(100%)' },
                { transform: 'translateX(0)' },
              ],
          { duration: 180, easing: 'ease-out' }
        )
      : null;
    return () => {
      entry?.cancel();
      if (exit.current) {
        exit.current.onfinish = null;
        exit.current.cancel();
        exit.current = null;
      }
      element.close?.();
      modals.delete(element);
      lock?.(false);
      if (!modals.size && ownsLock)
        document.body.classList.remove('bottomSheetOpen');
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [opener, lock, motion]);
  // A click on the native backdrop targets the dialog too. Ignore clicks
  // on the panel's own padding and clicks bubbling from nested dialogs.
  const onBackdropClick: DialogHTMLAttributes<HTMLDialogElement>['onClick'] = (
    event
  ) => {
    if (event.target !== event.currentTarget) return;
    const { left, right, top, bottom } =
      event.currentTarget.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x < left || x >= right || y < top || y >= bottom) close();
  };
  return { dialog, close, onBackdropClick, isClosing: () => !!exit.current };
}

export function useDialog(
  dismiss: () => void,
  opener: HTMLElement | undefined,
  motion: 'slide' | 'fade' = 'fade',
  lock?: (active: boolean) => void
) {
  const { dialog, close } = useModal({ dismiss, opener, motion, lock });
  const events: DialogHTMLAttributes<HTMLDialogElement> = {
    onClick(event) {
      if (event.target === event.currentTarget) close();
    },
    onCancel(event) {
      // A file input also bubbles a cancel event when its picker is dismissed.
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    },
    onKeyDown(event) {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    },
  };
  return { dialog, close, events };
}
