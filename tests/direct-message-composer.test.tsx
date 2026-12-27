// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SWRConfig } from 'swr';
import type { ReplyPolicy } from '@gitroom/frontend/components/direct-messages/reply.composer';
import { ConversationDrawer } from '@gitroom/frontend/components/direct-messages/conversation.drawer';
import {
  useVariables,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';
import i18next from '@gitroom/react/translation/i18next';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const serverTime = '2026-11-01T12:34:56.000Z';
const deadline = '2026-11-01T12:34:59.000Z';
const initialConversation = {
  id: 'thread',
  platform: 'facebook',
  correspondentId: 'Ada',
  version: '1',
  lastActivityAt: serverTime,
  unreadCount: 0,
};
const policy: ReplyPolicy = {
  serverTime,
  eligibility: { allowed: true, reason: null, deadline },
  capabilities: { send: true, typing: false },
};
function Drawer({
  row,
  close,
}: {
  row: typeof initialConversation;
  close: () => void;
}) {
  return (
    <VariableContextComponent
      {...useVariables()}
      directMessages
      directMessagesAutomations
    >
      <SWRConfig value={{ provider: () => new Map() }}>
        <ConversationDrawer
          id={row.id}
          row={row}
          catalog={[]}
          refresh={() => {}}
          integrationId="shop"
          version="1"
          invalidate={() => {}}
          opener={document.createElement('button')}
          close={close}
        />
      </SWRConfig>
    </VariableContextComponent>
  );
}
type Submit = (body: unknown) => Promise<Response>;
async function openDrawer(
  post?: Submit,
  initial: ReplyPolicy = policy,
  {
    platform = 'facebook',
    typing,
    locale = 'en',
    messages = [],
    review,
  }: {
    platform?: string;
    typing?: (active: boolean) => void;
    locale?: string;
    messages?: unknown[];
    review?: { id: string; submit: Submit };
  } = {}
) {
  const row = { ...initialConversation, platform };
  await i18next.changeLanguage(locale);
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2027-10-10T01:30:00Z'));
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const route = '/direct-messages/conversations/thread';
    const query = '?integrationId=shop';
    if (url.startsWith('/direct-messages/recovery?'))
      return Response.json({ queued: false });
    if (
      platform === 'tiktok-business' &&
      url === route + '/image-capability' + query
    )
      return Response.json({ imageAllowed: true });
    if (url === route + '/typing' + query && init.method === 'POST') {
      typing?.(JSON.parse(String(init.body)).active);
      return Response.json({ sent: true });
    }
    if (
      review &&
      init.method === 'POST' &&
      url === route + '/messages/' + review.id + '/review' + query
    )
      return review.submit(JSON.parse(String(init.body)));
    if (url === route + '/messages' + query) {
      if (init.method === 'POST' && post)
        return post(JSON.parse(String(init.body)));
      if (init.method === 'POST') throw Error('Unexpected send');
      return Response.json({
        ...initial,
        conversation: row,
        messages,
        version: '1',
        hasOlder: false,
      });
    }
    throw Error('Unexpected drawer request: ' + url);
  });
  const close = vi.fn();
  await act(async () => {
    render(<Drawer row={row} close={close} />);
  });
  return close;
}

it('keeps a reply draft when the file picker is cancelled and still handles dialog cancellation', async () => {
  const close = await openDrawer();
  const draft = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: 'Still editing' } });
  const picker = document.querySelector('input[type="file"]')!;
  fireEvent(picker, new Event('cancel', { bubbles: true }));
  expect(close).not.toHaveBeenCalled();
  expect(draft.value).toBe('Still editing');
  fireEvent(
    picker.closest('dialog')!,
    new Event('cancel', { cancelable: true })
  );
  expect(close).toHaveBeenCalledOnce();
});

