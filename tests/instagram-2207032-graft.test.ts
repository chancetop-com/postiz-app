import 'reflect-metadata';
import type { Integration } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { InstagramStandaloneProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.standalone.provider';
import { BadBody } from '@gitroom/nestjs-libraries/integrations/social.abstract';

const fbIntegration = {
  id: 'int-1',
  organizationId: 'org-1',
  internalId: 'ig-1',
  providerIdentifier: 'instagram',
  profile: 'synthetic-ig',
  token: 'page-token___user-token',
} as Integration;

const standaloneIntegration = {
  ...fbIntegration,
  providerIdentifier: 'instagram-standalone',
  token: 'standalone-token',
} as Integration;

const err2207032 = () =>
  Response.json(
    {
      error: {
        message: 'Create media fail, please try to re-create media',
        error_subcode: 2207032,
      },
    },
    { status: 400 }
  );

const err2207051 = () =>
  Response.json(
    {
      error: {
        code: 100,
        message: 'An unknown error occurred',
        error_subcode: 2207051,
        error_data: { blame_field_specs: [['location_id']] },
      },
    },
    { status: 400 }
  );

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Instagram 2207032 container creation retry', () => {
  it('retries 2207032 container creation up to 3 attempts 5s apart with byte-identical parameters', async () => {
    vi.useFakeTimers();
    const provider = new InstagramProvider();
    const requests: { url: string; method: string; at: number }[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
          url: String(input),
          method: init?.method || 'GET',
          at: Date.now(),
        });
        if (requests.length < 3) {
          return err2207032();
        }
        return Response.json({ id: 'container-3' });
      })
    );

    const pendingPromise = provider.postPending(
      'ig-1',
      'page-token___user-token',
      [
        {
          id: 'post-1',
          message: 'Reel with everything',
          settings: {
            post_type: 'post',
            made_with_ai: true,
            collaborators: [{ label: '@alice' }, { label: 'bob' }],
            location: { id: '153817204635459', name: 'Place' },
            audio: { id: 'audio-99', audio_volume: 75, video_volume: 25 },
          },
          media: [{ type: 'video', path: 'https://media.test/reel.mp4' }],
        },
      ],
      fbIntegration
    );

    // Attempt 1 fails immediately; no 2nd attempt until 5000ms elapse.
    await vi.advanceTimersByTimeAsync(4999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(4999);
    expect(requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);

    const [created] = await pendingPromise;
    expect(created).toMatchObject({
      status: 'pending',
      pendingData: {
        type: 'graph.facebook.com',
        postType: 'single',
        containers: ['container-3'],
        madeWithAi: true,
        locationId: '153817204635459',
        collaborators: ['alice', 'bob'],
      },
    });
    expect(requests).toHaveLength(3);
    expect(requests[1].at - requests[0].at).toBe(5000);
    expect(requests[2].at - requests[1].at).toBe(5000);
    expect(requests[1].url).toBe(requests[0].url);
    expect(requests[2].url).toBe(requests[0].url);
    const parsed = new URL(requests[0].url);
    expect(parsed.hostname).toBe('graph.facebook.com');
    expect(parsed.searchParams.get('is_ai_generated')).toBe('true');
    expect(parsed.searchParams.get('location_id')).toBe('153817204635459');
    expect(JSON.parse(parsed.searchParams.get('collaborators')!)).toEqual([
      'alice',
      'bob',
    ]);
    expect(
      JSON.parse(parsed.searchParams.get('audio_configuration')!)
    ).toEqual({ audio_id: 'audio-99', audio_volume: 75, video_volume: 25 });
  });

  it('retries 2207032 identically on InstagramStandaloneProvider (graph.instagram.com)', async () => {
    vi.useFakeTimers();
    const provider = new InstagramStandaloneProvider();
    const requests: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        requests.push(String(input));
        if (requests.length === 1) {
          return err2207032();
        }
        return Response.json({ id: 'standalone-c2' });
      })
    );

    const promise = provider.postPending(
      'ig-1',
      'standalone-token',
      [
        {
          id: 'post-sa',
          message: 'Standalone',
          settings: {
            post_type: 'post',
            made_with_ai: true,
            collaborators: [{ label: '@carol' }],
          },
          media: [{ type: 'image', path: 'https://media.test/photo.jpg' }],
        },
      ],
      standaloneIntegration
    );
    await vi.runAllTimersAsync();
    const [created] = await promise;
    expect(created.pendingData).toMatchObject({
      type: 'graph.instagram.com',
      containers: ['standalone-c2'],
    });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toBe(requests[0]);
    expect(new URL(requests[0]).hostname).toBe('graph.instagram.com');
  });

  it('stops after 3 attempts when 2207032 persists and does not retry non-2207032 failures', async () => {
    vi.useFakeTimers();
    const provider = new InstagramProvider();
    let calls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return err2207032();
      })
    );

    const exhaustedPromise = provider.postPending(
      'ig-1',
      'page-token___user-token',
      [
        {
          id: 'post-1',
          message: 'fail',
          settings: { post_type: 'post' },
          media: [{ type: 'image', path: 'https://media.test/photo.jpg' }],
        },
      ],
      fbIntegration
    );
    const exhaustedAssertion = expect(exhaustedPromise).rejects.toThrow(
      'Failed to create media, please try again'
    );
    await vi.runAllTimersAsync();
    await exhaustedAssertion;
    expect(calls).toBe(3);

    calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return Response.json(
          { error: { error_subcode: 2207003, message: 'Timeout downloading' } },
          { status: 400 }
        );
      })
    );
    await expect(
      new InstagramStandaloneProvider().postPending(
        'ig-1',
        'standalone-token',
        [
          {
            id: 'post-2',
            message: 'standalone',
            settings: { post_type: 'post' },
            media: [{ type: 'image', path: 'https://media.test/photo.jpg' }],
          },
        ],
        standaloneIntegration
      )
    ).rejects.toBeInstanceOf(BadBody);
    expect(calls).toBe(1);
  });
});

