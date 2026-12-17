import 'reflect-metadata';
import {
  setup,
  published,
  searchFixture,
  storePost,
} from './collaboration-fixture';
import { afterEach, expect, it, vi } from 'vitest';
import { META_GRAPH_API_VERSION } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';

afterEach(() => vi.unstubAllGlobals());

it('keeps the old account handle as a valid author and orders accepted posts by instant in one read', async () => {
  const { service, graph } = setup({ profile: 'iris' });
  graph.mockResolvedValueOnce(
    Response.json({
      data: [
        {
          id: '71',
          username: 'mira',
          media_type: 'IMAGE',
          timestamp: '2026-12-10T23:15:40+0800',
        },
        {
          id: '72',
          username: 'iris',
          caption: 'Evening walk',
          media_type: 'VIDEO',
          timestamp: '2026-12-10T21:09:52+0000',
          permalink: 'https://www.instagram.com/reel/abc/',
          thumbnail_url: 'https://media.test/iris.jpg',
        },
      ],
    })
  );
  await expect(service.accepted('workspace', 'channel')).resolves.toEqual({
    rows: [
      {
        postId: '72',
        counterpartyName: 'iris',
        caption: 'Evening walk',
        mediaType: 'VIDEO',
        publishedAt: '2026-12-10T21:09:52.000Z',
        permalink: 'https://www.instagram.com/reel/abc/',
        thumbnailUrl: 'https://media.test/iris.jpg',
      },
      {
        postId: '71',
        counterpartyName: 'mira',
        caption: '',
        mediaType: 'IMAGE',
        publishedAt: '2026-12-10T15:15:40.000Z',
        thumbnailUrl: null,
        permalink: null,
      },
    ],
    cursor: null,
    hasMore: false,
  });
  expect(graph).toHaveBeenCalledTimes(1);
  const url = new URL(String(graph.mock.calls[0][0]));
  expect(new Headers(graph.mock.calls[0][1].headers).get('authorization')).toBe(
    'Bearer user'
  );
  expect(url.pathname).toBe(
    `/${META_GRAPH_API_VERSION}/891/collaborative_media`
  );
  expect(url.searchParams.get('fields').split(',').sort()).toEqual(
    [
      'id',
      'username',
      'caption',
      'media_type',
      'timestamp',
      'permalink',
      'thumbnail_url',
      'media_url',
    ].sort()
  );
});

it.each([
  ['accepted', 'collaborative_media'],
  ['pending', 'collaboration_invites'],
] as const)(
  'continues an empty %s batch with the opaque cursor and stops without a next page',
  async (list, edge) => {
    const { service, graph } = setup();
    graph
      .mockResolvedValueOnce(
        Response.json({
          data: [],
          paging: {
            next: 'https://graph.facebook.com/?access_token=private',
            cursors: { after: 'a+/=' },
          },
        })
      )
      .mockResolvedValueOnce(
        Response.json({ data: [], paging: { cursors: { after: 'end' } } })
      );
    const first = await service[list]('workspace', 'channel');
    expect(first).toEqual({ rows: [], cursor: 'a+/=', hasMore: true });
    expect(await service[list]('workspace', 'channel', first.cursor)).toEqual({
      rows: [],
      cursor: null,
      hasMore: false,
    });
    const next = new URL(String(graph.mock.calls[1][0]));
    expect(next.pathname).toBe(`/${META_GRAPH_API_VERSION}/891/${edge}`);
    expect(next.searchParams.get('after')).toBe('a+/=');
    expect(next.searchParams.has('access_token')).toBe(false);
  }
);

it('lists invited media for this Instagram account in platform order, including invitations without media', async () => {
  const { service, graph } = setup();
  graph.mockResolvedValueOnce(
    Response.json({
      data: [
        {
          media_id: '31',
          media_owner_username: 'mira',
          caption: 'December',
          media_url: 'https://media.test/mira.jpg',
        },
        { media_id: '41', media_owner_username: 'juno' },
      ],
    })
  );
  await expect(service.pending('workspace', 'channel')).resolves.toEqual({
    rows: [
      {
        postId: '31',
        counterpartyName: 'mira',
        caption: 'December',
        mediaUrl: 'https://media.test/mira.jpg',
      },
      { postId: '41', counterpartyName: 'juno', caption: '', mediaUrl: null },
    ],
    cursor: null,
    hasMore: false,
  });
  expect(graph).toHaveBeenCalledTimes(1);
  const [url, init] = graph.mock.calls[0];
  expect(new URL(String(url)).pathname).toBe(
    `/${META_GRAPH_API_VERSION}/891/collaboration_invites`
  );
  expect(new Headers(init?.headers).get('authorization')).toBe('Bearer user');
});

it('blocks foreign, incomplete, disabled and unsupported channels before contacting Meta', async () => {
  for (const channel of [
    { providerIdentifier: 'instagram-standalone' },
    { providerIdentifier: 'facebook' },
    { browserBindingId: 'browser' },
    { disabled: true },
    { inBetweenSteps: true },
    { rootInternalId: '891' },
    { providerIdentifier: 'facebook', refreshNeeded: true },
    { token: '' },
  ]) {
    const { service, graph } = setup(channel);
    await expect(service.pending('workspace', 'channel')).rejects.toMatchObject(
      { status: 404 }
    );
    expect(graph).not.toHaveBeenCalled();
  }
  const { service, graph } = setup();
  await expect(service.pending('other', 'channel')).rejects.toMatchObject({
    status: 404,
  });
  expect(graph).not.toHaveBeenCalled();
});

