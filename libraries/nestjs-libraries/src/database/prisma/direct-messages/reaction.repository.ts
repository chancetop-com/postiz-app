import { previouslyErased } from './deletion.tombstones';
import type {
  DirectMessage,
  DirectConversation,
  DirectPendingReaction,
  Prisma,
} from '@prisma/client';
import type { DirectReactionEvent } from '../../../integrations/social/social.integrations.interface';
import type {
  ArchiveScope,
  DirectMessageRepository,
} from './direct-message.repository';

export const activeReactions = {
  where: { operation: 'add' },
  select: { actor: true, emoji: true, aiEmojiUrl: true },
  orderBy: { occurredAt: 'asc' },
} as const;

export async function archiveReaction(
  tx: Prisma.TransactionClient,
  repository: DirectMessageRepository,
  scope: ArchiveScope,
  event: DirectReactionEvent
) {
  const { organizationId, integrationId, archiveGeneration } = scope;
  const {
    targetId,
    correspondentId,
    platformConversationId,
    actor,
    reference,
    occurredAt,
    operation,
    emoji,
  } = event;
  const target = await tx.directMessage.findFirst({
    where: {
      organizationId,
      integrationId,
      platformMessageId: targetId,
      conversation: {
        archiveGeneration,
        correspondentId,
        accountId: event.accountId,
        platform: scope.providerIdentifier,
        ...(platformConversationId && {
          OR: [{ platformConversationId }, { platformConversationId: null }],
        }),
      },
    },
    select: { id: true, conversationId: true, withdrawn: true },
  });
  if (target?.withdrawn) return;
  if (!target) {
    if (
      await previouslyErased(tx, scope, {
        correspondentId,
        occurredAt,
        platformMessageId: targetId,
      })
    )
      return;
    const key = {
      organizationId,
      integrationId,
      archiveGeneration,
      correspondentId,
      targetId,
      threadId: platformConversationId ?? '',
      actor,
      reference,
      operation,
    };
    const pending = await tx.directPendingReaction.findFirst({
      where: key,
      select: { occurredAt: true },
    });
    const data = {
      occurredAt,
      emoji,
      aiEmojiUrl: operation === 'remove' ? null : event.aiEmojiUrl,
    };
    if (!pending)
      await tx.directPendingReaction.create({ data: { ...key, ...data } });
    else if (pending.occurredAt < occurredAt)
      await tx.directPendingReaction.updateMany({ where: key, data });
    return;
  }
  const { id: messageId, conversationId } = target;
  if (!(await applyReaction(tx, scope.providerIdentifier, messageId, event)))
    return;
  const syncSeq = await repository.nextVersion(tx, scope);
  await tx.directMessage.update({
    where: { id: messageId },
    data: { syncSeq },
  });
  return {
    integrationId,
    conversationId,
    messageId,
    version: String(syncSeq),
    attachments: [],
  };
}

// Attach the evidence in the target's transaction and sync version. A
// different sender, conversation or generation must never inherit these reactions.
export async function pendingReactions(
  tx: Prisma.TransactionClient,
  conversation: DirectConversation,
  targetId: string,
  messageId: string
) {
  const {
    organizationId,
    integrationId,
    archiveGeneration,
    correspondentId,
    platformConversationId,
  } = conversation;
  const where = {
    organizationId,
    integrationId,
    archiveGeneration,
    correspondentId,
    targetId,
    threadId: { in: ['', platformConversationId ?? ''] },
  };
  const pending = await tx.directPendingReaction.findMany({
    where,
    orderBy: [{ occurredAt: 'asc' }, { operation: 'asc' }],
  });
  if (!pending.length) return;
  for (const event of pending)
    await applyReaction(tx, conversation.platform, messageId, event);
  await tx.directPendingReaction.deleteMany({ where });
}

async function applyReaction(
  tx: Prisma.TransactionClient,
  provider: string,
  messageId: string,
  event: DirectReactionEvent | DirectPendingReaction
) {
  const { actor, reference, occurredAt, operation, emoji } = event;
  const key = { messageId, actor, reference };
  // All writers already hold the integration lock. Keep tombstones even
  // when a removal arrives first, with removal winning an exact time tie.
  // A new Meta emoji replaces this side's last choice. Some unreact
  // callbacks omit the old emoji entirely. TikTok keeps independent keys.
  const replace =
    provider !== 'tiktok-business' &&
    (operation === 'add' || reference === '*');
  const previous = await tx.directMessageReaction.findFirst({
    where: replace ? { messageId, actor } : key,
    orderBy: [{ occurredAt: 'desc' }, { operation: 'asc' }],
  });
  if (
    previous &&
    (previous.occurredAt > occurredAt ||
      (+previous.occurredAt === +occurredAt &&
        (previous.operation === 'remove' || operation === 'add')))
  )
    return;
  if (replace) {
    await tx.directMessageReaction.updateMany({
      where: {
        messageId,
        actor,
        reference: { not: reference },
        operation: 'add',
      },
      data: { operation: 'remove', occurredAt },
    });
  }
  const data = {
    operation,
    occurredAt,
    emoji,
    aiEmojiUrl: operation === 'remove' ? null : event.aiEmojiUrl,
  };
  await tx.directMessageReaction.upsert({
    where: { messageId_actor_reference: key },
    create: { ...key, ...data },
    update: data,
  });
  return true;
}

export function supportsReaction(message: DirectMessage) {
  return (
    message.direction === 'inbound' &&
    !!message.platformMessageId &&
    message.type !== 'postback' &&
    message.type !== 'unsupported'
  );
}
