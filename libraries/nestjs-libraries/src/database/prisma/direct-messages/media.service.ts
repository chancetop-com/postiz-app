import { randomUUID } from 'node:crypto';
import { scheduledRetentionCutoff } from './media.retention';
import { Readable } from 'node:stream';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DirectMessageMediaDispatch } from './media.dispatch';
import { IntegrationService } from '../integrations/integration.service';
import type { InboxViewer } from './viewer.access';
import { DirectMessageService } from './direct-message.service';
import { DirectMessageMediaRepository, FileOwner } from './media.repository';
import { privateMediaStore } from '../../../upload/direct-message.storage';
import { storePrivateMedia } from '../../../upload/direct-message.stream';
import { fetchMetaAttachment } from '../../../integrations/social/meta.media.transfer';
import { fetchTikTokAttachment } from '../../../integrations/social/tiktok.media.transfer';
import { publishInboxChange } from './inbox.events';

function byteRange(header: string | undefined, size: number) {
  if (!header) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || !(match[1] || match[2])) return;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start <= end) return { start, end };
}

@Injectable()
export class DirectMessageMediaService {
  constructor(
    private integrations: IntegrationService,
    private dispatch: DirectMessageMediaDispatch,
    private messages: DirectMessageService,
    private repository: DirectMessageMediaRepository
  ) {}

  private async removeExpired(id: string, storageKey: string) {
    await privateMediaStore(storageKey).remove();
    return (await this.repository.clearExpired(id, storageKey)).count;
  }

  async expire() {
    const start = Date.now();
    const job = {
      operation: 'directMessageRetention',
      correlationId: randomUUID(),
    };
    const cutoff = scheduledRetentionCutoff();
    const limit = 25;
    let count = 0,
      removed = 0;
    let outcome = 'disabled';
    try {
      if (!cutoff) return { count, removed, outcome };
      const due = await this.repository.due(cutoff, limit);
      for (const candidate of due) {
        const expired = await this.repository.expire(candidate, cutoff);
        if (!expired) continue;
        if (expired.change) publishInboxChange(expired.change);
        count++;
      }
      const files = await this.repository.pendingRemovals(limit);
      for (const { id, storageKey } of files) {
        removed += await this.removeExpired(id, storageKey!);
      }
      outcome =
        due.length === limit || files.length === limit
          ? 'continue'
          : 'complete';
      return { count, removed, outcome };
    } catch {
      outcome = 'retry';
      throw Error('Direct message retention interrupted');
    } finally {
      const log = {
        ...job,
        count,
        removed,
        elapsedMs: Date.now() - start,
        outcome,
      };
      if (outcome === 'retry') Logger.warn(log);
      else Logger.log(log);
    }
  }

  async open(owner: FileOwner & InboxViewer, header?: string) {
    const authorize = () =>
      this.messages.view(owner, (tx, capability) =>
        this.repository.stored(tx, capability, owner)
      );
    const file = await authorize();
    if (!file?.storageKey || !file.mimeType || !file.byteSize)
      throw new NotFoundException();
    const size = file.byteSize;
    const range = byteRange(header, size);
    if (!range) return { size };
    const { start, end } = range;
    const length = end - start + 1;
    try {
      const source = await privateMediaStore(file.storageKey).read(
        start,
        length
      );
      // Both opening the object and reading its next chunk can stall across
      // a revocation. No stale stream handle grants access on its own.
      const check = async () => {
        if ((await authorize())?.storageKey !== file.storageKey)
          throw new NotFoundException();
      };
      try {
        await check();
      } catch (error) {
        source.destroy();
        throw error;
      }
      async function* authorizedChunks() {
        for await (const bytes of source) {
          await check();
          yield bytes;
        }
      }
      // Do not prefetch authorized chunks into a second stream's queue
      // while the HTTP client is applying backpressure.
      const stream = Readable.from(authorizedChunks(), {
        objectMode: false,
        highWaterMark: 0,
      });
      stream.once('close', () => source.destroy());
      return {
        size,
        body: {
          start,
          end,
          length,
          mime: file.mimeType,
          kind: file.kind,
          stream,
        },
      };
    } catch {
      throw new NotFoundException();
    }
  }

  async transfer(attachmentId: string) {
    const start = Date.now();
    const job = {
      operation: 'directMessageMedia',
      correlationId: attachmentId,
    };
    try {
      const parent = await this.repository.parent(attachmentId);
      if (!parent) return;
      const { organizationId, integrationId } = parent.message;
      const item = await this.messages.authorized(
        organizationId,
        integrationId,
        true,
        (tx, capability) => this.repository.begin(tx, capability, attachmentId)
      );
      if (!item) return;
      const signal = AbortSignal.timeout(120000);
      let stored;
      let state: 'stored' | 'retryable' | 'sourceExpired';
      try {
        const source = {
          ...item,
          ...(await this.integrations.decryptTokens({ token: item.token })),
        };
        const response =
          item.provider === 'tiktok-business'
            ? await fetchTikTokAttachment(source, signal, () =>
                this.messages.authorized(
                  organizationId,
                  integrationId,
                  false,
                  async (_, current) =>
                    current.archiveGeneration === item.archiveGeneration &&
                    current.credentialRevision === item.credentialRevision
                )
              )
            : await fetchMetaAttachment(source, signal);
        if (response) {
          stored = await storePrivateMedia(
            privateMediaStore(item.storageKey),
            response,
            item.kind,
            signal
          );
          state = 'stored';
        } else state = 'sourceExpired';
      } catch {
        state = 'retryable';
      }
      if (!stored) {
        try {
          await privateMediaStore(item.storageKey).remove();
        } catch {
          state = 'retryable';
        }
      }
      try {
        const result = await this.messages.authorized(
          organizationId,
          integrationId,
          true,
          (tx, capability) =>
            this.repository.finish(tx, capability, item, state, stored)
        );
        if (!result) {
          // The Story may have arrived during I/O. Relinquish only our
          // lease, after the last write, then drain its removal intent.
          await this.repository.release(item.id, item.transferUntil);
          await this.dispatch.removeStories(item.messageId);
          return;
        }
        if (result?.change) publishInboxChange(result.change);
        if (result?.expired) {
          await this.removeExpired(item.id, item.storageKey);
          Logger.log({
            ...job,
            count: 0,
            outcome: 'retentionExpired',
            elapsedMs: Date.now() - start,
          });
          return;
        }
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
        // A retired archive owns this object through its deletion intent.
        // Relinquish the lease only after the last storage operation settles.
        await this.repository.release(item.id, item.transferUntil);
        Logger.log({
          ...job,
          count: 0,
          outcome: 'revoked',
          elapsedMs: Date.now() - start,
        });
        return;
      }
      if (state === 'retryable') throw Error('Transfer unsuccessful');
      Logger.log({
        ...job,
        count: 1,
        outcome: state,
        elapsedMs: Date.now() - start,
      });
    } catch {
      Logger.warn({
        ...job,
        count: 0,
        outcome: 'retry',
        elapsedMs: Date.now() - start,
      });
      throw Error('Attachment transfer interrupted');
    }
  }
}
