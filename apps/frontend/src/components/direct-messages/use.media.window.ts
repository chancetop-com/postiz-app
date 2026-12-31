'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

// Begin ordinary previews just outside the drawer. A full video or a
// large original should only start when its row is actually visible.
export function useMediaWindow(preload: boolean, watchVisibility: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    const slot = ref.current;
    if (!slot || !window.IntersectionObserver) return;
    const root = slot.closest('[role="log"]');
    const margin = active ? 640 : preload ? 400 : 0;
    const observer = new IntersectionObserver(
      ([entry]) => setActive(entry.isIntersecting),
      { root, rootMargin: `${margin}px 0px` }
    );
    observer.observe(slot);
    return () => observer.disconnect();
  }, [active, preload]);

  useEffect(() => {
    const button = ref.current?.parentElement;
    if (!button || !watchVisibility || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { root: button.closest('[role="log"]') }
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [watchVisibility]);

  const release = useCallback(() => setActive(false), []);
  return { ref, active, visible, release };
}
