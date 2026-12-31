import 'reflect-metadata';
import { tikTokRead } from './fixtures/tiktok-creator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TiktokProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.provider';
import { TiktokBusinessProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.business.provider';

/**
 * Tickets 10 + 11 + 21: one `made_with_ai` setting drives the AI label of both
 * TikTok providers, the platform HTTP boundary shows where it lands, and the
 * deprecated `video_made_with_ai` field is gone from the settings contract.
 * Pre-upgrade `is_ai_generated` remains honored when `made_with_ai` is absent.
 *
 * Matrix pinned here:
 * - legacy video DIRECT_POST -> post_info.is_aigc
 * - legacy photo DIRECT_POST / MEDIA_UPLOAD -> top-level is_aigc
 * - legacy video UPLOAD -> nothing
 * - Business video DIRECT_POST -> post_info.is_ai_generated (+ location)
 * - Business video UPLOAD/draft -> neither AI nor location
 * - Business photo DIRECT_POST -> top-level is_ai_generated (+ location)
 * - Business photo UPLOAD/draft -> top-level is_ai_generated, no location
 * Only `true` is sent; `false` and `undefined` are omitted.
 */

type RecordedCall = {
  url: string;
  method: string;
  body: any;
};

let calls: RecordedCall[] = [];

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const stubPlatform = (business: boolean) => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const read = !business && tikTokRead(url, init);
      if (read) return read;

      // mediaSize() HEADs remote videos before the init call.
      if (method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { 'content-length': '2048' },
        });
      }

      // TikTok Business photo drafts always request a random commercial track.
      if (url.includes('/discovery/cml/trending_list/')) {
        return json({ code: 0, data: { list: [] } });
      }

      calls.push({
        url,
        method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });

      return json(
        business
          ? { code: 0, data: { share_id: 'share-1' } }
          : { data: { publish_id: 'publish-1' } }
      );
    })
  );
};

const videoPost = (settings: Record<string, any>) => ({
  id: 'post-1',
  message: 'TikTok caption',
  settings,
  media: [{ type: 'video' as const, path: 'https://media.test/clip.mp4' }],
});

const photoPost = (settings: Record<string, any>) => ({
  id: 'post-1',
  message: 'TikTok caption',
  settings,
  media: [{ type: 'image' as const, path: 'https://media.test/photo.jpg' }],
});

const baseSettings = {
  audience_for: 'integration-1',
  privacy_level: 'PUBLIC_TO_EVERYONE',
  duet: false,
  stitch: false,
  comment: true,
  autoAddMusic: 'no',
  brand_content_toggle: false,
  brand_organic_toggle: false,
};

const publishLegacy = async (
  post: ReturnType<typeof videoPost> | ReturnType<typeof photoPost>
) => {
  stubPlatform(false);
  const provider = new TiktokProvider();
  const result = await provider.postPending(
    'post-1',
    'legacy-token',
    [post as any],
    { id: 'integration-1' } as any
  );
  expect(result[0].status).toBe('pending');
  expect(calls).toHaveLength(1);
  return calls[0];
};