it('posts either decision once for the selected Instagram account', async () => {
  for (const accept of [true, false]) {
    const { service, graph } = setup();
    graph.mockResolvedValueOnce(Response.json({ success: true }));
    await expect(
      service.respond('workspace', 'channel', {
        postId: '12345678901234567',
        accept,
      })
    ).resolves.toEqual({ success: true });
    expect(graph).toHaveBeenCalledTimes(1);
    const [url, init] = graph.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe(
      `/${META_GRAPH_API_VERSION}/891/collaboration_invites`
    );
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer user');
    expect(JSON.parse(String(init.body))).toEqual({
      media_id: '12345678901234567',
      accept,
    });
  }
});

it('rejects malformed decisions, extra fields and foreign channels before forwarding a response', async () => {
  const { service, graph } = setup();
  for (const invalid of [
    { postId: '', accept: true },
    { postId: 'invalid', accept: false },
    { postId: '3', accept: 'false' },
    { postId: '3', accept: false, access_token: 'override' },
  ]) {
    await expect(
      service.respond('workspace', 'channel', invalid as any)
    ).rejects.toMatchObject({ status: 400 });
  }
  await expect(
    service.respond('other', 'channel', { postId: '3', accept: true })
  ).rejects.toMatchObject({ status: 404 });
  expect(graph).not.toHaveBeenCalled();
});

it('reports exhausted quotas for both operations without replaying a decision or exposing Graph diagnostics', async () => {
  const { service, graph } = setup();
  const quota = { error: { code: 4, message: 'sensitive' } };
  graph
    .mockResolvedValueOnce(Response.json(quota, { status: 400 }))
    .mockResolvedValueOnce(Response.json({}, { status: 429 }))
    .mockResolvedValueOnce(Response.json(quota));
  for (const request of [
    () => service.pending('workspace', 'channel'),
    () =>
      service.respond('workspace', 'channel', { postId: '3', accept: true }),
    () =>
      service.respond('workspace', 'channel', { postId: '3', accept: false }),
  ]) {
    await expect(request()).rejects.toMatchObject({
      status: 429,
      message: expect.not.stringContaining('sensitive'),
    });
  }
  expect(graph).toHaveBeenCalledTimes(3);
});

it('marks revoked Instagram credentials for reconnection without replaying a decision or leaking the failure', async () => {
  const { service, graph, refreshNeeded, notify } = setup();
  graph.mockResolvedValueOnce(
    Response.json(
      {
        error: {
          code: 190,
          message: 'REVOKED_ACCESS_TOKEN private diagnostic',
        },
      },
      { status: 400 }
    )
  );
  await expect(
    service.respond('workspace', 'channel', { postId: '3', accept: true })
  ).rejects.toMatchObject({
    status: 409,
    message: 'Reconnect channel',
  });
  expect(graph).toHaveBeenCalledTimes(1);
  expect(refreshNeeded).toHaveBeenCalledWith(
    'workspace',
    'channel',
    expect.objectContaining({ id: 'channel', token: 'page___user' })
  );
  expect(notify).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(notify.mock.calls)).not.toMatch(
    /REVOKED_ACCESS_TOKEN|private diagnostic|page___user/
  );
});