describe('Instagram 2207032 media_publish no-resend & probe graft', () => {
  it.each(['single', 'carousel'] as const)(
    'never resends %s media_publish on 2207032 and throws unconfirmed when probe finds PUBLISHED',
    async (postType) => {
      const provider = new InstagramProvider();
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const requests: { url: string; method: string }[] = [];

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          requests.push({ url, method: init?.method || 'GET' });
          if (url.includes('/media_publish?')) {
            return err2207032();
          }
          if (url.includes('fields=status_code')) {
            return Response.json({ status_code: 'PUBLISHED' });
          }
          throw new Error(`Unexpected request: ${url}`);
        })
      );

      const pendingData =
        postType === 'carousel'
          ? {
              type: 'graph.facebook.com',
              postType: 'carousel' as const,
              containers: ['c1', 'c2'],
              carouselId: 'carousel-parent',
            }
          : {
              type: 'graph.facebook.com',
              postType: 'single' as const,
              containers: ['single-c1'],
            };

      const expectedCreationId =
        postType === 'carousel' ? 'carousel-parent' : 'single-c1';

      await expect(
        provider.finalizePost(
          'page-token___user-token',
          pendingData,
          fbIntegration
        )
      ).rejects.toMatchObject({
        type: 'bad_body',
        nonRetryable: true,
        message: expect.stringContaining('could not be confirmed'),
        details: [expect.objectContaining({ outcome: 'unconfirmed' })],
      });

      const publishes = requests.filter((r) =>
        r.url.includes('/media_publish?')
      );
      expect(publishes).toHaveLength(1);
      expect(new URL(publishes[0].url).searchParams.get('creation_id')).toBe(
        expectedCreationId
      );

      const probes = requests.filter((r) => r.url.includes('fields=status_code'));
      expect(probes).toHaveLength(1);
      expect(new URL(probes[0].url).pathname).toBe(
        `/v27.0/${expectedCreationId}`
      );
      expect(new URL(probes[0].url).searchParams.get('access_token')).toBe(
        'user-token'
      );
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining(`container ${expectedCreationId}: status PUBLISHED`)
      );
    }
  );

  it.each(['FINISHED', 'probe-error'] as const)(
    'rethrows original 2207032 BadBody for single post when probe reports %s without resending media_publish',
    async (probeOutcome) => {
      const provider = new InstagramProvider();
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const requests: string[] = [];

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          requests.push(url);
          if (url.includes('/media_publish?')) {
            return err2207032();
          }
          if (url.includes('fields=status_code')) {
            if (probeOutcome === 'probe-error') {
              throw new TypeError('probe network failure');
            }
            return Response.json({ status_code: 'FINISHED' });
          }
          throw new Error(`Unexpected request: ${url}`);
        })
      );

      await expect(
        provider.finalizePost(
          'page-token___user-token',
          {
            type: 'graph.facebook.com',
            postType: 'single',
            containers: ['single-c1'],
          },
          fbIntegration
        )
      ).rejects.toMatchObject({
        type: 'bad_body',
        message: 'Failed to create media, please try again',
      });

      expect(
        requests.filter((u) => u.includes('/media_publish?'))
      ).toHaveLength(1);
      expect(
        requests.filter((u) => u.includes('fields=status_code'))
      ).toHaveLength(1);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining(
          probeOutcome === 'probe-error'
            ? 'status probe failed'
            : 'status FINISHED'
        )
      );
    }
  );

  it('skips a 2207032-published Story item in multi-item loop and continues to publish remaining items', async () => {
    const provider = new InstagramProvider();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const requests: string[] = [];
    const statusReads = new Map<string, number>();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requests.push(url);

        if (url.includes('fields=status_code')) {
          const id = new URL(url).pathname.split('/').pop()!;
          const count = (statusReads.get(id) ?? 0) + 1;
          statusReads.set(id, count);
          if (id === 's1') {
            return Response.json({
              status_code: count === 1 ? 'FINISHED' : 'PUBLISHED',
            });
          }
          return Response.json({ status_code: 'FINISHED' });
        }
        if (url.includes('/media_publish?')) {
          const creationId = new URL(url).searchParams.get('creation_id');
          if (creationId === 's1') {
            return err2207032();
          }
          return Response.json({ id: 'published-s2' });
        }
        if (url.includes('/published-s2?fields=permalink')) {
          return Response.json({
            permalink: 'https://www.instagram.com/stories/synthetic/s2',
          });
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    const completed = await provider.finalizePost(
      'page-token___user-token',
      {
        type: 'graph.facebook.com',
        postType: 'stories',
        containers: ['s1', 's2'],
      },
      fbIntegration
    );

    expect(completed).toEqual({
      status: 'completed',
      postId: 'published-s2',
      releaseURL: 'https://www.instagram.com/stories/synthetic/s2',
    });
    expect(
      requests
        .filter((u) => u.includes('/media_publish?'))
        .map((u) => new URL(u).searchParams.get('creation_id'))
    ).toEqual(['s1', 's2']);
  });

  it('throws unconfirmed when the last Story item hits 2207032 and probes PUBLISHED, and rethrows when unpublished', async () => {
    const provider = new InstagramProvider();
    vi.spyOn(console, 'log').mockImplementation(() => {});

    // Case 1: item 1 publishes, item 2 hits 2207032 + PUBLISHED -> unconfirmed (not item 1's id)
    let s2Checks = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (
          url.pathname.endsWith('/s1') &&
          url.searchParams.get('fields')?.includes('status_code')
        ) {
          return Response.json({ status_code: 'FINISHED' });
        }
        if (
          url.pathname.endsWith('/s2') &&
          url.searchParams.get('fields')?.includes('status_code')
        ) {
          s2Checks++;
          return Response.json({
            status_code: s2Checks === 1 ? 'FINISHED' : 'PUBLISHED',
          });
        }
        if (url.pathname.endsWith('/media_publish')) {
          const cid = url.searchParams.get('creation_id');
          if (cid === 's1') return Response.json({ id: 'published-s1' });
          return err2207032();
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    await expect(
      provider.finalizePost(
        'page-token___user-token',
        {
          type: 'graph.facebook.com',
          postType: 'stories',
          containers: ['s1', 's2'],
        },
        fbIntegration
      )
    ).rejects.toMatchObject({
      type: 'bad_body',
      details: [expect.objectContaining({ outcome: 'unconfirmed' })],
    });

    // Case 2: item 1 hits 2207032 and probe finds FINISHED -> rethrows original error, stops loop
    const requests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requests.push(url);
        if (url.includes('fields=status_code')) {
          return Response.json({ status_code: 'FINISHED' });
        }
        if (url.includes('/media_publish?')) {
          return err2207032();
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    await expect(
      provider.finalizePost(
        'page-token___user-token',
        {
          type: 'graph.facebook.com',
          postType: 'stories',
          containers: ['s1', 's2'],
        },
        fbIntegration
      )
    ).rejects.toMatchObject({
      type: 'bad_body',
      message: 'Failed to create media, please try again',
    });
    expect(requests.filter((u) => u.includes('/media_publish?'))).toHaveLength(
      1
    );
  });

  it('retries only the failing carousel child container and probes 2207032 on InstagramStandaloneProvider', async () => {
    vi.useFakeTimers();
    const provider = new InstagramStandaloneProvider();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const requests: string[] = [];
    let child2Attempts = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requests.push(url);
        if (url.includes('/media?')) {
          if (url.includes('two.jpg')) {
            child2Attempts++;
            if (child2Attempts === 1) {
              return err2207032();
            }
            return Response.json({ id: 'child-2' });
          }
          return Response.json({ id: 'child-1' });
        }
        if (url.includes('/media_publish?')) {
          return err2207032();
        }
        if (url.includes('fields=status_code')) {
          return Response.json({ status_code: 'PUBLISHED' });
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    const pendingPromise = provider.postPending(
      'ig-1',
      'standalone-token',
      [
        {
          id: 'post-carousel',
          message: 'Carousel',
          settings: { post_type: 'post', made_with_ai: true },
          media: [
            { type: 'image', path: 'https://media.test/one.jpg' },
            { type: 'image', path: 'https://media.test/two.jpg' },
          ],
        },
      ],
      standaloneIntegration
    );
    await vi.runAllTimersAsync();
    const [created] = await pendingPromise;
    expect(created.pendingData.containers).toEqual(['child-1', 'child-2']);
    expect(requests.filter((u) => u.includes('one.jpg'))).toHaveLength(1);
    expect(requests.filter((u) => u.includes('two.jpg'))).toHaveLength(2);
    expect(requests.filter((u) => u.includes('two.jpg'))[1]).toBe(
      requests.filter((u) => u.includes('two.jpg'))[0]
    );

    await expect(
      provider.finalizePost(
        'standalone-token',
        {
          type: 'graph.instagram.com',
          postType: 'single',
          containers: ['sa-single'],
        },
        standaloneIntegration
      )
    ).rejects.toMatchObject({
      details: [expect.objectContaining({ outcome: 'unconfirmed' })],
    });
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('container sa-single: status PUBLISHED')
    );
  });

  it('preserves 2207051 probe, checkPostStatus anti-republish, and updated session-invalidated wording', async () => {
    const provider = new InstagramProvider();

    expect(
      provider.handleErrors('Session has been invalidated by user', 400)
    ).toEqual({
      type: 'refresh-token',
      value:
        'Your Instagram session has been invalidated, this can happen after a password change or a security check by Instagram, please reconnect your channel',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('fields=status_code')) {
          return Response.json({ status_code: 'PUBLISHED' });
        }
        if (url.includes('/media_publish?')) {
          return err2207051();
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    await expect(
      provider.checkPostStatus(
        'page-token___user-token',
        {
          type: 'graph.facebook.com',
          postType: 'single',
          containers: ['single-c1'],
        },
        fbIntegration
      )
    ).rejects.toMatchObject({
      details: [expect.objectContaining({ outcome: 'unconfirmed' })],
    });

    await expect(
      provider.finalizePost(
        'page-token___user-token',
        {
          type: 'graph.facebook.com',
          postType: 'single',
          containers: ['single-c1'],
        },
        fbIntegration
      )
    ).rejects.toMatchObject({
      details: [expect.objectContaining({ outcome: 'unconfirmed' })],
    });
  });
});

describe('Instagram finalize request boundaries', () => {
  it.each(['single', 'carousel', 'stories'] as const)(
    'sends media_publish only once on a 429 for %s',
    async (postType) => {
      vi.useFakeTimers();
      let publishes = 0;
      vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
        if (String(input).includes('/media_publish?')) {
          publishes++;
          return Response.json(
            { error: { message: 'Rate limit' } },
            { status: 429 }
          );
        }
        return Response.json({ status_code: 'FINISHED' });
      });

      const result = new InstagramProvider().finalizePost(
        'fixture',
        {
          type: 'graph.facebook.com',
          postType,
          ...(postType === 'carousel' && { carouselId: 'parent' }),
          containers: ['single-c1'],
        },
        fbIntegration
      );
      // The response may be inconclusive. A second write is never safe.
      const settled = Promise.allSettled([result]);
      await vi.advanceTimersByTimeAsync(30000);
      await settled;
      expect(publishes, 'outbound publish requests').toBe(1);
    }
  );

  it('retries the carousel parent on 2207032 without changing parameters', async () => {
    vi.useFakeTimers();
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      requests.push(String(input));
      return requests.length === 1
        ? err2207032()
        : Response.json({ id: 'parent' });
    });

    const result = new InstagramProvider().finalizePost(
      'fixture',
      {
        type: 'graph.facebook.com',
        postType: 'carousel',
        containers: ['child-a', 'child-b'],
        madeWithAi: true,
        collaborators: ['synthetic'],
        locationId: '123',
      },
      fbIntegration
    );
    const settled = Promise.allSettled([result]);
    await vi.advanceTimersByTimeAsync(30000);
    const [outcome] = await settled;
    expect(requests.length, 'outbound parent container creation requests').toBe(2);
    expect(requests[0]).toBe(requests[1]);
    expect(outcome).toMatchObject({
      status: 'fulfilled',
      value: { status: 'pending', pendingData: { carouselId: 'parent' } },
    });
  });
});
