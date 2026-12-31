// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  CommentCapabilities,
  CommentPage,
  Discussion,
} from '@gitroom/helpers/utils/social-comments';
import SocialCommentsPage from '@gitroom/frontend/app/(app)/(site)/social-comments/page';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Activity } from '@gitroom/frontend/components/social-comments/comment.filters';
import { Message } from '@gitroom/frontend/components/social-comments/comment.message';
import { TopMenu } from '@gitroom/frontend/components/layout/top.menu';
import { Title } from '@gitroom/frontend/components/layout/title';
import { ContextWrapper } from '@gitroom/frontend/components/layout/user.context';
import {
  useVariables,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';
import { socialCommentsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { Toaster } from '@gitroom/react/toaster/toaster';
import i18next from '@gitroom/react/translation/i18next';

vi.mock('next/navigation', () => ({
  usePathname: () => '/social-comments',
  redirect: (target: string) => {
    throw new Error(`NEXT_REDIRECT:${target}`);
  },
}));

beforeEach(() => {
  vi.stubEnv('META_COMMENTS_ENABLED', 'true');
  vi.stubEnv('TIKTOK_COMMENTS_ENABLED', 'true');
  vi.stubEnv('TIKTOK_MENTIONS_ENABLED', 'true');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const user = {
  id: 'member',
  orgId: 'shop',
  tier: 'PRO',
  role: 'USER',
} as const;

function Navigation() {
  return (
    <VariableContextComponent
      {...useVariables()}
      socialComments={socialCommentsEnabled()}
    >
      <ContextWrapper user={user as any}>
        <TopMenu />
        <Title />
      </ContextWrapper>
    </VariableContextComponent>
  );
}

it('hides Comments and redirects old inbox links with only optional and obsolete switches enabled', async () => {
  await i18next.changeLanguage('en');
  vi.stubEnv('META_COMMENTS_ENABLED', undefined);
  vi.stubEnv('TIKTOK_COMMENTS_ENABLED', 'false');
  vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '0');
  vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', 'true');
  vi.stubEnv('TIKTOK_COMMENT_TO_MESSAGE_ENABLED', 'true');
  vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', 'true');
  for (const obsolete of [
    'META_COMMENT_CONSENT_ENABLED',
    'META_COMMENT_SUBSCRIPTIONS_ENABLED',
    'INSTAGRAM_COMMENT_ADS_READ_ENABLED',
    'TIKTOK_COMMENT_MANAGEMENT_ENABLED',
    'TIKTOK_COMMENT_SUBSCRIPTIONS_ENABLED',
    'TIKTOK_MENTION_SUBSCRIPTIONS_ENABLED',
  ])
    vi.stubEnv(obsolete, 'true');
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  render(<Navigation />);
  expect(screen.queryByRole('link', { name: 'Comments' })).toBeNull();
  expect(() => SocialCommentsPage()).toThrow('NEXT_REDIRECT:/launches');
  expect(request).not.toHaveBeenCalled();
});

it('offers the Comments inbox from workspace navigation independently of messaging and rules', async () => {
  await i18next.changeLanguage('en');
  render(<Navigation />);
  expect(
    screen.getByRole('link', { name: 'Comments' }).getAttribute('href')
  ).toBe('/social-comments');
  expect(screen.getByRole('heading', { name: 'Comments' })).toBeTruthy();
});

const account = {
  id: 'ig',
  internalId: '7856',
  identifier: 'instagram-standalone',
  name: 'Blue',
};

it('offers reauthorization on the same account only after confirmed denial, leaving private conversation consent alone', async () => {
  const paths: string[] = [];
  vi.stubGlobal('fetch', async (path: string) => {
    paths.push(path);
    if (path === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (path === '/social-comments/ig/discussions')
      return Response.json({ reason: 'missing_consent' }, { status: 409 });
    return new Response('{}', { status: 400 });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  expect(
    await screen.findByText('Allow access to read comments on this channel.')
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reauthorize Blue' }));
  await waitFor(() =>
    expect(paths).toContain(
      '/integrations/social/instagram-standalone?refresh=7856&purpose=social-comments'
    )
  );
  expect(paths.some((path) => path.includes('direct-messages'))).toBe(false);
});

function atEnd() {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private callback: (entries: { isIntersecting: boolean }[]) => void
      ) {}
      observe() {
        this.callback([{ isIntersecting: true }]);
      }
      disconnect() {}
    }
  );
}

it('links public handles and owned Facebook Pages without guessing visitor profiles', () => {
  const author = { id: '88020501', name: 'mia.lin' };
  const item = { id: '42', author, text: 'Interested!' };
  const { rerender } = render(
    <Message platform="facebook" item={{ ...item, ownership: 'visitor' }} />
  );
  expect(screen.getByText('mia.lin').closest('a, button')).toBeNull();

  rerender(
    <Message platform="facebook" item={{ ...item, ownership: 'channel' }} />
  );
  expect(
    screen.getByRole('link', { name: 'mia.lin' }).getAttribute('href')
  ).toBe('https://www.facebook.com/88020501/');

  const tiktok = (username: string) => (
    <Message
      platform="tiktok-business"
      item={{ ...item, author: { ...author, username } }}
    />
  );
  rerender(tiktok('@mia_outdoors'));
  expect(
    screen.getByRole('link', { name: 'mia.lin' }).getAttribute('href')
  ).toBe('https://www.tiktok.com/@mia_outdoors');
  for (const invalid of [author.id, 'bad/path']) {
    rerender(tiktok(invalid));
    expect(screen.queryByRole('link')).toBeNull();
  }
});

it('shows TikTok comment avatars and retries a refreshed URL after an image fails', () => {
  const message = (avatar?: string, platform = 'tiktok-business') => (
    <Message
      platform={platform}
      item={{ id: '42', text: 'Hello', author: { name: 'Mia Lin', avatar } }}
    />
  );
  const { rerender } = render(message());
  expect(screen.getByText('ML')).toBeTruthy();

  const url = 'https://images.test/mia.jpg';
  rerender(message(url));
  const image = screen.getByAltText('Mia Lin');
  expect(image.getAttribute('src')).toBe(url);
  expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
  fireEvent.error(image);
  expect(screen.getByText('ML')).toBeTruthy();

  const refreshed = url + '?x-expires=2100000000';
  rerender(message(refreshed));
  expect(screen.getByAltText('Mia Lin').getAttribute('src')).toBe(refreshed);
  rerender(message(refreshed, 'instagram'));
  expect(screen.getByText('ML')).toBeTruthy();
});

function row(id: string, text: string): Discussion {
  return {
    id,
    post: { id: 'p', access: 'owner' },
    root: { id, text, author: null },
    replies: [],
    replyCursor: null,
  };
}

it('keeps only the moderated discussion in place when the last page moves into the first one', async () => {
  await i18next.changeLanguage('en');
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const first = row('1', 'First question');
  first.root = {
    ...first.root,
    author: { id: '123', name: 'Pat' },
    ownership: 'visitor',
    privateReply: { target: 'target-1' },
  };
  let hidden = false;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (url.endsWith('/moderate')) {
      hidden = JSON.parse(String(init?.body)).action === 'hide';
      return Response.json({ status: 'confirmed' });
    }
    return Response.json({
      access: { read: true, manage: true, mode: 'archive', orders: [] },
      generation: 'archive',
      rows: hidden
        ? [row('2', 'Edited question'), row('3', 'Last question')]
        : [first, row('2', 'Next question')],
      cursor: hidden ? null : 'older',
      total: hidden ? 2 : 3,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  const button = (name: string | RegExp) =>
    screen.findByRole('button', { name });
  fireEvent.click(await button(/First question/));
  for (let cycle = 0; cycle < 2; cycle++) {
    fireEvent.click(await button('Hide'));
    await button(/Last question/);
    const questions = screen.getAllByRole('button', { name: /question/ });
    expect(questions.map((q) => q.textContent)).toEqual([
      expect.stringContaining('First question'),
      expect.stringContaining('Edited question'),
      expect.stringContaining('Last question'),
    ]);
    expect(questions[0].getAttribute('aria-pressed')).toBe('true');
    expect(
      screen.queryByRole('button', { name: 'Private message' })
    ).toBeNull();
    fireEvent.click(await button('Restore'));
    await button(/Next question/);
    await button('Private message');
  }
});

it.each([21, 22, 25, 26])(
  'preserves each of %i discussions once when moderation shifts a page boundary and is undone',
  async (total) => {
    await i18next.changeLanguage('en');
    atEnd();
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    const blocking = total >= 25;
    const changes = blocking ? 5 : 1;
    const all = Array.from({ length: total }, (_, index) => {
      const discussion = row(String(index + 1), 'Question #' + (index + 1));
      discussion.root = {
        ...discussion.root,
        ownership: 'visitor',
        author: { id: index < changes ? 'pat' : 'user-' + index, name: 'Pat' },
      };
      return discussion;
    });
    let moderated = false;
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (path === '/integrations/list')
        return Response.json({
          integrations: [{ ...account, identifier: 'facebook' }],
        });
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        moderated = body.blocked ?? body.action === 'hide';
        return Response.json({ status: 'confirmed' });
      }
      const after = new URL(path, 'https://local.test').searchParams.get(
        'cursor'
      );
      const rows = moderated ? all.slice(changes) : all;
      const start = after ? rows.findIndex((item) => item.id === after) + 1 : 0;
      return Response.json({
        generation: 'archive',
        total: rows.length,
        rows: rows.slice(start, start + 20),
        cursor: rows.length > start + 20 ? rows[start + 19].id : null,
        access: {
          read: true,
          manage: true,
          mode: 'archive',
          orders: [],
          actions: {
            hide: 'allowed',
            restore: 'allowed',
            block: 'allowed',
            unblock: 'allowed',
          },
        },
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    const click = async (name: string | RegExp) =>
      fireEvent.click(await screen.findByRole('button', { name }));
    const visible = () => screen.getAllByRole('button', { name: /Question #/ });
    const check = () => {
      const questions = visible();
      expect(
        questions.map(
          (button) => button.textContent?.match(/Question #\d+/)?.[0]
        )
      ).toEqual(all.map((r) => r.root.text));
      expect(questions[0].getAttribute('aria-pressed')).toBe('true');
    };
    await screen.findByText('Question #' + total);
    fireEvent.click(visible()[0]);
    for (let cycle = 0; cycle < 2; cycle++) {
      if (blocking) {
        await click('More actions for Pat');
        await click('Block user');
        await click('Confirm block');
        await click('More actions for Pat');
        await screen.findByRole('button', { name: 'Unblock' });
      } else {
        await click('Hide');
        await screen.findByRole('button', { name: 'Restore' });
      }
      await waitFor(check);
      await click(blocking ? 'Unblock' : 'Restore');
      await waitFor(() => expect(moderated).toBe(false));
      await waitFor(check);
    }
  }
);

it.each(['List', 'By post'])(
  'keeps a hidden reply beside live follow-ups and updated reply pages in %s',
  async (view) => {
    await i18next.changeLanguage('en');
    const first = row('1', 'Main question');
    const visitor = (id: string, text: string) => ({
      id,
      text,
      parentId: first.id,
      rootId: first.id,
      ownership: 'visitor',
      author: { id: 'reader-' + id, name: 'Reader' },
    });
    let hidden = false;
    let arrived = false;
    let version = 0;
    let deleted = false;
    let resume!: () => void;
    const waiting = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const handled: string[] = [];
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (path === '/integrations/list')
        return Response.json({ integrations: [account] });
      const url = new URL(path, 'https://local.test');
      if (url.pathname.endsWith('/moderate')) {
        const { action } = JSON.parse(String(init?.body));
        if (action === 'delete') deleted = true;
        else hidden = action === 'hide';
        if (hidden) arrived = true;
        version++;
        return Response.json({ status: 'confirmed' });
      }
      if (url.pathname.endsWith('/handling')) {
        handled.push(JSON.parse(String(init?.body)).lastSeenVisitorCommentId);
        return Response.json({ changed: 1, skipped: 0 });
      }
      const page = {
        access: { read: true, manage: true, mode: 'archive', orders: [] },
        version: String(version),
        generation: 'archive',
        cursor: null,
      };
      if (url.pathname.endsWith('/posts'))
        return Response.json({ ...page, rows: [first.post] });
      const siblings = [
        ...(!deleted
          ? [visitor('3', hidden ? 'Edited sibling' : 'Previous sibling')]
          : []),
        ...(arrived ? [visitor('4', 'New visitor question')] : []),
      ];
      const replies = [
        ...(!hidden ? [visitor('2', 'Hide this reply')] : []),
        ...siblings,
      ];
      const inline = view === 'List' ? 20 : 1;
      if (url.pathname.endsWith('/replies') && view === 'By post' && arrived)
        await waiting;
      if (url.pathname.endsWith('/replies'))
        return Response.json({
          ...page,
          rows: [
            ...replies.slice(inline),
            visitor(
              '6',
              url.searchParams.get('cursor') === 'new'
                ? 'Updated later page'
                : 'Old later page'
            ),
          ],
        });
      return Response.json({
        ...page,
        rows: [
          {
            ...first,
            replies: replies.slice(0, inline),
            replyCursor: hidden ? 'new' : 'old',
            handling: {
              generation: 'archive',
              handled: false,
              canManage: true,
              lastSeenVisitorCommentId: arrived ? '4' : '3',
            },
          },
        ],
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    const button = (name: string | RegExp) =>
      screen.findByRole('button', { name });
    if (view === 'By post') {
      fireEvent.click(await button('By post'));
      fireEvent.click(await button('View comments on this post'));
      fireEvent.click(await button('Show remaining replies'));
    } else fireEvent.click(await button(/Main question|Previous sibling/));
    await screen.findByText('Old later page');
    fireEvent.click(screen.getAllByRole('button', { name: 'Hide' })[0]);
    const detail = within(screen.getByRole('article'));
    if (view === 'By post') {
      await detail.findByText('Edited sibling');
      expect((await button('Mark as handled')).hasAttribute('disabled')).toBe(
        true
      );
      fireEvent.click(await button('Restore'));
      await button('Hide');
      expect((await button('Mark as handled')).hasAttribute('disabled')).toBe(
        true
      );
      fireEvent.click(await button('Hide'));
      await button('Restore');
      resume();
    }
    await detail.findByText('New visitor question');
    await detail.findByText('Updated later page');
    expect(detail.queryByText('Old later page')).toBeNull();
    expect(detail.queryByText('Previous sibling')).toBeNull();
    expect(detail.getByText('Edited sibling')).toBeTruthy();
    expect(detail.getAllByText('Hide this reply')).toHaveLength(1);
    fireEvent.click(await button('Mark as handled'));
    await waitFor(() => expect(handled).toEqual(['4']));
    fireEvent.click(detail.getAllByRole('button', { name: 'Delete' })[1]);
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(detail.queryByText('Edited sibling')).toBeNull()
    );
    expect(detail.getByText('Hide this reply')).toBeTruthy();
    fireEvent.click(await button('Restore'));
    await detail.findByText('Old later page');
    expect(detail.getAllByText('Hide this reply')).toHaveLength(1);
  }
);

it.each(['completes', 'stalls'])(
  'drops a deleted search match and retains a different hidden reply when refresh %s',
  async (refresh) => {
    await i18next.changeLanguage('en');
    const first = row('1', 'Original question');
    const second = row('4', 'Other question');
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const hidden = {
      id: '2',
      text: 'Keep this reply',
      parentId: '1',
      ownership: 'visitor',
    };
    const match = {
      id: '3',
      text: 'Needle',
      parentId: '1',
      ownership: 'visitor',
    };
    let action = '';
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (path === '/integrations/list')
        return Response.json({ integrations: [account] });
      if (path.endsWith('/moderate')) {
        action = JSON.parse(String(init?.body)).action;
        return Response.json({ status: 'confirmed' });
      }
      const searched = new URL(path, 'https://local.test').searchParams.has(
        'q'
      );
      if (action === 'delete' && refresh === 'stalls') await pending;
      return Response.json({
        access: { read: true, manage: true, mode: 'archive', orders: [] },
        version: action,
        generation: 'archive',
        rows:
          action === 'delete'
            ? []
            : [
                {
                  ...first,
                  match: searched ? match : undefined,
                  replies: action === 'hide' ? [match] : [hidden, match],
                },
                second,
              ],
        cursor: null,
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    const search = await screen.findByRole('searchbox');
    fireEvent.change(search, { target: { value: 'Needle' } });
    fireEvent.blur(search);
    const button = (name: string | RegExp) =>
      screen.findByRole('button', { name });
    fireEvent.click(
      await screen.findByRole('button', { name: /Needle/, pressed: false })
    );
    const detail = within(await screen.findByRole('article'));
    fireEvent.click(detail.getAllByRole('button', { name: 'Hide' })[0]);
    await button('Restore');
    fireEvent.click(detail.getAllByRole('button', { name: 'Delete' })[1]);
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Delete',
      })
    );
    await waitFor(() => {
      expect(detail.queryByText('Needle')).toBeNull();
      expect(
        screen.queryByRole('button', { name: /Needle/, pressed: true })
      ).toBeNull();
    });
    expect(detail.getByText('Keep this reply')).toBeTruthy();
    expect(await button('Restore')).toBeTruthy();
    if (refresh === 'stalls') {
      try {
        fireEvent.click(await button(/Other question/));
        await screen.findByRole('button', {
          name: /Other question/,
          pressed: true,
        });
        expect(
          screen.queryByRole('button', { name: /Needle/, pressed: false })
        ).toBeNull();
      } finally {
        resume();
      }
    }
  }
);

it.each(['List', 'By post'])(
  'refreshes an unchanged native continuation after moderation in %s',
  async (view) => {
    await i18next.changeLanguage('en');
    const first = row('1', 'Native discussion');
    const opening = Array.from({ length: 25 }, (_, i) => ({
      id: String(100 + i),
      text: 'Opening #' + i,
    }));
    let action = '';
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (path === '/integrations/list')
        return Response.json({ integrations: [account] });
      if (path.endsWith('/moderate')) {
        action = JSON.parse(String(init?.body)).action;
        return Response.json({ status: 'confirmed' });
      }
      const page = {
        cursor: null,
        access: { read: true, manage: true, mode: 'on-demand', orders: [] },
      };
      if (path.endsWith('/posts'))
        return Response.json({ ...page, rows: [first.post] });
      if (path.endsWith('/replies?cursor=same'))
        return Response.json({
          ...page,
          rows: [
            ...(action === 'delete' || action === 'hide'
              ? []
              : [
                  {
                    id: '126',
                    parentId: '1',
                    ownership: 'visitor',
                    text: 'Later reply',
                  },
                ]),
            { id: '127', parentId: '1', text: 'Tail ' + (action || 'initial') },
          ],
        });
      return Response.json({
        ...page,
        rows: [{ ...first, replies: opening, replyCursor: 'same' }],
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    const button = (name: string | RegExp) =>
      screen.findByRole('button', { name });
    if (view === 'By post') {
      fireEvent.click(await button('By post'));
      fireEvent.click(await button('View comments on this post'));
      fireEvent.click(await button('Show remaining replies'));
      fireEvent.click(await button(/Show more/));
      fireEvent.click(await button(/Show more/));
    } else fireEvent.click(await button(/Native discussion/));
    await screen.findByText('Tail initial');
    fireEvent.click(await button('Hide'));
    await screen.findByText('Tail hide');
    expect(screen.getAllByText('Later reply')).toHaveLength(1);
    fireEvent.click(await button('Restore'));
    await screen.findByText('Tail restore');
    expect(screen.getAllByText('Later reply')).toHaveLength(1);
    fireEvent.click(await button('Delete'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Delete',
      })
    );
    await screen.findByText('Tail delete');
    expect(screen.queryByText('Later reply')).toBeNull();
  }
);

it('temporarily shows hidden comments on the same post without losing the selected thread or reply draft', async () => {
  await i18next.changeLanguage('en');
  const first = row('1', 'First question');
  first.post = { ...first.post, totalCommentCount: 2, visibleCommentCount: 1 };
  const hidden = row('2', 'Hidden question');
  hidden.root.hidden = true;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    const query = new URL(url, 'https://example.test').searchParams;
    const all = query.get('post') === 'p' && query.get('visibility') === 'all';
    return Response.json({
      access: { read: true, manage: true, mode: 'archive', orders: [] },
      generation: 'archive',
      rows: all ? [first, hidden] : [first],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(
    await screen.findByRole('button', { name: /First question/ })
  );
  const editor = () =>
    screen.getByRole('textbox', {
      name: 'Public reply',
    }) as HTMLTextAreaElement;
  fireEvent.change(editor(), { target: { value: 'My draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  const detail = within(
    await screen.findByRole('region', { name: 'Comments' })
  );
  expect(await detail.findByText('Hidden question')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Hidden question/ })).toBeNull();
  fireEvent.click(detail.getByRole('button', { name: 'Collapse' }));
  expect(screen.queryByText('Hidden question')).toBeNull();
  expect(editor().value).toBe('My draft');
  expect(
    screen
      .getByRole('button', { name: /First question/ })
      .getAttribute('aria-pressed')
  ).toBe('true');
});

it('starts on the root, keeps an independent new-comment draft and clears only the confirmed reply', async () => {
  await i18next.changeLanguage('en');
  const sends: object[] = [];

  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (url.endsWith('/send')) {
      sends.push(JSON.parse(String(init?.body)));
      return Response.json({ status: 'confirmed', id: '300' });
    }
    return Response.json({
      access: { manage: true, read: true, mode: 'on-demand', orders: [] },
      rows: [row('101', 'Question A'), row('102', 'Question B')],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  const click = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }));
  const input = () => screen.getByRole('textbox') as HTMLTextAreaElement;
  const enter = (value: string) =>
    fireEvent.change(input(), { target: { value } });
  fireEvent.click(await screen.findByText('Question A'));
  expect(input().getAttribute('aria-label')).toBe('Public reply');
  enter('Reply A');
  click('Comment on post');
  enter('New post draft');
  click('Reply');
  fireEvent.click(screen.getByText('Question B'));
  expect(input().value).toBe('');
  enter('Reply B');
  fireEvent.click(screen.getByText('Question A'));
  expect(input().value).toBe('Reply A');
  fireEvent.keyDown(input(), {
    key: 'Enter',
    ctrlKey: true,
    isComposing: true,
  });
  expect(sends).toEqual([]);
  fireEvent.keyDown(input(), { key: 'Enter', ctrlKey: true });
  await waitFor(() => expect(input().value).toBe(''));
  expect(sends).toEqual([
    { key: expect.any(String), postId: 'p', targetId: '101', text: 'Reply A' },
  ]);
  click('Comment on post');
  expect(input().value).toBe('New post draft');
  fireEvent.click(screen.getByText('Question B'));
  expect(input().value).toBe('Reply B');
});

it('requires an explicit Instagram root choice and checks an uncertain send with its original key after a channel switch', async () => {
  await i18next.changeLanguage('en');
  const sends: Record<string, string>[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [account, { ...account, name: 'Red', id: 'ig2' }],
      });
    if (url.endsWith('/send')) {
      sends.push(JSON.parse(String(init?.body)));
      return sends.length === 1
        ? Response.json({ status: 'uncertain' })
        : Response.json({ status: 'confirmed', id: '300' });
    }
    return Response.json({
      access: { manage: true, read: true, mode: 'on-demand', orders: [] },
      rows: [
        { ...row('110', 'Shipping'), replies: [{ id: '111', text: 'Costs?' }] },
      ],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  const click = (name: string | RegExp) =>
    fireEvent.click(screen.getByRole('button', { name }));
  const input = () => screen.getByRole('textbox') as HTMLTextAreaElement;
  fireEvent.click(await screen.findByText('Shipping'));
  click('Comment on post');
  fireEvent.click(screen.getAllByRole('button', { name: 'Reply' })[1]);
  expect(screen.getByText(/Instagram supports two levels/)).toBeTruthy();
  expect(input().getAttribute('aria-label')).toBe('New comment');
  expect(
    (screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled
  ).toBe(true);
  click('Reply to original comment');
  fireEvent.change(input(), { target: { value: 'Free shipping' } });
  fireEvent.keyDown(input(), { key: 'Enter', metaKey: true });
  expect(
    await screen.findByRole('button', { name: 'Check delivery' })
  ).toBeTruthy();
  click(/Red \(/);
  fireEvent.click(await screen.findByText('Shipping'));
  expect(input().value).toBe('');
  click(/Blue \(/);
  fireEvent.click(await screen.findByText('Shipping'));
  expect(input().value).toBe('Free shipping');
  click('Check delivery');
  await waitFor(() => expect(input().value).toBe(''));
  expect(sends[0].targetId).toBe('110');
  expect(sends[1]).toEqual(sends[0]);
});

it('retains a failed reply and selects the adjacent discussion only once the sent discussion leaves the query', async () => {
  let tries = 0;
  await i18next.changeLanguage('en');
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (url.endsWith('/send'))
      return ++tries === 1
        ? new Response(null, { status: 400 })
        : Response.json({ status: 'confirmed', id: '203' });
    return Response.json({
      access: { manage: true, read: true, mode: 'on-demand', orders: [] },
      rows: [
        row('200', 'Previous'),
        ...(tries === 2 ? [] : [row('201', 'Current')]),
        row('202', 'Next'),
      ],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByText('Current'));
  const input = () => screen.getByRole('textbox') as HTMLTextAreaElement;
  const submit = () =>
    screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
  fireEvent.change(input(), { target: { value: '  ' } });
  expect(submit().disabled).toBe(true);
  fireEvent.change(input(), { target: { value: 'x'.repeat(2201) } });
  expect(submit().disabled).toBe(true);
  fireEvent.change(input(), { target: { value: 'Available now' } });
  fireEvent.click(submit());
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(input().value).toBe('Available now');
  expect(
    screen.getByRole('button', { name: /Current/ }).getAttribute('aria-pressed')
  ).toBe('true');
  fireEvent.click(submit());
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Next/ }).getAttribute('aria-pressed')
    ).toBe('true')
  );
  expect(screen.getByRole('article').textContent).toContain('Next');
  expect(input().value).toBe('');
});

it('shows Chinese empty-state and reply guidance when filtering for hidden comments', async () => {
  await i18next.changeLanguage('zh');
  try {
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/integrations/list')
        return Response.json({ integrations: [account] });
      const url = new URL(path, 'https://local.test');
      if (url.pathname !== '/social-comments/ig/discussions')
        return new Response(null, { status: 404 });
      const hidden = url.searchParams.get('visibility') === 'hidden';
      return Response.json({
        access: { manage: true, read: true, mode: 'on-demand', orders: [] },
        rows: hidden
          ? [
              {
                ...row('1', 'Question'),
                root: { id: '1', text: 'Question', hidden: true },
              },
            ]
          : [],
        cursor: null,
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    await screen.findByText('暂无评论。');
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    fireEvent.change(screen.getByRole('combobox', { name: '可见性' }), {
      target: { value: 'hidden' },
    });
    fireEvent.click(screen.getByRole('button', { name: '应用' }));
    fireEvent.click(await screen.findByText('Question'));
    expect(screen.getByRole('textbox', { name: '公开回复' })).toBeTruthy();
    expect(screen.getByText('请先恢复隐藏的评论，再回复。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '评论原帖' }));
    expect(document.activeElement).toBe(
      screen.getByPlaceholderText('在帖子下发表评论…')
    );
  } finally {
    await i18next.changeLanguage('en');
  }
});

it('reveals a newly confirmed reply beyond the initial post preview without duplicating it', async () => {
  await i18next.changeLanguage('en');
  let published = false;
  const post = {
    id: 'p',
    caption: 'Store',
    access: 'owner',
    reference: 'signed',
  };
  const access: CommentCapabilities = {
    manage: true,
    read: true,
    mode: 'on-demand',
    orders: [],
  };
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/integrations/list')
      return Response.json({ integrations: [account] });
    const url = new URL(path, 'https://local.test');
    if (url.pathname === '/social-comments/ig/posts')
      return Response.json({ access, rows: [post], cursor: null });
    if (
      url.pathname === '/social-comments/ig/send' &&
      init?.method === 'POST'
    ) {
      const { postId, targetId, text } = JSON.parse(String(init.body));
      if (postId !== 'p' || targetId !== '300' || text !== 'Worldwide')
        return new Response(null, { status: 400 });
      published = true;
      return Response.json({ status: 'confirmed', id: '302' });
    }
    if (url.pathname !== '/social-comments/ig/discussions')
      return new Response(null, { status: 404 });
    if (!url.searchParams.has('post'))
      return Response.json({ access, rows: [], cursor: null });
    if (url.searchParams.get('post') !== post.reference)
      return new Response(null, { status: 400 });
    return Response.json({
      access,
      rows: [
        {
          ...row('300', 'Shipping'),
          post,
          replies: [
            { id: '301', text: 'Where?' },
            ...(published ? [{ id: '302', text: 'Worldwide' }] : []),
          ],
        },
      ],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByRole('button', { name: 'By post' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'View comments on this post' })
  );
  fireEvent.click((await screen.findAllByRole('button', { name: 'Reply' }))[0]);
  fireEvent.change(screen.getByRole('textbox', { name: 'Public reply' }), {
    target: { value: 'Worldwide' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('')
  );
  expect((await screen.findAllByText('Worldwide')).length).toBe(1);
});

it('retains the selected discussion when page two fails and retries only that continuation', async () => {
  atEnd();
  const reads: string[] = [];
  let failed = true;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    reads.push(url);
    if (url.endsWith('/discussions'))
      return Response.json({
        rows: [row('1', 'First question')],
        cursor: 'two',
      });
    if (failed) return new Response('', { status: 502 });
    return Response.json({
      rows: [row('1', 'First question'), row('2', 'Next question')],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  const first = await screen.findByRole('button', { name: /First question/ });
  fireEvent.click(first);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  failed = false;
  fireEvent.click(retry);
  expect(
    await screen.findByRole('button', { name: /Next question/ })
  ).toBeTruthy();
  expect(
    screen
      .getByRole('button', { name: /First question/ })
      .getAttribute('aria-pressed')
  ).toBe('true');
  expect(reads).toEqual([
    '/social-comments/ig/discussions',
    '/social-comments/ig/discussions?cursor=two',
    '/social-comments/ig/discussions?cursor=two',
  ]);
});

it('continues replies independently and keeps the visible response while retrying a failed reply page', async () => {
  atEnd();
  let failures = 1;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (url.endsWith('/discussions'))
      return Response.json({
        rows: [
          {
            ...row('1', 'Question'),
            replies: [{ id: '11', text: 'Opening reply' }],
            replyCursor: 'r2',
          },
        ],
        cursor: null,
      });
    if (url === '/social-comments/ig/replies?cursor=r2' && failures-- <= 0)
      return Response.json({
        rows: [{ id: '12', text: 'Second reply' }],
        cursor: null,
      });
    return new Response('', { status: 502 });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByRole('button', { name: /Question/ }));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByText('Opening reply')).toBeTruthy();
  fireEvent.click(retry);
  expect(await screen.findByText('Second reply')).toBeTruthy();
  expect(screen.getByText('Opening reply')).toBeTruthy();
});

it('cancels obsolete reads on channel and workspace switches and shows only the current workspace result', async () => {
  const pending: Array<{
    signal: AbortSignal;
    resolve: (response: Response) => void;
  }> = [];
  const other = { ...account, id: 'store', name: 'Red' };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account, other] });
    if (pending.length < 2)
      return new Promise<Response>((resolve) =>
        pending.push({ signal: init.signal!, resolve })
      );
    return Response.json({
      rows: [row('2', 'Current question')],
      cursor: null,
    });
  });
  const view = render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.click(screen.getByRole('button', { name: 'Red (Instagram)' }));
  await waitFor(() => expect(pending).toHaveLength(2));
  const rules = () => screen.queryByRole('button', { name: 'Manage rules' });
  expect(rules()?.hasAttribute('disabled')).toBe(true);
  view.rerender(
    <ContextWrapper user={{ ...user, orgId: 'workspace-two' } as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  expect(await screen.findByText('Current question')).toBeTruthy();
  expect(rules()).toBeNull();
  for (const request of pending) {
    expect(request.signal.aborted).toBe(true);
    request.resolve(
      Response.json({ rows: [row('1', 'Stale question')], cursor: null })
    );
  }
  expect(screen.queryByText('Stale question')).toBeNull();
});

it('withdraws the discussion and offers administrator guidance when a reply read confirms lost workspace access', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (url.endsWith('/discussions'))
      return Response.json({
        rows: [{ ...row('1', 'Access expires'), replyCursor: 'more' }],
        cursor: null,
      });
    return new Response('', { status: 403 });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(
    await screen.findByRole('button', { name: /Access expires/ })
  );
  expect(
    await screen.findByText(
      'Ask a workspace administrator for access to this channel.'
    )
  ).toBeTruthy();
  expect(screen.queryByText('Access expires')).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
});

it('refreshes access after the channel popup and separates temporary failure from no activity', async () => {
  let phase = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (phase++ === 0)
      return Response.json({ reason: 'missing_consent' }, { status: 409 });
    if (phase === 2) return new Response('', { status: 502 });
    return Response.json({ rows: [], cursor: null });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  expect(
    await screen.findByRole('button', { name: /Reauthorize Blue/ })
  ).toBeTruthy();
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { type: 'CHANNEL_UPDATED', provider: 'instagram-standalone' },
    })
  );
  expect(await screen.findByText('Could not load comments.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No comments yet.')).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
});

it('shows a channel connection prompt after recovering from a failed picker load with no eligible channel', async () => {
  let failed = true;
  vi.stubGlobal('fetch', async () =>
    failed
      ? new Response('', { status: 502 })
      : Response.json({
          integrations: [
            { ...account, browserPublishing: true },
            { ...account, disabled: true },
            { ...account, identifier: 'x' },
          ],
        })
  );
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  expect(await screen.findByText('Could not load channels.')).toBeTruthy();
  failed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(
    await screen.findByText('Connect a channel to read comments.')
  ).toBeTruthy();
});

it('offers translated comment access on the Facebook-connected Instagram account without migrating it', async () => {
  const paths: string[] = [];
  await i18next.changeLanguage('zh');
  try {
    vi.stubGlobal('fetch', async (url: string) => {
      paths.push(url);
      if (url === '/integrations/list')
        return Response.json({
          integrations: [{ ...account, identifier: 'instagram' }],
        });
      return Response.json({ reason: 'missing_consent' }, { status: 409 });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    expect(await screen.findByText('请授权读取此渠道的评论。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新授权 Blue' }));
    await waitFor(() =>
      expect(paths).toContain(
        '/integrations/social/instagram?refresh=7856&purpose=social-comments'
      )
    );
  } finally {
    await i18next.changeLanguage('en');
  }
});

it('explains a Business Manager role restriction without an unapproved reconnect control', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, identifier: 'instagram' }],
      });
    return Response.json({ reason: 'business_role' }, { status: 403 });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  expect(
    await screen.findByText(/direct access to the Facebook Page/)
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
});

it('keeps a reader in the same discussion while switching supported native post order at page one', async () => {
  const paths: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, identifier: 'instagram' }],
      });
    if (url.endsWith('/discussions'))
      return Response.json({
        access: { read: true, manage: false, mode: 'on-demand', orders: [] },
        rows: [
          {
            ...row('1', 'How much?'),
            post: { id: '86', access: 'owner', nativeOrder: 'owned' },
          },
        ],
        cursor: null,
      });
    if (url.endsWith('/posts'))
      return Response.json({
        access: { read: true, manage: false, mode: 'on-demand', orders: [] },
        rows: [{ id: '86', access: 'owner', nativeOrder: 'owned' }],
        cursor: null,
      });
    paths.push(url);
    if (url.endsWith('/newest'))
      return Response.json({
        rows: [{ ...row('2', 'Recent'), replyCursor: 'later' }],
        cursor: null,
      });
    if (url.endsWith('/original'))
      return Response.json({
        rows: [{ ...row('3', 'Pinned'), replyCursor: 'later' }],
        cursor: null,
      });
    return new Response('', { status: 400 });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByRole('button', { name: /How much/ }));
  expect(
    screen.getByText(/Your Page role allows you to read comments only/)
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: 'View comments on this post' })
  );
  expect(await screen.findByText('Recent')).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox', { name: 'Comment order' }), {
    target: { value: 'original' },
  });
  expect(await screen.findByText('Pinned')).toBeTruthy();
  expect(screen.queryByText('Recent')).toBeNull();
  expect(paths).toEqual([
    '/social-comments/ig/native-post/owned/newest',
    '/social-comments/ig/native-post/owned/original',
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('article').textContent).toContain('How much?');
});

it('keeps visibility filters and starts each native order from the first page', async () => {
  atEnd();
  const reads: Record<string, string>[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, id: 'page', identifier: 'facebook' }],
      });
    const { pathname, searchParams: query } = new URL(
      url,
      'https://local.test'
    );
    if (pathname !== '/social-comments/page/discussions')
      return new Response(null, { status: 404 });
    reads.push(Object.fromEntries(query));
    const order = query.get('order') || 'default';
    const second = !!query.get('cursor');
    return Response.json({
      rows: [
        {
          ...row(second ? '2' : '1', order),
          root: {
            id: second ? '2' : '1',
            text: second ? 'More ' + order : order,
            author: second
              ? null
              : { name: 'Someone', avatar: 'https://cdn.test/face.png' },
          },
        },
      ],
      access: {
        read: true,
        manage: true,
        mode: 'on-demand',
        orders: ['default', 'chronological', 'reverse_chronological'],
      },
      cursor: second ? null : 'more',
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  expect(await screen.findByText('More default')).toBeTruthy();
  // Native reads do not offer Needs reply and must keep normal arrow scrolling.
  expect(fireEvent.keyDown(window, { key: 'ArrowDown' })).toBe(true);
  expect(screen.getByText('Unknown commenter')).toBeTruthy();
  expect(screen.getByAltText('Someone').getAttribute('referrerpolicy')).toBe(
    'no-referrer'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Visibility' }), {
    target: { value: 'all' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await screen.findByRole('button', { name: 'Clear filters' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Comment order' }), {
    target: { value: 'chronological' },
  });
  expect(await screen.findByText('More chronological')).toBeTruthy();
  expect(screen.queryByText('More default')).toBeNull();
  expect(reads.slice(-2)).toEqual([
    { order: 'chronological', visibility: 'all' },
    { order: 'chronological', visibility: 'all', cursor: 'more' },
  ]);
  fireEvent.change(screen.getByRole('combobox', { name: 'Comment order' }), {
    target: { value: 'default' },
  });
  expect(await screen.findByText('More default')).toBeTruthy();
  expect(reads.slice(-2)).toEqual([
    { visibility: 'all' },
    { visibility: 'all', cursor: 'more' },
  ]);
});

it('explains a Facebook Page role restriction without prompting for consent and shows current visibility in context', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, id: 'page', identifier: 'facebook' }],
      });
    const request = new URL(url, 'https://local.test');
    if (request.pathname !== '/social-comments/page/discussions')
      return new Response(null, { status: 404 });
    const showAll = request.searchParams.get('visibility') === 'all';
    return Response.json({
      generation: 'saved',
      rows: [
        {
          ...row('1', 'Visitor message'),
          post: {
            id: 'post',
            caption: 'Blue store',
            access: 'owner',
            totalCommentCount: 3,
            visibleCommentCount: 1,
          },
          replies: showAll
            ? [{ id: '2', text: 'Hidden reply', hidden: true }]
            : [],
        },
      ],
      access: {
        read: true,
        manage: false,
        mode: 'archive',
        orders: [],
        actions: { reply: 'role' },
      },
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  await screen.findByRole('button', { name: /Visitor message/ });
  expect(screen.queryByText('Hidden reply')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Visibility' }), {
    target: { value: 'all' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  fireEvent.click(
    await screen.findByRole('button', { name: /Visitor message/ })
  );
  await screen.findByText('Hidden reply');
  expect(
    screen.getByText(
      'Read-only. Your Page role does not allow managing comments.'
    )
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: /Reconnect|Reauthorize/ })
  ).toBeNull();
  const discussion = within(screen.getByRole('article'));
  expect(discussion.getByText('Hidden')).toBeTruthy();
  expect(discussion.getByText('3 comments · 1 visible')).toBeTruthy();
});

