'use client';

import { useInboxFetch } from './inbox.shared';
import type { Attachment } from './message.attachments';
import { useRecovery } from './sync.notice';
import type {
  MessageDisplay,
  MessagePreviewType,
} from '@gitroom/nestjs-libraries/integrations/social/direct-message-content';
import type { ReplyPolicy } from './reply.composer';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useEffect, useRef, useState } from 'react';
import {
  type ChangeRequest,
  denied,
  onPageTransition,
  watchInbox,
  Watermark,
  Changes,
  Sync,
} from './inbox.stream';
import useSWRInfinite from 'swr/infinite';
import useSWRMutation from 'swr/mutation';

export interface Label {
  id: string;
  name: string;
}

export interface Conversation {
  labels?: Label[];
  id: string;
  platform: string;
  version: string;
  name?: string;
  username?: string;
  entrySource?: string;
  mutualFollow?: boolean | null;
  adReferral?: boolean;
  picture?: string;
  correspondentId: string;
  preview?: string | null;
  previewType?: MessagePreviewType;
  lastActivityAt: string;
  unreadCount: number;
  recoveryStatus?: Sync['status'] | null;
  recoveryRequestedAt?: string | null;
}

interface ConversationPage extends Watermark {
  labels: Label[];
  sync: Sync[];
  conversations: Conversation[];
  version: string;
  cursor: string | null;
}

// A change read is triggered only by the stream or an explicit recovery.
// Keep intermediate pages out of the cache. Only the final checkpoint can
// replace the applied watermark, and the caller controls cancellation.
function useChangePages(query: string) {
  const fetch = useInboxFetch();
  const { trigger } = useSWRMutation(
    ['/direct-messages/conversations/changes', query] as const,
    async (
      [path, query],
      { arg: { applied, signal } }: { arg: ChangeRequest }
    ) => {
      const params = new URLSearchParams(query);
      params.set('sinceVersion', applied.version);
      if (applied.checkpoint) params.set('checkpoint', applied.checkpoint);
      const pages: Changes[] = [];
      do {
        const response = await fetch(
          path + '?' + params,
          { signal },
          { returnHandledResponse: true }
        );
        if (!response.ok) throw response;
        const page: Changes = await response.json();
        if (signal.aborted) throw new Error();
        pages.push(page);
        if (!page.cursor || page.reset) return { pages, last: page };
        params.set('cursor', page.cursor);
      } while (true);
    },
    { populateCache: false, revalidate: false }
  );
  return trigger;
}

function useArchiveRequest() {
  const fetch = useFetch();
  const pending = useRef(new Set<AbortController>());
  const mounted = useRef(false);
  const paused = useRef<Promise<void> | null>(null);
  useEffect(() => {
    mounted.current = true;
    const requests = pending.current;
    let resume: (() => void) | undefined;
    function hide(event: PageTransitionEvent) {
      if (event.persisted && !paused.current)
        paused.current = new Promise<void>((done) => {
          resume = done;
        });
      for (const request of requests)
        request.abort(event.persisted ? 'page-suspended' : undefined);
    }
    function show() {
      paused.current = null;
      resume?.();
      resume = undefined;
    }
    const stopPageEvents = onPageTransition(hide, show);
    return () => {
      mounted.current = false;
      stopPageEvents();
      show();
      // Strict Mode remounts effects synchronously. SWR shares the pending
      // first request with that mount, so only abort after a real departure.
      queueMicrotask(() => {
        if (!mounted.current) requests.forEach((request) => request.abort());
      });
    };
  }, []);
  return async (path: string) => {
    // Keep SWR's page promise alive across a back/forward cache suspension.
    // Discard the interrupted fetch and retry that page only on restoration.
    for (;;) {
      if (paused.current) {
        await paused.current;
        if (!mounted.current) throw new DOMException('Unmounted', 'AbortError');
      }
      const request = new AbortController();
      pending.current.add(request);
      try {
        const response = await fetch(
          path,
          { signal: request.signal },
          { returnHandledResponse: true }
        );
        request.signal.throwIfAborted();
        if (!response.ok) throw response;
        const result = await response.json();
        request.signal.throwIfAborted();
        return result?.eligibility
          ? { ...result, observedAt: Date.now() }
          : result;
      } catch (error) {
        if (request.signal.reason !== 'page-suspended' || !mounted.current)
          throw error;
      } finally {
        pending.current.delete(request);
      }
    }
  };
}

const options = {
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  revalidateFirstPage: false,
};

function merge<T extends { id: string; version: string }>(rows: T[]) {
  const byId = new Map<string, T>();
  for (const row of rows) {
    const existing = byId.get(row.id);
    if (!existing || BigInt(row.version) > BigInt(existing.version))
      byId.set(row.id, row);
  }
  return Array.from(byId.values());
}

