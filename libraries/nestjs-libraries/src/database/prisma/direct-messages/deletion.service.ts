import { recheckInbox } from './inbox.signals';
import {
  privateMediaStore,
  templateImageStore,
} from '../../../upload/direct-message.storage';
import type { PlatformWebhookRequest } from '../../../integrations/social/social.integrations.interface';
import { createHash } from 'node:crypto';
import {
  verifyMetaPrivacy,
  verifyTikTokPrivacy,
} from '../../../integrations/social/privacy.callback';
import { TemporalService } from 'nestjs-temporal-core';
import { Injectable, Logger } from '@nestjs/common';
import { publishInboxChange } from './inbox.events';
import {
  DirectMessageDeletionRepository,
  type FileCursors,
} from './deletion.repository';

@Injectable()
export class DirectMessageDeletionService {
  constructor(
    private repository: DirectMessageDeletionRepository,
    private temporal: TemporalService
  ) {}

  async callback(
    platform: string,
    action: string,
    req: PlatformWebhookRequest
  ) {
    if (!['data-deletion', 'deauthorize'].includes(action)) return;
    const tiktok = platform === 'tiktok-business';
    const verified = tiktok
      ? verifyTikTokPrivacy(action, req)
      : verifyMetaPrivacy(platform, action, req.body?.signed_request);
    if (!verified) return;
    const base =
      !tiktok && action === 'data-deletion'
        ? new URL(process.env.NEXT_PUBLIC_BACKEND_URL || '')
        : undefined;
    if (
      base &&
      (base.protocol !== 'https:' ||
        base.username ||
        base.password ||
        base.search ||
        base.hash)
    )
      throw new Error('Invalid callback origin');
    // Both Facebook Login routes share the same identity. Preserve the
    // original per-person fingerprint across the URL change.
    const { fields, subject } = verified;
    const person = subject && 'accountId' in subject ? subject : undefined;
    const target =
      person?.platform ?? (platform === 'instagram' ? 'facebook' : platform);
    const scope = person
      ? {
          accountId: person.accountId,
          correspondentId: person.correspondentId,
          issuedAt: person.issuedAt,
        }
      : subject;
    const fingerprint = (provider: string, identity?: typeof scope) =>
      createHash('sha256')
        .update(
          JSON.stringify([provider, action, { fields, subject: identity }])
        )
        .digest('hex');
    // Older Meta owner deletions had no subject, and Facebook Login used
    // separate receipt keys for its two URLs. Reuse a verified old code.
    const previous: string[] = [];
    if (!tiktok && !person) {
      if (action === 'data-deletion') previous.push(fingerprint(target));
      if (target === 'facebook')
        previous.push(
          fingerprint('instagram', action === 'deauthorize' ? scope : undefined)
        );
    }
    const { id, jobs, revoked } = await this.repository.recordCallback(
      { fingerprint: fingerprint(target, scope), platform: target, action },
      subject,
      previous
    );
    for (const integrationId of revoked) recheckInbox({ integrationId });
    await Promise.all(jobs.map((job) => this.dispatch(job)));
    if (!base) return { received: true };
    const code = id.replace(/-/g, '');
    return {
      confirmation_code: code,
      url: base.href.replace(/\/+$/, '') + '/public/privacy/status/' + code,
    };
  }

  async status(code: string) {
    const id = code
      .toLowerCase()
      .replace(
        /^([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})$/,
        '$1-$2-$3-$4-$5'
      );
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return;
    const receipt = await this.repository.receipt(id);
    if (receipt)
      return {
        status: !receipt.resolved
          ? 'unresolved'
          : receipt.pending.length
          ? 'pending'
          : 'completed',
      } as const;
  }

  async dispatch({
    id: deletionId,
    channels = [],
  }: {
    id: string;
    channels?: { integrationId: string; syncSeq: bigint }[];
  }) {
    // Signal after commit so open streams immediately recheck access.
    // No channel identity or version is needed in Temporal history.
    for (const { integrationId, syncSeq } of channels)
      publishInboxChange({ integrationId, version: String(syncSeq) });
    const start = Date.now();
    try {
      await this.temporal.client
        .getRawClient()
        .workflow.start('directMessageDeletionWorkflow', {
          workflowId: 'direct_message_deletion_' + deletionId,
          taskQueue: 'main',
          args: [{ deletionId }],
        });
      await this.repository.acknowledge(deletionId);
    } catch {
      // Even a lost acknowledgement is safe to retry with the same workflow ID.
      Logger.warn({
        operation: 'directMessageDeletionDispatch',
        correlationId: deletionId,
        elapsedMs: Date.now() - start,
        outcome: 'retry',
      });
    }
  }

  async recover() {
    const requests = await this.repository.claimDispatches();
    await Promise.all(requests.map((request) => this.dispatch(request)));
  }

  async erase(deletionId: string) {
    const start = Date.now();
    const job = {
      operation: 'directMessageDeletion',
      correlationId: deletionId,
    };
    try {
      // Deletion blocks new transfers. Walk every batch once per attempt,
      // retaining failed or leased keys for retry without blocking later files.
      const after: FileCursors = {};
      let incomplete = false;
      for (;;) {
        const batch = await this.repository.files(deletionId, after);
        if (!batch) break;
        const { kind, files } = batch;
        const store =
          kind === 'template' ? templateImageStore : privateMediaStore;
        const results = await Promise.allSettled(
          files.map(async (file) => {
            if (file.transferUntil && file.transferUntil > new Date())
              throw Error('Transfer still active');
            await store(file.storageKey!).remove();
            return file.id;
          })
        );
        const removed = results.flatMap((r) =>
          r.status === 'fulfilled' ? [r.value] : []
        );
        if (removed.length) await this.repository.cleared(removed, kind);
        if (removed.length !== files.length) incomplete = true;
        after[kind] = files[files.length - 1].id;
      }
      if (incomplete) throw Error('File removal pending');
      const counts = await this.repository.erase(deletionId);
      Logger.log({
        ...job,
        ...counts,
        elapsedMs: Date.now() - start,
        outcome: 'complete',
      });
      return counts;
    } catch {
      Logger.warn({ ...job, elapsedMs: Date.now() - start, outcome: 'retry' });
      throw new Error('Direct message deletion interrupted');
    }
  }
}