it('counts down from the server time despite clock skew and disables an idle composer at the deadline', async () => {
  await openDrawer();
  const input = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: 'Thanks' } });
  const send = screen.getByRole('button', {
    name: 'Send',
  }) as HTMLButtonElement;
  expect(send.disabled).toBe(false);
  const cutoff = new Date(deadline).toLocaleString('en');
  expect(screen.queryByText(cutoff)).toBeNull();
  expect(
    screen.getByText(/00:00:03/).getAttribute('data-tooltip-content')
  ).toContain(cutoff);
  await act(async () => vi.advanceTimersByTimeAsync(2999));
  expect(send.disabled).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(send.disabled).toBe(true);
  expect(input.disabled).toBe(true);
  expect(
    screen.getByText('Reply window closed').getAttribute('data-tooltip-content')
  ).toMatch(/Wait for a new message/);
  expect(screen.queryByText(/00:00:00/)).toBeNull();
  expect(screen.getByText(/reply window has closed/i)).toBeTruthy();
});

it('allows 2,000 code points, inserts emoji, and displays one canonical reply after a double click', async () => {
  let complete!: (value: Response) => void;
  let body: any;
  const post = vi.fn((payload: any) => {
    body = payload;
    return new Promise<Response>((resolve) => {
      complete = resolve;
    });
  });
  await openDrawer(post);
  const input = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  const send = screen.getByRole('button', {
    name: 'Send',
  }) as HTMLButtonElement;
  fireEvent.change(input, { target: { value: 'a'.repeat(2001) } });
  expect(send.disabled).toBe(true);
  expect(screen.getByText(/2,000/)).toBeTruthy();
  fireEvent.change(input, { target: { value: '🙂'.repeat(1999) } });
  fireEvent.click(screen.getByRole('button', { name: 'Emoji' }));
  fireEvent.click(screen.getByRole('button', { name: '👍' }));
  expect(send.disabled).toBe(false);
  fireEvent.click(send);
  fireEvent.click(send);
  await act(async () => {});
  expect(post).toHaveBeenCalledTimes(1);
  expect(body).toEqual({
    text: '🙂'.repeat(1999) + '👍',
    clientIdempotencyKey: expect.any(String),
  });
  await act(async () => {
    complete(
      Response.json({
        ...policy,
        message: {
          id: 'sent',
          version: '2',
          origin: 'manual',
          direction: 'outbound',
          sendState: 'accepted',
          acceptedAt: serverTime,
          text: body.text,
          occurredAt: serverTime,
        },
      })
    );
  });
  expect(input.value).toBe('');
  expect(screen.getByRole('log').textContent).toContain('👍');
  expect(
    screen.getByText('Unread').getAttribute('data-tooltip-content')
  ).toContain('Delivery is not confirmed');
});

it.each([
  ['missing_consent', 'Messaging permission required.'],
  [
    'read_only',
    'Read-only. You can view messages, but replies and changes are disabled.',
  ],
  ['unknown_window', 'Wait for a message from this customer.'],
  ['window_rejected', 'The platform closed this reply window.'],
  ['confirmation_pending', 'Waiting for confirmation.'],
])(
  'disables the stale composer with the latest %s guidance',
  async (reason, notice) => {
    await openDrawer(async () =>
      Response.json(
        {
          serverTime,
          reason,
          eligibility: { allowed: false, reason, deadline: null },
        },
        { status: 403 }
      )
    );
    const input = screen.getByRole('textbox', {
      name: 'Reply',
    }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'draft' } });
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    );
    expect(input.disabled).toBe(true);
    expect(input.value).toBe('draft');
    expect(screen.getByText(notice)).toBeTruthy();
  }
);

it('retains the same key after a lost response and never retries silently', async () => {
  const post = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(
      Response.json({
        ...policy,
        message: {
          origin: 'manual',
          direction: 'outbound',
          id: 'first',
          version: '2',
          text: 'Thanks',
          sendState: 'accepted',
          acceptedAt: serverTime,
          occurredAt: serverTime,
        },
      })
    );
  await openDrawer(post);
  const input = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  const send = screen.getByRole('button', { name: 'Send' });
  fireEvent.change(input, { target: { value: 'Thanks' } });
  await act(async () => fireEvent.click(send));
  expect(screen.getByText(/could not confirm/i)).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(1);
  await act(async () => fireEvent.click(send));
  expect(post.mock.calls[1][0]).toEqual(post.mock.calls[0][0]);
  expect(screen.getByText('Unread')).toBeTruthy();
});

