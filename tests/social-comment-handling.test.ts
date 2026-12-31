import 'reflect-metadata';
import { buildCommentFixture, openComments } from './social-comment-ui';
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
import { graph, instagram, startComments } from './social-comment-harness';

describe.runIf(!!dmDatabase)('Shared discussion handling', () => {
  let inbox: InboxHarness;
  let next = Date.now();
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-handling');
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
    const requests = graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: account };
      if (pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
    });
    const teammate = await inbox.workspace();
    const userId = teammate.member.id;
    const membership = await inbox.db.userOrganization.create({
      data: { userId, organizationId: shop.organization.id },
    });
    const colleague = { ...shop.headers, auth: teammate.headers.auth };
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
                  text: 'Delivery?',
                  timestamp: '2026-05-01T10:00:00Z',
                  from: { id: '555' },
                  media: { id: '800', caption: 'Sale', owner: { id: account } },
                  ...value,
                },
              })),
            },
          ],
        },
        'instagram-standalone',
        'local-handling'
      );
    const rows = async (headers = shop.headers, query = '') => {
      const response = await shop.http(shop.path + 'discussions' + query, {
        headers,
      });
      expect(response.status).toBe(200);
      return (await response.json()).rows;
    };
    const change = (body: object, headers = shop.headers) =>
      shop.http(shop.path + 'handling', {
        headers: { ...headers, 'content-type': 'application/json' },
        method: 'POST',
        body: JSON.stringify(body),
      });
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    return {
      account,
      shop,
      userId,
      colleague,
      membership,
      deliver,
      requests,
      rows,
      change,
    };
  }

  it('continues when the previous page boundary is handled by a teammate', async () => {
    const { shop, rows, change, colleague, deliver } = await open();
    await deliver(
      ...Array.from({ length: 22 }, (_, i) => ({ id: String(100 + i) }))
    );
    const { generation } = (await rows())[0].handling;
    const page = '?generation=' + generation + '&handling=unhandled';
    const first = await (
      await shop.http(shop.path + 'discussions' + page)
    ).json();
    expect(first.rows.length).toBe(20);
    const more = page + '&cursor=' + encodeURIComponent(first.cursor);
    const rest = (await rows(undefined, more)).map((r: any) => r.id);
    expect(rest).toHaveLength(2);
    const edge = first.rows.at(-1);
    expect(
      await (
        await change(
          {
            generation,
            discussionId: edge.id,
            handled: true,
            lastSeenVisitorCommentId: edge.handling.lastSeenVisitorCommentId,
          },
          colleague
        )
      ).json()
    ).toMatchObject({ changed: 1 });
    const continued = (await rows(undefined, more)).map((r: any) => r.id);
    expect(continued).toEqual(rest);
  });

  it('an older webhook delivered late does not roll back latest visitor', async () => {
    const { rows, deliver, change } = await open();
    await deliver({ id: '901' });
    await deliver({
      id: '903',
      parent_id: '901',
      timestamp: '2026-05-01T10:05:00Z',
    });
    const [first] = await rows();
    expect(first.handling.lastSeenVisitorCommentId).toBe('903');
    expect(
      (
        await change({
          generation: first.handling.generation,
          discussionId: first.id,
          lastSeenVisitorCommentId: '903',
          handled: true,
        })
      ).ok
    ).toBe(true);
    await deliver({
      id: '902',
      parent_id: '901',
      timestamp: '2026-05-01T10:03:00Z',
    });
    const [current] = await rows();
    expect(current.handling).toMatchObject({
      handled: true,
      lastSeenVisitorCommentId: '903',
    });
  });

  it.each(['detail lookup', 'later signed delivery'])(
    'orders incomplete visitor deliveries by the original publication from the %s',
    async (source) => {
      const { account, rows, change, deliver } = await open();
      await deliver(
        { id: '901' },
        { id: '903', parent_id: '901', timestamp: '2026-05-01T10:05:00Z' }
      );
      const [{ handling }] = await rows();
      const completed = await change({
        generation: handling.generation,
        discussionId: '901',
        lastSeenVisitorCommentId: '903',
        handled: true,
      });
      expect(await completed.json()).toMatchObject({ changed: 1 });
      const publication = (id: string) =>
        id === '902' ? '2026-05-01T10:03:00Z' : '2026-05-01T10:06:00Z';
      const details = graph(({ pathname }) => {
        if (pathname.endsWith('/me')) return { user_id: account };
        if (pathname.endsWith('/subscribed_apps'))
          return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
        const id = pathname.split('/').at(-1)!;
        return {
          id,
          parent_id: '901',
          from: { id: '555' },
          text: 'Follow-up',
          timestamp: source === 'detail lookup' ? publication(id) : undefined,
        };
      });
      const incomplete = async (id: string) => {
        const reply = { id, parent_id: '901' };
        await deliver({ ...reply, timestamp: undefined });
        if (source === 'later signed delivery') {
          expect(await rows()).toMatchObject([
            { handling: { handled: true, lastSeenVisitorCommentId: '903' } },
          ]);
          await deliver({ ...reply, timestamp: publication(id) });
        }
      };
      await incomplete('902');
      expect(await rows()).toMatchObject([
        { handling: { handled: true, lastSeenVisitorCommentId: '903' } },
      ]);
      await incomplete('904');
      expect(await rows()).toMatchObject([
        { handling: { handled: false, lastSeenVisitorCommentId: '904' } },
      ]);
      expect(
        details.filter(({ pathname }) => /\/(902|904)$/.test(pathname))
      ).toHaveLength(2);
    }
  );

  it('shares completion and restoration, credits the acting member and counts transitions only', async () => {
    const { shop, userId, colleague, deliver, requests, rows, change } =
      await open();
    await deliver({ id: '901' });
    const [first] = await rows();
    expect(first.handling).toMatchObject({
      handled: false,
      canManage: true,
      lastSeenVisitorCommentId: '901',
      unhandledSince: expect.any(String),
    });
    const complete = {
      generation: first.handling.generation,
      discussionId: first.id,
      handled: true,
      lastSeenVisitorCommentId: '901',
    };
    requests.length = 0;
    expect(await (await change(complete, colleague)).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
    expect(await (await change(complete)).json()).toEqual({
      changed: 0,
      skipped: 0,
    });
    expect(requests).toEqual([]);
    expect(await rows()).toMatchObject([
      {
        handling: {
          handled: true,
          changedBy: userId,
          changedAt: expect.any(String),
          unhandledSince: null,
        },
      },
    ]);
    const restore = {
      generation: first.handling.generation,
      discussionId: first.id,
      handled: false,
    };
    requests.length = 0;
    expect(await (await change(restore)).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
    expect(requests).toEqual([]);
    const [current] = await rows(colleague);
    expect(current.handling).toMatchObject({
      handled: false,
      changedBy: shop.member.id,
    });
    expect(Date.parse(current.handling.unhandledSince)).toBeGreaterThan(
      Date.parse(first.handling.unhandledSince)
    );
  });

  it('rejects a stale completion and reopens for the same visitor on either side of the atomic change', async () => {
    const { rows, change, deliver } = await open();
    await deliver({ id: '901' });
    const [first] = await rows();
    const complete = (lastSeenVisitorCommentId: string) =>
      change({
        generation: first.handling.generation,
        discussionId: '901',
        handled: true,
        lastSeenVisitorCommentId,
      });
    const reply = (id: string) =>
      deliver({ id, parent_id: '901', text: 'And today?' });
    await reply('102');
    expect(await (await complete('901')).json()).toEqual({
      changed: 0,
      skipped: 1,
    });
    expect(await rows()).toMatchObject([
      {
        handling: {
          handled: false,
          lastSeenVisitorCommentId: '102',
          unhandledSince: first.handling.unhandledSince,
        },
      },
    ]);
    expect(await (await complete('102')).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
    await reply('101');
    const [again] = await rows();
    expect(again.handling).toMatchObject({
      handled: false,
      changedBy: null,
      lastSeenVisitorCommentId: '101',
    });
    expect(Date.parse(again.handling.unhandledSince)).toBeGreaterThan(
      Date.parse(first.handling.unhandledSince)
    );
    await Promise.all([complete('101'), reply('100')]);
    expect(await rows()).toMatchObject([
      { handling: { handled: false, lastSeenVisitorCommentId: '100' } },
    ]);
  });

  it('allows null only for confirmed absence, never for unknown ownership or missing history', async () => {
    const { account, rows, change, deliver } = await open();
    await deliver(
      { id: '901', from: { id: account } },
      { id: '902', from: { id: account }, replies_count: 1 },
      { id: '903', from: null, replies_count: 0 },
      { id: '9040', parent_id: '904', from: { id: account } }
    );
    await deliver({ id: '904', from: { id: account }, replies_count: 0 });
    const list = await rows();
    const byId = (id: string) => list.find((row: any) => row.id === id);
    const own = byId('901');
    const missingReply = byId('902');
    const unknown = byId('903');
    const incomplete = byId('904');
    expect(own.handling.lastSeenVisitorCommentId).toBeNull();
    const complete = (discussionId: string) =>
      change({
        generation: own.handling.generation,
        discussionId,
        handled: true,
        lastSeenVisitorCommentId: null,
      });
    for (const row of [unknown, missingReply, incomplete]) {
      expect(row.handling.lastSeenVisitorCommentId).toBeUndefined();
      expect(await (await complete(row.id)).json()).toEqual({
        changed: 0,
        skipped: 1,
      });
    }
    expect(await (await complete(own.id)).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
  });

  it('retains early visitor replies while ignoring duplicates, hidden follow-ups, unknown authors and channel messages', async () => {
    const { account, rows, change, deliver } = await open();
    const reply = {
      id: '111',
      parent_id: '901',
      timestamp: '2026-05-01T10:05:00Z',
    };
    await deliver(reply, { id: '901' });
    const [first] = await rows();
    expect(first.handling.lastSeenVisitorCommentId).toBe('111');
    const body = {
      generation: first.handling.generation,
      discussionId: first.id,
      handled: true,
      lastSeenVisitorCommentId: '111',
    };
    expect(await (await change(body)).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
    await deliver(
      { ...reply, text: 'Edited' },
      { ...reply, id: '112', from: { id: account } },
      { ...reply, id: '113', from: { name: 'Visitor' } },
      { ...reply, id: '114', hidden: true },
      { ...reply, id: '114', verb: 'unhide' },
      { ...reply, id: '114' }
    );
    expect(await rows()).toMatchObject([
      { handling: { handled: true, lastSeenVisitorCommentId: '111' } },
    ]);
  });

  it('filters archive pages before pagination and revalidates membership without platform requests', async () => {
    const { shop, requests, rows, change, deliver, colleague } = await open();
    await deliver(
      ...Array.from({ length: 22 }, (_, i) => ({ id: String(100 + i) }))
    );
    const [first] = await rows();
    const { generation } = first.handling;
    requests.length = 0;
    const read = (handling: string) =>
      rows(colleague, '?generation=' + generation + '&handling=' + handling);
    const complete = {
      generation,
      discussionId: '100',
      handled: true,
      lastSeenVisitorCommentId: '100',
    };
    expect(await (await change(complete)).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
    expect(await read('handled')).toMatchObject([{ id: '100' }]);
    const unhandled = await shop.http(
      shop.path + 'discussions?generation=' + generation + '&handling=unhandled'
    );
    const { cursor } = await unhandled.json();
    expect(cursor).toBeTruthy();
    const continuation = '&cursor=' + encodeURIComponent(cursor);
    expect(await read('unhandled' + continuation)).toMatchObject([
      { id: '101' },
    ]);
    expect(
      (
        await shop.http(
          shop.path +
            'discussions?generation=' +
            generation +
            '&handling=handled' +
            continuation
        )
      ).status
    ).toBe(400);
    expect(requests).toEqual([]);
  });

  it('rechecks access after opening and rejects a foreign channel, a collaborator and a revoked member', async () => {
    const { shop, colleague, membership, rows, change, deliver } = await open();
    await deliver(
      {
        id: '900',
        media: { id: '804', caption: 'Collab', owner: { id: '711' } },
      },
      { id: '901' }
    );
    const [owned, collab] = await rows(colleague);
    expect(collab.handling.canManage).toBe(false);
    const complete = (discussionId: string) => ({
      discussionId,
      generation: owned.handling.generation,
      handled: true,
      lastSeenVisitorCommentId: discussionId,
    });
    expect((await change(complete('900'))).status).toBe(403);
    await inbox.db.userOrganization.update({
      where: { id: membership.id },
      data: { disabled: true },
    });
    expect((await change(complete('901'), colleague)).status).toBe(403);
    const readOnly = graph(() => new Response('', { status: 503 }));
    await shop.http(shop.path + 'capabilities');
    expect((await rows())[0].handling.canManage).toBe(false);
    readOnly.length = 0;
    expect((await change(complete('901'))).status).toBe(403);
    expect(readOnly).toEqual([]);

    const other = await open();
    await other.deliver({ id: '901' });
    expect((await other.change(complete('901'))).status).toBe(403);
    expect((await other.change(complete('901'), shop.headers)).status).toBe(
      403
    );
    expect((await other.rows())[0].handling.handled).toBe(false);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'updates both members’ filtered lists in real time and explains a raced completion',
    async () => {
      const { chromium } = await import('playwright');
      const { bundle } = await buildCommentFixture();
      const browser = await chromium.launch({
        executablePath: process.env.CHROME_PATH,
      });
      try {
        const { shop, colleague, requests, deliver } = await open();
        await deliver({ id: '901' });
        const visit = async (headers: typeof shop.headers) => {
          const page = await browser.newPage();
          page.setDefaultTimeout(4000);
          await page.route('**/*', (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== inbox.base) return route.abort();
            if (url.pathname === '/')
              return route.fulfill({
                contentType: 'text/html',
                body: '<!doctype html><div id="root"></div>',
              });
            return route.continue();
          });
          await page.goto(inbox.base);
          await page.evaluate((headers) => {
            sessionStorage.setItem('auth', headers.auth);
            sessionStorage.setItem('showorg', headers.showorg);
          }, headers);
          await page.addScriptTag({ content: bundle.outputFiles[0].text });
          const button = (name: string) =>
            page.getByRole('button', { name, exact: true });
          await page
            .getByRole('combobox', { name: 'Handling status' })
            .selectOption('unhandled');
          const row = page.getByRole('button', { name: /Delivery\?/ });
          await row.waitFor();
          return { page, button, row };
        };
        const a = await visit(shop.headers);
        const b = await visit(colleague);
        requests.length = 0;
        await a.row.click();
        await a.button('Mark as handled').click();
        for (const { row } of [a, b]) await row.waitFor({ state: 'detached' });
        await b.page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('handled');
        await b.row.click();
        await b.button('Mark as unhandled').click();
        await b.row.waitFor({ state: 'detached' });
        await b.page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('unhandled');
        await a.row.click();
        await a.button('Mark as handled').click();
        await b.row.waitFor({ state: 'detached' });
        await deliver({ id: '900', parent_id: '901', text: 'How soon?' });
        for (const { row } of [a, b]) await row.waitFor();
        await b.row.click();
        await b.page.route(
          '**/handling',
          async (route) => {
            await deliver({ id: '899', parent_id: '901', text: 'Any update?' });
            await route.continue();
          },
          { times: 1 }
        );
        await b.button('Mark as handled').click();
        await b.page
          .getByText(
            'A new visitor comment arrived. Review it before marking this discussion as handled.'
          )
          .waitFor();
        await b.page.getByText('Any update?').waitFor();
        expect(await a.row.isVisible()).toBe(true);
        expect(requests).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it('refreshes the rest of an expanded thread after handling without a provider call', async () => {
    const { shop, requests, rows, change, deliver } = await open();
    await deliver(
      { id: '901' },
      ...Array.from({ length: 21 }, (_, i) => ({
        id: String(100 + i),
        parent_id: '901',
      }))
    );
    const [first] = await rows();
    const { generation, lastSeenVisitorCommentId } = first.handling;
    expect(lastSeenVisitorCommentId).toBe('120');
    requests.length = 0;
    expect(
      await (
        await change({
          discussionId: first.id,
          generation,
          handled: true,
          lastSeenVisitorCommentId,
        })
      ).json()
    ).toMatchObject({ changed: 1 });
    const result = await shop.http(
      shop.path +
        'replies?generation=' +
        generation +
        '&cursor=' +
        encodeURIComponent(first.replyCursor)
    );
    expect(await result.json()).toMatchObject({ rows: [{ id: '120' }] });
    expect(requests).toEqual([]);
  });

  it('waits for missing author evidence from a webhook detail read and applies the visitor once', async () => {
    const { account, rows, change, deliver } = await open();
    await deliver({ id: '901' });
    const [first] = await rows();
    const complete = async (lastSeenVisitorCommentId: string) => {
      const result = await change({
        generation: first.handling.generation,
        handled: true,
        discussionId: first.id,
        lastSeenVisitorCommentId,
      });
      expect(await result.json()).toEqual({ changed: 1, skipped: 0 });
    };
    await complete('901');
    graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: account };
      if (pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
      if (pathname.endsWith('/902'))
        return {
          id: '902',
          from: { id: '555' },
          text: 'Follow-up',
          timestamp: '2026-05-01T11:00:00Z',
          parent_id: '901',
        };
    });
    const incomplete = {
      id: '902',
      parent_id: '901',
      from: null,
      timestamp: undefined,
    };
    await deliver(incomplete);
    expect(await rows()).toMatchObject([
      { handling: { handled: false, lastSeenVisitorCommentId: '902' } },
    ]);
    await complete('902');
    await deliver(incomplete);
    expect(await rows()).toMatchObject([
      { handling: { handled: true, lastSeenVisitorCommentId: '902' } },
    ]);
  });

  it('seeds the displayed visitor ID when a detail read identifies an initially unknown root', async () => {
    const { account, rows, deliver } = await open();
    graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: account };
      if (pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
      if (pathname.endsWith('/901'))
        return {
          id: '901',
          from: { id: '555' },
          text: 'Is this open?',
          timestamp: '2026-05-01T11:00:00Z',
        };
    });
    await deliver({ id: '901', from: null, timestamp: undefined });
    expect(await rows()).toMatchObject([
      { handling: { handled: false, lastSeenVisitorCommentId: '901' } },
    ]);
  });

  it('finishes a manual subset once, skipping only the same visitor’s newer question', async () => {
    const { shop, requests, colleague, rows, deliver, change } = await open();
    await deliver({ id: '901' }, { id: '902' }, { id: '903' }, { id: '904' });
    const [first] = await rows();
    const { generation } = first.handling;
    const items = ['901', '902', '903'].map((discussionId) => ({
      discussionId,
      lastSeenVisitorCommentId: discussionId,
    }));
    await deliver({ id: '910', parent_id: '902', text: 'And tomorrow?' });
    requests.length = 0;
    const result = await change({ generation, items, handled: true });
    expect(result.status).toBe(201);
    expect(await result.json()).toEqual({ changed: 2, skipped: 1 });
    for (const headers of [shop.headers, colleague]) {
      const remaining = await rows(
        headers,
        '?generation=' + generation + '&handling=unhandled'
      );
      expect(remaining.map((row: { id: string }) => row.id).sort()).toEqual([
        '902',
        '904',
      ]);
    }
    expect(requests).toEqual([]);
  });

  it('rejects ambiguous choices, rechecks membership and restores without comparing visitor IDs', async () => {
    const { requests, colleague, membership, rows, deliver, change } =
      await open();
    await deliver({ id: '901' }, { id: '902' }, { id: '903' });
    const [first] = await rows();
    const { generation } = first.handling;
    const a = { discussionId: '901', lastSeenVisitorCommentId: '901' };
    const b = { discussionId: '902', lastSeenVisitorCommentId: '902' };
    const subset = { generation, handled: true, items: [a, b] };
    requests.length = 0;
    for (const payload of [
      { ...subset, items: [a, { ...a, lastSeenVisitorCommentId: '903' }] },
      { ...subset, items: [] },
      { ...subset, discussionId: '903' },
      { ...subset, allMatching: true },
    ])
      expect((await change(payload)).status).toBe(400);
    await inbox.db.userOrganization.update({
      where: { id: membership.id },
      data: { disabled: true },
    });
    expect((await change(subset, colleague)).status).toBe(403);
    expect(await (await change(subset)).json()).toEqual({
      changed: 2,
      skipped: 0,
    });
    expect(await (await change(subset)).json()).toEqual({
      changed: 0,
      skipped: 0,
    });
    const restored = await change({
      ...subset,
      handled: false,
      items: [
        { discussionId: '901' },
        { ...b, lastSeenVisitorCommentId: 'earlier' },
        { discussionId: '903' },
      ],
    });
    expect(await restored.json()).toEqual({ changed: 2, skipped: 0 });
    expect(
      await rows(undefined, '?generation=' + generation + '&handling=handled')
    ).toEqual([]);
    expect(requests).toEqual([]);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'keeps individual choices across pages and live updates until reselected',
    async () => {
      const { shop, requests, deliver } = await open();
      await deliver(
        ...Array.from({ length: 22 }, (_, i) => ({
          id: String(100 + i),
          text: 'Order ' + (100 + i),
        }))
      );
      const { browser, page } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const item = (name: RegExp) => page.getByRole('checkbox', { name });
        const submissions: string[] = [];
        page.on('request', (request) => {
          if (request.url().endsWith('/handling'))
            submissions.push(request.method());
        });
        await page.getByRole('button', { name: /Order 121/ }).click();
        await button('Select discussions').click();
        // Multi-select keeps the current discussion readable on desktop.
        await page
          .getByRole('article')
          .filter({ hasText: 'Order 121' })
          .waitFor();
        requests.length = 0;
        expect(await button('Mark as handled').isDisabled()).toBe(true);
        expect(await button('Mark as unhandled').isDisabled()).toBe(true);
        expect(await page.getByText(/selected/).count()).toBe(0);
        await item(/Order 121/).press('Space');
        await page.getByText('1 / 22 selected').waitFor();
        await page.getByText('Order 120', { exact: true }).click();
        await item(/Order 102/).scrollIntoViewIfNeeded();
        await item(/Order 100/).click();
        await page.getByText('3 / 22 selected').waitFor();
        await deliver({
          id: '500',
          text: 'Still available?',
          parent_id: '121',
          timestamp: '2026-05-01T10:05:00Z',
        });
        await item(/Still available/).waitFor();
        expect(await item(/Still available/).isChecked()).toBe(true);
        await button('Mark as handled').click();
        await page.getByText('2 discussions updated.').waitFor();
        await page
          .getByText(
            '1 discussion skipped. Review the latest visitor comments.'
          )
          .waitFor();
        expect(submissions).toEqual(['POST']);
        await item(/Still available/).uncheck();
        await item(/Still available/).check();
        await button('Mark as handled').click();
        await page.getByText('1 discussion updated.').waitFor();
        expect(submissions).toEqual(['POST', 'POST']);
        await button('Cancel').click();
        await page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('handled');
        await page.getByText('3 results').waitFor();
        expect(requests).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'selects only roots in a narrow post, restores its draft and resets selection on a sort',
    async () => {
      const { shop, requests, deliver } = await open();
      await deliver(
        { id: '101', text: 'Delivery?' },
        { id: '102', text: 'Same day?', parent_id: '101' },
        { id: '103', text: 'Shipping?' },
        { id: '104', text: 'Pickup?' }
      );
      const { browser, page } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const region = page.getByRole('region', { name: 'Comments' });
        await page.setViewportSize({ width: 375, height: 812 });
        await button('Select discussions').waitFor();
        requests.length = 0;
        await button('By post').click();
        await button('View comments on this post').click();
        const editor = region.getByRole('textbox', { name: 'New comment' });
        await editor.fill('Keep it');
        const summary = region.getByRole('heading', { name: 'Sale' });
        await summary.waitFor();
        await button('Select discussions').click();
        expect(await editor.isVisible()).toBe(false);
        expect(await summary.isVisible()).toBe(false);
        const root = region.getByRole('checkbox', { name: /Delivery/ });
        await root.press('Space');
        await region.getByText('1 / 3 selected').waitFor();
        expect(
          await region.getByRole('checkbox', { name: /Same day/ }).count()
        ).toBe(0);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBe(375);
        await button('Cancel').click();
        expect(await editor.inputValue()).toBe('Keep it');
        await summary.waitFor();
        await button('Select discussions').click();
        await root.check();
        await region
          .getByRole('combobox', { name: 'Comment order' })
          .selectOption('oldest');
        await button('Select discussions').click();
        expect(await root.isChecked()).toBe(false);
        await root.check();
        await button('Mark as handled').click();
        await region.getByText('1 discussion updated.').waitFor();
        await button('Mark as unhandled').click();
        await region.getByText('1 discussion updated.').waitFor();
        expect(requests).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'keeps a shrinking Unhandled list manual and drops completed choices from its count',
    async () => {
      const { shop, colleague, deliver, rows, change, requests } = await open();
      await deliver(
        { id: '101', text: 'White' },
        { id: '102', text: 'Blue' },
        { id: '103', text: 'Red' }
      );
      const [first] = await rows();
      const { browser, page } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const item = (name: RegExp) => page.getByRole('checkbox', { name });
        await page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('unhandled');
        await button('Select discussions').click();
        requests.length = 0;
        await item(/White/).check();
        await item(/Blue/).check();
        await page.getByText('2 / 3 selected').waitFor();
        await change(
          {
            generation: first.handling.generation,
            discussionId: '103',
            handled: true,
            lastSeenVisitorCommentId: '103',
          },
          colleague
        );
        await page.getByText('2 / 2 selected').waitFor();
        await deliver(
          { id: '104', text: 'Green' },
          {
            id: '105',
            text: 'Which shade?',
            parent_id: '101',
            timestamp: '2026-05-01T11:00:00Z',
          }
        );
        await item(/Which shade/).waitFor();
        expect(await item(/Green/).isChecked()).toBe(false);
        await button('Mark as handled').click();
        await item(/Blue/).waitFor({ state: 'detached' });
        await page.getByText('1 / 2 selected').waitFor();
        expect(await item(/Which shade/).isChecked()).toBe(true);
        await button('Cancel').click();
        await button('Clear filters').click();
        await page.getByText('4 results').waitFor();
        expect(requests).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it('changes current distinct matches across every page except exclusions without reading the platform', async () => {
    const { rows, deliver, requests, change, userId, colleague } = await open();
    await deliver(
      ...Array.from({ length: 21 }, (_, i) => ({ id: String(100 + i) })),
      { id: '500', text: 'Other' }
    );
    const [first] = await rows();
    const { generation } = first.handling;
    const selection = {
      generation,
      handled: true,
      allMatching: true,
      excludedIds: ['101'],
      view: 'list',
      query: { q: 'delivery', handling: 'unhandled' },
    };
    await deliver(
      { id: '121' },
      { id: '901', parent_id: '101' },
      { id: '902', parent_id: '100' },
      { id: '903', parent_id: '100' }
    );
    requests.length = 0;
    const response = await change(selection, colleague);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ changed: 21, skipped: 0 });
    expect(await (await change(selection)).json()).toEqual({
      changed: 0,
      skipped: 0,
    });
    const read = (filter: string) =>
      rows(undefined, '?generation=' + generation + '&' + filter);
    expect(await read('handling=unhandled')).toMatchObject([
      { id: '500' },
      { id: '101' },
    ]);
    expect((await read('handling=handled'))[0]).toMatchObject({
      id: '121',
      handling: { changedBy: userId, unhandledSince: null },
    });
    const restored = await change({
      ...selection,
      handled: false,
      query: { handling: 'handled' },
      excludedIds: ['121'],
    });
    expect(await restored.json()).toEqual({ changed: 20, skipped: 0 });
    expect(await read('handling=handled')).toMatchObject([{ id: '121' }]);
    expect(
      (await read('handling=unhandled&q=delivery'))[0].handling.unhandledSince
    ).toEqual(expect.any(String));
    expect(requests).toEqual([]);
  });

  it('rejects ambiguous query-wide writes and incomplete scopes even when the requested post is covered', async () => {
    const { change, rows, requests, membership, colleague, deliver } =
      await open();
    await deliver({ id: '901' });
    const [first] = await rows();
    const { generation } = first.handling;
    const selection = {
      generation,
      allMatching: true,
      excludedIds: [],
      view: 'detail',
      post: '800',
      query: { q: 'sale' },
      handled: true,
    };
    requests.length = 0;
    for (const invalid of [
      { query: { cursor: 'later' } },
      { query: { sort: 'waiting' } },
      { query: { handling: 'invalid' } },
      { query: undefined },
      { post: undefined },
      { view: 'list' },
      { excludedIds: ['901', '901'] },
      { items: [{ discussionId: '901' }] },
      { lastSeenVisitorCommentId: '901' },
    ])
      expect((await change({ ...selection, ...invalid })).status).toBe(400);
    await inbox.db.userOrganization.update({
      where: { id: membership.id },
      data: { disabled: true },
    });
    expect((await change(selection, colleague)).status).toBe(403);
    await inbox.db.socialCommentArchive.update({
      where: { generation },
      data: { coveredPosts: ['800'] },
    });
    expect((await change(selection)).status).toBe(403);
    expect(await rows(undefined, '?generation=' + generation)).toMatchObject([
      { id: '901', handling: { handled: false } },
    ]);
    expect(requests).toEqual([]);
  });

  it('counts only manageable matches for selection and cannot include a collaborator or a different post', async () => {
    const { shop, account, rows, change, deliver, requests } = await open();
    await deliver(
      { id: '901' },
      {
        id: '902',
        media: { id: '801', caption: 'Sale', owner: { id: account } },
      },
      { id: '903', media: { id: '802', caption: 'Sale', owner: { id: '711' } } }
    );
    const page = await (await shop.http(shop.path + 'discussions')).json();
    expect(page).toMatchObject({ total: 3, selectableTotal: 2 });
    const selection = {
      generation: page.generation,
      handled: true,
      allMatching: true,
      excludedIds: [],
      query: { q: 'Sale' },
      view: 'detail',
      post: '800',
    };
    requests.length = 0;
    expect(await (await change(selection)).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
    const list = { ...selection, view: 'list', post: undefined };
    expect(await (await change(list)).json()).toEqual({
      changed: 0,
      skipped: 0,
    });
    expect(await (await change({ ...list, query: {} })).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
    expect(
      await rows(
        undefined,
        '?generation=' + page.generation + '&handling=unhandled'
      )
    ).toMatchObject([{ id: '903' }]);
    expect(requests).toEqual([]);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'distinguishes 11 manual choices from all minus one, including individually checking every match',
    async () => {
      for (const mode of ['manual', 'master', 'every']) {
        const { shop, change, requests, deliver, rows } = await open();
        const items = Array.from({ length: 12 }, (_, i) => ({
          id: String(100 + i),
          text: 'Question ' + (100 + i),
        }));
        await deliver(...items);
        const [first] = await rows();
        const { generation } = first.handling;
        await change({
          generation,
          handled: true,
          items: items.slice(0, 3).map(({ id }) => ({
            discussionId: id,
            lastSeenVisitorCommentId: id,
          })),
        });
        const { browser, page } = await openComments(inbox, shop);
        try {
          const button = (name: string) =>
            page.getByRole('button', { name, exact: true });
          const master = page.getByRole('checkbox', {
            name: 'Select all',
            exact: true,
          });
          const item = (id: string) =>
            page.getByRole('checkbox', { name: new RegExp('Question ' + id) });
          const submissions: object[] = [];
          page.on('request', (request) => {
            if (request.url().endsWith('/handling'))
              submissions.push(request.postDataJSON());
          });
          await button('Select discussions').click();
          requests.length = 0;
          if (mode === 'master') await master.check();
          else
            for (const { id } of items) {
              if (mode !== 'manual' || id !== '111') await item(id).check();
            }
          if (mode !== 'manual') {
            expect(await master.isChecked()).toBe(true);
            await item('111').uncheck();
          }
          await page.getByText('11 / 12 selected').waitFor();
          expect(
            await master.evaluate(
              (input: HTMLInputElement) => input.indeterminate
            )
          ).toBe(true);
          await deliver({
            id: '201',
            parent_id: '103',
            text: 'Any update?',
            timestamp: '2026-05-01T11:00:00Z',
          });
          await page.getByRole('checkbox', { name: /Any update/ }).waitFor();
          await button('Mark as handled').click();
          const manual = mode === 'manual';
          await page
            .getByText(
              manual ? '7 discussions updated.' : '8 discussions updated.'
            )
            .waitFor();
          expect(await page.getByText(/discussion skipped/).count()).toBe(
            manual ? 1 : 0
          );
          expect(submissions).toHaveLength(1);
          if (!manual)
            expect(submissions[0]).toEqual({
              generation,
              handled: true,
              allMatching: true,
              excludedIds: ['111'],
              view: 'list',
              query: {},
            });
          const left = await rows(
            undefined,
            '?generation=' + generation + '&handling=unhandled'
          );
          expect(left.map(({ id }: { id: string }) => id).sort()).toEqual(
            manual ? ['103', '111'] : ['111']
          );
          expect(requests).toEqual([]);
        } finally {
          await browser.close();
        }
      }
    },
    60000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'confirms across pages even with one left, respects live exclusions and forgets a fully cleared selection',
    async () => {
      const { shop, requests, deliver, rows } = await open();
      await deliver(
        ...Array.from({ length: 21 }, (_, i) => ({
          id: String(100 + i),
          text: 'Question ' + (100 + i),
        }))
      );
      const { browser, page } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const master = page.getByRole('checkbox', {
          name: 'Select all',
          exact: true,
        });
        const item = (id: number) =>
          page.getByRole('checkbox', { name: new RegExp('Question ' + id) });
        const submissions: object[] = [];
        page.on('request', (request) => {
          if (request.url().endsWith('/handling'))
            submissions.push(request.postDataJSON());
        });
        await button('Select discussions').click();
        requests.length = 0;
        for (let id = 120; id > 100; id--) await item(id).check();
        await page.getByText('20 / 21 selected').waitFor();
        expect(
          await master.evaluate(
            (input: HTMLInputElement) => input.indeterminate
          )
        ).toBe(true);
        await item(100).check();
        expect(await master.isChecked()).toBe(true);
        await item(100).uncheck();
        await deliver(
          { id: '121', text: 'Question 121' },
          {
            id: '200',
            parent_id: '100',
            text: 'New details',
            timestamp: '2026-05-01T11:00:00Z',
          }
        );
        await page.getByText('21 / 22 selected').waitFor();
        expect(await item(121).isChecked()).toBe(true);
        expect(await item(100).isChecked()).toBe(false);
        await item(100).check();
        await page.getByText('22 / 22 selected').waitFor();
        for (let id = 121; id > 100; id--) await item(id).uncheck();
        await page.getByText('1 / 22 selected').waitFor();
        await button('Mark as handled').click();
        const dialog = page.getByRole('dialog', { name: 'Mark as handled' });
        await dialog.getByText('1 / 22 selected').waitFor();
        await dialog.getByText(/New matches.*excluded discussions/).waitFor();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await dialog.waitFor({ state: 'detached' });
        expect(await item(100).isChecked()).toBe(true);
        expect(submissions).toEqual([]);
        await button('Mark as handled').click();
        await dialog.waitFor();
        await deliver({ id: '122', text: 'Question 122' });
        await dialog.getByText('2 / 23 selected').waitFor();
        await dialog.getByRole('button', { name: 'Mark as handled' }).click();
        await page.getByText('2 discussions updated.').waitFor();
        expect(submissions).toHaveLength(1);
        await item(122).uncheck();
        await item(100).uncheck();
        expect(await button('Mark as handled').isDisabled()).toBe(true);
        await deliver({ id: '123', text: 'Question 123' });
        await item(123).waitFor();
        expect(await item(123).isChecked()).toBe(false);
        expect(requests).toEqual([]);
        expect(await rows(undefined, '?handling=handled')).toMatchObject([
          { id: '100' },
          { id: '122' },
        ]);
      } finally {
        await browser.close();
      }
    },
    45000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'promotes one of one within the chosen post and filter, including a follow-up at submission',
    async () => {
      const { shop, deliver, rows, requests } = await open();
      await deliver(
        { id: '100', text: 'Pickup' },
        { id: '101', text: 'Delivery' }
      );
      const [first] = await rows();
      const { generation } = first.handling;
      const { browser, page } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('Select discussions').waitFor();
        requests.length = 0;
        await button('By post').click();
        await page
          .getByRole('searchbox', { name: 'Search posts, comments or authors' })
          .fill('Pickup');
        await button('View comments on this post').click();
        await button('Select discussions').click();
        await page.getByRole('checkbox', { name: /Pickup/ }).check();
        expect(
          await page.getByRole('checkbox', { name: 'Select all' }).isChecked()
        ).toBe(true);
        const submissions: object[] = [];
        await page.route(
          '**/handling',
          async (route) => {
            submissions.push(route.request().postDataJSON());
            await deliver({ id: '201', text: 'When?', parent_id: '100' });
            await route.continue();
          },
          { times: 1 }
        );
        await button('Mark as handled').click();
        await page.getByText('1 discussion updated.').waitFor();
        expect(submissions).toEqual([
          {
            generation,
            view: 'detail',
            post: '800',
            query: { q: 'Pickup' },
            allMatching: true,
            excludedIds: [],
            handled: true,
          },
        ]);
        expect(
          await rows(
            undefined,
            '?generation=' + generation + '&handling=unhandled'
          )
        ).toMatchObject([{ id: '101' }]);
        expect(requests).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    30000
  );
});
