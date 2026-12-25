import { expect, it, vi } from 'vitest';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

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
