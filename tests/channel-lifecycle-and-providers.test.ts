import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TelegramBot from 'node-telegram-bot-api';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import {
  officialChannel,
  postableChannel,
} from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/channel-access';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { GmbProvider } from '@gitroom/nestjs-libraries/integrations/social/gmb.provider';
import { LinkedinProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.provider';
import { LinkedinPageProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.page.provider';
import { TelegramProvider } from '@gitroom/nestjs-libraries/integrations/social/telegram.provider';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { ShortLinkService } from '@gitroom/nestjs-libraries/short-linking/short.link.service';
import {
  convertToAscii,
  stripHtmlValidation,
} from '@gitroom/helpers/utils/strip.html.validation';
import {
  hasLinks,
  stripLinks,
} from '@gitroom/helpers/utils/strip.links';
import { XProvider } from '@gitroom/nestjs-libraries/integrations/social/x.provider';
import { NotEnoughScopes } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeDashboardHarness } from './fixtures/dashboard-harness';
import { matchesIntegrationWhere } from './fixtures/integration-where';

vi.hoisted(() => {
  process.env.REDIS_URL = '';
  process.env.STORAGE_PROVIDER = 'local';
  process.env.UPLOAD_DIRECTORY = '/tmp/postiz-ticket-08-test-uploads';
  process.env.FRONTEND_URL = 'https://app.example.test';
  process.env.NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY = 'uploads';
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function createPostsHarness() {
  const integrations: Array<Record<string, any>> = [];
  const posts: Array<Record<string, any>> = [];
  const createOrUpdatePosts = vi.fn(async (_orgId: string, body: any) =>
    body.posts.map((p: any, idx: number) => [
      {
        id: `saved-${idx}`,
        group: p.group || `grp-${idx}`,
        state: body.type === 'draft' ? 'DRAFT' : 'QUEUE',
        browserWorkflowId: null,
        content: p.value?.[0]?.content || '',
      },
    ])
  );
  const startWorkflow = vi.fn(async () => ({}));

  const integrationRepo = new IntegrationRepository(
    {
      model: {
        integration: {
          findFirst: async ({ where }: any) => {
            const found = integrations.find((row) =>
              matchesIntegrationWhere(row, where)
            );
            return found ? { ...found } : null;
          },
        },
      },
    } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    new EncryptionService()
  );

  const postsRepo = {
    countPostsOfOtherOrganizations: vi.fn(async () => 0),
    createOrUpdatePosts,
    getPostById: vi.fn(async (id: string, orgId: string) => {
      const found = posts.find(
        (p) => p.id === id && p.organizationId === orgId && !p.deletedAt
      );
      if (!found) return null;
      const integration = integrations.find((i) => i.id === found.integrationId);
      return { ...found, integration };
    }),
    getPost: vi.fn(async (id: string, _inc: boolean, orgId?: string) => {
      const found = posts.find(
        (p) => p.id === id && (!orgId || p.organizationId === orgId) && !p.deletedAt
      );
      if (!found) return null;
      const integration = integrations.find((i) => i.id === found.integrationId);
      return { ...found, integration, childrenPost: [] };
    }),
    getAnchoredCommentsForPost: vi.fn(async () => []),
    changeDate: vi.fn(async () => ({ post: {}, startWorkflow: false })),
    changeScheduledState: vi.fn(async () => ({ browserWorkflowId: null })),
    updateUnpublishedPost: vi.fn(async () => true),
  };

  const shortLinkService = new ShortLinkService();
  const service = new PostsService(
    postsRepo as any,
    new IntegrationManager(),
    {
      getIntegrationById: (org: string, id: string, actor?: any) =>
        integrationRepo.getIntegrationById(org, id, actor),
    } as any,
    {} as any,
    shortLinkService,
    {} as any,
    {
      client: {
        getRawClient: () => ({
          workflow: {
            list: async function* () {},
            start: startWorkflow,
          },
        }),
      },
    } as any,
    {} as any,
    { canAttach: async () => false, subscribeIntegration: async () => {} } as any
  );

  return {
    integrations,
    posts,
    integrationRepo,
    postsRepo,
    createOrUpdatePosts,
    shortLinkService,
    service,
  };
}

describe('Ticket 08 Slice 1: Deleted-channel rejection at postingIntegration', () => {
  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', 'ticket08-local-secret');
  });

  it('rejects deleted official and browser channels on create, validate, mapTypeToPost, and browser reschedule while leaving global predicates unchanged', async () => {
    const {
      integrations,
      posts,
      integrationRepo,
      createOrUpdatePosts,
      service,
    } = createPostsHarness();

    integrations.push(
      {
        id: 'ch-deleted-official',
        organizationId: 'org-1',
        name: 'Deleted X',
        providerIdentifier: 'x',
        token: 'tok',
        refreshToken: '',
        disabled: false,
        deletedAt: new Date('2026-12-01T00:00:00Z'),
        browserBindingId: null,
        additionalSettings: '[]',
      },
      {
        id: 'ch-deleted-browser',
        organizationId: 'org-1',
        name: 'Deleted Browser TikTok',
        providerIdentifier: 'browser-tiktok',
        token: 'tok',
        refreshToken: '',
        disabled: false,
        deletedAt: new Date('2026-12-01T00:00:00Z'),
        browserBindingId: 'bind-1',
        browserBinding: { active: true, merchant: { enabled: true } },
        additionalSettings: '[]',
      },
      {
        id: 'ch-active-official',
        organizationId: 'org-1',
        name: 'Active X',
        providerIdentifier: 'x',
        token: 'tok',
        refreshToken: '',
        disabled: false,
        deletedAt: null,
        browserBindingId: null,
        additionalSettings: '[]',
      }
    );

    // Global predicates remain unchanged: officialChannel and postableChannel
    // still do not exclude deletedAt on official rows.
    expect(
      matchesIntegrationWhere(integrations[0], officialChannel)
    ).toBe(true);
    expect(
      matchesIntegrationWhere(integrations[0], postableChannel)
    ).toBe(true);
    expect(
      await integrationRepo.getIntegrationById('org-1', 'ch-deleted-official')
    ).not.toBeNull();

    const makeBody = (integrationId: string, type: 'schedule' | 'draft' = 'schedule') =>
      ({
        type,
        shortLink: false,
        date: '2026-12-20T10:00:00.000Z',
        tags: [],
        posts: [
          {
            integration: { id: integrationId },
            group: 'grp-1',
            settings: { __type: 'x', who_can_reply_post: 'everyone' },
            value: [{ content: 'Hello deleted channel', delay: 0, image: [] }],
          },
        ],
      } as any);

    for (const deletedId of ['ch-deleted-official', 'ch-deleted-browser']) {
      await expect(
        service.validatePosts('org-1', makeBody(deletedId).posts)
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.mapTypeToPost(makeBody(deletedId), 'org-1')
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.createPost('org-1', makeBody(deletedId, 'schedule'), 'WEB')
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.createPost('org-1', makeBody(deletedId, 'draft'), 'WEB')
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    // Browser reschedule / status change / unpublished post edit also reject deleted channels
    posts.push(
      {
        id: 'post-del-browser',
        organizationId: 'org-1',
        integrationId: 'ch-deleted-browser',
        group: 'grp-b',
        state: 'QUEUE',
        publishDate: new Date('2026-12-20T10:00:00Z'),
        content: 'Browser post',
        image: '[]',
        settings: JSON.stringify({ __type: 'browser-tiktok' }),
        deletedAt: null,
        parentPostId: null,
        browserWorkflowId: 'wf-1',
      },
      {
        id: 'post-del-official',
        organizationId: 'org-1',
        integrationId: 'ch-deleted-official',
        group: 'grp-o',
        state: 'QUEUE',
        publishDate: new Date('2026-12-20T10:00:00Z'),
        content: 'Official post',
        image: '[]',
        settings: JSON.stringify({ __type: 'x' }),
        deletedAt: null,
        parentPostId: null,
      }
    );

    await expect(
      service.changeDate('org-1', 'post-del-browser', '2026-12-21T10:00:00.000Z', 'schedule')
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.changePostStatus('org-1', 'post-del-browser', 'schedule')
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updatePostSettings('org-1', 'post-del-official', { who_can_reply_post: 'everyone' })
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(createOrUpdatePosts).not.toHaveBeenCalled();

    // Active channel succeeds
    const created = await service.createPost(
      'org-1',
      makeBody('ch-active-official', 'schedule'),
      'WEB'
    );
    expect(created).toHaveLength(1);
    expect(createOrUpdatePosts).toHaveBeenCalledTimes(1);
  });
});

describe('Ticket 08 Slice 2: X article vs ordinary post stripLinks, short-linking, and formatted links', () => {
  const defaultProvider = ShortLinkService.provider;

  afterEach(() => {
    ShortLinkService.provider = defaultProvider;
  });

  it('preserves X article links and <img src> under STRIP_LINKS_FROM_X_POSTS while skipping short-linking and stripping ordinary X posts before short-linking', async () => {
    vi.stubEnv('STRIP_LINKS_FROM_X_POSTS', 'true');
    const converted: string[] = [];
    let counter = 0;
    ShortLinkService.provider = {
      shortLinkDomain: 'sho.rt',
      convertLinkToShortLink: async (_id: string, url: string) => {
        converted.push(url);
        return `https://sho.rt/${++counter}`;
      },
      convertShortLinkToLink: async (url: string) => url,
      linksStatistics: async () => [],
      getAllLinksStatistics: async () => [],
    };

    const { integrations, createOrUpdatePosts, service } = createPostsHarness();
    integrations.push({
      id: 'ch-x',
      organizationId: 'org-1',
      name: 'Main X',
      providerIdentifier: 'x',
      token: 'tok',
      refreshToken: '',
      disabled: false,
      deletedAt: null,
      browserBindingId: null,
      additionalSettings: '[]',
    });

    const articleBody =
      '<p>Read <a href="https://example.com/guide">our guide</a> and https://example.com/notes</p><img alt="chart" src="https://cdn.example/uploads/inline.png" />';

    // 1. X article with shortLink: false keeps links and inline image src intact
    await service.createPost(
      'org-1',
      {
        type: 'schedule',
        shortLink: false,
        date: '2026-12-20T10:00:00.000Z',
        tags: [],
        posts: [
          {
            integration: { id: 'ch-x' },
            group: 'grp-article-plain',
            settings: {
              __type: 'x',
              post_type: 'article',
              article_title: 'Longform',
              article_status: 'published',
            },
            value: [{ content: articleBody, delay: 0, image: [] }],
          },
        ],
      } as any,
      'WEB'
    );
    expect(createOrUpdatePosts.mock.calls.at(-1)?.[1].posts[0].value[0].content).toBe(
      articleBody
    );
    expect(converted).toEqual([]);

    // 2. X article with shortLink: true runs short-linking, skips <img src>, and keeps links
    await service.createPost(
      'org-1',
      {
        type: 'schedule',
        shortLink: true,
        date: '2026-12-20T10:00:00.000Z',
        tags: [],
        posts: [
          {
            integration: { id: 'ch-x' },
            group: 'grp-article-short',
            settings: {
              __type: 'x',
              post_type: 'article',
              article_title: 'Longform',
              article_status: 'published',
            },
            value: [{ content: articleBody, delay: 0, image: [] }],
          },
        ],
      } as any,
      'WEB'
    );
    const savedArticle =
      createOrUpdatePosts.mock.calls.at(-1)?.[1].posts[0].value[0].content;
    expect(converted).toEqual([
      'https://example.com/guide',
      'https://example.com/notes',
    ]);
    expect(savedArticle).toContain('https://sho.rt/1');
    expect(savedArticle).toContain('https://sho.rt/2');
    expect(savedArticle).toContain(
      'src="https://cdn.example/uploads/inline.png"'
    );

    // 3. Ordinary X tweet with shortLink: true evaluates stripLinks BEFORE short-linking
    converted.length = 0;
    await service.createPost(
      'org-1',
      {
        type: 'schedule',
        shortLink: true,
        date: '2026-12-20T10:00:00.000Z',
        tags: [],
        posts: [
          {
            integration: { id: 'ch-x' },
            group: 'grp-tweet',
            settings: {
              __type: 'x',
              post_type: 'post',
              who_can_reply_post: 'everyone',
            },
            value: [
              {
                content: 'Check https://example.com/blog today!',
                delay: 0,
                image: [],
              },
            ],
          },
        ],
      } as any,
      'WEB'
    );
    expect(converted).toEqual([]);
    expect(
      createOrUpdatePosts.mock.calls.at(-1)?.[1].posts[0].value[0].content
    ).toBe('Check today!');

    // Direct provider contract check
    const xProvider = new XProvider();
    expect(xProvider.stripLinks({ post_type: 'article' })).toBe(false);
    expect(xProvider.stripLinks({ post_type: 'post' })).toBe(true);
    expect(xProvider.stripLinks()).toBe(true);
  });

  it('excludes <img src> URLs from askShortLinkedin and convertTextToShortLinks and preserves formatted links in convertToAscii', async () => {
    const converted: string[] = [];
    ShortLinkService.provider = {
      shortLinkDomain: 'sho.rt',
      convertLinkToShortLink: async (_id: string, url: string) => {
        converted.push(url);
        return `https://sho.rt/link`;
      },
      convertShortLinkToLink: async (url: string) => url,
      linksStatistics: async () => [],
      getAllLinksStatistics: async () => [],
    };
    const shortLinks = new ShortLinkService();

    expect(
      shortLinks.askShortLinkedin([
        '<p>Image only</p><img class="media" src="https://cdn.example.com/photo.jpg" />',
      ])
    ).toBe(false);
    expect(
      shortLinks.askShortLinkedin([
        '<p>Visit https://example.com/page</p><img src="https://cdn.example.com/photo.jpg" />',
      ])
    ).toBe(true);

    const [result] = await shortLinks.convertTextToShortLinks('org-1', [
      '<p>See https://example.com/a?x=1&amp;y=2</p><img src="https://cdn.example.com/photo.jpg" />',
    ]);
    expect(converted).toEqual(['https://example.com/a?x=1&y=2']);
    expect(result).toContain('https://sho.rt/link');
    expect(result).toContain('src="https://cdn.example.com/photo.jpg"');

    const image = '<img src="https://cdn.example.com/photo.jpg" />';
    const url = 'https://cdn.example.com/photo.jpg';
    for (const messages of [[image, url], [image + url]]) {
      expect(shortLinks.askShortLinkedin(messages)).toBe(true);
      const shortened = await shortLinks.convertTextToShortLinks('org-1', messages);
      expect(shortened.join('')).toBe(image + 'https://sho.rt/link');
    }

    // Bold/underline ASCII conversion keeps links, tags, and mentions usable
    const convertedHtml = convertToAscii(
      '<strong>Bold https://example.com/Path_1 <span data-mention-id="m1">@alice</span></strong> and <u>underlined postiz.com/docs</u>'
    );
    expect(convertedHtml).toContain('https://example.com/Path_1');
    expect(convertedHtml).toContain('<span data-mention-id="m1">@alice</span>');
    expect(convertedHtml).toContain('postiz.com/docs');
    expect(convertedHtml).toContain('𝗕𝗼𝗹𝗱');
    expect(convertedHtml).toContain('u̲n̲d̲e̲r̲l̲i̲n̲e̲d̲');

    // Fork no-entity-decoding in html mode remains preserved
    expect(
      stripHtmlValidation(
        'html',
        '<p><a href="https://example.com" title="A &lt; B &amp; &quot;C&quot;">&lt;script&gt;</a></p>',
        false
      )
    ).toBe(
      '<p><a href="https://example.com" title="A &lt; B &amp; &quot;C&quot;">&lt;script&gt;</a></p>'
    );

    // Unified strip.links patterns
    expect(hasLinks('postiz.com')).toBe(true);
    expect(stripLinks('Visit (https://a.com/x) today.')).toBe('Visit () today.');
    expect(stripLinks("See https://postiz.com's docs.")).toBe("See 's docs.");
    expect(stripLinks('<a href="https://a.com">https://a.com</a> next')).toBe(
      'next'
    );
  });
});

describe('Ticket 08 Slice 3: NoAuthIntegrationsController connection-failure logging', () => {
  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', 'ticket08-oauth-secret');
  });

  it('logs expired/used state, connect rejection, and reconnect migration rejection without tokens or state, rethrowing original errors', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: any[]) => {
      logs.push(
        args
          .map((a) =>
            a instanceof Error ? `${a.name}: ${a.message}` : String(a)
          )
          .join(' ')
      );
    });

    const provider = {
      identifier: 'x',
      isBetweenSteps: false,
      scopes: [],
      generateAuthUrl: vi.fn(async () => ({
        url: 'https://oauth.example/x?state=secret-state-123',
        codeVerifier: 'secret-verifier-456',
        state: 'secret-state-123',
      })),
      authenticate: vi.fn(async () => ({
        id: 'acct-new-99',
        name: 'Account',
        username: 'acct',
        accessToken: 'secret-access-token-789',
        refreshToken: 'secret-refresh-token-012',
        expiresIn: 3600,
      })),
      migrationMatch: () => false,
    };

    const h = makeDashboardHarness({ x: provider });

    // 1. Expired or already-used state (organization was stored for a different provider / expired verifier)
    await expect(
      h.callbackController.connectSocialMedia('x', {
        state: 'secret-state-123',
        code: 'code-1',
        timezone: '0',
      } as any)
    ).rejects.toMatchObject({
      status: 400,
      message:
        'This connection link expired or was already used, please connect the channel again',
    });
    expect(logs.some((l) => l.includes('Connect link expired or already used for x in organization'))).toBe(true);

    // 2. Connect rejected (provider returns error string) during reconnect
    logs.length = 0;
    await h.authController.getIntegrationUrl('x', 'acct-old-1', '', '', '', h.orgA as any);
    provider.authenticate.mockResolvedValueOnce('Insufficient permissions granted' as any);
    await expect(
      h.callbackController.connectSocialMedia('x', {
        state: 'secret-state-123',
        code: 'code-2',
        timezone: '0',
      } as any)
    ).rejects.toBeInstanceOf(NotEnoughScopes);
    expect(
      logs.some((l) =>
        l.includes(
          'Connect rejected for x in organization org-a, reconnect of channel acct-old-1: Insufficient permissions granted'
        )
      )
    ).toBe(true);

    // 3. Reconnect migration rejected (refresh != id and no migration target)
    logs.length = 0;
    provider.generateAuthUrl.mockResolvedValueOnce({
      url: 'https://oauth.example/x?state=secret-state-999',
      codeVerifier: 'secret-verifier-999',
      state: 'secret-state-999',
    });
    await h.authController.getIntegrationUrl('x', 'acct-old-1', '', '', '', h.orgA as any);
    await expect(
      h.callbackController.connectSocialMedia('x', {
        state: 'secret-state-999',
        code: 'code-3',
        timezone: '0',
      } as any)
    ).rejects.toMatchObject({
      message: 'Please refresh the channel that needs to be refreshed',
    });
    expect(
      logs.some((l) =>
        l.includes(
          'Reconnect rejected for x channel acct-old-1 in organization org-a, connected account acct-new-99:'
        )
      )
    ).toBe(true);

    // Never log tokens, code verifiers, or OAuth state
    const joined = logs.join('\n');
    expect(joined).not.toContain('secret-state-123');
    expect(joined).not.toContain('secret-state-999');
    expect(joined).not.toContain('secret-verifier-456');
    expect(joined).not.toContain('secret-verifier-999');
    expect(joined).not.toContain('secret-access-token-789');
    expect(joined).not.toContain('secret-refresh-token-012');
  });
});