it('coalesces a burst of edits into one short typing signal where authorized', async () => {
  const signals: boolean[] = [];
  await openDrawer(
    undefined,
    { ...policy, capabilities: { send: true, typing: true } },
    { typing: (active) => signals.push(active) }
  );
  const field = screen.getByRole('textbox', { name: 'Reply' });
  fireEvent.change(field, { target: { value: 'A' } });
  fireEvent.change(field, { target: { value: 'AB' } });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(signals).toEqual([true]);
  await act(async () => vi.advanceTimersByTimeAsync(2250));
  expect(signals).toEqual([true, false]);
});

it('labels the reply controls and deadline in the workspace language', async () => {
  await openDrawer(undefined, policy, { locale: 'zh' });
  expect(screen.getByRole('button', { name: '发送' })).toBeTruthy();
  expect(screen.getByText(/标准回复/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '表情' })).toBeTruthy();
});

it('shows the manual-only notice at the ad deadline and allows direct sending until seven days', async () => {
  const supportDeadline = '2026-11-01T12:35:03.000Z';
  const adPolicy: ReplyPolicy = {
    ...policy,
    eligibility: {
      ...policy.eligibility,
      source: 'ad',
      humanAgentDeadline: supportDeadline,
    },
  };
  const post = vi.fn(async () =>
    Response.json({
      serverTime: deadline,
      eligibility: {
        allowed: true,
        reason: null,
        source: 'human_agent',
        deadline: supportDeadline,
      },
      capabilities: { send: true, humanAgent: true },
      message: {
        id: 'manual',
        text: 'Here is your receipt.',
        tag: 'HUMAN_AGENT',
        version: '2',
        occurredAt: deadline,
        direction: 'outbound',
        origin: 'manual',
        sendState: 'accepted',
        acceptedAt: deadline,
      },
    })
  );
  await openDrawer(post, adPolicy);
  const input = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  const send = screen.getByRole('button', {
    name: 'Send',
  }) as HTMLButtonElement;
  fireEvent.change(input, { target: { value: 'Receipt' } });
  const notice =
    'Human Agent · Manual replies only. Promotional messages are not allowed.';
  expect(screen.getByText(/Ad reply window · 00:00:03/)).toBeTruthy();
  expect(screen.queryByText(notice)).toBeNull();
  expect(send.disabled).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByText(/Human Agent · 00:00:04/)).toBeTruthy();
  expect(screen.getByText(notice)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(send.disabled).toBe(false);
  fireEvent.change(input, { target: { value: 'Here is your receipt.' } });
  expect(send.disabled).toBe(false);
  expect(post).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(send));
  expect(post).toHaveBeenCalledWith({
    text: 'Here is your receipt.',
    inquiryAnswer: true,
    clientIdempotencyKey: expect.any(String),
  });
  expect(screen.getByRole('log').textContent).toContain('Human Agent');
  await act(async () => vi.advanceTimersByTimeAsync(4000));
  expect(input.disabled).toBe(true);
  expect(screen.queryByText(notice)).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it('keeps a draft when the window changes in flight and only retries on a new manual send', async () => {
  const changed = {
    ...policy,
    eligibility: { ...policy.eligibility, source: 'human_agent' },
  };
  const post = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ ...changed, reason: 'support_required' }, { status: 400 })
    )
    .mockResolvedValueOnce(
      Response.json({
        ...changed,
        message: {
          id: 'manual-after-rollover',
          text: 'Your receipt is ready.',
          tag: 'HUMAN_AGENT',
          occurredAt: serverTime,
          version: '2',
          direction: 'outbound',
          origin: 'manual',
          sendState: 'accepted',
        },
      })
    );
  await openDrawer(post, policy, { platform: 'instagram' });
  const input = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: 'Your receipt is ready.' } });
  await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
  expect(post).toHaveBeenCalledTimes(1);
  const original = post.mock.calls[0][0];
  expect(original).not.toHaveProperty('inquiryAnswer');
  expect(screen.getByRole('alert').textContent).toContain(
    'The reply window changed'
  );
  expect(input.value).toBe('Your receipt is ready.');
  expect(screen.queryByRole('checkbox')).toBeNull();
  await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenLastCalledWith({ ...original, inquiryAnswer: true });
  expect(input.value).toBe('');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('explains a rejected Human Agent reply in the workspace language and stops queued items without locking the composer', async () => {
  const supportPolicy: ReplyPolicy = {
    ...policy,
    eligibility: { ...policy.eligibility, source: 'human_agent' },
  };
  const post = vi.fn(async () =>
    Response.json({
      serverTime,
      eligibility: {
        allowed: true,
        reason: null,
        source: 'human_agent',
        deadline,
      },
      capabilities: { send: true, humanAgent: true },
      message: {
        id: 'failed-human-agent',
        text: '已为您补寄。',
        tag: 'HUMAN_AGENT',
        version: '2',
        occurredAt: serverTime,
        direction: 'outbound',
        origin: 'manual',
        sendState: 'failed',
        attempt: 1,
        failureReason: 'human_agent_rejected',
      },
    })
  );
  await openDrawer(post, supportPolicy, { locale: 'zh' });
  expect(
    screen.getByText('人工客服 · 仅限人工回复，禁止发送推广内容。')
  ).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  const input = screen.getByRole('textbox', {
    name: '回复',
  }) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: '已为您补寄。' } });
  fireEvent.click(screen.getByRole('button', { name: '表情' }));
  fireEvent.click(screen.getByRole('button', { name: '点赞贴纸' }));
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
  );
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith({
    text: '已为您补寄。',
    inquiryAnswer: true,
    clientIdempotencyKey: expect.any(String),
  });
  expect(screen.getByText(/Meta 已拒绝人工客服权限/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
  expect(input.value).toBe('');
  expect(input.disabled).toBe(false);
  expect(screen.getByRole('button', { name: '移除' })).toBeTruthy();
});