const publishBusiness = async (
  post: ReturnType<typeof videoPost> | ReturnType<typeof photoPost>
) => {
  stubPlatform(true);
  const provider = new TiktokBusinessProvider();
  const result = await provider.postPending(
    'business-1',
    'business-token',
    [post as any],
    { id: 'integration-1' } as any
  );
  expect(result[0].status).toBe('pending');
  expect(calls).toHaveLength(1);
  return calls[0];
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('TikTok legacy AI disclosure', () => {
  it('sends post_info.is_aigc=true for a DIRECT_POST video', async () => {
    const call = await publishLegacy(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: true,
      })
    );

    expect(call.url).toContain('/video/init/');
    expect(call.body.post_info.is_aigc).toBe(true);
    expect(call.body.is_aigc).toBeUndefined();
  });

  it('omits the AI field for a DIRECT_POST video when the value is false or missing', async () => {
    const explicitlyFalse = await publishLegacy(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: false,
      })
    );
    expect(explicitlyFalse.body.post_info).not.toHaveProperty('is_aigc');

    const missing = await publishLegacy(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
      })
    );
    expect(missing.body.post_info).not.toHaveProperty('is_aigc');
  });

  it('never sends an AI field for an UPLOAD video', async () => {
    const call = await publishLegacy(
      videoPost({
        ...baseSettings,
        content_posting_method: 'UPLOAD',
        made_with_ai: true,
      })
    );

    expect(call.url).toContain('/inbox/video/init/');
    expect(call.body).not.toHaveProperty('post_info');
    expect(call.body).not.toHaveProperty('is_aigc');
  });

  it('sends the top-level is_aigc=true for a DIRECT_POST photo', async () => {
    const call = await publishLegacy(
      photoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: true,
      })
    );

    expect(call.url).toContain('/content/init/');
    expect(call.body.post_mode).toBe('DIRECT_POST');
    expect(call.body.is_aigc).toBe(true);
    expect(call.body.post_info).not.toHaveProperty('is_aigc');
  });

  it('sends the top-level is_aigc=true for a MEDIA_UPLOAD photo', async () => {
    const call = await publishLegacy(
      photoPost({
        ...baseSettings,
        content_posting_method: 'UPLOAD',
        made_with_ai: true,
      })
    );

    expect(call.body.post_mode).toBe('MEDIA_UPLOAD');
    expect(call.body.is_aigc).toBe(true);
  });

  it('omits the top-level is_aigc for a photo when the value is false or missing', async () => {
    const explicitlyFalse = await publishLegacy(
      photoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: false,
      })
    );
    expect(explicitlyFalse.body).not.toHaveProperty('is_aigc');

    const missing = await publishLegacy(
      photoPost({
        ...baseSettings,
        content_posting_method: 'UPLOAD',
      })
    );
    expect(missing.body).not.toHaveProperty('is_aigc');
  });

  it('honors pre-upgrade is_ai_generated when made_with_ai is absent, with made_with_ai taking precedence', async () => {
    const legacyVideo = await publishLegacy(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        is_ai_generated: true,
      })
    );
    expect(legacyVideo.body.post_info.is_aigc).toBe(true);

    const overriddenPhoto = await publishLegacy(
      photoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: false,
        is_ai_generated: true,
      })
    );
    expect(overriddenPhoto.body).not.toHaveProperty('is_aigc');
  });

  it('still publishes a pre-rename scheduled post that only has video_made_with_ai', async () => {
    const call = await publishLegacy(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        video_made_with_ai: true,
      })
    );

    expect(call.url).toContain('/video/init/');
    expect(call.body.post_info).not.toHaveProperty('is_aigc');
    expect(call.body).not.toHaveProperty('is_aigc');
    // The unknown legacy field is ignored, the rest of the post still goes out.
    expect(call.body.post_info.title).toBe('TikTok caption');
    expect(call.body.post_info.privacy_level).toBe('PUBLIC_TO_EVERYONE');
  });
});

