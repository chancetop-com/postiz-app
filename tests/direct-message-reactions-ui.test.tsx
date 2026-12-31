// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SWRConfig } from 'swr';
import i18next from '@gitroom/react/translation/i18next';
import {
  ReplyComposer,
  useReplyWindow,
  type ReplyPolicy,
} from '@gitroom/frontend/components/direct-messages/reply.composer';
import type { Message } from '@gitroom/frontend/components/direct-messages/use.inbox';
import { useRef } from 'react';

import { ConversationDrawer } from '@gitroom/frontend/components/direct-messages/conversation.drawer';
import {
  useVariables,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open(
  platform: string,
  entries: object[],
  respond?: (payload: any) => Response,
  support = false,
  send?: (payload: any) => Response
) {
  const at = new Date().toISOString();
  const row = {
    id: 'thread',
    platform,
    correspondentId: 'Customer',
    lastActivityAt: at,
    unreadCount: 0,
    version: '1',
  };
  const messages = entries.map((entry, index) => ({
    id: String(index),
    occurredAt: at,
    version: '1',
    direction: 'inbound',
    type: 'text',
    ...entry,
  }));
  const policy: ReplyPolicy = {
    serverTime: at,
    eligibility: {
      allowed: true,
      reason: null,
      deadline: new Date(Date.now() + 60000).toISOString(),
      ...(support && {
        humanAgentDeadline: new Date(Date.now() + 120000).toISOString(),
      }),
    },
    capabilities: { send: true, reactions: platform !== 'tiktok-business' },
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = '/direct-messages/conversations/thread';
    if (init.method === 'POST') {
      if (
        platform === 'tiktok-business' &&
        url.startsWith(path + '/image-capability?')
      )
        return Response.json({ imageAllowed: true });
      if (url.startsWith('/direct-messages/recovery?'))
        return Response.json({ queued: false });
      if (url === path + '/reactions?integrationId=shop' && respond)
        return respond(JSON.parse(String(init.body)));
      if (url === path + '/messages?integrationId=shop' && send)
        return send(JSON.parse(String(init.body)));
      throw Error('Unexpected submission: ' + url);
    }
    if (url !== path + '/messages?integrationId=shop')
      throw Error('Unexpected request: ' + url);
    return Response.json({
      ...policy,
      messages,
      conversation: row,
      version: '1',
      hasOlder: false,
    });
  });
  function Drawer() {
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
            close={() => {}}
          />
        </SWRConfig>
      </VariableContextComponent>
    );
  }
  await act(async () => {
    render(<Drawer />);
  });
  return { log: within(screen.getByRole('log')), messages, policy };
}

it('shows incoming TikTok emoji only on their target, with a fallback for expired AI emoji and no action', async () => {
  const { log } = await open('tiktok-business', [
    {
      text: 'First',
      reactionTarget: true,
      reactions: [
        { actor: 'correspondent', emoji: '🥰' },
        {
          actor: 'correspondent',
          aiEmojiUrl: 'https://p16.tiktokcdn.com/emoji/123.png',
        },
      ],
    },
    { text: 'Second', reactionTarget: true },
  ]);
  const first = within(log.getByText('First').parentElement!);
  expect(first.getByText('🥰')).toBeTruthy();
  const image = first.getByRole('img', { name: 'AI emoji' });
  expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
  fireEvent.error(image);
  expect(first.getByText('[AI emoji unavailable]')).toBeTruthy();
  expect(
    within(log.getByText('Second').parentElement!).queryByText('🥰')
  ).toBeNull();
  expect(log.queryByRole('button', { name: 'React' })).toBeNull();
});

it('toggles the merchant reaction only on a supported Meta bubble, preserving a matching customer reaction', async () => {
  const customer = { actor: 'correspondent', emoji: '👍' };
  const merchant = { actor: 'merchant', emoji: '👍' };
  const post = vi.fn(({ operation }) =>
    Response.json({
      ...policy,
      message: {
        ...messages[0],
        version: operation === 'add' ? '2' : '3',
        reactions: operation === 'add' ? [customer, merchant] : [customer],
      },
    })
  );
  const { log, messages, policy } = await open(
    'instagram',
    [
      { text: 'Question', reactionTarget: true, reactions: [customer] },
      { text: 'Unsupported', reactionTarget: false },
    ],
    post
  );
  expect(log.getAllByRole('button', { name: 'React' })).toHaveLength(1);
  const stamp = screen.getByRole('log').querySelector('time')!;
  expect(stamp.title).toBe(new Date(stamp.dateTime).toLocaleString('en'));
  const choose = async (pressed: string) => {
    fireEvent.click(log.getByRole('button', { name: 'React' }));
    const option = await log.findByRole('button', { name: '👍' });
    expect(option.getAttribute('aria-pressed')).toBe(pressed);
    fireEvent.click(option);
  };
  await choose('false');
  expect(await log.findByTitle('Your reaction')).toBeTruthy();
  expect(post.mock.calls[0][0]).toEqual({
    messageId: '0',
    emoji: '👍',
    operation: 'add',
  });
  await choose('true');
  expect(await log.findByRole('button', { name: 'React' })).toBeTruthy();
  expect(post.mock.calls[1][0]).toEqual({
    messageId: '0',
    emoji: '👍',
    operation: 'remove',
  });
  expect(log.queryByTitle('Your reaction')).toBeNull();
  expect(log.getByTitle('Customer reaction')).toBeTruthy();
  expect(log.getAllByText('Question')).toHaveLength(1);
});

