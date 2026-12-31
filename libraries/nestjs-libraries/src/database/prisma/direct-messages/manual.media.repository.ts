import { directMetaMedia } from '../../../integrations/social/meta.media';
import type { DirectMessageAttachmentEvent } from '../../../integrations/social/direct-message-content';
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

export const attachmentFileSelect = {
  id: true,
  fileName: true,
  ordinal: true,
  kind: true,
  state: true,
  receivedAt: true,
  mimeType: true,
  byteSize: true,
  width: true,
  height: true,
  animated: true,
  previewUrl: true,
} as const;

// Read the original upload and any in-flight echo from their parent
// messages under the channel lock. Keep storage keys out of history queries.
export const echoFileSelect = {
  ...attachmentFileSelect,
  storageKey: true,
  transferUntil: true,
} as const;

type EchoFile = Prisma.DirectMessageAttachmentGetPayload<{
  select: typeof echoFileSelect;
}>;

// Call only after matching a confirmed manual send to its provider message.
// Keep the attachment ID (and original retention clock) for receipt replays.
export async function adoptEchoMedia(
  tx: Tx,
  conversationId: string,
  files: (EchoFile | Pick<EchoFile, 'ordinal'>)[],
  provider: string,
  attachments?: Array<
    Pick<DirectMessageAttachmentEvent, 'kind' | 'ordinal'> &
      Partial<
        Pick<EchoFile, 'width' | 'height' | 'previewUrl' | 'animated'>
      > & { sourceUrl?: string | null }
  >
) {
  const attachment = attachments?.[0];
  const file = files[0];
  if (
    files.length !== 1 ||
    !('storageKey' in file) ||
    file.state !== 'stored' ||
    file.ordinal !== 0 ||
    !file.storageKey?.endsWith('/' + file.id) ||
    attachments?.length !== 1 ||
    !attachment ||
    attachment.ordinal !== 0 ||
    attachment.kind === 'file' ||
    attachment.kind !== file.kind ||
    !directMetaMedia(provider, attachment.sourceUrl)
  )
    return false;
  const cutoff = mediaRetentionCutoff();
  if (cutoff && file.receivedAt <= cutoff) return false;

  await retireEchoFiles(tx, conversationId, [file]);
  await tx.directMessageAttachment.update({
    where: { id: file.id, state: 'stored', storageKey: file.storageKey },
    data: {
      state: 'remote',
      sourceUrl: attachment.sourceUrl,
      previewUrl: attachment.previewUrl,
      width: attachment.width ?? file.width,
      height: attachment.height ?? file.height,
      animated: attachment.animated ?? file.animated,
      storageKey: null,
      acquiredAt: null,
      byteSize: null,
      mimeType: null,
      retryAt: null,
    },
  });
  return true;
}

// An early echo can already have started a transfer when Send confirms.
// Keep its private key recoverable until the writer's lease ends, even
// though the duplicate message disappears in this same transaction.
export async function retireEchoFiles(
  tx: Tx,
  conversationId: string,
  files: EchoFile[]
) {
  const duplicates = files.filter((file) => file.storageKey);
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
