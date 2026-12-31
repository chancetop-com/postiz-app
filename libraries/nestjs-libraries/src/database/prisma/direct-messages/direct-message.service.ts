import { hasStory, restrictedOrdinals } from './message.context';
import { declineSendGrant } from './manual.reply.repository';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { canSend } from './send.permission';
import { DirectMessageMediaDispatch } from './media.dispatch';
import { TemporalService } from 'nestjs-temporal-core';
import { queueRecovery } from './recovery.job';
import { FacebookProvider } from '../../../integrations/social/facebook.provider';
import {
  directMessagesAutomationsEnabled,
  directMessagesAutomationsEnabledFor,
} from '@gitroom/helpers/utils/automations.enabled';
import { requireViewer, type InboxViewer } from './viewer.access';
import { publishInboxChange } from './inbox.events';
import type {
  ChangesQuery,
  ConversationQuery,
  HistoryQuery,
} from './archive.cursor';
import {
  BadRequestException,
  ServiceUnavailableException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DirectMessageCapability, Prisma } from '@prisma/client';
import { IntegrationService } from '../integrations/integration.service';
import {
  ArchiveScope,
  DirectMessageRepository,
} from './direct-message.repository';
import { IntegrationManager } from '../../../integrations/integration.manager';
import type {
  DirectMessageEvent,
  InboxEvent,
} from '../../../integrations/social/social.integrations.interface';

@Injectable()
export class DirectMessageService {
  constructor(
    private repository: DirectMessageRepository,
    private integrations: IntegrationService,
    private dispatch: DirectMessageMediaDispatch,
    private manager: IntegrationManager,
    private temporal: TemporalService
  ) {}

  authorized<T>(
    organizationId: string,
    integrationId: string,
    write: boolean | 'workspace',
    run: (
      tx: Prisma.TransactionClient,
      capability: DirectMessageCapability
    ) => Promise<T>,
    delivery?: ArchiveScope
  ) {
    if (!organizationId || typeof integrationId !== 'string' || !integrationId)
      throw new NotFoundException();
    return this.repository.transaction(
      organizationId,
      integrationId,
      write,
      (tx, channel) => {
        const capability = channel.directMessageCapability;
        const status = this.integrations.directMessageAccess(
          channel,
          capability
        )?.status;
        if (!capability || status !== 'ready') {
          // Decide under the same lock as archive writes. A previously
          // authorized binding awaiting a fresh probe must ask the provider
          // to redeliver, including the gap before the probe is claimed.
          if (
            delivery &&
            capability &&
            capability.archiveGeneration === delivery.archiveGeneration &&
            channel.providerIdentifier === delivery.providerIdentifier &&
            channel.internalId === delivery.internalId &&
            !channel.refreshNeeded &&
            (status === 'unverified' || status === 'unavailable') &&
            (capability.retryIntake ||
              (capability.status === 'ready' &&
                (channel.directMessageCleanup ||
                  !capability.probedAt ||
                  capability.credentialRevision !==
                    channel.credentialRevision)))
          )
            throw Error('Retry inbox delivery');
          throw new NotFoundException();
        }
        return run(tx, capability);
      }
    );
  }

  async requestRecovery(
    organizationId: string,
    integrationId: string,
    mode: string,
    conversationId?: string
  ) {
    const claim = await this.authorized(
      organizationId,
      integrationId,
      true,
      (tx, capability) =>
        this.repository.claimRecovery(tx, capability, mode, conversationId)
    );
    if (!claim) return { queued: false };
    if ('signal' in claim && claim.signal) publishInboxChange(claim.signal);
    try {
      await queueRecovery(this.temporal, claim);
    } catch {
      // The same launch failure is visible after a reload and to other
      // tabs. A short-history request must not fail an entire channel.
      if ('conversationId' in claim) {
        const signal = await this.authorized(
          organizationId,
          integrationId,
          true,
          (tx, scope) =>
            this.repository.finishHistory(tx, scope, claim, 'failed')
        );
        if (signal) publishInboxChange(signal);
      }
      if ('request' in claim && claim.request) {
        const request = claim.request;
        if (claim.retryVersion || claim.deferredEntry) {
          await this.authorized(organizationId, integrationId, true, (tx) =>
            this.repository.releaseRecoveryRequest(tx, request.claim, request)
          );
        } else {
          await this.integrations.failRecoveryDispatch(
            request.claim,
            new Date(request.requestedAt)
          );
        }
      }
      throw new ServiceUnavailableException();
    }
    return {
      queued: true,
      ...('historyRequestedAt' in claim && {
        historyRequestedAt: claim.historyRequestedAt,
      }),
    };
  }

