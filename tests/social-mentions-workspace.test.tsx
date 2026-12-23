// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import type { CommentPage } from '@gitroom/helpers/utils/social-comments';
import type {
  MentionHandling,
  MentionScope,
  MentionWrite,
  SocialMention,
} from '@gitroom/helpers/utils/social-mentions';
import SocialCommentsPage from '@gitroom/frontend/app/(app)/(site)/social-comments/page';
import { ContextWrapper } from '@gitroom/frontend/components/layout/user.context';
import i18next from '@gitroom/react/translation/i18next';
import { Toaster } from '@gitroom/react/toaster/toaster';
vi.mock('next/navigation', () => ({ usePathname: () => '/social-comments' }));
beforeEach(() => {
  // jsdom has no layout observer for the tooltip's floating element.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubEnv('META_COMMENTS_ENABLED', 'true');
  vi.stubEnv('TIKTOK_COMMENTS_ENABLED', 'true');
  vi.stubEnv('TIKTOK_MENTIONS_ENABLED', 'true');
  vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', 'true');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
});

const accounts = [
  {
    id: 'ig',
    identifier: 'instagram-standalone',
    name: 'Shop',
    internalId: '1',
  },
  { id: 'page', identifier: 'facebook', name: 'Store', internalId: '2' },
];
const tikTok = [
  {
    id: 'tok',
    identifier: 'tiktok-business',
    name: 'Cafe',
    internalId: '4',
    socialComments: true,
  },
];
async function open(
  answer: (url: URL, init?: RequestInit) => Response,
  language = 'en',
  integrations = accounts
) {
  await i18next.changeLanguage(language);
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/integrations/list') return Response.json({ integrations });
    return answer(new URL(path, 'https://local.test'), init);
  });
  render(
    <ContextWrapper
      user={{ id: 'me', orgId: 'team', tier: 'PRO', role: 'USER' } as any}
    >
      <Toaster />
      <SocialCommentsPage />
    </ContextWrapper>
  );
}

it('does not ask members to connect for disabled comments when only TikTok mentions are enabled', async () => {
  vi.stubEnv('META_COMMENTS_ENABLED', 'false');
  vi.stubEnv('TIKTOK_COMMENTS_ENABLED', 'false');
  await open(() => new Response(null, { status: 403 }));
  await screen.findByText('Connect Channels');
  expect(screen.queryByText('Connect a channel to read comments.')).toBeNull();
});

