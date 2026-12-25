import 'reflect-metadata';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { Reflector } from '@nestjs/core';
import {
  fetchLinkPreview,
  ExtractContentService,
} from '@gitroom/nestjs-libraries/openai/extract.content.service';
import { LinkPreviewDto } from '@gitroom/nestjs-libraries/dtos/posts/link.preview.dto';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { SettingsController } from '@gitroom/backend/api/routes/settings.controller';
import { AutoLinkPreviewDto } from '@gitroom/nestjs-libraries/dtos/settings/auto-link-preview.dto';
import { LinkedinProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.provider';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { AgentGraphService } from '@gitroom/nestjs-libraries/agent/agent.graph.service';
import { ShortLinkService } from '@gitroom/nestjs-libraries/short-linking/short.link.service';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete process.env.DISABLE_SSRF_PROTECTION;
});

const htmlResponse = (
  body: string,
  init: {
    url?: string;
    contentType?: string;
    status?: number;
  } = {}
) => {
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const res = new Response(stream, {
    status: init.status ?? 200,
    headers: {
      'content-type': init.contentType ?? 'text/html; charset=utf-8',
    },
  });
  if (init.url) {
    Object.defineProperty(res, 'url', { value: init.url });
  }
  return res;
};

describe('S-F-1: LinkPreviewDto & fetchLinkPreview SSRF/protocol/size guards', () => {
  it('accepts http/https URLs and rejects non-http(s) URLs in LinkPreviewDto', async () => {
    const validHttp = await validate(
      plainToInstance(LinkPreviewDto, { url: 'http://example.com/a' })
    );
    const validHttps = await validate(
      plainToInstance(LinkPreviewDto, { url: 'https://example.com/b' })
    );
    const badScheme = await validate(
      plainToInstance(LinkPreviewDto, { url: 'javascript:alert(1)' })
    );
    const fileScheme = await validate(
      plainToInstance(LinkPreviewDto, { url: 'file:///etc/passwd' })
    );
    const ftpScheme = await validate(
      plainToInstance(LinkPreviewDto, { url: 'ftp://example.com/a' })
    );
    const bare = await validate(
      plainToInstance(LinkPreviewDto, { url: 'example.com/a' })
    );

    expect(validHttp).toHaveLength(0);
    expect(validHttps).toHaveLength(0);
    expect(badScheme.length).toBeGreaterThan(0);
    expect(fileScheme.length).toBeGreaterThan(0);
    expect(ftpScheme.length).toBeGreaterThan(0);
    expect(bare.length).toBeGreaterThan(0);
  });

  it('blocks loopback and cloud metadata URLs via getSsrfSafeDispatcher with DISABLE_SSRF_PROTECTION off', async () => {
    let hit = 0;
    const server = http.createServer((_req, res) => {
      hit += 1;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Secret Internal</title></head></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      expect(await fetchLinkPreview(`http://127.0.0.1:${port}/`)).toBeNull();
      expect(hit).toBe(0);
      expect(
        await fetchLinkPreview('http://169.254.169.254/latest/meta-data/')
      ).toBeNull();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects non-http(s) input URLs and non-http(s) final response.url without leaking them', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    expect(await fetchLinkPreview('file:///etc/passwd')).toBeNull();
    expect(await fetchLinkPreview('javascript:alert(1)')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      htmlResponse(
        '<html><head><meta property="og:title" content="Evil" /></head></html>',
        { url: 'javascript:alert(1)' }
      )
    );
    expect(await fetchLinkPreview('https://public.example.com/redir')).toBeNull();

    fetchSpy.mockResolvedValueOnce(
      htmlResponse(
        '<html><head><meta property="og:title" content="Evil File" /></head></html>',
        { url: 'file:///etc/passwd' }
      )
    );
    expect(await fetchLinkPreview('https://public.example.com/file')).toBeNull();
  });

  it('drops non-http(s) og:image values and survives malformed og:image', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    fetchSpy.mockResolvedValueOnce(
      htmlResponse(
        '<html><head>' +
          '<meta property="og:title" content="Card A" />' +
          '<meta property="og:image" content="data:image/svg+xml,<svg/>" />' +
          '</head></html>',
        { url: 'https://public.example.com/a' }
      )
    );
    expect(await fetchLinkPreview('https://public.example.com/a')).toEqual({
      url: 'https://public.example.com/a',
      title: 'Card A',
      description: '',
      image: '',
    });

    fetchSpy.mockResolvedValueOnce(
      htmlResponse(
        '<html><head>' +
          '<meta property="og:title" content="Card B" />' +
          '<meta property="og:image" content="javascript:alert(1)" />' +
          '</head></html>',
        { url: 'https://public.example.com/b' }
      )
    );
    expect(await fetchLinkPreview('https://public.example.com/b')).toEqual({
      url: 'https://public.example.com/b',
      title: 'Card B',
      description: '',
      image: '',
    });

    fetchSpy.mockResolvedValueOnce(
      htmlResponse(
        '<html><head>' +
          '<meta property="og:title" content="Card C" />' +
          '<meta property="og:image" content="http://[::1" />' +
          '</head></html>',
        { url: 'https://public.example.com/c' }
      )
    );
    expect(await fetchLinkPreview('https://public.example.com/c')).toEqual({
      url: 'https://public.example.com/c',
      title: 'Card C',
      description: '',
      image: '',
    });
  });

  it('rejects non-html content, handles unknown charsets, and stops at </head> or 1MB', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    fetchSpy.mockResolvedValueOnce(
      htmlResponse('{"a":1}', { contentType: 'application/json' })
    );
    expect(await fetchLinkPreview('https://public.example.com/json')).toBeNull();

    fetchSpy.mockResolvedValueOnce(
      htmlResponse(
        '<html><head><title>Charset OK</title></head><body>ignored</body></html>',
        {
          url: 'https://public.example.com/cs',
          contentType: 'text/html; charset=bogus-charset',
        }
      )
    );
    expect(await fetchLinkPreview('https://public.example.com/cs')).toEqual({
      url: 'https://public.example.com/cs',
      title: 'Charset OK',
      description: '',
      image: '',
    });

    // Oversized single chunk (> 1 MB) without </head>: cancel reader and truncate <= 1 MB
    let cancelled = false;
    const huge = new TextEncoder().encode(
      '<html><head><title>Big</title>' + 'a'.repeat(1024 * 1024 + 50000)
    );
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(huge);
        controller.enqueue(
          new TextEncoder().encode('<meta property="og:description" content="past-cap" />')
        );
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
    Object.defineProperty(res, 'url', { value: 'https://public.example.com/big' });
    fetchSpy.mockResolvedValueOnce(res);

    const preview = await fetchLinkPreview('https://public.example.com/big');
    expect(preview?.title).toBe('Big');
    expect(preview?.description).toBe('');
    expect(cancelled).toBe(true);
  });

  it('mounts GET /posts/link-preview before /:id and throttles at 300/hour/IP (429 on 301st)', async () => {
    const getPost = vi.fn().mockResolvedValue({ id: 'should-not-hit' });
    const linkPreview = vi.fn().mockResolvedValue({
      url: 'https://example.com',
      title: 'Example',
      description: '',
      image: '',
    });

    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 3600000, limit: 300 }])],
      controllers: [PostsController],
      providers: [
        { provide: PostsService, useValue: { getPost } },
        { provide: AgentGraphService, useValue: {} },
        { provide: ShortLinkService, useValue: {} },
        { provide: ExtractContentService, useValue: { linkPreview } },
        Reflector,
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    const { ValidationPipe } = await import('@nestjs/common');
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    app.use((req: any, _res: any, next: any) => {
      req.org = { id: 'org-1' };
      req.user = { id: 'user-1' };
      next();
    });
    await app.listen(0, '127.0.0.1');

    try {
      const address = app.getHttpServer().address() as AddressInfo;
      const base = `http://127.0.0.1:${address.port}`;
      const first = await fetch(
        `${base}/posts/link-preview?url=${encodeURIComponent('https://example.com')}`
      );
      expect(first.status).toBe(200);
      expect((await first.json()).title).toBe('Example');
      expect(getPost).not.toHaveBeenCalled();

      // Reject non-http(s) query DTO with 400
      const bad = await fetch(
        `${base}/posts/link-preview?url=${encodeURIComponent('javascript:alert(1)')}`
      );
      expect(bad.status).toBe(400);

      // Verify 300/hour/IP throttle (guard runs before ValidationPipe, so 2 hits already spent)
      let lastStatus = 200;
      for (let i = 0; i < 299; i++) {
        const res = await fetch(
          `${base}/posts/link-preview?url=${encodeURIComponent('https://example.com')}`
        );
        lastStatus = res.status;
        if (lastStatus === 429) break;
      }
      expect(lastStatus).toBe(429);
    } finally {
      await app.close();
    }
  });
});

