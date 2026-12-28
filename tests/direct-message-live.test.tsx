// @vitest-environment jsdom
import { SyncNotice } from '@gitroom/frontend/components/direct-messages/sync.notice';
import { watchInbox } from '@gitroom/frontend/components/direct-messages/inbox.stream';
import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { clearSessionAuth } from '@gitroom/frontend/components/layout/layout.context';
import { Conversations } from '@gitroom/frontend/components/direct-messages/conversations';
import {
  VariableContextComponent,
  useVariables,
} from '@gitroom/react/helpers/variable.context';
import { SWRConfig } from 'swr';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function inbox() {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <Conversations integrationId="shop" />
    </SWRConfig>
  );
}

function feed() {
  let stream!: ReadableStreamDefaultController;
  const response = new Response(
    new ReadableStream({
      start(controller) {
        stream = controller;
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } }
  );
  const send = (version: string, event = 'change', integrationId = 'shop') => {
    const bytes = new TextEncoder().encode(
      'id: ' +
        version +
        '\nevent: ' +
        event +
        '\ndata: ' +
        JSON.stringify({ version, integrationId }) +
        '\n\n'
    );
    stream.enqueue(bytes.slice(0, 8));
    stream.enqueue(bytes.slice(8));
  };
  return { response, send, end: () => stream.close() };
}
const row = (id: string, version: string, preview: string, day: number) => ({
  id,
  version,
  preview,
  correspondentId: id,
  unreadCount: 0,
  lastActivityAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
});
const response = (
  version: string,
  conversations: unknown[],
  cursor: string | null = null
) =>
  Response.json({
    conversations,
    version,
    cursor,
    checkpoint: 'scope-' + version,
    removedIds: [],
    sync: [],
  });

it('clears an installed list on a revoked restore before the first ready', async () => {
  const first = feed();
  const invalidate = vi.fn();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  const subscription = watchInbox(fetch, vi.fn(), 'shop', vi.fn(), invalidate);
  try {
    subscription.install({ version: '1' });
    window.dispatchEvent(
      new PageTransitionEvent('pagehide', { persisted: true })
    );
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true })
    );
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith(true));
    window.dispatchEvent(new Event('online'));
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    subscription.close();
  }
});

it.each([200, 403, 404])(
  'rechecks a late channel from the applied cursor (HTTP %s)',
  async (status) => {
    const stream = feed();
    const invalidate = vi.fn();
    const apply = vi.fn();
    const last = { version: '2', cursor: null };
    const collect = vi.fn().mockImplementation(async () => {
      if (status !== 200) throw new Response(null, { status });
      return { pages: [last], last };
    });
    const subscription = watchInbox(
      vi.fn().mockResolvedValue(stream.response),
      collect,
      'shop',
      apply,
      invalidate
    );
    try {
      stream.send('', 'recheck');
      subscription.install({ version: '1' });
      await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
      expect(collect.mock.calls[0][0].applied.version).toBe('1');
      if (status === 200) {
        expect(invalidate).not.toHaveBeenCalled();
        expect(apply).toHaveBeenCalledWith([last]);
        stream.send('3', 'ready');
        collect.mockResolvedValueOnce({
          pages: [{ ...last, version: '3' }],
          last: { ...last, version: '3' },
        });
        await waitFor(() => expect(collect).toHaveBeenCalledTimes(2));
        expect(collect.mock.calls[1][0].applied.version).toBe('2');
      } else {
        expect(invalidate).toHaveBeenCalledWith(true);
        expect(apply).not.toHaveBeenCalled();
      }
    } finally {
      subscription.close();
    }
  }
);

it('aborts an in-flight catch-up and ignores its late response on pagehide', async () => {
  const stream = feed();
  const restored = feed();
  let finish!: () => void;
  let readSignal!: AbortSignal;
  const apply = vi.fn();
  const subscription = watchInbox(
    vi
      .fn()
      .mockResolvedValueOnce(stream.response)
      .mockResolvedValueOnce(restored.response),
    ({ signal, applied }) =>
      new Promise((resolve) => {
        if (finish) {
          const last = { version: '3', cursor: null };
          expect(applied.version).toBe('1');
          resolve({ pages: [last], last });
          return;
        }
        readSignal = signal;
        const last = { version: '2', cursor: null };
        finish = () => resolve({ pages: [last], last });
      }),
    'shop',
    apply,
    vi.fn()
  );
  try {
    subscription.install({ version: '1' });
    stream.send('2', 'ready');
    await waitFor(() => expect(finish).toBeDefined());
    window.dispatchEvent(
      new PageTransitionEvent('pagehide', { persisted: true })
    );
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect.soft(readSignal.aborted).toBe(true);
    expect.soft(apply).not.toHaveBeenCalled();
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true })
    );
    restored.send('3', 'ready');
    await waitFor(() =>
      expect(apply).toHaveBeenCalledWith([{ version: '3', cursor: null }])
    );
    expect(apply).toHaveBeenCalledOnce();
  } finally {
    subscription.close();
  }
});

