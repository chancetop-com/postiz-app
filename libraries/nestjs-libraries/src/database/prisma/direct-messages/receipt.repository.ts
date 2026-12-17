import type { Prisma, DirectConversation } from '@prisma/client';
import type { ArchiveScope } from './direct-message.repository';
import type { DirectMessageEvent } from '../../../integrations/social/social.integrations.interface';

type Tx = Prisma.TransactionClient;

// Called inside the channel writer lock. Keep unmatched evidence private
// until the platform ID arrives via a response, echo or history recovery.
export async function archiveReceipt(
  tx: Tx,
  { organizationId, integrationId, archiveGeneration }: ArchiveScope,
  event: DirectMessageEvent,
  nextVersion: () => Promise<bigint>
) {
  const {
    correspondentId,
    occurredAt,
    platformMessageId,
    platformConversationId,
  } = event;
  const { read, through } = event.receipt!;
  if (!platformMessageId && !through) return;
  const scope = {
    organizationId,
    integrationId,
    archiveGeneration,
    correspondentId,
  };
  const key = {
    ...scope,
    threadId: platformConversationId ?? '',
    platformMessageId: platformMessageId ?? '',
    read,
  };
  const field = read ? 'readAt' : 'deliveredAt';
  const where: Prisma.DirectMessageWhereInput = {
    organizationId,
    integrationId,
    direction: 'outbound',
    conversation: { ...scope, platformConversationId },
    ...(platformMessageId
      ? { platformMessageId }
      : {
          platformMessageId: { not: null },
          // Retry keeps the old bubble position. Only a watermark that
          // covers the successful dispatch can mark this attempt read.
          OR: [
            { attemptedAt: { lte: through } },
            { attemptedAt: null, occurredAt: { lte: through } },
          ],
        }),
  };
  const target = await tx.directMessage.findFirst({
    where: { ...where, ...(!platformMessageId && { [field]: null }) },
    select: { id: true, conversationId: true, readAt: true, deliveredAt: true },
  });
  if (!target || through) {
    const existing = await tx.directMessageReceipt.findFirst({ where: key });
    if (!existing)
      await tx.directMessageReceipt.create({
        data: { ...key, occurredAt, through },
      });
    else if (through && through > existing.through)
      await tx.directMessageReceipt.updateMany({
        where: key,
        data: { through, occurredAt },
      });
  }
  if (!target || target[field]) return;
  const syncSeq = await nextVersion();
  await tx.directMessage.updateMany({
    where: { ...where, [field]: null },
    data: { syncSeq, [field]: occurredAt },
  });
  await tx.directConversation.updateMany({
    where: { ...scope, messages: { some: { syncSeq } } },
    data: { syncSeq },
  });
  return {
    attachments: [],
    integrationId,
    conversationId: target.conversationId,
    messageId: target.id,
    version: String(syncSeq),
  };
}

export async function pendingReceipts(
  tx: Tx,
  {
    integrationId,
    organizationId,
    archiveGeneration,
    correspondentId,
    platformConversationId,
  }: DirectConversation,
  platformMessageId: string,
  sentAt: Date,
  echo?: { deliveredAt: Date | null; readAt: Date | null } | null
) {
  const scope = {
    integrationId,
    organizationId,
    archiveGeneration,
    correspondentId,
    threadId: { in: ['', platformConversationId ?? ''] },
  };
  const receipts = await tx.directMessageReceipt.findMany({
    where: {
      ...scope,
      OR: [
        { platformMessageId },
        { platformMessageId: '', through: { gte: sentAt } },
      ],
    },
    orderBy: { occurredAt: 'asc' },
  });
  if (receipts.some((row) => row.platformMessageId))
    await tx.directMessageReceipt.deleteMany({
      where: { ...scope, platformMessageId },
    });
  return {
    // An echo without a thread may have consumed only part of the
    // evidence. Preserve each observed timestamp independently.
    readAt: echo?.readAt ?? receipts.find((row) => row.read)?.occurredAt,
    deliveredAt:
      echo?.deliveredAt ?? receipts.find((row) => !row.read)?.occurredAt,
  };
}
