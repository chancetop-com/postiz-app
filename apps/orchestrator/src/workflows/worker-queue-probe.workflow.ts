import { proxyActivities } from '@temporalio/workflow';
import type { WorkerQueueProbeActivity } from '../activities/worker-queue-probe.activity';

// Run on main. Only the diagnostic Activity goes to the selected queue.
export async function workerQueueProbeWorkflow(taskQueue: string) {
  const probe = proxyActivities<WorkerQueueProbeActivity>({
    taskQueue,
    scheduleToCloseTimeout: '5 minutes',
    retry: { maximumAttempts: 1 },
  });
  return probe.checkWorkerQueue();
}