export function useConversations(
  integrationId: string,
  filters: string,
  invalidate: (denied?: boolean) => void
) {
  const request = useArchiveRequest();
  const fetch = useInboxFetch(integrationId);
  const query = new URLSearchParams({
    ...Object.fromEntries(new URLSearchParams(filters)),
    integrationId,
  }).toString();
  const path = '/direct-messages/conversations?' + query;
  const collect = useChangePages(query);
  const result = useSWRInfinite<ConversationPage>(
    (index, previous: ConversationPage | null) => {
      if (!index) return path;
      return previous?.cursor
        ? path + '&' + new URLSearchParams({ cursor: previous.cursor })
        : null;
    },
    request,
    options
  );
  useEffect(() => {
    if (denied(result.error)) invalidate(true);
    else if (result.error?.status === 404) invalidate(!result.data?.length);
  }, [result.error, result.data, invalidate]);
  const [overlay, setOverlay] = useState({
    rows: [] as Conversation[],
    removed: new Map<string, string>(),
    version: '',
    labels: undefined as Label[] | undefined,
    sync: [] as Sync[],
  });
  const watch = useRef<ReturnType<typeof watchInbox> | null>(null);
  useEffect(() => {
    const stream = watchInbox(
      fetch,
      collect,
      integrationId,
      (pages: Changes[]) => {
        setOverlay((current) => {
          const removed = new Map(current.removed);
          for (const page of pages)
            for (const id of page.removedIds ?? [])
              removed.set(id, page.version);
          const last = pages[pages.length - 1];
          return {
            removed,
            rows: merge([
              ...current.rows,
              ...pages.flatMap((p) => p.conversations ?? []),
            ]),
            version: last.version,
            labels: last.labels,
            sync: last.sync ?? [],
          };
        });
      },
      invalidate
    );
    watch.current = stream;
    return () => stream.close();
  }, [fetch, collect, integrationId, invalidate]);
  const first = result.data?.[0];
  useEffect(() => {
    if (first?.version) watch.current?.install(first);
  }, [first]);
  const loaded = result.data?.flatMap((page) => page.conversations ?? []) ?? [];
  const boundary = loaded[loaded.length - 1];
  const more = result.data?.[result.data.length - 1]?.cursor;
  const compare = (a: Conversation, b: Conversation) =>
    Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt) ||
    (b.id === a.id ? 0 : b.id > a.id ? 1 : -1);
  // Keep a contiguous window. Backfilled rows older than its last tuple
  // remain available through the signed continuation for that page.
  const rows = merge([...loaded, ...overlay.rows])
    .filter(
      (row) =>
        (!more || !boundary || compare(row, boundary) <= 0) &&
        BigInt(row.version) > BigInt(overlay.removed.get(row.id) ?? '-1')
    )
    .sort(compare);
  return {
    ...result,
    rows,
    version: overlay.version || first?.version,
    refresh: () => watch.current?.refresh(),
    labels: overlay.labels ?? first?.labels,
    sync: overlay.version ? overlay.sync : first?.sync,
  };
}

export interface Message {
  edited?: boolean;
  withdrawn?: boolean;
  feedback?: 'positive' | 'negative';
  reactionTarget?: boolean;
  quoteTarget?: boolean;
  reactions?: {
    actor: 'merchant' | 'correspondent';
    emoji?: string | null;
    aiEmojiUrl?: string | null;
  }[];
  adReferral?: boolean;
  tag?: 'HUMAN_AGENT';
  sendState?: 'pending' | 'sending' | 'accepted' | 'failed' | null;
  attempt?: number;
  acceptedAt?: string | null;
  deliveredAt?: string | null;
  readAt?: string | null;
  failureReason?: string | null;
  attachments?: Attachment[];
  id: string;
  version: string;
  occurredAt: string;
  direction: 'inbound' | 'outbound';
  type?: string;
  origin?: 'manual' | 'commentAutomation' | 'platformAutomation' | null;
  ruleName?: string | null;
  postbackPayload?: string | null;
  text?: string;
  quote?: {
    withdrawn?: boolean;
    own?: boolean;
    id?: string;
    text?: string;
    type?: string;
    unavailable?: boolean;
  };
  stickerId?: string;
  display?: MessageDisplay;
  story?: { id?: string; url?: string };
}

interface HistoryPage extends Watermark, ReplyPolicy {
  conversation: Conversation;
  messages: Message[];
  version: string;
  before: string | null;
  after: string | null;
  hasOlder: boolean;
}

// Policy snapshots travel independently of the paged history cursor. A
// delayed Send response or changes page must not reverse a newer decision.
function latestPolicy(current: ReplyPolicy | undefined, next: ReplyPolicy) {
  if (current?.policyVersion && next.policyVersion) {
    const before = BigInt(current.policyVersion);
    const after = BigInt(next.policyVersion);
    if (
      after < before ||
      (after === before &&
        Date.parse(next.serverTime) < Date.parse(current.serverTime))
    )
      return current;
  }
  return next;
}