describe('S-F-1: Settings auto-link-preview & LinkedIn buildArticle SSRF', () => {
  it('enforces authenticated read and Sections.ADMIN write metadata on /settings/auto-link-preview', async () => {
    const readPolicies = Reflect.getMetadata(
      'check_policy',
      SettingsController.prototype.getAutoLinkPreview
    );
    const writePolicies = Reflect.getMetadata(
      'check_policy',
      SettingsController.prototype.updateAutoLinkPreview
    );
    expect(readPolicies).toBeUndefined();
    expect(writePolicies).toEqual([['create', 'admin']]);

    const invalidDto = await validate(
      plainToInstance(AutoLinkPreviewDto, { autoLinkPreview: 'true' })
    );
    const validDto = await validate(
      plainToInstance(AutoLinkPreviewDto, { autoLinkPreview: true })
    );
    expect(invalidDto.length).toBeGreaterThan(0);
    expect(validDto).toHaveLength(0);
  });

  it('routes LinkedIn buildArticle thumbnail download through SSRF-safe readOrFetch and falls back to no-thumbnail card on failure', async () => {
    const provider = new LinkedinProvider();
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      htmlResponse(
        '<html><head>' +
          '<meta property="og:title" content="Article Title" />' +
          '<meta property="og:description" content="Article Desc" />' +
          '<meta property="og:image" content="https://cdn.example.com/thumb.png" />' +
          '</head></html>',
        { url: 'https://example.com/article' }
      )
    );
    vi.stubGlobal('fetch', fetchSpy);

    const readOrFetchSpy = vi
      .spyOn(provider as any, 'readOrFetch')
      .mockRejectedValueOnce(new Error('Blocked IP'));

    const result = await (provider as any).buildArticle(
      'https://example.com/article',
      'tok',
      'person-1',
      'personal'
    );
    expect(readOrFetchSpy).toHaveBeenCalledWith(
      'https://cdn.example.com/thumb.png',
      false,
      15 * 1024 * 1024
    );
    expect(result).toEqual({
      article: {
        source: 'https://example.com/article',
        title: 'Article Title',
        description: 'Article Desc',
      },
      poll: [],
    });
  });

  it('verifies LinkedIn readOrFetch uses getSsrfSafeAxios and applies maxBytes cap when fetching remote thumbnail URLs', async () => {
    const provider = new LinkedinProvider();
    const axiosClient = vi.fn().mockResolvedValueOnce({ data: Buffer.from('ok') });
    const ssrfSpy = vi
      .spyOn(provider as any, 'getSsrfSafeAxios')
      .mockReturnValue(axiosClient);

    const buf = await (provider as any).readOrFetch(
      'https://cdn.example.com/thumb.png',
      false,
      15 * 1024 * 1024
    );
    expect(ssrfSpy).toHaveBeenCalledTimes(1);
    expect(axiosClient).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://cdn.example.com/thumb.png',
        method: 'GET',
        maxContentLength: 15 * 1024 * 1024,
        maxBodyLength: 15 * 1024 * 1024,
      })
    );
    expect(buf.toString()).toBe('ok');
  });
});

