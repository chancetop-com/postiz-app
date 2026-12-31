import { latestRecoveryVersion } from './recovery.policy';
import type { HistoryRequest, RecoveryReservation } from './recovery.job';
import { supportsConversationFolders } from '@gitroom/helpers/utils/direct-message-recovery';
import {
  adoptEchoMedia,
  attachmentFileSelect,
  echoFileSelect,
} from './manual.media.repository';
import { finishReply, confirmationPending } from './manual.reply.repository';
import {
  archiveChange,
  changedFields,
  hideMessageMedia,
  takePendingChange,
} from './message.change.repository';
import { archiveEntry, takeEntry } from './entry.repository';
import { archiveReceipt, pendingReceipts } from './receipt.repository';
import {
  activeReactions,
  archiveReaction,
  pendingReactions,
  supportsReaction,
} from './reaction.repository';
import { attributeAd } from './ad.attribution';
import { attachmentFilename } from './media.filename';
import { directMetaMedia } from '../../../integrations/social/meta.media';
import { mediaRetentionCutoff } from './media.retention';
import { replyPolicy } from './reply.policy';
import type { SocialProvider } from '../../../integrations/social/social.integrations.interface';
import type { DirectMessageProvider } from '@gitroom/helpers/utils/automations.enabled';
import { previouslyErased } from './deletion.tombstones';
import type {
  DirectMessageAttachmentEvent,
  MessagePreviewType,
} from '../../../integrations/social/direct-message-content';
import {
  hasStory,
  messageDisplay,
  missingContext,
  restrictedOrdinals,
} from './message.context';
import {
  archiveCursor,
  ChangesQuery,
  changeWindow,
  checkpoint,
  ConversationQuery,
  HistoryQuery,
} from './archive.cursor';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  DirectConversation,
  DirectMessage,
  DirectMessageCapability,
  DirectMessageFolder,
  DirectMessageSync,
} from '@prisma/client';
import {
  later,
  mergedFacts,
  observedIdentity,
  projection,
  previewText,
} from './conversation.projection';
import { randomUUID } from 'node:crypto';
import { commentAttribution } from './comment.attribution';
import type { InboxChannel, InboxGrant } from './viewer.access';
import { officialChannel } from '../browser-publishing/channel-access';
import { PrismaService } from '../prisma.service';
import type { InboxEvent } from '../../../integrations/social/social.integrations.interface';

export type ArchiveScope = Pick<
  DirectMessageCapability,
  | 'integrationId'
  | 'organizationId'
  | 'archiveGeneration'
  | 'internalId'
  | 'providerIdentifier'
>;
type Tx = Prisma.TransactionClient;

const labels = {
  memberships: { select: { label: { select: { id: true, name: true } } } },
} as const;

function conversationFolder(
  platform: string,
  folder: DirectMessageFolder | null
) {
  return supportsConversationFolders(platform) ? folder : null;
}

function summary(
  row: Prisma.DirectConversationGetPayload<{ include: typeof labels }>
) {
  return {
    readThroughId: row.readThroughId,
    readThroughAt: row.readThroughAt,
    labels: row.memberships.map((m) => m.label),
    id: row.id,
    folder: conversationFolder(row.platform, row.folder),
    recoveryStatus: row.recoveryStatus,
    recoveryRequestedAt: row.recoveryRequestedAt,
    platform: row.platform,
    correspondentId: row.correspondentId,
    name: row.name,
    username: row.username,
    ...(row.entrySource && { entrySource: row.entrySource }),
    ...(row.referralType === 'ADS' && { adReferral: true }),
    ...(row.platform === 'facebook' &&
      row.firstInboundAt &&
      row.picture &&
      process.env.DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED === 'true' && {
        picture: row.picture,
      }),
    ...(row.platform === 'tiktok-business' && {
      cycleAnchor: row.cycleAnchor,
      activeSends: row.activeSends,
      inactiveSends: row.inactiveSends,
      mutualFollow: row.mutualFollow,
      mutualFollowObservedAt: row.mutualFollowObservedAt,
    }),
    firstInboundAt: row.firstInboundAt,
    latestActionAt: row.latestActionAt,
    latestAction: row.latestAction,
    unreadCount: row.unreadCount,
    preview: row.preview,
    lastActivityAt: row.lastActivityAt,
    version: String(row.syncSeq),
  };
}

// Resolve media-only previews in one bounded read. Localized labels belong
// in the client, never in the stored text or the archive's search index.
async function listSummaries(tx: Tx, rows: Parameters<typeof summary>[0][]) {
  const missing = rows.filter((row) => !row.preview);
  if (!missing.length) return rows.map(summary);
  const messages = await tx.directMessage.findMany({
    where: {
      organizationId: rows[0].organizationId,
      integrationId: rows[0].integrationId,
      id: { in: missing.map((row) => row.lastMessageId) },
    },
    select: {
      id: true,
      conversationId: true,
      type: true,
      text: true,
      storyId: true,
      storyUrl: true,
      display: true,
      withdrawn: true,
    },
  });
  const latest = new Map(messages.map((message) => [message.id, message]));
  return rows.map((row) => {
    const message = latest.get(row.lastMessageId);
    if (message?.conversationId !== row.id) return summary(row);
    return {
      ...summary(row),
      preview: previewText(message.text),
      previewType: (message.withdrawn
        ? 'withdrawn'
        : messageDisplay(message)?.cards?.[0]?.kind === 'appointment'
        ? 'appointment'
        : hasStory(message)
        ? 'story'
        : message.type) satisfies MessagePreviewType,
    };
  });
}

export const attachmentDetails = {
  reactions: activeReactions,
  _count: { select: { adReferrals: true } },
  attachments: {
    where: { state: { not: 'storyRemoval' } },
    orderBy: { ordinal: 'asc' },
    select: attachmentFileSelect,
  },
} as const;

type MessageDetails = Prisma.DirectMessageGetPayload<{
  include: typeof attachmentDetails;
}>;
// Resolve the page's quotes in one scoped read, even for originals outside
// the current window. Do not copy private text into another message.
async function details(tx: Tx, rows: MessageDetails[]) {
  // A selection requires both a local, scoped quote and a unique button key.
  // No additional provider request, including when replies precede the question.
  const questions = rows.filter(
    (row) =>
      row.direction === 'outbound' &&
      row.platformMessageId &&
      messageDisplay(row)?.cards?.some((card) => card.optionKeys)
  );
  if (questions.length) {
    const { organizationId, integrationId, conversationId } = questions[0];
    const replies = await tx.directMessage.findMany({
      where: {
        organizationId,
        integrationId,
        conversationId,
        direction: 'inbound',
        replyToId: { in: questions.map((q) => q.platformMessageId!) },
        withdrawn: false,
      },
      select: { replyToId: true, display: true, type: true },
      orderBy: { occurredAt: 'desc' },
    });
    for (const question of questions) {
      const cards = messageDisplay(question).cards;
      const answer = replies.find(
        (r) =>
          r.replyToId === question.platformMessageId &&
          messageDisplay(r)?.optionKey
      );
      const key = answer && messageDisplay(answer).optionKey;
      if (
        !key ||
        cards.flatMap((card) => card.optionKeys ?? []).filter((k) => k === key)
          .length !== 1
      )
        continue;
      for (const card of cards)
        if (card.optionKeys?.includes(key))
          card.selected = card.optionKeys.indexOf(key);
    }
  }
  const ids = rows.flatMap((row) => (row.replyToId ? [row.replyToId] : []));
  if (!ids.length) return rows.map((row) => detail(row));
  const { organizationId, integrationId, conversationId } = rows[0];
  const originals = await tx.directMessage.findMany({
    where: {
      organizationId,
      integrationId,
      conversationId,
      platformMessageId: { in: ids },
    },
    select: {
      id: true,
      platformMessageId: true,
      text: true,
      type: true,
      withdrawn: true,
      direction: true,
    },
  });
  const byId = new Map(
    originals.map(
      ({ id, platformMessageId, type, text, withdrawn, direction }) => [
        platformMessageId,
        {
          id,
          type,
          ...(withdrawn && { withdrawn }),
          ...(direction === 'outbound' && { own: true }),
          text: text && Array.from(text).slice(0, 180).join(''),
        },
      ]
    )
  );
  return rows.map((row) => detail(row, byId.get(row.replyToId)));
}

