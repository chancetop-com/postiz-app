import 'reflect-metadata';
import type { Integration } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { InstagramStandaloneProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.standalone.provider';
import { GmbProvider } from '@gitroom/nestjs-libraries/integrations/social/gmb.provider';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { ThreadsProvider } from '@gitroom/nestjs-libraries/integrations/social/threads.provider';
import type {
  MediaContent,
  PostDetails,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';

const blobBase =
  'https://fixtureaccount.blob.core.windows.net/postiz/dev/org-42';
const photo: MediaContent = { type: 'image', path: `${blobBase}/a%2Bb.jpg` };
const video: MediaContent = {
  type: 'video',
  path: `${blobBase}/clip+trailer.MP4`,
};
const secondPhoto: MediaContent = {
  type: 'image',
  path: `${blobBase}/cover.jpg`,
};
const cover = `${blobBase}/cover%20photo.jpg`;
const integration = { internalId: 'account' } as Integration;
const post = (
  media: MediaContent[],
  post_type = 'post',
  settings: Record<string, unknown> = {}
): PostDetails[] => [
  {
    id: 'scheduled',
    message: 'Our new collection',
    settings: { post_type, ...settings },
    media,
  },
];

// The fake platform only accepts the listed endpoints. Any Blob fetch or
// alternate upload route is observable, including calls a provider catches.
type Reply = [endpoint: string, data: unknown, status?: number, host?: string];
function platform(host: string, ...replies: Reply[]) {
  const requests: Request[] = [];
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const reply = replies[requests.length];
      requests.push(request);
      expect(reply, request.url).toBeDefined();
      expect(url.hostname).toBe(reply[3] ?? host);
      expect(url.pathname.endsWith('/' + reply[0])).toBe(true);
      return Response.json(reply[1], { status: reply[2] ?? 200 });
    }
  );
  return requests;
}

function params(request: Request) {
  return Object.fromEntries(new URL(request.url).searchParams);
}

const invalidPlace = {
  error: {
    code: 100,
    message: '(#100) Param place must be a valid place tag ID',
  },
};

