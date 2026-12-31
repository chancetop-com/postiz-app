import { hasStory } from './message.context';
import { pendingReactions } from './reaction.repository';
import {
  takePendingChange,
  changedFields,
  hideMessageMedia,
} from './message.change.repository';
import { pendingReceipts } from './receipt.repository';
import {
  adoptEchoMedia,
  echoFileSelect,
  retireEchoFiles,
} from './manual.media.repository';
import { NotFoundException } from '@nestjs/common';
import type {
  DirectMessageCapability,
  DirectReplyPhase,
  Prisma,
} from '@prisma/client';
import {
  attachmentDetails,
  type DirectMessageRepository,
  type ArchiveScope,
  hasQuoteTarget,
} from './direct-message.repository';
import type {
  DirectMessageEvent,
  ManualOutcome,
} from '../../../integrations/social/social.integrations.interface';

type Tx = Prisma.TransactionClient;

export async function currentConversation(
  tx: Tx,
  cap: DirectMessageCapability,
  id: string
) {
  const {
    organizationId,
    integrationId,
    archiveGeneration,
    internalId: accountId,
    providerIdentifier: platform,
  } = cap;
  const conversation = await tx.directConversation.findFirst({
    where: {
      id,
      organizationId,
      integrationId,
      archiveGeneration,
      accountId,
      platform,
    },
  });
  if (!conversation) throw new NotFoundException();
  return conversation;
}

// The browser only supplies an archive row ID. Resolve it in the current
// conversation under the channel lock. Retries reuse the stored platform ID.
export async function findQuoteTarget(
  tx: Tx,
  conversation: { id: string; integrationId: string; organizationId: string },
  reference: { id: string } | { platformMessageId: string }
) {
  const row = await tx.directMessage.findFirst({
    where: {
      ...reference,
      conversationId: conversation.id,
      integrationId: conversation.integrationId,
      organizationId: conversation.organizationId,
    },
    select: {
      platformMessageId: true,
      sendState: true,
      type: true,
      withdrawn: true,
    },
  });
  return row && hasQuoteTarget(row) ? row : undefined;
}

export async function sendCredential(
  tx: Tx,
  { organizationId, integrationId: id }: DirectMessageCapability
) {
  return tx.integration.findFirstOrThrow({
    where: { id, organizationId },
    select: { token: true },
  });
}

