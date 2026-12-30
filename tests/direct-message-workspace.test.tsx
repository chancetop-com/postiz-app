// @vitest-environment jsdom
import { resolve } from 'node:path';
import { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import DirectMessagesPage from '@gitroom/frontend/app/(app)/(site)/direct-messages/page';
import {
  directMessagesEnabled,
  directMessagesTikTokEnabled,
  directMessagesAutomationsEnabled,
  directMessagesTemplatesEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import type { ReplyPolicy } from '@gitroom/frontend/components/direct-messages/reply.composer';
import type {
  Conversation,
  Message,
} from '@gitroom/frontend/components/direct-messages/use.inbox';
import { TopMenu } from '@gitroom/frontend/components/layout/top.menu';
import { Title } from '@gitroom/frontend/components/layout/title';
import { ContextWrapper } from '@gitroom/frontend/components/layout/user.context';
import {
  useVariables,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';
import i18next from '@gitroom/react/translation/i18next';

vi.mock('next/navigation', () => ({
  usePathname: () => '/direct-messages',
  redirect: (target: string) => {
    throw new Error(`NEXT_REDIRECT:${target}`);
  },
}));

const user = {
  id: 'merchant',
  orgId: 'workspace',
  tier: 'PRO',
  role: 'USER',
} as const;

function Workspace({ children }: { children?: ReactNode }) {
  return (
    <VariableContextComponent
      {...useVariables()}
      directMessages={directMessagesEnabled()}
      directMessagesTikTok={directMessagesTikTokEnabled()}
      directMessagesAutomations={directMessagesAutomationsEnabled()}
      directMessagesTemplates={directMessagesTemplatesEnabled()}
      commentAutomations={false}
    >
      <ContextWrapper user={user as any}>
        <TopMenu />
        <Title />
        {children}
      </ContextWrapper>
    </VariableContextComponent>
  );
}

beforeEach(async () => {
  vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', undefined);
  await i18next.changeLanguage('en');
});

afterEach(() => {
  cleanup();
  document.cookie = 'collapseMenu=;path=/;max-age=0';
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('opens Direct Messages from the signed-in sidebar with a localized site heading and no comment rules', async () => {
  await i18next.changeLanguage('zh');
  render(<Workspace />);
  expect(screen.getByRole('link', { name: '私信' }).getAttribute('href')).toBe(
    '/direct-messages'
  );
  expect(screen.getByRole('heading', { name: '私信' })).toBeTruthy();
  expect(document.querySelector('a[href="/automations"]')).toBeNull();
});

it('uses the short DM label without a hover title and keeps the full page heading', () => {
  render(<Workspace />);
  expect(screen.getByRole('link', { name: 'DMs' }).hasAttribute('title')).toBe(
    false
  );
  expect(screen.getByRole('heading', { name: 'Direct Messages' })).toBeTruthy();
});

it('hides the inbox and redirects direct entry when intake is disabled', async () => {
  vi.stubEnv('DIRECT_MESSAGES_ENABLED', ' false ');
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  render(<Workspace />);
  expect(screen.queryByRole('link', { name: 'DMs' })).toBeNull();
  await expect(DirectMessagesPage()).rejects.toThrow('NEXT_REDIRECT:/launches');
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ['staging', true],
  ['0', false],
])(
  'loads the workspace channel list and explains an empty inbox with receive-only %s',
  async (setting, readOnly) => {
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', setting as string);
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (path: string) => {
      paths.push(path);
      return Response.json({ integrations: [] });
    });
    render(<Workspace>{await DirectMessagesPage()}</Workspace>);
    expect(await screen.findByText(/Connect a Facebook Page/)).toBeTruthy();
    expect(paths).toEqual(['/integrations/list']);
    expect(!!screen.queryByText(/Read-only/)).toBe(readOnly);
  }
);

it('explains read-only intake and channel setup in the selected language', async () => {
  await i18next.changeLanguage('zh');
  vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', 'true');
  vi.stubGlobal('fetch', async () => Response.json({ integrations: [] }));
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  expect(await screen.findByText(/连接.*Facebook/)).toBeTruthy();
  expect(screen.getByText(/只读/)).toBeTruthy();
});

it.each([
  ['en', false, /Facebook Page or Instagram account/, /TikTok/],
  ['en', true, /TikTok Business account/, null],
  ['zh', false, /Facebook 主页或 Instagram 账号/, /TikTok/],
  ['zh', true, /TikTok 企业账号/, null],
] as const)(
  'adapts empty-inbox channel guidance in %s when TikTok DMs enabled=%s',
  async (lang, tiktok, expected, absent) => {
    await i18next.changeLanguage(lang);
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', tiktok ? '1' : '0');
    vi.stubGlobal('fetch', async () => Response.json({ integrations: [] }));
    render(<Workspace>{await DirectMessagesPage()}</Workspace>);
    expect(await screen.findByText(expected)).toBeTruthy();
    if (absent) expect(screen.queryByText(absent)).toBeNull();
  }
);

it('does not request channels for a retained page after intake is disabled', async () => {
  const page = await DirectMessagesPage();
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
  render(<Workspace>{page}</Workspace>);
  expect(request).not.toHaveBeenCalled();
});

const page = (id: string, name: string, status = 'ready') => ({
  id,
  name,
  identifier: 'facebook',
  internalId: id + '-page',
  directMessages: { status, reconnect: status === 'missing_consent' },
  picture: '/shop.png',
});

function mockInbox(
  integrations: () => object[],
  routes: {
    authorize?: (path: string) => Response | Promise<Response>;
    templates?: (path: string, init: RequestInit) => Response;
    history?: ReplyPolicy & { messages?: Message[] };
    omitFromList?: boolean;
    send?: () => Response;
  } = {}
) {
  const requests: unknown[] = [];
  let sent: (ReplyPolicy & { message: Message }) | undefined;
  const unexpected: string[] = [];
  // SWR may catch a rejected fetch and show an error outside the assertion.
  onTestFinished(() => {
    expect(unexpected).toEqual([]);
  });
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const { pathname, searchParams } = new URL(path, 'https://test.local');
    if (method === 'GET' && path === '/integrations/list')
      return Response.json({ integrations: integrations() });
    if (path.startsWith('/integrations/social/') && routes.authorize)
      return routes.authorize(path);
    if (method === 'GET' && path === '/direct-messages/events')
      return new Response(new ReadableStream(), {
        headers: { 'content-type': 'text/event-stream' },
      });
    if (method === 'POST' && path.startsWith('/direct-messages/recovery?'))
      return Response.json({ queued: false }, { status: 201 });
    if (method === 'GET' && path.startsWith('/direct-messages/conversations?'))
      return Response.json({
        conversations: routes.history && !routes.omitFromList ? [row] : [],
        version: routes.history ? row.version : '0',
        checkpoint: routes.history ? 'inbox-9' : 'inbox-0',
        cursor: null,
        labels: [],
        sync: [],
      });
    if (
      pathname === '/direct-messages/conversations/' + row.id + '/messages' &&
      searchParams.get('integrationId') === 'one'
    ) {
      if (method === 'GET' && routes.history)
        return Response.json({
          conversation: row,
          version: row.version,
          checkpoint: 'history-9',
          messages: [],
          before: routes.history.messages?.length ? 'first' : null,
          after: routes.history.messages?.length ? 'last' : null,
          hasOlder: false,
          hasNewer: false,
          ...routes.history,
        });
      if (method === 'POST' && routes.send) {
        requests.push(JSON.parse(String(init.body)));
        const result = routes.send();
        // A send wakes both subscriptions. The inbox and the open thread
        // need the same message version, each with its own checkpoint.
        if (result.ok) sent = await result.clone().json();
        return result;
      }
    }
    if (
      method === 'GET' &&
      sent &&
      pathname === '/direct-messages/conversations/changes' &&
      searchParams.get('integrationId') === 'one'
    ) {
      const scope = searchParams.has('conversationId') ? 'history' : 'inbox';
      if (
        searchParams.get('sinceVersion') !== row.version ||
        searchParams.get('checkpoint') !== scope + '-' + row.version
      ) {
        unexpected.push(method + ' ' + path);
        return Response.json({ reset: true });
      }
      const { message, ...policy } = sent;
      const { version } = message;
      const conversation = {
        ...row,
        version,
        preview: message.text,
        lastActivityAt: message.occurredAt,
      };
      if (searchParams.get('conversationId') === row.id)
        return Response.json({
          ...policy,
          conversation,
          messages: [message],
          version,
          checkpoint: 'history-' + version,
          cursor: null,
        });
      if (!searchParams.has('conversationId'))
        return Response.json({
          conversations: [conversation],
          removedIds: [],
          version,
          checkpoint: 'inbox-' + version,
          labels: [],
          sync: [],
          cursor: null,
        });
    }
    if (
      routes.templates &&
      searchParams.has('integrationId') &&
      ((pathname === '/direct-messages/templates' &&
        ['GET', 'POST'].includes(method)) ||
        (/^\/direct-messages\/templates\/[^/]+$/.test(pathname) &&
          ['PUT', 'DELETE'].includes(method)))
    )
      return routes.templates(path, init);
    unexpected.push(method + ' ' + path);
    return new Response(null, { status: 404 });
  });
  return requests;
}

it('filters unsupported and ineligible channels and keeps the current account when Channels is collapsed', async () => {
  mockInbox(() => [
    page('blocked', 'Declined', 'ineligible'),
    { ...page('unsupported', 'Unsupported'), directMessages: undefined },
    { ...page('disabled', 'Disabled'), disabled: true },
    { ...page('pending', 'Pending'), inBetweenSteps: true },
    { ...page('browser', 'Browser'), browserPublishing: true },
    page('first', 'London'),
    page('second', 'Oslo'),
  ]);
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  const channels = within(
    await screen.findByRole('complementary', { name: 'Channels' })
  );
  expect(channels.getAllByRole('button', { pressed: false })).toHaveLength(1);
  const london = channels.getByRole('button', {
    name: 'London (Facebook)',
    pressed: true,
  });
  expect(within(london).getByAltText('facebook')).toBeTruthy();
  expect(london.querySelector('img[src="/shop.png"]')).toBeTruthy();
  fireEvent.click(channels.getByRole('button', { name: 'Oslo (Facebook)' }));
  fireEvent.click(
    channels.getByRole('button', { name: 'Channels', expanded: true })
  );
  expect(
    channels.getByRole('button', { name: 'Oslo (Facebook)', pressed: true })
  ).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Oslo' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'London' })).toBeNull();
});

it('keeps an expired account selectable without opening its inbox or stream and restores it after reconnect', async () => {
  let expired = true;
  const shop = page('lost', 'Shop');
  const request = vi.fn(async (path: string) => {
    if (path === '/integrations/list') {
      return Response.json({
        integrations: [
          ...(expired ? [] : [page('other', 'Other')]),
          expired
            ? {
                ...shop,
                refreshNeeded: true,
                directMessages: { status: 'unavailable', reconnect: true },
              }
            : shop,
          page('two', 'London'),
        ],
      });
    }
    if (path.startsWith('/direct-messages/conversations?'))
      return Response.json({
        conversations: [],
        version: '0',
        cursor: null,
        labels: [],
        sync: [],
      });
    if (path === '/direct-messages/events')
      return new Response(new ReadableStream(), {
        headers: { 'content-type': 'text/event-stream' },
      });
    return Response.json({ queued: false });
  });
  vi.stubGlobal('fetch', request);
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  await screen.findByRole('button', {
    name: 'Shop (Facebook)',
    description: 'Channel needs attention',
    pressed: true,
  });
  expect(screen.getByRole('heading', { name: 'Shop' })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /Reconnect channel.*Shop/ })
  ).toBeTruthy();
  expect(screen.queryByText('Unavailable channels')).toBeNull();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/integrations/list',
  ]);
  expired = false;
  fireEvent(
    window,
    new MessageEvent('message', {
      data: { type: 'CHANNEL_UPDATED', provider: 'facebook' },
    })
  );
  await vi.waitFor(() =>
    expect(
      request.mock.calls.some(
        ([path]) =>
          path.startsWith('/direct-messages/conversations?') &&
          path.includes('lost')
      )
    ).toBe(true)
  );
  expect(
    screen
      .getByRole('button', { name: 'Shop (Facebook)', pressed: true })
      .hasAttribute('aria-describedby')
  ).toBe(false);
  expect(screen.queryByText('This channel is disconnected.')).toBeNull();
});

