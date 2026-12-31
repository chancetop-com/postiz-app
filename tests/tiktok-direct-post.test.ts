import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { TikTokDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/tiktok.dto';
import { directPostIssue } from '@gitroom/helpers/utils/tiktok.direct';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { TiktokProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.provider';
import { queryTikTokCreator } from '@gitroom/nestjs-libraries/integrations/social/tiktok.creator';
import { tikTokVideoSeconds } from '@gitroom/nestjs-libraries/integrations/social/tiktok.duration';
import { creator, tikTokRead } from './fixtures/tiktok-creator';

const photo = 'https://cdn.test/item.jpg';
const video = 'https://cdn.test/clip.mp4';
const channel = {
  id: 'tt',
  internalId: 'actor',
  providerIdentifier: 'tiktok',
  name: 'Studio',
  token: 'test',
};
const options = {
  audience_for: 'actor',
  content_posting_method: 'DIRECT_POST' as const,
  privacy_level: 'SELF_ONLY' as const,
  comment: false,
  duet: false,
  stitch: false,
  autoAddMusic: 'no',
  brand_organic_toggle: false,
  brand_content_toggle: false,
};
const provider = new TiktokProvider();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('creator information', () => {
  it.each([
    [200, 'spam_risk_too_many_posts', 'limited'],
    [200, 'spam_risk_user_banned_from_posting', 'limited'],
    [429, 'rate_limit_exceeded', 'limited'],
    [401, 'access_token_invalid', 'reconnect'],
    [200, 'scope_not_authorized', 'reconnect'],
    [500, 'ok', 'unavailable'],
    [200, 'unexpected', 'unavailable'],
  ] as const)(
    'maps HTTP %s and %s without leaking platform data',
    async (status, code, error) => {
      vi.stubGlobal('fetch', async () =>
        Response.json(
          { error: { code, message: 'private' }, data: creator },
          { status }
        )
      );
      expect(await queryTikTokCreator('token')).toEqual({ error });
    }
  );

  it('limits access to sanitized creator fields and supported audiences', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        error: { code: 'ok' },
        data: {
          ...creator,
          private: true,
          privacy_level_options: ['SELF_ONLY', 'unknown'],
        },
      })
    );
    vi.stubGlobal('fetch', fetch);
    expect(await provider.creatorInfo('token')).toEqual({
      creator: { ...creator, privacy_level_options: ['SELF_ONLY'] },
    });
    expect(fetch).toHaveBeenCalledWith(
      'https://open.tiktokapis.com/v2/post/publish/creator_info/query/',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      })
    );
    expect(
      Reflect.getMetadata(
        'custom:dashboard_function',
        TiktokProvider.prototype,
        'creatorInfo'
      )
    ).toBe(true);
    expect(
      Reflect.getMetadata(
        'custom:dashboard_function',
        TiktokProvider.prototype,
        'validateDirectPost'
      )
    ).toBeUndefined();
  });

  it.each([
    { duet_disabled: null },
    { privacy_level_options: [] },
    { max_video_post_duration_sec: 0 },
  ])('does not default an incomplete reply %j', async (fields) => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ data: { ...creator, ...fields }, error: { code: 'ok' } })
    );
    expect(await queryTikTokCreator('token')).toEqual({ error: 'unavailable' });
  });
});

