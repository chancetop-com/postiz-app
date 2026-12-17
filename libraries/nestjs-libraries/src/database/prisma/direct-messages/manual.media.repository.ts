import { mediaRetentionCutoff } from './media.retention';
import type { DirectMessageCapability } from '@prisma/client';
import type {
  DirectConversation,
  DirectMessageDraft,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { privateMediaKey } from '../../../upload/direct-message.storage';

type Tx = Prisma.TransactionClient;
export function claimDraft(
  tx: Tx,
  id: string,
  dispatchUntil: Date,
  messageId?: string
) {
  if (messageId)
    return tx.directMessageAttachment.update({
      where: { id, messageId, state: 'stored' },
      data: { dispatchUntil },
    });
  return tx.directMessageDraft.update({
    where: { id, transferUntil: null, expiresAt: { gt: new Date() } },
    data: { dispatchUntil },
  });
}
export function releaseDraft(
  tx: Tx,
  id: string,
  dispatchUntil: Date,
  messageId?: string
) {
  if (messageId)
    return tx.directMessageAttachment.updateMany({
      where: { id, messageId, dispatchUntil },
      data: { dispatchUntil: null },
    });
  return tx.directMessageDraft.updateMany({
    where: { id, dispatchUntil },
    data: { dispatchUntil: null },
  });
}

export function reserveDraft(
  tx: Tx,
  conversation: DirectConversation,
  file: Pick<DirectMessageDraft, 'kind' | 'mimeType' | 'byteSize'>
) {
  const id = randomUUID();
  const { organizationId, id: conversationId } = conversation;
  const transferUntil = new Date(Date.now() + 180000);
  return tx.directMessageDraft.create({
    data: {
      id,
      conversationId,
      ...file,
      storageKey: privateMediaKey(organizationId, conversationId, id),
      receivedAt: new Date(),
      transferUntil,
      expiresAt: transferUntil,
    },
  });
}

export function completeDraft(
  tx: Tx,
  conversation: DirectConversation,
  draft: DirectMessageDraft
) {
  return tx.directMessageDraft.update({
    where: {
      id: draft.id,
      conversationId: conversation.id,
      transferUntil: { gt: new Date() },
    },
    data: {
      transferUntil: null,
      expiresAt: new Date(+draft.receivedAt + 86400000),
    },
  });
}

export async function currentDraft(
  tx: Tx,
  conversation: DirectConversation,
  id: string,
  messageId?: string
) {
  if (messageId) {
    const cutoff = mediaRetentionCutoff();
    const file = await tx.directMessageAttachment.findFirst({
      where: {
        id,
        messageId,
        ordinal: 0,
        state: 'stored',
        message: {
          conversationId: conversation.id,
          origin: 'manual',
          sendState: 'failed',
        },
        ...(cutoff && { receivedAt: { gt: cutoff } }),
      },
    });
    if (!file?.mimeType || !file.storageKey || !file.byteSize) return;
    return file;
  }
  return tx.directMessageDraft.findFirst({
    where: {
      id,
      conversationId: conversation.id,
      transferUntil: null,
      expiresAt: { gt: new Date() },
    },
  });
}

export async function consumeDraft(
  tx: Tx,
  messageId: string,
  draft: Pick<
    DirectMessageDraft,
    'id' | 'receivedAt' | 'mimeType' | 'byteSize' | 'kind' | 'storageKey'
  >
) {
  const { id, receivedAt, mimeType, byteSize, kind, storageKey } = draft;
  await tx.directMessageDraft.delete({
    where: { id, transferUntil: null, expiresAt: { gt: new Date() } },
  });
  await tx.directMessageAttachment.create({
    data: {
      id,
      receivedAt,
      mimeType,
      byteSize,
      kind,
      storageKey,
      messageId,
      ordinal: 0,
      state: 'stored',
      retryAt: null,
      acquiredAt: receivedAt,
    },
  });
}

export function deferMedia(tx: Tx, cap: DirectMessageCapability, until: Date) {
  return tx.directMessageCapability.updateMany({
    where: {
      integrationId: cap.integrationId,
      archiveGeneration: cap.archiveGeneration,
      OR: [{ mediaBackoffUntil: null }, { mediaBackoffUntil: { lt: until } }],
    },
    data: { mediaBackoffUntil: until },
  });
}

// An early echo can already have started a transfer when Send confirms.
// Keep its private key recoverable until the writer's lease ends, even
// though the duplicate message disappears in this same transaction.
export async function retireEchoFiles(
  tx: Tx,
  conversationId: string,
  messageId: string
) {
  const duplicates = await tx.directMessageAttachment.findMany({
    where: { messageId, storageKey: { not: null } },
  });
  if (!duplicates.length) return;
  const now = new Date();
  await tx.directMessageDraft.createMany({
    data: duplicates.map((file) => ({
      conversationId,
      kind: file.kind,
      receivedAt: file.receivedAt,
      mimeType: file.mimeType ?? 'application/octet-stream',
      byteSize: file.byteSize ?? 0,
      storageKey: file.storageKey!,
      transferUntil: file.transferUntil ?? now,
      expiresAt: file.transferUntil ?? now,
    })),
  });
}

// Last request wins, even when a previous remote lookup finishes later.
export async function startImageCheck(tx: Tx, id: string) {
  const imageCheckId = randomUUID();
  await tx.directConversation.update({ where: { id }, data: { imageCheckId } });
  return imageCheckId;
}

export function saveImageCheck(
  tx: Tx,
  id: string,
  imageCheckId: string,
  imageScope: string,
  imageAllowed: boolean | null,
  syncSeq: bigint
) {
  return tx.directConversation.update({
    where: { id, imageCheckId },
    data: { imageAllowed, imageObservedAt: new Date(), imageScope, syncSeq },
    select: { imageAllowed: true, imageObservedAt: true },
  });
}