it('shows only the selected account’s access or consent state and recovers after authorization', async () => {
  let granted = false;
  const authorize = vi.fn(() =>
    Response.json({ url: 'https://example.test/review' })
  );
  mockInbox(
    () => [
      page('pending', 'Store A', 'unverified'),
      page('blocked', 'Store B', 'ineligible'),
      page('store/one', 'Store C', granted ? 'ready' : 'missing_consent'),
    ],
    { authorize }
  );
  vi.stubGlobal('self', new Proxy(window, {}));
  const popup = vi.fn().mockReturnValue({});
  vi.stubGlobal('open', popup);
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  expect(
    await screen.findByText('Messaging access has not been verified.')
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: /Reconnect channel/ })
  ).toBeNull();
  expect(screen.queryByText('Messaging permission required.')).toBeNull();
  expect(screen.queryByText('Store B')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Store C (Facebook)' }));
  expect(screen.getByText('Messaging permission required.')).toBeTruthy();
  expect(
    screen.queryByText('Messaging access has not been verified.')
  ).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: /Reconnect channel.*Store C/ })
  );
  await vi.waitFor(() => expect(popup).toHaveBeenCalled());
  expect(authorize).toHaveBeenCalledExactlyOnceWith(
    '/integrations/social/facebook?refresh=store%2Fone-page'
  );
  granted = true;
  fireEvent(
    window,
    new MessageEvent('message', {
      data: { type: 'CHANNEL_UPDATED', provider: 'facebook' },
    })
  );
  await vi.waitFor(() =>
    expect(screen.queryByText('Messaging permission required.')).toBeNull()
  );
  const channels = within(
    screen.getByRole('complementary', { name: 'Channels' })
  );
  expect(
    channels.getByRole('button', { name: 'Store C (Facebook)', pressed: true })
  ).toBeTruthy();
  expect(channels.queryByText('Store B')).toBeNull();
});

it('explains why no channels qualify without offering a rejected TikTok account', async () => {
  mockInbox(() => [
    {
      ...page('rejected', 'Declined shop', 'ineligible'),
      identifier: 'tiktok-business',
    },
  ]);
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  expect(
    await screen.findByText('This account is not eligible for messaging.')
  ).toBeTruthy();
  expect(screen.queryByRole('complementary', { name: 'Channels' })).toBeNull();
  expect(screen.getByText(/Advanced Access/)).toBeTruthy();
});

it('explains TikTok eligibility and settings for the selected unverified channel', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      integrations: [
        {
          ...page('one', 'Unverified shop', 'unverified'),
          identifier: 'tiktok-business',
        },
        {
          ...page('two', 'Declined shop', 'ineligible'),
          identifier: 'tiktok-business',
        },
      ],
    })
  );
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  expect(
    await screen.findByText('Messaging access has not been verified.')
  ).toBeTruthy();
  expect(screen.queryByText('Declined shop')).toBeNull();
  expect(
    screen.getByRole('button', {
      name: 'Unverified shop (TikTok Business)',
      pressed: true,
    })
  ).toBeTruthy();
  const requirements = screen.getByText(/Advanced Access/).textContent!;
  expect(requirements).toMatch(/at least 18/);
  expect(requirements).toMatch(/registered in the EEA, Switzerland or the UK/);
  expect(requirements).toMatch(/US accounts require additional approval/);
  expect(requirements).toMatch(/allow direct messages from everyone/i);
});

