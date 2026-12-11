/** Record fork v2.26.1 receipt histories with the SDK's local dev server. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import proto from '@temporalio/proto';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { bundleCandidate } from '../lib/bundle.mjs';
import { syntheticIntegration, syntheticPost } from '../lib/synthetic.mjs';

const baseline = '0969bbe39ae9e44006f6eda49e686527a5aa81c0';
const baselineRoot = resolve(process.argv[2] ?? '.');
const git = (...args) =>
  execFileSync('git', ['-C', baselineRoot, ...args], { encoding: 'utf8' });
// A newer checkout may generate a history only if its bundler inputs still match the baseline.
git(
  'diff',
  '--quiet',
  baseline,
  '--',
  'apps/orchestrator',
  'libraries',
  'tsconfig.base.json',
  'pnpm-lock.yaml'
);
const manifestPath =
  '.scratch/postiz-v2.26.1-implementation/rehearsals/02/inflight-tasks.json';
const { scenarios } = JSON.parse(git('show', `${baseline}:${manifestPath}`));
const bundle = await bundleCandidate(
  join(baselineRoot, 'apps/orchestrator/src/workflows/index.ts')
);
const { History } = proto.temporal.api.history.v1;
const { EventType } = proto.temporal.api.enums.v1;

function configure(scenario) {
  const { id, postId, organizationId, workflowId, occurrence, acquiredIds } =
    scenario;
  const ref = { postId, organizationId };
  const after = (seconds) =>
    new Date(Date.now() + seconds * 1000).toISOString();
  const taskQueue = scenario.taskQueue;
  if (scenario.workflowType === 'postWorkflowV112') {
    const sleeping = id === 'sleeping-delayed';
    const integration = syntheticIntegration({
      organizationId,
      providerIdentifier: sleeping ? 'instagram' : 'mastodon',
    });
    const post = syntheticPost({
      id: postId,
      organizationId,
      integration,
      state: 'QUEUE',
      image: JSON.stringify(acquiredIds.mediaIds.map((id) => ({ id }))),
      publishDate: after(sleeping ? 3600 : -60),
      intervalInDays: null,
    });
    return {
      args: [{ ...ref, taskQueue, postNow: !sleeping }],
      activities: {
        getPost: () => post,
        getPostsList: () => [post],
        postSocialPending: () => [
          {
            id: postId,
            status: 'pending',
            pendingData: occurrence.pendingData,
          },
        ],
        checkPostStatus: (_integration, data) => {
          assert.deepEqual(data.mediaIds, acquiredIds.platformMediaIds);
          return { status: 'pending', pendingData: data };
        },
      },
      commands: sleeping
        ? ['getPost']
        : ['getPost', 'getPostsList', 'postSocialPending', 'checkPostStatus'],
      end: 'EVENT_TYPE_TIMER_STARTED',
    };
  }

  const preparing = id === 'sau-pre-downloaded';
  const review = occurrence.status === 'needs_review';
  const timing = {
    prepareAt: preparing ? after(-60) : null,
    uploadAt: after(preparing ? 3600 : -10),
    publishSeconds: 60,
    heartbeatSeconds: 10,
    querySeconds: 10,
    queryWaitSeconds: 60,
    queryRounds: 8,
  };
  const checkRef = (actual) => assert.deepEqual(actual, { ...ref, workflowId });
  return {
    // A continued browser poll receives the original input and timing; review is already locked.
    args: review ? [ref, timing] : [ref],
    activities: {
      browserSchedule: (ref) => {
        checkRef(ref);
        return occurrence.dueAt;
      },
      browserTiming: () => timing,
      browserPrepare: checkRef,
      browserHandoff: (ref) => {
        checkRef(ref);
        return true;
      },
      checkPostStatus: (_integration, ref) => {
        checkRef(ref);
        return review
          ? { status: 'completed', postId: '', releaseURL: '' }
          : {
              status: 'pending',
              pendingData: {
                ...ref,
                nextDeadlineAt: occurrence.resultDeadlineAt,
              },
            };
      },
      browserNextOccurrence: (ref) => {
        checkRef(ref);
        return null;
      },
    },
    commands: review
      ? ['checkPostStatus', 'browserNextOccurrence']
      : preparing
      ? ['browserSchedule', 'browserTiming', 'browserPrepare']
      : [
          'browserSchedule',
          'browserTiming',
          'browserHandoff',
          'checkPostStatus',
        ],
    end: review
      ? 'EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED'
      : 'EVENT_TYPE_TIMER_STARTED',
  };
}

async function capture(env, scenario) {
  const { args, activities, commands, end } = configure(scenario);
  const { workflowType, workflowId, taskQueue } = scenario;
  const worker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue,
    identity: 'receipt-history-worker',
    workflowBundle: { code: bundle.code },
    activities,
  });
  return worker.runUntil(async () => {
    const handle = await env.client.workflow.start(workflowType, {
      args,
      taskQueue,
      workflowId,
    });
    const deadline = Date.now() + 25_000;
    try {
      while (Date.now() < deadline) {
        const history = await handle.fetchHistory();
        if (history.events.at(-1)?.eventType === EventType[end]) {
          const scheduled = history.events.flatMap(
            ({ activityTaskScheduledEventAttributes: activity }) =>
              activity ? [activity.activityType.name] : []
          );
          assert.deepEqual(scheduled, commands, scenario.id);
          return {
            name: scenario.id,
            workflowId,
            workflowType,
            runId: handle.firstExecutionRunId,
            eventCount: history.events.length,
            lastEventType: end,
            history: History.toObject(history, {
              longs: String,
              bytes: String,
              enums: String,
              arrays: true,
              objects: true,
            }),
          };
        }
        await delay(100);
      }
      throw new Error(`Timeout recording ${scenario.id}`);
    } finally {
      if (end === 'EVENT_TYPE_TIMER_STARTED')
        await handle.terminate('Fixture recorded');
    }
  });
}

const cli = process.env.TEMPORAL_CLI;
const env = await TestWorkflowEnvironment.createLocal({
  client: { identity: 'receipt-history-client' },
  server: cli ? { executable: { type: 'existing-path', path: cli } } : {},
});
try {
  const histories = [];
  for (const scenario of scenarios)
    histories.push(await capture(env, scenario));
  const report = {
    baseline,
    manifestPath,
    bundleSha256: bundle.sha256,
    histories,
  };
  writeFileSync(
    new URL('./histories.json', import.meta.url),
    JSON.stringify(report, null, 2) + '\n'
  );
} finally {
  await env.teardown();
}