it('discards the old list request and retries it when a cached page returns', async () => {
  let release!: (res: Response) => void;
  let pending!: AbortSignal;
  const first = new Promise<Response>((resolve) => {
    release = resolve;
  });
  let lists = 0;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/direct-messages/events') return feed().response;
    if (!lists++) {
      pending = init.signal!;
      return first;
    }
    return response('2', [row('customer', '2', 'Restored', 1)]);
  });
  inbox();
  await waitFor(() => expect(pending).toBeDefined());
  window.dispatchEvent(
    new PageTransitionEvent('pagehide', { persisted: true })
  );
  expect(pending.aborted).toBe(true);
  await act(async () =>
    release(response('1', [row('customer', '1', 'Stale', 1)]))
  );
  expect(screen.queryByText('Stale')).toBeNull();
  expect(lists).toBe(1);
  window.dispatchEvent(
    new PageTransitionEvent('pageshow', { persisted: true })
  );
  expect(await screen.findByText('Restored')).toBeTruthy();
  expect(lists).toBe(2);
});

it('buffers the ready watermark behind a delayed baseline, coalesces repeated events and drains again after a mid-page signal', async () => {
  const stream = feed();
  const start = '9007199254740992',
    next = '9007199254740993',
    end = '9007199254740994';
  const calls: string[] = [];
  let install!: (value: Response) => void;
  const baseline = new Promise<Response>((resolve) => {
    install = resolve;
  });
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/direct-messages/events') {
      expect(new Headers(init.headers).get('Accept')).toBe('text/event-stream');
      stream.send('99999999999999999', 'ready', 'another');
      stream.send(next, 'ready');
      stream.send(next);
      return stream.response;
    }
    if (!path.includes('/changes?')) return baseline;
    const params = new URL(path, 'https://example.test').searchParams;
    const since = params.get('sinceVersion');
    calls.push(since + ':' + params.get('cursor'));
    if (since === next) return response(end, [row('Ada', end, 'Newest', 5)]);
    if (params.has('cursor'))
      return response(next, [row('Ben', next, 'New', 4)]);
    stream.send(end);
    stream.send(end);
    return response(next, [row('Ada', next, 'Changed', 3)], 'continue');
  });
  inbox();
  await act(async () => {
    install(
      response(start, [
        row('Ada', start, 'Old', 1),
        row('Ben', start, 'Original', 2),
      ])
    );
  });
  expect(await screen.findByText('Newest')).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(screen.getAllByRole('listitem')[0].textContent).toContain('Ada');
  expect(screen.getByText('New')).toBeTruthy();
  expect(calls).toEqual([start + ':null', start + ':continue', next + ':null']);
});
it('recovers a lost notification on visibility return, reconnects with the last applied ID, then stops on lost authorization', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
  const streams = [feed(), feed()];
  const attempts: RequestInit[] = [];
  let changes = 0;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/direct-messages/events') {
      attempts.push(init);
      const stream = streams[attempts.length - 1];
      if (!stream) return new Response(null, { status: 403 });
      stream.send(String(attempts.length), 'ready');
      return stream.response;
    }
    if (path.includes('/changes?')) {
      changes++;
      return response('2', [row('Sam', '2', 'After loss', 2)]);
    }
    return response('1', [row('Sam', '1', 'Before loss', 1)]);
  });
  inbox();
  await screen.findByText('Before loss');
  const show = async (visible: boolean) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(
      visible ? 'visible' : 'hidden'
    );
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
  };
  await show(false);
  expect(attempts[0].signal!.aborted).toBe(false);
  await show(true);
  expect(await screen.findByText('After loss')).toBeTruthy();
  expect(changes).toBe(1);
  await act(async () => {
    streams[0].end();
  });
  await show(true);
  await waitFor(() => expect(attempts).toHaveLength(2), { timeout: 300 });
  expect(new Headers(attempts[1].headers).get('Last-Event-ID')).toBe('2');
  await act(async () => {
    streams[1].end();
  });
  await show(true);
  await waitFor(() => expect(screen.queryByText('After loss')).toBeNull(), {
    timeout: 300,
  });
  await show(true);
  expect(attempts).toHaveLength(3);
});
it('replaces the entire view on a reset and discards pending requests at sign-out', async () => {
  const streams = [feed(), feed()];
  const opened: AbortSignal[] = [];
  let lists = 0;
  let pending: AbortSignal | undefined;
  let deliver!: (response: Response) => void;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/direct-messages/events') {
      const stream = streams[opened.length];
      opened.push(init.signal!);
      stream.send(opened.length === 1 ? '1' : '3', 'ready');
      return stream.response;
    }
    if (path.includes('/changes?')) return Response.json({ reset: true });
    if (path.includes('cursor=')) {
      pending = init.signal!;
      return new Promise<Response>((resolve) => {
        deliver = resolve;
      });
    }
    lists++;
    return lists === 1
      ? response('1', [row('Old', '1', 'Deleted', 1)])
      : response('3', [row('Safe', '3', 'Current', 3)], 'more');
  });
  inbox();
  await screen.findByText('Deleted');
  streams[0].send('2');
  expect(await screen.findByText('Current')).toBeTruthy();
  expect(screen.queryByText('Deleted')).toBeNull();
  expect(opened[0].aborted).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /load more/i }));
  await waitFor(() => expect(pending).toBeDefined());
  await act(async () => {
    clearSessionAuth();
  });
  expect(pending!.aborted).toBe(true);
  expect(opened[1].aborted).toBe(true);
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  expect(opened).toHaveLength(2);
  await act(async () => {
    deliver(response('4', [row('Private', '4', 'Late', 4)]));
  });
  expect(screen.queryByRole('listitem')).toBeNull();
});
it('anchors the first visible conversation through a deep reorder and removes rows when a filter stops matching', async () => {
  const stream = feed();
  const initial = [
    row('A', '1', 'Top', 4),
    row('B', '1', 'Reading', 3),
    row('C', '1', 'Leaving', 2),
  ];
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/direct-messages/events') {
      stream.send('1', 'ready');
      return stream.response;
    }
    if (path.includes('/changes?'))
      return Response.json({
        conversations: [row('D', '2', 'Deep updated', 5)],
        removedIds: ['C'],
        version: '2',
      });
    if (path.includes('cursor=more'))
      return response('1', [row('D', '1', 'Deep', 1)]);
    return response('1', initial, 'more');
  });
  inbox();
  fireEvent.click(await screen.findByRole('button', { name: /load more/i }));
  await screen.findByText('Deep');
  const list = screen.getByRole('list');
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      const index = screen
        .getAllByRole('listitem')
        .indexOf(this as HTMLElement);
      const top = index < 0 ? 0 : index * 100 - list.scrollTop;
      return { top, bottom: top + 100 } as DOMRect;
    }
  );
  list.scrollTop = 125;
  fireEvent.scroll(list);
  stream.send('2');
  await screen.findByText('Deep updated');
  expect(list.scrollTop).toBe(225);
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.queryByText('Deep')).toBeNull();
  expect(screen.queryByText('Leaving')).toBeNull();
});
it('refreshes earlier messages in place, counts incoming messages away from the bottom and follows after a click', async () => {
  const stream = feed();
  const message = (id: string, text: string, version: string) => ({
    id,
    text,
    version,
    direction: 'inbound',
    occurredAt: new Date(Date.UTC(2026, 1, Number(id))).toISOString(),
  });
  const first = row('thread', '1', 'Recent', 2);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(
    function (this: Element) {
      return 500 + this.querySelectorAll('time').length * 100;
    }
  );
  let watermark = '1';
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/direct-messages/events') {
      stream.send('1', 'ready');
      return stream.response;
    }
    if (path.includes('/messages?'))
      return Response.json({
        conversation: first,
        messages: [message('1', 'Earlier', '1'), message('2', 'Latest', '1')],
        version: '1',
      });
    if (path.includes('/changes?') && path.includes('conversationId=thread'))
      return Response.json({
        version: watermark,
        messages:
          watermark === '2'
            ? [
                {
                  ...message('1', 'Earlier edited', '2'),
                  reactions: [{ actor: 'correspondent', emoji: '💚' }],
                },
                message('3', 'Arrival', '2'),
                message('4', 'Arrival again', '2'),
              ]
            : [message('5', 'Following', '3')],
      });
    return response(watermark, [first]);
  });
  inbox();
  fireEvent.click(await screen.findByText('Recent'));
  await screen.findByText('Earlier');
  const log = screen.getByRole('log');
  expect(log.scrollTop).toBe(400);
  log.scrollTop = 90;
  fireEvent.scroll(log);
  watermark = '2';
  stream.send('2');
  const earlier = await screen.findByText('Earlier edited');
  expect(earlier.parentElement?.textContent).toContain('💚');
  expect(screen.queryByText('Earlier')).toBeNull();
  expect(log.scrollTop).toBe(90);
  fireEvent.click(screen.getByRole('button', { name: /2 new messages/i }));
  expect(log.scrollTop).toBe(600);
  watermark = '3';
  stream.send('3');
  await screen.findByText('Following');
  expect(log.scrollTop).toBe(700);
  expect(screen.queryByRole('button', { name: /new messages/i })).toBeNull();
});
it('loads under development StrictMode and keeps only one stream active', async () => {
  const { StrictMode } = await import('react');
  const opened: AbortSignal[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/direct-messages/events') {
      opened.push(init.signal!);
      const stream = feed();
      stream.send('1', 'ready', 'strict');
      return stream.response;
    }
    return response('1', [row('First', '1', 'Latest item', 1)]);
  });
  const { unmount } = render(
    <StrictMode>
      <Conversations integrationId="strict" />
    </StrictMode>
  );
  expect(await screen.findByText('Latest item')).toBeTruthy();
  expect(opened.filter((signal) => !signal.aborted)).toHaveLength(1);
  unmount();
  expect(opened.every((signal) => signal.aborted)).toBe(true);
});
it('draws fresh full jitter at each exponential retry up to 30s and returns to 1s after catch-up without polling', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const random = vi.spyOn(Math, 'random');
  const draws = [0.125, 0.875, 0.25, 0.75, 0.0625, 0.9, 0.01];
  const stream = feed();
  let attempts = 0;
  let changes = 0;
  try {
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/direct-messages/events') {
        attempts++;
        random.mockReturnValue(draws[attempts - 1] ?? 0.625);
        if (attempts === 8) {
          stream.send('2', 'ready');
          return stream.response;
        }
        return new Response(null, { status: 503 });
      }
      if (path.includes('/changes?')) {
        changes++;
        return response('2', [row('Customer', '2', 'Caught up', 2)]);
      }
      return response('1', [row('Customer', '1', 'Earlier', 1)]);
    });
    inbox();
    await advance(0);
    for (const delay of [125, 1750, 1000, 6000, 1000, 27000, 300]) {
      const previous = attempts;
      await advance(delay - 1);
      expect(attempts).toBe(previous);
      await advance(1);
      expect(attempts).toBe(previous + 1);
    }
    await advance(60000);
    expect(screen.getByText('Caught up')).toBeTruthy();
    expect(changes).toBe(1);
    await act(async () => stream.end());
    await advance(624);
    expect(attempts).toBe(8);
    await advance(1);
    expect(attempts).toBe(9);
  } finally {
    vi.useRealTimers();
  }
});
it('applies a slow drawer page before recovering a newer signal without starving earlier details', async () => {
  const stream = feed();
  const first = row('open', '1', 'See history', 1);
  const message = (id: string, text: string) => ({
    id,
    text,
    version: id,
    direction: 'inbound',
    occurredAt: new Date(Date.UTC(2026, 0, Number(id))).toISOString(),
  });
  let finish!: (response: Response) => void;
  let initial: AbortSignal | undefined;
  const deferred = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let version = '1';
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/direct-messages/events') {
      stream.send('1', 'ready');
      return stream.response;
    }
    if (path.includes('/messages?'))
      return Response.json({
        conversation: first,
        messages: [message('1', 'Original')],
        version: '1',
      });
    if (path.includes('/changes?') && path.includes('conversationId=open')) {
      if (path.includes('sinceVersion=1')) {
        initial ??= init.signal!;
        return deferred;
      }
      return Response.json({ version: '3', messages: [message('3', 'Third')] });
    }
    return response(version, [
      { ...first, version, preview: 'See history ' + version },
    ]);
  });
  inbox();
  fireEvent.click(await screen.findByText('See history 1'));
  await screen.findByText('Original');
  stream.send((version = '2'));
  await waitFor(() => expect(initial).toBeDefined());
  stream.send((version = '3'));
  await screen.findByText('See history 3');
  expect(initial!.aborted).toBe(false);
  finish(Response.json({ version: '2', messages: [message('2', 'Second')] }));
  await screen.findByText('Third');
  expect(screen.getByText('Second')).toBeTruthy();
});