it('requests reconnection for Instagram session messages and empty unauthorized responses', async () => {
  for (const response of [
    Response.json(
      { error: { message: 'Session key is malformed' } },
      { status: 400 }
    ),
    Response.json(
      {
        error: {
          message: 'Error validating access token: Session has expired',
        },
      },
      { status: 400 }
    ),
    new Response(null, { status: 401 }),
  ]) {
    const { service, graph, notify } = setup();
    graph.mockResolvedValueOnce(response);
    await expect(
      service.accepted('workspace', 'channel')
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(graph).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledOnce();
  }
});

it('requires positive confirmation before treating a decision as successful', async () => {
  const { service, graph } = setup();
  graph.mockResolvedValueOnce(Response.json({ success: false }));
  await expect(
    service.respond('workspace', 'channel', { postId: '3', accept: true })
  ).rejects.toMatchObject({ status: 502 });
  expect(graph).toHaveBeenCalledTimes(1);
});

it('lists only locally published root posts with usable Instagram invitations on this channel, without calling Meta', async () => {
  const { service, graph, query } = setup();
  query.mockImplementation(
    searchFixture([
      published,
      ...[
        { state: 'DRAFT' },
        { state: 'QUEUE' },
        { state: 'ERROR' },
        { integrationId: 'other' },
        { organizationId: 'other' },
        { parentPostId: 'root' },
        { deletedAt: new Date() },
        { publishedAt: null },
        { releaseId: null },
      ].map((overrides, i) => ({
        ...published,
        id: 'excluded-' + i,
        ...overrides,
      })),
      ...[
        null,
        '{bad',
        '{}',
        '{"collaborators":[]}',
        '{"collaborators":[{"label":" @ "}]}',
        '{"collaborators":[{}]}',
        '{"collaborators":[{"label":"mira"}],"post_type":"story"}',
      ].map((settings, i) => ({ ...published, id: 'invalid-' + i, settings })),
    ])
  );

  await expect(service.sent('workspace', 'channel')).resolves.toEqual({
    rows: [
      {
        postId: '748123456789012345',
        caption: 'Winter & friends',
        publishedAt: '2026-12-11T15:45:12.345Z',
        mediaType: 'IMAGE',
        thumbnailUrl: '/holiday.jpg',
        permalink: 'https://www.instagram.com/p/holiday/',
      },
    ],
    cursor: null,
    hasMore: false,
  });

  expect(graph).not.toHaveBeenCalled();
});

const video = { path: '/clip.MP4?version=4' };
const reel = JSON.stringify([{ ...video, thumbnail: '/poster.jpg' }]);

it('matches only the displayed sent caption across batches, ignoring case and outer spaces', async () => {
  const { service, graph, query } = setup();
  // Encoded text can pass the SQL prefilter. Only the rendered caption
  // should match, even when the matching post is in a later batch.
  query.mockImplementation(
    searchFixture([
      ...Array.from({ length: 150 }, (_, index) => ({
        ...published,
        id: String(999 - index),
        releaseId: String(999 - index),
        content: '&#65;',
        settings: JSON.stringify({
          title: '冬天 & Mira',
          collaborators: [{ label: 'mira' }],
        }),
      })),
      { ...published, id: '100', content: '<p>冬天 &amp; Mira</p>' },
      { ...published, id: '101', releaseId: '101', content: '冬天 or Mira' },
    ])
  );
  const result = await service.sent('workspace', 'channel', undefined, {
    keywords: ' 冬天 & mi ',
  });
  expect(result).toMatchObject({
    rows: [{ caption: '冬天 & Mira' }],
    hasMore: false,
    cursor: null,
  });
  expect(graph).not.toHaveBeenCalled();
});

it('recognizes Instagram Reels and carousels and handles missing or malformed previews without using a video as an image', async () => {
  const { service, query } = setup();
  query.mockResolvedValueOnce([
    { ...published, image: reel },
    { ...published, image: JSON.stringify([video]) },
    { ...published, image: JSON.stringify([video, { path: '/image.png' }]) },
    { ...published, image: '{bad json', releaseURL: '' },
    { ...published, releaseId: 'missing' },
    { ...published, releaseId: ' ' },
  ]);
  const { rows } = await service.sent('workspace', 'channel');
  expect(rows[0].videoUrl).toBe(video.path);
  expect(rows).toMatchObject([
    { mediaType: 'REEL', thumbnailUrl: '/poster.jpg' },
    { mediaType: 'REEL', thumbnailUrl: null, videoUrl: video.path },
    {
      mediaType: 'CAROUSEL_ALBUM',
      thumbnailUrl: null,
      videoUrl: video.path,
      additionalMediaUrls: ['/image.png'],
    },
    { mediaType: 'MEDIA', thumbnailUrl: null, permalink: null },
  ]);
});

const facebook = { providerIdentifier: 'facebook', token: 'page' };
function facebookPost(
  post_type?: string,
  image = reel,
  collaborators: unknown = [{ id: '82909614622910508', name: 'Orchid' }]
) {
  return {
    ...published,
    image,
    content: '',
    title: 'Local title',
    settings: JSON.stringify({ post_type, collaborators, title: 'Film title' }),
  };
}

it('lists only Facebook media that sent Page invitations at publish time, excluding stale or invalid settings', async () => {
  const { service, graph, query } = setup(facebook);
  const still = published.image;
  const mixed = JSON.stringify([{ path: '/photo.jpg' }, video]);
  query.mockResolvedValueOnce([
    facebookPost('reel'),
    facebookPost('video'),
    { ...facebookPost('story', mixed), releaseId: '123_777' },
    facebookPost('post'),
    facebookPost(),
    facebookPost('story', still),
    facebookPost('video', mixed),
    facebookPost('reel', mixed),
    facebookPost('reel', reel, [{ id: 123 }, { id: 'not-a-page' }]),
    facebookPost('story', 'invalid'),
  ]);
  const { rows } = await service.sent('workspace', 'channel');
  expect(rows).toMatchObject([
    { mediaType: 'REEL', caption: 'Film title' },
    { mediaType: 'VIDEO', thumbnailUrl: '/poster.jpg' },
    {
      mediaType: 'STORY',
      postId: '123_777',
      thumbnailUrl: null,
      videoUrl: video.path,
    },
  ]);
  expect(graph).not.toHaveBeenCalled();
});

it('previews the invited Facebook Story video and links only when the last published item was a video', async () => {
  const { service, graph, query } = setup(facebook);
  const photo = { path: '/photo.jpg' };
  const clip = { ...video, thumbnail: '/poster.jpg' };
  const url = 'https://www.facebook.com/stories/123_777';
  for (const [items, permalink] of [
    [[photo, clip], url],
    [[clip, photo], null],
  ] as const) {
    const post = {
      ...facebookPost('story', JSON.stringify(items)),
      releaseId: '123_777',
      releaseURL: url,
    };
    query.mockResolvedValueOnce([post]).mockResolvedValueOnce([post]);
    const { rows } = await service.sent('workspace', 'channel');
    expect(rows).toMatchObject([
      {
        mediaType: 'STORY',
        thumbnailUrl: '/poster.jpg',
        permalink,
      },
    ]);
    await expect(
      service.sentDetail('workspace', 'channel', post.releaseId)
    ).resolves.toEqual({
      queryable: false,
      collaborators: [
        {
          counterpartyName: 'Orchid',
          facebookPageId: '82909614622910508',
          status: null,
        },
      ],
    });
  }
  expect(graph).not.toHaveBeenCalled();
});

it('prevents access to sent posts on foreign, unsupported or disconnected channels before any post lookup', async () => {
  for (const channel of [
    { providerIdentifier: 'instagram-standalone' },
    { type: 'article' },
    { browserBindingId: 'browser' },
    { deletedAt: new Date() },
    { ...facebook, disabled: true },
    { ...facebook, disabled: true, refreshNeeded: true },
    { ...facebook, inBetweenSteps: true },
    { ...facebook, rootInternalId: '891' },
  ]) {
    const { service, graph, query } = setup(channel);
    await expect(service.sent('workspace', 'channel')).rejects.toMatchObject({
      status: 404,
    });
    expect(query).not.toHaveBeenCalled();
    expect(graph).not.toHaveBeenCalled();
  }
  const { service, graph, query } = setup();
  await expect(service.sent('other', 'channel')).rejects.toMatchObject({
    status: 404,
  });
  expect(query).not.toHaveBeenCalled();
  expect(graph).not.toHaveBeenCalled();
});

it('paginates matching captions across inclusive date bounds', async () => {
  const { service, graph, query } = setup(facebook);
  const startDate = '2026-12-10T16:00:00.000Z';
  const filters = {
    keywords: 'i',
    startDate,
    endDate: '2026-12-11T15:59:59.999Z',
  };
  const rows = [
    Date.parse(filters.endDate) + 1,
    ...Array(21).fill(Date.parse(filters.endDate)),
    Date.parse(startDate),
    Date.parse(startDate) - 1,
  ].map((time, index) => ({
    ...facebookPost('reel'),
    id: String(999 - index),
    releaseId: String(100 + index),
    publishedAt: new Date(time),
    content: index === 1 ? 'Other' : '',
  }));
  query.mockImplementation(searchFixture(rows));
  const first = await service.sent('workspace', 'channel', undefined, filters);
  expect(first.hasMore).toBe(true);
  const last = await service.sent(
    'workspace',
    'channel',
    first.cursor,
    filters
  );
  expect(last).toMatchObject({ hasMore: false, cursor: null });
  const matches = [...first.rows, ...last.rows];
  expect(matches.map((row) => row.postId)).toEqual(
    Array.from({ length: 21 }, (_, i) => String(102 + i))
  );
  expect(matches.at(-1)).toMatchObject({
    caption: 'Film title',
    publishedAt: startDate,
  });
  expect(graph).not.toHaveBeenCalled();
});

it('allows either publish date bound on its own, including the boundary instant', async () => {
  const { service, graph, query } = setup();
  const boundary = '2026-12-10T16:00:00Z';
  const rows = [1, 0, -1].map((delta) => ({
    ...published,
    id: String(10 + delta),
    releaseId: String(10 + delta),
    publishedAt: new Date(Date.parse(boundary) + delta),
  }));
  query.mockImplementation(searchFixture(rows));
  for (const [key, ids] of [
    ['startDate', ['11', '10']],
    ['endDate', ['10', '9']],
  ] as const) {
    const result = await service.sent('workspace', 'channel', undefined, {
      [key]: boundary,
    });
    expect(result.rows.map((row) => row.postId)).toEqual(ids);
    // Every caption matches. Searching must preserve the same date bounds.
    await expect(
      service.sent('workspace', 'channel', undefined, {
        [key]: boundary,
        keywords: 'winter',
      })
    ).resolves.toEqual(result);
  }
  expect(graph).not.toHaveBeenCalled();
});

it('rejects malformed or reversed filters before looking up sent posts', async () => {
  const { service, query, graph } = setup();
  query.mockResolvedValue([]);
  for (const filters of [
    { keywords: ['repeated'] },
    { startDate: '2026-02-30T00:00:00.000Z' },
    { endDate: 'invalid' },
    { endDate: ['2026-12-01T00:00:00.000Z'] },
    {
      startDate: '2026-12-02T00:00:00.000Z',
      endDate: '2026-12-01T23:59:59.999Z',
    },
  ]) {
    await expect(
      service.sent('workspace', 'channel', undefined, filters as any)
    ).rejects.toMatchObject({ status: 400 });
  }
  expect(query).not.toHaveBeenCalled();
  expect(graph).not.toHaveBeenCalled();
});

it('pages through sparse invitations newest first without losing tied publish times or repeating a row', async () => {
  const { service, graph, query } = setup();
  const rows = Array.from({ length: 202 }, (_, i) => ({
    ...published,
    id: String(999 - i),
    releaseId: String(1000 + i),
    settings: i >= 20 && i < 200 ? '{"collaborators":[]}' : published.settings,
  }));
  rows[201].publishedAt = new Date('2026-12-11T15:45:12.344Z');
  rows[201].id = '9999';
  query.mockImplementation(searchFixture(rows));
  const first = await service.sent('workspace', 'channel');
  expect(first.hasMore).toBe(true);
  const last = await service.sent('workspace', 'channel', first.cursor);
  expect(last).toMatchObject({ hasMore: false, cursor: null });
  expect([...first.rows, ...last.rows].map((row) => row.postId)).toEqual([
    ...Array.from({ length: 20 }, (_, i) => String(1000 + i)),
    '1200',
    '1201',
  ]);
  expect(graph).not.toHaveBeenCalled();
});

it('rejects malformed sent cursors before looking up posts', async () => {
  const { service, query } = setup();
  for (const invalid of [
    'garbage',
    Buffer.from('invalid/123').toString('base64url'),
    ['repeated'],
  ]) {
    await expect(
      service.sent('workspace', 'channel', invalid as string)
    ).rejects.toMatchObject({ status: 400 });
  }
  expect(query).not.toHaveBeenCalled();
});

it.each(['instagram', 'facebook'])(
  'keeps a revoked %s channel in reconnect state on later requests without another Graph read or notification',
  async (providerIdentifier) => {
    const { service, graph, query, refreshNeeded, notify } = setup({
      providerIdentifier,
    });
    query.mockResolvedValueOnce([
      providerIdentifier === 'facebook' ? facebookPost('reel') : published,
    ]);
    graph.mockResolvedValueOnce(
      Response.json({ error: { code: 190 } }, { status: 400 })
    );
    const detail = (org = 'workspace') =>
      service.sentDetail(org, 'channel', published.releaseId);
    const reconnect = { status: 409, message: 'Reconnect channel' };
    await expect(detail()).rejects.toMatchObject(reconnect);
    await expect(detail()).rejects.toMatchObject(reconnect);
    await expect(service.sent('workspace', 'channel')).rejects.toMatchObject(
      reconnect
    );
    if (providerIdentifier === 'instagram')
      await expect(
        service.pending('workspace', 'channel')
      ).rejects.toMatchObject(reconnect);
    await expect(detail('other')).rejects.toMatchObject({ status: 404 });
    expect(query).toHaveBeenCalledOnce();
    expect(graph).toHaveBeenCalledOnce();
    expect(refreshNeeded).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledOnce();
  }
);

it('reads Instagram invitation responses once for the selected published media and returns only reported collaborators', async () => {
  const { service, query, graph } = setup();
  query.mockImplementation(
    searchFixture([
      { ...published, id: 'another', releaseId: '999' },
      { ...published, id: 'foreign', integrationId: 'other', releaseId: '888' },
      published,
    ])
  );
  for (const id of ['888', '111']) {
    await expect(
      service.sentDetail('workspace', 'channel', id)
    ).rejects.toMatchObject({ status: 404 });
  }
  graph.mockResolvedValueOnce(
    Response.json({
      data: [
        { id: '9', username: 'mira', invite_status: 'Accepted' },
        { id: '7', username: 'juno', invite_status: 'Pending' },
      ],
    })
  );
  await expect(
    service.sentDetail('workspace', 'channel', published.releaseId)
  ).resolves.toEqual({
    queryable: true,
    collaborators: [
      { counterpartyName: 'mira', status: 'Accepted' },
      { counterpartyName: 'juno', status: 'Pending' },
    ],
  });

  expectCollaboratorRead(graph, 'user', 'username');
});

function expectCollaboratorRead(
  graph: ReturnType<typeof setup>['graph'],
  token: string,
  nameField: 'username' | 'name'
) {
  expect(graph).toHaveBeenCalledOnce();
  const request = new Request(...graph.mock.calls[0]);
  const url = new URL(request.url);
  expect(request.method).toBe('GET');
  expect(request.headers.get('authorization')).toBe('Bearer ' + token);
  expect(url.pathname).toBe(
    '/' + META_GRAPH_API_VERSION + '/' + published.releaseId + '/collaborators'
  );
  expect(url.searchParams.get('fields')?.split(',')).toEqual(
    expect.arrayContaining(['id', nameField, 'invite_status'])
  );
}

it('refuses untrusted, missing or no-longer-eligible detail IDs without using them in Meta calls', async () => {
  const { service, graph, query } = setup();
  await expect(
    service.sentDetail('workspace', 'channel', '123/other')
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    service.sentDetail('other', 'channel', '123')
  ).rejects.toMatchObject({ status: 404 });
  query
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ ...published, settings: '{}' }]);
  await expect(
    service.sentDetail('workspace', 'channel', '123')
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    service.sentDetail('workspace', 'channel', published.releaseId)
  ).rejects.toMatchObject({ status: 404 });
  expect(graph).not.toHaveBeenCalled();
});