export async function messageDetail(tx: Tx, row: MessageDetails) {
  return (await details(tx, [row]))[0];
}

export function hasQuoteTarget(
  row: Pick<DirectMessage, 'platformMessageId' | 'sendState' | 'withdrawn'>
) {
  return (
    !row.withdrawn &&
    !!row.platformMessageId &&
    (!row.sendState || row.sendState === 'accepted')
  );
}

function publicDisplay(row: DirectMessage) {
  const display = messageDisplay(row);
  if (!display) return;
  const result = { ...display };
  delete result.optionKey;
  delete result.mediaRestricted;
  if (display.cards)
    result.cards = display.cards.map((card) => {
      const copy = { ...card };
      delete copy.optionKeys;
      return copy;
    });
  return result;
}

export function detail(
  row: DirectMessage | MessageDetails,
  quote?: Pick<DirectMessage, 'id' | 'text' | 'type'> & {
    own?: boolean;
    withdrawn?: boolean;
  }
) {
  const now = Date.now();
  const cutoff = mediaRetentionCutoff(now);
  return {
    id: row.id,
    occurredAt: row.occurredAt,
    direction: row.direction,
    type: row.type,
    text: row.text,
    ...(row.withdrawn && { withdrawn: true }),
    ...(row.editNumber && { edited: true }),
    ...(row.feedback && { feedback: row.feedback }),
    postbackPayload: row.postbackPayload,
    ...('_count' in row && row._count.adReferrals && { adReferral: true }),
    origin: row.origin,
    ...(row.tag && { tag: row.tag }),
    ruleName: row.ruleName,
    ...(row.origin === 'manual' && { attempt: row.attempt }),
    sendState: row.sendState,
    ...(row.reviewedAt && { reviewedAt: row.reviewedAt }),
    failureReason:
      row.sendState === 'sending' && confirmationPending(row)
        ? 'confirmation_pending'
        : row.failureReason,
    acceptedAt: row.acceptedAt,
    deliveredAt: row.deliveredAt,
    readAt: row.readAt,
    ...(hasStory(row) && {
      story: { id: row.storyId, url: row.storyUrl },
    }),
    ...(row.replyToId && { quote: quote ?? { unavailable: true } }),
    ...(row.stickerId && { stickerId: row.stickerId }),
    ...(row.display && { display: publicDisplay(row) }),
    reactions: 'reactions' in row ? row.reactions : [],
    reactionTarget: supportsReaction(row),
    ...(hasQuoteTarget(row) && { quoteTarget: true }),
    attachments: ('attachments' in row ? row.attachments : []).map((file) => ({
      id: file.id,
      kind: file.kind,
      ordinal: file.ordinal,
      mimeType: file.mimeType,
      ...(file.kind === 'file' &&
        file.mimeType && {
          fileName: attachmentFilename(file.mimeType, file.fileName),
        }),
      byteSize: file.byteSize,
      ...(cutoff &&
        file.receivedAt > cutoff &&
        (file.state === 'stored' || file.state === 'remote') && {
          retentionExpiresAt:
            file.receivedAt.getTime() + (now - cutoff.getTime()),
        }),
      ...(file.width &&
        file.height && { width: file.width, height: file.height }),
      ...(file.animated && { animated: true }),
      ...(file.previewUrl && file.state === 'remote' && { hasPreview: true }),
      state:
        cutoff &&
        file.receivedAt <= cutoff &&
        !['sourceExpired', 'unsupportedFormat'].includes(file.state)
          ? ('retentionExpired' as const)
          : file.state,
    })),
    version: String(row.syncSeq),
  };
}

// Graph reads can add dimensions and previews after a URL-only webhook.
// Enrich matching files once, without refreshing original URLs or retention.
async function fillAttachmentMetadata(
  tx: Tx,
  files: MessageDetails['attachments'],
  incoming: DirectMessageAttachmentEvent[]
) {
  let changed = false;
  const cutoff = mediaRetentionCutoff();
  for (const item of incoming) {
    const file = files.find(
      (entry) => entry.ordinal === item.ordinal && entry.kind === item.kind
    );
    if (
      !file ||
      file.state === 'sourceExpired' ||
      file.state === 'unsupportedFormat' ||
      file.state === 'retentionExpired' ||
      file.state === 'storyRemoval'
    )
      continue;
    const data = {
      ...(!file.fileName && item.fileName && { fileName: item.fileName }),
      ...(!file.width &&
        item.width &&
        item.height && { width: item.width, height: item.height }),
      ...(!file.animated && item.animated && { animated: true }),
      ...(file.state === 'remote' &&
        !file.previewUrl &&
        item.previewUrl && { previewUrl: item.previewUrl }),
    };
    if (!Object.keys(data).length) continue;
    const result = await tx.directMessageAttachment.updateMany({
      where: { id: file.id, state: file.state, receivedAt: { gt: cutoff } },
      data,
    });
    if (result.count) changed = true;
  }
  return changed;
}

@Injectable()
export class DirectMessageRepository {
  constructor(private db: PrismaService) {}

  // One MVCC snapshot for every channel on this stream. Match the binding
  // in the join so no stale grant can authorize a replaced credential.
  liveChannels(
    organizationId: string,
    ids: string[] | undefined,
    userId: string,
    subjectId: string
  ) {
    type Row = InboxChannel &
      InboxGrant &
      Pick<DirectMessageCapability, 'syncSeq' | 'archiveGeneration'> & {
        sessionsValidAfter: Date | null;
      };
    const channels = ids
      ? Prisma.sql`AND i.id IN (${Prisma.join(ids)})`
      : Prisma.empty;
    return this.db.$queryRaw<Row[]>`SELECT
      i.id, i."organizationId", i."providerIdentifier", i."internalId", i."rootInternalId",
      i."browserBindingId", i.disabled, i."deletedAt", i."inBetweenSteps",
      i."refreshNeeded", i."directMessageCleanup", i."credentialRevision",
      c."integrationId", c."probedAt", c.retired, c.status, c.grants,
      c."tiktokEligible", c."tiktokAppId", c."probeId", c."sendDeniedProbeId",
      c."syncSeq", c."archiveGeneration", s."sessionsValidAfter"
      FROM "Integration" i
      JOIN "DirectMessageCapability" c ON c."integrationId" = i.id
        AND c."organizationId" = i."organizationId"
        AND c."internalId" = i."internalId"
        AND c."providerIdentifier" = i."providerIdentifier"
        AND c."credentialRevision" IS NOT DISTINCT FROM i."credentialRevision"
      JOIN "Organization" o ON o.id = i."organizationId" AND o."deletedAt" IS NULL
      JOIN "UserOrganization" m ON m."organizationId" = o.id
        AND m."userId" = ${userId} AND NOT m.disabled
      JOIN "User" u ON u.id = m."userId" AND u.activated AND u."deletedAt" IS NULL
      JOIN "User" s ON s.id = ${subjectId} AND s.activated AND s."deletedAt" IS NULL
        AND (s.id = u.id OR s."isSuperAdmin")
      WHERE i."organizationId" = ${organizationId} ${channels}
        AND i."browserBindingId" IS NULL AND i."providerIdentifier" NOT LIKE 'browser-%'`;
  }