it('explains an unsafe completion and a visitor conflict in Chinese', async () => {
  await i18next.changeLanguage('zh');
  try {
    const generation = 'saved';
    const handling = { generation, handled: false, canManage: true };
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/integrations/list')
        return Response.json({ integrations: [account] });
      if (url.endsWith('/handling'))
        return Response.json({ changed: 0, skipped: 1 });
      return Response.json({
        generation,
        rows: [
          {
            ...row('1', 'Delivery?'),
            handling: { ...handling, lastSeenVisitorCommentId: '1' },
          },
          { ...row('2', 'Timing?'), handling },
        ],
        cursor: null,
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    fireEvent.click(await screen.findByRole('button', { name: /Timing/ }));
    expect(
      screen.getByText('无法确认最新的访客留言，暂时不能标为已处理。')
    ).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: '标为已处理' })
        .hasAttribute('disabled')
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Delivery/ }));
    fireEvent.click(screen.getByRole('button', { name: '标为已处理' }));
    expect(
      await screen.findByText('有新的访客留言。请查看后再将此讨论标为已处理。')
    ).toBeTruthy();
  } finally {
    await i18next.changeLanguage('en');
  }
});

it('omits an unknown selection total and exits selection when management access is lost', async () => {
  let manage = true;
  const permission = (value: boolean) => {
    manage = value;
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'CHANNEL_UPDATED', provider: account.identifier },
      })
    );
  };
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    return Response.json({
      generation: 'archive',
      access: { read: true, manage, mode: 'archive', orders: [] },
      rows: [
        {
          ...row('1', 'Delivery?'),
          handling: {
            generation: 'archive',
            handled: false,
            canManage: manage,
            lastSeenVisitorCommentId: '1',
          },
        },
      ],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  const start = { name: 'Select discussions' };
  fireEvent.click(await screen.findByRole('button', start));
  fireEvent.click(screen.getByRole('checkbox', { name: /Delivery/ }));
  expect(screen.getByText('1 selected')).toBeTruthy();
  const master = screen.getByRole('checkbox', {
    name: 'Select all',
  }) as HTMLInputElement;
  expect(master.disabled).toBe(true);
  expect(master.indeterminate).toBe(true);
  permission(false);
  expect(await screen.findByRole('button', { name: /Delivery/ })).toBeTruthy();
  expect(screen.queryByRole('button', start)).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  permission(true);
  fireEvent.click(await screen.findByRole('button', start));
  expect(
    screen
      .getByRole('button', { name: 'Mark as handled' })
      .hasAttribute('disabled')
  ).toBe(true);
});