it('explains unverified access in Chinese and never starts consent in receive-only mode', async () => {
  await i18next.changeLanguage('zh');
  vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', 'true');
  vi.stubGlobal('fetch', async () =>
    Response.json({
      integrations: [
        page('old', '旧主页', 'unverified'),
        page('shop', '商店', 'missing_consent'),
      ],
    })
  );
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  expect(await screen.findByText('尚未验证私信权限。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /商店/ }));
  expect(screen.getByText('需要授予私信权限。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /重新连接/ })).toBeNull();
});

// The drawer has a preferred width and a viewport constraint at every breakpoint.
// Load the real utilities without teaching JSDOM to emulate a viewport.
async function applyDrawerStyles(drawer: HTMLElement) {
  const { default: postcss } = await import('postcss');
  const { default: tailwind } = await import('tailwindcss');
  const { default: loadConfig } = await import('tailwindcss/loadConfig');
  const config = loadConfig(resolve('apps/frontend/tailwind.config.cjs'));
  const { css } = await postcss([
    tailwind({
      ...config,
      content: [{ raw: drawer.outerHTML, extension: 'html' }],
    }),
  ]).process('@tailwind utilities;', { from: undefined });
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  onTestFinished(() => style.remove());
}

it('discards a delayed authorization response when switching the active account', async () => {
  let resolve!: (response: Response) => void;
  const late = new Promise<Response>((done) => {
    resolve = done;
  });
  const popup = vi.fn();
  vi.stubGlobal('self', new Proxy(window, {}));
  vi.stubGlobal('open', popup);
  const authorize = vi.fn(() => late);
  mockInbox(
    () => [
      page('one', 'London'),
      page('two', 'Oslo'),
      page('missing', 'Paris', 'missing_consent'),
    ],
    { authorize }
  );
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Paris (Facebook)' })
  );
  fireEvent.click(
    screen.getByRole('button', { name: /Reconnect channel.*Paris/ })
  );
  await vi.waitFor(() =>
    expect(authorize).toHaveBeenCalledExactlyOnceWith(
      '/integrations/social/facebook?refresh=missing-page'
    )
  );
  fireEvent.click(screen.getByRole('button', { name: 'Oslo (Facebook)' }));
  await act(async () => {
    resolve(Response.json({ url: 'https://example.test/old' }));
  });
  expect(screen.getByRole('region', { name: 'Oslo' })).toBeTruthy();
  expect(popup).not.toHaveBeenCalled();
});

const row = {
  id: 'conversation',
  platform: 'facebook',
  correspondentId: '888',
  name: 'Ada Chen',
  preview: 'When is delivery?',
  unreadCount: 125,
  lastActivityAt: '2026-03-05T06:00:00Z',
  version: '9',
};

it.each([
  ['en', 'image', null, '[Image]'],
  ['zh', 'audio', null, '[音频消息]'],
  ['en', 'story', null, '[Instagram Story]'],
  ['zh', 'story', null, '[Instagram 快拍]'],
  ['en', 'unknown', null, '[Message unavailable]'],
  ['en', 'image', 'Summer trip', 'Summer trip'],
  ['en', 'text', 'Image', 'Image'],
] as const)(
  'shows the %s %s conversation preview as %s → %s',
  async (language, previewType, preview, expected) => {
    await i18next.changeLanguage(language);
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/integrations/list')
        return Response.json({ integrations: [page('one', 'London')] });
      if (path.startsWith('/direct-messages/conversations?'))
        return Response.json({
          conversations: [{ ...row, preview, previewType }],
          version: '9',
          sync: [],
          labels: [],
        });
      if (path === '/direct-messages/events')
        return new Response(new ReadableStream(), {
          headers: { 'content-type': 'text/event-stream' },
        });
      if (path.startsWith('/direct-messages/recovery?'))
        return Response.json({ queued: false });
      throw new Error('Unexpected request: ' + path);
    });
    render(<Workspace>{await DirectMessagesPage()}</Workspace>);
    const conversation = await screen.findByRole('button', {
      name: /Ada Chen/,
    });
    expect(within(conversation).getByText(expected)).toBeTruthy();
  }
);

it('keeps a readable account selectable and offers reconnect for denied sending in its drawer', async () => {
  const tiktok = { ...row, platform: 'tiktok-business' };
  const requests: string[] = [];
  const cache: Array<RequestCache | undefined> = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    requests.push(path);
    if (path.startsWith('/integrations/social/')) cache.push(init?.cache);
    if (path === '/integrations/list')
      return Response.json({
        integrations: [
          {
            ...page('one', 'Tokyo'),
            identifier: 'tiktok-business',
            directMessages: { status: 'ready', reconnect: true, send: false },
          },
        ],
      });
    if (path.startsWith('/integrations/social/'))
      return Response.json({ url: 'https://example.test/consent' });
    if (path.includes('/messages?'))
      return Response.json({
        conversation: tiktok,
        messages: [],
        serverTime: row.lastActivityAt,
        eligibility: { allowed: false, reason: 'missing_consent' },
      });
    if (path.startsWith('/direct-messages/conversations?'))
      return Response.json({ conversations: [tiktok] });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('self', new Proxy(window, {}));
  vi.stubGlobal('open', vi.fn().mockReturnValue({}));
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  const area = within(await screen.findByRole('region', { name: 'Tokyo' }));
  expect(
    area.getByRole('button', { name: /Reconnect channel.*Tokyo/ })
  ).toBeTruthy();
  fireEvent.click(await area.findByRole('button', { name: /Ada Chen/ }));
  const drawer = within(await screen.findByRole('dialog'));
  fireEvent.click(
    await drawer.findByRole('button', { name: /Reconnect channel.*Tokyo/ })
  );
  await vi.waitFor(() =>
    expect(requests).toContain(
      '/integrations/social/tiktok-business?refresh=one-page'
    )
  );
  expect(cache).toEqual(['no-store']);
});

it('distinguishes a failed list from an empty inbox, retries and pages the selected channel', async () => {
  let failed = true;
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({
        integrations: [page('one', 'London'), page('two', 'Oslo')],
      });
    if (path.endsWith('integrationId=two'))
      return Response.json({ conversations: [] });
    if (failed) return new Response(null, { status: 503 });
    if (path.endsWith('integrationId=one&cursor=more'))
      return Response.json({
        conversations: [
          {
            ...row,
            id: 'later',
            name: null,
            correspondentId: '901',
            unreadCount: 0,
          },
        ],
      });
    return Response.json({
      conversations: [row],
      cursor: 'more',
      hasMore: true,
    });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  expect(await screen.findByRole('alert')).toBeTruthy();
  failed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  const first = await screen.findByRole('button', { name: /Ada Chen/ });
  expect(within(first).getByText('99+')).toBeTruthy();
  expect(within(first).getByText(row.preview)).toBeTruthy();
  expect(first.querySelector('time')?.dateTime).toBe(row.lastActivityAt);
  fireEvent.click(screen.getByRole('button', { name: /load more/i }));
  expect(await screen.findByText('901')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Oslo (Facebook)' }));
  expect(await screen.findByText('There are no messages yet.')).toBeTruthy();
  expect(screen.queryByText('Ada Chen')).toBeNull();
});

it('distinguishes a comment rule, a button choice and a quick reply in conversation history', async () => {
  vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
  const received = {
    version: '9',
    occurredAt: row.lastActivityAt,
    direction: 'inbound',
  };
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({ integrations: [page('shop', 'London')] });
    if (path.includes('/messages?'))
      return Response.json({
        conversation: row,
        messages: [
          {
            ...received,
            id: '1',
            direction: 'outbound',
            origin: 'commentAutomation',
            ruleName: 'Stock updates',
            type: 'text',
            text: 'In stock',
          },
          {
            ...received,
            id: '2',
            type: 'postback',
            text: 'Buy now',
            postbackPayload: 'private-action',
          },
          {
            ...received,
            id: '3',
            type: 'text',
            text: 'By Friday',
            postbackPayload: 'private-choice',
          },
        ],
      });
    return Response.json({ conversations: [row] });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByRole('button', { name: /Ada Chen/ }));
  const log = await screen.findByRole('log');
  expect(within(log).getByText('In stock')).toBeTruthy();
  expect(
    within(log).getByText(/Comment automation.*Stock updates/)
  ).toBeTruthy();
  expect(within(log).getByText('Button selected')).toBeTruthy();
  expect(within(log).getByText('Buy now')).toBeTruthy();
  expect(within(log).getByText('Quick reply')).toBeTruthy();
  expect(within(log).getByText('By Friday')).toBeTruthy();
  expect(log.textContent).not.toContain('private-');
});

it('shows the list loading indicator and keeps the visible message anchored when prepending history', async () => {
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({ integrations: [page('one', 'London')] });
    if (path === '/direct-messages/conversations?integrationId=one')
      return Response.json({ conversations: [row] });
    if (!path.includes('/messages?'))
      return new Response(null, { status: 404 });
    const older = path.includes('before=previous');
    if (older) await pending;
    return Response.json({
      conversation: row,
      messages: [
        {
          id: older ? 'earlier' : 'newest',
          direction: 'outbound',
          text: older ? 'Earlier message' : 'Newest message',
          occurredAt: older ? '2026-01-01T00:00:00Z' : row.lastActivityAt,
          version: '9',
        },
      ],
      before: older ? 'more' : 'previous',
      hasOlder: true,
    });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByRole('button', { name: /Ada Chen/ }));
  const newest = await screen.findByText('Newest message');
  const history = screen.getByRole('log');
  expect(within(history).queryByText('Load earlier messages')).toBeNull();
  const loadingArea = history.querySelector('[data-scroll-control]')!;
  // The first visible message moves down by 84 px after the older page arrives.
  const positions = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      if (this.parentElement !== history) return new DOMRect();
      if (this.contains(newest)) {
        const added = history.textContent?.includes('Earlier message') ? 84 : 0;
        return new DOMRect(0, 76 + added - history.scrollTop, 180, 72);
      }
      return new DOMRect(0, 20 - history.scrollTop, 180, 40);
    });
  try {
    history.scrollTop = 58;
    fireEvent.scroll(history);
    expect(
      loadingArea.contains(await within(history).findByText(/Loading/))
    ).toBe(true);
    resume();
    await within(history).findByText('Earlier message');
    expect(history.scrollTop).toBe(142);
    expect(
      within(history).queryByText(/Loading|Load earlier messages/)
    ).toBeNull();
  } finally {
    positions.mockRestore();
  }
});