function rejection(message: RegExp, error: unknown) {
  return {
    type: 'bad_body',
    message: expect.stringMatching(message),
    details: [expect.objectContaining({ json: JSON.stringify(error) })],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each([
  {
    name: 'instagram',
    provider: new InstagramProvider(),
    host: 'graph.facebook.com',
  },
  {
    name: 'instagram-standalone',
    provider: new InstagramStandaloneProvider(),
    host: 'graph.instagram.com',
  },
])('$name Blob media', ({ provider, host }) => {
  it('submits the exact image URL and returns the accepted container', async () => {
    const requests = platform(host, ['account/media', { id: 'ig-image' }]);
    const [result] = await provider.postPending(
      'account',
      'token',
      post([photo]),
      integration
    );
    expect(result).toMatchObject({
      status: 'pending',
      pendingData: { containers: ['ig-image'] },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('POST');
    expect(new URL(requests[0].url).searchParams.get('image_url')).toBe(
      photo.path
    );
  });

  it('sends the video and selected cover URLs on a Reel', async () => {
    const requests = platform(host, ['account/media', { id: 'reel' }]);
    await provider.postPending(
      'account',
      'token',
      post([{ ...video, thumbnail: cover }]),
      integration
    );
    expect(requests.map(params)).toEqual([
      expect.objectContaining({
        media_type: 'REELS',
        video_url: video.path,
        cover_url: cover,
      }),
    ]);
  });

  it('publishes a mixed carousel using the accepted child and parent IDs', async () => {
    const requests = platform(
      host,
      ['account/media', { id: 'photo' }],
      ['account/media', { id: 'clip' }],
      ['account/media', { id: 'carousel' }],
      ['account/media_publish', { id: 'published' }],
      ['published', { permalink: 'https://www.instagram.com/p/published' }]
    );
    const [created] = await provider.postPending(
      'account',
      'token',
      post([photo, video]),
      integration
    );
    const parent = await provider.finalizePost(
      'token',
      created.pendingData,
      integration
    );
    expect(parent.status).toBe('pending');
    if (parent.status !== 'pending')
      throw new Error('Expected the carousel container');
    const result = await provider.finalizePost(
      'token',
      parent.pendingData,
      integration
    );
    expect(result).toMatchObject({ status: 'completed', postId: 'published' });
    expect(requests.map(params)).toEqual([
      expect.objectContaining({
        image_url: photo.path,
        is_carousel_item: 'true',
      }),
      expect.objectContaining({
        video_url: video.path,
        media_type: 'VIDEO',
        is_carousel_item: 'true',
      }),
      expect.objectContaining({
        media_type: 'CAROUSEL',
        children: 'photo,clip',
      }),
      expect.objectContaining({ creation_id: 'carousel' }),
      expect.objectContaining({ fields: 'permalink' }),
    ]);
  });

  it('creates individual image and video Stories from their Blob URLs', async () => {
    const requests = platform(
      host,
      ['account/media', { id: 's1' }],
      ['account/media', { id: 's2' }]
    );
    const [result] = await provider.postPending(
      'account',
      'token',
      post([photo, { ...video, thumbnail: cover }], 'story'),
      integration
    );
    expect(result).toMatchObject({
      status: 'pending',
      pendingData: { containers: ['s1', 's2'] },
    });
    expect(requests.map(params)).toEqual([
      expect.objectContaining({ image_url: photo.path, media_type: 'STORIES' }),
      expect.objectContaining({ video_url: video.path, media_type: 'STORIES' }),
    ]);
    expect(params(requests[1])).not.toHaveProperty('cover_url');
  });

  it.each([
    { attachment: photo, field: 'image_url' },
    { attachment: video, field: 'video_url' },
  ])('creates a single Story by $field', async ({ attachment, field }) => {
    const requests = platform(host, ['account/media', { id: 'story' }]);
    await provider.postPending(
      'account',
      'token',
      post([attachment], 'story'),
      integration
    );
    expect(requests.map(params)).toEqual([
      expect.objectContaining({
        [field]: attachment.path,
        media_type: 'STORIES',
      }),
    ]);
  });

  it('returns the platform reason for a rejected media pull', async () => {
    const error = {
      error: { error_subcode: 2207003, message: 'Timeout downloading media' },
    };
    const requests = platform(host, ['account/media', error, 400]);
    await expect(
      provider.postPending('account', 'token', post([photo]), integration)
    ).rejects.toMatchObject(rejection(/downloading media/i, error));
    expect(requests.map(params)).toEqual([
      expect.objectContaining({ image_url: photo.path }),
    ]);
  });
});

describe('Facebook Page Blob media', () => {
  const provider = new FacebookProvider();
  const host = 'graph.facebook.com';

  it.each([[photo], [photo, secondPhoto]].map((media) => ({ media })))(
    'attaches $media.length photos to the feed by ID',
    async ({ media }) => {
      const uploads: Reply[] = media.map((_, i) => [
        'account/photos',
        { id: `fb-photo-${i}` },
      ]);
      const requests = platform(host, ...uploads, [
        'account/feed',
        {
          id: 'feed-1',
          permalink_url: 'https://www.facebook.com/posts/feed-1',
        },
      ]);
      const [result] = await provider.postPending(
        'account',
        'token',
        post(media),
        integration
      );
      expect(result).toMatchObject({ status: 'success', postId: 'feed-1' });
      expect(requests).toHaveLength(media.length + 1);
      const bodies = await Promise.all(
        requests.map((request) => request.json())
      );
      expect(bodies.slice(0, -1)).toEqual(
        media.map((item) => ({ url: item.path, published: false }))
      );
      expect(bodies.at(-1).attached_media).toEqual(
        media.map((_, i) => ({ media_fbid: `fb-photo-${i}` }))
      );
    }
  );

  const location = {
    id: '153817204635459',
    name: 'Empire State Building',
    address: '20 W 34th St, New York, NY',
  };

  it.each([
    { name: 'text', media: [] as MediaContent[], settings: {} },
    {
      name: 'link',
      media: [] as MediaContent[],
      settings: { url: 'https://example.com/story' },
    },
    { name: 'single-photo', media: [photo], settings: {} },
    { name: 'multi-photo', media: [photo, secondPhoto], settings: {} },
  ])(
    'sends the selected place on a $name Feed post without the display metadata',
    async ({ media, settings }) => {
      const uploads: Reply[] = media.map((_, i) => [
        'account/photos',
        { id: `fb-photo-${i}` },
      ]);
      const requests = platform(host, ...uploads, [
        'account/feed',
        {
          id: 'feed-1',
          permalink_url: 'https://www.facebook.com/posts/feed-1',
        },
      ]);
      const [result] = await provider.postPending(
        'account',
        'token',
        post(media, 'post', { ...settings, location }),
        integration
      );
      expect(result).toMatchObject({ status: 'success', postId: 'feed-1' });
      const feedBody = await requests.at(-1)!.json();
      expect(feedBody).toMatchObject({ place: location.id });
      expect(JSON.stringify(feedBody)).not.toContain(location.name);
      expect(JSON.stringify(feedBody)).not.toContain(location.address);
    }
  );

  it('omits place when no location is selected', async () => {
    const requests = platform(host, [
      'account/feed',
      {
        id: 'feed-1',
        permalink_url: 'https://www.facebook.com/posts/feed-1',
      },
    ]);
    await provider.postPending('account', 'token', post([]), integration);
    expect(await requests[0].json()).not.toHaveProperty('place');
  });

  it('fails a rejected place through the normal error flow instead of dropping it', async () => {
    const error = {
      error: { code: 100, message: 'Invalid place parameter' },
    };
    const requests = platform(host, ['account/feed', error, 400]);
    await expect(
      provider.postPending(
        'account',
        'token',
        post([], 'post', { location }),
        integration
      )
    ).rejects.toMatchObject(rejection(/invalid facebook location id/i, error));
    expect(requests).toHaveLength(1);
    expect(await requests[0].json()).toMatchObject({ place: location.id });
  });

  it('classifies a Param place rejection on Feed as a Location ID error', async () => {
    const error = invalidPlace;
    const requests = platform(host, ['account/feed', error, 400]);
    await expect(
      provider.postPending(
        'account',
        'token',
        post([], 'post', { location }),
        integration
      )
    ).rejects.toMatchObject({
      ...rejection(/location id/i, error),
      code: 'INVALID_LOCATION_ID',
    });
    expect(requests).toHaveLength(1);
  });

  it('fails immediately with a Location ID error instead of retrying without the preset', async () => {
    const error = invalidPlace;
    const requests = platform(host, ['account/feed', error, 400]);
    await expect(
      provider.postPending(
        'account',
        'token',
        post([], 'post', {
          text_format_preset_id: '106018623298955',
          location,
        }),
        integration
      )
    ).rejects.toMatchObject(rejection(/invalid facebook location id/i, error));
    expect(requests).toHaveLength(1);
  });

  it.each([
    'Invalid parameter',
    'Param place cannot be combined with text_format_preset_id',
  ])(
    'does not blame a location for an ambiguous Feed error (%s)',
    async (message) => {
      const error = { error: { code: 100, message } };
      const requests = platform(host, ['account/feed', error, 400]);
      await expect(
        provider.postPending(
          'account',
          'token',
          post([], 'post', { location }),
          integration
        )
      ).rejects.toMatchObject({
        code: 'INVALID_PARAMETER',
        message: expect.stringMatching(/invalid parameter/i),
      });
      expect(requests).toHaveLength(1);
    }
  );

  it('keeps the background-preset fallback and still sends place on the retry', async () => {
    const error = {
      error: { code: 100, message: 'Invalid text_format_preset_id' },
    };
    const requests = platform(
      host,
      ['account/feed', error, 400],
      [
        'account/feed',
        {
          id: 'feed-1',
          permalink_url: 'https://www.facebook.com/posts/feed-1',
        },
      ]
    );
    const [result] = await provider.postPending(
      'account',
      'token',
      post([], 'post', {
        text_format_preset_id: '106018623298955',
        location,
      }),
      integration
    );
    expect(result).toMatchObject({ status: 'success', postId: 'feed-1' });
    expect(requests).toHaveLength(2);
    expect(await requests[0].json()).toMatchObject({
      text_format_preset_id: '106018623298955',
      place: location.id,
    });
    const retry = await requests[1].json();
    expect(retry).toMatchObject({ place: location.id });
    expect(retry).not.toHaveProperty('text_format_preset_id');
  });

  it('keeps the existing AI disclosure update after publishing with place', async () => {
    const requests = platform(
      host,
      [
        'account/feed',
        {
          id: 'feed-1',
          permalink_url: 'https://www.facebook.com/posts/feed-1',
        },
      ],
      ['feed-1', { success: true }]
    );
    const [result] = await provider.postPending(
      'account',
      'token',
      post([], 'post', { location, made_with_ai: true }),
      integration
    );
    expect(result).toMatchObject({ status: 'success', postId: 'feed-1' });
    expect(requests).toHaveLength(2);
    expect(new URL(requests[1].url).pathname).toBe('/v27.0/feed-1');
    expect(await requests[1].json()).toEqual({ is_ai_generated: true });
    expect(await requests[0].json()).toMatchObject({ place: location.id });
  });

  it('publishes a feed video by file_url', async () => {
    const requests = platform(host, ['account/videos', { id: 'fb-clip' }]);
    const [result] = await provider.postPending(
      'account',
      'token',
      post([video]),
      integration
    );
    expect(result).toMatchObject({ status: 'success', postId: 'fb-clip' });
    expect(requests).toHaveLength(1);
    expect(await requests[0].json()).toMatchObject({
      file_url: video.path,
      published: true,
    });
  });

  it('never sends collaborators for a post without an explicit Video type', async () => {
    const requests = platform(host, ['account/videos', { id: 'fb-clip' }]);
    const [result] = await provider.postPending(
      'account',
      'token',
      // A legacy draft has no post_type at all, and the collaborator fields may
      // have been stored by an earlier edit; neither may reach the edge.
      post([video], '', {
        collaborators: [{ id: '820882001277849', name: 'Coca-Cola' }],
      }),
      integration
    );

    expect(result).toMatchObject({ status: 'success', postId: 'fb-clip' });
    expect(requests).toHaveLength(1);
  });

  it('never sends a hidden collaborator selection from a plain Post', async () => {
    const requests = platform(host, ['account/videos', { id: 'fb-clip' }]);
    const [result] = await provider.postPending(
      'account',
      'token',
      post([video], 'post', {
        collaborators: [{ id: '820882001277849', name: 'Coca-Cola' }],
      }),
      integration
    );

    // The Post type hides the Collaborators control, so the stored selection
    // that happens to accompany a video file must not reach the edge.
    expect(result).toMatchObject({ status: 'success', postId: 'fb-clip' });
    expect(requests).toHaveLength(1);
    expect(new URL(requests[0].url).pathname).toBe('/v27.0/account/videos');
  });

  it.each([[photo], [photo, secondPhoto]].map((media) => ({ media })))(
    'prepares $media.length photo Stories with their Blob URLs',
    async ({ media }) => {
      const uploads: Reply[] = media.map((_, i) => [
        'account/photos',
        { id: `story-${i}` },
      ]);
      const requests = platform(host, ...uploads);
      const [result] = await provider.postPending(
        'account',
        'token',
        post(media, 'story'),
        integration
      );
      expect(result).toMatchObject({
        status: 'pending',
        pendingData: {
          items: media.map((_, i) => ({
            kind: 'photo',
            mediaId: `story-${i}`,
          })),
        },
      });
      expect(
        await Promise.all(requests.map((request) => request.json()))
      ).toEqual(media.map((item) => ({ url: item.path, published: false })));
    }
  );

  // Drive a Story through the same arm -> confirm -> publish handshake the
  // workflow uses, so the fake sees exactly the requests a real run makes.
  const runStory = async (
    storyProvider: FacebookProvider,
    pendingData: any
  ) => {
    let state = pendingData;
    for (let step = 0; step < 6; step++) {
      const check = await storyProvider.checkPostStatus(
        'token',
        state,
        integration
      );
      if (check.status === 'completed') {
        return check;
      }
      if (check.status !== 'ready') {
        state = check.pendingData;
        continue;
      }
      const finalized = await storyProvider.finalizePost(
        'token',
        check.pendingData,
        integration
      );
      if (finalized.status === 'completed') {
        return finalized;
      }
      state = finalized.pendingData;
    }
    throw new Error('Story did not complete');
  };

  it('sends the selected place on every unpublished photo Story upload', async () => {
    const location = {
      id: '153817204635459',
      name: 'Empire State Building',
      address: '20 W34th St, New York, NY',
    };
    const requests = platform(
      host,
      ['account/photos', { id: 'story-0' }],
      ['account/photos', { id: 'story-1' }]
    );
    await provider.postPending(
      'account',
      'token',
      post([photo, secondPhoto], 'story', { location }),
      integration
    );
    expect(await Promise.all(requests.map((r) => r.json()))).toEqual([
      { url: photo.path, published: false, place: location.id },
      { url: secondPhoto.path, published: false, place: location.id },
    ]);
  });

  it('marks the published photo Story as AI generated using the Story post ID', async () => {
    const requests = platform(
      host,
      ['account/photos', { id: 'story-photo-77' }],
      ['account/photo_stories', { post_id: 'story-post-99' }],
      ['story-post-99', { success: true }]
    );
    const [created] = await provider.postPending(
      'account',
      'token',
      post([photo], 'story', { made_with_ai: true }),
      integration
    );
    const result = await runStory(provider, created.pendingData);
    expect(result).toEqual({
      status: 'completed',
      postId: 'story-post-99',
      releaseURL: 'https://www.facebook.com/stories/story-post-99',
    });
    expect(requests).toHaveLength(3);
    expect(params(requests[1]).photo_id).toBe('story-photo-77');
    expect(new URL(requests[2].url).pathname).toBe('/v27.0/story-post-99');
    expect(await requests[2].json()).toEqual({ is_ai_generated: true });
    // photo items never touch a video Story or collaborator endpoint
    expect(
      requests.some((r) => /video_stories|collaborators/.test(r.url))
    ).toBe(false);
  });

  it('preserves the published Story result when the AI update fails, without republishing', async () => {
    const error = {
      error: { code: 100, message: 'This post cannot be updated' },
    };
    const requests = platform(
      host,
      ['account/photos', { id: 'story-photo-77' }],
      ['account/photo_stories', { post_id: 'story-post-99' }],
      ['story-post-99', error, 400]
    );
    const [created] = await provider.postPending(
      'account',
      'token',
      post([photo], 'story', { made_with_ai: true }),
      integration
    );
    await expect(runStory(provider, created.pendingData)).rejects.toMatchObject(
      {
        type: 'published_with_error',
        postDbId: 'scheduled',
        releaseId: 'story-post-99',
        releaseURL: 'https://www.facebook.com/stories/story-post-99',
        message: expect.stringContaining('did not add the AI generated label'),
      }
    );
    expect(
      requests.filter((r) => new URL(r.url).pathname.endsWith('/photo_stories'))
    ).toHaveLength(1);
  });

  it('keeps the Story confirmation protection for photo items', async () => {
    await expect(
      provider.checkPostStatus(
        'token',
        {
          postType: 'story',
          items: [{ kind: 'photo', mediaId: 'story-photo-77' }],
          publishedCount: 0,
          lastPostId: '',
          attempting: 0,
          confirmed: true,
        },
        integration
      )
    ).rejects.toMatchObject(rejection(/may have already published/i, {}));
  });

  it('submits a video Story URL to the returned upload endpoint and polls its video ID', async () => {
    const requests = platform(
      host,
      [
        'account/video_stories',
        {
          video_id: 'fb-story',
          upload_url: 'https://rupload.facebook.com/video/fb-story',
        },
      ],
      ['video/fb-story', { success: true }, 200, 'rupload.facebook.com'],
      ['fb-story', { status: { video_status: 'in_progress' } }]
    );
    const [result] = await provider.postPending(
      'account',
      'token',
      post([video], 'story'),
      integration
    );
    expect(result.status).toBe('pending');
    const check = await provider.checkPostStatus(
      'token',
      result.pendingData,
      integration
    );
    expect(check.status).toBe('pending');
    expect(requests).toHaveLength(3);
    expect(params(requests[0]).upload_phase).toBe('start');
    expect(requests[1].headers.get('file_url')).toBe(video.path);
    expect(requests[1].body).toBeNull();
    expect(params(requests[2]).fields).toBe('status');
  });

  it('sends a media reply to the preceding comment with attachment_url', async () => {
    const requests = platform(host, [
      'parent-comment/comments',
      { id: 'reply', permalink_url: 'https://www.facebook.com/posts/reply' },
    ]);
    const [result] = await provider.comment(
      'account',
      'post',
      'parent-comment',
      'token',
      post([photo]),
      integration
    );
    expect(result).toMatchObject({ status: 'success', postId: 'reply' });
    expect(requests).toHaveLength(1);
    expect(await requests[0].json()).toMatchObject({
      attachment_url: photo.path,
    });
  });

  it('surfaces Facebook’s media URL rejection without trying another upload', async () => {
    const error = {
      error: { error_subcode: 2061006, message: 'Invalid URL format' },
    };
    const requests = platform(host, ['account/photos', error, 400]);
    await expect(
      provider.postPending('account', 'token', post([photo]), integration)
    ).rejects.toMatchObject(rejection(/invalid url/i, error));
    expect(requests).toHaveLength(1);
    expect(await requests[0].json()).toMatchObject({ url: photo.path });
  });
});

describe('Facebook Reel validity', () => {
  const provider = new FacebookProvider();

  it('accepts exactly one video', async () => {
    await expect(
      provider.checkValidity([[video]], { post_type: 'reel' })
    ).resolves.toBe(true);
  });

  it('rejects a single photo because a Reel must be a video', async () => {
    await expect(
      provider.checkValidity([[photo]], { post_type: 'reel' })
    ).resolves.toMatch(/one video/i);
  });

  it('rejects more than one Reel media', async () => {
    await expect(
      provider.checkValidity([[video, video]], { post_type: 'reel' })
    ).resolves.toMatch(/one video/i);
  });

  it('rejects a Reel with no media', async () => {
    await expect(
      provider.checkValidity([[]], { post_type: 'reel' })
    ).resolves.toMatch(/one video/i);
  });
});

describe('Facebook ordinary Video validity', () => {
  const provider = new FacebookProvider();

  it('accepts one video', async () => {
    await expect(
      provider.checkValidity([[video]], { post_type: 'video' })
    ).resolves.toBe(true);
  });

  it('rejects a Video without a video file instead of falling back to the Feed', async () => {
    await expect(
      provider.checkValidity([[photo]], { post_type: 'video' })
    ).resolves.toMatch(/one video/i);
    await expect(
      provider.checkValidity([[]], { post_type: 'video' })
    ).resolves.toMatch(/one video/i);
  });
});

describe('Facebook Reel publishing', () => {
  const provider = new FacebookProvider();
  const host = 'graph.facebook.com';
  const uploadUrl = 'https://rupload.facebook.com/video/fb-reel';

  const startReel = (): Reply[] => [
    'account/video_reels',
    { video_id: 'fb-reel', upload_url: uploadUrl },
  ];
  const uploadReel: Reply = [
    'video/fb-reel',
    { success: true },
    200,
    'rupload.facebook.com',
  ];
  const videoReady = (status: string): Reply => [
    'fb-reel',
    { status: { video_status: status } },
  ];
  const finishReel: Reply = ['account/video_reels', { success: true }];

  // Drives the same arm -> confirm -> finish handshake the post workflow runs,
  // so tests observe the lifecycle exactly as the worker does.
  const finishLifecycle = async (pendingData: any) => {
    let current = pendingData;
    for (let step = 0; step < 10; step++) {
      const check = await provider.checkPostStatus(
        'token',
        current,
        integration
      );
      if (check.status === 'completed') return check;
      current = check.pendingData;
      if (check.status === 'ready') {
        const finalized = await provider.finalizePost(
          'token',
          current,
          integration
        );
        if (finalized.status === 'completed') return finalized;
        current = finalized.pendingData;
      }
    }
    throw new Error('The Reel lifecycle did not settle');
  };

  // Drives the upload step and the arm -> confirm handshake the workflow runs,
  // stopping just before the public finish so a test can assert on it.
  const confirmReelPublish = async (pendingData: any) => {
    let current = pendingData;
    for (let step = 0; step < 12; step++) {
      const check = await provider.checkPostStatus(
        'token',
        current,
        integration
      );
      if (check.status === 'completed') {
        throw new Error('The Reel completed before the finish was asserted');
      }
      current = check.pendingData;
      if (current.attempting != null && current.confirmed) {
        return current;
      }
      if (check.status === 'ready') {
        const finalized = await provider.finalizePost(
          'token',
          current,
          integration
        );
        if (finalized.status === 'completed') {
          throw new Error('The Reel completed before the finish was asserted');
        }
        current = finalized.pendingData;
        if (current.attempting != null && current.confirmed) {
          return current;
        }
      }
    }
    throw new Error('The Reel publish was not confirmed');
  };

  const reelRequests = (requests: Request[]) =>
    requests.filter((request) =>
      new URL(request.url).pathname.endsWith('/account/video_reels')
    );
  const uploadRequests = (requests: Request[]) =>
    requests.filter(
      (request) => new URL(request.url).hostname === 'rupload.facebook.com'
    );

  it('publishes a Reel through start, upload, processing and finish', async () => {
    const requests = platform(
      host,
      startReel(),
      uploadReel,
      videoReady('ready'),
      videoReady('ready'),
      finishReel
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );
    expect(submission).toMatchObject({
      status: 'pending',
      pendingData: { postType: 'reel', videoId: 'fb-reel' },
    });

    const completed = await finishLifecycle(submission.pendingData);
    expect(completed).toMatchObject({
      status: 'completed',
      postId: 'fb-reel',
      releaseURL: 'https://www.facebook.com/reel/fb-reel',
    });

    const [start, finish] = reelRequests(requests);
    expect(new URL(start.url).pathname).toBe('/v27.0/account/video_reels');
    expect(params(start).upload_phase).toBe('start');

    const upload = uploadRequests(requests);
    expect(upload).toHaveLength(1);
    expect(upload[0].headers.get('Authorization')).toBe('OAuth token');
    expect(upload[0].headers.get('file_url')).toBe(video.path);

    const finishUrl = new URL(finish.url);
    expect(finishUrl.pathname).toBe('/v27.0/account/video_reels');
    expect(Object.fromEntries(finishUrl.searchParams)).toMatchObject({
      upload_phase: 'finish',
      video_id: 'fb-reel',
      video_state: 'PUBLISHED',
      description: 'Our new collection',
    });
    expect(finishUrl.searchParams.has('is_ai_generated')).toBe(false);
    expect(finishUrl.searchParams.has('place')).toBe(false);

    // the video is uploaded exactly once: processing checks and the finish
    // handshake reuse the persisted video ID
    expect(uploadRequests(requests)).toHaveLength(1);
  });

  it('persists the upload session before sending the media', async () => {
    const requests = platform(host, startReel(), uploadReel);
    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );

    // the session id, upload target and media are persisted before the bytes
    // are sent, so a retry re-uploads into this session instead of creating a
    // second Reel
    expect(submission.pendingData).toMatchObject({
      postType: 'reel',
      videoId: 'fb-reel',
      uploadUrl,
      mediaUrl: video.path,
      uploaded: false,
    });
    expect(uploadRequests(requests)).toHaveLength(0);

    const uploaded = await provider.finalizePost(
      'token',
      submission.pendingData,
      integration
    );
    expect(uploaded).toMatchObject({
      status: 'pending',
      pendingData: { uploaded: true },
    });
    const [upload] = uploadRequests(requests);
    expect(upload.headers.get('file_url')).toBe(video.path);
    expect(new URL(upload.url).toString()).toBe(uploadUrl);
  });

  it('re-uploads into the same session when the media upload is retried', async () => {
    const requests = platform(host, startReel(), uploadReel, uploadReel);
    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );

    const first = await provider.finalizePost(
      'token',
      submission.pendingData,
      integration
    );
    if (first.status !== 'pending') {
      throw new Error('Expected the upload step to return pending');
    }

    // A retry before the uploaded flag was persisted must reuse the recorded
    // session, never start a second Reel.
    const retried = await provider.finalizePost(
      'token',
      submission.pendingData,
      integration
    );
    expect(retried).toMatchObject({
      status: 'pending',
      pendingData: { uploaded: true },
    });

    expect(
      reelRequests(requests).filter(
        (request) => params(request).upload_phase === 'start'
      )
    ).toHaveLength(1);
    expect(uploadRequests(requests)).toHaveLength(2);
    for (const upload of uploadRequests(requests)) {
      expect(new URL(upload.url).toString()).toBe(uploadUrl);
    }
  });

  it('skips the upload step for pending data written before it existed', async () => {
    const requests = platform(host, startReel(), videoReady('ready'));
    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );

    // Old rows carry no uploadUrl/mediaUrl/uploaded flag: their bytes were
    // already sent inside postPending, so the upload step must not run.
    const legacy = {
      ...submission.pendingData,
      uploadUrl: undefined,
      mediaUrl: undefined,
      uploaded: undefined,
    };
    expect(
      await provider.checkPostStatus('token', legacy, integration)
    ).toMatchObject({ status: 'ready' });
    expect(uploadRequests(requests)).toHaveLength(0);
  });

  it('waits for processing before finishing and never uploads the video again', async () => {
    const requests = platform(
      host,
      startReel(),
      uploadReel,
      videoReady('in_progress'),
      videoReady('ready'),
      videoReady('ready'),
      finishReel
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );

    // the start call alone creates the session; the bytes follow in finalize
    expect(reelRequests(requests)).toHaveLength(1);
    expect(uploadRequests(requests)).toHaveLength(0);

    const uploaded = await provider.finalizePost(
      'token',
      submission.pendingData,
      integration
    );
    if (uploaded.status !== 'pending') {
      throw new Error('Expected the upload step to return pending');
    }
    expect(uploaded.pendingData.uploaded).toBe(true);
    expect(uploadRequests(requests)).toHaveLength(1);

    // first check after the upload: Meta is still processing, nothing published
    const processing = await provider.checkPostStatus(
      'token',
      uploaded.pendingData,
      integration
    );
    expect(processing.status).toBe('pending');
    expect(reelRequests(requests)).toHaveLength(1);

    const completed = await finishLifecycle(processing.pendingData);

    expect(completed).toMatchObject({
      status: 'completed',
      postId: 'fb-reel',
    });
    // the pending wait and every later step reuse the persisted video ID
    expect(uploadRequests(requests)).toHaveLength(1);
    expect(reelRequests(requests)).toEqual([
      expect.objectContaining({
        url: expect.stringContaining('upload_phase=start'),
      }),
      expect.objectContaining({
        url: expect.stringContaining('upload_phase=finish'),
      }),
    ]);
  });

  it('sends AI disclosure and place only on the finish call when selected', async () => {
    const location = {
      id: '153817204635459',
      name: 'Empire State Building',
      address: '20 W34th St, New York, NY',
    };
    const requests = platform(
      host,
      startReel(),
      uploadReel,
      videoReady('ready'),
      videoReady('ready'),
      finishReel
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel', {
        made_with_ai: true,
        title: 'Summer cut',
        location,
      }),
      integration
    );
    await finishLifecycle(submission.pendingData);

    const [start, finish] = reelRequests(requests);
    // the start/upload stage carries neither the disclosure nor the place
    expect(params(start)).not.toHaveProperty('is_ai_generated');
    expect(params(start)).not.toHaveProperty('place');

    const finishParams = params(finish);
    expect(finishParams).toMatchObject({
      is_ai_generated: 'true',
      place: location.id,
      description: 'Our new collection',
      title: 'Summer cut',
    });
    expect(JSON.stringify(finishParams)).not.toContain(location.name);
    expect(JSON.stringify(finishParams)).not.toContain(location.address);
  });

  it('fails the publication when Meta rejects a selected parameter before finish', async () => {
    const error = {
      error: { code: 100, message: 'Invalid parameter', error_subcode: 1 },
    };
    const requests = platform(
      host,
      startReel(),
      uploadReel,
      videoReady('ready'),
      videoReady('ready'),
      ['account/video_reels', error, 400],
      ['fb-reel', { status: { publishing_phase: { publish_status: 'draft' } } }]
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel', { made_with_ai: true }),
      integration
    );
    const confirmed = await confirmReelPublish(submission.pendingData);

    await expect(
      provider.finalizePost('token', confirmed, integration)
    ).rejects.toMatchObject({
      ...rejection(/invalid parameter/i, error),
      details: [
        expect.objectContaining({ outcome: 'rejected', providerSubcode: 1 }),
      ],
    });

    // the parameter is never dropped to publish another way, and the failed
    // finish is not retried by the transport
    const finishCalls = reelRequests(requests).filter(
      (request) => params(request).upload_phase === 'finish'
    );
    expect(finishCalls).toHaveLength(1);
    expect(params(finishCalls[0]).is_ai_generated).toBe('true');
  });

  it('classifies a Param place rejection on Reel finish as a Location ID error', async () => {
    const location = {
      id: '153817204635459',
      name: 'Empire State Building',
    };
    const error = invalidPlace;
    platform(
      host,
      startReel(),
      uploadReel,
      videoReady('ready'),
      videoReady('ready'),
      ['account/video_reels', error, 400]
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel', { location }),
      integration
    );
    const confirmed = await confirmReelPublish(submission.pendingData);

    await expect(
      provider.finalizePost('token', confirmed, integration)
    ).rejects.toMatchObject({
      ...rejection(/invalid facebook location id/i, error),
      code: 'INVALID_LOCATION_ID',
      details: [expect.objectContaining({ outcome: 'rejected' })],
    });
  });

  it('never replays a finish whose response was lost', async () => {
    const requests = platform(
      host,
      startReel(),
      uploadReel,
      videoReady('ready'),
      videoReady('ready')
    );
    const realFetch = globalThis.fetch;
    let finishAttempts = 0;
    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (
          url.hostname === host &&
          url.pathname.endsWith('/account/video_reels') &&
          url.searchParams.get('upload_phase') === 'finish'
        ) {
          finishAttempts++;
          throw new TypeError('fetch failed');
        }
        // the status read cannot prove publication, so it reports draft
        if (url.hostname === host && url.pathname === '/v27.0/fb-reel') {
          return Response.json({
            status: {
              video_status: 'ready',
              publishing_phase: { publish_status: 'draft' },
            },
          });
        }
        return realFetch(request);
      }
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );
    const confirmed = await confirmReelPublish(submission.pendingData);

    // the response is lost, so the outcome is unknown
    await expect(
      provider.finalizePost('token', confirmed, integration)
    ).rejects.toThrow();

    // a retried check must stop with the uncertain-result warning instead of
    // returning ready and re-publishing
    await expect(
      provider.checkPostStatus('token', confirmed, integration)
    ).rejects.toMatchObject({
      message: expect.stringMatching(/may have already published the Reel/i),
    });

    expect(finishAttempts).toBe(1);
    expect(uploadRequests(requests)).toHaveLength(1);
  });

  it('completes a lost finish when the Reel status reports it published', async () => {
    const requests = platform(
      host,
      startReel(),
      uploadReel,
      videoReady('ready'),
      videoReady('ready')
    );
    const realFetch = globalThis.fetch;
    let finishAttempts = 0;
    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (
          url.hostname === host &&
          url.pathname.endsWith('/account/video_reels') &&
          url.searchParams.get('upload_phase') === 'finish'
        ) {
          finishAttempts++;
          throw new TypeError('fetch failed');
        }
        if (url.hostname === host && url.pathname === '/v27.0/fb-reel') {
          return Response.json({
            status: {
              video_status: 'ready',
              publishing_phase: { publish_status: 'published' },
            },
          });
        }
        return realFetch(request);
      }
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );
    const confirmed = await confirmReelPublish(submission.pendingData);

    // the response is lost, so the finish reports no result; the status read
    // proves the Reel is live, so the post completes instead of failing
    await expect(
      provider.finalizePost('token', confirmed, integration)
    ).resolves.toMatchObject({
      status: 'completed',
      postId: 'fb-reel',
      releaseURL: 'https://www.facebook.com/reel/fb-reel',
    });
    expect(finishAttempts).toBe(1);
    expect(uploadRequests(requests)).toHaveLength(1);
  });

  it('keeps ordinary Video on the existing /videos upload', async () => {
    const requests = platform(host, ['account/videos', { id: 'fb-clip' }]);
    const [result] = await provider.postPending(
      'account',
      'token',
      post([video], 'video'),
      integration
    );
    expect(result).toMatchObject({ status: 'success', postId: 'fb-clip' });
    expect(requests).toHaveLength(1);
    expect(new URL(requests[0].url).pathname).toBe('/v27.0/account/videos');
    expect(reelRequests(requests)).toHaveLength(0);
  });

  it('fails a finish that errored when the status does not prove publication', async () => {
    const error = { error: { code: 1, message: 'unknown error' } };
    const requests = platform(
      host,
      startReel(),
      uploadReel,
      videoReady('ready'),
      videoReady('ready'),
      ['account/video_reels', error, 500],
      ['fb-reel', { status: { publishing_phase: { publish_status: 'draft' } } }]
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );
    const confirmed = await confirmReelPublish(submission.pendingData);

    // the 5xx may have published, but the status says draft: keep failing
    await expect(
      provider.finalizePost('token', confirmed, integration)
    ).rejects.toThrow();

    const finishCalls = reelRequests(requests).filter(
      (request) => params(request).upload_phase === 'finish'
    );
    expect(finishCalls).toHaveLength(1);

    // a 500 is retryable for idempotent calls; publishing the Reel is not,
    // so the finish went out exactly once.
  });

  it('completes a Reel whose finish answered a 5xx but is already published', async () => {
    const error = { error: { code: 1, message: 'unknown error' } };
    const requests = platform(
      host,
      startReel(),
      uploadReel,
      videoReady('ready'),
      videoReady('ready'),
      ['account/video_reels', error, 500],
      [
        'fb-reel',
        { status: { publishing_phase: { publish_status: 'published' } } },
      ]
    );

    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video], 'reel'),
      integration
    );
    const confirmed = await confirmReelPublish(submission.pendingData);

    await expect(
      provider.finalizePost('token', confirmed, integration)
    ).resolves.toMatchObject({
      status: 'completed',
      postId: 'fb-reel',
      releaseURL: 'https://www.facebook.com/reel/fb-reel',
    });

    expect(
      reelRequests(requests).filter(
        (request) => params(request).upload_phase === 'finish'
      )
    ).toHaveLength(1);
  });
});

