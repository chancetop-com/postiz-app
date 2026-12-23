import { WorkflowExecutionAlreadyStartedError } from '@temporalio/common';
import {
  continueAsNew,
  proxyActivities,
  sleep,
  startChild,
} from '@temporalio/workflow';
import type { SocialCommentImportActivity } from '../activities/social-comment-import.activity';
import { importCommentPages } from './social-comment-round';

const worker = proxyActivities<SocialCommentImportActivity>({
  taskQueue: 'main',
  startToCloseTimeout: '2 minutes',
  // The durable page owns the retry policy, including across worker restarts.
  retry: { maximumAttempts: 1 },
});

const subscriptions = proxyActivities<SocialCommentImportActivity>({
  taskQueue: 'main',
  startToCloseTimeout: '30 minutes',
  retry: { maximumAttempts: 1 },
});

type SubscriptionRetry = NonNullable<
  Parameters<SocialCommentImportActivity['reconcileSocialSubscriptions']>[1]
>;

async function retrySubscriptions(jobs: SubscriptionRetry[]) {
  // Meta reads and replaces the fields of one asset. Keep those probes
  // serial, even when both resources share the same provider reset.
  while (jobs.length) {
    jobs.sort((a, b) => a.retryAt - b.retryAt);
    const pending = jobs.shift()!;
    const delay = pending.retryAt - Date.now();
    if (delay > 0) await sleep(delay);
    const result = await subscriptions.reconcileSocialSubscriptions(
      null,
      pending
    );
    jobs.push(...result.retries);
  }
}

export async function socialCommentSubscriptionWorkflow() {
  let cursor: string | null = null;
  const waiting: Promise<void>[] = [];
  do {
    const page = await subscriptions.reconcileSocialSubscriptions(cursor);
    cursor = page.cursor;
    // Temporal timers survive restarts without occupying an activity worker
    // or delaying the scan of other channels sharing this queue.
    const channels = new Map<string, SubscriptionRetry[]>();
    for (const job of page.retries) {
      const jobs = channels.get(job.id) ?? [];
      jobs.push(job);
      channels.set(job.id, jobs);
    }
    for (const jobs of channels.values())
      waiting.push(retrySubscriptions(jobs));
  } while (cursor);
  await Promise.all(waiting);
}

// Each app has its own round. Visit due lookups first, then give every
// eligible channel a page before any lengthy import gets another turn.
// Keep the Temporal history bounded even for apps with many accounts.
export async function socialCommentImportWorkflow(
  providers: string[],
  cursor: string | null = null,
  lookupsOnly = true,
  progressed = false
): Promise<void> {
  const jobs = await worker.pendingSocialComments(
    cursor,
    providers,
    lookupsOnly
  );
  const more = await importCommentPages(worker, jobs);
  if (jobs.length === 50) {
    await continueAsNew<typeof socialCommentImportWorkflow>(
      providers,
      jobs[49].integrationId,
      lookupsOnly,
      more || progressed
    );
  }
  if (lookupsOnly) {
    await continueAsNew<typeof socialCommentImportWorkflow>(
      providers,
      null,
      false,
      more || progressed
    );
  }
  if (more || progressed)
    await continueAsNew<typeof socialCommentImportWorkflow>(providers);
}

// The minute dispatcher queues due channels before scanning local work.
export async function socialCommentDispatchWorkflow() {
  while (await worker.scheduleSocialComments()) {
    // The next bounded batch rechecks local time and the durable day marker.
  }
  for (const group of [
    ['facebook', 'instagram'],
    ['instagram-standalone'],
    ['tiktok-business'],
  ]) {
    if (!(await worker.pendingSocialComments(null, group)).length) continue;
    try {
      await startChild(socialCommentImportWorkflow, {
        workflowId: 'social-comment-import-' + group[0],
        taskQueue: 'main',
        parentClosePolicy: 'ABANDON',
        args: [group],
      });
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error;
    }
  }
}
