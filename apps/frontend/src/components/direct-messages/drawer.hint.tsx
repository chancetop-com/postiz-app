'use client';

import { Tooltip } from 'react-tooltip';

export const toolStyle =
  'flex size-9 shrink-0 items-center justify-center rounded-full text-newTextColor/80 hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-40 aria-expanded:bg-boxFocused';

export function hint(content: string, id = 'dm-conversation-tip') {
  return { 'data-tooltip-id': id, 'data-tooltip-content': content };
}

// Native dialogs live above the site-wide tooltip. Share one instance per dialog.
export function DrawerHint({ id = 'dm-conversation-tip' }: { id?: string }) {
  return (
    <Tooltip
      id={id}
      positionStrategy="fixed"
      delayShow={180}
      className="z-[200] max-w-[min(21rem,85vw)] whitespace-pre-line break-words !text-sm !leading-5"
    />
  );
}