describe('Direct Post before publishing', () => {
  it('permits a blank audience only on inbox uploads', async () => {
    const fields = { ...options, privacy_level: '' as const };
    expect(
      (await validate(plainToInstance(TikTokDto, fields))).map(
        (e) => e.property
      )
    ).toEqual(['privacy_level']);
    expect(
      await validate(
        plainToInstance(TikTokDto, {
          ...fields,
          content_posting_method: 'UPLOAD',
        })
      )
    ).toEqual([]);
    expect(
      directPostIssue({ ...options, brand_content_toggle: true }, false)
    ).toBe('branded');
    expect(directPostIssue({ ...options, disclose: true }, false)).toBe(
      'disclosure'
    );
    expect(
      directPostIssue({ ...options, brand_organic_toggle: true }, false)
    ).toBeUndefined();
  });

  it.each([
    [{ privacy_level: '' }, 'privacy'],
    [{ audience_for: 'different' }, 'account'],
    [{ audience_for: undefined }, 'privacy'],
    [{ privacy_level: 'FOLLOWER_OF_CREATOR' }, 'audience'],
    [{ comment: true }, 'interaction'],
    [{ duet: true }, 'interaction'],
    [{ stitch: true }, 'interaction'],
    [{ disclose: true }, 'disclosure'],
    [{ brand_content_toggle: true }, 'branded'],
  ] as const)(
    'blocks an invalid scheduled post %j before init (%s)',
    async (changes, issue) => {
      const fetch = vi.fn(async () =>
        Response.json({
          data: {
            ...creator,
            comment_disabled: true,
            duet_disabled: true,
            stitch_disabled: true,
          },
          error: { code: 'ok' },
        })
      );
      vi.stubGlobal('fetch', fetch);
      const settings = { ...options, ...changes };
      expect(
        await provider.validateDirectPost('token', 'actor', settings, video)
      ).toBe(issue);
      await expect(
        provider.postPending(
          'id',
          'token',
          [{ message: 'text', settings, media: [{ path: video }] } as any],
          channel as any
        )
      ).rejects.toBeTruthy();
      for (const [url] of fetch.mock.calls as any)
        expect(url).toMatch(/creator_info\/query\/$/);
    }
  );

  it('does not send stale video interactions or brand choices with photos', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const read = tikTokRead(url, init);
      if (read) return read;
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ data: { publish_id: 'pending' } });
    });
    await provider.postPending(
      'id',
      'token',
      [
        {
          message: 'Description',
          media: [{ path: photo }],
          settings: {
            ...options,
            title: 'Photo',
            duet: true,
            stitch: true,
            disclose: false,
            brand_content_toggle: true,
            brand_organic_toggle: true,
          },
        } as any,
      ],
      channel as any
    );
    expect(bodies[0].post_info).toMatchObject({
      title: 'Photo',
      description: 'Description',
      disable_comment: true,
      privacy_level: 'SELF_ONLY',
      brand_content_toggle: false,
      brand_organic_toggle: false,
    });
    expect(bodies[0].post_info).not.toHaveProperty('disable_duet');
    expect(bodies[0].post_info).not.toHaveProperty('disable_stitch');
  });
});

function serviceFixture(
  state = 'DRAFT',
  storedSettings: Record<string, unknown> = options
) {
  vi.stubEnv('STORAGE_PROVIDER', 'local');
  const write = vi.fn().mockResolvedValue([]);
  const stored = {
    id: 'id',
    content: 'Draft',
    publishDate: new Date('2030-01-01'),
    integration: channel,
    integrationId: 'tt',
    settings: JSON.stringify(storedSettings),
    state,
    image: JSON.stringify([{ path: photo }]),
  };
  const repo = {
    createOrUpdatePosts: write,
    getPostById: async () => stored,
    getPost: async () => stored,
    updateUnpublishedPost: vi.fn(async (_org, _root, settings) => {
      stored.settings = JSON.stringify(settings);
      return true;
    }),
    changeScheduledState: write,
    changeDate: vi
      .fn()
      .mockResolvedValue({ post: stored, startWorkflow: false }),
  };
  const service = new PostsService(
    repo as any,
    { getSocialIntegration: () => provider } as any,
    { getIntegrationById: () => channel } as any,
    null!,
    null!,
    null!,
    null!,
    null!,
    null!,
    null!
  );
  const post = {
    integration: { id: 'tt' },
    value: [{ content: 'Post', image: [{ path: video }] }],
    settings: { ...options, __type: 'tiktok-business' },
  };
  return { service, write, post, repo };
}

