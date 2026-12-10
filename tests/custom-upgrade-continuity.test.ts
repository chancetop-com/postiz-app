import 'reflect-metadata';
import { debugDraftPayload } from '@gitroom/frontend/components/launches/helpers/debug-draft-payload';
import { google } from 'googleapis';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { AgentGraphService } from '@gitroom/nestjs-libraries/agent/agent.graph.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { TumblrProvider } from '@gitroom/nestjs-libraries/integrations/social/tumblr.provider';
import { isMadeWithAi } from '@gitroom/nestjs-libraries/integrations/social/ai-disclosure.helper';
import {
  formatMetric,
  metricTotal,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';

it('keeps the AI disclosure on debug export and import of a historical Instagram draft', async () => {
  const repo = {
    getPostsByGroup: async () => [
      {
        id: 'post',
        group: 'group',
        state: 'DRAFT',
        publishDate: new Date(),
        content: 'A caption',
        integration: { providerIdentifier: 'instagram' },
        settings: JSON.stringify({
          __type: 'instagram',
          post_type: 'story',
          is_ai_generated: true,
        }),
      },
    ],
    getErrorsByPostIds: async () => [],
    createOrUpdatePosts: vi.fn(async () => []),
  };
  const service = Object.assign(Object.create(PostsService.prototype), {
    _postRepository: repo,
    _integrationService: {
      getIntegrationById: async () => ({
        id: 'inst',
        providerIdentifier: 'instagram',
      }),
    },
    _integrationManager: { getSocialIntegration: () => ({}) },
  });
  const exported = await service.getPostGroupDebugExport('org', 'group');
  expect(exported.posts[0].settings).toMatchObject({ made_with_ai: true });
  exported.posts[0].settings = { __type: 'instagram', is_ai_generated: true };
  exported.posts[0].value[0].id = 'old-post';
  const payload = debugDraftPayload(exported, 'inst');
  expect(payload.posts[0]).not.toHaveProperty('group');
  expect(payload.posts[0].value[0]).not.toHaveProperty('id');
  await service.createPost('org', payload, 'WEB');
  const settings = repo.createOrUpdatePosts.mock.calls[0][1].posts[0].settings;
  expect(isMadeWithAi(settings)).toBe(true);
});

it('stores one Media record for one generated image after the two graph steps', async () => {
  const writes: string[] = [];
  const media = {
    storeMedia: async (_org: string, source: string) => {
      writes.push(source);
      return {
        id: String(writes.length),
        path: 'https://store.test/picture-' + writes.length + '.png',
      };
    },
  };
  const graph = new AgentGraphService(
    {} as any,
    media as any,
    { generateImage: async () => 'fixture' } as any
  );
  const state = {
    isPicture: true,
    orgId: 'org',
    content: [{ prompt: 'Sunrise' }],
  } as any;
  const generated = await graph.generatePictures(state);
  await graph.uploadPictures({ ...state, ...generated });
  expect(writes).toHaveLength(1);
});

it('retains a Tumblr blog selection that the merchant has not completed', () => {
  const integration = {
    inBetweenSteps: true,
    internalId: 'personal-blog',
    rootInternalId: 'personal-blog',
  };
  const needsSelection = IntegrationService.prototype.needsPageSelection(
    integration,
    new TumblrProvider()
  );
  expect(needsSelection).toBe(true);
});

it('displays a period engagement ratio of 0.0049 as 0.49 percent', () => {
  const service = Object.create(IntegrationService.prototype);
  const [result] = service.withPeriodTotals([
    {
      label: 'Engagement',
      average: true,
      ratio: true,
      data: [{ total: '0.0049', date: '2026-12-01' }],
    },
  ]);
  expect(formatMetric(metricTotal(result), result)).toBe('0.49%');
});

async function withPost(
  state: 'PUBLISHED' | 'DRAFT',
  examine: (params: any) => Promise<void>
) {
  const db = new PrismaClient();
  const org = randomUUID();
  const model = { model: db } as any;
  const repo = new PostsRepository(
    model,
    model,
    model,
    model,
    model,
    model,
    new EncryptionService()
  );
  try {
    await db.organization.create({
      data: { id: org, name: 'Continuity sample' },
    });
    const channel = await db.integration.create({
      data: {
        organizationId: org,
        name: 'sample',
        internalId: 'sample',
        providerIdentifier: 'facebook',
        token: 'test-only',
        type: 'social',
      },
    });
    const post = await db.post.create({
      data: {
        state,
        publishDate: new Date(),
        content: 'sample',
        group: randomUUID(),
        organizationId: org,
        integrationId: channel.id,
        image: JSON.stringify([{ id: 'old' }]),
        ...(state === 'PUBLISHED' && {
          releaseId: 'original-platform-id',
          releaseURL: 'https://platform.test/original',
        }),
      },
    });
    await examine({ repo, db, org, post, channel });
  } finally {
    await db.post.deleteMany({ where: { organizationId: org } });
    await db.integration.deleteMany({ where: { organizationId: org } });
    await db.organization.deleteMany({ where: { id: org } });
    await db.$disconnect();
  }
}

it.skipIf(!process.env.DATABASE_URL)(
  'keeps a confirmed attachment replacement when a previously started media read finishes',
  async () => {
    await withPost('DRAFT', async ({ repo, db, org, post }) => {
      let resolveMedia: (value: unknown) => void;
      const mediaRead = new Promise((resolve) => {
        resolveMedia = resolve;
      });
      const service = Object.assign(Object.create(PostsService.prototype), {
        _postRepository: repo,
        _mediaService: { getMediaById: () => mediaRead },
        validatePosts: async () => [{ emptyContent: false }],
      });
      const reading = service.updateMedia(
        post.id,
        JSON.parse(post.image),
        false,
        org
      );
      await service.updatePostAttachments(org, post.id, [
        { id: 'replacement', path: 'https://media.test/new.png' },
      ]);
      const saved = await db.post.findUniqueOrThrow({ where: { id: post.id } });
      expect(JSON.parse(saved.image)[0].id).toBe('replacement');
      resolveMedia!({ id: 'old', path: 'https://media.test/old.png' });
      expect((await reading)[0].id).toBe('replacement');
      const afterRead = await db.post.findUniqueOrThrow({
        where: { id: post.id },
      });
      expect(JSON.parse(afterRead.image)[0].id).toBe('replacement');
    });
  }
);

it.skipIf(!process.env.DATABASE_URL)(
  'keeps the platform receipt when a published post is saved back to draft without republishing',
  async () => {
    await withPost('PUBLISHED', async ({ repo, db, org, post, channel }) => {
      await repo.createOrUpdatePosts(
        org,
        {
          type: 'draft',
          date: new Date().toISOString(),
          tags: [],
          posts: [
            {
              group: post.group,
              integration: { id: channel.id },
              settings: { __type: 'facebook' },
              value: [{ id: post.id, content: 'updated caption', image: [] }],
            },
          ],
        },
        'API',
        false
      );
      const draft = await db.post.findUniqueOrThrow({ where: { id: post.id } });
      expect(draft.state).toBe('DRAFT');
      expect(draft.releaseId).toBe('original-platform-id');
      expect(draft.releaseURL).toBe('https://platform.test/original');
    });
  }
);

it.skipIf(!process.env.DATABASE_URL)(
  'retains legacy AI disclosure after reading settings from the public API and resaving the same post',
  async () => {
    await withPost('DRAFT', async ({ repo, db, org, post, channel }) => {
      await db.integration.update({
        where: { id: channel.id },
        data: { providerIdentifier: 'instagram' },
      });
      const oldSettings = {
        __type: 'instagram',
        post_type: 'story',
        is_ai_generated: true,
      };
      const media = [{ id: 'media', path: 'https://media.test/cover.png' }];
      await db.post.update({
        where: { id: post.id },
        data: {
          settings: JSON.stringify(oldSettings),
          image: JSON.stringify(media),
        },
      });
      const service = Object.assign(Object.create(PostsService.prototype), {
        _postRepository: repo,
        _integrationService: {
          getIntegrationById: async () => ({
            ...channel,
            providerIdentifier: 'instagram',
          }),
        },
        _integrationManager: { getSocialIntegration: () => ({}) },
        validatePosts: async () => [
          { valid: true, errors: true, emptyContent: false, tooLong: false },
        ],
      });
      const controller = Object.assign(
        Object.create(PublicIntegrationsController.prototype),
        { _postsService: service }
      );
      const window = {
        startDate: new Date(Date.now() - 86400000).toISOString(),
        endDate: new Date(Date.now() + 86400000).toISOString(),
      };
      const {
        posts: [item],
      } = await controller.getPosts({ id: org }, window);
      await controller.createPost(
        { id: org },
        null,
        {
          type: 'update',
          date: post.publishDate.toISOString(),
          shortLink: false,
          tags: [],
          posts: [
            {
              integration: { id: channel.id },
              settings: JSON.parse(item.settings),
              group: post.group,
              value: [{ id: post.id, content: post.content, image: media }],
            },
          ],
        }
      );
      const saved = await db.post.findUniqueOrThrow({ where: { id: post.id } });
      expect(isMadeWithAi(JSON.parse(saved.settings))).toBe(true);
    });
  }
);

it('keeps unresolved historic media selected and stops publication before an incomplete upload', async () => {
  const updateImages = vi.fn();
  const service = Object.assign(Object.create(PostsService.prototype), {
    _postRepository: { updateImages },
    _mediaService: { getMediaById: async () => null },
  });
  const media = JSON.stringify([
    { id: 'missing' },
    { path: 'https://media.test/valid.jpg' },
  ]);
  await expect(
    service.updateMedia('post', media, false, 'org', true)
  ).rejects.toThrow(/attachment/);
  expect(await service.updateMedia('post', media, false, 'org')).toMatchObject([
    { id: 'missing', path: '' },
    { path: 'https://media.test/valid.jpg' },
  ]);
  expect(updateImages).not.toHaveBeenCalled();
});

it.skipIf(!process.env.DATABASE_URL)(
  'rejects an edit validated before the native publishing deadline once it has elapsed',
  async () => {
    await withPost('DRAFT', async ({ repo, db, org, post }) => {
      const scheduled = await db.post.update({
        where: { id: post.id },
        data: { state: 'QUEUE', publishDate: new Date(Date.now() - 100) },
      });
      expect(
        await repo.updateUnpublishedPost(org, scheduled, {}, [{ id: 'late' }])
      ).toBe(false);
      expect(
        (await db.post.findUniqueOrThrow({ where: { id: post.id } })).image
      ).toBe(post.image);
    });
  }
);


it.skipIf(!process.env.DATABASE_URL)(
  'keeps each SAU calendar date and receipt through an old edit, a repeat and a historical drag',
  async () => {
    await withPost('PUBLISHED', async ({ db, repo, post, org, channel }) => {
      const date = (day: number) => new Date(Date.UTC(2026, 11, day, 12));
      const dayCards = (day: number) =>
        repo.getPosts(org, {
          startDate: date(day).toISOString(),
          endDate: date(day).toISOString(),
        });
      const first = 'post_' + randomUUID(),
        second = 'post_' + randomUUID();
      await db.integration.update({
        where: { id: channel.id },
        data: { providerIdentifier: 'browser-instagram' },
      });
      await db.post.update({
        where: { id: post.id },
        data: {
          publishDate: date(3),
          browserDueAt: date(1),
          browserWorkflowId: first,
        },
      });
      await db.browserPostOccurrence.create({
        data: {
          workflowId: first,
          postId: post.id,
          dueAt: date(1),
          status: 'published',
          settledAt: date(1),
          releaseId: 'first',
          url: 'https://example.test/first',
        },
      });
      expect(await dayCards(1)).toEqual([]);
      expect(await dayCards(3)).toMatchObject([
        { browserWorkflowId: first, releaseId: 'first' },
      ]);
      await repo.changeDate(
        org,
        post.id,
        date(4).toISOString(),
        false,
        'update'
      );
      expect(await dayCards(3)).toEqual([]);
      expect(await dayCards(4)).toMatchObject([
        { releaseURL: 'https://example.test/first' },
      ]);
      await db.post.update({
        where: { id: post.id },
        data: {
          publishDate: date(5),
          browserDueAt: date(5),
          browserWorkflowId: second,
          state: 'QUEUE',
          intervalInDays: 2,
          releaseId: 'first',
          releaseURL: 'https://example.test/first',
        },
      });
      expect(await dayCards(7)).toMatchObject([
        { state: 'QUEUE', releaseId: null, releaseURL: null },
      ]);
      await repo.changeDate(
        org,
        post.id,
        date(7).toISOString(),
        false,
        'update',
        false,
        undefined,
        first
      );
      expect(await dayCards(4)).toEqual([]);
      expect((await dayCards(7)).map(card => [card.state, card.releaseId]).sort()).toEqual([
        ['PUBLISHED', 'first'], ['QUEUE', null],
      ]);
      const active = await db.post.findUniqueOrThrow({
        where: { id: post.id },
      });
      expect(active).toMatchObject({
        browserWorkflowId: second,
        state: 'QUEUE',
        browserDueAt: date(5),
      });
      await db.browserPostOccurrence.create({
        data: {
          workflowId: second,
          postId: post.id,
          dueAt: date(5),
          status: 'published',
          settledAt: date(5),
          releaseId: 'second',
          url: 'https://example.test/second',
        },
      });
      await db.post.update({
        where: { id: post.id },
        data: {
          state: 'PUBLISHED',
          releaseId: 'second',
          releaseURL: 'https://example.test/second',
        },
      });
      await repo.changeDate(
        org,
        post.id,
        date(7).toISOString(),
        false,
        'update'
      );
      expect(
        (await dayCards(7)).map((c) => [c.releaseId, c.releaseURL]).sort()
      ).toEqual([
        ['first', 'https://example.test/first'],
        ['second', 'https://example.test/second'],
      ]);
    });
  }
);

it('compares matching reported dates while retaining whole-period totals', () => {
  const service = Object.create(IntegrationService.prototype);
  const current = {
    label: 'Views',
    data: [{ date: '2026-12-12', total: '10' }],
  };
  const earlier = {
    label: 'Views',
    data: [
      { date: '2026-12-03', total: '90' },
      { date: '2026-12-05', total: '10' },
      { date: '2026-12-07', total: '1' },
    ],
  };
  expect(service.withPeriodTotals([current], [earlier], 7)[0].previous).toEqual(
    {
      total: '10',
      from: '2026-12-05',
      to: '2026-12-05',
    }
  );
  expect(
    service.withPeriodTotals(
      [current],
      [{ ...earlier, data: earlier.data.slice(0, 1) }],
      7
    )[0].previous
  ).toBeUndefined();
  expect(
    service.withPeriodTotals(
      [{ ...current, notDaily: true }],
      [
        {
          ...earlier,
          notDaily: true,
          data: [{ date: '2026-12-09', total: '70' }],
        },
      ],
      7
    )[0].previous
  ).toEqual({ total: '70', from: '2026-12-03', to: '2026-12-09' });
});

it('returns the stored SAU URL and empty statistics for a browser-only channel', async () => {
  const service = Object.assign(Object.create(PostsService.prototype), {
    _integrationManager: { getSocialIntegration: () => undefined },
    _postRepository: {
      getPostById: async () => ({
        releaseId: 'receipt',
        releaseURL: 'https://example.test/receipt',
        integration: { providerIdentifier: 'browser-instagram' },
      }),
    },
  });
  expect(await service.checkPostAnalytics('org', 'post', 7)).toEqual([]);
  expect(await service.getReleaseURL('org', 'post')).toEqual({
    releaseURL: 'https://example.test/receipt',
  });
});

it('requests adjacent seven-day inclusive YouTube windows', async () => {
  const query = vi.fn(async () => ({ data: { rows: [] } }));
  const api = vi
    .spyOn(google, 'youtubeAnalytics')
    .mockReturnValue({ reports: { query } } as never);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
  try {
    const youtube = new YoutubeProvider();
    await youtube.analytics('channel', 'token', 7);
    await youtube.analytics('channel', 'token', 7, 7);
    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        startDate: '2026-12-10',
        endDate: '2026-12-16',
      })
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        startDate: '2026-12-03',
        endDate: '2026-12-09',
      })
    );
  } finally {
    api.mockRestore();
    vi.useRealTimers();
  }
});