it('reads all three Facebook Reel statuses once, using a live Page name, a saved name or no name', async () => {
  const { service, query, graph } = setup(facebook);
  query.mockResolvedValueOnce([
    facebookPost('reel', reel, [
      { id: '1', name: 'Old name' },
      { id: '2' },
      { id: '3', name: 'Orchid' },
    ]),
  ]);
  graph.mockResolvedValueOnce(
    Response.json({
      data: [
        { id: '1', name: 'Zinnia', invite_status: 'Declined' },
        { id: '2', invite_status: 'Accepted' },
        { id: '3', name: '  ', invite_status: 'Pending' },
      ],
    })
  );
  await expect(
    service.sentDetail('workspace', 'channel', published.releaseId)
  ).resolves.toEqual({
    queryable: true,
    collaborators: [
      { counterpartyName: 'Zinnia', facebookPageId: '1', status: 'Declined' },
      { counterpartyName: '', facebookPageId: '2', status: 'Accepted' },
      { counterpartyName: 'Orchid', facebookPageId: '3', status: 'Pending' },
    ],
  });
  expectCollaboratorRead(graph, 'page', 'name');
});

it('does not attach a status to the wrong saved Page if an extra target ID conflicts with the edge ID', async () => {
  const { service, graph, query } = setup(facebook);
  query.mockResolvedValueOnce([
    facebookPost('reel', reel, [
      { id: '10', name: 'Orchid' },
      { id: '20', name: 'Iris' },
    ]),
  ]);
  graph.mockResolvedValueOnce(
    Response.json({
      data: [{ id: '10', target_id: '20', invite_status: 'Pending' }],
    })
  );
  const detail = await service.sentDetail(
    'workspace',
    'channel',
    published.releaseId
  );
  expect(detail.collaborators).toEqual([
    { counterpartyName: 'Iris', facebookPageId: '20', status: 'Pending' },
  ]);
});