  async viewer(
    tx: Tx,
    organizationId: string,
    userId: string,
    subjectId: string
  ) {
    const member = await tx.userOrganization.findFirst({
      where: {
        organizationId,
        userId,
        disabled: false,
        user: { activated: true },
      },
      select: { id: true },
    });
    if (!member) return;
    return tx.user.findFirst({
      where: {
        id: subjectId,
        activated: true,
        ...(subjectId !== userId && { isSuperAdmin: true }),
      },
      select: { sessionsValidAfter: true },
    });
  }

  targets(providerIdentifier: string, internalId: string) {
    return this.db.directMessageCapability.findMany({
      where: {
        providerIdentifier,
        internalId,
        retired: false,
        OR: [{ status: 'ready' }, { retryIntake: true }],
      },
      select: {
        integration: {
          select: { directMessageCleanup: true, directMessageUnlinkedAt: true },
        },
        integrationId: true,
        organizationId: true,
        archiveGeneration: true,
        providerIdentifier: true,
        internalId: true,
      },
    });
  }

  // Keep the same lock order as credential changes. Read and write paths
  // both check the actual channel binding, never just the capability row.
  transaction<T>(
    organizationId: string,
    integrationId: string,
    write: boolean | 'workspace',
    run: (tx: Tx, channel: Channel) => Promise<T>,
    purpose?: 'comment-private-reply'
  ) {
    return this.db.$transaction(
      async (tx) => {
        if (write) {
          // A label definition spans channels. Exclude all per-channel
          // writers here before locking the selected channel, never after.
          if (write === 'workspace')
            await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
          else
            await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR SHARE`;
          await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${integrationId} AND "organizationId" = ${organizationId} FOR UPDATE`;
        }
        const channel = await tx.integration.findFirst({
          where: {
            ...officialChannel,
            id: integrationId,
            organizationId,
            organization: { deletedAt: null },
            deletedAt: null,
          },
          omit: { token: true, refreshToken: true },
          include: { directMessageCapability: true },
        });
        // A comment dialog can report missing consent before the first DM
        // probe. All inbox transactions still require a capability row.
        if (
          !channel ||
          (!channel.directMessageCapability &&
            purpose !== 'comment-private-reply')
        )
          throw new NotFoundException();
        return run(tx, channel);
      },
      { isolationLevel: write ? 'ReadCommitted' : 'RepeatableRead' }
    );
  }

  async saveRecovery(
    tx: Tx,
    scope: ArchiveScope,
    folder: DirectMessageFolder,
    data: Partial<DirectMessageSync> & Pick<DirectMessageSync, 'status'>
  ) {
    const { integrationId, organizationId, archiveGeneration } = scope;
    const syncSeq = await this.nextVersion(tx, scope);
    return tx.directMessageSync.upsert({
      where: { integrationId_folder: { integrationId, folder } },
      create: {
        ...data,
        integrationId,
        organizationId,
        archiveGeneration,
        folder,
        syncSeq,
      },
      update: { ...data, syncSeq },
    });
  }

  async recoveryState(
    tx: Tx,
    scope: DirectMessageCapability,
    channelScan: boolean
  ) {
    const { integrationId, organizationId, archiveGeneration } = scope;
    // A legacy folder cursor cannot resume an unfiltered Instagram Login scan.
    if (channelScan && scope.providerIdentifier === 'instagram-standalone') {
      const where = { integrationId, organizationId, archiveGeneration };
      const legacy = await tx.directMessageSync.deleteMany({
        where: { ...where, folder: { not: 'inbox' } },
      });
      if (legacy.count) {
        await tx.directMessageSync.deleteMany({ where });
        await tx.directConversation.updateMany({
          where: { ...where, folder: { not: null } },
          data: {
            folder: null,
            folderObservedAt: null,
            syncSeq: await this.nextVersion(tx, scope),
          },
        });
      }
    }
    return {
      scope,
      previous: await tx.directMessageSync.findMany({
        where: { integrationId, organizationId, archiveGeneration },
        orderBy: { syncSeq: 'asc' },
      }),
      channel: await tx.integration.findUniqueOrThrow({
        where: { id: integrationId, organizationId },
      }),
    };
  }

  updateRecoveryLease(
    tx: Tx,
    integrationId: string,
    data: Partial<
      Pick<
        DirectMessageCapability,
        'syncLeaseId' | 'syncLeaseUntil' | 'syncBackoffUntil'
      >
    >
  ) {
    return tx.directMessageCapability.update({
      where: { integrationId },
      data,
      select: { integrationId: true },
    });
  }

  pendingRebind({
    integrationId,
    organizationId,
    archiveGeneration,
  }: Pick<
    ArchiveScope,
    'integrationId' | 'organizationId' | 'archiveGeneration'
  >) {
    return this.db.directMessageCapability.findFirst({
      where: {
        integrationId,
        organizationId,
        archiveGeneration,
        retired: false,
        status: 'ready',
        integration: {
          organizationId,
          deletedAt: null,
          directMessageCleanup: true,
        },
      },
      select: { integrationId: true, providerIdentifier: true },
    });
  }

  recoveryChannels(
    after: string | null,
    providers: readonly DirectMessageProvider[]
  ) {
    if (!providers.length) return Promise.resolve([]);
    return this.db.directMessageCapability.findMany({
      where: {
        status: 'ready',
        retired: false,
        providerIdentifier: { in: [...providers] },
        ...(after && { integrationId: { gt: after } }),
      },
      orderBy: { integrationId: 'asc' },
      take: 50,
      select: {
        integrationId: true,
        organizationId: true,
        archiveGeneration: true,
      },
    });
  }

  releaseRecovery(integrationId: string, syncLeaseId: string) {
    return this.db.directMessageCapability.updateMany({
      where: { integrationId, syncLeaseId },
      data: { syncLeaseId: null, syncLeaseUntil: null },
    });
  }

  async changedSummaries(
    tx: Tx,
    { integrationId, archiveGeneration, providerIdentifier }: ArchiveScope,
    summaries: { id: string; updatedAt: Date }[],
    completedThrough: Date | null,
    observedAt: Date
  ) {
    const rows = await tx.directConversation.findMany({
      where: {
        integrationId,
        archiveGeneration,
        platformConversationId: { in: summaries.map((s) => s.id) },
      },
      select: {
        platformConversationId: true,
        recoveredThrough: true,
        folderObservedAt: true,
      },
    });
    const known = new Map(rows.map((r) => [r.platformConversationId, r]));
    // An overlap repairs late provider changes. Graph ordering is not
    // established for any folder so older pages must still be inspected.
    const overlap =
      providerIdentifier !== 'tiktok-business' &&
      completedThrough &&
      +completedThrough - 2 * 86_400_000;
    return summaries.filter(({ id, updatedAt }) => {
      const prior = known.get(id);
      const recovered = prior?.recoveredThrough;
      // Resume without re-reading successful siblings, even across workers.
      if (
        recovered &&
        prior.folderObservedAt?.getTime() === +observedAt &&
        updatedAt <= recovered
      )
        return false;
      return (
        !recovered ||
        updatedAt > recovered ||
        (overlap && +updatedAt >= overlap)
      );
    });
  }