describe('Facebook Reel collaborators', () => {
  const provider = new FacebookProvider();
  const host = 'graph.facebook.com';
  const uploadUrl = 'https://rupload.facebook.com/video/fb-reel';

  const collaborators = [
    { id: '820882001277849', name: 'Coca-Cola (United States)' },
    { id: '11081890741' },
  ];

  // Stateful fake of the Reel endpoints and the video collaborators edge.
  const statefulReel = (
    options: {
      lostInvite?: string;
      rejectInvite?: { target: string; status: number; body: unknown };
      lostReadStatus?: number;
    } = {}
  ) => {
    const requests: Request[] = [];
    const invited = new Set<string>();
    let lostInvite = options.lostInvite;
    let readStatus: number | undefined;

    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        requests.push(request);

        if (url.hostname === 'rupload.facebook.com') {
          return Response.json({ success: true });
        }

        if (url.pathname === '/v27.0/account/video_reels') {
          if (url.searchParams.get('upload_phase') === 'start') {
            return Response.json({
              video_id: 'fb-reel',
              upload_url: uploadUrl,
            });
          }
          return Response.json({ success: true });
        }

        if (url.pathname === '/v27.0/fb-reel/collaborators') {
          if (request.method === 'GET') {
            if (readStatus) {
              return Response.json(
                { error: { code: 10, message: 'read unavailable' } },
                { status: readStatus }
              );
            }
            return Response.json({
              data: [...invited].map((id) => ({
                id,
                invite_status: 'Pending',
              })),
            });
          }

          const target = url.searchParams.get('target_id')!;
          if (options.rejectInvite?.target === target) {
            return Response.json(options.rejectInvite.body, {
              status: options.rejectInvite.status,
            });
          }
          invited.add(target);
          if (lostInvite === target) {
            lostInvite = undefined;
            if (options.lostReadStatus) {
              readStatus = options.lostReadStatus;
            }
            throw new TypeError('fetch failed');
          }
          return Response.json({ collaborator_id: target });
        }

        if (url.pathname === '/v27.0/fb-reel') {
          return Response.json({ status: { video_status: 'ready' } });
        }

        throw new Error(`Unexpected request ${request.method} ${request.url}`);
      }
    );

    const collaboratorRequests = (method: string) =>
      requests.filter(
        (request) =>
          new URL(request.url).pathname === '/v27.0/fb-reel/collaborators' &&
          request.method === method
      );

    return {
      requests,
      invited,
      invitePosts: () => collaboratorRequests('POST'),
      collaboratorReads: () => collaboratorRequests('GET'),
      finishPosts: () =>
        requests.filter(
          (request) =>
            new URL(request.url).pathname === '/v27.0/account/video_reels' &&
            new URL(request.url).searchParams.get('upload_phase') === 'finish'
        ),
    };
  };

  // Drives the check -> finalize handshake like the post workflow, including
  // its decision to retry after a finalize activity fails.
  const drive = async (pendingData: any, tolerateFinalizeErrors = 0) => {
    let current = pendingData;
    let failures = 0;
    for (let step = 0; step < 40; step++) {
      const check = await provider.checkPostStatus(
        'token',
        current,
        integration
      );
      if (check.status === 'completed') return check;
      current = check.pendingData;
      if (check.status === 'ready') {
        try {
          const finalized = await provider.finalizePost(
            'token',
            current,
            integration
          );
          if (finalized.status === 'completed') return finalized;
          current = finalized.pendingData;
        } catch (err) {
          if (failures++ >= tolerateFinalizeErrors) throw err;
        }
      }
    }
    throw new Error('The Reel lifecycle did not settle');
  };

  const submit = (settings: Record<string, unknown>) =>
    provider.postPending(
      'account',
      'token',
      post([video], 'reel', settings),
      integration
    );

  it('invites every selected Page to the uploaded video before the finish', async () => {
    const fake = statefulReel();
    const [submission] = await submit({ collaborators });

    expect(submission.pendingData.collaborators).toEqual([
      '820882001277849',
      '11081890741',
    ]);

    const completed = await drive(submission.pendingData);
    expect(completed).toMatchObject({
      status: 'completed',
      postId: 'fb-reel',
      releaseURL: 'https://www.facebook.com/reel/fb-reel',
    });

    const invites = fake.invitePosts();
    expect(invites.map((request) => params(request).target_id)).toEqual([
      '820882001277849',
      '11081890741',
    ]);
    for (const request of invites) {
      const url = new URL(request.url);
      expect(url.pathname).toBe('/v27.0/fb-reel/collaborators');
      expect(params(request).access_token).toBe('token');
    }

    const finish = fake.finishPosts();
    expect(finish).toHaveLength(1);
    expect(params(finish[0]).video_id).toBe('fb-reel');
    expect(fake.requests.indexOf(finish[0])).toBeGreaterThan(
      fake.requests.indexOf(invites[1])
    );

    // a successful invitation is never read back: the read only runs after a
    // failed request, so no acceptance-edge query is needed here
    expect(fake.collaboratorReads()).toHaveLength(0);
  });

  it('resumes after partial progress without inviting a recorded target again', async () => {
    const fake = statefulReel();
    const [submission] = await submit({ collaborators });

    // A previous attempt recorded the first invitation in pending data.
    const resumed = {
      ...submission.pendingData,
      invited: ['820882001277849'],
    };
    const completed = await drive(resumed);

    expect(completed.status).toBe('completed');
    expect(
      fake.invitePosts().map((request) => params(request).target_id)
    ).toEqual(['11081890741']);
    expect(fake.finishPosts()).toHaveLength(1);
  });

  it('reads back a lost invitation response instead of sending it again', async () => {
    const fake = statefulReel({ lostInvite: '820882001277849' });
    const [submission] = await submit({ collaborators });

    const completed = await drive(submission.pendingData, 1);

    expect(completed.status).toBe('completed');
    // the lost invitation was recorded by Meta; the read-back proves it and
    // the provider never posts a duplicate
    expect(fake.collaboratorReads()).toHaveLength(1);
    expect(params(fake.collaboratorReads()[0]).fields.split(',')).toContain(
      'id'
    );
    expect(
      fake.invitePosts().map((request) => params(request).target_id)
    ).toEqual(['820882001277849', '11081890741']);
    expect(fake.finishPosts()).toHaveLength(1);
  });

  it('stops with an uncertain-result failure when a lost invitation cannot be read back', async () => {
    const fake = statefulReel({
      lostInvite: '820882001277849',
      lostReadStatus: 403,
    });
    const [submission] = await submit({ collaborators });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(
        /could not confirm the collaborator invitation/i
      ),
    });

    // only the lost attempt was sent; the second target was never invited
    expect(fake.invitePosts()).toHaveLength(1);
    expect(fake.finishPosts()).toHaveLength(0);
  });

  it('fails the publication before the finish when an invitation is rejected', async () => {
    const fake = statefulReel({
      rejectInvite: {
        target: '11081890741',
        status: 403,
        body: {
          error: { code: 200, message: 'Permissions error (#200)' },
        },
      },
    });
    const [submission] = await submit({ collaborators });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(/missing permissions/i),
      details: [expect.objectContaining({ outcome: 'rejected' })],
    });

    // the first invitation went out, nothing is published
    expect(
      fake.invitePosts().map((request) => params(request).target_id)
    ).toEqual(['820882001277849', '11081890741']);
    expect(fake.finishPosts()).toHaveLength(0);
  });

  it('reports an exhausted invitation quota separately from a permission error', async () => {
    statefulReel({
      rejectInvite: {
        target: '820882001277849',
        status: 400,
        body: {
          error: {
            code: 368,
            message:
              'You have reached the collaborator invitation limit for this Page',
          },
        },
      },
    });
    const [submission] = await submit({ collaborators });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(/ten collaborator invitations/i),
    });
  });

  it('reports an invalid collaborator target_id with the failing Page ID', async () => {
    const fake = statefulReel({
      rejectInvite: {
        target: '11081890741',
        status: 400,
        body: {
          error: {
            code: 100,
            message: 'Invalid parameter',
            error_data: { blame_field_specs: [['target_id']] },
          },
        },
      },
    });
    const [submission] = await submit({ collaborators });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(
        /invalid facebook collaborator page id \(11081890741\)/i
      ),
      code: 'INVALID_COLLABORATOR_ID',
      details: [
        expect.objectContaining({
          outcome: 'rejected',
          code: 'INVALID_COLLABORATOR_ID',
          providerCode: 100,
          httpStatus: 400,
          json: expect.stringContaining('target_id'),
        }),
      ],
    });
    expect(fake.finishPosts()).toHaveLength(0);
  });

  it('surfaces the failing collaborator Page ID on an unmapped 400 rejection instead of Unknown Error', async () => {
    const fake = statefulReel({
      rejectInvite: {
        target: '820882001277849',
        status: 400,
        body: {
          error: {
            code: 100,
            message: 'Target cannot be added',
          },
        },
      },
    });
    const [submission] = await submit({ collaborators });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(/could not invite.*820882001277849/i),
      details: [expect.objectContaining({ outcome: 'rejected' })],
    });
    expect(fake.finishPosts()).toHaveLength(0);
  });

  it('does not invite anyone when no collaborator is selected', async () => {
    const fake = statefulReel();
    const [submission] = await submit({});

    expect(submission.pendingData).not.toHaveProperty('collaborators');
    const completed = await drive(submission.pendingData);

    expect(completed.status).toBe('completed');
    expect(fake.invitePosts()).toHaveLength(0);
    expect(fake.collaboratorReads()).toHaveLength(0);
    expect(fake.finishPosts()).toHaveLength(1);
  });
});

