import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IntegrationSchedulePostTool } from '@gitroom/nestjs-libraries/chat/tools/integration.schedule.post';
import { PostAnalyticsTool } from '@gitroom/nestjs-libraries/chat/tools/post.analytics.tool';
import { IntegrationAnalyticsTool } from '@gitroom/nestjs-libraries/chat/tools/integration.analytics.tool';
import { PostDateTool } from '@gitroom/nestjs-libraries/chat/tools/post.date.tool';
import { IntegrationListTool } from '@gitroom/nestjs-libraries/chat/tools/integration.list.tool';
import { PostsListTool } from '@gitroom/nestjs-libraries/chat/tools/posts.list.tool';
import { toolList } from '@gitroom/nestjs-libraries/chat/tools/tool.list';
import { POSTS_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/posts.widget';
import { ANALYTICS_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/analytics.widget';
import { analyticsOutputSchema } from '@gitroom/nestjs-libraries/chat/tools/analytics.output';

const makeContext = (orgId = 'org-1', actor?: Record<string, any>) => {
  const store = new Map<string, string>([['organization', JSON.stringify({ id: orgId })]]);
  if (actor !== undefined) store.set('user', JSON.stringify(actor));
  return {
    requestContext: {
      get: (k: string) => store.get(k),
      set: (k: string, v: string) => store.set(k, v),
    },
  };
};

describe('Ticket 10 Slice 2: MCP tools graft, shared analytics schema, actor forwarding, and C14 copy alignment', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.example.test';
    process.env.STORAGE_PROVIDER = 'local';
    process.env.UPLOAD_DIRECTORY = '/tmp';
    process.env.NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY = 'uploads';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('IntegrationSchedulePostTool sets POSTS_WIDGET_URI, forwards actorFrom(context), and returns rich output', async () => {
    const actor = { providerName: 'GENERIC', providerId: 'm-1', email: 'm-1@sso.merchant' };
    const integration = {
      id: 'int-1',
      name: 'Merchant FB',
      providerIdentifier: 'facebook',
      picture: 'https://cdn.example.test/fb.png',
    };
    const integrationService = {
      getIntegrationById: vi.fn(async () => integration),
    };
    const postsService = {
      validatePosts: vi.fn(async () => [{ emptyContent: false, valid: true, errors: true, tooLong: false }]),
      createPost: vi.fn(async () => [{ postId: 'p-1', integration: 'int-1' }]),
    };

    const tool = new IntegrationSchedulePostTool(postsService as any, integrationService as any).run();
    expect(tool.mcp?._meta?.ui?.resourceUri).toBe(POSTS_WIDGET_URI);

    const res = await tool.execute!(
      {
        socialPost: [
          {
            integrationId: 'int-1',
            isPremium: false,
            date: '2026-12-25T10:30:00Z',
            shortLink: false,
            type: 'schedule',
            postsAndComments: [{ content: '<p>Hello</p>', attachments: [] }],
            settings: [],
          },
        ],
      },
      makeContext('org-1', actor) as any
    );

    expect(integrationService.getIntegrationById).toHaveBeenCalledWith('org-1', 'int-1', actor);
    expect(postsService.validatePosts).toHaveBeenCalledWith('org-1', expect.any(Array), actor);
    expect(postsService.createPost).toHaveBeenCalledWith('org-1', expect.any(Object), 'MCP', false, actor);
    expect(res).toEqual({
      output: [
        {
          postId: 'p-1',
          integration: 'int-1',
          previewUrl: 'https://app.example.test/p/p-1?share=true',
          integrationName: 'Merchant FB',
          platform: 'facebook',
          integrationPicture: 'https://cdn.example.test/fb.png',
          publishDate: '2026-12-25T10:30:00',
          type: 'schedule',
          content: '<p>Hello</p>',
          attachments: [],
        },
      ],
    });
    expect(() => tool.outputSchema!.parse(res)).not.toThrow();
  });

  it('PostAnalyticsTool & IntegrationAnalyticsTool share analyticsOutputSchema and set ANALYTICS_WIDGET_URI', async () => {
    const sampleMetric = { label: 'Views', percentageChange: 12, data: [{ total: '42', date: '2026-12-20' }] };
    const postsService = {
      checkPostAnalytics: vi.fn(async () => [sampleMetric]),
      getPostById: vi.fn(async () => ({
        id: 'p-9',
        publishDate: new Date('2026-12-20T08:00:00.000Z'),
        content: '<p>Launched</p>',
        integration: { providerIdentifier: 'linkedin', name: 'Company Page' },
      })),
    };
    const postTool = new PostAnalyticsTool(postsService as any).run();
    expect(postTool.mcp?._meta?.ui?.resourceUri).toBe(ANALYTICS_WIDGET_URI);

    const postRes = await postTool.execute!({ id: 'p-9', days: 7 }, makeContext('org-1') as any);
    expect(postsService.checkPostAnalytics).toHaveBeenCalledWith('org-1', 'p-9', 7);
    expect(postsService.getPostById).toHaveBeenCalledWith('p-9', 'org-1');
    expect(postRes).toEqual({
      output: {
        analytics: [sampleMetric],
        post: {
          publishDate: '2026-12-20T08:00:00',
          content: '<p>Launched</p>',
          platform: 'linkedin',
          integrationName: 'Company Page',
          previewUrl: 'https://app.example.test/p/p-9?share=true',
        },
      },
    });
    expect(() => analyticsOutputSchema.parse(postRes)).not.toThrow();

    const integrationService = {
      checkAnalytics: vi.fn(async () => [sampleMetric]),
    };
    const intTool = new IntegrationAnalyticsTool(integrationService as any).run();
    expect(intTool.mcp?._meta?.ui?.resourceUri).toBe(ANALYTICS_WIDGET_URI);

    const intRes = await intTool.execute!({ id: 'int-1', days: 7 }, makeContext('org-1') as any);
    expect(intRes).toEqual({ output: { analytics: [sampleMetric] } });
    expect(() => analyticsOutputSchema.parse(intRes)).not.toThrow();
    expect(await (postTool.outputSchema as any)['~standard'].validate(intRes)).not.toHaveProperty('issues');
    expect(await (intTool.outputSchema as any)['~standard'].validate(postRes)).not.toHaveProperty('issues');
  });

  it('PostDateTool is registered in toolList, omits POSTS_WIDGET_URI, and forwards actorFrom(context) and assertScheduleAllowed to updatePostDate', async () => {
    expect(toolList).toContain(PostDateTool);
    const actor = { providerName: 'GENERIC', providerId: 'm-1', email: 'm-1@sso.merchant' };
    const scheduleCheck = vi.fn(async () => undefined);
    const postsService = {
      updatePostDate: vi.fn(async (_orgId, _postId, _date, _tz, assertScheduleAllowed) => {
        await assertScheduleAllowed?.();
        return { postId: 'p-1', publishDate: '2026-12-28T10:00:00' };
      }),
    };
    const tool = new PostDateTool(postsService as any, scheduleCheck).run();
    expect(tool.mcp?._meta?.ui?.resourceUri).toBeUndefined();

    const res = await tool.execute!(
      { id: 'p-1', date: '2026-12-28T05:00:00', timezone: 'America/New_York' },
      makeContext('org-1', actor) as any
    );
    expect(postsService.updatePostDate).toHaveBeenCalledWith(
      'org-1',
      'p-1',
      '2026-12-28T05:00:00',
      'America/New_York',
      expect.any(Function),
      actor
    );
    expect(scheduleCheck).toHaveBeenCalledWith({ id: 'org-1' });
    expect(res).toEqual({ output: { postId: 'p-1', publishDate: '2026-12-28T10:00:00' } });
  });

  it('PostDateTool refuses when assertScheduleAllowed rejects quota/policy or when billing is enabled without a checker', async () => {
    const { AuthorizationActions, Sections, SubscriptionException } = await import(
      '@gitroom/backend/services/auth/permissions/permission.exception.class'
    );
    const actor = { providerName: 'GENERIC', providerId: 'm-1', email: 'm-1@sso.merchant' };
    const quotaCheck = vi.fn(async () => {
      throw new SubscriptionException({
        section: Sections.POSTS_PER_MONTH,
        action: AuthorizationActions.Create,
      });
    });
    const postsService = {
      updatePostDate: vi.fn(async (_orgId, _postId, _date, _tz, assertScheduleAllowed) => {
        await assertScheduleAllowed?.();
        return { postId: 'p-1', publishDate: '2026-12-28T10:00:00' };
      }),
    };
    const deniedTool = new PostDateTool(postsService as any, quotaCheck).run();
    const deniedRes = await deniedTool.execute!(
      { id: 'p-1', date: '2026-12-28T05:00:00' },
      makeContext('org-1', actor) as any
    );
    expect(deniedRes).toEqual({
      output: {
        errors:
          'You have reached the maximum number of posts for your subscription. Please upgrade your subscription to add more posts.',
      },
    });
    expect(postsService.updatePostDate).toHaveBeenCalledWith(
      'org-1',
      'p-1',
      '2026-12-28T05:00:00',
      undefined,
      expect.any(Function),
      actor
    );

    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_123';
    const unconfiguredTool = new PostDateTool(postsService as any).run();
    const unconfiguredRes = await unconfiguredTool.execute!(
      { id: 'p-1', date: '2026-12-28T05:00:00' },
      makeContext('org-1', actor) as any
    );
    expect(unconfiguredRes).toEqual({
      output: {
        errors: 'Post schedule policy check is not configured',
      },
    });
  });

  it('AppModule.onModuleInit wires PostDateTool to PermissionsService POSTS_PER_MONTH policy', async () => {
    const { AppModule } = await import('@gitroom/backend/app.module');
    const { AuthorizationActions, Sections } = await import(
      '@gitroom/backend/services/auth/permissions/permission.exception.class'
    );
    const createdAt = '2026-01-01T00:00:00.000Z';
    const permissionsService = {
      check: vi.fn(async () => ({ can: () => false })),
    };
    const postsService = {
      updatePostDate: vi.fn(async (_orgId, _postId, _date, _tz, assertScheduleAllowed) => {
        await assertScheduleAllowed?.();
        return { postId: 'p-1', publishDate: '2026-12-28T10:00:00' };
      }),
    };
    const postDateTool = new PostDateTool(postsService as any);
    const appModule = new AppModule(postDateTool, permissionsService as any);
    appModule.onModuleInit();

    const ctx = {
      requestContext: {
        get: (k: string) =>
          k === 'organization' ? JSON.stringify({ id: 'org-1', createdAt }) : undefined,
        set: vi.fn(),
      },
    };
    const res = await postDateTool.run().execute!(
      { id: 'p-1', date: '2026-12-28T05:00:00' },
      ctx as any
    );
    expect(permissionsService.check).toHaveBeenCalledWith(
      'org-1',
      new Date(createdAt),
      'USER',
      [[AuthorizationActions.Create, Sections.POSTS_PER_MONTH]]
    );
    expect(res).toEqual({
      output: {
        errors:
          'You have reached the maximum number of posts for your subscription. Please upgrade your subscription to add more posts.',
      },
    });
  }, 15_000);

  it('IntegrationListTool exposes reconnectSuggested and PostsListTool sets POSTS_WIDGET_URI with page size 50', async () => {
    const actor = { providerName: 'GENERIC', providerId: 'm-1', email: 'm-1@sso.merchant' };
    const integrationService = {
      getIntegrationsList: vi.fn(async () => [
        {
          id: 'i-1',
          name: 'IG',
          customName: null,
          disabled: false,
          picture: null,
          providerIdentifier: 'instagram',
          profile: '@ig',
          type: 'social',
          customer: { id: 'c-1', name: 'Cust' },
        },
      ]),
      reconnectSuggested: vi.fn(() => true),
    };
    const listTool = new IntegrationListTool(integrationService as any).run();
    const listRes = await listTool.execute!({ group: 'c-1' }, makeContext('org-1', actor) as any);
    expect(integrationService.getIntegrationsList).toHaveBeenCalledWith('org-1', false, actor);
    expect(listRes.output).toEqual([
      {
        id: 'i-1',
        name: 'IG',
        picture: '/no-picture.jpg',
        platform: 'instagram',
        reconnectSuggested: true,
      },
    ]);

    const postsService = {
      getPostsPage: vi.fn(async () => ({ posts: [], total: 0, page: 0, limit: 50, hasMore: false })),
    };
    const postsTool = new PostsListTool(postsService as any).run();
    expect(postsTool.mcp?._meta?.ui?.resourceUri).toBe(POSTS_WIDGET_URI);
    await postsTool.execute!(
      { startDate: '2026-12-01T00:00:00', endDate: '2026-12-31T00:00:00', page: 0, includeAttachments: true },
      makeContext('org-1') as any
    );
    expect(postsService.getPostsPage).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ page: 0, includeAttachments: true }),
      50
    );
  });
});
