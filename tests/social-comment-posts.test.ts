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

const publication = {
  id: '100',
  caption: 'Winter studio',
  timestamp: '2026-01-01T15:00:00Z',
  media_type: 'CAROUSEL_ALBUM',
  is_comment_enabled: false,
  comments_count: 1902,
  permalink: 'https://www.instagram.com/p/Studio_1/',
  children: {
    data: [
      { media_type: 'IMAGE', media_url: 'https://cdn.example/ice.jpg' },
      {
        media_type: 'VIDEO',
        media_url: 'https://cdn.example/snow.mp4',
        thumbnail_url: 'https://cdn.example/cover.jpg',
      },
    ],
  },
};
const empty = {
  id: '200',
  media_type: 'IMAGE',
  media_url: 'https://cdn.example/expired.jpg',
  caption: 'Summer studio',
  timestamp: '2025-01-01T15:00:00Z',
  permalink: 'https://instagram.com.attacker.example/p/bad/',
};

describe.runIf(!!dmDatabase)('Browse comments by post', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-posts');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  async function browse(
    archive: boolean,
    roots: object[],
    more: object[] = [],
    ownedEmpty = false
  ) {
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
    const id = Date.now().toString();
    const shop = await instagram(inbox, id);
    const requests = graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: id };
      if (pathname.endsWith('/subscribed_apps') && !archive)
        return subscriptionDenied();
      if (pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
      if (pathname.endsWith('/media'))
        return {
          data: [
            publication,
            ownedEmpty
              ? { ...empty, owner: { id }, is_comment_enabled: true }
              : empty,
            ...more,
          ],
        };
      if (pathname.endsWith('/100/comments')) return { data: roots };
      if (pathname.endsWith('/comments')) return { data: [] };
    });
    async function read(path: string) {
      const result = await shop.http(shop.path + path);
      expect(result.status).toBe(200);
      return result.json();
    }
    if (archive) {
      await read('capabilities');
      const worker = inbox.app.get(SocialCommentImportActivity);
      const job = (await commentJobs(worker)).find(
        (row) => row.integrationId === shop.id
      )!;
      for (let i = 0; i < 50; i++)
        if (!(await worker.importSocialComments(job))) break;
    }
    return { ...shop, read, requests, account: id };
  }

  it('keeps native gallery order, approved originals and whole-post visible counts independent of analytics', async () => {
    const shop = await browse(true, [
      {
        id: '111',
        text: 'Question',
        replies: {
          data: [
            { id: '112', text: 'Answer' },
            { id: '113', hidden: true },
          ],
        },
      },
      { id: '114', hidden: true, replies: { data: [] } },
    ]);
    const { rows } = await shop.read('posts');
    expect(rows).toMatchObject([
      {
        id: '100',
        caption: 'Winter studio',
        source: 'native',
        totalCommentCount: 4,
        visibleCommentCount: 2,
        commentingEnabled: false,
        permalink: publication.permalink,
        media: [
          { type: 'image', url: 'https://cdn.example/ice.jpg' },
          {
            type: 'video',
            url: 'https://cdn.example/snow.mp4',
            thumbnail: 'https://cdn.example/cover.jpg',
          },
        ],
      },
      { id: '200', source: 'native', visibleCommentCount: 0 },
    ]);
    expect(rows[1]).not.toHaveProperty('permalink');
    const fields = shop.requests
      .find((url) => url.pathname.endsWith('/media'))!
      .searchParams.get('fields');
    expect(fields).toContain('children');
    expect(fields).toContain('permalink');
  });

  it('pages a saved post, roots and visible replies independently without provider reads', async () => {
    const replies = Array.from({ length: 13 }, (_, i) => ({
      id: String(210 + i),
      text: 'Reply ' + i,
      hidden: i === 0,
      timestamp: new Date(1767225600000 + i * 1000).toISOString(),
    })).reverse();
    const shop = await browse(
      true,
      [
        { id: '950', text: 'Root with replies', replies: { data: replies } },
        ...Array.from({ length: 20 }, (_, i) => ({
          id: String(500 + i),
          text: 'Question ' + i,
          replies: { data: [] },
        })),
      ],
      Array.from({ length: 19 }, (_, i) => ({
        id: String(800 + i),
        timestamp: '2024-01-01T00:00:00Z',
      }))
    );
    const { generation } = await shop.read('discussions');
    const start = shop.requests.length;
    const posts = await shop.read('posts?generation=' + generation);
    expect(posts.rows).toHaveLength(20);
    const detail = 'discussions?generation=' + generation + '&post=100';
    const roots = await shop.read(detail);
    expect(roots.rows).toHaveLength(20);
    expect(roots.rows[0]).toMatchObject({
      id: '950',
      visibleReplyCount: 12,
      replies: [{ id: '211' }],
      post: { totalCommentCount: 34, visibleCommentCount: 33 },
    });
    expect(
      (await shop.read(detail + '&cursor=' + roots.cursor)).rows
    ).toMatchObject([{ id: '500' }]);
    const repliesPath = 'replies?generation=' + generation + '&cursor=';
    const next = await shop.read(repliesPath + roots.rows[0].replyCursor);
    expect(next.rows.map((x: { id: string }) => x.id)).toEqual([
      '212',
      '213',
      '214',
      '215',
      '216',
      '217',
      '218',
      '219',
      '220',
      '221',
    ]);
    expect((await shop.read(repliesPath + next.cursor)).rows).toMatchObject([
      { id: '222' },
    ]);
    expect(
      (
        await shop.read(
          'posts?generation=' + generation + '&cursor=' + posts.cursor
        )
      ).rows
    ).toHaveLength(1);
    expect(
      (await shop.http(shop.path + detail + '&cursor=' + posts.cursor)).status
    ).toBe(400);
    expect(
      (await shop.read('discussions?generation=' + generation + '&post=200'))
        .rows
    ).toEqual([]);
    expect(
      (await shop.read('posts?generation=' + generation + '&handling=handled'))
        .rows
    ).toEqual([]);
    expect(shop.requests.slice(start)).toEqual([]);
  });

  it('authorizes one native post, retaining embedded replies without a provider call per root', async () => {
    const shop = await browse(false, [
      {
        id: '710',
        text: 'Latest',
        replies: {
          data: [
            { id: '712', text: 'Later', timestamp: '2025-01-03' },
            { id: '711', text: 'Earlier', timestamp: '2025-01-02' },
          ],
        },
      },
      {
        id: '720',
        text: 'Uncertain',
        replies: {
          data: [{ id: '721', text: 'One' }],
          paging: { next: 'private', cursors: { after: 'r2' } },
        },
      },
      { id: '730', text: 'No replies', replies: { data: [] } },
    ]);
    const posts = await shop.read('posts');
    const post = posts.rows[0];
    expect(post.reference).toEqual(expect.any(String));
    expect(post.media[0].url).toBe('https://cdn.example/ice.jpg');
    expect(post).not.toHaveProperty('visibleCommentCount');
    const roots = await shop.read('discussions?post=' + post.reference);
    expect(roots.rows).toMatchObject([
      {
        id: '710',
        visibleReplyCount: 2,
        replies: [{ id: '711' }, { id: '712' }],
      },
      { id: '720', replyCursor: expect.any(String) },
      { id: '730', visibleReplyCount: 0 },
    ]);
    expect(roots.rows[1]).not.toHaveProperty('visibleReplyCount');
    expect(
      shop.requests.filter((u) => u.pathname.endsWith('/comments'))
    ).toHaveLength(1);
    expect(shop.requests.some((u) => u.pathname.endsWith('/replies'))).toBe(
      false
    );
    expect((await shop.http(shop.path + 'discussions?post=100')).status).toBe(
      400
    );
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'preserves a first-comment draft through closing and reopening and displays one published comment',
    async () => {
      const shop = await browse(true, [], [], true);
      const media = {
        ...empty,
        owner: { id: shop.account },
        is_comment_enabled: true,
      };
      const sent: string[] = [];
      vi.stubGlobal(
        'fetch',
        async (input: string | URL, init?: RequestInit) => {
          const url = new URL(input);
          if (url.origin !== 'https://graph.instagram.com')
            throw Error('Unexpected service');
          const path = url.pathname.split('/').slice(2).join('/');
          if (path === 'me') return Response.json({ user_id: shop.account });
          if (path === 'me/subscribed_apps')
            return Response.json({
              data: [{ id: '808', subscribed_fields: ['comments'] }],
            });
          if (init?.method === 'POST') {
            const body = new URLSearchParams(String(init.body));
            if (path === '200') {
              media.is_comment_enabled = body.get('comment_enabled') === 'true';
              return Response.json({ success: true });
            }
            if (path === '200/comments') {
              sent.push(body.get('message')!);
              return Response.json({ id: '7777' });
            }
          }
          if (path === '200') return Response.json(media);
          throw Error('Unexpected request ' + path);
        }
      );
      const { browser, page } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('By post').click();
        await button('View comments on this post').last().click();
        const editor = page.getByRole('textbox', { name: 'New comment' });
        await editor.fill('Open for summer');
        const toggle = page.getByRole('switch', { name: 'Allow comments' });
        page.once('dialog', (d) => d.dismiss());
        await toggle.click();
        expect(await toggle.isChecked()).toBe(true);
        page.once('dialog', (d) => d.accept());
        await toggle.click();
        await page.waitForSelector('[role=switch][aria-checked=false]');
        expect(await button('Send').isDisabled()).toBe(true);
        expect(await editor.inputValue()).toBe('Open for summer');
        await toggle.click();
        await page.waitForSelector('[role=switch][aria-checked=true]');
        await editor.press('Control+Enter');
        await page
          .getByRole('article')
          .getByText('Open for summer', { exact: true })
          .waitFor();
        expect(await editor.inputValue()).toBe('');
        expect(sent).toEqual(['Open for summer']);
      } finally {
        await browser.close();
      }
    },
    30000
  );
  it.runIf(!!process.env.CHROME_PATH)(
    'shows one then eleven then twelve replies and retries just the failed continuation without losing keyboard focus',
    async () => {
      const shop = await browse(true, [
        {
          id: '950',
          text: 'Winter root',
          replies: {
            data: Array.from({ length: 12 }, (_, i) => ({
              id: String(400 + i),
              text: 'Winter reply ' + i,
            })),
          },
        },
      ]);
      const { browser, page } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('By post').click();
        await page.getByText('13 comments', { exact: true }).waitFor();
        await page.getByText('0 comments', { exact: true }).waitFor();
        expect(
          await button('View comments on this post')
            .first()
            .getAttribute('aria-pressed')
        ).toBe('true');
        const replies = page.getByText(/^Winter reply/);
        const first = button('Show 11 more replies');
        await first.waitFor();
        expect(await replies.allTextContents()).toEqual(['Winter reply 0']);
        await first.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => replies.count()).toBe(11);
        const show = page.getByRole('button', { name: /Show more/ });
        expect(await show.evaluate((e) => document.activeElement === e)).toBe(
          true
        );
        await page.route(
          '**/replies?*',
          (route) => route.fulfill({ status: 502 }),
          { times: 1 }
        );
        await page.keyboard.press('Enter');
        await button('Retry').waitFor();
        expect(await replies.count()).toBe(11);
        await button('Retry').click();
        await expect.poll(() => replies.count()).toBe(12);
        await button('Collapse').click();
        expect(await replies.allTextContents()).toEqual(['Winter reply 0']);
        await page.setViewportSize({ width: 390, height: 720 });
        await button('Back').click();
        const empty = button('View comments on this post').nth(1);
        await empty.click();
        await page.getByText('No comments yet.').waitFor();
        await button('Back').click();
        expect(await empty.evaluate((e) => document.activeElement === e)).toBe(
          true
        );
        await page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('handled');
        await page.getByText('No discussions match this filter.').waitFor();
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'links both detail titles to the original and pauses gallery video on navigation and close',
    async () => {
      const shop = await browse(false, [
        {
          id: '710',
          text: 'Still open?',
          replies: {
            data: [{ id: '711', text: 'Today' }],
            paging: { next: 'private', cursors: { after: 'r2' } },
          },
        },
      ]);
      const { browser, page } = await openComments(inbox, shop);
      try {
        const video = await page.evaluate(async () => {
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d')!;
          const recorder = new MediaRecorder(canvas.captureStream(10), {
            mimeType: 'video/webm',
          });
          const chunks: Blob[] = [];
          recorder.ondataavailable = (e) => chunks.push(e.data);
          const result = new Promise<number[]>((resolve) => {
            recorder.onstop = async () =>
              resolve(
                Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
              );
          });
          recorder.start();
          for (let i = 0; i < 18; i++) {
            context.fillRect(i * 5, 0, 4, 100);
            await new Promise((r) => setTimeout(r, 100));
          }
          recorder.stop();
          return result;
        });
        await page.route('https://cdn.example/*', (route) =>
          route.request().url().endsWith('/expired.jpg')
            ? route.abort()
            : route.request().url().endsWith('.mp4')
            ? route.fulfill({
                contentType: 'video/webm',
                body: Buffer.from(video),
              })
            : route.fulfill({
                contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="240" height="180" fill="red"/></svg>',
              })
        );
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const gallery = button('Preview media');
        const dialog = page.getByRole('dialog');
        await page.getByRole('button', { name: /Still open/ }).click();
        const title = page.getByRole('link', { name: 'Winter studio' });
        expect(await title.getAttribute('href')).toBe(publication.permalink);
        expect(await title.getAttribute('target')).toBe('_blank');
        await page
          .getByRole('article')
          .getByText('Published on the platform')
          .waitFor();
        await page
          .getByRole('article')
          .getByText('Comments closed', { exact: true })
          .waitFor();
        const link = page.getByRole('link', { name: 'View original' });
        expect(await link.getAttribute('href')).toBe(publication.permalink);
        expect(await link.getAttribute('target')).toBe('_blank');
        await gallery.click();
        const photo = dialog.getByRole('img', { name: 'Image' });
        await photo.evaluate((image) => (image as HTMLImageElement).decode());
        const before = (await photo.boundingBox())!;
        await page.mouse.dblclick(before.x + 20, before.y + 20);
        await expect
          .poll(async () => (await photo.boundingBox())?.width)
          .toBeGreaterThan(240);
        for (const key of ['ArrowLeft', 'Escape']) {
          await page.keyboard.press('ArrowRight');
          const player = await dialog.locator('video').elementHandle();
          await expect
            .poll(() => player.evaluate((e: HTMLVideoElement) => e.paused))
            .toBe(false);
          await page.keyboard.press(key);
          expect(await player.evaluate((e: HTMLVideoElement) => e.paused)).toBe(
            true
          );
          if (key === 'ArrowLeft')
            await expect
              .poll(async () => (await photo.boundingBox())?.width)
              .toBe(240);
        }
        await dialog.waitFor({ state: 'detached' });
        expect(
          await gallery.evaluate((e) => document.activeElement === e)
        ).toBe(true);
        await button('By post').click();
        await button('View comments on this post').first().click();
        await button('Show remaining replies').waitFor();
        expect(await title.getAttribute('href')).toBe(publication.permalink);
        expect(await title.getAttribute('target')).toBe('_blank');
        expect(await page.getByRole('combobox').count()).toBe(0);
        await page
          .getByRole('group', { name: 'Summer studio' })
          .getByRole('button', { name: 'Preview media' })
          .click();
        await dialog.getByText('Preview unavailable.').waitFor();
        await button('Close').click();
        await dialog.waitFor({ state: 'detached' });
        expect(await page.getByText('Still open?').isVisible()).toBe(true);
        expect(await link.last().getAttribute('href')).toBe(
          publication.permalink
        );
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'translates gallery names, quantities and fallback text in the narrow view',
    async () => {
      const shop = await browse(true, [
        { id: '920', text: '雪', replies: { data: [] } },
      ]);
      const { browser, page } = await openComments(inbox, shop, 'zh');
      try {
        await page.setViewportSize({ width: 390, height: 720 });
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('按帖').click();
        await page.getByText('1 条评论', { exact: true }).waitFor();
        await page.getByText('0 条评论', { exact: true }).waitFor();
        await page.getByText('1 个视频').waitFor();
        await button('查看同帖评论').filter({ hasText: '1 个视频' }).click();
        await button('预览媒体').click();
        const dialog = page.getByRole('dialog', { name: '预览媒体' });
        await dialog.getByText('无法预览。').waitFor();
        await dialog.getByRole('button', { name: '下一步' }).click();
        await dialog.getByRole('button', { name: '关闭' }).click();
        await dialog.waitFor({ state: 'detached' });
        expect(
          await page
            .getByRole('link', { name: '查看原帖' })
            .getAttribute('href')
        ).toBe(publication.permalink);
      } finally {
        await browser.close();
      }
    },
    40000
  );
  it.runIf(!!process.env.CHROME_PATH)(
    'jumps directly from the last reply into its post and focuses the target beyond the first batch',
    async () => {
      const shop = await browse(true, [
        {
          id: '950',
          text: 'Help needed',
          replies: {
            data: Array.from({ length: 12 }, (_, i) => ({
              id: String(400 + i),
              text: 'Answer ' + i,
            })),
          },
        },
      ]);
      const { browser, page } = await openComments(inbox, shop);
      try {
        await page.getByRole('button', { name: /Help needed/ }).click();
        const thread = page.getByRole('article');
        await thread.getByText('Answer 11').hover();
        await thread
          .getByRole('button', { name: 'View comments on this post' })
          .last()
          .click();
        const area = page.getByRole('region', { name: 'Comments' });
        const selected = area.getByText('Answer 11');
        await selected.waitFor();
        expect(
          await selected.evaluate(
            (e) =>
              document.activeElement?.contains(e) &&
              document.activeElement !== document.body &&
              e.getBoundingClientRect().bottom <= innerHeight
          )
        ).toBe(true);
        await area.getByRole('button', { name: 'Collapse' }).click();
        expect(await area.getByText(/^Answer/).allTextContents()).toEqual([
          'Answer 0',
        ]);
      } finally {
        await browser.close();
      }
    },
    30000
  );
  it.runIf(!!process.env.CHROME_PATH)(
    'keeps both panel positions and reply expansion while the directory prefetches and the post retries only the failed page',
    async () => {
      const shop = await browse(
        true,
        [
          {
            id: '950',
            text: 'Pinned topic',
            replies: {
              data: [
                { id: '851', text: 'First reply' },
                { id: '852', text: 'Second reply' },
              ],
            },
          },
          ...Array.from({ length: 20 }, (_, i) => ({
            id: String(500 + i),
            text: 'Topic ' + i,
            replies: { data: [] },
          })),
        ],
        Array.from({ length: 19 }, (_, i) => ({
          id: String(800 + i),
          caption: 'Other post ' + i,
          timestamp: '2024-01-01T00:00:00Z',
        }))
      );
      const { browser, page } = await openComments(inbox, shop);
      try {
        const paths: URL[] = [];
        page.on('request', (req) => {
          if (req.url().includes('/discussions?post='))
            paths.push(new URL(req.url()));
        });
        await page.route(
          '**/discussions?post=*&cursor=*',
          (route) => route.fulfill({ status: 502 }),
          { times: 1 }
        );
        await page.getByRole('button', { name: 'By post' }).click();
        const actions = page.getByRole('button', {
          name: 'View comments on this post',
        });
        await actions.first().click();
        const detail = page.getByRole('region', { name: 'Comments' });
        await detail.getByRole('button', { name: 'Show 1 more reply' }).click();
        const second = detail.getByText('Second reply');
        await second.waitFor();
        const detailPosition = await second.boundingBox();
        const listItem = actions.filter({
          has: page.getByText('Other post 2', { exact: true }),
        });
        await listItem.focus();
        await expect.poll(() => actions.count()).toBe(21);
        expect(
          await listItem.evaluate((e) => e === document.activeElement)
        ).toBe(true);
        expect(await second.boundingBox()).toEqual(detailPosition);
        const listPosition = await listItem.boundingBox();
        const last = detail.getByText('Topic 1', { exact: true });
        await last.scrollIntoViewIfNeeded();
        const retry = detail.getByRole('button', { name: 'Retry' });
        await retry.waitFor();
        await retry.scrollIntoViewIfNeeded();
        const before = await last.boundingBox();
        await retry.click();
        await detail.getByText('Topic 0', { exact: true }).waitFor();
        expect(await last.boundingBox()).toEqual(before);
        expect(await listItem.boundingBox()).toEqual(listPosition);
        expect(await second.count()).toBe(1);
        expect(
          paths.filter((url) => !url.searchParams.has('cursor'))
        ).toHaveLength(1);
        expect(
          paths.filter((url) => url.searchParams.has('cursor'))
        ).toHaveLength(2);
      } finally {
        await browser.close();
      }
    },
    40000
  );
  it.runIf(!!process.env.CHROME_PATH)(
    'distinguishes a post with hidden discussions from a post awaiting its first comment',
    async () => {
      const shop = await browse(true, [
        { id: '921', text: 'Hidden only', hidden: true, replies: { data: [] } },
      ]);
      const { browser, page } = await openComments(inbox, shop);
      try {
        await page.getByRole('button', { name: 'By post' }).click();
        const actions = page.getByRole('button', {
          name: 'View comments on this post',
        });
        const detail = page.getByRole('region', { name: 'Comments' });
        await actions.first().click();
        await detail.getByText('No discussions match this filter.').waitFor();
        await actions.nth(1).click();
        await detail.getByText('No comments yet.').waitFor();
      } finally {
        await browser.close();
      }
    },
    30000
  );

  async function saveQuickReply(
    shop: Awaited<ReturnType<typeof browse>>,
    title: string,
    body: string
  ) {
    const response = await shop.http(shop.path + 'templates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title, body }),
    });
    expect(response.status).toBe(201);
    return response.json();
  }

  async function quickReplyInbox(backup = false, language = 'en') {
    const shop = await browse(false, []);
    if (backup) {
      const id = await shop.channel(shop.account + '1', 'instagram-standalone');
      await inbox.db.integration.update({
        where: { id },
        data: { name: 'Backup', scopes: '[]' },
      });
    }
    const requests = graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: shop.account };
      if (pathname.endsWith('/media'))
        return {
          data: [
            { ...empty, owner: { id: shop.account }, is_comment_enabled: true },
          ],
        };
      if (pathname.endsWith('/200/comments'))
        return {
          data: [
            {
              id: '201',
              text: 'Address?',
              from: { id: '921', username: 'Skye' },
              replies: { data: [] },
            },
            { id: '202', text: 'When?', replies: { data: [] } },
          ],
        };
    });
    const { browser, page } = await openComments(inbox, shop, language);
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog', { name: 'Quick replies' });
    const draft = page.getByRole('textbox', { name: 'Public reply' });
    return { shop, browser, page, button, dialog, draft, requests };
  }

  it.runIf(!!process.env.CHROME_PATH)(
    'creates a shared quick reply from an editable draft with a required title and body',
    async () => {
      const { shop, browser, page, button, dialog, draft } =
        await quickReplyInbox();
      try {
        await page.setViewportSize({ width: 390, height: 700 });
        await page.getByRole('button', { name: /Address\?/ }).click();
        await draft.fill('Main Street');
        await button('Quick replies').click();
        await dialog.getByText('Shop', { exact: true }).waitFor();
        await dialog
          .getByText('No quick replies for this channel yet.')
          .waitFor();
        await button('Create from draft').click();
        const title = dialog.getByRole('textbox', { name: 'Title' });
        const body = dialog.getByRole('textbox', { name: 'Reply text' });
        expect(await body.inputValue()).toBe('Main Street');
        expect(await button('Save').isDisabled()).toBe(true);
        await title.fill('Location');
        await body.fill('   ');
        expect(await button('Save').isDisabled()).toBe(true);
        await body.fill('Main Street 1');
        await button('Save').click();
        await dialog.getByText('Location', { exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        expect(await draft.inputValue()).toBe('Main Street');
        expect(await shop.read('templates')).toMatchObject([
          { title: 'Location', body: 'Main Street 1' },
        ]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'finds quick replies by title or text and lets members cancel edits and confirm deletion',
    async () => {
      const { shop, browser, page, button, dialog, draft } =
        await quickReplyInbox();
      try {
        await saveQuickReply(shop, 'Hours', 'Before noon');
        await saveQuickReply(shop, 'Location', 'Ice House');
        await page.getByRole('button', { name: /Address\?/ }).click();
        await draft.fill('Personal draft');
        await button('Quick replies').click();
        const search = dialog.getByRole('searchbox', {
          name: 'Search quick replies',
        });
        await search.fill('noon  ');
        await dialog.getByText('Hours').waitFor();
        expect(await dialog.getByText('Location').count()).toBe(0);
        await search.fill('Evening');
        await dialog.getByText('No matching quick replies.').waitFor();
        await search.fill('locaTION');
        await button('Edit').click();
        const body = dialog.getByRole('textbox', { name: 'Reply text' });
        await body.fill('Discard');
        await button('Cancel').click();
        await dialog.getByText('Ice House').waitFor();
        await button('Edit').click();
        await body.fill('Rink');
        await button('Save').click();
        await dialog.getByText('Rink').waitFor();
        const remove = dialog
          .getByRole('listitem')
          .filter({ hasText: 'Rink' })
          .getByRole('button', { name: 'Delete' });
        page.once('dialog', (d) => d.dismiss());
        await remove.click();
        expect(await remove.isVisible()).toBe(true);
        page.once('dialog', (d) => d.accept());
        await remove.click();
        await remove.waitFor({ state: 'detached' });
        await button('Close').click();
        await dialog.waitFor({ state: 'detached' });
        expect(await draft.inputValue()).toBe('Personal draft');
        expect(await shop.read('templates')).toMatchObject([
          { title: 'Hours' },
        ]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'inserts personalized quick replies at the caret, replaces selections and returns focus without sending',
    async () => {
      const { browser, page, button, dialog, draft, requests } =
        await quickReplyInbox();
      try {
        await page.getByRole('button', { name: /Address\?/ }).click();
        await button('Quick replies').click();
        await button('New quick reply').click();
        await dialog.getByRole('textbox', { name: 'Title' }).fill('Welcome');
        const body = dialog.getByRole('textbox', { name: 'Reply text' });
        await body.fill('Hi , welcome {Nickname}!');
        await body.evaluate((e: HTMLTextAreaElement) =>
          e.setSelectionRange(3, 3)
        );
        await button('{Nickname}').click();
        expect(await body.inputValue()).toBe(
          'Hi {Nickname}, welcome {Nickname}!'
        );
        await button('Save').click();
        await button('Insert').click();
        await dialog.waitFor({ state: 'detached' });
        expect(await draft.inputValue()).toBe('Hi Skye, welcome Skye!');
        await draft.fill('🧊 [old].');
        await draft.evaluate((e: HTMLTextAreaElement) =>
          e.setSelectionRange(4, 7)
        );
        await button('Quick replies').click();
        await button('Insert').click();
        await dialog.waitFor({ state: 'detached' });
        expect(await draft.evaluate((e) => e === document.activeElement)).toBe(
          true
        );
        await page.keyboard.type(' More');
        expect(await draft.inputValue()).toBe(
          '🧊 [Hi Skye, welcome Skye! More].'
        );
        await page.getByRole('button', { name: /When\?/ }).click();
        await draft.fill('[]');
        await draft.press('ArrowLeft');
        await button('Quick replies').click();
        await button('Insert').click();
        await dialog.waitFor({ state: 'detached' });
        expect(await draft.inputValue()).toBe('[Hi there, welcome there!]');
        expect(requests.some((url) => url.pathname.endsWith('/replies'))).toBe(
          false
        );
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'refuses an overlong quick reply after expanding names, while allowing a replacement at the exact character limit',
    async () => {
      const { shop, browser, page, button, dialog, draft } =
        await quickReplyInbox();
      try {
        await saveQuickReply(shop, 'Welcome', '{Nickname}');
        await page.getByRole('button', { name: /Address\?/ }).click();
        const text = '🧊'.repeat(2196) + 'tail';
        await draft.fill(text);
        await draft.evaluate((e: HTMLTextAreaElement) =>
          e.setSelectionRange(e.value.length - 3, e.value.length)
        );
        await button('Quick replies').click();
        await button('Insert').click();
        await dialog
          .getByText('This quick reply would exceed the character limit.')
          .waitFor();
        await button('Close').click();
        await dialog.waitFor({ state: 'detached' });
        expect(await draft.inputValue()).toBe(text);
        await draft.evaluate((e: HTMLTextAreaElement) =>
          e.setSelectionRange(e.value.length - 4, e.value.length)
        );
        await button('Quick replies').click();
        await button('Insert').click();
        await dialog.waitFor({ state: 'detached' });
        expect(await draft.inputValue()).toBe('🧊'.repeat(2196) + 'Skye');
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'withdraws quick replies if access is revoked in the picker and preserves the original draft',
    async () => {
      const { shop, browser, page, button, dialog, draft } =
        await quickReplyInbox(true);
      try {
        const disable = (disabled: boolean) =>
          inbox.db.integration.update({
            where: { id: shop.id },
            data: { disabled },
          });
        await saveQuickReply(shop, 'Welcome', 'Sensitive reply');
        await button('Shop (Instagram)').click();
        const thread = page.getByRole('button', { name: /Address\?/ });
        await thread.click();
        await draft.fill('Personal');
        await button('Quick replies').click();
        await dialog.getByText('Sensitive reply').waitFor();
        await disable(true);
        await button('Insert').click();
        await page
          .getByText(
            'Ask a workspace administrator for access to this channel.'
          )
          .waitFor();
        expect(await dialog.count()).toBe(0);
        await disable(false);
        await button('Backup (Instagram)').click();
        await page
          .getByText('Allow access to read comments on this channel.')
          .waitFor();
        await button('Shop (Instagram)').click();
        await thread.click();
        expect(await draft.inputValue()).toBe('Personal');
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'keeps {Nickname} unchanged when editing in Chinese and localizes the unknown visitor greeting',
    async () => {
      const { shop, browser, page, button } = await quickReplyInbox(
        false,
        'zh'
      );
      try {
        await page.getByRole('button', { name: /When\?/ }).click();
        await button('快捷回复').click();
        await button('新建快捷回复').click();
        await page.getByRole('textbox', { name: '标题' }).fill('问候');
        await button('{Nickname}').click();
        await page.keyboard.type('!');
        await button('保存').click();
        await button('编辑').click();
        expect(await shop.read('templates')).toMatchObject([
          { title: '问候', body: '{Nickname}!' },
        ]);
        expect(
          await page.getByRole('textbox', { name: '回复内容' }).inputValue()
        ).toBe('{Nickname}!');
        await button('取消').click();
        await button('插入').click();
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        expect(
          await page.getByRole('textbox', { name: '公开回复' }).inputValue()
        ).toBe('朋友!');
      } finally {
        await browser.close();
      }
    },
    30000
  );
});
