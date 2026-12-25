import 'reflect-metadata';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
import { createHmac } from 'node:crypto';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  dmDatabase,
  events,
  type InboxHarness,
} from './direct-message-harness';
import {
  graph,
  instagram,
  startComments,
  subscriptionDenied,
} from './social-comment-harness';

describe.runIf(!!dmDatabase)('Instagram Login comment archive', () => {
  const prefix = Date.now().toString();
  let inbox: InboxHarness;
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '');
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  const signed = (entry: unknown, secret = 'local-instagram') =>
    inbox.deliver({ object: 'instagram', entry: [entry] }, 'instagram', secret);
  const subscribed = (account: string, answer?: (url: URL) => unknown) =>
    graph((url) => {
      if (url.pathname.endsWith('/me')) return { user_id: account };
      if (url.pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
      return answer?.(url);
    });
  const publication = '2026-01-01T00:00:00.000Z';
  function root(id = '700') {
    return {
      id,
      text: 'Do you deliver?',
      timestamp: publication,
      from: { id: '552', username: 'Pat' },
      media: { id: '801', caption: 'Sale', timestamp: publication },
    };
  }

  it('keeps existing subscriptions and only archives after reading comments back on our own app', async () => {
    const shop = await instagram(inbox);
    let fields = ['messages', 'mentions'];
    const writes: string[][] = [];
    graph(({ pathname, searchParams }) => {
      if (pathname.endsWith('/subscribed_apps')) {
        const change = searchParams.get('subscribed_fields');
        if (change) {
          fields = change.split(',');
          writes.push(fields);
          return { success: true };
        }
        return {
          data: [
            { id: '101', subscribed_fields: ['comments'] },
            { id: '808', subscribed_fields: fields },
          ],
        };
      }
    });
    const res = await shop.http(shop.path + 'capabilities');
    expect(await res.json()).toMatchObject({ read: true, mode: 'archive' });
    expect(writes).toEqual([
      expect.arrayContaining(['messages', 'mentions', 'comments']),
    ]);
  });
  it('only accepts the signed login and verified account, once per channel, with messaging and rules off', async () => {
    const shop = await instagram(inbox, prefix + '921');
    const other = await instagram(inbox, prefix + '992');
    subscribed(prefix + '992');
    await other.http(other.path + 'capabilities');
    const requests = subscribed(prefix + '921');
    await shop.http(shop.path + 'capabilities');
    const event = {
      id: prefix + '921',
      time: 1775712300,
      field: 'comments',
      value: root(),
    };
    expect((await signed(event, 'invalid')).status).toBe(403);
    await signed({ ...event, value: root('701') }, 'local-facebook');
    expect((await signed(event)).status).toBe(200);
    await signed(event);
    expect(
      await (await shop.http(shop.path + 'discussions')).json()
    ).toMatchObject({
      rows: [
        {
          id: '700',
          post: { id: '801', caption: 'Sale' },
          root: {
            text: 'Do you deliver?',
            publishedAt: publication,
            author: { id: '552', username: 'Pat' },
            ownership: 'visitor',
          },
        },
      ],
    });
    expect(
      requests.filter(
        (u) =>
          !u.pathname.endsWith('/me') &&
          !u.pathname.endsWith('/subscribed_apps')
      )
    ).toEqual([]);
    subscribed(prefix + '992');
    expect(
      await (await other.http(other.path + 'discussions')).json()
    ).toMatchObject({ rows: [] });
    expect((await other.http(shop.path + 'discussions')).status).toBe(403);
  });
  it('groups early replies under the eventual parent and keeps author and publication evidence across partial or stale changes', async () => {
    const shop = await instagram(inbox, prefix + '1302');
    subscribed(prefix + '1302');
    await shop.http(shop.path + 'capabilities');
    const deliver = (time: number, ...values: unknown[]) =>
      signed({
        id: prefix + '1302',
        time,
        changes: values.map((value) => ({ field: 'comments', value })),
      });
    await deliver(
      1775712300,
      {
        ...root('702'),
        parent_id: '700',
        from: { id: prefix + '1302' },
        text: 'Yes',
      },
      {
        ...root('703'),
        parent_id: '700',
        from: { name: 'Shop' },
        text: 'Maybe',
      }
    );
    await deliver(1775712200, root());
    await deliver(1775712500, {
      id: '700',
      media: { id: '801' },
      text: 'Updated',
      hidden: true,
      like_count: 4,
    });
    await deliver(1775712400, { ...root(), hidden: false, like_count: 1 });
    const page = await (
      await shop.http(shop.path + 'discussions?visibility=all')
    ).json();
    expect(page.rows).toMatchObject([
      {
        root: {
          text: 'Updated',
          publishedAt: publication,
          author: { username: 'Pat' },
          hidden: true,
          likeCount: 4,
        },
        replies: [
          { id: '702', ownership: 'channel', parentId: '700', rootId: '700' },
          { id: '703', ownership: 'unknown', parentId: '700', rootId: '700' },
        ],
      },
    ]);
    expect(page.rows[0].root.replyCount).toBeUndefined();
    expect(page.rows[0].repliesComplete).not.toBe(true);
  });
  it('coalesces missing post and publication details, ignores delivery time for publication and re-reads a missing edit body', async () => {
    const shop = await instagram(inbox, prefix + '1311');
    let body = 'Original';
    const requests = subscribed(prefix + '1311', ({ pathname }) => {
      if (pathname.endsWith('/801'))
        return {
          id: '801',
          owner: { id: prefix + '1311' },
          timestamp: publication,
          caption: 'Native post',
        };
      if (pathname.endsWith('/700'))
        return { id: '700', text: body, timestamp: publication };
    });
    await shop.http(shop.path + 'capabilities');
    const event = {
      id: prefix + '1311',
      time: 1775712300,
      field: 'comments',
      value: { id: '700', media: { id: '801' }, text: 'Original' },
    };
    await Promise.all([signed(event), signed(event)]);
    const rows = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    await expect.poll(rows).toMatchObject([
      {
        post: { caption: 'Native post', access: 'owner' },
        root: { text: 'Original', publishedAt: publication },
      },
    ]);
    body = 'Correction';
    await signed({
      ...event,
      time: 1775712400,
      value: { id: '700', media: { id: '801' }, verb: 'edited' },
    });
    await expect
      .poll(rows)
      .toMatchObject([
        { root: { text: 'Correction', publishedAt: publication } },
      ]);
    expect(requests.filter((u) => u.pathname.endsWith('/700'))).toHaveLength(2);
    expect(requests.filter((u) => u.pathname.endsWith('/801'))).toHaveLength(1);
  });
  it('keeps authorized history during an outage but stops reads and intake after a confirmed grant loss', async () => {
    const id = prefix + '1312';
    const shop = await instagram(inbox, id);
    const queue = () => shop.http(shop.path + 'discussions');
    subscribed(id);
    await shop.http(shop.path + 'capabilities');
    await signed({ id, time: 1775712200, field: 'comments', value: root() });
    graph(() => new Response('', { status: 503 }));
    await shop.http(shop.path + 'capabilities');
    expect(await (await queue()).json()).toMatchObject({
      rows: [{ root: { text: 'Do you deliver?' } }],
    });
    graph(() =>
      Response.json(
        { error: { code: 10, message: 'Missing instagram_business_basic' } },
        { status: 403 }
      )
    );
    await shop.http(shop.path + 'capabilities');
    expect((await queue()).status).toBe(409);
    await signed({
      id,
      time: 1775712400,
      field: 'comments',
      value: root('711'),
    });
    graph(() => new Response('', { status: 503 }));
    expect((await shop.http(shop.path + 'capabilities')).status).toBe(502);
    expect((await queue()).status).toBe(409);
    const recovered = subscribed(id);
    expect((await queue()).status).toBe(409);
    expect(recovered).toHaveLength(0);
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    expect(await (await queue()).json()).toMatchObject({
      rows: [{ id: '700' }],
    });
  });
  it('withdraws deleted discussions and inaccessible posts, keeping markers through newer replay', async () => {
    const id = prefix + '1313';
    const shop = await instagram(inbox, id);
    const calls = subscribed(id, ({ pathname }) =>
      pathname.endsWith('/802')
        ? Response.json(
            { error: { code: 100, error_subcode: 33 } },
            { status: 400 }
          )
        : undefined
    );
    await shop.http(shop.path + 'capabilities');
    const send = (value: unknown, time = 1775712300) =>
      signed({ id, time, field: 'comments', value });
    const rows = async (edge: string) =>
      (await (await shop.http(shop.path + edge)).json()).rows;
    await send(root());
    await send({ ...root('701'), parent_id: '700' });
    await send({ id: '700', media: { id: '801' }, verb: 'delete' }, 1775712400);
    await send(root(), 1775712500);
    await send({ ...root('702'), media: { id: '802' } });
    await send(
      { ...root('702'), media: { id: '802', caption: 'Withdrawn' } },
      1775712600
    );
    expect(await rows('discussions')).toEqual([]);
    expect(await rows('posts')).toMatchObject([{ id: '801' }]);
    expect(
      calls.filter(
        (u) => u.pathname.endsWith('/700') || u.pathname.endsWith('/701')
      )
    ).toEqual([]);
    expect(calls.filter((u) => u.pathname.endsWith('/802'))).toHaveLength(1);
  });
  it('purges on unlink without a messaging archive and fences delayed deliveries after reconnecting the same account', async () => {
    const id = prefix + '1314';
    const shop = await instagram(inbox, id);
    await inbox.db.directMessageCapability.delete({
      where: { integrationId: shop.id },
    });
    subscribed(id);
    await shop.http(shop.path + 'capabilities');
    const event = { id, time: 1775712300, field: 'comments', value: root() };
    await signed(event);
    expect(
      await (await shop.http(shop.path + 'discussions')).json()
    ).toMatchObject({ rows: [{ id: '700' }] });
    const result = await shop.http('/integrations', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: shop.id }),
    });
    expect(result.status).toBe(200);
    expect((await shop.http(shop.path + 'discussions')).status).toBe(403);
    // Synthetic OAuth completion at the same connection boundary as the app.
    const connection = await inbox.app
      .get(IntegrationService)
      .createOrUpdateIntegration(
        undefined,
        false,
        shop.organization.id,
        'Shop',
        undefined,
        'social',
        id,
        'instagram-standalone',
        'synthetic-token'
      );
    expect(connection?.id).toBe(shop.id);
    await signed({ ...event, value: root('701') });
    await signed({ ...event, value: root('702'), time: Date.now() + 1000 });
    expect(
      await (await shop.http(shop.path + 'discussions')).json()
    ).toMatchObject({ rows: [{ id: '702' }] });
  });
  it('streams only channel versions after commit and clears a revoked member without forwarding content', async () => {
    const id = prefix + '1315';
    const shop = await instagram(inbox, id);
    subscribed(id);
    const first = await (await shop.http(shop.path + 'discussions')).json();
    const stream = await shop.http(shop.path + 'events', {
      signal: AbortSignal.timeout(4000),
    });
    expect(stream.status).toBe(200);
    const next = events(stream);
    expect(await next()).toMatchObject({
      event: 'ready',
      data: { version: first.version, integrationId: shop.id },
    });
    await signed({ id, time: 1775712300, field: 'comments', value: root() });
    const update = await next();
    expect(update?.event).toBe('change');
    expect(update?.data).toEqual({
      integrationId: shop.id,
      version: update?.id,
    });
    expect(
      await (await shop.http(shop.path + 'discussions')).json()
    ).toMatchObject({ version: update?.id, rows: [{ id: '700' }] });
    await inbox.db.userOrganization.updateMany({
      where: { organizationId: shop.organization.id, userId: shop.member.id },
      data: { disabled: true },
    });
    await signed({
      id,
      time: 1775712400,
      field: 'comments',
      value: root('709'),
    });
    expect(await next()).toMatchObject({
      event: 'revoked',
      data: { integrationId: shop.id },
    });
  });
  it('pages the local archive independently and rejects a stale reply continuation after withdrawal', async () => {
    const id = prefix + '1316';
    const shop = await instagram(inbox, id);
    subscribed(id);
    await shop.http(shop.path + 'capabilities');
    const batch = [
      ...Array.from({ length: 21 }, (_, i) => root(String(700 + i))),
      ...Array.from({ length: 21 }, (_, i) => ({
        ...root(String(800 + i)),
        parent_id: '720',
      })),
    ];
    expect(
      (
        await signed({
          id,
          time: 1775712300,
          changes: batch.map((value) => ({ field: 'comments', value })),
        })
      ).ok
    ).toBe(true);
    const read = async (edge: string) =>
      await (await shop.http(shop.path + edge)).json();
    const page = await read('discussions');
    expect(page.rows).toHaveLength(20);
    expect(await read('discussions?cursor=' + page.cursor)).toMatchObject({
      rows: [{ id: '700' }],
      cursor: null,
    });
    const path = shop.path + 'replies?cursor=' + page.rows[0].replyCursor;
    expect(await (await shop.http(path)).json()).toMatchObject({
      rows: [{ id: '820' }],
      cursor: null,
    });
    await signed({
      id,
      time: 1775712400,
      field: 'comments',
      value: { id: '720', verb: 'delete', media: { id: '801' } },
    });
    expect((await shop.http(path)).ok).toBe(false);
  });
  it('retains read-only collaborator evidence and image-only replies without fetching withheld fields', async () => {
    const id = prefix + '1317';
    const shop = await instagram(inbox, id);
    const calls = subscribed(id);
    await shop.http(shop.path + 'capabilities');
    const parent = {
      ...root(),
      media: { ...root().media, owner: { id: '900' } },
    };
    await signed({ id, time: 1775712300, field: 'comments', value: parent });
    const reply = {
      id: '711',
      media: { id: '801' },
      timestamp: publication,
      parent_id: '700',
      attachments: [
        { type: 'image', url: 'https://cdn.example.test/picture.jpg' },
      ],
    };
    await signed({ id, time: 1775712301, field: 'comments', value: reply });
    await signed({
      id,
      time: 1775712302,
      field: 'comments',
      value: { id: '711', media: { id: '801' }, verb: 'hide' },
    });
    expect(
      await (
        await shop.http(shop.path + 'discussions?visibility=hidden')
      ).json()
    ).toMatchObject({
      rows: [
        {
          post: { access: 'collaborator' },
          replies: [
            {
              id: '711',
              attachments: reply.attachments,
              hidden: true,
              publishedAt: publication,
            },
          ],
        },
      ],
    });
    expect(calls.filter((u) => u.pathname.endsWith('/711'))).toEqual([]);
  });
  it('falls back to authorized on-demand reads and stops intake when only subscription access is denied', async () => {
    const id = prefix + '1318';
    const shop = await instagram(inbox, id);
    subscribed(id);
    await shop.http(shop.path + 'capabilities');
    await signed({ id, time: 1775712300, field: 'comments', value: root() });
    graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: id };
      if (pathname.endsWith('/subscribed_apps')) return subscriptionDenied();
      if (pathname.endsWith('/media')) return { data: [{ id: '900' }] };
      if (pathname.endsWith('/900/comments'))
        return { data: [{ id: '710', text: 'Current' }] };
    });
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({ read: true, mode: 'on-demand' });
    expect(
      await (await shop.http(shop.path + 'discussions')).json()
    ).toMatchObject({ rows: [{ id: '710' }] });
    await signed({
      id,
      time: 1775712400,
      field: 'comments',
      value: root('701'),
    });
    const calls = graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: id, username: 'shop' };
      if (pathname.endsWith('/subscribed_apps'))
        return {
          data: [{ id: '808', subscribed_fields: ['comments', 'mentions'] }],
        };
    });
    const worker = inbox.app.get(SocialCommentImportActivity);
    let cursor: string | null = null;
    do {
      cursor = (await worker.reconcileSocialSubscriptions(cursor)).cursor;
    } while (cursor);
    expect(calls.some((url) => url.pathname.endsWith('/subscribed_apps'))).toBe(
      true
    );
    calls.length = 0;
    expect(
      await (await shop.http(shop.path + 'discussions')).json()
    ).toMatchObject({ rows: [{ id: '700' }] });
    expect((await shop.http(shop.path + 'mentions')).status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it('keeps a verified on-demand grant on temporary failure and invalidates it on token expiry', async () => {
    const id = prefix + '1320';
    const shop = await instagram(inbox, id);
    let expired = false;
    const calls = graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: id };
      if (pathname.endsWith('/subscribed_apps')) return subscriptionDenied();
      if (pathname.endsWith('/media'))
        return expired
          ? Response.json({ error: { code: 190 } }, { status: 401 })
          : new Response('', { status: 503 });
    });
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    const saved = () =>
      inbox.db.socialCommentArchive.findUniqueOrThrow({
        where: { integrationId: shop.id },
        select: { read: true, subscribed: true },
      });
    calls.length = 0;
    expect((await shop.http(shop.path + 'posts')).status).toBe(502);
    expect(await saved()).toEqual({ read: true, subscribed: false });
    expired = true;
    expect((await shop.http(shop.path + 'posts')).status).toBe(409);
    expect(await saved()).toEqual({ read: false, subscribed: false });
    expect(calls.every((url) => url.pathname.endsWith('/media'))).toBe(true);
  });

  it('revokes an on-demand account without a messaging account', async () => {
    const id = prefix + '1999';
    const shop = await instagram(inbox, id);
    await inbox.db.directMessageCapability.delete({
      where: { integrationId: shop.id },
    });
    graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: id };
      if (pathname.endsWith('/subscribed_apps')) return subscriptionDenied();
    });
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({ mode: 'on-demand' });
    const made = await shop.http(shop.path + 'templates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Greeting', body: 'Hello there' }),
    });
    expect(made.status).toBe(201);
    const where = { integrationId: shop.id };
    expect(
      await inbox.db.socialCommentArchive.count({
        where: { ...where, subscribed: true },
      })
    ).toBe(0);
    expect(await inbox.db.socialCommentTemplate.count({ where })).toBe(1);
    const payload = Buffer.from(
      JSON.stringify({
        algorithm: 'HMAC-SHA256',
        issued_at: Math.floor(Date.now() / 1000),
        user_id: id,
      })
    ).toString('base64url');
    const mac = createHmac('sha256', 'local-instagram')
      .update(payload)
      .digest('base64url');
    const response = await shop.http(
      '/public/direct-messages/instagram-standalone/deauthorize',
      {
        method: 'POST',
        body: new URLSearchParams({ signed_request: mac + '.' + payload }),
      }
    );
    expect(response.status).toBe(200);

    const left = await inbox.db.socialCommentTemplate.count({ where });
    const current = await inbox.db.integration.findUnique({
      where: { id: shop.id },
      select: { refreshNeeded: true },
    });
    expect(left).toBe(0);
    expect(current?.refreshNeeded).toBe(true);
  });

  it('honors a verified deauthorization even without a messaging account or a subsequent provider read', async () => {
    const id = prefix + '1319';
    const shop = await instagram(inbox, id);
    await inbox.db.directMessageCapability.delete({
      where: { integrationId: shop.id },
    });
    subscribed(id);
    await shop.http(shop.path + 'capabilities');
    await signed({ id, time: 1775712300, field: 'comments', value: root() });
    const payload = Buffer.from(
      JSON.stringify({
        algorithm: 'HMAC-SHA256',
        issued_at: Math.floor(Date.now() / 1000),
        user_id: id,
      })
    ).toString('base64url');
    const mac = createHmac('sha256', 'local-instagram')
      .update(payload)
      .digest('base64url');
    const response = await shop.http(
      '/public/direct-messages/instagram-standalone/deauthorize',
      {
        method: 'POST',
        body: new URLSearchParams({ signed_request: mac + '.' + payload }),
      }
    );
    expect(response.status).toBe(200);
    const queue = await shop.http(shop.path + 'discussions');
    expect(queue.status).toBe(409);
    expect(await queue.text()).not.toContain('Do you deliver?');
  });
});
