import { useLayoutEffect, useRef, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type { CommentPage } from '@gitroom/helpers/utils/social-comments';
import useSWRInfinite from 'swr/infinite';

export class BusinessRoleError extends Error {
  readonly status = 403;
}

// Open the first result only in split view. A notification target can be
// on a later page, and mobile Back must be able to clear the selection.
export function useInboxItem(rows: { id: string }[], target?: string) {
  const [selected, select] = useState(target);
  const first = rows[0]?.id;
  useLayoutEffect(() => {
    if (selected || !first) return;
    const split = window.matchMedia?.('(min-width: 761px)');
    if (!split) return;
    const open = () => {
      if (split.matches) select(first);
    };
    open();
    split.addEventListener?.('change', open);
    return () => split.removeEventListener?.('change', open);
  }, [first, selected]);
  return [selected, select] as const;
}

export function useCommentPages<T extends { id: string }>(
  path: string,
  initialCursor?: string | null,
  initialGeneration?: string,
  revision: number | string = 0,
  persistSize = false
) {
  const fetch = useFetch();
  const generation = useRef(initialGeneration);
  // Clean up before SWR starts a fetch for the next filter in its layout effect.
  const controller = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => controller.current?.abort(),
    [path, initialCursor, revision]
  );
  const { data, error, setSize, isValidating, mutate } = useSWRInfinite<
    CommentPage<T>,
    Response | BusinessRoleError
  >(
    (index, previous) => {
      if (!index && initialCursor === undefined) return [path, revision];
      const cursor = index ? previous?.cursor : initialCursor;
      return cursor
        ? [
            path +
              (path.includes('?') ? '&' : '?') +
              'cursor=' +
              encodeURIComponent(cursor),
            revision,
          ]
        : null;
    },
    async ([url]: [string, number | string]) => {
      const { signal } = (controller.current = new AbortController());
      const knownGeneration = generation.current ?? initialGeneration;
      if (knownGeneration) {
        url +=
          (url.includes('?') ? '&' : '?') +
          'generation=' +
          encodeURIComponent(knownGeneration);
      }
      const response = await fetch(
        url,
        { signal, cache: 'no-store' },
        { returnHandledResponse: true }
      );
      signal.throwIfAborted();
      if (response.status === 403) {
        const detail = await response.json().catch(() => undefined);
        signal.throwIfAborted();
        if (detail?.reason === 'business_role')
          throw new BusinessRoleError(detail.reason);
      }
      if (!response.ok) throw response;
      const body = await response.json();
      signal.throwIfAborted();
      generation.current = body.generation;
      return body;
    },
    {
      persistSize,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateFirstPage: false,
    }
  );

  const rows = new Map<string, T>();
  for (const page of data ?? []) {
    for (const row of page.rows) if (!rows.has(row.id)) rows.set(row.id, row);
  }
  const next = (data?.length ?? 0) + 1;
  const cursor = data?.at(-1)?.cursor;
  return {
    data,
    mutate,
    error,
    isValidating,
    rows: [...rows.values()],
    next,
    cursor,
    setSize,
    retry: () => {
      if (data) void setSize(next);
      else void mutate();
    },
  };
}