  async editLabel(
    organizationId: string,
    integrationId: string,
    edit:
      | { id: string }
      | { id?: string; name: unknown; conversationId?: string }
  ) {
    let name: string | undefined;
    const conversationId =
      'conversationId' in edit ? edit.conversationId : undefined;
    if (
      conversationId !== undefined &&
      (typeof conversationId !== 'string' || !conversationId)
    )
      throw new BadRequestException();
    if ('name' in edit) {
      name = typeof edit.name === 'string' ? edit.name.trim() : '';
      if (!name || name.length > 80 || name.includes('\0'))
        throw new BadRequestException();
    }
    const { label, changes } = await this.authorized(
      organizationId,
      integrationId,
      'workspace',
      (tx, scope) =>
        this.repository.editLabel(tx, scope, edit.id, name, conversationId)
    );
    changes.forEach(publishInboxChange);
    return label;
  }

  async setLabel(
    organizationId: string,
    integrationId: string,
    conversationId: string,
    labelId: string,
    attached: boolean
  ) {
    const change = await this.authorized(
      organizationId,
      integrationId,
      true,
      (tx, scope) =>
        this.repository.setLabel(tx, scope, conversationId, labelId, attached)
    );
    if (change) publishInboxChange(change);
    return { attached, version: change?.version };
  }

  view<T>(
    viewer: InboxViewer & { organizationId: string; integrationId: string },
    read: (
      tx: Prisma.TransactionClient,
      cap: DirectMessageCapability
    ) => Promise<T>
  ) {
    const { organizationId, integrationId } = viewer;
    return this.authorized(
      organizationId,
      integrationId,
      false,
      async (tx, cap) => {
        await requireViewer(this.repository, tx, organizationId, viewer);
        return read(tx, cap);
      }
    );
  }

  async watermarks(
    organizationId: string,
    ids: string[] | undefined,
    userId: string,
    subject: InboxViewer['subject']
  ) {
    if (!organizationId || !userId || !subject?.id || ids?.length === 0)
      throw new NotFoundException();
    const rows = await this.repository.liveChannels(
      organizationId,
      ids,
      userId,
      subject.id
    );
    const marks = new Map<string, { version: string; generation: string }>();
    for (const row of rows) {
      if (
        AuthService.issuedBefore(subject, row.sessionsValidAfter) ||
        this.integrations.directMessageAccess(row, row)?.status !== 'ready'
      )
        continue;
      marks.set(row.id, {
        version: String(row.syncSeq),
        generation: row.archiveGeneration,
      });
    }
    return marks;
  }

  async commentLinks(
    viewer: InboxViewer & { organizationId: string; integrationId: string },
    accountId: string,
    provider: string,
    ids: string[]
  ) {
    const { organizationId, integrationId } = viewer;
    try {
      return await this.authorized(
        organizationId,
        integrationId,
        false,
        async (tx, scope) => {
          if (
            scope.internalId !== accountId ||
            scope.providerIdentifier !== provider
          )
            return [];
          await requireViewer(this.repository, tx, organizationId, viewer);
          return this.repository.commentConversations(tx, scope, ids);
        }
      );
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
      return [];
    }
  }

  async declineCommentSend(scope: ArchiveScope & { probeId: string }) {
    return this.authorized(
      scope.organizationId,
      scope.integrationId,
      true,
      async (tx, current) => {
        if (
          current.archiveGeneration === scope.archiveGeneration &&
          current.probeId === scope.probeId
        )
          await declineSendGrant(tx, current, scope.probeId);
      }
    );
  }

