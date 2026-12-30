'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { rememberPosition, restorePosition } from './scroll.anchor';
import type { useHistory } from './use.inbox';

interface Jump {
  target: string;
  frame?: number;
  cursor?: string;
}

export function useHistoryScroll(result: ReturnType<typeof useHistory>) {
  const { data, messages, error, isValidating, setSize } = result;
  const pages = data?.length ?? 0;
  const oldest = data?.[pages - 1];
  const cursor = oldest?.hasOlder && oldest.before;
  const history = useRef<HTMLDivElement>(null);
  const pending = useRef<{ pages: number; height: number }>(undefined);
  const anchor = useRef<ReturnType<typeof rememberPosition>>(undefined);
  const [readTo, setReadTo] = useState<string>();
  const jump = useRef<Jump>(undefined);
  const automaticTop = useRef<number>(undefined);
  const [highlight, mark] = useState<string>();

  function remember(node: HTMLDivElement) {
    const bottom = node.scrollHeight - node.clientHeight - node.scrollTop <= 4;
    setReadTo((previous) =>
      bottom ? undefined : previous ?? messages.at(-1)?.id
    );
    anchor.current = rememberPosition(node);
  }

  function cancel() {
    const current = jump.current;
    if (!current) return;
    if (current.frame !== undefined) cancelAnimationFrame(current.frame);
    jump.current = undefined;
    if (history.current) remember(history.current);
  }

  function load(node: HTMLDivElement) {
    if (!cursor || error || isValidating || pending.current) return;
    pending.current = { pages, height: node.scrollHeight };
    anchor.current = rememberPosition(node);
    void setSize(pages + 1);
  }

  // Only one scroll step or request owns the viewport at a time. Prepending
  // a page restores the visible anchor before starting the next step.
  function advance(node: HTMLDivElement, current: Jump) {
    if (current.frame !== undefined || pending.current || isValidating) return;
    const target = Array.from(node.children).find(
      (row) => row.getAttribute('data-message-id') === current.target
    ) as HTMLElement | undefined;
    if (!target && (!cursor || cursor === current.cursor || error)) {
      cancel();
      return;
    }
    const start = node.scrollTop;
    const started = performance.now();
    const reduce = window.matchMedia?.(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    function step(now: number) {
      if (jump.current !== current) return;
      const rect = target?.getBoundingClientRect();
      const end = rect
        ? node.scrollTop +
          rect.top -
          node.getBoundingClientRect().top -
          Math.max(0, (node.clientHeight - rect.height) / 2)
        : 0;
      const progress =
        reduce || Math.abs(end - start) < 1
          ? 1
          : Math.min(1, Math.max(0, now - started) / (target ? 280 : 200));
      node.scrollTop = start + (end - start) * (1 - (1 - progress) ** 3);
      automaticTop.current = node.scrollTop;
      if (progress < 1) {
        current.frame = requestAnimationFrame(step);
        return;
      }
      current.frame = undefined;
      remember(node);
      if (target) {
        jump.current = undefined;
        target.focus({ preventScroll: true });
        mark(current.target);
      } else if (cursor) {
        current.cursor = cursor;
        load(node);
      }
    }
    step(started);
  }

  function locate(id: string) {
    const node = history.current;
    if (!node) return;
    cancel();
    mark(undefined);
    jump.current = { target: id };
    advance(node, jump.current);
  }

  useLayoutEffect(
    () => () => {
      if (jump.current?.frame !== undefined)
        cancelAnimationFrame(jump.current.frame);
      jump.current = undefined;
    },
    []
  );

  useLayoutEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => mark(undefined), 1600);
    return () => clearTimeout(timer);
  }, [highlight]);

  useLayoutEffect(() => {
    const node = history.current;
    if (!node || !pages) return;
    const completed =
      pending.current && (pages > pending.current.pages || error);
    if (completed && pending.current) {
      if (!restorePosition(node, anchor.current))
        node.scrollTop += node.scrollHeight - pending.current.height;
      pending.current = undefined;
      automaticTop.current = node.scrollTop;
    }
    if (jump.current) {
      if (error) cancel();
      else advance(node, jump.current);
      return;
    }
    if (pending.current) return;
    if (!completed) {
      if (readTo) restorePosition(node, anchor.current);
      else node.scrollTop = node.scrollHeight - node.clientHeight;
    }
    if (node.clientHeight && node.scrollHeight <= node.clientHeight + 64)
      load(node);
  });

  // Rows can resize after loading, expiry or a failed media request. Observe
  // the resulting layout so every media type preserves the same reading anchor.
  useLayoutEffect(() => {
    const node = history.current;
    if (!node || !pages || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pending.current || jump.current) return;
      if (readTo) restorePosition(node, anchor.current);
      else node.scrollTop = node.scrollHeight - node.clientHeight;
      automaticTop.current = node.scrollTop;
    });
    for (const row of Array.from(node.children))
      if (row.hasAttribute('data-message-id')) observer.observe(row);
    return () => observer.disconnect();
  }, [messages, pages, readTo]);

  return {
    history,
    highlight,
    locate,
    readTo,
    latest() {
      cancel();
      setReadTo(undefined);
    },
    events: {
      onWheel: cancel,
      onTouchStart: cancel,
      onPointerDown: cancel,
      onKeyDown(event: React.KeyboardEvent) {
        if (
          [
            'ArrowUp',
            'ArrowDown',
            'PageUp',
            'PageDown',
            'Home',
            'End',
            ' ',
          ].includes(event.key)
        )
          cancel();
      },
      onScroll(event: React.UIEvent<HTMLDivElement>) {
        const node = event.currentTarget;
        if (node.scrollTop === automaticTop.current) return;
        automaticTop.current = undefined;
        cancel();
        remember(node);
        if (node.scrollTop <= 64) load(node);
      },
    },
  };
}
