import { afterEach, expect, it, vi } from 'vitest';
import { InfiniteWorkflowRegister } from '@gitroom/nestjs-libraries/temporal/infinite.workflow.register';
import { getTemporalModule } from '@gitroom/nestjs-libraries/temporal/temporal.module';
import { TemporalModule } from 'nestjs-temporal-core';

vi.mock('nestjs-temporal-core', () => ({
  TemporalModule: { register: vi.fn() },
  TemporalService: class {},
}));
vi.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  socialIntegrationList: [{ identifier: 'bluesky' }, { identifier: 'x' }],
}));

afterEach(() => vi.unstubAllEnvs());

it('registers both recurring maintenance workflows on main only when cron is enabled', async () => {
  const start = vi.fn();
  const register = new InfiniteWorkflowRegister({
    client: { getRawClient: () => ({ workflow: { start } }) },
  } as never);
  vi.stubEnv('RUN_CRON', '');
  await register.onModuleInit();
  expect(start).not.toHaveBeenCalled();
  vi.stubEnv('RUN_CRON', 'true');
  await register.onModuleInit();
  expect(start).toHaveBeenCalledTimes(2);
  expect(start).toHaveBeenCalledWith('missingPostWorkflow', {
    workflowId: 'missing-post-workflow',
    taskQueue: 'main',
  });
  expect(start).toHaveBeenCalledWith('automationCleanupWorkflow', {
    workflowId: 'automation-cleanup-workflow',
    taskQueue: 'main',
  });
});

it.each([
  ['', ['main']],
  ['bluesky, bluesky, email', ['main', 'bluesky']],
])(
  'only registers workflow bundles on main and selected provider workers (%s)',
  (compat, queues) => {
    vi.stubEnv('EXCLUDE_QUEUE', '');
    vi.stubEnv('COMPAT_WORKFLOW_QUEUES', compat as string);
    const activities = [class MaintenanceActivity {}];
    getTemporalModule(true, 'workflows', activities);
    const [{ workers }] = vi.mocked(TemporalModule.register).mock.lastCall!;
    expect(workers!.map((worker) => worker.taskQueue).sort()).toEqual([
      'bluesky',
      'email',
      'email-bulk',
      'main',
      'x',
    ]);
    expect(
      workers!
        .filter((worker) => worker.workflowsPath === 'workflows')
        .map((worker) => worker.taskQueue)
        .sort()
    ).toEqual([...queues].sort());
    for (const worker of workers!)
      expect(worker.activityClasses).toEqual(activities);
  }
);

it.each([
  'META_COMMENTS_ENABLED',
  'TIKTOK_COMMENTS_ENABLED',
  'TIKTOK_MENTIONS_ENABLED',
])('starts the minute dispatcher with only %s enabled', async (feature) => {
  vi.stubEnv('RUN_CRON', 'true');
  vi.stubEnv('META_COMMENTS_ENABLED', undefined);
  vi.stubEnv('TIKTOK_COMMENTS_ENABLED', undefined);
  vi.stubEnv('TIKTOK_MENTIONS_ENABLED', undefined);
  vi.stubEnv('COMMENT_INBOX_ALERTS_ENABLED', '1');
  vi.stubEnv('INSTAGRAM_COMMENT_LIKES_ENABLED', '1');
  vi.stubEnv('TIKTOK_COMMENT_TO_MESSAGE_ENABLED', '1');
  const start = vi.fn();
  const register = new InfiniteWorkflowRegister({
    client: { getRawClient: () => ({ workflow: { start } }) },
  } as never);
  await register.onModuleInit();
  expect(start).not.toHaveBeenCalledWith(
    'socialCommentDispatchWorkflow',
    expect.anything()
  );
  expect(start).not.toHaveBeenCalledWith(
    'socialCommentSubscriptionWorkflow',
    expect.anything()
  );
  vi.stubEnv(feature, 'true');
  await register.onModuleInit();
  expect(start).toHaveBeenCalledWith('socialCommentSubscriptionWorkflow', {
    workflowId: 'social-comment-subscriptions',
    taskQueue: 'main',
    cronSchedule: '30 3 * * *',
  });
  expect(start).toHaveBeenCalledWith('socialCommentDispatchWorkflow', {
    workflowId: 'social-comment-dispatch',
    taskQueue: 'main',
    cronSchedule: '* * * * *',
  });
});