it('opens at the newest message, anchors history and restores the focused row and scroll position on each dismissal', async () => {
  const latest = {
    id: 'latest',
    direction: 'inbound',
    text: 'Newest message',
    occurredAt: row.lastActivityAt,
    version: '9',
  };
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({ integrations: [page('one', 'London')] });
    if (path === '/direct-messages/conversations?integrationId=one')
      return Response.json({ conversations: [row] });
    if (
      path ===
      '/direct-messages/conversations/conversation/messages?integrationId=one'
    )
      return Response.json({
        conversation: row,
        messages: [latest],
        before: 'previous',
        hasOlder: true,
      });
    if (
      path ===
      '/direct-messages/conversations/conversation/messages?integrationId=one&before=previous'
    )
      return Response.json({
        conversation: row,
        messages: [{ ...latest, id: 'older', text: 'Earlier message' }],
        hasOlder: false,
      });
    return new Response(null, { status: 404 });
  });
  const height = vi
    .spyOn(Element.prototype, 'scrollHeight', 'get')
    .mockImplementation(function (this: Element) {
      return this.textContent?.includes('Earlier message') ? 1200 : 800;
    });
  const viewportHeight = vi
    .spyOn(Element.prototype, 'clientHeight', 'get')
    .mockReturnValue(400);
  try {
    render(<Workspace>{await DirectMessagesPage()}</Workspace>);
    const opener = await screen.findByRole('button', { name: /Ada Chen/ });
    const list = opener.closest('[role=list]')!;
    list.scrollTop = 320;
    for (const dismiss of ['escape', 'close', 'backdrop']) {
      const preLocked = dismiss === 'close';
      document.body.classList.toggle('bottomSheetOpen', preLocked);
      fireEvent.click(opener);
      const dialog = await screen.findByRole('dialog', { name: /Ada Chen/ });
      const newest = await within(dialog).findByText('Newest message');
      const history = within(dialog).getByRole('log');
      expect(history.scrollTop).toBe(400);
      if (dismiss === 'escape') {
        await applyDrawerStyles(dialog);
        const style = getComputedStyle(dialog);
        expect(style.width).toBe('880px');
        expect(style.maxWidth).toBe('100%');
        history.scrollTop = 10;
        fireEvent.scroll(history);
        const earlier = await within(history).findByText('Earlier message');
        expect(
          earlier.compareDocumentPosition(newest) &
            Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(history.scrollTop).toBe(410);
        fireEvent.keyDown(dialog, { key: 'Escape' });
      } else if (dismiss === 'close')
        fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      else fireEvent.click(dialog);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(opener);
      expect(list.scrollTop).toBe(320);
      expect(document.body.classList.contains('bottomSheetOpen')).toBe(
        preLocked
      );
    }
  } finally {
    document.body.classList.remove('bottomSheetOpen');
    height.mockRestore();
    viewportHeight.mockRestore();
  }
});

it.each([
  ['instagram', 'ada.shop', 'https://www.instagram.com/ada.shop/'],
  ['instagram-standalone', 'ada.shop', 'https://www.instagram.com/ada.shop/'],
  ['tiktok-business', '@luna.wav', 'https://www.tiktok.com/@luna.wav'],
  ['facebook', 'mina.park', 'https://www.facebook.com/mina.park/'],
  ['facebook', '12345678', null],
  ['facebook', 'mina/redirect', null],
  ['tiktok-business', 'not a handle', null],
  ['tiktok-business', '888', null],
  ['instagram', '../profile', null],
])(
  'links only the username in the %s drawer for %s',
  async (platform, username, href) => {
    const person = { ...row, platform, username };
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/integrations/list')
        return Response.json({
          integrations: [{ ...page('one', 'London'), identifier: platform }],
        });
      if (path === '/direct-messages/events')
        return new Response(null, { status: 503 });
      return Response.json({
        conversations: [person],
        conversation: person,
        messages: [],
        labels: [],
        version: row.version,
      });
    });
    render(<Workspace>{await DirectMessagesPage()}</Workspace>);
    const opener = await screen.findByRole('button', { name: /Ada Chen/ });
    expect(within(opener).queryByRole('link')).toBeNull();
    fireEvent.click(opener);
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getByText('Ada Chen').closest('a')).toBeNull();
    if (!href) {
      expect(drawer.queryByRole('link')).toBeNull();
      return;
    }
    const link = drawer.getByRole('link', {
      name: '@' + username.replace(/^@/, ''),
    });
    expect(link.getAttribute('href')).toBe(href);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  }
);

it('clears Instagram profile links when switching to an unnamed conversation or a Facebook account', async () => {
  vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
  const person = { ...row, platform: 'instagram', username: 'ada.shop' };
  const anonymous: Conversation = {
    ...row,
    id: 'no-name',
    platform: 'instagram',
    name: null,
    correspondentId: '999',
  };
  const other = { ...row, id: 'other-thread', platform: 'facebook' };
  function history(conversation: Conversation, text: string) {
    return Response.json({
      conversation,
      version: row.version,
      hasOlder: false,
      messages: [
        {
          id: 'm-' + conversation.id,
          text,
          version: row.version,
          type: 'text',
          direction: 'inbound',
          occurredAt: row.lastActivityAt,
        },
      ],
    });
  }
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({
        integrations: [
          { ...page('shop', 'London'), identifier: 'instagram' },
          page('other', 'Oslo'),
        ],
      });
    if (path === '/direct-messages/events')
      return new Response(new ReadableStream(), {
        headers: { 'content-type': 'text/event-stream' },
      });
    const conversations = '/direct-messages/conversations';
    if (path === conversations + '?integrationId=shop')
      return Response.json({
        conversations: [person, anonymous],
        version: row.version,
        cursor: null,
      });
    if (path === conversations + '?integrationId=other')
      return Response.json({
        conversations: [other],
        version: row.version,
        cursor: null,
      });
    if (path === conversations + '/conversation/messages?integrationId=shop')
      return history(person, 'Instagram order');
    if (path === conversations + '/no-name/messages?integrationId=shop')
      return history(anonymous, 'Anonymous order');
    if (path === conversations + '/other-thread/messages?integrationId=other')
      return history(other, 'Other account');
    throw new Error('Unexpected request: ' + path);
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByRole('button', { name: /Ada Chen/ }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(await drawer.findByText('Instagram order')).toBeTruthy();
  expect(
    drawer.getByRole('link', { name: '@ada.shop' }).getAttribute('href')
  ).toBe('https://www.instagram.com/ada.shop/');
  fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('button', { name: /999/ }));
  const unnamed = within(screen.getByRole('dialog'));
  expect(await unnamed.findByText('Anonymous order')).toBeTruthy();
  expect(unnamed.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Oslo/ }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: /Ada Chen/ }));
  const facebook = within(await screen.findByRole('dialog'));
  expect(await facebook.findByText('Other account')).toBeTruthy();
  expect(facebook.queryByRole('link')).toBeNull();
});

it('shows the labels assigned to each conversation and keeps the unread badge', async () => {
  const labels = [
    { id: 'vip', name: 'VIP customer' },
    { id: 'follow', name: 'Needs follow-up' },
  ];
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({ integrations: [page('one', 'London')] });
    if (path === '/direct-messages/events')
      return new Response(null, { status: 503 });
    return Response.json({
      conversations: [
        { ...row, labels },
        { ...row, id: 'other', name: 'Mina Park', labels: [] },
      ],
      labels,
      version: '9',
    });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  const tagged = await screen.findByRole('button', { name: /Ada Chen/ });
  const untagged = screen.getByRole('button', { name: /Mina Park/ });
  expect(within(tagged).getByText('99+')).toBeTruthy();
  for (const label of labels) {
    expect(within(tagged).getByText(label.name)).toBeTruthy();
    expect(within(untagged).queryByText(label.name)).toBeNull();
  }
});

