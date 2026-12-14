// @vitest-environment jsdom
import React from 'react';
import { UserContext } from '@gitroom/frontend/components/layout/user.context';
import { ShowNotification } from '@gitroom/frontend/components/notifications/notification.component';
import { setUserTimezone } from '@gitroom/frontend/components/layout/set.timezone';
import type {
  AcceptedInvitation,
  PendingInvitation,
  SentInvitation,
} from '@gitroom/helpers/utils/collaboration';
import en from '@gitroom/react/translation/locales/en/translation.json';
import zh from '@gitroom/react/translation/locales/zh/translation.json';
import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import CollaborationPage from '@gitroom/frontend/app/(app)/(site)/collaborations/page';

const { request, locale } = vi.hoisted(() => ({
  request: vi.fn(),
  locale: { language: 'en' },
}));
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useTranslationSettings: () => ({ resolvedLanguage: locale.language }),
  useT: () => {
    const messages: Record<string, string> = locale.language === 'zh' ? zh : en;
    return (key: string, fallback: string) => messages[key] ?? fallback;
  },
}));

const instagram = { id: 'first', identifier: 'instagram', name: 'First' };
const firstInstagram = 'First (Instagram)';
const secondInstagram = 'Second (Instagram)';
const invite = (id: string, name: string, mediaUrl: string | null = null) => ({
  postId: id,
  counterpartyName: name,
  caption: 'Photo ' + id,
  mediaUrl,
});
const collaboration = (
  id: string,
  name: string,
  publishedAt = '2026-12-02T14:37:22.000Z'
) => ({
  postId: id,
  counterpartyName: name,
  caption: 'Video ' + id,
  mediaType: 'VIDEO',
  publishedAt,
  thumbnailUrl: 'https://media.test/' + id + '.jpg',
  permalink: 'https://www.instagram.com/reel/' + id + '/',
});
const page = (
  rows: (PendingInvitation | AcceptedInvitation | SentInvitation)[],
  cursor: string | null = null
) => Response.json({ rows, cursor, hasMore: !!cursor });
const pendingPath = '/collaborations/first/pending';
const acceptedPath = '/collaborations/first/accepted';

function openInbox(channels: object[] = [instagram], orgId = 'workspace') {
  request.mockResolvedValueOnce(Response.json({ integrations: channels }));
  return render(
    <UserContext.Provider
      value={{ orgId } as React.ContextType<typeof UserContext>}
    >
      <CollaborationPage />
    </UserContext.Provider>
  );
}

function collaborationRequests() {
  return request.mock.calls.filter(([path]) =>
    path.startsWith('/collaborations/')
  );
}

function requestedPaths() {
  return collaborationRequests().map(([path]) => path);
}

function decisions() {
  return collaborationRequests().filter(([path]) => path.endsWith('/respond'));
}

async function findChannels() {
  const channels = within(
    await screen.findByRole('complementary', { name: 'Channels' })
  );
  const account = (name: string, pressed: boolean) =>
    channels.getByRole('button', { name, pressed });
  return { channels, account };
}

afterEach(() => {
  vi.useRealTimers();
  setUserTimezone(null);
  cleanup();
  vi.unstubAllGlobals();
  request.mockReset();
  locale.language = 'en';
});

it('shows the accepted post and minute in the selected language and time zone, with a link instead of decisions', async () => {
  locale.language = 'zh';
  setUserTimezone('Asia/Shanghai');
  openInbox();
  request
    .mockResolvedValueOnce(page([invite('1', 'pending')]))
    .mockResolvedValueOnce(page([collaboration('2', 'iris')]));
  await screen.findByRole('button', { name: /pending/ });
  fireEvent.click(screen.getByRole('button', { name: '已接受' }));
  await screen.findByRole('button', { name: /iris/ });
  expect(screen.getByRole('button', { name: /iris/ }).textContent).toContain(
    '2026年12月2日 22:37'
  );
  expect(screen.getByText('发布时间')).toBeTruthy();
  expect(screen.getByText('同意')).toBeTruthy();
  for (const [, init] of collaborationRequests())
    expect(new Headers(init?.headers).get('Accept-Language')).toBe('zh');
  expect(screen.getByText('视频')).toBeTruthy();
  expect(
    screen.getByRole('img', { name: '帖子预览' }).getAttribute('src')
  ).toBe('https://media.test/2.jpg');
  const link = screen.getByRole('link', { name: '打开帖子' });
  expect(link.getAttribute('href')).toBe('https://www.instagram.com/reel/2/');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(screen.queryByRole('button', { name: /接受邀请|拒绝/ })).toBeNull();
  expect(requestedPaths()).toEqual([pendingPath, acceptedPath]);
});

it('only offers connected Instagram (Facebook Login) accounts and resets the inbox on each switch', async () => {
  request.mockImplementation(async (path: string) => {
    if (path === pendingPath) return page([invite('3', 'mira')]);
    if (path === '/collaborations/second/pending')
      return page([invite('4', 'juno')]);
    throw new Error('Unexpected path ' + path);
  });
  openInbox([
    instagram,
    { ...instagram, id: 'second', name: 'Second' },
    { ...instagram, id: 'standalone', identifier: 'instagram-standalone' },
    { ...instagram, id: 'browser', browserPublishing: true },
    { ...instagram, id: 'disabled', disabled: true },
    { ...instagram, id: 'incomplete', inBetweenSteps: true },
    { ...instagram, id: 'reauth', refreshNeeded: true },
  ]);
  const { channels, account } = await findChannels();
  const first = account(firstInstagram, true);
  const second = account(secondInstagram, false);
  expect(channels.getAllByRole('button', { pressed: false })).toEqual([second]);
  await screen.findByRole('button', { name: /mira/ });
  fireEvent.click(second);
  await screen.findByRole('button', { name: /juno/ });
  expect(screen.queryByRole('button', { name: /mira/ })).toBeNull();
  fireEvent.click(first);
  await screen.findByRole('button', { name: /mira/ });
  expect(requestedPaths()).toEqual([
    pendingPath,
    '/collaborations/second/pending',
    pendingPath,
  ]);
});

