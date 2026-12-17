'use client';
import type { DialogHTMLAttributes } from 'react';
import { useModal } from '../ui/use.modal';

export function useDrawer(
  dismiss: () => void,
  opener?: HTMLElement,
  lock?: (active: boolean) => void
) {
  return useDialog(dismiss, opener, 'slide', lock);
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