  async commentScope(
    organizationId: string,
    integrationId: string
  ): Promise<(ArchiveScope & { probeId: string }) | undefined> {
    try {
      return await this.authorized(
        organizationId,
        integrationId,
        false,
        async (
          _,
          { providerIdentifier, internalId, archiveGeneration, probeId }
        ) => ({
          probeId,
          integrationId,
          organizationId,
          providerIdentifier,
          internalId,
          archiveGeneration,
        })
      );
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
    }
  }

  async receive(provider: string, events: InboxEvent[]) {
    // Keep one binding generation per account for the entire delivery.
    type Targets = Awaited<ReturnType<DirectMessageRepository['targets']>>;
    const accounts = new Map<string, Targets>();
    let failed = false;
    // Resolve targets delivered in this batch before attaching reactions.
    const ordered = [
      ...events.filter((event) => !('targetId' in event)),
      ...events.filter((event) => 'targetId' in event),
    ];
    for (const event of ordered) {
      let targets = accounts.get(event.accountId);
      if (!targets) {
        try {
          targets = await this.repository.targets(provider, event.accountId);
          accounts.set(event.accountId, targets);
        } catch {
          failed = true;
          continue;
        }
      }
      for (const { integration, ...scope } of targets) {
        // Delayed webhook retries must not re-import a previous binding.
        // Authorized platform backfill calls archive with a fresh scope.
        if (
          integration.directMessageUnlinkedAt &&
          event.occurredAt <= integration.directMessageUnlinkedAt
        )
          continue;
        if (integration.directMessageCleanup) {
          failed = true;
          continue;
        }
        try {
          const change = await this.archive(scope, event, undefined, true);
          if (
            change &&
            !('targetId' in event) &&
            provider === 'facebook' &&
            event.direction === 'inbound' &&
            !event.skipProfile &&
            event.type !== 'postback' &&
            event.type !== 'unsupported' &&
            process.env.DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED === 'true' &&
            directMessagesAutomationsEnabled()
          ) {
            // A genuine message is the opt-in. Profile denial or timeout must
            // never turn an already committed message into a webhook failure.
            await this.observeProfile(
              scope,
              event,
              change.conversationId,
              change.messageId
            ).catch(() => undefined);
          }
        } catch {
          failed = true;
        }
      }
    }
    if (failed) throw Error('Incomplete inbox delivery');
  }

  private async observeProfile(
    scope: ArchiveScope,
    event: DirectMessageEvent,
    conversationId: string,
    messageId: string
  ) {
    const { organizationId, integrationId, archiveGeneration } = scope;
    const channel = await this.integrations.getIntegrationById(
      organizationId,
      integrationId
    );
    if (
      !channel ||
      channel.providerIdentifier !== 'facebook' ||
      channel.internalId !== scope.internalId
    )
      return;
    const allowed = await this.authorized(
      organizationId,
      integrationId,
      false,
      async (tx, current) =>
        current.archiveGeneration === archiveGeneration &&
        current.credentialRevision === channel.credentialRevision &&
        Array.isArray(current.grants) &&
        current.grants.includes('pages_messaging') &&
        process.env.DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED === 'true' &&
        directMessagesAutomationsEnabled() &&
        this.repository.profileOptIn(
          tx,
          scope,
          conversationId,
          messageId,
          event.correspondentId
        )
    );
    if (!allowed) return;
    const at = new Date();
    const profile = await FacebookProvider.messagingProfile(
      event.correspondentId,
      channel.token
    );
    if (!profile) return;
    const change = await this.authorized(
      organizationId,
      integrationId,
      true,
      async (tx, current) => {
        if (
          current.archiveGeneration !== archiveGeneration ||
          current.credentialRevision !== channel.credentialRevision ||
          process.env.DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED !== 'true'
        )
          return;
        return this.repository.observeProfile(
          tx,
          scope,
          conversationId,
          event.correspondentId,
          profile,
          at
        );
      }
    );
    if (change) publishInboxChange(change);
  }