  async recordSummaries(
    tx: Tx,
    scope: ArchiveScope,
    folder: DirectMessageFolder,
    observedAt: Date,
    summaries: { id: string; updatedAt: Date }[],
    changed: { id: string; updatedAt: Date }[]
  ) {
    const { integrationId, organizationId, archiveGeneration } = scope;
    const where = { integrationId, organizationId, archiveGeneration };
    for (const summary of changed) {
      await tx.directConversation.updateMany({
        where: {
          ...where,
          platformConversationId: summary.id,
          OR: [
            { recoveredThrough: null },
            { recoveredThrough: { lt: summary.updatedAt } },
          ],
        },
        data: { recoveredThrough: summary.updatedAt },
      });
    }
    if (scope.providerIdentifier === 'tiktok-business' || !summaries.length)
      return;
    const candidates = {
      ...where,
      platformConversationId: { in: summaries.map((s) => s.id) },
    };
    const label = conversationFolder(scope.providerIdentifier, folder);
    // All folders in a pass share a timestamp. Once ambiguous, stay
    // unclassified until the next pass rather than trusting the last folder.
    const earlier = {
      OR: [
        { folderObservedAt: null },
        { folderObservedAt: { lt: observedAt } },
      ],
    };
    const syncSeq = await this.nextVersion(tx, scope);
    const conflict =
      label &&
      (await tx.directConversation.updateMany({
        where: {
          ...candidates,
          folderObservedAt: observedAt,
          folder: { not: label },
        },
        data: { folder: null, syncSeq },
      }));
    const updated = await tx.directConversation.updateMany({
      where: {
        ...candidates,
        AND: [
          earlier,
          label
            ? { OR: [{ folder: null }, { folder: { not: label } }] }
            : { folder: { not: null } },
        ],
      },
      data: { folder: label, folderObservedAt: observedAt, syncSeq },
    });
    // A marker-only write need not republish unchanged conversations.
    await tx.directConversation.updateMany({
      where: { ...candidates, ...earlier, folder: label },
      data: { folderObservedAt: observedAt },
    });
    if (updated.count || conflict?.count) return String(syncSeq);
  }

  async finishHistory(
    tx: Tx,
    scope: ArchiveScope,
    { conversationId: id, historyRequestedAt: requestedAt }: HistoryRequest,
    status: 'completed' | 'failed'
  ) {
    const { integrationId, organizationId, archiveGeneration } = scope;
    const syncSeq = await this.nextVersion(tx, scope);
    const result = await tx.directConversation.updateMany({
      where: {
        id,
        integrationId,
        organizationId,
        archiveGeneration,
        recoveryRequestedAt: new Date(requestedAt),
        recoveryStatus: 'running',
      },
      data: { recoveryStatus: status, syncSeq },
    });
    if (result.count) return { integrationId, version: String(syncSeq) };
  }

  async historyTarget(
    tx: Tx,
    { integrationId, organizationId, archiveGeneration }: ArchiveScope,
    id: string
  ) {
    if (typeof id !== 'string' || !id) throw new NotFoundException();
    const row = await tx.directConversation.findFirst({
      where: { integrationId, organizationId, archiveGeneration, id },
      select: {
        correspondentId: true,
        platformConversationId: true,
        recoveryRequestedAt: true,
        recoveryStatus: true,
        _count: { select: { messages: true } },
      },
    });
    if (!row) throw new NotFoundException();
    return row;
  }

  async claimRecovery(
    tx: Tx,
    capability: DirectMessageCapability,
    mode: string,
    conversationId?: string
  ) {
    const {
      integrationId,
      organizationId,
      archiveGeneration,
      syncRequestedAt,
    } = capability;
    const where = { integrationId, organizationId, archiveGeneration };
    const now = Date.now();
    // Admit short histories once. An existing request can cross 20 during
    // a partial write. Its retry must still finish the original batch.
    if (mode === 'detail') {
      const target = await this.historyTarget(tx, capability, conversationId);
      if (
        target.recoveryStatus !== 'failed' &&
        (target._count.messages >= 20 ||
          (target.recoveryRequestedAt &&
            target.recoveryStatus &&
            now - +target.recoveryRequestedAt < 300_000))
      )
        return;
      const syncSeq = await this.nextVersion(tx, capability);
      await tx.directConversation.update({
        where: { id: conversationId },
        data: {
          recoveryRequestedAt: new Date(now),
          recoveryStatus: 'running',
          syncSeq,
        },
      });
      return {
        ...where,
        conversationId,
        historyRequestedAt: now,
        signal: { integrationId, version: String(syncSeq) },
      };
    }
    // An entry or detail can queue behind another lease or a provider pause.
    // The workflow checks both before issuing any provider read.
    const paused =
      capability.syncBackoffUntil && +capability.syncBackoffUntil > now;
    const busy = capability.syncLeaseUntil && +capability.syncLeaseUntil > now;
    if (mode === 'retry' && paused) return;
    const folders = await tx.directMessageSync.findMany({ where });
    let requestedAt = new Date(now);
    let retryVersion: string | undefined;
    if (mode === 'retry') {
      const failed = folders.filter((f) => f.status === 'failed');
      if (!failed.length) return;
      retryVersion = latestRecoveryVersion(failed);
      const lastFailure = Math.max(
        ...failed.map((f) => f.endedAt?.getTime() ?? 0)
      );
      // Elect one retry per failure under the same channel lock as entry.
      if (
        syncRequestedAt &&
        +syncRequestedAt > lastFailure &&
        now - +syncRequestedAt < 300_000
      )
        return;
      requestedAt = new Date(Math.max(now, lastFailure + 1));
    } else if (mode === 'entry') {
      if (syncRequestedAt && now - +syncRequestedAt < 300_000) return;
      if (
        folders.length &&
        folders.every(
          (f) => f.completedThrough && now - +f.completedThrough <= 86_400_000
        ) &&
        (await tx.directConversation.findFirst({ where, select: { id: true } }))
      )
        return;
    } else {
      throw new NotFoundException();
    }
    await tx.directMessageCapability.update({
      where: { integrationId },
      data: { syncRequestedAt: requestedAt },
    });
    const { probeId, providerIdentifier, internalId } = capability;
    const reservation: RecoveryReservation = {
      requestedAt: requestedAt.getTime(),
      previousRequestedAt: syncRequestedAt?.getTime() ?? null,
    };
    return {
      ...where,
      retryVersion,
      ...(mode === 'entry' &&
        (busy || paused) && {
          deferredEntry: {
            ...reservation,
            version: latestRecoveryVersion(folders),
          },
        }),
      request: {
        claim: { ...where, probeId, providerIdentifier, internalId },
        ...reservation,
      },
    };
  }

  async releaseRecoveryRequest(
    tx: Tx,
    {
      integrationId,
      organizationId,
      archiveGeneration,
      probeId,
    }: ArchiveScope & { probeId: string },
    { requestedAt, previousRequestedAt }: RecoveryReservation
  ) {
    // A rejected or superseded request must not block retry. Never
    // release the reservation of a newer request or another binding.
    return tx.directMessageCapability.updateMany({
      where: {
        integrationId,
        organizationId,
        archiveGeneration,
        probeId,
        syncRequestedAt: new Date(requestedAt),
        retired: false,
      },
      data: {
        syncRequestedAt:
          previousRequestedAt === null ? null : new Date(previousRequestedAt),
      },
    });
  }

  async nextVersion(
    tx: Tx,
    { integrationId, archiveGeneration }: ArchiveScope
  ) {
    const { syncSeq } = await tx.directMessageCapability.update({
      where: { integrationId, archiveGeneration },
      data: { syncSeq: { increment: 1 } },
      select: { syncSeq: true },
    });
    return syncSeq;
  }