export async function finishReply(
  tx: Tx,
  repository: DirectMessageRepository,
  cap: ArchiveScope,
  messageId: string,
  outcome: ManualOutcome,
  actionAt: Date | null,
  confirmation?: DirectMessageEvent
) {
  const { organizationId, integrationId, archiveGeneration } = cap;
  const item = await tx.directMessage.findFirst({
    where: {
      id: messageId,
      organizationId,
      integrationId,
      conversation: { archiveGeneration },
      origin: 'manual',
    },
    include: {
      conversation: true,
      ...attachmentDetails,
      attachments: { ...attachmentDetails.attachments, select: echoFileSelect },
    },
  });
  if (!item) throw new NotFoundException();
  // A signed echo can commit while the HTTP call is still in flight.
  if (
    item.sendState === 'accepted' ||
    (item.reviewedAt && outcome.state !== 'accepted')
  )
    return {
      message: item,
      conversation: item.conversation,
      change: {
        integrationId,
        conversationId: item.conversationId,
        messageId,
        version: String(item.syncSeq),
      },
    };
  const syncSeq = await repository.nextVersion(tx, cap);
  // Response and echo can race across API instances. Retain the original
  // manual identity even when another writer archived the echo first.
  const echo =
    outcome.state === 'accepted'
      ? await tx.directMessage.findUnique({
          where: {
            integrationId_platformMessageId: {
              integrationId,
              platformMessageId: outcome.platformMessageId,
            },
          },
          include: {
            conversation: true,
            attachments: {
              select: { ...echoFileSelect, sourceUrl: true },
            },
          },
        })
      : null;
  let target = item.conversation;
  if (echo) {
    if (
      echo.origin ||
      echo.direction !== 'outbound' ||
      echo.organizationId !== organizationId ||
      echo.conversation.archiveGeneration !== archiveGeneration ||
      echo.conversation.correspondentId !== target.correspondentId ||
      (echo.conversationId !== target.id &&
        !!echo.conversation.placeholderKey === !!target.placeholderKey)
    ) {
      outcome = { state: 'sending', reason: 'confirmation_pending' };
    } else {
      if (echo.conversationId !== target.id) {
        target = target.placeholderKey
          ? await repository.merge(tx, echo.conversation, target, syncSeq)
          : await repository.merge(tx, target, echo.conversation, syncSeq);
      }
      // Only the echo has a provider ID here. Transfer its active reactions
      // and removal tombstones before cascading the duplicate away.
      await tx.directMessageReaction.updateMany({
        where: { messageId: echo.id },
        data: { messageId },
      });
      await retireEchoFiles(tx, target.id, echo.attachments);
      await tx.directMessage.delete({ where: { id: echo.id } });
      // Clients which could already have displayed the external row
      // must discard the old timeline on their next changes request.
      await tx.directMessageCapability.update({
        where: { integrationId },
        data: { minimumChangeCursor: syncSeq },
      });
    }
  }
  if (outcome.state === 'accepted') {
    // A signed Page echo can confirm the send directly, before an echo
    // has been archived. Use one source even if both arrive together.
    const media =
      echo?.attachments[0]?.state === 'remote'
        ? echo.attachments
        : confirmation?.attachments;
    if (media?.length && !hasStory(echo) && !hasStory(confirmation))
      await adoptEchoMedia(
        tx,
        target.id,
        item.attachments,
        cap.providerIdentifier,
        media
      );
    await pendingReactions(tx, target, outcome.platformMessageId, messageId);
  }
  const changeState =
    outcome.state === 'accepted'
      ? echo ??
        (cap.providerIdentifier !== 'tiktok-business'
          ? await takePendingChange(
              tx,
              target,
              target.correspondentId,
              outcome.platformMessageId,
              'outbound'
            )
          : null)
      : null;
  if (changeState?.withdrawn) {
    await hideMessageMedia(tx, messageId);
    await tx.directMessageReaction.deleteMany({ where: { messageId } });
  }
  const message = await tx.directMessage.update({
    where: { id: messageId },
    include: attachmentDetails,
    data: {
      syncSeq,
      sendState: outcome.state,
      ...(outcome.state === 'accepted'
        ? {
            platformMessageId: outcome.platformMessageId,
            ...changedFields(changeState),
            acceptedAt:
              echo?.occurredAt ?? confirmation?.occurredAt ?? new Date(),
            failureReason: null,
            ...(await pendingReceipts(
              tx,
              target,
              outcome.platformMessageId,
              echo?.occurredAt ?? item.attemptedAt ?? item.occurredAt,
              echo
            )),
            ...(echo && { occurredAt: echo.occurredAt }),
          }
        : { failureReason: outcome.reason }),
    },
  });
  if (outcome.state === 'accepted')
    await tx.directMessage.updateMany({
      where: {
        organizationId,
        integrationId,
        conversationId: target.id,
        replyToId: outcome.platformMessageId,
      },
      data: { syncSeq },
    });
  const latest =
    (echo || changeState?.editNumber || changeState?.withdrawn) &&
    outcome.state === 'accepted'
      ? await tx.directMessage.findFirst({
          where: { conversationId: target.id },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          select: { id: true, occurredAt: true, text: true },
        })
      : null;
  const conversation = await tx.directConversation.update({
    where: { id: target.id },
    data: {
      syncSeq,
      ...(target.platform === 'tiktok-business' &&
        outcome.state === 'accepted' && { tiktokSingle: true }),
      ...(target.platform === 'tiktok-business' &&
        outcome.state === 'accepted' &&
        item.sendState === 'sending' &&
        item.replyPhase &&
        item.replyCycleAnchor &&
        +item.replyCycleAnchor === +target.cycleAnchor &&
        (item.replyPhase === 'active'
          ? { activeSends: { increment: 1 } }
          : { inactiveSends: { increment: 1 } })),
      ...(outcome.state === 'failed' &&
        outcome.reason === 'window_rejected' &&
        actionAt &&
        (!target.windowRejectedThrough ||
          actionAt > target.windowRejectedThrough) && {
          windowRejectedThrough: actionAt,
        }),
      ...(latest && {
        lastMessageId: latest.id,
        lastActivityAt: latest.occurredAt,
        preview: latest.text
          ? Array.from(latest.text).slice(0, 180).join('')
          : null,
      }),
    },
  });
  return {
    message,
    conversation,
    change: {
      integrationId,
      conversationId: conversation.id,
      messageId,
      version: String(syncSeq),
    },
  };
}