describe('Ticket 08 Slice 4: Stopped-post curatedError reasons & IG session-expiry rewrite', () => {
  it('returns platform- and channel-named stopped-post reasons for Refresh channel needed, Channel disabled, and workflow refresh_token failures', async () => {
    const errorRows = [
      {
        id: 'p-reconn',
        content: 'Post 1',
        publishDate: new Date('2026-12-10T10:00:00Z'),
        releaseURL: null,
        releaseId: null,
        state: 'ERROR',
        error: 'Refresh channel needed',
        browserWorkflowId: null,
        browserDueAt: null,
        browserOccurrences: [],
        intervalInDays: null,
        group: 'g-1',
        creationMethod: 'WEB',
        settings: '{}',
        tags: [],
        integration: {
          id: 'i-ig',
          providerIdentifier: 'instagram',
          name: 'Acme IG',
          picture: '/ig.png',
        },
      },
      {
        id: 'p-disabled',
        content: 'Post 2',
        publishDate: new Date('2026-12-10T11:00:00Z'),
        releaseURL: null,
        releaseId: null,
        state: 'ERROR',
        error: 'Channel disabled',
        browserWorkflowId: null,
        browserDueAt: null,
        browserOccurrences: [],
        intervalInDays: null,
        group: 'g-2',
        creationMethod: 'WEB',
        settings: '{}',
        tags: [],
        integration: {
          id: 'i-x',
          providerIdentifier: 'x',
          name: 'Acme X',
          picture: '/x.png',
        },
      },
      {
        id: 'p-wf-refresh',
        content: 'Post 3',
        publishDate: new Date('2026-12-10T12:00:00Z'),
        releaseURL: null,
        releaseId: null,
        state: 'ERROR',
        error: JSON.stringify({
          cause: {
            type: 'refresh_token',
            failure: { message: 'Token expired' },
          },
        }),
        browserWorkflowId: null,
        browserDueAt: null,
        browserOccurrences: [],
        intervalInDays: null,
        group: 'g-3',
        creationMethod: 'WEB',
        settings: '{}',
        tags: [],
        integration: {
          id: 'i-fb',
          providerIdentifier: 'facebook',
          name: 'Acme FB',
          picture: '/fb.png',
        },
      },
      {
        id: 'p-wf-nested-refresh',
        content: 'Post 4',
        publishDate: new Date('2026-12-10T13:00:00Z'),
        releaseURL: null,
        releaseId: null,
        state: 'ERROR',
        error: JSON.stringify({
          failure: {
            cause: {
              applicationFailureInfo: { type: 'refresh_token' },
              message: 'OAuth revoked',
            },
          },
        }),
        browserWorkflowId: null,
        browserDueAt: null,
        browserOccurrences: [],
        intervalInDays: null,
        group: 'g-4',
        creationMethod: 'WEB',
        settings: '{}',
        tags: [],
        integration: {
          id: 'i-li',
          providerIdentifier: 'linkedin',
          name: 'Acme LI',
          picture: '/li.png',
        },
      },
    ];

    const repo = new PostsRepository(
      {
        model: {
          post: {
            findMany: async () => errorRows,
          },
          browserPostOccurrence: {
            findMany: async () => [],
          },
        },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      new EncryptionService()
    );

    const posts = await repo.getPosts('org-1', {
      startDate: '2026-12-01T00:00:00.000Z',
      endDate: '2026-12-30T00:00:00.000Z',
    } as any);

    expect(posts.map((p) => p.error)).toEqual([
      "We couldn't post to Instagram because your Acme IG channel needs to be reconnected.",
      "We couldn't post to X because your Acme X channel is disabled.",
      "We couldn't post to Facebook because your Acme FB channel needs to be reconnected.",
      "We couldn't post to Linkedin because your Acme LI channel needs to be reconnected.",
    ]);

    const ig = new InstagramProvider();
    expect(
      ig.handleErrors(
        '{"error":{"message":"Error validating access token: The session has been invalidated because the user changed their password or Facebook has changed the session for security reasons.","code":190,"error_subcode":460}}',
        400
      )
    ).toEqual({
      type: 'refresh-token',
      value:
        'Your Instagram session has been invalidated, this can happen after a password change or a security check by Instagram, please reconnect your channel',
    });
  });
});

describe('Ticket 08 Slice 5: Telegram getBotLinks, no-match log, and /connect Redis NX pairing', () => {
  it('returns channel/group links + QR from GET /integrations/telegram/links, logs unmatched updates, and preserves Redis NX /connect pairing', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: any[]) => {
      logs.push(args.map((a) => String(a)).join(' '));
    });

    vi.spyOn(TelegramBot.prototype, 'getMe').mockResolvedValue({
      id: 4242,
      is_bot: true,
      first_name: 'PostizBot',
      username: 'postiz_test_bot',
    } as any);
    vi.spyOn(TelegramBot.prototype, 'getChat').mockResolvedValue({
      id: -100998877,
      title: 'Merchant Group',
      username: 'merchant_group',
      type: 'supergroup',
    } as any);
    vi.spyOn(TelegramBot.prototype, 'sendMessage').mockResolvedValue({
      message_id: 901,
    } as any);
    vi.spyOn(TelegramBot.prototype, 'getChatMember').mockResolvedValue({
      status: 'administrator',
    } as any);
    vi.spyOn(TelegramBot.prototype, 'deleteMessage').mockResolvedValue(true as any);

    const telegram = new TelegramProvider();
    const { authController } = makeDashboardHarness({ telegram });
    const links = await authController.getTelegramLinks();
    expect(links.username).toBe('postiz_test_bot');
    expect(links.channel.url).toBe(
      'https://t.me/postiz_test_bot?startchannel&admin=post_messages+delete_messages'
    );
    expect(links.group.url).toBe(
      'https://t.me/postiz_test_bot?startgroup&admin=delete_messages'
    );
    expect(links.channel.qrCode).toMatch(/^data:image\/png;base64,/);
    expect(links.group.qrCode).toMatch(/^data:image\/png;base64,/);

    const getUpdatesSpy = vi.spyOn(TelegramBot.prototype, 'getUpdates');

    // Unmatched updates emit diagnostic log and advance offset
    getUpdatesSpy.mockResolvedValueOnce([
      {
        update_id: 100,
        message: {
          message_id: 1,
          chat: { id: -1001, username: 'other_chat', type: 'group' },
          text: '/connect wrong_word',
        },
      } as any,
    ]);
    const miss = await telegram.getBotId({ word: 'right_word' });
    expect(miss).toEqual({ lastChatId: 101 });
    expect(logs).toContain('Telegram connect: no match, updates received: 1');
    expect(logs.join('\n')).not.toMatch(
      /right_word|wrong_word|\/connect|other_chat|-1001/
    );

    // Matching /connect <word> pairs via Redis NX and binds to callback state
    await ioRedis.del('telegramPair:right_word');
    getUpdatesSpy.mockResolvedValueOnce([
      {
        update_id: 101,
        channel_post: {
          message_id: 2,
          chat: { id: -100998877, username: 'merchant_group', type: 'channel' },
          text: '/connect right_word',
        },
      } as any,
    ]);
    const hit = await telegram.getBotId({ word: 'right_word' });
    expect(hit).toEqual({ chatId: -100998877 });

    // Redis NX prevents another chat from overwriting the claimed pairing word
    const hijacked = await ioRedis.set(
      'telegramPair:right_word',
      '-999',
      'EX',
      3600,
      'NX'
    );
    expect(hijacked).toBeNull();

    // Another callback state cannot steal the pairing once claimed
    const authed = await telegram.authenticateForCallback('right_word', 'state-a');
    expect(authed).toMatchObject({
      id: 'merchant_group',
      name: 'Merchant Group',
      accessToken: '-100998877',
    });
    expect(await telegram.authenticateForCallback('right_word', 'state-b')).toBe(
      'No chat found'
    );
    // Same state-a retry after failed DB write still succeeds
    expect(await telegram.authenticateForCallback('right_word', 'state-a')).toMatchObject({
      id: 'merchant_group',
    });
  });
});

