import { randomUUID } from 'node:crypto';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  DirectMessageCapability,
  DirectMessageFolder,
  DirectMessageSync,
  Prisma,
} from '@prisma/client';
import { RecoveryError } from '../../../integrations/social/social.integrations.interface';
import { IntegrationManager } from '../../../integrations/integration.manager';
import { IntegrationService } from '../integrations/integration.service';
import { DirectMessageService } from './direct-message.service';
import { DirectMessageRepository } from './direct-message.repository';
import { queueRecovery, type RecoveryJob } from './recovery.job';
import { TemporalService } from 'nestjs-temporal-core';
import {
  directMessagesEnabled,
  directMessagesEnabledFor,
  directMessagesProviders,
} from '@gitroom/helpers/utils/automations.enabled';
import { publishInboxChange } from './inbox.events';

type Attempt = RecoveryJob & { leaseId?: string; revision?: string | null };
type Result = {
  outcome: string;
  scanned?: number;
  details?: number;
  retryAfterMs?: number;
};
const throttle = 300_000;

@Injectable()
export class DirectMessageSyncService {
  constructor(
    private archive: DirectMessageService,
    private repository: DirectMessageRepository,
    private integrations: IntegrationService,
    private manager: IntegrationManager,
    private temporal: TemporalService
  ) {}

  private current<T>(
    job: Attempt,
    write: boolean,
    run: (
      tx: Prisma.TransactionClient,
      capability: DirectMessageCapability
    ) => Promise<T>
  ) {
    return this.archive.authorized(
      job.organizationId,
      job.integrationId,
      write,
      (tx, capability) => {
        if (
          job.archiveGeneration !== capability.archiveGeneration ||
          (job.leaseId &&
            (job.leaseId !== capability.syncLeaseId ||
              job.revision !== capability.credentialRevision))
        )
          throw new NotFoundException();
        return run(tx, capability);
      }
    );
  }

  private async progress(
    job: Attempt,
    folder: DirectMessageFolder,
    data: Partial<DirectMessageSync> & Pick<DirectMessageSync, 'status'>
  ) {
    const { integrationId } = job;
    const row = await this.current(job, true, (tx, scope) =>
      this.repository.saveRecovery(tx, scope, folder, data)
    );
    publishInboxChange({ integrationId, version: String(row.syncSeq) });
    return row;
  }

  async reconcile(cursor: string | null) {
    if (!directMessagesEnabled()) return null;
    const start = Date.now();
    let scanned = 0,
      queued = 0,
      failed = 0;
    const correlationId = randomUUID();
    try {
      const channels = await this.repository.recoveryChannels(
        cursor,
        directMessagesProviders()
      );
      for (const channel of channels) {
        scanned++;
        try {
          const enabled = await this.current(
            { ...channel, correlationId },
            false,
            async (_, scope) =>
              !!this.manager.getSocialIntegration(scope.providerIdentifier)
                .directMessageRecovery
          );
          if (!enabled) continue;
          await queueRecovery(this.temporal, channel);
          queued++;
        } catch (error) {
          if (!(error instanceof NotFoundException)) failed++;
        }
      }
      return channels.length === 50 ? channels[49].integrationId : null;
    } catch {
      failed++;
      throw Error('Reconciliation interrupted');
    } finally {
      Logger.log({
        operation: 'directMessageReconciliation',
        correlationId,
        scanned,
        queued,
        failed,
        elapsedMs: Date.now() - start,
        outcome: failed ? 'partial' : 'completed',
      });
    }
  }

  async run(job: RecoveryJob): Promise<Result> {
    const start = Date.now();
    let result: Result = { outcome: 'retry' };
    const leaseId = randomUUID();
    try {
      const lease = await this.current(job, true, async (tx, scope) => {
        const now = Date.now();
        if (scope.syncLeaseUntil && +scope.syncLeaseUntil > now)
          return { outcome: 'busy', retryAfterMs: 30000 };
        if (scope.syncBackoffUntil && +scope.syncBackoffUntil > now)
          return {
            outcome: 'throttled',
            retryAfterMs: +scope.syncBackoffUntil - now,
          };
        await this.repository.updateRecoveryLease(tx, job.integrationId, {
          syncLeaseId: leaseId,
          syncLeaseUntil: new Date(now + 60000),
        });
        return { revision: scope.credentialRevision };
      });
      if (lease.outcome)
        return (result = {
          outcome: lease.outcome,
          retryAfterMs: lease.retryAfterMs,
        });
      try {
        return (result = await this.scan({
          ...job,
          leaseId,
          revision: lease.revision,
        }));
      } finally {
        await this.repository.releaseRecovery(job.integrationId, leaseId);
      }
    } catch (error) {
      if (error instanceof NotFoundException) {
        // A verified new binding can be ready before the old generation's
        // deletion finishes. Only the new generation may wait for cleanup.
        if (directMessagesEnabled()) {
          const rebind = await this.repository.pendingRebind(job);
          if (rebind && directMessagesEnabledFor(rebind.providerIdentifier))
            return (result = { outcome: 'busy', retryAfterMs: 30000 });
        }
        return (result = { outcome: 'skipped' });
      }
      throw Error('Inbox recovery interrupted');
    } finally {
      Logger.log({
        operation: 'directMessageSync',
        correlationId: job.correlationId,
        elapsedMs: Date.now() - start,
        scanned: result.scanned ?? 0,
        details: result.details ?? 0,
        outcome: result.outcome,
      });
    }
  }

  private backoff(job: Attempt) {
    return this.current(job, true, (tx) =>
      this.repository.updateRecoveryLease(tx, job.integrationId, {
        syncBackoffUntil: new Date(Date.now() + throttle),
      })
    );
  }

