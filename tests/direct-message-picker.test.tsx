// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import {
  useVariables,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';
import {
  ReplyComposer,
  useReplyWindow,
  type ReplyPolicy,
} from '@gitroom/frontend/components/direct-messages/reply.composer';
import i18next from '@gitroom/react/translation/i18next';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const png = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg=='
  ),
  (c) => c.charCodeAt(0)
);

function EnabledInbox({ children }: PropsWithChildren) {
  return (
    <VariableContextComponent
      {...useVariables()}
      directMessages
      directMessagesAutomations
    >
      {children}
    </VariableContextComponent>
  );
}

async function composer(
  platform = 'facebook',
  send?: (item: any) => Promise<Response>,
  checkImages: () => Promise<Response> = async () => observation(true),
  canReply = true
) {
  await i18next.changeLanguage('en');
  const policy: ReplyPolicy = {
    ...(platform === 'tiktok-business' && {
      quotaPhase: 'active',
      remainingQuota: 1,
    }),
    serverTime: new Date().toISOString(),
    eligibility: {
      allowed: true,
      reason: null,
      deadline: new Date(Date.now() + 60000).toISOString(),
    },
    capabilities: { send: true },
  };
  const uploaded: string[] = [];
  const sent: any[] = [];
  const revoke = vi.fn();
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (init?.method !== 'POST') throw Error('Unexpected request to ' + url);
    if (
      url ===
      '/direct-messages/conversations/test/image-capability?integrationId=chosen'
    )
      return checkImages();
    if (
      url === '/direct-messages/conversations/test/uploads?integrationId=chosen'
    ) {
      const file = (init.body as FormData).get('file') as File;
      uploaded.push(file.name);
      return Response.json(
        { uploadId: 'draft-' + uploaded.length },
        { status: 201 }
      );
    }
    if (
      url !==
      '/direct-messages/conversations/test/messages?integrationId=chosen'
    )
      throw Error('Unexpected request');
    const item = JSON.parse(String(init.body));
    sent.push(item);
    if (send) return send(item);
    return Response.json({
      ...policy,
      message: { id: 'message-' + sent.length, sendState: 'accepted' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL(file: File) {
        return 'blob:' + file.name;
      }
      static revokeObjectURL = revoke;
    }
  );
  // A send can close the reply window before the next inbox event arrives.
  function Thread({ snapshot }: { snapshot: ReplyPolicy }) {
    const reply = useReplyWindow(snapshot);
    return (
      <ReplyComposer
        platform={platform}
        integrationId="chosen"
        conversationId="test"
        reply={reply}
        onReviewUnknown={() => {}}
        onResult={(next) =>
          rerender(<Thread snapshot={{ ...next, observedAt: Date.now() }} />)
        }
      />
    );
  }
  const view = (
    permitted: boolean,
    capability: Partial<ReplyPolicy['capabilities']> = {}
  ) => (
    <Thread
      snapshot={{
        ...policy,
        observedAt: Date.now(),
        ...(!permitted && { remainingQuota: 0 }),
        capabilities: { ...policy.capabilities, ...capability },
      }}
    />
  );
  const { unmount, rerender } = render(view(canReply), {
    wrapper: EnabledInbox,
  });
  const refresh = (
    enabled: boolean,
    capability?: Partial<ReplyPolicy['capabilities']>
  ) => rerender(view(enabled, capability));
  const pick = (...files: File[]) =>
    fireEvent.change(
      screen.getByLabelText('Attachments', { selector: 'input' }),
      { target: { files } }
    );
  const submit = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  return {
    fetch,
    sent,
    uploaded,
    revoke,
    pick,
    submit,
    unmount,
    policy,
    refresh,
  };
}

it('dismisses the attachment hint when the picker opens, even if no file is selected', async () => {
  await composer();
  const button = screen.getByRole('button', { name: 'Attachments' });
  const input = screen.getByLabelText('Attachments', { selector: 'input' });
  const open = vi.fn();
  input.addEventListener('click', open);
  fireEvent.mouseEnter(button);
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
  expect(button.getAttribute('data-tooltip-hidden')).toBe('true');
  fireEvent.mouseLeave(button);
  fireEvent.mouseEnter(button);
  expect(button.getAttribute('data-tooltip-hidden')).toBe('false');
  fireEvent.click(button);
  fireEvent.focus(button);
  expect(button.getAttribute('data-tooltip-hidden')).toBe('false');
});

it('previews mixed selections, explains invalid files, and sends each valid item once after a double click', async () => {
  const { pick, fetch, uploaded, sent, revoke, submit } = await composer();
  expect(
    screen.getByRole('button', {
      name: 'Attachments',
      description: /JPG \/ PNG \/ GIF · 8 MB[\s\S]*PDF · 25 MB/,
    })
  ).toBeTruthy();
  pick(
    new File([png], 'photo.png', { type: 'image/png' }),
    new File([png], 'fake.jpg', { type: 'image/jpeg' }),
    new File([new Uint8Array(8388609)], 'too-big.gif', { type: 'image/gif' }),
    new File(['no'], 'document.html', { type: 'text/html' }),
    new File(['%PDF-1.7'], 'price.pdf', { type: 'application/pdf' })
  );
  expect((await screen.findByAltText('photo.png')).getAttribute('src')).toBe(
    'blob:photo.png'
  );
  expect(await screen.findByText(/does not match/i)).toBeTruthy();
  expect(screen.getByText(/Maximum file size · 8 MB/)).toBeTruthy();
  expect(screen.getByText(/unsupported/i)).toBeTruthy();
  expect(screen.getByText('price.pdf')).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'See these' },
  });
  // The PDF name appears before its contents finish validating.
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement)
        .disabled
    ).toBe(false)
  );
  submit();
  submit();
  await waitFor(() => expect(sent).toHaveLength(3));
  expect(uploaded).toEqual(['photo.png', 'price.pdf']);
  expect(sent).toMatchObject([
    { text: 'See these' },
    { uploadId: 'draft-1' },
    { uploadId: 'draft-2' },
  ]);
  expect(new Set(sent.map((item) => item.clientIdempotencyKey)).size).toBe(3);
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:photo.png'));
  expect(screen.getByText('fake.jpg')).toBeTruthy();
});