it('offers both translated TikTok authorization controls without losing the selected discussion after cancellation or completion', async () => {
  await i18next.changeLanguage('es');
  const paths: string[] = [];
  const popup = vi.fn(() => ({
    sessionStorage: { setItem: vi.fn() },
    location: { href: '' },
  }));
  vi.stubGlobal('open', popup);
  let manage = false;
  const account = {
    id: 'tt',
    internalId: 'abc',
    identifier: 'tiktok-business',
    name: 'Blue',
    socialComments: true,
  };
  vi.stubGlobal('fetch', async (path: string) => {
    paths.push(path);
    if (path === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (path === '/social-comments/tt/discussions')
      return Response.json({
        access: {
          read: true,
          manage,
          mode: 'on-demand',
          orders: [],
          reason: !manage ? 'missing_consent' : undefined,
        },
        rows: [
          {
            ...row('11', 'Question'),
            root: { id: '11', text: 'Question', visibility: 'friends_only' },
          },
        ],
        cursor: null,
      });
    if (path.startsWith('/integrations/social/'))
      return Response.json({ url: 'https://example.test/authorize' });
    return new Response(null, { status: 400 });
  });
  try {
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    fireEvent.click(await screen.findByRole('button', { name: /Question/ }));
    expect(screen.getByRole('article').textContent).toContain('Solo amigos');
    const authorize = () =>
      screen.getAllByRole('button', { name: 'Volver a autorizar Blue' });
    expect(authorize()).toHaveLength(2);
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(authorize()[0]);
    await waitFor(() => expect(popup).toHaveBeenCalledOnce());
    expect(screen.getByRole('article').textContent).toContain('Question');
    fireEvent.click(authorize()[1]);
    await waitFor(() => expect(popup).toHaveBeenCalledTimes(2));
    expect(
      paths.filter(
        (path) =>
          path ===
          '/integrations/social/tiktok-business?refresh=abc&purpose=social-comments'
      )
    ).toHaveLength(2);
    manage = true;
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'CHANNEL_UPDATED', provider: 'tiktok-business' },
      })
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Volver a autorizar Blue' })
      ).toBeNull()
    );
    expect(screen.getByRole('article').textContent).toContain('Question');
  } finally {
    cleanup();
    await i18next.changeLanguage('en');
  }
});

