import { expect, it, vi } from 'vitest';
import { directMessageSyncWorkflow } from '@gitroom/orchestrator/workflows/direct-message-sync.workflow';

const { sync, sleep, resume } = vi.hoisted(() => ({
  sync: vi.fn(),
  sleep: vi.fn(),
  resume: vi.fn(),
}));
vi.mock('@temporalio/workflow', () => ({
  proxyActivities: () => ({ syncDirectMessages: sync }),
  sleep,
  continueAsNew: resume,
}));
const job = {
  integrationId: 'channel',
  organizationId: 'shop',
  archiveGeneration: 'current',
  correlationId: 'test',
};

it('schedules three durable retries with the failed checkpoint version and stops on exhaustion', async () => {
  sync.mockResolvedValue({ outcome: 'failed', retryVersion: '7' });
  let next = job;
  for (let i = 0; i < 4; i++) {
    await directMessageSyncWorkflow(next);
    if (i < 3) {
      next = resume.mock.calls[i][0];
      expect(next).toMatchObject({ retryVersion: '7', failures: i + 1 });
    }
  }
  expect(sleep.mock.calls).toEqual([[60000], [120000], [240000]]);
  expect(resume).toHaveBeenCalledTimes(3);
});

it('honors the platform delay and ignores stale work', async () => {
  vi.clearAllMocks();
  sync
    .mockResolvedValueOnce({
      outcome: 'throttled',
      retryVersion: '2',
      retryAfterMs: 74000,
    })
    .mockResolvedValueOnce({ outcome: 'skipped' });
  await directMessageSyncWorkflow(job);
  await directMessageSyncWorkflow(resume.mock.calls[0][0]);
  expect(sleep.mock.calls).toEqual([[74000]]);
  expect(resume).toHaveBeenCalledTimes(1);
});

it('does not spend a history retry while waiting for another conversation’s rate limit', async () => {
  vi.clearAllMocks();
  sync.mockResolvedValueOnce({
    outcome: 'throttled',
    waitingForBackoff: true,
    retryAfterMs: 2000,
  });
  const detail = {
    ...job,
    conversationId: 'test-detail',
    historyRequestedAt: 123,
    failures: 3,
  };
  await directMessageSyncWorkflow(detail);
  expect(sleep).toHaveBeenCalledWith(2000);
  expect(resume).toHaveBeenCalledWith(detail);
});
