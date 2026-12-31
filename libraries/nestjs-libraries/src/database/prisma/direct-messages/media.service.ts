import { isExpiredMediaStatus } from '@gitroom/helpers/utils/direct-message.files';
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
import {
  storePrivateMedia,
  UnsupportedDirectMedia,
} from '../../../upload/direct-message.stream';
import { directMetaMedia } from '../../../integrations/social/meta.media';
import { fetchMetaAttachment } from '../../../integrations/social/meta.media.transfer';
import { fetchTikTokAttachment } from '../../../integrations/social/tiktok.media.transfer';
import { publishInboxChange } from './inbox.events';
import { directMessagesEnabledFor } from '@gitroom/helpers/utils/automations.enabled';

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

  async preview(owner: FileOwner & InboxViewer) {
    return this.messages.view(owner, async (tx, capability) => {
      const file = await this.repository.accessibleFile(tx, capability, owner);
      if (!file) throw new NotFoundException();
      if (
        file.state === 'remote' &&
        directMetaMedia(capability.providerIdentifier, file.sourceUrl)
      )
        return {
          url: file.sourceUrl,
          ...(directMetaMedia(
            capability.providerIdentifier,
            file.previewUrl
          ) && {
            previewUrl: file.previewUrl,
          }),
        };
    });
  }

  async open(owner: FileOwner & InboxViewer, header?: string) {
    const authorize = () =>
      this.messages.view(owner, (tx, capability) =>
        this.repository.accessibleFile(tx, capability, owner)
      );
    const file = await authorize();
    if (
      file?.state !== 'stored' ||
      !file.storageKey ||
      !file.mimeType ||
      !file.byteSize
    )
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
          fileName: file.fileName,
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
      const { organizationId, integrationId, conversation } = parent.message;
      if (!directMessagesEnabledFor(conversation.platform)) {
        await this.repository.defer(attachmentId);
        return;
      }
      const item = await this.messages.authorized(
        organizationId,
        integrationId,
        true,
        (tx, capability) => this.repository.begin(tx, capability, attachmentId)
      );
      if (!item) return;
      const signal = AbortSignal.timeout(120000);
      let stored;
      let state: 'stored' | 'retryable' | 'sourceExpired' | 'unsupportedFormat';
      try {
        const response =
          item.provider === 'tiktok-business'
            ? await fetchTikTokAttachment(
                {
                  ...item,
                  ...(await this.integrations.decryptTokens({
                    token: item.token,
                  })),
                },
                signal,
                () =>
                  this.messages.authorized(
                    organizationId,
                    integrationId,
                    false,
                    async (_, current) =>
                      current.archiveGeneration === item.archiveGeneration &&
                      current.credentialRevision === item.credentialRevision
                  )
              )
            : await fetchMetaAttachment(item.sourceUrl, signal);
        // A rejected media URL is terminal. Only transient transport and
        // rate-limit failures should cause another transfer attempt.
        if (!response || isExpiredMediaStatus(response.status)) {
          state = 'sourceExpired';
          await response?.body?.cancel().catch(() => {});
        } else {
          stored = await storePrivateMedia(
            privateMediaStore(item.storageKey),
            response,
            item.kind,
            signal,
            item.detectKind,
            item.fileName
          );
          state = 'stored';
        }
      } catch (error) {
        // Generic IG media has no declared family to retry against. Unknown
        // bytes must not start an endless download/retry cycle.
        state =
          item.detectKind && error instanceof UnsupportedDirectMedia
            ? 'unsupportedFormat'
            : 'retryable';
      }
      if (state === 'retryable') {
        try {
          await privateMediaStore(item.storageKey).remove();
        } catch {
          // Keep the same storage key for the next transfer attempt.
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
        if (
          !result.expired &&
          (state === 'sourceExpired' || state === 'unsupportedFormat') &&
          item.hadStorageKey
        ) {
          // Cleanup is already queued. A storage failure cannot reopen this source.
          await this.removeExpired(item.id, item.storageKey).catch(() => {});
        }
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
