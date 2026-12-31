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
  subscriptionDenied,
} from './social-comment-harness';

const visitor = { id: '661', name: 'Alex Lee', username: 'alpine' };
const namesake = { id: '662', name: 'Alex Lee', username: 'maple' };
const at = (hours: number) =>
  new Date(Date.UTC(2026, 0, 1, hours)).toISOString();
function message(id: number, text: string, hours: number, from = visitor) {
  return { id: String(id), text, from, timestamp: at(hours), hidden: false };
}
const questions = Array.from({ length: 21 }, (_, i) => ({
  ...message(i + 100, 'Common question', i + 24),
  replies: { data: [] },
}));
const exchange = {
  ...message(201, 'First question', 1, namesake),
  replies: {
    data: [
      message(202, 'Purple lilacs', 2),
      message(203, 'Purple peas', 3),
      message(204, 'More seeds', 4, namesake),
    ],
  },
};
describe.runIf(!!dmDatabase)(
  'Find discussions in the synchronized channel',
  () => {
    let inbox: InboxHarness;
    beforeAll(async () => {
      inbox = await startComments();
      vi.stubEnv('INSTAGRAM_APP_ID', '808');
      vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-query');
    });
    afterEach(() => vi.unstubAllGlobals());
    afterAll(async () => {
      await inbox?.close();
      vi.unstubAllEnvs();
    });
    async function browse(
      roots: object[],
      options: { account?: string; native?: boolean; other?: object[] } = {}
    ) {
      vi.stubEnv('META_COMMENTS_ENABLED', '1');
      const account = options.account ?? Date.now().toString();
      const shop = await instagram(inbox, account);
      const requests = graph(({ pathname }) => {
        if (pathname.endsWith('/me')) return { user_id: account };
        if (pathname.endsWith('/subscribed_apps') && options.native)
          return subscriptionDenied();
        if (pathname.endsWith('/subscribed_apps'))
          return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
        if (pathname.endsWith('/media'))
          return {
            data: [
              {
                id: '10',
                owner: { id: account },
                caption: 'Flower shop',
                media_type: 'IMAGE',
                media_url: 'https://cdn.example/shop.jpg',
                timestamp: at(-2),
                is_comment_enabled: true,
              },
              { id: '11', caption: 'Winter peas', timestamp: at(-1) },
              {
                id: '12',
                owner: { id: account },
                caption: 'Summer sale',
                timestamp: at(-4),
                is_comment_enabled: false,
              },
            ],
          };
        if (pathname.endsWith('/10/comments')) return { data: roots };
        if (pathname.endsWith('/11/comments')) return { data: [] };
        if (pathname.endsWith('/12/comments'))
          return { data: options.other ?? [] };
      });
      async function read(path: string) {
        const response = await shop.http(shop.path + path);
        expect(response.status).toBe(200);
        return response.json();
      }
      if (!options.native) {
        await read('capabilities');
        const worker = inbox.app.get(SocialCommentImportActivity);
        const job = (await commentJobs(worker)).find(
          (row) => row.integrationId === shop.id
        )!;
        for (let i = 0; i < 15; i++)
          if (!(await worker.importSocialComments(job))) break;
      }
      return { ...shop, read, requests, account };
    }
    it('mutes locally, keeps collecting and restores a muted empty post in By post', async () => {
      const shop = await browse([exchange]);
      const { generation } = await shop.read('posts');
      const mute = async (postId: string, muted: boolean) => {
        const response = await shop.http(shop.path + 'mute', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ generation, postId, muted }),
        });
        expect(response.status).toBe(201);
      };
      const before = shop.requests.length;
      await mute('10', true);
      await mute('12', true);
      const list = (query = '') =>
        shop.read('discussions?generation=' + generation + '&' + query);
      for (const condition of ['mute=unmuted', 'q=lilacs&mute=unmuted'])
        expect(await list(condition)).toMatchObject({ total: 0, rows: [] });
      expect(
        (await shop.read('target?generation=' + generation + '&target=201'))
          .rows
      ).toEqual([{ id: '201', rootId: '201', postId: '10' }]);
      for (const condition of [
        'handling=unhandled',
        'visibility=all',
        'from=2025-12-31T00:00:00.000Z',
        'reply=unanswered',
        'sort=priority',
        '',
        'q=lilacs',
        'q=alex',
        'commenter=661',
        'postId=10',
        'mute=all',
        'mute=muted',
        'post=10',
      ])
        expect(await list(condition)).toMatchObject({
          total: 1,
          rows: [{ post: { muted: true } }],
        });
      const posts = (query = '') =>
        shop.read('posts?generation=' + generation + '&' + query);
      expect((await posts()).total).toBe(3);
      expect((await posts('mute=unmuted')).total).toBe(1);
      expect(await posts('mute=muted')).toMatchObject({
        total: 2,
        rows: [
          { id: '10', muted: true },
          { id: '12', muted: true, visibleCommentCount: 0 },
        ],
      });
      expect(
        (await shop.read('history?generation=' + generation + '&commenter=661'))
          .rows
      ).toHaveLength(2);
      await mute('12', false);
      expect((await posts('mute=muted')).total).toBe(1);
      await mute('10', false);
      expect((await list()).total).toBe(1);
      expect(shop.requests).toHaveLength(before);
    });

    it('mutes native posts using the current binding without a provider call', async () => {
      const shop = await browse([exchange], { native: true });
      const {
        rows: [discussion],
      } = await shop.read('discussions');
      const before = shop.requests.length;
      const mute = async (postId: string, muted: boolean) =>
        shop.http(shop.path + 'mute', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            postId,
            muted,
            reference: discussion.post.muteReference,
          }),
        });
      expect((await mute('10', true)).status).toBe(201);
      expect((await mute('12', true)).status).toBe(403);
      expect(shop.requests).toHaveLength(before);
      expect((await shop.read('discussions')).rows).toMatchObject([
        { post: { id: '10', muted: true } },
      ]);
      expect((await shop.read('discussions?mute=unmuted')).rows).toEqual([]);
      expect((await shop.read('discussions?mute=muted')).rows).toMatchObject([
        { post: { id: '10', muted: true } },
      ]);
      expect((await shop.read('posts?mute=muted')).rows).toMatchObject([
        { id: '10', muted: true },
      ]);
      expect((await mute('10', false)).status).toBe(201);
      expect((await shop.read('discussions')).rows).toHaveLength(1);
    });
    it.runIf(!!process.env.CHROME_PATH)(
      'confirms mute and finds a zero-comment post under Muted only',
      async () => {
        const shop = await browse([exchange]);
        const { page, browser } = await openComments(inbox, shop);
        try {
          const button = (name: string) =>
            page.getByRole('button', { name, exact: true });
          await button('By post').click();
          const sale = button('View comments on this post').filter({
            hasText: 'Summer sale',
          });
          await sale.click();
          const title = page.getByRole('heading', { name: 'Summer sale' });
          await title.waitFor();
          expect(await title.getByRole('link').count()).toBe(0);
          const writes: boolean[] = [];
          page.on('request', (request) => {
            if (request.url().endsWith('/mute') && request.method() === 'POST')
              writes.push(request.postDataJSON().muted);
          });
          const mute = button('Mute post');
          const modal = page.getByRole('dialog', { name: 'Mute this post?' });
          const position = await title.boundingBox();
          await mute.click();
          await modal
            .getByText(
              /Comments will still appear in the list.*comment-triggered automations/
            )
            .waitFor();
          expect(await title.boundingBox()).toEqual(position);
          await modal.getByRole('button', { name: 'Cancel' }).click();
          await modal.waitFor({ state: 'hidden' });
          await mute.click();
          await modal.waitFor();
          await page.keyboard.press('Escape');
          await modal.waitFor({ state: 'hidden' });
          await mute.click();
          await modal.waitFor();
          await page.mouse.click(10, 10);
          await modal.waitFor({ state: 'hidden' });
          expect(writes).toEqual([]);
          await mute.click();
          await modal.getByRole('button', { name: 'Mute post' }).click();
          await button('Unmute').waitFor();
          await page.setViewportSize({ width: 390, height: 840 });
          await button('Filter').click();
          await page
            .getByLabel('Muted posts', { exact: true })
            .selectOption('muted');
          await page
            .getByRole('dialog')
            .getByRole('button', { name: 'Apply', exact: true })
            .click();
          await button('View comments on this post')
            .filter({ hasText: 'Flower shop' })
            .waitFor({ state: 'hidden' });
          await sale.click();
          await button('Unmute').click();
          await sale.waitFor({ state: 'hidden' });
          expect(writes).toEqual([true, false]);
          await button('Clear filters').click();
          await sale.waitFor();
        } finally {
          await browser.close();
        }
      },
      30000
    );
    it('requires positive channel authorship for channel only in recovery views', async () => {
      const shop = await browse([
        {
          ...message(910, 'Hidden question', 2),
          hidden: true,
          replies: { data: [] },
        },
      ]);
      const { generation } = await shop.read('discussions');
      for (const view of ['hidden', 'all']) {
        const query =
          'discussions?generation=' + generation + '&visibility=' + view;
        expect(await shop.read(query + '&reply=channel')).toMatchObject({
          total: 0,
        });
        expect(await shop.read(query)).toMatchObject({
          rows: [{ id: '910', replyStatus: 'unknown' }],
        });
      }
    });

    it('excludes hidden messages by default and finds individual hidden replies with their root and scoped counts', async () => {
      const shop = await browse([
        {
          ...message(901, 'Hidden question', 5),
          hidden: true,
          replies: { data: [message(906, 'Under root', 8)] },
        },
        {
          ...message(902, 'Visible question', 1),
          replies: {
            data: [
              message(903, 'Visible reply', 2),
              { ...message(904, 'Hidden reply', 4, namesake), hidden: true },
            ],
          },
        },
      ]);
      const first = await shop.read('discussions');
      expect(first).toMatchObject({
        total: 1,
        rows: [
          {
            id: '902',
            replies: [{ id: '903' }],
            lastActivityAt: at(2),
            post: { totalCommentCount: 5, visibleCommentCount: 2 },
          },
        ],
      });
      const query = '?generation=' + first.generation + '&visibility=hidden';
      expect(
        await shop.read('discussions' + query + '&q=visible')
      ).toMatchObject({ total: 0 });
      expect(
        await shop.read('discussions' + query + '&commenter=662&post=10')
      ).toMatchObject({
        total: 1,
        rows: [
          {
            id: '902',
            root: { text: 'Visible question' },
            match: { id: '904' },
            replies: [{ id: '904' }],
            visibleReplyCount: 1,
            lastActivityAt: at(4),
          },
        ],
      });
      expect(await shop.read('posts' + query)).toMatchObject({
        total: 1,
        rows: [{ id: '10', totalCommentCount: 5, visibleCommentCount: 2 }],
      });
      expect(
        await shop.read('discussions' + query.replace('hidden', 'all'))
      ).toMatchObject({
        total: 2,
        rows: [
          {
            id: '901',
            replies: [{ id: '906' }],
            post: { totalCommentCount: 5, visibleCommentCount: 2 },
          },
          { id: '902', replies: [{ id: '903' }, { id: '904' }] },
        ],
      });
    });

    it('keeps visibility across separate list and post reply pages', async () => {
      const replies = Array.from({ length: 24 }, (_, i) =>
        message(i + 301, 'Reply', i + 2)
      );
      replies.splice(21, 0, { ...message(400, 'Private', 23), hidden: true });
      const shop = await browse([
        { ...message(300, 'Question', 1), replies: { data: replies } },
      ]);
      const list = await shop.read('discussions');
      const path = '?generation=' + list.generation;
      const next = await shop.read(
        'replies' + path + '&cursor=' + list.rows[0].replyCursor
      );
      expect(next.rows.map((row: { id: string }) => row.id)).toEqual([
        '321',
        '322',
        '323',
        '324',
      ]);
      const detail = await shop.read(
        'discussions' + path + '&post=10&visibility=all'
      );
      expect(detail.rows[0].visibleReplyCount).toBe(25);
      const ids: string[] = [];
      let cursor = detail.rows[0].replyCursor;
      while (cursor) {
        const page = await shop.read('replies' + path + '&cursor=' + cursor);
        ids.push(...page.rows.map((row: { id: string }) => row.id));
        cursor = page.cursor;
      }
      expect(ids).toContain('400');
      expect(ids).toHaveLength(24);
    });

    it('scopes interaction history and link recovery to the original visibility', async () => {
      const shop = await browse([
        {
          ...message(910, 'Visible question', 3),
          replies: {
            data: [{ ...message(911, 'Hidden reply', 4), hidden: true }],
          },
        },
      ]);
      const { generation } = await shop.read('discussions');
      const path = 'history?commenter=661&generation=' + generation;
      expect((await shop.read(path)).rows).toMatchObject([{ id: '910' }]);
      expect(
        await shop.read('target?generation=' + generation + '&target=911')
      ).toMatchObject({ rows: [], filtered: true });
      expect((await shop.read(path + '&visibility=hidden')).rows).toMatchObject(
        [{ id: '911', rootId: '910' }]
      );
      expect((await shop.read(path + '&visibility=all')).rows).toMatchObject([
        { id: '911' },
        { id: '910' },
      ]);
    });

    it('finds the latest same-message match beyond page one and separates its time from last activity', async () => {
      const shop = await browse([...questions, exchange]);
      const first = await shop.read('discussions');
      expect(first.rows).toHaveLength(20);
      expect(first.rows.map((row: { id: string }) => row.id)).not.toContain(
        '201'
      );
      const path =
        'discussions?generation=' + first.generation + '&q=%20PURPLE%20';
      const before = shop.requests.length;
      expect(await shop.read(path + '&commenter=661')).toMatchObject({
        total: 1,
        rows: [
          {
            id: '201',
            match: {
              id: '203',
              text: 'Purple peas',
              author: visitor,
              publishedAt: at(3),
            },
            lastActivityAt: at(4),
          },
        ],
      });
      expect(await shop.read(path + '&commenter=662')).toMatchObject({
        total: 0,
        rows: [],
      });
      expect(
        await shop.read(
          path.replace('%20PURPLE%20', '%40aLPiNe') + '&commenter=662'
        )
      ).toMatchObject({ rows: [] });
      expect(
        await shop.read(
          path.replace('%20PURPLE%20', '%40aLPiNe') + '&commenter=661'
        )
      ).toMatchObject({ total: 22 });
      expect(
        await shop.read(
          path.replace('%20PURPLE%20', 'lex+lee') + '&commenter=662'
        )
      ).toMatchObject({ total: 1 });
      expect(
        (await shop.http(shop.path + path + '&cursor=' + first.cursor)).status
      ).toBe(400);
      expect(shop.requests.slice(before)).toEqual([]);
    });

    it.each(['hidden', 'all'])(
      'orders %s results by the whole-post visible count on each card',
      async (visibility) => {
        const hidden = (id: number) => ({
          ...message(id, 'Hidden', 1),
          hidden: true,
          replies: { data: [] },
        });
        const shop = await browse(
          [hidden(301), hidden(302), hidden(303), ...questions.slice(0, 1)],
          { other: [hidden(304), ...questions.slice(1, 3)] }
        );
        const page = await shop.read(
          'posts?sort=comments&visibility=' + visibility
        );
        expect(page.rows.slice(0, 2)).toMatchObject([
          { id: '12', visibleCommentCount: 2, totalCommentCount: 3 },
          { id: '10', visibleCommentCount: 1, totalCommentCount: 4 },
        ]);
      }
    );

    it('reuses the search in By post, counts every visible message and includes caption-only posts until a discussion condition applies', async () => {
      const shop = await browse([exchange, ...questions], {
        other: [
          {
            ...message(901, 'Peas too?', 6),
            replies: { data: [{ ...message(902, 'Hidden', 7), hidden: true }] },
          },
        ],
      });
      const { generation } = await shop.read('discussions');
      const query = '?q=PEAS&generation=' + generation;
      const before = shop.requests.length;
      expect(await shop.read('posts' + query + '&sort=comments')).toMatchObject(
        {
          total: 3,
          rows: [
            { id: '10', visibleCommentCount: 25, match: { id: '203' } },
            { id: '12', visibleCommentCount: 1, match: { id: '901' } },
            { id: '11', visibleCommentCount: 0 },
          ],
        }
      );
      expect(
        await shop.read('posts' + query + '&handling=unhandled')
      ).toMatchObject({ total: 2, rows: [{ id: '10' }, { id: '12' }] });
      expect(await shop.read('discussions' + query + '&post=10')).toMatchObject(
        { total: 1, rows: [{ id: '201', match: { id: '203' } }] }
      );
      expect(
        await shop.read('discussions?q=flower&post=10&generation=' + generation)
      ).toMatchObject({ total: 22 });
      expect(await shop.read('posts' + query + '&commenter=662')).toMatchObject(
        { total: 0 }
      );
      expect(await shop.read('posts' + query + '&postId=11')).toMatchObject({
        total: 1,
        rows: [{ id: '11' }],
      });
      expect(
        await shop.read('discussions' + query + '&postId=12')
      ).toMatchObject({ total: 1, rows: [{ id: '901' }] });
      expect(shop.requests.slice(before)).toEqual([]);
    });

    it('prioritizes only replyable unhandled questions, timing the first unanswered visitor after the latest channel response', async () => {
      const account = Date.now().toString();
      const shopAuthor = { id: account, username: 'shop', name: 'Store' };
      const thread = (id: number, time: number, ...replies: object[]) => ({
        ...message(id, 'Question', time),
        replies: { data: replies },
      });
      const shop = await browse(
        [
          thread(
            301,
            0,
            message(302, 'Yes', 1, shopAuthor),
            message(303, 'Tomorrow?', 5),
            message(304, 'Still there?', 9)
          ),
          thread(305, 4, message(306, 'Me too', 6, namesake)),
          thread(307, 7, message(308, 'Of course', 8, shopAuthor)),
          {
            ...message(309, 'Announcement', 10, shopAuthor),
            replies: { data: [] },
          },
          thread(310, 11, { ...message(311, 'Maybe', 12), from: null }),
          thread(312, 13, message(313, 'Tied', 13, shopAuthor)),
          thread(314, 14),
        ],
        { account, other: [thread(315, 15)] }
      );
      await inbox.deliver(
        {
          object: 'instagram',
          entry: [
            {
              id: account,
              changes: [
                {
                  field: 'comments',
                  value: {
                    ...message(317, 'Early reply', 17),
                    parent_id: '316',
                    media: { id: '10', owner: { id: account } },
                  },
                },
                {
                  field: 'comments',
                  value: {
                    ...message(316, 'Incomplete chain', 16),
                    media: { id: '10', owner: { id: account } },
                  },
                },
              ],
            },
          ],
        },
        'instagram-standalone',
        'local-query'
      );
      const { generation } = await shop.read('discussions');
      const handled = await shop.http(shop.path + 'handling', {
        method: 'POST',
        headers: { ...shop.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          generation,
          discussionId: '314',
          handled: true,
          lastSeenVisitorCommentId: '314',
        }),
      });
      expect(handled.ok).toBe(true);
      const path = 'discussions?generation=' + generation;
      const result = await shop.read(path);
      const row = (id: string) =>
        result.rows.find((r: { id: string }) => r.id === id);
      expect(row('301')).toMatchObject({
        replyStatus: 'followup',
        needsReply: true,
        waitingSince: at(5),
      });
      expect(row('305')).toMatchObject({
        replyStatus: 'unanswered',
        needsReply: true,
        waitingSince: at(4),
      });
      expect(row('307')).toMatchObject({
        replyStatus: 'answered',
        needsReply: false,
      });
      expect(row('309')).toMatchObject({
        replyStatus: 'channel',
        needsReply: false,
      });
      for (const id of ['310', '312', '316'])
        expect(row(id)).toMatchObject({
          replyStatus: 'unknown',
          needsReply: false,
        });
      for (const id of ['314', '315'])
        expect(row(id)).toMatchObject({
          replyStatus: 'unanswered',
          needsReply: false,
        });
      expect(await shop.read(path + '&reply=needs&sort=waiting')).toMatchObject(
        { total: 2, rows: [{ id: '305' }, { id: '301' }] }
      );
      expect(
        (await shop.read(path + '&sort=priority')).rows.slice(0, 2)
      ).toMatchObject([{ id: '301' }, { id: '305' }]);
      expect(
        await shop.read('posts?generation=' + generation + '&reply=answered')
      ).toMatchObject({ total: 1, rows: [{ id: '10' }] });
      expect(
        await shop.read(path + '&reply=unanswered&handling=handled')
      ).toMatchObject({ total: 1, rows: [{ id: '314' }] });
    });

    it('classifies new in-order webhook and written roots immediately without waiting for reconciliation', async () => {
      const account = Date.now().toString();
      const shop = await browse([], { account });
      const { generation } = await shop.read('discussions');
      const deliver = (value: object) =>
        inbox.deliver(
          {
            object: 'instagram',
            entry: [
              {
                id: account,
                changes: [
                  {
                    field: 'comments',
                    value: {
                      media: { id: '10', owner: { id: account } },
                      ...value,
                    },
                  },
                ],
              },
            ],
          },
          'instagram-standalone',
          'local-query'
        );
      await deliver({ ...message(951, 'Open question', 1) });
      await deliver({
        ...message(952, 'Store update', 2, { id: account, username: 'shop' }),
      });
      const baseFetch = globalThis.fetch;
      vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);
        if (
          url.hostname === 'graph.instagram.com' &&
          url.pathname.endsWith('/10')
        )
          return Response.json({
            id: '10',
            owner: { id: account },
            is_comment_enabled: true,
          });
        if (
          url.hostname === 'graph.instagram.com' &&
          url.pathname.endsWith('/10/comments') &&
          init?.method === 'POST'
        )
          return Response.json({ id: '953' });
        if (
          url.hostname === 'graph.instagram.com' &&
          url.pathname.endsWith('/953')
        )
          return Response.json({
            id: '953',
            text: 'Written root',
            from: { id: account },
            timestamp: at(3),
          });
        return baseFetch(input, init);
      });
      const sent = await shop.http(shop.path + 'send', {
        method: 'POST',
        headers: { ...shop.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          key: crypto.randomUUID(),
          postId: '10',
          text: 'Written root',
        }),
      });
      expect(sent.status).toBe(201);
      const list = await shop.read('discussions?generation=' + generation);
      const byId = (id: string) =>
        list.rows.find((row: { id: string }) => row.id === id);
      expect(byId('951')).toMatchObject({
        repliesComplete: true,
        replyStatus: 'unanswered',
        needsReply: true,
      });
      expect(byId('952')).toMatchObject({
        repliesComplete: true,
        replyStatus: 'channel',
        needsReply: false,
      });
      expect(byId('953')).toMatchObject({
        repliesComplete: true,
        replyStatus: 'channel',
        needsReply: false,
      });
      expect(
        await shop.read('discussions?generation=' + generation + '&reply=needs')
      ).toMatchObject({ total: 1, rows: [{ id: '951' }] });
      await deliver({
        ...message(954, 'Answered live', 4, { id: account, username: 'shop' }),
        parent_id: '951',
      });
      expect(
        (await shop.read('discussions?generation=' + generation)).rows.find(
          (row: { id: string }) => row.id === '951'
        )
      ).toMatchObject({ replyStatus: 'answered', needsReply: false });
      await deliver({
        ...message(955, 'Follow-up live', 5),
        parent_id: '951',
      });
      expect(
        (await shop.read('discussions?generation=' + generation)).rows.find(
          (row: { id: string }) => row.id === '951'
        )
      ).toMatchObject({ replyStatus: 'followup', needsReply: true });
      // Two replies are in the archive. A larger count contradicts the
      // provisional completeness inferred at the first delivery.
      await deliver({ ...message(951, 'Open question', 1), replies_count: 3 });
      expect(
        (await shop.read('discussions?generation=' + generation)).rows.find(
          (row: { id: string }) => row.id === '951'
        )
      ).toMatchObject({ replyStatus: 'unknown', needsReply: false });
    });

    it('matches both confirmed public origins without counting a private delivery or unlinked channel reply', async () => {
      const account = Date.now().toString();
      const author = { id: account, username: 'shop', name: 'Store' };
      const shop = await browse(
        [
          {
            ...message(410, 'First', 1),
            replies: {
              data: [
                message(411, 'Public', 2, author),
                message(412, 'Manual', 3, author),
              ],
            },
          },
          {
            ...message(420, 'Private only', 4, namesake),
            replies: { data: [] },
          },
          {
            ...message(430, 'External', 5),
            replies: { data: [message(431, 'Platform reply', 6, author)] },
          },
        ],
        { account }
      );
      const { generation } = await shop.read('discussions');
      // Synthetic receipts for existing actions. Only confirmed public replies have a reply ID.
      const organizationId = shop.organization.id;
      const platform = 'instagram-standalone';
      const rule = await inbox.db.automation.create({
        data: { name: 'Example', platform, organizationId, data: '{}' },
      });
      const run = {
        automationId: rule.id,
        integrationId: shop.id,
        organizationId,
        platform,
        accountId: account,
        releaseId: '10',
        text: 'Received',
      };
      await inbox.db.automationRun.createMany({
        data: [
          { ...run, eventId: '410', senderId: visitor.id, replyId: '411' },
          { ...run, eventId: '420', senderId: namesake.id, messageId: '431' },
        ],
      });
      await inbox.db.socialComment.updateMany({
        where: { generation, platformCommentId: '412' },
        data: { origin: 'manual' },
      });
      for (const origin of ['manual', 'automated']) {
        const query = '?generation=' + generation + '&origin=' + origin;
        expect(await shop.read('discussions' + query)).toMatchObject({
          total: 1,
          rows: [{ id: '410', replyStatus: 'answered' }],
        });
        expect(await shop.read('posts' + query)).toMatchObject({
          total: 1,
          rows: [{ id: '10' }],
        });
      }
      expect(
        await shop.read('discussions?generation=' + generation + '&reply=needs')
      ).toMatchObject({
        total: 1,
        rows: [{ id: '420', replyStatus: 'unanswered' }],
      });
    });

    it('sorts by visible activity before paging, resolving ties and including both date endpoints', async () => {
      const tied = questions.map((item) => ({ ...item, timestamp: at(3) }));
      const shop = await browse(
        [
          ...tied,
          { ...exchange, like_count: 1 },
          {
            ...message(205, 'Top rated', 2),
            like_count: 10,
            replies: {
              data: [{ ...message(206, 'Later hidden', 8), hidden: true }],
            },
          },
        ],
        { other: [{ ...message(910, 'Even later', 9), replies: { data: [] } }] }
      );
      const first = await shop.read('discussions');
      const query = '?generation=' + first.generation;
      const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
      expect(ids(first.rows).slice(0, 3)).toEqual(['910', '201', '120']);
      const second = await shop.read(
        'discussions' + query + '&cursor=' + first.cursor
      );
      expect(ids(second.rows)).toEqual(['102', '101', '100', '205']);
      expect(
        ids(
          (await shop.read('discussions' + query + '&sort=earliest')).rows
        ).slice(0, 2)
      ).toEqual(['205', '120']);
      const dates = '&from=' + at(2) + '&to=' + at(4);
      expect((await shop.read('discussions' + query + dates)).total).toBe(23);
      expect((await shop.read('posts' + query + dates)).total).toBe(1);
      expect(
        ids((await shop.read('posts' + query + '&sort=activity')).rows)
      ).toEqual(['12', '10', '11']);
      expect(
        ids((await shop.read('posts' + query + '&sort=oldest')).rows)
      ).toEqual(['12', '10', '11']);
      for (const [sort, id] of [
        ['oldest', '201'],
        ['newest', '120'],
        ['likes', '205'],
        ['replies', '201'],
      ]) {
        expect(
          (await shop.read('discussions' + query + '&post=10&sort=' + sort))
            .rows[0].id
        ).toBe(id);
      }
      for (const bad of [
        '&from=' + at(5) + '&to=' + at(1),
        '&to=bogus',
        '&sort=likes',
        '&reply=bad',
        '&q=x&q=y',
      ]) {
        expect(
          (await shop.http(shop.path + 'discussions' + query + bad)).status
        ).toBe(400);
      }
    });

    it.runIf(!!process.env.CHROME_PATH)(
      'keeps a later reply and its context across views, distinguishing the match and last activity with independent sorts',
      async () => {
        const shop = await browse([
          ...questions,
          {
            ...exchange,
            replies: {
              data: [
                ...Array.from({ length: 21 }, (_, i) =>
                  message(500 + i, 'Earlier', 2)
                ),
                message(601, 'Purple peas and purple carrots', 5),
                message(602, 'Next topic', 6, namesake),
              ],
            },
          },
        ]);
        const { page, browser } = await openComments(inbox, shop);
        try {
          const button = (name: string) =>
            page.getByRole('button', { name, exact: true });
          const search = page.getByRole('searchbox');
          await search.fill(' PURPLE ');
          await page.getByText('1 result', { exact: true }).waitFor();
          const row = page.getByRole('button', { name: /Purple peas/ });
          await row.waitFor();
          expect(await row.locator('mark').allTextContents()).toEqual([
            'Purple',
          ]);
          expect(
            await row
              .locator('time')
              .evaluateAll((times) =>
                times.map((time) => time.getAttribute('datetime'))
              )
          ).toEqual([at(5), at(6)]);
          expect(await row.innerText()).toContain('Unanswered');
          await page.getByLabel('Comment order').selectOption('waiting');
          await row.click();
          const thread = page.getByRole('article');
          await thread
            .getByText('First question', { exact: true })
            .first()
            .waitFor();
          const editor = thread.getByRole('textbox', { name: 'Public reply' });
          await editor.fill('Draft response');
          await thread.locator('mark').first().waitFor();
          await button('By post').click();
          await page.getByText('45 comments', { exact: true }).waitFor();
          await page
            .getByLabel('Comment order')
            .filter({ has: page.locator('option[value=comments]') })
            .selectOption('comments');
          await button('View comments on this post').click();
          const detail = page.getByRole('region', { name: 'Comments' });
          await detail.getByText('First question').waitFor();
          await detail.locator('mark').first().waitFor();
          await detail.getByLabel('Comment order').selectOption('likes');
          await detail.locator('mark').first().waitFor();
          await button('List').click();
          expect(await page.getByLabel('Comment order').inputValue()).toBe(
            'waiting'
          );
          expect((await search.inputValue()).trim()).toBe('PURPLE');
          await row.click();
          expect(await editor.inputValue()).toBe('Draft response');
          await button('By post').click();
          expect(
            await page
              .getByLabel('Comment order')
              .filter({ has: page.locator('option[value=comments]') })
              .inputValue()
          ).toBe('comments');
          await search.fill('winter');
          await page.getByText('0 comments', { exact: true }).waitFor();
          expect(
            await button('View comments on this post')
              .locator('mark')
              .allTextContents()
          ).toEqual(['Winter']);
        } finally {
          await browser.close();
        }
      },
      30000
    );

    it.runIf(!!process.env.CHROME_PATH)(
      'filters by a namesake and their post from the comment actions',
      async () => {
        const account = Date.now().toString();
        const shop = await browse(
          [
            {
              ...message(801, 'Original order', 1, namesake),
              replies: {
                data: [
                  message(802, 'Dispatched', 2, {
                    id: account,
                    name: 'Shop',
                    username: 'shop',
                  }),
                  message(803, 'Where is it?', 3, namesake),
                ],
              },
            },
            { ...message(804, 'Another order', 1), replies: { data: [] } },
          ],
          {
            account,
            other: [
              {
                ...message(805, 'Second post', 2, namesake),
                replies: { data: [] },
              },
            ],
          }
        );
        const { page, browser } = await openComments(inbox, shop);
        try {
          const button = (name: string) =>
            page.getByRole('button', { name, exact: true });
          const preview = page.getByRole('button', { name: /Where is it/ });
          await preview.click();
          await page
            .getByRole('article')
            .filter({ hasText: 'Original order' })
            .waitFor();
          await page
            .getByRole('article')
            .getByRole('button', { name: /More actions for/ })
            .first()
            .click();
          await button('Filter by commenter').click();
          await page.getByText('2 results', { exact: true }).waitFor();
          await preview.click();
          await button('Filter by post').click();
          await page.getByText('1 result', { exact: true }).waitFor();
          await button('Filter').click();
          const dialog = page.getByRole('dialog');
          await dialog.waitFor();
          expect(
            await dialog
              .getByRole('button', { name: /^(Commenter|Post)$/ })
              .count()
          ).toBe(0);
          await button('Apply').click();
          await page.getByText('1 result', { exact: true }).waitFor();
          await preview.waitFor();
          await button('Remove Flower shop').click();
          await page.getByText('2 results').waitFor();
        } finally {
          await browser.close();
        }
      },
      30000
    );

    it.runIf(!!process.env.CHROME_PATH)(
      'combines filters, rejects a reversed range and lets members remove conditions from empty results',
      async () => {
        const shop = await browse([exchange, ...questions]);
        const { page, browser } = await openComments(inbox, shop);
        try {
          await page.setViewportSize({ width: 390, height: 720 });
          const button = (name: string) =>
            page.getByRole('button', { name, exact: true });
          await page.getByRole('searchbox').fill('purple');
          await button('Filter').click();
          await page.getByLabel('Reply status').selectOption('needs');
          await page.mouse.click(4, 4);
          await page.getByRole('dialog').waitFor({ state: 'hidden' });
          await button('Filter').click();
          expect(await page.getByLabel('Reply status').inputValue()).toBe('');
          await page.getByLabel('Reply status').selectOption('needs');
          await page.getByLabel('Start date').fill('2026-01-04');
          await page.getByLabel('End date').fill('2026-01-01');
          await button('Apply').click();
          await page
            .getByText('The end date must be on or after the start date.')
            .waitFor();
          expect(await page.getByRole('dialog').isVisible()).toBe(true);
          await page.getByLabel('Start date').fill('2025-12-31');
          await page.getByLabel('Reply origin').selectOption('manual');
          await button('Apply').click();
          await page.getByText('0 results').waitFor();
          await page.getByText('No discussions match this filter.').waitFor();
          await button('Remove Manual').click();
          await page.getByText('1 result', { exact: true }).waitFor();
          await button('By post').click();
          await page.getByText('25 comments', { exact: true }).waitFor();
          await page
            .getByRole('combobox', { name: 'Handling status' })
            .selectOption('handled');
          await page.getByText('0 results').waitFor();
          await button('Clear filters').click();
          await page.getByText('3 results').waitFor();
          expect(await page.getByRole('searchbox').inputValue()).toBe('');
          await button('List').click();
          await page.getByLabel('Comment order').selectOption('earliest');
          await page.getByRole('button', { name: /First question/ }).click();
          await page
            .getByRole('article')
            .getByRole('button', { name: /More actions for/ })
            .first()
            .click();
          await button('Filter by commenter').click();
          await page.getByText('1 result', { exact: true }).waitFor();
          await page.getByRole('searchbox').fill('purple');
          await page.getByText('0 results').waitFor();
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
          ).toBeLessThanOrEqual(390);
        } finally {
          await browser.close();
        }
      },
      40000
    );

    it.runIf(!!process.env.CHROME_PATH)(
      'previews the cover and opens the discussion from the post title in an Arabic search',
      async () => {
        const shop = await browse([
          {
            ...message(701, 'Question', 1, namesake),
            replies: {
              data: [
                {
                  ...message(702, '', 2),
                  attachments: [
                    { type: 'image', url: 'https://cdn.example/reply.jpg' },
                  ],
                },
              ],
            },
          },
        ]);
        const { page, browser } = await openComments(inbox, shop, 'ar');
        try {
          await page.evaluate(() => (document.documentElement.dir = 'rtl'));
          await page.setViewportSize({ width: 390, height: 720 });
          await page.getByRole('searchbox').fill('@alpine');
          await page.getByText('صورة', { exact: true }).waitFor();
          expect(await page.locator('mark').allTextContents()).toEqual([
            '@alpine',
          ]);
          const button = (name: string) =>
            page.getByRole('button', { name, exact: true });
          await button('معاينة الوسائط').click();
          await page.getByRole('dialog').waitFor();
          await page.keyboard.press('Escape');
          await page.getByRole('dialog').waitFor({ state: 'hidden' });
          await page.getByText('Flower shop', { exact: true }).click();
          await page
            .getByRole('article')
            .getByText('Question', { exact: true })
            .waitFor();
          expect(await page.getByRole('dialog').count()).toBe(0);
        } finally {
          await browser.close();
        }
      },
      30000
    );

    it.runIf(!!process.env.CHROME_PATH)(
      'offers only visitor restoration on a hidden Instagram reply in the on-demand inbox',
      async () => {
        const account = Date.now().toString();
        const shop = await browse(
          [
            {
              ...message(814, 'My answer', 1, { ...visitor, id: account }),
              replies: {
                data: [
                  { ...message(815, 'Another question', 2), hidden: true },
                ],
              },
            },
          ],
          { native: true, account }
        );
        const { browser, page } = await openComments(inbox, shop);
        try {
          await page.getByText('Filter', { exact: true }).click();
          await page
            .getByLabel('Visibility', { exact: true })
            .selectOption('hidden');
          await page
            .getByRole('dialog')
            .getByRole('button', { name: 'Apply', exact: true })
            .click();
          await page.getByRole('button', { name: /Another question/ }).click();
          expect(
            await page.getByRole('button', { name: 'Manage rules' }).count()
          ).toBe(0);
          await page
            .getByRole('button', { name: 'Restore', exact: true })
            .waitFor();
          expect(
            await page
              .getByRole('button', { name: 'Hide', exact: true })
              .count()
          ).toBe(0);
          expect(
            await page
              .getByRole('button', { name: 'Delete', exact: true })
              .count()
          ).toBe(2);
        } finally {
          await browser.close();
        }
      },
      30000
    );

    it('shows only matching native posts for hidden recovery, including visible root context', async () => {
      const shop = await browse(
        [
          {
            ...message(841, 'Topic', 1),
            replies: {
              data: [{ ...message(842, 'Hidden child', 2), hidden: true }],
            },
          },
        ],
        { native: true }
      );
      const result = await shop.read('posts?visibility=hidden');
      expect(result.rows).toMatchObject([
        {
          id: '10',
          match: { id: '842', hidden: true },
          totalCommentCount: 2,
          visibleCommentCount: 1,
        },
      ]);
      const detail = await shop.read(
        'discussions?visibility=hidden&post=' + result.rows[0].reference
      );
      expect(detail.rows).toMatchObject([
        { id: '841', replies: [{ id: '842' }] },
      ]);
      expect(
        (await shop.read('posts?visibility=all')).rows.map(
          (post: { id: string }) => post.id
        )
      ).toEqual(['10', '11', '12']);
    });

    it('keeps Select all in the same visibility scope as the queue', async () => {
      const shop = await browse([
        { ...message(851, 'Visible', 1), replies: { data: [] } },
        { ...message(852, 'Hidden', 2), hidden: true, replies: { data: [] } },
        {
          ...message(853, 'Also visible', 3),
          replies: {
            data: [{ ...message(854, 'Hidden reply', 4), hidden: true }],
          },
        },
      ]);
      const { generation } = await shop.read('discussions');
      const handle = async (query: object) =>
        (
          await shop.http(shop.path + 'handling', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              generation,
              handled: true,
              allMatching: true,
              excludedIds: [],
              view: 'list',
              query,
            }),
          })
        ).json();
      expect(await handle({})).toEqual({ changed: 2, skipped: 0 });
      expect(
        (await shop.read('discussions?visibility=hidden&handling=unhandled'))
          .rows
      ).toMatchObject([{ id: '852' }]);
      expect(await handle({ visibility: 'hidden' })).toEqual({
        changed: 1,
        skipped: 0,
      });
      expect(
        (await shop.read('discussions?visibility=all&handling=handled')).total
      ).toBe(3);
    });

    it('does not offer archive queries or totals on native reads and only uses complete public evidence for status', async () => {
      const account = Date.now().toString();
      const shop = await browse(
        [
          {
            ...message(811, 'Still waiting?', 1),
            replies: {
              data: [
                message(812, 'Yes', 2, {
                  id: account,
                  username: 'shop',
                  name: 'Store',
                }),
              ],
            },
          },
          {
            ...message(813, 'Uncertain', 3),
            replies: {
              data: [],
              paging: { next: 'more', cursors: { after: 'more' } },
            },
          },
        ],
        { account, native: true }
      );
      const page = await shop.read('discussions');
      expect(page).not.toHaveProperty('total');
      expect(page.rows).toMatchObject([
        { id: '811', replyStatus: 'answered', lastActivityAt: at(2) },
        { id: '813', replyStatus: 'unknown' },
      ]);
      for (const path of [
        'posts?q=foo',
        'posts?sort=comments',
        'discussions?commenter=661',
        'discussions?reply=needs',
        'discussions?sort=earliest',
      ]) {
        expect((await shop.http(shop.path + path)).status).toBe(400);
      }
    });
  }
);
