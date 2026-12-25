import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Readable } from 'node:stream';
import { google } from 'googleapis';
import { TwitterApi } from 'twitter-api-v2';
import type { Integration } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstagramDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/instagram.dto';
import { LinkedinDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/linkedin.dto';
import {
  BadBody,
  NotEnoughScopes,
  SocialAbstract,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { InstagramStandaloneProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.standalone.provider';
import { TiktokBusinessProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.business.provider';
import { RedditProvider } from '@gitroom/nestjs-libraries/integrations/social/reddit.provider';
import { XProvider } from '@gitroom/nestjs-libraries/integrations/social/x.provider';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';
import { LinkedinProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.provider';
import { LinkedinPageProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.page.provider';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { getSsrfSafeAxios } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

const fbIntegration = {
  id: 'int-ig-1',
  organizationId: 'org-1',
  internalId: 'ig-1',
  providerIdentifier: 'instagram',
  profile: 'merchant-ig',
  token: 'page-token___user-token',
} as Integration;

const standaloneIntegration = {
  ...fbIntegration,
  providerIdentifier: 'instagram-standalone',
  token: 'standalone-token',
} as Integration;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Instagram DTO & 2207099', () => {
  it('enforces audio_volume >= 1 while keeping video_volume >= 0 and validates paid_partnership', () => {
    const zeroAudio = plainToInstance(InstagramDto, {
      post_type: 'post',
      audio: { id: 'a1', audio_volume: 0, video_volume: 0 },
    });
    expect(validateSync(zeroAudio).length).toBeGreaterThan(0);

    const valid = plainToInstance(InstagramDto, {
      post_type: 'post',
      audio: { id: 'a1', audio_volume: 1, video_volume: 0 },
      paid_partnership: true,
    });
    expect(validateSync(valid)).toEqual([]);

    const falseFlag = plainToInstance(InstagramDto, {
      post_type: 'post',
      paid_partnership: false,
    });
    expect(validateSync(falseFlag)).toEqual([]);

    const stringFalse = plainToInstance(InstagramDto, {
      post_type: 'post',
      paid_partnership: 'false',
    });
    expect(validateSync(stringFalse).length).toBeGreaterThan(0);
  });

  it('maps Meta subcode 2207099 to clear bad-body feedback on both Instagram providers', () => {
    const expected = {
      type: 'bad-body',
      value:
        'Instagram does not accept an audio volume of 0, please raise the audio volume or remove the audio',
    };
    expect(
      new InstagramProvider().handleErrors('{"error_subcode":2207099}', 400)
    ).toEqual(expected);
    expect(
      new InstagramStandaloneProvider().handleErrors(
        '{"error_subcode":2207099}',
        400
      )
    ).toEqual(expected);
  });
});

describe('Instagram paid_partnership', () => {
  it('sends is_paid_partnership=true on Facebook Login single posts alongside AI, location, and collaborators, and ignores Standalone', async () => {
    const requests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        requests.push(String(input));
        return Response.json({ id: 'c-1' });
      })
    );

    const [fbPending] = await new InstagramProvider().postPending(
      'ig-1',
      'page-token___user-token',
      [
        {
          id: 'p-1',
          message: 'Sponsored post',
          settings: {
            post_type: 'post',
            paid_partnership: true,
            made_with_ai: true,
            location: { id: 'loc-1', name: 'HQ' },
            collaborators: [{ label: '@partner' }],
          },
          media: [{ type: 'image', path: 'https://media.test/photo.jpg' }],
        },
      ],
      fbIntegration
    );
    expect(fbPending.pendingData).toMatchObject({
      paidPartnership: true,
      madeWithAi: true,
      locationId: 'loc-1',
      collaborators: ['partner'],
    });
    const fbUrl = new URL(requests[0]);
    expect(fbUrl.searchParams.get('is_paid_partnership')).toBe('true');
    expect(fbUrl.searchParams.get('is_ai_generated')).toBe('true');
    expect(fbUrl.searchParams.get('location_id')).toBe('loc-1');
    expect(JSON.parse(fbUrl.searchParams.get('collaborators')!)).toEqual([
      'partner',
    ]);

    requests.length = 0;
    const [saPending] = await new InstagramStandaloneProvider().postPending(
      'ig-1',
      'standalone-token',
      [
        {
          id: 'p-2',
          message: 'Standalone',
          settings: {
            post_type: 'post',
            paid_partnership: true,
            made_with_ai: true,
          },
          media: [{ type: 'image', path: 'https://media.test/photo.jpg' }],
        },
      ],
      standaloneIntegration
    );
    expect(saPending.pendingData.paidPartnership).toBeUndefined();
    const saUrl = new URL(requests[0]);
    expect(saUrl.searchParams.get('is_paid_partnership')).toBeNull();
    expect(saUrl.searchParams.get('is_ai_generated')).toBe('true');
  });

  it('omits is_paid_partnership from carousel children and carries paidPartnership to carousel parent on Facebook Login', async () => {
    const requests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requests.push(url);
        return Response.json({ id: `c-${requests.length}` });
      })
    );

    const provider = new InstagramProvider();
    const [pending] = await provider.postPending(
      'ig-1',
      'page-token___user-token',
      [
        {
          id: 'p-carousel',
          message: 'Carousel',
          settings: {
            post_type: 'post',
            paid_partnership: true,
          },
          media: [
            { type: 'image', path: 'https://media.test/1.jpg' },
            { type: 'image', path: 'https://media.test/2.jpg' },
          ],
        },
      ],
      fbIntegration
    );
    expect(requests).toHaveLength(2);
    for (const childUrl of requests) {
      expect(new URL(childUrl).searchParams.get('is_paid_partnership')).toBeNull();
    }
    expect(pending.pendingData.paidPartnership).toBe(true);

    requests.length = 0;
    await provider.finalizePost(
      'page-token___user-token',
      pending.pendingData,
      fbIntegration
    );
    expect(requests).toHaveLength(1);
    const parentUrl = new URL(requests[0]);
    expect(parentUrl.searchParams.get('media_type')).toBe('CAROUSEL');
    expect(parentUrl.searchParams.get('is_paid_partnership')).toBe('true');
  });
});