it('dismisses the picker without reacting and restores focus on Escape', async () => {
  const react = vi.fn(() => Response.json({}));
  const { log } = await open(
    'facebook',
    [{ text: 'Hi', reactionTarget: true }],
    react
  );
  const trigger = log.getByRole('button', { name: 'React' });
  fireEvent.click(trigger);
  const menu = log.getByRole('group', { name: 'React' });
  expect(within(menu).getAllByRole('button')).toHaveLength(6);
  fireEvent.keyDown(menu, { key: 'Escape' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent.pointerDown(log.getByText('Hi'));
  expect(log.queryByRole('group', { name: 'React' })).toBeNull();
  expect(react).not.toHaveBeenCalled();
});

it('localizes the picker and leaves the original bubble untouched on provider rejection', async () => {
  await i18next.changeLanguage('zh');
  try {
    const { log } = await open(
      'facebook',
      [{ text: '你好', reactionTarget: true }],
      () => Response.json({ reason: 'platform_rejected' }, { status: 502 })
    );
    const stamp = screen.getByRole('log').querySelector('time')!;
    expect(stamp.title).toBe(new Date(stamp.dateTime).toLocaleString('zh'));
    expect(stamp.textContent).toContain('月');
    fireEvent.click(log.getByRole('button', { name: '添加反应' }));
    fireEvent.click(await log.findByRole('button', { name: '😂' }));
    expect((await log.findByRole('alert')).textContent).toBe('无法更新反应。');
    expect(log.queryByText('😂')).toBeNull();
    expect(log.getAllByText('你好')).toHaveLength(1);
  } finally {
    await i18next.changeLanguage('en');
  }
});

it('hides the reaction picker on transition to the Human Agent window', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const { log } = await open(
    'facebook',
    [{ text: 'Inbox', reactionTarget: true }],
    undefined,
    true
  );
  expect(log.getByRole('button', { name: 'React' })).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(screen.getByText(/Human Agent · Manual replies only/)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(log.queryByRole('button', { name: 'React' })).toBeNull();
});

it('brackets translated placeholders while preserving identical user text and existing brackets', async () => {
  await i18next.changeLanguage('zh');
  try {
    const notice = '暂不支持此消息类型，请前往原平台查看';
    const { log } = await open('facebook', [
      { type: 'unsupported' },
      { type: 'unsupported', text: notice },
      { direction: 'outbound', type: 'text' },
      { text: '[原文]' },
    ]);
    expect(log.getByText(`[${notice}]`)).toBeTruthy();
    expect(log.getByText(notice)).toBeTruthy();
    expect(log.getByText('[消息不可用]')).toBeTruthy();
    expect(log.getByText('[原文]')).toBeTruthy();
  } finally {
    await i18next.changeLanguage('en');
  }
});

it('brackets the quoted media placeholder in the reply composer', async () => {
  const { log } = await open('facebook', [
    { type: 'sticker', quoteTarget: true },
  ]);
  expect(log.getByText('[Sticker]')).toBeTruthy();
  fireEvent.click(log.getByRole('button', { name: 'Quote reply' }));
  expect(screen.getByText('[Quoted media]')).toBeTruthy();
});

it('quotes from the bubble, focuses the composer and cancels without losing text', async () => {
  const { log } = await open('facebook', [
    { text: 'Are you open?', reactionTarget: true, quoteTarget: true },
    { text: 'Unconfirmed', direction: 'outbound' },
  ]);
  const quote = log.getByRole('button', { name: 'Quote reply' });
  const field = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: 'Yes' } });
  fireEvent.click(quote);
  expect(document.activeElement).toBe(field);
  expect(screen.getByRole('status').textContent).toContain('Are you open?');
  expect(screen.queryByRole('button', { name: 'Attachments' })).toBeNull();
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.queryByText('Quoted message')).toBeNull();
  expect(field.value).toBe('Yes');
  fireEvent.click(quote);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel quote' }));
  expect(screen.queryByText('Quoted message')).toBeNull();
  expect(field.value).toBe('Yes');
});