it('offers the first-party Like sticker separately from emoji on Page and preserves a lost request key', async () => {
  let first = true;
  const { submit, sent, unmount, policy } = await composer(
    'facebook',
    async () => {
      if (first) {
        first = false;
        throw Error('interrupted');
      }
      return Response.json({
        ...policy,
        message: { id: 'like', sendState: 'accepted' },
      });
    }
  );
  expect(screen.queryByRole('button', { name: 'Like sticker' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Emoji' }));
  const add = screen.getByRole('button', { name: 'Like sticker' });
  fireEvent.click(add);
  expect(sent).toHaveLength(0);
  submit();
  await screen.findByRole('alert');
  submit();
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[0]).toEqual({
    clientIdempotencyKey: expect.any(String),
    stickerId: '369239263222822',
  });
  expect(sent[1]).toEqual(sent[0]);
  unmount();
  await composer('instagram');
  fireEvent.click(screen.getByRole('button', { name: 'Emoji' }));
  expect(screen.queryByRole('button', { name: 'Like sticker' })).toBeNull();
});

it('cancels remaining files when the merchant leaves and releases the temporary preview URLs', async () => {
  const { pick, submit, unmount, revoke, uploaded, sent } = await composer(
    'instagram-standalone',
    async () => {
      unmount();
      return Response.json({
        eligibility: { allowed: true },
        message: { id: 'old' },
      });
    }
  );
  pick(
    ...['first', 'second'].map(
      (name) => new File([png], name, { type: 'image/png' })
    )
  );
  await screen.findByAltText('second');
  submit();
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:second'));
  expect(uploaded).toEqual(['first']);
  expect(sent).toHaveLength(1);
});

it('shows translated type and size guidance for a mixed Chinese selection without uploading', async () => {
  const { fetch } = await composer('instagram');
  await act(async () => {
    await i18next.changeLanguage('zh');
  });
  const field = screen.getByLabelText('附件', { selector: 'input' });
  fireEvent.change(field, {
    target: {
      files: [
        new File(['%PDF-1.7'], 'too-big.pdf', { type: 'application/pdf' }),
        new File([png], 'wrong.gif', { type: 'image/gif' }),
        new File(['test'], 'text.txt', { type: 'text/plain' }),
      ].map((file) => {
        if (file.name === 'too-big.pdf')
          Object.defineProperty(file, 'size', { value: 25 * 1024 * 1024 + 1 });
        return file;
      }),
    },
  });
  expect(await screen.findByText('文件内容与类型不符')).toBeTruthy();
  expect(screen.getByText('不支持该文件类型')).toBeTruthy();
  expect(screen.getByText('文件大小上限 · 25 MB')).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it('shows the updated permission reason from a rejected private upload and stops the selection', async () => {
  const { fetch, pick, submit, sent } = await composer();
  fetch.mockResolvedValueOnce(
    Response.json(
      {
        reason: 'missing_consent',
        serverTime: new Date().toISOString(),
        eligibility: {
          allowed: false,
          reason: 'missing_consent',
          deadline: null,
        },
      },
      { status: 403 }
    )
  );
  pick(
    new File([png], 'a', { type: 'image/png' }),
    new File([png], 'b', { type: 'image/png' })
  );
  await screen.findByAltText('b');
  submit();
  expect(
    await screen.findByText(/Messaging permission required/i)
  ).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(sent).toEqual([]);
});

const observation = (imageAllowed: boolean | null) =>
  Response.json({
    imageAllowed,
    imageObservedAt: '2026-12-01T12:34:56.000Z',
    conversationType: 'STRANGER',
  });

it('defers the opening image check until TikTok replies are permitted', async () => {
  const { fetch, refresh } = await composer(
    'tiktok-business',
    undefined,
    undefined,
    false
  );
  const attachment = screen.getByRole('button', {
    name: 'Attachments',
  }) as HTMLButtonElement;
  expect(attachment.disabled).toBe(true);
  expect(attachment.hasAttribute('aria-busy')).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  refresh(true, { send: false });
  expect(fetch).not.toHaveBeenCalled();
  refresh(true);
  await waitFor(() => expect(attachment.disabled).toBe(false));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('automatically checks an open TikTok conversation once and checks again before uploading', async () => {
  let finish!: (response: Response) => void;
  const { fetch, pick, submit, uploaded, sent, refresh } = await composer(
    'tiktok-business',
    undefined,
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
  );
  const button = screen.getByRole('button', {
    name: 'Attachments',
  }) as HTMLButtonElement;
  const path =
    '/direct-messages/conversations/test/image-capability?integrationId=chosen';
  expect(
    screen.queryByRole('button', { name: 'Check image access' })
  ).toBeNull();
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(button.parentElement?.tabIndex).toBe(0);
  expect(
    screen.getByRole('button', {
      name: 'Attachments',
      description: /Checking image access[\s\S]*JPG \/ PNG · 3 MB/,
    })
  ).toBe(button);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(fetch.mock.calls[0][0]).toBe(path);
  expect(fetch.mock.calls[0][1].method).toBe('POST');
  fireEvent.click(screen.getByRole('button', { name: 'Emoji' }));
  expect(screen.queryByRole('button', { name: 'Like sticker' })).toBeNull();
  await act(async () => finish(observation(true)));
  await waitFor(() => expect(button.disabled).toBe(false));
  // A probe's own SSE update and ordinary quota changes do not issue another POST.
  refresh(true, {
    imageAllowed: true,
    imageObservedAt: '2026-12-01T12:34:56.000Z',
  });
  refresh(false);
  refresh(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(button.getAttribute('data-tooltip-content')).toContain(
    new Date('2026-12-01T12:34:56.000Z').toLocaleString('en')
  );
  expect(
    screen
      .getByLabelText('Attachments', { selector: 'input' })
      .getAttribute('accept')
  ).toBe('image/jpeg,image/png');
  const limit = 3 * 1024 * 1024;
  const bytes = new Uint8Array(limit);
  bytes.set(png);
  pick(
    new File([bytes], 'valid.png', { type: 'image/png' }),
    new File([bytes, 'x'], 'large.png', { type: 'image/png' }),
    new File([png], 'fake.jpg', { type: 'image/jpeg' }),
    new File(['GIF89a'], 'animated.gif', { type: 'image/gif' })
  );
  await screen.findByAltText('valid.png');
  await screen.findByText(/does not match/i);
  expect(screen.getByText(/Maximum file size · 3 MB/i)).toBeTruthy();
  expect(screen.getByText(/unsupported file type/i)).toBeTruthy();
  fetch.mockResolvedValueOnce(observation(null));
  submit();
  await screen.findByRole('button', {
    name: 'Attachments',
    description: /Image access unknown/,
  });
  expect(button.disabled).toBe(true);
  expect(uploaded).toEqual([]);
  expect(sent).toEqual([]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([path, path]);
});

it('shares an owned TikTok post independently with the original key on a lost reply', async () => {
  let first = true;
  const { fetch, sent, uploaded, policy } = await composer(
    'tiktok-business',
    async () => {
      if (first) {
        first = false;
        throw Error('interrupted');
      }
      return Response.json({
        ...policy,
        message: { id: 'shared', sendState: 'accepted' },
      });
    }
  );
  const input = screen.getByRole('textbox') as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: 'Keep this draft' } });
  const ownPostId = '7211100022233344455';
  fetch.mockResolvedValueOnce(
    Response.json({
      posts: [
        { id: ownPostId, title: 'Winter coats', selection: 'selection-1' },
      ],
    })
  );
  fireEvent.click(screen.getByRole('button', { name: 'My posts' }));
  expect(screen.getByRole('dialog', { name: 'My posts' })).toBeTruthy();
  const option = await screen.findByRole('radio', { name: /Winter coats/ });
  expect(option).toBeTruthy();
  expect(fetch.mock.calls[1][0]).toBe(
    '/direct-messages/conversations/test/own-posts?integrationId=chosen'
  );
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(option);
  expect(sent).toHaveLength(0);
  const share = screen.getByRole('button', { name: 'Share post' });
  fireEvent.click(share);
  await screen.findByRole('alert');
  fireEvent.click(share);
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[0]).toEqual({
    clientIdempotencyKey: expect.any(String),
    ownPostId,
    postSelection: 'selection-1',
  });
  expect(sent[1]).toEqual(sent[0]);
  expect(input.value).toBe('Keep this draft');
  expect(uploaded).toEqual([]);
});

it('keeps an unsent TikTok photo when text uses the last reply and rechecks after the next incoming message', async () => {
  const { fetch, sent, pick, uploaded, submit, policy, refresh } =
    await composer('tiktok-business');
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Attachments' }) as HTMLButtonElement)
        .disabled
    ).toBe(false)
  );
  pick(new File([png], 'single.png', { type: 'image/png' }));
  await screen.findByAltText('single.png');
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Last reply' },
  });
  fetch.mockResolvedValueOnce(
    Response.json({
      ...policy,
      remainingQuota: 0,
      eligibility: {
        allowed: false,
        reason: 'quota_exhausted',
        deadline: null,
      },
      message: { id: 'text', sendState: 'accepted' },
    })
  );
  submit();
  await waitFor(() =>
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('')
  );
  expect(uploaded).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(2);
  const last = JSON.parse(String(fetch.mock.calls[1][1].body));
  expect(last).toEqual({
    text: 'Last reply',
    clientIdempotencyKey: expect.any(String),
  });
  expect(await screen.findByText(/when the countdown ends/i)).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')
  ).toBe(true);
  expect(screen.getByAltText('single.png')).toBeTruthy();
  refresh(true);
  expect(
    screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')
  ).toBe(false);
  fetch.mockResolvedValueOnce(observation(true));
  submit();
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(uploaded).toEqual(['single.png']);
  expect(sent[0]).toEqual({
    uploadId: 'draft-1',
    clientIdempotencyKey: expect.any(String),
  });
  expect(sent[0].clientIdempotencyKey).not.toEqual(last.clientIdempotencyKey);
});