// Integration locks serialize ordinary writers. The same intent key may
// also arrive on another channel in this workspace at the very same time.
export async function lockIntent(
  tx: Tx,
  organizationId: string,
  clientIdempotencyKey: string
) {
  const identity = JSON.stringify([organizationId, clientIdempotencyKey]);
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${identity}, 14))`;
  return tx.directMessage.findUnique({
    include: attachmentDetails,
    where: {
      organizationId_clientIdempotencyKey: {
        organizationId,
        clientIdempotencyKey,
      },
    },
  });
}

export async function recheckCapability(
  tx: Tx,
  { integrationId, archiveGeneration }: DirectMessageCapability
) {
  const current = await tx.directMessageCapability.findFirst({
    where: { integrationId, archiveGeneration },
  });
  if (!current) throw new NotFoundException();
  return current;
}

// Bind the slot at the last eligibility check. An inbound message or the
// active deadline can change the current balance while Send is in flight.
interface ReplySlot {
  replyCycleAnchor: Date;
  replyPhase: DirectReplyPhase;
}

export async function sending(
  tx: Tx,
  id: string,
  tag?: 'HUMAN_AGENT',
  slot?: ReplySlot,
  dispatchKey?: string
) {
  await tx.directMessage.update({
    where: { id },
    data: {
      sendState: 'sending',
      dispatchKey,
      tag: tag ?? null,
      failureReason: null,
      attempt: { increment: 1 },
      attemptedAt: new Date(),
      ...slot,
    },
  });
}

export const confirmationWaitMs = 7500;

// If the dispatching process stops before it records the timeout, peers
// still show an uncertain outcome. Age never releases the reservation.
export function confirmationPending(row: {
  failureReason: string | null;
  attemptedAt: Date | null;
}) {
  return (
    row.failureReason === 'confirmation_pending' ||
    !row.attemptedAt ||
    Date.now() - +row.attemptedAt >= confirmationWaitMs
  );
}

export function reservationReason(attempt?: PendingDispatch) {
  if (!attempt) return;
  return confirmationPending(attempt) ? 'confirmation_pending' : 'sending';
}

export type PendingDispatch = Awaited<
  ReturnType<typeof pendingDispatches>
>[number];

export async function pendingDispatches(tx: Tx, conversationId: string) {
  // Only committed 'sending' rows are durable reservations. Our own
  // pending row is invisible to other transactions until dispatch.
  return tx.directMessage.findMany({
    where: { conversationId, origin: 'manual', sendState: 'sending' },
    // Offer the current reservation first when several replies have evidence.
    orderBy: [{ attemptedAt: 'desc' }, { id: 'asc' }],
    select: {
      id: true,
      attempt: true,
      attemptedAt: true,
      occurredAt: true,
      replyPhase: true,
      replyCycleAnchor: true,
      failureReason: true,
      replyToId: true,
      text: true,
      type: true,
    },
  });
}

// A late rejection for an old token must not disable a reauthorized
// account. Keep history and publishing independent of send permission.
export async function declineSendGrant(
  tx: Tx,
  cap: DirectMessageCapability,
  probeId: string
) {
  await tx.directMessageCapability.updateMany({
    where: {
      integrationId: cap.integrationId,
      archiveGeneration: cap.archiveGeneration,
      probeId,
    },
    data: { sendDeniedProbeId: probeId },
  });
  return recheckCapability(tx, cap);
}