it.each([
  [
    'tiktok-business',
    'oldest',
    'native-post/signed/smart',
    'native-post/signed/oldest',
  ],
  [
    'facebook',
    'chronological',
    'discussions?post=signed',
    'discussions?order=chronological&post=signed',
  ],
])(
  'starts %s post ordering from the first page without expanding follow-ups',
  async (identifier, order, initial, sorted) => {
    const followUps: string[] = [];
    const native = identifier === 'tiktok-business';
    const scope: CommentPage<Discussion> = {
      rows: [],
      generation: native ? 'archive' : undefined,
      access: {
        mode: native ? 'archive' : 'on-demand',
        orders: native
          ? []
          : ['default', 'chronological', 'reverse_chronological'],
        read: true,
        manage: true,
      },
      cursor: null,
    };
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/integrations/list')
        return Response.json({
          integrations: [{ ...account, identifier, socialComments: true }],
        });
      const url = new URL(path, 'https://local.test');
      url.searchParams.sort();
      const base = '/social-comments/ig/';
      if (
        url.pathname === base + 'discussions' &&
        !url.searchParams.has('post')
      )
        return Response.json(scope);
      if (url.pathname === base + 'posts')
        return Response.json({
          ...scope,
          rows: [
            {
              id: 'movie',
              caption: 'Studio',
              ...(native ? { nativeOrder: 'signed' } : { reference: 'signed' }),
            },
          ],
        });
      if (url.pathname === base + 'replies') followUps.push(path);
      const request = url.pathname + url.search;
      if (request !== base + initial && request !== base + sorted)
        return new Response(null, { status: 400 });
      const text = request === base + initial ? 'First sort' : 'New sort';
      return Response.json({
        rows: [{ ...row('1', text), replyCursor: 'later' }],
        cursor: null,
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'By post' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'View comments on this post' })
    );
    expect(await screen.findByText('First sort')).toBeTruthy();
    const detail = within(screen.getByRole('region', { name: 'Comments' }));
    fireEvent.change(detail.getByRole('combobox', { name: 'Comment order' }), {
      target: { value: order },
    });
    expect(await screen.findByText('New sort')).toBeTruthy();
    expect(screen.queryByText('First sort')).toBeNull();
    expect(followUps).toEqual([]);
  }
);

