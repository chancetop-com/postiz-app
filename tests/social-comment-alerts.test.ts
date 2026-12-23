import { openComments } from './social-comment-ui';
import 'reflect-metadata';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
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
import {
  graph,
  instagram,
  startComments,
  scheduleComments,
} from './social-comment-harness';

describe.runIf(!!dmDatabase)('Social comment bell', () => {
  let inbox: InboxHarness;
  let next = Date.now();
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-alerts');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', undefined);
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  async function open(answer?: (url: URL) => unknown) {
    const account = String(next++);
    const shop = await instagram(inbox, account);
    const requests = graph((url) => {
      if (url.pathname.endsWith('/me')) return { user_id: account };
      if (url.pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
      return answer?.(url);
    });
    const deliver = async (...values: object[]) => {
      const res = await inbox.deliver(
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
        'local-alerts'
      );
      expect(res.status).toBe(200);
    };
    const list = async (headers = shop.headers) => {
      const response = await shop.http('/notifications/list', { headers });
      expect(response.status).toBe(200);
      return (await response.json()).notifications;
    };
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    requests.length = 0;
    return { account, shop, deliver, list, requests };
  }

  it('is off by default and groups each signed visitor arrival once, including a required lookup', async () => {
    const { shop, deliver, list, requests } = await open(({ pathname }) => {
      if (pathname.endsWith('/702'))
        return { id: '702', from: { id: '222' }, text: 'How much?' };
    });
    await deliver({ id: '700' });
    expect(await list()).toEqual([]);
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    const messages = [
      { id: '701' },
      { id: '702', from: undefined, text: undefined },
    ];
    await deliver(...messages);
    await deliver(...messages, { id: '701', like_count: 3 });
    expect(requests.map((url) => url.pathname.split('/').at(-1))).toEqual([
      '702',
    ]);
    expect(await list()).toEqual([
      expect.objectContaining({
        commentAlert: {
          channel: shop.id,
          name: 'Shop',
          kind: 'new',
          count: 2,
          generation: expect.any(String),
        },
      }),
    ]);
  });

  it('hides existing bell counts and links independently when alerts or this provider are disabled', async () => {
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    const { shop, deliver, list, requests } = await open();
    await deliver({ id: '709' });
    const [{ commentAlert }] = await list();
    const link = '/notifications/comments/' + commentAlert.generation + '/new';
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    try {
      for (const flag of [
        'COMMENT_INBOX_ALERTS_ENABLED',
        'META_COMMENTS_ENABLED',
      ]) {
        vi.stubEnv(flag, '0');
        expect(await list()).toEqual([]);
        expect(await (await shop.http('/notifications')).json()).toMatchObject({
          total: 0,
        });
        expect((await shop.http(link)).status).toBe(404);
        vi.stubEnv(flag, '1');
      }
      expect(await list()).toMatchObject([{ commentAlert }]);
      expect(requests).toEqual([]);
    } finally {
      vi.stubEnv('META_COMMENTS_ENABLED', '1');
      vi.stubEnv('TIKTOK_COMMENTS_ENABLED', undefined);
    }
  });

  it('keeps progress personal and checks current membership and binding on display and navigation', async () => {
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    const { shop, deliver, list, requests } = await open();
    const teammate = await inbox.workspace();
    const membership = await inbox.db.userOrganization.create({
      data: {
        userId: teammate.member.id,
        organizationId: shop.organization.id,
      },
    });
    const colleague = { ...shop.headers, auth: teammate.headers.auth };
    const total = async (headers = shop.headers) =>
      (await (await shop.http('/notifications', { headers })).json()).total;
    await deliver({ id: '701' }, { id: '702' });
    expect(await total()).toBe(1);
    const [{ commentAlert }] = await list();
    const path = '/notifications/comments/' + commentAlert.generation + '/new';
    expect(await (await shop.http(path)).json()).toEqual({ channel: shop.id });
    expect(await total()).toBe(0);
    expect(await total(colleague)).toBe(1);
    await inbox.db.userOrganization.delete({ where: { id: membership.id } });
    expect((await shop.http(path, { headers: colleague })).status).toBe(403);
    expect(
      (await shop.http('/notifications/list', { headers: colleague })).status
    ).toBe(403);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { disabled: true },
    });
    expect(await list()).toEqual([]);
    expect((await shop.http(path)).status).toBe(404);
    expect(requests).toEqual([]);
  });

  it('runs locally at 24 continuous hours, counting each visitor discussion once despite follow-ups and retries', async () => {
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    const { account, shop, deliver, list, requests } = await open();
    const worker = inbox.app.get(SocialCommentImportActivity);
    const start = Date.parse('2027-02-10T18:00:00Z');
    const day = 86400000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    await deliver(
      { id: '701' },
      { id: '702', from: { id: account } },
      { id: '703', from: undefined },
      { id: '704', hidden: true },
      { id: '705', media: { id: '801', owner: { id: '991' } } }
    );
    vi.setSystemTime(start + day - 60000);
    await deliver(
      { id: '706', parent_id: '701', from: { id: '556' } },
      { id: '707' }
    );
    await scheduleComments(worker);
    expect((await list()).map((item: any) => item.commentAlert.kind)).toEqual([
      'new',
    ]);
    vi.setSystemTime(start + day);
    await Promise.all([scheduleComments(worker), scheduleComments(worker)]);
    const entries = await list();
    expect(entries).toMatchObject([
      {
        createdAt: '2027-02-11T18:00:00.000Z',
        commentAlert: { channel: shop.id, kind: 'backlog', count: 1 },
      },
      { commentAlert: { kind: 'new', count: 3 } },
    ]);
    vi.setSystemTime(start + 2 * day - 60000);
    await scheduleComments(worker);
    expect(await list()).toMatchObject([
      {
        createdAt: '2027-02-12T17:59:00.000Z',
        commentAlert: { kind: 'backlog', count: 2 },
      },
      { commentAlert: { kind: 'new', count: 3 } },
    ]);
    expect(requests).toEqual([]);
  });

  it('retires both entries on completion and starts a fresh interval on reopening, including manual restoration', async () => {
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    const { shop, deliver, list } = await open();
    const worker = inbox.app.get(SocialCommentImportActivity);
    const start = Date.parse('2027-03-10T18:00:00Z');
    const day = 86400000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    await deliver({ id: '701' });
    vi.setSystemTime(start + day);
    await scheduleComments(worker);
    const [
      {
        commentAlert: { generation },
      },
    ] = await list();
    const change = async (
      handled: boolean,
      lastSeenVisitorCommentId?: string
    ) => {
      const res = await shop.http(shop.path + 'handling', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          generation,
          discussionId: '701',
          handled,
          lastSeenVisitorCommentId,
        }),
      });
      expect(await res.json()).toMatchObject({ changed: 1 });
    };
    await change(true, '701');
    expect(await list()).toEqual([]);
    expect(
      (await shop.http('/notifications/comments/' + generation + '/backlog'))
        .status
    ).toBe(404);
    await deliver({ id: '702', parent_id: '701' });
    await scheduleComments(worker);
    expect(await list()).toMatchObject([
      { commentAlert: { kind: 'new', count: 1 } },
    ]);
    await change(true, '702');
    await change(false);
    expect(await list()).toEqual([]);
    vi.setSystemTime(start + 2 * day - 1);
    await scheduleComments(worker);
    expect(await list()).toEqual([]);
    vi.setSystemTime(start + 2 * day);
    await scheduleComments(worker);
    expect(await list()).toMatchObject([
      { commentAlert: { kind: 'backlog', count: 1 } },
    ]);
  });

  it('removes hidden and muted work from both counts and never replays it on restoration', async () => {
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    const { shop, deliver, list } = await open();
    const worker = inbox.app.get(SocialCommentImportActivity);
    const start = Date.parse('2027-04-10T18:00:00Z');
    const day = 86400000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    await deliver(
      { id: '701' },
      { id: '702', parent_id: '701' },
      { id: '703' }
    );
    vi.setSystemTime(start + day);
    await scheduleComments(worker);
    const [
      {
        commentAlert: { generation },
      },
    ] = await list();
    const mute = async (muted: boolean) => {
      const res = await shop.http(shop.path + 'mute', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ generation, postId: '800', muted }),
      });
      expect(await res.json()).toEqual({ muted });
    };
    await deliver({ id: '701', verb: 'hide' });
    expect(await list()).toMatchObject([
      { commentAlert: { kind: 'backlog', count: 1 } },
      { commentAlert: { kind: 'new', count: 1 } },
    ]);
    await deliver({ id: '701', verb: 'unhide' });
    expect(await list()).toMatchObject([
      { commentAlert: { kind: 'backlog', count: 1 } },
      { commentAlert: { kind: 'new', count: 1 } },
    ]);
    await mute(true);
    await deliver({ id: '704' });
    expect(await list()).toEqual([]);
    vi.setSystemTime(start + 2 * day);
    await mute(false);
    await deliver({ id: '704', like_count: 4 });
    await scheduleComments(worker);
    expect(await list()).toEqual([]);
    vi.setSystemTime(start + 3 * day);
    await scheduleComments(worker);
    expect(await list()).toMatchObject([
      { commentAlert: { kind: 'backlog', count: 3 } },
    ]);
  });

  it('waits for keyword moderation and counts only the message left visible after failure', async () => {
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    const { shop, deliver, list } = await open(({ pathname }) => {
      if (pathname.endsWith('/701')) return { success: true };
      if (pathname.endsWith('/702'))
        return Response.json({ error: { code: 100 } }, { status: 400 });
    });
    const { generation } = await (
      await shop.http(shop.path + 'keyword-hiding')
    ).json();
    expect(
      (
        await shop.http(shop.path + 'keyword-hiding', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            generation,
            enabled: true,
            keywords: 'Delivery',
          }),
        })
      ).ok
    ).toBe(true);
    await deliver({ id: '701', hidden: false });
    expect(await list()).toEqual([]);
    await deliver({ id: '702', hidden: false });
    expect(await list()).toMatchObject([
      { commentAlert: { kind: 'new', count: 1 } },
    ]);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'opens an authorized alert in the channel’s Unhandled list with previous filters cleared',
    async () => {
      vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
      const { shop, deliver } = await open();
      await deliver(
        { id: '701', text: 'When do you open?' },
        { id: '702' },
        { id: '703', text: 'Hidden message', hidden: true }
      );
      const { page, browser } = await openComments(
        inbox,
        shop,
        'en',
        '/social-comments?bell=1'
      );
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await page
          .getByRole('combobox', { name: 'Handling status' })
          .selectOption('handled');
        await button('By post').click();
        await button('Notifications').click();
        await page.getByText('2 new visitor messages').waitFor();
        await button('View unhandled').click();
        await page
          .getByText('When do you open?', { exact: true })
          .first()
          .waitFor();
        expect(
          await page
            .getByRole('combobox', { name: 'Handling status' })
            .inputValue()
        ).toBe('unhandled');
        expect(await button('List').getAttribute('aria-pressed')).toBe('true');
        expect(await page.getByText('Hidden message').count()).toBe(0);
        expect(new URL(page.url()).searchParams.get('channel')).toBe(shop.id);
        expect(await button('View unhandled').count()).toBe(0);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it('keeps imported history silent and resolves ownership only for fresh webhook activity', async () => {
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    const { shop, deliver, account, list } = await open(({ pathname }) => {
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            {
              id: '801',
              timestamp: '2025-05-20T10:00:00Z',
              owner: { id: account },
            },
          ],
        };
      if (pathname.endsWith('/801/comments'))
        return {
          data: [
            {
              id: '701',
              text: 'History',
              timestamp: '2025-05-20T10:30:00Z',
              from: { id: '333' },
              replies: { data: [] },
            },
          ],
        };
      if (pathname.endsWith('/802'))
        return { id: '802', owner: { id: account } };
    });
    const worker = inbox.app.get(SocialCommentImportActivity);
    const generation = (
      await (await shop.http(shop.path + 'discussions')).json()
    ).generation;
    for (let n = 0; n < 20; n++)
      if (
        !(await worker.importSocialComments({
          organizationId: shop.organization.id,
          integrationId: shop.id,
          generation,
        }))
      )
        break;
    expect(
      (await (await shop.http(shop.path + 'discussions')).json()).rows
    ).toMatchObject([{ id: '701' }]);
    await deliver({ id: '701', media: { id: '801', owner: { id: account } } });
    expect(await list()).toEqual([]);
    await deliver({
      id: '702',
      media: { id: '802', caption: 'Unknown owner' },
    });
    expect(await list()).toMatchObject([
      { commentAlert: { kind: 'new', count: 1 } },
    ]);
    await deliver(
      { id: '703', from: undefined },
      { id: '703', from: { id: '334' } }
    );
    expect(await list()).toMatchObject([
      { commentAlert: { kind: 'new', count: 1 } },
    ]);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'rechecks the open bell on focus and refuses navigation after a message disappears',
    async () => {
      vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
      const { shop, deliver } = await open();
      await deliver({ id: '701' }, { id: '702' });
      const { page, browser } = await openComments(
        inbox,
        shop,
        'en',
        '/social-comments?bell=1'
      );
      try {
        await page
          .getByRole('button', { name: 'Notifications', exact: true })
          .click();
        await page.getByText('2 new visitor messages').waitFor();
        await deliver({ id: '701', verb: 'hide' });
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page
          .getByText('1 new visitor message', { exact: true })
          .waitFor();
        await deliver({ id: '702', verb: 'delete' });
        await page.getByRole('button', { name: 'View unhandled' }).click();
        await page.getByText('No notifications', { exact: true }).waitFor();
        expect(new URL(page.url()).searchParams.get('channel')).toBeNull();
      } finally {
        await browser.close();
      }
    },
    30000
  );
});