it('switches a TikTok draft to the additional allowance at expiry without another event', async () => {
  const active: ReplyPolicy = {
    ...policy,
    quotaPhase: 'active',
    remainingQuota: 4,
    inactiveQuota: 3,
  };
  const post = vi.fn(async () =>
    Response.json({
      ...policy,
      quotaPhase: 'inactive',
      remainingQuota: 0,
      eligibility: {
        allowed: false,
        reason: 'quota_exhausted',
        deadline: null,
      },
      message: {
        id: 'reply',
        version: '2',
        direction: 'outbound',
        origin: 'manual',
        sendState: 'accepted',
        acceptedAt: deadline,
        occurredAt: deadline,
        text: 'Sent',
      },
    })
  );
  await openDrawer(post, active, { platform: 'tiktok-business' });
  const input = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  const send = screen.getByRole('button', {
    name: 'Send',
  }) as HTMLButtonElement;
  expect(screen.getByText(/Replies left · 4 \/ 10/)).toBeTruthy();
  const cutoff = new Date(deadline).toLocaleString('en');
  expect(screen.queryByText(cutoff)).toBeNull();
  expect(
    screen.getByText(/00:00:03/).getAttribute('data-tooltip-content')
  ).toContain(cutoff);
  const text = '🙂'.repeat(5999) + ' ';
  fireEvent.change(input, { target: { value: text + ' ' } });
  expect(send.disabled).toBe(true);
  expect(screen.getByText(/6,000/)).toBeTruthy();
  fireEvent.change(input, { target: { value: text } });
  expect(send.disabled).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(screen.queryByText(/Replies left · 4/)).toBeNull();
  expect(screen.getByText(/Additional replies left · 3 \/ 3/)).toBeTruthy();
  expect(send.disabled).toBe(false);
  await act(async () => fireEvent.click(send));
  expect(post).toHaveBeenCalledWith({
    text,
    clientIdempotencyKey: expect.any(String),
  });
  expect(input.disabled).toBe(true);
  expect(screen.getByText(/Additional replies left · 0/)).toBeTruthy();
  expect(screen.getByText(/No replies left/)).toBeTruthy();
});