describe('Instagram mention & S-F-10 log redaction', () => {
  it('looks up business_discovery @handle mentions, formats @handle, and scrubs access_token/URL/error objects on failure', async () => {
    const provider = new InstagramProvider();
    expect(provider.mentionFormat('acme_co', 'Acme')).toBe('@acme_co');

    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return Response.json({
          business_discovery: {
            username: 'acme_co',
            name: 'Acme Co',
            profile_picture_url: 'https://cdn.test/acme.jpg',
          },
        });
      })
    );
    const hits = await provider.mention(
      'EAAB_SECRET_IG_TOKEN___user-tok',
      { query: '@acme_co' },
      'ig-1'
    );
    expect(hits).toEqual([
      {
        id: 'acme_co',
        label: 'Acme Co',
        image: 'https://cdn.test/acme.jpg',
        doNotCache: true,
      },
    ]);
    expect(requestedUrls[0]).toContain(
      'fields=business_discovery.username(acme_co)'
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const leakedErr: any = new Error(
      'GET https://graph.facebook.com/v27.0/ig-1?fields=foo&access_token=EAAB_SECRET_IG_TOKEN failed'
    );
    leakedErr.config = { url: 'https://graph.facebook.com/?access_token=EAAB_SECRET_IG_TOKEN' };
    leakedErr.access_token = 'EAAB_SECRET_IG_TOKEN';

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw leakedErr;
      })
    );
    const empty = await provider.mention(
      'EAAB_SECRET_IG_TOKEN___user-tok',
      { query: 'missing_user' },
      'ig-1'
    );
    expect(empty).toEqual([]);
    const combined = [...logSpy.mock.calls, ...errSpy.mock.calls]
      .flat()
      .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
      .join(' ');
    expect(combined).not.toContain('EAAB_SECRET_IG_TOKEN');
    expect(combined).not.toContain('fields=foo');
  });

  it('runs igLogRecentMediaMatch on blocked media_publish and scrubs access_token/URL/raw error objects', async () => {
    const provider = new InstagramProvider();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pendingData = {
      type: 'graph.facebook.com',
      postType: 'single' as const,
      containers: ['c-blocked'],
      message: 'My caption',
    };

    // Case 1: recent media read succeeds and logs container match count
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/media_publish?')) {
          return Response.json(
            { error: { message: 'action is blocked', error_subcode: 2207051 } },
            { status: 400 }
          );
        }
        if (url.includes('/media?fields=id,caption,timestamp')) {
          return Response.json({
            data: [
              {
                id: 'live-123',
                caption: 'My caption',
                timestamp: new Date().toISOString(),
              },
            ],
          });
        }
        if (url.includes('fields=status_code')) {
          return Response.json({ status_code: 'FINISHED' });
        }
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    await expect(
      provider.finalizePost(
        'PAGE_SECRET_TOK___USER_SECRET_TOK',
        pendingData,
        fbIntegration
      )
    ).rejects.toThrow(/blocked/i);
    expect(
      logSpy.mock.calls.flat().join(' ')
    ).toContain('caption match live-123');

    // Case 2: recent media read throws error containing access_token and query URL
    logSpy.mockClear();
    errSpy.mockClear();
    const leakedErr: any = new Error(
      'fetch https://graph.facebook.com/v27.0/ig-1/media?limit=5&access_token=USER_SECRET_TOK failed'
    );
    leakedErr.raw = { access_token: 'USER_SECRET_TOK' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/media_publish?')) {
          return Response.json(
            { error: { message: 'action is blocked', error_subcode: 2207051 } },
            { status: 400 }
          );
        }
        if (url.includes('/media?fields=id,caption,timestamp')) {
          throw leakedErr;
        }
        if (url.includes('fields=status_code')) {
          return Response.json({ status_code: 'FINISHED' });
        }
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    await expect(
      provider.finalizePost(
        'PAGE_SECRET_TOK___USER_SECRET_TOK',
        pendingData,
        fbIntegration
      )
    ).rejects.toThrow(/blocked/i);

    expect(errSpy).toHaveBeenCalledTimes(1);
    const errArgs = errSpy.mock.calls[0];
    expect(errArgs.every((arg) => typeof arg === 'string')).toBe(true);
    const combined = errArgs.join(' ');
    expect(combined).not.toContain('USER_SECRET_TOK');
    expect(combined).not.toContain('limit=5');
  });
});