it('keeps Facebook names without producing a Page link from an invalid or rounded ID', async () => {
  const { service, graph, query } = setup(facebook);
  query.mockResolvedValueOnce([facebookPost('reel')]);
  graph.mockResolvedValueOnce(
    Response.json({
      data: [
        { name: 'A', id: '123/other', invite_status: 'Accepted' },
        {
          name: 'B',
          id: Number.MAX_SAFE_INTEGER + 1,
          invite_status: 'Pending',
        },
      ],
    })
  );
  const detail = await service.sentDetail(
    'workspace',
    'channel',
    published.releaseId
  );
  expect(detail.collaborators).toEqual([
    { counterpartyName: 'A', status: 'Accepted' },
    { counterpartyName: 'B', status: 'Pending' },
  ]);
});

it('keeps distinct manually entered Facebook Pages without using IDs as their names', async () => {
  const { service, graph, query } = setup(facebook);
  query.mockResolvedValueOnce([
    facebookPost('video', reel, [
      { id: '10' },
      { id: '20', name: '  ' },
      { id: '10' },
      { id: '30', name: 'Orchid' },
    ]),
  ]);
  await expect(
    service.sentDetail('workspace', 'channel', published.releaseId)
  ).resolves.toEqual({
    queryable: false,
    collaborators: [
      { counterpartyName: '', facebookPageId: '10', status: null },
      { counterpartyName: '', facebookPageId: '20', status: null },
      { counterpartyName: 'Orchid', facebookPageId: '30', status: null },
    ],
  });
  expect(graph).not.toHaveBeenCalled();
});

