import 'reflect-metadata';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  events,
  dmDatabase,
  type InboxHarness,
} from './direct-message-harness';
import {
  graph,
  instagram,
  startComments,
  verifyMentions,
  subscriptionDenied,
} from './social-comment-harness';

describe.runIf(!!dmDatabase)('Meta mentions', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '');
    vi.stubEnv('INSTAGRAM_APP_ID', '600');
    vi.stubEnv('FACEBOOK_APP_ID', '700');
  });
  beforeEach(() => vi.stubEnv('META_COMMENTS_ENABLED', '1'));
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  it('keeps authorized tags on demand after comment access is denied, rechecking membership and consent', async () => {
    const shop = await instagram(inbox, '3611');
    const path = shop.path + 'mentions';
    const scopes = (grants: string[]) =>
      inbox.db.integration.update({
        where: { id: shop.id },
        data: { scopes: JSON.stringify(grants) },
      });
    await scopes(['instagram_business_basic']);
    const requests = graph((url) => {
      if (url.pathname.endsWith('/me'))
        return { user_id: '3611', username: 'cafe' };
      if (url.pathname.endsWith('/tags'))
        return {
          data: [
            {
              id: '301',
              caption: 'Lunch at @cafe',
              username: 'lee',
              timestamp: '2026-01-01T08:00:00Z',
              permalink: 'https://www.instagram.com/p/301/?utm_source=x',
              media_type: 'IMAGE',
              media_url: 'https://cdn.test/301.png',
            },
          ],
        };
    });
    expect((await (await inbox.workspace()).http(path)).status).toBe(403);
    expect(requests).toHaveLength(0);
    expect((await shop.http(shop.path + 'discussions')).status).toBe(409);
    const result = await shop.http(path);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      types: ['tag'],
      rows: [
        {
          type: 'tag',
          text: 'Lunch at @cafe',
          author: 'lee',
          canReply: false,
          permalink: 'https://www.instagram.com/p/301/',
          media: [{ url: 'https://cdn.test/301.png' }],
        },
      ],
    });
    await scopes([]);
    expect((await shop.http(path)).status).toBe(409);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { disabled: true },
    });
    expect((await shop.http(path)).status).toBe(403);
  });

  const signed = (entry: unknown, secret = 'local-instagram') =>
    inbox.deliver({ object: 'instagram', entry: [entry] }, 'instagram', secret);

  const post = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  async function references(account: string) {
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    const shop = await instagram(inbox, account);
    const path = shop.path + 'mentions';
    const calls = graph((url) => {
      if (url.pathname.endsWith('/me'))
        return { user_id: account, username: 'cafe' };
      if (url.pathname.endsWith('/subscribed_apps'))
        return {
          data: [{ id: '600', subscribed_fields: ['mentions', 'comments'] }],
        };
      if (url.pathname.endsWith('/tags'))
        return { data: [{ id: '222', caption: 'Plain tag', username: 'Pat' }] };
    });
    const read = async (suffix = '') => (await shop.http(path + suffix)).json();
    await read();
    await signed({
      id: account,
      time: 1775712300,
      changes: [
        {
          field: 'mentions',
          value: { media_id: '222', username: 'Kim', caption: 'Lovely @cafe' },
        },
        {
          field: 'mentions',
          value: {
            media_id: '222',
            comment_id: '333',
            from: { id: '303', username: 'Lee' },
            text: 'Try @cafe',
            replies: {
              data: [{ id: '555', from: { id: account }, text: 'Thanks!' }],
            },
          },
        },
        {
          field: 'mentions',
          value: { media_id: '222', comment_id: '444', text: 'Unknown author' },
        },
      ],
    });
    const page = await read();
    const handle = (items: unknown[], handled = true) =>
      shop.http(
        path + '/handling',
        post({ generation: page.generation, items, handled })
      );
    return { ...shop, calls, path, read, handle, page };
  }

  it('handles only the reference with matching visitor evidence and restores it without a platform call', async () => {
    const { page, read, handle, calls } = await references('3811');
    expect(page.manage).toBe(true);
    const [caption, comment, unknown] = ['Kim', 'Lee', undefined].map(
      (author) => page.rows.find((row: any) => row.author === author)
    );
    expect(caption.lastSeenVisitorCommentId).toBeNull();
    expect(comment.lastSeenVisitorCommentId).toBe('333');
    expect(unknown.lastSeenVisitorCommentId).toBeUndefined();
    const initial = calls.length;
    for (const candidate of ['222', '555', null, undefined]) {
      expect(
        await (
          await handle([
            { mentionId: comment.id, lastSeenVisitorCommentId: candidate },
          ])
        ).json()
      ).toEqual({ changed: 0, skipped: 1 });
    }
    expect(
      await (
        await handle([
          { mentionId: caption.id },
          { mentionId: comment.id, lastSeenVisitorCommentId: '333' },
          { mentionId: unknown.id, lastSeenVisitorCommentId: '444' },
        ])
      ).json()
    ).toEqual({ changed: 1, skipped: 2 });
    expect(calls).toHaveLength(initial);
    expect((await read('?handling=handled')).rows).toMatchObject([
      { id: comment.id },
    ]);
    expect(
      await (await handle([{ mentionId: comment.id }], false)).json()
    ).toEqual({ changed: 1, skipped: 0 });
    expect(
      await (
        await handle([
          { mentionId: caption.id, lastSeenVisitorCommentId: null },
        ])
      ).json()
    ).toEqual({ changed: 1, skipped: 0 });
    expect((await read('?handling=handled')).rows).toMatchObject([
      { id: caption.id },
    ]);
  });

  it('does not accept the original media or a known channel response as a visitor comment', async () => {
    const { read } = await references('3820');
    await signed({
      id: '3820',
      time: 1775712310,
      changes: [
        {
          field: 'mentions',
          value: {
            media_id: '222',
            comment_id: '222',
            text: 'Invalid original',
            username: 'Pat',
          },
        },
        {
          field: 'mentions',
          value: {
            media_id: '222',
            comment_id: '555',
            text: 'Invalid response',
            from: { id: '3820', username: 'Cafe' },
          },
        },
      ],
    });
    expect((await read('?q=Invalid')).rows).toEqual([]);
  });

  it('only permits all matching for complete mention queries and handles new arrivals except exclusions across pages', async () => {
    const { page, read, http, path } = await references('3812');
    expect(page.total).toBeUndefined();
    expect((await read('?type=caption')).total).toBe(1);
    const handle = (query: unknown, excludedIds: string[]) =>
      http(
        path + '/handling',
        post({
          generation: page.generation,
          view: 'mentions',
          allMatching: true,
          query,
          excludedIds,
          handled: true,
        })
      );
    expect((await handle({}, [])).status).toBe(400);
    await signed({
      id: '3812',
      time: 1775712301,
      changes: Array.from({ length: 21 }, (_, i) => ({
        field: 'mentions',
        value: {
          media_id: '110',
          comment_id: String(i + 900),
          from: { username: 'Shopper' },
          text: 'Bulk query ' + i,
        },
      })),
    });
    const query = { type: 'comment', q: 'bulk query', handling: 'unhandled' };
    const batch = await read('?' + new URLSearchParams(query));
    expect(batch.total).toBe(21);
    expect(batch.rows).toHaveLength(20);
    await signed({
      id: '3812',
      time: 1775712302,
      field: 'mentions',
      value: {
        media_id: '110',
        comment_id: '940',
        from: { username: 'Shopper' },
        text: 'Bulk query too',
      },
    });
    expect(await (await handle(query, [batch.rows[1].id])).json()).toEqual({
      changed: 21,
      skipped: 0,
    });
    expect((await read('?' + new URLSearchParams(query))).rows).toMatchObject([
      { id: batch.rows[1].id },
    ]);
  });

  it('shares manual handling with live tags in mixed results but never treats a signed tag as a saved caption', async () => {
    const { read, handle, calls } = await references('3813');
    const tag = (await read('?source=directory')).rows[0];
    expect(tag.lastSeenVisitorCommentId).toBeNull();
    const initial = calls.length;
    const choice = { mentionId: tag.id, lastSeenVisitorCommentId: null };
    expect((await handle([{ ...choice, mentionId: 'tag:222' }])).status).toBe(
      400
    );
    expect(await (await handle([choice])).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
    expect(calls).toHaveLength(initial);
    expect(
      (await read('?source=directory&handling=handled')).rows
    ).toMatchObject([{ type: 'tag', handled: true }]);
    expect((await read('?handling=handled')).rows).toEqual([]);
    expect(await (await handle([choice], false)).json()).toEqual({
      changed: 1,
      skipped: 0,
    });
  });

  it('accepts Instagram Login mention references delivered under comments without converting ordinary comments', async () => {
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    const shop = await instagram(inbox, '3814');
    const calls = graph((url) => {
      if (url.pathname.endsWith('/me')) return { user_id: '3814' };
      if (url.pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '600', subscribed_fields: ['comments'] }] };
    });
    const read = async () => (await shop.http(shop.path + 'mentions')).json();
    expect((await read()).generation).toBeTruthy();
    expect(calls.some((url) => url.searchParams.has('subscribed_fields'))).toBe(
      false
    );
    await signed({
      id: '3814',
      time: 1775712300,
      changes: [
        {
          field: 'comments',
          value: {
            media: { id: '223' },
            id: '334',
            text: 'An ordinary comment',
          },
        },
        {
          field: 'comments',
          value: {
            media_id: '222',
            comment_id: '333',
            text: 'Try @cafe',
            username: 'Pat',
          },
        },
      ],
    });
    await signed({
      id: '3814',
      time: 1775712301,
      field: 'comments',
      value: { media_id: '222', caption: 'Nice @cafe', username: 'Kim' },
    });
    expect((await read()).rows).toMatchObject([
      { type: 'caption', canReply: true },
      { type: 'comment', lastSeenVisitorCommentId: '333' },
    ]);
  });

  it('sends each Instagram Login reply to the actual reference only once, retains confirmed responses and declines unsafe targets', async () => {
    const { page, path, http, read } = await references('3815');
    const tag = (await read('?source=directory')).rows[0];
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (url.hostname !== 'graph.instagram.com')
        throw Error('Unexpected host');
      if (url.pathname.endsWith('/me'))
        return Response.json({ user_id: '3815' });
      if (url.pathname.endsWith('/subscribed_apps'))
        return Response.json({
          data: [{ id: '600', subscribed_fields: ['comments'] }],
        });
      if (url.pathname.endsWith('/3815/mentions') && init?.method === 'POST') {
        const body = Object.fromEntries(new URLSearchParams(String(init.body)));
        sent.push(body);
        if (body.message === 'No')
          return Response.json({ error: { code: 100 } }, { status: 400 });
        return Response.json({ id: String(800 + sent.length) });
      }
      throw Error(url.pathname);
    });
    const [caption, comment, unknown] = ['Kim', 'Lee', undefined].map(
      (author) => page.rows.find((row: any) => row.author === author)
    );
    const send = (row: any, text: string, key = crypto.randomUUID()) =>
      http(path + '/send', post({ key, mentionId: row.id, text }));
    const key = crypto.randomUUID();
    expect((await send(comment, 'No')).status).toBe(400);
    for (let i = 0; i < 2; i++)
      expect(await (await send(comment, 'Welcome', key)).json()).toMatchObject({
        status: 'confirmed',
      });
    expect((await send(caption, 'Nice')).ok).toBe(true);
    for (const row of [tag, unknown])
      expect((await send(row, 'Never')).ok).toBe(false);
    expect(sent).toEqual([
      { media_id: '222', comment_id: '333', message: 'No' },
      { media_id: '222', comment_id: '333', message: 'Welcome' },
      { media_id: '222', message: 'Nice' },
    ]);
    expect((await read('?q=Welcome')).rows).toMatchObject([
      {
        id: comment.id,
        handled: false,
        lastSeenVisitorCommentId: '333',
        responses: expect.arrayContaining([
          expect.objectContaining({ text: 'Welcome' }),
        ]),
      },
    ]);
    expect((await read('?q=Nice')).rows).toMatchObject([
      { id: caption.id, handled: false },
    ]);
  });

  it('checks signed reply evidence on the same mention after a lost receipt without resending', async () => {
    const account = '3851';
    const { path, http, page } = await references(account);
    const comment = page.rows.find(
      (row: { author: string }) => row.author === 'Lee'
    );
    const key = crypto.randomUUID();
    const sends: string[] = [];
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input);
      if (pathname.endsWith('/me')) return Response.json({ user_id: account });
      if (pathname.endsWith('/subscribed_apps'))
        return Response.json({
          data: [{ id: '600', subscribed_fields: ['comments'] }],
        });
      if (init?.method === 'POST') sends.push(pathname);
      throw Error('Lost response');
    });
    const check = async () =>
      (
        await http(
          path + '/send',
          post({ key, mentionId: comment.id, text: 'Welcome' })
        )
      ).json();
    expect(await check()).toEqual({ status: 'uncertain' });
    const echo = async (id: string, sender: string, comment_id = '333') =>
      signed({
        id: account,
        time: Date.now(),
        field: 'mentions',
        value: {
          media_id: '222',
          comment_id,
          from: { id: '303', username: 'Lee' },
          text: 'Try @cafe',
          replies: {
            data: [
              {
                id,
                from: { id: sender },
                text: 'Welcome',
                timestamp: new Date().toISOString(),
              },
            ],
          },
        },
      });
    await echo('941', '123');
    await echo('942', account, '445');
    expect(await check()).toEqual({ status: 'uncertain' });
    await echo('943', account);
    expect(await check()).toMatchObject({ status: 'confirmed', id: '943' });
    expect(await check()).toMatchObject({ status: 'confirmed' });
    expect(sends).toHaveLength(1);
  });

  it('reads the pre-send order from the same authorized mention scope without platform calls', async () => {
    const { path, page, http, calls } = await references('3818');
    const start = calls.length;
    const query = path + '/order?type=caption&generation=' + page.generation;
    expect(await (await http(query)).json()).toEqual([
      page.rows.find((row: any) => row.type === 'caption').id,
    ]);
    expect((await (await inbox.workspace()).http(query)).status).toBe(403);
    expect(calls).toHaveLength(start);
  });

  it('separates signed caption and comment references from live tags on one Instagram media item', async () => {
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    const shop = await instagram(inbox, '3612');
    const path = shop.path + 'mentions';
    const requests = graph((url) => {
      if (url.pathname.endsWith('/me'))
        return { user_id: '3612', username: 'cafe' };
      if (url.pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '600', subscribed_fields: ['comments'] }] };
      if (url.pathname.endsWith('/tags'))
        return { data: [{ id: '222', caption: 'Friday', username: 'lee' }] };
    });
    const read = async (suffix = '') => (await shop.http(path + suffix)).json();
    expect(await read()).toMatchObject({
      rows: [],
      types: ['caption', 'comment', 'tag'],
      directory: true,
    });
    const mention = {
      id: '3612',
      time: 1775712300,
      field: 'mentions',
      value: { media_id: '222', caption: 'Friday @cafe', username: 'lee' },
    };
    expect((await signed(mention, 'wrong')).status).toBe(403);
    expect((await signed(mention)).status).toBe(200);
    await signed(mention);
    await signed({
      ...mention,
      time: 1775712500,
      value: {
        media_id: '222',
        comment_id: '333',
        from: { username: 'Kay' },
        text: 'Try @cafe',
      },
    });
    expect(await read()).toMatchObject({
      rows: [
        { type: 'comment', canReply: true, text: 'Try @cafe', author: 'Kay' },
        {
          type: 'caption',
          canReply: true,
          text: 'Friday @cafe',
          author: 'lee',
        },
      ],
    });
    expect(requests.some((u) => u.pathname.endsWith('/tags'))).toBe(false);
    expect(await read('?source=directory')).toMatchObject({
      rows: [{ type: 'tag', canReply: false }],
    });
    await signed({
      ...mention,
      time: 1775712600,
      value: { media_id: '222', verb: 'delete' },
    });
    await signed(mention);
    expect(await read()).toMatchObject({ rows: [{ type: 'comment' }] });
  });

  async function page(
    account: string,
    ig: boolean,
    answer: (url: URL, credential: string | null, init?: RequestInit) => unknown
  ) {
    const shop = await inbox.workspace();
    const id = await shop.channel(account, ig ? 'instagram' : 'facebook');
    const encrypt = (token: string) =>
      inbox.app.get(EncryptionService).encrypt(token);
    await inbox.db.integration.update({
      where: { id },
      data: {
        profile: 'cafe',
        token: await encrypt(
          ig ? 'synthetic-token___synthetic-user' : 'synthetic-token'
        ),
        refreshToken: await encrypt('synthetic-user'),
      },
    });
    const path = '/social-comments/' + id + '/mentions';
    const state = {
      scopes: [
        'instagram_basic',
        'instagram_manage_comments',
        'pages_show_list',
        'pages_read_engagement',
        'pages_read_user_content',
        'pages_manage_metadata',
      ],
      tasks: ['MODERATE'],
      requests: [] as URL[],
      bound: account,
    };
    const pageId = ig ? '770' : account;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (url.origin !== 'https://graph.facebook.com')
        throw Error('Unexpected host');
      state.requests.push(url);
      const credential = new Headers(init?.headers).get('Authorization');
      if (url.pathname.endsWith('/me')) return Response.json({ id: pageId });
      if (url.pathname.endsWith('/me/accounts'))
        return Response.json({
          data: [
            {
              id: pageId,
              tasks: state.tasks,
              instagram_business_account: { id: state.bound },
            },
          ],
        });
      if (url.pathname.endsWith('/debug_token'))
        return Response.json({
          data: {
            type:
              url.searchParams.get('input_token') === 'synthetic-user'
                ? 'USER'
                : 'PAGE',
            app_id: '700',
            profile_id: pageId,
            is_valid: true,
            scopes: state.scopes,
          },
        });
      if (url.pathname.endsWith('/subscriptions'))
        return Response.json({
          data: [
            {
              object: ig ? 'instagram' : 'page',
              active: true,
              fields: [ig ? 'mentions' : 'mention'],
            },
          ],
        });
      if (url.pathname.endsWith('/subscribed_apps')) {
        if (init?.method === 'POST') {
          const requested =
            url.searchParams.get('subscribed_fields')?.split(',') ?? [];
          if (
            requested.some((field) =>
              [
                'messaging_referral',
                'messaging_seen',
                'comments',
                'mentions',
              ].includes(field)
            )
          )
            return Response.json({ error: { code: 100 } }, { status: 400 });
        }
        return Response.json({
          data: [
            {
              id: '700',
              subscribed_fields: ig
                ? ['feed', 'messages']
                : ['feed', 'mention'],
            },
          ],
        });
      }
      const value = await answer(url, credential, init);
      if (value instanceof Response) return value;
      if (value !== undefined) return Response.json(value);
      throw Error('Unknown Graph path ' + url.pathname);
    });
    return {
      ...shop,
      id,
      path,
      state,
      read: async (suffix = '') => (await shop.http(path + suffix)).json(),
    };
  }

  it('keeps the latest mention reaction grant on saved pages independently of Comments', async () => {
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '1');
    const shop = await page('3910', true, (url) =>
      url.pathname.endsWith('/tags') ? { data: [] } : undefined
    );
    const { generation } = await shop.read();
    expect(generation).toBeTruthy();
    const saved = () => shop.read('?generation=' + generation);
    expect(await saved()).toMatchObject({
      like: 'missing_consent',
      unlike: 'missing_consent',
    });
    shop.state.scopes.push('instagram_manage_engagement');
    await verifyMentions(inbox, shop);
    expect(await saved()).toMatchObject({ like: 'allowed', unlike: 'allowed' });
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '0');
    const disabled = await saved();
    expect(disabled.generation).toBe(generation);
    expect(disabled.like).toBeUndefined();
    expect(disabled.unlike).toBeUndefined();
  });

  it('retains read-only role reasons on saved mention pages', async () => {
    const shop = await page('3908', true, (url) =>
      url.pathname.endsWith('/tags') ? { data: [] } : undefined
    );
    shop.state.tasks = [];
    const initial = await shop.read();
    expect(initial.generation).toBeTruthy();
    expect(initial.manage).toBe(false);
    expect(initial.needsManagementConsent).toBe(false);
    const reload = await shop.read('?generation=' + initial.generation);
    expect(reload.manage).toBe(false);
    expect(reload.needsManagementConsent).toBe(false);
  });
  it('disallows stale stored-mention changes when intake is disabled', async () => {
    const shop = await references('3909');
    const row = shop.page.rows.find((r: any) => r.author === 'Lee');
    expect(row.lastSeenVisitorCommentId).toBe('333');
    vi.stubEnv('META_COMMENTS_ENABLED', '0');
    const before = shop.calls.length;
    expect((await shop.http(shop.path)).status).toBe(403);
    expect(
      (
        await shop.http(
          shop.path + '/send',
          post({ key: crypto.randomUUID(), mentionId: row.id, text: 'Hello' })
        )
      ).status
    ).toBe(403);
    const read = await shop.http(
      shop.path + '?generation=' + shop.page.generation
    );
    expect(read.status).toBe(403);
    const write = await shop.handle([
      { mentionId: row.id, lastSeenVisitorCommentId: '333' },
    ]);
    expect(write.status).toBe(403);
    const all = await shop.http(
      shop.path + '/handling',
      post({
        generation: shop.page.generation,
        view: 'mentions',
        allMatching: true,
        query: { type: 'caption' },
        excludedIds: [],
        handled: true,
      })
    );
    expect(all.status).toBe(403);
    expect(shop.calls).toHaveLength(before);
  });

  it('rechecks Instagram via Facebook consent and addresses likes, unlikes and replies independently of tag reply rights', async () => {
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '1');
    const actions: unknown[] = [];
    const media = { id: '222', caption: 'Tagged', username: 'Kim' };
    const shop = await page('3816', true, (url, credential, init) => {
      if (credential !== 'Bearer synthetic-user')
        throw Error('Expected user token');
      if (url.pathname.endsWith('/tags')) return { data: [media] };
      if (url.pathname.endsWith('/3816'))
        return url.searchParams.get('fields')?.includes('mentioned_comment')
          ? {
              id: '3816',
              mentioned_comment: {
                id: '333',
                text: 'Hello @cafe',
                username: 'Lee',
                media,
              },
            }
          : { id: '3816', mentioned_media: media };
      if (url.pathname.endsWith('/3816/likes')) {
        actions.push([init?.method, Object.fromEntries(url.searchParams)]);
        return { success: true };
      }
      if (url.pathname.endsWith('/3816/mentions')) {
        actions.push([
          init?.method,
          Object.fromEntries(new URLSearchParams(String(init.body))),
        ]);
        return { id: String(990 + actions.length) };
      }
    });
    await shop.read();
    await signed(
      {
        id: '3816',
        time: 1775712300,
        changes: [
          {
            field: 'mentions',
            value: { media_id: '222', caption: 'Hello @cafe', username: 'Kim' },
          },
          {
            field: 'mentions',
            value: {
              media_id: '222',
              comment_id: '333',
              text: 'Hello @cafe',
              username: 'Lee',
            },
          },
        ],
      },
      'local-facebook'
    );
    const initial = await shop.read();
    const comment = initial.rows.find((r: any) => r.type === 'comment');
    const caption = initial.rows.find((r: any) => r.type === 'caption');
    const tag = (await shop.read('?source=directory')).rows[0];
    expect(initial.like).toBe('missing_consent');
    const act = (mentionId: string, payload: object) =>
      shop.http(
        shop.path + '/send',
        post({ key: crypto.randomUUID(), mentionId, ...payload })
      );
    expect((await act(tag.id, { liked: true })).status).toBe(422);
    expect((await act(tag.id, { text: 'Never' })).ok).toBe(false);
    expect((await act(comment.id, { text: 'Reply' })).ok).toBe(true);
    expect((await act(caption.id, { text: 'Comment' })).ok).toBe(true);
    shop.state.scopes.push('instagram_manage_engagement');
    expect((await act(comment.id, { liked: true })).ok).toBe(true);
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '0');
    const before = shop.state.requests.length;
    expect((await act(comment.id, { liked: false })).status).toBe(403);
    expect(shop.state.requests).toHaveLength(before);
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '1');
    expect((await act(tag.id, { liked: true })).ok).toBe(true);
    expect((await shop.read()).rows.every((r: any) => r.liked)).toBe(true);
    expect((await act(caption.id, { liked: false })).ok).toBe(true);
    expect((await shop.read('?source=directory')).rows[0].liked).toBe(false);
    shop.state.tasks = [];
    expect((await act(comment.id, { text: 'Never' })).ok).toBe(false);
    expect(actions).toEqual([
      ['POST', { media_id: '222', comment_id: '333', message: 'Reply' }],
      ['POST', { media_id: '222', message: 'Comment' }],
      ['POST', { comment_id: '333' }],
      ['POST', { media_id: '222' }],
      ['DELETE', { media_id: '222' }],
    ]);
  });

  it('opens only the authorized Facebook reference, permits handling but refuses all external writes and withdraws a stale link', async () => {
    const shop = await page('3817', false, () => undefined);
    shop.state.scopes.push('pages_manage_engagement');
    await shop.read();
    const value = { post_id: '222_1', message: 'Post', from: { name: 'Pat' } };
    const send = (values: object[]) =>
      inbox.deliver({
        object: 'page',
        entry: [
          {
            id: '3817',
            time: 1775712300,
            changes: values.map((value) => ({ field: 'mention', value })),
          },
        ],
      });
    const comment = { ...value, comment_id: '222_2', message: 'Comment' };
    await send([value, comment]);
    const pageData = await shop.read();
    const row = pageData.rows.find((r: any) => r.type === 'comment');
    const link = '?target=' + row.id;
    expect((await shop.read(link)).rows).toMatchObject([
      { type: 'comment', canReply: false, lastSeenVisitorCommentId: '222_2' },
    ]);
    for (const action of [{ text: 'Never' }, { liked: true }])
      expect(
        (
          await shop.http(
            shop.path + '/send',
            post({ key: crypto.randomUUID(), mentionId: row.id, ...action })
          )
        ).ok
      ).toBe(false);
    const change = post({
      generation: pageData.generation,
      handled: true,
      items: [{ mentionId: row.id, lastSeenVisitorCommentId: '222_2' }],
    });
    expect(
      await (await shop.http(shop.path + '/handling', change)).json()
    ).toEqual({ changed: 1, skipped: 0 });
    expect(
      (await (await inbox.workspace()).http(shop.path + link)).status
    ).toBe(403);
    await send([{ ...comment, verb: 'remove' }]);
    expect((await shop.read(link)).rows).toEqual([]);
    shop.state.tasks = [];
    await verifyMentions(inbox, shop);
    expect((await shop.read()).manage).toBe(false);
    expect((await shop.http(shop.path + '/handling', change)).status).toBe(403);
  });

  it('withdraws a private Instagram reference when the reply check confirms it has become inaccessible', async () => {
    const shop = await page('3819', true, (url) => {
      if (url.pathname.endsWith('/3819'))
        return { id: '3819', mentioned_comment: null };
    });
    await shop.read();
    await signed(
      {
        id: '3819',
        time: 1775712300,
        changes: [
          {
            field: 'mentions',
            value: {
              media_id: '222',
              comment_id: '333',
              text: 'Now private',
              username: 'Pat',
            },
          },
        ],
      },
      'local-facebook'
    );
    const [item] = (await shop.read()).rows;
    expect(
      (
        await shop.http(
          shop.path + '/send',
          post({ key: crypto.randomUUID(), mentionId: item.id, text: 'Hi' })
        )
      ).ok
    ).toBe(false);
    expect((await shop.read('?target=' + item.id)).rows).toEqual([]);
  });

  it('resolves only missing references with the user credential on Instagram via Facebook and denies stale bindings', async () => {
    const calls: string[] = [];
    const item = {
      id: '771',
      caption: 'Visit @cafe',
      username: 'Lee',
      permalink: 'https://www.instagram.com/reel/AB/',
    };
    const shop = await page('3613', true, (url, credential) => {
      if (
        url.pathname.endsWith('/3613') &&
        credential === 'Bearer synthetic-user'
      ) {
        const fields = url.searchParams.get('fields')!;
        calls.push(fields);
        if (fields.includes('mentioned_media.media_id(771)'))
          return { id: '3613', mentioned_media: item };
        if (fields.includes('mentioned_comment.comment_id(772)'))
          return {
            id: '3613',
            mentioned_comment: {
              id: '772',
              username: 'Pat',
              text: 'Found @cafe',
              media: item,
            },
          };
      }
    });
    expect(await shop.read()).toMatchObject({
      rows: [],
      types: ['caption', 'comment', 'tag'],
    });
    const entry = {
      id: '3613',
      time: 1775712300,
      changes: [
        { field: 'mentions', value: { media_id: '771' } },
        { field: 'mentions', value: { media_id: '771', comment_id: '772' } },
      ],
    };
    await signed(entry, 'local-facebook');
    await signed(entry, 'local-facebook');
    const result = await shop.read();
    expect(result.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'comment',
          author: 'Pat',
          text: 'Found @cafe',
          canReply: true,
        }),
        expect.objectContaining({
          type: 'caption',
          author: 'Lee',
          text: 'Visit @cafe',
          canReply: true,
        }),
      ])
    );
    expect(calls).toHaveLength(2);
    shop.state.tasks = [];
    await verifyMentions(inbox, shop);
    expect((await shop.read()).rows.every((row: any) => !row.canReply)).toBe(
      true
    );
    shop.state.bound = '888';
    await expect(verifyMentions(inbox, shop)).rejects.toMatchObject({
      status: 403,
    });
    expect((await shop.http(shop.path)).status).toBe(403);
  });

  it('supplements Facebook references once via the worker, without importing comments from the tagged list or relying on a feed subscription', async () => {
    const tagged: string[] = [];
    const shop = await page('3614', false, (url, credential) => {
      if (credential !== 'Bearer synthetic-token') throw Error('Page required');
      if (url.pathname.endsWith('/3614/tagged')) {
        const after = url.searchParams.get('after');
        tagged.push(after || 'first');
        if (after === 'more')
          return {
            data: [
              {
                id: '881_3',
                message: 'Older post',
                from: { name: 'Pat' },
                created_time: '2026-01-02T00:00:00Z',
              },
            ],
          };
        return {
          data: [
            {
              id: '881_1',
              message: 'Earlier body',
              from: { name: 'Pat' },
              created_time: '2026-03-01T00:00:00Z',
              permalink_url: 'https://www.facebook.com/881/posts/1',
            },
          ],
          paging: { next: 'not a URL to follow', cursors: { after: 'more' } },
        };
      }
      if (url.pathname.endsWith('/881_2'))
        return { id: '881_2', message: 'Nice @cafe', from: { name: 'Kim' } };
      if (url.pathname.endsWith('/881_9'))
        return Response.json(
          { error: { code: 100, error_subcode: 33 } },
          { status: 400 }
        );
    });
    expect(await shop.read()).toMatchObject({
      rows: [],
      types: ['post', 'comment'],
    });
    const entry = {
      id: '3614',
      time: 1775712300,
      changes: [
        {
          field: 'mention',
          value: {
            post_id: '881_1',
            message: 'New post',
            from: { name: 'Pat' },
          },
        },
        { field: 'mention', value: { post_id: '881_1', comment_id: '881_2' } },
        { field: 'mention', value: { post_id: '881_1', comment_id: '881_9' } },
      ],
    };
    expect(
      (await inbox.deliver({ object: 'page', entry: [entry] })).status
    ).toBe(200);
    expect((await shop.read()).rows).toHaveLength(2);
    expect(tagged).toEqual([]);
    const worker = inbox.app.get(SocialCommentImportActivity);
    async function step() {
      const job = (await worker.pendingSocialComments(null, ['facebook'])).find(
        (j) => j.integrationId === shop.id
      );
      if (!job) return false;
      await worker.importSocialComments(job);
      return true;
    }
    expect(await step()).toBe(true);
    expect(await step()).toBe(true);
    expect(await step()).toBe(false);
    const rows = (await shop.read()).rows;
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'post',
          text: 'New post',
          permalink: 'https://www.facebook.com/881/posts/1',
          canReply: false,
        }),
        expect.objectContaining({
          type: 'post',
          text: 'Older post',
          canReply: false,
        }),
        expect.objectContaining({
          type: 'comment',
          text: 'Nice @cafe',
          canReply: false,
        }),
      ])
    );
    expect(tagged).toEqual(['first', 'more']);
    shop.state.scopes = shop.state.scopes.filter(
      (scope) => scope !== 'pages_manage_metadata'
    );
    await verifyMentions(inbox, shop);
    expect(await shop.read()).toMatchObject({
      types: ['post'],
      rows: [{ text: 'Earlier body', canReply: false }],
    });
  });

  it('queries saved mentions and confirmed responses before paging, retaining the original identity and time', async () => {
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    const shop = await instagram(inbox, '3615');
    const path = shop.path + 'mentions';
    const requests = graph((url) => {
      if (url.pathname.endsWith('/me')) return { user_id: '3615' };
      if (url.pathname.endsWith('/subscribed_apps'))
        return { data: [{ id: '600', subscribed_fields: ['comments'] }] };
    });
    const read = async (suffix = '') =>
      (await shop.http(path + '?' + suffix)).json();
    await read();
    const first = '2026-01-01T00:00:00.000Z';
    await signed({
      id: '3615',
      time: 1775712300,
      changes: Array.from({ length: 21 }, (_, i) => ({
        field: 'mentions',
        value: {
          media_id: String(700 + i),
          comment_id: String(900 + i),
          from: { username: 'Visitor ' + i },
          text: 'Question ' + i,
          timestamp: new Date(Date.parse(first) + i * 1000).toISOString(),
          ...(i === 0 && {
            replies: {
              data: [
                {
                  id: '9010',
                  from: { id: '3615', username: 'Shop' },
                  text: 'Blue coffee',
                  timestamp: '2026-02-01T00:00:00.000Z',
                },
                {
                  id: '9011',
                  from: { id: '3615' },
                  text: 'Unlisted',
                  hidden: true,
                },
                { id: '9012', from: { id: '123' }, text: 'Elsewhere' },
              ],
            },
          }),
        },
      })),
    });
    const start = await read();
    expect(start.rows).toHaveLength(20);
    expect(start.rows[0].text).toBe('Question 20');
    const before = requests.length;
    expect((await read('cursor=' + start.cursor)).rows).toMatchObject([
      { text: 'Question 0' },
    ]);
    expect(
      (await shop.http(path + '?order=oldest&cursor=' + start.cursor)).status
    ).toBe(400);
    expect(
      (await read('generation=' + start.generation + '&q=question%200')).rows
    ).toHaveLength(1);
    expect(requests.slice(before)).toEqual([]);
    expect((await read('order=oldest')).rows[0].text).toBe('Question 0');
    expect(
      (
        await read(
          'q=%20bLuE%20&from=' +
            first +
            '&to=' +
            first +
            '&type=comment&reply=yes&handling=unhandled'
        )
      ).rows
    ).toMatchObject([
      {
        author: 'Visitor 0',
        publishedAt: first,
        responses: [{ text: 'Blue coffee' }],
      },
    ]);
    for (const term of [
      'handling=handled',
      'q=unlisted',
      'q=elsewhere',
      'reply=no',
      'type=caption',
    ])
      expect((await read(term)).rows).toEqual([]);
    expect((await read('q=visitor%2020')).rows).toHaveLength(1);
    expect(
      (await shop.http(path + '?from=2026-01-02T00:00:00Z&to=' + first)).status
    ).toBe(400);
    expect(requests.some((u) => u.pathname.endsWith('/tags'))).toBe(false);
  });

  it('archives immediately after connection and withdraws a revoked viewer from the version stream', async () => {
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    const shop = await inbox.workspace();
    graph((url) => {
      if (url.pathname.endsWith('/me')) return { user_id: '3616' };
      if (url.pathname.endsWith('/media')) return { data: [] };
      if (url.pathname.endsWith('/subscribed_apps'))
        return {
          data: [{ id: '600', subscribed_fields: ['mentions', 'comments'] }],
        };
    });
    const connection = await inbox.app
      .get(IntegrationService)
      .createOrUpdateIntegration(
        undefined,
        false,
        shop.organization.id,
        'Shop',
        undefined,
        'social',
        '3616',
        'instagram-standalone',
        'synthetic-token'
      );
    const path = '/social-comments/' + connection?.id + '/mentions';
    const send = (id: string) =>
      signed({
        id: '3616',
        time: Date.now(),
        field: 'mentions',
        value: { media_id: id, username: 'Lee', caption: 'From connection' },
      });
    await send('10');
    const page = await (await shop.http(path)).json();
    expect(page.rows).toMatchObject([{ text: 'From connection' }]);
    const stream = await shop.http(path + '/events', {
      signal: AbortSignal.timeout(4000),
    });
    expect(stream.status).toBe(200);
    const next = events(stream);
    expect(await next()).toMatchObject({
      event: 'ready',
      data: { version: page.version },
    });
    await send('11');
    expect(await next()).toMatchObject({ event: 'change' });
    await inbox.db.userOrganization.updateMany({
      where: { organizationId: shop.organization.id, userId: shop.member.id },
      data: { disabled: true },
    });
    await send('12');
    expect(await next()).toMatchObject({ event: 'revoked' });
  });

  it('treats a personal account as ineligible and keeps tag continuations local to one binding and query', async () => {
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    const shop = await instagram(inbox, '3617');
    const path = shop.path + 'mentions';
    let personal = true;
    const calls = graph((url) => {
      if (url.pathname.endsWith('/me'))
        return {
          user_id: '3617',
          account_type: personal ? 'PERSONAL' : 'BUSINESS',
        };
      if (url.pathname.endsWith('/subscribed_apps'))
        return subscriptionDenied();
      if (url.pathname.endsWith('/tags')) {
        if (url.searchParams.get('after') === 'page2')
          return { data: [{ id: '111', caption: 'Next morning' }] };
        const tag = {
          id: '110',
          caption: 'morning',
          permalink: 'https://www.instagram.com.evil.test/p/1/',
        };
        return {
          data: [tag, tag],
          paging: { next: 'private', cursors: { after: 'page2' } },
        };
      }
    });
    expect((await shop.http(path)).status).toBe(422);
    expect(calls.some((url) => url.pathname.endsWith('/tags'))).toBe(false);
    personal = false;
    const page = await (await shop.http(path + '?q=MORNING')).json();
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0].permalink).toBeUndefined();
    expect((await shop.http(path + '?cursor=' + page.cursor)).status).toBe(400);
    expect(
      await (await shop.http(path + '?q=MORNING&cursor=' + page.cursor)).json()
    ).toMatchObject({ rows: [{ text: 'Next morning' }], cursor: null });
  });
});