describe('Facebook ordinary Video options', () => {
  const provider = new FacebookProvider();
  const host = 'graph.facebook.com';

  const collaborators = [
    { id: '820882001277849', name: 'Coca-Cola (United States)' },
    { id: '11081890741' },
  ];
  const location = {
    id: '153817204635459',
    name: 'Empire State Building',
    address: '20 W34th St, New York, NY',
  };

  // Stateful fake of the ordinary /videos upload, the video collaborators
  // edge and the associated Page post update. The video is created exactly
  // once; everything after it must reuse the id from the pending data.
  const statefulVideo = (
    options: {
      postId?: string | null;
      lostInvite?: string;
      rejectInvite?: { target: string; status: number; body: unknown };
      rejectPlace?: { status: number; body: unknown };
    } = {}
  ) => {
    const requests: Request[] = [];
    const invited = new Set<string>();
    let lostInvite = options.lostInvite;

    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        requests.push(request);

        if (
          url.pathname === '/v27.0/account/videos' &&
          request.method === 'POST'
        ) {
          return Response.json({
            id: 'fb-video',
            permalink_url: 'https://www.facebook.com/posts/fb-video',
          });
        }

        if (url.pathname === '/v27.0/fb-video' && request.method === 'GET') {
          if (url.searchParams.get('fields') === 'status') {
            return Response.json({ status: { video_status: 'ready' } });
          }
          return Response.json(
            options.postId === null
              ? {}
              : { post_id: options.postId ?? 'account_123' }
          );
        }

        if (url.pathname === '/v27.0/fb-video/collaborators') {
          if (request.method === 'GET') {
            return Response.json({
              data: [...invited].map((id) => ({
                collaborator_id: id,
                status: 'Pending',
              })),
            });
          }

          const target = url.searchParams.get('target_id')!;
          if (options.rejectInvite?.target === target) {
            return Response.json(options.rejectInvite.body, {
              status: options.rejectInvite.status,
            });
          }
          invited.add(target);
          if (lostInvite === target) {
            lostInvite = undefined;
            throw new TypeError('fetch failed');
          }
          return Response.json({ collaborator_id: target });
        }

        if (
          url.pathname === '/v27.0/account_123' &&
          request.method === 'POST'
        ) {
          if (options.rejectPlace) {
            return Response.json(options.rejectPlace.body, {
              status: options.rejectPlace.status,
            });
          }
          return Response.json({ success: true });
        }

        throw new Error(`Unexpected request ${request.method} ${request.url}`);
      }
    );

    return {
      requests,
      invited,
      videoPosts: () =>
        requests.filter(
          (request) =>
            request.method === 'POST' &&
            /\/v2[57]\.0\/account\/videos$/.test(new URL(request.url).pathname)
        ),
      invitePosts: () =>
        requests.filter(
          (request) =>
            new URL(request.url).pathname === '/v27.0/fb-video/collaborators' &&
            request.method === 'POST'
        ),
      collaboratorReads: () =>
        requests.filter(
          (request) =>
            new URL(request.url).pathname === '/v27.0/fb-video/collaborators' &&
            request.method === 'GET'
        ),
      postIdReads: () =>
        requests.filter(
          (request) =>
            new URL(request.url).pathname === '/v27.0/fb-video' &&
            request.method === 'GET'
        ),
      placeUpdates: () =>
        requests.filter(
          (request) =>
            new URL(request.url).pathname === '/v27.0/account_123' &&
            request.method === 'POST'
        ),
    };
  };

  // Drives the check -> finalize handshake like the post workflow, including
  // its decision to retry after a finalize activity fails.
  const drive = async (pendingData: any, tolerateFinalizeErrors = 0) => {
    let current = pendingData;
    let failures = 0;
    for (let step = 0; step < 40; step++) {
      const check = await provider.checkPostStatus(
        'token',
        current,
        integration
      );
      if (check.status === 'completed') return check;
      current = check.pendingData;
      if (check.status === 'ready') {
        try {
          const finalized = await provider.finalizePost(
            'token',
            current,
            integration
          );
          if (finalized.status === 'completed') return finalized;
          current = finalized.pendingData;
        } catch (err) {
          if (failures++ >= tolerateFinalizeErrors) throw err;
        }
      }
    }
    throw new Error('The video lifecycle did not settle');
  };

  const submit = (settings: Record<string, unknown> = {}) =>
    provider.postPending(
      'account',
      'token',
      post([video], 'video', settings),
      integration
    );

  it('omits AI disclosure at video creation and applies it on the associated Page post after processing', async () => {
    const fake = statefulVideo();
    const [submission] = await submit({
      made_with_ai: true,
      title: 'Summer cut',
    });

    expect(submission).toMatchObject({
      status: 'pending',
      pendingData: {
        postType: 'video',
        videoId: 'fb-video',
        madeWithAi: true,
      },
    });
    const creation = fake.videoPosts();
    expect(creation).toHaveLength(1);
    expect(new URL(creation[0].url).pathname).toBe('/v27.0/account/videos');
    expect(await creation[0].json()).toEqual({
      file_url: video.path,
      description: 'Our new collection',
      title: 'Summer cut',
      published: true,
    });

    const completed = await drive(submission.pendingData);
    expect(completed).toEqual({
      status: 'completed',
      postId: 'fb-video',
      releaseURL: 'https://www.facebook.com/reel/fb-video',
    });
    const aiUpdates = fake.placeUpdates();
    expect(aiUpdates).toHaveLength(1);
    expect(await aiUpdates[0].json()).toEqual({ is_ai_generated: true });

    // ordinary Video stays on /videos, never the Reel interface
    expect(fake.requests.some((r) => /video_reels/.test(r.url))).toBe(false);
  });

  it('leaves the AI parameter off an unchecked video', async () => {
    const fake = statefulVideo();
    const [result] = await submit({ title: 'Summer cut' });

    expect(result).toMatchObject({ status: 'success', postId: 'fb-video' });
    const creation = fake.videoPosts();
    expect(creation).toHaveLength(1);
    expect(new URL(creation[0].url).pathname).toBe('/v27.0/account/videos');
    const body = await creation[0].json();
    expect(body).toMatchObject({
      file_url: video.path,
      description: 'Our new collection',
      title: 'Summer cut',
      published: true,
    });
    expect(body).not.toHaveProperty('is_ai_generated');
  });

  it('invites each selected collaborator to the video, then applies location to its Page post', async () => {
    const fake = statefulVideo();
    const [submission] = await submit({ collaborators, location });

    expect(submission).toMatchObject({
      status: 'pending',
      pendingData: {
        postType: 'video',
        videoId: 'fb-video',
        releaseURL: 'https://www.facebook.com/reel/fb-video',
        place: location.id,
        collaborators: ['820882001277849', '11081890741'],
      },
    });

    const completed = await drive(submission.pendingData);
    expect(completed).toEqual({
      status: 'completed',
      postId: 'fb-video',
      releaseURL: 'https://www.facebook.com/reel/fb-video',
    });

    // the video is uploaded exactly once
    expect(fake.videoPosts()).toHaveLength(1);

    // every collaborator is invited once, with the video id
    const invites = fake.invitePosts();
    expect(invites.map((request) => params(request).target_id)).toEqual([
      '820882001277849',
      '11081890741',
    ]);
    for (const request of invites) {
      expect(new URL(request.url).pathname).toBe(
        '/v27.0/fb-video/collaborators'
      );
    }

    // location reads the video's post_id, then updates place on that PagePost
    expect(fake.postIdReads()).toHaveLength(1);
    expect(params(fake.postIdReads()[0]).fields).toBe('post_id');
    const placeUpdates = fake.placeUpdates();
    expect(placeUpdates).toHaveLength(1);
    const placeBody = await placeUpdates[0].json();
    expect(placeBody).toEqual({ place: location.id });
    expect(JSON.stringify(placeBody)).not.toContain(location.name);

    // invitations happen before the associated Page post is updated
    expect(fake.requests.indexOf(invites[1])).toBeLessThan(
      fake.requests.indexOf(placeUpdates[0])
    );
  });

  it('resumes after partial progress without re-inviting or re-uploading', async () => {
    const fake = statefulVideo();
    const [submission] = await submit({ collaborators, location });

    const resumed = {
      ...submission.pendingData,
      invited: ['820882001277849'],
    };
    const completed = await drive(resumed);

    expect(completed.status).toBe('completed');
    expect(
      fake.invitePosts().map((request) => params(request).target_id)
    ).toEqual(['11081890741']);
    expect(fake.videoPosts()).toHaveLength(1);
    expect(fake.placeUpdates()).toHaveLength(1);
  });

  it('reads back a lost invitation response instead of inviting the Page again', async () => {
    const fake = statefulVideo({ lostInvite: '820882001277849' });
    const [submission] = await submit({ collaborators });

    const completed = await drive(submission.pendingData, 1);

    expect(completed.status).toBe('completed');
    expect(
      fake.invitePosts().map((request) => params(request).target_id)
    ).toEqual(['820882001277849', '11081890741']);
    expect(fake.videoPosts()).toHaveLength(1);
  });

  it('fails the publication with a missing post_id after the video is live', async () => {
    const fake = statefulVideo({ postId: null });
    const [submission] = await submit({ location });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'published_with_error',
      postDbId: 'scheduled',
      releaseId: 'fb-video',
      releaseURL: 'https://www.facebook.com/reel/fb-video',
      message: expect.stringMatching(/post_id/i),
      details: [
        expect.objectContaining({
          displayMessage: expect.stringMatching(/post_id/i),
        }),
      ],
    });

    // no compound id is fabricated, no place update is attempted
    expect(fake.placeUpdates()).toHaveLength(0);
    expect(fake.videoPosts()).toHaveLength(1);
  });

  it('retains unmapped diagnostics privately while giving the publisher a safe summary', async () => {
    const fake = statefulVideo({
      rejectPlace: {
        status: 400,
        body: { error: { code: 9876, message: 'internal platform details' } },
      },
    });
    const [submission] = await submit({ location });
    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'published_with_error',
      details: [
        expect.objectContaining({
          json: expect.stringContaining('internal platform details'),
          displayMessage:
            'Facebook published the video but a follow-up step failed. Check the published content before trying again.',
        }),
      ],
    });
    expect(fake.videoPosts()).toHaveLength(1);
  });

  it('preserves the published video when a follow-up invitation fails', async () => {
    const fake = statefulVideo({
      rejectInvite: {
        target: '820882001277849',
        status: 403,
        body: {
          error: { code: 200, message: 'Permissions error (#200)' },
        },
      },
    });
    const [submission] = await submit({ collaborators, location });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'published_with_error',
      releaseId: 'fb-video',
      releaseURL: 'https://www.facebook.com/reel/fb-video',
      message: expect.stringMatching(/missing permissions/i),
    });

    // the video was never uploaded again, and nothing after the rejection ran
    expect(fake.videoPosts()).toHaveLength(1);
    expect(fake.invitePosts()).toHaveLength(1);
    expect(fake.placeUpdates()).toHaveLength(0);
  });

  it.each([
    [503, 100, 'Invalid place parameter', /temporarily unavailable/i],
    [502, 1, 'Bad Gateway', /temporarily unavailable/i],
    [400, 200, 'Denied', /missing permissions/i],
    [400, 4, 'Too many requests', /limit/i],
  ] as const)(
    'keeps the real cause when updating a live video (%i, code %i)',
    async (status, code, message, expected) => {
      const fake = statefulVideo({
        rejectPlace: { status, body: { error: { code, message } } },
      });
      const [submission] = await submit({ location });
      await expect(drive(submission.pendingData)).rejects.toMatchObject({
        type: 'published_with_error',
        releaseId: 'fb-video',
        message: expect.stringMatching(expected),
      });
      expect(fake.videoPosts()).toHaveLength(1);
    }
  );

  it('keeps an exhausted HTTP 500 retry on the place update distinct from a bad Page ID', async () => {
    vi.useFakeTimers();
    const fake = statefulVideo({
      rejectPlace: {
        status: 500,
        body: { error: { code: 1, message: 'Unknown' } },
      },
    });
    const [submission] = await submit({ location });
    const result = expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'published_with_error',
      releaseId: 'fb-video',
      details: [
        expect.objectContaining({
          code: 'SERVICE_UNAVAILABLE',
          httpStatus: 500,
          displayMessage: expect.stringMatching(/temporarily unavailable/i),
        }),
      ],
    });
    await vi.runAllTimersAsync();
    await result;
    expect(fake.videoPosts()).toHaveLength(1);
    expect(fake.placeUpdates()).toHaveLength(4);
  });

  it('preserves the published video when the location update fails', async () => {
    const fake = statefulVideo({
      rejectPlace: {
        status: 400,
        body: { error: { code: 100, message: 'Invalid place parameter' } },
      },
    });
    const [submission] = await submit({ collaborators, location });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'published_with_error',
      releaseId: 'fb-video',
      releaseURL: 'https://www.facebook.com/reel/fb-video',
      message: expect.stringMatching(
        /invalid facebook location id \(153817204635459\)/i
      ),
    });

    expect(fake.videoPosts()).toHaveLength(1);
    expect(fake.placeUpdates()).toHaveLength(1);
  });

  it('surfaces the failing Location ID on an unmapped 400 rejection during ordinary Video place update', async () => {
    const fake = statefulVideo({
      rejectPlace: {
        status: 400,
        body: { error: { code: 100, message: 'Unsupported place object' } },
      },
    });
    const [submission] = await submit({ location });

    await expect(drive(submission.pendingData)).rejects.toMatchObject({
      type: 'published_with_error',
      releaseId: 'fb-video',
      releaseURL: 'https://www.facebook.com/reel/fb-video',
      message: expect.stringMatching(/could not set.*153817204635459/i),
    });
    expect(fake.videoPosts()).toHaveLength(1);
    expect(fake.placeUpdates()).toHaveLength(1);
  });

  it('does not create a pending lifecycle when no follow-up is selected', async () => {
    const fake = statefulVideo();
    const [submission] = await submit({ title: 'Summer cut' });

    expect(submission).toMatchObject({
      status: 'success',
      postId: 'fb-video',
      releaseURL: 'https://www.facebook.com/reel/fb-video',
    });
    expect(fake.invitePosts()).toHaveLength(0);
    expect(fake.postIdReads()).toHaveLength(0);
    expect(fake.placeUpdates()).toHaveLength(0);
  });
});

