// @vitest-environment jsdom
import { SWRConfig } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { InlineSticker } from '@gitroom/frontend/components/direct-messages/message.attachments';
import { ConversationDrawer } from '@gitroom/frontend/components/direct-messages/conversation.drawer';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function drawer(
  remote = false,
  download: 'allowed' | 'cors' | 'expired' = 'allowed',
  options: {
    preview?: boolean;
    animated?: boolean;
    video?: boolean;
    retentionExpiresAt?: number;
    serverTime?: number;
    denyDownload?: number;
    secondPhoto?: Promise<Response>;
    audioOffline?: boolean;
  } = {}
) {
  const close = vi.fn();
  const invalidate = vi.fn();
  const calls: string[] = [];
  const row = {
    id: 'conversation',
    name: 'Alex',
    platform: 'facebook',
    version: '1',
    unreadCount: 0,
    correspondentId: '123',
    lastActivityAt: new Date().toISOString(),
  };
  const messages = [
    'image',
    'video',
    'audio',
    'file',
    'pending',
    'retryable',
    'retentionExpired',
    'sourceExpired',
  ].map((kind, index) => ({
    id: 'message-' + index,
    version: '1',
    direction: 'inbound',
    occurredAt: new Date(index * 10000).toISOString(),
    attachments: [
      {
        id: 'attachment-' + index,
        ordinal: 0,
        ...(kind === 'file' && { fileName: 'attachment.pdf', byteSize: 2048 }),
        kind: index < 4 ? kind : 'image',
        mimeType: ['image/png', 'video/mp4', 'audio/mpeg', 'application/pdf'][
          index
        ],
        state:
          remote && (index === 0 || (index === 1 && options.video))
            ? 'remote'
            : index < 4
            ? 'stored'
            : kind,
        retentionExpiresAt:
          index === 0 ? options.retentionExpiresAt : undefined,
        hasPreview: options.preview,
        animated: options.animated && index === 0,
      },
    ],
  }));
  if (options.secondPhoto) {
    messages[0].attachments.push({
      ...messages[0].attachments[0],
      id: 'second-photo',
      ordinal: 1,
    });
  }
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (options.secondPhoto && path.includes('/second-photo?'))
      return options.secondPhoto;
    if (path.includes('&download=1')) expect(init?.cache).toBe('no-store');
    calls.push(path);
    if (options.denyDownload && path.endsWith('&download=1'))
      return new Response(null, { status: options.denyDownload });
    if (options.audioOffline && path.includes('attachment-2')) {
      options.audioOffline = false;
      throw new TypeError('Offline');
    }
    if (path === 'https://scontent.xx.fbcdn.net/photo') {
      expect(init).toMatchObject({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      expect(init?.headers).toBeUndefined();
      if (download === 'cors') throw new TypeError('CORS');
      if (download === 'expired') return new Response(null, { status: 410 });
      const bytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg==',
        'base64'
      );
      return new Response(bytes, {
        headers: {
          'content-type': 'image/png',
          'content-length': String(bytes.length),
        },
      });
    }
    if (!path.includes('attachments/'))
      return Response.json({
        messages,
        conversation: row,
        version: '1',
        checkpoint: 'x',
        ...(options.serverTime && {
          serverTime: new Date(options.serverTime).toISOString(),
          eligibility: { allowed: false, reason: 'missing_consent' },
        }),
      });
    if (path.endsWith('&preview=1'))
      return Response.json({
        url: path.includes('attachment-1')
          ? 'https://scontent.xx.fbcdn.net/clip'
          : 'https://scontent.xx.fbcdn.net/photo',
        previewUrl: options.preview
          ? 'https://scontent.xx.fbcdn.net/preview'
          : undefined,
      });
    const file =
      messages[Number(path.match(/attachment-(\d+)/)?.[1])].attachments[0];
    return new Response('media', {
      headers: { 'content-type': file.mimeType },
    });
  });
  const create = vi.fn((blob: Blob) => 'blob:' + blob.type);
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    }
  );
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <ConversationDrawer
        id={row.id}
        catalog={[]}
        refresh={vi.fn()}
        row={row}
        version="1"
        integrationId="channel"
        invalidate={invalidate}
        opener={document.createElement('button')}
        close={close}
      />
    </SWRConfig>
  );
  return { close, calls, revoke, invalidate };
}