  private countUnread(
    tx: Tx,
    {
      integrationId,
      organizationId,
    }: Pick<ArchiveScope, 'integrationId' | 'organizationId'>,
    conversationId: string,
    facts: Pick<DirectConversation, 'readThroughId' | 'readThroughAt'>
  ) {
    return tx.directMessage.count({
      where: {
        integrationId,
        organizationId,
        conversationId,
        direction: 'inbound',
        ...(facts.readThroughAt && {
          OR: [
            { occurredAt: { gt: facts.readThroughAt } },
            {
              occurredAt: facts.readThroughAt,
              id: { gt: facts.readThroughId ?? '' },
            },
          ],
        }),
      },
    });
  }

  async advanceRead(
    tx: Tx,
    scope: ArchiveScope,
    conversationId: string,
    messageId: string
  ) {
    const { organizationId, integrationId, archiveGeneration } = scope;
    const inbound = await tx.directMessage.findFirst({
      where: {
        id: messageId,
        organizationId,
        integrationId,
        conversationId,
        direction: 'inbound',
        conversation: { archiveGeneration },
      },
      select: {
        occurredAt: true,
        conversation: { select: { readThroughId: true, readThroughAt: true } },
      },
    });
    if (!inbound) throw new NotFoundException();
    const { occurredAt, conversation } = inbound;
    if (
      !later(
        occurredAt,
        messageId,
        conversation.readThroughAt,
        conversation.readThroughId
      )
    )
      return;
    const progress = { readThroughId: messageId, readThroughAt: occurredAt };
    const unreadCount = await this.countUnread(
      tx,
      scope,
      conversationId,
      progress
    );
    const syncSeq = await this.nextVersion(tx, scope);
    await tx.directConversation.update({
      where: { id: conversationId },
      data: { ...progress, unreadCount, syncSeq },
      select: { id: true },
    });
    return { version: String(syncSeq), unreadCount };
  }

  async readTarget(
    tx: Tx,
    scope: ArchiveScope,
    conversationId: string,
    messageId: string
  ) {
    const { organizationId, integrationId, archiveGeneration } = scope;
    // Sender actions acknowledge the whole exchange. Never send one for
    // a partial read, a superseded marker or a conversation that has since moved.
    const target = await tx.directConversation.findFirst({
      where: {
        id: conversationId,
        organizationId,
        integrationId,
        archiveGeneration,
        readThroughId: messageId,
        unreadCount: 0,
      },
      select: {
        correspondentId: true,
        platformConversationId: true,
        integration: { select: { token: true } },
      },
    });
    if (!target?.integration.token) return;
    return {
      platformConversationId: target.platformConversationId,
      accountId: scope.internalId,
      token: target.integration.token,
      correspondentId: target.correspondentId,
    };
  }

  async merge(
    tx: Tx,
    bound: DirectConversation,
    pending: DirectConversation,
    syncSeq: bigint
  ) {
    const { integrationId, organizationId } = bound;
    const facts = mergedFacts(bound, pending);
    await tx.directMessage.updateMany({
      where: { integrationId, organizationId, conversationId: pending.id },
      data: { conversationId: bound.id, syncSeq },
    });
    const memberships = await tx.directConversationLabel.findMany({
      where: { organizationId, conversationId: pending.id },
    });
    if (memberships.length)
      await tx.directConversationLabel.createMany({
        data: memberships.map(({ labelId }) => ({
          labelId,
          organizationId,
          conversationId: bound.id,
        })),
        skipDuplicates: true,
      });
    const unreadCount = await this.countUnread(tx, bound, bound.id, facts);
    await tx.directMessageDraft.updateMany({
      where: { conversationId: pending.id },
      data: { conversationId: bound.id },
    });
    await tx.directConversation.delete({ where: { id: pending.id } });
    // Removed placeholders cannot be recovered as updated rows by changes.
    await tx.directMessageCapability.update({
      where: { integrationId },
      data: { minimumChangeCursor: syncSeq },
    });
    const merged = await tx.directConversation.update({
      where: { id: bound.id },
      data: { ...facts, unreadCount, syncSeq },
    });
    // The webhook may have recorded a referral while two conversations
    // were possible. Recovery can resolve that ambiguity without repeating
    // the referral. Revisit outstanding clicks under the same archive lock.
    if (merged.platform !== 'tiktok-business') {
      const changed = await attributeAd(
        tx,
        merged,
        {
          correspondentId: merged.correspondentId,
          occurredAt: merged.lastActivityAt,
        },
        async () => syncSeq
      );
      if (changed)
        return tx.directConversation.findUniqueOrThrow({
          where: { id: merged.id },
        });
    }
    return merged;
  }