it.each(['2', '4'])(
  'keeps the newest eligibility when an HTTP reply at policy version %s follows SSE acceptance at 3',
  async (policyVersion) => {
    const stream = feed();
    const serverTime = '2026-11-01T12:00:00Z';
    const deadline = '2026-11-01T13:00:00Z';
    const conversation = {
      ...row('open', '1', 'Question', 1),
      platform: 'facebook',
    };
    const item = {
      id: 'answer',
      origin: 'manual',
      direction: 'outbound',
      occurredAt: serverTime,
      text: 'Answer',
    };
    const allowed = {
      serverTime,
      capabilities: { send: true, typing: false },
      eligibility: { allowed: true, reason: null, deadline },
    };
    const accepted = {
      ...item,
      sendState: 'accepted',
      version: '3',
      acceptedAt: serverTime,
    };
    let finish!: (value: Response) => void;
    const sent = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    let version = '1';
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (path === '/direct-messages/events') return stream.response;
      if (path.includes('/messages?')) {
        if (init.method === 'POST') return sent;
        return Response.json({
          ...allowed,
          version: '1',
          policyVersion: '1',
          conversation,
          messages: [],
        });
      }
      if (init.method === 'POST') return Response.json({ queued: false });
      if (path.includes('/changes?') && path.includes('conversationId=open'))
        return Response.json({
          ...allowed,
          version: '3',
          policyVersion: '3',
          messages: [accepted],
        });
      return response(version, [{ ...conversation, version }]);
    });
    function Enabled() {
      return (
        <VariableContextComponent
          {...useVariables()}
          directMessages
          directMessagesAutomations
        >
          <Conversations integrationId="shop" />
        </VariableContextComponent>
      );
    }
    render(<Enabled />);
    fireEvent.click(await screen.findByText('Question'));
    const field = (await screen.findByRole('textbox', {
      name: 'Reply',
    })) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Answer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(field.disabled).toBe(true);
    stream.send((version = '3'));
    await screen.findByText('Unread');
    const stale = policyVersion === '2';
    await act(async () => {
      finish(
        Response.json({
          ...allowed,
          policyVersion,
          eligibility: {
            allowed: false,
            reason: 'confirmation_pending',
            deadline,
          },
          message: stale
            ? {
                ...item,
                version: '2',
                sendState: 'sending',
                failureReason: 'confirmation_pending',
              }
            : accepted,
        })
      );
    });
    expect(screen.getAllByText('Unread')).toHaveLength(1);
    expect(field.disabled).toBe(!stale);
  }
);