it('opens only caption mentions on official TikTok channels when both comment queues are off', async () => {
  vi.stubEnv('META_COMMENTS_ENABLED', 'false');
  vi.stubEnv('TIKTOK_COMMENTS_ENABLED', 'false');
  const paths: string[] = [];
  const integrations = [
    ...accounts,
    {
      ...tikTok[0],
      id: 'unavailable',
      name: 'Old account',
      socialComments: false,
    },
    { ...tikTok[0], id: 'browser', name: 'Browser', browserPublishing: true },
    ...tikTok,
  ];
  await open(
    (url) => {
      paths.push(url.pathname);
      if (url.pathname !== '/social-comments/tok/mentions')
        return Response.json({ rows: [], cursor: null });
      return Response.json({
        types: ['caption'],
        manage: false,
        rows: [{ id: '1', type: 'caption', text: 'Try their coffee' }],
        cursor: null,
      });
    },
    'en',
    integrations
  );
  await screen.findByText('Try their coffee');
  expect(paths).toEqual(['/social-comments/tok/mentions']);
  expect(
    screen.getByRole('button', { name: 'Cafe (TikTok Business)' })
  ).toBeTruthy();
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.getByText('Mentions')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mention coverage' })).toBeTruthy();
  expect(
    screen.queryByRole('button', {
      name: /Shop|Store|Old account|Browser|Manage rules|Reauthorize|By post/,
    })
  ).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it.each([
  ['TIKTOK_COMMENTS_ENABLED', 'channel=tok&target=old', 'comment'],
  [
    'TIKTOK_COMMENTS_ENABLED',
    'channel=tok&generation=g&handling=unhandled',
    'comment',
  ],
  [
    'COMMENT_INBOX_ALERTS_ENABLED',
    'channel=tok&generation=g&handling=unhandled',
    'comment',
  ],
  [
    'TIKTOK_MENTIONS_ENABLED',
    'channel=tok&target=old&view=mentions',
    'mention',
  ],
  ['META_COMMENTS_ENABLED', 'channel=ig&target=old&view=mentions', 'mention'],
])(
  'with %s off, refuses the stale link %s without opening another queue',
  async (setting, query, kind) => {
    vi.stubEnv(setting, 'false');
    window.history.replaceState(null, '', '/social-comments?' + query);
    const paths: string[] = [];
    await open(
      (url) => {
        paths.push(url.pathname);
        return Response.json({ rows: [], cursor: null });
      },
      'en',
      [...accounts, ...tikTok]
    );
    await screen.findByText(
      `This ${kind} is unavailable or has not synced yet.`
    );
    expect(paths).toEqual([]);
    expect(screen.queryByRole('button', { name: /Reauthorize/ })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Back' }).getAttribute('href')
    ).toBe('/social-comments');
  }
);

it('treats a disabled TikTok comment mention link as unavailable on a caption-only channel', async () => {
  vi.stubEnv('TIKTOK_COMMENTS_ENABLED', 'false');
  window.history.replaceState(
    null,
    '',
    '/social-comments?channel=tok&view=mentions&target=old'
  );
  await open(() => new Response(null, { status: 404 }), 'en', tikTok);
  await screen.findByText('This mention is unavailable or has not synced yet.');
  expect(screen.queryByText(/workspace administrator/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Reauthorize/ })).toBeNull();
});

it('follows a mention target and switches to the only available queue on a TikTok comments-only channel', async () => {
  vi.stubEnv('TIKTOK_MENTIONS_ENABLED', 'false');
  window.history.replaceState(
    null,
    '',
    '/social-comments?channel=ig&view=mentions&target=msg'
  );
  const paths: string[] = [];
  await open(
    (url) => {
      paths.push(url.pathname + url.search);
      return Response.json({ rows: [], cursor: null });
    },
    'en',
    [...tikTok, ...accounts]
  );
  await screen.findByText('This mention is unavailable or has not synced yet.');
  expect(
    screen.getByRole('tab', { name: 'Mentions', selected: true })
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: 'Cafe (TikTok Business)' })
  );
  await screen.findByText('No comments yet.');
  expect(screen.queryByRole('tablist')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Store (Facebook)' }));
  await screen.findByText('No comments yet.');
  expect(
    screen.getByRole('tab', { name: 'Comments', selected: true })
  ).toBeTruthy();
  expect(paths).toEqual([
    '/social-comments/ig/mentions?target=msg',
    '/social-comments/tok/discussions',
    '/social-comments/page/discussions',
  ]);
});

it('keeps Comments and Mentions independent, preserving the post view and resetting mention filters when switching channels', async () => {
  await open((url) => {
    if (
      url.pathname.endsWith('/discussions') ||
      url.pathname.endsWith('/posts')
    )
      return Response.json({ rows: [], cursor: null });
    if (url.pathname.includes('/page/'))
      return Response.json({
        types: ['post'],
        directory: false,
        rows: [],
        cursor: null,
      });
    if (url.pathname !== '/social-comments/ig/mentions')
      return new Response(null, { status: 404 });
    return Response.json({
      ...mentionScope,
      commentSubscribed: false,
      handle: 'cafe',
      rows:
        url.searchParams.has('q') ||
        url.searchParams.get('source') === 'directory'
          ? []
          : [
              {
                id: 'a',
                author: 'Lee',
                text: 'Hello @cafe',
                type: 'comment',
                reference: '3',
                canReply: true,
                permalink: 'https://www.instagram.com/p/3/',
                responses: [{ id: 'b', author: 'Cafe', text: 'Thanks Lee!' }],
              },
            ],
      cursor: null,
    });
  });
  fireEvent.click(await screen.findByRole('button', { name: 'By post' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Mentions' }));
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  fireEvent.click(await screen.findByRole('button', { name: /@cafe/ }));
  expect((await screen.findByRole('mark')).textContent).toBe('@cafe');
  expect(screen.getByText('Thanks Lee!')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Copy Link' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Manage rules' })).toBeNull();
  expect(
    (screen.getByRole('link', { name: 'View original' }) as HTMLAnchorElement)
      .target
  ).toBe('_blank');
  expect(
    screen.queryByRole('button', { name: /Hide|Delete|Block|Mute/ })
  ).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
  expect(
    await screen.findByText('No mentions match these filters.')
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Comments' }));
  expect(
    screen.getByRole('button', { name: 'By post' }).getAttribute('aria-pressed')
  ).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: 'Mentions' }));
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('zzz');
  fireEvent.click(screen.getByRole('button', { name: 'Store (Facebook)' }));
  await screen.findByText('No mentions yet.');
  // Page blocks remain available independently of comment subscriptions.
  expect(screen.getByRole('button', { name: 'Manage rules' })).toBeTruthy();
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  expect(
    screen.getByRole('tab', { name: 'Mentions' }).getAttribute('aria-selected')
  ).toBe('true');
  expect(screen.queryByRole('link', { name: 'View original' })).toBeNull();
});