it('collapses and expands Channels without losing the selected invitation or reloading it', async () => {
  openInbox();
  request.mockResolvedValueOnce(
    page([invite('3', 'mira'), invite('4', 'juno')])
  );
  fireEvent.click(await screen.findByRole('button', { name: /juno/ }));
  const { channels, account } = await findChannels();
  fireEvent.click(
    channels.getByRole('button', { name: 'Channels', expanded: true })
  );
  expect(account(firstInstagram, true)).toBeTruthy();
  fireEvent.click(
    channels.getByRole('button', { name: 'Channels', expanded: false })
  );
  expect(
    screen.getByRole('button', { name: /juno/, pressed: true })
  ).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(2);
});

it('explains when no eligible accounts are connected without requesting invitations', async () => {
  openInbox([{ ...instagram, identifier: 'instagram-standalone' }]);
  await screen.findByText(
    'Connect an Instagram account via Facebook Login or a Facebook Page to manage invitations.'
  );
  expect(request).toHaveBeenCalledTimes(1);
});

it('shows the first batch loading, retries that batch on failure, then shows the empty inbox', async () => {
  let fail!: (res: Response) => void;
  const waiting = new Promise<Response>((resolve) => {
    fail = resolve;
  });
  request.mockReturnValue(waiting);
  openInbox();
  const { account } = await findChannels();
  expect(account(firstInstagram, true)).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Loading');
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  await act(async () =>
    fail(Response.json({ message: 'raw error' }, { status: 503 }))
  );
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not load invitations.'
  );
  expect(screen.queryByText('raw error')).toBeNull();
  request.mockResolvedValueOnce(page([]));
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('No invitations are awaiting your decision.');
  expect(requestedPaths()).toEqual([pendingPath, pendingPath]);
});

it('distinguishes channel retrieval failures from a workspace without accounts', async () => {
  request.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  render(<CollaborationPage />);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not load channels.'
  );
  request
    .mockResolvedValueOnce(Response.json({ integrations: [instagram] }))
    .mockResolvedValueOnce(page([]));
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  const { account } = await findChannels();
  expect(account(firstInstagram, true)).toBeTruthy();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/integrations/list',
    '/integrations/list',
    pendingPath,
  ]);
});

function observeBottom(visible = () => false) {
  const observers = new Map<Element, (visible: boolean) => void>();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private target?: Element;
      constructor(private readonly fire: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.target = target;
        const notify = (isIntersecting: boolean) =>
          this.fire(
            [{ target, isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          );
        observers.set(target, notify);
        // The first observation also reports targets outside the viewport.
        queueMicrotask(() => {
          if (observers.get(target) === notify) notify(visible());
        });
      }
      disconnect() {
        if (this.target) observers.delete(this.target);
      }
    }
  );
  return async () => {
    await act(async () => {
      for (const notify of [...observers.values()]) {
        notify(true);
        notify(true);
      }
    });
  };
}

it('keeps a new acceptance first and visible through a history error, retry and overlapping results', async () => {
  openInbox();
  request
    .mockResolvedValueOnce(page([invite('1', 'mira')]))
    .mockResolvedValueOnce(Response.json({ success: true }))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(
      page([collaboration('2', 'iris'), collaboration('1', 'mira')])
    );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Accept invitation' })
  );
  await screen.findByText('No invitations are awaiting your decision.');
  fireEvent.click(screen.getByRole('button', { name: 'Accepted' }));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(
    screen.getByRole('button', { name: /mira/, pressed: true })
  ).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(retry);
  await screen.findByRole('button', { name: /iris/ });
  expect(
    screen
      .getAllByRole('button', { name: /mira|iris/ })
      .map((row) => row.textContent)
  ).toEqual([
    expect.stringContaining('@mira'),
    expect.stringContaining('@iris'),
  ]);
  expect(requestedPaths()).toEqual([
    pendingPath,
    '/collaborations/first/respond',
    acceptedPath,
    acceptedPath,
  ]);
});

it('refetches accepted posts on reopen and sorts the entire loaded history by publish time', async () => {
  const scroll = observeBottom();
  const first = openInbox();
  request
    .mockResolvedValueOnce(page([invite('1', 'mira')]))
    .mockResolvedValueOnce(Response.json({ success: true }))
    .mockResolvedValueOnce(page([]));
  fireEvent.click(
    await screen.findByRole('button', { name: 'Accept invitation' })
  );
  await screen.findByText('No invitations are awaiting your decision.');
  fireEvent.click(screen.getByRole('button', { name: 'Accepted' }));
  expect(screen.getByRole('button', { name: /mira/ })).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
  first.unmount();

  openInbox();
  request
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([collaboration('1', 'mira')], 'more'))
    .mockResolvedValueOnce(
      page([collaboration('2', 'iris', '2026-12-10T01:02:03.000Z')])
    );
  await screen.findByText('No invitations are awaiting your decision.');
  fireEvent.click(screen.getByRole('button', { name: 'Accepted' }));
  await screen.findByRole('button', { name: /mira/ });
  expect(
    screen.getByRole('link', { name: 'Open Post' }).getAttribute('href')
  ).toBe('https://www.instagram.com/reel/1/');
  await scroll();
  await screen.findByRole('button', { name: /iris/ });
  expect(
    screen
      .getAllByRole('button', { name: /mira|iris/ })
      .map((row) => row.textContent)
  ).toEqual([
    expect.stringContaining('@iris'),
    expect.stringContaining('@mira'),
  ]);
  expect(requestedPaths()).toEqual([
    pendingPath,
    '/collaborations/first/respond',
    acceptedPath,
    pendingPath,
    acceptedPath,
    acceptedPath + '?cursor=more',
  ]);
});