  async archive(
    scope: ArchiveScope & { credentialRevision?: string | null },
    event: InboxEvent,
    leaseId?: string,
    webhook = false
  ) {
    try {
      const change = await this.authorized(
        scope.organizationId,
        scope.integrationId,
        true,
        async (tx, current) => {
          // A reauthorization can finish while the leased provider read
          // is in flight. Discard its result under the same lock as the write.
          if (
            leaseId &&
            (current.syncLeaseId !== leaseId ||
              current.credentialRevision !== scope.credentialRevision)
          )
            throw new NotFoundException();
          if (
            current.archiveGeneration !== scope.archiveGeneration ||
            current.providerIdentifier !== scope.providerIdentifier ||
            current.internalId !== scope.internalId ||
            event.accountId !== scope.internalId
          )
            return;
          return this.repository.archive(tx, scope, event);
        },
        webhook ? scope : undefined
      );
      if (!change) return;
      const { attachments, ...signal } = change;
      publishInboxChange(signal);
      if (
        !('targetId' in event) &&
        (hasStory(event) ||
          event.change?.kind === 'withdraw' ||
          restrictedOrdinals(event.display).size > 0)
      )
        await this.dispatch.removeStories(signal.messageId);
      await Promise.all(
        attachments.map(({ id }) =>
          this.dispatch.start(id, scope.providerIdentifier)
        )
      );
      return signal;
    } catch (err) {
      if (leaseId || !(err instanceof NotFoundException)) throw err;
    }
  }

  async read(
    organizationId: string,
    integrationId: string,
    conversationId: string,
    messageId: unknown
  ) {
    if (
      typeof messageId !== 'string' ||
      ![integrationId, conversationId, messageId].every(
        (value) =>
          typeof value === 'string' && /^[a-zA-Z0-9_-]{1,512}$/.test(value)
      )
    )
      throw new NotFoundException();
    const change = await this.authorized(
      organizationId,
      integrationId,
      true,
      (tx, capability) => {
        if (!directMessagesAutomationsEnabledFor(capability.providerIdentifier))
          throw new NotFoundException();
        return this.repository.advanceRead(
          tx,
          capability,
          conversationId,
          messageId
        );
      }
    );
    if (!change) return;
    publishInboxChange({
      integrationId,
      conversationId,
      version: change.version,
    });
    if (change.unreadCount) return;

    // Recheck the binding and grants after commit, without holding a
    // transaction open for the remote action. Marker delivery is best effort.
    try {
      const marker = await this.authorized(
        organizationId,
        integrationId,
        false,
        async (tx, current) => {
          const provider = this.manager.getSocialIntegration(
            current.providerIdentifier
          );
          if (!provider.markDirectMessageRead || !canSend(current, provider))
            return;
          const target = await this.repository.readTarget(
            tx,
            current,
            conversationId,
            messageId
          );
          if (target) return { provider, target };
        }
      );
      if (
        marker &&
        directMessagesAutomationsEnabledFor(marker.provider.identifier)
      ) {
        await marker.provider.markDirectMessageRead(
          await this.integrations.decryptTokens(marker.target)
        );
      }
    } catch {
      // Keep the committed read position. Never log upstream credentials.
    }
  }

  conversations(
    organizationId: string,
    integrationId: string,
    query: ConversationQuery
  ) {
    return this.authorized(
      organizationId,
      integrationId,
      false,
      (tx, capability) => this.repository.conversations(tx, capability, query)
    );
  }

  changes(organizationId: string, integrationId: string, query: ChangesQuery) {
    return this.authorized(
      organizationId,
      integrationId,
      false,
      (tx, capability) =>
        this.repository.changes(
          tx,
          capability,
          query,
          this.manager.getSocialIntegration(capability.providerIdentifier)
        )
    );
  }

  messages(
    organizationId: string,
    integrationId: string,
    conversationId: string,
    query: HistoryQuery
  ) {
    return this.authorized(
      organizationId,
      integrationId,
      false,
      (tx, capability) =>
        this.repository.messages(
          tx,
          capability,
          conversationId,
          query,
          this.manager.getSocialIntegration(capability.providerIdentifier)
        )
    );
  }
}
