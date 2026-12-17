import { createParser } from 'eventsource-parser';
import {
  workerName,
  type InboxRequest,
  type InboxResponse,
} from './inbox.protocol';

type Listener = { channel: string; seen: number; remove: () => void };
type Pending = { controller: AbortController; ports: Set<MessagePort> };
const listeners = new Map<MessagePort, Listener>();
const reads = new Map<string, Pending>();
const versions = new Map<string, string>();
let connection: AbortController | undefined;
let synced = false;
let lastChunk = 0;
let scheduled: ReturnType<typeof setTimeout> | undefined;

function send(port: MessagePort, message: InboxResponse) {
  port.postMessage(message);
}
function options(request: InboxRequest, signal: AbortSignal) {
  const { auth, org, impersonate, operation } = request;
  return {
    signal,
    cache: 'no-store',
    redirect: 'error',
    headers: {
      auth,
      showorg: org,
      ...(impersonate && { impersonate }),
      Accept: operation === 'events' ? 'text/event-stream' : 'application/json',
    },
  } satisfies RequestInit;
}
async function result(response: Response): Promise<InboxResponse> {
  const headers: [string, string][] = [];
  response.headers.forEach((value, key) => headers.push([key, value]));
  return {
    type: 'response',
    status: response.status,
    headers,
    body: await response.arrayBuffer(),
  };
}

// Share only concurrent, identical reads within this worker's identity.
// Never keep a result after completion, and abort only when the last reader leaves.
function changes(
  port: MessagePort,
  request: Extract<InboxRequest, { operation: 'changes' }>
) {
  const key = request.query;
  let pending = reads.get(key);
  if (!pending) {
    const controller = new AbortController();
    const ports = new Set<MessagePort>();
    pending = { controller, ports };
    reads.set(key, pending);
    void fetch(
      request.base + '/conversations/changes?' + key,
      options(request, controller.signal)
    )
      .then(result)
      .catch((): InboxResponse => ({ type: 'offline' }))
      .then((reply) => {
        if (reads.get(key)?.controller !== controller) return;
        reads.delete(key);
        for (const reader of ports) send(reader, reply);
      });
  }
  const { controller, ports } = pending;
  ports.add(port);
  return () => {
    ports.delete(port);
    if (!ports.size && reads.get(key)?.controller === controller) {
      reads.delete(key);
      controller.abort();
    }
  };
}

function broadcastFailure(error: InboxResponse) {
  for (const port of listeners.keys()) send(port, error);
  connection?.abort();
  listeners.clear();
  versions.clear();
  connection = undefined;
}

async function stream(request: InboxRequest, signal: AbortSignal) {
  try {
    const response = await fetch(
      request.base + '/events',
      options(request, signal)
    );
    if (signal.aborted) return;
    if (!response.ok) {
      const error = await result(response);
      if (!signal.aborted) broadcastFailure(error);
      return;
    }
    if (
      !response.body ||
      !response.headers.get('content-type')?.startsWith('text/event-stream')
    ) {
      await response.body?.cancel();
      if (!signal.aborted) broadcastFailure({ type: 'fallback' });
      return;
    }
    const parser = createParser({
      onEvent({ event, data, id }) {
        if (signal.aborted) return;
        if (event === 'synced') {
          synced = true;
          for (const [port, listener] of listeners) {
            if (versions.has(listener.channel)) continue;
            listener.remove();
            send(port, { type: 'response', status: 403 });
          }
          return;
        }
        const { integrationId, version } = JSON.parse(data);
        if (!integrationId) return;
        if (event === 'revoked') {
          versions.delete(integrationId);
          for (const [port, listener] of listeners) {
            if (listener.channel !== integrationId) continue;
            listener.remove();
            send(port, { type: 'response', status: 403 });
          }
          return;
        }
        if (
          (event !== 'ready' && event !== 'change') ||
          !id ||
          id !== version ||
          !/^\d{1,19}$/.test(id)
        )
          return;
        if (BigInt(id) > BigInt(versions.get(integrationId) ?? '-1'))
          versions.set(integrationId, id);
        for (const [port, listener] of listeners) {
          if (listener.channel === integrationId)
            send(port, { type: event, version: id });
        }
      },
    });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (!signal.aborted) {
        const chunk = await reader.read();
        if (signal.aborted || chunk.done) break;
        lastChunk = Date.now();
        parser.feed(decoder.decode(chunk.value, { stream: true }));
      }
    } finally {
      await reader.cancel();
    }
  } catch {
    // The tab owns retry/backoff and its last applied watermark.
  }
  if (!signal.aborted) broadcastFailure({ type: 'offline' });
}

// Channel selection is local. Coalesce unmount/remount during a switch.
function schedule(request: InboxRequest) {
  if (scheduled) return;
  scheduled = setTimeout(() => {
    scheduled = undefined;
    if (!listeners.size) {
      connection?.abort();
      connection = undefined;
      versions.clear();
      return;
    }
    if (connection) return;
    synced = false;
    lastChunk = Date.now();
    connection = new AbortController();
    void stream(request, connection.signal);
  }, 30);
}

// The port can still be alive while a proxy silently drops the SSE stream.
setInterval(() => {
  if (connection && Date.now() - lastChunk > 65000)
    broadcastFailure({ type: 'offline' });
  for (const [port, listener] of listeners) {
    if (Date.now() - listener.seen > 180000) {
      listener.remove();
      port.close();
    } else send(port, { type: 'ping' });
  }
}, 20000);

const worker = self as unknown as {
  name: string;
  onconnect: (event: MessageEvent) => void;
};
worker.onconnect = ({ ports: [port] }) => {
  let closed = false;
  let detach: (() => void) | undefined;
  port.onmessage = async ({ data: request }: { data: InboxRequest }) => {
    port.onmessage = ({ data }) => {
      if (data === 'pong') {
        const listener = listeners.get(port);
        if (listener) listener.seen = Date.now();
        return;
      }
      closed = true;
      detach?.();
      port.close();
    };
    const name = await workerName(request).catch(() => undefined);
    if (!name || name !== worker.name) return send(port, { type: 'fallback' });
    if (closed) return;
    send(port, { type: 'started' });
    if (request.operation === 'changes') {
      detach = changes(port, request);
      return;
    }
    const { channel } = request;
    detach = () => {
      if (listeners.delete(port)) schedule(request);
    };
    listeners.set(port, { channel, seen: Date.now(), remove: detach });
    const version = versions.get(channel);
    if (version) send(port, { type: 'ready', version });
    // A grant may have changed since the handshake. Ask this tab to
    // reauthorize its cursor now while the shared stream waits for ready.
    else if (connection && synced) send(port, { type: 'recheck' });
    schedule(request);
  };
};
