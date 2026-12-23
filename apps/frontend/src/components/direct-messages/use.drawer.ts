'use client';
import { useDialog } from '../ui/use.modal';
export { useDialog };

export function useDrawer(
  dismiss: () => void,
  opener?: HTMLElement,
  lock?: (active: boolean) => void
) {
  return useDialog(dismiss, opener, 'slide', lock);
}