async function openTikTokReview(
  onReview?: () => Promise<Response | undefined>,
  onChanges?: () => Promise<void>
) {
  const conversation = {
    ...row('open', '1', 'Question', 1),
    platform: 'tiktok-business',
  };
  const serverTime = '2026-11-01T12:34:56.000Z';
  const allowed = {
    serverTime,
    quotaPhase: 'active',
    remainingQuota: 10,
    capabilities: { send: true, imageAllowed: true },
    eligibility: {
      allowed: true,
      reason: null,
      deadline: '2026-11-02T12:34:56.000Z',
    },
  };
  const requests: unknown[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/direct-messages/events') return feed().response;
    if (path.includes('/image-capability?'))
      return Response.json({ imageAllowed: true });
    if (path.includes('/own-posts?'))
      return Response.json({
        posts: [{ id: '42', title: 'Sale', selection: 'ticket-42' }],
      });
    const conversationPath = '/direct-messages/conversations/open';
    if (
      init.method === 'POST' &&
      path === conversationPath + '/messages/old/review?integrationId=shop'
    ) {
      requests.push(JSON.parse(String(init.body)));
      const result = await onReview?.();
      if (result) return result;
      return Response.json({
        ...allowed,
        message: {
          id: 'old',
          version: '2',
          sendState: 'accepted',
          direction: 'outbound',
          occurredAt: serverTime,
        },
      });
    }
    if (init.method === 'POST') {
      if (path.startsWith('/direct-messages/recovery?'))
        return Response.json({ queued: false });
      throw Error('Unexpected submission: ' + path);
    }
    if (path === conversationPath + '/messages?integrationId=shop')
      return Response.json({
        ...allowed,
        version: '1',
        conversation,
        messages: [],
        tiktokReview: {
          messageId: 'old',
          attempt: 2,
          attemptedAt: '2026-11-01T12:33:56.000Z',
          availableAt: serverTime,
          canCloseUnconfirmed: false,
          text: 'Earlier reply',
          echoes: [{ id: 'echo', occurredAt: '2026-11-01T12:33:57.000Z' }],
        },
      });
    if (path.includes('/changes?')) {
      await onChanges?.();
      return Response.json({ reset: true });
    }
    if (path !== '/direct-messages/conversations?integrationId=shop')
      throw Error('Unexpected request: ' + path);
    return requests.length
      ? response('2', [
          { ...conversation, version: '2', preview: 'After merge' },
        ])
      : response('1', [conversation]);
  });
  function Enabled() {
    return (
      <VariableContextComponent
        {...useVariables()}
        directMessages
        directMessagesAutomations
      >
        <Conversations integrationId="shop" />
      </VariableContextComponent>
    );
  }
  render(<Enabled />);
  fireEvent.click(await screen.findByText('Question'));
  const input = () =>
    screen.getByRole('textbox', { name: 'Reply' }) as HTMLTextAreaElement;
  const save = () =>
    screen.getByRole('button', { name: 'Save review' }) as HTMLButtonElement;
  fireEvent.click(
    await screen.findByLabelText(/I checked this conversation on TikTok/)
  );
  fireEvent.click(
    screen.getByLabelText(/I verified the matching sent message/)
  );
  const attachment = () =>
    screen.getByLabelText('Attachments', {
      selector: 'input',
    }) as HTMLInputElement;
  return { input, save, attachment, requests };
}

