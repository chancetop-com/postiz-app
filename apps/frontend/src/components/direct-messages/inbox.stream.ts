import type { ReplyPolicy } from './reply.composer';
import { createParser } from 'eventsource-parser';
import type { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type { Conversation, Label, Message } from './use.inbox';

type Request = ReturnType<typeof useFetch>;
export interface Watermark {
  version: string;
  checkpoint?: string;
}
export interface Sync {
  scanned?: number;
  retryAt?: string;
  error?: 'throttled' | 'unavailable' | null;
  completedThrough?: string | null;
  folder: string;
  status: 'running' | 'completed' | 'failed';
  version: string;
}
export interface Changes extends Watermark, Partial<ReplyPolicy> {
  headVersion?: string;
  cursor: string | null;
  labels?: Label[];
  conversation?: Conversation;
  conversations?: Conversation[];
  messages?: Message[];
  removedIds?: string[];
  sync?: Sync[];
  reset?: boolean;
}

export type ChangeRequest = { applied: Watermark; signal: AbortSignal };

export async function readEvents(
  fetch: Request,
  integrationId: string,
  signal: AbortSignal,
  version: string | undefined,
  receive: (id: string, event: string) => void,
  path = '/direct-messages/events'
) {
  const response = await fetch(
    path,
    {
      signal,
      headers: {
        Accept: 'text/event-stream',
        ...(version && { 'Last-Event-ID': version }),
      },
    },
    { returnHandledResponse: true }
  );
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get('content-type')?.startsWith('text/event-stream')
  )
    throw response;
  let authorized = false;
  const parser = createParser({
    onEvent({ id, event, data }) {
      if (event === 'synced') {
        if (!authorized) throw new Response(null, { status: 403 });
        return;
      }
      const frame = JSON.parse(data);
      if (frame.integrationId !== integrationId) return;
      if (event === 'revoked') throw new Response(null, { status: 403 });
      if (event === 'recheck') return receive('0', event);
      if (
        id &&
        id === frame.version &&
        /^\d{1,19}$/.test(id) &&
        (event === 'ready' || event === 'change')
      ) {
        if (event === 'ready') authorized = true;
        receive(id, event);
      }
    },
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    while (!signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done || signal.aborted) return;
      parser.feed(decoder.decode(chunk.value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
}

export function denied(error: unknown) {
  return (
    error instanceof Response && (error.status === 401 || error.status === 403)
  );
}

export function onPageTransition(
  hide: (event: PageTransitionEvent) => void,
  show: (event: PageTransitionEvent) => void
) {
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  return () => {
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
  };
}

export function watchInbox(
  fetch: Request,
  collect: (
    request: ChangeRequest
  ) => Promise<{ pages: Changes[]; last: Changes }>,
  integrationId: string,
  apply: (pages: Changes[]) => void,
  invalidate: (denied?: boolean) => void
) {
  const controller = new AbortController();
  const { signal } = controller;
  let applied: Watermark | undefined;
  let target = BigInt(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let reading: AbortController | undefined;
  let check = false;
  let connection: AbortController | undefined;
  // A previous handshake requires a recovery read, but only the current
  // stream's ready event can allow a successful catch-up to reset backoff.
  let hasConnected = false;
  let ready = false;
  let suspended = false;
  let maximum = 1000;

  function close() {
    controller.abort();
    reading?.abort();
    connection?.abort();
    clearTimeout(timer);
    clearTimeout(reconnect);
    window.removeEventListener('online', connect);
    stopPageEvents();
    document.removeEventListener('visibilitychange', visible);
  }

  function retry(error?: unknown) {
    if (signal.aborted) return;
    if (
      denied(error) ||
      ((applied || hasConnected) &&
        error instanceof Response &&
        error.status === 404)
    ) {
      close();
      invalidate(true);
      return;
    }
    connection?.abort();
    connection = undefined;
    ready = false;
    if (!reconnect) {
      reconnect = setTimeout(connect, Math.random() * maximum);
      maximum = Math.min(maximum * 2, 30000);
    }
  }

  async function drain() {
    timer = undefined;
    if (!applied || reading || signal.aborted || suspended) return;
    const current = (reading = new AbortController());
    try {
      while (check || target > BigInt(applied.version)) {
        check = false;
        const { pages, last } = await collect({
          applied,
          signal: current.signal,
        });
        if (current.signal.aborted) return;
        if (last.reset) {
          close();
          invalidate();
          return;
        }
        apply(pages);
        applied = last;
        if (last.headVersion) wake(last.headVersion);
      }
      if (ready && connection) maximum = 1000;
    } catch (error) {
      if (!current.signal.aborted) retry(error);
    } finally {
      if (reading === current) reading = undefined;
    }
  }

  function wake(version: string) {
    if (BigInt(version) > target) target = BigInt(version);
    if (suspended || signal.aborted) return;
    if (
      applied &&
      !timer &&
      !reading &&
      (check || target > BigInt(applied.version))
    )
      timer = setTimeout(() => void drain(), 25);
    else if (
      applied &&
      ready &&
      !reading &&
      !check &&
      target <= BigInt(applied.version)
    )
      maximum = 1000;
  }
  async function connect() {
    if (signal.aborted || suspended || connection) return;
    clearTimeout(reconnect);
    reconnect = undefined;
    const current = (connection = new AbortController());
    try {
      await readEvents(
        fetch,
        integrationId,
        current.signal,
        applied?.version,
        (id, event) => {
          if (event === 'recheck') check = true;
          if (event === 'ready') {
            if (hasConnected) check = true;
            hasConnected = true;
            ready = true;
          }
          wake(id);
        }
      );
      if (!current.signal.aborted) retry();
    } catch (error) {
      if (!current.signal.aborted) retry(error);
    }
  }
  function visible() {
    if (document.visibilityState !== 'visible') return;
    if (!connection) void connect();
    else {
      check = true;
      wake('0');
    }
  }
  function hide() {
    suspended = true;
    clearTimeout(timer);
    timer = undefined;
    reading?.abort();
    reading = undefined;
    clearTimeout(reconnect);
    reconnect = undefined;
    connection?.abort();
    connection = undefined;
    ready = false;
  }
  function show(event: PageTransitionEvent) {
    if (event.persisted) {
      suspended = false;
      void connect();
    }
  }
  const stopPageEvents = onPageTransition(hide, show);
  window.addEventListener('online', connect);
  document.addEventListener('visibilitychange', visible);
  void connect();
  return {
    refresh() {
      if (signal.aborted) return;
      check = true;
      wake('0');
    },
    install(baseline: Watermark) {
      applied ??= baseline;
      wake(baseline.version);
    },
    close,
  };
}
