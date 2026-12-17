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

function drawer() {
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
        state: index < 4 ? 'stored' : kind,
      },
    ],
  }));
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.includes('&download=1')) expect(init?.cache).toBe('no-store');
    calls.push(path);
    if (!path.includes('attachments/'))
      return Response.json({
        messages,
        conversation: row,
        version: '1',
        checkpoint: 'x',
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
  visible(false);
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:video/mp4'));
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