it('edits just the Page reply and restores the previous draft on cancel and confirmation, including after switching Pages', async () => {
  await i18next.changeLanguage('en');
  const blue = { ...account, identifier: 'facebook', id: 'fb' };
  const red = { ...blue, name: 'Red', id: 'fb2', internalId: '777' };
  const sends: object[] = [];
  let answer = 'My answer';
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [blue, red] });
    if (url.endsWith('/send')) {
      const body = JSON.parse(String(init?.body));
      sends.push(body);
      if (sends.length === 1) return Response.json({ status: 'uncertain' });
      answer = body.text;
      return Response.json({ status: 'confirmed', id: '201' });
    }
    const create = url.includes('/fb/') ? 'allowed' : 'role';
    return Response.json({
      access: {
        manage: true,
        read: true,
        mode: 'on-demand',
        orders: [],
        actions: {
          comment: create,
          reply: create,
          edit: create,
          hide: create === 'role' ? 'allowed' : 'role',
        },
      },
      rows: [
        {
          ...row('200', 'Shipping'),
          root: { id: '200', text: 'Shipping', ownership: 'visitor' },
          replies: [
            {
              id: '201',
              author: { id: blue.internalId },
              text: answer,
              ownership: 'channel',
            },
            { id: '202', text: 'Other visitor', ownership: 'visitor' },
          ],
        },
      ],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  const click = (name: string | RegExp) =>
    fireEvent.click(screen.getByRole('button', { name }));
  const editor = () => screen.getByRole('textbox') as HTMLTextAreaElement;
  const type = (value: string) =>
    fireEvent.change(editor(), { target: { value } });
  fireEvent.click(await screen.findByText('Shipping'));
  expect(
    screen.getByText(
      'Your Page role does not allow moderating visitor comments.'
    )
  ).toBeTruthy();
  type('Separate public draft');
  click('Edit');
  expect(editor().value).toBe('My answer');
  expect(screen.queryByLabelText('Attach image')).toBeNull();
  type('Discard this');
  click('Cancel');
  expect(editor().value).toBe('Separate public draft');
  click('Edit');
  expect(editor().value).toBe('My answer');
  type('Revised');
  click('Save');
  expect(
    await screen.findByRole('button', { name: 'Check delivery' })
  ).toBeTruthy();
  click(/Red \(/);
  fireEvent.click(await screen.findByText('Shipping'));
  expect(
    screen.getByText(
      'Your Page role does not allow posting or editing comments.'
    )
  ).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByText('Revised')).toBeNull();
  click(/Blue \(/);
  fireEvent.click(await screen.findByText('Shipping'));
  expect(editor().value).toBe('Revised');
  click('Check delivery');
  await waitFor(() => expect(editor().value).toBe('Separate public draft'));
  expect(await screen.findByText('Revised')).toBeTruthy();
  expect(sends).toEqual([
    {
      key: expect.any(String),
      postId: 'p',
      targetId: '201',
      text: 'Revised',
      edit: true,
    },
    sends[0],
  ]);
});

it('explains the scope in Chinese when restoring an entire queue from page one', async () => {
  await i18next.changeLanguage('zh');
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  try {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/integrations/list')
        return Response.json({ integrations: [account] });
      return Response.json({
        generation: 'archive',
        access: { read: true, manage: true, mode: 'archive', orders: [] },
        rows: Array.from({ length: 20 }, (_, i) => ({
          ...row(String(i), 'Delivery ' + i),
          handling: { generation: 'archive', canManage: true, handled: true },
        })),
        total: 21,
        cursor: 'page2',
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    fireEvent.click(await screen.findByRole('button', { name: '多选' }));
    const master = screen.getByRole('checkbox', { name: '全选' });
    fireEvent.click(master);
    expect(screen.getByText('已选 21 / 21 条')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '标为未处理' }));
    expect(
      screen.getByRole('dialog', { name: '标为未处理' }).textContent
    ).toContain('将包含新增的匹配讨论和追问。手动排除的讨论保持不变。');
  } finally {
    await i18next.changeLanguage('en');
  }
});

it('preserves the Page reaction and draft while checking an uncertain child unlike, and never offers to overwrite another reaction', async () => {
  await i18next.changeLanguage('en');
  const writes: object[] = [];
  let reaction = 'like';
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, identifier: 'facebook' }],
      });
    if (url.endsWith('/send')) {
      writes.push(JSON.parse(String(init?.body)));
      if (writes.length === 1) return Response.json({ status: 'uncertain' });
      reaction = 'none';
      return Response.json({ status: 'confirmed', id: '310' });
    }
    return Response.json({
      access: {
        read: true,
        manage: true,
        mode: 'on-demand',
        orders: [],
        actions: { reply: 'allowed', like: 'allowed', unlike: 'allowed' },
      },
      rows: [
        {
          ...row('309', 'Other'),
          root: { id: '309', text: 'Other', reaction: 'other' },
          replies: [{ id: '310', text: 'Child', reaction }],
        },
      ],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByText('Other'));
  expect(
    await screen.findByText('This Page has another reaction.')
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Like' })).toBeNull();
  const draft = screen.getByRole('textbox') as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: 'Keep this' } });
  const unlike = screen.getByRole('button', { name: 'Unlike' });
  expect(unlike.textContent).toBe('');
  fireEvent.click(unlike);
  const check = await screen.findByRole('button', { name: 'Check reaction' });
  expect(check.textContent).toBe('Check reaction');
  expect(screen.getByText('Liked by this channel')).toBeTruthy();
  fireEvent.click(check);
  expect(await screen.findByRole('button', { name: 'Like' })).toBeTruthy();
  expect(draft.value).toBe('Keep this');
  expect(writes).toEqual([
    { key: expect.any(String), targetId: '310', postId: 'p', liked: false },
    writes[0],
  ]);
});