it('protects an unsent TikTok draft when linking a previous reply would reset the inbox', async () => {
  const { input, save, attachment, requests } = await openTikTokReview();
  fireEvent.change(input(), { target: { value: 'New answer' } });
  expect(
    (screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled
  ).toBe(false);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await act(async () => fireEvent.click(save()));
    await advance(25);
    expect(input().value).toBe('New answer');
    expect(requests).toEqual([]);
    expect(save().disabled).toBe(true);
    expect(screen.getByText(/Send or clear your draft/)).toBeTruthy();
    fireEvent.change(input(), { target: { value: '' } });
    fireEvent.change(attachment(), {
      target: {
        files: [new File(['x'], 'selected.png', { type: 'image/png' })],
      },
    });
    expect(save().disabled).toBe(true);
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove selected.png' })
    );
    expect(save().disabled).toBe(false);
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'My posts' }))
    );
    fireEvent.click(screen.getByRole('radio', { name: /Sale/ }));
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(screen.queryByText(/Send or clear your draft/)).toBeNull();
    expect(requests).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it('recovers from a failed review and locks editing from submission through the inbox reset', async () => {
  let confirm!: () => void;
  let reset!: () => void;
  const review = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          confirm = resolve;
        })
    );
  const { input, save, attachment, requests } = await openTikTokReview(
    review,
    () =>
      new Promise<void>((resolve) => {
        reset = resolve;
      })
  );
  await act(async () => fireEvent.click(save()));
  expect(input().disabled).toBe(false);
  expect(save().disabled).toBe(false);
  await act(async () => fireEvent.click(save()));
  expect(input().disabled).toBe(true);
  expect(attachment().disabled).toBe(true);
  await act(async () => confirm());
  await waitFor(() => expect(reset).toBeDefined());
  expect(input().disabled).toBe(true);
  await act(async () => reset());
  const expected = { checkedTikTok: true, expectedAttempt: 2, echoId: 'echo' };
  expect(requests).toEqual([expected, expected]);
  expect(await screen.findByText('After merge')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps editing locked after a lost review response until the delayed reset arrives without a live event', async () => {
  let reset!: () => void;
  const { input, save, attachment, requests } = await openTikTokReview(
    async () => {
      throw new TypeError('Connection lost after commit');
    },
    () =>
      new Promise<void>((resolve) => {
        reset = resolve;
      })
  );
  await act(async () => fireEvent.click(save()));
  expect(input().disabled).toBe(true);
  expect(attachment().disabled).toBe(true);
  expect(
    screen.getByText(/Close the conversation to refresh your inbox/)
  ).toBeTruthy();
  await waitFor(() => expect(reset).toBeDefined());
  expect(input().disabled).toBe(true);
  await act(async () => reset());
  expect(await screen.findByText('After merge')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(requests).toHaveLength(1);
});

