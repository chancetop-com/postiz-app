import 'reflect-metadata';
import { openComments } from './social-comment-ui';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  it,
  expect,
  vi,
} from 'vitest';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
import { dmDatabase, type InboxHarness } from './direct-message-harness';
import {
  commentJobs,
  graph,
  instagram,
  startComments,
} from './social-comment-harness';

const at = (hour: number) => new Date(Date.UTC(2026, 0, 1, hour)).toISOString();
function message(id: number, text: string, hour: number, author = '661') {
  return {
    id: String(id),
    text,
    timestamp: at(hour),
    hidden: false,
    from: author
      ? { id: author, name: 'Alex Lee', username: 'alex' }
      : undefined,
  };
}

describe.runIf(!!dmDatabase)('Navigate synchronized comments', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-navigation');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });
  async function browse(roots: object[], other: object[] = []) {
    const account = Date.now().toString();
    const shop = await instagram(inbox, account);
    const requests = graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: account };
      if (pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
      if (pathname.endsWith('/media'))
        return {
          data: ['Spring bulbs', 'Planting tips'].map((caption, i) => ({
            id: String(10 + i),
            owner: { id: account },
            caption,
            timestamp: at(-i),
            is_comment_enabled: true,
          })),
        };
      if (pathname.endsWith('/10'))
        return { id: '10', owner: { id: account }, is_comment_enabled: true };
      if (pathname.endsWith('/100'))
        return { id: '100', media: { id: '10' }, hidden: false };
      if (pathname.endsWith('/100/replies')) return { id: '988' };
      if (pathname.endsWith('/10/comments')) return { data: roots };
      if (pathname.endsWith('/11/comments')) return { data: other };
    });
    async function read(path: string) {
      const result = await shop.http(shop.path + path);
      expect(result.status).toBe(200);
      return result.json();
    }
    const { generation } = await read('discussions');
    const worker = inbox.app.get(SocialCommentImportActivity);
    const job = (await commentJobs(worker)).find(
      (entry) => entry.integrationId === shop.id
    )!;
    for (let i = 0; i < 50; i++)
      if (!(await worker.importSocialComments(job))) break;
    return { ...shop, account, generation, requests, read };
  }

  it('closes stored links, native reads and writes when Meta is disabled and restores the same archive when re-enabled', async () => {
    const shop = await browse([
      { ...message(100, 'Delivery?', 25), replies: { data: [] } },
    ]);
    const generation = shop.generation;
    const target = 'target?generation=' + generation + '&target=100';
    const original = await shop.read(target);
    const save = (path: string, body: object) =>
      shop.http(shop.path + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const template = await (
      await save('templates', { title: 'Delivery', body: 'Tomorrow' })
    ).json();
    expect(template.id).toBeTruthy();
    const before = shop.requests.length;
    vi.stubEnv('META_COMMENTS_ENABLED', undefined);
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    try {
      for (const path of [
        'capabilities',
        'discussions',
        'posts',
        'discussions?generation=' + generation,
        'posts?generation=' + generation,
        'discussion-order?generation=' + generation,
        'history?generation=' + generation + '&commenter=661',
        target,
        'templates',
        'templates/' + template.id,
        'keyword-hiding',
      ])
        expect((await shop.http(shop.path + path)).status, path).toBe(403);
      for (const [path, body] of [
        ['send', { key: crypto.randomUUID(), postId: '10', text: 'Tomorrow' }],
        [
          'handling',
          {
            generation,
            discussionId: '100',
            handled: true,
            lastSeenVisitorCommentId: '100',
          },
        ],
        ['mute', { generation, postId: '10', muted: true }],
        ['templates', { title: 'Hidden', body: 'Not available' }],
      ] as const)
        expect((await save(path, body)).status, path).toBe(403);
      expect(
        (
          await shop.http(shop.path + 'templates/' + template.id, {
            method: 'DELETE',
          })
        ).status
      ).toBe(403);
      expect(shop.requests).toHaveLength(before);
    } finally {
      vi.stubEnv('META_COMMENTS_ENABLED', '1');
      vi.stubEnv('TIKTOK_MENTIONS_ENABLED', undefined);
    }
    expect(await shop.read(target)).toEqual(original);
    expect(await shop.read('templates')).toEqual([template]);
  });

  it('pages only this visitor’s visible interactions, independent of display name and prior query', async () => {
    const shop = await browse(
      [
        {
          ...message(100, 'Other Alex', 25, '662'),
          replies: {
            data: [
              message(101, 'Latest reply', 28),
              { ...message(102, 'Hidden', 30), hidden: true },
              message(103, 'Anonymous', 32, ''),
            ],
          },
        },
        {
          ...message(104, 'Hidden root', 33),
          hidden: true,
          replies: { data: [message(105, 'Inaccessible', 34)] },
        },
      ],
      Array.from({ length: 20 }, (_, i) => ({
        ...message(200 + i, 'Question ' + i, i),
        replies: { data: [] },
      }))
    );
    const before = shop.requests.length;
    const path = 'history?generation=' + shop.generation + '&commenter=661';
    const { rows, cursor } = await shop.read(path);
    expect(rows).toHaveLength(20);
    expect(rows[0]).toMatchObject({
      id: '101',
      rootId: '100',
      postId: '10',
      post: 'Spring bulbs',
      publishedAt: at(28),
      text: 'Latest reply',
    });
    expect(rows[1]).toMatchObject({
      id: '219',
      post: 'Planting tips',
      text: 'Question 19',
    });
    expect((await shop.read(path + '&cursor=' + cursor)).rows).toMatchObject([
      { id: '200', text: 'Question 0' },
    ]);
    expect(
      (
        await shop.http(
          shop.path +
            path.replace('commenter=661', 'commenter=662') +
            '&cursor=' +
            cursor
        )
      ).status
    ).toBe(400);
    expect(shop.requests.slice(before)).toEqual([]);
  });

  it('continues interaction history after the last visible message on a page is withdrawn', async () => {
    const shop = await browse(
      Array.from({ length: 21 }, (_, i) => ({
        ...message(200 + i, 'Question ' + i, 1),
        replies: { data: [] },
      }))
    );
    const path = 'history?generation=' + shop.generation + '&commenter=661';
    const { rows, cursor } = await shop.read(path);
    expect(rows.at(-1).id).toBe('201');
    const removed = await inbox.deliver(
      {
        object: 'instagram',
        entry: [
          {
            id: shop.account,
            field: 'comments',
            value: { id: '201', verb: 'delete', media: { id: '10' } },
          },
        ],
      },
      'instagram-standalone',
      'local-navigation'
    );
    expect(removed.ok).toBe(true);
    expect((await shop.read(path)).cursor).toBeNull();
    expect(await shop.read(path + '&cursor=' + cursor)).toMatchObject({
      rows: [{ id: '200', text: 'Question 0' }],
      cursor: null,
    });
  });

  it('resolves just the linked message and rechecks workspace, membership and current visibility', async () => {
    const shop = await browse([
      {
        ...message(100, 'One question', 1),
        replies: {
          data: [
            message(101, 'A reply', 2),
            { ...message(102, 'Unavailable body', 3), hidden: true },
          ],
        },
      },
    ]);
    const before = shop.requests.length;
    const query = 'target?generation=' + shop.generation + '&target=';
    expect((await shop.read(query + '101')).rows).toEqual([
      { id: '101', rootId: '100', postId: '10' },
    ]);
    expect(await shop.read(query + '102')).toMatchObject({
      filtered: true,
      rows: [],
    });
    expect(await shop.read(query + '404')).toMatchObject({
      filtered: false,
      rows: [],
    });
    const outsider = await inbox.workspace();
    const link = shop.path + query + '101';
    expect((await outsider.http(link)).status).toBe(403);
    const membership = await inbox.db.userOrganization.create({
      data: {
        userId: outsider.member.id,
        organizationId: shop.organization.id,
      },
    });
    const visit = () =>
      shop.http(link, {
        headers: { ...shop.headers, auth: outsider.headers.auth },
      });
    expect((await visit()).status).toBe(200);
    await inbox.db.userOrganization.update({
      where: { id: membership.id },
      data: { disabled: true },
    });
    expect((await visit()).status).toBe(403);
    expect(shop.requests.slice(before)).toEqual([]);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'links public profiles separately from keyboard-accessible history for each visitor',
    async () => {
      const shop = await browse(
        [
          {
            ...message(100, 'Seed order', 1),
            replies: {
              data: [
                message(101, 'Waiting', 2, ''),
                {
                  ...message(102, 'Other Alex', 3, '662'),
                  from: { id: '662', name: 'Alex Lee', username: 'alex.maple' },
                },
              ],
            },
          },
        ],
        [{ ...message(200, 'Different post', 4), replies: { data: [] } }]
      );
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.getByRole('button', { name: /Seed order/ }).click();
        const thread = page.getByRole('article');
        await thread.getByText('Waiting').waitFor();
        const profiles = page.getByRole('link', { name: 'Alex Lee' });
        expect(
          await profiles.evaluateAll((links: HTMLAnchorElement[]) =>
            links.map((link) => [link.href, link.target])
          )
        ).toEqual([
          ['https://www.instagram.com/alex/', '_blank'],
          ['https://www.instagram.com/alex.maple/', '_blank'],
        ]);
        const visitors = thread.getByRole('button', {
          name: 'Interaction history',
        });
        expect(await visitors.count()).toBe(2);
        await visitors.first().press('Enter');
        const history = page.getByRole('dialog', {
          name: 'Interaction history',
        });
        await history.waitFor();
        await history.getByText('Different post').waitFor();
        expect(
          await history
            .locator('time')
            .evaluateAll((items) => items.map((e) => e.dateTime))
        ).toEqual([at(4), at(1)]);
        expect(await history.getByText('Other Alex').count()).toBe(0);
        await history.getByText('Spring bulbs').waitFor();
        await page.keyboard.press('Escape');
        await history.waitFor({ state: 'detached' });
        expect(
          await visitors.first().evaluate((e) => document.activeElement === e)
        ).toBe(true);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'keeps the original search, order, both scroll positions and unsent draft across history and same-post jumps',
    async () => {
      const shop = await browse(
        [
          ...Array.from({ length: 22 }, (_, i) => ({
            ...message(300 + i, 'Order ' + i, 80 + i, '662'),
            replies: { data: [] },
          })),
          {
            ...message(100, 'Order origin', 120),
            replies: {
              data: Array.from({ length: 12 }, (_, i) =>
                message(
                  800 + i,
                  'Question ' + i,
                  121 + i,
                  i === 11 ? '661' : '662'
                )
              ),
            },
          },
        ],
        [
          {
            ...message(200, 'Summer', 0, '662'),
            replies: {
              data: Array.from({ length: 24 }, (_, i) =>
                message(
                  500 + i,
                  'Answer ' + i,
                  1 + i,
                  i === 22 || i === 23 ? '661' : '662'
                )
              ),
            },
          },
        ]
      );
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const search = page.getByRole('searchbox');
        await search.fill(' Order ');
        await page.getByLabel('Comment order').selectOption('waiting');
        await page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('unhandled');
        const row = page.getByRole('button', { name: /Order origin/ });
        const first = page.getByRole('button', { name: /Order 0\b/ });
        // The unfiltered list also contains Order 0. Wait for the search
        // results before scrolling so we don't act on the previous page.
        await page.getByText('23 results', { exact: true }).waitFor();
        await first.evaluate(
          (e) => (e.closest('.overflow-y-auto')!.scrollTop = 100000)
        );
        await row.click();
        const thread = page.getByRole('article');
        const reply = thread.getByRole('textbox', { name: 'Public reply' });
        await reply.fill('Keep my draft');
        const historyButton = thread
          .getByRole('button', { name: 'Interaction history' })
          .last();
        await historyButton.hover();
        const positions = async () => [
          await row.evaluate((e) => e.closest('.overflow-y-auto')!.scrollTop),
          await historyButton.evaluate(
            (e) => e.closest('.overflow-y-auto')!.scrollTop
          ),
        ];
        const before = await positions();
        expect(before.every((position) => position > 0)).toBe(true);
        await historyButton.click();
        const history = page.getByRole('dialog', {
          name: 'Interaction history',
        });
        await history.getByRole('button', { name: /Answer 22/ }).click();
        await thread.getByText('Answer 22', { exact: true }).waitFor();
        expect(
          await thread
            .getByText('Answer 22', { exact: true })
            .evaluate(
              (e) =>
                document.activeElement?.contains(e) &&
                document.activeElement !== document.body
            )
        ).toBe(true);
        expect(await search.inputValue()).toBe('');
        expect(
          await page
            .getByRole('combobox', { name: 'Handling status' })
            .inputValue()
        ).toBe('all');
        await button('Remove Alex Lee').waitFor();
        await thread
          .getByRole('button', { name: 'View comments on this post' })
          .last()
          .click();
        const detail = page.getByRole('region', { name: 'Comments' });
        await detail.getByText('Answer 23', { exact: true }).waitFor();
        expect(await button('Remove Alex Lee').count()).toBe(0);
        await button('Back').click();
        expect(await search.inputValue()).toBe(' Order ');
        expect(await page.getByLabel('Comment order').inputValue()).toBe(
          'waiting'
        );
        expect(
          await page
            .getByRole('combobox', { name: 'Handling status' })
            .inputValue()
        ).toBe('unhandled');
        expect(await reply.inputValue()).toBe('Keep my draft');
        expect(await positions()).toEqual(before);
        expect(
          await historyButton.evaluate((e) => document.activeElement === e)
        ).toBe(true);
        expect(await row.getAttribute('aria-pressed')).toBe('true');
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'restores expanded post replies and reply target on narrow Back and switching to the original view',
    async () => {
      const shop = await browse(
        [
          {
            ...message(100, 'First order', 0),
            replies: { data: [message(101, 'One', 1), message(102, 'Two', 2)] },
          },
        ],
        [{ ...message(200, 'Second order', 4), replies: { data: [] } }]
      );
      const { page, browser } = await openComments(inbox, shop, 'zh');
      try {
        await page.setViewportSize({ width: 390, height: 844 });
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('按帖').click();
        await button('查看同帖评论').first().click();
        await button('显示其余 1 条回复').click();
        await page.getByText('Two', { exact: true }).waitFor();
        await button('回复').first().click();
        const reply = page.getByRole('textbox', { name: '公开回复' });
        await reply.fill('欢迎！');
        for (const action of ['返回', '按帖']) {
          await button('互动历史').first().press('Enter');
          const drawer = page.getByRole('dialog', { name: '互动历史' });
          await drawer
            .getByRole('button', { name: /Second order/ })
            .press('Enter');
          const thread = page.getByRole('article');
          await thread.getByText('Second order').first().waitFor();
          await button(action).click();
          await button('折叠').waitFor();
          expect(await reply.inputValue()).toBe('欢迎！');
          expect(await page.getByText('Two', { exact: true }).isVisible()).toBe(
            true
          );
        }
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'reveals an older root on page two and preserves the draft when returning from By post',
    async () => {
      const shop = await browse([
        ...Array.from({ length: 20 }, (_, i) => ({
          ...message(300 + i, 'Newer ' + i, i + 10),
          replies: { data: [] },
        })),
        { ...message(100, 'Original order', 1), replies: { data: [] } },
      ]);
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.getByRole('searchbox').fill('Original');
        await page.getByRole('button', { name: /Original order/ }).click();
        await page
          .getByRole('textbox', { name: 'Public reply' })
          .fill('Keep this draft');
        await page
          .getByRole('article')
          .getByRole('button', { name: 'View comments on this post' })
          .click();
        const area = page.getByRole('region', { name: 'Comments' });
        const target = area
          .getByRole('article')
          .filter({ hasText: 'Original order' });
        await target.waitFor();
        expect(
          await target.evaluate(
            (e) =>
              e.contains(document.activeElement) &&
              e.getBoundingClientRect().bottom <= innerHeight
          )
        ).toBe(true);
        expect(await area.getByRole('article').count()).toBe(21);
        const actions = target.getByRole('button', {
          name: /More actions for/,
        });
        await actions.press('Enter');
        await page
          .getByRole('button', { name: 'Filter by commenter' })
          .waitFor();
        expect(await page.getByRole('dialog').count()).toBe(0);
        expect(
          await page.getByRole('button', { name: /Copy link/i }).count()
        ).toBe(0);
        await page.keyboard.press('Escape');
        await expect
          .poll(() => actions.getAttribute('aria-expanded'))
          .toBe('false');
        await page.getByRole('button', { name: 'List', exact: true }).click();
        expect(
          await page.getByRole('textbox', { name: 'Public reply' }).inputValue()
        ).toBe('Keep this draft');
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'opens a shared reply past both continuations in List and ignores unrelated query parameters',
    async () => {
      const shop = await browse([
        ...Array.from({ length: 20 }, (_, i) => ({
          ...message(300 + i, 'Later discussion ' + i, i + 100),
          replies: { data: [] },
        })),
        {
          ...message(100, 'Anchor', 0),
          replies: {
            data: Array.from({ length: 24 }, (_, i) =>
              message(500 + i, 'Answer ' + i, 1 + i)
            ),
          },
        },
      ]);
      const { page, browser } = await openComments(
        inbox,
        shop,
        'en',
        '/social-comments?channel=' +
          shop.id +
          '&target=522&q=Other&handling=handled&draft=untrusted'
      );
      try {
        const thread = page.getByRole('article');
        const linked = thread.getByText('Answer 22', { exact: true });
        await linked.waitFor();
        expect(
          await linked.evaluate(
            (e) =>
              document.activeElement?.contains(e) &&
              document.activeElement !== document.body &&
              e.getBoundingClientRect().bottom <= innerHeight
          )
        ).toBe(true);
        expect(
          await page
            .getByRole('button', { name: 'List', exact: true })
            .getAttribute('aria-pressed')
        ).toBe('true');
        expect(await page.getByRole('searchbox').inputValue()).toBe('');
        expect(
          await thread
            .getByRole('textbox', { name: 'Public reply' })
            .inputValue()
        ).toBe('');
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'explains filtered and missing targets while keeping a foreign channel inaccessible',
    async () => {
      const shop = await browse([
        {
          ...message(100, 'Anchor', 0),
          replies: {
            data: [{ ...message(101, 'Not for the link', 1), hidden: true }],
          },
        },
      ]);
      const { page, browser } = await openComments(
        inbox,
        shop,
        'en',
        '/social-comments?channel=' + shop.id + '&target=101'
      );
      try {
        await page
          .getByText('Open Filters → Visibility to find this comment.')
          .waitFor();
        expect(await page.getByRole('article').count()).toBe(0);
        const visit = async (channel: string, target: string) =>
          page.evaluate(
            ({ channel, target }) => {
              history.pushState(
                null,
                '',
                '?' + new URLSearchParams({ channel, target })
              );
              window.dispatchEvent(new PopStateEvent('popstate'));
            },
            { channel, target }
          );
        await visit(shop.id, '404');
        await page
          .getByText('This comment is unavailable or has not synced yet.')
          .waitFor();
        await visit(shop.id, '100');
        await page.getByRole('article').waitFor();
        expect(
          await page
            .getByRole('article')
            .evaluate((e) => e.contains(document.activeElement))
        ).toBe(true);
        await visit('outside', '100');
        await page
          .getByText(
            'Ask a workspace administrator for access to this channel.'
          )
          .waitFor();
        expect(await page.getByText('Anchor').count()).toBe(0);
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'restores the prior target even after changing destination on the same discussion, without reviving sent drafts',
    async () => {
      const shop = await browse([
        { ...message(100, 'Anchor', 1), replies: { data: [] } },
      ]);
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await page.getByRole('button', { name: /Anchor/ }).click();
        const reply = page.getByRole('textbox', { name: 'Public reply' });
        await reply.fill('Shipping today');
        async function revisit() {
          await button('Interaction history').click();
          await page
            .getByRole('dialog')
            .getByRole('button', { name: /Anchor/ })
            .click();
          await button('Remove Alex Lee').waitFor();
          expect(await reply.inputValue()).toBe('Shipping today');
        }
        await revisit();
        await button('Comment on post').click();
        await page
          .getByRole('textbox', { name: 'New comment' })
          .fill('Different draft');
        await button('Back').click();
        expect(await reply.inputValue()).toBe('Shipping today');
        await revisit();
        await button('Send').click();
        await page
          .getByRole('article')
          .locator('bdi')
          .filter({ hasText: 'Shipping today' })
          .waitFor();
        await button('Back').click();
        expect(await reply.inputValue()).toBe('');
        await button('Comment on post').click();
        expect(
          await page.getByRole('textbox', { name: 'New comment' }).inputValue()
        ).toBe('Different draft');
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'leaves multi-select when a post reply opens a temporary visitor query',
    async () => {
      const shop = await browse([
        {
          ...message(100, 'Anchor', 1),
          replies: { data: [message(101, 'Follow up', 2)] },
        },
      ]);
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('By post').click();
        await button('View comments on this post').first().click();
        await button('Select discussions').click();
        await page.getByRole('checkbox', { name: /Anchor/ }).check();
        await button('Interaction history').click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: /Follow up/ })
          .click();
        await button('Back').click();
        await button('Select discussions').waitFor();
        expect(
          await page.getByRole('checkbox', { name: /Anchor/ }).count()
        ).toBe(0);
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'discards a deleted post reply target while away and never moves its text to another destination',
    async () => {
      const shop = await browse(
        [{ ...message(100, 'Before deletion', 1), replies: { data: [] } }],
        [{ ...message(200, 'Other post', 2), replies: { data: [] } }]
      );
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('By post').click();
        await button('View comments on this post').first().click();
        await button('Reply').click();
        await page
          .getByRole('textbox', { name: 'Public reply' })
          .fill('Only for this visitor');
        await button('Interaction history').click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: /Other post/ })
          .click();
        await page.getByRole('article').waitFor();
        await inbox.deliver(
          {
            object: 'instagram',
            entry: [
              {
                id: shop.account,
                changes: [
                  {
                    field: 'comments',
                    value: {
                      id: '100',
                      verb: 'delete',
                      media: {
                        id: '10',
                        caption: 'Spring bulbs',
                        owner: { id: shop.account },
                      },
                    },
                  },
                ],
              },
            ],
          },
          'instagram-standalone',
          'local-navigation'
        );
        await page.getByText('1 result', { exact: true }).waitFor();
        await button('Back').click();
        await page.getByText('No comments yet.', { exact: true }).waitFor();
        expect(
          await page.getByRole('textbox', { name: 'New comment' }).inputValue()
        ).toBe('');
        expect(await page.getByText('Before deletion').count()).toBe(0);
        expect(
          (
            await shop.read(
              'target?generation=' + shop.generation + '&target=100'
            )
          ).rows
        ).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    40000
  );
});