it('explains denied TikTok access on the attachment control without blocking text or sharing', async () => {
  const { fetch, refresh } = await composer(
    'tiktok-business',
    undefined,
    async () => observation(false)
  );
  await act(async () => {
    await i18next.changeLanguage('zh');
  });
  const attachment = await screen.findByRole('button', {
    name: '附件',
    description: /此会话无法发送图片/,
  });
  const filePicker = screen.getByLabelText<HTMLInputElement>('附件', {
    selector: 'input',
  });
  expect(attachment.hasAttribute('disabled')).toBe(true);
  expect(filePicker.disabled).toBe(true);
  expect(screen.queryByRole('button', { name: '检查发图权限' })).toBeNull();
  expect(
    (screen.getByRole('button', { name: '我的帖子' }) as HTMLButtonElement)
      .disabled
  ).toBe(false);
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).disabled).toBe(
    false
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockResolvedValueOnce(observation(true));
  refresh(true, { conversationType: 'SINGLE' });
  await waitFor(() => expect(attachment.hasAttribute('disabled')).toBe(false));
  const opened = vi.fn();
  filePicker.addEventListener('click', opened);
  fireEvent.click(attachment);
  expect(opened).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  [409, 'image_unknown', true],
  [403, 'missing_consent', false],
  [429, 'throttled', false],
] as const)(
  'handles a newer image observation after HTTP %s (%s)',
  async (status, reason, canAttach) => {
    const { refresh, fetch } = await composer(
      'tiktok-business',
      undefined,
      async () =>
        Response.json(
          {
            reason,
            serverTime: new Date().toISOString(),
            eligibility:
              status === 403
                ? { allowed: false, reason, deadline: null }
                : {
                    allowed: true,
                    reason: null,
                    deadline: new Date(Date.now() + 60000).toISOString(),
                  },
          },
          { status }
        )
    );
    const button = screen.getByRole('button', {
      name: 'Attachments',
    }) as HTMLButtonElement;
    await waitFor(() => expect(button.hasAttribute('aria-busy')).toBe(false));
    expect(fetch).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);
    refresh(true, {
      imageAllowed: true,
      imageObservedAt: '2026-12-02T12:34:56.000Z',
    });
    expect(button.disabled).toBe(!canAttach);
  }
);

