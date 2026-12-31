import {
  Prisma,
  type DirectConversation,
  type DirectMessage,
} from '@prisma/client';
import type { DirectMessageEvent } from '../../../integrations/social/social.integrations.interface';
import type { ArchiveScope } from './direct-message.repository';
import { previewText } from './conversation.projection';

type Tx = Prisma.TransactionClient;
type Changed = Pick<
  DirectMessage,
  'withdrawn' | 'editNumber' | 'text' | 'feedback' | 'feedbackAt'
>;

function newer(current: Changed | null, event: DirectMessageEvent) {
  const change = event.change!;
  if (current?.withdrawn) return;
  switch (change.kind) {
    case 'withdraw':
      return {
        withdrawn: true,
        text: null,
        editNumber: null,
        feedback: null,
        feedbackAt: null,
      };
    case 'edit':
      if (change.number > (current?.editNumber ?? 0))
        return { editNumber: change.number, text: change.text };
      return;
    case 'feedback':
      if (!current?.feedbackAt || event.occurredAt > current.feedbackAt)
        return { feedback: change.value, feedbackAt: event.occurredAt };
  }
}

// A withdrawal is terminal. Keep only identity, timeline and delivery facts.
// Use the existing deferred object cleanup to respect in-flight file leases.
export function changedFields(state?: Partial<Changed> | null) {
  if (state?.withdrawn)
    return {
      withdrawn: true,
      text: null,
      editNumber: null,
      type: 'unsupported' as const,
      feedback: null,
      feedbackAt: null,
      replyToId: null,
      stickerId: null,
      storyId: null,
      storyUrl: null,
      display: Prisma.DbNull,
      templateSnapshot: Prisma.DbNull,
      postbackPayload: null,
      ownPostId: null,
    };
  return {
    ...(state?.editNumber && {
      editNumber: state.editNumber,
      text: state.text,
    }),
    ...(state?.feedbackAt && {
      feedback: state.feedback,
      feedbackAt: state.feedbackAt,
    }),
  };
}

export async function hideMessageMedia(
  tx: Tx,
  messageId: string,
  ordinals?: number[]
) {
  await tx.directMessageAttachment.updateMany({
    where: { messageId, ...(ordinals && { ordinal: { in: ordinals } }) },
    data: {
      state: 'storyRemoval',
      sourceUrl: null,
      previewUrl: null,
      fileName: null,
      width: null,
      height: null,
      animated: false,
      mediaId: null,
      retryAt: new Date(),
    },
  });
}

type Binding = Pick<
  DirectConversation,
  'organizationId' | 'integrationId' | 'archiveGeneration'
>;
function pendingKey(
  { organizationId, integrationId, archiveGeneration }: Binding,
  correspondentId: string,
  platformMessageId: string,
  direction: DirectMessage['direction']
) {
  return {
    organizationId,
    integrationId,
    archiveGeneration,
    correspondentId,
    platformMessageId,
    direction,
  };
}
export async function takePendingChange(
  tx: Tx,
  binding: Binding,
  correspondentId: string,
  platformMessageId: string,
  direction: DirectMessage['direction']
) {
  const key = pendingKey(
    binding,
    correspondentId,
    platformMessageId,
    direction
  );
  const pending = await tx.directPendingMessageChange.findFirst({ where: key });
  if (pending) await tx.directPendingMessageChange.deleteMany({ where: key });
  return pending;
}

// All writers share the channel lock, including echo confirmation and recovery.
export async function archiveChange(
  tx: Tx,
  scope: ArchiveScope,
  event: DirectMessageEvent,
  next: () => Promise<bigint>
) {
  const {
    organizationId,
    integrationId,
    archiveGeneration,
    providerIdentifier: platform,
    internalId: accountId,
  } = scope;
  const { correspondentId, platformMessageId, direction, change } = event;
  if (
    !change ||
    !platformMessageId ||
    accountId !== event.accountId ||
    !['facebook', 'instagram', 'instagram-standalone'].includes(platform) ||
    (change.kind === 'feedback' &&
      (platform !== 'facebook' || direction !== 'outbound')) ||
    (change.kind === 'withdraw' && platform === 'facebook')
  )
    return;
  const key = pendingKey(scope, correspondentId, platformMessageId, direction);
  const row = await tx.directMessage.findFirst({
    where: { organizationId, integrationId, platformMessageId },
    include: {
      conversation: {
        select: {
          correspondentId: true,
          archiveGeneration: true,
          accountId: true,
          platform: true,
          lastMessageId: true,
        },
      },
    },
  });
  if (!row) {
    const prior = await tx.directPendingMessageChange.findFirst({ where: key });
    const patch = newer(prior, event);
    if (!patch) return;
    if (!prior)
      await tx.directPendingMessageChange.create({
        data: { ...key, ...patch },
      });
    else
      await tx.directPendingMessageChange.updateMany({
        where: key,
        data: patch,
      });
    return;
  }
  const conversation = row.conversation;
  if (
    conversation.correspondentId !== correspondentId ||
    conversation.archiveGeneration !== archiveGeneration ||
    conversation.accountId !== accountId ||
    conversation.platform !== platform ||
    row.direction !== direction
  )
    return;
  const patch = newer(row, event);
  if (!patch) return;
  const { id, conversationId } = row;
  const syncSeq = await next();
  await tx.directMessage.update({
    where: { id },
    data: { ...changedFields(patch), syncSeq },
  });
  if (patch.withdrawn) {
    await hideMessageMedia(tx, id);
    await tx.directMessageReaction.deleteMany({ where: { messageId: id } });
  }
  const updateText = change.kind !== 'feedback';
  if (updateText)
    await tx.directMessage.updateMany({
      where: {
        organizationId,
        integrationId,
        conversationId,
        replyToId: platformMessageId,
      },
      data: { syncSeq },
    });
  await tx.directConversation.update({
    where: { id: conversationId },
    data: {
      syncSeq,
      ...(updateText &&
        conversation.lastMessageId === id && {
          preview: previewText(patch.text),
        }),
    },
  });
  return {
    integrationId,
    conversationId,
    messageId: id,
    version: String(syncSeq),
    attachments: [],
  };
}
