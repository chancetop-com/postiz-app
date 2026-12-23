import 'reflect-metadata';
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
    for (const user_id of [undefined, '', 'another-account']) {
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
});