it.each([
  ['truncated JSON', () => new Response('{')],
  ['server error', () => Response.json({}, { status: 503 })],
  [
    'missing confirmation',
    () =>
      Response.json({
        eligibility: { allowed: true },
        message: { id: 'old', version: '2', direction: 'outbound' },
      }),
  ],
] as const)(
  'refreshes the inbox on close after an uncertain review (%s) even if changes are unavailable',
  async (_, result) => {
    const { input, save, requests } = await openTikTokReview(
      async () => result(),
      () => new Promise<void>(() => {})
    );
    await act(async () => fireEvent.click(save()));
    expect(input().disabled).toBe(true);
    expect(
      screen.getByText(/Close the conversation to refresh your inbox/)
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('After merge')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requests).toHaveLength(1);
  }
);

it('shows the provider retry deadline without requiring a refresh', async () => {
  vi.useFakeTimers();
  try {
    function Enabled() {
      return (
        <VariableContextComponent
          {...useVariables()}
          directMessages
          directMessagesAutomations
        >
          <SyncNotice
            integrationId="shop"
            failed
            empty={false}
            progress={[
              {
                version: '1',
                status: 'failed',
                folder: 'inbox',
                error: 'throttled',
                retryAt: new Date(Date.now() + 2000).toISOString(),
              },
            ]}
          />
        </VariableContextComponent>
      );
    }
    render(<Enabled />);
    const button = screen.getByRole('button', {
      name: 'Retry',
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await advance(1000);
    expect(screen.getByText(/Retry in 1 s/)).toBeTruthy();
    await advance(1000);
    expect(button.disabled).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('renders import progress, preserves rows through failure, and offers only a failed-sync retry', async () => {
  const stream = feed();
  const requests: string[] = [];
  let version = '0';
  let status = 'completed';
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const url = new URL(path, 'https://example.test');
    if (path === '/direct-messages/events') return stream.response;
    if (init.method === 'POST') {
      const mode = url.searchParams.get('mode')!;
      requests.push(mode);
      return Response.json({
        queued: true,
        ...(mode === 'detail' && { historyRequestedAt: 12345 }),
      });
    }
    if (path.includes('/changes?') && url.searchParams.has('conversationId'))
      return Response.json({
        version,
        conversation: {
          ...row('42', version, 'Question', 2),
          recoveryRequestedAt: new Date(12345).toISOString(),
          recoveryStatus: 'completed',
        },
        messages: [],
        cursor: null,
      });
    if (path.includes('/messages?'))
      return Response.json({
        messages: [
          {
            id: 'one',
            version,
            occurredAt: '2026-01-01T00:00:00Z',
            direction: 'inbound',
            text: 'Local message',
          },
        ],
        version,
      });
    return Response.json({
      version,
      checkpoint: 'scope-' + version,
      conversations: +version >= 2 ? [row('42', version, 'Question', 2)] : [],
      sync: [{ status, folder: 'inbox', scanned: 0, version }],
    });
  });
  function Enabled() {
    return (
      <VariableContextComponent
        {...useVariables()}
        directMessages
        directMessagesAutomations
      >
        <Conversations integrationId="shop" />
      </VariableContextComponent>
    );
  }
  render(<Enabled />);
  expect(await screen.findByText('There are no messages yet.')).toBeTruthy();
  expect(requests).toEqual(['entry']);
  stream.send('0', 'ready');
  status = 'running';
  stream.send((version = '1'));
  expect(await screen.findByText('Syncing conversations…')).toBeTruthy();
  expect(screen.queryByText('There are no messages yet.')).toBeNull();
  stream.send((version = '2'));
  expect(await screen.findByText('Question')).toBeTruthy();
  expect(screen.getByText('Syncing conversations…')).toBeTruthy();
  status = 'failed';
  stream.send((version = '3'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(requests).toEqual(['entry', 'retry']));
  status = 'completed';
  stream.send((version = '4'));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  fireEvent.click(screen.getByText('Question'));
  expect(await screen.findByText('Local message')).toBeTruthy();
  expect(requests).toEqual(['entry', 'retry', 'detail']);
  expect(
    await screen.findByText('Checking for earlier messages…')
  ).toBeTruthy();
  stream.send((version = '5'));
  await waitFor(() =>
    expect(screen.queryByText('Checking for earlier messages…')).toBeNull()
  );
  expect(screen.getByText('Local message')).toBeTruthy();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

it.each(['timer', 'visibility', 'online'])(
  'keeps exponential backoff when an earlier catch-up completes before the replacement stream is ready (%s)',
  async (trigger) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const original = feed(),
      replacement = feed();
    let attempts = 0;
    let finish!: (result: Response) => void;
    try {
      vi.stubGlobal('fetch', async (path: string) => {
        if (path === '/direct-messages/events') {
          attempts++;
          if (attempts === 1) return original.response;
          if (attempts === 2) return replacement.response;
          return new Response(null, { status: 401 });
        }
        if (path.includes('/changes?'))
          return new Promise<Response>((resolve) => {
            finish = resolve;
          });
        return response('1', [row('Customer', '1', 'Original', 1)]);
      });
      inbox();
      original.send('2', 'ready');
      await advance(0);
      await advance(25);
      expect(finish).toBeDefined();
      await act(async () => original.end());
      if (trigger === 'visibility') {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        await act(async () => {
          document.dispatchEvent(new Event('visibilitychange'));
        });
      } else if (trigger === 'online') {
        await act(async () => {
          window.dispatchEvent(new Event('online'));
        });
      } else await advance(250);
      expect(attempts).toBe(2);
      await act(async () => {
        finish(response('2', [row('Customer', '2', 'Updated', 2)]));
      });
      expect(screen.getByText('Updated')).toBeTruthy();
      await act(async () => replacement.end());
      await advance(499);
      expect(attempts).toBe(2);
      await advance(1);
      expect(attempts).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  }
);

it('keeps the applied ID and doubles the next wait when recovery fails on a later page', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(Math, 'random').mockReturnValue(0.25);
  const streams = [feed(), feed(), feed()];
  const attempts: (string | null)[] = [];
  try {
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (path === '/direct-messages/events') {
        attempts.push(new Headers(init.headers).get('Last-Event-ID'));
        const stream = streams[attempts.length - 1];
        if (!stream) return new Response(null, { status: 401 });
        stream.send(attempts.length === 1 ? '1' : '3', 'ready');
        return stream.response;
      }
      if (path.includes('/changes?')) {
        if (path.includes('cursor=more'))
          return new Response(null, { status: 503 });
        if (attempts.length === 2)
          return response('3', [row('Customer', '2', 'Partial', 2)], 'more');
        return response('3', [row('Customer', '3', 'Recovered', 3)]);
      }
      return response('1', [row('Customer', '1', 'Original', 1)]);
    });
    inbox();
    await advance(0);
    await act(async () => streams[0].end());
    await advance(250);
    await advance(25);
    expect(screen.getByText('Original')).toBeTruthy();
    expect(screen.queryByText('Partial')).toBeNull();
    await advance(499);
    expect(attempts).toEqual([null, '1']);
    await advance(1);
    expect(attempts).toEqual([null, '1', '1']);
    await advance(25);
    expect(screen.getByText('Recovered')).toBeTruthy();
    await act(async () => streams[2].end());
    await advance(249);
    expect(attempts).toHaveLength(3);
    await advance(1);
    expect(attempts).toEqual([null, '1', '1', '3']);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['stream', 401],
  ['stream', 403],
  ['changes', 401],
  ['changes', 403],
] as const)(
  'stops retries and clears the inbox on %s HTTP %i',
  async (boundary, status) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const stream = feed();
    let attempts = 0;
    try {
      vi.stubGlobal('fetch', async (path: string) => {
        if (path === '/direct-messages/events') {
          if (++attempts > 1) return new Response(null, { status });
          stream.send('1', 'ready');
          return stream.response;
        }
        if (path.includes('/changes?')) return new Response(null, { status });
        return response('1', [row('Customer', '1', 'Private', 1)]);
      });
      inbox();
      await advance(0);
      expect(screen.getByText('Private')).toBeTruthy();
      await act(async () => {
        if (boundary === 'stream') stream.end();
        else stream.send('2');
      });
      await advance(500);
      expect(screen.queryByText('Private')).toBeNull();
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('online'));
      });
      await advance(60000);
      expect(attempts).toBe(boundary === 'stream' ? 2 : 1);
    } finally {
      vi.useRealTimers();
    }
  }
);

