import { afterEach, expect, it, vi } from 'vitest';
import { InfiniteWorkflowRegister } from '@gitroom/nestjs-libraries/temporal/infinite.workflow.register';

afterEach(() => {
  vi.unstubAllEnvs();
});

it('requests the same hourly retention job across replicas only with cron and positive days, even with intake off', async () => {
  const starts: unknown[] = [];
  const workflow = {
    async start(name: string, options: unknown) {
      if (name === 'directMessageRetentionWorkflow') starts.push(options);
    },
  };
  const register = () =>
    new InfiniteWorkflowRegister({
      client: { getRawClient: () => ({ workflow }) },
    } as never).onModuleInit();
  vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
  const setting = 'DIRECT_MESSAGES_MEDIA_RETENTION_DAYS';
  vi.stubEnv(setting, '7');
  for (const cron of [undefined, 'false', '0']) {
    vi.stubEnv('RUN_CRON', cron);
    await register();
  }
  vi.stubEnv('RUN_CRON', '1');
  for (const days of [undefined, '0', '-2', '1.5', '1e1', '7days']) {
    vi.stubEnv(setting, days);
    await register();
  }
  expect(starts).toHaveLength(0);
  vi.stubEnv(setting, '7');
  await Promise.all([register(), register()]);
  vi.stubEnv(setting, '10');
  await register();
  const hourly = {
    workflowId: 'direct-message-retention',
    taskQueue: 'main',
    cronSchedule: '0 * * * *',
  };
  expect(starts).toEqual([hourly, hourly, hourly]);
});
