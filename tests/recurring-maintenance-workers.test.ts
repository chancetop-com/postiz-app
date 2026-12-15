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