it('keeps images disabled on network failure and retries when the conversation is reopened', async () => {
  const { unmount, fetch } = await composer(
    'tiktok-business',
    undefined,
    async () => {
      throw Error('offline');
    }
  );
  const button = screen.getByRole('button', {
    name: 'Attachments',
  }) as HTMLButtonElement;
  await screen.findByRole('button', {
    name: 'Attachments',
    description: /Reopen the conversation/,
  });
  expect(button.disabled).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  unmount();
  const reopened = await composer('tiktok-business');
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Attachments' }) as HTMLButtonElement)
        .disabled
    ).toBe(false)
  );
  expect(reopened.fetch).toHaveBeenCalledTimes(1);
});

it('appends older posts on scroll, keeps the selection and retries an interrupted page', async () => {
  let intersect: () => void;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private callback: (items: { isIntersecting: boolean }[]) => void
      ) {}
      observe() {
        intersect = () => this.callback([{ isIntersecting: true }]);
      }
      disconnect() {}
    }
  );
  const { fetch, sent } = await composer('tiktok-business');
  const first = { id: '111', title: 'First look', selection: 'selection-111' };
  const next = {
    id: '222',
    title: 'Behind the scenes',
    selection: 'selection-222',
  };
  let fail = true;
  fetch.mockImplementation(async (url: string) => {
    if (!url.includes('cursor='))
      return Response.json({ posts: [first], cursor: '1766000000000' });
    if (fail) return new Response(null, { status: 502 });
    return Response.json({ posts: [first, next] });
  });
  fireEvent.click(screen.getByRole('button', { name: 'My posts' }));
  const top = await screen.findByRole('radio', { name: /First look/ });
  fireEvent.click(top);
  await act(async () => intersect());
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect((top as HTMLInputElement).checked).toBe(true);
  expect(fetch.mock.calls[2][0]).toContain('&cursor=1766000000000');
  fail = false;
  fireEvent.click(retry);
  await screen.findByRole('radio', { name: /Behind the scenes/ });
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  expect(screen.getByRole('radio', { checked: true })).toBe(top);
  const summary = within(screen.getByRole('dialog')).getByRole('status');
  expect(summary.textContent).toContain('First look');
  const other = screen.getByRole('radio', { name: /Behind the scenes/ });
  fireEvent.click(other);
  expect(screen.getByRole('radio', { checked: true })).toBe(other);
  expect(summary.textContent).toContain('Behind the scenes');
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  expect(sent).toHaveLength(0);
});