describe('Facebook video Story options and collaborators', () => {
  const provider = new FacebookProvider();
  const host = 'graph.facebook.com';
  const secondVideo: MediaContent = {
    type: 'video',
    path: `${blobBase}/second+clip.MP4`,
  };

  const location = {
    id: '153817204635459',
    name: 'Empire State Building',
    address: '20 W34th St, New York, NY',
  };
  const collaborators = [
    { id: '820882001277849', name: 'Coca-Cola (United States)' },
    { id: '11081890741' },
  ];

  // Stateful fake of the Story upload/finish endpoints and the video
  // collaborators edge. Video IDs never equal photo IDs, so tests can prove
  // which identity reached the collaborator edge.
  const statefulStory = (
    options: {
      rejectInvite?: { target: string; status: number; body: unknown };
      rejectFinish?: { status: number; body: unknown };
      rejectFinishAfter?: number;
      lostFinish?: boolean;
    } = {}
  ) => {
    const requests: Request[] = [];
    const invited = new Map<string, Set<string>>();
    let videoCount = 0;
    let photoCount = 0;
    let finishCount = 0;

    const targetsFor = (videoId: string) => {
      if (!invited.has(videoId)) invited.set(videoId, new Set());
      return invited.get(videoId)!;
    };

    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        requests.push(request);

        if (url.hostname === 'rupload.facebook.com') {
          return Response.json({ success: true });
        }

        if (
          url.pathname === '/v27.0/account/video_stories' &&
          url.searchParams.get('upload_phase') === 'start'
        ) {
          const videoId = `fb-story-${videoCount++}`;
          return Response.json({
            video_id: videoId,
            upload_url: `https://rupload.facebook.com/video/${videoId}`,
          });
        }

        if (
          url.pathname === '/v27.0/account/video_stories' &&
          url.searchParams.get('upload_phase') === 'finish'
        ) {
          finishCount++;
          if (
            options.rejectFinishAfter != null &&
            finishCount > options.rejectFinishAfter
          ) {
            return Response.json(
              options.rejectFinish?.body ?? {
                error: { code: 100, message: 'Invalid parameter' },
              },
              { status: options.rejectFinish?.status ?? 400 }
            );
          }
          if (options.rejectFinish && options.rejectFinishAfter == null) {
            return Response.json(options.rejectFinish.body, {
              status: options.rejectFinish.status,
            });
          }
          if (options.lostFinish) {
            throw new TypeError('fetch failed');
          }
          return Response.json({
            post_id: `story-post-${url.searchParams.get('video_id')}`,
          });
        }

        if (url.pathname === '/v27.0/account/photos') {
          return Response.json({ id: `story-photo-${photoCount++}` });
        }

        if (url.pathname === '/v27.0/account/photo_stories') {
          return Response.json({
            post_id: `story-post-${url.searchParams.get('photo_id')}`,
          });
        }

        const collaboratorPath = url.pathname.match(
          /^\/v27\.0\/([^/]+)\/collaborators$/
        );
        if (collaboratorPath) {
          const videoId = collaboratorPath[1];
          if (request.method === 'GET') {
            return Response.json({
              data: [...targetsFor(videoId)].map((id) => ({
                collaborator_id: id,
                status: 'Pending',
              })),
            });
          }
          const target = url.searchParams.get('target_id')!;
          if (options.rejectInvite && options.rejectInvite.target === target) {
            return Response.json(options.rejectInvite.body, {
              status: options.rejectInvite.status,
            });
          }
          targetsFor(videoId).add(target);
          return Response.json({ collaborator_id: target });
        }

        if (
          request.method === 'POST' &&
          /^\/v27\.0\/story-post-[^/]+$/.test(url.pathname)
        ) {
          return Response.json({ success: true });
        }

        if (
          request.method === 'GET' &&
          /^\/v27\.0\/fb-story-\d+$/.test(url.pathname)
        ) {
          return Response.json({ status: { video_status: 'ready' } });
        }

        throw new Error(`Unexpected request ${request.method} ${request.url}`);
      }
    );

    const path = (request: Request) => new URL(request.url).pathname;
    return {
      requests,
      invited,
      uploads: () =>
        requests.filter(
          (request) => new URL(request.url).hostname === 'rupload.facebook.com'
        ),
      photoStories: () =>
        requests.filter(
          (request) => path(request) === '/v27.0/account/photo_stories'
        ),
      collaboratorRequests: () =>
        requests.filter((request) => /\/collaborators$/.test(path(request))),
      invitePosts: () =>
        requests.filter(
          (request) =>
            /\/collaborators$/.test(path(request)) && request.method === 'POST'
        ),
      finishPosts: () =>
        requests.filter(
          (request) =>
            /^\/v2[57]\.0\/account\/video_stories$/.test(path(request)) &&
            new URL(request.url).searchParams.get('upload_phase') === 'finish'
        ),
    };
  };

  // Drives the same check -> finalize handshake the post workflow runs.
  const driveStory = async (pendingData: any, tolerateFinalizeErrors = 0) => {
    let current = pendingData;
    let failures = 0;
    for (let step = 0; step < 40; step++) {
      const check = await provider.checkPostStatus(
        'token',
        current,
        integration
      );
      if (check.status === 'completed') return check;
      current = check.pendingData;
      if (check.status === 'ready') {
        try {
          const finalized = await provider.finalizePost(
            'token',
            current,
            integration
          );
          if (finalized.status === 'completed') return finalized;
          current = finalized.pendingData;
        } catch (err) {
          if (failures++ >= tolerateFinalizeErrors) throw err;
        }
      }
    }
    throw new Error('The video Story lifecycle did not settle');
  };

  const submitVideoStory = (settings: Record<string, unknown>) =>
    provider.postPending(
      'account',
      'token',
      post([video], 'story', settings),
      integration
    );

  it('keeps a photo-only Story away from the collaborator edge even when collaborators were selected', async () => {
    const fake = statefulStory();
    const [submission] = await provider.postPending(
      'account',
      'token',
      post([photo], 'story', { collaborators }),
      integration
    );

    // the photo-only Story carries no invitation list at all
    expect(submission.pendingData).not.toHaveProperty('collaborators');

    const completed = await driveStory(submission.pendingData);
    expect(completed.status).toBe('completed');
    expect(fake.collaboratorRequests()).toHaveLength(0);
    expect(fake.photoStories()).toHaveLength(1);
  });

  it('sends the video Story finish without the optional parameters when none are selected', async () => {
    const fake = statefulStory();
    const [submission] = await submitVideoStory({});

    const completed = await driveStory(submission.pendingData);
    expect(completed.status).toBe('completed');

    const finish = fake.finishPosts();
    expect(finish).toHaveLength(1);
    const finishUrl = new URL(finish[0].url);
    // No AI disclosure or place is being sent: the finish is the shared
    // version with neither parameter attached.
    expect(finishUrl.pathname).toBe('/v27.0/account/video_stories');
    expect(finishUrl.searchParams.has('is_ai_generated')).toBe(false);
    expect(finishUrl.searchParams.has('place')).toBe(false);
  });

  it('sends AI disclosure and place at the finish and invites collaborators through the item video ID', async () => {
    const fake = statefulStory();
    const [submission] = await submitVideoStory({
      made_with_ai: true,
      location,
      collaborators,
    });

    expect(submission).toMatchObject({
      status: 'pending',
      pendingData: {
        postType: 'story',
        items: [{ kind: 'video', mediaId: 'fb-story-0' }],
        publishedCount: 0,
      },
    });

    const completed = await driveStory(submission.pendingData);
    expect(completed).toMatchObject({
      status: 'completed',
      postId: 'story-post-fb-story-0',
      releaseURL: 'https://www.facebook.com/stories/story-post-fb-story-0',
    });

    // the invitation uses the item's own video ID, never a photo or post ID
    const invites = fake.invitePosts();
    expect(invites.map((request) => params(request).target_id)).toEqual([
      '820882001277849',
      '11081890741',
    ]);
    for (const request of invites) {
      expect(new URL(request.url).pathname).toBe(
        '/v27.0/fb-story-0/collaborators'
      );
      expect(params(request).access_token).toBe('token');
    }

    const finish = fake.finishPosts();
    expect(finish).toHaveLength(1);
    const finishUrl = new URL(finish[0].url);
    expect(finishUrl.pathname).toBe('/v27.0/account/video_stories');
    expect(Object.fromEntries(finishUrl.searchParams)).toMatchObject({
      upload_phase: 'finish',
      video_id: 'fb-story-0',
      is_ai_generated: 'true',
      place: location.id,
    });
    expect(
      JSON.stringify(Object.fromEntries(finishUrl.searchParams))
    ).not.toContain(location.name);

    // every invitation precedes the public finish, and the video upload is
    // never repeated by the pending handshake
    for (const invite of invites) {
      expect(fake.requests.indexOf(invite)).toBeLessThan(
        fake.requests.indexOf(finish[0])
      );
    }
    expect(fake.uploads()).toHaveLength(1);
    expect(fake.photoStories()).toHaveLength(0);
  });

  it('invites each video Story item through its own video ID at its own stage', async () => {
    const fake = statefulStory();
    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video, secondVideo], 'story', { collaborators }),
      integration
    );

    expect(
      (submission.pendingData as any).items.map((item: any) => item.mediaId)
    ).toEqual(['fb-story-0', 'fb-story-1']);

    const completed = await driveStory(submission.pendingData);
    expect(completed.status).toBe('completed');

    const invites = fake.invitePosts();
    expect(
      invites.map(
        (request) =>
          `${new URL(request.url).pathname}:${params(request).target_id}`
      )
    ).toEqual([
      '/v27.0/fb-story-0/collaborators:820882001277849',
      '/v27.0/fb-story-0/collaborators:11081890741',
      '/v27.0/fb-story-1/collaborators:820882001277849',
      '/v27.0/fb-story-1/collaborators:11081890741',
    ]);

    const finishes = fake.finishPosts();
    expect(finishes.map((request) => params(request).video_id)).toEqual([
      'fb-story-0',
      'fb-story-1',
    ]);

    // the second item is not invited until the first item is published
    const firstFinish = finishes[0];
    const secondItemInvite = invites.find((request) =>
      new URL(request.url).pathname.startsWith('/v27.0/fb-story-1/')
    )!;
    expect(fake.requests.indexOf(secondItemInvite)).toBeGreaterThan(
      fake.requests.indexOf(firstFinish)
    );
    expect(fake.uploads()).toHaveLength(2);
  });

  it('marks the Location error safe to show with the last live Story and keeps raw diagnostics private', async () => {
    const fake = statefulStory({
      rejectFinishAfter: 1,
      rejectFinish: {
        status: 400,
        body: {
          error: {
            code: 100,
            message: 'Param place must be a valid place tag ID',
            fbtrace_id: 'not-for-display',
          },
        },
      },
    });
    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video, secondVideo], 'story', { location }),
      integration
    );
    await expect(driveStory(submission.pendingData)).rejects.toMatchObject({
      type: 'published_with_error',
      releaseId: 'story-post-fb-story-0',
      details: [
        expect.objectContaining({
          displayMessage: expect.stringMatching(
            /published 1 of 2 story items.*invalid facebook location id/i
          ),
          code: 'INVALID_LOCATION_ID',
        }),
      ],
    });
    expect(fake.finishPosts()).toHaveLength(2);
  });

  it('preserves the items already published when a later Story item fails', async () => {
    const fake = statefulStory({ rejectFinishAfter: 1 });
    const [submission] = await provider.postPending(
      'account',
      'token',
      post([video, secondVideo], 'story'),
      integration
    );

    await expect(driveStory(submission.pendingData)).rejects.toMatchObject({
      type: 'published_with_error',
      message: expect.stringMatching(/published 1 of 2 story items/i),
      details: [
        expect.objectContaining({
          releaseId: 'story-post-fb-story-0',
          releaseURL: 'https://www.facebook.com/stories/story-post-fb-story-0',
        }),
      ],
    });

    // only the first item was published; the second finish was not replayed
    expect(fake.finishPosts()).toHaveLength(2);
  });

  it('never invites a photo Story item or substitutes its photo ID for a video ID', async () => {
    const fake = statefulStory();
    const [submission] = await provider.postPending(
      'account',
      'token',
      post([photo, video], 'story', {
        made_with_ai: true,
        location,
        collaborators,
      }),
      integration
    );

    expect((submission.pendingData as any).items).toEqual([
      { kind: 'photo', mediaId: 'story-photo-0' },
      { kind: 'video', mediaId: 'fb-story-0' },
    ]);

    const completed = await driveStory(submission.pendingData);
    expect(completed.status).toBe('completed');

    // only the video item reaches the collaborators edge, and always through
    // the uploaded video ID
    const collaboratorRequests = fake.collaboratorRequests();
    expect(collaboratorRequests.length).toBeGreaterThan(0);
    for (const request of collaboratorRequests) {
      expect(new URL(request.url).pathname).toBe(
        '/v27.0/fb-story-0/collaborators'
      );
    }
    expect(
      fake.requests.some((request) =>
        /story-photo-0\/collaborators/.test(request.url)
      )
    ).toBe(false);

    // the photo Story publishes through its own photo ID
    const photoStories = fake.photoStories();
    expect(photoStories).toHaveLength(1);
    expect(params(photoStories[0]).photo_id).toBe('story-photo-0');

    // the Photo upload carries the place, the video Story finish carries the
    // place and AI disclosure, and the photo Story gets the post-level AI edit
    const photoUpload = fake.requests.find(
      (request) => new URL(request.url).pathname === '/v27.0/account/photos'
    )!;
    expect(await photoUpload.json()).toMatchObject({ place: location.id });

    const finish = fake.finishPosts();
    expect(finish).toHaveLength(1);
    expect(params(finish[0])).toMatchObject({
      video_id: 'fb-story-0',
      is_ai_generated: 'true',
      place: location.id,
    });

    const aiUpdate = fake.requests.find(
      (request) =>
        new URL(request.url).pathname === '/v27.0/story-post-story-photo-0'
    )!;
    expect(await aiUpdate.json()).toEqual({ is_ai_generated: true });
  });

  it('resumes a partially published video Story without re-inviting a recorded target or republishing', async () => {
    const fake = statefulStory();

    // A previous run published the photo item and recorded the first target
    // on the video item's progress.
    const completed = await driveStory({
      postType: 'story',
      items: [
        { kind: 'photo', mediaId: 'story-photo-0' },
        { kind: 'video', mediaId: 'fb-story-0', invited: ['820882001277849'] },
      ],
      publishedCount: 1,
      lastPostId: 'story-post-story-photo-0',
      postDbId: 'scheduled',
      madeWithAi: false,
      place: location.id,
      collaborators: ['820882001277849', '11081890741'],
    });

    expect(completed.status).toBe('completed');
    expect(fake.photoStories()).toHaveLength(0);
    expect(
      fake.invitePosts().map((request) => params(request).target_id)
    ).toEqual(['11081890741']);
    expect(fake.finishPosts()).toHaveLength(1);
    expect(params(fake.finishPosts()[0]).video_id).toBe('fb-story-0');
  });

  it('fails before the public finish when an invitation is rejected', async () => {
    const fake = statefulStory({
      rejectInvite: {
        target: '11081890741',
        status: 403,
        body: {
          error: { code: 200, message: 'Permissions error (#200)' },
        },
      },
    });

    const [submission] = await submitVideoStory({ collaborators });

    await expect(driveStory(submission.pendingData)).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(/missing permissions/i),
      details: [expect.objectContaining({ outcome: 'rejected' })],
    });

    expect(
      fake.invitePosts().map((request) => params(request).target_id)
    ).toEqual(['820882001277849', '11081890741']);
    expect(fake.finishPosts()).toHaveLength(0);
  });

  it('fails a rejected video Story finish without dropping the selected options or retrying it', async () => {
    const fake = statefulStory({
      rejectFinish: {
        status: 400,
        body: { error: { code: 100, message: 'Invalid place parameter' } },
      },
    });

    const [submission] = await submitVideoStory({
      made_with_ai: true,
      location,
    });

    await expect(driveStory(submission.pendingData)).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(/invalid facebook location id/i),
      details: [expect.objectContaining({ outcome: 'rejected' })],
    });

    const finish = fake.finishPosts();
    expect(finish).toHaveLength(1);
    expect(params(finish[0])).toMatchObject({
      is_ai_generated: 'true',
      place: location.id,
    });
  });

  it('never replays a video Story finish whose response was lost', async () => {
    const fake = statefulStory({ lostFinish: true });
    const [submission] = await submitVideoStory({});

    await expect(driveStory(submission.pendingData, 1)).rejects.toMatchObject({
      message: expect.stringMatching(/may have already published/i),
    });

    expect(fake.finishPosts()).toHaveLength(1);
    expect(fake.uploads()).toHaveLength(1);
  });
});