describe('TikTok Business user.insights override & photo draft music', () => {
  it('requires user.insights scope, declares account_insights analytics feature, and preserves prepareTikTokPhotos & conditional scopes', async () => {
    const provider = new TiktokBusinessProvider();
    expect(provider.prepareTikTokPhotos).toBe(true);
    expect(provider.scopes).toContain('user.insights');
    expect(provider.features).toEqual([
      expect.objectContaining({
        key: 'account_insights',
        scopes: ['user.insights'],
        pages: ['analytics'],
      }),
    ]);

    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', 'true');
    const authLink = await provider.generateAuthUrl();
    const scopeParam = new URL(authLink.url).searchParams.get('scope')!;
    expect(scopeParam.split(',')).toContain('user.insights');
    expect(scopeParam.split(',')).toContain('comment.list');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          code: 0,
          data: {
            access_token: 'tt-tok',
            refresh_token: 'tt-ref',
            open_id: 'tt-open-1',
            scope:
              'user.info.basic,user.info.username,user.info.stats,video.list,video.upload,video.publish',
          },
        })
      )
    );
    await expect(
      provider.authenticate({ code: 'abc', codeVerifier: 's' })
    ).rejects.toThrow();
  });

  it('always requests a random track for photo drafts and attaches music_sound_info when available', async () => {
    const provider = new TiktokBusinessProvider();
    const sentBodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/discovery/cml/trending_list/')) {
          return Response.json({
            code: 0,
            data: {
              list: [
                {
                  commercial_music_name: 'Track 1',
                  full_duration_song_clip: { song_clip_id: 'clip-999' },
                },
              ],
            },
          });
        }
        sentBodies.push(JSON.parse(String(init?.body)));
        return Response.json({ code: 0, data: { share_id: 'share-draft-1' } });
      })
    );

    const [res] = await provider.postPending(
      'biz-1',
      'tt-token',
      [
        {
          id: 'p-tt-draft',
          message: 'Draft photo',
          settings: {
            content_posting_method: 'UPLOAD',
            autoAddMusic: 'no',
            privacy_level: 'PUBLIC_TO_EVERYONE',
            duet: false,
            stitch: false,
            comment: true,
            brand_content_toggle: false,
            brand_organic_toggle: false,
            music: { id: 'explicit-ignored-on-draft' },
          } as any,
          media: [{ type: 'image', path: 'https://media.test/p.jpg' }],
        },
      ],
      { id: 'int-tt' } as Integration
    );
    expect(res.status).toBe('pending');
    expect(sentBodies[0].post_info).toEqual({
      caption: 'Draft photo',
      is_draft: true,
      music_sound_info: { music_sound_id: 'clip-999' },
    });
  });
});