it('keeps an empty collaborator edge distinct from a failed read or a status Instagram cannot report', async () => {
  const { service, graph, query } = setup();
  query.mockResolvedValue([published]);
  graph
    .mockResolvedValueOnce(Response.json({ data: [] }))
    .mockResolvedValueOnce(
      Response.json({
        data: [
          { username: 'missing', invite_status: 'Declined' },
          { username: 'mira', invite_status: 'unknown' },
        ],
      })
    )
    .mockResolvedValueOnce(Response.json({ message: 'private diagnostics' }))
    .mockResolvedValueOnce(Response.json({}, { status: 429 }));
  const details = () =>
    service.sentDetail('workspace', 'channel', published.releaseId);
  await expect(details()).resolves.toEqual({
    queryable: true,
    collaborators: [],
  });
  await expect(details()).resolves.toEqual({
    queryable: true,
    collaborators: [{ counterpartyName: 'mira', status: null }],
  });
  await expect(details()).rejects.toMatchObject({ status: 502 });
  await expect(details()).rejects.toMatchObject({ status: 429 });
  expect(graph).toHaveBeenCalledTimes(4);
});

it('notifies once when concurrent Facebook reads report the same revoked credential', async () => {
  const { service, graph, query, notify } = setup(facebook);
  query.mockResolvedValue([facebookPost('reel')]);
  const error = {
    code: 190,
    message: 'REVOKED_ACCESS_TOKEN private diagnostic',
  };
  graph
    .mockResolvedValueOnce(Response.json({ error }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ error }));
  await Promise.all(
    [1, 2].map(() =>
      expect(
        service.sentDetail('workspace', 'channel', published.releaseId)
      ).rejects.toMatchObject({
        status: 409,
        message: 'Reconnect channel',
      })
    )
  );
  expect(graph).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledOnce();
  expect(JSON.stringify(notify.mock.calls)).not.toContain('private diagnostic');
});

it('does not mistake a failed Facebook read for an empty list or reveal provider diagnostics', async () => {
  const { service, graph, query } = setup(facebook);
  query.mockResolvedValue([facebookPost('reel')]);
  const error = { code: 100, message: 'private diagnostic' };
  graph
    .mockResolvedValueOnce(Response.json({ error, data: [] }))
    .mockResolvedValueOnce(Response.json({ error }, { status: 500 }));
  for (let i = 0; i < 2; i++) {
    await expect(
      service.sentDetail('workspace', 'channel', published.releaseId)
    ).rejects.toMatchObject({
      status: 502,
      message: expect.not.stringContaining('private diagnostic'),
    });
  }
  expect(graph).toHaveBeenCalledTimes(2);
});

it('uses the stored Instagram token when a legacy channel has no token pair', async () => {
  const { service, graph } = setup({ token: 'legacy' });
  graph.mockResolvedValueOnce(Response.json({ data: [] }));
  await service.pending('workspace', 'channel');
  expect(new Headers(graph.mock.calls[0][1].headers).get('authorization')).toBe(
    'Bearer legacy'
  );
});

it('previews accepted stills and image carousel covers without using video URLs as images', async () => {
  const { service, graph } = setup();
  const image = 'https://media.test/cover.jpg';
  const video = 'https://media.test/clip.mp4?sig=1';
  graph.mockResolvedValueOnce(
    Response.json({
      data: [
        ['IMAGE', image],
        ['CAROUSEL_ALBUM', image],
        ['CAROUSEL_ALBUM', video],
        ['VIDEO', video],
        ['VIDEO', video, image],
      ].map(([media_type, media_url, thumbnail_url], i) => ({
        id: String(i),
        username: 'iris',
        timestamp: '2026-12-02T04:13:41Z',
        media_type,
        media_url,
        thumbnail_url,
      })),
    })
  );
  const { rows } = await service.accepted('workspace', 'channel');
  expect(rows.map((row) => row.videoUrl)).toEqual([
    undefined,
    undefined,
    video,
    video,
    video,
  ]);
  expect(rows.map((row) => row.thumbnailUrl)).toEqual([
    image,
    image,
    null,
    null,
    image,
  ]);
});

