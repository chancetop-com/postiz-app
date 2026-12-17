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
  const result = await syncDirectMessages(job);
  if (
    result.outcome === 'continue' ||
    result.outcome === 'busy' ||
    (result.outcome === 'throttled' && throttles < 3)
  ) {
    await sleep(result.retryAfterMs ?? 1000);
    return await continueAsNew<typeof directMessageSyncWorkflow>(
      job,
      throttles + Number(result.outcome === 'throttled')
    );
  }
  return result;
}

export async function directMessageReconciliationWorkflow() {
  let cursor: string | null = null;
  do {
    cursor = await reconcileDirectMessages({ cursor });
  } while (cursor);
}
