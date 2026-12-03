import { describe, expect, it, vi } from 'vitest';
import type { Integration, Post } from '@prisma/client';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

describe('activity contract', () => {
  it('keeps postSocial blocking while postSocialPending is the opt-in pending path', async () => {
    const provider = {
      editor: 'normal',
      post: async () => [
        {
          id: 'post-1',
          status: 'completed',
          postId: 'published',
          releaseURL: 'https://example.org/published',
        },
      ],
      postPending: async () => [
        {
          id: 'post-1',
          status: 'pending',
          postId: '',
          releaseURL: '',
          pendingData: { job: 'job-1' },
        },
      ],
    };
    const posts = [
      { id: 'post-1', content: 'Hello', settings: '{}', image: '[]' },
    ] as Post[];
    const integration = {
      providerIdentifier: 'example',
      organizationId: 'org-1',
      internalId: 'channel',
      token: 'token',
    } as Integration;
    const activity = new PostActivity(
      {
        updateTags: async (_org: string, items: Post[]) => items,
        updateMedia: async () => [],
      } as never,
      undefined!,
      { getSocialIntegration: () => provider } as never,
      { decryptTokens: async (value: Integration) => value } as never,
      undefined!,
      undefined!,
      {
        client: { getRawClient: () => ({ workflow: { start: vi.fn() } }) },
      } as never,
      { getSubscription: async () => ({}) } as never
    );

    await expect(
      activity.postSocial(integration, posts)
    ).resolves.toMatchObject([{ status: 'completed', postId: 'published' }]);
    await expect(
      activity.postSocialPending(integration, posts)
    ).resolves.toMatchObject([
      { status: 'pending', pendingData: { job: 'job-1' } },
    ]);
  });
});