describe('Reddit history scope, lease, media refusal, note, SAS-safe filename, and S-F-10 logs', () => {
  it('declares history scope, media_post_links calendar feature, linkPreviewUrl, and rejects media on self/link subreddits', async () => {
    const provider = new RedditProvider();
    expect(provider.scopes).toContain('history');
    expect(provider.features).toEqual([
      expect.objectContaining({
        key: 'media_post_links',
        scopes: ['history'],
        pages: ['calendar'],
      }),
    ]);
    expect(
      provider.linkPreviewUrl({
        subreddit: [
          { value: { type: 'self' } },
          { value: { type: 'link', url: 'https://example.org/post' } },
        ],
      })
    ).toBe('https://example.org/post');

    const selfErr = await provider.checkValidity(
      [[{ path: 'https://blob.test/pic.jpg?sv=sig' }]],
      { subreddit: [{ value: { type: 'self' } }] }
    );
    expect(selfErr).toBe(
      'To attach media, set the post type of every subreddit to Media.'
    );
    const linkErr = await provider.checkValidity(
      [[{ path: 'https://blob.test/video.mp4?sv=sig', thumbnail: 'thumb.jpg' }]],
      { subreddit: [{ value: { type: 'link' } }] }
    );
    expect(linkErr).toBe(
      'To attach media, set the post type of every subreddit to Media.'
    );
  });

  it('returns parsed scopes from authenticate and submits upload lease as form-urlencoded with SAS-safe filename', async () => {
    const provider = new RedditProvider();
    let leaseContentType = '';
    let leaseBody = '';
    const axios = getSsrfSafeAxios();
    const originalAdapter = axios.defaults.adapter;
    axios.defaults.adapter = async (config) => ({
      config,
      data: '<PostResponse><Location>https://reddit-assets.test/cover.jpg</Location></PostResponse>',
      status: 201,
      statusText: 'Created',
      headers: {},
    });

    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes('/api/v1/access_token')) {
            return Response.json({
              access_token: 'rd-tok',
              refresh_token: 'rd-ref',
              expires_in: 3600,
              scope: 'read identity submit flair history',
            });
          }
          if (url.includes('/api/v1/me')) {
            return Response.json({ id: 'u1', name: 'rduser', icon_img: '' });
          }
          if (url.includes('/api/media/asset')) {
            leaseContentType = new Headers(init?.headers).get('content-type') || '';
            leaseBody = String(init?.body || '');
            return Response.json({
              args: { action: '//upload.reddit.test/bucket', fields: [] },
            });
          }
          if (url.includes('blob.test/cover.jpg')) {
            return new Response(Buffer.from('img'), {
              status: 200,
              headers: { 'content-length': '3' },
            });
          }
          if (url.includes('/api/submit')) {
            return Response.json({
              json: { data: { websocket_url: 'wss://reddit.test/ws' } },
            });
          }
          throw new Error(`Unexpected URL: ${url}`);
        })
      );

      const auth = await provider.authenticate({
        code: 'code-1',
        codeVerifier: 'v-1',
      });
      expect(auth.scopes).toEqual([
        'read',
        'identity',
        'submit',
        'flair',
        'history',
      ]);

      const [pending] = await provider.postPending('u1', 'rd-tok', [
        {
          id: 'p-rd-1',
          message: 'body',
          settings: {
            subreddit: [
              {
                value: {
                  type: 'media',
                  subreddit: '/r/media',
                  title: 'SAS test',
                  url: '',
                  is_flair_required: false,
                  flair: undefined as any,
                },
              },
            ],
          },
          media: [
            {
              type: 'image',
              path: 'https://blob.test/cover.jpg?sv=2025&sig=SECRET_SAS',
            },
          ],
        },
      ]);
      const ready = await provider.checkPostStatus(
        'rd-tok',
        pending.pendingData,
        { profile: 'rduser' } as Integration
      );
      if (ready.status !== 'ready') throw new Error('expected ready');
      await provider.finalizePost(
        'rd-tok',
        ready.pendingData,
        { profile: 'rduser' } as Integration
      );

      expect(leaseContentType).toBe('application/x-www-form-urlencoded');
      const params = new URLSearchParams(leaseBody);
      expect(params.get('filepath')).toBe('cover.jpg');
      expect(params.get('mimetype')).toBe('image/jpeg');
    } finally {
      axios.defaults.adapter = originalAdapter;
    }
  });

  it('sets PostResponse note when submitted media post lacks a single-post ID after lookup budget', async () => {
    const provider = new RedditProvider();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ data: { children: [] } }))
    );

    const res = await provider.checkPostStatus(
      'rd-tok',
      {
        subreddits: [
          {
            value: {
              type: 'media',
              subreddit: '/r/media',
              title: 'Media post',
              url: '',
              is_flair_required: false,
              flair: undefined as any,
            },
          },
        ],
        message: 'msg',
        cursor: 0,
        results: [],
        armed: {
          sr: 'media',
          title: 'Media post',
          armedAt: Date.now(),
          media: true,
          submitted: true,
          lookups: 9,
        },
      },
      { profile: 'rduser' } as Integration
    );
    expect(res).toEqual({
      status: 'completed',
      postId: '',
      releaseURL: 'https://www.reddit.com/r/media',
      note: 'Reddit published this post but did not tell us its link, so it links to the subreddit and any comments were not posted.',
    });
  });

  it('strips HTML/script/style, truncates to 2000 chars, sanitizes URL query, and returns retry on blocked by network security', () => {
    const provider = new RedditProvider();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hugeHtml = `<html><head><style>body{color:red}</style><script>alert("xss")</script></head><body><div>blocked by network security</div><p>${'A'.repeat(
      5000
    )}</p></body></html>`;

    const action = provider.handleErrors(
      hugeHtml,
      403,
      'https://oauth.reddit.com/api/submit?access_token=SECRET_REDDIT_TOK&foo=1'
    );
    expect(action).toEqual({
      type: 'retry',
      value: 'Reddit blocked the request, please try again',
    });
    expect(errSpy).toHaveBeenCalledTimes(1);
    const [, loggedBody, loggedUrl] = errSpy.mock.calls[0];
    expect(typeof loggedBody).toBe('string');
    expect(loggedBody.length).toBeLessThanOrEqual(2000);
    expect(loggedBody).not.toContain('<script');
    expect(loggedBody).not.toContain('<style');
    expect(loggedBody).not.toContain('alert("xss")');
    expect(loggedBody).not.toContain('color:red');
    expect(loggedBody).not.toContain('<div>');
    expect(loggedUrl).toBe('(https://oauth.reddit.com/api/submit)');
    expect(loggedUrl).not.toContain('SECRET_REDDIT_TOK');
  });
});

