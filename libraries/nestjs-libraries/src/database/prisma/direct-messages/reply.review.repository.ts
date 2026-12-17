import type {
  DirectConversation,
  DirectMessageCapability,
  Prisma,
} from '@prisma/client';
import type { DirectMessageRepository } from './direct-message.repository';
import { attachmentDetails } from './direct-message.repository';
import { finishReply, type PendingDispatch } from './manual.reply.repository';

type Tx = Prisma.TransactionClient;
const dispatchTime = (attempt: PendingDispatch) =>
  attempt.attemptedAt ?? attempt.occurredAt;

// Without a dispatch correlation key, wait beyond the 10s transport deadline
// for explicit review. Never retry on a timer.
export async function getReplyReviewOptions(
  tx: Tx,
  conversation: DirectConversation,
  attempts: PendingDispatch[],
  current: PendingDispatch | undefined,
  serverTime: Date
) {
  // Several TikTok cycles may have unresolved sends. Only offer a unique
  // text echo with the same quote target that could belong to exactly one of those attempts.
  const texts = attempts.filter((item) => item.type === 'text' && item.text);
  const candidates = texts.length
    ? await tx.directMessage.groupBy({
        by: ['text', 'replyToId'],
        where: {
          integrationId: conversation.integrationId,
          organizationId: conversation.organizationId,
          conversationId: conversation.id,
          direction: 'outbound',
          origin: null,
          sendState: 'accepted',
          platformMessageId: { not: null },
          type: 'text',
          attachments: { none: {} },
          occurredAt: { lte: serverTime },
          OR: texts.map((item) => ({
            text: item.text,
            replyToId: item.replyToId,
            occurredAt: { gte: dispatchTime(item) },
          })),
        },
        having: { id: { _count: { equals: 1 } } },
        _min: { id: true, occurredAt: true },
      })
    : [];
  const echoes: { id: string; occurredAt: Date }[] = [];
  let attempt = current;
  for (const item of texts) {
    const echo = candidates.find(
      ({ text, replyToId }) =>
        text === item.text && replyToId === item.replyToId
    )?._min;
    if (!echo?.id || !echo.occurredAt || dispatchTime(item) > echo.occurredAt)
      continue;
    const { id, occurredAt } = echo;
    if (
      texts.some(
        (other) =>
          other.id !== item.id &&
          other.text === item.text &&
          other.replyToId === item.replyToId &&
          dispatchTime(other) <= occurredAt
      )
    )
      continue;
    attempt = item;
    echoes.push({ id, occurredAt });
    break;
  }
  // Without evidence only the active reservation needs a waiting state.
  if (!attempt) return;
  const attemptedAt = dispatchTime(attempt);
  return {
    messageId: attempt.id,
    attempt: attempt.attempt,
    attemptedAt,
    availableAt: new Date(+attemptedAt + 60000),
    canCloseUnconfirmed:
      conversation.platform !== 'tiktok-business' &&
      conversation.latestAction === 'message' &&
      !!conversation.latestActionAt &&
      conversation.latestActionAt > attemptedAt &&
      conversation.latestActionAt <= serverTime,
    text: attempt.text,
    echoes,
  };
}

export async function applyReplyReview(
  tx: Tx,
  repository: DirectMessageRepository,
  cap: DirectMessageCapability,
  conversation: DirectConversation,
  messageId: string,
  actor: { userId: string; subject: { id: string } },
  echoId: string | null
) {
  const { integrationId, organizationId } = cap;
  const conversationId = conversation.id;
  const audit = {
    reviewedBy: actor.userId,
    reviewedSubjectId: actor.subject.id,
    reviewedAt: new Date(),
    reviewedEchoId: echoId,
  };
  if (echoId) {
    const echo = await tx.directMessage.findFirstOrThrow({
      where: {
        id: echoId,
        conversationId,
        integrationId,
        organizationId,
        origin: null,
        direction: 'outbound',
        sendState: 'accepted',
        platformMessageId: { not: null },
      },
      select: { platformMessageId: true },
    });
    // The merchant selected a concrete, already archived platform record.
    // Use the same atomic merge, receipts and cursor reset as a late response.
    const result = await finishReply(
      tx,
      repository,
      cap,
      messageId,
      { state: 'accepted', platformMessageId: echo.platformMessageId! },
      null
    );
    const message = await tx.directMessage.update({
      where: { id: messageId, sendState: 'accepted' },
      data: audit,
      include: attachmentDetails,
    });
    return { ...result, message };
  }
  // Preserve the intent and its key without inventing delivery or failure.
  // Neither a replay nor the failed-message retry endpoint can dispatch it.
  const syncSeq = await repository.nextVersion(tx, cap);
  const message = await tx.directMessage.update({
    where: { id: messageId, conversationId, sendState: 'sending' },
    data: {
      ...audit,
      syncSeq,
      sendState: null,
      failureReason: 'confirmation_closed',
    },
    include: attachmentDetails,
  });
  const updated = await tx.directConversation.update({
    where: { id: conversationId },
    data: { syncSeq },
  });
  return {
    message,
    conversation: updated,
    change: {
      integrationId,
      conversationId,
      messageId,
      version: String(syncSeq),
    },
  };
}