  async archive(
    tx: Tx,
    scope: ArchiveScope,
    event: InboxEvent,
    manual?: {
      conversation: DirectConversation;
      clientIdempotencyKey: string;
      ownPostId?: string;
      templateSnapshot?: Prisma.InputJsonValue;
    }
  ) {
    const {
      organizationId,
      integrationId,
      archiveGeneration,
      providerIdentifier: platform,
      internalId: accountId,
    } = scope;
    if ('targetId' in event) return archiveReaction(tx, this, scope, event);
    if (!event.correspondentId) {
      if (
        platform !== 'tiktok-business' ||
        !event.platformConversationId ||
        (!event.entrySource && !event.receipt)
      )
        return;
      const conversation = await tx.directConversation.findFirst({
        where: {
          organizationId,
          integrationId,
          accountId,
          platform,
          archiveGeneration,
          platformConversationId: event.platformConversationId,
        },
        select: { correspondentId: true },
      });
      if (!conversation) return;
      event = { ...event, correspondentId: conversation.correspondentId };
    }
    const {
      correspondentId,
      occurredAt,
      text,
      platformMessageId,
      eventKey,
      platformConversationId,
      direction,
      type,
    } = event;
    if (await previouslyErased(tx, scope, event)) return;
    if (event.entrySource)
      return archiveEntry(tx, scope, event, () => this.nextVersion(tx, scope));
    if (event.change)
      return archiveChange(tx, scope, event, () => this.nextVersion(tx, scope));
    // Only the signed Page echo that carries this dispatch's random
    // metadata can confirm a lost response. Text and time are not IDs.
    if (
      platform === 'facebook' &&
      direction === 'outbound' &&
      event.dispatchKey &&
      platformMessageId
    ) {
      const pending = await tx.directMessage.findFirst({
        where: {
          organizationId,
          integrationId,
          dispatchKey: event.dispatchKey,
          origin: 'manual',
          sendState: 'sending',
          conversation: {
            archiveGeneration,
            correspondentId,
            platformConversationId,
          },
        },
        select: { id: true },
      });
      if (pending) {
        const { change } = await finishReply(
          tx,
          this,
          scope,
          pending.id,
          { state: 'accepted', platformMessageId },
          null,
          event
        );
        return { ...change, attachments: [] };
      }
    }
    if (event.receipt)
      return archiveReceipt(tx, scope, event, () =>
        this.nextVersion(tx, scope)
      );
    if (!platformMessageId && !eventKey) {
      if (event.adId)
        return attributeAd(tx, scope, event, () => this.nextVersion(tx, scope));
      return;
    }
    const existing = await tx.directMessage.findFirst({
      where: {
        integrationId,
        organizationId,
        ...(platformMessageId ? { platformMessageId } : { eventKey }),
      },
      include: {
        conversation: true,
        attachments: {
          select:
            direction === 'outbound' && event.attachments?.length
              ? echoFileSelect
              : attachmentFileSelect,
        },
      },
    });
    if (existing?.withdrawn) return;
    const pendingChange =
      !existing && platformMessageId && platform !== 'tiktok-business'
        ? await takePendingChange(
            tx,
            scope,
            correspondentId,
            platformMessageId,
            direction
          )
        : null;
    const conversations = await tx.directConversation.findMany({
      where: {
        integrationId,
        organizationId,
        archiveGeneration,
        correspondentId,
      },
    });
    const placeholder = conversations.find(
      (conversation) => conversation.placeholderKey === correspondentId
    );
    const bound = conversations.find(
      (conversation) =>
        conversation.platformConversationId === platformConversationId
    );
    const previous = manual?.conversation ?? existing?.conversation;
    if (
      previous &&
      (previous.archiveGeneration !== archiveGeneration ||
        previous.correspondentId !== correspondentId ||
        (previous.platformConversationId &&
          platformConversationId &&
          previous.platformConversationId !== platformConversationId))
    )
      return;

    // A known conversation can absorb an unambiguous placeholder. A second
    // known conversation never takes over the first, even for the same person.
    let current =
      previous ??
      bound ??
      (!platformConversationId || conversations.length === 1
        ? placeholder
        : undefined);
    // A matching platform message resolves even an ambiguous correspondent.
    // Otherwise require a single possible bound conversation.
    let mergeVersion: bigint | undefined;
    if (
      !manual &&
      bound &&
      placeholder &&
      (previous?.id === placeholder.id || conversations.length === 2)
    ) {
      mergeVersion = await this.nextVersion(tx, scope);
      current = await this.merge(tx, bound, placeholder, mergeVersion);
    }
    const identity = observedIdentity(current, event);
    const bind = platformConversationId && current?.placeholderKey;
    const previousDisplay = existing && messageDisplay(existing);
    const concealAll =
      previousDisplay?.mediaRestricted || event.display?.mediaRestricted;
    const hidden = restrictedOrdinals(previousDisplay);
    const newlyHidden = restrictedOrdinals(event.display);
    for (const ordinal of newlyHidden) hidden.add(ordinal);
    const visibleFiles = event.attachments?.filter(
      (file) => !concealAll && !hidden.has(file.ordinal)
    );
    const revoke =
      existing?.direction === direction &&
      existing.attachments.some(
        (file) =>
          file.state !== 'storyRemoval' &&
          (concealAll || newlyHidden.has(file.ordinal))
      );
    const missing =
      pendingChange?.withdrawn ||
      hasStory(event) ||
      (existing &&
        (existing.origin === 'manual' ||
          existing.direction !== direction ||
          hasStory(existing)))
        ? []
        : visibleFiles?.filter(
            (item) =>
              !existing?.attachments.some(
                (file) => file.ordinal === item.ordinal
              )
          );
    const context =
      existing && existing.direction === direction
        ? missingContext(existing, { ...event, attachments: visibleFiles })
        : undefined;
    const adopted =
      existing?.origin === 'manual' &&
      existing.sendState === 'accepted' &&
      direction === 'outbound' &&
      platformMessageId &&
      existing.platformMessageId === platformMessageId &&
      !hasStory(existing) &&
      !hasStory(event) &&
      (await adoptEchoMedia(
        tx,
        current!.id,
        existing.attachments,
        platform,
        visibleFiles
      ));
    const enriched =
      existing &&
      !adopted &&
      existing.direction === direction &&
      !hasStory(existing) &&
      !hasStory(event) &&
      visibleFiles?.length &&
      (await fillAttachmentMetadata(tx, existing.attachments, visibleFiles));
    const addPayload =
      existing &&
      existing.direction === direction &&
      existing.type === type &&
      !existing.postbackPayload &&
      event.postbackPayload;
    const attribution =
      !existing || (existing.direction === 'outbound' && !existing.origin)
        ? await commentAttribution(tx, scope, event)
        : undefined;
    if (
      existing &&
      !attribution &&
      !revoke &&
      !adopted &&
      !enriched &&
      !addPayload &&
      !missing?.length &&
      !context &&
      !bind &&
      !mergeVersion &&
      !Object.keys(identity).length
    ) {
      if (event.adId && existing.direction === direction)
        return attributeAd(tx, scope, event, () => this.nextVersion(tx, scope));
      return;
    }
    const syncSeq = mergeVersion ?? (await this.nextVersion(tx, scope));
    const id = existing?.id ?? randomUUID();
    const activity = projection(
      current,
      pendingChange?.withdrawn || pendingChange?.editNumber
        ? { ...event, text: pendingChange.text ?? undefined }
        : event,
      id,
      platform
    );
    const conversation = current
      ? await tx.directConversation.update({
          where: { id: current.id },
          data: {
            ...(!existing && activity),
            ...(current.lastMessageId === id &&
              typeof context?.text === 'string' && {
                preview: previewText(context.text),
              }),
            ...identity,
            ...(bind && { platformConversationId, placeholderKey: null }),
            syncSeq,
          },
        })
      : await tx.directConversation.create({
          data: {
            organizationId,
            integrationId,
            archiveGeneration,
            platform,
            accountId,
            correspondentId,
            platformConversationId,
            placeholderKey: platformConversationId ? null : correspondentId,
            ...activity,
            ...(await takeEntry(tx, scope, event)),
            ...identity,
            syncSeq,
          },
        });
    if (
      existing &&
      (revoke ||
        adopted ||
        enriched ||
        addPayload ||
        attribution ||
        context ||
        missing?.length)
    )
      await tx.directMessage.update({
        where: { id },
        data: {
          ...context,
          ...(addPayload && { postbackPayload: addPayload }),
          ...attribution,
          syncSeq,
        },
      });
    if (!existing)
      await tx.directMessage.create({
        data: {
          id,
          conversationId: conversation.id,
          integrationId,
          organizationId,
          platformMessageId,
          eventKey,
          direction,
          type,
          text,
          replyToId: event.replyToId,
          stickerId: event.stickerId,
          display: event.display,
          ...(direction === 'outbound' &&
            event.display?.automation && {
              origin: 'platformAutomation' as const,
            }),
          storyId: event.storyId,
          storyUrl: event.storyUrl,
          postbackPayload: event.postbackPayload,
          ...attribution,
          ...(direction === 'outbound' &&
            platformMessageId && {
              sendState: 'accepted',
              acceptedAt: occurredAt,
              ...(await pendingReceipts(
                tx,
                conversation,
                platformMessageId,
                occurredAt
              )),
            }),
          ...(manual && {
            clientIdempotencyKey: manual.clientIdempotencyKey,
            ownPostId: manual.ownPostId,
            templateSnapshot: manual.templateSnapshot,
            origin: 'manual',
            sendState: 'pending',
          }),
          ...changedFields(pendingChange),
          senderId: direction === 'inbound' ? correspondentId : accountId,
          occurredAt,
          syncSeq,
        },
      });
    // A partial event can look like an ordinary image until Graph returns
    // the Story. Hide it and cancel capture atomically, retaining the object
    // key and any active lease until the bytes have actually been removed.
    if (
      existing?.attachments.length &&
      context &&
      hasStory(event) &&
      !hasStory(existing)
    )
      await hideMessageMedia(tx, id);
    else if (revoke)
      await hideMessageMedia(tx, id, concealAll ? undefined : [...newlyHidden]);
    const receivedAt = new Date();
    const attachments = missing?.length
      ? await tx.directMessageAttachment.createManyAndReturn({
          data: missing.map((item) => ({
            ...item,
            messageId: id,
            receivedAt,
            ...(item.kind !== 'file' &&
              directMetaMedia(platform, item.sourceUrl) && {
                state: 'remote' as const,
                retryAt: null,
              }),
          })),
          select: { id: true, state: true },
        })
      : [];
    if (
      direction === 'inbound' &&
      platform !== 'tiktok-business' &&
      (event.adId || (!existing && !['postback', 'unsupported'].includes(type)))
    )
      await attributeAd(tx, scope, event, async () => syncSeq);
    if (event.replyToId && event.display?.optionKey && direction === 'inbound')
      await tx.directMessage.updateMany({
        where: {
          organizationId,
          integrationId,
          conversationId: conversation.id,
          direction: 'outbound',
          platformMessageId: event.replyToId,
        },
        data: { syncSeq },
      });
    // Make previously unresolved replies visible to live detail readers.
    if ((!existing || context) && platformMessageId) {
      if (!existing && !pendingChange?.withdrawn)
        await pendingReactions(tx, conversation, platformMessageId, id);
      await tx.directMessage.updateMany({
        where: {
          organizationId,
          integrationId,
          conversationId: conversation.id,
          replyToId: platformMessageId,
        },
        data: { syncSeq },
      });
    }
    return {
      attachments: attachments.filter(({ state }) => state === 'pending'),
      integrationId,
      conversationId: conversation.id,
      messageId: id,
      version: String(syncSeq),
    };
  }