it('explains exhausted TikTok replies and unlocks the additional allowance on the server clock', async () => {
  const empty: ReplyPolicy = {
    ...policy,
    eligibility: {
      ...policy.eligibility,
      allowed: false,
      reason: 'quota_exhausted',
    },
    quotaPhase: 'active',
    remainingQuota: 0,
    inactiveQuota: 3,
  };
  await openDrawer(undefined, empty, {
    platform: 'tiktok-business',
    locale: 'zh',
  });
  const input = screen.getByRole('textbox', {
    name: '回复',
  }) as HTMLTextAreaElement;
  expect(input.disabled).toBe(true);
  expect(screen.getByText(/倒计时结束后可再回复 3 条/)).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(input.disabled).toBe(false);
  expect(screen.getByText(/剩余追加回复 · 3/)).toBeTruthy();
});

it('offers in-place retry only for the failed manual item and marks read only with evidence', async () => {
  const base = {
    direction: 'outbound',
    origin: 'manual',
    occurredAt: serverTime,
    version: '1',
    attempt: 1,
    sendState: 'failed',
    failureReason: 'platform_rejected',
  };
  const original = { ...base, text: 'My answer', id: 'original' };
  const post = vi.fn().mockResolvedValue(
    Response.json({
      ...policy,
      message: {
        ...original,
        sendState: 'accepted',
        attempt: 2,
        version: '2',
        acceptedAt: serverTime,
        readAt: deadline,
        failureReason: null,
      },
    })
  );
  await openDrawer(post, policy, {
    messages: [
      original,
      {
        ...base,
        id: 'automated',
        text: 'Automatic',
        origin: 'commentAutomation',
      },
      {
        ...base,
        id: 'waiting',
        text: 'Waiting',
        sendState: 'sending',
        failureReason: 'confirmation_pending',
      },
      {
        ...base,
        id: 'accepted',
        text: 'Received',
        sendState: 'accepted',
        failureReason: null,
        acceptedAt: serverTime,
        deliveredAt: deadline,
      },
    ],
  });
  expect(
    screen.getByText('Unread').getAttribute('data-tooltip-content')
  ).toContain(new Date(deadline).toLocaleString('en'));
  expect(screen.queryByText('Read')).toBeNull();
  expect(
    screen
      .getByRole('img', { name: 'Failed to send' })
      .getAttribute('data-tooltip-content')
  ).toBe('Failed to send');
  const retry = screen.getByRole('button', { name: 'Retry' });
  await act(async () => {
    fireEvent.click(retry);
    fireEvent.click(retry);
  });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith({
    retryMessageId: 'original',
    expectedAttempt: 1,
  });
  expect(screen.getByText('Read')).toBeTruthy();
  expect(screen.queryByRole('img', { name: 'Failed to send' })).toBeNull();
  expect(screen.getAllByText('My answer')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it('marks a throttled reply even without a retry attempt and leaves pending replies unmarked', async () => {
  const base = {
    direction: 'outbound',
    origin: 'manual',
    occurredAt: serverTime,
    version: '1',
  };
  await openDrawer(vi.fn(), policy, {
    messages: [
      {
        ...base,
        id: 'throttled',
        text: 'Try later',
        sendState: 'failed',
        failureReason: 'throttled',
      },
      { ...base, id: 'queued', text: 'Sending', sendState: 'pending' },
      {
        ...base,
        id: 'checking',
        text: 'Checking',
        sendState: 'sending',
        failureReason: 'confirmation_pending',
      },
    ],
  });
  const indicator = screen.getByRole('img', { name: 'Failed to send' });
  expect(indicator.parentElement?.textContent).toBe('Try later');
  expect(indicator.closest('[role="status"]')).toBeNull();
  expect(screen.getByText(/limiting requests/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(screen.queryByText('Unread')).toBeNull();
});

it('allows a manual Human Agent retry without a checkbox and applies a denial to the drawer', async () => {
  const support: ReplyPolicy = {
    ...policy,
    eligibility: { ...policy.eligibility, source: 'human_agent' },
  };
  const post = vi.fn().mockResolvedValue(
    Response.json(
      {
        serverTime,
        reason: 'missing_consent',
        eligibility: {
          allowed: false,
          reason: 'missing_consent',
          deadline: null,
        },
      },
      { status: 403 }
    )
  );
  const failed = {
    id: 'failed',
    text: '个人答复',
    direction: 'outbound',
    origin: 'manual',
    occurredAt: serverTime,
    version: '1',
    attempt: 2,
    sendState: 'failed',
    failureReason: 'platform_rejected',
  };
  await openDrawer(post, support, {
    locale: 'zh',
    messages: [
      failed,
      {
        ...failed,
        id: 'read',
        sendState: 'accepted',
        acceptedAt: serverTime,
        readAt: serverTime,
        failureReason: null,
      },
    ],
  });
  const retry = screen.getByRole('button', {
    name: '重试',
  }) as HTMLButtonElement;
  expect(screen.getByText('已读')).toBeTruthy();
  expect(screen.getByRole('img', { name: '发送失败' })).toBeTruthy();
  expect(retry.disabled).toBe(false);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(
    screen.getByText('人工客服 · 仅限人工回复，禁止发送推广内容。')
  ).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(retry));
  expect(post).toHaveBeenCalledWith({
    retryMessageId: 'failed',
    expectedAttempt: 2,
    inquiryAnswer: true,
  });
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).disabled).toBe(
    true
  );
});

it('requires Instagram inspection and a deliberate decision after the server deadline, without sending', async () => {
  const attempt = {
    id: 'original',
    origin: 'manual',
    direction: 'outbound',
    text: 'Old reply',
    attempt: 1,
    failureReason: 'confirmation_pending',
    sendState: 'sending',
    occurredAt: '2026-11-01T12:33:59.000Z',
    version: '1',
  };
  const post = vi.fn().mockResolvedValue(
    Response.json({
      ...policy,
      message: {
        ...attempt,
        version: '2',
        failureReason: 'confirmation_closed',
        sendState: null,
        reviewedAt: deadline,
      },
    })
  );
  const initial = {
    ...policy,
    eligibility: { allowed: false, reason: 'confirmation_pending', deadline },
    instagramReview: {
      messageId: 'original',
      attempt: 1,
      attemptedAt: attempt.occurredAt,
      availableAt: deadline,
      canCloseUnconfirmed: true,
      text: attempt.text,
      echoes: [{ id: 'e', occurredAt: serverTime }],
    },
  };
  const send = vi.fn();
  await openDrawer(send, initial, {
    platform: 'instagram',
    messages: [attempt],
    review: { id: 'original', submit: post },
  });
  expect(screen.queryByRole('button', { name: 'Save review' })).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  const button = screen.getByRole('button', {
    name: 'Save review',
  }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(
    screen.getByLabelText(/I checked this conversation on Instagram/)
  );
  expect(button.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/Close without confirming delivery/));
  await act(async () => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(post.mock.calls).toEqual([
    [{ checkedInstagram: true, expectedAttempt: 1, echoId: null }],
  ]);
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText(/Reviewed. Delivery unconfirmed/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it.each([
  ['instagram', 'Instagram', 'checkedInstagram'],
  ['tiktok-business', 'TikTok', 'checkedTikTok'],
] as const)(
  'links a verified %s echo and displays the accepted reply',
  async (platform, label, check) => {
    const review = {
      messageId: 'original',
      attempt: 2,
      attemptedAt: '2026-11-01T12:33:56.000Z',
      availableAt: serverTime,
      canCloseUnconfirmed: false,
      text: 'OK',
      echoes: [{ id: 'echo', occurredAt: serverTime }],
    };
    const tiktok = platform === 'tiktok-business';
    const ready: ReplyPolicy = tiktok
      ? {
          ...policy,
          quotaPhase: 'inactive',
          remainingQuota: 2,
          eligibility: { allowed: true, reason: null, deadline: null },
        }
      : policy;
    const submit = vi.fn(async () =>
      Response.json({
        ...ready,
        message: {
          id: 'original',
          version: '2',
          direction: 'outbound',
          origin: 'manual',
          text: 'OK',
          sendState: 'accepted',
          occurredAt: serverTime,
          acceptedAt: serverTime,
        },
      })
    );
    const send = vi.fn();
    await openDrawer(
      send,
      {
        ...ready,
        eligibility: {
          ...ready.eligibility,
          allowed: false,
          reason: 'confirmation_pending',
        },
        ...(tiktok ? { tiktokReview: review } : { instagramReview: review }),
      },
      { platform, locale: 'zh', review: { id: 'original', submit } }
    );
    expect(screen.queryByLabelText(/结束核对/)).toBeNull();
    fireEvent.click(
      screen.getByLabelText(new RegExp('我已在 ' + label + ' 核对此会话'))
    );
    const save = screen.getByRole('button', {
      name: '保存核对结果',
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/我已核实对应的已发消息/));
    await act(async () => fireEvent.click(save));
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      [check]: true,
      expectedAttempt: 2,
      echoId: 'echo',
    });
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText('未读')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  }
);

it.each(['TikTok', 'Instagram'])(
  'can finish the %s review after another reservation disables draft editing',
  async (platform) => {
    const tiktok = platform === 'TikTok';
    const ready: ReplyPolicy = tiktok
      ? {
          ...policy,
          quotaPhase: 'active',
          remainingQuota: 10,
          inactiveQuota: 3,
        }
      : policy;
    const reserved = tiktok ? { ...ready, remainingQuota: 9 } : ready;
    const blocked = {
      ...reserved,
      eligibility: { allowed: false, reason: 'confirmation_pending', deadline },
      [tiktok ? 'tiktokReview' : 'instagramReview']: {
        messageId: 'old',
        attempt: 2,
        attemptedAt: '2026-11-01T12:33:56.000Z',
        availableAt: serverTime,
        canCloseUnconfirmed: !tiktok,
        text: 'Earlier reply',
        echoes: [{ id: 'echo', occurredAt: '2026-11-01T12:33:57.000Z' }],
      },
    };
    const post = vi.fn(async () => Response.json(blocked, { status: 409 }));
    const submit = vi.fn(async () =>
      Response.json({
        ...reserved,
        message: {
          id: 'old',
          version: '2',
          direction: 'outbound',
          origin: 'manual',
          occurredAt: serverTime,
          text: 'Earlier reply',
          ...(tiktok
            ? { sendState: 'accepted', acceptedAt: serverTime }
            : { sendState: null, failureReason: 'confirmation_closed' }),
        },
      })
    );
    await openDrawer(post, ready, {
      platform: tiktok ? 'tiktok-business' : 'instagram',
      review: { id: 'old', submit },
    });
    const input = () => screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(input(), { target: { value: 'New answer' } });
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    );
    expect(input().disabled).toBe(true);
    expect(input().value).toBe('New answer');
    if (tiktok) {
      fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
      expect(input().value).toBe('');
    }
    fireEvent.click(screen.getByLabelText(/I checked this conversation/));
    fireEvent.click(
      screen.getByLabelText(
        tiktok
          ? /I verified the matching sent message/
          : /Close without confirming delivery/
      )
    );
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Save review' }))
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      [tiktok ? 'checkedTikTok' : 'checkedInstagram']: true,
      expectedAttempt: 2,
      echoId: tiktok ? 'echo' : null,
    });
    if (tiktok) expect(screen.getByText('Unread')).toBeTruthy();
    if (!tiktok) {
      expect(input().disabled).toBe(false);
      expect(input().value).toBe('New answer');
    }
  }
);