describe('TikTok Business AI disclosure', () => {
  it('sends post_info.is_ai_generated=true for a DIRECT_POST video', async () => {
    const call = await publishBusiness(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: true,
      })
    );

    expect(call.url).toContain('/business/video/publish/');
    expect(call.body.post_info.is_ai_generated).toBe(true);
    expect(call.body.is_ai_generated).toBeUndefined();
  });

  it('omits the AI field for a DIRECT_POST video when the value is false or missing', async () => {
    const explicitlyFalse = await publishBusiness(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: false,
      })
    );
    expect(explicitlyFalse.body.post_info).not.toHaveProperty(
      'is_ai_generated'
    );

    const missing = await publishBusiness(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
      })
    );
    expect(missing.body.post_info).not.toHaveProperty('is_ai_generated');
  });

  it('keeps the caption and brand flags for a DIRECT_POST video', async () => {
    const call = await publishBusiness(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        brand_organic_toggle: true,
        brand_content_toggle: true,
      })
    );

    expect(call.body.post_info.caption).toBe('TikTok caption');
    expect(call.body.post_info.is_brand_organic).toBe(true);
    expect(call.body.post_info.is_branded_content).toBe(true);
  });

  it('sends the top-level is_ai_generated=true for a DIRECT_POST photo', async () => {
    const call = await publishBusiness(
      photoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: true,
      })
    );

    expect(call.url).toContain('/business/photo/publish/');
    expect(call.body.is_ai_generated).toBe(true);
    expect(call.body.post_info).not.toHaveProperty('is_ai_generated');
  });

  it('keeps an optional title on a photo draft without any brand flags', async () => {
    const call = await publishBusiness(
      photoPost({
        ...baseSettings,
        content_posting_method: 'UPLOAD',
        title: 'Draft title',
        brand_organic_toggle: true,
        brand_content_toggle: true,
      })
    );

    expect(call.body.post_info).toEqual({
      title: 'Draft title',
      caption: 'TikTok caption',
      is_draft: true,
    });
  });

  it('keeps the caption and brand flags for a DIRECT_POST photo', async () => {
    const call = await publishBusiness(
      photoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        brand_organic_toggle: true,
        brand_content_toggle: true,
      })
    );

    expect(call.body.post_info.caption).toBe('TikTok caption');
    expect(call.body.post_info.is_brand_organic).toBe(true);
    expect(call.body.post_info.is_branded_content).toBe(true);
  });

  it('omits the top-level is_ai_generated for a photo when the value is false or missing', async () => {
    const explicitlyFalse = await publishBusiness(
      photoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: false,
      })
    );
    expect(explicitlyFalse.body).not.toHaveProperty('is_ai_generated');

    const missing = await publishBusiness(
      photoPost({
        ...baseSettings,
        content_posting_method: 'UPLOAD',
      })
    );
    expect(missing.body).not.toHaveProperty('is_ai_generated');
  });

  it('still publishes a pre-rename scheduled post that only has video_made_with_ai', async () => {
    const call = await publishBusiness(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        video_made_with_ai: true,
      })
    );

    expect(call.url).toContain('/business/video/publish/');
    expect(call.body.post_info).not.toHaveProperty('is_ai_generated');
    expect(call.body).not.toHaveProperty('is_ai_generated');
    // The unknown legacy field is ignored, the rest of the post still goes out.
    expect(call.body.post_info.caption).toBe('TikTok caption');
  });

  it('honors pre-upgrade is_ai_generated on Business posts when made_with_ai is absent, with made_with_ai taking precedence', async () => {
    const legacyVideo = await publishBusiness(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        is_ai_generated: true,
      })
    );
    expect(legacyVideo.body.post_info.is_ai_generated).toBe(true);

    const overriddenPhoto = await publishBusiness(
      photoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        made_with_ai: false,
        is_ai_generated: true,
      })
    );
    expect(overriddenPhoto.body).not.toHaveProperty('is_ai_generated');
  });
});

describe('TikTok Business location', () => {
  const location = {
    id: 'loc-1',
    name: 'Test Place',
    address: '1 Test St',
  };

  it('sends location_id and location_name for a DIRECT_POST video', async () => {
    const call = await publishBusiness(
      videoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        location,
      })
    );

    expect(call.body.post_info.location_id).toBe('loc-1');
    expect(call.body.post_info.location_name).toBe('Test Place');
  });

  it('omits location from an UPLOAD video body', async () => {
    const call = await publishBusiness(
      videoPost({
        ...baseSettings,
        content_posting_method: 'UPLOAD',
        made_with_ai: true,
        location,
      })
    );

    expect(call.url).toContain('/business/video/publish/');
    // Draft video post_info is exactly upload_to_draft.
    expect(call.body.post_info).toEqual({ upload_to_draft: true });
    expect(call.body).not.toHaveProperty('is_ai_generated');
  });

  it('sends location_id and location_name for a DIRECT_POST photo', async () => {
    const call = await publishBusiness(
      photoPost({
        ...baseSettings,
        content_posting_method: 'DIRECT_POST',
        location,
      })
    );

    expect(call.body.post_info.location_id).toBe('loc-1');
    expect(call.body.post_info.location_name).toBe('Test Place');
  });

  it('omits location from a photo draft while keeping the top-level AI label', async () => {
    const call = await publishBusiness(
      photoPost({
        ...baseSettings,
        content_posting_method: 'UPLOAD',
        made_with_ai: true,
        location,
      })
    );

    expect(call.url).toContain('/business/photo/publish/');
    expect(call.body.post_info).toEqual({
      is_draft: true,
      caption: 'TikTok caption',
    });
    expect(call.body.is_ai_generated).toBe(true);
  });
});