it('restarts each filtered list, clears an empty match and drops all filters when switching to a channel without folders', async () => {
  const queries: URLSearchParams[] = [];
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({
        integrations: [
          page('one', 'London'),
          { ...page('two', 'Oslo'), identifier: 'tiktok-business' },
        ],
      });
    if (path === '/direct-messages/events')
      return new Response(null, { status: 503 });
    const params = new URL(path, 'https://example.test').searchParams;
    queries.push(params);
    const empty = params.has('keyword');
    const more = params.has('cursor');
    return Response.json({
      version: '9',
      conversations: empty
        ? []
        : more
        ? [{ ...row, id: 'old', name: 'Older' }]
        : [row],
      cursor: empty || more ? null : 'next',
      labels: [{ id: 'one-label', name: 'Orders' }],
    });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByRole('button', { name: /load more/i }));
  await screen.findByText('Older');
  const unread = screen.getByRole('switch', { name: 'Unread only' });
  expect(unread.getAttribute('aria-checked')).toBe('false');
  expect(screen.queryByRole('combobox', { name: 'Folder' })).toBeNull();
  const folder = within(screen.getByRole('group', { name: 'Folder' }));
  expect(folder.getAllByRole('button').map((el) => el.textContent)).toEqual([
    'All',
    'Inbox',
    'Requests',
    'Spam',
  ]);
  fireEvent.click(folder.getByRole('button', { name: 'All', pressed: true }));
  expect(queries).toHaveLength(2);
  fireEvent.click(folder.getByRole('button', { name: 'Requests' }));
  expect(
    folder.getByRole('button', { name: 'Requests', pressed: true })
  ).toBeTruthy();
  await screen.findByText('Ada Chen');
  expect(screen.queryByText('Older')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Orders' }));
  await screen.findByText('Ada Chen');
  fireEvent.click(unread);
  await screen.findByText('Ada Chen');
  expect(unread.getAttribute('aria-checked')).toBe('true');
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'item #1' },
  });
  expect(
    await screen.findByText('No conversations match your filters.')
  ).toBeTruthy();
  expect(queries.slice(2).every((p) => !p.has('cursor'))).toBe(true);
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    integrationId: 'one',
    keyword: 'item #1',
    unreadOnly: 'true',
    folder: 'requests',
    tag: 'one-label',
  });
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  await screen.findByText('Ada Chen');
  expect(unread.getAttribute('aria-checked')).toBe('false');
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({ integrationId: 'one' });
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  expect(
    folder.getByRole('button', { name: 'All', pressed: true })
  ).toBeTruthy();
  fireEvent.click(folder.getByRole('button', { name: 'Spam' }));
  await screen.findByText('Ada Chen');
  fireEvent.click(screen.getByRole('button', { name: 'Orders' }));
  await screen.findByText('Ada Chen');
  fireEvent.click(screen.getByRole('button', { name: /Oslo/ }));
  await screen.findByText('Ada Chen');
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({ integrationId: 'two' });
  expect(screen.queryByRole('group', { name: 'Folder' })).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Orders' }).getAttribute('aria-pressed')
  ).toBe('false');
});

it('keeps the drawer open when the last match leaves a live view and updates the read-only header', async () => {
  vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
  const label = { id: 'label', name: 'Orders' };
  const tagged = { ...row, labels: [label] };
  let stream!: ReadableStreamDefaultController;
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({ integrations: [page('one', 'London')] });
    if (path === '/direct-messages/events')
      return new Response(
        new ReadableStream({
          start(controller) {
            stream = controller;
          },
        }),
        {
          headers: { 'content-type': 'text/event-stream' },
        }
      );
    if (path.includes('/messages?'))
      return Response.json({
        conversation: tagged,
        messages: [],
        version: '9',
      });
    if (path.includes('/changes?')) {
      if (path.includes('conversationId='))
        return Response.json({
          version: '10',
          conversation: { ...row, labels: [], version: '10' },
          messages: [],
        });
      return Response.json({
        version: '10',
        conversations: [],
        removedIds: [row.id],
        labels: [label],
      });
    }
    return Response.json({
      conversations: [tagged],
      labels: [label],
      version: '9',
    });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByRole('button', { name: 'Orders' }));
  fireEvent.click(await screen.findByText('Ada Chen'));
  const drawer = await screen.findByRole('dialog');
  await within(drawer).findByRole('log');
  expect(within(drawer).getByText('Orders')).toBeTruthy();
  expect(
    within(drawer).queryByRole('button', { name: 'Edit labels' })
  ).toBeNull();
  stream.enqueue(
    new TextEncoder().encode(
      'id: 10\nevent: change\ndata: {"integrationId":"one","version":"10"}\n\n'
    )
  );
  await vi.waitFor(() =>
    expect(within(drawer).queryByText('Orders')).toBeNull()
  );
  expect(screen.getByRole('dialog')).toBe(drawer);
  fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
  expect(
    await screen.findByText('No conversations match your filters.')
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Orders' })).toBeTruthy();
});

it('edits workspace labels and toggles membership from the drawer while the stream is offline', async () => {
  const labels: { id: string; name: string }[] = [];
  let assigned = false;
  let version = 9;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/integrations/list')
      return Response.json({ integrations: [page('one', 'London')] });
    if (path === '/direct-messages/events')
      return new Response(null, { status: 503 });
    const url = new URL(path, 'https://example.test');
    if (url.searchParams.get('integrationId') !== 'one')
      return new Response(null, { status: 404 });
    const route = url.pathname;
    const method = init.method ?? 'GET';
    if (method !== 'GET') {
      const name = init.body && JSON.parse(String(init.body)).name;
      if (route === '/direct-messages/labels' && method === 'POST') {
        if (labels.length) return new Response(null, { status: 409 });
        if (JSON.parse(String(init.body)).conversationId !== row.id)
          return new Response(null, { status: 400 });
        labels.push({ id: 'orders', name });
        assigned = true;
      } else if (route === '/direct-messages/labels/orders') {
        if (method === 'PATCH') labels[0].name = name;
        else if (method === 'DELETE') labels.splice(0);
      } else if (
        route === '/direct-messages/conversations/conversation/labels/orders'
      ) {
        assigned = method === 'PUT';
      } else return new Response(null, { status: 404 });
      version++;
      return Response.json(labels[0] ?? {});
    }
    const conversation = {
      ...row,
      version: String(version),
      labels: assigned ? labels : [],
    };
    return Response.json({
      conversation,
      conversations: [conversation],
      labels,
      messages: [],
      version: String(version),
    });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByText('Ada Chen'));
  const conversation = await screen.findByRole('dialog');
  const opener = within(conversation).getByRole('button', {
    name: 'Edit labels',
  });
  expect(opener.getAttribute('aria-haspopup')).toBe('dialog');
  fireEvent.click(opener);
  const editor = screen.getByRole('dialog', { name: 'Edit labels' });
  const drawer = within(editor);
  expect(document.activeElement).toBe(drawer.getByRole('textbox'));
  expect(screen.getAllByRole('dialog')).toHaveLength(2);
  const enter = (name: string) => {
    fireEvent.change(drawer.getByRole('textbox', { name: 'Label name' }), {
      target: { value: name },
    });
  };
  enter('Orders');
  fireEvent.click(drawer.getByRole('button', { name: 'Create and add' }));
  const check = await drawer.findByRole('checkbox', { name: 'Orders' });
  expect((check as HTMLInputElement).checked).toBe(true);
  const item = within(screen.getByRole('listitem'));
  expect(await item.findByText('Orders')).toBeTruthy();
  enter('Orders');
  fireEvent.click(drawer.getByRole('button', { name: 'Create and add' }));
  expect(await drawer.findByText('That label already exists.')).toBeTruthy();
  fireEvent.click(drawer.getByRole('button', { name: 'Edit Orders' }));
  enter('Priority');
  fireEvent.click(drawer.getByRole('button', { name: 'Save' }));
  fireEvent.click(await drawer.findByRole('checkbox', { name: 'Priority' }));
  await vi.waitFor(() =>
    expect(
      (drawer.getByRole('checkbox', { name: 'Priority' }) as HTMLInputElement)
        .checked
    ).toBe(false)
  );
  expect(screen.getByRole('button', { name: 'Priority' })).toBeTruthy();
  await vi.waitFor(() => expect(item.queryByText('Priority')).toBeNull());
  fireEvent.click(drawer.getByRole('checkbox', { name: 'Priority' }));
  await vi.waitFor(() =>
    expect(
      (drawer.getByRole('checkbox', { name: 'Priority' }) as HTMLInputElement)
        .checked
    ).toBe(true)
  );
  expect(await item.findByText('Priority')).toBeTruthy();
  expect(item.queryByText('Orders')).toBeNull();
  fireEvent.click(drawer.getByRole('button', { name: 'Delete Priority' }));
  expect(
    drawer.getByText('Delete this label from every conversation?')
  ).toBeTruthy();
  fireEvent.click(drawer.getByRole('button', { name: 'Delete' }));
  await vi.waitFor(() => expect(screen.queryByText('Priority')).toBeNull());
  fireEvent.keyDown(drawer.getByRole('textbox'), { key: 'Escape' });
  expect(screen.getByRole('dialog')).toBe(conversation);
  expect(document.activeElement).toBe(opener);
  expect(document.body.classList.contains('bottomSheetOpen')).toBe(true);
  for (const dismiss of ['button', 'backdrop', 'cancel']) {
    fireEvent.click(opener);
    const modal = screen.getByRole('dialog', { name: 'Edit labels' });
    if (dismiss === 'button')
      fireEvent.click(within(modal).getByRole('button', { name: 'Close' }));
    else if (dismiss === 'cancel')
      fireEvent(modal, new Event('cancel', { cancelable: true }));
    else fireEvent.click(modal);
    expect(screen.getByRole('dialog')).toBe(conversation);
    expect(document.activeElement).toBe(opener);
  }
});