export function useHistory(
  integrationId: string,
  id: string,
  target: string,
  invalidate: (denied?: boolean) => void
) {
  const request = useArchiveRequest();
  const path =
    '/direct-messages/conversations/' +
    encodeURIComponent(id) +
    '/messages?' +
    new URLSearchParams({ integrationId });
  const result = useSWRInfinite<HistoryPage>(
    (index, previous: HistoryPage | null) => {
      if (!index) return path;
      return previous?.hasOlder && previous.before
        ? path + '&' + new URLSearchParams({ before: previous.before })
        : null;
    },
    request,
    { ...options, shouldRetryOnError: false }
  );

  const [updates, setUpdates] = useState<{
    watermark: Watermark;
    policy?: ReplyPolicy;
    conversation?: Conversation;
    messages: Message[];
  }>();
  const collect = useChangePages(
    new URLSearchParams({ integrationId, conversationId: id }).toString()
  );
  const baseline = result.data?.[0];
  const recovery = useRecovery(
    integrationId,
    !!baseline &&
      (baseline.conversation?.recoveryStatus === 'failed' ||
        (!baseline.hasOlder && baseline.messages.length < 20)),
    id
  );
  const applied = updates?.watermark ?? baseline;
  useEffect(() => {
    if (denied(result.error)) invalidate(true);
    else if (result.error?.status === 404) invalidate();
  }, [result.error, invalidate]);
  // Keep the current drain alive when more events arrive. Check the latest
  // target again once this page has actually been applied.
  const behind = !!(
    target &&
    applied?.version &&
    BigInt(target) > BigInt(applied.version)
  );
  useEffect(() => {
    if (!behind || !applied) return;
    let controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let maximum = 1000;
    async function drain(from: Watermark, signal: AbortSignal) {
      try {
        const { pages, last } = await collect({ applied: from, signal });
        if (signal.aborted) return;
        if (last.reset) return invalidate();
        const observedAt = Date.now();
        setUpdates((previous) => ({
          watermark: last,
          policy:
            last.eligibility && last.serverTime
              ? latestPolicy(previous?.policy ?? baseline, {
                  ...last,
                  eligibility: last.eligibility,
                  serverTime: last.serverTime,
                  observedAt,
                })
              : previous?.policy,
          conversation: last.conversation ?? previous?.conversation,
          messages: merge([
            ...(previous?.messages ?? []),
            ...pages.flatMap((page) => page.messages ?? []),
          ]),
        }));
      } catch (error) {
        if (signal.aborted) return;
        if (denied(error)) return invalidate(true);
        if (error instanceof Response && error.status === 404)
          return invalidate();
        timer = setTimeout(
          () => void drain(from, signal),
          Math.random() * maximum
        );
        maximum = Math.min(30000, maximum * 2);
      }
    }
    function hide() {
      controller.abort();
      clearTimeout(timer);
    }
    function show(event: PageTransitionEvent) {
      if (!event.persisted || !controller.signal.aborted) return;
      controller = new AbortController();
      void drain(applied!, controller.signal);
    }
    const stopPageEvents = onPageTransition(hide, show);
    void drain(applied, controller.signal);
    return () => {
      hide();
      stopPageEvents();
    };
  }, [collect, applied, baseline, behind, integrationId, id, invalidate]);
  const loaded =
    result.data
      ?.slice()
      .reverse()
      .flatMap((page) => page.messages) ?? [];
  const first = loaded[0];
  const more = result.data?.[result.data.length - 1]?.hasOlder;
  const compare = (a: Message, b: Message) =>
    Date.parse(a.occurredAt) - Date.parse(b.occurredAt) ||
    (a.id === b.id ? 0 : a.id > b.id ? 1 : -1);
  const conversation = updates?.conversation ?? baseline?.conversation;
  const observed = Date.parse(conversation?.recoveryRequestedAt ?? '') || 0;
  // An existing short conversation may still show the previous attempt's status
  // while the stream catches up with a newly queued request.
  const waiting =
    recovery.pending &&
    recovery.requestedAt !== undefined &&
    observed < recovery.requestedAt;
  const messages = updates
    ? merge([...loaded, ...updates.messages])
        .filter((item) => !more || !first || compare(item, first) >= 0)
        .sort(compare)
    : loaded;
  return {
    ...result,
    messages,
    checkingHistory: waiting || conversation?.recoveryStatus === 'running',
    historyFailed:
      recovery.failed ||
      (!waiting && conversation?.recoveryStatus === 'failed'),
    applyReply(policy: ReplyPolicy, message?: Message) {
      if (!baseline) return;
      const observedAt = Date.now();
      setUpdates((previous) => ({
        watermark: previous?.watermark ?? baseline,
        conversation: previous?.conversation,
        messages: message
          ? merge([...(previous?.messages ?? []), message])
          : previous?.messages ?? [],
        policy: latestPolicy(previous?.policy ?? baseline, {
          ...policy,
          observedAt,
        }),
      }));
    },
    policy: updates?.policy ?? baseline,
    conversation,
  };
}