it('explains the channel scope, keeps all available types and applies the mention query', async () => {
  const queries: Record<string, string>[] = [];
  await open((url) => {
    if (url.pathname.endsWith('/discussions'))
      return new Response('{}', { status: 409 });
    if (url.pathname !== '/social-comments/ig/mentions')
      return new Response(null, { status: 404 });
    if (!url.searchParams.has('source'))
      queries.push(Object.fromEntries(url.searchParams));
    return Response.json({ ...mentionScope, rows: [] });
  });
  await screen.findByText('Allow access to read comments on this channel.');
  fireEvent.click(screen.getByRole('tab', { name: 'Mentions' }));
  const help = await screen.findByRole('button', { name: 'Mention coverage' });
  expect(screen.queryByText(/Instagram notifications/)).toBeNull();
  fireEvent.focus(help);
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip.textContent).toContain('Instagram notifications');
  fireEvent.keyDown(help, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  const select = async (name: string, value: string) =>
    fireEvent.change(
      await within(screen.getByRole('dialog')).findByRole('combobox', { name }),
      {
        target: { value },
      }
    );
  await select('Type', 'comment');
  await select('Handling status', 'unhandled');
  await select('Reply', 'yes');
  fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
  await select('Mention order', 'oldest');
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await screen.findByText('No mentions match these filters.');
  const query = queries.find((params) => params.order === 'oldest');
  expect(query).toMatchObject({
    type: 'comment',
    handling: 'unhandled',
    reply: 'yes',
    order: 'oldest',
  });
  expect(Date.parse(query!.to)).toBeGreaterThan(Date.parse(query!.from));
});