function mockDistances() {
  const observers = new Map<Element, (distance: number) => void>();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private notify: (entries: { isIntersecting: boolean }[]) => void,
        private options?: IntersectionObserverInit
      ) {}
      observe(target: Element) {
        const margin = parseInt(this.options?.rootMargin ?? '0', 10);
        observers.set(target, (distance) =>
          this.notify([{ isIntersecting: distance <= margin }])
        );
      }
      disconnect() {}
    }
  );
  return (button: HTMLElement) => {
    const slot = button.querySelector('span')!;
    function move(distance: number) {
      act(() => {
        observers.get(slot)!(distance);
        observers.get(button)?.(distance);
      });
    }
    return { move, slot };
  };
}

it.each([0, 600000, -600000])(
  'drops the photo and open viewer at the retention deadline with a server offset of %s ms',
  async (offset) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const { revoke } = drawer(false, 'allowed', {
        serverTime: Date.now() + offset,
        retentionExpiresAt: Date.now() + offset + 10000,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      const button = screen.getByRole('button', { name: 'Image' });
      fireEvent.click(button);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(screen.getByRole('dialog', { name: 'Attachments' })).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(screen.queryByRole('dialog', { name: 'Attachments' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Image' })).toBeNull();
      expect(revoke).toHaveBeenCalledWith('blob:image/png');
    } finally {
      vi.useRealTimers();
    }
  }
);

it.each([403, 404, 410])(
  'removes the cached photo and viewer content after an attachment request returns %s',
  async (status) => {
    const { revoke, calls, invalidate } = drawer(false, 'allowed', {
      denyDownload: status,
    });
    const button = await screen.findByRole('button', { name: 'Image' });
    await within(button).findByRole('img');
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Attachments' });
    await within(dialog).findByRole('img');
    expect(calls.filter((path) => path.includes('attachment-0'))).toHaveLength(
      1
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
    await within(dialog).findByText('[Attachment unavailable]');
    expect(within(dialog).queryByRole('img')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Image' })).toBeNull();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:image/png'));
    if (status === 403) expect(invalidate).toHaveBeenCalledWith(true);
    if (status === 404)
      await waitFor(() =>
        expect(
          calls.filter((path) => path.includes('/messages?'))
        ).toHaveLength(2)
      );
  }
);

it('keeps loading another private photo when one attachment is missing', async () => {
  let finish!: (response: Response) => void;
  const secondPhoto = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const { calls } = drawer(false, 'allowed', {
    denyDownload: 404,
    secondPhoto,
  });
  const [first, second] = await screen.findAllByRole('button', {
    name: 'Image',
  });
  await within(first).findByRole('img');
  fireEvent.click(first);
  const dialog = await screen.findByRole('dialog', { name: 'Attachments' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
  await within(dialog).findByText('[Attachment unavailable]');
  await waitFor(() =>
    expect(calls.filter((path) => path.includes('/messages?'))).toHaveLength(2)
  );
  fireEvent.keyDown(dialog, { key: 'Escape' });
  finish(new Response('media', { headers: { 'content-type': 'image/png' } }));
  expect((await within(second).findByRole('img')).getAttribute('src')).toBe(
    'blob:image/png'
  );
});

it('retries audio after a network interruption', async () => {
  const { calls } = drawer(false, 'allowed', { audioOffline: true });
  const log = await screen.findByRole('log');
  await within(log).findByText('[Attachment unavailable]');
  expect(log.querySelector('audio')).toBeNull();
  fireEvent(window, new Event('online'));
  await waitFor(() =>
    expect(log.querySelector('audio')?.getAttribute('src')).toBe(
      'blob:audio/mpeg'
    )
  );
  expect(calls.filter((path) => path.includes('attachment-2'))).toHaveLength(2);
});

it('prefers a platform thumbnail, opens its original and falls back without expiring a valid file', async () => {
  const { calls } = drawer(true, 'allowed', { preview: true });
  const button = await screen.findByRole('button', { name: 'Image' });
  const img = await within(button).findByRole('img');
  expect(img.getAttribute('src')).toBe('https://scontent.xx.fbcdn.net/preview');
  fireEvent.click(button);
  const dialog = await screen.findByRole('dialog', { name: 'Attachments' });
  expect((await within(dialog).findByRole('img')).getAttribute('src')).toBe(
    'https://scontent.xx.fbcdn.net/photo'
  );
  fireEvent.keyDown(dialog, { key: 'Escape' });
  fireEvent.error(img);
  expect((await within(button).findByRole('img')).getAttribute('src')).toBe(
    'https://scontent.xx.fbcdn.net/photo'
  );
  expect(calls.filter((path) => path.includes('attachment-0'))).toHaveLength(2);
});

it('shows only an image for a video with a poster until play is requested', async () => {
  drawer(true, 'allowed', { preview: true, video: true });
  const button = await screen.findByRole('button', { name: 'Video' });
  const poster = await within(button).findByRole('img');
  expect(poster.getAttribute('src')).toBe(
    'https://scontent.xx.fbcdn.net/preview'
  );
  expect(button.querySelector('video')).toBeNull();
  fireEvent.click(button);
  const dialog = await screen.findByRole('dialog', { name: 'Attachments' });
  await waitFor(() =>
    expect(dialog.querySelector('video')?.getAttribute('src')).toBe(
      'https://scontent.xx.fbcdn.net/clip'
    )
  );
});

it('keeps a small photo in memory after releasing the distant thumbnail and reuses its measured ratio', async () => {
  const track = mockDistances();
  const { calls, revoke } = drawer();
  const button = await screen.findByRole('button', { name: 'Image' });
  const { move, slot } = track(button);
  move(401);
  expect(calls.join()).not.toContain('attachment-0');
  move(400);
  const photo = await within(button).findByRole('img');
  Object.defineProperties(photo, {
    naturalWidth: { value: 900 },
    naturalHeight: { value: 1200 },
  });
  fireEvent.load(photo);
  expect(slot.style.aspectRatio).toBe('240 / 320');
  move(640);
  expect(button.querySelector('img')).toBe(photo);
  move(641);
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:image/png'));
  expect(button.querySelector('img')).toBeNull();
  move(0);
  const next = await within(button).findByRole('img');
  expect(next).not.toBe(photo);
  expect(next.className).not.toContain('opacity-0');
  expect(slot.style.aspectRatio).toBe('240 / 320');
  expect(calls.filter((path) => path.includes('attachment-0'))).toHaveLength(1);
});

it('switches from the GIF preview to the animation when visible', async () => {
  const track = mockDistances();
  drawer(true, 'allowed', { preview: true, animated: true });
  const button = await screen.findByRole('button', { name: 'Image' });
  const { move } = track(button);
  move(150);
  expect((await within(button).findByRole('img')).getAttribute('src')).toBe(
    'https://scontent.xx.fbcdn.net/preview'
  );
  move(0);
  expect(within(button).getByRole('img').getAttribute('src')).toBe(
    'https://scontent.xx.fbcdn.net/photo'
  );
  move(100);
  expect(within(button).getByRole('img').getAttribute('src')).toBe(
    'https://scontent.xx.fbcdn.net/preview'
  );
});

it('defers an unknown-size GIF after an offscreen poster fails', async () => {
  const track = mockDistances();
  drawer(true, 'allowed', { preview: true, animated: true });
  const button = await screen.findByRole('button', { name: 'Image' });
  const { move } = track(button);
  move(200);
  fireEvent.error(await within(button).findByRole('img'));
  expect(button.querySelector('img')).toBeNull();
  move(0);
  expect((await within(button).findByRole('img')).getAttribute('src')).toBe(
    'https://scontent.xx.fbcdn.net/photo'
  );
});

it('preloads URL stickers, releases the image and remembers the aspect ratio', async () => {
  const track = mockDistances();
  const { container } = render(
    <InlineSticker
      src="https://p16.tiktokcdn.com/sticker.webp"
      label="Sticker"
      onError={vi.fn()}
    />
  );
  const { move, slot } = track(container);
  move(401);
  expect(screen.queryByRole('img')).toBeNull();
  move(400);
  const sticker = screen.getByRole('img');
  expect(sticker.className).toContain('opacity-0');
  Object.defineProperties(sticker, {
    naturalWidth: { value: 300 },
    naturalHeight: { value: 150 },
  });
  fireEvent.load(sticker);
  await waitFor(() => expect(sticker.className).toContain('opacity-100'));
  expect(slot.style.aspectRatio).toBe('112 / 56');
  move(640);
  expect(screen.getByRole('img')).toBe(sticker);
  move(641);
  expect(screen.queryByRole('img')).toBeNull();
  expect(slot.style.aspectRatio).toBe('112 / 56');
  move(0);
  expect(screen.getByRole('img')).not.toBe(sticker);
});

it('starts private videos only in view, reuses nearby frames and releases distant ones', async () => {
  const track = mockDistances();
  const { calls, revoke } = drawer();
  const button = await screen.findByRole('button', { name: 'Video' });
  const { move, slot } = track(button);
  move(80);
  expect(calls.join()).not.toContain('attachment-1');
  move(0);
  await waitFor(() =>
    expect(button.querySelector('video')?.getAttribute('src')).toBe(
      'blob:video/mp4#t=0.1'
    )
  );
  expect(button.querySelector('video')?.autoplay).toBe(false);
  expect(calls.at(-1)).toContain(
    '/attachments/attachment-1?integrationId=channel'
  );
  Object.defineProperties(button.querySelector('video')!, {
    videoWidth: { value: 1080 },
    videoHeight: { value: 1920 },
  });
  fireEvent.loadedMetadata(button.querySelector('video')!);
  expect(slot.style.aspectRatio).toBe('180 / 320');
  const frame = button.querySelector('video');
  move(80);
  await waitFor(() => expect(button.querySelector('video')).toBe(frame));
  move(0);
  expect(calls.filter((path) => path.includes('attachment-1'))).toHaveLength(1);
  move(2000);
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:video/mp4'));
  expect(slot.style.aspectRatio).toBe('180 / 320');
  expect(slot.style.width).toBe('180px');
  move(0);
  await waitFor(() => expect(button.querySelector('video')).toBeTruthy());
  expect(slot.style.aspectRatio).toBe('180 / 320');
  fireEvent.loadedMetadata(button.querySelector('video')!);
  expect(slot.style.aspectRatio).toBe('180 / 320');
  expect(calls.filter((path) => path.includes('attachment-1'))).toHaveLength(2);
});

it('opens the conversation gallery, zooms, navigates photos and videos, then dismisses only the viewer', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const { close, calls, revoke } = drawer();
  fireEvent.click(await screen.findByRole('button', { name: 'Image' }));
  const dialog = await screen.findByRole('dialog', { name: 'Attachments' });
  const view = within(dialog);
  expect(view.getByText('1 / 2')).toBeTruthy();
  expect((await view.findByRole('img')).getAttribute('src')).toBe(
    'blob:image/png'
  );
  fireEvent.click(view.getByRole('button', { name: 'Zoom in' }));
  expect(view.getByText('150%')).toBeTruthy();
  fireEvent.keyDown(dialog, { key: 'ArrowRight' });
  expect(view.getByText('2 / 2')).toBeTruthy();
  await waitFor(() =>
    expect(dialog.querySelector('video[controls]')?.getAttribute('src')).toBe(
      'blob:video/mp4'
    )
  );
  expect(dialog.querySelector('video')?.autoplay).toBe(true);
  fireEvent.click(view.getByRole('button', { name: 'Previous' }));
  expect(view.getByText('100%')).toBeTruthy();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(close).not.toHaveBeenCalled();
  expect(calls).toContain(
    '/direct-messages/conversations/conversation/messages/message-1/attachments/attachment-1?integrationId=channel'
  );
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:video/mp4'));
});

it('plays audio inline, downloads stored files only and explains pending, retryable and both expired states', async () => {
  const download = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  const { calls } = drawer();
  const log = await screen.findByRole('log');
  expect(await within(log).findByText('[Waiting for attachment]')).toBeTruthy();
  expect(within(log).getByText('[Retrying attachment transfer]')).toBeTruthy();
  expect(within(log).getByText('[Removed by retention policy]')).toBeTruthy();
  expect(within(log).getByText('[Source expired]')).toBeTruthy();
  await waitFor(() =>
    expect(log.querySelector('audio[controls]')?.getAttribute('src')).toBe(
      'blob:audio/mpeg'
    )
  );
  const audio = log.querySelector('audio')!;
  Object.defineProperty(audio, 'duration', { value: 72 });
  fireEvent.durationChange(audio);
  audio.currentTime = 12;
  fireEvent.timeUpdate(audio);
  expect(audio.getAttribute('aria-label')).toBe('Audio message');
  expect(within(log).queryByRole('slider')).toBeNull();
  expect(within(log).queryByText('0:12 / 1:12')).toBeNull();
  const card = within(log).getByRole('button', {
    name: 'Download attachment.pdf',
  });
  expect(within(card).getByText('2 KB')).toBeTruthy();
  expect(within(log).queryByText(/application\/pdf/)).toBeNull();
  expect(calls.some((url) => url.includes('attachment-3'))).toBe(false);
  fireEvent.click(within(card).getByText('attachment.pdf'));
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect((download.mock.contexts[0] as HTMLAnchorElement).download).toBe(
    'attachment.pdf'
  );
  expect(calls.at(-1)).toContain(
    '/attachments/attachment-3?integrationId=channel&download=1'
  );
  expect(calls.join()).not.toMatch(/attachment-[4-7]/);
  fireEvent.click(await screen.findByRole('button', { name: 'Video' }));
  fireEvent.click(
    within(
      await screen.findByRole('dialog', { name: 'Attachments' })
    ).getByRole('button', { name: 'Download' })
  );
  await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
  expect(calls.at(-1)).toContain(
    '/attachments/attachment-1?integrationId=channel&download=1'
  );
});

it('zooms the displayed photo with the wheel, double-click and keyboard and resets from the percentage', async () => {
  drawer();
  fireEvent.click(await screen.findByRole('button', { name: 'Image' }));
  const dialog = await screen.findByRole('dialog', { name: 'Attachments' });
  const view = within(dialog);
  const image = await view.findByRole('img');
  fireEvent.wheel(image, { deltaY: -100, clientX: 32, clientY: 64 });
  expect(view.getByText(/%$/).textContent).not.toBe('100%');
  fireEvent.click(view.getByText(/%$/));
  fireEvent.doubleClick(image, { clientX: 32, clientY: 64 });
  expect(view.getByText('200%')).toBeTruthy();
  fireEvent.keyDown(dialog, { key: '-' });
  expect(view.getByText('150%')).toBeTruthy();
  fireEvent.keyDown(dialog, { key: '+' });
  expect(view.getByText('200%')).toBeTruthy();
});

it('replaces a broken CDN thumbnail with an expired label without requesting a copy', async () => {
  const { calls } = drawer(true);
  const button = await screen.findByRole('button', { name: 'Image' });
  const img = await within(button).findByRole('img');
  expect(img.getAttribute('src')).toBe('https://scontent.xx.fbcdn.net/photo');
  fireEvent.error(img);
  expect(screen.queryByRole('button', { name: 'Image' })).toBeNull();
  // One API-expired attachment is also present in the fixture.
  expect(screen.getAllByText('[Source expired]')).toHaveLength(2);
  expect(calls.filter((path) => path.includes('attachment-0'))).toEqual([
    expect.stringMatching(/&preview=1$/),
  ]);
});

it.each(['allowed', 'cors', 'expired'] as const)(
  'keeps remote downloads on the CDN when the response is %s',
  async (outcome) => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const { calls } = drawer(true, outcome);
    fireEvent.click(await screen.findByRole('button', { name: 'Image' }));
    const dialog = await screen.findByRole('dialog', { name: 'Attachments' });
    const download = within(dialog).getByRole('button', { name: 'Download' });
    fireEvent.click(download);
    if (outcome === 'allowed') {
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
    } else if (outcome === 'expired') {
      expect(await within(dialog).findByText('[Source expired]')).toBeTruthy();
      expect(
        within(dialog).queryByRole('button', { name: 'Download' })
      ).toBeNull();
      expect(screen.queryByRole('button', { name: 'Image' })).toBeNull();
    } else {
      expect(
        await within(dialog).findByText('[Attachment unavailable]')
      ).toBeTruthy();
      expect(within(dialog).getByRole('img')).toBeTruthy();
    }
    expect(click).toHaveBeenCalledTimes(outcome === 'allowed' ? 1 : 0);
    expect(calls).toContain('https://scontent.xx.fbcdn.net/photo');
    expect(
      calls
        .filter((path) => path.includes('attachment-0'))
        .every((path) => path.endsWith('&preview=1'))
    ).toBe(true);
  }
);

it('uses natural aspect ratio bounds for photos and transparent compact sizing for sticker attachments', async () => {
  const row = {
    id: 'conversation',
    name: 'Alex',
    platform: 'facebook',
    version: '1',
    unreadCount: 0,
    correspondentId: '123',
    lastActivityAt: new Date().toISOString(),
  };
  const messages = [
    {
      id: 'photo-msg',
      version: '1',
      direction: 'inbound',
      type: 'image',
      occurredAt: new Date(1000).toISOString(),
      attachments: [
        {
          id: 'att-photo',
          ordinal: 0,
          kind: 'image',
          mimeType: 'image/png',
          state: 'stored',
        },
      ],
    },
    {
      id: 'sticker-msg',
      version: '1',
      direction: 'inbound',
      type: 'sticker',
      occurredAt: new Date(2000).toISOString(),
      attachments: [
        {
          id: 'att-sticker',
          ordinal: 0,
          kind: 'image',
          mimeType: 'image/png',
          state: 'stored',
        },
      ],
    },
  ];
  vi.stubGlobal('fetch', async (path: string) => {
    if (!path.includes('attachments/'))
      return Response.json({
        messages,
        conversation: row,
        version: '1',
        checkpoint: 'x',
      });
    return new Response('media', { headers: { 'content-type': 'image/png' } });
  });
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:image/png');
      static revokeObjectURL = vi.fn();
    }
  );
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <ConversationDrawer
        id={row.id}
        catalog={[]}
        refresh={vi.fn()}
        row={row}
        version="1"
        integrationId="channel"
        invalidate={vi.fn()}
        opener={document.createElement('button')}
        close={vi.fn()}
      />
    </SWRConfig>
  );
  const buttons = await screen.findAllByRole('button', { name: 'Image' });
  expect(buttons).toHaveLength(2);
  const [photoBtn, stickerBtn] = buttons;
  expect(photoBtn.className).not.toContain('h-36');
  expect(photoBtn.className).not.toContain('w-60');
  expect(photoBtn.querySelector('span')?.className).toContain('min-h-0');
  expect(photoBtn.querySelector('span')?.className).toContain(
    'overflow-hidden'
  );
  const photoImg = await within(photoBtn).findByRole('img');
  expect(photoImg.className).toContain('object-contain');
  expect(photoImg.className).not.toContain('object-cover');
  expect(photoImg.className).not.toContain('min-h-[64px]');
  expect(photoImg.className).not.toContain('min-w-[80px]');
  expect(stickerBtn.className).toContain('bg-transparent');
  const stickerImg = await within(stickerBtn).findByRole('img');
  expect(stickerImg.className).toContain('max-h-28');
  expect(stickerImg.className).toContain('max-w-28');
  expect(stickerImg.className).toContain('object-contain');
});
