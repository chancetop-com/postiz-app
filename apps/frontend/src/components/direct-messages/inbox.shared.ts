import { useCallback } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import {
  workerName,
  type InboxRequest,
  type InboxResponse,
} from './inbox.protocol';

let unsupported = false;

// Keep the normal request preparation and response handling (including
// stale selection, logout and reload) on the originating tab.
export function useInboxFetch(channel?: string) {
  const fetch = useFetch();
  const viewer = useUser();
  const member = viewer?.id;
  const org = viewer?.orgId;
  return useCallback<typeof fetch>(
    (path, init, behavior) => {
      if (
        !member ||
        !org ||
        unsupported ||
        typeof SharedWorker === 'undefined' ||
        !globalThis.crypto?.subtle
      )
        return fetch(path, init, behavior);
      return fetch(path, init, {
        ...behavior,
        transport: (url, options) =>
          sharedFetch(url, options, member, org, channel),
      });
    },
    [fetch, member, org, channel]
  );
}

export async function sharedFetch(
  url: string,
  options: RequestInit,
  member: string,
  org: string,
  channel?: string
) {
  const direct = () => fetch(url, options);
  const headers = new Headers(options.headers);
  const auth = headers.get('auth');
  const signal = options.signal;
  // Cookie-only sessions cannot be safely partitioned in the browser.
  if (
    !auth ||
    !signal ||
    (headers.has('showorg') && headers.get('showorg') !== org)
  )
    return direct();
  const target = new URL(url, location.href);
  const suffix = target.pathname.match(/\/(events|conversations\/changes)$/);
  if (!suffix || (suffix[1] === 'events' && !channel)) return direct();
  const request: InboxRequest = {
    base: target.origin + target.pathname.slice(0, -suffix[0].length),
    ...(suffix[1] === 'events' && channel
      ? { operation: 'events' as const, channel }
      : { operation: 'changes' as const, query: target.search.slice(1) }),
    member,
    org,
    auth,
    impersonate: headers.get('impersonate') || '',
  };
  let worker: SharedWorker;
  try {
    const name = await workerName(request);
    signal.throwIfAborted();
    worker = new SharedWorker(new URL('./inbox.worker.ts', import.meta.url), {
      name,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    unsupported = true;
    return direct();
  }
  const port = worker.port;
  const abortSignal = signal;
  return new Promise<Response>((resolve, reject) => {
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    let closed = false;
    let timeout = setTimeout(fallback, 5000);
    let waitingForGrant: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
      clearTimeout(timeout);
      timeout = setTimeout(fallback, 65000);
    };
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timeout);
      clearTimeout(waitingForGrant);
      abortSignal.removeEventListener('abort', abort);
      worker.onerror = null;
      port.onmessage = port.onmessageerror = null;
      port.postMessage('cancel');
      port.close();
    }
    function abort() {
      close();
      if (stream) stream.close();
      else reject(abortSignal.reason);
    }
    function interrupted() {
      close();
      if (stream) stream.close();
      else reject(new Error('Inbox connection interrupted'));
    }
    function fallback() {
      if (closed) return;
      unsupported = true;
      close();
      // watchInbox retries using the native transport after a worker crash.
      if (stream) stream.close();
      else resolve(direct());
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = port.onmessageerror = fallback;
    port.onmessage = ({ data }: MessageEvent<InboxResponse>) => {
      if (closed) return;
      reset();
      if (data.type === 'started') return;
      if (data.type === 'fallback') return fallback();
      if (data.type === 'ping') return port.postMessage('pong');
      if (data.type === 'offline') return interrupted();
      if (data.type === 'response') {
        close();
        const response = new Response(data.body, {
          status: data.status,
          headers: data.headers,
        });
        if (stream) stream.error(response);
        else resolve(response);
        return;
      }
      if (
        data.type !== 'ready' &&
        data.type !== 'change' &&
        data.type !== 'recheck'
      )
        return;
      if (!stream) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller;
          },
          cancel: close,
        });
        resolve(
          new Response(body, {
            headers: { 'content-type': 'text/event-stream' },
          })
        );
      }
      // A grant can come and go between the server's 20s access checks.
      // If neither ready nor revoked arrives, retry just this listener from
      // its applied cursor. Worker pings must not extend the grant deadline.
      if (data.type === 'recheck') {
        waitingForGrant ??= setTimeout(interrupted, 20_000);
      } else if (data.type === 'ready') {
        clearTimeout(waitingForGrant);
        waitingForGrant = undefined;
      }
      const id = data.type === 'recheck' ? '' : data.version;
      const frame = JSON.stringify({ integrationId: channel, version: id });
      stream!.enqueue(
        new TextEncoder().encode(
          `event: ${data.type}\nid: ${id}\ndata: ${frame}\n\n`
        )
      );
    };
    port.postMessage(request);
  });
}