it('offers optional Instagram consent in a popup while keeping the reply draft, then shows only confirmed channel likes', async () => {
  const writes: object[] = [];
  let permission = 'missing_consent';
  const oauth = 'https://www.facebook.com/test';
  const popup = {
    sessionStorage: { setItem: () => {} },
    location: { href: '' },
  };
  vi.stubGlobal('open', () => popup);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, identifier: 'instagram' }],
      });
    if (
      url ===
      '/integrations/social/instagram?refresh=7856&purpose=social-comments'
    )
      return Response.json({ url: oauth });
    if (url.endsWith('/send')) {
      writes.push(JSON.parse(String(init?.body)));
      return Response.json({ status: 'confirmed', id: '404' });
    }
    return Response.json({
      access: {
        read: true,
        manage: true,
        mode: 'on-demand',
        orders: [],
        actions: { like: permission, unlike: permission },
      },
      rows: [row('404', 'Blue question')],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByText('Blue question'));
  const draft = screen.getByRole('textbox') as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: 'Still here' } });
  expect(screen.getByText('Likes need additional permission.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Like' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reauthorize Blue' }));
  await waitFor(() => expect(popup.location.href).toBe(oauth));
  expect(draft.value).toBe('Still here');
  permission = 'allowed';
  window.dispatchEvent(
    new MessageEvent('message', {
      origin: window.location.origin,
      data: { type: 'CHANNEL_UPDATED', provider: 'instagram' },
    })
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Like' }));
  expect(await screen.findByText('Liked by this channel')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Unlike' }));
  expect(await screen.findByRole('button', { name: 'Like' })).toBeTruthy();
  expect(writes).toMatchObject([
    { targetId: '404', liked: true },
    { targetId: '404', liked: false },
  ]);
  expect(draft.value).toBe('Still here');
});

it('shows the Page role and unknown reaction separately in Chinese and lets a moderator remove a verified like', async () => {
  await i18next.changeLanguage('zh');
  try {
    const writes: object[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === '/integrations/list')
        return Response.json({
          integrations: [{ ...account, identifier: 'facebook' }],
        });
      if (url.endsWith('/send')) {
        writes.push(JSON.parse(String(init?.body)));
        return Response.json({ status: 'confirmed', id: '410' });
      }
      return Response.json({
        access: {
          read: true,
          manage: true,
          mode: 'archive',
          orders: [],
          actions: { reply: 'role', like: 'role', unlike: 'allowed' },
        },
        rows: [
          {
            ...row('409', 'Unknown'),
            replies: [
              {
                id: '410',
                text: 'Confirmed',
                reaction: writes.length ? 'none' : 'like',
              },
            ],
          },
        ],
        cursor: null,
      });
    });
    render(
      <ContextWrapper user={user as any}>
        <SocialCommentsPage />
      </ContextWrapper>
    );
    fireEvent.click(await screen.findByText('Unknown'));
    expect(screen.getByText('暂时无法确认此渠道的回应。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '点赞' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '取消点赞' }));
    expect(
      await screen.findByText('你的主页角色无权执行此操作。')
    ).toBeTruthy();
    expect(writes).toMatchObject([{ targetId: '410', liked: false }]);
    expect(screen.queryByRole('button', { name: /Blue$/ })).toBeNull();
  } finally {
    await i18next.changeLanguage('en');
  }
});

it('keeps a failed TikTok like retryable and restores read-only controls after a rejected unlike', async () => {
  let manage = true,
    reaction = 'none';
  const writes: object[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [
          { ...account, identifier: 'tiktok-business', socialComments: true },
        ],
      });
    if (url.endsWith('/send')) {
      writes.push(JSON.parse(String(init?.body)));
      if (writes.length === 1)
        return Response.json({ reason: 'target' }, { status: 400 });
      if (writes.length === 2) {
        reaction = 'like';
        return Response.json({ status: 'confirmed', id: '450' });
      }
      manage = false;
      return Response.json({ reason: 'missing_consent' }, { status: 422 });
    }
    return Response.json({
      access: {
        read: true,
        manage,
        reason: manage ? undefined : 'missing_consent',
        mode: 'on-demand',
        orders: [],
      },
      rows: [
        {
          ...row('450', 'Friends'),
          root: {
            id: '450',
            text: 'Friends',
            reaction,
            likeCount: reaction === 'like' ? 9 : 8,
            visibility: 'friends_only',
          },
        },
      ],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <Toaster />
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByText('Friends'));
  const draft = screen.getByRole('textbox') as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: 'Keep this' } });
  fireEvent.click(screen.getByRole('button', { name: 'Like' }));
  const notice = await screen.findByText('Could not update the reaction.');
  expect(notice.closest('[role="status"]')).toBeTruthy();
  expect(screen.queryByText('Liked by this channel')).toBeNull();
  const like = screen.getByRole('button', { name: 'Like' });
  fireEvent.click(like);
  expect(like.hasAttribute('disabled')).toBe(true);
  expect(like.textContent).toBe('8');
  const unlike = await screen.findByRole('button', { name: 'Unlike' });
  expect(unlike.textContent).toBe('9');
  fireEvent.click(unlike);
  expect(unlike.textContent).toBe('9');
  await waitFor(() =>
    expect(
      screen.getAllByRole('button', { name: 'Reauthorize Blue' })
    ).toHaveLength(2)
  );
  expect(screen.getByText('Liked by this channel')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Unlike' })).toBeNull();
  expect(writes).toMatchObject([
    { targetId: '450', liked: true },
    { targetId: '450', liked: true },
    { targetId: '450', liked: false },
  ]);
});