it('identifies the selected post by caption and publication time even after scrolling past the row', async () => {
  const { fetch } = await composer('tiktok-business');
  const publishedAt = '2026-12-11T06:30:00.000Z';
  fetch.mockResolvedValueOnce(
    Response.json({
      posts: [
        {
          id: '711',
          title: 'A walk by the lake',
          publishedAt,
          selection: 'first',
        },
        { id: '712', title: '712', publishedAt, selection: 'second' },
      ],
    })
  );
  fireEvent.click(screen.getByRole('button', { name: 'My posts' }));
  fireEvent.click(await screen.findByText('A walk by the lake'));
  const summary = within(screen.getByRole('dialog')).getByRole('status');
  expect(summary.textContent).toContain('A walk by the lake');
  expect(summary.querySelector('time')?.dateTime).toBe(publishedAt);
  expect(summary.textContent).not.toContain('711');
  fireEvent.click(screen.getByRole('radio', { name: /Untitled post/ }));
  expect(summary.textContent).toContain('Untitled post');
  expect(summary.querySelector('time')?.dateTime).toBe(publishedAt);
});

it('shows the shared loading and empty states without enabling sharing', async () => {
  const { fetch } = await composer('tiktok-business');
  let resolve!: (response: Response) => void;
  fetch.mockReturnValueOnce(
    new Promise<Response>((done) => {
      resolve = done;
    })
  );
  fireEvent.click(screen.getByRole('button', { name: 'My posts' }));
  expect(await screen.findByText('Loading')).toBeTruthy();
  await act(async () => resolve(Response.json({ posts: [] })));
  expect(await screen.findByText('No posts found')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Share post' }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
