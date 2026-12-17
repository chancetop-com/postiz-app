import { randomUUID } from 'node:crypto';
import type { TemporalService } from 'nestjs-temporal-core';
import type { DirectMessageCapability } from '@prisma/client';

export type RecoveryJob = Pick<
  DirectMessageCapability,
  'organizationId' | 'integrationId' | 'archiveGeneration'
> & {
  correlationId: string;
  conversationId?: string;
};

export async function queueRecovery(
  temporal: TemporalService,
  {
    organizationId,
    integrationId,
    archiveGeneration,
    conversationId,
  }: Omit<RecoveryJob, 'correlationId'>
) {
  const correlationId = randomUUID();
  const job: RecoveryJob = {
    organizationId,
    integrationId,
    archiveGeneration,
    correlationId,
    ...(conversationId && { conversationId }),
  };
  await temporal.client
    .getRawClient()
    .workflow.start('directMessageSyncWorkflow', {
      taskQueue: 'main',
      workflowId: 'dm-sync-' + correlationId,
      args: [job],
    });
}
