import { TemporalModule } from 'nestjs-temporal-core';
import { socialIntegrationList } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { emailQueues } from '@gitroom/nestjs-libraries/temporal/email.queues';
import {
  parseCompatWorkflowQueues,
  queueRunsWorkflows,
} from '@gitroom/nestjs-libraries/temporal/worker.queues';

const shutdownGraceTime = '20s';

export const getTemporalModule = (
  isWorkers: boolean,
  path?: string,
  activityClasses?: any[]
) => {
  // Queues this worker server should NOT run, comma-separated
  // (e.g. EXCLUDE_QUEUE="reddit,x,twitch"). Use it to pin a queue to a single
  // server: exclude it on every server except the one that should own it.
  // Meant for the providers whose concurrency is too low to split (limit 1).
  const excludeQueues = (process.env.EXCLUDE_QUEUE || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // Configured per Worker. A rolling surge doesn't adjust this automatically,
  // so two Workers can each use the full provider limit while they overlap.
  const divider = Math.max(
    1,
    Number(process.env.WORKER_CONCURRENCY_DIVIDER) || 1
  );

  // Provider queues that an operator confirmed still hold old workflow
  // executions. Empty by default: new provider workers are activity-only.
  const compatWorkflowQueues = parseCompatWorkflowQueues();

  return TemporalModule.register({
    isGlobal: true,
    connection: {
      address: process.env.TEMPORAL_ADDRESS || 'localhost:7233',
      ...(process.env.TEMPORAL_TLS === 'true' ? { tls: true } : {}),
      ...(process.env.TEMPORAL_API_KEY
        ? { apiKey: process.env.TEMPORAL_API_KEY }
        : {}),
      namespace: process.env.TEMPORAL_NAMESPACE || 'default',
    },
    taskQueue: 'main',
    logLevel: 'error',
    ...(isWorkers
      ? {
          workers: [
            ...[
              { identifier: 'main', maxConcurrentJob: undefined },
              ...socialIntegrationList,
            ]
              .filter((f) => f.identifier.indexOf('-') === -1)
              .map((integration) => ({
                integration,
                taskQueue: integration.identifier.split('-')[0],
              }))
              .filter(({ taskQueue }) => !excludeQueues.includes(taskQueue))
              .map(({ integration, taskQueue }) => {
                // Each consumer gets at least one slot. Use EXCLUDE_QUEUE on
                // other groups to pin a low-limit queue to a single consumer.
                const concurrency = integration.maxConcurrentJob
                  ? Math.max(
                      1,
                      Math.floor(integration.maxConcurrentJob / divider)
                    )
                  : undefined;

                // Workflows run on `main`; the other Workers are activity-only,
                // so they skip the workflow bundle (webpack build, workflow
                // thread + V8 isolate, sticky cache). A queue listed in
                // COMPAT_WORKFLOW_QUEUES also registers the bundle because the
                // installed history still holds old workflow executions there.
                return {
                  taskQueue,
                  ...(queueRunsWorkflows(taskQueue, compatWorkflowQueues)
                    ? { workflowsPath: path! }
                    : {}),
                  activityClasses: activityClasses!,
                  autoStart: true,
                  workerOptions: {
                    shutdownGraceTime,
                    maxConcurrentActivityTaskExecutions: concurrency || 1000000,
                    // By default the SDK throttles heartbeat sends to 60s, so
                    // against the workflow's heartbeatTimeout one dropped send
                    // or a minute of event-loop lag eats most of the margin.
                    // Sending every 15s keeps the recorded heartbeat fresh even
                    // when individual sends fail or fire late.
                    maxHeartbeatThrottleInterval: '15s',
                  },
                };
              }),
            // Activity-only Workers for emails, rate limited server side
            // across all workers to stay under the Resend limit
            ...Object.values(emailQueues)
              .filter(({ taskQueue }) => !excludeQueues.includes(taskQueue))
              .map(({ taskQueue, perSecond }) => ({
                taskQueue,
                activityClasses: activityClasses!,
                autoStart: true,
                workerOptions: {
                  shutdownGraceTime,
                  maxConcurrentActivityTaskExecutions: 10,
                  maxTaskQueueActivitiesPerSecond: perSecond,
                },
              })),
          ],
        }
      : {}),
  });
};