  // A changed row can represent enrichment of an old echo. Check the
  // actual inbound still exists after any erasure before contacting Meta.
  profileOptIn(
    tx: Tx,
    scope: ArchiveScope,
    conversationId: string,
    messageId: string,
    correspondentId: string
  ) {
    return tx.directMessage.findFirst({
      where: {
        id: messageId,
        organizationId: scope.organizationId,
        integrationId: scope.integrationId,
        conversationId,
        direction: 'inbound',
        type: { notIn: ['postback', 'unsupported'] },
        conversation: {
          archiveGeneration: scope.archiveGeneration,
          correspondentId,
          firstInboundAt: { not: null },
        },
      },
      select: { id: true },
    });
  }

  async reactionTarget(
    tx: Tx,
    scope: ArchiveScope,
    conversationId: string,
    id: string
  ) {
    const { organizationId, integrationId, archiveGeneration } = scope;
    const row = await tx.directMessage.findFirst({
      where: {
        id,
        conversationId,
        organizationId,
        integrationId,
        conversation: { archiveGeneration },
      },
      include: attachmentDetails,
    });
    if (!row || !supportsReaction(row)) throw new NotFoundException();
    return {
      targetId: row.platformMessageId,
      message: (await details(tx, [row]))[0],
    };
  }

  async observeProfile(
    tx: Tx,
    scope: ArchiveScope,
    id: string,
    correspondentId: string,
    profile: { name?: string; picture?: string },
    at: Date
  ) {
    const { organizationId, integrationId, archiveGeneration } = scope;
    const current = await tx.directConversation.findFirst({
      where: {
        id,
        organizationId,
        integrationId,
        archiveGeneration,
        correspondentId,
        firstInboundAt: { not: null },
      },
    });
    if (!current) return;
    const identity = {
      ...(profile.name &&
        (!current.nameObservedAt || current.nameObservedAt < at) && {
          name: profile.name,
          nameObservedAt: at,
        }),
      ...(profile.picture &&
        (!current.pictureObservedAt || current.pictureObservedAt < at) && {
          picture: profile.picture,
          pictureObservedAt: at,
        }),
    };
    if (!Object.keys(identity).length) return;
    const syncSeq = await this.nextVersion(tx, scope);
    await tx.directConversation.update({
      where: { id },
      data: { ...identity, syncSeq },
    });
    return { integrationId, conversationId: id, version: String(syncSeq) };
  }