it('treats an inaccessible post as a local detail failure without affecting another operation on the channel', async () => {
  const { service, graph, query, refreshNeeded, notify } = setup();
  query.mockResolvedValue([published]);
  graph
    .mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: 100,
            error_subcode: 33,
            message: 'Unsupported get request. Object does not exist.',
          },
        },
        { status: 400 }
      )
    )
    .mockResolvedValueOnce(Response.json({ data: [] }));
  await expect(
    service.sentDetail('workspace', 'channel', published.releaseId)
  ).rejects.toMatchObject({ status: 404 });
  expect(refreshNeeded).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  await expect(service.pending('workspace', 'channel')).resolves.toMatchObject({
    rows: [],
  });
});

it('handles an empty unauthorized Facebook response and leaves proxy or object errors scoped to the request', async () => {
  const { service, graph, query, refreshNeeded, notify } = setup(facebook);
  query.mockResolvedValue([facebookPost('reel')]);
  graph
    .mockResolvedValueOnce(
      new Response('<html>proxy authentication</html>', { status: 401 })
    )
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: 100, error_subcode: 33 } },
        { status: 400 }
      )
    )
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  for (const status of [502, 404, 409]) {
    await expect(
      service.sentDetail('workspace', 'channel', published.releaseId)
    ).rejects.toMatchObject({ status });
  }
  expect(refreshNeeded).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledOnce();
  expect(graph).toHaveBeenCalledTimes(3);
});

// Exercise the editor save and the collaboration reads against the same
// in-memory publication, including the editor's local-only update path.
function editedPublication(
  original: typeof published,
  channel: { providerIdentifier: string }
) {
  const { db, service, posts, graph } = setup(channel);
  const current = {
    ...original,
    publishDate: original.publishedAt,
    state: 'PUBLISHED',
    organizationId: 'workspace',
    integrationId: 'channel',
    integration: channel,
    parentPostId: null as string | null,
    deletedAt: null as Date | null,
  };
  storePost(db, current);
  async function save(next: typeof published, type = 'update', id = 'channel') {
    const [[saved]] = await posts.createOrUpdatePosts(
      'workspace',
      {
        type,
        tags: [],
        date: current.publishDate.toISOString(),
        posts: [
          {
            integration: { id },
            settings: {
              __type: channel.providerIdentifier,
              ...JSON.parse(next.settings),
            },
            value: [
              {
                id: current.id,
                content: next.content,
                image: JSON.parse(next.image),
              },
            ],
          },
        ],
      } as any,
      'WEB',
      false
    );
    return saved;
  }
  return { service, posts, save, graph };
}

it('keeps the invited Facebook Page and published video type across repeated local media and settings edits', async () => {
  const old = facebookPost('video');
  const { service, save, graph } = editedPublication(old, facebook);
  const revised = {
    ...facebookPost('reel', reel, [{ id: '9', name: 'Another' }]),
    content: 'Updated caption',
  };
  await save(revised);
  const saved = await save({
    ...revised,
    image: published.image,
    settings: JSON.stringify({ collaborators: [], post_type: 'post' }),
  });
  expect(saved.image).toEqual(published.image);
  expect(JSON.parse(saved.settings)).toMatchObject({
    post_type: 'post',
    collaborators: [],
  });
  expect((await service.sent('workspace', 'channel')).rows).toMatchObject([
    {
      caption: 'Updated caption',
      mediaType: 'VIDEO',
      thumbnailUrl: '/poster.jpg',
    },
  ]);
  expect(
    await service.sentDetail('workspace', 'channel', old.releaseId)
  ).toEqual({
    queryable: false,
    collaborators: [
      {
        counterpartyName: 'Orchid',
        facebookPageId: '82909614622910508',
        status: null,
      },
    ],
  });
  expect(graph).not.toHaveBeenCalled();
});

it('cannot add invitations to a released Instagram post locally, then publishes the new selection on a real reschedule', async () => {
  const old = { ...published, settings: '{}' };
  const { service, save, posts, graph } = editedPublication(old, {
    providerIdentifier: 'instagram',
  });
  const forged = {
    ...published,
    settings: JSON.stringify({
      ...JSON.parse(published.settings),
      __sentInvitation: {
        releaseId: old.releaseId,
        collaborators: [{ label: 'fake' }],
      },
    }),
  };
  const saved = await save(forged);
  expect((await service.sent('workspace', 'channel')).rows).toEqual([]);
  await expect(
    service.sentDetail('workspace', 'channel', old.releaseId)
  ).rejects.toMatchObject({ status: 404 });
  await expect(save(forged, 'update', 'other-channel')).rejects.toMatchObject({
    status: 400,
  });
  const scheduled = await save(
    { ...published, settings: saved.settings },
    'schedule'
  );
  expect(scheduled.releaseId).toBeNull();
  expect(JSON.parse(scheduled.settings)).toEqual({
    ...JSON.parse(published.settings),
    __type: 'instagram',
  });
  expect((await service.sent('workspace', 'channel')).rows).toEqual([]);
  await posts.updatePost(
    published.id,
    '54321',
    'https://www.instagram.com/p/new/'
  );
  expect((await service.sent('workspace', 'channel')).rows).toMatchObject([
    { postId: '54321' },
  ]);
  expect(graph).not.toHaveBeenCalled();
});