describe('Threads Blob media', () => {
  const provider = new ThreadsProvider();
  const host = 'graph.threads.net';
  const mediaCases = [
    { attachment: photo, field: 'image_url', type: 'IMAGE' },
    { attachment: video, field: 'video_url', type: 'VIDEO' },
  ];

  it.each(mediaCases)(
    'accepts a single $type by URL',
    async ({ attachment, field, type }) => {
      const requests = platform(host, ['account/threads', { id: 'single' }]);
      const [result] = await provider.postPending(
        'account',
        'token',
        post([attachment]),
        integration
      );
      expect(result).toMatchObject({
        status: 'pending',
        pendingData: { containerId: 'single' },
      });
      expect(requests.map(params)).toEqual([
        expect.objectContaining({ [field]: attachment.path, media_type: type }),
      ]);
    }
  );

  it('links the accepted media children to a carousel and publishes the parent', async () => {
    const requests = platform(
      host,
      ['account/threads', { id: 'image-child' }],
      ['account/threads', { id: 'video-child' }],
      ['account/threads', { id: 'parent' }],
      ['account/threads_publish', { id: 'posted' }],
      ['posted', { permalink: 'https://www.threads.net/t/posted' }]
    );
    const [children] = await provider.postPending(
      'account',
      'token',
      post([photo, video]),
      integration
    );
    const parent = await provider.finalizePost(
      'token',
      children.pendingData,
      integration
    );
    if (parent.status !== 'pending')
      throw new Error('Expected the carousel container');
    const result = await provider.finalizePost(
      'token',
      parent.pendingData,
      integration
    );
    expect(result).toMatchObject({ status: 'completed', postId: 'posted' });
    expect(requests.map(params)).toEqual([
      expect.objectContaining({
        is_carousel_item: 'true',
        image_url: photo.path,
      }),
      expect.objectContaining({
        is_carousel_item: 'true',
        video_url: video.path,
      }),
      expect.objectContaining({
        media_type: 'CAROUSEL',
        children: 'image-child,video-child',
      }),
      expect.objectContaining({ creation_id: 'parent' }),
      expect.objectContaining({ fields: 'id,permalink' }),
    ]);
  });

  it.each(mediaCases)(
    'publishes a $type reply to the preceding comment',
    async ({ attachment, field, type }) => {
      vi.useFakeTimers();
      const requests = platform(
        host,
        ['account/threads', { id: 'reply-container' }],
        ['reply-container', { status: 'FINISHED' }],
        ['account/threads_publish', { id: 'reply' }],
        ['reply', { permalink: 'https://www.threads.net/t/reply' }]
      );
      const reply = provider.comment(
        'account',
        'original-post',
        'previous-comment',
        'token',
        post([attachment]),
        integration
      );
      await vi.runAllTimersAsync();
      const [result] = await reply;
      expect(result).toMatchObject({ status: 'success', postId: 'reply' });
      expect(requests).toHaveLength(4);
      expect(params(requests[0])).toMatchObject({
        [field]: attachment.path,
        reply_to_id: 'previous-comment',
        media_type: type,
      });
      expect(params(requests[2]).creation_id).toBe('reply-container');
    }
  );

  it('reports a rejected pull when checking an accepted container', async () => {
    const error = {
      status: 'ERROR',
      error_message: 'Image URL was inaccessible',
    };
    const requests = platform(
      host,
      ['account/threads', { id: 'processing' }],
      ['processing', error]
    );
    const [created] = await provider.postPending(
      'account',
      'token',
      post([photo]),
      integration
    );
    expect(created.status).toBe('pending');
    await expect(
      provider.checkPostStatus('token', created.pendingData, integration)
    ).rejects.toMatchObject(rejection(/Image URL was inaccessible/, error));
    expect(requests).toHaveLength(2);
    expect(params(requests[0]).image_url).toBe(photo.path);
  });
});