it('retries immediately once on network recovery with the latest applied ID and preserves jitter if that attempt fails', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(Math, 'random').mockReturnValue(0.75);
  const initial = feed();
  const restored = feed();
  const attempts: (string | null)[] = [];
  const version = '9007199254740993';
  let fail!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    fail = resolve;
  });
  const online = () => window.dispatchEvent(new Event('online'));
  try {
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (path === '/direct-messages/events') {
        attempts.push(new Headers(init.headers).get('Last-Event-ID'));
        if (attempts.length === 1) return initial.response;
        if (attempts.length === 2) return pending;
        restored.send(version, 'ready');
        return restored.response;
      }
      if (path.includes('/changes?'))
        return response(version, [row('Shop', version, 'Updated', 2)]);
      return response('9007199254740992', [
        row('Shop', '9007199254740992', 'Earlier', 1),
      ]);
    });
    const view = inbox();
    initial.send(version, 'ready');
    await advance(0);
    await advance(25);
    expect(screen.getByText('Updated')).toBeTruthy();
    await act(async () => {
      online();
    });
    expect(attempts).toEqual([null]);
    await act(async () => initial.end());
    await advance(100);
    await act(async () => {
      online();
      online();
    });
    expect(attempts).toEqual([null, version]);
    await act(async () => {
      online();
      fail(new Response(null, { status: 503 }));
    });
    // At 75% jitter the old timeout had 650ms left. The failed early
    // attempt should instead retry at 75% of the next 2-second bound.
    await advance(1499);
    expect(attempts).toHaveLength(2);
    await advance(1);
    expect(attempts).toEqual([null, version, version]);
    await advance(25);
    await act(async () => {
      online();
      online();
    });
    expect(attempts).toHaveLength(3);
    await act(async () => restored.end());
    view.unmount();
    await act(async () => {
      online();
    });
    await advance(60000);
    expect(attempts).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});