it('reopens Received on a fresh first page while preserving an in-flight decision across top-level tabs', async () => {
  const scroll = observeBottom();
  let finish!: (response: Response) => void;
  openInbox();
  request
    .mockResolvedValueOnce(page([invite('1', 'mira')], 'more'))
    .mockResolvedValueOnce(page([invite('2', 'juno')]))
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([invite('3', 'iris'), invite('2', 'juno')]))
    .mockResolvedValueOnce(page([]));
  await screen.findByRole('button', { name: /mira/ });
  await scroll();
  fireEvent.click(await screen.findByRole('button', { name: /juno/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));
  fireEvent.click(screen.getByRole('button', { name: 'Sent invitations' }));
  await screen.findByText('No posts with invitations yet.');
  fireEvent.click(screen.getByRole('button', { name: 'Received invitations' }));
  await screen.findByRole('button', { name: /iris/, pressed: true });
  expect(screen.queryByRole('button', { name: /mira/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /juno/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
  expect(decisions()).toHaveLength(1);
  await act(async () => finish(Response.json({ success: true })));
  expect(screen.queryByRole('button', { name: /juno/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Accepted' }));
  expect(
    screen.getByRole('button', { name: /juno/, pressed: true })
  ).toBeTruthy();
  expect(requestedPaths()).toEqual([
    pendingPath,
    pendingPath + '?cursor=more',
    '/collaborations/first/respond',
    '/collaborations/first/sent',
    pendingPath,
    acceptedPath,
  ]);
});

it('keeps both received lists, their selections and cursors independent when switching back', async () => {
  const scroll = observeBottom();
  openInbox();
  request
    .mockResolvedValueOnce(page([invite('1', 'mira')], 'pending-next'))
    .mockResolvedValueOnce(page([invite('2', 'juno')], 'pending-more'))
    .mockResolvedValueOnce(page([collaboration('3', 'iris')], 'accepted-next'))
    .mockResolvedValueOnce(page([collaboration('4', 'dani')], 'accepted-more'))
    .mockResolvedValueOnce(page([collaboration('5', 'noor')]));
  await screen.findByRole('button', { name: /mira/ });
  await scroll();
  fireEvent.click(await screen.findByRole('button', { name: /juno/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Accepted' }));
  await screen.findByRole('button', { name: /iris/ });
  await scroll();
  fireEvent.click(await screen.findByRole('button', { name: /dani/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Pending' }));
  expect(screen.getByRole('button', { name: /mira/ })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /juno/, pressed: true })
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: /dani/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Accepted' }));
  expect(screen.getByRole('button', { name: /iris/ })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /dani/, pressed: true })
  ).toBeTruthy();
  await scroll();
  await screen.findByRole('button', { name: /noor/ });
  expect(requestedPaths()).toEqual([
    pendingPath,
    pendingPath + '?cursor=pending-next',
    acceptedPath,
    acceptedPath + '?cursor=accepted-next',
    acceptedPath + '?cursor=accepted-more',
  ]);
});

it('loads a single next batch at the sentinel and retries only that failed batch, retaining existing rows', async () => {
  const scroll = observeBottom();
  let fail!: (response: Response) => void;
  request.mockReturnValue(
    new Promise<Response>((resolve) => {
      fail = resolve;
    })
  );
  openInbox();
  request.mockResolvedValueOnce(page([invite('1', 'mira')], 'a+/='));
  await screen.findByRole('button', { name: /mira/ });
  await scroll();
  expect(screen.getByRole('status').textContent).toContain('Loading');
  expect(screen.getByRole('button', { name: /mira/ })).toBeTruthy();
  await act(async () => fail(Response.json({}, { status: 503 })));
  await scroll();
  expect(screen.getByRole('button', { name: /mira/ })).toBeTruthy();
  request.mockResolvedValueOnce(page([invite('2', 'juno')]));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await screen.findByRole('button', { name: /juno/ });
  expect(screen.getByRole('button', { name: /mira/ })).toBeTruthy();
  await scroll();
  const next = pendingPath + '?cursor=a%2B%2F%3D';
  expect(requestedPaths()).toEqual([pendingPath, next, next]);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('previews the selected photo or playable video in platform order without looking up a publish time', async () => {
  const photo = 'https://media.test/first.jpg?size=original';
  const video = 'https://media.test/second.mp4?sig=a';
  openInbox();
  request.mockResolvedValueOnce(
    page([invite('4', 'mira', photo), invite('3', 'juno', video)])
  );
  const first = await screen.findByRole('button', { name: /mira/ });
  const second = screen.getByRole('button', { name: /juno/ });
  expect(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(
    screen.getByRole('img', { name: 'Invitation preview' }).getAttribute('src')
  ).toBe(photo);
  expect(
    screen.getByRole('button', { name: 'Pending', pressed: true })
  ).toBeTruthy();
  expect(screen.queryByText('Published at')).toBeNull();
  fireEvent.click(second);
  const preview = screen.getByLabelText(
    'Invitation preview'
  ) as HTMLVideoElement;
  expect(preview.controls).toBe(true);
  expect(preview.src).toBe(video);
  expect(request).toHaveBeenCalledTimes(2);
});

it('shows a localized unavailable state for missing or expired media and tries video for an opaque URL', async () => {
  openInbox();
  request.mockResolvedValueOnce(
    page([
      invite('1', 'mira'),
      invite('2', 'juno', 'https://media.test/opaque'),
    ])
  );
  await screen.findByRole('button', { name: /mira/ });
  expect(screen.getByText('Media preview unavailable.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /juno/ }));
  fireEvent.error(screen.getByRole('img', { name: 'Invitation preview' }));
  const video = screen.getByLabelText('Invitation preview') as HTMLVideoElement;
  expect(video.controls).toBe(true);
  fireEvent.error(video);
  expect(screen.getByText('Media preview unavailable.')).toBeTruthy();
  expect(screen.queryByLabelText('Invitation preview')).toBeNull();
});

it('keeps a decision locked across account switches and applies its result to that account only', async () => {
  let finish!: (response: Response) => void;
  const decision = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  openInbox([instagram, { ...instagram, id: 'second', name: 'Second' }]);
  request.mockImplementation((path: string) => {
    if (path === '/collaborations/first/respond') return decision;
    if (path === pendingPath) return page([invite('1', 'mira')]);
    if (path === '/collaborations/second/pending')
      return page([invite('1', 'juno')]);
    throw new Error('Unexpected path ' + path);
  });
  fireEvent.click(
    await screen.findByRole('button', { name: 'Accept invitation' })
  );
  const { account } = await findChannels();
  const first = account(firstInstagram, true);
  const second = account(secondInstagram, false);
  fireEvent.click(second);
  await screen.findByRole('button', { name: /juno/ });
  expect(
    screen.getByRole('button', { name: 'Decline' }).hasAttribute('disabled')
  ).toBe(false);
  fireEvent.click(first);
  await screen.findByRole('button', { name: /mira/ });
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
  expect(decisions()).toHaveLength(1);
  expect(
    screen
      .getByRole('button', { name: 'Accept invitation' })
      .getAttribute('aria-busy')
  ).toBe('true');
  fireEvent.click(second);
  await screen.findByRole('button', { name: /juno/ });
  await act(async () => finish(Response.json({ success: true })));
  expect(screen.getByRole('button', { name: /juno/ })).toBeTruthy();
  fireEvent.click(first);
  await screen.findByText('No invitations are awaiting your decision.');
});

it('locks both actions during a decision and restores them with the row intact on quota failure', async () => {
  let finish!: (response: Response) => void;
  openInbox();
  request
    .mockResolvedValueOnce(page([invite('3', 'mira')]))
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
    );
  const accept = (await screen.findByRole('button', {
    name: 'Accept invitation',
  })) as HTMLButtonElement;
  const decline = screen.getByRole('button', {
    name: 'Decline',
  }) as HTMLButtonElement;
  fireEvent.click(decline);
  fireEvent.click(decline);
  fireEvent.click(accept);
  expect(decline.getAttribute('aria-busy')).toBe('true');
  expect(accept.getAttribute('aria-busy')).toBe('false');
  expect(decline.disabled && accept.disabled).toBe(true);
  await act(async () => finish(Response.json({}, { status: 429 })));
  expect(screen.getByRole('alert').textContent).toContain(
    'Instagram request limit reached.'
  );
  expect(screen.getByRole('button', { name: /mira/ })).toBeTruthy();
  expect(accept.disabled || decline.disabled).toBe(false);
  expect(decisions()).toHaveLength(1);
  const [[path, options]] = decisions();
  expect(path).toBe('/collaborations/first/respond');
  expect(options.method).toBe('POST');
  expect(new Headers(options.headers).get('Accept-Language')).toBe('en');
  expect(JSON.parse(options.body)).toEqual({ postId: '3', accept: false });
});

it('moves a confirmed invitation to Accepted and removes a declined one without reloading the inbox', async () => {
  openInbox();
  let finish!: (response: Response) => void;
  request
    .mockResolvedValueOnce(page([invite('1', 'mira'), invite('2', 'juno')]))
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce(Response.json({ success: true }));
  const accept = await screen.findByRole('button', {
    name: 'Accept invitation',
  });
  fireEvent.click(accept);
  fireEvent.click(accept);
  expect(accept.getAttribute('aria-busy')).toBe('true');
  await act(async () => finish(Response.json({ success: true })));
  expect(screen.queryByRole('button', { name: /mira/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
  await screen.findByText('No invitations are awaiting your decision.');
  expect(requestedPaths()).not.toContain(acceptedPath);
  request.mockReturnValueOnce(new Promise<Response>(() => {}));
  fireEvent.click(screen.getByRole('button', { name: 'Accepted' }));
  expect(screen.getByRole('button', { name: /mira/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /juno/ })).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Accept invitation' })
  ).toBeNull();
  expect(decisions().map(([, options]) => JSON.parse(options.body))).toEqual([
    { postId: '1', accept: true },
    { postId: '2', accept: false },
  ]);
  expect(requestedPaths()).toEqual([
    pendingPath,
    '/collaborations/first/respond',
    '/collaborations/first/respond',
    acceptedPath,
  ]);
  expect(screen.getByRole('status').textContent).toContain('Loading');
});

it('backfills only after a removal brings the sentinel into view and keeps both decisions through a failed batch', async () => {
  let inView = false;
  observeBottom(() => inView);
  openInbox();
  const next = pendingPath + '?cursor=more';
  let attempts = 0;
  request.mockImplementation(async (path: string) => {
    if (path === pendingPath)
      return page([invite('1', 'mira'), invite('2', 'iris')], 'more');
    if (path === '/collaborations/first/respond')
      return Response.json({ success: true });
    if (path === next)
      return ++attempts === 1
        ? Response.json({}, { status: 503 })
        : page([invite('3', 'juno')]);
    throw new Error('Unexpected path ' + path);
  });
  const decline = await screen.findByRole('button', { name: 'Decline' });
  expect(requestedPaths()).not.toContain(next);
  fireEvent.click(decline);
  await screen.findByRole('button', { name: /iris/, pressed: true });
  expect(requestedPaths()).not.toContain(next);
  inView = true;
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.queryByRole('button', { name: /mira|iris/ })).toBeNull();
  fireEvent.click(retry);
  await screen.findByRole('button', { name: /juno/ });
  expect(screen.queryByRole('button', { name: /mira|iris/ })).toBeNull();
  expect(
    requestedPaths().filter((path) => path.startsWith(pendingPath))
  ).toEqual([pendingPath, next, next]);
});

it('routes an expired channel to the reconnect screen without an automatic retry', async () => {
  locale.language = 'zh';
  openInbox();
  request.mockResolvedValueOnce(
    Response.json({ message: 'diagnostics' }, { status: 409 })
  );
  const link = await screen.findByRole('link', { name: '重新连接频道' });
  expect(link.getAttribute('href')).toBe('/launches');
  expect(screen.queryByText('diagnostics')).toBeNull();
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  expect(requestedPaths()).toEqual([pendingPath]);
});

it('preserves a received invitation and offers reconnection after authorization expires during a decision', async () => {
  openInbox();
  request
    .mockResolvedValueOnce(page([invite('1', 'mira')]))
    .mockResolvedValueOnce(
      Response.json({ message: 'private' }, { status: 409 })
    );
  fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
  await screen.findByRole('link', { name: 'Reconnect channel' });
  expect(screen.getByRole('button', { name: /mira/ })).toBeTruthy();
  expect(screen.queryByText('private')).toBeNull();
  expect(requestedPaths()).toEqual([
    pendingPath,
    '/collaborations/first/respond',
  ]);
});

it('reports a list quota error without leaking platform diagnostics or automatically retrying', async () => {
  openInbox();
  request.mockResolvedValueOnce(
    Response.json({ message: 'sensitive' }, { status: 429 })
  );
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Instagram request limit reached. Try again later.'
  );
  expect(request).toHaveBeenCalledTimes(2);
});

it('uses the active translations for navigation within the page, preview, accessibility and failure messages', async () => {
  locale.language = 'zh';
  openInbox();
  request
    .mockResolvedValueOnce(page([invite('3', 'mira')]))
    .mockResolvedValueOnce(
      Response.json({ message: 'Bad Gateway' }, { status: 502 })
    );
  await screen.findByRole('complementary', { name: '频道' });
  expect(screen.getByText('收到的邀请')).toBeTruthy();
  expect(
    screen.getByRole('button', { name: '待处理', pressed: true })
  ).toBeTruthy();
  expect(screen.getByText('媒体预览不可用。')).toBeTruthy();
  expect(screen.getByText('待定')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '接受邀请' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    '无法提交回复，请重试。'
  );
  expect(screen.getByRole('button', { name: '拒绝' })).toBeTruthy();
});

const facebook = { id: 'page', identifier: 'facebook', name: 'Facebook Page' };
const sentPath = '/collaborations/page/sent';

it('distinguishes same-name channels and shows only Sent on Facebook with a fresh first page after each switch', async () => {
  openInbox([instagram, { ...facebook, name: instagram.name }]);
  request.mockImplementation(async (path: string) => {
    if (path === pendingPath) return page([invite('3', 'mira')]);
    if (path === sentPath) return page([]);
    throw new Error('Unexpected path ' + path);
  });
  const { account } = await findChannels();
  const ig = account(firstInstagram, true);
  const fb = account('First (Facebook)', false);
  await screen.findByRole('button', { name: /mira/ });
  fireEvent.click(fb);
  await screen.findByText('No posts with invitations yet.');
  expect(fb.getAttribute('aria-pressed')).toBe('true');
  expect(ig.getAttribute('aria-pressed')).toBe('false');
  expect(
    screen
      .getByRole('button', { name: 'Sent invitations' })
      .getAttribute('aria-pressed')
  ).toBe('true');
  expect(screen.queryByText('Received invitations')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Pending' })).toBeNull();
  fireEvent.click(ig);
  await screen.findByRole('button', { name: /mira/ });
  fireEvent.click(fb);
  await screen.findByText('No posts with invitations yet.');
  expect(requestedPaths()).toEqual([
    pendingPath,
    sentPath,
    pendingPath,
    sentPath,
  ]);
});

function sentPost(
  postId: string,
  overrides: Partial<SentInvitation> = {}
): SentInvitation {
  return {
    postId,
    caption: 'Film ' + postId,
    publishedAt: '2026-12-02T14:37:52.434Z',
    thumbnailUrl: '/clip.jpg',
    mediaType: 'REEL',
    permalink: 'https://example.test/reel/' + postId,
    ...overrides,
  };
}

const sentPage = (postId = '32', cursor: string | null = null) =>
  page([sentPost(postId)], cursor);

it('shows the post, thumbnail and minute on each loaded row and waits for a selection before looking up collaborators', async () => {
  setUserTimezone('Asia/Shanghai');
  const scroll = observeBottom();
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(sentPage('32', 'next'))
    .mockResolvedValueOnce(sentPage('31'));
  const first = await screen.findByRole('button', { name: /Film 32/ });
  expect(first.getAttribute('aria-pressed')).toBe('false');
  expect(first.textContent).toContain('Reel');
  expect(first.querySelector('img')?.getAttribute('src')).toBe('/clip.jpg');
  expect(first.textContent).toContain('10:37 PM');
  expect(
    screen.getByText('Select a post to see its collaborators.')
  ).toBeTruthy();
  await scroll();
  await screen.findByRole('button', { name: /Film 31/ });
  expect(requestedPaths()).toEqual([sentPath, sentPath + '?cursor=next']);
  expect(screen.queryByText(/Pending|Accepted|Declined/)).toBeNull();
});

it('loads sent thumbnails lazily and preserves the post link and statuses when the image fails', async () => {
  openInbox([facebook]);
  request.mockResolvedValueOnce(sentPage()).mockResolvedValueOnce(
    Response.json({
      queryable: true,
      collaborators: [{ counterpartyName: 'Iris', status: 'Accepted' }],
    })
  );
  const row = await screen.findByRole('button', { name: /Film 32/ });
  const thumbnail = row.querySelector('img');
  expect(thumbnail.getAttribute('loading')).toBe('lazy');
  fireEvent.error(thumbnail);
  fireEvent.click(row);
  await screen.findByText('Iris');
  fireEvent.error(screen.getByRole('img', { name: 'Post Preview' }));
  expect(screen.getByText('Media preview unavailable.')).toBeTruthy();
  expect(
    screen.getByRole('link', { name: 'Open Post' }).getAttribute('href')
  ).toBe('https://example.test/reel/32');
  expect(screen.getByText('Accepted')).toBeTruthy();
  expect(requestedPaths()).toEqual([sentPath, sentPath + '/32']);
});

it('shows a localized, keyboard-accessible explanation of Sent invitations on Instagram', async () => {
  locale.language = 'zh';
  openInbox();
  request.mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([]));
  const sent = await screen.findByRole('button', { name: '发出的邀请' });
  const icon = screen.getByRole('img', { name: /仅显示通过 Postiz/ });
  expect(icon.tabIndex).toBeGreaterThanOrEqual(0);
  icon.focus();
  expect(document.activeElement).toBe(icon);
  expect(screen.queryByRole('searchbox')).toBeNull();
  fireEvent.click(sent);
  await screen.findByText('还没有邀过协作者的作品。');
  expect(screen.getByRole('searchbox', { name: '搜索帖子文案' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '待处理' })).toBeNull();
  expect(requestedPaths()).toEqual([pendingPath, '/collaborations/first/sent']);
});

it('debounces caption search and distinguishes an empty search from no sent posts after clearing', async () => {
  openInbox([facebook]);
  request.mockImplementation(async () => page([]));
  await screen.findByText('No posts with invitations yet.');
  const input = screen.getByRole('searchbox', { name: 'Search post captions' });
  vi.useFakeTimers();
  fireEvent.change(input, { target: { value: 'f' } });
  await act(() => vi.advanceTimersByTimeAsync(50));
  fireEvent.change(input, { target: { value: ' Film & 冬 ' } });
  expect(request).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByText('No posts match your search.')).toBeTruthy();
  fireEvent.change(input, { target: { value: '' } });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByText('No posts with invitations yet.')).toBeTruthy();
  expect(sentQueries()).toEqual([{}, { keywords: 'Film & 冬' }, {}]);
});

function sentQueries() {
  return requestedPaths()
    .filter((path) => path === sentPath || path.startsWith(sentPath + '?'))
    .map((path) =>
      Object.fromEntries(new URL(path, 'https://test.local').searchParams)
    );
}

it('offers an explicit action to fetch statuses for the first filtered preview', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
  locale.language = 'zh';
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(sentPage())
    .mockResolvedValueOnce(sentPage('13'))
    .mockResolvedValueOnce(
      Response.json({
        queryable: true,
        collaborators: [{ counterpartyName: 'Iris', status: 'Accepted' }],
      })
    );
  await screen.findByRole('button', { name: /Film 32/ });
  fireEvent.change(screen.getByRole('combobox', { name: '发布时间范围' }), {
    target: { value: '7' },
  });
  await screen.findByRole('button', { name: /Film 13/, pressed: true });
  expect(requestedPaths().some((path) => path.startsWith(sentPath + '/'))).toBe(
    false
  );
  fireEvent.click(screen.getByRole('button', { name: '显示详情' }));
  await screen.findByText('同意');
  expect(
    requestedPaths().filter((path) => path.startsWith(sentPath + '/'))
  ).toEqual([sentPath + '/13']);
});

it('restarts at the first local result on search and clear, checking status only on click', async () => {
  const scroll = observeBottom();
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(sentPage('32', 'next'))
    .mockResolvedValueOnce(sentPage('31'))
    .mockResolvedValueOnce(
      Response.json({ queryable: true, collaborators: [] })
    )
    .mockResolvedValueOnce(sentPage('13', 'more'))
    .mockResolvedValueOnce(sentPage('12'))
    .mockResolvedValueOnce(sentPage('32', 'next'));
  await screen.findByRole('button', { name: /Film 32/ });
  await scroll();
  fireEvent.click(await screen.findByRole('button', { name: /Film 31/ }));
  await screen.findByText('No collaborators returned.');
  const search = screen.getByRole('searchbox');
  vi.useFakeTimers();
  fireEvent.change(search, { target: { value: '1' } });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(screen.queryByText('No collaborators returned.')).toBeNull();
  expect(screen.queryByRole('button', { name: /Film 31/ })).toBeNull();
  expect(
    screen.getByRole('button', { name: /Film 13/ }).getAttribute('aria-pressed')
  ).toBe('true');
  expect(screen.getByRole('link').getAttribute('href')).toBe(
    'https://example.test/reel/13'
  );
  await scroll();
  expect(screen.getByRole('button', { name: /Film 12/ })).toBeTruthy();
  fireEvent.change(search, { target: { value: '' } });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(
    screen.getByRole('button', { name: /Film 32/ }).getAttribute('aria-pressed')
  ).toBe('true');
  expect(screen.queryByRole('button', { name: /Film 31/ })).toBeNull();
  expect(sentQueries()).toEqual([
    {},
    { cursor: 'next' },
    { keywords: '1' },
    { keywords: '1', cursor: 'more' },
    {},
  ]);
  expect(
    requestedPaths().filter((path) => path.startsWith(sentPath + '/'))
  ).toEqual([sentPath + '/31']);
});

it('combines caption and preset filters using whole days in the user timezone across daylight saving', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-10T03:00:00.000Z'));
  setUserTimezone('America/New_York');
  openInbox([facebook]);
  request.mockImplementation(async () =>
    page([sentPost('32', { publishedAt: '2026-03-09T12:00:00.000Z' })])
  );
  await screen.findByRole('button', { name: /Film 32/ });
  const range = screen.getByRole('combobox', { name: 'Publish date range' });
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'film' },
  });
  vi.setSystemTime(new Date('2026-03-10T03:00:01.000Z'));
  await screen.findByRole('link');
  for (const [days, expected] of [
    ['7', '2026-03-03T05:00:00.000Z'],
    ['30', '2026-02-08T05:00:00.000Z'],
    ['90', '2025-12-10T05:00:00.000Z'],
  ]) {
    fireEvent.change(range, { target: { value: days } });
    const row = await screen.findByRole('button', { name: /Film 32/ });
    expect(row.getAttribute('aria-pressed')).toBe('true');
    const query = new URL(request.mock.calls.at(-1)![0], 'https://test.local');
    expect(query.pathname).toBe(sentPath);
    expect(Object.fromEntries(query.searchParams)).toEqual({
      keywords: 'film',
      startDate: expected,
      endDate: '2026-03-10T03:59:59.999Z',
    });
  }
  fireEvent.change(range, { target: { value: 'all' } });
  await screen.findByRole('link');
  expect(request.mock.calls.at(-1)![0]).toBe(sentPath + '?keywords=film');
  expect(request).toHaveBeenCalledTimes(7);
});

function stubReducedMotion() {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

it('resets the list even for an initially open-ended custom range and retries its first page alone', async () => {
  stubReducedMotion();
  const scroll = observeBottom();
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(sentPage('32', 'next'))
    .mockResolvedValueOnce(sentPage('31'))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(sentPage('33'));
  await screen.findByRole('button', { name: /Film 32/ });
  await scroll();
  await screen.findByRole('button', { name: /Film 31/ });
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Publish date range' }),
    {
      target: { value: 'custom' },
    }
  );
  expect(screen.queryByRole('button', { name: /Film 31/ })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(
    (await screen.findByRole('button', { name: /Film 33/ })).getAttribute(
      'aria-pressed'
    )
  ).toBe('true');
  expect(requestedPaths()).toEqual([
    sentPath,
    sentPath + '?cursor=next',
    sentPath,
    sentPath,
  ]);
});

it('opens a labelled calendar with an explicit close action that leaves the range unchanged', async () => {
  stubReducedMotion();
  openInbox([facebook]);
  request.mockImplementation(async () => page([]));
  await screen.findByText('No posts with invitations yet.');
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Publish date range' }),
    { target: { value: 'custom' } }
  );
  await screen.findByText('No posts with invitations yet.');
  fireEvent.click(screen.getByRole('button', { name: 'Start date' }));
  await screen.findByRole('dialog', { name: 'Start date' });
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'End date' }));
  const day = await screen.findByRole('button', {
    name: /^[A-Z][a-z]+ 15, \d{4}$/,
  });
  day.focus();
  fireEvent.keyDown(day, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(requestedPaths()).toEqual([sentPath, sentPath]);
});

it('lets a user pick and clear either date in their locale, including the full last day', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T17:00:00Z'));
  stubReducedMotion();
  locale.language = 'zh';
  setUserTimezone('Asia/Shanghai');
  openInbox([facebook]);
  request.mockImplementation(async () => page([]));
  await screen.findByText('还没有邀过协作者的作品。');
  const range = screen.getByRole('combobox', { name: '发布时间范围' });
  fireEvent.change(range, { target: { value: 'custom' } });
  await screen.findByText('还没有邀过协作者的作品。');
  const start = screen.getByRole('button', { name: /开始日期/ });
  const end = screen.getByRole('button', { name: /结束日期/ });
  fireEvent.click(start);
  expect(await screen.findByRole('button', { name: '下个月' })).toBeTruthy();
  expect(screen.queryByText('时间')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '2026年12月10日' }));
  await screen.findByText('没有符合搜索条件的帖子。');
  expect(start.textContent).toContain('2026/12/10');
  fireEvent.click(end);
  const previous = await screen.findByRole('button', { name: '2026年12月9日' });
  expect(previous.hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '2026年12月10日' }));
  await screen.findByText('没有符合搜索条件的帖子。');
  fireEvent.click(start);
  fireEvent.click(await screen.findByRole('button', { name: '清除日期' }));
  await screen.findByText('没有符合搜索条件的帖子。');
  fireEvent.click(end);
  fireEvent.click(await screen.findByRole('button', { name: '清除日期' }));
  await screen.findByText('还没有邀过协作者的作品。');
  const first = { startDate: '2026-12-09T16:00:00.000Z' };
  const last = { endDate: '2026-12-10T15:59:59.999Z' };
  expect(sentQueries()).toEqual([
    {},
    {},
    first,
    { ...first, ...last },
    last,
    {},
  ]);
});

