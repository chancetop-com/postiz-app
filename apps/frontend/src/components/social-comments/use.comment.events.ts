import { useEffect, useRef } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { denied, readEvents } from '../direct-messages/inbox.stream';

// Revalidate the existing page chain so a live update preserves the selection.
// Reset the whole scoped cache if access changed or the read failed.
export function useCommentEvents(
  channel: string,
  version: string | undefined,
  refresh: () => Promise<unknown>,
  clear: () => void,
  mentions = false
) {
  const fetch = useFetch();
  const applied = useRef(version);
  useEffect(() => {
    applied.current = version;
  }, [version]);
  const enabled = version !== undefined;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 1000;
    let reading = false;
    let pending = false;

    async function update() {
      if (reading) {
        pending = true;
        return;
      }
      reading = true;
      try {
        do {
          pending = false;
          await refresh();
        } while (pending && !signal.aborted);
      } catch {
        if (!signal.aborted) clear();
      } finally {
        reading = false;
      }
    }
    async function connect() {
      try {
        await readEvents(
          fetch,
          channel,
          signal,
          applied.current,
          (id, event) => {
            if (signal.aborted) return;
            delay = 1000;
            if (event !== 'ready' || id !== applied.current) void update();
          },
          '/social-comments/' +
            channel +
            (mentions ? '/mentions/events' : '/events')
        );
      } catch (error) {
        if (signal.aborted) return;
        if (
          denied(error) ||
          (error instanceof Response && [404, 409].includes(error.status))
        )
          return clear();
      }
      if (!signal.aborted) {
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000);
      }
    }
    void connect();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [fetch, channel, enabled, refresh, clear, mentions]);
}
