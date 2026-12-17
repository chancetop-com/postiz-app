import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  workerName,
  type InboxRequest,
  type InboxResponse,
} from '@gitroom/frontend/components/direct-messages/inbox.protocol';

const context: InboxRequest = {
  base: 'http://localhost/direct-messages',
  org: 'workspace',
  member: 'merchant',
  auth: 'synthetic-session',
  impersonate: '',
  operation: 'events',
  channel: 'a',
};
const network = vi.fn<typeof fetch>();
let connect: (event: { ports: unknown[] }) => void;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  network.mockReset();
  const worker = {
    name: await workerName(context),
    onconnect: undefined as unknown as typeof connect,
  };
  vi.stubGlobal('self', worker);
  vi.stubGlobal('fetch', network);
  await import('@gitroom/frontend/components/direct-messages/inbox.worker');
  connect = worker.onconnect;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function tab(options: Partial<InboxRequest> = {}) {
  const messages: InboxResponse[] = [];
  const port = {
    onmessage: async (_event: { data: unknown }) => {},
    postMessage(message: InboxResponse) {
      messages.push(message);
    },
    close: vi.fn(),
  };
  connect({ ports: [port] });
  await port.onmessage({ data: { ...context, ...options } });
  return { messages, close: () => port.onmessage({ data: 'cancel' }) };
}
function feed() {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  network.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start(controller) {
          stream = controller;
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } }
    )
  );
  return async (integrationId: string, event: string, version: string) => {
    const bytes = new TextEncoder().encode(
      'event: ' +
        event +
        '\nid: ' +
        version +
        '\ndata: ' +
        JSON.stringify({ integrationId, version }) +
        '\n\n'
    );
    stream.enqueue(bytes.slice(0, 9));
    stream.enqueue(bytes.slice(9));
    await vi.advanceTimersByTimeAsync(0);
  };
}

it('shares one stream across more than 64 distinct channels', async () => {
  const send = feed();
  const ids = Array.from({ length: 65 }, (_, i) => 'channel-' + i);
  const tabs = await Promise.all(ids.map((channel) => tab({ channel })));
  await vi.advanceTimersByTimeAsync(50);
  expect(network).toHaveBeenCalledTimes(1);
  expect(network.mock.calls[0][0]).toBe(context.base + '/events');
  await send(ids[64], 'ready', '1');
  expect(tabs[64].messages).toEqual([
    { type: 'started' },
    { type: 'ready', version: '1' },
  ]);
  await Promise.all(tabs.map((listener) => listener.close()));
  await vi.advanceTimersByTimeAsync(50);
});

it('shares a stream, routes independent 64-bit versions and drops only the revoked channel', async () => {
  const send = feed();
  const a = await tab();
  const b = await tab({ channel: 'b' });
  await vi.advanceTimersByTimeAsync(50);
  expect(network).toHaveBeenCalledTimes(1);
  const [url, init] = network.mock.calls[0];
  expect(url).toBe(context.base + '/events');
  expect(String(url)).not.toContain(context.auth);
  await send('a', 'ready', '9007199254740993');
  await send('b', 'ready', '1');
  await send('a', 'change', '9007199254740994');
  expect(b.messages).toEqual([
    { type: 'started' },
    { type: 'ready', version: '1' },
  ]);
  const late = await tab();
  expect(late.messages.at(-1)).toEqual({
    type: 'ready',
    version: '9007199254740994',
  });
  await late.close();
  await vi.advanceTimersByTimeAsync(50);
  expect(network).toHaveBeenCalledTimes(1);
  await send('a', 'revoked', '0');
  expect(a.messages.at(-1)).toMatchObject({ type: 'response', status: 403 });
  await vi.advanceTimersByTimeAsync(50);
  expect(init?.signal?.aborted).toBe(false);
  expect(network).toHaveBeenCalledTimes(1);
  await send('b', 'change', '3');
  expect(b.messages.at(-1)).toEqual({ type: 'change', version: '3' });
  await b.close();
  await vi.advanceTimersByTimeAsync(50);
  expect(init?.signal?.aborted).toBe(true);
});