it('offers reauthorization only for missing mention consent and preserves the ineligible explanation on the next channel', async () => {
  await open((url) => {
    if (url.pathname.endsWith('/discussions'))
      return Response.json({ rows: [], cursor: null });
    return new Response('{}', {
      status: url.pathname.includes('/ig/') ? 409 : 422,
    });
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Mentions' }));
  await screen.findByText('Allow access to read mentions on this channel.');
  expect(screen.getByRole('button', { name: 'Reauthorize Shop' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Store (Facebook)' }));
  await screen.findByText('This account is not eligible for mentions.');
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
});

it('directs Instagram business roles to a Page owner without offering new consent on Mentions', async () => {
  await open(
    (url) =>
      url.pathname.endsWith('/mentions')
        ? Response.json({ reason: 'business_role' }, { status: 403 })
        : Response.json({ rows: [], cursor: null }),
    'en',
    [{ ...accounts[0], identifier: 'instagram' }]
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Mentions' }));
  await screen.findByText(/direct access to the Facebook Page/);
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
});

it('exposes translated scope help and distinguishes an empty source in Chinese', async () => {
  await open(
    (url) =>
      url.pathname === '/social-comments/ig/mentions'
        ? Response.json({
            types: ['tag'],
            directory: false,
            rows: [],
            cursor: null,
          })
        : Response.json({ rows: [], cursor: null }),
    'zh'
  );
  fireEvent.click(await screen.findByRole('tab', { name: '提及' }));
  fireEvent.click(await screen.findByRole('button', { name: '提及范围' }));
  expect((await screen.findByRole('tooltip')).textContent).toContain(
    '按需加载媒体标记'
  );
  await screen.findByText('暂无提及。');
});

it('keeps an empty mention identifiable without adding a placeholder to the list or detail', async () => {
  await open((url) =>
    Response.json({
      types: ['tag'],
      rows: url.pathname.endsWith('/mentions')
        ? [{ id: '1', type: 'tag', author: 'cafe' }]
        : [],
      cursor: null,
    })
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Mentions' }));
  const item = await screen.findByRole('article', { name: /cafe/ });
  expect(item.textContent).not.toContain('Excerpt unavailable.');
});

it('keeps saved mentions readable when the independent live tag directory fails', async () => {
  await open((url) => {
    if (url.searchParams.get('source') === 'directory')
      return new Response('{}', { status: 502 });
    if (url.pathname.endsWith('/discussions'))
      return Response.json({ rows: [], cursor: null });
    return Response.json({
      types: ['tag', 'comment', 'caption'],
      directory: true,
      generation: 'a',
      rows: [
        {
          id: '1',
          type: 'comment',
          text: 'Still readable',
          reference: '3',
          canReply: true,
        },
      ],
      cursor: null,
    });
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Mentions' }));
  await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByText('Still readable')).toBeTruthy();
});

it('shows the TikTok window and notification delay only in the coverage tooltip', async () => {
  await open(
    (url) => {
      if (url.pathname.endsWith('/discussions'))
        return Response.json({ rows: [], cursor: null });
      if (url.pathname !== '/social-comments/tok/mentions')
        return new Response(null, { status: 404 });
      return Response.json({
        types: ['caption', 'comment'],
        directory: false,
        rows: !url.searchParams.has('q')
          ? [
              {
                id: 'a',
                text: 'Cafe time',
                type: 'caption',
                canReply: false,
                reference: 'source',
              },
            ]
          : [],
        cursor: null,
      });
    },
    'en',
    tikTok
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Mentions' }));
  await screen.findByText('Cafe time');
  const help = screen.getByRole('button', { name: 'Mention coverage' });
  expect(screen.queryByText(/2–3 hours|last 90 days/)).toBeNull();
  fireEvent.mouseEnter(help);
  const tip = await screen.findByRole('tooltip');
  expect(tip.textContent).toContain(
    'public posts published in the last 90 days'
  );
  expect(tip.textContent).toContain('1,000');
  expect(tip.textContent).toContain('2–3 hours');
  fireEvent.mouseLeave(help);
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'unmatched' },
  });
  await screen.findByText('No mentions match these filters.');
  expect(screen.queryByText(/2–3 hours|last 90 days/)).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Hide|Delete|Block/ })
  ).toBeNull();
});

it('explains the public TikTok window in Chinese for missing consent, ineligibility and empty results', async () => {
  const switchCase = (q: string) =>
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: q } });
  await open(
    (url) => {
      const q = url.searchParams.get('q');
      if (url.pathname.endsWith('/discussions'))
        return Response.json({ rows: [], cursor: null });
      if (url.pathname !== '/social-comments/tok/mentions')
        return new Response(null, { status: 404 });
      if (q === 'empty')
        return Response.json({
          types: ['caption'],
          directory: false,
          rows: [],
          cursor: null,
        });
      return new Response('{}', { status: q === 'blocked' ? 422 : 409 });
    },
    'zh',
    tikTok
  );
  fireEvent.click(await screen.findByRole('tab', { name: '提及' }));
  await screen.findByText('请授权读取此渠道的提及。');
  expect(screen.getByRole('button', { name: /重新授权/ })).toBeTruthy();
  expect(screen.queryByText(/过去 90 天|2–3 小时/)).toBeNull();
  switchCase('blocked');
  await screen.findByText(/已验证的企业账号/);
  expect(screen.queryByRole('button', { name: /重新授权/ })).toBeNull();
  expect(screen.queryByText(/过去 90 天|2–3 小时/)).toBeNull();
  switchCase('empty');
  await screen.findByText('没有符合筛选条件的提及。');
  expect(screen.queryByText(/过去 90 天|2–3 小时/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '提及范围' }));
  const tip = await screen.findByRole('tooltip');
  expect(tip.textContent).toContain('过去 90 天');
  expect(tip.textContent).toContain('2–3 小时');
});

