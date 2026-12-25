import 'reflect-metadata';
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
import { dmDatabase, type InboxHarness } from './direct-message-harness';
import { startComments } from './social-comment-harness';

describe.runIf(!!dmDatabase)('Instagram through Facebook Login', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    inbox = await startComments();
  });
  beforeEach(() => {
    vi.stubEnv('FACEBOOK_APP_ID', '909');
    vi.stubEnv('FRONTEND_URL', inbox.base);
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  it('requests subscription consent with Meta comments, retaining publishing and messaging grants on same-login reauthorization', async () => {
    const shop = await inbox.workspace();
    const id = await shop.channel('4522', 'instagram');
    vi.stubEnv('MIGRATE_PROVIDERS', 'instagram:instagram-standalone');
    async function requested() {
      const response = await shop.http(
        '/integrations/social/instagram?refresh=4522&purpose=social-comments'
      );
      const url = new URL((await response.json()).url);
      expect(url.hostname).toBe('www.facebook.com');
      expect(url.searchParams.get('auth_type')).toBe('rerequest');
      const grants = url.searchParams.get('scope')!.split(',');
      expect(grants).toContain('instagram_content_publish');
      expect(grants).toContain('instagram_manage_comments');
      expect(grants).not.toContain('ads_read');
      expect(grants).not.toContain('ads_management');
      expect(new Set(grants).size).toBe(grants.length);
      return grants;
    }
    vi.stubEnv('META_COMMENTS_ENABLED', undefined);
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '1');
    const baseline = await requested();
    expect(baseline).not.toContain('pages_manage_metadata');
    expect(baseline).not.toContain('instagram_manage_engagement');
    expect(baseline).not.toContain('pages_read_user_content');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
    expect(await requested()).toContain('pages_manage_metadata');
    expect(await requested()).not.toContain('instagram_manage_messages');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('META_COMMENTS_ENABLED', '0');
    expect(await requested()).toEqual(
      expect.arrayContaining([
        'pages_manage_metadata',
        'instagram_manage_messages',
      ])
    );
    const list = await (await shop.http('/integrations/list')).json();
    expect(list.integrations).toMatchObject([
      { id, identifier: 'instagram', refreshNeeded: false },
    ]);
  });

  const base = [
    'instagram_basic',
    'instagram_manage_comments',
    'pages_read_engagement',
    'pages_show_list',
  ];
  async function account(id: string) {
    const shop = await inbox.workspace();
    const integration = await shop.channel(id, 'instagram');
    await inbox.db.integration.update({
      where: { id: integration },
      data: {
        token: await inbox.app
          .get(EncryptionService)
          .encrypt('synthetic-token___synthetic-user'),
      },
    });
    return {
      ...shop,
      integration,
      path: '/social-comments/' + integration + '/',
    };
  }

  function graph(accountId: string) {
    const evidence = {
      bound: accountId,
      type: 'PAGE',
      scopes: [...base],
      tasks: ['MODERATE'],
      granular: [] as { scope: string; target_ids: string[] }[],
      respond: (_url: URL, _init?: RequestInit): unknown => undefined,
    };
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);
      if (url.origin !== 'https://graph.facebook.com')
        throw Error('Wrong host');
      const result = await evidence.respond(url, init);
      if (result instanceof Response) return result;
      if (result !== undefined) return Response.json(result);
      if (
        url.pathname.endsWith('/debug_token') &&
        url.searchParams.get('input_token') === 'synthetic-token'
      )
        return Response.json({
          data: {
            type: evidence.type,
            app_id: '909',
            is_valid: true,
            profile_id: '303',
            scopes: evidence.scopes,
            granular_scopes: evidence.granular,
          },
        });
      if (
        url.pathname.endsWith('/debug_token') &&
        url.searchParams.get('input_token') === 'synthetic-user'
      )
        return Response.json({
          data: {
            type: 'USER',
            app_id: '909',
            is_valid: true,
            scopes: evidence.scopes,
            granular_scopes: evidence.granular,
          },
        });
      if (
        url.pathname.endsWith('/me/accounts') &&
        new Headers(init?.headers).get('authorization') ===
          'Bearer synthetic-user'
      )
        return Response.json({
          data: [
            {
              id: '303',
              instagram_business_account: { id: evidence.bound },
              tasks: evidence.tasks,
            },
          ],
        });
      if (
        new Headers(init?.headers).get('authorization') !==
        'Bearer synthetic-token'
      )
        throw Error('Wrong Page credential');
      if (url.pathname.endsWith('/me')) return Response.json({ id: '303' });
      throw Error('Unexpected Meta request ' + url.pathname);
    });
    return evidence;
  }

  it('rechecks the private Page grant, recipient and media before sending from an on-demand Instagram reply', async () => {
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const shop = await account('989778');
    const data = graph('989778');
    data.scopes.push('pages_manage_metadata');
    await inbox.db.directMessageCapability.update({
      where: { integrationId: shop.integration },
      data: { grants: ['pages_manage_metadata', 'instagram_manage_messages'] },
    });
    const post = { id: '700', owner: { id: '989778' } };
    const child = {
      id: '702',
      from: { id: '713' },
      text: 'More?',
      timestamp: new Date().toISOString(),
      media: { id: '700' },
      parent_id: '701',
      hidden: false,
    };
    const sent: unknown[] = [];
    data.respond = (url, init) => {
      const credential = new Headers(init?.headers).get('authorization');
      if (
        url.pathname.endsWith('/me/messages') &&
        credential === 'Bearer synthetic-token'
      ) {
        sent.push(JSON.parse(String(init?.body)));
        return { message_id: 'reply.ig', recipient_id: '713' };
      }
      if (credential !== 'Bearer synthetic-user') return;
      if (url.pathname.endsWith('/media')) return { data: [post] };
      if (url.pathname.endsWith('/700/comments'))
        return {
          data: [
            {
              id: '701',
              from: { id: '711' },
              text: 'Stock?',
              replies: { data: [child] },
            },
          ],
        };
      if (url.pathname.endsWith('/700')) return post;
      if (url.pathname.endsWith('/702')) return child;
    };
    const page = await (await shop.http(shop.path + 'discussions')).json();
    const target = page.rows[0].replies[0].privateReply.target;
    const send = async () =>
      (
        await shop.http(shop.path + 'private-reply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            target,
            postId: '700',
            key: crypto.randomUUID(),
            text: 'In stock',
          }),
        })
      ).json();
    expect(await send()).toEqual({ status: 'missing_consent' });
    data.scopes.push('instagram_manage_messages');
    child.from.id = '714';
    expect(await send()).toEqual({ status: 'restricted' });
    child.from.id = '713';
    child.media.id = '900';
    expect(await send()).toEqual({ status: 'restricted' });
    child.media.id = '700';
    expect((await send()).status).toBe('sent');
    expect(sent).toEqual([
      { recipient: { comment_id: '702' }, message: { text: 'In stock' } },
    ]);
  });

  it('gates both Instagram likes grants independently and checks each asset without taking away replies', async () => {
    const shop = await account('989771');
    const evidence = graph('989771');
    const optional = ['instagram_manage_engagement', 'pages_read_user_content'];
    const access = async () =>
      (await shop.http(shop.path + 'capabilities')).json();
    const consent = async () => {
      const result = await shop.http(
        '/integrations/social/instagram?refresh=989771&purpose=social-comments'
      );
      return new URL((await result.json()).url).searchParams
        .get('scope')!
        .split(',');
    };
    expect(await consent()).not.toContain(optional[0]);
    expect((await access()).actions?.like).toBeUndefined();
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '1');
    const requested = await consent();
    expect(requested).toEqual(expect.arrayContaining(optional));
    expect(requested).toContain('pages_manage_metadata');
    expect(new Set(requested).size).toBe(requested.length);
    for (const scope of optional) {
      evidence.scopes = [...base, scope];
      expect(await access()).toMatchObject({
        read: true,
        manage: true,
        actions: { like: 'missing_consent', unlike: 'missing_consent' },
      });
    }
    evidence.scopes = [...base, ...optional];
    evidence.granular = [{ scope: optional[0], target_ids: ['989772'] }];
    expect((await access()).actions.like).toBe('missing_consent');
    evidence.granular = [
      { scope: optional[0], target_ids: ['989771'] },
      { scope: optional[1], target_ids: ['303'] },
    ];
    expect((await access()).actions).toMatchObject({
      like: 'allowed',
      unlike: 'allowed',
    });
    evidence.tasks = [];
    expect((await access()).actions.like).toBe('role');
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '0');
    expect((await access()).actions?.like).toBeUndefined();
    expect(await consent()).not.toContain(optional[1]);
  });

  it('likes only an eligible Instagram child using the granted user credential and keeps ambiguous writes guarded', async () => {
    const shop = await account('989772');
    const evidence = graph('989772');
    const writes: string[] = [];
    const calls: string[] = [];
    let product = 'REELS',
      owner = '989772',
      hidden = false,
      lost = false;
    evidence.respond = ({ pathname, searchParams }, init) => {
      calls.push(pathname);
      if (
        new Headers(init?.headers).get('authorization') !==
        'Bearer synthetic-user'
      )
        return;
      if (pathname.endsWith('/820'))
        return { id: '820', owner: { id: owner }, media_product_type: product };
      if (pathname.endsWith('/821'))
        return {
          id: '821',
          media: { id: '820' },
          parent_id: '822',
          hidden: false,
        };
      if (pathname.endsWith('/822'))
        return { id: '822', media: { id: '820' }, hidden };
      if (
        pathname.endsWith('/989772/likes') &&
        searchParams.get('comment_id') === '821'
      ) {
        writes.push(init!.method!);
        if (lost) return new Response(null, { status: 502 });
        return { success: true };
      }
      if (pathname.endsWith('/820/comments')) return { id: '825' };
    };
    const key = crypto.randomUUID();
    const send = (action: object) =>
      shop.http(shop.path + 'send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key, postId: '820', ...action }),
      });
    const like = () => send({ targetId: '821', liked: true });
    const disabled = await like();
    expect(disabled.status).toBe(403);
    expect(await disabled.json()).toMatchObject({ reason: 'unavailable' });
    expect(calls).toHaveLength(0);
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '1');
    expect(await (await like()).json()).toMatchObject({
      reason: 'missing_consent',
    });
    expect(
      (await send({ key: crypto.randomUUID(), text: 'Still public' })).status
    ).toBe(201);
    evidence.scopes.push(
      'instagram_manage_engagement',
      'pages_read_user_content'
    );
    product = 'STORY';
    expect((await like()).status).toBe(400);
    product = 'FEED';
    owner = '650';
    expect((await like()).status).toBe(400);
    owner = '989772';
    hidden = true;
    expect((await like()).status).toBe(400);
    hidden = false;
    expect(await (await like()).json()).toMatchObject({ status: 'confirmed' });
    expect(await (await like()).json()).toMatchObject({ status: 'confirmed' });
    expect(
      await (
        await send({ key: crypto.randomUUID(), targetId: '821', liked: false })
      ).json()
    ).toMatchObject({ status: 'confirmed' });
    lost = true;
    const attempt = { key: crypto.randomUUID(), targetId: '821', liked: true };
    expect(await (await send(attempt)).json()).toEqual({ status: 'uncertain' });
    expect(await (await send(attempt)).json()).toEqual({ status: 'uncertain' });
    expect(writes).toEqual(['POST', 'DELETE', 'POST']);
  });

  it('shares the Instagram likes burst limit between adding and removing likes without blocking comments', async () => {
    const shop = await account('989773');
    const evidence = graph('989773');
    vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '1');
    evidence.scopes.push(
      'instagram_manage_engagement',
      'pages_read_user_content'
    );
    let writes = 0;
    evidence.respond = ({ pathname }) => {
      if (pathname.endsWith('/820'))
        return {
          id: '820',
          owner: { id: '989773' },
          media_product_type: 'FEED',
        };
      if (pathname.endsWith('/821'))
        return { id: '821', media: { id: '820' }, hidden: false };
      if (pathname.endsWith('/989773/likes')) {
        writes++;
        return { success: true };
      }
      if (pathname.endsWith('/820/comments')) return { id: '866' };
    };
    const send = (action: object) =>
      shop.http(shop.path + 'send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key: crypto.randomUUID(),
          postId: '820',
          ...action,
        }),
      });
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = Date.now();
    try {
      for (let i = 0; i < 50; i++)
        expect((await send({ targetId: '821', liked: i % 2 === 0 })).ok).toBe(
          true
        );
      expect((await send({ targetId: '821', liked: true })).ok).toBe(false);
      expect(writes).toBe(50);
      expect((await send({ text: 'Still public' })).ok).toBe(true);
      vi.setSystemTime(now + 5001);
      expect((await send({ targetId: '821', liked: true })).ok).toBe(true);
      expect(writes).toBe(51);
    } finally {
      vi.useRealTimers();
    }
  }, 90000);

  it('uses the current user grant for an owned Instagram reply and refuses a changed Page role without asking for consent', async () => {
    const shop = await account('989777');
    const evidence = graph('989777');
    const writes: string[] = [];
    evidence.respond = (url, init) => {
      if (
        new Headers(init?.headers).get('authorization') !==
        'Bearer synthetic-user'
      )
        return;
      if (url.pathname.endsWith('/820'))
        return { id: '820', owner: { id: '989777' }, is_comment_enabled: true };
      if (url.pathname.endsWith('/821'))
        return { id: '821', media: { id: '820' }, hidden: false };
      if (init?.method === 'POST') {
        writes.push(url.pathname.split('/').slice(2).join('/'));
        return { id: '823' };
      }
    };
    const send = () =>
      shop.http(shop.path + 'send', {
        method: 'POST',
        headers: { ...shop.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          key: crypto.randomUUID(),
          postId: '820',
          targetId: '821',
          text: 'Available',
        }),
      });
    expect(await (await send()).json()).toEqual({
      status: 'confirmed',
      id: '823',
    });
    evidence.tasks = ['ANALYZE'];
    const denied = await send();
    expect(denied.status).toBe(422);
    expect(await denied.json()).toMatchObject({ reason: 'role' });
    expect(writes).toEqual(['821/replies']);
  });

  it('checks the current Page credential, linked Instagram account and asset grants even for legacy connections without a recorded grant list', async () => {
    const shop = await account('4523');
    const evidence = graph('4523');
    const capabilities = () => shop.http(shop.path + 'capabilities');
    evidence.respond = ({ pathname }) =>
      pathname.endsWith('/me') ? {} : undefined;
    expect((await capabilities()).status).toBe(502);
    evidence.respond = () => undefined;
    evidence.bound = '';
    expect((await capabilities()).status).toBe(502);
    evidence.bound = '4523';
    expect(await (await capabilities()).json()).toMatchObject({
      read: true,
      manage: true,
      mode: 'on-demand',
    });
    evidence.bound = '4524';
    expect((await capabilities()).status).toBe(403);
    evidence.bound = '4523';
    evidence.type = 'USER';
    expect((await capabilities()).ok).toBe(false);
    evidence.type = 'PAGE';
    evidence.granular = [
      { scope: 'instagram_manage_comments', target_ids: ['4524'] },
    ];
    expect(await (await capabilities()).json()).toMatchObject({
      read: false,
      manage: false,
      reason: 'missing_consent',
    });
    expect((await shop.http(shop.path + 'discussions')).status).toBe(409);
  });

  it('uses the linked user credential for media and reply pages and leaves a reader without a moderation task in read-only mode', async () => {
    const shop = await account('4525');
    const evidence = graph('4525');
    evidence.tasks = ['ANALYZE'];
    const paging = {
      next: 'https://graph.facebook.com/private',
      cursors: { after: 'older' },
    };
    evidence.respond = ({ pathname, searchParams }, init) => {
      if (
        new Headers(init?.headers).get('authorization') !==
        'Bearer synthetic-user'
      )
        return;
      if (
        pathname.endsWith('/4525/media') &&
        searchParams.get('limit') === '20'
      )
        return { data: [{ id: '81', owner: { id: '4525' } }] };
      if (
        pathname.endsWith('/81/comments') &&
        searchParams.get('limit') === '50' &&
        searchParams.get('fields')?.includes('replies.limit(25)')
      )
        return searchParams.get('after') === 'older'
          ? { data: [] }
          : {
              data: [
                { id: '71', text: 'Question', replies: { data: [], paging } },
              ],
              paging,
            };
      if (
        pathname.endsWith('/71/replies') &&
        searchParams.get('after') === 'older' &&
        searchParams.get('limit') === '25'
      )
        return { data: [{ id: '72', text: 'Answer' }] };
    };
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({ read: true, manage: false });
    const first = await (await shop.http(shop.path + 'discussions')).json();
    expect(first.rows).toMatchObject([
      { id: '71', root: { author: null, text: 'Question' } },
    ]);
    expect(
      await (
        await shop.http(
          shop.path + 'replies?cursor=' + first.rows[0].replyCursor
        )
      ).json()
    ).toMatchObject({ rows: [{ id: '72', text: 'Answer' }] });
    expect(
      await (
        await shop.http(shop.path + 'discussions?cursor=' + first.cursor)
      ).json()
    ).toMatchObject({ rows: [] });
  });

  it('keeps feed and messaging fields when subscribing the linked Page and archives both verified Instagram event shapes for a read-only member', async () => {
    const shop = await account('4526');
    const evidence = graph('4526');
    evidence.scopes.push('pages_manage_metadata');
    evidence.tasks = ['ANALYZE'];
    let fields = ['messages'];
    evidence.respond = ({ pathname, searchParams }, init) => {
      if (pathname.endsWith('/909/subscriptions'))
        return {
          data: [
            {
              object: 'instagram',
              active: true,
              fields: [{ name: 'comments' }],
            },
          ],
        };
      if (
        pathname.endsWith('/me/subscribed_apps') &&
        new Headers(init?.headers).get('authorization') ===
          'Bearer synthetic-token'
      ) {
        if (init?.method === 'POST') {
          const requested = searchParams.get('subscribed_fields')!.split(',');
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
          fields = requested;
          return { success: true };
        }
        return {
          data: [
            { id: '777', subscribed_fields: ['comments'] },
            { id: '909', subscribed_fields: fields },
          ],
        };
      }
    };
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({ mode: 'archive', read: true, manage: false });
    expect(fields.sort()).toEqual(['feed', 'messages']);
    const timestamp = '2026-01-01T10:00:00.000Z';
    const value = {
      id: '105',
      media: { id: '84', timestamp, caption: 'New', owner: { id: '4526' } },
      from: { id: '500', username: 'Lee' },
      timestamp,
      text: 'Question',
    };
    const delivery = (entry: object) =>
      inbox.deliver(
        { object: 'instagram', entry: [{ id: '4526', ...entry }] },
        'instagram-standalone',
        'local-facebook'
      );
    expect(
      (await delivery({ changes: [{ field: 'comments', value }] })).ok
    ).toBe(true);
    expect(
      (
        await delivery({
          field: 'comments',
          value: { ...value, id: '106', parent_id: '105', text: 'Reply' },
        })
      ).ok
    ).toBe(true);
    expect(
      await (await shop.http(shop.path + 'discussions')).json()
    ).toMatchObject({
      rows: [
        {
          id: '105',
          root: { text: 'Question' },
          replies: [{ id: '106', text: 'Reply' }],
        },
      ],
    });
    evidence.scopes.splice(evidence.scopes.indexOf('pages_manage_metadata'), 1);
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({ mode: 'on-demand', read: true, manage: false });
  });

  it('uses saved consent as a ceiling and follows Page role continuations without mistaking transient errors or empty pages for denial', async () => {
    const shop = await account('4527');
    const evidence = graph('4527');
    evidence.respond = ({ pathname, searchParams }) => {
      if (pathname.endsWith('/me/accounts'))
        return searchParams.has('after')
          ? {
              data: [
                {
                  id: '303',
                  instagram_business_account: { id: '4527' },
                  tasks: ['MANAGE'],
                },
              ],
            }
          : {
              data: [],
              paging: { next: 'more', cursors: { after: 'next-page' } },
            };
      if (pathname.endsWith('/4527/media'))
        return { data: [{ id: '82', owner: { id: '4527' } }] };
      if (pathname.endsWith('/82/comments'))
        return Response.json(
          { error: { code: 283, message: 'Ambiguous permission error' } },
          { status: 400 }
        );
    };
    expect((await shop.http(shop.path + 'discussions')).status).toBe(502);
    await inbox.db.integration.update({
      where: { id: shop.integration },
      data: {
        scopes: JSON.stringify(
          base.filter((s) => s !== 'instagram_manage_comments')
        ),
      },
    });
    expect((await shop.http(shop.path + 'discussions')).status).toBe(409);
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    expect(
      (await shop.get('conversations?integrationId=' + shop.integration))
        .conversations
    ).toEqual([]);
    expect(
      (await (await shop.http('/integrations/list')).json()).integrations
    ).toMatchObject([{ id: shop.integration, refreshNeeded: false }]);
  });

  it('reports Business Manager restrictions without offering ad access on reauthorization', async () => {
    const shop = await account('4528');
    const evidence = graph('4528');
    evidence.scopes.push('business_management');
    evidence.respond = ({ pathname }) => {
      if (pathname.endsWith('/4528/media'))
        return { data: [{ id: '83', owner: { id: '4528' } }] };
      if (pathname.endsWith('/83/comments'))
        return evidence.scopes.some((s) =>
          ['ads_read', 'ads_management'].includes(s)
        )
          ? { data: [] }
          : Response.json(
              {
                error: {
                  code: 10,
                  message:
                    'Business Manager role requires ads_read or ads_management',
                },
              },
              { status: 403 }
            );
    };
    const path = shop.path + 'discussions';
    const url =
      '/integrations/social/instagram?refresh=4528&purpose=social-comments';
    const requested = async () =>
      new URL((await (await shop.http(url)).json()).url).searchParams
        .get('scope')!
        .split(',');
    const response = await shop.http(path);
    expect(response.status).toBe(403);
    const restriction = await response.json();
    expect(restriction).toMatchObject({ reason: 'business_role' });
    expect(restriction).not.toHaveProperty('canRequestAds');
    expect(await requested()).not.toContain('ads_read');
    expect(await requested()).not.toContain('ads_management');
    for (const grant of ['ads_read', 'ads_management']) {
      evidence.scopes = [...base, grant];
      expect((await shop.http(path)).ok).toBe(true);
      expect(await requested()).not.toContain('ads_read');
    }
  });

  it('reads a collaborator’s comments and subsequent reply pages through the collaborator edge only', async () => {
    const shop = await account('4529');
    const evidence = graph('4529');
    evidence.respond = ({ pathname, searchParams }) => {
      if (pathname.endsWith('/4529/media'))
        return {
          data: [
            { id: '85', owner: { id: '123' }, media_product_type: 'FEED' },
          ],
        };
      if (
        pathname.endsWith('/4529/collaborative_media_comments') &&
        searchParams.get('media_id') === '85'
      ) {
        if (
          searchParams.get('parent_comment_id') === '93' &&
          searchParams.get('after') === 'child' &&
          searchParams.get('limit') === '25'
        )
          return { data: [{ id: '95', text: 'Later reply', username: 'Kim' }] };
        if (
          searchParams.get('fields')?.includes('username') &&
          !searchParams.get('fields')?.includes('from')
        )
          return {
            data: [
              {
                id: '93',
                text: 'Shared',
                username: 'Sam',
                replies: {
                  data: [{ id: '94', text: 'First reply' }],
                  paging: { next: 'more', cursors: { after: 'child' } },
                },
              },
            ],
          };
      }
    };
    const first = await (await shop.http(shop.path + 'discussions')).json();
    expect(first.rows).toMatchObject([
      {
        id: '93',
        post: { access: 'collaborator' },
        root: { author: { username: 'Sam' } },
      },
    ]);
    expect(first.rows[0].post.nativeOrder).toBeUndefined();
    expect(
      await (
        await shop.http(
          shop.path + 'replies?cursor=' + first.rows[0].replyCursor
        )
      ).json()
    ).toMatchObject({ rows: [{ id: '95', text: 'Later reply' }] });
  });

  it('offers original order only for eligible owned top-level media, rejecting other orders’ cursors and revoked grants', async () => {
    const shop = await account('4530');
    const evidence = graph('4530');
    const media = [
      {
        id: '86',
        owner: { id: '4530' },
        media_product_type: 'FEED',
        media_type: 'IMAGE',
      },
      {
        id: '87',
        owner: { id: '4530' },
        media_product_type: 'STORY',
        media_type: 'VIDEO',
      },
    ];
    evidence.respond = ({ pathname, searchParams }) => {
      if (pathname.endsWith('/4530/media')) return { data: media };
      if (pathname.endsWith('/86')) return media[0];
      if (pathname.endsWith('/86/comments'))
        return {
          data: [{ id: '123', text: 'Newest' }],
          paging: { next: 'more', cursors: { after: 'next' } },
        };
      if (pathname.endsWith('/86/ordered_comments'))
        return searchParams.has('after')
          ? { data: [{ id: '125', text: 'Second page' }] }
          : {
              data: [{ id: '124', text: 'Pinned' }],
              paging: { next: 'more', cursors: { after: 'original-next' } },
            };
    };
    const [owned, story] = (await (await shop.http(shop.path + 'posts')).json())
      .rows;
    expect(owned.nativeOrder).toEqual(expect.any(String));
    expect(story.nativeOrder).toBeUndefined();
    const path = shop.path + 'native-post/' + owned.nativeOrder + '/';
    const newest = await (await shop.http(path + 'newest')).json();
    expect(newest.rows).toMatchObject([{ id: '123' }]);
    expect(
      (await shop.http(path + 'original?cursor=' + newest.cursor)).status
    ).toBe(400);
    const original = await (await shop.http(path + 'original')).json();
    expect(original.rows).toMatchObject([{ id: '124' }]);
    expect(
      (
        await (
          await shop.http(path + 'original?cursor=' + original.cursor)
        ).json()
      ).rows
    ).toMatchObject([{ id: '125' }]);
    evidence.scopes = base.filter((s) => s !== 'instagram_basic');
    await shop.http(shop.path + 'capabilities');
    expect((await shop.http(path + 'original')).status).toBe(409);
  });

  it('allows the existing archive during a temporary grant outage but immediately withdraws it on a confirmed wrong token type', async () => {
    const shop = await account('4531');
    const evidence = graph('4531');
    evidence.scopes.push('pages_manage_metadata');
    let fail = false;
    evidence.respond = ({ pathname }) => {
      if (fail && pathname.endsWith('/debug_token'))
        return new Response('', { status: 502 });
      if (pathname.endsWith('/909/subscriptions'))
        return {
          data: [{ object: 'instagram', active: true, fields: ['comments'] }],
        };
      if (pathname.endsWith('/me/subscribed_apps'))
        return { data: [{ id: '909', subscribed_fields: ['feed'] }] };
    };
    const path = shop.path + 'capabilities';
    expect(await (await shop.http(path)).json()).toMatchObject({
      mode: 'archive',
      read: true,
      manage: true,
    });
    fail = true;
    expect(await (await shop.http(path)).json()).toMatchObject({
      mode: 'archive',
      read: true,
      manage: false,
    });
    fail = false;
    evidence.type = 'USER';
    expect((await shop.http(path)).status).toBe(403);
    expect((await shop.http(shop.path + 'discussions')).status).toBe(403);
    evidence.type = 'PAGE';
    await inbox.db.integration.update({
      where: { id: shop.integration },
      data: { refreshNeeded: true },
    });
    expect(await (await shop.http(path)).json()).toMatchObject({
      read: false,
      manage: false,
      reason: 'expired',
    });
  });

  it('only prompts after a specific missing Instagram grant, preserving an empty account or ambiguous and transient provider errors', async () => {
    const shop = await account('4532');
    const evidence = graph('4532');
    const path = shop.path + 'discussions';
    let failure: Response | undefined;
    evidence.respond = ({ pathname }) => {
      if (pathname.endsWith('/4532/media'))
        return { data: [{ id: '606', owner: { id: '4532' } }] };
      if (pathname.endsWith('/606/comments')) return failure ?? { data: [] };
    };
    expect(await (await shop.http(path)).json()).toMatchObject({ rows: [] });
    const denied = {
      code: 10,
      message: 'Requires instagram_manage_comments permission',
    };
    failure = Response.json(
      { error: { ...denied, code: 283 } },
      { status: 403 }
    );
    expect((await shop.http(path)).status).toBe(502);
    failure = Response.json(
      { error: { ...denied, is_transient: true } },
      { status: 403 }
    );
    expect((await shop.http(path)).status).toBe(502);
    failure = Response.json({ error: denied }, { status: 403 });
    const response = await shop.http(path);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: 'missing_consent' });
  });

  it('shares simultaneous authorized reads of the same media page and leaves a failed page retryable', async () => {
    const id = String(Date.now()) + '18';
    const shop = await account(id);
    const evidence = graph(id);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const start = Date.now();
      const pages: string[] = [];
      evidence.respond = async ({ pathname, searchParams }) => {
        if (!pathname.endsWith('/' + id + '/media')) return;
        pages.push(searchParams.get('after') ?? 'first');
        if (!searchParams.has('after')) {
          // Both readers reach the same provider page before it responds.
          await new Promise((resolve) => setTimeout(resolve, 100));
          return {
            data: [{ id: '91' }],
            paging: { next: 'more', cursors: { after: 'second' } },
          };
        }
        return Date.now() === start
          ? Response.json(
              { error: { code: 80002 } },
              { headers: { 'Retry-After': '30' } }
            )
          : { data: [{ id: '92' }] };
      };
      const read = () => shop.http(shop.path + 'posts');
      const [first, second] = await Promise.all([read(), read()]);
      const { cursor, rows } = await first.json();
      expect(rows).toMatchObject([{ id: '91' }]);
      expect((await second.json()).rows).toEqual(rows);
      expect(pages).toEqual(['first']);
      const next = () =>
        shop.http(shop.path + 'posts?cursor=' + encodeURIComponent(cursor));
      expect((await next()).ok).toBe(false);
      vi.setSystemTime(start + 29999);
      expect((await next()).ok).toBe(false);
      vi.setSystemTime(start + 30000);
      expect((await (await next()).json()).rows).toMatchObject([{ id: '92' }]);
      expect(pages).toEqual(['first', 'second', 'second']);
    } finally {
      vi.useRealTimers();
    }
  });
});
