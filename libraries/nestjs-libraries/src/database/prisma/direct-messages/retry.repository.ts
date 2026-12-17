import type { DirectConversation, DirectMessage, Prisma } from '@prisma/client';
import { NotFoundException } from '@nestjs/common';
import { attachmentDetails } from './direct-message.repository';
import type {
  ArchiveScope,
  DirectMessageRepository,
} from './direct-message.repository';
import { reject, type ReplyPolicy } from './manual.intent';

type Tx = Prisma.TransactionClient;
export type Retry = { id: string; attempt: number };

export async function originalReply(
  tx: Tx,
  conversation: DirectConversation,
  id: string
) {
  const item = await tx.directMessage.findFirst({
    include: attachmentDetails,
    where: {
      id,
      conversationId: conversation.id,
      organizationId: conversation.organizationId,
      integrationId: conversation.integrationId,
      origin: 'manual',
      direction: 'outbound',
      clientIdempotencyKey: { not: null },
    },
  });
  if (!item) throw new NotFoundException();
  return item;
}

// Check the failure *the merchant saw*. If two copies arrive and the
// first retry also fails, the second copy must not dispatch yet again.
export function verifyRetry(
  item: DirectMessage | null,
  retry: Retry,
  policy: ReplyPolicy
) {
  if (
    !item ||
    item.id !== retry.id ||
    item.origin !== 'manual' ||
    item.direction !== 'outbound'
  )
    throw new NotFoundException();
  if (
    item.attempt !== retry.attempt ||
    item.sendState !== 'failed' ||
    item.platformMessageId ||
    item.acceptedAt ||
    !item.failureReason ||
    item.failureReason === 'confirmation_pending'
  )
    reject('retry_unavailable', policy);
}

// The same channel lock guards this transition and the final send check.
// Keep the original timeline position and idempotency key.
export async function pendingRetry(
  tx: Tx,
  repository: DirectMessageRepository,
  cap: ArchiveScope,
  conversationId: string,
  messageId: string
) {
  const syncSeq = await repository.nextVersion(tx, cap);
  await tx.directMessage.update({
    where: { id: messageId, conversationId, sendState: 'failed' },
    data: { sendState: 'pending', syncSeq },
  });
  await tx.directConversation.update({
    where: { id: conversationId },
    data: { syncSeq },
  });
  return {
    messageId,
    conversationId,
    integrationId: cap.integrationId,
    version: String(syncSeq),
  };
}