it('opens a Facebook post with a thumbnail, original link and localized Page statuses only in the detail pane', async () => {
  locale.language = 'zh';
  openInbox([facebook]);
  request.mockResolvedValueOnce(sentPage()).mockResolvedValueOnce(
    Response.json({
      queryable: true,
      collaborators: [
        { counterpartyName: 'Iris', status: 'Accepted' },
        { counterpartyName: 'Orchid', status: 'Pending' },
        { counterpartyName: 'Lily', status: 'Declined' },
      ],
    })
  );
  const row = await screen.findByRole('button', { name: /Film 32/ });
  fireEvent.click(row);
  await screen.findByText('Iris');
  expect(screen.getByText('Orchid')).toBeTruthy();
  expect(screen.getByText('Lily')).toBeTruthy();
  expect(screen.getByText('待定')).toBeTruthy();
  expect(screen.getByText('同意')).toBeTruthy();
  expect(screen.getByText('拒绝')).toBeTruthy();
  expect(row.textContent).not.toMatch(/待定|同意|拒绝/);
  expect(
    screen.getByRole('img', { name: '帖子预览' }).getAttribute('src')
  ).toBe('/clip.jpg');
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(
    screen.getByRole('link', { name: '打开帖子' }).getAttribute('href')
  ).toBe('https://example.test/reel/32');
  expect(requestedPaths()).toEqual([sentPath, sentPath + '/32']);
});

