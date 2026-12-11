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

it('confirms the selected recurring occurrence after the deadline read returns late', async () => {
  const anchor = new Date('2030-01-01T09:00:00Z');
  const post = { publishDate: anchor, intervalInDays: 1, state: 'QUEUE' };
  const activity = new PostActivity(
    {
      getPostById: async () => post,
      getPostAtPublishDeadline: async () => post,
    } as never,
    undefined!,
    undefined!,
    undefined!,
    undefined!,
    undefined!,
    undefined!,
    { getSubscription: async () => ({}) } as never
  );
  const clock = vi.spyOn(Date, 'now');
  try {
    clock.mockReturnValue(Date.parse('2030-01-04T10:00:00Z'));
    const due = (await activity.getPost('org', 'post')).publishDate.getTime();
    expect(due).toBe(Date.parse('2030-01-05T09:00:00Z'));
    clock.mockReturnValue(due + 1);
    expect(
      (await activity.getPost('org', 'post', true, due)).publishDate.getTime()
    ).toBe(due);
    post.publishDate = new Date('2030-01-06T13:30:00Z');
    expect(
      (await activity.getPost('org', 'post', true, due)).publishDate
    ).toEqual(post.publishDate);
  } finally {
    clock.mockRestore();
  }
});