it('blocks resubmission when an uncertain send loses its quote and preserves the draft for explicit cancellation', async () => {
  const start = new Date();
  const policy: ReplyPolicy = {
    serverTime: start.toISOString(),
    observedAt: +start,
    eligibility: {
      allowed: true,
      reason: null,
      deadline: new Date(+start + 600000).toISOString(),
    },
    capabilities: { send: true, typing: false },
  };
  const submitted = vi.fn(() => {
    throw Error('lost response');
  });
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    if (options.method === 'POST' && url.includes('/messages?'))
      return submitted();
    return Response.json({});
  });
  function Draft({ withdrawn }: { withdrawn: boolean }) {
    const quoteAction = useRef<((m: Message) => void) | null>(null);
    const reply = useReplyWindow(policy);
    const row: Message = {
      id: 'target',
      type: 'text',
      direction: 'inbound',
      occurredAt: policy.serverTime,
      version: withdrawn ? '2' : '1',
      withdrawn,
      text: withdrawn ? undefined : 'A private quote',
    };
    return (
      <>
        <button onClick={() => quoteAction.current?.(row)}>Select</button>
        <ReplyComposer
          reply={reply}
          platform="instagram"
          integrationId="shop"
          conversationId="thread"
          onResult={() => {}}
          onReviewUnknown={() => {}}
          messages={[row]}
          quoteAction={quoteAction}
        />
      </>
    );
  }
  function Editor({ withdrawn }: { withdrawn: boolean }) {
    return (
      <VariableContextComponent
        {...useVariables()}
        directMessages
        directMessagesAutomations
      >
        <Draft withdrawn={withdrawn} />
      </VariableContextComponent>
    );
  }
  const view = render(<Editor withdrawn={false} />);
  fireEvent.click(screen.getByText('Select'));
  const field = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: 'Still drafting' } });
  const send = () =>
    screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
  await act(async () => {
    fireEvent.click(send());
  });
  expect(submitted).toHaveBeenCalledTimes(1);
  view.rerender(<Editor withdrawn={true} />);
  expect(screen.queryByText('A private quote')).toBeNull();
  expect(send().disabled).toBe(true);
  fireEvent.click(send());
  expect(submitted).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel quote' }));
  expect(field.value).toBe('Still drafting');
  expect(send().disabled).toBe(false);
});

it('keeps a lost quoted send idempotent, but changes the key for a different target', async () => {
  const send = vi.fn((_payload: { clientIdempotencyKey: string }): Response => {
    throw Error('lost response');
  });
  const { log, policy } = await open(
    'instagram',
    [
      { text: 'First', quoteTarget: true },
      { text: 'Second', quoteTarget: true, direction: 'outbound' },
    ],
    undefined,
    false,
    send
  );
  const [first, second] = log.getAllByRole('button', { name: 'Quote reply' });
  fireEvent.click(first);
  const field = screen.getByRole('textbox', {
    name: 'Reply',
  }) as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: 'Answer' } });
  const submit = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    });
  };
  await submit();
  await submit();
  expect(send.mock.calls[0]).toEqual([
    {
      text: 'Answer',
      quoteMessageId: '0',
      clientIdempotencyKey: expect.any(String),
    },
  ]);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  fireEvent.click(second);
  send.mockImplementationOnce(() =>
    Response.json({
      ...policy,
      message: {
        id: 'new',
        version: '2',
        text: 'Answer',
        type: 'text',
        direction: 'outbound',
        occurredAt: policy.serverTime,
        quote: { text: 'Second' },
      },
    })
  );
  await submit();
  expect(send.mock.calls[2]).toEqual([
    {
      text: 'Answer',
      quoteMessageId: '1',
      clientIdempotencyKey: expect.any(String),
    },
  ]);
  expect(send.mock.calls[2][0].clientIdempotencyKey).not.toBe(
    send.mock.calls[0][0].clientIdempotencyKey
  );
  expect(screen.queryByRole('button', { name: 'Cancel quote' })).toBeNull();
  expect(field.value).toBe('');
});

it.each([
  ['tiktok-business', 2],
  ['instagram-standalone', 0],
] as const)(
  'only offers supported %s quote targets',
  async (platform, count) => {
    const { log } = await open(platform, [
      { quoteTarget: true, text: 'Question' },
      {
        quoteTarget: true,
        type: 'sharedPost',
        display: { cards: [{ kind: 'post', title: 'Shared' }] },
      },
      { quoteTarget: true, type: 'sticker' },
      { text: 'No platform id' },
    ]);
    expect(log.queryAllByRole('button', { name: 'Quote reply' })).toHaveLength(
      count
    );
  }
);