it('marks a Facebook video as not queryable without inventing a pending status', async () => {
  locale.language = 'zh';
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(page([sentPost('8', { mediaType: 'VIDEO' })]))
    .mockResolvedValueOnce(
      Response.json({
        queryable: false,
        collaborators: [
          { counterpartyName: 'Orchid', status: null },
          { counterpartyName: '', status: null },
        ],
      })
    );
  fireEvent.click(await screen.findByRole('button', { name: /Film 8/ }));
  await screen.findByText('Orchid');
  expect(screen.getByText('名称不可用')).toBeTruthy();
  expect(screen.getAllByText('状态不可查')).toHaveLength(2);
  expect(screen.queryByText('待定')).toBeNull();
});

it('shows reconnect guidance in place of a failed Facebook status lookup', async () => {
  locale.language = 'zh';
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(sentPage())
    .mockResolvedValueOnce(
      Response.json({ message: 'private' }, { status: 409 })
    );
  fireEvent.click(await screen.findByRole('button', { name: /Film 32/ }));
  await screen.findByRole('link', { name: '重新连接频道' });
  expect(
    new Headers(collaborationRequests().at(-1)?.[1]?.headers).get(
      'Accept-Language'
    )
  ).toBe('zh');
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  expect(screen.queryByText('private')).toBeNull();
  expect(requestedPaths()).toEqual([sentPath, sentPath + '/32']);
});

