import 'reflect-metadata';
import type { Integration } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationValidationTool } from '@gitroom/nestjs-libraries/chat/tools/integration.validation.tool';
import type { PostDetails } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';

const integration = {
  internalId: 'account',
} as Integration;

const post = (
  path: string,
  post_type: string | undefined,
  settings: Record<string, unknown> = {}
): PostDetails[] => [
  {
    id: 'post-db-1',
    message: 'AI video caption',
    settings: {
      ...(post_type !== undefined ? { post_type } : {}),
      ...settings,
    },
    media: [
      {
        type: path.toLowerCase().endsWith('.mp4') ? 'video' : 'image',
        path,
      },
    ],
  },
];

const drive = async (provider: FacebookProvider, pendingData: any) => {
  let current = pendingData;
  for (let step = 0; step < 30; step++) {
    const check = await provider.checkPostStatus('token', current, integration);
    if (check.status === 'completed') {
      return check;
    }
    current = check.pendingData;
    if (check.status === 'ready') {
      const finalized = await provider.finalizePost(
        'token',
        current,
        integration
      );
      if (finalized.status === 'completed') {
        return finalized;
      }
      current = finalized.pendingData;
    }
  }
  throw new Error('Facebook video pending lifecycle did not settle');
};

type RequestLog = { url: string; method: string; body: any };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Facebook ordinary video AI disclosure wait-and-edit graft', () => {
  it('omits is_ai_generated at /videos creation, polls video status, and applies AI edit via linked Page post', async () => {
    const provider = new FacebookProvider();
    const requests: RequestLog[] = [];
    let statusCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        const url = new URL(req.url);
        const body =
          req.method === 'POST' && req.body
            ? await req.clone().json().catch(() => null)
            : null;
        requests.push({ url: url.toString(), method: req.method, body });

        if (url.pathname === '/v27.0/account/videos' && req.method === 'POST') {
          return Response.json({
            id: 'fb-video-1',
            permalink_url: 'https://www.facebook.com/posts/fb-video-1',
          });
        }
        if (
          url.pathname === '/v27.0/fb-video-1' &&
          url.searchParams.get('fields') === 'status'
        ) {
          statusCalls++;
          return Response.json({
            status: {
              video_status: statusCalls < 2 ? 'processing' : 'ready',
            },
          });
        }
        if (
          url.pathname === '/v27.0/fb-video-1' &&
          url.searchParams.get('fields') === 'post_id'
        ) {
          return Response.json({ post_id: '987654321' });
        }
        if (
          url.pathname === '/v27.0/account_987654321' &&
          req.method === 'POST'
        ) {
          return Response.json({ success: true });
        }

        throw new Error(`Unexpected request: ${req.method} ${req.url}`);
      })
    );

    const [created] = await provider.postPending(
      'account',
      'token',
      post('https://media.test/clip.mp4', 'video', {
        made_with_ai: true,
        title: 'AI clip',
      }),
      integration
    );

    expect(created.status).toBe('pending');
    expect(created.pendingData).toMatchObject({
      postType: 'video',
      videoId: 'fb-video-1',
      madeWithAi: true,
      started: expect.any(Number),
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].body).toEqual({
      file_url: 'https://media.test/clip.mp4',
      description: 'AI video caption',
      title: 'AI clip',
      published: true,
    });
    expect(requests[0].body).not.toHaveProperty('is_ai_generated');

    const completed = await drive(provider, created.pendingData);
    expect(completed).toEqual({
      status: 'completed',
      postId: 'fb-video-1',
      releaseURL: 'https://www.facebook.com/reel/fb-video-1',
    });

    expect(
      requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)
    ).toEqual([
      'POST /v27.0/account/videos',
      'GET /v27.0/fb-video-1',
      'GET /v27.0/fb-video-1',
      'GET /v27.0/fb-video-1',
      'POST /v27.0/account_987654321',
    ]);
    expect(requests[4].body).toEqual({ is_ai_generated: true });
  });

  it.each(['post', undefined] as const)(
    'also applies wait-and-edit AI disclosure when post_type=%s has an mp4 first media and never sends collaborators',
    async (postType) => {
      const provider = new FacebookProvider();
      const requests: RequestLog[] = [];

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const req = new Request(input, init);
          const url = new URL(req.url);
          const body =
            req.method === 'POST' && req.body
              ? await req.clone().json().catch(() => null)
              : null;
          requests.push({ url: url.toString(), method: req.method, body });

          if (url.pathname === '/v27.0/account/videos') {
            return Response.json({ id: 'fb-feed-vid' });
          }
          if (url.searchParams.get('fields') === 'status') {
            return Response.json({ status: { video_status: 'ready' } });
          }
          if (url.searchParams.get('fields') === 'post_id') {
            return Response.json({ post_id: 'account_555' });
          }
          if (url.pathname === '/v27.0/account_555') {
            return Response.json({ success: true });
          }

          throw new Error(`Unexpected request: ${req.method} ${req.url}`);
        })
      );

      const [created] = await provider.postPending(
        'account',
        'token',
        post('https://media.test/feed.mp4', postType, {
          made_with_ai: true,
          collaborators: [{ id: '42', name: 'Hidden' }],
        }),
        integration
      );

      expect(created.status).toBe('pending');
      expect(created.pendingData).not.toHaveProperty('collaborators');
      expect(requests[0].body).not.toHaveProperty('is_ai_generated');

      const completed = await drive(provider, created.pendingData);
      expect(completed).toEqual({
        status: 'completed',
        postId: 'fb-feed-vid',
        releaseURL: 'https://www.facebook.com/reel/fb-feed-vid',
      });
      expect(requests.some((r) => r.url.includes('/collaborators'))).toBe(
        false
      );
      expect(requests.at(-1)!.body).toEqual({ is_ai_generated: true });
    }
  );

  it('serializes wait -> AI edit -> one-at-a-time collaborators -> location edit in exact order', async () => {
    const provider = new FacebookProvider();
    const requests: RequestLog[] = [];
    let statusChecks = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        const url = new URL(req.url);
        const body =
          req.method === 'POST' && req.body
            ? await req.clone().json().catch(() => null)
            : null;
        requests.push({ url: url.toString(), method: req.method, body });

        if (url.pathname === '/v27.0/account/videos' && req.method === 'POST') {
          return Response.json({ id: 'fb-video-1' });
        }
        if (url.searchParams.get('fields') === 'status') {
          statusChecks++;
          return Response.json({
            status: { video_status: statusChecks === 1 ? 'processing' : 'ready' },
          });
        }
        if (url.searchParams.get('fields') === 'post_id') {
          return Response.json({ post_id: 'account_123' });
        }
        if (url.pathname === '/v27.0/fb-video-1/collaborators') {
          return Response.json({
            collaborator_id: url.searchParams.get('target_id'),
          });
        }
        if (url.pathname === '/v27.0/account_123' && req.method === 'POST') {
          return Response.json({ success: true });
        }

        throw new Error(`Unexpected request: ${req.method} ${req.url}`);
      })
    );

    const [created] = await provider.postPending(
      'account',
      'token',
      post('https://media.test/clip.mp4', 'video', {
        made_with_ai: true,
        collaborators: [
          { id: '42', name: 'Winter' },
          { id: '43', name: 'Spring' },
        ],
        location: { id: '44', name: 'Studio' },
      }),
      integration
    );

    const completed = await drive(provider, created.pendingData);
    expect(completed).toEqual({
      status: 'completed',
      postId: 'fb-video-1',
      releaseURL: 'https://www.facebook.com/reel/fb-video-1',
    });

    const summary = requests.map((r) => {
      const u = new URL(r.url);
      return {
        op: `${r.method} ${u.pathname}`,
        fields: u.searchParams.get('fields'),
        target: u.searchParams.get('target_id'),
        body: r.body,
      };
    });

    expect(summary).toEqual([
      {
        op: 'POST /v27.0/account/videos',
        fields: 'id,permalink_url',
        target: null,
        body: {
          file_url: 'https://media.test/clip.mp4',
          description: 'AI video caption',
          published: true,
        },
      },
      {
        op: 'GET /v27.0/fb-video-1',
        fields: 'status',
        target: null,
        body: null,
      },
      {
        op: 'GET /v27.0/fb-video-1',
        fields: 'status',
        target: null,
        body: null,
      },
      {
        op: 'GET /v27.0/fb-video-1',
        fields: 'post_id',
        target: null,
        body: null,
      },
      {
        op: 'POST /v27.0/account_123',
        fields: null,
        target: null,
        body: { is_ai_generated: true },
      },
      {
        op: 'POST /v27.0/fb-video-1/collaborators',
        fields: null,
        target: '42',
        body: null,
      },
      {
        op: 'POST /v27.0/fb-video-1/collaborators',
        fields: null,
        target: '43',
        body: null,
      },
      {
        op: 'GET /v27.0/fb-video-1',
        fields: 'post_id',
        target: null,
        body: null,
      },
      {
        op: 'POST /v27.0/account_123',
        fields: null,
        target: null,
        body: { place: '44' },
      },
    ]);
  });

  it('bounds AI polling at 7 minutes, warns only on timeout, never resends video, and still runs collaborators/location if present', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T00:00:00.000Z'));

    const provider = new FacebookProvider();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const requests: RequestLog[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        const url = new URL(req.url);
        const body =
          req.method === 'POST' && req.body
            ? await req.clone().json().catch(() => null)
            : null;
        requests.push({ url: url.toString(), method: req.method, body });

        if (url.pathname === '/v27.0/account/videos') {
          return Response.json({ id: 'fb-video-timeout' });
        }
        if (url.searchParams.get('fields') === 'status') {
          return Response.json({ status: { video_status: 'in_progress' } });
        }
        if (url.pathname === '/v27.0/fb-video-timeout/collaborators') {
          return Response.json({ collaborator_id: '42' });
        }
        if (url.searchParams.get('fields') === 'post_id') {
          return Response.json({ post_id: 'account_123' });
        }
        if (url.pathname === '/v27.0/account_123') {
          return Response.json({ success: true });
        }

        throw new Error(`Unexpected request: ${req.method} ${req.url}`);
      })
    );

    // 1. Standalone AI-only timeout
    const [standalone] = await provider.postPending(
      'account',
      'token',
      post('https://media.test/clip.mp4', 'video', { made_with_ai: true }),
      integration
    );
    await vi.advanceTimersByTimeAsync(7 * 60 * 1000);
    const stillWaiting = await provider.checkPostStatus(
      'token',
      standalone.pendingData,
      integration
    );
    expect(stillWaiting.status).toBe('pending');
    expect(warn).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    const timedOut = await provider.checkPostStatus(
      'token',
      standalone.pendingData,
      integration
    );
    expect(timedOut).toEqual({
      status: 'completed',
      postId: 'fb-video-timeout',
      releaseURL: 'https://www.facebook.com/reel/fb-video-timeout',
    });
    expect(warn).toHaveBeenCalledWith(
      'Facebook did not add the AI generated label to the post',
      expect.objectContaining({
        postId: 'fb-video-timeout',
        message: 'The video was not ready in time',
      })
    );
    expect(
      requests.filter((r) => r.url.includes('/account/videos'))
    ).toHaveLength(1);
    expect(
      requests.some((r) => r.body && 'is_ai_generated' in r.body)
    ).toBe(false);

    // 2. Combined AI + collaborators + location timeout still completes collaborators & location
    warn.mockClear();
    requests.length = 0;
    const [combined] = await provider.postPending(
      'account',
      'token',
      post('https://media.test/clip.mp4', 'video', {
        made_with_ai: true,
        collaborators: [{ id: '42' }],
        location: { id: '44' },
      }),
      integration
    );
    await vi.advanceTimersByTimeAsync(7 * 60 * 1000 + 1);
    const completed = await drive(provider, combined.pendingData);
    expect(completed).toEqual({
      status: 'completed',
      postId: 'fb-video-timeout',
      releaseURL: 'https://www.facebook.com/reel/fb-video-timeout',
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(
      requests.some((r) => r.body && 'is_ai_generated' in r.body)
    ).toBe(false);
    expect(
      requests.some((r) => r.url.includes('/fb-video-timeout/collaborators'))
    ).toBe(true);
    expect(
      requests.some((r) => r.body && r.body.place === '44')
    ).toBe(true);
    expect(
      requests.filter((r) => r.url.includes('/account/videos'))
    ).toHaveLength(1);
  });

  it('completes without label and emits warning on video_status=error, retrying transient status read failures before 7m', async () => {
    const provider = new FacebookProvider();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const requests: RequestLog[] = [];
    let statusAttempt = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        const url = new URL(req.url);
        const body =
          req.method === 'POST' && req.body
            ? await req.clone().json().catch(() => null)
            : null;
        requests.push({ url: url.toString(), method: req.method, body });

        if (url.pathname === '/v27.0/account/videos') {
          return Response.json({ id: 'fb-video-err' });
        }
        if (url.searchParams.get('fields') === 'status') {
          statusAttempt++;
          if (statusAttempt === 1) {
            throw new TypeError('network blip');
          }
          return Response.json({ status: { video_status: 'error' } });
        }
        if (url.pathname === '/v27.0/fb-video-err/collaborators') {
          return Response.json({ collaborator_id: '42' });
        }

        throw new Error(`Unexpected request: ${req.method} ${req.url}`);
      })
    );

    const [standalone] = await provider.postPending(
      'account',
      'token',
      post('https://media.test/clip.mp4', 'video', { made_with_ai: true }),
      integration
    );
    const first = await provider.checkPostStatus(
      'token',
      standalone.pendingData,
      integration
    );
    expect(first.status).toBe('pending');

    const second = await provider.checkPostStatus(
      'token',
      first.pendingData,
      integration
    );
    expect(second).toEqual({
      status: 'completed',
      postId: 'fb-video-err',
      releaseURL: 'https://www.facebook.com/reel/fb-video-err',
    });
    expect(warn).toHaveBeenCalledTimes(1);

    // Combined: video_status=error still proceeds to collaborator invitation
    warn.mockClear();
    const [combined] = await provider.postPending(
      'account',
      'token',
      post('https://media.test/clip.mp4', 'video', {
        made_with_ai: true,
        collaborators: [{ id: '42' }],
      }),
      integration
    );
    const completed = await drive(provider, combined.pendingData);
    expect(completed.status).toBe('completed');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(
      requests.some((r) => r.url.includes('/fb-video-err/collaborators'))
    ).toBe(true);
    expect(
      requests.filter((r) => r.url.includes('/account/videos'))
    ).toHaveLength(2);
  });

  it.each(['missing-post-id', 'edit-rejected'] as const)(
    'warns and completes without label when AI edit fails (%s), keeping PublishedWithError for collaborator/location failures',
    async (mode) => {
      const provider = new FacebookProvider();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const requests: RequestLog[] = [];

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const req = new Request(input, init);
          const url = new URL(req.url);
          const body =
            req.method === 'POST' && req.body
              ? await req.clone().json().catch(() => null)
              : null;
          requests.push({ url: url.toString(), method: req.method, body });

          if (url.pathname === '/v27.0/account/videos') {
            return Response.json({ id: 'fb-video-edit' });
          }
          if (url.searchParams.get('fields') === 'status') {
            return Response.json({ status: { video_status: 'ready' } });
          }
          if (url.searchParams.get('fields') === 'post_id') {
            return Response.json(
              mode === 'missing-post-id' ? {} : { post_id: '999' }
            );
          }
          if (url.pathname === '/v27.0/account_999') {
            return Response.json(
              { error: { code: 100, message: 'Cannot edit post' } },
              { status: 400 }
            );
          }
          if (url.pathname === '/v27.0/fb-video-edit/collaborators') {
            return Response.json(
              { error: { code: 200, message: '(#200) Permissions error' } },
              { status: 403 }
            );
          }

          throw new Error(`Unexpected request: ${req.method} ${req.url}`);
        })
      );

      // 1. Standalone AI failure completes cleanly with warning only
      const [standalone] = await provider.postPending(
        'account',
        'token',
        post('https://media.test/clip.mp4', 'video', { made_with_ai: true }),
        integration
      );
      const completed = await drive(provider, standalone.pendingData);
      expect(completed).toEqual({
        status: 'completed',
        postId: 'fb-video-edit',
        releaseURL: 'https://www.facebook.com/reel/fb-video-edit',
      });
      expect(warn).toHaveBeenCalledTimes(1);

      // 2. Collaborator failure still throws PublishedWithError after AI warning
      warn.mockClear();
      const [combined] = await provider.postPending(
        'account',
        'token',
        post('https://media.test/clip.mp4', 'video', {
          made_with_ai: true,
          collaborators: [{ id: '42' }],
        }),
        integration
      );
      await expect(
        drive(provider, combined.pendingData)
      ).rejects.toMatchObject({
        type: 'published_with_error',
        postDbId: 'post-db-1',
        releaseId: 'fb-video-edit',
        releaseURL: 'https://www.facebook.com/reel/fb-video-edit',
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(
        requests.filter((r) => r.url.includes('/account/videos'))
      ).toHaveLength(2);
    }
  );

  it('treats legacy in-flight pendingData lacking madeWithAi/started as no-AI', async () => {
    const provider = new FacebookProvider();
    const requests: RequestLog[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        const url = new URL(req.url);
        const body =
          req.method === 'POST' && req.body
            ? await req.clone().json().catch(() => null)
            : null;
        requests.push({ url: url.toString(), method: req.method, body });

        if (url.pathname === '/v27.0/legacy-vid/collaborators') {
          return Response.json({ collaborator_id: '42' });
        }
        if (url.searchParams.get('fields') === 'post_id') {
          return Response.json({ post_id: 'account_77' });
        }
        if (url.pathname === '/v27.0/account_77') {
          return Response.json({ success: true });
        }

        throw new Error(`Unexpected request: ${req.method} ${req.url}`);
      })
    );

    const legacyPending = {
      postType: 'video',
      videoId: 'legacy-vid',
      releaseURL: 'https://www.facebook.com/reel/legacy-vid',
      postDbId: 'post-legacy',
      collaborators: ['42'],
      place: '44',
    };

    const completed = await drive(provider, legacyPending);
    expect(completed).toEqual({
      status: 'completed',
      postId: 'legacy-vid',
      releaseURL: 'https://www.facebook.com/reel/legacy-vid',
    });
    expect(
      requests.some((r) => r.url.includes('fields=status'))
    ).toBe(false);
    expect(
      requests.some((r) => r.body && 'is_ai_generated' in r.body)
    ).toBe(false);
    expect(
      requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)
    ).toEqual([
      'POST /v27.0/legacy-vid/collaborators',
      'GET /v27.0/legacy-vid',
      'POST /v27.0/account_77',
    ]);

    // Also treats partial pendingData missing `started` as no-AI
    requests.length = 0;
    const partialCompleted = await drive(provider, {
      postType: 'video',
      videoId: 'legacy-vid',
      releaseURL: 'https://www.facebook.com/reel/legacy-vid',
      postDbId: 'post-legacy',
      madeWithAi: true,
    });
    expect(partialCompleted.status).toBe('completed');
    expect(requests).toHaveLength(0);
  });

  it('documents the final ordinary-video AI path in FacebookDto and IntegrationValidationTool rules', async () => {
    const tool = new IntegrationValidationTool(new IntegrationManager()).run();
    const result = await (tool as any).execute(
      { isPremium: false, platform: 'facebook' },
      {
        requestContext: {
          get: (key: string) =>
            key === 'organization' ? JSON.stringify({ id: 'org' }) : undefined,
        },
      }
    );

    expect(result.output.settings.properties.made_with_ai).toMatchObject({
      description: expect.stringMatching(/once the video finishes processing/i),
    });
    expect(
      result.output.settings.properties.made_with_ai.description
    ).not.toMatch(/sent on the video creation request/i);
    expect(result.output.rules).toMatch(/once the video finishes processing/i);
    expect(result.output.rules).not.toMatch(
      /sent on the video creation request/i
    );
  });
});