describe('S-F-2: PostsService.getPreviewLinkCard, 4-condition firstLink backfill & PublicController.getPreview', () => {
  it('caches link preview results (including null misses) in Redis for 1h and rejects non-http(s) URLs', async () => {
    const store = new Map<string, { value: string; ex: number }>();
    const getSpy = vi
      .spyOn(ioRedis, 'get')
      .mockImplementation(async (key: any) => store.get(String(key))?.value ?? null);
    const setSpy = vi
      .spyOn(ioRedis, 'set')
      .mockImplementation(async (key: any, val: any, _mode: any, ex: any) => {
        store.set(String(key), { value: String(val), ex: Number(ex) });
        return 'OK';
      });

    const fetchSpy = vi.fn().mockResolvedValue(
      htmlResponse(
        '<html><head><meta property="og:title" content="Cached Title" /></head></html>',
        { url: 'https://public.example.com/post' }
      )
    );
    vi.stubGlobal('fetch', fetchSpy);

    const svc = Object.create(PostsService.prototype) as PostsService;
    (svc as any)._integrationManager = {
      getSocialIntegration: (id: string) =>
        id === 'facebook' ? { autoLinkPreview: true } : {},
    };

    const post = {
      settings: JSON.stringify({ url: 'https://public.example.com/post' }),
      image: '[]',
      integration: { providerIdentifier: 'facebook' },
    };

    // 5 consecutive calls -> 1 fetch, 5 reads, TTL 3600s
    for (let i = 0; i < 5; i++) {
      const card = await (svc as any).getPreviewLinkCard(post);
      expect(card?.title).toBe('Cached Title');
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(getSpy).toHaveBeenCalledTimes(5);
    expect(setSpy).toHaveBeenCalledWith(
      'link-preview:https://public.example.com/post',
      expect.any(String),
      'EX',
      3600
    );

    // Null miss is cached for 1h (5 calls -> 1 fetch)
    fetchSpy.mockClear();
    fetchSpy.mockResolvedValue(
      htmlResponse('not html', { contentType: 'application/json' })
    );
    const missPost = {
      settings: JSON.stringify({ url: 'https://public.example.com/miss' }),
      image: '[]',
      integration: { providerIdentifier: 'facebook' },
    };
    for (let i = 0; i < 5; i++) {
      expect(await (svc as any).getPreviewLinkCard(missPost)).toBeNull();
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(store.get('link-preview:https://public.example.com/miss')).toEqual({
      value: 'null',
      ex: 3600,
    });

    // Non-http(s) URL refused before Redis or fetch
    fetchSpy.mockClear();
    getSpy.mockClear();
    expect(
      await (svc as any).getPreviewLinkCard({
        settings: JSON.stringify({ url: 'javascript:alert(1)' }),
        image: '[]',
        integration: { providerIdentifier: 'facebook' },
      })
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSpy).not.toHaveBeenCalled();

    // Cached entry with poisoned non-http(s) url or og:image is sanitized
    store.set('link-preview:https://public.example.com/poison', {
      value: JSON.stringify({
        url: 'javascript:alert(1)',
        title: 'Bad',
        description: '',
        image: '',
      }),
      ex: 3600,
    });
    expect(
      await (svc as any).getPreviewLinkCard({
        settings: JSON.stringify({ url: 'https://public.example.com/poison' }),
        image: '[]',
        integration: { providerIdentifier: 'facebook' },
      })
    ).toBeNull();
  });

  it('applies four-condition firstLink backfill on createPost and keeps explicit empty string suppressing card', async () => {
    const createOrUpdatePosts = vi.fn().mockImplementation(async (_orgId, body) =>
      body.posts.map((p: any, i: number) => [{ id: `saved-${i}`, state: 'DRAFT' }])
    );
    const getAutoLinkPreview = vi.fn().mockResolvedValue({ autoLinkPreview: true });

    const makeSvc = (orgEnabled: boolean) => {
      getAutoLinkPreview.mockResolvedValue({ autoLinkPreview: orgEnabled });
      return new PostsService(
        {
          countPostsOfOtherOrganizations: vi.fn().mockResolvedValue(0),
          createOrUpdatePosts,
        } as any,
        {
          getSocialIntegration: (id: string) =>
            id === 'facebook'
              ? { autoLinkPreview: true, stripLinks: () => false }
              : { autoLinkPreview: false, stripLinks: () => false },
        } as any,
        {
          getIntegrationById: vi.fn().mockImplementation(async (_o, id) => ({
            id,
            name: id,
            providerIdentifier: id === 'ch-x' ? 'x' : 'facebook',
          })),
        } as any,
        {} as any,
        { convertTextToShortLinks: vi.fn(async (_o, m) => m) } as any,
        {} as any,
        { client: { getRawClient: () => null } } as any,
        {} as any,
        { canAttach: vi.fn().mockResolvedValue(true) } as any,
        { getAutoLinkPreview } as any
      );
    };

    const runSave = async (orgEnabled: boolean, post: any) => {
      createOrUpdatePosts.mockClear();
      const svc = makeSvc(orgEnabled);
      vi.spyOn(svc as any, 'postingIntegration').mockImplementation(
        async (_o: string, int: any) => ({
          id: int.id,
          name: int.id,
          providerIdentifier: int.id === 'ch-x' ? 'x' : 'facebook',
        })
      );
      vi.spyOn(svc as any, 'detachStaleAnchors').mockResolvedValue(undefined);
      vi.spyOn(svc, 'startWorkflow').mockResolvedValue(undefined as any);
      await svc.createPost(
        'org-1',
        { type: 'draft', date: '2027-01-01T00:00:00Z', shortLink: false, posts: [post] } as any,
        'WEB'
      );
      return createOrUpdatePosts.mock.calls[0][1].posts[0].settings.url;
    };

    // 1. All 4 conditions met -> fills firstLink
    expect(
      await runSave(true, {
        integration: { id: 'ch-fb' },
        settings: { __type: 'facebook' },
        value: [{ content: 'Read https://example.com/a &amp; more', image: [] }],
      })
    ).toBe('https://example.com/a');

    // 2. Org toggle off -> stays undefined
    expect(
      await runSave(false, {
        integration: { id: 'ch-fb' },
        settings: { __type: 'facebook' },
        value: [{ content: 'Read https://example.com/a', image: [] }],
      })
    ).toBeUndefined();

    // 3. Provider autoLinkPreview false -> stays undefined
    expect(
      await runSave(true, {
        integration: { id: 'ch-x' },
        settings: { __type: 'x' },
        value: [{ content: 'Read https://example.com/a', image: [] }],
      })
    ).toBeUndefined();

    // 4. Explicit empty string -> preserved (suppresses card)
    expect(
      await runSave(true, {
        integration: { id: 'ch-fb' },
        settings: { __type: 'facebook', url: '' },
        value: [{ content: 'Read https://example.com/a', image: [] }],
      })
    ).toBe('');

    // 5. Image attached -> stays undefined
    expect(
      await runSave(true, {
        integration: { id: 'ch-fb' },
        settings: { __type: 'facebook' },
        value: [{ content: 'Read https://example.com/a', image: [{ path: 'x.png' }] }],
      })
    ).toBeUndefined();
  });

  it('PublicController.getPreview attaches linkPreview only to index 0 and preserves browserPlatformPicture fallback', async () => {
    const getPostsRecursively = vi.fn().mockResolvedValue([
      {
        id: 'p-1',
        childrenPost: [],
        batchId: 'b-1',
        automationId: 'a-1',
        integration: {
          id: 'i-1',
          name: 'Browser IG',
          picture: null,
          providerIdentifier: 'browser-instagram',
          profile: 'ig_browser',
        },
      },
      {
        id: 'p-2',
        childrenPost: [],
        batchId: 'b-1',
        automationId: null,
        integration: {
          id: 'i-2',
          name: 'FB Page',
          picture: 'https://cdn.example.com/fb.png',
          providerIdentifier: 'facebook',
          profile: 'fb_page',
        },
      },
    ]);
    const getPreviewLinkCard = vi.fn().mockResolvedValue({
      url: 'https://example.com/article',
      title: 'Card Title',
      description: 'Card Desc',
      image: 'https://example.com/img.png',
    });

    const ctrl = new PublicController(
      {} as any,
      {} as any,
      { getPostsRecursively, getPreviewLinkCard } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );

    const out = await ctrl.getPreview('p-1');
    expect(getPreviewLinkCard).toHaveBeenCalledTimes(1);
    expect(out[0].linkPreview).toEqual({
      url: 'https://example.com/article',
      title: 'Card Title',
      description: 'Card Desc',
      image: 'https://example.com/img.png',
    });
    expect(out[1]).not.toHaveProperty('linkPreview');
    expect(out[0].integration?.picture).toContain('instagram');
    expect(out[1].integration?.id).toBe('i-2');
    expect(out[0]).not.toHaveProperty('batchId');
    expect(out[0]).not.toHaveProperty('automationId');
  });
});
