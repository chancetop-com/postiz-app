import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { openComments } from './social-comment-ui';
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
import { instagram, startComments } from './social-comment-harness';

describe.runIf(!!dmDatabase)('Keyword hiding', () => {
  let inbox: InboxHarness;
  let next = Date.now();
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-keywords');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  async function open() {
    const account = String(next++);
    const shop = await instagram(inbox, account);
    const writes: string[] = [];
    const provider = { write: () => Response.json({ success: true }) };
    const media = { id: '800', caption: 'Our shop', owner: { id: account } };
    const root = {
      id: '801',
      media,
      from: { id: '555' },
      text: 'Please BUY now! 优惠',
      hidden: false,
      timestamp: '2026-05-01T10:00:00Z',
    };
    const connect = () =>
      vi.stubGlobal(
        'fetch',
        async (input: string | URL, init?: RequestInit) => {
          const url = new URL(input);
          if (url.origin !== 'https://graph.instagram.com')
            throw Error('Unexpected host');
          const id = url.pathname.split('/').pop();
          if (id === 'me') return Response.json({ user_id: account });
          if (id === 'subscribed_apps')
            return Response.json({
              data: [{ id: '808', subscribed_fields: ['comments'] }],
            });
          if (init?.method === 'POST') {
            writes.push(id + '?' + String(init.body));
            return provider.write();
          }
          if (id === media.id) return Response.json(media);
          if (id === root.id) return Response.json(root);
          throw Error('Unexpected provider request');
        }
      );
    connect();
    const deliver = (changes: object = {}) =>
      inbox.deliver(
        {
          object: 'instagram',
          entry: [
            {
              id: account,
              changes: [{ field: 'comments', value: { ...root, ...changes } }],
            },
          ],
        },
        'instagram-standalone',
        'local-keywords'
      );
    const rows = async (query = '') =>
      (await (await shop.http(shop.path + 'discussions' + query)).json()).rows;
    const post = (route: string, body: object) =>
      shop.http(shop.path + route, {
        headers: { ...shop.headers, 'content-type': 'application/json' },
        method: 'POST',
        body: JSON.stringify(body),
      });
    const read = async () => {
      const response = await shop.http(shop.path + 'keyword-hiding');
      expect(response.status).toBe(200);
      return response.json();
    };
    const save = (generation: string, keywords: string, enabled = true) =>
      shop.http(shop.path + 'keyword-hiding', {
        headers: { ...shop.headers, 'content-type': 'application/json' },
        method: 'PUT',
        body: JSON.stringify({ generation, enabled, keywords }),
      });
    return {
      shop,
      read,
      save,
      deliver,
      rows,
      writes,
      root,
      account,
      post,
      provider,
      connect,
    };
  }

  it('starts disabled and saves only normalized, nonempty enabled rules for this binding', async () => {
    const { read, save } = await open();
    const initial = await read();
    expect(initial).toEqual({
      enabled: false,
      keywords: [],
      generation: expect.any(String),
      canManage: true,
    });
    const { generation } = initial;
    expect((await save(generation, '  \r\n \t\n ')).status).toBe(400);
    expect((await save('old-binding', 'not here')).ok).toBe(false);
    expect(
      (await save(generation, '  buy\r\n Buy \n buy \r优惠，50% \n buy, now\n'))
        .ok
    ).toBe(true);
    expect(await read()).toEqual({
      ...initial,
      enabled: true,
      keywords: ['buy', 'Buy', '优惠，50%', 'buy, now'],
    });
  });

  it('hides one signed visitor message for several substring matches and honors restoration across replays', async () => {
    const { read, save, deliver, rows, writes, root, post } = await open();
    expect(
      (await save((await read()).generation, 'buy\n优惠\nuy\nmissing')).ok
    ).toBe(true);
    expect((await deliver()).status).toBe(200);
    expect(writes).toEqual(['801?hide=true']);
    expect(await rows()).toEqual([]);
    expect(await rows('?visibility=hidden')).toMatchObject([
      {
        root: {
          id: '801',
          hidden: true,
          matchedKeywords: ['buy', '优惠', 'uy'],
        },
      },
    ]);
    root.hidden = true;
    expect(
      (
        await post('moderate', {
          action: 'restore',
          key: randomUUID(),
          postId: '800',
          rootId: '801',
          targetId: '801',
        })
      ).ok
    ).toBe(true);
    root.hidden = false;
    await deliver();
    await deliver({ like_count: 3 });
    expect(writes).toEqual(['801?hide=true', '801?hide=false']);
    expect(await rows()).toMatchObject([
      { root: { id: '801', hidden: false } },
    ]);
  });

  it('keeps a handled discussion and its last visitor unchanged for a hidden follow-up', async () => {
    const { read, save, deliver, rows, writes, post } = await open();
    const { generation } = await read();
    await save(generation, 'buy');
    await deliver({ text: 'Your hours?' });
    expect(
      (
        await post('handling', {
          generation,
          discussionId: '801',
          handled: true,
          lastSeenVisitorCommentId: '801',
        })
      ).ok
    ).toBe(true);
    await deliver({ id: '802', parent_id: '801' });
    expect(await rows()).toMatchObject([
      {
        replies: [],
        handling: { handled: true, lastSeenVisitorCommentId: '801' },
      },
    ]);
    expect(await rows('?visibility=hidden')).toMatchObject([
      { replies: [{ id: '802', matchedKeywords: ['buy'] }] },
    ]);
    expect(writes).toEqual(['802?hide=true']);
  });

  it('keeps the newer handled question when hiding a late older follow-up fails', async () => {
    const { read, save, deliver, rows, writes, post, provider } = await open();
    const { generation } = await read();
    await save(generation, 'buy');
    await deliver({ text: 'Your hours?' });
    await deliver({
      id: '803',
      parent_id: '801',
      text: 'Still open?',
      timestamp: '2026-05-01T10:05:00Z',
    });
    const handled = await post('handling', {
      generation,
      discussionId: '801',
      handled: true,
      lastSeenVisitorCommentId: '803',
    });
    expect(await handled.json()).toMatchObject({ changed: 1 });
    provider.write = () =>
      Response.json({ error: { code: 100 } }, { status: 400 });
    await deliver({
      id: '802',
      parent_id: '801',
      timestamp: '2026-05-01T10:03:00Z',
    });
    expect(writes).toEqual(['802?hide=true']);
    expect(await rows()).toMatchObject([
      {
        replies: [{ id: '802' }, { id: '803' }],
        handling: { handled: true, lastSeenVisitorCommentId: '803' },
      },
    ]);
  });

  it('keeps a failed or uncertain hide visible and reopens once without repeating the write', async () => {
    const { read, save, deliver, rows, writes, post, provider } = await open();
    const { generation } = await read();
    await save(generation, 'buy');
    await deliver({ text: 'Your hours?' });
    for (const [id, lastSeenVisitorCommentId] of [
      ['802', '801'],
      ['803', '802'],
    ]) {
      await post('handling', {
        generation,
        discussionId: '801',
        handled: true,
        lastSeenVisitorCommentId,
      });
      provider.write = () => {
        if (id === '803') throw Error('lost response');
        return Response.json({ error: { code: 100 } }, { status: 400 });
      };
      const reply = { id, parent_id: '801' };
      expect((await deliver(reply)).status).toBe(200);
      expect(await rows()).toMatchObject([
        { handling: { handled: false, lastSeenVisitorCommentId: id } },
      ]);
      expect(await rows('?visibility=hidden')).toEqual([]);
      await post('handling', {
        generation,
        discussionId: '801',
        handled: true,
        lastSeenVisitorCommentId: id,
      });
      await deliver(reply);
      expect(await rows()).toMatchObject([{ handling: { handled: true } }]);
    }
    expect(writes).toEqual(['802?hide=true', '803?hide=true']);
  });

  it('resolves missing visitor message text, visibility and post ownership before writing once', async () => {
    const { read, save, deliver, rows, writes, root } = await open();
    await save((await read()).generation, 'buy');
    const partial = {
      text: undefined,
      hidden: undefined,
      media: { id: '800', caption: 'Our shop' },
    };
    await deliver(partial);
    expect(writes).toEqual(['801?hide=true']);
    expect(await rows('?visibility=hidden')).toMatchObject([
      { root: { text: root.text, hidden: true, matchedKeywords: ['buy'] } },
    ]);
    await deliver({ ...partial, text: root.text, hidden: false });
    expect(writes).toEqual(['801?hide=true']);
    expect(await rows()).toEqual([]);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'manages keywords without losing a draft and recovers the hidden message with its original phrases',
    async () => {
      const { shop, read, deliver, root, writes } = await open();
      await read();
      await deliver({ id: '799', text: 'Clean question' });
      const { browser, page } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await page.getByRole('searchbox').fill('Clean');
        await page.getByRole('button', { name: /Clean question/ }).click();
        const reply = page.getByRole('textbox', { name: 'Public reply' });
        await reply.fill('Draft stays');
        await button('Manage rules').click();
        expect(await button('Manage rules').count()).toBe(1);
        const rules = page.getByRole('dialog', { name: 'Manage rules' });
        await rules.getByRole('textbox', { name: 'Keywords' }).waitFor();
        const panelSize = () =>
          rules.evaluate(
            (dialog) => dialog.firstElementChild!.getBoundingClientRect().height
          );
        const originalSize = await panelSize();
        await page.mouse.click(12, 12);
        await rules.waitFor({ state: 'hidden' });
        expect(
          await button('Manage rules').evaluate(
            (el) => el === document.activeElement
          )
        ).toBe(true);
        await button('Manage rules').click();
        await rules
          .getByRole('checkbox', {
            name: 'Hide new visitor comments and replies containing keywords',
          })
          .check();
        expect(await panelSize()).toBe(originalSize);
        expect(
          await rules.getByRole('button', { name: 'Save' }).isDisabled()
        ).toBe(true);
        await rules
          .getByRole('textbox', { name: 'Keywords' })
          .fill('Buy\n优惠\nBuy\nBuy now, pay later');
        await rules.getByRole('button', { name: 'Save' }).click();
        await rules.getByText('Keyword rule saved.').waitFor();
        await page.keyboard.press('Escape');
        expect(await page.getByRole('searchbox').inputValue()).toBe('Clean');
        expect(await reply.inputValue()).toBe('Draft stays');
        await button('Clear filters').click();
        expect((await deliver()).status).toBe(200);
        expect(writes).toEqual(['801?hide=true']);
        expect(await read()).toMatchObject({
          enabled: true,
          keywords: ['Buy', '优惠', 'Buy now, pay later'],
        });
        root.hidden = true;
        await page.getByText('Filter', { exact: true }).click();
        await page
          .getByLabel('Visibility', { exact: true })
          .selectOption('hidden');
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Apply', exact: true })
          .click();
        await page.getByRole('button', { name: /Please BUY now/ }).click();
        const comment = page.getByRole('article');
        await comment.getByText('Matched keywords').waitFor();
        await comment.getByText('Buy', { exact: true }).waitFor();
        await comment.getByText('优惠', { exact: true }).waitFor();
        await button('Restore').click();
        await page
          .getByRole('button', { name: /Please BUY now/ })
          .waitFor({ state: 'hidden' });
        await button('Clear filters').click();
        await page.getByRole('button', { name: /Please BUY now/ }).waitFor();
        expect(writes).toEqual(['801?hide=true', '801?hide=false']);
        await page.getByRole('tab', { name: 'Mentions' }).click();
        await button('Manage rules').click();
        expect(
          await rules.getByRole('textbox', { name: 'Keywords' }).inputValue()
        ).toBe('Buy\n优惠\nBuy now, pay later');
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it('does not apply one channel’s list to another, earlier messages, edits, channel speech or unknown authors', async () => {
    const one = await open();
    const initial = await one.read();
    await one.deliver({ id: '798' });
    await one.save(initial.generation, 'buy');
    const two = await open();
    expect(await two.read()).toMatchObject({ enabled: false, keywords: [] });
    await two.save((await two.read()).generation, 'voucher');
    await two.deliver();
    await two.deliver({ id: '802', text: 'Vouchers available' });
    one.connect();
    await one.deliver({ id: '798', like_count: 2 });
    await one.deliver({ id: '799', from: { id: one.account } });
    await one.deliver({ id: '8000', from: { name: 'Guest' } });
    await one.deliver({ id: '803', text: 'Vouchers available' });
    await one.deliver({ id: '803', verb: 'edit' });
    await one.deliver({ id: '804', hidden: true });
    await one.deliver({
      id: '805',
      media: { id: '8011', owner: { id: 'foreign' } },
    });
    await one.rows();
    expect(one.writes).toEqual([]);
    expect(two.writes).toEqual(['802?hide=true']);
    await one.deliver();
    expect(one.writes).toEqual(['801?hide=true']);
  });
});
