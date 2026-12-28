import { recoveryDelays } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/recovery.policy';
import { continueAsNew, proxyActivities, sleep } from '@temporalio/workflow';
import type { DirectMessageSyncActivity } from '../activities/direct-message-sync.activity';
import type { RecoveryJob } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/recovery.job';

const { syncDirectMessages, reconcileDirectMessages } =
  proxyActivities<DirectMessageSyncActivity>({
    taskQueue: 'main',
    startToCloseTimeout: '30 minutes',
    retry: {
      initialInterval: '10 seconds',
      maximumInterval: '5 minutes',
      maximumAttempts: 4,
    },
  });

export async function directMessageSyncWorkflow(
  job: RecoveryJob,
  throttles = 0
) {
  // Keep the count of workflows started before the retry policy changed.
  if (throttles && job.failures === undefined)
    job = { ...job, failures: throttles };
  const result = await syncDirectMessages(job);
  if (result.outcome === 'busy' || result.waitingForBackoff) {
    await sleep(result.retryAfterMs ?? 1000);
    return continueAsNew<typeof directMessageSyncWorkflow>(job);
  }
  if (result.outcome === 'continue') {
    await sleep(1000);
    return continueAsNew<typeof directMessageSyncWorkflow>({
      ...job,
      continuing: true,
      folderFailures: result.folderFailures,
    });
  }
  // A channel batch may contain failed and still-unattempted folders. Only
  // retry when the worker returned an eligible checkpoint for this run.
  if (result.folderFailures) {
    if (!result.retryVersion) return result;
    await sleep(result.retryAfterMs);
    return continueAsNew<typeof directMessageSyncWorkflow>({
      ...job,
      continuing: false,
      folderFailures: result.folderFailures,
      retryVersion: result.retryVersion,
    });
  }
  // History requests and jobs from older workers use a single retry budget.
  const failures = job.failures ?? 0;
  if (
    (result.outcome === 'failed' || result.outcome === 'throttled') &&
    failures < recoveryDelays.length
  ) {
    await sleep(result.retryAfterMs ?? recoveryDelays[failures]);
    return continueAsNew<typeof directMessageSyncWorkflow>({
      ...job,
      failures: failures + 1,
      retryVersion: result.retryVersion ?? job.retryVersion,
    });
  }
  return result;
}

export async function directMessageReconciliationWorkflow() {
  let cursor: string | null = null;
  do {
    cursor = await reconcileDirectMessages({ cursor });
  } while (cursor);
}
