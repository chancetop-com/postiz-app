import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { NO_APP_SCOPED_ID } from '@gitroom/nestjs-libraries/database/prisma/social-comments/comment-channel';
import { commentCursor } from '@gitroom/nestjs-libraries/database/prisma/social-comments/cursor';
import {
  fetchStandaloneScopedId,
  instagramLogin,
} from '@gitroom/nestjs-libraries/database/prisma/social-comments/instagram';
import { PrivateReplyService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/private-reply.service';
import {
  SocialCommentRepository,
  type CommentChannel,
} from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment.repository';
import { SocialCommentService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment.service';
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
  commentJobs,
  graph,
  instagram,
  startComments,
} from './social-comment-harness';

describe.runIf(!!dmDatabase)('Instagram Login public comments', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  it('checks the member and account binding before exposing channel access in the selected workspace', async () => {
    const shop = await instagram(inbox);
    const outsider = await inbox.workspace();
    const requests = graph();
    const path = shop.path + 'capabilities';
    expect(
      (
        await shop.http(path, {
          headers: { showorg: outsider.organization.id },
        })
      ).status
    ).toBe(403);
    expect((await outsider.http(path)).status).toBe(403);
    expect(requests).toHaveLength(0);
    const response = await shop.http(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      read: true,
      manage: true,
      mode: 'on-demand',
      orders: [],
    });
    expect(requests.map((url) => url.pathname.split('/').pop())).toEqual([
      'me',
    ]);
    for (const user_id of [undefined, '', 'another-account', '123_456']) {
      graph(() => ({ user_id }));
      expect((await shop.http(path)).status).toBe(502);
    }
    graph(() => ({ user_id: '4522' }));
    expect((await shop.http(path)).status).toBe(403);
  });

  it('requires comment consent independently from publishing and private messages, without marking an outage as denial', async () => {
    const shop = await instagram(inbox);
    const path = shop.path + 'capabilities';
    const requests = graph();
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: {
        scopes: JSON.stringify([
          'instagram_business_basic',
          'instagram_business_manage_messages',
          'instagram_business_content_publish',
        ]),
      },
    });
    expect(await (await shop.http(path)).json()).toMatchObject({
      read: false,
      manage: false,
      reason: 'missing_consent',
    });
    expect((await shop.http(shop.path + 'discussions')).status).toBe(409);
    expect(requests).toHaveLength(0);
    expect(
      (await shop.get('conversations?integrationId=' + shop.id)).conversations
    ).toEqual([]);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { scopes: null },
    });
    graph(() => new Response('', { status: 503 }));
    expect((await shop.http(path)).status).toBe(502);
  });

  it('lists native and published discussions once per root in provider order and identifies the collaborator restriction', async () => {
    const shop = await instagram(inbox);
    const requests = graph(({ pathname }) => {
      if (pathname.endsWith('/media'))
        return {
          data: [
            { id: '81', owner: { id: '4521' }, caption: 'Sale' },
            { id: '92', owner: { id: '789' }, caption: 'Collaboration' },
          ],
        };
      if (pathname.endsWith('/81/comments'))
        return {
          data: [
            {
              id: '71',
              text: 'Is it blue?',
              from: { id: '102', username: 'Pat' },
              timestamp: '2026-12-01T10:00:00+0000',
              replies: { data: [{ id: '76', text: 'Yes!' }] },
            },
            {
              id: '70',
              text: 'Another color?',
              timestamp: '2026-12-11T10:00:00+0000',
            },
            { id: '71', text: 'Is it blue?' },
          ],
        };
      if (pathname.endsWith('/92/comments'))
        return { data: [{ id: '61', text: 'Do you ship?' }] };
    });
    const response = await shop.http(shop.path + 'discussions');
    expect(response.ok).toBe(true);
    expect(await response.json()).toMatchObject({
      rows: [
        {
          id: '71',
          post: { id: '81', caption: 'Sale', access: 'owner' },
          root: { text: 'Is it blue?', author: { id: '102', username: 'Pat' } },
          replies: [{ id: '76', text: 'Yes!' }],
        },
        { id: '70', root: { text: 'Another color?', author: null } },
        {
          id: '61',
          post: { id: '92', caption: 'Collaboration', access: 'collaborator' },
        },
      ],
      cursor: null,
    });
    expect(
      requests
        .filter((url) => url.pathname.endsWith('/media'))
        .map((url) => url.searchParams.get('limit'))
    ).toEqual(['20']);
    expect(
      requests
        .filter((url) => url.pathname.endsWith('/comments'))
        .map((url) => url.searchParams.get('limit'))
    ).toEqual(['50', '50']);
  });

  it('follows short media, root and reply pages independently, retrying only a failed continuation', async () => {
    const shop = await instagram(inbox);
    let fail = true;
    const paging = (after: string) => ({
      next: 'https://graph.instagram.com/?access_token=never-return',
      cursors: { after },
    });
    const requests = graph(({ pathname, searchParams }) => {
      const cursor = searchParams.get('after');
      if (pathname.endsWith('/media'))
        return cursor === 'native'
          ? { data: [{ id: '83', owner: { id: '4521' } }] }
          : {
              data: [{ id: '82', owner: { id: '4521' } }],
              paging: paging('native'),
            };
      if (pathname.endsWith('/82/comments')) {
        if (cursor === 'roots')
          return fail
            ? new Response('', { status: 503 })
            : { data: [{ id: '75' }] };
        return {
          data: [
            {
              id: '72',
              text: 'A',
              replies: { data: [{ id: '73' }], paging: paging('responses') },
            },
          ],
          paging: paging('roots'),
        };
      }
      if (pathname.endsWith('/72/replies') && cursor === 'responses')
        return { data: [{ id: '74', text: 'B' }] };
      if (pathname.endsWith('/83/comments')) return { data: [{ id: '86' }] };
    });
    const root = shop.path + 'discussions';
    const first = await (await shop.http(root)).json();
    expect(JSON.stringify(first)).not.toContain('never-return');
    expect(first.rows.map((row: { id: string }) => row.id)).toEqual(['72']);
    const readReplies =
      shop.path + 'replies?cursor=' + first.rows[0].replyCursor;
    const continuation = root + '?cursor=' + first.cursor;
    expect((await shop.http(continuation)).status).toBe(502);
    expect(await (await shop.http(readReplies)).json()).toMatchObject({
      rows: [{ id: '74', text: 'B' }],
      cursor: null,
    });
    fail = false;
    const second = await (await shop.http(continuation)).json();
    expect(second.rows).toMatchObject([{ id: '75' }]);
    const last = await (
      await shop.http(root + '?cursor=' + second.cursor)
    ).json();
    expect(last).toMatchObject({ rows: [{ id: '86' }], cursor: null });
    expect(
      requests.filter(
        (url) =>
          url.pathname.endsWith('/82/comments') &&
          !url.searchParams.has('after')
      )
    ).toHaveLength(1);
    expect(
      requests
        .find((url) => url.pathname.endsWith('/replies'))
        ?.searchParams.get('limit')
    ).toBe('25');
    expect((await shop.http(readReplies + 'x')).status).toBe(400);
    expect(
      (await shop.http(shop.path + 'replies?cursor=' + first.cursor)).status
    ).toBe(400);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { credentialRevision: 'replaced' },
    });
    expect((await shop.http(readReplies)).status).toBe(400);
  });

  it('exposes twenty local results, including a native zero-comment post in its own directory', async () => {
    const shop = await instagram(inbox);
    graph(({ pathname }) => {
      if (pathname.endsWith('/media'))
        return { data: [{ id: '21' }, { id: '22', caption: 'New' }] };
      if (pathname.endsWith('/21/comments'))
        return {
          data: Array.from({ length: 21 }, (_, i) => ({ id: String(100 + i) })),
        };
      if (pathname.endsWith('/22/comments')) return { data: [] };
    });
    const first = await (await shop.http(shop.path + 'discussions')).json();
    expect(first.rows).toHaveLength(20);
    expect(
      await (
        await shop.http(shop.path + 'discussions?cursor=' + first.cursor)
      ).json()
    ).toMatchObject({ rows: [{ id: '120' }], cursor: null });
    expect(await (await shop.http(shop.path + 'posts')).json()).toMatchObject({
      rows: [{ id: '21' }, { id: '22', caption: 'New' }],
      cursor: null,
    });
  });

  it('checks effective access for legacy connections and stops on confirmed missing grants, not ambiguous error 283', async () => {
    const shop = await instagram(inbox);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { scopes: null },
    });
    const path = shop.path + 'discussions';
    let failure: Response | undefined;
    graph(({ pathname }) => {
      if (pathname.endsWith('/media'))
        return { data: [{ id: '91', owner: { id: '4521' } }] };
      if (pathname.endsWith('/91/comments')) return failure ?? { data: [] };
    });
    expect(await (await shop.http(path)).json()).toMatchObject({ rows: [] });
    failure = Response.json(
      { error: { code: 283, message: 'Check permissions' } },
      { status: 400 }
    );
    expect((await shop.http(path)).status).toBe(502);
    failure = Response.json(
      {
        error: {
          code: 10,
          message: 'Requires instagram_business_manage_comments permission',
        },
      },
      { status: 403 }
    );
    const response = await shop.http(path);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: 'missing_consent' });
  });

  it('withholds an in-flight provider response when the workspace member is revoked', async () => {
    const shop = await instagram(inbox);
    graph(async ({ pathname }) => {
      if (pathname.endsWith('/media')) return { data: [{ id: '91' }] };
      if (pathname.endsWith('/91/comments')) {
        await inbox.db.userOrganization.updateMany({
          where: {
            organizationId: shop.organization.id,
            userId: shop.member.id,
          },
          data: { disabled: true },
        });
        return { data: [{ id: '10', text: 'Revoked discussion' }] };
      }
    });
    expect((await shop.http(shop.path + 'discussions')).status).toBe(403);
  });

  it('requests full consent for the existing Instagram Login channel without migration and preserves it on cancellation', async () => {
    const shop = await instagram(inbox);
    vi.stubEnv('MIGRATE_PROVIDERS', 'instagram-standalone:instagram');
    vi.stubEnv('INSTAGRAM_APP_ID', 'test-app');
    vi.stubEnv('FRONTEND_URL', inbox.base);
    graph();
    const response = await shop.http(
      '/integrations/social/instagram-standalone?refresh=4521&purpose=social-comments'
    );
    const url = new URL((await response.json()).url);
    expect(url.hostname).toBe('www.instagram.com');
    expect(url.searchParams.get('force_authentication')).toBe('1');
    expect(url.searchParams.get('scope')?.split(',')).toEqual(
      expect.arrayContaining([
        'instagram_business_basic',
        'instagram_business_manage_comments',
        'instagram_business_content_publish',
        'instagram_business_manage_insights',
      ])
    );
    const list = await (await shop.http('/integrations/list')).json();
    expect(list.integrations).toMatchObject([
      { id: shop.id, identifier: 'instagram-standalone', refreshNeeded: false },
    ]);
  });

  it('probes the comment edge when a legacy channel without saved grants asks for capabilities or posts', async () => {
    const shop = await instagram(inbox);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { scopes: null },
    });
    graph(({ pathname }) => {
      if (pathname.endsWith('/media'))
        return { data: [{ id: '91', caption: 'Private context' }] };
      if (pathname.endsWith('/91/comments'))
        return Response.json(
          {
            error: {
              code: 10,
              message: 'Requires instagram_business_manage_comments permission',
            },
          },
          { status: 403 }
        );
    });
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({ read: false, manage: false, reason: 'missing_consent' });
    const response = await shop.http(shop.path + 'posts');
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain('Private context');
  });

  it('fails a stalled provider continuation instead of looping through repeated rows', async () => {
    const shop = await instagram(inbox);
    graph(({ pathname }) => {
      if (pathname.endsWith('/media')) return { data: [{ id: '332' }] };
      if (pathname.endsWith('/332/comments'))
        return {
          data: [{ id: '53', text: 'Repeated root' }],
          paging: {
            next: 'https://graph.instagram.com/',
            cursors: { after: 'stalled' },
          },
        };
    });
    const path = shop.path + 'discussions';
    const first = await (await shop.http(path)).json();
    expect((await shop.http(path + '?cursor=' + first.cursor)).status).toBe(
      502
    );
  });

  it('recognizes owned media and channel authors using the Instagram Login app-scoped me.id', async () => {
    const account = '17841400000000001';
    const scopedId = '99990001';
    const shop = await instagram(inbox, account);
    let meUserId = account;
    const requests = graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { id: scopedId, user_id: meUserId };
      if (pathname.endsWith('/me/media'))
        return {
          data: [
            { id: '81', owner: { id: scopedId }, caption: 'Owned via app ID' },
            { id: '92', owner: { id: '789' }, caption: 'Collaboration' },
          ],
        };
      if (pathname.endsWith('/81/comments'))
        return {
          data: [
            {
              id: '71',
              text: 'Own announcement',
              from: { id: scopedId, username: 'shop' },
              timestamp: '2026-12-01T10:00:00+0000',
              replies: {
                data: [
                  {
                    id: '72',
                    text: 'Visitor reply',
                    from: { id: '555', username: 'pat' },
                    timestamp: '2026-12-01T11:00:00+0000',
                  },
                ],
                paging: {
                  next: 'https://graph.instagram.com/?access_token=never',
                  cursors: { after: 'more' },
                },
              },
            },
          ],
        };
      if (pathname.endsWith('/71/replies'))
        return {
          data: [
            {
              id: '73',
              text: 'Follow-up from shop',
              from: { id: scopedId, username: 'shop' },
              timestamp: '2026-12-01T12:00:00+0000',
            },
          ],
        };
      if (pathname.endsWith('/92/comments')) return { data: [] };
      if (pathname.endsWith('/81'))
        return {
          id: '81',
          owner: { id: scopedId },
          caption: 'Owned via app ID',
          is_comment_enabled: true,
        };
      if (pathname.endsWith('/71'))
        return {
          id: '71',
          text: 'Own announcement',
          from: { id: scopedId, username: 'shop' },
          media: { id: '81' },
          hidden: false,
          timestamp: '2026-12-01T10:00:00+0000',
        };
    });
    const list = await (await shop.http(shop.path + 'discussions')).json();
    expect(list.rows).toMatchObject([
      {
        id: '71',
        post: { id: '81', access: 'owner' },
        root: {
          author: { id: account, username: 'shop' },
          ownership: 'channel',
        },
        replies: [
          {
            id: '72',
            author: { id: '555', username: 'pat' },
            ownership: 'visitor',
          },
        ],
      },
    ]);
    const replies = await (
      await shop.http(shop.path + 'replies?cursor=' + list.rows[0].replyCursor)
    ).json();
    expect(replies.rows).toMatchObject([
      {
        id: '73',
        author: { id: account, username: 'shop' },
        ownership: 'channel',
      },
    ]);
    const posts = await (await shop.http(shop.path + 'posts')).json();
    expect(posts.rows).toMatchObject([
      { id: '81', access: 'owner' },
      { id: '92', access: 'collaborator' },
    ]);
    expect(requests.filter((u) => u.pathname.endsWith('/me'))).toHaveLength(1);
    const saved = await inbox.db.integration.findUniqueOrThrow({
      where: { id: shop.id },
      select: { appScopedId: true },
    });
    expect(saved.appScopedId).toBe(scopedId);

    // Persisted appScopedId lets all 8 provider entry points classify synchronously with zero /me calls.
    requests.length = 0;
    const channel: CommentChannel = {
      id: shop.id,
      organizationId: shop.organization.id,
      internalId: account,
      appScopedId: scopedId,
      providerIdentifier: 'instagram-standalone',
      profile: 'shop',
      token: 'synthetic-token',
      refreshToken: null,
      scopes: null,
      refreshNeeded: false,
      credentialRevision: 'rev-1',
      checkingSubscription: false,
      commentFetch: fetch,
    };
    const postsResult = await instagramLogin.posts(channel);
    expect(postsResult.rows).toMatchObject([
      { id: '81', access: 'owner' },
      { id: '92', access: 'collaborator' },
    ]);
    const detail = await instagramLogin.postDetail!(channel, '81');
    expect(detail.access).toBe('owner');
    const commentsResult = await instagramLogin.comments(channel, detail);
    expect(commentsResult.rows[0].root).toMatchObject({
      author: { id: account },
      ownership: 'channel',
    });
    const repliesResult = await instagramLogin.replies(channel, '71', '');
    expect(repliesResult.rows[0]).toMatchObject({
      author: { id: account },
      ownership: 'channel',
    });
    expect(
      await instagramLogin.commentDetail!(channel, '81', '71')
    ).toMatchObject({ author: { id: account } });
    expect(
      await instagramLogin.privateTarget!(channel, '81', '71')
    ).toMatchObject({ author: { id: account } });
    expect(
      await instagramLogin.prepareModeration!(channel, {
        postId: '81',
        targetId: '71',
      })
    ).toMatchObject({
      post: { access: 'owner' },
      target: { author: { id: account }, ownership: 'channel' },
    });
    const prepared = await instagramLogin.prepareSend!(
      channel,
      { key: randomUUID(), postId: '81', text: 'Own announcement' },
      { read: true, manage: true, mode: 'on-demand', orders: [] }
    );
    expect(
      await prepared.verify!(new Date('2026-12-01T10:00:00+0000'), null)
    ).toMatchObject({ id: '71' });
    expect(requests.filter((u) => u.pathname.endsWith('/me'))).toHaveLength(0);

    meUserId = '99999999999999999';
    await expect(
      fetchStandaloneScopedId({ ...channel, appScopedId: null })
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([false, true])(
    'recognizes scoped owners and never auto-hides channel webhooks (legacy=%s)',
    async (legacy) => {
      const account = legacy ? '17841400000000009' : '17841400000000007';
      const scopedId = '99990007';
      const shop = await instagram(inbox, account);
      const requests = graph(() => ({ id: scopedId, user_id: account }));
      expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
      await inbox.db.socialCommentArchive.update({
        where: { integrationId: shop.id },
        data: { subscribed: true, keywordHiding: true, hideKeywords: ['sale'] },
      });
      if (legacy)
        await inbox.db.integration.update({
          where: { id: shop.id },
          data: { appScopedId: null },
        });
      requests.length = 0;
      const change = (id: string, from: string, owner: string) => ({
        field: 'comments',
        value: {
          id,
          from: { id: from },
          text: from === scopedId ? 'Store sale' : 'Visitor',
          timestamp: new Date().toISOString(),
          hidden: false,
          media: { id: '8' + id, owner: { id: owner } },
        },
      });
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: account,
            changes: [
              change('71', scopedId, scopedId),
              change('72', '555', '789'),
              change('73', scopedId, account),
            ],
          },
        ],
      };
      const service = inbox.app.get(SocialCommentService);
      await service.receive('instagram-standalone', payload);
      await service.receive('instagram-standalone', payload);
      expect(
        await inbox.db.socialComment.findMany({
          where: { integrationId: shop.id },
          orderBy: { platformCommentId: 'asc' },
          select: {
            authorId: true,
            ownership: true,
            post: { select: { access: true } },
          },
        })
      ).toEqual([
        { authorId: account, ownership: 'channel', post: { access: 'owner' } },
        {
          authorId: '555',
          ownership: 'visitor',
          post: { access: 'collaborator' },
        },
        { authorId: account, ownership: 'channel', post: { access: 'owner' } },
      ]);
      expect(requests.map((url) => url.pathname.split('/').pop())).toEqual(
        legacy ? ['me'] : []
      );
    }
  );

  it('rechecks the latest scoped ID when claiming a keyword hide', async () => {
    const account = '17841400000000012';
    const scopedId = '99990012';
    const shop = await instagram(inbox, account);
    graph(() => ({ user_id: account }));
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    await inbox.db.socialCommentArchive.update({
      where: { integrationId: shop.id },
      data: { subscribed: true, keywordHiding: true, hideKeywords: ['sale'] },
    });
    const requests = graph(async ({ pathname }) => {
      if (!pathname.endsWith('/me')) return { success: true };
      // A different process saves the alias during the moderation probe.
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: scopedId },
      });
      return { user_id: account };
    });
    await inbox.app.get(SocialCommentService).receive('instagram-standalone', {
      object: 'instagram',
      entry: [
        {
          id: account,
          changes: [
            {
              field: 'comments',
              value: {
                id: '74',
                from: { id: scopedId },
                text: 'Store sale',
                timestamp: new Date().toISOString(),
                hidden: false,
                media: { id: '874', owner: { id: account } },
              },
            },
          ],
        },
      ],
    });
    expect(requests.map((url) => url.pathname.split('/').pop())).toEqual([
      'me',
    ]);
    expect(
      await inbox.db.socialComment.findFirstOrThrow({
        where: { integrationId: shop.id, platformCommentId: '74' },
      })
    ).toMatchObject({ visibility: 'public' });
  });

  it('preserves saved access on a malformed profile and honors Retry-After on an on-demand backfill', async () => {
    const account = '17841400000000013';
    const shop = await instagram(inbox, account);
    graph(() => ({ user_id: account, id: '999913' }));
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { appScopedId: null },
    });
    graph(() => ({ user_id: '123_456' }));
    expect((await shop.http(shop.path + 'posts')).status).toBe(502);
    const requests = graph(() =>
      Response.json({}, { status: 503, headers: { 'Retry-After': '600' } })
    );
    for (let i = 0; i < 2; i++)
      expect((await shop.http(shop.path + 'posts')).status).toBe(502);
    expect(requests).toHaveLength(1);
    expect(
      await inbox.db.socialCommentArchive.findUniqueOrThrow({
        where: { integrationId: shop.id },
      })
    ).toMatchObject({ read: true });
  });

  it.each(['inbox', 'lookup'])(
    'revokes only a confirmed identity mismatch on legacy %s',
    async (entry) => {
      const account =
        entry === 'inbox' ? '17841400000000010' : '17841400000000011';
      const shop = await instagram(inbox, account);
      graph(() => ({ id: '999910', user_id: account }));
      expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
      });
      const archive = await inbox.db.socialCommentArchive.update({
        where: { integrationId: shop.id },
        data: { subscribed: entry === 'lookup' },
      });
      const requests = graph(() => ({ id: '999911', user_id: '111111' }));
      if (entry === 'lookup') {
        await inbox.db.socialCommentLookup.create({
          data: {
            generation: archive.generation,
            postId: '85',
            commentId: '75',
            occurredAt: new Date(),
          },
        });
        await inbox.app.get(SocialCommentService).complete(archive, '85', '75');
      } else {
        expect((await shop.http(shop.path + 'posts')).status).toBe(403);
      }
      expect(requests.map((url) => url.pathname.split('/').pop())).toEqual([
        'me',
      ]);
      expect(
        await inbox.db.socialCommentArchive.findUniqueOrThrow({
          where: { integrationId: shop.id },
          select: {
            read: true,
            subscribed: true,
            integration: { select: { appScopedId: true } },
          },
        })
      ).toEqual({
        read: false,
        subscribed: false,
        integration: { appScopedId: null },
      });
    }
  );

  it.each([429, 502, 503])(
    'bounds background identity retries after HTTP %i without using page or lookup attempts',
    async (status) => {
      const account = String(Date.now()) + status;
      const shop = await instagram(inbox, account);
      graph(() => ({ id: '9999' + status, user_id: account }));
      expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
      });
      const archive = await inbox.db.socialCommentArchive.update({
        where: { integrationId: shop.id },
        data: { subscribed: true },
      });
      const { generation } = archive;
      await inbox.db.socialCommentCheckpoint.create({
        data: { generation, resource: 'directory', priority: 20, attempts: 3 },
      });
      const worker = inbox.app.get(SocialCommentImportActivity);
      const service = inbox.app.get(SocialCommentService);
      const requests = graph(() =>
        Response.json(
          {},
          {
            status,
            headers: status === 503 ? { 'Retry-After': '600' } : undefined,
          }
        )
      );
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const start = Date.now();
        await worker.importSocialComments(archive);
        expect(requests).toHaveLength(1);
        expect(
          await inbox.db.socialCommentCheckpoint.findFirstOrThrow({
            where: { generation, resource: 'directory' },
          })
        ).toMatchObject({
          attempts: 3,
          failureReason: null,
          retryAt: new Date(start + (status === 503 ? 600000 : 60000)),
        });
        await inbox.db.socialCommentLookup.create({
          data: {
            generation,
            postId: '85',
            commentId: '75',
            occurredAt: new Date(),
            attempts: 3,
          },
        });
        const schedule =
          status === 503
            ? [
                [0, 1],
                [9, 1],
                [10, 2],
                [20, 3],
                [30, 4],
                [41, 4],
              ]
            : [
                [0, 1],
                [1, 2],
                [2, 2],
                [3, 3],
                [6, 3],
                [7, 4],
                [15, 4],
              ];
        for (const [minutes, calls] of schedule) {
          vi.setSystemTime(start + minutes * 60000);
          await service.complete(archive, '85', '75').catch((error) => {
            expect(error.message).toBe('Comment lookup unavailable');
          });
          expect(requests).toHaveLength(calls);
        }
        expect(requests.every((url) => url.pathname.endsWith('/me'))).toBe(
          true
        );
        expect(
          await inbox.db.socialCommentLookup.findFirstOrThrow({
            where: { generation },
          })
        ).toMatchObject({ attempts: 3, failureReason: null });
        expect(
          await inbox.db.socialCommentCheckpoint.findFirstOrThrow({
            where: { generation, resource: 'directory' },
          })
        ).toMatchObject({ attempts: 3, failureReason: null });
        expect(
          await inbox.db.socialCommentArchive.findUniqueOrThrow({
            where: { generation },
          })
        ).toMatchObject({ read: true, subscribed: true });
        const next = await inbox.db.socialCommentArchive.update({
          where: { generation },
          data: { routineDay: '2027-01-01' },
        });
        vi.setSystemTime(start + 86400000);
        const recovery = graph(({ pathname }) =>
          pathname.endsWith('/me')
            ? { id: '9999' + status, user_id: account }
            : {
                id: '75',
                text: 'Recovered',
                from: { id: '555' },
                timestamp: new Date().toISOString(),
              }
        );
        await service.complete(next, '85', '75');
        expect(recovery.map((url) => url.pathname.split('/').pop())).toEqual([
          'me',
          '75',
        ]);
        expect(
          await inbox.db.socialCommentLookup.count({ where: { generation } })
        ).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('retains a verified scoped identity when a later /me omits id or returns a composite id', async () => {
    const account = '17841400000000008';
    const scopedId = '99990008';
    const shop = await instagram(inbox, account);
    graph(() => ({ id: scopedId, user_id: account }));
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    graph(() => ({ id: '123_456', user_id: account }));
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    const requests = graph(({ pathname }) =>
      pathname.endsWith('/me')
        ? { user_id: account }
        : { data: [{ id: '81', owner: { id: scopedId } }] }
    );
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
    expect(await (await shop.http(shop.path + 'posts')).json()).toMatchObject({
      rows: [{ id: '81', access: 'owner' }],
    });
    expect(requests.filter((url) => url.pathname.endsWith('/me'))).toHaveLength(
      1
    );
  });

  it('backfills legacy appScopedId once outside charged worker/lookup requests during import and webhook lookup', async () => {
    const previousEnv = {
      INSTAGRAM_APP_ID: process.env.INSTAGRAM_APP_ID,
      INSTAGRAM_APP_SECRET: process.env.INSTAGRAM_APP_SECRET,
    };
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    try {
      const account = '17841400000000002';
      const scopedId = '99990002';
      const recent = new Date(Date.now() - 3600000).toISOString();
      const shop = await instagram(inbox, account);
      const worker = inbox.app.get(SocialCommentImportActivity);
      const requests = graph(({ pathname }) => {
        if (pathname.endsWith('/me')) return { id: scopedId, user_id: account };
        if (pathname.endsWith('/subscribed_apps'))
          return { data: [{ id: '808', subscribed_fields: ['comments'] }] };
        if (pathname.endsWith('/me/media'))
          return {
            data: [
              {
                id: '881',
                owner: { id: scopedId },
                caption: 'Owned post',
                timestamp: recent,
              },
              {
                id: '892',
                owner: { id: '789' },
                caption: 'Collab post',
                timestamp: recent,
              },
            ],
          };
        if (pathname.endsWith('/881/comments'))
          return {
            data: [
              {
                id: '871',
                text: 'Own root',
                from: { id: scopedId, username: 'shop' },
                timestamp: recent,
                replies: {
                  data: [
                    {
                      id: '872',
                      text: 'Visitor reply',
                      from: { id: '555', username: 'pat' },
                      timestamp: recent,
                    },
                  ],
                  paging: {
                    next: 'https://graph.instagram.com/?access_token=never',
                    cursors: { after: 'more' },
                  },
                },
              },
            ],
          };
        if (pathname.endsWith('/871/replies'))
          return {
            data: [
              {
                id: '873',
                text: 'Own reply',
                from: { id: scopedId, username: 'shop' },
                timestamp: recent,
              },
            ],
          };
        if (pathname.endsWith('/892/comments')) return { data: [] };
        if (pathname.endsWith('/881'))
          return {
            id: '881',
            owner: { id: scopedId },
            caption: 'Owned post',
            timestamp: recent,
          };
        if (pathname.endsWith('/874'))
          return {
            id: '874',
            text: 'Webhook own comment',
            from: { id: scopedId, username: 'shop' },
            timestamp: recent,
          };
      });

      const caps = await (await shop.http(shop.path + 'capabilities')).json();
      expect(caps).toMatchObject({ read: true, mode: 'archive' });
      const job = (await commentJobs(worker)).find(
        (item) => item.integrationId === shop.id
      );
      expect(job).toBeDefined();

      // Simulate a legacy subscribed account whose appScopedId has not been backfilled yet.
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
      });
      requests.length = 0;

      for (let i = 0; i < 10; i++) {
        if (!(await worker.importSocialComments(job!))) break;
      }
      expect(requests.filter((u) => u.pathname.endsWith('/me'))).toHaveLength(
        1
      );
      const checkpoints = await inbox.db.socialCommentCheckpoint.findMany({
        where: { generation: job!.generation },
        select: {
          resource: true,
          complete: true,
          attempts: true,
          failureReason: true,
          lastFailureAt: true,
        },
      });
      expect(checkpoints.length).toBeGreaterThan(0);
      expect(
        checkpoints.every(
          (row) =>
            row.complete &&
            row.attempts === 0 &&
            row.failureReason === null &&
            row.lastFailureAt === null
        )
      ).toBe(true);
      expect(
        requests.map((u) => u.pathname.replace(/^\/v[\d.]+\//, ''))
      ).toEqual([
        'me',
        'me/media',
        '881/comments',
        '892/comments',
        '871/replies',
      ]);
      expect(
        (
          await inbox.db.integration.findUniqueOrThrow({
            where: { id: shop.id },
            select: { appScopedId: true },
          })
        ).appScopedId
      ).toBe(scopedId);

      const posts = await (await shop.http(shop.path + 'posts')).json();
      expect(
        posts.rows.find((row: { id: string }) => row.id === '881')
      ).toMatchObject({ access: 'owner' });
      expect(
        posts.rows.find((row: { id: string }) => row.id === '892')
      ).toMatchObject({ access: 'collaborator' });

      const list = await (await shop.http(shop.path + 'discussions')).json();
      expect(list.rows).toMatchObject([
        {
          id: '871',
          root: { author: { id: account }, ownership: 'channel' },
          replies: [
            { id: '872', author: { id: '555' }, ownership: 'visitor' },
            { id: '873', author: { id: account }, ownership: 'channel' },
          ],
        },
      ]);

      // Reset again and seed an attempt-3 lookup to prove backfill never double-charges lookup attempts.
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
      });
      await inbox.db.socialCommentLookup.create({
        data: {
          generation: job!.generation,
          postId: '881',
          commentId: '874',
          occurredAt: new Date(),
          attempts: 3,
        },
      });
      requests.length = 0;
      await inbox.deliver(
        {
          object: 'instagram',
          entry: [
            {
              id: account,
              changes: [
                {
                  field: 'comments',
                  value: {
                    id: '874',
                    text: 'Webhook own comment',
                    media: { id: '881' },
                  },
                },
              ],
            },
          ],
        },
        'instagram-standalone',
        'local-instagram'
      );
      expect(requests.filter((u) => u.pathname.endsWith('/me'))).toHaveLength(
        1
      );
      expect(
        (
          await inbox.db.integration.findUniqueOrThrow({
            where: { id: shop.id },
            select: { appScopedId: true },
          })
        ).appScopedId
      ).toBe(scopedId);
      const savedComment = await inbox.db.socialComment.findUniqueOrThrow({
        where: {
          integrationId_platformCommentId: {
            integrationId: shop.id,
            platformCommentId: '874',
          },
        },
        select: { authorId: true, ownership: true },
      });
      expect(savedComment).toEqual({ authorId: account, ownership: 'channel' });
      expect(
        await inbox.db.socialCommentLookup.count({
          where: { generation: job!.generation },
        })
      ).toBe(0);

      // Verify concurrent in-flight deduplication coalesces parallel backfill calls into one /me request.
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
      });
      const archive = await inbox.db.socialCommentArchive.findUniqueOrThrow({
        where: { integrationId: shop.id },
      });
      const repo = inbox.app.get(SocialCommentRepository);
      const service = inbox.app.get(SocialCommentService);
      const [firstChannel, secondChannel] = await Promise.all([
        repo.authorizedChannel(archive),
        repo.authorizedChannel(archive),
      ]);
      let releaseMe!: () => void;
      const meGate = new Promise<void>((resolve) => {
        releaseMe = resolve;
      });
      let meStarted!: () => void;
      const meEntered = new Promise<void>((resolve) => {
        meStarted = resolve;
      });
      const dedupRequests = graph(async ({ pathname }) => {
        if (pathname.endsWith('/me')) {
          meStarted();
          await meGate;
          return { id: scopedId, user_id: account };
        }
      });
      const firstBackfill = service.resolveLegacyAppScopedId(
        firstChannel!,
        archive
      );
      await meEntered;
      const secondBackfill = service.resolveLegacyAppScopedId(
        secondChannel!,
        archive
      );
      releaseMe();
      expect(await Promise.all([firstBackfill, secondBackfill])).toEqual([
        'ready',
        'ready',
      ]);
      expect(firstChannel!.appScopedId).toBe(scopedId);
      expect(secondChannel!.appScopedId).toBe(scopedId);
      expect(
        dedupRequests.filter((u) => u.pathname.endsWith('/me'))
      ).toHaveLength(1);

      // A known ID skips legacy webhook backfill. Only the keyword probe can update it.
      await inbox.db.socialCommentArchive.update({
        where: { integrationId: shop.id },
        data: { keywordHiding: true, hideKeywords: ['spam'] },
      });
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: '99999901' },
      });
      const keywordRequests = graph(({ pathname, searchParams }) => {
        if (pathname.endsWith('/me')) return { id: scopedId, user_id: account };
        if (pathname.endsWith('/875'))
          return searchParams.has('fields')
            ? {
                id: '875',
                text: 'Buy spam now',
                from: { id: '555', username: 'pat' },
                hidden: false,
                timestamp: recent,
              }
            : { success: true };
      });
      await inbox.deliver(
        {
          object: 'instagram',
          entry: [
            {
              id: account,
              changes: [
                {
                  field: 'comments',
                  value: {
                    id: '875',
                    text: 'Buy spam now',
                    from: { id: '555', username: 'pat' },
                    hidden: false,
                    timestamp: recent,
                    media: { id: '881' },
                  },
                },
              ],
            },
          ],
        },
        'instagram-standalone',
        'local-instagram'
      );
      expect(
        keywordRequests.filter((u) => u.pathname.endsWith('/me'))
      ).toHaveLength(1);
      expect(keywordRequests.some((u) => u.pathname.endsWith('/875'))).toBe(
        true
      );
      expect(
        (
          await inbox.db.integration.findUniqueOrThrow({
            where: { id: shop.id },
            select: { appScopedId: true },
          })
        ).appScopedId
      ).toBe(scopedId);
      expect(
        (
          await inbox.db.socialComment.findUniqueOrThrow({
            where: {
              integrationId_platformCommentId: {
                integrationId: shop.id,
                platformCommentId: '875',
              },
            },
            select: { visibility: true },
          })
        ).visibility
      ).toBe('hidden');

      // Verify binding rotation mid-/me aborts backfill as stale without writing or mutating.
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
      });
      const boundChannel = (await repo.authorizedChannel(archive))!;
      graph(async ({ pathname }) => {
        if (pathname.endsWith('/me')) {
          await inbox.db.integration.update({
            where: { id: shop.id },
            data: { credentialRevision: 'rotated-rev' },
          });
          return { id: scopedId, user_id: account };
        }
      });
      expect(
        await service.resolveLegacyAppScopedId(boundChannel, archive)
      ).toBe('stale');
      expect(boundChannel.appScopedId).toBeNull();
      expect(
        (
          await inbox.db.integration.findUniqueOrThrow({
            where: { id: shop.id },
            select: { appScopedId: true },
          })
        ).appScopedId
      ).toBeNull();
    } finally {
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('persists NO_APP_SCOPED_ID when /me omits id and retains appScopedId even if a later legacy probe fails', async () => {
    const account = '17841400000000003';
    const shop = await instagram(inbox, account);
    const requests = graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: account };
      if (pathname.endsWith('/me/media'))
        return { data: [{ id: '901', owner: { id: account } }] };
    });
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({ read: true, mode: 'on-demand' });
    expect(
      (
        await inbox.db.integration.findUniqueOrThrow({
          where: { id: shop.id },
          select: { appScopedId: true },
        })
      ).appScopedId
    ).toBe(NO_APP_SCOPED_ID);

    requests.length = 0;
    expect(await (await shop.http(shop.path + 'posts')).json()).toMatchObject({
      rows: [{ id: '901', access: 'owner' }],
    });
    expect(requests.filter((u) => u.pathname.endsWith('/me'))).toHaveLength(0);

    // Legacy channel with null scopes where /me succeeds before /me/media fails with 500.
    const legacyAccount = '17841400000000004';
    const legacyScopedId = '99990004';
    const legacy = await instagram(inbox, legacyAccount);
    await inbox.db.integration.update({
      where: { id: legacy.id },
      data: { scopes: null },
    });
    graph(({ pathname }) => {
      if (pathname.endsWith('/me'))
        return { id: legacyScopedId, user_id: legacyAccount };
      if (pathname.endsWith('/me/media'))
        return Response.json({ error: { message: 'boom' } }, { status: 500 });
    });
    expect((await legacy.http(legacy.path + 'capabilities')).status).toBe(502);
    expect(
      (
        await inbox.db.integration.findUniqueOrThrow({
          where: { id: legacy.id },
          select: { appScopedId: true },
        })
      ).appScopedId
    ).toBe(legacyScopedId);
  });

  it('backfills legacy saved on-demand inboxSession once and persists appScopedId during PrivateReplyService', async () => {
    const previousDm = process.env.DIRECT_MESSAGES_ENABLED;
    const previousWebhooksOnly = process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY;
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    try {
      const account = '17841400000000005';
      const scopedId = '99990005';
      const recent = new Date(Date.now() - 3600000).toISOString();
      const shop = await instagram(inbox, account);
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: {
          scopes: JSON.stringify([
            'instagram_business_basic',
            'instagram_business_manage_comments',
            'instagram_business_manage_messages',
          ]),
        },
      });
      const requests = graph(({ pathname }) => {
        if (pathname.endsWith('/me')) return { id: scopedId, user_id: account };
        if (pathname.endsWith('/me/media'))
          return {
            data: [{ id: '951', owner: { id: scopedId }, caption: 'Owned' }],
          };
        if (pathname.endsWith('/951'))
          return {
            id: '951',
            owner: { id: scopedId },
            caption: 'Owned',
          };
        if (pathname.endsWith('/952'))
          return {
            id: '952',
            media: { id: '951' },
            from: { id: '555', username: 'visitor' },
            hidden: false,
            timestamp: recent,
          };
        if (pathname.endsWith('/me/messages')) return { message_id: 'm_952' };
      });

      // Establish a saved on-demand SocialCommentArchive, then clear appScopedId to simulate legacy state.
      expect(
        await (await shop.http(shop.path + 'capabilities')).json()
      ).toMatchObject({ read: true, mode: 'on-demand' });
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
      });
      requests.length = 0;

      expect(await (await shop.http(shop.path + 'posts')).json()).toMatchObject(
        { rows: [{ id: '951', access: 'owner' }] }
      );
      expect(requests.filter((u) => u.pathname.endsWith('/me'))).toHaveLength(
        1
      );
      expect(
        (
          await inbox.db.integration.findUniqueOrThrow({
            where: { id: shop.id },
            select: { appScopedId: true },
          })
        ).appScopedId
      ).toBe(scopedId);

      // Subsequent on-demand read reuses persisted appScopedId with zero /me calls.
      requests.length = 0;
      expect(await (await shop.http(shop.path + 'posts')).json()).toMatchObject(
        { rows: [{ id: '951', access: 'owner' }] }
      );
      expect(requests.filter((u) => u.pathname.endsWith('/me'))).toHaveLength(
        0
      );

      // Reset appScopedId and verify PrivateReplyService persists it via probeCapabilities('private').
      const row = await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
        select: { credentialRevision: true },
      });
      await inbox.db.directMessageCapability.upsert({
        where: { integrationId: shop.id },
        create: {
          integrationId: shop.id,
          organizationId: shop.organization.id,
          providerIdentifier: 'instagram-standalone',
          internalId: account,
          credentialRevision: row.credentialRevision,
          probeId: 'probe-1',
          grants: ['instagram_business_manage_messages'],
          status: 'ready',
        },
        update: {
          credentialRevision: row.credentialRevision,
          probeId: 'probe-1',
          sendDeniedProbeId: null,
          grants: ['instagram_business_manage_messages'],
          status: 'ready',
        },
      });
      const viewer = {
        organizationId: shop.organization.id,
        integrationId: shop.id,
        userId: shop.member.id,
        subject: { id: shop.member.id },
      };
      const repo = inbox.app.get(SocialCommentRepository);
      const liveChannel = await repo.channel(viewer);
      const token = commentCursor(liveChannel, 'private-reply').encode({
        id: '952',
        visitor: '555',
        publishedAt: recent,
      });
      const privateReplies = inbox.app.get(PrivateReplyService);
      const replyResult = await privateReplies.send(viewer, {
        target: token,
        postId: '951',
        key: randomUUID(),
        text: 'Hello privately',
      });
      expect(replyResult).not.toMatchObject({ status: 'restricted' });
      expect(
        (
          await inbox.db.integration.findUniqueOrThrow({
            where: { id: shop.id },
            select: { appScopedId: true },
          })
        ).appScopedId
      ).toBe(scopedId);

      // On-demand inboxSession aborts with 403 if credentials rotate mid-backfill.
      await inbox.db.integration.update({
        where: { id: shop.id },
        data: { appScopedId: null },
      });
      graph(async ({ pathname }) => {
        if (pathname.endsWith('/me')) {
          await inbox.db.integration.update({
            where: { id: shop.id },
            data: { credentialRevision: 'on-demand-rotated' },
          });
          return { id: scopedId, user_id: account };
        }
      });
      expect((await shop.http(shop.path + 'posts')).status).toBe(403);
      expect(
        (
          await inbox.db.integration.findUniqueOrThrow({
            where: { id: shop.id },
            select: { appScopedId: true },
          })
        ).appScopedId
      ).toBeNull();

      // On-demand inboxSession revokes saved read access when /me fails with ConflictException.
      const revoked = await instagram(inbox, '17841400000000006');
      graph(({ pathname }) => {
        if (pathname.endsWith('/me'))
          return { id: '99990006', user_id: '17841400000000006' };
      });
      expect(
        await (await revoked.http(revoked.path + 'capabilities')).json()
      ).toMatchObject({ read: true, mode: 'on-demand' });
      await inbox.db.integration.update({
        where: { id: revoked.id },
        data: { appScopedId: null },
      });
      graph(({ pathname }) => {
        if (pathname.endsWith('/me'))
          return Response.json(
            {
              error: {
                code: 10,
                message:
                  'Requires instagram_business_manage_comments permission',
              },
            },
            { status: 403 }
          );
      });
      expect((await revoked.http(revoked.path + 'posts')).status).toBe(409);
      expect(
        (
          await inbox.db.socialCommentArchive.findUniqueOrThrow({
            where: { integrationId: revoked.id },
            select: { read: true },
          })
        ).read
      ).toBe(false);
    } finally {
      if (previousDm === undefined) delete process.env.DIRECT_MESSAGES_ENABLED;
      else process.env.DIRECT_MESSAGES_ENABLED = previousDm;
      if (previousWebhooksOnly === undefined)
        delete process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY;
      else process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY = previousWebhooksOnly;
    }
  });
});
