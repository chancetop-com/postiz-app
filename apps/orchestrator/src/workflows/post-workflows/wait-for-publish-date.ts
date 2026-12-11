import {
  condition,
  defineSignal,
  patched,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';
import type { PostActivity } from '../../activities/post.activity';

const scheduleChanged = defineSignal('postScheduleChanged');
const { getPost } = proxyActivities<PostActivity>({
  startToCloseTimeout: '10 minutes',
});

export async function waitForPublishDate(
  initialDate: Date | string,
  organizationId: string,
  postId: string
) {
  let due = new Date(initialDate).getTime();
  let changed = false;
  setHandler(scheduleChanged, () => {
    changed = true;
  });

  for (;;) {
    const signaled = await condition(
      () => changed,
      Math.max(1, due - Date.now())
    );
    // Preserve the original command sequence when replaying a completed timer.
    if (!signaled && !patched('confirm-persisted-publish-date-v1')) return true;
    changed = false;
    // A late activity must verify the occurrence this timer selected. Computing
    // the next occurrence relative to its wall clock would skip this one.
    const post = patched('confirm-selected-occurrence-v1')
      ? await getPost(
          organizationId,
          postId,
          !signaled,
          Math.min(due, Date.now())
        )
      : signaled
      ? await getPost(organizationId, postId)
      : await getPost(organizationId, postId, true);
    if (!post || post.state !== 'QUEUE' || post.deletedAt) return false;
    due = new Date(post.publishDate).getTime();
    if (!signaled && !changed && due <= Date.now()) return true;
  }
}
