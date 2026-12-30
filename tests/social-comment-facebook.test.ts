import { DirectMessageMediaDispatch } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.dispatch';
import { commentUploadStore } from '@gitroom/nestjs-libraries/upload/direct-message.storage';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { openComments } from './social-comment-ui';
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
import { dmDatabase, type InboxHarness } from './direct-message-harness';
import {
  startComments,
  commentJobs,
  scheduleComments,
} from './social-comment-harness';

describe.runIf(!!dmDatabase)('Facebook Page comments', () => {
  let inbox: InboxHarness;
  const prefix = String(Date.now());
  let seq = 0;
  let uploadRoot: string;
  beforeAll(async () => {
    uploadRoot = mkdtempSync(join(tmpdir(), 'comment-upload-'));
    vi.stubEnv('UPLOAD_DIRECTORY', join(uploadRoot, 'public'));
    vi.stubEnv('STORAGE_PROVIDER', 'local');
    inbox = await startComments();
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '');
    vi.stubEnv('FACEBOOK_APP_ID', prefix);
  });
  beforeEach(() => {
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    vi.stubEnv('MIGRATE_PROVIDERS', '');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => {
    // A Mentions lookup can still be in flight when a browser case closes.
    // Keep the network closed until the next Page fixture installs its double.
    vi.stubGlobal('fetch', async () => {
      throw new Error('Page fixture closed');
    });
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllGlobals();
    if (uploadRoot) rmSync(uploadRoot, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  const read = [
    'pages_show_list',
    'pages_read_engagement',
    'pages_read_user_content',
  ];
  const grants = [...read, 'pages_manage_engagement', 'pages_manage_metadata'];
  async function page(answer?: (url: URL, init?: RequestInit) => unknown) {
    const shop = await inbox.workspace();
    const account = prefix + ++seq;
    const id = await shop.channel(account);
    await inbox.db.integration.update({
      where: { id },
      data: {
        refreshToken: await inbox.app
          .get(EncryptionService)
          .encrypt('synthetic-user'),
      },
    });
    const path = '/social-comments/' + id + '/';
    const state = {
      grants: grants.filter((scope) => scope !== 'pages_manage_metadata'),
      tasks: ['MODERATE', 'CREATE_CONTENT'],
      profile: account as string | undefined,
      profileError: null as number | null,
      type: 'PAGE',
      fields: ['messages', 'comments'],
      active: true,
    };
    const requests: URL[] = [];
    vi.stubGlobal(
      'fetch',
      async (input: URL | string, options?: RequestInit) => {
        const url = new URL(input);
        if (url.origin !== 'https://graph.facebook.com')
          throw Error('Unexpected provider');
        requests.push(url);
        if (
          url.pathname.endsWith('/debug_token') &&
          url.searchParams.get('input_token') === 'synthetic-token'
        ) {
          return Response.json({
            data: {
              app_id: prefix,
              type: state.type,
              profile_id: account,
              is_valid: true,
              scopes: state.grants,
            },
          });
        }
        if (url.pathname.endsWith('/' + prefix + '/subscriptions'))
          return Response.json({
            data: [
              {
                object: 'page',
                active: state.active,
                fields: [{ name: 'feed' }],
              },
            ],
          });
        if (
          url.pathname.endsWith('/me/accounts') &&
          new Headers(options?.headers).get('Authorization') ===
            'Bearer synthetic-user'
        )
          return Response.json({
            data: [
              { id: '999', tasks: [] },
              { id: account, tasks: state.tasks },
            ],
          });
        if (
          new Headers(options?.headers).get('Authorization') !==
          'Bearer synthetic-token'
        )
          throw Error('Expected Page identity');
        if (url.pathname.endsWith('/me'))
          return state.profileError
            ? Response.json(
                { error: { code: state.profileError } },
                { status: 400 }
              )
            : Response.json({ id: state.profile });
        if (url.pathname.endsWith('/me/subscribed_apps')) {
          if (options?.method === 'POST') {
            state.fields = url.searchParams
              .get('subscribed_fields')!
              .split(',');
            return Response.json({ success: true });
          }
          return Response.json({
            data: [
              { id: '1', subscribed_fields: ['feed'] },
              { id: prefix, subscribed_fields: state.fields },
            ],
          });
        }
        const value = await answer?.(url, options);
        if (value instanceof Response) return value;
        if (value !== undefined) return Response.json(value);
        throw Error('Unexpected Graph path ' + url.pathname);
      }
    );
    const http = (resource: string, init?: RequestInit) =>
      shop.http(path + resource, init);
    const get = async (resource: string) => {
      const response = await http(resource);
      expect(response.status).toBe(200);
      return response.json();
    };
    return {
      headers: shop.headers,
      id,
      account,
      state,
      requests,
      http,
      get,
      bell: async () =>
        (await (await shop.http('/notifications/list')).json()).notifications,
    };
  }

  it('checks a block added after opening a Page private reply, then respects a native private restriction', async () => {
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const comment = {
      id: '230',
      message: 'Where?',
      from: { id: '305' },
      parent: { id: '212' },
      created_time: new Date().toISOString(),
      can_reply_privately: false,
    };
    const shop = await page((url) => {
      if (url.pathname.endsWith('/me/published_posts'))
        return { data: [{ id: '212', comments: { data: [comment] } }] };
      if (url.pathname.endsWith('/212'))
        return { id: '212', from: { id: shop.account } };
      if (url.pathname.endsWith('/212/comments')) return { data: [comment] };
    });
    shop.state.grants = [...grants, 'pages_messaging'];
    shop.state.active = false;
    const target = (await shop.get('discussions')).rows[0].root.privateReply
      .target;
    const send = async () =>
      (
        await shop.http('private-reply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            target,
            postId: '212',
            key: randomUUID(),
            text: 'Secret address',
          }),
        })
      ).json();
    const calls = shop.requests.length;
    const data = {
      integrationId: shop.id,
      internalId: shop.account,
      authorId: '305',
    };
    await inbox.db.socialCommentBlock.create({ data });
    expect(await send()).toEqual({ status: 'blocked' });
    expect(shop.requests).toHaveLength(calls);
    await inbox.db.socialCommentBlock.deleteMany({ where: data });
    expect(await send()).toEqual({ status: 'restricted' });
    expect(
      shop.requests.some((url) => url.pathname.endsWith('/me/messages'))
    ).toBe(false);
  });

  it.each(['missing read consent', 'expired credential', 'different Page'])(
    'stops saved Page reads and intake when private reply verification confirms %s',
    async (denial) => {
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      const shop = await archived();
      const time = Math.floor(Date.now() / 1000) - 10;
      const root = {
        comment_id: '231',
        parent_id: shop.postId,
        post: { id: shop.postId, from: { id: shop.account }, message: 'Offer' },
        created_time: time,
        message: 'Where?',
        from: { id: '305' },
      };
      await shop.send(time, root);
      const { rows, generation } = await shop.get('discussions');
      const saved = () => shop.http('discussions?generation=' + generation);
      const submitReply = () =>
        shop.http(
          'private-reply',
          submit({
            target: rows[0].root.privateReply.target,
            postId: shop.postId,
            key: randomUUID(),
            text: 'Address',
          })
        );
      expect(await (await submitReply()).json()).toMatchObject({
        status: 'missing_consent',
      });
      expect((await saved()).status).toBe(200);
      shop.state.profileError = 2;
      expect((await submitReply()).status).toBe(502);
      expect((await saved()).status).toBe(200);
      shop.state.profileError = null;
      shop.state.grants = [...grants, 'pages_messaging'];
      for (const profile of [undefined, '', 'invalid-page']) {
        shop.state.profile = profile;
        expect((await submitReply()).status).toBe(502);
        expect((await saved()).status).toBe(200);
      }
      expect(
        shop.requests.some((url) => url.pathname.endsWith('/me/messages'))
      ).toBe(false);
      shop.state.profile = shop.account;
      if (denial === 'expired credential') shop.state.profileError = 190;
      if (denial === 'different Page') shop.state.profile = '999';
      if (denial === 'missing read consent')
        shop.state.grants = shop.state.grants.filter(
          (scope) => scope !== 'pages_read_user_content'
        );
      expect((await submitReply()).status).toBe(
        denial === 'expired credential' ? 409 : 403
      );
      expect((await saved()).status).toBe(403);
      await shop.send(time + 1, { ...root, comment_id: '232' });
      shop.state.profile = shop.account;
      shop.state.profileError = null;
      shop.state.grants = [...grants, 'pages_messaging'];
      if (denial !== 'different Page') {
        shop.requests.length = 0;
        expect((await shop.http('discussions')).status).toBe(409);
        expect(shop.requests).toHaveLength(0);
        expect(await shop.get('capabilities')).toMatchObject({ read: true });
      }
      expect((await shop.get('discussions')).rows).toMatchObject([
        { id: '231' },
      ]);
    }
  );

  it('holds an uncertain Page private reply until a signed matching echo, without a blind retry', async () => {
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const comment = {
      id: '220',
      message: 'Where?',
      from: { id: '304' },
      parent: { id: '211' },
      created_time: new Date().toISOString(),
    };
    const messages: { text: string; metadata: string }[] = [];
    const shop = await page((url, init) => {
      if (url.pathname.endsWith('/me/published_posts'))
        return { data: [{ id: '211', comments: { data: [comment] } }] };
      if (url.pathname.endsWith('/211'))
        return { id: '211', from: { id: shop.account } };
      if (url.pathname.endsWith('/211/comments')) return { data: [comment] };
      if (url.pathname.endsWith('/me/messages')) {
        messages.push(JSON.parse(String(init?.body)).message);
        throw Error('Lost response');
      }
    });
    shop.state.grants = [...grants, 'pages_messaging'];
    shop.state.active = false;
    const target = (await shop.get('discussions')).rows[0].root.privateReply
      .target;
    const send = async () =>
      (
        await shop.http('private-reply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            target,
            postId: '211',
            key: randomUUID(),
            text: 'Secret address',
          }),
        })
      ).json();
    expect(await send()).toEqual({ status: 'uncertain' });
    const echo = async (mid: string, metadata: string) =>
      inbox.deliver({
        object: 'page',
        entry: [
          {
            id: shop.account,
            messaging: [
              {
                sender: { id: shop.account },
                recipient: { id: '888' },
                timestamp: Date.now(),
                message: {
                  mid,
                  text: 'Secret address',
                  is_echo: true,
                  metadata,
                },
              },
            ],
          },
        ],
      });
    const calls = shop.requests.length;
    await echo('other', 'dm:' + randomUUID());
    expect(await send()).toEqual({ status: 'uncertain' });
    await echo('mine', messages[0].metadata);
    const confirmed = await send();
    expect(confirmed).toMatchObject({
      status: 'sent',
      conversation: { integrationId: shop.id },
    });
    expect(JSON.stringify(confirmed)).not.toContain('Secret address');
    expect(shop.requests).toHaveLength(calls);
    expect(messages).toHaveLength(1);
  });

  it('withdraws access to public quick replies after losing CREATE_CONTENT even with MODERATE', async () => {
    const { state, http, get } = await page();
    const create = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Offer', body: 'Free shipping' }),
    };
    const saved = await http('templates', create);
    expect(saved.status).toBe(201);
    const item = await saved.json();
    const path = 'templates/' + item.id;
    expect(await get('templates')).toEqual([item]);
    state.tasks = ['MODERATE'];
    expect((await http('templates')).status).toBe(422);
    expect((await http(path)).status).toBe(422);
    expect((await http('templates', create)).status).toBe(422);
    expect((await http(path, { ...create, method: 'PUT' })).status).toBe(422);
    expect((await http(path, { method: 'DELETE' })).status).toBe(422);
    state.tasks = ['CREATE_CONTENT'];
    expect(await get('templates')).toEqual([item]);
  });

  it('checks the current Page and current tasks even for a legacy connection without a grant snapshot', async () => {
    const { account, state, get, http } = await page();
    state.profile = undefined;
    expect((await http('capabilities')).status).toBe(502);
    state.profile = account;
    expect(await get('capabilities')).toMatchObject({
      read: true,
      manage: true,
      mode: 'on-demand',
      orders: ['default', 'chronological', 'reverse_chronological'],
      actions: {
        like: 'allowed',
        unlike: 'allowed',
        deleteVisitor: 'allowed',
        reply: 'allowed',
      },
    });
    state.tasks = ['CREATE_CONTENT'];
    expect(await get('capabilities')).toMatchObject({
      read: true,
      actions: { like: 'allowed', unlike: 'role', deleteVisitor: 'role' },
    });
    state.tasks = [];
    expect(await get('capabilities')).toMatchObject({
      read: true,
      manage: false,
      actions: { reply: 'role' },
    });
    state.tasks = ['MODERATE'];
    state.grants = read;
    expect(await get('capabilities')).toMatchObject({
      read: true,
      manage: false,
      actions: { reply: 'missing_consent' },
    });
    state.grants = grants.filter((g) => g !== 'pages_read_user_content');
    await http('capabilities');
    expect((await http('discussions')).status).toBe(409);
    state.grants = grants.filter((g) => g !== 'pages_read_engagement');
    await http('capabilities');
    expect((await http('posts')).status).toBe(409);
    state.grants = grants;
    state.profile = '999';
    expect((await http('posts')).status).toBe(409);
    expect((await http('capabilities')).status).toBe(403);
  });
  it('distinguishes a Page like, no reaction, another reaction and inconclusive evidence', async () => {
    const { get } = await page(({ pathname, searchParams }) => {
      if (!pathname.endsWith('/me/published_posts')) return;
      expect(searchParams.get('fields')).toContain('user_likes');
      expect(searchParams.get('fields')).toContain(
        'reactions.limit(0).summary(viewer_reaction)'
      );
      return {
        data: [
          {
            id: '201',
            comments: {
              data: ['LIKE', 'NONE', 'WOW', 'LIKE', undefined].map(
                (viewer_reaction, i) => ({
                  id: String(2010 + i),
                  message: 'A',
                  user_likes: i === 0,
                  reactions: { summary: { viewer_reaction } },
                  like_count: 20,
                })
              ),
            },
          },
        ],
      };
    });
    expect(
      (await get('discussions')).rows.map(
        (r: { root: { reaction?: string } }) => r.root.reaction
      )
    ).toEqual(['like', 'none', 'other', undefined, undefined]);
  });

  it('reuses full and explicitly empty stream pages, keeps platform relevance order, and requests only missing data', async () => {
    const { get, requests } = await page(({ pathname }) => {
      if (pathname.endsWith('/me/published_posts'))
        return {
          data: [
            {
              id: '201',
              message: 'New',
              comments: {
                data: [
                  {
                    id: '802',
                    parent: { id: '801' },
                    message: 'Reply',
                    from: {
                      id: '444',
                      name: 'Lee',
                      picture: { data: { url: 'https://cdn.test/lee.png' } },
                    },
                  },
                  {
                    id: '803',
                    parent: { id: '201' },
                    created_time: '2026-01-02T00:00:00Z',
                    message: 'First',
                  },
                  {
                    id: '801',
                    created_time: '2026-01-01T00:00:00Z',
                    message: 'Later',
                  },
                ],
                summary: { total_count: 8 },
              },
            },
            { id: '202', comments: { data: [] } },
            { id: '203' },
          ],
        };
      if (pathname.endsWith('/203/comments'))
        return {
          data: [{ id: '831', message: 'Last', parent: { id: '203' } }],
        };
    });
    expect(await get('discussions')).toMatchObject({
      rows: [
        {
          id: '803',
          post: { caption: 'New', visibleCommentCount: 3 },
          root: { author: null, ownership: 'unknown', text: 'First' },
        },
        {
          id: '801',
          root: { text: 'Later' },
          replies: [
            {
              id: '802',
              text: 'Reply',
              parentId: '801',
              rootId: '801',
              author: { name: 'Lee', avatar: 'https://cdn.test/lee.png' },
            },
          ],
        },
        { id: '831', post: { visibleCommentCount: 1 } },
      ],
      cursor: null,
    });
    const lists = requests.filter((u) =>
      /\/(comments|published_posts)$/.test(u.pathname)
    );
    expect(lists).toHaveLength(2);
    const posts = lists.find((u) => u.pathname.endsWith('/published_posts'))!;
    expect(posts.searchParams.get('limit')).toBe('20');
    expect(posts.searchParams.get('fields')).toContain(
      'comments.filter(stream).limit(25).summary(true)'
    );
    expect(posts.searchParams.get('fields')).toContain('parent{id}');
    const missing = lists.find((u) => u.pathname.endsWith('/203/comments'))!;
    expect(missing.searchParams.get('limit')).toBe('25');
    expect(missing.searchParams.get('filter')).toBe('stream');
    const directory = await get('posts');
    expect(directory.rows).toMatchObject([
      { id: '201', visibleCommentCount: 3 },
      { id: '202', visibleCommentCount: 0 },
      { id: '203' },
    ]);
    expect(directory.rows[0]).not.toHaveProperty('embeddedComments');
  });
  it('joins children in both directions across short stream pages, deduplicates entries and scopes continuation to native order', async () => {
    const next = (after: string) => ({
      next: 'https://example.invalid/dont-follow',
      cursors: { after },
    });
    const { get, http, requests } = await page(({ pathname, searchParams }) => {
      if (pathname.endsWith('/me/published_posts'))
        return {
          data: [
            {
              id: '202',
              comments: {
                data: [
                  { id: '921', message: 'Before', parent: { id: '920' } },
                  {
                    id: '919',
                    message: 'First',
                    parent: { id: '202' },
                    comments: {
                      data: [{ id: '922', message: 'Embedded' }],
                      paging: next('replies'),
                    },
                  },
                ],
                paging: next('comments'),
              },
            },
          ],
          paging: next('directory'),
        };
      if (
        pathname.endsWith('/202/comments') &&
        searchParams.get('after') === 'comments'
      ) {
        return {
          data: [
            { id: '920', message: 'Later' },
            { id: '922', message: 'Embedded', parent: { id: '919' } },
            { id: '924', message: 'Second', parent: { id: '921' } },
            { id: '923', message: 'After', parent: { id: '919' } },
          ],
        };
      }
      if (
        pathname.endsWith('/919/comments') &&
        searchParams.get('after') === 'replies'
      )
        return { data: [{ id: '925', message: 'More' }] };
    });
    const page1 = await get('discussions?order=chronological');
    expect(page1.rows).toMatchObject([
      {
        id: '919',
        replies: [{ id: '922' }, { id: '923' }],
        replyCursor: expect.any(String),
      },
      {
        id: '920',
        replies: [{ id: '921' }, { id: '924', parentId: '921', rootId: '920' }],
      },
    ]);
    const replies = 'replies?cursor=' + page1.rows[0].replyCursor;
    expect(await get(replies + '&order=chronological')).toMatchObject({
      rows: [{ id: '925', parentId: '919', rootId: '919' }],
    });
    expect((await http(replies + '&order=reverse_chronological')).status).toBe(
      400
    );
    expect((await http('discussions?cursor=' + page1.cursor)).status).toBe(400);
    expect((await http('discussions?order=popularity')).status).toBe(400);
    await get('discussions?order=reverse_chronological');
    for (const request of requests.filter((u) =>
      u.pathname.endsWith('/comments')
    )) {
      expect(request.searchParams.get('limit')).toBe('25');
      expect(['chronological', 'reverse_chronological']).toContain(
        request.searchParams.get('order')
      );
    }
    const directories = requests.filter((u) =>
      u.pathname.endsWith('/published_posts')
    );
    expect(directories).toHaveLength(2);
    expect(directories[0].searchParams.get('fields')).toContain(
      '.order(chronological)'
    );
    expect(directories[1].searchParams.get('fields')).toContain(
      '.order(reverse_chronological)'
    );
    expect(directories[1].searchParams.has('after')).toBe(false);
  });
  it('requests visitor and subscription grants together for Meta comments, independently of messaging', async () => {
    const shop = await inbox.workspace();
    const account = prefix + ++seq;
    await shop.channel(account);
    vi.stubEnv('MIGRATE_PROVIDERS', 'facebook:instagram-standalone');
    vi.stubEnv('FRONTEND_URL', inbox.base);
    const grants = async () => {
      const response = await shop.http(
        '/integrations/social/facebook?refresh=' +
          account +
          '&purpose=social-comments'
      );
      const url = new URL((await response.json()).url);
      expect(url.hostname).toBe('www.facebook.com');
      expect(url.searchParams.get('auth_type')).toBe('rerequest');
      return url.searchParams.get('scope')!.split(',');
    };
    for (const disabled of [undefined, 'false', '0', 'unexpected']) {
      vi.stubEnv('META_COMMENTS_ENABLED', disabled);
      const baseline = await grants();
      expect(baseline).not.toContain('pages_read_user_content');
      expect(baseline).not.toContain('pages_manage_metadata');
      expect(baseline).toContain('pages_manage_posts');
    }
    vi.stubEnv('META_COMMENTS_ENABLED', 'true');
    const enabled = await grants();
    expect(enabled).toContain('pages_read_user_content');
    expect(enabled).toContain('pages_manage_metadata');
    expect(enabled).not.toContain('pages_messaging');
    expect(new Set(enabled).size).toBe(enabled.length);
  });
  it('merges feed with existing subscriptions for a read-only Page and falls back to authorized native reads when subscription access changes', async () => {
    const { state, requests, get } = await page(({ pathname }) => {
      if (pathname.endsWith('/published_posts')) return { data: [] };
    });
    state.grants = [...read, 'pages_manage_metadata'];
    expect(await get('capabilities')).toMatchObject({
      mode: 'archive',
      manage: false,
      read: true,
      orders: [],
    });
    expect(state.fields.sort()).toEqual(['comments', 'feed', 'messages']);
    state.active = false;
    expect(await get('capabilities')).toMatchObject({
      mode: 'on-demand',
      read: true,
    });
    state.active = true;
    state.grants = [...read, 'pages_manage_engagement'];
    requests.length = 0;
    expect(await get('capabilities')).toMatchObject({
      mode: 'on-demand',
      read: true,
      manage: true,
    });
    expect(await get('discussions')).toMatchObject({ rows: [], cursor: null });
    expect(
      requests.filter((u) => u.pathname.endsWith('/subscribed_apps'))
    ).toHaveLength(0);
  });
  async function archived(answer?: (url: URL, init?: RequestInit) => unknown) {
    const shop = await page(answer);
    shop.state.grants = grants;
    shop.state.fields.push('feed');
    expect(await shop.get('capabilities')).toMatchObject({ mode: 'archive' });
    const postId = shop.account + '_42';
    const event = (time: number, ...changes: object[]) => ({
      object: 'page',
      entry: [
        {
          id: shop.account,
          time,
          changes: changes.map((change) => ({
            field: 'feed',
            value: { item: 'comment', verb: 'add', post_id: postId, ...change },
          })),
        },
      ],
    });
    async function send(time: number, ...changes: object[]) {
      const res = await inbox.deliver(event(time, ...changes));
      expect(res.status).toBe(200);
    }
    return { ...shop, postId, send, event };
  }
  const submit = (input: object) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });

  it.each(['lookup', 'webhook'])(
    'counts a signed Page follow-up once when a parent %s links it to an existing root',
    async (source) => {
      vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
      try {
        const shop = await archived(({ pathname }) => {
          if (pathname.endsWith('/712'))
            return {
              id: '712',
              parent: { id: '711' },
              from: { id: shop.account },
              message: 'Answer',
              created_time: '2026-01-01T00:00:01Z',
            };
        });
        const post = {
          id: shop.postId,
          from: { id: shop.account },
          message: 'Page post',
        };
        await shop.send(1771000000, {
          comment_id: '711',
          parent_id: shop.postId,
          post,
          from: { id: shop.account },
          message: 'News',
          created_time: 1767225600,
        });
        const followup = {
          comment_id: '713',
          parent_id: '712',
          post,
          from: { id: '555' },
          message: 'More details?',
          created_time: 1767225602,
        };
        await shop.send(1771000002, followup);
        expect(await shop.bell()).toEqual([]);
        if (source === 'lookup') {
          const worker = inbox.app.get(SocialCommentImportActivity);
          const job = (await commentJobs(worker, undefined, true)).find(
            (item) => item.integrationId === shop.id
          )!;
          await worker.importSocialComments(job);
        } else {
          await shop.send(1771000001, {
            comment_id: '712',
            parent_id: '711',
            post,
            from: { id: shop.account },
            message: 'Answer',
            created_time: 1767225601,
          });
        }
        expect((await shop.get('discussions')).rows).toMatchObject([
          { id: '711', handling: { lastSeenVisitorCommentId: '713' } },
        ]);
        await shop.send(1771000002, followup);
        expect(await shop.bell()).toMatchObject([
          { commentAlert: { kind: 'new', count: 1 } },
        ]);
      } finally {
        vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', undefined);
      }
    }
  );

  it('removes a blocked visitor and their discussion from the bell without replaying them on unblock', async () => {
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    try {
      const from = { id: '43', name: 'Jean' };
      const { postId, account, state, send, http, bell } = await archived(
        ({ pathname }) => {
          if (pathname.endsWith('/' + postId))
            return { id: postId, from: { id: account } };
          if (pathname.endsWith('/' + postId + '/comments'))
            return { data: [{ id: '801', from }] };
          if (pathname.endsWith('/' + account + '/blocked'))
            return { success: true };
        }
      );
      state.tasks.push('MANAGE');
      const message = {
        message: 'Question',
        created_time: 1767225600,
        post: { from: { id: account } },
      };
      await send(
        1771000000,
        { ...message, comment_id: '801', from },
        { ...message, comment_id: '802', parent_id: '801', from: { id: '44' } }
      );
      expect(await bell()).toMatchObject([
        { commentAlert: { kind: 'new', count: 2 } },
      ]);
      expect(
        (
          await http(
            'blocks',
            submit({
              authorId: '43',
              blocked: true,
              postId,
              targetId: '801',
              key: randomUUID(),
            })
          )
        ).status
      ).toBe(201);
      await send(1771000001, { ...message, comment_id: '803', from });
      expect(await bell()).toEqual([]);
      expect(
        (
          await http(
            'blocks',
            submit({
              authorId: '43',
              blocked: false,
              key: randomUUID(),
            })
          )
        ).status
      ).toBe(201);
      expect(await bell()).toEqual([]);
    } finally {
      vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', undefined);
    }
  });

  it('blocks only the verified Page visitor, checks current authority and records only confirmed decisions', async () => {
    const writes: string[] = [];
    let fail = true;
    const from = { id: '43', name: 'Jean' };
    const { postId, account, state, send, http, get } = await archived(
      ({ pathname }, init) => {
        if (pathname.endsWith('/' + postId))
          return { id: postId, from: { id: account } };
        if (pathname.endsWith('/' + postId + '/comments'))
          return { data: [{ id: '801', from }] };
        if (pathname.endsWith('/' + account + '/blocked')) {
          writes.push(
            init?.method + ':' + (init?.body as URLSearchParams).get('uid')
          );
          return fail
            ? Response.json({ error: { code: 100 } }, { status: 400 })
            : { success: true };
        }
      }
    );
    await send(1771000000, {
      comment_id: '801',
      from,
      message: 'Hello',
      created_time: 1767225600,
    });
    const block = (authorId = '43') =>
      http(
        'blocks',
        submit({
          authorId,
          blocked: true,
          postId,
          targetId: '801',
          key: randomUUID(),
        })
      );
    expect((await block()).status).toBe(422);
    state.tasks.push('MANAGE');
    expect((await block('44')).status).toBe(400);
    expect((await block()).status).toBe(400);
    expect(await get('blocks')).toMatchObject({ rows: [] });
    fail = false;
    expect((await block()).status).toBe(201);
    expect(await get('blocks')).toMatchObject({
      rows: [{ authorId: '43', name: 'Jean' }],
      canUnblock: true,
    });
    const unblock = () =>
      http(
        'blocks',
        submit({ authorId: '43', blocked: false, key: randomUUID() })
      );
    state.tasks = ['MODERATE'];
    expect((await unblock()).status).toBe(422);
    expect(await get('blocks')).toMatchObject({
      rows: [{ authorId: '43' }],
      canUnblock: false,
    });
    state.tasks = ['MANAGE'];
    expect((await unblock()).status).toBe(201);
    expect(await get('blocks')).toMatchObject({ rows: [] });
    expect(writes).toEqual(['POST:["43"]', 'POST:["43"]', 'DELETE:43']);
  });
  it('refuses to hide the Page’s own comment or block the Page before a platform write', async () => {
    const writes: string[] = [];
    const shop = await archived(({ pathname }, init) => {
      if (pathname.endsWith('/' + shop.postId))
        return { id: shop.postId, from: { id: shop.account } };
      if (pathname.endsWith('/' + shop.postId + '/comments'))
        return { data: [{ id: '801', from: { id: shop.account } }] };
      if (
        init?.method === 'POST' &&
        (pathname.endsWith('/801') || pathname.endsWith('/blocked'))
      ) {
        writes.push(pathname);
        return { success: true };
      }
    });
    shop.state.tasks.push('MANAGE');
    const input = { postId: shop.postId, targetId: '801' };
    expect(
      (
        await shop.http(
          'moderate',
          submit({ ...input, rootId: '801', action: 'hide', key: randomUUID() })
        )
      ).status
    ).toBe(422);
    expect(
      (
        await shop.http(
          'blocks',
          submit({
            ...input,
            authorId: shop.account,
            blocked: true,
            key: randomUUID(),
          })
        )
      ).status
    ).toBe(400);
    expect(writes).toEqual([]);
  });

  it('recovers a blocked visitor across two posts without losing an independent hide', async () => {
    const hides: string[] = [];
    const from = { id: '43', name: 'Jean' };
    const { postId, account, state, send, http, get } = await archived(
      ({ pathname }) => {
        if (pathname.endsWith('/804')) {
          hides.push('804');
          return { success: true };
        }
        if (pathname.endsWith('/' + postId))
          return { id: postId, from: { id: account } };
        if (pathname.endsWith('/' + postId + '/comments'))
          return { data: [{ id: '801', from }] };
        if (pathname.endsWith('/' + account + '/blocked'))
          return { success: true };
      }
    );
    state.tasks.push('MANAGE');
    const other = account + '_43';
    const visitor = {
      message: 'Question',
      from,
      created_time: 1767225600,
      post: { from: { id: account } },
    };
    const reply = { ...visitor, post_id: other, parent_id: '802' };
    await send(
      1771000000,
      { ...visitor, comment_id: '801' },
      {
        ...visitor,
        post_id: other,
        comment_id: '802',
        from: { id: '44', name: 'Jean' },
      },
      { ...reply, comment_id: '803', is_hidden: true }
    );
    const generation = (await get('discussions')).generation;
    expect(
      (
        await http(
          'blocks',
          submit({
            authorId: '43',
            blocked: true,
            postId,
            targetId: '801',
            key: randomUUID(),
          })
        )
      ).status
    ).toBe(201);
    expect(
      (
        await http(
          'handling',
          submit({
            generation,
            discussionId: '802',
            lastSeenVisitorCommentId: '802',
            handled: true,
          })
        )
      ).status
    ).toBe(201);
    expect(
      (
        await http('keyword-hiding', {
          ...submit({ generation, enabled: true, keywords: 'Question' }),
          method: 'PUT',
        })
      ).status
    ).toBe(200);
    await send(1771000001, {
      is_hidden: false,
      ...reply,
      created_time: 1767225601,
      comment_id: '804',
    });
    expect(hides).toEqual([]);
    expect(await get('discussions')).toMatchObject({
      total: 1,
      rows: [
        {
          id: '802',
          replies: [],
          handling: { handled: true, lastSeenVisitorCommentId: '802' },
          post: { visibleCommentCount: 1 },
        },
      ],
    });
    expect(
      (await http('mute', submit({ generation, postId: other, muted: true })))
        .status
    ).toBe(201);
    expect(await get('discussions?visibility=all')).toMatchObject({ total: 2 });
    expect(
      await get('discussions?visibility=blocked&mute=unmuted')
    ).toMatchObject({ total: 1 });
    expect(await get('discussions?commenter=43')).toMatchObject({ total: 0 });
    expect(
      await get('discussions?visibility=blocked&commenter=43')
    ).toMatchObject({
      total: 2,
      rows: [
        {
          id: '802',
          match: { id: '804', blocked: true },
          replies: [
            { id: '803', blocked: true, hidden: true },
            { id: '804', blocked: true },
          ],
        },
        { id: '801', root: { blocked: true } },
      ],
    });
    expect(await get('posts?visibility=blocked&sort=comments')).toMatchObject({
      rows: [
        {
          id: other,
          totalCommentCount: 3,
          visibleCommentCount: 1,
          match: { id: '804', blocked: true },
        },
        { id: postId, totalCommentCount: 1, visibleCommentCount: 0 },
      ],
    });
    const history = 'history?generation=' + generation + '&commenter=43';
    expect((await get(history)).rows).toEqual([]);
    expect((await get(history + '&visibility=blocked')).rows).toHaveLength(3);
    expect(
      await get('target?generation=' + generation + '&target=804')
    ).toMatchObject({ filtered: true, rows: [] });
    expect(await get('discussions?visibility=hidden')).toMatchObject({
      rows: [{ match: { id: '803', blocked: true } }],
    });
    expect(
      (
        await http(
          'blocks',
          submit({ authorId: '43', blocked: false, key: randomUUID() })
        )
      ).status
    ).toBe(201);
    expect(await get('discussions?visibility=blocked')).toMatchObject({
      total: 0,
    });
    expect(await get('discussions')).toMatchObject({
      total: 2,
      rows: [{ id: '802', post: { muted: true } }, { id: '801' }],
    });
    expect(
      (await http('mute', submit({ generation, postId: other, muted: false })))
        .status
    ).toBe(201);
    expect(await get('discussions')).toMatchObject({
      total: 2,
      rows: [{ id: '802', replies: [{ id: '804' }] }, { id: '801' }],
    });
    expect(await get('discussions?visibility=hidden')).toMatchObject({
      rows: [{ match: { id: '803', hidden: true } }],
    });
  });
  it.runIf(!!process.env.CHROME_PATH)(
    'confirms a Page block, preserves drafts in Manage rules and unblocks on narrow screens',
    async () => {
      const from = { id: '43', name: 'Jules' };
      const requests: string[] = [];
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const shop = await archived(async ({ pathname }, init) => {
        if (pathname.endsWith('/' + shop.postId))
          return { id: shop.postId, from: { id: shop.account } };
        if (pathname.endsWith('/' + shop.postId + '/comments'))
          return { data: [{ id: '801', from }] };
        if (pathname.endsWith('/' + shop.account + '/blocked')) {
          const method = init?.method ?? 'GET';
          requests.push(method);
          if (method === 'POST') {
            // The Page applied the block but its response was lost.
            await waiting;
            return new Response(null, { status: 502 });
          }
          return method === 'GET' ? { data: [from] } : { success: true };
        }
      });
      shop.state.tasks.push('MANAGE');
      await shop.get('capabilities');
      await shop.send(1771000000, {
        comment_id: '801',
        from,
        message: 'Store hours',
        created_time: 1767225600,
        post: { from: { id: shop.account } },
      });
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const search = page.getByRole('searchbox', { name: 'Search comments' });
        await search.fill('Store');
        await page.getByRole('button', { name: /Store hours/ }).click();
        const draft = page.getByRole('textbox', { name: 'Public reply' });
        await button('Reply').first().click();
        await draft.fill('From noon');
        const rules = button('Manage rules');
        await rules.click();
        const dialog = page.getByRole('dialog');
        await dialog
          .getByRole('heading', { name: 'Blocked users', exact: true })
          .waitFor();
        await button('Close').click();
        await dialog.waitFor({ state: 'hidden' });
        expect(await draft.inputValue()).toBe('From noon');
        expect(await search.inputValue()).toBe('Store');
        await button('More actions for Jules').click();
        await button('Block user').click();
        const blockDialog = page.getByRole('dialog', { name: 'Block user' });
        await blockDialog.getByText(/entire Facebook Page/).waitFor();
        const confirm = blockDialog.getByRole('button', {
          name: 'Confirm block',
        });
        await confirm.click();
        try {
          await expect
            .poll(() => confirm.getAttribute('aria-busy'))
            .toBe('true');
          expect(await confirm.isDisabled()).toBe(true);
        } finally {
          finish();
        }
        await page
          .getByRole('status')
          .filter({ hasText: /Could not confirm/ })
          .waitFor();
        expect(await button('Check status').count()).toBe(0);
        await confirm.click();
        const detail = page.getByRole('article');
        await detail.getByText('Blocked', { exact: true }).waitFor();
        await detail.getByText('Store hours', { exact: true }).waitFor();
        expect(
          await page
            .getByRole('button', { name: /Store hours/ })
            .getAttribute('aria-pressed')
        ).toBe('true');
        expect(await button('Reply').count()).toBe(0);
        await button('More actions for Jules').click();
        await button('Unblock').waitFor();
        await page.keyboard.press('Escape');
        await button('Unblock').waitFor({ state: 'hidden' });
        expect(requests).toEqual(['POST', 'GET']);
        await button('Filter').click();
        await page
          .getByLabel('Visibility', { exact: true })
          .selectOption('blocked');
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Apply', exact: true })
          .click();
        await page.getByRole('button', { name: /Store hours/ }).click();
        await button('More actions for Jules').click();
        await button('Unblock').waitFor();
        await page.keyboard.press('Escape');
        await button('Unblock').waitFor({ state: 'hidden' });
        await page.setViewportSize({ width: 390, height: 840 });
        await rules.click();
        await dialog.getByText('Jules').waitFor();
        expect(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)
        ).toBe(true);
        await button('Unblock').click();
        await dialog.getByText('No blocked users.').waitFor();
        await button('Close').click();
        await dialog.waitFor({ state: 'hidden' });
        await page.getByText('No discussions match this filter.').waitFor();
        await button('Clear filters').click();
        await page.getByRole('button', { name: /Store hours/ }).waitFor();
        await page.getByRole('tab', { name: 'Mentions' }).click();
        await rules.waitFor();
        expect(await rules.count()).toBe(1);
      } finally {
        await browser.close();
      }
    },
    30000
  );
  it('keeps on-demand blocked messages out of counts, previews and public reply targets', async () => {
    const from = { id: '43', name: 'Sam' };
    const data = [
      { id: '801', from, message: 'Hello' },
      {
        id: '802',
        parent: { id: '801' },
        from: { id: '44' },
        message: 'Hello back',
      },
      { id: '803', from: { id: '44' }, message: 'Hours?' },
      { id: '804', parent: { id: '803' }, from, message: 'Noon' },
    ];
    const shop = await page(({ pathname }) => {
      if (pathname.endsWith('/published_posts'))
        return {
          data: [{ id: '201', from: { id: shop.account }, comments: { data } }],
        };
      if (pathname.endsWith('/201'))
        return { id: '201', from: { id: shop.account } };
      if (pathname.endsWith('/201/comments')) return { data };
      if (pathname.endsWith('/blocked')) return { success: true };
      if (pathname.endsWith('/comments')) return { id: '996' };
    });
    shop.state.tasks.push('MANAGE');
    expect(
      (
        await shop.http(
          'blocks',
          submit({
            authorId: '43',
            blocked: true,
            postId: '201',
            targetId: '801',
            key: randomUUID(),
          })
        )
      ).status
    ).toBe(201);
    expect(await shop.get('discussions')).toMatchObject({
      rows: [{ id: '803', replies: [] }],
    });
    expect(await shop.get('posts')).toMatchObject({
      rows: [{ id: '201', visibleCommentCount: 1 }],
    });
    expect(await shop.get('discussions?visibility=blocked')).toMatchObject({
      rows: [
        { id: '801', root: { blocked: true } },
        { id: '803', replies: [{ id: '804', blocked: true }] },
      ],
    });
    for (const targetId of ['801', '802', '804'])
      expect(
        (
          await shop.http(
            'send',
            submit({
              postId: '201',
              targetId,
              key: randomUUID(),
              text: 'Thanks',
            })
          )
        ).status
      ).toBe(422);
  });
  it('checks an uncertain Page block before any retry and never repeats a confirmed request', async () => {
    const from = { id: '43', name: 'Chris' };
    let requests = 0;
    let confirmed = false;
    const shop = await archived(({ pathname, searchParams }, init) => {
      if (pathname.endsWith('/' + shop.postId))
        return { id: shop.postId, from: { id: shop.account } };
      if (pathname.endsWith('/' + shop.postId + '/comments'))
        return { data: [{ id: '801', from }] };
      if (!pathname.endsWith('/' + shop.account + '/blocked')) return;
      if (init?.method === 'POST') {
        requests++;
        return new Response('', { status: 502 });
      }
      if (searchParams.get('uid') === '43')
        return { data: confirmed ? [from] : [] };
    });
    shop.state.tasks.push('MANAGE');
    const payload = submit({
      blocked: true,
      authorId: '43',
      postId: shop.postId,
      targetId: '801',
      key: randomUUID(),
    });
    const block = async () => (await shop.http('blocks', payload)).json();
    expect(await block()).toMatchObject({ status: 'uncertain' });
    expect((await shop.get('blocks')).rows).toEqual([]);
    confirmed = true;
    expect(await block()).toMatchObject({ status: 'confirmed' });
    expect(await block()).toMatchObject({ status: 'confirmed' });
    expect((await shop.get('blocks')).rows).toMatchObject([{ authorId: '43' }]);
    expect(requests).toBe(1);
  });
  it('rechecks known Page blocks and MODERATE at bulk confirmation and before later writes', async () => {
    const writes: string[] = [];
    const shop = await archived(async ({ pathname }, init) => {
      if (pathname.endsWith('/' + shop.postId))
        return { id: shop.postId, from: { id: shop.account } };
      if (pathname.endsWith('/' + shop.postId + '/comments'))
        return { data: [{ id: '801', from: { id: '43' } }] };
      if (pathname.endsWith('/blocked')) return { success: true };
      if (init?.method === 'POST') {
        writes.push(pathname.split('/').pop() + '?' + String(init.body));
        shop.state.tasks = ['CREATE_CONTENT'];
        await shop.get('capabilities');
        return { success: true };
      }
    });
    const { postId, state, http, get, send, account } = shop;
    state.tasks.push('MANAGE');
    const visitor = {
      message: 'Sale',
      parent_id: postId,
      is_hidden: false,
      created_time: 1767225600,
      post: { id: postId, from: { id: account } },
    };
    await send(
      1771000000,
      ...['801', '802', '803', '804'].map((comment_id, index) => ({
        ...visitor,
        comment_id,
        from: { id: String(43 + index) },
      }))
    );
    await send(1771000001, {
      ...visitor,
      parent_id: '804',
      comment_id: '805',
      from: { id: '43' },
      created_time: 1767225601,
    });
    const { generation } = await get('discussions');
    const items = ['801', '802', '803', '804'].map((discussionId) => ({
      discussionId,
      lastSeenVisitorCommentId: discussionId === '804' ? '805' : discussionId,
    }));
    const scope = {
      generation,
      key: randomUUID(),
      view: 'list',
      query: {},
      allMatching: true,
    };
    const preview = () =>
      http('bulk-hide/preview', submit({ ...scope, items }));
    const { targets } = await (await preview()).json();
    expect(targets).toHaveLength(4);
    expect(
      (
        await http(
          'blocks',
          submit({
            authorId: '43',
            blocked: true,
            postId,
            targetId: '801',
            key: randomUUID(),
          })
        )
      ).ok
    ).toBe(true);
    expect(await (await preview()).json()).toMatchObject({
      targets: [{ targetId: '802' }, { targetId: '803' }],
    });
    const confirm = () =>
      http(
        'bulk-hide',
        submit({
          ...scope,
          references: targets.map(
            ({ reference }: { reference: string }) => reference
          ),
        })
      );
    expect(await (await confirm()).json()).toEqual({
      hidden: 1,
      skipped: 3,
      failed: 0,
    });
    expect((await preview()).status).toBe(403);
    expect((await confirm()).ok).toBe(false);
    expect(writes).toEqual(['802?is_hidden=true']);
  });

  it('restricts keyword settings and signed hides to a current Page moderation grant', async () => {
    const writes: string[] = [];
    const { postId, account, state, send, http, get } = await archived(
      ({ pathname }, init) => {
        if (init?.method === 'POST') {
          writes.push(pathname.split('/').pop() + '?' + String(init.body));
          return { success: true };
        }
      }
    );
    const { generation } = await get('keyword-hiding');
    const save = () =>
      http('keyword-hiding', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ generation, enabled: true, keywords: 'sale' }),
      });
    expect((await save()).ok).toBe(true);
    const value = {
      parent_id: postId,
      created_time: 1767225600,
      message: 'SALE!',
      post: { id: postId, from: { id: account } },
      from: { id: '334' },
      is_hidden: false,
    };
    await send(1771000000, { ...value, comment_id: '931' });
    state.tasks = ['CREATE_CONTENT'];
    await send(1771000001, { ...value, comment_id: '932' });
    expect((await save()).ok).toBe(false);
    expect(await get('keyword-hiding')).toMatchObject({
      enabled: true,
      canManage: false,
    });
    expect((await get('discussions')).rows).toMatchObject([
      { id: '932', handling: { lastSeenVisitorCommentId: '932' } },
    ]);
    expect(writes).toEqual(['931?is_hidden=true']);
  });

  it('rechecks Page moderation authority before hiding, restoring or deleting a specific visitor reply', async () => {
    const writes: string[] = [];
    const reply = {
      id: '802',
      from: { id: '43' },
      parent: { id: '801' },
      is_hidden: false,
    };
    const { postId, account, state, send, http, get } = await archived(
      ({ pathname }, init) => {
        if (pathname.endsWith('/' + postId))
          return { id: postId, from: { id: account } };
        if (pathname.endsWith('/' + postId + '/comments'))
          return { data: [{ id: '801', from: { id: '42' } }, reply] };
        if (pathname.endsWith('/802')) {
          writes.push(init?.method + ':' + String(init?.body ?? ''));
          return { success: true };
        }
      }
    );
    await send(
      1771000000,
      {
        comment_id: '801',
        message: 'Hello',
        from: { id: '42' },
        created_time: 1767225600,
      },
      {
        comment_id: '802',
        message: 'Followup',
        parent_id: '801',
        from: { id: '43' },
        created_time: 1767225601,
      }
    );
    const moderate = (action: string, rootId = '801') =>
      http('moderate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          postId,
          targetId: '802',
          rootId,
          action,
          key: randomUUID(),
        }),
      });
    state.tasks = ['CREATE_CONTENT'];
    expect((await moderate('delete')).status).toBe(422);
    expect((await moderate('hide')).status).toBe(422);
    state.tasks = ['MODERATE'];
    expect((await moderate('hide', '803')).status).toBe(400);
    expect(writes).toEqual([]);
    expect((await moderate('hide')).status).toBe(201);
    reply.is_hidden = true;
    expect((await get('discussions?visibility=hidden')).rows).toMatchObject([
      { id: '801', match: { id: '802', hidden: true } },
    ]);
    expect((await moderate('restore')).status).toBe(201);
    reply.is_hidden = false;
    expect((await get('discussions')).rows).toMatchObject([
      { id: '801', replies: [{ id: '802', hidden: false }] },
    ]);
    expect((await moderate('delete')).status).toBe(201);
    expect((await get('discussions?visibility=all')).rows).toMatchObject([
      { id: '801', replies: [] },
    ]);
    expect(writes).toEqual([
      'POST:is_hidden=true',
      'POST:is_hidden=false',
      'DELETE:',
    ]);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'recovers a hidden reply in By post, restores it, and confirms deletion of only that reply',
    async () => {
      const reply = {
        id: '902',
        from: { id: '12' },
        parent: { id: '901' },
        is_hidden: false,
      };
      const writes: string[] = [];
      const shop = await archived(({ pathname }, init) => {
        if (pathname.endsWith('/' + shop.postId))
          return { id: shop.postId, from: { id: shop.account } };
        if (pathname.endsWith('/' + shop.postId + '/comments'))
          return { data: [{ id: '901', from: { id: '11' } }, reply] };
        if (pathname.endsWith('/902')) {
          writes.push(init?.method!);
          reply.is_hidden = String(init?.body) === 'is_hidden=true';
          return { success: true };
        }
      });
      await shop.send(
        1771000000,
        {
          comment_id: '901',
          created_time: 1767225600,
          message: 'Delivery question',
          from: { id: '11', name: 'Pat' },
          post: { id: shop.postId, from: { id: shop.account } },
        },
        {
          comment_id: '902',
          created_time: 1767225610,
          message: 'Specific reply',
          parent_id: '901',
          from: { id: '12', name: 'Alex' },
        }
      );
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const open = () =>
          page.getByRole('button', { name: /Delivery question/ }).click();
        await open();
        await button('Reply').last().click();
        await page
          .getByRole('textbox', { name: 'Public reply' })
          .fill('For Alex');
        await button('Hide').last().click();
        const thread = page.getByRole('article');
        await thread.getByText('Hidden', { exact: true }).waitFor();
        await thread.getByText('Specific reply', { exact: true }).waitFor();
        expect(
          await page.getByRole('textbox', { name: 'Public reply' }).inputValue()
        ).toBe('');
        await button('Restore').click();
        await thread
          .getByText('Hidden', { exact: true })
          .waitFor({ state: 'hidden' });
        await button('By post').click();
        await button('View comments on this post').click();
        await button('Hide').last().click();
        await button('Restore').waitFor();
        await page
          .getByText('Specific reply', { exact: true })
          .first()
          .waitFor();
        await button('List').click();
        await open();
        await page
          .getByRole('article')
          .getByText('Delivery question', { exact: true })
          .waitFor();
        expect(
          await page.getByText('Specific reply', { exact: true }).count()
        ).toBe(0);
        await button('Filter').click();
        await page
          .getByLabel('Visibility', { exact: true })
          .selectOption('hidden');
        await button('Apply').click();
        await button('By post').click();
        await button('View comments on this post').click();
        await button('Restore').click();
        await page.getByText('No discussions match this filter.').waitFor();
        await button('Clear filters').click();
        await button('List').click();
        await open();
        await button('Delete').last().click();
        const dialog = page.getByRole('dialog');
        await dialog.getByText('Delivery question', { exact: true }).waitFor();
        await dialog.getByText('Specific reply', { exact: true }).waitFor();
        await dialog.getByText(/Sent private messages remain/).waitFor();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await dialog.waitFor({ state: 'hidden' });
        expect(writes).toEqual(['POST', 'POST', 'POST', 'POST']);
        await button('Delete').last().click();
        await dialog
          .getByRole('button', { name: 'Delete', exact: true })
          .click();
        await page
          .getByText('Specific reply', { exact: true })
          .first()
          .waitFor({ state: 'hidden' });
        expect(writes).toEqual(['POST', 'POST', 'POST', 'POST', 'DELETE']);
        expect(
          await page
            .getByRole('article')
            .getByText('Delivery question')
            .first()
            .isVisible()
        ).toBe(true);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it('rejects foreign and expired drafts and removes abandoned files even with messages off', async () => {
    const first = await archived();
    const file = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    const body = new FormData();
    body.set(
      'file',
      new Blob([new Uint8Array(file)], { type: 'image/png' }),
      'reply.png'
    );
    const { uploadId } = await (
      await first.http('uploads', { method: 'POST', body })
    ).json();
    const draft = await inbox.db.socialCommentUpload.findUniqueOrThrow({
      where: { id: uploadId },
    });
    const store = commentUploadStore(draft);
    const other = await archived();
    const attempt = async () =>
      other.http(
        'send',
        submit({ key: randomUUID(), postId: other.postId, text: '', uploadId })
      );
    expect(await (await attempt()).json()).toMatchObject({
      reason: 'upload_unavailable',
    });
    await inbox.db.socialCommentUpload.update({
      where: { id: uploadId },
      data: { expiresAt: new Date(0) },
    });
    await inbox.app.get(DirectMessageMediaDispatch).recover();
    await expect(store.read(0, 1)).rejects.toThrow();
    expect(
      await inbox.db.socialCommentUpload.findUnique({ where: { id: uploadId } })
    ).toBeNull();
  });

  it('answers a child as the Page with just a photo, preserving parent, handling and one confirmed image across replays', async () => {
    const photo = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    const asset = 'https://cdn.test/sent.png';
    const writes: object[] = [];
    const { get, http, account, postId, send, state } = await archived(
      async ({ pathname }, init) => {
        if (pathname.endsWith('/' + postId))
          return { id: postId, from: { id: account } };
        if (pathname.endsWith('/' + postId + '/comments'))
          return {
            data: [
              { id: '801', from: { id: '11' }, parent: { id: postId } },
              {
                id: '802',
                from: { id: '12' },
                parent: { id: '801' },
                can_comment: true,
              },
            ],
          };
        if (init?.method === 'POST' && pathname.endsWith('/me/photos')) {
          const form = init.body as FormData;
          const file = form.get('source') as Blob;
          writes.push({
            published: form.get('published'),
            file: Buffer.from(await file.arrayBuffer()),
          });
          return { id: '999', images: [{ source: asset }] };
        }
        if (init?.method === 'POST' && pathname.endsWith('/802/comments')) {
          writes.push(
            Object.fromEntries(new URLSearchParams(String(init.body)))
          );
          return { id: '803' };
        }
        if (pathname.endsWith('/803'))
          return {
            id: '803',
            attachment: { media: { image: { src: asset } } },
          };
      }
    );
    state.tasks = ['CREATE_CONTENT'];
    await send(
      1771000000,
      {
        comment_id: '801',
        parent_id: postId,
        created_time: 1767225600,
        from: { id: '11' },
        message: 'Question',
        post: { id: postId, from: { id: account } },
      },
      {
        comment_id: '802',
        parent_id: '801',
        created_time: 1767225601,
        from: { id: '12' },
        photo: 'https://cdn.test/question.png',
      }
    );
    const before = (await get('discussions')).rows[0];
    const key = randomUUID();
    const upload = async (bytes: Buffer) => {
      const body = new FormData();
      body.set(
        'file',
        new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
        'reply.png'
      );
      const result = await http('uploads', { method: 'POST', body });
      expect(result.status).toBe(201);
      const draft = await result.json();
      expect(draft).toEqual({
        uploadId: expect.any(String),
        kind: 'image',
        mimeType: 'image/png',
        byteSize: bytes.length,
      });
      return draft.uploadId;
    };
    const id = await upload(photo);
    const submit = async (bytes: Buffer) =>
      http('send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key,
          postId,
          targetId: '802',
          text: '',
          uploadId: bytes === photo ? id : await upload(bytes),
        }),
      });
    const response = await submit(photo);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      status: 'confirmed',
      id: '803',
    });
    await inbox.app.get(DirectMessageMediaDispatch).recover();
    expect(
      await inbox.db.socialCommentUpload.findUnique({ where: { id } })
    ).toBeNull();
    expect((await submit(photo)).status).toBe(201);
    expect(
      (await submit(await sharp(photo).negate().png().toBuffer())).status
    ).toBe(400);
    expect(writes).toEqual([
      { published: 'false', file: photo },
      { attachment_id: '999' },
    ]);
    const row = (await get('discussions')).rows[0];
    expect(row.handling).toEqual(before.handling);
    expect(row.replies).toMatchObject([
      { id: '802' },
      {
        id: '803',
        parentId: '802',
        rootId: '801',
        ownership: 'channel',
        attachments: [{ type: 'image', url: asset }],
      },
    ]);
  });

  it('confirms only a matching Page reaction readback, preserving the prior state and avoiding retries after a successful but ineffective write', async () => {
    const writes: string[] = [];
    let viewer_reaction = 'NONE';
    let user_likes = false;
    const shop = await archived(({ pathname, searchParams }, init) => {
      if (pathname.endsWith('/' + shop.postId))
        return { id: shop.postId, from: { id: shop.account } };
      const target = {
        id: '952',
        user_likes,
        reactions: { summary: { viewer_reaction } },
        like_count: writes.length + 2,
      };
      if (pathname.endsWith('/' + shop.postId + '/comments'))
        return { data: [target] };
      if (
        pathname.endsWith('/952') &&
        searchParams.get('fields')?.includes('viewer_reaction')
      )
        return target;
      if (pathname.endsWith('/952/likes')) {
        writes.push(init!.method!);
        if (init!.method === 'POST') {
          viewer_reaction = 'LIKE';
          user_likes = true;
        }
        return { success: true };
      }
    });
    await shop.send(1771000000, {
      comment_id: '952',
      parent_id: shop.postId,
      message: 'Question',
      created_time: 1767225599,
      from: { id: '98' },
      post: { id: shop.postId, from: { id: shop.account } },
    });
    const load = async () => (await shop.get('discussions')).rows[0];
    const before = await load();
    const like = randomUUID();
    const unlike = randomUUID();
    const react = async (liked: boolean) =>
      (
        await shop.http('send', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            key: liked ? like : unlike,
            postId: shop.postId,
            targetId: '952',
            liked,
          }),
        })
      ).json();
    shop.state.tasks = ['CREATE_CONTENT'];
    expect(await react(true)).toMatchObject({ status: 'confirmed' });
    expect(await react(true)).toMatchObject({ status: 'confirmed' });
    expect(await load()).toMatchObject({
      root: { reaction: 'like', text: 'Question' },
      handling: before.handling,
    });
    expect(await react(false)).toMatchObject({ reason: 'role' });
    shop.state.tasks = ['MODERATE'];
    expect(await react(false)).toEqual({ status: 'uncertain' });
    expect((await load()).root.reaction).toBe('like');
    user_likes = false;
    expect(await react(false)).toEqual({ status: 'uncertain' });
    expect((await load()).root.reaction).toBe('like');
    viewer_reaction = 'NONE';
    expect(await react(false)).toMatchObject({ status: 'confirmed' });
    expect((await load()).root.reaction).toBe('none');
    expect(writes).toEqual(['POST', 'DELETE']);
  });

  it('keeps a different Page reaction through import and refuses to replace it when the stream is inconclusive', async () => {
    const writes: string[] = [];
    const reads: string[] = [];
    const target = {
      id: '921',
      message: 'Order',
      user_likes: false,
      reactions: { summary: { viewer_reaction: 'WOW' } },
    };
    const shop = await archived(({ pathname }, init) => {
      if (pathname.endsWith('/published_posts'))
        return {
          data: [
            {
              id: shop.postId,
              created_time: publication,
              comments: { data: [target] },
            },
          ],
        };
      if (pathname.endsWith('/' + shop.postId))
        return { id: shop.postId, from: { id: shop.account } };
      if (pathname.endsWith('/' + shop.postId + '/comments'))
        return {
          data: [
            {
              id: '921',
              user_likes: true,
              reactions: { summary: { viewer_reaction: 'NONE' } },
            },
          ],
        };
      if (pathname.endsWith('/921')) {
        reads.push(pathname);
        return target;
      }
      if (pathname.endsWith('/likes')) {
        writes.push(init!.method!);
        return { success: true };
      }
    });
    const worker = inbox.app.get(SocialCommentImportActivity);
    const job = (await commentJobs(worker)).find(
      (j) => j.integrationId === shop.id
    );
    await worker.importSocialComments(job!);
    for (const liked of [true, false]) {
      const response = await shop.http('send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key: randomUUID(),
          targetId: '921',
          postId: shop.postId,
          liked,
        }),
      });
      expect(await response.json()).toMatchObject({ reason: 'other_reaction' });
    }
    expect((await shop.get('discussions')).rows[0].root.reaction).toBe('other');
    expect(reads.length).toBeGreaterThan(0);
    expect(writes).toEqual([]);
  });

  it('verifies an ambiguous edit without another write and merges edit and edited events on the original reply', async () => {
    const changes: object[] = [];
    let original = 'Outdated';
    const { get, http, account, postId, send, state } = await archived(
      ({ pathname }, init) => {
        if (pathname.endsWith('/' + postId))
          return { id: postId, from: { id: account } };
        if (pathname.endsWith('/' + postId + '/comments'))
          return {
            data: [
              { id: '901', from: { id: '98' }, message: 'Question' },
              {
                id: '902',
                parent: { id: '901' },
                from: { id: account },
                message: original,
              },
            ],
          };
        if (init?.method === 'POST') {
          changes.push({
            target: pathname.split('/').pop(),
            ...Object.fromEntries(new URLSearchParams(String(init.body))),
          });
          return new Response(null, { status: 502 });
        }
      }
    );
    const answer = {
      comment_id: '902',
      parent_id: '901',
      from: { id: account },
      message: original,
      created_time: 1767225600,
      photo: 'https://cdn.test/reply.png',
    };
    await send(
      1771000000,
      {
        comment_id: '901',
        parent_id: postId,
        created_time: 1767225599,
        from: { id: '98' },
        message: 'Question',
        post: { id: postId, from: { id: account } },
      },
      answer
    );
    const before = (await get('discussions')).rows[0];
    const key = randomUUID();
    const edit = (targetId = '902') =>
      http('send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetId,
          key,
          postId,
          text: 'Corrected',
          edit: true,
        }),
      });
    state.tasks = ['CREATE_CONTENT'];
    expect((await edit('901')).status).toBe(400);
    expect(await (await edit()).json()).toEqual({ status: 'uncertain' });
    expect((await get('discussions')).rows[0]).toEqual(before);
    expect(await (await edit()).json()).toEqual({ status: 'uncertain' });
    original = 'Corrected';
    expect(await (await edit()).json()).toEqual({
      status: 'confirmed',
      id: '902',
    });
    const updated = (await get('discussions')).rows[0];
    expect(updated.replies).toMatchObject([
      {
        id: '902',
        text: 'Corrected',
        publishedAt: publication,
        parentId: '901',
        editedAt: expect.any(String),
        attachments: [{ url: answer.photo }],
      },
    ]);
    expect(updated.handling).toEqual(before.handling);
    const now = Math.ceil(Date.now() / 1000);
    for (const [i, verb] of ['edit', 'edited'].entries())
      await send(now + i, { ...answer, verb, message: 'Corrected' });
    expect((await get('discussions')).rows[0].replies).toMatchObject([
      {
        id: '902',
        text: 'Corrected',
        publishedAt: publication,
        editedAt: new Date((now + 1) * 1000).toISOString(),
      },
    ]);
    expect(changes).toEqual([{ target: '902', message: 'Corrected' }]);
    // Correcting a reply does not change its original source to a manual send.
    expect((await get('discussions?origin=manual')).rows).toEqual([]);
  });

  it('checks the Page role, binding, target and photo anew on every send and only posts a first comment once', async () => {
    let owner: string | undefined;
    const canComment = false;
    const writes: string[] = [];
    const { account, state, get, http } = await page(({ pathname }, init) => {
      if (init?.method === 'POST') {
        writes.push(
          pathname.split('/').slice(2).join('/') + '?' + String(init.body)
        );
        return { id: '900' };
      }
      if (pathname.endsWith('/201'))
        return { id: '201', from: { id: owner ?? account } };
      if (pathname.endsWith('/201/comments'))
        return {
          data: [
            { id: '703', can_comment: canComment, from: { id: account } },
            { id: '704', is_hidden: true },
          ],
        };
    });
    const send = (change: object = {}) =>
      http('send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: randomUUID(),
          postId: '201',
          text: 'Welcome',
          ...change,
        }),
      });
    state.tasks = ['CREATE_CONTENT'];
    expect((await get('capabilities')).actions.comment).toBe('allowed');
    state.tasks = ['MODERATE'];
    expect((await send()).status).toBe(422);
    expect((await send({ targetId: '703', edit: true })).status).toBe(422);
    state.tasks = [];
    expect(await (await send()).json()).toMatchObject({ reason: 'role' });
    state.tasks = ['CREATE_CONTENT'];
    state.profile = '333';
    expect((await send()).status).toBe(403);
    state.profile = account;
    owner = '222';
    expect((await send()).status).toBe(400);
    owner = account;
    expect((await send({ targetId: '703' })).status).toBe(400);
    expect((await send({ targetId: '704' })).status).toBe(400);
    expect((await send({ targetId: '705' })).status).toBe(400);
    expect((await send({ text: '  ' })).status).toBe(400);
    expect((await send({ text: 'a'.repeat(8001) })).status).toBe(400);
    const fake = new FormData();
    fake.set('key', randomUUID());
    fake.set('postId', '201');
    fake.set('text', '');
    fake.set('image', new Blob(['bad'], { type: 'image/png' }), 'bad.png');
    expect((await http('send', { method: 'POST', body: fake })).status).toBe(
      400
    );
    const key = randomUUID();
    expect((await send({ key })).status).toBe(201);
    expect((await send({ key })).status).toBe(201);
    expect(writes).toEqual(['201/comments?message=Welcome']);
  });

  it('keeps independent Page permissions on saved refreshes and picks up a role change after refusal', async () => {
    const { state, get, http, postId } = await archived();
    state.tasks = ['CREATE_CONTENT'];
    await get('capabilities');
    const { generation } = await get('discussions');
    const saved = () => get('discussions?generation=' + generation);
    expect((await saved()).access.actions).toMatchObject({
      reply: 'allowed',
      edit: 'allowed',
      hide: 'role',
    });
    state.tasks = ['MODERATE'];
    expect(
      (
        await http('send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: randomUUID(), postId, text: 'attempt' }),
        })
      ).status
    ).toBe(422);
    expect((await saved()).access.actions).toMatchObject({
      reply: 'role',
      edit: 'role',
      hide: 'allowed',
    });
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'enlarges received and draft pictures and keeps the selected child through a failed image-only send',
    async () => {
      const buffer = await sharp({
        create: { width: 10, height: 10, channels: 3, background: 'green' },
      })
        .png()
        .toBuffer();
      const link = 'https://www.facebook.com/example/posts/42';
      const writes: object[] = [];
      const shop = await archived(({ pathname }, init) => {
        if (pathname.endsWith('/' + shop.postId))
          return {
            id: shop.postId,
            from: { id: shop.account },
            permalink_url: link,
          };
        if (pathname.endsWith('/' + shop.postId + '/comments'))
          return {
            data: [
              { id: '900' },
              { id: '901', parent: { id: '900' }, can_comment: true },
            ],
          };
        if (pathname.endsWith('/me/photos'))
          return {
            id: '999',
            images: [{ source: 'https://cdn.test/sent.png' }],
          };
        if (init?.method === 'POST' && pathname.endsWith('/901/comments')) {
          writes.push(
            Object.fromEntries(new URLSearchParams(String(init.body)))
          );
          return writes.length === 1
            ? Response.json({ error: { code: 100 } }, { status: 400 })
            : { id: '902' };
        }
      });
      await shop.send(
        1771000000,
        {
          comment_id: '900',
          parent_id: shop.postId,
          created_time: 1767225600,
          from: { id: '90' },
          post: { id: shop.postId, from: { id: shop.account } },
          message: 'Need help',
          photo: 'https://cdn.test/expired.png',
        },
        {
          comment_id: '901',
          parent_id: '900',
          created_time: 1767225601,
          from: { id: '91' },
          photo: 'https://cdn.test/question.png',
        }
      );
      const { page: browserPage, browser } = await openComments(inbox, shop);
      try {
        await browserPage.route('https://cdn.test/**', (route) =>
          route.request().url().endsWith('/expired.png')
            ? route.abort()
            : route.fulfill({ body: buffer, contentType: 'image/png' })
        );
        const button = (name: string) =>
          browserPage.getByRole('button', { name, exact: true });
        const preview = button('View image');
        const dialog = browserPage.getByRole('dialog');
        const editor = browserPage.getByRole('textbox', {
          name: 'Public reply',
        });
        const input = browserPage.locator('input[type=file]');
        await browserPage.getByRole('button', { name: /Need help/ }).click();
        await browserPage.getByText('Source expired').waitFor();
        await preview.click();
        await dialog.getByRole('img', { name: 'Image' }).waitFor();
        await browserPage.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        await editor.fill('Root draft');
        await button('Reply').nth(1).click();
        expect(await editor.inputValue()).toBe('');
        expect(await button('Send').isDisabled()).toBe(true);
        const file = { name: 'photo.png', mimeType: 'image/png', buffer };
        await input.setInputFiles({ ...file, buffer: Buffer.from('fake') });
        await browserPage.getByRole('alert').waitFor();
        expect(await button('Send').isDisabled()).toBe(true);
        await input.setInputFiles(file);
        await preview.nth(1).click();
        await dialog.getByRole('img', { name: 'Image' }).waitFor();
        await button('Close').click();
        await dialog.waitFor({ state: 'hidden' });
        await button('Remove').click();
        expect(await button('Send').isDisabled()).toBe(true);
        await input.setInputFiles(file);
        await button('Send').click();
        await browserPage.getByRole('alert').waitFor();
        expect(await button('Remove').count()).toBe(1);
        await button('Send').click();
        await browserPage
          .locator('img[src="https://cdn.test/sent.png"]')
          .waitFor();
        expect(await button('Remove').count()).toBe(0);
        expect(await button('Send').isDisabled()).toBe(true);
        expect(
          await browserPage
            .getByRole('link', { name: 'View original' })
            .getAttribute('href')
        ).toBe(link);
        await button('Reply').first().click();
        expect(await editor.inputValue()).toBe('Root draft');
        expect(writes).toEqual([
          { attachment_id: '999' },
          { attachment_id: '999' },
        ]);
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it.each(['multipart', 'expired upload'])(
    'checks the exact %s photo when a Page comment response is lost, ignoring a different photo with the same caption',
    async (source) => {
      const buffer = await sharp({
        create: { width: 2, height: 2, channels: 3, background: 'blue' },
      })
        .jpeg()
        .toBuffer();
      const key = randomUUID();
      const posts: object[] = [];
      let attachment = '777';
      let time: string;
      const { account, postId, get, http } = await archived(
        ({ pathname }, init) => {
          if (pathname.endsWith('/' + postId))
            return { id: postId, from: { id: account } };
          if (pathname.endsWith('/me/photos')) return { id: '778' };
          if (pathname.endsWith('/' + postId + '/comments')) {
            if (init?.method === 'POST') {
              time = new Date().toISOString();
              posts.push(
                Object.fromEntries(new URLSearchParams(String(init.body)))
              );
              return new Response(null, { status: 502 });
            }
            return {
              data: [
                {
                  id: '7788',
                  parent: { id: postId },
                  from: { id: account },
                  created_time: time,
                  message: 'Hours',
                  attachment: {
                    target: { id: attachment },
                    media: {
                      image: { src: 'https://cdn.test/' + attachment + '.jpg' },
                    },
                  },
                },
              ],
            };
          }
        }
      );
      let uploadId: string | undefined;
      if (source === 'expired upload') {
        const body = new FormData();
        body.set(
          'file',
          new Blob([new Uint8Array(buffer)], { type: 'image/jpeg' }),
          'hours.jpg'
        );
        uploadId = (
          await (await http('uploads', { method: 'POST', body })).json()
        ).uploadId;
        expect(uploadId).toBeTruthy();
      }
      const submit = async () => {
        const body = new FormData();
        body.set('key', key);
        body.set('postId', postId);
        body.set('text', 'Hours');
        body.set(
          'image',
          new Blob([new Uint8Array(buffer)], { type: 'image/jpeg' }),
          'hours.jpg'
        );
        const response = await http(
          'send',
          uploadId
            ? {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ key, postId, text: 'Hours', uploadId }),
              }
            : { method: 'POST', body }
        );
        expect(response.status).toBe(201);
        return response.json();
      };
      expect(await submit()).toEqual({ status: 'uncertain' });
      if (uploadId) {
        await inbox.db.socialCommentUpload.update({
          where: { id: uploadId },
          data: { expiresAt: new Date(0) },
        });
        await inbox.app.get(DirectMessageMediaDispatch).recover();
      }
      expect(await submit()).toEqual({ status: 'uncertain' });
      expect((await get('discussions')).rows).toEqual([]);
      attachment = '778';
      expect(await submit()).toEqual({ status: 'confirmed', id: '7788' });
      expect(posts).toEqual([{ message: 'Hours', attachment_id: '778' }]);
      expect((await get('discussions')).rows).toMatchObject([
        {
          root: {
            id: '7788',
            text: 'Hours',
            attachments: [{ url: 'https://cdn.test/778.jpg' }],
          },
        },
      ]);
    }
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'addresses a Page child in a quick reply and preserves the image, root draft and handling',
    async () => {
      const shop = await archived();
      await shop.send(
        1771000000,
        {
          comment_id: '610',
          parent_id: shop.postId,
          created_time: 1767225600,
          from: { id: '90', name: 'Riley' },
          message: 'Shipping rates?',
          post: { id: shop.postId, from: { id: shop.account } },
        },
        {
          comment_id: '611',
          parent_id: '610',
          created_time: 1767225601,
          from: { id: '91', name: 'Elia' },
          message: 'International?',
        }
      );
      const before = (await shop.get('discussions')).rows[0].handling;
      const saved = await shop.http('templates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Fees',
          body: 'Hi {Nickname}, fees vary.',
        }),
      });
      expect(saved.status).toBe(201);
      const { page, browser } = await openComments(inbox, shop);
      try {
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const draft = page.getByRole('textbox', { name: 'Public reply' });
        await page.getByRole('button', { name: /Shipping rates/ }).click();
        await draft.fill('Original discussion draft');
        await button('Reply').nth(1).click();
        const buffer = await sharp({
          create: { width: 10, height: 10, channels: 3, background: 'green' },
        })
          .png()
          .toBuffer();
        await page
          .locator('input[type=file]')
          .setInputFiles({ name: 'fees.png', mimeType: 'image/png', buffer });
        await button('Remove').waitFor();
        await button('Quick replies').click();
        await button('Insert').click();
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        expect(await draft.inputValue()).toBe('Hi Elia, fees vary.');
        expect(await button('Remove').count()).toBe(1);
        await button('Reply').first().click();
        expect(await draft.inputValue()).toBe('Original discussion draft');
        const after = (await shop.get('discussions')).rows[0];
        expect(after.handling).toEqual(before);
        expect(after.replies).toHaveLength(1);
      } finally {
        await browser.close();
      }
    },
    40000
  );
  const publication = '2026-01-01T00:00:00.000Z';
  it('accepts only signed comment changes, joins delayed ancestors and counts unique visible messages on the same Page post', async () => {
    const { send, event, get, postId, account, requests } = await archived();
    const root = {
      comment_id: '711',
      parent_id: postId,
      created_time: 1767225600,
      message: 'Question',
      post: {
        id: postId,
        from: { id: account },
        message: 'Native',
        is_hidden: true,
      },
      from: { id: '33', name: 'Alex' },
      is_hidden: false,
    };
    expect(
      (await inbox.deliver(event(1771000000, root), 'facebook', 'wrong')).status
    ).toBe(403);
    await send(1771000000, { ...root, item: 'post' });
    expect((await get('discussions')).rows).toEqual([]);
    await send(1771000004, {
      ...root,
      comment_id: '713',
      parent_id: '712',
      from: null,
      created_time: 1767225602,
      message: 'Follow up',
    });
    await send(1771000002, {
      ...root,
      comment_id: '712',
      parent_id: '711',
      from: { id: account },
      created_time: 1767225601,
      message: 'Answer',
    });
    await send(1771000001, root);
    await send(1771000001, root);
    expect((await get('discussions')).rows).toMatchObject([
      {
        id: '711',
        post: { id: postId, caption: 'Native', visibleCommentCount: 3 },
        root: {
          text: 'Question',
          publishedAt: publication,
          ownership: 'visitor',
          rootId: '711',
          hidden: false,
        },
        replies: [
          { id: '712', rootId: '711', parentId: '711', ownership: 'channel' },
          {
            id: '713',
            rootId: '711',
            parentId: '712',
            author: null,
            ownership: 'unknown',
          },
        ],
      },
    ]);
    expect((await get('posts')).rows).toMatchObject([
      { id: postId, visibleCommentCount: 3 },
    ]);
    expect(
      requests.filter((u) => /\/(711|712|713|\d+_42)$/.test(u.pathname))
    ).toHaveLength(0);
  });
  it('applies both edit verbs, only reads a missing edit body and lets direct hide and restore verbs override unrelated post visibility', async () => {
    const { get, send, postId, account, requests } = await archived(
      ({ pathname }) => {
        if (pathname.endsWith('/701'))
          return {
            id: '701',
            parent: { id: postId },
            message: 'Recovered',
            created_time: '2026-05-01T00:00:00Z',
          };
        if (pathname.endsWith('/' + postId))
          return {
            id: postId,
            from: { id: account },
            created_time: '2025-12-31T00:00:00Z',
            message: 'Page post',
          };
      }
    );
    const root = {
      comment_id: '701',
      parent_id: postId,
      created_time: 1767225600,
      from: { id: '41', name: 'Bea' },
      message: 'Original',
    };
    await send(1771000000, root);
    const read = async () => (await get('discussions')).rows[0];
    expect(await read()).toMatchObject({
      post: { access: 'owner', caption: 'Page post', visibleCommentCount: 1 },
      root: { text: 'Original' },
    });
    await send(1771000002, {
      comment_id: '701',
      verb: 'edit',
      message: 'First edit',
      post: { is_hidden: true },
    });
    expect((await read()).root).toMatchObject({
      text: 'First edit',
      author: { name: 'Bea' },
    });
    expect(requests.filter((u) => u.pathname.endsWith('/701'))).toHaveLength(0);
    await send(1771000003, { comment_id: '701', verb: 'edited' });
    await send(1771000003, { comment_id: '701', verb: 'edited' });
    await send(1771000001, root);
    expect((await read()).root).toMatchObject({
      text: 'Recovered',
      publishedAt: publication,
    });
    await send(1771000004, {
      comment_id: '701',
      verb: 'hide',
      post: { is_hidden: false },
      is_hidden: false,
      created_time: 1771000004,
    });
    expect(await read()).toBeUndefined();
    expect((await get('discussions?visibility=hidden')).rows[0]).toMatchObject({
      post: { totalCommentCount: 1, visibleCommentCount: 0 },
      root: { hidden: true, text: 'Recovered', publishedAt: publication },
    });
    expect((await get('posts')).rows).toMatchObject([
      { visibleCommentCount: 0 },
    ]);
    await send(1771000005, {
      comment_id: '701',
      verb: 'unhide',
      post: { is_hidden: true },
      created_time: 1771000005,
    });
    expect(await read()).toMatchObject({
      post: { visibleCommentCount: 1 },
      root: { hidden: false, publishedAt: publication },
    });
    await send(1771000006, { comment_id: '701', verb: 'delete' });
    await send(1771000007, root);
    expect((await get('discussions')).rows).toEqual([]);
    expect((await get('posts')).rows).toMatchObject([
      { visibleCommentCount: 0 },
    ]);
    expect(requests.filter((u) => u.pathname.endsWith('/701'))).toHaveLength(1);
    expect(
      requests.filter((u) => u.pathname.endsWith('/' + postId))
    ).toHaveLength(1);
  });
  it('keeps an image-only Page reply without a detail read and withdraws inaccessible comments after a targeted lookup', async () => {
    const { get, send, postId, account, requests } = await archived(
      ({ pathname }) => {
        if (pathname.endsWith('/809'))
          return Response.json(
            { error: { code: 100, error_subcode: 33 } },
            { status: 400 }
          );
      }
    );
    const root = {
      comment_id: '808',
      parent_id: postId,
      post: { id: postId, from: { id: account }, message: 'A gallery' },
      created_time: 1767225600,
      message: 'Photo?',
    };
    await send(1771000000, root, {
      ...root,
      comment_id: '809',
      parent_id: '808',
      message: undefined,
      photo: 'https://cdn.test/demo.png',
      from: { id: account },
    });
    expect((await get('discussions')).rows[0].replies).toMatchObject([
      {
        id: '809',
        ownership: 'channel',
        attachments: [{ type: 'image', url: 'https://cdn.test/demo.png' }],
      },
    ]);
    expect(requests.filter((u) => u.pathname.endsWith('/809'))).toHaveLength(0);
    await send(1771000001, { comment_id: '809', verb: 'edit' });
    expect((await get('discussions')).rows[0].replies).toEqual([]);
    expect((await get('posts')).rows[0].visibleCommentCount).toBe(1);
    expect(requests.filter((u) => u.pathname.endsWith('/809'))).toHaveLength(1);
  });
  it('fetches missing embedded data even for a zero summary and treats code 283 alone as inconclusive', async () => {
    let fail = false;
    const { http, get } = await page(({ pathname }) => {
      if (pathname.endsWith('/published_posts'))
        return {
          data: [{ id: '301', comments: { summary: { total_count: 0 } } }],
        };
      if (pathname.endsWith('/301/comments'))
        return fail
          ? Response.json({ error: { code: 283 } }, { status: 403 })
          : {
              data: [{ id: '310', message: 'Readable despite a zero summary' }],
            };
    });
    expect((await get('discussions')).rows[0].root.text).toBe(
      'Readable despite a zero summary'
    );
    fail = true;
    expect((await http('discussions')).status).toBe(502);
    expect(await get('capabilities')).toMatchObject({ read: true });
  });
  it.runIf(!!process.env.CHROME_PATH)(
    'keeps an image draft under Needs reply, then clears only that draft when the same visitor follows up',
    async () => {
      const buffer = await sharp({
        create: { width: 10, height: 10, channels: 3, background: 'green' },
      })
        .png()
        .toBuffer();
      const writes: object[] = [];
      const image = 'https://cdn.test/receipt.png';
      const shop = await archived(({ pathname }, init) => {
        const post = { id: shop.postId, from: { id: shop.account } };
        const data = ['701', '702'].map((id, i) => ({
          id,
          parent: { id: shop.postId },
          from: { id: '90' },
          can_comment: true,
          message: i ? 'Ask later' : 'Show me',
          created_time: '2026-01-01T00:00:00Z',
          comments: { data: [] },
        }));
        if (pathname.endsWith('/published_posts'))
          return { data: [{ ...post, message: 'Shop', comments: { data } }] };
        if (pathname.endsWith('/' + shop.postId)) return post;
        if (pathname.endsWith('/' + shop.postId + '/comments')) return { data };
        if (pathname.endsWith('/me/photos'))
          return { id: '706', images: [{ source: image }] };
        if (init?.method === 'POST' && pathname.endsWith('/701/comments')) {
          writes.push(
            Object.fromEntries(new URLSearchParams(String(init.body)))
          );
          return { id: '707' };
        }
        if (pathname.endsWith('/707'))
          return {
            id: '707',
            attachment: { media: { image: { src: image } } },
          };
      });
      const worker = inbox.app.get(SocialCommentImportActivity);
      const job = (await commentJobs(worker)).find(
        (job) => job.integrationId === shop.id
      )!;
      for (let i = 0; i < 8; i++)
        if (!(await worker.importSocialComments(job))) break;
      shop.state.tasks = ['MANAGE'];
      await shop.get('capabilities');
      expect((await shop.get('discussions?reply=needs')).total).toBe(0);
      shop.state.tasks = ['CREATE_CONTENT'];
      await shop.get('capabilities');
      expect((await shop.get('discussions?reply=needs')).total).toBe(2);
      const { page, browser } = await openComments(inbox, shop);
      try {
        await page.route('https://cdn.test/**', (route) =>
          route.fulfill({ body: buffer, contentType: 'image/png' })
        );
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const input = page.getByRole('textbox', { name: 'Public reply' });
        await button('Filter').click();
        await page.getByLabel('Reply status').selectOption('needs');
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Apply', exact: true })
          .click();
        const target = page.getByRole('button', { name: /Show me/ });
        const other = page.getByRole('button', { name: /Ask later/ });
        await target.click();
        await page.locator('input[type=file]').setInputFiles({
          name: 'receipt.png',
          mimeType: 'image/png',
          buffer,
        });
        await button('Remove').waitFor();
        await other.click();
        await input.fill('Save this');
        await shop.send(1771000000, {
          comment_id: '705',
          parent_id: '701',
          created_time: 1767225605,
          from: { id: '90' },
          message: 'Also in green?',
        });
        await target.click();
        await page.getByText('Also in green?').waitFor();
        await button('Remove').waitFor();
        await input.fill('Here');
        await button('Send, handle and go to next').click();
        await button('Back').waitFor();
        await page.getByText(/A new visitor comment arrived/).waitFor();
        await page.getByRole('article').getByText('Here').waitFor();
        expect(await button('Remove').count()).toBe(0);
        expect(await input.inputValue()).toBe('');
        expect(writes).toEqual([{ message: 'Here', attachment_id: '706' }]);
        const response = await shop.get('discussions?handling=unhandled');
        expect(response.rows[0]).toMatchObject({
          id: '701',
          handling: { lastSeenVisitorCommentId: '705' },
          replies: expect.arrayContaining([
            expect.objectContaining({
              id: '707',
              attachments: [{ type: 'image', url: image }],
            }),
          ]),
        });
        await button('Edit').click();
        expect(await button('Send, handle and go to next').count()).toBe(0);
        await button('Back').click();
        await other.click();
        expect(await input.inputValue()).toBe('Save this');
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it('keeps a partially edited reply attached when the parent arrives later', async () => {
    const { send, get, postId, account } = await archived();
    const root = {
      comment_id: '910',
      parent_id: postId,
      post: { id: postId, from: { id: account }, message: 'Page post' },
      message: 'Question',
      created_time: 1767225600,
    };
    await send(1772000002, {
      ...root,
      comment_id: '911',
      parent_id: '910',
      message: 'Original',
    });
    await send(1772000003, {
      comment_id: '911',
      verb: 'edited',
      message: 'Updated',
    });
    await send(1772000001, root);
    expect((await get('discussions')).rows).toMatchObject([
      { id: '910', replies: [{ id: '911', rootId: '910', text: 'Updated' }] },
    ]);
  });
  it('blocks a mismatched credential even when this Page had a readable archive', async () => {
    const { send, postId, account, state, http } = await archived();
    const root = {
      comment_id: '810',
      parent_id: postId,
      post: { id: postId, from: { id: account }, message: 'Post' },
      message: 'Private',
      created_time: 1767225600,
    };
    await send(1771000001, root);
    state.type = 'USER';
    expect((await http('capabilities')).status).toBe(403);
    expect((await http('discussions')).status).toBe(403);
    await send(1771000002, { ...root, comment_id: '812' });
    state.type = 'PAGE';
    expect((await (await http('discussions')).json()).rows).toMatchObject([
      { id: '810' },
    ]);
  });

  it.runIf(!!process.env.CHROME_PATH).each([false, true])(
    'quotes an expanded reply until deletion when a reply page remains (muted %s)',
    async (muted) => {
      const shop = await archived();
      const root = {
        comment_id: '880',
        parent_id: shop.postId,
        post: {
          id: shop.postId,
          from: { id: shop.account },
          message: 'Page post',
        },
        from: { id: '100', name: 'Guest' },
        message: 'Question',
        created_time: 1767225600,
      };
      await shop.send(1771000000, root);
      for (let n = 1; n <= 3; n++)
        await shop.send(1771000000 + n, {
          ...root,
          comment_id: String(880 + n),
          parent_id: '880',
          message: 'Details ' + n,
          created_time: 1767225600 + n,
        });
      if (muted) {
        const { generation } = await shop.get('discussions');
        const response = await shop.http(
          'mute',
          submit({ generation, postId: shop.postId, muted })
        );
        expect(response.status).toBe(201);
        expect(
          await shop.get('target?generation=' + generation + '&target=883')
        ).toMatchObject({
          filtered: false,
          rows: [{ id: '883', rootId: '880', postId: shop.postId }],
        });
      }
      const { page, browser } = await openComments(inbox, shop);
      try {
        page.setDefaultTimeout(7000);
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        await button('By post').click();
        await button('View comments on this post').first().click();
        await page
          .getByRole('button', { name: /Show .*replies/ })
          .first()
          .click();
        const quoted = page.getByText('Details 3', { exact: true });
        await quoted.first().waitFor();
        await button('Reply').last().click();
        await expect.poll(() => quoted.count()).toBe(2);
        await page
          .getByRole('textbox', { name: 'Public reply' })
          .fill('Do not move this draft');
        await shop.send(1771000006, { comment_id: '883', verb: 'delete' });
        await expect.poll(() => quoted.count()).toBe(0);
        await expect
          .poll(() =>
            page.getByRole('textbox', { name: 'Public reply' }).count()
          )
          .toBe(0);
        expect(
          await page.getByRole('textbox', { name: 'New comment' }).inputValue()
        ).toBe('');
        const remaining = await shop.get('discussions?mute=all');
        const results = remaining.rows[0].replies.map((r: any) => r.id);
        expect(results).not.toContain('883');
        expect(await quoted.count()).toBe(0);
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it('uses the Page publication time when a visitor posts before the send response arrives', async () => {
    const base = Math.floor(Date.now() / 1000) - 15;
    const at = (seconds: number) =>
      new Date((base + seconds) * 1000).toISOString();
    const shop = await archived(({ pathname }, init) => {
      const post = { id: shop.postId, from: { id: shop.account } };
      const data = [
        {
          id: '701',
          parent: { id: shop.postId },
          from: { id: '90' },
          can_comment: true,
          message: 'Question',
          created_time: at(0),
          comments: { data: [] },
        },
      ];
      if (pathname.endsWith('/published_posts'))
        return { data: [{ ...post, message: 'Shop', comments: { data } }] };
      if (pathname.endsWith('/' + shop.postId)) return post;
      if (pathname.endsWith('/' + shop.postId + '/comments')) return { data };
      if (init?.method === 'POST' && pathname.endsWith('/701/comments'))
        return { id: '707' };
    });
    const worker = inbox.app.get(SocialCommentImportActivity);
    const job = (await commentJobs(worker)).find(
      (j) => j.integrationId === shop.id
    )!;
    for (let i = 0; i < 8; i++)
      if (!(await worker.importSocialComments(job))) break;
    expect((await shop.get('discussions?reply=needs')).total).toBe(1);
    const result = await shop.http(
      'send',
      submit({
        key: randomUUID(),
        postId: shop.postId,
        targetId: '701',
        text: 'Here you go',
      })
    );
    expect(await result.json()).toMatchObject({
      status: 'confirmed',
      id: '707',
    });
    const reply = {
      parent_id: '701',
      post: { id: shop.postId, from: { id: shop.account }, message: 'Shop' },
    };
    await shop.send(base + 16, {
      ...reply,
      comment_id: '707',
      from: { id: shop.account },
      message: 'Here you go',
      created_time: base + 10,
    });
    await shop.send(base + 17, {
      ...reply,
      comment_id: '708',
      from: { id: '90' },
      message: 'Another question',
      created_time: base + 12,
    });
    const [row] = (await shop.get('discussions')).rows;
    const needs = (await shop.get('discussions?reply=needs')).total;
    expect(row.replies.map((r: any) => r.id).sort()).toEqual(['707', '708']);
    expect(row.replyStatus).toBe('followup');
    expect(needs).toBe(1);
  });

  it('uses the newest visitor reply when a Page discussion first becomes available', async () => {
    const { get, send, postId, account } = await archived();
    const root = {
      comment_id: '880',
      parent_id: postId,
      post: { id: postId, from: { id: account }, message: 'Page post' },
      from: { id: '100' },
      message: 'Question',
      created_time: 1767225600,
    };
    await send(1771000001, {
      ...root,
      comment_id: '881',
      parent_id: '880',
      message: 'More details',
      created_time: 1767225601,
    });
    await send(1771000000, root);
    expect((await get('discussions')).rows).toMatchObject([
      { id: '880', handling: { lastSeenVisitorCommentId: '881' } },
    ]);
  });
  it('recovers only post-handling visitors whose Page parents are on a later daily stream page', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
    try {
      const at = (time: string) => '2027-02-01T' + time + ':00.000Z';
      vi.setSystemTime(new Date(at('10:00')));
      const visitor = { id: '333' };
      const roots = ['701', '702', '703', '704', '705'];
      const replies = ['09:58', '10:00', '10:05', '10:06', '10:07'].map(
        (time, i) => ({
          id: String(901 + i),
          parent: { id: String(801 + i) },
          from: visitor,
          message: 'Follow-up',
          created_time: at(time),
        })
      );
      let daily = false;
      const shop = await archived(({ pathname, searchParams }) => {
        if (pathname.endsWith('/published_posts')) {
          const data = daily
            ? replies.map((reply) => ({
                ...reply,
                ...(reply.id === '903' && { created_time: undefined }),
                ...(reply.id === '904' && { from: undefined }),
              }))
            : roots.map((id) => ({
                id,
                parent: { id: shop.postId },
                from: visitor,
                message: 'Question',
                created_time: at('09:00'),
              }));
          const paging = daily
            ? { next: 'more', cursors: { after: 'parents' } }
            : undefined;
          return {
            data: [
              {
                id: shop.postId,
                created_time: at('08:00'),
                comments: { data, paging },
              },
            ],
          };
        }
        if (
          pathname.endsWith('/comments') &&
          searchParams.get('after') === 'parents'
        )
          return {
            data: roots.map((id, i) => ({
              id: String(801 + i),
              parent: { id },
              from: { id: shop.account },
              message: 'Page answer',
              created_time: at('09:30'),
            })),
          };
        return replies.find((reply) => pathname.endsWith('/' + reply.id));
      });
      const worker = inbox.app.get(SocialCommentImportActivity);
      const job = (await commentJobs(worker)).find(
        (j) => j.integrationId === shop.id
      )!;
      async function drain() {
        for (
          let i = 0;
          i < 15 && (await worker.importSocialComments(job));
          i++
        ) {}
      }
      await drain();
      async function handle(
        discussionId: string,
        lastSeenVisitorCommentId: string
      ) {
        const result = await shop.http(
          'handling',
          submit({
            generation: job.generation,
            discussionId,
            lastSeenVisitorCommentId,
            handled: true,
          })
        );
        expect(await result.json()).toMatchObject({ changed: 1 });
      }
      for (const id of roots) await handle(id, id);
      daily = true;
      const check = async (day: number) => {
        vi.setSystemTime(Date.parse(at('13:59')) + day * 86400000);
        await scheduleComments(worker);
        await drain();
        return shop.get(
          'discussions?generation=' + job.generation + '&handling=unhandled'
        );
      };
      const { rows } = await check(0);
      expect(rows).toHaveLength(3);
      for (const [root, answer, reply] of [
        ['703', '803', '903'],
        ['704', '804', '904'],
        ['705', '805', '905'],
      ]) {
        expect(rows).toContainEqual(
          expect.objectContaining({
            id: root,
            handling: expect.objectContaining({
              lastSeenVisitorCommentId: reply,
            }),
            replies: [
              expect.objectContaining({ id: answer }),
              expect.objectContaining({ id: reply }),
            ],
          })
        );
        await handle(root, reply);
      }
      expect(await shop.bell()).toEqual([]);
      expect((await check(1)).rows).toEqual([]);
      expect(
        shop.requests
          .map(({ pathname }) => pathname.split('/').at(-1)!)
          .filter((id) => /^90[1-5]$/.test(id))
          .sort()
      ).toEqual(['903', '904']);
    } finally {
      vi.useRealTimers();
      vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', undefined);
    }
  });

  it('imports the embedded Page stream for a read-only subscriber and resumes mixed replies without rereading completed pages', async () => {
    const paging = (after: string) => ({ next: 'ignore', cursors: { after } });
    const { id, get, requests, state, send, postId, account } = await archived(
      ({ pathname, searchParams }) => {
        const after = searchParams.get('after');
        if (pathname.endsWith('/published_posts')) {
          const first = {
            id: postId,
            created_time: publication,
            message: 'Sale',
            comments: {
              data: [
                {
                  id: '801',
                  message: 'Question',
                  parent: { id: postId },
                  from: { id: '333' },
                  comments: { data: [], paging: paging('children') },
                },
                {
                  id: '802',
                  message: 'Arrives first',
                  parent: { id: '805' },
                  from: { id: account },
                },
              ],
              paging: paging('stream'),
            },
          };
          return after === 'directory'
            ? { data: [first] }
            : {
                data: [
                  first,
                  { id: '12', comments: { data: [] } },
                  { id: '13' },
                ],
                paging: paging('directory'),
              };
        }
        if (pathname.endsWith('/' + postId + '/comments') && after === 'stream')
          return {
            data: [
              { id: '805', message: 'Later parent', parent: { id: postId } },
              { id: '806', message: 'Later child', parent: { id: '801' } },
            ],
          };
        if (pathname.endsWith('/801/comments') && after === 'children')
          return { data: [{ id: '807', message: 'More' }] };
        if (pathname.endsWith('/13/comments')) return { data: [] };
      }
    );
    state.grants = [...read, 'pages_manage_metadata'];
    expect(await get('capabilities')).toMatchObject({
      manage: false,
      read: true,
      mode: 'archive',
    });
    const worker = inbox.app.get(SocialCommentImportActivity);
    const pending = async () =>
      (await commentJobs(worker)).find((job) => job.integrationId === id);
    const job = await pending();
    expect(job).toBeDefined();
    await worker.importSocialComments(job!);
    expect((await get('discussions')).rows).toMatchObject([
      { id: '801', handling: { canManage: false } },
    ]);
    await send(Date.now(), {
      comment_id: '809',
      parent_id: '801',
      message: 'Live',
      created_time: 1767225601,
      from: { id: '333' },
    });
    for (let i = 0; i < 15 && (await worker.importSocialComments(job!)); i++) {}
    expect(await pending()).toBeUndefined();
    const rows = (await get('discussions')).rows;
    expect(rows).toHaveLength(2);
    expect(
      rows.find((row: { id: string }) => row.id === '805').replies
    ).toMatchObject([{ id: '802', rootId: '805', parentId: '805' }]);
    expect(rows.find((row: { id: string }) => row.id === '801')).toMatchObject({
      post: { visibleCommentCount: 6 },
      replies: expect.arrayContaining([
        expect.objectContaining({ id: '806' }),
        expect.objectContaining({ id: '807' }),
        expect.objectContaining({ id: '809' }),
      ]),
    });
    expect(
      requests
        .filter((r) => r.pathname.endsWith('/comments'))
        .map(
          (r) =>
            r.pathname.split('/').at(-2) + ':' + r.searchParams.get('after')
        )
        .sort()
    ).toEqual([postId + ':stream', '801:children', '13:null'].sort());
  });
  it('ignores stale embedded first pages repeated by the directory after a signed edit', async () => {
    const { id, get, send, postId } = await archived(
      ({ pathname, searchParams }) => {
        if (pathname.endsWith('/published_posts'))
          return {
            data: [
              {
                id: postId,
                message: 'Page post',
                comments: {
                  data: [
                    { id: '202', message: 'Old', created_time: publication },
                  ],
                },
              },
            ],
            paging: searchParams.has('after')
              ? undefined
              : { next: 'ignore', cursors: { after: 'directory' } },
          };
      }
    );
    const worker = inbox.app.get(SocialCommentImportActivity);
    const job = (await commentJobs(worker)).find(
      (job) => job.integrationId === id
    )!;
    await worker.importSocialComments(job);
    await send(Date.now(), {
      comment_id: '202',
      message: 'Edited',
      verb: 'edit',
    });
    expect((await get('discussions')).rows[0].root.text).toBe('Edited');
    await worker.importSocialComments(job);
    expect((await get('discussions')).rows[0].root.text).toBe('Edited');
  });

  it('keeps verified Page media and direct reply context in post detail without exposing analytics or embedded provider cursors', async () => {
    const { requests, get } = await page(({ pathname }) => {
      if (pathname.endsWith('/published_posts'))
        return {
          data: [
            {
              id: '871',
              message: 'Day',
              permalink_url:
                'https://www.facebook.com/studio/posts/871/?tracking=abc',
              attachments: {
                data: [
                  {
                    title: 'Studio',
                    subattachments: {
                      data: [
                        {
                          type: 'photo',
                          media: {
                            image: { src: 'https://cdn.example/start.jpg' },
                          },
                        },
                        {
                          type: 'video_inline',
                          media: {
                            source: 'https://cdn.example/day.mp4',
                            image: { src: 'https://cdn.example/day.jpg' },
                          },
                        },
                      ],
                    },
                  },
                ],
              },
              comments: { data: [], summary: { total_count: 901 } },
            },
            {
              id: '872',
              permalink_url: 'https://www.facebook.com/l.php?u=private',
            },
          ],
        };
      if (pathname.endsWith('/871/comments'))
        return {
          data: [
            { id: '100', message: 'Question' },
            { id: '101', parent: { id: '100' }, message: 'Direct' },
            { id: '102', parent: { id: '101' }, message: 'Nested' },
          ],
        };
    });
    const { rows } = await get('posts');
    expect(rows[0]).toMatchObject({
      title: 'Studio',
      permalink: 'https://www.facebook.com/studio/posts/871/',
      visibleCommentCount: 0,
      media: [
        { type: 'image', url: 'https://cdn.example/start.jpg' },
        {
          type: 'video',
          url: 'https://cdn.example/day.mp4',
          thumbnail: 'https://cdn.example/day.jpg',
        },
      ],
    });
    expect(rows[1]).not.toHaveProperty('permalink');
    expect(rows[0]).not.toHaveProperty('embeddedComments');
    const detail = await get(
      'discussions?order=chronological&post=' + rows[0].reference
    );
    expect(detail.rows).toMatchObject([
      {
        id: '100',
        visibleReplyCount: 2,
        replies: [{ id: '101' }, { id: '102' }],
      },
    ]);
    const detailURL = requests.find((url) =>
      url.pathname.endsWith('/871/comments')
    );
    expect(detailURL?.searchParams.get('order')).toBe('chronological');
  });

  it('defers Page probes during a Meta 80001 cooldown and honors a successful response with exhausted app usage across Pages', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const worker = inbox.app.get(SocialCommentImportActivity);
      const other = await archived(() => ({ data: [] }));
      const original = fetch;
      const start = Date.now();
      const shop = await archived(() =>
        Date.now() === start
          ? Response.json(
              { error: { code: 80001 } },
              { headers: { 'Retry-After': '20' } }
            )
          : Response.json(
              { data: [] },
              {
                headers: {
                  'X-App-Usage': JSON.stringify({ total_cputime: 100 }),
                  'Retry-After': '100',
                },
              }
            )
      );
      const jobs = await commentJobs(worker);
      const job = jobs.find((job) => job.integrationId === shop.id)!;
      const otherJob = jobs.find((job) => job.integrationId === other.id)!;
      await worker.importSocialComments(job);
      const before = shop.requests.length;
      vi.setSystemTime(start + 19000);
      expect((await shop.get('posts')).rows).toEqual([]);
      expect(shop.requests).toHaveLength(before);
      vi.setSystemTime(start + 20000);
      await worker.importSocialComments(job);
      expect(shop.requests).toHaveLength(before + 1);
      vi.stubGlobal('fetch', original);
      const initial = other.requests.length;
      vi.setSystemTime(start + 119999);
      await worker.importSocialComments(otherJob);
      expect(other.requests).toHaveLength(initial);
      vi.setSystemTime(start + 120000);
      await worker.importSocialComments(otherJob);
      expect(other.requests).toHaveLength(initial + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reuses only current Page expansions and finds the same messages as separate reads at unchanged totals', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const midnight = Date.parse('2027-02-01T13:59:00Z');
    vi.setSystemTime(midnight - 3600000);
    const worker = inbox.app.get(SocialCommentImportActivity);
    const created_time = new Date().toISOString();
    const compare = async (expanded: boolean, day: number) => {
      let daily = false;
      const shop = await archived(({ pathname, searchParams }) => {
        const first = {
          data: [
            {
              id: '701',
              message: daily ? 'Updated' : 'Before',
              created_time,
              from: { id: '102' },
            },
          ],
          paging: { next: 'more', cursors: { after: 'tail' } },
          summary: { total_count: 2 },
        };
        if (pathname.endsWith('/published_posts'))
          return {
            data: [
              {
                id: '7011',
                created_time,
                comments: expanded ? first : undefined,
              },
              {
                id: '7012',
                created_time,
                comments: expanded ? { data: [] } : undefined,
              },
              {
                id: '7013',
                created_time,
                comments: { summary: { total_count: 0 } },
              },
              {
                id: '7014',
                created_time: '2025-01-02T10:00:00Z',
                comments: {
                  data: daily ? [{ id: '800', message: 'too old' }] : [],
                },
              },
            ],
          };
        if (pathname.endsWith('/7011/comments'))
          return searchParams.has('after')
            ? {
                data: [
                  {
                    id: daily ? '703' : '702',
                    message: 'Second',
                    parent: { id: '701' },
                    created_time,
                    from: { id: '103' },
                  },
                ],
              }
            : first;
        if (pathname.endsWith('/comments')) return { data: [] };
      });
      const job = (await commentJobs(worker)).find(
        (job) => job.integrationId === shop.id
      )!;
      async function drain() {
        for (
          let i = 0;
          i < 15 && (await worker.importSocialComments(job));
          i++
        ) {}
      }
      await drain();
      await shop.send(Date.now(), {
        verb: 'delete',
        post_id: '7011',
        comment_id: '702',
        parent_id: '701',
      });
      daily = true;
      vi.setSystemTime(midnight + day * 86400000);
      shop.requests.length = 0;
      await scheduleComments(worker);
      await drain();
      const reads = shop.requests.filter((url) =>
        /\/(published_posts|comments)$/.test(url.pathname)
      ).length;
      const { rows } = await shop.get('discussions');
      expect(rows).toMatchObject([
        { id: '701', root: { text: 'Updated' }, replies: [{ id: '703' }] },
      ]);
      return reads;
    };
    try {
      expect(await compare(false, 0)).toBe(5);
      expect(await compare(true, 1)).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
