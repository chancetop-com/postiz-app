import { randomUUID } from 'node:crypto';
import type { TemporalService } from 'nestjs-temporal-core';
import type { DirectMessageCapability } from '@prisma/client';
import type { FolderFailures } from './recovery.policy';

type RecoveryScope = Pick<
  DirectMessageCapability,
  'organizationId' | 'integrationId' | 'archiveGeneration'
>;

export type HistoryRequest = {
  conversationId: string;
  historyRequestedAt: number;
};

export type RecoveryReservation = {
  requestedAt: number;
  previousRequestedAt: number | null;
};

type ChannelRequest = {
  conversationId?: never;
  historyRequestedAt?: never;
};

export type RecoveryJob = RecoveryScope & {
  correlationId: string;
  retryVersion?: string;
  deferredEntry?: RecoveryReservation & { version: string };
  failures?: number;
  folderFailures?: FolderFailures;
  continuing?: boolean;
} & Partial<HistoryRequest>; // Older Temporal jobs carried only conversationId.

export async function queueRecovery(
  temporal: TemporalService,
  {
    organizationId,
    integrationId,
    archiveGeneration,
    conversationId,
    historyRequestedAt,
    retryVersion,
    deferredEntry,
  }: RecoveryScope &
    (ChannelRequest | HistoryRequest) &
    Pick<RecoveryJob, 'retryVersion' | 'deferredEntry'>
) {
  const correlationId = randomUUID();
  const job: RecoveryJob = {
    organizationId,
    integrationId,
    archiveGeneration,
    correlationId,
    ...(conversationId && { conversationId, historyRequestedAt }),
    ...(retryVersion && { retryVersion }),
    ...(deferredEntry && { deferredEntry }),
  };
  await temporal.client
    .getRawClient()
    .workflow.start('directMessageSyncWorkflow', {
      taskQueue: 'main',
      workflowId: 'dm-sync-' + correlationId,
      args: [job],
    });
}
