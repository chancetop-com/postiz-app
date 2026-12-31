import type { Prisma } from '@prisma/client';
import type { ArchiveScope } from './direct-message.repository';
import type { DirectMessageEvent } from '../../../integrations/social/social.integrations.interface';

type Tx = Prisma.TransactionClient;

function scopeOf(
  { organizationId, integrationId, archiveGeneration }: ArchiveScope,
  correspondentId: string
) {
  return { organizationId, integrationId, archiveGeneration, correspondentId };
}

// Display-only attribution never changes ad eligibility, activity or unread counts.
export async function archiveEntry(
  tx: Tx,
  scope: ArchiveScope,
  event: DirectMessageEvent,
  next: () => Promise<bigint>
) {
  const { correspondentId, platformConversationId, entrySource, occurredAt } =
    event;
  if (!entrySource || !correspondentId) return;
  const binding = scopeOf(scope, correspondentId);
  const conversations = await tx.directConversation.findMany({
    where: { ...binding, platformConversationId },
    take: 2,
    select: { id: true, entryAt: true, lastMessageId: true },
  });
  if (conversations.length > 1) return;
  const [conversation] = conversations;
  if (!conversation) {
    const key = { ...binding, threadId: platformConversationId ?? '' };
    const pending = await tx.directPendingEntry.findFirst({ where: key });
    const data = { source: entrySource, occurredAt };
    if (!pending)
      await tx.directPendingEntry.create({ data: { ...key, ...data } });
    else if (occurredAt > pending.occurredAt)
      await tx.directPendingEntry.updateMany({ where: key, data });
    return;
  }
  if (conversation.entryAt && conversation.entryAt >= occurredAt) return;
  const syncSeq = await next();
  await tx.directConversation.update({
    where: { id: conversation.id },
    data: { syncSeq, entryAt: occurredAt, entrySource },
  });
  return {
    attachments: [],
    integrationId: scope.integrationId,
    conversationId: conversation.id,
    messageId: conversation.lastMessageId,
    version: String(syncSeq),
  };
}

export async function takeEntry(
  tx: Tx,
  scope: ArchiveScope,
  event: DirectMessageEvent
) {
  const where = {
    ...scopeOf(scope, event.correspondentId),
    threadId: event.platformConversationId ?? '',
  };
  const entry = await tx.directPendingEntry.findFirst({ where });
  if (!entry) return {};
  await tx.directPendingEntry.deleteMany({ where });
  return { entryAt: entry.occurredAt, entrySource: entry.source };
}
