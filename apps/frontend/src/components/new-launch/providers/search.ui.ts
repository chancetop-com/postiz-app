import clsx from 'clsx';
import type { KeyboardEvent } from 'react';

// Shared chrome for the Location and Collaborator pickers.

// Mode switcher button style (manual vs search).
export const searchModeButtonClass = (active: boolean) =>
  clsx(
    'h-[32px] px-[12px] rounded-[6px] border text-[12px] cursor-pointer transition-colors',
    active
      ? 'bg-boxFocused text-textItemFocused border-newTableBorder font-[500]'
      : 'bg-newBgColorInner text-textItemBlur border-newTableBorder hover:bg-boxHover'
  );

// An Enter pressed while an IME is composing must not submit the form.
export const isSubmitEnter = (event: KeyboardEvent<HTMLElement>) =>
  event.key === 'Enter' &&
  !event.nativeEvent.isComposing &&
  event.nativeEvent.keyCode !== 229;
