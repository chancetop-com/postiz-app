'use client';

import { RefObject, useEffect, useRef } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { denied } from './inbox.stream';
import type { Message } from './use.inbox';

export function useReadProgress(
  history: RefObject<HTMLElement | null>,
  integrationId: string,
  conversationId: string,
  messages: Message[],
  invalidate: (denied?: boolean) => void
) {
  const { directMessages, directMessagesAutomations } = useVariables();
  const enabled = directMessages && directMessagesAutomations;
  const fetch = useFetch();
  const through = useRef<Message | undefined>(undefined);
  const session = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const request = new AbortController();
    session.current = request;
    through.current = undefined;
    return () => request.abort();
  }, [integrationId, conversationId, enabled]);

  useEffect(() => {
    const log = history.current;
    const signal = session.current?.signal;
    if (
      !enabled ||
      !log ||
      !signal ||
      typeof IntersectionObserver === 'undefined'
    )
      return;
    const visible = new Set<string>();
    let active = true;
    function advance() {
      if (!active || document.visibilityState !== 'visible') return;
      // History is ordered by the server's occurrence time and ID tuple.
      for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message.id === through.current?.id) return;
        if (!visible.has(message.id)) continue;
        through.current = message;
        const path =
          '/direct-messages/conversations/' +
          encodeURIComponent(conversationId) +
          '/read?' +
          new URLSearchParams({ integrationId });
        void fetch(
          path,
          {
            method: 'POST',
            body: JSON.stringify({ messageId: message.id }),
            signal,
          },
          { returnHandledResponse: true }
        )
          .then((response) => {
            if (signal.aborted) return;
            if (denied(response)) invalidate(true);
            else if (response.status === 404) invalidate();
            else if (!response.ok && through.current === message)
              through.current = undefined;
          })
          .catch(() => {
            if (through.current === message) through.current = undefined;
          });
        return;
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.inboundId!;
          if (entry.isIntersecting && entry.intersectionRatio > 0)
            visible.add(id);
          else visible.delete(id);
        }
        advance();
      },
      { threshold: [0, 0.01] }
    );
    log
      .querySelectorAll('[data-inbound-id]')
      .forEach((row) => observer.observe(row));
    document.addEventListener('visibilitychange', advance);
    return () => {
      active = false;
      observer.disconnect();
      document.removeEventListener('visibilitychange', advance);
    };
  }, [
    enabled,
    fetch,
    history,
    messages,
    integrationId,
    conversationId,
    invalidate,
  ]);
}