it('localizes the search and label editor in the active workspace language', async () => {
  await i18next.changeLanguage('zh');
  vi.stubGlobal('fetch', async (path: string) =>
    path === '/integrations/list'
      ? Response.json({ integrations: [page('one', 'London')] })
      : Response.json({
          conversation: row,
          conversations: [row],
          version: row.version,
          labels: [],
          messages: [],
        })
  );
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  await screen.findByText('Ada Chen');
  expect(
    screen.getByRole('searchbox', { name: '搜索姓名、用户名或消息内容' })
  ).toBeTruthy();
  expect(screen.queryByText('仅未读')).toBeNull();
  const folders = within(screen.getByRole('group', { name: '文件夹' }));
  expect(
    folders.getByRole('button', { name: '全部', pressed: true })
  ).toBeTruthy();
  expect(folders.getByRole('button', { name: '消息请求' })).toBeTruthy();
  fireEvent.click(screen.getByText('Ada Chen'));
  fireEvent.click(screen.getByRole('button', { name: '编辑标签' }));
  expect(
    within(screen.getByRole('dialog', { name: '编辑标签' })).getByRole(
      'button',
      { name: '创建并添加' }
    )
  ).toBeTruthy();
});

it('stops paging a deleted label without losing access to the channel', async () => {
  const label = { id: 'label', name: 'Orders' };
  let stream!: ReadableStreamDefaultController;
  let deleted = false;
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/integrations/list')
      return Response.json({ integrations: [page('one', 'London')] });
    if (path === '/direct-messages/events')
      return new Response(
        new ReadableStream({
          start(s) {
            stream = s;
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } }
      );
    if (path.includes('/changes?'))
      return Response.json({
        version: '10',
        labels: [],
        conversations: [],
        removedIds: [row.id],
      });
    if (deleted && path.includes('tag='))
      return new Response(null, { status: 404 });
    return Response.json({
      conversations: [row],
      labels: deleted ? [] : [label],
      version: deleted ? '10' : '9',
      cursor: 'more',
    });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByRole('button', { name: 'Orders' }));
  await screen.findByText('Ada Chen');
  // Act on the first visible empty result. A later render used to clear
  // the deleted tag only after a folder switch requested it again.
  const inbox = screen.getByRole('button', { name: 'Inbox' });
  const changed = new Promise<boolean>((resolve) => {
    const observer = new MutationObserver(() => {
      if (!screen.queryByText('No conversations match your filters.')) return;
      observer.disconnect();
      const paging = !!screen.queryByRole('button', { name: /load more/i });
      inbox.click();
      resolve(paging);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  deleted = true;
  stream.enqueue(
    new TextEncoder().encode(
      'id: 10\nevent: change\ndata: {"integrationId":"one","version":"10"}\n\n'
    )
  );
  expect(await changed).toBe(false);
  expect(await screen.findByText('Ada Chen')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Orders' })).toBeNull();
});

it('marks only the importing channel as busy and switches to a completed empty inbox', async () => {
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/integrations/list')
      return Response.json({
        integrations: [page('one', 'London'), page('two', 'Oslo')],
      });
    if (path === '/direct-messages/events')
      return new Response(null, { status: 503 });
    if (init.method === 'POST') return Response.json({ queued: false });
    const running = path.includes('integrationId=one');
    return Response.json({
      conversations: [],
      version: '1',
      sync: [
        {
          folder: 'inbox',
          version: '1',
          status: running ? 'running' : 'completed',
        },
      ],
    });
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  await screen.findByText('Syncing conversations…');
  const london = screen.getByRole('button', { name: 'London (Facebook)' });
  const oslo = screen.getByRole('button', { name: 'Oslo (Facebook)' });
  expect(london.getAttribute('aria-busy')).toBe('true');
  expect(oslo.getAttribute('aria-busy')).not.toBe('true');
  fireEvent.click(oslo);
  await screen.findByText('There are no messages yet.');
  expect(oslo.getAttribute('aria-busy')).not.toBe('true');
  expect(screen.queryByText('Syncing conversations…')).toBeNull();
});

const templatePolicy: ReplyPolicy = {
  policyVersion: row.version,
  serverTime: '2026-12-01T12:00:00Z',
  eligibility: {
    allowed: true,
    reason: null,
    deadline: '2026-12-01T12:10:00Z',
  },
  capabilities: { send: true },
};

function acceptedTemplate(
  policy: ReplyPolicy,
  content: Pick<Message, 'text' | 'tag' | 'display'>
) {
  return Response.json({
    ...policy,
    policyVersion: '10',
    message: {
      id: 'out',
      type: 'template',
      sendState: 'accepted',
      direction: 'outbound',
      origin: 'manual',
      occurredAt: policy.serverTime,
      version: '10',
      ...content,
    } satisfies Message,
  });
}

it('hides template management and picking by default without hiding earlier cards', async () => {
  mockInbox(() => [page('one', 'London')], {
    history: {
      ...templatePolicy,
      messages: [
        {
          id: 'old',
          type: 'template',
          direction: 'outbound',
          origin: 'manual',
          version: '8',
          occurredAt: '2026-12-01T11:10:00Z',
          display: { cards: [{ kind: 'card', title: 'Earlier order' }] },
        },
      ],
    },
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByText('Ada Chen'));
  expect(await screen.findByText('Earlier order')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Emoji' })).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Message templates', hidden: true })
  ).toBeNull();
});

it('keeps template controls off when explicitly disabled or when DMs are read only', () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'false');
  expect(directMessagesTemplatesEnabled()).toBe(false);
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  expect(directMessagesTemplatesEnabled()).toBe(true);
  vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', 'true');
  expect(directMessagesTemplatesEnabled()).toBe(false);
});

it('hides templates for a readable channel that needs fresh send permission', async () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  mockInbox(() => [
    {
      ...page('one', 'London'),
      directMessages: { status: 'ready', reconnect: true },
    },
  ]);
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  expect(await screen.findByRole('region', { name: 'London' })).toBeTruthy();
  expect(screen.getByText('Messaging permission required.')).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Message templates' })
  ).toBeNull();
});

