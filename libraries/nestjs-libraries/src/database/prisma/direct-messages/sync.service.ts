import {
  recoveryDelays,
  folderRetry,
  latestRecoveryVersion,
  type FolderFailures,
} from './recovery.policy';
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
  retryVersion?: string;
  waitingForBackoff?: boolean;
  folderFailures?: FolderFailures;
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
      this.repository.saveRecovery(tx, scope, folder, {
        ...data,
        recoveryRunId: job.correlationId,
      })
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
          return {
            outcome: 'busy',
            retryAfterMs: job.conversationId ? 1000 : 30000,
          };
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
          ...(lease.outcome === 'throttled' && { waitingForBackoff: true }),
          retryAfterMs: lease.retryAfterMs,
        });
      try {
        return (result = await this.scan({
          ...job,
          leaseId,
          revision: lease.revision,
        }));
      } catch (error) {
        // A long history read can lose its lease to another worker. Retry
        // only the same outstanding request under an unchanged grant.
        if (
          error instanceof NotFoundException &&
          job.conversationId &&
          job.historyRequestedAt
        ) {
          const pending = await this.current(job, false, async (tx, scope) => {
            if (
              scope.syncLeaseId === leaseId ||
              scope.credentialRevision !== lease.revision
            )
              return false;
            const row = await this.repository.historyTarget(
              tx,
              scope,
              job.conversationId
            );
            return (
              row.recoveryStatus === 'running' &&
              row.recoveryRequestedAt?.getTime() === job.historyRequestedAt
            );
          });
          if (pending)
            return (result = { outcome: 'busy', retryAfterMs: 1000 });
        }
        throw error;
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

  private async backoff(job: Attempt, error: RecoveryError) {
    const now = Date.now();
    const delay =
      error.resetAt && error.resetAt > now ? error.resetAt - now : throttle;
    await this.current(job, true, (tx) =>
      this.repository.updateRecoveryLease(tx, job.integrationId, {
        syncBackoffUntil: new Date(now + delay),
      })
    );
    return delay;
  }

  private async finishHistory(job: Attempt, status: 'completed' | 'failed') {
    const { conversationId, historyRequestedAt } = job;
    if (!conversationId || !historyRequestedAt) return;
    const signal = await this.current(job, true, (tx, scope) =>
      this.repository.finishHistory(
        tx,
        scope,
        { conversationId, historyRequestedAt },
        status
      )
    );
    if (signal) publishInboxChange(signal);
  }

  private async scan(job: Attempt): Promise<Result> {
    const { scope, channel, previous } = await this.current(
      job,
      true,
      (tx, scope) =>
        this.repository.recoveryState(tx, scope, !job.conversationId)
    );
    // A newer manual retry or daily pass owns progress after this workflow slept.
    const ownsRunningPage = previous.some(
      (p) => p.status === 'running' && p.recoveryRunId === job.correlationId
    );
    if (job.continuing && !ownsRunningPage) return { outcome: 'skipped' };
    // Detail updates advance the channel version but never its folder
    // checkpoints. If another scan advanced those, it covered this entry.
    if (
      job.deferredEntry &&
      !ownsRunningPage &&
      !job.retryVersion &&
      previous.length &&
      job.deferredEntry.version !== latestRecoveryVersion(previous)
    ) {
      const reservation = job.deferredEntry;
      if (previous.some((row) => row.status === 'failed')) {
        await this.current(job, true, (tx, current) =>
          this.repository.releaseRecoveryRequest(tx, current, reservation)
        );
      }
      return { outcome: 'skipped' };
    }
    if (
      job.retryVersion &&
      previous.length &&
      !ownsRunningPage &&
      !previous.some(
        (p) => p.status === 'failed' && String(p.syncSeq) === job.retryVersion
      )
    )
      return { outcome: 'skipped' };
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
        this.repository.historyTarget(tx, scope, job.conversationId)
      );
      // Only legacy, untimestamped jobs have no admission record to check.
      if (!job.historyRequestedAt && row._count.messages >= 20)
        return { outcome: 'skipped' };
      if (
        job.historyRequestedAt &&
        (row.recoveryRequestedAt?.getTime() !== job.historyRequestedAt ||
          row.recoveryStatus !== 'running')
      )
        return { outcome: 'skipped' };
      try {
        const thread =
          row.platformConversationId ??
          (await source.resolve?.(row.correspondentId));
        if (!thread) {
          await this.finishHistory(job, 'completed');
          return { outcome: 'skipped' };
        }
        const messages = await source.messages(thread);
        // Check the whole batch before any write. An unrelated conversation
        // must not be adopted by a local placeholder.
        if (messages.some((m) => m.correspondentId !== row.correspondentId)) {
          await this.finishHistory(job, 'failed');
          return { outcome: 'skipped' };
        }
        for (const message of messages) {
          await this.archive.archive(scope, message, job.leaseId);
        }
        await this.finishHistory(job, 'completed');
        return { outcome: 'completed', details: 1 };
      } catch (error) {
        if (error instanceof NotFoundException) throw error;
        if ((job.failures ?? 0) >= recoveryDelays.length)
          await this.finishHistory(job, 'failed');
        if (error instanceof RecoveryError && error.reason === 'throttled') {
          const retryAfterMs = await this.backoff(job, error);
          return { outcome: 'throttled', retryAfterMs };
        }
        return { outcome: 'failed' };
      }
    }
    let scanned = 0;
    let details = 0;
    let pages = 0;
    const folderFailures: FolderFailures = { ...job.folderFailures };
    const failed: DirectMessageSync[] = [];
    const seen = new Map<string, number>();
    const rejected = new Set<string>();
    const startedAt = new Date();
    // Finish healthy pages before spending a retry on a failed folder.
    const nextPage = (): Result => ({
      outcome: 'continue',
      scanned,
      details,
      folderFailures,
    });
    const failedPass = (retryAfterMs?: number): Result => ({
      outcome: retryAfterMs === undefined ? 'failed' : 'throttled',
      scanned,
      details,
      folderFailures,
      ...folderRetry(failed, folderFailures, retryAfterMs),
    });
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
      if (
        row.status === 'failed' &&
        row.recoveryRunId === job.correlationId &&
        (job.continuing || folderFailures[row.folder] > recoveryDelays.length)
      ) {
        failed.push(row);
        continue;
      }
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
          startedAt,
          scanned: 0,
          cursor: null,
        })
      );
    }
    // Each folder takes one page before any folder can take its second.
    const replayed = new Set<DirectMessageFolder>();
    while (pending.length) {
      if (scanned > 400 || details >= 100 || ++pages > 25) return nextPage();
      const row = pending.shift()!;
      const { folder, cursor } = row;
      try {
        const { summaries: page, next } = await source.list(
          folder,
          cursor,
          row.scanned
        );
        if (page.length > 100) throw Error('Invalid page');
        scanned += page.length;
        const unique = new Map<string, (typeof page)[number]>();
        for (const item of page) {
          const prior = unique.get(item.id);
          if (!prior || prior.updatedAt < item.updatedAt)
            unique.set(item.id, item);
        }
        const summaries = [...unique.values()];
        const observation = row.startedAt!;

        const changed = await this.current(job, false, (tx) =>
          this.repository.changedSummaries(
            tx,
            scope,
            summaries.filter(
              (s) =>
                !rejected.has(s.id) &&
                (seen.get(s.id) ?? -Infinity) < +s.updatedAt
            ),
            row.completedThrough,
            observation
          )
        );
        // Keep the entire page at its previous cursor if the detail budget
        // cannot cover it. Its older syncSeq gives it priority on resume.
        if (details + changed.length > 100) return nextPage();
        let interrupted: RecoveryError | undefined;
        const saved: typeof changed = [];
        for (const summary of changed) {
          details++;
          try {
            const messages = await source.messages(summary.id);
            for (const event of messages)
              await this.archive.archive(scope, event, job.leaseId);
            saved.push(summary);
            seen.set(summary.id, +summary.updatedAt);
          } catch (error) {
            if (error instanceof NotFoundException) throw error;
            if (error instanceof RecoveryError) {
              // Preserve the completed prefix before honoring a provider pause.
              interrupted = error;
              break;
            }
            // Keep the cursor while still checkpointing healthy conversations.
            rejected.add(summary.id);
          }
        }
        const healthy = interrupted
          ? saved
          : summaries.filter((s) => !rejected.has(s.id));
        const version = await this.current(job, true, (tx) =>
          this.repository.recordSummaries(
            tx,
            scope,
            folder,
            observation,
            healthy,
            saved
          )
        );
        if (version)
          publishInboxChange({ integrationId: job.integrationId, version });
        if (interrupted) throw interrupted;
        if (healthy.length !== summaries.length)
          throw Error('Incomplete history');
        const progress = await this.progress(job, folder, {
          scanned: row.scanned + page.length,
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
        // Only the folder that issued the failed read spends an attempt.
        folderFailures[folder] = (folderFailures[folder] ?? 0) + 1;
        if (error instanceof RecoveryError && error.reason === 'throttled') {
          const retryAfterMs = await this.backoff(job, error);
          for (const paused of [row, ...pending]) {
            failed.push(
              await this.progress(job, paused.folder, {
                status: 'failed',
                error: 'throttled',
                endedAt: new Date(),
              })
            );
          }
          return failedPass(retryAfterMs);
        }
        failed.push(
          await this.progress(job, folder, {
            status: 'failed',
            error: 'unavailable',
            endedAt: new Date(),
          })
        );
      }
    }
    return failed.length
      ? failedPass()
      : { outcome: 'completed', scanned, details };
  }
}
