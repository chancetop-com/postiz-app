import 'reflect-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const redisState = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
  };
});

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: redisState,
}));
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { XProvider } from '@gitroom/nestjs-libraries/integrations/social/x.provider';

describe('analytics release scoping and X gate', () => {
  it('gates X analyticsDays via DISABLE_X_ANALYTICS', () => {
    const provider = new XProvider();
    const prev = process.env.DISABLE_X_ANALYTICS;
    try {
      delete process.env.DISABLE_X_ANALYTICS;
      expect(provider.analyticsDays()).toEqual([7, 30, 90]);

      process.env.DISABLE_X_ANALYTICS = 'true';
      expect(provider.analyticsDays()).toEqual([]);
    } finally {
      if (prev === undefined) delete process.env.DISABLE_X_ANALYTICS;
      else process.env.DISABLE_X_ANALYTICS = prev;
    }
  });
});

beforeEach(() => {
  redisState.store.clear();
});

it('separates statistics by platform release and ignores a superseded TikTok receipt', async () => {
  const post = {
    id: 'analytics-republished',
    integrationId: 'analytics-channel',
    releaseId: 'first',
    releaseURL: 'first-url',
    integration: {
      providerIdentifier: 'tiktok',
      internalId: 'native',
      token: 'token',
      tokenExpiration: new Date(Date.now() + 60000),
    },
  };
  const postAnalytics = vi.fn(async (_id, _token, releaseId) => [
    { label: releaseId },
  ]);
  const provider = { postAnalytics, resolveReleaseId: vi.fn() };
  const updateResolvedRelease = vi.fn(
    async (_id, _org, _newId, _newUrl, expected) => ({
      count: Number(
        expected.releaseId === post.releaseId &&
          expected.releaseURL === post.releaseURL
      ),
    })
  );
  const service = new PostsService(
    {
      getPostById: async () => structuredClone(post),
      updateResolvedRelease,
    } as never,
    { getSocialIntegration: () => provider } as never,
    { withPeriodTotals: (metrics) => metrics } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never
  );
  const load = () => service.checkPostAnalytics('org-republished', post.id, 7);
  expect(await load()).toEqual([{ label: 'first' }]);
  expect(await load()).toEqual([{ label: 'first' }]);
  expect(postAnalytics).toHaveBeenCalledTimes(1);
  provider.resolveReleaseId.mockImplementationOnce(() => {
    post.releaseId = 'second';
    post.releaseURL = 'second-url';
    return { postId: 'obsolete', releaseURL: 'obsolete-url' };
  });
  expect(await load()).toEqual([]);
  expect(updateResolvedRelease).toHaveBeenCalledWith(
    post.id,
    'org-republished',
    'obsolete',
    'obsolete-url',
    {
      releaseId: 'first',
      releaseURL: 'first-url',
    }
  );
  expect(await load()).toEqual([{ label: 'second' }]);
  expect(postAnalytics).toHaveBeenCalledTimes(2);
});