describe('SocialAbstract, YouTube, X, LinkedIn, LinkedIn Page, and Facebook', () => {
  it('passes stripQuery(url) to handleErrors and honors retry:false on SocialAbstract.fetch', async () => {
    const seenUrls: Array<string | undefined> = [];
    class TestProvider extends SocialAbstract {
      public override handleErrors(
        _body: string,
        _status: number,
        url?: string
      ) {
        seenUrls.push(url);
        return { type: 'retry' as const, value: 'retry me' };
      }
      public callFetch(url: string) {
        return this.fetch(url, { retry: false }, 'test-id');
      }
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('boom', { status: 400 }))
    );

    const provider = new TestProvider();
    await expect(
      provider.callFetch(
        'https://graph.example.com/v1/items?access_token=SECRET_BASE_TOK&limit=5'
      )
    ).rejects.toBeInstanceOf(BadBody);
    expect(seenUrls).toEqual(['https://graph.example.com/v1/items']);
  });

  it('guards YouTube thumbnail stream-body error logs (S-F-10) and maps signup/suspended errors to NotEnoughScopes', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stream = Readable.from(['STREAM_SECRET_PAYLOAD_SHOULD_NOT_DUMP']);
    const provider = new YoutubeProvider();

    const axios = getSsrfSafeAxios();
    const originalAdapter = axios.defaults.adapter;
    axios.defaults.adapter = async (config) => ({
      config,
      data: Readable.from(['img']),
      status: 200,
      statusText: 'OK',
      headers: {},
    });

    google.options({
      adapter: async (options) => {
        if (String(options.url).includes('thumbnails/set')) {
          return {
            config: options,
            data: stream,
            status: 400,
            statusText: 'Bad Request',
            headers: {},
            request: { responseURL: String(options.url) },
          };
        }
        return {
          config: options,
          data: {
            items: [{ processingDetails: { processingStatus: 'succeeded' } }],
          },
          status: 200,
          statusText: 'OK',
          headers: {},
        };
      },
    });

    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({
            items: [{ processingDetails: { processingStatus: 'succeeded' } }],
          })
        )
      );
      await expect(
        provider.finalizePost(
          'yt-token',
          {
            uploadUrl: 'https://upload.example/s1',
            videoSize: 100,
            thumbnail: 'https://blob.example/cover.jpg',
            videoId: 'vid-123',
            postDbId: 'db-1',
            title: 'T',
          } as any,
          { id: 'int-yt' } as Integration
        )
      ).rejects.toMatchObject({
        type: 'published_with_error',
        releaseId: 'vid-123',
      });

      const thumbLog = errSpy.mock.calls.find((c) =>
        String(c[0]).includes('YouTube thumbnail set failed')
      );
      expect(thumbLog).toBeTruthy();
      expect(thumbLog![2]).toBe(400);
      expect(typeof thumbLog![3]).toBe('string');
      expect(thumbLog![3]).not.toMatch(/^"/);
      expect(thumbLog![3]).not.toContain('STREAM_SECRET_PAYLOAD_SHOULD_NOT_DUMP');
      expect(thumbLog!.some((arg) => typeof arg === 'object')).toBe(false);

      // Account signup/suspended error mapping
      for (const [code, expectedMsg] of [
        ['youtubeSignupRequired', /no YouTube channel/i],
        ['authenticatedUserAccountSuspended', /suspended/i],
      ] as const) {
        google.options({
          adapter: async (options) => ({
            config: options,
            status: 403,
            statusText: 'Forbidden',
            data: { error: { errors: [{ reason: code }] } },
            headers: {},
            request: { responseURL: String(options.url) },
          }),
        });
        await expect(
          provider.pages('yt-token')
        ).rejects.toThrow(expectedMsg);
        await expect(
          provider.pages('yt-token')
        ).rejects.toBeInstanceOf(NotEnoughScopes);
      }
    } finally {
      google.options({});
      axios.defaults.adapter = originalAdapter;
      stream.destroy();
    }
  });

  it('keeps X OAuth 2.0 default-off, prefixes refreshed tokens, and guards duplicate article drafts on 401 token expiry', async () => {
    expect(new XProvider().refreshRepeat).toBe(false);

    vi.stubEnv('X_OAUTH_VERSION', '2');
    vi.stubEnv('X_CLIENT_ID', 'cid');
    vi.stubEnv('X_CLIENT_SECRET', 'csec');
    vi.stubEnv('FRONTEND_URL', 'https://app.test');
    const oauth2Provider = new XProvider();
    expect(oauth2Provider.refreshRepeat).toBe(true);

    const authLink = await oauth2Provider.generateAuthUrl();
    expect(authLink.url).toContain('client_id=cid');

    // refreshToken prefixes oauth2:
    vi.spyOn(TwitterApi.prototype, 'refreshOAuth2Token').mockResolvedValueOnce({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresIn: 7200,
    } as any);
    const refreshed = await oauth2Provider.refreshToken('old-refresh');
    expect(refreshed.accessToken).toBe('oauth2:new-access');
    expect(refreshed.refreshToken).toBe('new-refresh');

    // finalizeArticle maps a real 401 refresh-token failure during publish to BadBody
    // instead of repeating draft creation
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/publish')) {
          return new Response(
            JSON.stringify({ title: 'Unsupported Authentication' }),
            { status: 401 }
          );
        }
        return Response.json({ data: { id: 'draft-1' } });
      })
    );
    await expect(
      oauth2Provider.finalizePost(
        'oauth2:tok',
        {
          message: '<p>Hello</p>',
          attempting: true,
          confirmed: true,
          settings: {
            post_type: 'article',
            article_title: 'My Title',
            article_status: 'published',
          },
          mediaIds: [],
        } as any,
        { id: 'int-x', profile: 'xuser' } as Integration
      )
    ).rejects.toThrow(/check your drafts on X/i);
  });

  it('switches LinkedIn Page statistics query between ugcPosts and shares', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return Response.json({ elements: [] });
      })
    );
    const pageProvider = new LinkedinPageProvider();
    await pageProvider.postAnalytics(
      '12345',
      'li-tok',
      'urn:li:ugcPost:987',
      7
    );
    await pageProvider.postAnalytics('12345', 'li-tok', 'urn:li:share:654', 7);
    expect(urls[0]).toContain('&ugcPosts=List(');
    expect(urls[2]).toContain('&shares=List(');
  });

  it('validates LinkedinDto.url and enables autoLinkPreview on Facebook & LinkedIn', () => {
    expect(new FacebookProvider().autoLinkPreview).toBe(true);
    expect(new LinkedinProvider().autoLinkPreview).toBe(true);

    expect(
      validateSync(
        plainToInstance(LinkedinDto, { url: 'javascript:alert(1)' })
      ).length
    ).toBeGreaterThan(0);
    expect(
      validateSync(
        plainToInstance(LinkedinDto, { url: 'https://example.org/article' })
      )
    ).toEqual([]);
    expect(validateSync(plainToInstance(LinkedinDto, { url: '' }))).toEqual([]);
  });
});