it('merges in-flight reads across tabs without retaining completed data or coupling cancellation', async () => {
  let finish!: (r: Response) => void;
  network.mockImplementation(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
  );
  const read = {
    operation: 'changes' as const,
    query: 'integrationId=a&sinceVersion=3&checkpoint=one',
  };
  const first = await tab(read);
  const second = await tab(read);
  expect(network).toHaveBeenCalledTimes(1);
  await first.close();
  expect(network.mock.calls[0][1]?.signal?.aborted).toBe(false);
  finish(Response.json({ version: '4' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(first.messages).toEqual([{ type: 'started' }]);
  expect(second.messages.at(-1)).toMatchObject({
    type: 'response',
    status: 200,
  });
  const third = await tab(read);
  await third.close();
  expect(network.mock.calls[1][1]?.signal?.aborted).toBe(true);
  for (const param of [
    'folder=inbox',
    'conversationId=item',
    'cursor=next',
    'tag=vip',
    'keyword=test',
  ]) {
    await tab({ ...read, query: read.query + '&' + param });
  }
  expect(network).toHaveBeenCalledTimes(7);
});

it('rejects other identities even if they connect to an existing worker by name', async () => {
  const name = await workerName(context);
  expect(name).not.toContain(context.auth);
  for (const key of ['member', 'org', 'auth', 'impersonate', 'base'] as const) {
    const other = { ...context, [key]: 'different' };
    expect(await workerName(other)).not.toBe(name);
    expect((await tab(other)).messages).toEqual([{ type: 'fallback' }]);
  }
  await vi.advanceTimersByTimeAsync(100);
  expect(network).not.toHaveBeenCalled();
});

it('switches locally and primes a new listener with its latest workspace version', async () => {
  const send = feed();
  const first = await tab();
  await vi.advanceTimersByTimeAsync(50);
  await send('a', 'ready', '1');
  await send('b', 'ready', '12');
  await send('', 'synced', '');
  await send('b', 'change', '13');
  expect(first.messages.at(-1)).toEqual({ type: 'ready', version: '1' });
  await first.close();
  const second = await tab({ channel: 'b' });
  await vi.advanceTimersByTimeAsync(50);
  await send('a', 'change', '100');
  expect(second.messages.at(-1)).toEqual({ type: 'ready', version: '13' });
  await send('b', 'change', '14');
  expect(second.messages.at(-1)).toEqual({ type: 'change', version: '14' });
  expect(network).toHaveBeenCalledTimes(1);
  expect(network.mock.calls[0][1]?.signal?.aborted).toBe(false);
  await second.close();
  await vi.advanceTimersByTimeAsync(50);
  expect(network.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

it('rechecks a late subscriber and delivers a new grant on the same connection', async () => {
  const send = feed();
  const a = await tab();
  await vi.advanceTimersByTimeAsync(50);
  await send('a', 'ready', '1');
  await send('', 'synced', '');
  const late = await tab({ channel: 'b' });
  await send('a', 'change', '2');
  await vi.advanceTimersByTimeAsync(21000);
  expect(a.messages).toContainEqual({ type: 'change', version: '2' });
  expect(late.messages).toContainEqual({ type: 'recheck' });
  expect(late.messages).not.toContainEqual({ type: 'response', status: 403 });
  await send('b', 'ready', '3');
  expect(late.messages.at(-1)).toEqual({ type: 'ready', version: '3' });
  expect(network).toHaveBeenCalledTimes(1);
});

it('denies only the channel missing from the workspace handshake', async () => {
  const send = feed();
  const a = await tab();
  const b = await tab({ channel: 'b' });
  await vi.advanceTimersByTimeAsync(50);
  await send('a', 'ready', '1');
  await send('', 'synced', '');
  expect(b.messages.at(-1)).toMatchObject({ type: 'response', status: 403 });
  await send('a', 'change', '2');
  expect(a.messages.at(-1)).toEqual({ type: 'change', version: '2' });
  await a.close();
  await vi.advanceTimersByTimeAsync(50);
});

it('stops the group on denied access without trying a second transport', async () => {
  network.mockResolvedValueOnce(new Response(null, { status: 401 }));
  const listener = await tab();
  await vi.advanceTimersByTimeAsync(50);
  expect(listener.messages.at(-1)).toMatchObject({
    type: 'response',
    status: 401,
  });
  await vi.advanceTimersByTimeAsync(90000);
  expect(network).toHaveBeenCalledTimes(1);
});

it('ends a stalled connection so that subscribers can recover from their own cursors', async () => {
  const send = feed();
  const a = await tab();
  await vi.advanceTimersByTimeAsync(50);
  await send('a', 'ready', '0');
  await vi.advanceTimersByTimeAsync(80000);
  expect(a.messages.at(-1)).toEqual({ type: 'offline' });
  expect(network.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

it.each([true, false])(
  'bounds the late authorization wait independently of worker pings (ready %s)',
  async (granted) => {
    const { sharedFetch } = await import(
      '@gitroom/frontend/components/direct-messages/inbox.shared'
    );
    vi.stubGlobal('location', { href: 'http://localhost/' });
    const controller = new AbortController();
    const port = {
      onmessage: undefined as
        | undefined
        | ((event: { data: InboxResponse }) => void),
      postMessage(data: unknown) {
        if (typeof data === 'object')
          this.onmessage?.({ data: { type: 'recheck' } });
      },
      close: vi.fn(),
    };
    vi.stubGlobal(
      'SharedWorker',
      class {
        port = port;
      }
    );
    const response = await sharedFetch(
      context.base + '/events',
      { signal: controller.signal, headers: { auth: context.auth } },
      context.member,
      context.org,
      'b'
    );
    const reader = response
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    expect((await reader.read()).value).toContain('event: recheck');
    await vi.advanceTimersByTimeAsync(19000);
    port.onmessage?.({ data: { type: 'ping' } });
    if (!granted) {
      await vi.advanceTimersByTimeAsync(1000);
      expect((await reader.read()).done).toBe(true);
      expect(port.close).toHaveBeenCalledOnce();
      expect(network).not.toHaveBeenCalled();
      return;
    }
    port.onmessage?.({ data: { type: 'ready', version: '12' } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(port.close).not.toHaveBeenCalled();
    const frame = (await reader.read()).value;
    expect(frame).toContain('event: ready');
    expect(frame).toContain('"integrationId":"b","version":"12"');
    controller.abort();
    expect(port.close).toHaveBeenCalledOnce();
    expect(network).not.toHaveBeenCalled();
  }
);

it('falls back to the original fetch when the worker cannot start or the login is cookie-only', async () => {
  const { sharedFetch } = await import(
    '@gitroom/frontend/components/direct-messages/inbox.shared'
  );
  vi.stubGlobal('location', { href: 'http://localhost/' });
  const worker = vi.fn(
    class {
      constructor() {
        throw Error('blocked');
      }
    }
  );
  vi.stubGlobal('SharedWorker', worker);
  const url = context.base + '/events';
  const init = { signal: new AbortController().signal };
  network.mockImplementation(async () => new Response('ok'));
  await sharedFetch(url, init, context.member, context.org, 'a');
  expect(worker).not.toHaveBeenCalled();
  const options = { ...init, headers: { auth: context.auth } };
  expect(
    (await sharedFetch(url, options, context.member, context.org, 'a')).ok
  ).toBe(true);
  expect(worker).toHaveBeenCalledTimes(1);
  expect(network).toHaveBeenLastCalledWith(url, options);
});
