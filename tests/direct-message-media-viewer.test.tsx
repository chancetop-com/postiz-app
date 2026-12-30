// @vitest-environment jsdom
import { SWRConfig } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { ConversationDrawer } from '@gitroom/frontend/components/direct-messages/conversation.drawer';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function drawer(
  remote = false,
  download: 'allowed' | 'cors' | 'expired' = 'allowed'
) {
  const close = vi.fn();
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
        state: remote && index === 0 ? 'remote' : index < 4 ? 'stored' : kind,
      },
    ],
  }));
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.includes('&download=1')) expect(init?.cache).toBe('no-store');
    calls.push(path);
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
      });
    if (path.endsWith('&preview=1'))
      return Response.json({ url: 'https://scontent.xx.fbcdn.net/photo' });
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
        invalidate={vi.fn()}
        opener={document.createElement('button')}
        close={close}
      />
    </SWRConfig>
  );
  return { close, calls, revoke };
}

it('shows a private video frame only while visible and keeps playback in the viewer', async () => {
  const observers = new Map<Element, (visible: boolean) => void>();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private notify: (entries: { isIntersecting: boolean }[]) => void
      ) {}
      observe(target: Element) {
        observers.set(target, (visible) =>
          this.notify([{ isIntersecting: visible }])
        );
      }
      disconnect() {}
    }
  );
  const { calls, revoke } = drawer();
  const button = await screen.findByRole('button', { name: 'Video' });
  const visible = [...observers].find(([el]) => button.contains(el))![1];
  expect(calls.join()).not.toContain('attachment-1');
  visible(true);
  await waitFor(() =>
    expect(button.querySelector('video')?.getAttribute('src')).toBe(
      'blob:video/mp4#t=0.1'
    )
  );
  expect(button.querySelector('video')?.autoplay).toBe(false);
  expect(calls.at(-1)).toContain(
    '/attachments/attachment-1?integrationId=channel'
  );
  const slot = button.querySelector('span')!;
  fireEvent.loadedMetadata(button.querySelector('video')!);
  expect(slot.style.height).toBe('');
  vi.spyOn(slot, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 180, 320)
  );
  visible(false);
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:video/mp4'));
  expect(slot.style.height).toBe('320px');
  expect(slot.style.width).toBe('180px');
  visible(true);
  await waitFor(() => expect(button.querySelector('video')).toBeTruthy());
  expect(slot.style.height).toBe('320px');
  fireEvent.loadedMetadata(button.querySelector('video')!);
  expect(slot.style.height).toBe('');
});

it('opens the conversation gallery, zooms, navigates photos and videos, then dismisses only the viewer', async () => {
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
  expect(await within(log).findByText('Waiting for attachment')).toBeTruthy();
  expect(within(log).getByText('Retrying attachment transfer')).toBeTruthy();
  expect(within(log).getByText('Removed by retention policy')).toBeTruthy();
  expect(within(log).getByText('Source expired')).toBeTruthy();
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
  expect(screen.getAllByText('Source expired')).toHaveLength(2);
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
      expect(await within(dialog).findByText('Source expired')).toBeTruthy();
      expect(
        within(dialog).queryByRole('button', { name: 'Download' })
      ).toBeNull();
      expect(screen.queryByRole('button', { name: 'Image' })).toBeNull();
    } else {
      expect(
        await within(dialog).findByText('Attachment unavailable')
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