  private labels(tx: Tx, organizationId: string) {
    return tx.directMessageLabel.findMany({
      where: { organizationId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async editLabel(
    tx: Tx,
    scope: ArchiveScope,
    id: string | undefined,
    name: string | undefined,
    conversationId?: string
  ) {
    const { organizationId, integrationId, archiveGeneration } = scope;
    // Even an unassigned definition changes the workspace filter options.
    // Advance each current binding once, with the same version on every
    // matching conversation. Stamp links before the FK delete cascades.
    const channels = await tx.directMessageCapability.updateManyAndReturn({
      where: { organizationId, retired: false },
      data: { syncSeq: { increment: 1 } },
      select: { integrationId: true, syncSeq: true },
    });
    if (id) {
      await tx.$executeRaw`
        UPDATE "DirectConversation" c SET "syncSeq" = cap."syncSeq"
        FROM "DirectMessageCapability" cap, "DirectConversationLabel" link
        WHERE c."organizationId" = ${organizationId}
          AND cap."organizationId" = c."organizationId"
          AND cap."integrationId" = c."integrationId"
          AND cap."archiveGeneration" = c."archiveGeneration"
          AND NOT cap.retired
          AND link."conversationId" = c.id AND link."labelId" = ${id}`;
    }
    const changes = channels.map(({ integrationId, syncSeq }) => ({
      integrationId,
      version: String(syncSeq),
    }));
    const select = { id: true, name: true };
    try {
      const label = !id
        ? await tx.directMessageLabel.create({
            data: { organizationId, name: name! },
            select,
          })
        : name
        ? await tx.directMessageLabel.update({
            where: { id, organizationId },
            data: { name },
            select,
          })
        : await tx.directMessageLabel.delete({
            where: { id, organizationId },
            select,
          });
      if (conversationId) {
        const channel = channels.find(
          (item) => item.integrationId === integrationId
        );
        if (!channel) throw new NotFoundException();
        await tx.directConversation.update({
          where: {
            id: conversationId,
            integrationId,
            archiveGeneration,
            organizationId,
          },
          data: { syncSeq: channel.syncSeq },
          select: { id: true },
        });
        await tx.directConversationLabel.create({
          data: { organizationId, conversationId, labelId: label.id },
        });
      }
      return { label, changes };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') throw new ConflictException();
        if (error.code === 'P2025') throw new NotFoundException();
      }
      throw error;
    }
  }

  async setLabel(
    tx: Tx,
    scope: ArchiveScope,
    conversationId: string,
    labelId: string,
    attached: boolean
  ) {
    const { organizationId, integrationId, archiveGeneration } = scope;
    const conversation = await tx.directConversation.findFirst({
      where: {
        id: conversationId,
        organizationId,
        integrationId,
        archiveGeneration,
      },
      select: { id: true },
    });
    const label = await tx.directMessageLabel.findUnique({
      where: { id: labelId, organizationId },
      select: { id: true },
    });
    if (!conversation || !label) throw new NotFoundException();
    const link = { organizationId, conversationId, labelId };
    const { count } = attached
      ? await tx.directConversationLabel.createMany({
          data: [link],
          skipDuplicates: true,
        })
      : await tx.directConversationLabel.deleteMany({ where: link });
    if (!count) return;
    const syncSeq = await this.nextVersion(tx, scope);
    await tx.directConversation.update({
      where: { id: conversationId },
      data: { syncSeq },
    });
    return { integrationId, conversationId, version: String(syncSeq) };
  }

  private conversationFilter(
    query: ConversationQuery,
    scope: ArchiveScope,
    catalog: { id: string }[],
    signedView = false
  ): Prisma.DirectConversationWhereInput {
    const { keyword, unreadOnly, tag, folder } = query;
    // changeWindow has already verified the checkpoint's tag and scope.
    // A deleted definition must still drain exits for this prior view.
    if (
      tag !== undefined &&
      !signedView &&
      !catalog.some((label) => label.id === tag)
    )
      throw new NotFoundException();
    if (
      folder !== undefined &&
      folder !== 'all' &&
      (!supportsConversationFolders(scope.providerIdentifier) ||
        (folder !== 'inbox' && folder !== 'requests' && folder !== 'spam'))
    )
      throw new NotFoundException();
    if (keyword !== undefined && typeof keyword !== 'string')
      throw new NotFoundException();
    const search = {
      contains: keyword?.trim().replace(/[\\%_]/g, '\\$&'),
      mode: 'insensitive' as const,
    };
    return {
      ...(tag && { memberships: { some: { labelId: tag } } }),
      ...((folder === 'inbox' ||
        folder === 'requests' ||
        folder === 'spam') && { folder }),
      ...(unreadOnly === 'true' && { unreadCount: { gt: 0 } }),
      ...(search.contains && {
        OR: [
          { name: search },
          { username: search },
          { messages: { some: { text: search } } },
        ],
      }),
    };
  }

  private async sync(
    tx: Tx,
    {
      integrationId,
      organizationId,
      archiveGeneration,
      syncBackoffUntil,
    }: DirectMessageCapability,
    through: bigint
  ) {
    const rows = await tx.directMessageSync.findMany({
      where: {
        integrationId,
        organizationId,
        archiveGeneration,
        syncSeq: { lte: through },
      },
      select: {
        folder: true,
        status: true,
        syncSeq: true,
        scanned: true,
        endedAt: true,
        error: true,
        completedThrough: true,
      },
      orderBy: { folder: 'asc' },
    });
    return rows.map(({ syncSeq, ...progress }) => ({
      ...progress,
      ...(progress.status === 'failed' &&
        syncBackoffUntil &&
        +syncBackoffUntil > Date.now() && { retryAt: syncBackoffUntil }),
      version: String(syncSeq),
    }));
  }

  async conversations(
    tx: Tx,
    capability: DirectMessageCapability,
    query: ConversationQuery
  ) {
    const { organizationId, integrationId, archiveGeneration } = capability;
    const cursor = archiveCursor(capability, [
      'list',
      query.keyword,
      query.unreadOnly,
      query.tag,
      query.folder,
    ]);
    const position = cursor.decode(query.cursor);
    const catalog = await this.labels(tx, organizationId);
    const rows = await tx.directConversation.findMany({
      where: {
        organizationId,
        integrationId,
        archiveGeneration,
        AND: this.conversationFilter(query, capability, catalog),
        ...(position && {
          OR: [
            { lastActivityAt: { lt: position.at } },
            { lastActivityAt: position.at, id: { lt: position.id } },
          ],
        }),
      },
      include: labels,
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      take: 51,
    });
    const hasMore = rows.length > 50;
    if (hasMore) rows.pop();
    const last = rows[rows.length - 1];
    return {
      version: String(capability.syncSeq),
      conversations: await listSummaries(tx, rows),
      labels: catalog,
      sync: await this.sync(tx, capability, capability.syncSeq),
      checkpoint: checkpoint(capability, query).encode(
        String(capability.syncSeq)
      ),
      cursor: hasMore ? cursor.encode(last.lastActivityAt, last.id) : null,
      hasMore,
    };
  }

  async changes(
    tx: Tx,
    capability: DirectMessageCapability,
    query: ChangesQuery,
    provider: SocialProvider
  ) {
    const { organizationId, integrationId, archiveGeneration } = capability;
    const scope = { organizationId, integrationId, archiveGeneration };
    const window = changeWindow(capability, query);
    if (!window) return { reset: true };
    const orderBy = [{ syncSeq: 'asc' as const }, { id: 'asc' as const }];
    if (query.conversationId !== undefined) {
      const conversationId = query.conversationId;
      if (typeof conversationId !== 'string') throw new NotFoundException();
      const conversation = await tx.directConversation.findFirst({
        where: { ...scope, id: conversationId },
        include: labels,
      });
      if (!conversation) throw new NotFoundException();
      const messages = await tx.directMessage.findMany({
        include: attachmentDetails,
        where: {
          organizationId,
          integrationId,
          conversationId,
          ...window.where,
        },
        orderBy,
        take: 51,
      });
      return {
        ...window.page(messages),
        ...(await replyPolicy(tx, conversation, capability, provider)),
        conversation: summary(conversation),
        messages: await details(tx, messages),
      };
    }
    // Page all changed identities first so a filter exit is observable even
    // when the row no longer belongs to this view.
    const changed = await tx.directConversation.findMany({
      where: { ...scope, ...window.where },
      select: { id: true, syncSeq: true },
      orderBy,
      take: 51,
    });
    const page = window.page(changed);
    const catalog = await this.labels(tx, organizationId);
    const rows = await tx.directConversation.findMany({
      where: {
        ...scope,
        id: { in: changed.map((item) => item.id) },
        AND: this.conversationFilter(
          query,
          capability,
          catalog,
          !!query.checkpoint
        ),
      },
      include: labels,
      orderBy,
    });
    const visible = new Set(rows.map((row) => row.id));
    return {
      ...page,
      labels: catalog,
      conversations: await listSummaries(tx, rows),
      removedIds: changed
        .map((item) => item.id)
        .filter((id) => !visible.has(id)),
      sync: await this.sync(tx, capability, window.through),
    };
  }

  commentConversations(tx: Tx, scope: DirectMessageCapability, ids: string[]) {
    const {
      organizationId,
      integrationId,
      archiveGeneration,
      internalId,
      providerIdentifier,
    } = scope;
    return tx.directMessage.findMany({
      where: {
        organizationId,
        integrationId,
        platformMessageId: { in: ids },
        direction: 'outbound',
        conversation: {
          archiveGeneration,
          platform: providerIdentifier,
          accountId: internalId,
        },
      },
      select: {
        platformMessageId: true,
        conversationId: true,
        conversation: { select: { correspondentId: true } },
      },
    });
  }

  async messages(
    tx: Tx,
    capability: DirectMessageCapability,
    conversationId: string,
    query: HistoryQuery,
    provider: SocialProvider
  ) {
    const { organizationId, integrationId, archiveGeneration } = capability;
    const conversation = await tx.directConversation.findFirst({
      where: {
        organizationId,
        integrationId,
        archiveGeneration,
        id: conversationId,
      },
      include: labels,
    });
    if (
      !conversation ||
      (query.before !== undefined && query.after !== undefined)
    )
      throw new NotFoundException();
    const cursor = archiveCursor(capability, ['history', conversationId]);
    const position = cursor.decode(query.before ?? query.after);
    const forward = query.after !== undefined;
    const order = forward ? 'asc' : 'desc';
    const comparison = forward ? 'gt' : 'lt';
    const rows = await tx.directMessage.findMany({
      include: attachmentDetails,
      where: {
        organizationId,
        integrationId,
        conversationId,
        ...(position && {
          OR: [
            { occurredAt: { [comparison]: position.at } },
            { occurredAt: position.at, id: { [comparison]: position.id } },
          ],
        }),
      },
      orderBy: [{ occurredAt: order }, { id: order }],
      take: 21,
    });
    const more = rows.length > 20;
    if (more) rows.pop();
    if (!forward) rows.reverse();
    const boundary = (item: DirectMessage) =>
      item ? cursor.encode(item.occurredAt, item.id) : null;
    return {
      version: String(capability.syncSeq),
      checkpoint: checkpoint(capability, { conversationId }).encode(
        String(capability.syncSeq)
      ),
      conversation: summary(conversation),
      ...(await replyPolicy(tx, conversation, capability, provider)),
      messages: await details(tx, rows),
      before: boundary(rows[0]),
      after: boundary(rows[rows.length - 1]),
      hasOlder: forward ? !!rows.length : more,
      hasNewer: forward ? more : !!position,
    };
  }
}

export type Channel = Prisma.IntegrationGetPayload<{
  omit: { token: true; refreshToken: true };
  include: { directMessageCapability: true };
}>;
