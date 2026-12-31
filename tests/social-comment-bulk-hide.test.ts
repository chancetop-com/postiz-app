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
import { instagram, startComments } from './social-comment-harness';

describe.runIf(!!dmDatabase)('Bulk hide', () => {
  let inbox: InboxHarness;
  let next = Date.now();
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-bulk');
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
    const requests: string[] = [];
    const writes: string[] = [];
    const provider: { write: (id: string) => Promise<Response> } = {
      write: async () => Response.json({ success: true }),
    };
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);
      if (url.origin !== 'https://graph.instagram.com')
        throw Error('Unexpected host');
      const id = url.pathname.split('/').pop()!;
      requests.push(id);
      if (id === 'me') return Response.json({ user_id: account });
      if (id === 'subscribed_apps')
        return Response.json({
          data: [{ id: '808', subscribed_fields: ['comments'] }],
        });
      if (init?.method === 'POST') {
        writes.push(id + '?' + String(init.body));
        return provider.write(id);
      }
      if (id === '102')
        return Response.json({
          id,
          parent_id: '101',
          from: { id: account },
          text: 'Any seats?',
          hidden: false,
        });
      throw Error('Unexpected provider request');
    });
    const deliver = (...values: object[]) =>
      inbox.deliver(
        {
          object: 'instagram',
          entry: [
            {
              id: account,
              changes: values.map((value) => ({
                field: 'comments',
                value: {
                  text: 'Any seats?',
                  timestamp: '2026-05-01T10:00:00Z',
                  hidden: false,
                  from: { id: '555', username: 'alex' },
                  media: { id: '800', caption: 'Show', owner: { id: account } },
                  ...value,
                },
              })),
            },
          ],
        },
        'instagram-standalone',
        'local-bulk'
      );
    const send = (route: string, body: object) =>
      shop.http(shop.path + route, {
        headers: { ...shop.headers, 'content-type': 'application/json' },
        method: 'POST',
        body: JSON.stringify(body),
      });
    const { generation } = await (
      await shop.http(shop.path + 'discussions')
    ).json();
    const scope = { generation, view: 'list', query: {}, key: randomUUID() };
    const preview = (items: object[], filters = {}) =>
      send('bulk-hide/preview', { ...scope, ...filters, items });
    const confirm = (targets: { reference: string }[], filters = {}) =>
      send('bulk-hide', {
        ...scope,
        ...filters,
        references: targets.map((t) => t.reference),
      });
    return {
      shop,
      account,
      deliver,
      requests,
      preview,
      confirm,
      writes,
      provider,
    };
  }

  function choice(
    discussionId: string,
    lastSeenVisitorCommentId = discussionId
  ) {
    return { discussionId, lastSeenVisitorCommentId };
  }

  it('previews the latest eligible match for the exact visitor and text using only the archive', async () => {
    const { deliver, requests, preview } = await open();
    await deliver({ id: '101' }, { id: '102', text: 'Sold out?' });
    await deliver(
      {
        id: '111',
        parent_id: '101',
        text: 'Two seats?',
        timestamp: '2026-05-01T10:01:00Z',
      },
      {
        id: '112',
        parent_id: '102',
        from: { id: '444' },
        timestamp: '2026-05-01T10:01:00Z',
      }
    );
    await deliver({
      id: '121',
      parent_id: '101',
      text: 'Other question',
      timestamp: '2026-05-01T10:02:00Z',
    });
    requests.length = 0;
    const response = await preview(
      [choice('101', '121'), choice('102', '112')],
      { query: { commenter: '555', q: 'SEATS' } }
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      targets: [
        {
          discussionId: '101',
          targetId: '111',
          author: { id: '555', username: 'alex' },
          text: 'Two seats?',
          reference: expect.any(String),
        },
      ],
    });
    expect(requests).toEqual([]);
  });

  it('omits a newer channel, hidden or unidentified match without falling back and skips subsequent visitor activity', async () => {
    const { account, deliver, preview } = await open();
    await deliver(...['101', '102', '103', '104'].map((id) => ({ id })));
    const later = { timestamp: '2026-05-01T10:01:00Z' };
    await deliver(
      { ...later, id: '111', parent_id: '101', from: { id: account } },
      { ...later, id: '112', parent_id: '102', hidden: true },
      {
        ...later,
        id: '113',
        parent_id: '103',
        from: { username: 'unverified' },
      },
      { ...later, id: '114', parent_id: '104', text: 'A follow-up' }
    );
    const response = await preview(
      ['101', '102', '103', '104'].map((id) => choice(id)),
      { query: { q: 'seats' } }
    );
    expect(await response.json()).toEqual({ targets: [] });
  });

  it('excludes previously misclassified channel authors from new and outstanding bulk hides', async () => {
    const { shop, deliver, preview, confirm, requests, writes } = await open();
    await deliver({ id: '101', from: { id: '999901' } }, { id: '102' });
    const { targets } = await (await preview([choice('101')])).json();
    expect(targets).toHaveLength(1);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { appScopedId: '999901' },
    });
    requests.length = 0;
    expect(
      await (await preview([choice('101'), choice('102')])).json()
    ).toMatchObject({
      targets: [{ targetId: '102' }],
    });
    expect(requests).toEqual([]);
    expect(await (await confirm(targets)).json()).toEqual({
      hidden: 0,
      skipped: 1,
      failed: 0,
    });
    expect(writes).toEqual([]);
  });

  it('accepts only single-page Select all, even with just one target left', async () => {
    const { preview, deliver } = await open();
    await deliver(
      ...Array.from({ length: 21 }, (_, i) => ({ id: String(100 + i) }))
    );
    const response = await preview([choice('100')], { allMatching: true });
    expect(response.status).toBe(400);
    const detail = {
      view: 'detail',
      post: '800',
      query: { q: 'exact match' },
      allMatching: true,
    };
    await deliver({ id: '131', text: 'exact match' });
    const single = await preview([choice('131')], detail);
    expect(await single.json()).toMatchObject({
      targets: [{ targetId: '131' }],
    });
  });

  it('hides 42 of 50 manual choices across loaded pages after eight independent hides, with no target lookups or retries', async () => {
    const { shop, deliver, requests, preview, confirm, writes } = await open();
    const rows = Array.from({ length: 51 }, (_, i) => ({
      id: String(100 + i),
    }));
    await deliver(...rows);
    const { targets } = await (
      await preview(rows.slice(0, 50).map(({ id }) => choice(id)))
    ).json();
    expect(targets).toHaveLength(50);
    await deliver(...rows.slice(0, 8).map((row) => ({ ...row, verb: 'hide' })));
    requests.length = 0;
    const response = await confirm(targets);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      hidden: 42,
      skipped: 8,
      failed: 0,
    });
    expect(writes.sort()).toEqual(
      rows.slice(8, 50).map(({ id }) => id + '?hide=true')
    );
    expect(
      requests.filter((id) => !['me', 'subscribed_apps'].includes(id))
    ).toHaveLength(42);
    const current = await (await shop.http(shop.path + 'discussions')).json();
    expect(current.rows.map((row: { id: string }) => row.id)).toEqual(['150']);
  }, 30000);

  it('rechecks the visitor, exact matching target and previewed content just before every write', async () => {
    const { deliver, preview, confirm, writes, provider } = await open();
    const ids = ['101', '102', '103', '104', '105'];
    await deliver(...ids.map((id) => ({ id })));
    await deliver({
      id: '113',
      parent_id: '103',
      timestamp: '2026-05-01T10:01:00Z',
    });
    const filter = { allMatching: true, query: { q: 'seats' } };
    const { targets } = await (
      await preview(
        ids.map((id) => choice(id, id === '103' ? '113' : id)),
        filter
      )
    ).json();
    expect(targets).toHaveLength(5);
    provider.write = async (id) => {
      if (id === '101') {
        await deliver(
          {
            id: '112',
            parent_id: '102',
            timestamp: '2026-05-01T10:02:00Z',
            text: 'Other information',
          },
          { id: '113', parent_id: '103', verb: 'edit', text: 'Withdrawn' },
          { id: '104', verb: 'edit', text: 'Seats here instead?' },
          { id: '105', verb: 'hide' }
        );
      }
      return Response.json({ success: true });
    };
    expect(await (await confirm(targets, filter)).json()).toEqual({
      hidden: 1,
      skipped: 4,
      failed: 0,
    });
    expect(writes).toEqual(['101?hide=true']);
  });

  it('keeps independent failures and skips separate and never repeats a write on a lost response', async () => {
    const { deliver, preview, confirm, writes, provider } = await open();
    const ids = ['101', '102', '103', '104'];
    await deliver(...ids.map((id) => ({ id })));
    const { targets } = await (
      await preview(ids.map((id) => choice(id)))
    ).json();
    await deliver({
      id: '114',
      parent_id: '104',
      timestamp: '2026-05-01T10:01:00Z',
    });
    provider.write = async (id) => {
      if (id === '101') throw Error('connection lost');
      if (id === '102')
        return Response.json({ error: { code: 100 } }, { status: 400 });
      return Response.json({ success: true });
    };
    expect(await (await confirm(targets)).json()).toEqual({
      hidden: 1,
      skipped: 1,
      failed: 2,
    });
    await confirm(targets);
    expect(writes).toEqual(['101?hide=true', '102?hide=true', '103?hide=true']);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'retains deliberate selections through a narrow preview, including promotion after a follow-up',
    async () => {
      const { shop, deliver, writes } = await open();
      await deliver(
        { id: '101', text: 'Original seats' },
        { id: '102', text: 'Other seats' },
        { id: '103', text: 'Last seats' }
      );
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.setViewportSize({ width: 390, height: 820 });
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('Select discussions').click();
        const hide = button('Bulk hide');
        expect(await hide.isDisabled()).toBe(true);
        await page.getByRole('checkbox', { name: /Original seats/ }).check();
        await deliver({
          id: '111',
          parent_id: '101',
          text: 'More seats',
          timestamp: '2026-05-01T10:01:00Z',
        });
        await page.getByText('More seats', { exact: true }).first().waitFor();
        await page.getByRole('checkbox', { name: /Other seats/ }).check();
        await page.getByRole('checkbox', { name: /Last seats/ }).check();
        expect(
          await page.getByRole('checkbox', { name: 'Select all' }).isChecked()
        ).toBe(true);
        await hide.click();
        const dialog = page.getByRole('dialog', { name: 'Bulk hide' });
        const confirm = dialog.getByRole('button', {
          name: 'Hide selected comments',
        });
        await dialog.getByText(/replies/).waitFor();
        expect(await dialog.getByRole('checkbox').count()).toBe(2);
        const other = dialog.getByRole('checkbox', {
          name: /alex.*Other seats/,
        });
        await other.uncheck();
        await dialog.getByRole('checkbox', { name: /Last seats/ }).uncheck();
        expect(await confirm.isDisabled()).toBe(true);
        await other.check();
        expect(await confirm.isEnabled()).toBe(true);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        expect(await hide.evaluate((el) => el === document.activeElement)).toBe(
          true
        );
        await page.getByText('3 / 3 selected').waitFor();
        expect(writes).toEqual([]);
        await hide.click();
        await dialog.getByRole('checkbox', { name: /Last seats/ }).uncheck();
        await confirm.click();
        await page.getByText('Hidden 1 · Failed 0 · Skipped 0').waitFor();
        expect(writes).toEqual(['102?hide=true']);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'keeps cross-page Select all ineligible and stops counting a hidden exclusion with pages still unloaded',
    async () => {
      const { shop, deliver } = await open();
      await deliver(
        ...Array.from({ length: 51 }, (_, i) => ({
          id: String(100 + i),
          text: 'Seats ' + (100 + i),
        }))
      );
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('Select discussions').click();
        const item = page.getByRole('checkbox', { name: /Seats 150/ });
        await item.check();
        expect(await button('Bulk hide').isEnabled()).toBe(true);
        const master = page.getByRole('checkbox', { name: 'Select all' });
        await master.check();
        expect(await button('Bulk hide').count()).toBe(0);
        await item.uncheck();
        expect(await button('Bulk hide').count()).toBe(0);
        await page.getByText('50 / 51 selected').waitFor();
        await deliver({ id: '150', verb: 'hide' });
        await page.getByText('50 / 50 selected').waitFor();
        expect(await master.isChecked()).toBe(true);
        expect(await button('Bulk hide').count()).toBe(0);
        await deliver({ id: '150', verb: 'unhide', text: 'Seats 150' });
        await page.getByText('50 / 51 selected').waitFor();
        expect(await item.isChecked()).toBe(false);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it('prevents overlapping confirmations or a fresh preview from replaying a hide with an uncertain outcome', async () => {
    const { deliver, preview, confirm, writes, provider } = await open();
    await deliver({ id: '101' });
    const { targets } = await (await preview([choice('101')])).json();
    const second = { key: randomUUID() };
    const nextReview = async () =>
      (await preview([choice('101')], second)).json();
    const { targets: concurrent } = await nextReview();
    let overlapping;
    provider.write = async () => {
      if (writes.length === 1)
        overlapping = await (await confirm(concurrent, second)).json();
      throw Error('response lost');
    };
    expect(await (await confirm(targets)).json()).toEqual({
      hidden: 0,
      skipped: 0,
      failed: 1,
    });
    expect(overlapping).toEqual({ hidden: 0, skipped: 1, failed: 0 });
    expect(await nextReview()).toEqual({ targets: [] });
    expect(writes).toEqual(['101?hide=true']);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'shows an empty By post preview for a channel match and the image placeholder for a visitor',
    async () => {
      const { shop, deliver, account, writes } = await open();
      await deliver(
        { id: '101', from: { id: account }, text: 'House rules' },
        {
          id: '102',
          text: '',
          attachments: [
            { type: 'image', url: 'https://example.invalid/a.jpg' },
          ],
        }
      );
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('By post').click();
        await button('View comments on this post').click();
        await button('Select discussions').click();
        await page.getByRole('checkbox', { name: /House rules/ }).check();
        const dialog = page.getByRole('dialog', { name: 'Bulk hide' });
        await button('Bulk hide').click();
        await dialog.getByText('No selected comments can be hidden.').waitFor();
        expect(
          await dialog
            .getByRole('button', { name: 'Hide selected comments' })
            .isDisabled()
        ).toBe(true);
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await dialog.waitFor({ state: 'detached' });
        await page.getByRole('checkbox', { name: 'Select all' }).check();
        await button('Bulk hide').click();
        await dialog.getByRole('checkbox', { name: /alex.*Image/ }).waitFor();
        expect(await dialog.getByRole('checkbox').count()).toBe(1);
        expect(writes).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it('honors a provider cooldown without retrying or sending another hide', async () => {
    const { deliver, preview, confirm, writes, provider } = await open();
    await deliver({ id: '101' }, { id: '102' });
    const { targets } = await (
      await preview([choice('101'), choice('102')])
    ).json();
    provider.write = async () =>
      Response.json(
        { error: { code: 17 } },
        { status: 429, headers: { 'retry-after': '60' } }
      );
    expect(await (await confirm(targets)).json()).toEqual({
      hidden: 0,
      skipped: 0,
      failed: 2,
    });
    expect(writes).toEqual(['101?hide=true']);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'confirms 50 manual choices from three loaded pages and reports the eight newly hidden targets separately',
    async () => {
      const { shop, deliver, writes } = await open();
      await deliver(
        ...Array.from({ length: 51 }, (_, i) => ({
          id: String(100 + i),
          text: 'Seat number ' + (100 + i),
        }))
      );
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('Select discussions').click();
        for (let id = 150; id > 100; id--) {
          await page
            .getByRole('checkbox', { name: new RegExp('Seat number ' + id) })
            .check();
        }
        await page.getByText('50 / 51 selected').waitFor();
        await button('Bulk hide').click();
        const dialog = page.getByRole('dialog', { name: 'Bulk hide' });
        await dialog.waitFor();
        expect(await dialog.getByRole('checkbox').count()).toBe(50);
        await deliver(
          ...Array.from({ length: 8 }, (_, i) => ({
            id: String(150 - i),
            verb: 'hide',
          }))
        );
        await dialog
          .getByRole('button', { name: 'Hide selected comments' })
          .click();
        await page
          .getByText('Hidden 42 · Failed 0 · Skipped 8')
          .waitFor({ timeout: 20000 });
        expect(writes.sort()).toEqual(
          Array.from({ length: 42 }, (_, i) => String(101 + i) + '?hide=true')
        );
      } finally {
        await browser.close();
      }
    },
    60000
  );

  it('rejects missing, forged or repeated approvals and cannot move a preview into a different filter or binding', async () => {
    const { preview, deliver, confirm, requests, writes } = await open();
    await deliver({ id: '101' });
    const { targets } = await (await preview([choice('101')])).json();
    requests.length = 0;
    expect((await confirm([])).status).toBe(400);
    expect((await confirm([...targets, ...targets])).status).toBe(400);
    expect(
      (await confirm([{ reference: targets[0].reference + 'x' }])).status
    ).toBe(400);
    expect((await confirm(targets, { query: { q: 'seats' } })).status).toBe(
      400
    );
    expect((await confirm(targets, { generation: 'stale' })).status).toBe(403);
    expect(requests).toEqual([]);
    const other = await open();
    expect((await other.confirm(targets)).ok).toBe(false);
    expect(writes).toEqual([]);
    expect(other.writes).toEqual([]);
  });

  it('does not assume a dated visitor is the last match when an undated channel message could be newer', async () => {
    const { preview, deliver, account } = await open();
    await deliver({ id: '101' });
    await deliver({
      id: '102',
      parent_id: '101',
      timestamp: undefined,
      from: { id: account },
    });
    expect(await (await preview([choice('101')])).json()).toEqual({
      targets: [],
    });
  });
});