it('searches rendered text and fallback titles with literal wildcard characters', async () => {
  const { service, graph, query } = setup();
  query.mockImplementation(
    searchFixture([
      {
        ...published,
        id: '39899',
        releaseId: '101',
        content: '<p>Sp<em>ri</em>ng %_</p>',
      },
      {
        ...published,
        id: '39898',
        releaseId: '102',
        content: '<p>Spr&#105;ng %_</p>',
      },
      {
        ...published,
        id: '39897',
        releaseId: '103',
        content: '<p>Caf&eacute;</p>',
      },
      {
        ...published,
        id: '39896',
        releaseId: '104',
        content: '',
        title: 'Spring %_',
      },
      {
        ...published,
        id: '39895',
        releaseId: '105',
        content: '',
        settings: JSON.stringify({
          title: 'Spring %_',
          collaborators: [{ label: 'mira' }],
        }),
      },
      { ...published, id: '39894', releaseId: '106', content: 'Spring xx' },
      {
        ...published,
        id: '39893',
        releaseId: '107',
        content: 'Spring %_',
        settings: '{"collaborators":[]}',
      },
    ])
  );
  const result = await service.sent('workspace', 'channel', undefined, {
    keywords: 'spring %_',
  });
  expect(result.rows.map((row) => row.postId).sort()).toEqual([
    '101',
    '102',
    '104',
    '105',
  ]);
  expect(
    (
      await service.sent('workspace', 'channel', undefined, {
        keywords: 'never-a-match',
      })
    ).rows
  ).toEqual([]);
  expect(
    (
      await service.sent('workspace', 'channel', undefined, {
        keywords: 'café',
      })
    ).rows
  ).toMatchObject([{ postId: '103', caption: 'Café' }]);
  expect(graph).not.toHaveBeenCalled();
});

it('hides Instagram profile fallback URLs while retaining actual post links without contacting Meta', async () => {
  const { service, graph, query } = setup({ profile: 'example_account' });
  const profile = 'https://www.instagram.com/example_account';
  query.mockResolvedValueOnce(
    [
      profile,
      profile + '/?utm=x',
      'https://instagram.com/old_username/',
      published.releaseURL,
    ].map((releaseURL) => ({ ...published, releaseURL }))
  );
  const { rows } = await service.sent('workspace', 'channel');
  expect(rows.map((r) => r.permalink)).toEqual([
    null,
    null,
    null,
    published.releaseURL,
  ]);
  expect(graph).not.toHaveBeenCalled();
});

it('matches Unicode captions even if the database folds case differently', async () => {
  const { service, query } = setup();
  query.mockImplementation(
    searchFixture([{ ...published, content: 'ΗΛΙΟΣ 2026' }])
  );
  expect(
    (
      await service.sent('workspace', 'channel', undefined, {
        keywords: 'ηλιος 2026',
      })
    ).rows
  ).toMatchObject([{ caption: 'ΗΛΙΟΣ 2026' }]);
});

it.each([
  ['zh-CN', '请重新连接 Instagram 渠道'],
  ['fr', 'Reconnectez votre canal Instagram'],
  ['../../path', 'Reconnect your Instagram channel'],
])(
  'sends a localized reconnect notification in %s only for the failed credential',
  async (language, subject) => {
    const { service, graph, notify } = setup();
    graph.mockResolvedValueOnce(
      Response.json(
        { error: { code: 190, message: 'private diagnostics' } },
        { status: 400 }
      )
    );
    await expect(
      service.pending('workspace', 'channel', undefined, language)
    ).rejects.toMatchObject({ status: 409 });
    expect(notify).toHaveBeenCalledWith(
      'workspace',
      subject,
      expect.stringContaining(subject + ' '),
      true,
      false,
      'info',
      expect.stringMatching(/\/launches#reconnect-instagram$/)
    );
    expect(JSON.stringify(notify.mock.calls)).not.toContain(
      'private diagnostics'
    );
  }
);

it('still prompts to reconnect without resending a decision when the notification fails', async () => {
  const { service, graph, notify, refreshNeeded } = setup();
  notify.mockRejectedValueOnce(new Error('queue unavailable'));
  graph.mockResolvedValueOnce(
    Response.json({ error: { code: 190 } }, { status: 400 })
  );
  await expect(
    service.respond(
      'workspace',
      'channel',
      { postId: '3', accept: false },
      'zh'
    )
  ).rejects.toMatchObject({ status: 409 });
  expect(refreshNeeded).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledOnce();
  expect(graph).toHaveBeenCalledOnce();
});

it('reads a single Facebook Reel response only if it identifies a reported invitation status', async () => {
  const { service, graph, query } = setup(facebook);
  query.mockResolvedValue([facebookPost('reel')]);
  const detail = () =>
    service.sentDetail('workspace', 'channel', published.releaseId);
  const page = { id: '82909614622910508', name: 'Orchid' };
  graph
    .mockResolvedValueOnce(
      Response.json({
        ...page,
        invite_status: 'Accepted',
        invitation_link: 'https://example.org/',
      })
    )
    .mockResolvedValueOnce(Response.json({ data: [] }))
    .mockResolvedValueOnce(Response.json(page))
    .mockResolvedValueOnce(
      Response.json({ ...page, invite_status: 'Unknown' })
    );
  await expect(detail()).resolves.toEqual({
    queryable: true,
    collaborators: [
      {
        counterpartyName: 'Orchid',
        facebookPageId: '82909614622910508',
        status: 'Accepted',
      },
    ],
  });
  await expect(detail()).resolves.toEqual({
    queryable: true,
    collaborators: [],
  });
  await expect(detail()).rejects.toMatchObject({ status: 502 });
  await expect(detail()).rejects.toMatchObject({ status: 502 });
});

it.each(['ος', 'οσ', 'ik'])(
  'finds captions containing %s across Unicode case-fold boundaries',
  async (keywords) => {
    const { service, query } = setup();
    query.mockImplementation(
      searchFixture([{ ...published, content: 'ΟΣΑ IK' }])
    );
    const result = await service.sent('workspace', 'channel', undefined, {
      keywords,
    });
    expect(result.rows).toMatchObject([{ postId: published.releaseId }]);
  }
);