it('shows the existing Page reaction discovered at submission without proposing another write', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, identifier: 'facebook' }],
      });
    if (url.endsWith('/send'))
      return Response.json({ reason: 'other_reaction' }, { status: 400 });
    return Response.json({
      access: {
        read: true,
        manage: true,
        mode: 'archive',
        orders: [],
        actions: { reply: 'allowed', like: 'allowed', unlike: 'allowed' },
      },
      rows: [row('411', 'New question')],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByText('New question'));
  fireEvent.click(screen.getByRole('button', { name: 'Like' }));
  expect(
    await screen.findByText('This Page has another reaction.')
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Like' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Unlike' })).toBeNull();
});

it('never turns a refused Instagram unlike into a like or shows unconfirmed reaction changes', async () => {
  const writes: object[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, identifier: 'instagram' }],
      });
    if (url.endsWith('/send')) {
      writes.push(JSON.parse(String(init?.body)));
      return writes.length === 1
        ? Response.json({ reason: 'target' }, { status: 400 })
        : Response.json({ status: 'uncertain' });
    }
    return Response.json({
      access: {
        read: true,
        manage: true,
        mode: 'on-demand',
        orders: [],
        actions: { like: 'allowed', unlike: 'allowed' },
      },
      rows: [row('401', 'Any stock?')],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <Toaster />
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByText('Any stock?'));
  expect(screen.queryByRole('button', { name: 'Unlike' })).toBeNull();
  fireEvent.click(
    screen.getByRole('button', {
      name: 'The reaction from this channel is unknown.',
    })
  );
  expect(writes).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Unlike' }));
  const notice = await screen.findByText('Could not update the reaction.');
  expect(notice.closest('[role="status"]')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Unlike' }));
  expect(
    await screen.findByText('Reaction unconfirmed. Check on Instagram.')
  ).toBeTruthy();
  expect(screen.queryByText('Liked by this channel')).toBeNull();
  expect(writes).toMatchObject([
    { targetId: '401', liked: false },
    { targetId: '401', liked: false },
  ]);
});