describe('Google Business Profile Blob media', () => {
  const provider = new GmbProvider();
  const account = 'accounts/12/locations/34';
  const host = 'mybusiness.googleapis.com';

  it('publishes a text update with one PHOTO sourceUrl', async () => {
    const name = account + '/localPosts/56';
    const requests = platform(host, [
      account + '/localPosts',
      { name, state: 'LIVE' },
    ]);
    const [result] = await provider.post(account, 'token', post([photo]));
    expect(result).toMatchObject({ status: 'success', postId: name });
    expect(requests).toHaveLength(1);
    expect(await requests[0].json()).toMatchObject({
      summary: 'Our new collection',
      media: [{ mediaFormat: 'PHOTO', sourceUrl: photo.path }],
    });
  });

  it('returns the Google error for an inaccessible sourceUrl', async () => {
    const error = {
      error: { status: 'INVALID_ARGUMENT', message: 'Invalid photo sourceUrl' },
    };
    const requests = platform(host, [account + '/localPosts', error, 400]);
    await expect(
      provider.post(account, 'token', post([photo]))
    ).rejects.toMatchObject(rejection(/check your post details/i, error));
    expect(requests).toHaveLength(1);
    expect((await requests[0].json()).media).toEqual([
      { mediaFormat: 'PHOTO', sourceUrl: photo.path },
    ]);
  });

  it.each([
    { media: [photo, photo], error: /only have one image/ },
    { media: [video], error: /do not support video/ },
  ])(
    'rejects unsupported attachments before sending: $error',
    async ({ media, error }) => {
      const requests = platform(host);
      await expect(
        provider.post(account, 'token', post(media))
      ).rejects.toThrow(error);
      expect(requests).toHaveLength(0);
    }
  );
});