it('retries only a failed Instagram detail and shows reported usernames without changing the list', async () => {
  openInbox();
  request
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(sentPage())
    .mockResolvedValueOnce(
      Response.json({ message: 'platform diagnostics' }, { status: 502 })
    )
    .mockResolvedValueOnce(
      Response.json({
        queryable: true,
        collaborators: [{ counterpartyName: 'mira', status: 'Pending' }],
      })
    );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Sent invitations' })
  );
  fireEvent.click(await screen.findByRole('button', { name: /Film 32/ }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not load collaborators.'
  );
  expect(screen.queryByText('platform diagnostics')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('@mira');
  expect(screen.getByText('Pending')).toBeTruthy();
  expect(screen.queryByText('Declined')).toBeNull();
  const sent = '/collaborations/first/sent';
  expect(requestedPaths()).toEqual([
    pendingPath,
    sent,
    sent + '/32',
    sent + '/32',
  ]);
});

it('distinguishes no reported collaborators from a missing Page name and keeps details scoped per account', async () => {
  openInbox([facebook, { ...facebook, id: 'second', name: 'Second Page' }]);
  request
    .mockResolvedValueOnce(sentPage())
    .mockResolvedValueOnce(
      Response.json({ queryable: true, collaborators: [] })
    )
    .mockResolvedValueOnce(sentPage())
    .mockResolvedValueOnce(
      Response.json({
        queryable: true,
        collaborators: [{ counterpartyName: '', status: 'Accepted' }],
      })
    );
  fireEvent.click(await screen.findByRole('button', { name: /Film 32/ }));
  await screen.findByText('No collaborators returned.');
  const { account } = await findChannels();
  fireEvent.click(account('Second Page (Facebook)', false));
  const next = await screen.findByRole('button', { name: /Film 32/ });
  expect(screen.queryByText('No collaborators returned.')).toBeNull();
  expect(next.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(next);
  await screen.findByText('Name unavailable');
  expect(screen.getByText('Accepted')).toBeTruthy();
  expect(requestedPaths()).toEqual([
    sentPath,
    sentPath + '/32',
    '/collaborations/second/sent',
    '/collaborations/second/sent/32',
  ]);
});

it('retries a rate-limited local sent list without blaming the Instagram quota', async () => {
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(Response.json({}, { status: 429 }))
    .mockResolvedValueOnce(sentPage());
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not load invitations.'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('button', { name: /Film 32/ });
  expect(requestedPaths()).toEqual([sentPath, sentPath]);
});

it('limits a missing sent post to the selected detail without prompting reconnection', async () => {
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(sentPage())
    .mockResolvedValueOnce(Response.json({}, { status: 404 }));
  fireEvent.click(await screen.findByRole('button', { name: /Film 32/ }));
  await screen.findByText('Post not found');
  expect(screen.queryByRole('link', { name: 'Reconnect channel' })).toBeNull();
  expect(screen.getByRole('button', { name: /Film 32/ })).toBeTruthy();
});

it('loads a coverless video frame only on visibility, hides unavailable media and keeps detail actions usable', async () => {
  const reveal = observeBottom();
  openInbox([facebook]);
  request
    .mockResolvedValueOnce(
      page([
        sentPost('32', {
          thumbnailUrl: null,
          videoUrl: '/clip.mp4',
          permalink: null,
        }),
      ])
    )
    .mockResolvedValueOnce(
      Response.json({
        queryable: true,
        collaborators: [{ counterpartyName: 'Iris', status: 'Accepted' }],
      })
    );
  const row = await screen.findByRole('button', { name: /Film 32/ });
  expect(row.querySelector('video')).toBeNull();
  await reveal();
  const frame = row.querySelector('video')!;
  expect(new URL(frame.src).pathname).toBe('/clip.mp4');
  expect(frame.autoplay).toBe(false);
  fireEvent.error(frame);
  expect(row.querySelector('video')).toBeNull();
  fireEvent.click(row);
  await screen.findByText('Iris');
  const preview = screen.getByLabelText('Post Preview') as HTMLVideoElement;
  expect(new URL(preview.src).pathname).toBe('/clip.mp4');
  fireEvent.error(preview);
  expect(screen.getByText('Media preview unavailable.')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Open Post' })).toBeNull();
  expect(screen.getByText('Iris')).toBeTruthy();
});

it('renders a shared reconnect notice in the viewing member’s language while keeping ordinary notifications untouched', () => {
  locale.language = 'zh';
  const createdAt = '2026-12-01T12:00:00Z';
  const notice = {
    createdAt,
    content: 'Reconnect your Facebook channel https://app.test/launches',
    link: 'https://app.test/launches#reconnect-facebook',
  };
  const { rerender } = render(
    <ShowNotification notification={notice} newNotification={false} />
  );
  expect(screen.getByText('请重新连接 Facebook 渠道')).toBeTruthy();
  expect(screen.getByRole('link').getAttribute('href')).toBe(
    'https://app.test/launches'
  );
  rerender(
    <ShowNotification
      notification={{
        ...notice,
        content: 'Other notification',
        link: 'https://app.test/launches',
      }}
      newNotification={false}
    />
  );
  expect(screen.getByText('Other notification')).toBeTruthy();
});

it('locks both actions only in the workspace with an in-flight decision after reopening', async () => {
  let finish!: (response: Response) => void;
  const decision = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  request.mockImplementation((path: string) => {
    if (path === pendingPath) return page([invite('9', 'mira')]);
    if (path === '/collaborations/first/respond') return decision;
    throw new Error('Unexpected path ' + path);
  });
  const first = openInbox();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Accept invitation' })
  );
  first.unmount();

  const actions = async () => [
    await screen.findByRole('button', { name: 'Accept invitation' }),
    screen.getByRole('button', { name: 'Decline' }),
  ];
  const other = openInbox([instagram], 'other');
  for (const action of await actions())
    expect(action.hasAttribute('disabled')).toBe(false);
  other.unmount();

  openInbox();
  const buttons = await actions();
  expect(buttons[0].getAttribute('aria-busy')).toBe('true');
  for (const button of buttons) {
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
  }
  await act(async () => finish(Response.json({ success: true })));
  expect(decisions()).toHaveLength(1);
  await screen.findByText('No invitations are awaiting your decision.');
});

it.each([false, true])(
  'stops at a repeated cursor (longer cycle: %s) and retries only the stalled batch',
  async (cycle) => {
    const scroll = observeBottom();
    openInbox();
    request.mockResolvedValueOnce(page([invite('1', 'mira')], 'a'));
    if (cycle) request.mockResolvedValueOnce(page([invite('2', 'iris')], 'b'));
    request
      .mockResolvedValueOnce(
        page([invite('1', 'mira'), invite('3', 'jay')], 'a')
      )
      .mockResolvedValueOnce(page([invite('3', 'jay')], 'c'))
      .mockResolvedValueOnce(page([invite('4', 'juno')]));
    await screen.findByRole('button', { name: /mira/ });
    await scroll();
    if (cycle) await scroll();
    fireEvent.click(await screen.findByRole('button', { name: /jay/ }));
    await scroll();
    expect(screen.getAllByRole('button', { name: /jay/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /mira/ })).toHaveLength(1);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await act(async () => {
      fireEvent.click(retry);
    });
    await scroll();
    await screen.findByRole('button', { name: /juno/ });
    expect(
      screen.getByRole('button', { name: /jay/, pressed: true })
    ).toBeTruthy();
    const stalled = pendingPath + '?cursor=' + (cycle ? 'b' : 'a');
    expect(requestedPaths()).toEqual([
      pendingPath,
      ...(cycle ? [pendingPath + '?cursor=a'] : []),
      stalled,
      stalled,
      pendingPath + '?cursor=c',
    ]);
  }
);