it.each([403, 200])(
  'hides both template entries after send consent is lost (HTTP %s)',
  async (status) => {
    vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
    mockInbox(() => [page('one', 'London')], {
      history: templatePolicy,
      send: () => {
        return Response.json(
          {
            ...(status === 403 && { reason: 'missing_consent' }),
            policyVersion: '10',
            serverTime: templatePolicy.serverTime,
            eligibility: {
              allowed: false,
              reason: 'missing_consent',
              deadline: null,
            },
            capabilities: { send: false },
            ...(status === 200 && {
              message: {
                id: 'out',
                type: 'text',
                direction: 'outbound',
                origin: 'manual',
                occurredAt: templatePolicy.serverTime,
                text: 'Hi',
                version: '10',
                sendState: 'failed',
                failureReason: 'missing_consent',
              },
            }),
          },
          { status }
        );
      },
    });
    render(<Workspace>{await DirectMessagesPage()}</Workspace>);
    fireEvent.click(await screen.findByText('Ada Chen'));
    const drawer = within(await screen.findByRole('dialog'));
    await drawer.findByRole('button', { name: 'Message templates' });
    const entries = () =>
      screen.queryAllByRole('button', {
        name: 'Message templates',
        hidden: true,
      });
    expect(entries()).toHaveLength(2);
    const text = drawer.getByRole('textbox', { name: 'Reply' });
    fireEvent.change(text, { target: { value: 'Hi' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Send' }));
    await drawer.findByRole('button', { name: /Reconnect channel/ });
    expect(entries()).toHaveLength(0);
    const current = screen.getByRole('textbox', {
      name: 'Reply',
    }) as HTMLTextAreaElement;
    expect(current.value).toBe(status === 403 ? 'Hi' : '');
    if (status === 200) expect(drawer.getByText('Hi')).toBeTruthy();
  }
);

it('locks the template drawer to the selected Meta channel until dismissal', async () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  const requests: string[] = [];
  mockInbox(
    () => [
      page('london', 'London'),
      { ...page('tokyo', 'Tokyo'), identifier: 'tiktok-business' },
    ],
    {
      templates: (path) => {
        requests.push(path);
        return Response.json([
          {
            id: 'card',
            name: 'Returns',
            type: 'button',
            revision: 'one',
            content: {
              text: 'How can we help?',
              buttons: [{ type: 'postback', title: 'Help', payload: 'HELP' }],
            },
          },
        ]);
      },
    }
  );
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  const gear = await screen.findByRole('button', { name: 'Message templates' });
  const tokyo = screen.getByRole('button', { name: /Tokyo/ });
  gear.focus();
  fireEvent.click(gear);
  const dialog = await screen.findByRole('dialog', {
    name: 'Message templates',
  });
  expect(
    within(dialog).getByRole('heading', { level: 2 }).textContent
  ).toContain('London · Facebook');
  expect(await within(dialog).findByText('Returns')).toBeTruthy();
  expect(dialog.textContent).not.toContain('Tokyo');
  fireEvent.click(tokyo);
  expect(screen.getByRole('region', { name: 'London' })).toBeTruthy();
  expect(requests).toEqual(['/direct-messages/templates?integrationId=london']);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(gear);
  fireEvent.click(tokyo);
  expect(screen.getByRole('region', { name: 'Tokyo' })).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Message templates' })
  ).toBeNull();
});

it('previews, validates, creates, edits and deletes templates from the channel drawer', async () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  let saved: any[] = [];
  const writes: any[] = [];
  mockInbox(() => [page('london', 'London')], {
    templates: (path, init) => {
      if (!init.method || init.method === 'GET') return Response.json(saved);
      const body = init.body && JSON.parse(String(init.body));
      writes.push([init.method, path, body]);
      if (init.method === 'DELETE') {
        saved = [];
        return new Response(null, { status: 204 });
      }
      saved = [{ id: 'card', revision: 'v' + writes.length, ...body }];
      return Response.json(saved[0], {
        status: init.method === 'POST' ? 201 : 200,
      });
    },
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Message templates' })
  );
  const drawer = within(await screen.findByRole('dialog'));
  fireEvent.click(await drawer.findByRole('button', { name: 'New' }));
  const field = (name: string, value: string) =>
    fireEvent.change(drawer.getByLabelText(name), { target: { value } });
  const save = () =>
    drawer.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  const preview = drawer.getByRole('region', { name: 'Preview' });
  expect(preview.textContent).toContain('Add content to see a preview here.');
  expect(drawer.queryByText(/Enter a template name/)).toBeNull();
  expect(drawer.getByRole('option', { name: 'Product' })).toBeTruthy();
  field('Name', 'Orders');
  field('Button text', 'Where is it?');
  field('Button label', 'Track');
  field('URL', 'javascript:alert(1)');
  expect(save().disabled).toBe(true);
  expect(drawer.getByText(/Each URL button needs an HTTPS link/)).toBeTruthy();
  field('URL', 'https://shop.example/track');
  expect(drawer.getByRole('region', { name: 'Preview' }).textContent).toContain(
    'Where is it?'
  );
  expect(drawer.getByRole('region', { name: 'Preview' }).textContent).toContain(
    'Track'
  );
  fireEvent.click(save());
  await drawer.findByRole('button', { name: 'Orders' });
  expect(writes).toEqual([
    [
      'POST',
      '/direct-messages/templates?integrationId=london',
      {
        name: 'Orders',
        type: 'button',
        content: {
          text: 'Where is it?',
          buttons: [
            {
              type: 'web_url',
              title: 'Track',
              url: 'https://shop.example/track',
            },
          ],
        },
      },
    ],
  ]);
  field('Type', 'generic');
  field('Title', 'New arrivals');
  field('Image URL', 'https://shop.example/image.jpg');
  field('Subtitle', 'Today');
  expect(
    drawer.getByRole('region', { name: 'Preview' }).querySelector('img')?.src
  ).toBe('https://shop.example/image.jpg');
  field('Name', '');
  expect(save().disabled).toBe(true);
  expect(drawer.getByText(/Enter a template name/)).toBeTruthy();
  field('Name', 'News');
  fireEvent.click(save());
  await drawer.findByRole('button', { name: 'News' });
  expect(writes[1]).toMatchObject([
    'PUT',
    '/direct-messages/templates/card?integrationId=london',
    {
      type: 'generic',
      content: {
        title: 'New arrivals',
        subtitle: 'Today',
        imageUrl: 'https://shop.example/image.jpg',
      },
    },
  ]);
  field('Type', 'product');
  field('Product IDs', '120,121');
  expect(save().disabled).toBe(false);
  fireEvent.click(drawer.getByRole('button', { name: 'Delete' }));
  fireEvent.click(drawer.getByRole('button', { name: 'Confirm deletion' }));
  await vi.waitFor(() =>
    expect(drawer.queryByRole('button', { name: 'News' })).toBeNull()
  );
  expect(writes[2].slice(0, 2)).toEqual([
    'DELETE',
    '/direct-messages/templates/card?integrationId=london',
  ]);
});

it('selects only a saved template in the composer, renders the sent copy and keeps the library available on expiry', async () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  const ref = { id: 'card', revision: 'v1' };
  const imageUrl = 'https://shop.example/item.jpg';
  const sent = mockInbox(() => [page('one', 'London')], {
    history: templatePolicy,
    templates: () =>
      Response.json([
        {
          ...ref,
          name: 'Returns',
          type: 'generic',
          content: { title: 'See our store', imageUrl },
        },
      ]),
    send: () =>
      acceptedTemplate(
        {
          ...templatePolicy,
          eligibility: {
            allowed: false,
            reason: 'expired',
            deadline: templatePolicy.serverTime,
          },
        },
        {
          text: 'See our store',
          display: {
            cards: [{ kind: 'card', title: 'See our store', imageUrl }],
          },
        }
      ),
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByText('Ada Chen'));
  const conversationDialog = within(await screen.findByRole('dialog'));
  const picker = await conversationDialog.findByRole('button', {
    name: 'Message templates',
  });
  fireEvent.click(picker);
  const choose = () =>
    conversationDialog.findByRole('button', { name: 'Returns' });
  expect((await choose()).textContent).toContain('Generic · See our store');
  fireEvent.click(await choose());
  expect(conversationDialog.queryByLabelText('Title')).toBeNull();
  expect(
    conversationDialog.getByRole('region', { name: 'Preview' }).textContent
  ).toContain('See our store');
  const send = () =>
    conversationDialog.getByRole('button', {
      name: 'Send template',
    }) as HTMLButtonElement;
  fireEvent.click(send());
  await conversationDialog.findByText(/reply window has closed/i);
  expect(sent).toEqual([
    { clientIdempotencyKey: expect.any(String), template: ref },
  ]);
  const log = within(conversationDialog.getByRole('log'));
  expect(log.getByText('See our store')).toBeTruthy();
  expect(conversationDialog.getByRole('log').querySelector('img')?.src).toBe(
    imageUrl
  );
  fireEvent.click(picker);
  fireEvent.click(await choose());
  expect(send().disabled).toBe(true);
  for (const action of ['Edit', 'Manage', 'New']) {
    fireEvent.click(conversationDialog.getByRole('button', { name: action }));
    const library = await screen.findByRole('dialog', {
      name: 'Message templates',
    });
    const field = (await within(library).findByLabelText(
      'Name'
    )) as HTMLInputElement;
    expect(field.value).toBe(action === 'New' ? '' : 'Returns');
    expect(within(library).queryByRole('button', { name: /Send/ })).toBeNull();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(document.body.classList.contains('bottomSheetOpen')).toBe(true);
  }
  expect(sent).toHaveLength(1);
});

it('localizes the template library and only offers Product on Facebook', async () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  await i18next.changeLanguage('zh');
  mockInbox(
    () => [{ ...page('ig', 'Shanghai'), identifier: 'instagram-standalone' }],
    { templates: () => Response.json([]) }
  );
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByRole('button', { name: '消息模板' }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(await drawer.findByRole('button', { name: '新建' })).toBeTruthy();
  expect(drawer.getByRole('option', { name: '按钮' })).toBeTruthy();
  expect(drawer.getByRole('option', { name: '图文卡片' })).toBeTruthy();
  expect(drawer.queryByRole('option', { name: '商品' })).toBeNull();
});

it('keeps the notice below the open template list when a draft enters Human Agent', async () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  const sent = mockInbox(() => [page('one', 'London')], {
    history: {
      ...templatePolicy,
      eligibility: {
        ...templatePolicy.eligibility,
        source: 'standard',
        deadline: '2026-12-01T12:00:03Z',
        humanAgentDeadline: '2026-12-07T12:00:03Z',
      },
    },
    templates: () => Response.json([]),
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  const opener = await screen.findByText('Ada Chen');
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  await act(async () => fireEvent.click(opener));
  const drawer = within(screen.getByRole('dialog'));
  const input = drawer.getByRole('textbox', { name: 'Reply' });
  fireEvent.change(input, { target: { value: 'Your receipt is ready.' } });
  await act(async () =>
    fireEvent.click(drawer.getByRole('button', { name: 'Message templates' }))
  );
  expect(drawer.queryByText(/Manual replies only/)).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  const list = drawer.getByRole('region', { name: 'Message templates' });
  const notice = drawer.getByText(/Human Agent · Manual replies only/);
  // The bottom-full panel must be anchored above the notice and the input.
  const anchor = list.closest('.relative');
  expect(anchor?.contains(notice)).toBe(true);
  expect(anchor?.contains(input)).toBe(true);
  expect(list.contains(notice)).toBe(false);
  expect(
    drawer.getByRole('button', { name: 'Send' }).hasAttribute('disabled')
  ).toBe(false);
  expect(sent).toEqual([]);
});

it('keeps the Human Agent notice visible and sends only the selected template on click', async () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  const policy: ReplyPolicy = {
    ...templatePolicy,
    eligibility: { ...templatePolicy.eligibility, source: 'human_agent' },
  };
  const sent = mockInbox(() => [page('one', 'London')], {
    history: policy,
    templates: () =>
      Response.json(
        ['Address', 'Delivery'].map((name) => ({
          id: name,
          revision: name + '1',
          name,
          type: 'generic',
          content: { title: name, subtitle: 'Support' },
        }))
      ),
    send: () =>
      acceptedTemplate(policy, {
        text: 'Delivery',
        tag: 'HUMAN_AGENT',
        display: {
          cards: [{ kind: 'card', title: 'Delivery', subtitle: 'Support' }],
        },
      }),
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(await screen.findByText('Ada Chen'));
  const conversationDialog = within(await screen.findByRole('dialog'));
  fireEvent.click(
    await conversationDialog.findByRole('button', { name: 'Message templates' })
  );
  fireEvent.click(
    await conversationDialog.findByRole('button', { name: 'Address' })
  );
  expect(conversationDialog.queryByRole('checkbox')).toBeNull();
  expect(
    conversationDialog.getByText(
      'Human Agent · Manual replies only. Promotional messages are not allowed.'
    )
  ).toBeTruthy();
  const send = () =>
    conversationDialog.getByRole('button', {
      name: 'Send template',
    }) as HTMLButtonElement;
  expect(send().disabled).toBe(false);
  fireEvent.click(conversationDialog.getByRole('button', { name: 'Delivery' }));
  expect(send().disabled).toBe(false);
  expect(sent).toEqual([]);
  fireEvent.click(send());
  await vi.waitFor(() =>
    expect(sent).toEqual([
      {
        template: { id: 'Delivery', revision: 'Delivery1' },
        inquiryAnswer: true,
        clientIdempotencyKey: expect.any(String),
      },
    ])
  );
});

it('closes the template drawer and clears the visible library on sign-out', async () => {
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  mockInbox(() => [page('one', 'London')], {
    templates: () =>
      Response.json([
        {
          id: 'draft',
          revision: 'one',
          name: 'Private',
          type: 'generic',
          content: { title: 'Private card', subtitle: 'Support' },
        },
      ]),
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Message templates' })
  );
  expect(await screen.findByText('Private card')).toBeTruthy();
  fireEvent(window, new Event('postiz:sign-out'));
  expect(screen.queryByText('Private card')).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Message templates' })
  ).toBeNull();
});

it('previews files locally and submits only the selected image when saving the template', async () => {
  const create = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValue('blob:template-preview');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.stubEnv('DIRECT_MESSAGES_TEMPLATES_ENABLED', 'true');
  const path = 'https://shop.example/public-card.png';
  const uploads: FormData[] = [];
  mockInbox(() => [page('london', 'London')], {
    templates: (_path, init) => {
      if (init.method !== 'POST') return Response.json([]);
      const form = init.body as FormData;
      uploads.push(form);
      const template = JSON.parse(String(form.get('template')));
      return Response.json(
        {
          ...template,
          id: 'saved',
          revision: 'one',
          content: { ...template.content, imageUrl: path },
        },
        { status: 201 }
      );
    },
  });
  render(<Workspace>{await DirectMessagesPage()}</Workspace>);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Message templates' })
  );
  const dialog = await screen.findByRole('dialog');
  const area = within(dialog);
  fireEvent.change(await area.findByLabelText('Type'), {
    target: { value: 'generic' },
  });
  const pick = (file: File) =>
    fireEvent.change(dialog.querySelector('input[type=file]')!, {
      target: { files: [file] },
    });
  pick(new File(['text'], 'fake.png', { type: 'image/png' }));
  expect(await area.findByText(/Choose a JPG or PNG image/)).toBeTruthy();
  expect(uploads).toHaveLength(0);
  const bytes = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg=='
    ),
    (c) => c.charCodeAt(0)
  );
  pick(new File([bytes], 'card.png', { type: 'image/png' }));
  const image = () =>
    area.getByRole('region', { name: 'Preview' }).querySelector('img');
  await area.findByRole('button', { name: 'Remove image' });
  expect(image()?.src).toBe('blob:template-preview');
  expect(uploads).toHaveLength(0);
  fireEvent.click(area.getByRole('button', { name: 'Remove image' }));
  expect(image()).toBeNull();
  expect(revoke).toHaveBeenCalledWith('blob:template-preview');
  fireEvent.change(area.getByLabelText('Name'), {
    target: { value: 'Test card' },
  });
  fireEvent.change(area.getByLabelText('Title'), {
    target: { value: 'A new card' },
  });
  pick(new File([bytes], 'next.png', { type: 'image/png' }));
  await area.findByRole('button', { name: 'Remove image' });
  fireEvent.click(area.getByRole('button', { name: 'Save' }));
  await area.findByDisplayValue(path);
  expect(image()?.src).toBe(path);
  expect(uploads).toHaveLength(1);
  expect((uploads[0].get('image') as File).name).toBe('next.png');
  expect(uploads[0].get('template')).not.toContain('blob:');
  create.mockRestore();
  revoke.mockRestore();
});

it('opens the conversation linked from a comment on the correct channel even outside the first inbox page', async () => {
  mockInbox(() => [page('other', 'Oslo'), page('one', 'London')], {
    history: templatePolicy,
    omitFromList: true,
  });
  const searchParams = Promise.resolve({
    integrationId: 'one',
    conversationId: row.id,
  });
  render(<Workspace>{await DirectMessagesPage({ searchParams })}</Workspace>);
  expect(await screen.findByRole('dialog', { name: 'Ada Chen' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'London' })).toBeTruthy();
});