describe('Ticket 08 Slice 6: GMB, LinkedIn, and OpenAI providers', () => {
  it('logs GMB account/location/missing-location errors while preserving address assembly, video validation, and location recheck', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: any[]) => {
      errors.push(args.map((a) => String(a)).join(' '));
    });

    const gmb = new GmbProvider();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (
        url.includes('mybusinessaccountmanagement.googleapis.com/v1/accounts') &&
        url.includes('bad_acct')
      ) {
        return Response.json({ error: { message: 'Unauthorized' } }, { status: 401 });
      }
      if (url.includes('mybusinessaccountmanagement.googleapis.com/v1/accounts')) {
        return Response.json({
          accounts: [{ name: 'accounts/111' }, { name: 'accounts/222' }],
        });
      }
      if (url.includes('accounts/111/locations')) {
        return Response.json({ error: { message: 'Forbidden' } }, { status: 403 });
      }
      if (url.includes('accounts/222/locations')) {
        return Response.json({
          locations: [
            {
              name: 'locations/999',
              title: 'Acme Store',
              storefrontAddress: {
                addressLines: ['100 Main St', 'Suite 2'],
                locality: 'Austin',
                administrativeArea: 'TX',
                postalCode: '78701',
              },
            },
          ],
        });
      }
      if (url.includes('/media')) {
        return Response.json({ mediaItems: [] });
      }
      if (url.includes('/v1/locations/999')) {
        return Response.json({
          name: 'locations/changed',
          title: 'Moved Store',
        });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // Non-200 accounts log + non-200 locations log + address assembly
    const pages = await gmb.pages('tok');
    expect(
      errors.some((e) => e.includes('Failed to fetch GMB locations for account accounts/111 (403):'))
    ).toBe(true);
    expect(pages).toEqual([
      expect.objectContaining({
        id: 'accounts/222/locations/999',
        name: 'Acme Store',
        address: '100 Main St, Suite 2, Austin, TX, 78701',
      }),
    ]);

    // Accounts failure logs status
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { message: 'Denied' } }, { status: 401 })
    );
    await gmb.pages('tok');
    expect(
      errors.some((e) => e.includes('Failed to fetch GMB accounts (401):'))
    ).toBe(true);

    // Reconnect missing location logs count and throws
    await expect(
      gmb.reConnect('accounts/222/locations/999', 'accounts/222/locations/000', 'tok')
    ).rejects.toThrow('Location not found');
    expect(
      errors.some((e) =>
        e.includes('GMB location accounts/222/locations/000 not found among 1 listed locations')
      )
    ).toBe(true);

    // Location path check & changed-location recheck
    await expect(
      gmb.fetchPageInformation('tok', {
        id: 'accounts/222/locations/../etc',
        accountName: 'accounts/222',
        locationName: 'locations/../etc',
      })
    ).rejects.toThrow('Invalid Google Business location');

    await expect(
      gmb.fetchPageInformation('tok', {
        id: 'accounts/222/locations/999',
        accountName: 'accounts/222',
        locationName: 'locations/999',
      })
    ).rejects.toThrow('The selected location changed. Please select it again.');

    // Video rejection on both checkValidity and post
    await expect(
      gmb.checkValidity([[{ type: 'video', path: 'https://cdn.example/clip.mp4' }]], {})
    ).resolves.toMatch(/do not support video/i);
    await expect(
      gmb.post('accounts/222/locations/999', 'tok', [
        {
          id: 'p1',
          message: 'Watch',
          settings: {},
          media: [{ type: 'video', path: 'https://cdn.example/clip.mp4' }],
        },
      ])
    ).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(/do not support video/i),
    });
  });

  it('sends LinkedIn comments and page auto-plug comments as plain text while main posts preserve fixText escaping', async () => {
    const requests: Array<{ url: string; body: any }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const parsed = init?.body ? JSON.parse(String(init.body)) : undefined;
        requests.push({ url, body: parsed });
        if (url.includes('socialActions/') && init?.method === 'GET') {
          return Response.json({ likesSummary: { totalLikes: 10 } });
        }
        if (url.endsWith('/comments')) {
          return Response.json({ object: 'urn:li:comment:1' });
        }
        return new Response(JSON.stringify({ id: 'urn:li:share:1' }), {
          status: 201,
          headers: { 'x-restli-id': 'urn:li:share:1' },
        });
      })
    );

    const li = new LinkedinProvider();
    const liPage = new LinkedinPageProvider();

    const textWithLinkAndUnderscore = 'Check https://example.com/my_page (test)';
    await li.post(
      'person-1',
      'tok',
      [{ id: 'm1', message: textWithLinkAndUnderscore, settings: {}, media: [] }],
      { internalId: 'person-1', profile: 'me' } as any
    );
    expect(requests[0].body.commentary).toContain('\\_');
    expect(requests[0].body.commentary).toContain('\\(');

    await li.comment(
      'person-1',
      'urn:li:share:1',
      undefined,
      'tok',
      [{ id: 'c1', message: textWithLinkAndUnderscore, settings: {}, media: [] }],
      { internalId: 'person-1', profile: 'me' } as any
    );
    expect(requests[1].body.message.text).toBe(textWithLinkAndUnderscore);

    await liPage.autoPlugPost(
      { internalId: 'org-99', token: 'tok' } as any,
      'urn:li:share:2',
      { likesAmount: '5', post: textWithLinkAndUnderscore }
    );
    const plugReq = requests.find((r) => r.url.includes('urn:li:share:2/comments'));
    expect(plugReq?.body.message.text).toBe(textWithLinkAndUnderscore);
  });

  it('uses gpt-image-2.6-sunburst in OpenaiService.generateImage and preserves MediaService.generateImage credit reserve/refund', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-local');
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');

    const calls: any[] = [];
    let shouldFail = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url: String(input), body });
        if (shouldFail) {
          return Response.json(
            { error: { message: 'OpenAI failure', type: 'server_error' } },
            { status: 500 }
          );
        }
        return Response.json({ data: [{ b64_json: 'AQID' }] });
      })
    );

    vi.resetModules();
    const { OpenaiService } = await import(
      '@gitroom/nestjs-libraries/openai/openai.service'
    );
    const openai = new OpenaiService();

    const img = await openai.generateImage('A sunrise');
    expect(img).toBe('AQID');
    expect(calls[0].body).toEqual({
      prompt: 'A sunrise',
      model: 'gpt-image-2.6-sunburst',
      size: '1024x1024',
    });

    const verticalImg = await openai.generateImage('Tall tree', true);
    expect(verticalImg).toBe('AQID');
    expect(calls[1].body).toEqual({
      prompt: 'Tall tree',
      model: 'gpt-image-2.6-sunburst',
      size: '1024x1536',
    });

    // Credit reserve & refund around MediaService.generateImage
    const reserveCredit = vi.fn(async () => ({
      id: 'cred-1',
      updatedAt: new Date(),
    }));
    const refundCredits = vi.fn(async () => ({}));
    const subscriptionService = new SubscriptionService(
      {
        reserveCredit,
        refundCredits,
      } as any,
      {} as any,
      {} as any
    );
    const mediaService = new MediaService(
      {} as any,
      openai,
      subscriptionService,
      {} as any,
      {} as any
    );

    const ok = await mediaService.generateImage('Logo', { id: 'org-1' } as any);
    expect(ok).toEqual({ output: 'AQID', creditId: 'cred-1' });
    expect(reserveCredit).toHaveBeenCalledTimes(1);
    expect(refundCredits).not.toHaveBeenCalled();

    shouldFail = true;
    await expect(
      mediaService.generateImage('FailLogo', { id: 'org-1' } as any)
    ).rejects.toThrow();
    expect(reserveCredit).toHaveBeenCalledTimes(2);
    expect(refundCredits).toHaveBeenCalledWith('org-1', 'cred-1');
  });
});