it('validates the channel in the workspace, preflights a whole batch, and skips draft and inbox checks', async () => {
  const { service, write, post } = serviceFixture();
  const fetch = vi.fn(async () =>
    Response.json({ error: { code: 'spam_risk_too_many_posts' } })
  );
  vi.stubGlobal('fetch', fetch);
  const incomplete = {
    ...post,
    settings: { ...post.settings, privacy_level: '' },
  };
  const [result] = await service.validatePosts('org', [incomplete]);
  expect(result).toMatchObject({ valid: false, tiktokIssue: 'privacy' });
  const create = (type: string, ...posts: (typeof post)[]) =>
    service.createPost('org', { type, posts } as any, 'WEB');
  await expect(create('now', incomplete)).rejects.toMatchObject({
    response: { tiktokIssue: 'privacy' },
  });
  expect(fetch).not.toHaveBeenCalled();
  await expect(
    create(
      'schedule',
      {
        ...post,
        settings: { ...post.settings, content_posting_method: 'UPLOAD' },
      },
      post
    )
  ).rejects.toMatchObject({
    response: { tiktokIssue: 'limited', integrationId: 'tt' },
  });
  expect(write).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  await create('draft', incomplete);
  await create('now', {
    ...incomplete,
    settings: { ...incomplete.settings, content_posting_method: 'UPLOAD' },
  });
  expect(write).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('cannot bypass a posting restriction by rescheduling or promoting a stored draft', async () => {
  const { service, write } = serviceFixture('QUEUE');
  vi.stubGlobal('fetch', async () =>
    Response.json({ error: { code: 'spam_risk_too_many_posts' } })
  );
  const failure = { response: { tiktokIssue: 'limited' } };
  await expect(
    service.changePostStatus('org', 'id', 'schedule')
  ).rejects.toMatchObject(failure);
  await expect(
    service.changeDate('org', 'id', '2030-01-01')
  ).rejects.toMatchObject(failure);
  expect(write).not.toHaveBeenCalled();
});

it('moves an old draft without posting, but requires a new choice before promotion', async () => {
  const { service, repo } = serviceFixture('DRAFT', {
    ...options,
    privacy_level: 'PUBLIC_TO_EVERYONE',
    audience_for: undefined,
    comment: true,
  });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await service.changeDate('org', 'id', '2030-01-02');
  expect(repo.changeDate).toHaveBeenCalledOnce();
  await expect(
    service.changePostStatus('org', 'id', 'schedule')
  ).rejects.toMatchObject({
    response: { tiktokIssue: 'privacy' },
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(repo.changeScheduledState).not.toHaveBeenCalled();
});

it('clears both brand choices in storage on a partial update and binds an explicit API choice', async () => {
  const { service, repo } = serviceFixture('DRAFT', {
    ...options,
    audience_for: undefined,
    comment: true,
    duet: true,
    stitch: true,
    disclose: true,
    brand_content_toggle: true,
    brand_organic_toggle: true,
  });
  vi.spyOn(provider, 'checkValidity').mockResolvedValue(true);
  await service.updatePostSettings('org', 'id', { disclose: false });
  await service.updatePostSettings('org', 'id', {
    disclose: true,
    privacy_level: 'SELF_ONLY',
  });
  expect(repo.updateUnpublishedPost.mock.calls[1][2]).toMatchObject({
    disclose: true,
    brand_content_toggle: false,
    brand_organic_toggle: false,
    audience_for: 'actor',
    comment: false,
    duet: false,
    stitch: false,
  });
});

it('allows a public API TikTok draft without an audience and demands it for scheduling', async () => {
  const { service, post } = serviceFixture();
  const input = {
    type: 'draft',
    shortLink: false,
    tags: [],
    date: '2030-01-01T00:00:00Z',
    posts: [
      {
        ...post,
        value: [{ content: 'Text', image: [] }],
        settings: { ...post.settings, privacy_level: '' },
      },
    ],
  } as any;
  const draft = await service.mapTypeToPost(input, 'org', true);
  expect(draft.posts[0].settings).toMatchObject({
    __type: 'tiktok',
    privacy_level: '',
  });
  await expect(
    service.mapTypeToPost({ ...input, type: 'schedule' }, 'org')
  ).rejects.toBeTruthy();
});

function movie(version: number, millis: number) {
  const data = Buffer.alloc(64);
  data.writeUInt32BE(64);
  data.write('moov', 4);
  data.writeUInt32BE(56, 8);
  data.write('mvhd', 12);
  data.writeUInt8(version, 16);
  data.writeUInt32BE(1000, version ? 36 : 28);
  if (version) data.writeBigUInt64BE(BigInt(millis), 40);
  else data.writeUInt32BE(millis, 32);
  return data;
}

it.each([0, 1])(
  'checks mvhd v%s at and just over the account limit',
  async (version) => {
    const media = movie(version, 60000);
    vi.spyOn(provider as any, 'mediaSize').mockResolvedValue(media.length);
    const read = vi
      .spyOn(provider as any, 'mediaChunk')
      .mockResolvedValue(media);
    vi.stubGlobal('fetch', tikTokRead);
    expect(
      await provider.validateDirectPost('token', 'actor', options, video)
    ).toBeUndefined();
    read.mockResolvedValue(movie(version, 60001));
    expect(
      await provider.validateDirectPost('token', 'actor', options, video)
    ).toBe('tooLong');
    read.mockResolvedValue(Buffer.alloc(10));
    expect(
      await provider.validateDirectPost('token', 'actor', options, video)
    ).toBe('duration');
  }
);

it('skips the media payload to reach a trailing movie header', async () => {
  const header = Buffer.alloc(8192);
  header.writeUInt32BE(50000000);
  header.write('mdat', 4);
  const read = vi.fn(async (start: number) =>
    start === 0 ? header : movie(0, 1234)
  );
  expect(await tikTokVideoSeconds(50000064, read)).toBe(1.234);
  expect(read).toHaveBeenCalledWith(50000000, 50000063);
  expect(read).toHaveBeenCalledTimes(2);
});