it('keeps Instagram replies available when the live like is denied despite an earlier positive grant probe', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({
        integrations: [{ ...account, identifier: 'instagram' }],
      });
    if (url.endsWith('/send'))
      return Response.json({ reason: 'missing_consent' }, { status: 422 });
    return Response.json({
      access: {
        read: true,
        manage: true,
        mode: 'on-demand',
        orders: [],
        actions: { like: 'allowed', unlike: 'allowed' },
      },
      rows: [row('403', 'Where?')],
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  fireEvent.click(await screen.findByText('Where?'));
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Nearby' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Like' }));
  expect(
    await screen.findByText('Likes need additional permission.')
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Reauthorize Blue' })).toBeTruthy();
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
    'Nearby'
  );
  expect(
    (screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled
  ).toBe(false);
});

it('hides the unknown reply status badge in lists and post selection while keeping known badges and the filter option', async () => {
  await i18next.changeLanguage('en');
  const post = { id: 'p', caption: 'Store', access: 'owner' as const };
  const items: Discussion[] = [
    { ...row('1', 'Unanswered text'), post, replyStatus: 'unanswered' },
    { ...row('2', 'Answered text'), post, replyStatus: 'answered' },
    { ...row('3', 'Follow-up text'), post, replyStatus: 'followup' },
    { ...row('4', 'Channel text'), post, replyStatus: 'channel' },
    {
      ...row('5', 'Unknown text'),
      post,
      replyStatus: 'unknown',
      handling: { generation: 'archive', handled: false, canManage: true },
    },
  ];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/integrations/list')
      return Response.json({ integrations: [account] });
    if (url.includes('/posts'))
      return Response.json({
        access: { read: true, manage: true, mode: 'archive', orders: [] },
        generation: 'archive',
        rows: [post],
        cursor: null,
      });
    return Response.json({
      access: { read: true, manage: true, mode: 'archive', orders: [] },
      generation: 'archive',
      rows: items,
      cursor: null,
    });
  });
  render(
    <ContextWrapper user={user as any}>
      <SocialCommentsPage />
    </ContextWrapper>
  );
  const unknownButton = await screen.findByRole('button', {
    name: /Unknown text/,
  });
  expect(within(unknownButton).queryByText('Unknown')).toBeNull();
  expect(
    within(screen.getByRole('button', { name: /Unanswered text/ })).getByText(
      'Unanswered'
    )
  ).toBeTruthy();
  expect(
    within(screen.getByRole('button', { name: /Answered text/ })).getByText(
      'Answered'
    )
  ).toBeTruthy();
  expect(
    within(screen.getByRole('button', { name: /Follow-up text/ })).getByText(
      'New follow-up'
    )
  ).toBeTruthy();
  expect(
    within(screen.getByRole('button', { name: /Channel text/ })).getByText(
      'Posted by the channel'
    )
  ).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  const statusSelect = screen.getByLabelText('Reply status');
  expect(within(statusSelect).getByRole('option', { name: 'Unknown' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  fireEvent.click(screen.getByRole('button', { name: 'By post' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'View comments on this post' })
  );
  await screen.findByText('Unknown text');
  fireEvent.click(screen.getByRole('button', { name: 'Select discussions' }));
  const choice = await screen.findByRole('checkbox', { name: /Unknown text/ });
  const article = choice.closest('article')!;
  expect(within(article).queryByText('Unknown')).toBeNull();
  expect(within(article).getByText('Unknown text')).toBeTruthy();

  // Non-badge Activity mode also suppresses Unknown, returning null when lastActivityAt is absent.
  const withTime = render(
    <Activity
      item={{
        ...row('6', 'Unknown timed'),
        replyStatus: 'unknown',
        lastActivityAt: '2026-12-01T10:00:00Z',
      }}
    />
  );
  expect(withTime.queryByText('Unknown')).toBeNull();
  expect(withTime.container.querySelector('time')).toBeTruthy();

  const withoutTime = render(
    <Activity
      item={{
        ...row('7', 'Unknown untimed'),
        replyStatus: 'unknown',
        lastActivityAt: undefined,
      }}
    />
  );
  expect(withoutTime.container.firstChild).toBeNull();
});