  private async scan(job: Attempt): Promise<Result> {
    const { scope, channel, previous } = await this.current(
      job,
      false,
      (tx, scope) => this.repository.recoveryState(tx, scope)
    );
    const provider = this.manager.getSocialIntegration(
      scope.providerIdentifier
    );
    // Keep network traffic outside transactions. Check ownership, generation and
    // credentials on every read, renewing the per-channel lease as needed.
    const current = () =>
      this.current(job, true, async (tx, scope) => {
        if (+scope.syncLeaseUntil < Date.now() + 30000)
          await this.repository.updateRecoveryLease(tx, job.integrationId, {
            syncLeaseUntil: new Date(Date.now() + 60000),
          });
      });
    const source = provider.directMessageRecovery?.(
      await this.integrations.decryptTokens(channel),
      current
    );
    if (!source) return { outcome: 'skipped' };
    if (job.conversationId) {
      const row = await this.current(job, false, (tx) =>
        this.repository.shortHistory(tx, scope, job.conversationId)
      );
      if (!row) return { outcome: 'skipped' };
      try {
        const thread =
          row.platformConversationId ??
          (await source.resolve?.(row.correspondentId));
        if (!thread) return { outcome: 'skipped' };
        const messages = await source.messages(thread);
        for (const message of messages) {
          if (message.correspondentId !== row.correspondentId)
            throw new NotFoundException();
          await this.archive.archive(scope, message, job.leaseId);
        }
        return { outcome: 'completed', details: 1 };
      } catch (error) {
        if (error instanceof RecoveryError && error.reason === 'throttled') {
          await this.backoff(job);
          return { outcome: 'throttled', retryAfterMs: throttle };
        }
        throw error;
      }
    }
    let scanned = 0;
    let details = 0;
    let pages = 0;
    let failed = false;
    const pending: DirectMessageSync[] = [];
    // Resume oldest page first. A folder that repeatedly fails must
    // not keep its healthy siblings out of the following day's scan.
    const incomplete = previous.filter(
      (item) => item.status !== 'completed' && item.startedAt
    );
    const fresh = source.folders.filter((folder) => {
      const prior = previous.find((item) => item.folder === folder);
      return (
        !incomplete.length ||
        !prior?.startedAt ||
        (prior.status === 'completed' &&
          (!prior.completedThrough ||
            Date.now() - +prior.completedThrough >= 86_400_000))
      );
    });
    for (const row of incomplete) {
      pending.push(
        await this.progress(job, row.folder, {
          status: 'running',
          endedAt: null,
          error: null,
          startedAt: row.startedAt ?? new Date(),
        })
      );
    }
    for (const folder of fresh) {
      pending.push(
        await this.progress(job, folder, {
          status: 'running',
          endedAt: null,
          error: null,
          startedAt: new Date(),
          scanned: 0,
          cursor: null,
        })
      );
    }
    // Each folder takes one page before any folder can take its second.
    const replayed = new Set<DirectMessageFolder>();
    while (pending.length) {
      if (scanned > 400 || details >= 100 || ++pages > 25)
        return { outcome: 'continue', scanned, details };
      const row = pending.shift()!;
      const { folder, cursor } = row;
      try {
        const { summaries, next } = await source.list(
          folder,
          cursor,
          row.scanned
        );
        if (summaries.length > 100) throw Error('Invalid page');
        scanned += summaries.length;
        const changed = await this.current(job, false, (tx) =>
          this.repository.changedSummaries(
            tx,
            scope,
            summaries,
            row.completedThrough
          )
        );
        // Keep the entire page at its previous cursor if the detail budget
        // cannot cover it. Its older syncSeq gives it priority on resume.
        if (details + changed.length > 100)
          return { outcome: 'continue', scanned, details };
        for (const summary of changed) {
          details++;
          for (const event of await source.messages(summary.id)) {
            await this.archive.archive(scope, event, job.leaseId);
          }
        }
        const version = await this.current(job, true, (tx) =>
          this.repository.recordSummaries(
            tx,
            scope,
            folder,
            row.startedAt,
            summaries,
            changed
          )
        );
        if (version)
          publishInboxChange({ integrationId: job.integrationId, version });
        const progress = await this.progress(job, folder, {
          scanned: row.scanned + summaries.length,
          cursor: next ?? null,
          ...(next
            ? { status: 'running' }
            : {
                status: 'completed',
                endedAt: new Date(),
                completedThrough: row.startedAt,
              }),
        });
        if (next) pending.push(progress);
      } catch (error) {
        if (error instanceof NotFoundException) throw error;
        if (
          cursor &&
          error instanceof RecoveryError &&
          error.reason === 'cursor' &&
          !replayed.has(folder)
        ) {
          replayed.add(folder);
          pending.push(
            await this.progress(job, folder, {
              status: 'running',
              cursor: null,
              scanned: 0,
            })
          );
          continue;
        }
        if (error instanceof RecoveryError && error.reason === 'throttled') {
          await this.backoff(job);
          for (const paused of [row, ...pending])
            await this.progress(job, paused.folder, {
              status: 'failed',
              error: 'throttled',
              endedAt: new Date(),
            });
          return {
            outcome: 'throttled',
            retryAfterMs: throttle,
            scanned,
            details,
          };
        }
        failed = true;
        await this.progress(job, folder, {
          status: 'failed',
          error: 'unavailable',
          endedAt: new Date(),
        });
      }
    }
    return { outcome: failed ? 'failed' : 'completed', scanned, details };
  }
}
