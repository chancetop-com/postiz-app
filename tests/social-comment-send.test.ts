import 'reflect-metadata';
import { openComments } from './social-comment-ui';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { dmDatabase, type InboxHarness } from './direct-message-harness';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
import {
  commentJobs,
  instagram,
  startComments,
  subscriptionDenied,
} from './social-comment-harness';

describe.runIf(!!dmDatabase)('Publishing public Instagram comments', () => {
  let inbox: InboxHarness;
  let next = Date.now();
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('INSTAGRAM_APP_ID', '835');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-send');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  async function open(archive = false) {
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
    const account = String(next++);
    const shop = await instagram(inbox, account);
    const writes: { path: string; body: Record<string, string> }[] = [];
    const media = {
      id: '800',
      owner: { id: account },
      caption: 'Our store',
      is_comment_enabled: true,
    };
    const root = {
      id: '801',
      media: { id: media.id },
      hidden: false,
      from: { id: '555' },
      parent_id: undefined as string | undefined,
    };
    const deliver = (value: object, time?: number) =>
      inbox.deliver(
        {
          object: 'instagram',
          entry: [
            {
              id: account,
              time,
              changes: [
                {
                  field: 'comments',
                  value: {
                    media,
                    text: 'Opening hours?',
                    timestamp: '2026-05-01T10:00:00Z',
                    from: { id: '555' },
                    ...value,
                  },
                },
              ],
            },
          ],
        },
        'instagram-standalone',
        'local-send'
      );
    const provider = {
      subscribed: archive,
      unavailable: false,
      write: (): Response | Promise<Response> => Response.json({ id: '889' }),
      replies: [] as object[],
      evidence: [] as object[],
    };
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);
      if (
        url.origin !== 'https://graph.instagram.com' ||
        new Headers(init?.headers).get('authorization') !==
          'Bearer synthetic-token'
      )
        throw Error('Unexpected host or credential');
      const path = url.pathname.split('/').slice(2).join('/');
      if (path === 'me/subscribed_apps' && !provider.subscribed)
        return subscriptionDenied();
      if (init?.method === 'POST' || init?.method === 'DELETE') {
        if (!init.body && init.method !== 'DELETE')
          throw Error('Expected DELETE');
        writes.push({
          path,
          body: Object.fromEntries(
            new URLSearchParams(String(init.body ?? ''))
          ),
        });
        return provider.write();
      }
      if (path === '801/replies')
        return Response.json({ data: provider.replies });
      if (path === '800/comments')
        return Response.json({ data: provider.evidence });
      if (path === 'me') return Response.json({ user_id: account });
      if (path === 'me/subscribed_apps')
        return Response.json({
          data: [{ id: '835', subscribed_fields: ['comments'] }],
        });
      if (path === root.id) return Response.json(root);
      const detail = provider.evidence.find(
        (value) => 'id' in value && value.id === path
      );
      if (detail) return Response.json(detail);
      if (path === '803')
        return Response.json(
          { error: { code: 100, error_subcode: 33 } },
          { status: 400 }
        );
      if (path === media.id && provider.unavailable)
        return Response.json(
          { error: { code: 100, error_subcode: 33 } },
          { status: 400 }
        );
      if (path === media.id) return Response.json(media);
      if (path === 'me/media') return Response.json({ data: [media] });
      throw Error('Unexpected Graph request ' + path);
    });
    const send = (body: object) =>
      shop.http(shop.path + 'send', {
        method: 'POST',
        headers: { ...shop.headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const moderate = (action: string, key = randomUUID(), rootId = root.id) =>
      shop.http(shop.path + 'moderate', {
        method: 'POST',
        headers: { ...shop.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          postId: media.id,
          rootId,
          targetId: root.id,
          action,
          key,
        }),
      });
    const draft = { postId: media.id, text: 'First!', key: randomUUID() };
    return {
      moderate,
      account,
      shop,
      writes,
      media,
      send,
      draft,
      root,
      deliver,
      provider,
    };
  }

  const advance = 'Send, handle and go to next';

  it.runIf(!!process.env.CHROME_PATH)(
    'sends once and skips completion when the same visitor asks again at the conditional update',
    async () => {
      const { shop, writes, root, deliver } = await open(true);
      const discussions = async () =>
        (await (await shop.http(shop.path + 'discussions')).json()).rows;
      await discussions();
      await deliver({ id: root.id });
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await page.getByRole('button', { name: /Opening hours/ }).click();
        const input = page.getByRole('textbox', { name: 'Public reply' });
        await input.fill('9 to 5');
        await page.route(
          '**/handling',
          async (route) => {
            await deliver({
              id: '899',
              parent_id: root.id,
              text: 'And tomorrow?',
              timestamp: '2026-05-01T10:02:00Z',
            });
            await route.continue();
          },
          { times: 1 }
        );
        await button(advance).click();
        await page.getByText(/A new visitor comment arrived/).waitFor();
        await page.getByRole('article').getByText('And tomorrow?').waitFor();
        expect(await input.inputValue()).toBe('');
        expect(writes).toEqual([
          { path: '801/replies', body: { message: '9 to 5' } },
        ]);
        expect(await discussions()).toMatchObject([
          {
            id: '801',
            handling: { handled: false, lastSeenVisitorCommentId: '899' },
            replies: expect.arrayContaining([
              expect.objectContaining({ id: '889', text: '9 to 5' }),
            ]),
          },
        ]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  async function queue(count: number) {
    const fixture = await open(true);
    const { shop, provider } = fixture;
    provider.evidence = Array.from({ length: count }, (_, index) => ({
      id: String(801 + index),
      text: 'Question ' + (index + 1),
      timestamp: new Date(
        Date.UTC(2026, 3, 30, 0, 0, count - index)
      ).toISOString(),
      from: { id: '555' },
      hidden: false,
      replies: { data: [] },
    }));
    await shop.http(shop.path + 'capabilities');
    const worker = inbox.app.get(SocialCommentImportActivity);
    const job = (await commentJobs(worker)).find(
      (item) => item.integrationId === shop.id
    )!;
    for (let i = 0; i < 12; i++)
      if (!(await worker.importSocialComments(job))) break;
    const read = async (query = '') =>
      await (await shop.http(shop.path + 'discussions' + query)).json();
    const first = await read('?reply=needs');
    expect(first.total).toBe(count);
    const handle = async (...ids: string[]) => {
      const response = await shop.http(shop.path + 'handling', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          generation: first.generation,
          handled: true,
          items: ids.map((discussionId) => ({
            discussionId,
            lastSeenVisitorCommentId: discussionId,
          })),
        }),
      });
      expect(await response.json()).toEqual({
        changed: ids.length,
        skipped: 0,
      });
    };
    return { ...fixture, read, handle };
  }

  it.runIf(!!process.env.CHROME_PATH)(
    'advances across pages in the pre-send order, skipping a teammate’s completion and new arrivals',
    async () => {
      const { shop, writes, handle, read, deliver } = await queue(22);
      await handle(...Array.from({ length: 19 }, (_, i) => String(802 + i)));
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.getByRole('button', { name: /Question 1\b/ }).click();
        await page
          .getByRole('textbox', { name: 'Public reply' })
          .fill('First answer');
        expect(await page.getByText('Question 22').count()).toBe(0);
        await page.route(
          '**/send',
          async (route) => {
            await handle('821');
            await deliver({ id: '823', text: 'New arrival' });
            await route.continue();
          },
          { times: 1 }
        );
        await page.getByRole('button', { name: advance }).click();
        await page
          .getByRole('button', { name: /Question 22/, pressed: true })
          .waitFor();
        expect(
          await page.getByRole('textbox', { name: 'Public reply' }).inputValue()
        ).toBe('');
        expect(
          (await read('?handling=unhandled')).rows.map(
            (row: { id: string }) => row.id
          )
        ).toEqual(['823', '822']);
        expect(writes).toEqual([
          { path: '801/replies', body: { message: 'First answer' } },
        ]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'retains the first template’s visitor across navigation, relaxing only Needs reply on conflict',
    async () => {
      const { shop, deliver, writes, read, provider } = await queue(2);
      await shop.http(shop.path + 'templates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Greeting', body: 'Hello!' }),
      });
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const input = page.getByRole('textbox', { name: 'Public reply' });
        const insert = async () => {
          await button('Quick replies').click();
          await button('Insert').click();
          await page.getByRole('dialog').waitFor({ state: 'detached' });
        };
        await page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('unhandled');
        await button('Filter').click();
        const status = page.getByRole('combobox', { name: /Reply status/ });
        await status.selectOption('needs');
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Apply', exact: true })
          .click();
        await page.getByRole('button', { name: /Question 1/ }).click();
        await insert();
        await page.getByRole('button', { name: /Question 2/ }).click();
        await input.fill('Another draft');
        await deliver({ id: '811', parent_id: '801', text: 'How much?' });
        await page.getByRole('button', { name: /Question 1/ }).click();
        await page.getByText('How much?').waitFor();
        await insert();
        await button(advance).click();
        await page.getByText(/A new visitor comment arrived/).waitFor();
        await button('Back').waitFor();
        await page.getByRole('article').getByText('Hello!Hello!').waitFor();
        expect(await input.inputValue()).toBe('');
        expect(
          await page
            .getByRole('combobox', { name: 'Handling status' })
            .inputValue()
        ).toBe('unhandled');
        expect((await read('?handling=unhandled')).total).toBe(2);
        expect(writes).toHaveLength(1);
        await button('Back').click();
        await button('Filter').click();
        expect(await status.inputValue()).toBe('needs');
        await button('Cancel').click();
        await page.getByRole('button', { name: /Question 2/ }).click();
        expect(await input.inputValue()).toBe('Another draft');
        await button('Filter').click();
        await status.selectOption('');
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Apply', exact: true })
          .click();
        await page.getByRole('button', { name: /Question 1/ }).click();
        await input.fill('Ten dollars');
        provider.write = () => Response.json({ id: '890' });
        await button(advance).click();
        await page
          .getByRole('button', { name: /Question 2/, pressed: true })
          .waitFor();
        expect((await read('?handling=handled')).rows).toMatchObject([
          { id: '801' },
        ]);
        expect(writes).toHaveLength(2);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'advances replies in the post only and announces the end without wrapping to another post',
    async () => {
      const { shop, account, root, deliver, provider, writes } = await queue(2);
      await deliver({
        id: '833',
        text: 'Other post',
        media: { id: '870', caption: 'Elsewhere', owner: { id: account } },
      });
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const region = page.getByRole('region', {
          name: 'Comments',
          exact: true,
        });
        await page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('unhandled');
        await button('By post').click();
        await page
          .getByRole('button', { name: 'View comments on this post' })
          .nth(1)
          .click();
        const input = region.getByRole('textbox', { name: 'Public reply' });
        await region.getByRole('textbox', { name: 'New comment' }).waitFor();
        expect(await button(advance).count()).toBe(0);
        await region
          .getByRole('article')
          .filter({ hasText: 'Question 1' })
          .getByRole('button', { name: 'Reply' })
          .click();
        await input.fill('Answer one');
        await button(advance).click();
        await region
          .getByRole('article')
          .filter({ hasText: 'Question 1' })
          .waitFor({ state: 'detached' });
        await region.getByText('Question 2', { exact: true }).nth(1).waitFor();
        expect(await input.inputValue()).toBe('');
        root.id = '802';
        provider.write = () => Response.json({ id: '890' });
        await input.fill('Answer two');
        await button(advance).click();
        await page
          .getByText('No more unhandled discussions in this queue.')
          .waitFor();
        expect(
          await page
            .getByRole('button', {
              name: 'View comments on this post',
              pressed: true,
            })
            .count()
        ).toBe(0);
        expect(writes.map((write) => write.path)).toEqual([
          '801/replies',
          '802/replies',
        ]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'uses List arrows for work needing replies and respects the editor, composition, dialogs, selection and tabs',
    async () => {
      const { shop, handle } = await queue(21);
      await handle(...Array.from({ length: 19 }, (_, i) => String(802 + i)));
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const selected = (n: number) =>
          page.getByRole('button', {
            name: new RegExp('Question ' + n + '\\b'),
            pressed: true,
          });
        await page.getByRole('button', { name: /Question 1\b/ }).click();
        await page.keyboard.press('ArrowDown');
        await selected(21).waitFor();
        await page.keyboard.press('ArrowUp');
        await selected(1).waitFor();
        const input = page.getByRole('textbox', { name: 'Public reply' });
        await input.fill('Still writing');
        await input.press('ArrowDown');
        expect(await input.inputValue()).toBe('Still writing');
        await selected(1).dispatchEvent('keydown', {
          key: 'ArrowDown',
          isComposing: true,
        });
        await button('Quick replies').click();
        await page.getByRole('dialog').waitFor();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Escape');
        await button('Select discussions').click();
        await page.keyboard.press('ArrowDown');
        await button('Cancel').click();
        await page.getByRole('tab', { name: 'Mentions' }).click();
        await page.keyboard.press('ArrowDown');
        await page.getByRole('tab', { name: 'Comments' }).click();
        expect(await selected(1).isVisible()).toBe(true);
        expect(await input.inputValue()).toBe('Still writing');
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'keeps an explicitly targeted visitor through failed and unconfirmed sends and checks delivery without replay',
    async () => {
      const { shop, deliver, provider, account, read, writes } = await queue(2);
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const input = page.getByRole('textbox', { name: 'Public reply' });
        await page.getByRole('button', { name: /Question 1/ }).click();
        await button('Reply').click();
        await deliver({
          id: '877',
          parent_id: '801',
          text: 'Another question',
        });
        await page.getByText('Another question').waitFor();
        await input.fill('Hello');
        provider.write = () =>
          Response.json({ error: { code: 100 } }, { status: 400 });
        await button(advance).click();
        await page.getByText(/Could not save this change/).waitFor();
        expect(await input.inputValue()).toBe('Hello');
        expect(
          await page
            .getByRole('button', { name: /Question 1/, pressed: true })
            .isVisible()
        ).toBe(true);
        provider.write = () => {
          throw Error('Response lost');
        };
        await button(advance).click();
        await button('Check delivery').waitFor();
        await page.getByRole('button', { name: /Question 2/ }).click();
        await page.getByRole('button', { name: /Question 1/ }).click();
        expect(await input.inputValue()).toBe('Hello');
        provider.replies = [
          {
            id: '878',
            from: { id: account },
            text: 'Hello',
            timestamp: new Date().toISOString(),
          },
        ];
        await button('Check delivery').click();
        await page.getByText(/A new visitor comment arrived/).waitFor();
        expect(await input.inputValue()).toBe('');
        expect(writes).toHaveLength(2);
        expect((await read('?handling=handled')).total).toBe(0);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'keeps the typed draft’s original visitor when another question arrives during provider dispatch',
    async () => {
      const { shop, deliver, provider, writes, read } = await queue(2);
      provider.write = async () => {
        await deliver({
          id: '850',
          parent_id: '801',
          text: 'And on Saturday?',
        });
        return Response.json({ id: '851' });
      };
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.getByRole('button', { name: /Question 1/ }).click();
        const input = page.getByRole('textbox', { name: 'Public reply' });
        await input.fill('The shop is open.');
        await page.getByRole('button', { name: advance }).click();
        await page.getByText(/A new visitor comment arrived/).waitFor();
        await page.getByRole('article').getByText('And on Saturday?').waitFor();
        expect(await input.inputValue()).toBe('');
        expect((await read('?handling=unhandled')).rows[0]).toMatchObject({
          id: '801',
          handling: { lastSeenVisitorCommentId: '850' },
        });
        expect(writes).toHaveLength(1);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'reopens on a new question immediately after completion without replaying the sent reply',
    async () => {
      const { shop, deliver, writes, read } = await queue(2);
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.getByRole('button', { name: /Question 1/ }).click();
        const input = page.getByRole('textbox', { name: 'Public reply' });
        await input.fill('The shop is open.');
        await page.route(
          '**/handling',
          async (route) => {
            const response = await route.fetch();
            expect(await response.json()).toEqual({ changed: 1, skipped: 0 });
            await deliver({
              id: '885',
              parent_id: '801',
              text: 'Even today?',
              timestamp: new Date(Date.now() + 1000).toISOString(),
            });
            await route.fulfill({ response });
          },
          { times: 1 }
        );
        await page.getByRole('button', { name: advance }).click();
        await page
          .getByRole('button', { name: /Question 2/, pressed: true })
          .waitFor();
        await page.getByRole('button', { name: /Question 1/ }).click();
        await page.getByRole('article').getByText('Even today?').waitFor();
        expect(await input.inputValue()).toBe('');
        expect((await read('?handling=unhandled')).rows[0]).toMatchObject({
          id: '801',
          handling: { lastSeenVisitorCommentId: '885' },
          replies: expect.arrayContaining([
            expect.objectContaining({ text: 'The shop is open.' }),
          ]),
        });
        expect(writes).toHaveLength(1);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'reports an interrupted completion after a confirmed send even if the reply leaves Needs reply',
    async () => {
      const { shop, writes, read } = await queue(1);
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.getByRole('button', { name: 'Filter', exact: true }).click();
        await page.getByLabel('Reply status').selectOption('needs');
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Apply', exact: true })
          .click();
        await page.getByRole('button', { name: /Question 1/ }).click();
        const input = page.getByRole('textbox', { name: 'Public reply' });
        await input.fill('Thank you');
        await page.route(
          '**/handling',
          (route) => route.fulfill({ status: 503 }),
          { times: 1 }
        );
        await page.getByRole('button', { name: advance }).click();
        await page.getByText('No discussions match this filter.').waitFor();
        await page
          .getByText('Reply sent. Check the handling status before continuing.')
          .waitFor();
        await page.getByRole('button', { name: 'Filter', exact: true }).click();
        await page.getByLabel('Reply status').selectOption('');
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Apply', exact: true })
          .click();
        await page.getByRole('button', { name: /Question 1/ }).click();
        await page.getByRole('article').getByText('Thank you').waitFor();
        expect(await input.inputValue()).toBe('');
        expect((await read('?handling=unhandled')).total).toBe(1);
        expect(writes).toHaveLength(1);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'does not override a newer selection when completion is delayed',
    async () => {
      const { shop, writes } = await queue(3);
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.getByRole('button', { name: /Question 1/ }).click();
        const input = page.getByRole('textbox', { name: 'Public reply' });
        await input.fill('Thank you');
        await page.route(
          '**/handling',
          async (route) => {
            await page.getByRole('button', { name: /Question 3/ }).click();
            await input.fill('Keep writing');
            await route.continue();
          },
          { times: 1 }
        );
        const finished = page.waitForResponse((response) =>
          response.url().includes('/discussion-order')
        );
        await page.getByRole('button', { name: advance }).click();
        await finished;
        await page
          .getByRole('button', { name: /Question 1.*\bHandled\b/ })
          .waitFor();
        expect(await input.inputValue()).toBe('Keep writing');
        expect(writes).toHaveLength(1);
      } finally {
        await browser.close();
      }
    },
    30000
  );
  it('hides and restores the exact Instagram visitor comment without replaying a delivery or writing for stale ownership', async () => {
    const { shop, account, moderate, media, root, provider, writes, deliver } =
      await open(true);
    const read = async (query = '') =>
      (await (await shop.http(shop.path + 'discussions' + query)).json()).rows;
    await read();
    await deliver({ id: root.id });
    const key = randomUUID();
    provider.write = () => Response.json({ success: true });
    expect(await (await moderate('hide', key)).json()).toEqual({
      status: 'confirmed',
    });
    root.hidden = true;
    expect(await (await moderate('hide', key)).json()).toEqual({
      status: 'confirmed',
    });
    await deliver({ id: root.id });
    expect(await read()).toEqual([]);
    expect(await read('?visibility=hidden')).toMatchObject([
      {
        root: {
          hidden: true,
          text: 'Opening hours?',
          publishedAt: '2026-05-01T10:00:00.000Z',
        },
      },
    ]);
    expect(await (await moderate('restore')).json()).toEqual({
      status: 'confirmed',
    });
    expect(await read('?visibility=hidden')).toEqual([]);
    expect(await read()).toMatchObject([
      { root: { hidden: false, text: 'Opening hours?' } },
    ]);
    root.hidden = false;
    root.from.id = account;
    expect((await moderate('hide')).ok).toBe(false);
    media.owner.id = '761';
    expect((await moderate('delete')).ok).toBe(false);
    expect(writes).toEqual([
      { path: '801', body: { hide: 'true' } },
      { path: '801', body: { hide: 'false' } },
    ]);
  });

  it('verifies an uncertain child hide by reading the original target and never repeating the write', async () => {
    const { moderate, shop, provider, writes, deliver, root } = await open(
      true
    );
    await shop.http(shop.path + 'capabilities');
    await deliver({ id: '799', text: 'Question' });
    root.parent_id = '799';
    await deliver({ id: root.id, parent_id: '799', text: 'Child' });
    const key = randomUUID();
    const hide = async () => (await moderate('hide', key, '799')).json();
    provider.write = () => {
      throw new Error('lost response');
    };
    expect(await hide()).toEqual({ status: 'uncertain' });
    expect(await hide()).toEqual({ status: 'uncertain' });
    root.hidden = true;
    expect(await hide()).toEqual({ status: 'confirmed' });
    expect(writes).toHaveLength(1);
    expect(
      (await (await shop.http(shop.path + 'discussions')).json()).rows
    ).toMatchObject([{ id: '799', replies: [] }]);
  });

  it('deletes an owned root once, keeping replies the platform now reports independently and rejecting a replay of the root', async () => {
    const { shop, account, root, deliver, moderate, provider, writes } =
      await open(true);
    await shop.http(shop.path + 'capabilities');
    root.from.id = account;
    await deliver({ id: root.id, from: root.from });
    await deliver({ id: '802', parent_id: root.id, text: 'Still here' });
    await deliver({ id: '803', parent_id: root.id, text: 'Removed' });
    provider.evidence = [
      { id: '802', from: { id: '555' }, text: 'Still here' },
    ];
    provider.write = () => Response.json({ success: true });
    const key = randomUUID();
    expect((await moderate('delete', key)).status).toBe(201);
    expect(await (await moderate('delete', key)).json()).toEqual({
      status: 'confirmed',
    });
    await deliver({ id: root.id, from: root.from, text: 'Late' });
    const list = await (
      await shop.http(shop.path + 'discussions?visibility=all')
    ).json();
    expect(list.rows).toMatchObject([
      {
        id: '802',
        root: { text: 'Still here' },
        post: { visibleCommentCount: 1 },
      },
    ]);
    expect(writes).toEqual([{ path: '801', body: {} }]);
  });

  it('confirms a lost delete only after an explicit deletion event, never replaying against a stale provider view', async () => {
    const { shop, moderate, root, deliver, writes, provider } = await open(
      true
    );
    await shop.http(shop.path + 'capabilities');
    await deliver({ id: root.id });
    const key = randomUUID();
    provider.write = () => {
      throw Error('lost');
    };
    const check = async () => (await moderate('delete', key)).json();
    expect(await check()).toEqual({ status: 'uncertain' });
    expect(await check()).toEqual({ status: 'uncertain' });
    await deliver({ id: root.id, verb: 'delete' });
    expect(await check()).toEqual({ status: 'confirmed' });
    expect(writes).toHaveLength(1);
    expect(
      (await (await shop.http(shop.path + 'discussions?visibility=all')).json())
        .rows
    ).toEqual([]);
  });

  it('limits navigation identities to the current member, archive, filter, sort and post', async () => {
    const { shop, read, handle, moderate, root, provider } = await queue(3);
    const { generation } = await read();
    const order = shop.path + 'discussion-order?generation=' + generation;
    const ids = async (query: string) => {
      const response = await shop.http(order + query);
      expect(response.status).toBe(200);
      return response.json();
    };
    await handle('802');
    expect(await ids('&handling=unhandled&sort=earliest')).toEqual([
      '803',
      '801',
    ]);
    expect(await ids('&post=800&sort=oldest')).toEqual(['803', '802', '801']);
    expect(await ids('&post=900')).toEqual([]);
    provider.write = () => Response.json({ success: true });
    expect((await moderate('hide', randomUUID())).ok).toBe(true);
    root.hidden = true;
    expect(await ids('&handling=unhandled')).toEqual(['803']);
    expect(await ids('&visibility=hidden')).toEqual(['801']);
    expect((await shop.http(order + '-expired')).status).toBe(403);
    const outside = await inbox.workspace();
    expect((await outside.http(order)).status).toBe(403);
  });

  it('starts a discussion on empty owned media without a subscription', async () => {
    const { shop, writes, send, draft } = await open();
    expect(await (await shop.http(shop.path + 'posts')).json()).toMatchObject({
      access: { mode: 'on-demand' },
      rows: [{ id: '800', access: 'owner' }],
    });
    const sent = await send(draft);
    expect(sent.status).toBe(201);
    expect(await sent.json()).toEqual({ status: 'confirmed', id: '889' });
    expect(writes).toEqual([
      { path: '800/comments', body: { message: 'First!' } },
    ]);
  });

  it('delivers a simultaneous double submission once and prevents key reuse with different text', async () => {
    const { send, draft, writes } = await open();
    const both = await Promise.all([send(draft), send(draft)]);
    expect(both.every((r) => r.ok)).toBe(true);
    expect(await (await send(draft)).json()).toMatchObject({
      status: 'confirmed',
    });
    expect(writes).toHaveLength(1);
    expect((await send({ ...draft, text: 'Changed!' })).status).toBe(400);
    expect(writes).toHaveLength(1);
  });

  it('shows a confirmed root reply once, even after its echo, leaving handling alone', async () => {
    const { shop, writes, send, draft, account, root, deliver } = await open(
      true
    );
    const rows = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    expect(await rows()).toEqual([]);
    await deliver({ id: root.id });
    const reply = { ...draft, targetId: root.id, text: '9 to 5' };
    expect((await send(reply)).status).toBe(201);
    expect(writes).toEqual([
      { path: '801/replies', body: { message: '9 to 5' } },
    ]);
    const expected = [
      {
        id: '801',
        handling: { handled: false, lastSeenVisitorCommentId: '801' },
        replies: [
          { id: '889', text: '9 to 5', ownership: 'channel', parentId: '801' },
        ],
      },
    ];
    expect(await rows()).toMatchObject(expected);
    await deliver({
      id: '889',
      parent_id: '801',
      from: { id: account },
      text: '9 to 5',
      timestamp: new Date().toISOString(),
    });
    expect(await rows()).toMatchObject(expected);
  });

  it.each(['media', 'target'])(
    'withdraws restricted %s during send validation even after stale delivery',
    async (kind) => {
      const { shop, send, draft, provider, deliver, writes } = await open(true);
      const rows = async () =>
        (await (await shop.http(shop.path + 'discussions')).json()).rows;
      await rows();
      await deliver({ id: '803' });
      await deliver({ id: '801' });
      expect(await rows()).toHaveLength(2);
      provider.unavailable = kind === 'media';
      expect((await send({ ...draft, targetId: '803' })).status).toBe(400);
      expect(writes).toEqual([]);
      await deliver({ id: '803' });
      expect((await rows()).map((row: { id: string }) => row.id)).toEqual(
        kind === 'media' ? [] : ['801']
      );
    }
  );

  it('uses Instagram publication time for an ID-only receipt preceding a new question', async () => {
    const { shop, send, draft, provider, account, root, deliver } = await open(
      true
    );
    provider.evidence = [
      {
        ...root,
        timestamp: '2026-05-01T10:00:00Z',
        text: 'Question',
        replies: { data: [] },
      },
    ];
    await shop.http(shop.path + 'capabilities');
    const worker = inbox.app.get(SocialCommentImportActivity);
    const job = (await commentJobs(worker)).find(
      (x) => x.integrationId === shop.id
    )!;
    for (let i = 0; i < 10; i++)
      if (!(await worker.importSocialComments(job))) break;
    provider.write = async () => {
      provider.evidence.push({
        id: '889',
        timestamp: '2026-05-01T10:01:00Z',
        from: { id: account },
        text: draft.text,
        parent_id: root.id,
      });
      await deliver({
        id: '899',
        parent_id: root.id,
        text: 'And tomorrow?',
        timestamp: '2026-05-01T10:02:00Z',
      });
      return Response.json({ id: '889' });
    };
    expect((await send({ ...draft, targetId: root.id })).status).toBe(201);
    const page = await (await shop.http(shop.path + 'discussions')).json();
    expect(page.rows[0]).toMatchObject({
      id: root.id,
      replyStatus: 'followup',
      replies: expect.arrayContaining([
        expect.objectContaining({
          id: '889',
          publishedAt: '2026-05-01T10:01:00.000Z',
        }),
      ]),
    });
  });

  it('uses the delayed timestamp from a signed echo when the receipt lookup was unavailable', async () => {
    const { shop, account, send, draft, root, deliver } = await open(true);
    const read = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows[0];
    await read();
    await deliver({ id: root.id });
    const publishedAt = '2026-05-01T11:30:00.000Z';
    expect((await send({ ...draft, targetId: root.id })).status).toBe(201);
    expect((await read()).replies[0].publishedAt).toBeFalsy();
    await deliver(
      {
        id: '889',
        from: { id: account },
        parent_id: root.id,
        text: draft.text,
        timestamp: publishedAt,
      },
      Date.parse(publishedAt)
    );
    expect((await read()).replies[0]).toMatchObject({
      publishedAt,
      origin: 'manual',
    });
  });

  it('rejects a child, hidden root, wrong media, collaborator, closed media, invalid text or missing grant at execution', async () => {
    const { shop, writes, send, draft, root, media, account } = await open();
    const reply = { ...draft, targetId: root.id };
    root.parent_id = '893';
    expect(await (await send(reply)).json()).toMatchObject({
      reason: 'choose_root',
    });
    root.parent_id = undefined;
    root.hidden = true;
    expect(await (await send(reply)).json()).toMatchObject({
      reason: 'hidden',
    });
    root.hidden = false;
    root.media.id = 'bad';
    expect((await send(reply)).status).toBe(400);
    media.owner.id = '523';
    expect((await send(draft)).status).toBe(400);
    media.owner.id = account;
    media.is_comment_enabled = false;
    expect((await send(draft)).status).toBe(400);
    media.is_comment_enabled = true;
    expect((await send({ ...draft, text: '  ' })).status).toBe(400);
    expect((await send({ ...draft, text: 'a'.repeat(2201) })).status).toBe(400);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { scopes: '[]' },
    });
    expect((await send(draft)).status).toBe(409);
    expect(writes).toEqual([]);
  });

  it('checks the exact destination for recent channel evidence after a lost response, without posting again', async () => {
    const { account, send, draft, writes, provider } = await open();
    provider.write = () => {
      throw Error('Lost connection');
    };
    expect(await (await send(draft)).json()).toEqual({ status: 'uncertain' });
    const echo = {
      id: '881',
      from: { id: account },
      text: draft.text,
      timestamp: new Date().toISOString(),
    };
    provider.evidence = [
      { ...echo, from: { id: '100' } },
      { ...echo, timestamp: '2008-01-01T01:00:00Z' },
    ];
    expect(await (await send(draft)).json()).toEqual({ status: 'uncertain' });
    provider.evidence = [echo];
    expect(await (await send(draft)).json()).toEqual({
      status: 'confirmed',
      id: '881',
    });
    expect(writes).toHaveLength(1);
  });

  it('keeps a rejected comment out of the archive and permits a deliberate retry', async () => {
    const { send, draft, shop, provider } = await open(true);
    provider.write = () =>
      Response.json({ error: { code: 100 } }, { status: 400 });
    expect((await send(draft)).status).toBe(400);
    expect(
      (await (await shop.http(shop.path + 'discussions')).json()).rows
    ).toEqual([]);
    provider.write = () => Response.json({ id: '823' });
    expect(await (await send(draft)).json()).toMatchObject({
      status: 'confirmed',
      id: '823',
    });
    expect(
      (await (await shop.http(shop.path + 'discussions')).json()).rows
    ).toMatchObject([{ id: '823' }]);
  });

  it('pauses and restores owned comments, retaining archived discussions and deduplicating a replayed switch', async () => {
    const { shop, send, deliver, writes, provider, media, root } = await open(
      true
    );
    await shop.http(shop.path + 'capabilities');
    await deliver({ id: root.id });
    provider.write = () => {
      media.is_comment_enabled = writes.at(-1)?.body.comment_enabled === 'true';
      return Response.json({ success: true });
    };
    const pause = {
      key: randomUUID(),
      postId: media.id,
      commentingEnabled: false,
    };
    const resume = { ...pause, key: randomUUID(), commentingEnabled: true };
    const state = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    expect(await (await send(pause)).json()).toMatchObject({
      status: 'confirmed',
    });
    expect(await state()).toMatchObject([
      { id: '801', post: { commentingEnabled: false } },
    ]);
    expect(await (await send(resume)).json()).toMatchObject({
      status: 'confirmed',
    });
    await send(pause);
    expect(await state()).toMatchObject([
      { id: '801', post: { commentingEnabled: true } },
    ]);
    media.owner.id = '701';
    expect((await send({ ...pause, key: randomUUID() })).status).toBe(400);
    expect(writes).toEqual([
      { path: '800', body: { comment_enabled: 'false' } },
      { path: '800', body: { comment_enabled: 'true' } },
    ]);
  });

  it('does not import earlier direct writes after subscription and denies a withdrawn post without a write', async () => {
    const { shop, send, draft, writes, provider } = await open();
    expect((await send(draft)).status).toBe(201);
    provider.subscribed = true;
    await shop.http(shop.path + 'capabilities');
    expect(
      await (await shop.http(shop.path + 'discussions')).json()
    ).toMatchObject({ access: { mode: 'archive' }, rows: [] });
    provider.unavailable = true;
    expect((await send({ ...draft, key: randomUUID() })).status).toBe(400);
    expect(writes).toHaveLength(1);
  });

  it('allows owned writes, rejects hiding own comments, and confirms uncertain readbacks when Graph uses app-scoped me.id', async () => {
    const { shop, writes, send, moderate, draft, media, root, provider, account } =
      await open();
    const scopedId = '99990001';
    media.owner.id = scopedId;
    root.from.id = scopedId;
    const baseFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/me'))
        return Response.json({ id: scopedId, user_id: account });
      return baseFetch(input, init);
    });
    expect(await (await shop.http(shop.path + 'posts')).json()).toMatchObject({
      rows: [{ id: media.id, access: 'owner' }],
    });
    expect((await moderate('hide')).ok).toBe(false);
    expect(writes).toEqual([]);

    const pause = {
      key: randomUUID(),
      postId: media.id,
      commentingEnabled: false,
    };
    provider.write = () => {
      media.is_comment_enabled = false;
      return Response.json({ success: true });
    };
    expect(await (await send(pause)).json()).toEqual({
      status: 'confirmed',
      id: undefined,
    });
    media.is_comment_enabled = true;

    provider.write = () => {
      throw Error('Lost connection');
    };
    expect(await (await send(draft)).json()).toEqual({ status: 'uncertain' });
    provider.evidence = [
      {
        id: '881',
        from: { id: scopedId },
        text: draft.text,
        timestamp: new Date().toISOString(),
      },
    ];
    expect(await (await send(draft)).json()).toEqual({
      status: 'confirmed',
      id: '881',
    });
    expect(writes).toEqual([
      { path: media.id, body: { comment_enabled: 'false' } },
      { path: media.id + '/comments', body: { message: draft.text } },
    ]);
  });
});