it('DM review - failed entry dispatch when a previous sync finished', async () => {
  const stream = feed();
  const modes: string[] = [];
  let progress = false;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/direct-messages/events') return stream.response;
    if (init.method === 'POST') {
      modes.push(
        new URL(path, 'https://example.test').searchParams.get('mode')!
      );
      return modes.length === 1
        ? new Response(null, { status: 503 })
        : Response.json({ queued: false });
    }
    if (path.includes('/changes?'))
      return Response.json({
        version: progress ? '7' : '6',
        checkpoint: 'next',
        conversations: [],
        cursor: null,
        removedIds: [],
        sync: [
          {
            status: progress ? 'running' : 'completed',
            folder: 'inbox',
            version: progress ? '7' : '5',
          },
        ],
      });
    return Response.json({
      version: '5',
      checkpoint: 'scope-5',
      conversations: [row('42', '4', 'Question', 2)],
      sync: [
        {
          folder: 'inbox',
          status: 'completed',
          scanned: 1,
          version: '5',
          completedThrough: new Date(Date.now() - 90000000).toISOString(),
        },
      ],
    });
  });
  function Enabled() {
    return (
      <VariableContextComponent
        {...useVariables()}
        directMessages
        directMessagesAutomations
      >
        <Conversations integrationId="shop" />
      </VariableContextComponent>
    );
  }
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <Enabled />
    </SWRConfig>
  );
  await screen.findByText('Question');
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(modes).toEqual(['entry']);
  stream.send('5', 'ready');
  stream.send('6');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(
    await screen.findByText('A sync has already been requested.')
  ).toBeTruthy();
  expect(modes).toEqual(['entry', 'entry']);
  progress = true;
  stream.send('7');
  expect(await screen.findByText('Syncing conversations…')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Question')).toBeTruthy();
});