it('explains disabled TikTok mentions separately from account eligibility without a new consent prompt', async () => {
  await open(
    (url) =>
      url.pathname.endsWith('/mentions')
        ? new Response('{}', { status: 412 })
        : Response.json({ rows: [], cursor: null }),
    'en',
    tikTok
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Mentions' }));
  await screen.findByText('TikTok mentions are disabled.');
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
});
const references: SocialMention[] = [
  {
    id: 'a',
    type: 'caption',
    text: 'Caption text',
    author: 'Lee',
    canReply: true,
    reference: '9',
    handled: false,
    lastSeenVisitorCommentId: null,
  },
  {
    id: 'b',
    type: 'comment',
    text: 'Comment text',
    author: 'Sam',
    canReply: true,
    reference: '9',
    handled: false,
    lastSeenVisitorCommentId: '34',
  },
  {
    id: 'c',
    type: 'tag',
    text: 'Plain tag',
    author: 'Lee',
    canReply: false,
    reference: '9',
    handled: false,
    lastSeenVisitorCommentId: null,
  },
];
const card = async (text: string) => {
  const entry = within(await screen.findByRole('article', { name: text }));
  const opener = entry.queryByRole('button', { pressed: false });
  if (opener) fireEvent.click(opener);
  return entry;
};
const showMentions = async () =>
  fireEvent.click(await screen.findByRole('tab', { name: 'Mentions' }));

type MentionPage = MentionScope & CommentPage<SocialMention>;
const mentionScope: MentionPage = {
  directory: true,
  types: ['caption', 'comment', 'tag'],
  manage: true,
  generation: 'gen',
  rows: references,
  cursor: null,
};

function openArchive(
  routes: {
    list?: (query: URLSearchParams) => MentionPage;
    order?: () => string[];
    send?: (body: MentionWrite) => Response;
    handle?: (body: MentionHandling) => Response;
  },
  language = 'en',
  integrations = accounts
) {
  return open(
    (url, init) => {
      const method = init?.method ?? 'GET';
      const base = '/social-comments/ig/mentions';
      if (method === 'GET') {
        if (url.pathname === '/social-comments/ig/discussions')
          return Response.json({ rows: [], cursor: null });
        if (url.pathname === base) {
          const page = routes.list?.(url.searchParams) ?? mentionScope;
          if (!url.searchParams.has('source')) return Response.json(page);
          if (url.searchParams.get('source') === 'directory' && page.directory)
            return Response.json({ ...page, rows: [], cursor: null });
          return new Response(null, { status: 400 });
        }
        if (url.pathname === base + '/order' && routes.order)
          return Response.json(routes.order());
      }
      if (method === 'POST') {
        if (url.pathname === base + '/send' && routes.send)
          return routes.send(JSON.parse(String(init.body)));
        if (url.pathname === base + '/handling' && routes.handle)
          return routes.handle(JSON.parse(String(init.body)));
      }
      return new Response(null, { status: 404 });
    },
    language,
    integrations
  );
}

it('searches only committed text and cancels a pending keyword when cleared', async () => {
  const queries: string[] = [];
  await openArchive({
    list(params) {
      if (params.has('q')) queries.push(params.get('q')!);
      return { ...mentionScope, directory: false };
    },
  });
  await showMentions();
  const field = await screen.findByRole('searchbox');
  await screen.findByRole('article', { name: 'Caption text' });
  vi.useFakeTimers();
  try {
    const change = (value: string) =>
      fireEvent.change(field, { target: { value } });
    const tick = async (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    fireEvent.compositionStart(field);
    change('shan');
    await tick(400);
    expect(queries).toEqual([]);
    change('山');
    fireEvent.compositionEnd(field);
    await tick(150);
    change('山顶 ');
    await tick(200);
    expect(queries).toEqual([]);
    await tick(120);
    expect(queries).toEqual(['山顶']);
    change('山顶小屋');
    change('');
    await tick(400);
    expect(queries).toEqual(['山顶']);
    expect((field as HTMLInputElement).value).toBe('');
  } finally {
    vi.useRealTimers();
  }
});

it('uses the caption heading for its own row and the related comment without mixing their excerpts', async () => {
  const permalink = 'https://www.instagram.com/p/NightCamp/';
  await openArchive({
    list: () => ({
      ...mentionScope,
      rows: [
        { ...references[0], text: 'Night camp\nA quiet evening', permalink },
        references[1],
        { ...references[2], reference: 'other' },
      ],
    }),
  });
  await showMentions();
  const caption = await card('A quiet evening');
  expect(caption.getByRole('button', { pressed: true }).textContent).toContain(
    'Night camp'
  );
  expect(
    caption.getByRole('link', { name: 'Night camp' }).getAttribute('href')
  ).toBe(permalink);
  const comment = await card('Comment text');
  expect(
    comment.getByRole('link', { name: 'Night camp' }).getAttribute('href')
  ).toBe(permalink);
  const row = comment.getByRole('button', { pressed: true });
  expect(row.textContent).toContain('Night camp');
  expect(row.textContent).not.toMatch(/A quiet evening|Can reply here/);
  expect(
    screen.getByRole('button', { name: /Plain tag/ }).textContent
  ).not.toMatch(/Reply on the platform|Night camp/);
});

it('retains text-only mention drafts through tab changes and failed replies, clearing only a confirmed send', async () => {
  const writes: MentionWrite[] = [];
  await openArchive({
    send(body) {
      writes.push(body);
      return writes.length === 1
        ? new Response('{}', { status: 400 })
        : Response.json({ status: 'confirmed' });
    },
  });
  await showMentions();
  const first = await card('Caption text');

  fireEvent.change(first.getByRole('textbox'), {
    target: { value: 'Separate' },
  });
  const second = await card('Comment text');
  const detail = within(
    second.getByRole('region', { name: 'Comment mention' })
  );
  expect(detail.getByText('Caption text')).toBeTruthy();
  expect(detail.getByText('Lee')).toBeTruthy();
  expect(
    detail.getByRole('textbox', { name: /Public reply.*Sam/ })
  ).toBeTruthy();
  fireEvent.change(second.getByRole('textbox'), {
    target: { value: 'Welcome' },
  });
  expect((await card('Plain tag')).queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Comments' }));
  await showMentions();
  const next = await card('Comment text');
  expect(next.getByDisplayValue('Welcome')).toBeTruthy();
  expect(
    screen.queryByRole('button', {
      name: /Attach|Hide|Block|Delete|Mute|Allow comments/,
    })
  ).toBeNull();
  fireEvent.click(next.getByRole('button', { name: 'Send' }));
  await next.findByRole('alert');
  fireEvent.keyDown(next.getByDisplayValue('Welcome'), {
    key: 'Enter',
    ctrlKey: true,
  });
  await waitFor(() => expect(next.queryByDisplayValue('Welcome')).toBeNull());
  expect(writes).toEqual(
    Array(2).fill(expect.objectContaining({ mentionId: 'b', text: 'Welcome' }))
  );
  expect(
    (await card('Caption text')).getByDisplayValue('Separate')
  ).toBeTruthy();
});
it('keeps an unknown total manual but promotes one deliberate check on a complete mention query', async () => {
  const actions: MentionHandling[] = [];
  await openArchive({
    list: (query) =>
      query.get('type') === 'comment'
        ? { ...mentionScope, rows: [references[1]], total: 1 }
        : mentionScope,
    handle(body) {
      actions.push(body);
      return Response.json({ changed: 1, skipped: 0 });
    },
  });
  await showMentions();
  const select = async () =>
    fireEvent.click(
      await screen.findByRole('button', { name: 'Select mentions' })
    );
  const choose = async () =>
    fireEvent.click((await card('Comment text')).getByRole('checkbox'));
  const handle = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Mark as handled' }));
  await select();
  expect(screen.queryByRole('checkbox', { name: 'Select all' })).toBeNull();
  await choose();
  expect(screen.queryByRole('button', { name: 'Bulk hide' })).toBeNull();
  handle();
  await screen.findByText('Updated 1');
  await waitFor(() =>
    expect(actions).toEqual([
      {
        generation: 'gen',
        handled: true,
        items: [{ mentionId: 'b', lastSeenVisitorCommentId: '34' }],
      },
    ])
  );
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Type' }), {
    target: { value: 'comment' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await select();
  await choose();
  expect(
    (screen.getByRole('checkbox', { name: 'Select all' }) as HTMLInputElement)
      .checked
  ).toBe(true);
  expect(screen.queryByRole('button', { name: 'Bulk hide' })).toBeNull();
  handle();
  await waitFor(() =>
    expect(actions[1]).toEqual({
      generation: 'gen',
      handled: true,
      view: 'mentions',
      query: { type: 'comment' },
      allMatching: true,
      excludedIds: [],
    })
  );
});
it('shows the new status outside the detail header after handling and reopening one mention', async () => {
  let handled = false;
  await openArchive(
    {
      list: () => ({
        ...mentionScope,
        rows: [{ ...references[1], handled }],
      }),
      handle(body) {
        handled = body.handled;
        return Response.json({ changed: 1, skipped: 0 });
      },
    },
    'zh'
  );
  fireEvent.click(await screen.findByRole('tab', { name: '提及' }));
  const comment = await card('Comment text');
  fireEvent.click(comment.getByRole('button', { name: '标为已处理' }));
  await screen.findByText('已标为已处理');
  expect(comment.queryByText(/已更新|已标为已处理/)).toBeNull();
  fireEvent.click(await comment.findByRole('button', { name: '标为未处理' }));
  await screen.findByText('已标为未处理');
  await comment.findByRole('button', { name: '标为已处理' });
});

it('keeps both counts for a partially skipped bulk action', async () => {
  await openArchive({
    handle: () => Response.json({ changed: 1, skipped: 1 }),
  });
  await showMentions();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Select mentions' })
  );
  for (const text of ['Caption text', 'Comment text']) {
    fireEvent.click((await card(text)).getByRole('checkbox'));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Mark as handled' }));
  await screen.findByText('Updated 1 · Skipped 1');
});

it('keeps a failed Instagram like retryable and shows its warning outside the mention', async () => {
  await openArchive(
    {
      list: () => ({ ...mentionScope, like: 'allowed' }),
      send: () => Response.json({ reason: 'target' }, { status: 400 }),
    },
    'en',
    [{ ...accounts[0], identifier: 'instagram' }]
  );
  await showMentions();
  const tag = await card('Plain tag');
  fireEvent.click(tag.getByRole('button', { name: 'Like' }));
  const message = 'Could not update the reaction.';
  await screen.findByText(message);
  expect(tag.queryByText(message)).toBeNull();
  expect(
    tag.getByRole('button', { name: 'Like' }).hasAttribute('disabled')
  ).toBe(false);
});

it('handles one row directly with a visitor check, distinguishes a tagged original from a comment like, and never offers a tag reply', async () => {
  const writes: (MentionHandling | MentionWrite)[] = [];
  await openArchive(
    {
      list: () => ({
        ...mentionScope,
        like: 'allowed',
        unlike: 'allowed',
        rows: [references[1], { ...references[2], liked: true }],
      }),
      handle(body) {
        writes.push(body);
        return Response.json({ changed: 0, skipped: 1 });
      },
      send(body) {
        writes.push(body);
        return Response.json({ status: 'confirmed' });
      },
    },
    'en',
    [{ ...accounts[0], identifier: 'instagram' }]
  );
  await showMentions();
  const comment = await card('Comment text');
  fireEvent.click(comment.getByRole('button', { name: 'Mark as handled' }));
  await screen.findByText('Status unchanged. Review the latest mention.');
  expect(comment.queryByText(/Updated|Skipped/)).toBeNull();
  fireEvent.click(comment.getByRole('button', { name: 'Like' }));
  const tag = await card('Plain tag');
  expect(tag.queryByRole('textbox')).toBeNull();
  fireEvent.click(tag.getByRole('button', { name: 'Unlike' }));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        generation: 'gen',
        handled: true,
        items: [{ mentionId: 'b', lastSeenVisitorCommentId: '34' }],
      },
      expect.objectContaining({ mentionId: 'b', liked: true }),
      expect.objectContaining({ mentionId: 'c', liked: false }),
    ])
  );
});
it('opens a direct mention link and returns to the full queue', async () => {
  window.history.replaceState(
    null,
    '',
    '/social-comments?channel=ig&view=mentions&target=b'
  );
  await openArchive({
    list: (query) => ({
      ...mentionScope,
      directory: !query.has('target'),
      rows: query.get('target') === 'b' ? [references[1]] : references,
    }),
  });
  expect((await card('Comment text')).getByRole('textbox')).toBeTruthy();
  expect(screen.queryByRole('article', { name: 'Caption text' })).toBeNull();
  fireEvent.click(screen.getByText('Back', { selector: 'button' }));
  expect(
    await screen.findByRole('article', { name: 'Caption text' })
  ).toBeTruthy();
});
it('sends once, handles the captured comment and returns from a conflicting reply filter in one step', async () => {
  let sent = false;
  const writes: (MentionHandling | MentionWrite)[] = [];
  await openArchive({
    order: () => ['b'],
    send(body) {
      writes.push(body);
      sent = true;
      return Response.json({ status: 'confirmed' });
    },
    handle(body) {
      writes.push(body);
      return Response.json({ changed: 0, skipped: 1 });
    },
    list(query) {
      const row = sent
        ? {
            ...references[1],
            canReply: false,
            responses: [{ id: '99', text: 'Sent once' }],
          }
        : references[1];
      return {
        ...mentionScope,
        rows: sent && query.get('reply') === 'yes' ? [] : [row],
      };
    },
  });
  await showMentions();
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Reply' }), {
    target: { value: 'yes' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  const item = await card('Comment text');
  fireEvent.change(item.getByRole('textbox'), {
    target: { value: 'Sent once' },
  });
  fireEvent.click(
    item.getByRole('button', { name: 'Send, handle and go to next' })
  );
  expect(await screen.findByText('Sent once')).toBeTruthy();
  expect(
    screen.getByText('Reply sent. Check the handling status before continuing.')
  ).toBeTruthy();
  fireEvent.click(screen.getByText('Back', { selector: 'button' }));
  await screen.findByText('No mentions match these filters.');
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  expect(
    (screen.getByRole('combobox', { name: 'Reply' }) as HTMLSelectElement).value
  ).toBe('yes');
  expect(writes).toEqual([
    expect.objectContaining({ mentionId: 'b', text: 'Sent once' }),
    {
      generation: 'gen',
      handled: true,
      items: [{ mentionId: 'b', lastSeenVisitorCommentId: '34' }],
    },
  ]);
});
it('advances into a later page without following an arrival that was absent from the pre-send queue', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const [caption, comment] = references;
  let sent = false;
  await openArchive({
    send() {
      sent = true;
      return Response.json({ status: 'confirmed' });
    },
    handle: () => Response.json({ changed: 1, skipped: 0 }),
    order: () => (sent ? ['a', 'arrival', 'b'] : ['a', 'b']),
    list(query) {
      const cursor = query.get('cursor');
      const rows = cursor
        ? [comment]
        : sent
        ? [
            { ...caption, handled: true },
            { ...comment, id: 'arrival', text: 'New arrival' },
          ]
        : [caption];
      return { ...mentionScope, rows, cursor: cursor ? null : 'more' };
    },
  });
  await showMentions();
  const item = await card('Caption text');
  fireEvent.change(item.getByRole('textbox'), {
    target: { value: 'Sent once' },
  });
  fireEvent.click(
    item.getByRole('button', { name: 'Send, handle and go to next' })
  );
  const next = await screen.findByRole('article', { name: 'Comment text' });
  await waitFor(() => expect(document.activeElement).toBe(next));
  expect(item.queryByDisplayValue('Sent once')).toBeNull();
});
it('explains read-only access and names each Instagram action in Chinese', async () => {
  const readonly = {
    ...mentionScope,
    manage: false,
    rows: [{ ...references[1], canReply: false }],
  };
  await openArchive({ list: () => readonly }, 'zh');
  fireEvent.click(await screen.findByRole('tab', { name: '提及' }));
  await screen.findByText('你只能查看此渠道的提及。');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: '多选' })).toBeNull();
  cleanup();
  await openArchive(
    { list: () => ({ ...mentionScope, like: 'allowed', unlike: 'allowed' }) },
    'zh',
    [{ ...accounts[0], identifier: 'instagram' }]
  );
  fireEvent.click(await screen.findByRole('tab', { name: '提及' }));
  expect(
    (await card('Comment text')).getByRole('button', { name: '赞' })
  ).toBeTruthy();
  expect(
    (await card('Plain tag')).getByRole('button', { name: '赞' })
  ).toBeTruthy();
});
