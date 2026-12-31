import { mediaRetentionCutoff } from './media.retention';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import {
  DirectMessageCapability,
  Prisma,
  DirectAttachmentState,
} from '@prisma/client';
import { privateMediaKey } from '../../../upload/direct-message.storage';
import { DirectMessageRepository } from './direct-message.repository';
import type { DirectMessageProvider } from '@gitroom/helpers/utils/automations.enabled';

type Tx = Prisma.TransactionClient;
export type FileOwner = {
  organizationId: string;
  integrationId: string;
  conversationId: string;
  messageId: string;
  attachmentId: string;
};

function nonStoryParent({
  organizationId,
  integrationId,
  archiveGeneration,
}: DirectMessageCapability) {
  return {
    organizationId,
    integrationId,
    withdrawn: false,
    storyId: null,
    storyUrl: null,
    conversation: { archiveGeneration },
  };
}

// Revoke all access before touching storage. A non-null retryAt on a
// retentionExpired row is a durable, indexed request to remove its object.
function expiredData(storageKey: string | null) {
  return {
    state: 'retentionExpired' as const,
    sourceUrl: null,
    previewUrl: null,
    mediaId: null,
    retryAt: storageKey ? new Date() : null,
  };
}

@Injectable()
export class DirectMessageMediaRepository {
  constructor(
    private db: PrismaService,
    private archive: DirectMessageRepository
  ) {}

  // Check the binding in the same snapshot as the public URL lookup.
  // A template can outlive unlink, workspace closure or a same-ID rebind.
  async publishedTemplateImage(id: string) {
    const [image] = await this.db.$queryRaw<
      { storageKey: string; byteSize: number }[]
    >`
      SELECT i."storageKey", i."byteSize"
      FROM "DirectMessageTemplateImage" i
      JOIN "DirectMessageTemplate" t ON t.id = i."templateId"
      JOIN "Integration" c ON c.id = t."integrationId" AND c."organizationId" = t."organizationId"
      JOIN "Organization" o ON o.id = t."organizationId"
      JOIN "DirectMessageCapability" a ON a."integrationId" = c.id AND a."organizationId" = o.id
      WHERE i.id = ${id} AND t."archiveGeneration" = a."archiveGeneration"
        AND o."deletedAt" IS NULL AND c."deletedAt" IS NULL
        AND NOT c."directMessageCleanup" AND NOT a.retired`;
    return image;
  }

  deferTemplateImage(id: string) {
    // Leave room for later batches if the same objects keep failing.
    return this.db.directMessageTemplateImage.updateMany({
      where: { id, templateId: null },
      data: { cleanupAt: new Date(Date.now() + 60_000) },
    });
  }

  detachedTemplateImages(id?: string) {
    return this.db.directMessageTemplateImage.findMany({
      where: { id, templateId: null, cleanupAt: { lte: new Date() } },
      orderBy: [{ cleanupAt: 'asc' }, { id: 'asc' }],
      select: { id: true, storageKey: true },
      take: 25,
    });
  }

  clearTemplateImage(id: string) {
    return this.db.directMessageTemplateImage.deleteMany({
      where: { id, templateId: null },
    });
  }

  // Mark expired drafts unusable before erasing bytes. A concurrent claim
  // by Send must consume the row first or roll back with its pending message.
  async abandonedDrafts() {
    const now = new Date();
    const items = await this.db.directMessageDraft.findMany({
      where: { expiresAt: { lte: now } },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
      take: 25,
    });
    if (!items.length) return [];
    return this.db.directMessageDraft.updateManyAndReturn({
      where: { id: { in: items.map(({ id }) => id) }, expiresAt: { lte: now } },
      data: { transferUntil: now },
      select: { id: true, storageKey: true },
    });
  }
  expiredCommentUploads() {
    return this.db.socialCommentUpload.findMany({
      where: { expiresAt: { lte: new Date() } },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      select: { id: true, organizationId: true, integrationId: true },
      take: 25,
    });
  }

  clearCommentUpload(id: string) {
    return this.db.socialCommentUpload.deleteMany({
      where: { id, expiresAt: { lte: new Date() } },
    });
  }

  clearDraft(id: string) {
    return this.db.directMessageDraft.deleteMany({ where: { id } });
  }

  due(cutoff: Date, take: number) {
    return this.db.directMessageAttachment.findMany({
      where: {
        state: { in: ['pending', 'retryable', 'stored', 'remote'] },
        receivedAt: { lte: cutoff },
      },
      orderBy: [{ state: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        message: { select: { organizationId: true, integrationId: true } },
      },
      take,
    });
  }

  // Retention operates even with intake and credentials disabled. Take the
  // same locks as the archive before rechecking ownership and eligibility.
  expire(
    {
      id,
      message: { organizationId, integrationId },
    }: {
      id: string;
      message: { organizationId: string; integrationId: string };
    },
    cutoff: Date
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${integrationId} AND "organizationId" = ${organizationId} FOR UPDATE`;
      const item = await tx.directMessageAttachment.findFirst({
        where: {
          id,
          state: { in: ['pending', 'retryable', 'stored', 'remote'] },
          receivedAt: { lte: cutoff },
          message: { organizationId, integrationId },
        },
        select: {
          storageKey: true,
          messageId: true,
          message: {
            select: {
              conversationId: true,
              conversation: { select: { archiveGeneration: true } },
            },
          },
        },
      });
      if (!item) return;
      const { messageId, message, storageKey } = item;
      await tx.directMessageAttachment.update({
        where: { id },
        data: expiredData(storageKey),
      });
      const capability = await tx.directMessageCapability.findFirst({
        where: {
          organizationId,
          integrationId,
          retired: false,
          archiveGeneration: message.conversation.archiveGeneration,
        },
      });
      if (!capability) return {};
      const syncSeq = await this.archive.nextVersion(tx, capability);
      await tx.directMessage.update({
        where: { id: messageId },
        data: { syncSeq },
      });
      return {
        change: {
          integrationId,
          messageId,
          conversationId: message.conversationId,
          version: String(syncSeq),
        },
      };
    });
  }

  pendingRemovals(take: number) {
    return this.db.directMessageAttachment.findMany({
      where: {
        state: {
          in: ['retentionExpired', 'sourceExpired', 'unsupportedFormat'],
        },
        retryAt: { lte: new Date() },
        storageKey: { not: null },
        OR: [{ transferUntil: null }, { transferUntil: { lte: new Date() } }],
      },
      orderBy: [{ retryAt: 'asc' }, { id: 'asc' }],
      take,
      select: { id: true, storageKey: true },
    });
  }

  clearExpired(id: string, storageKey: string) {
    return this.db.directMessageAttachment.updateMany({
      where: {
        id,
        storageKey,
        state: {
          in: ['retentionExpired', 'sourceExpired', 'unsupportedFormat'],
        },
      },
      data: { storageKey: null, retryAt: null },
    });
  }

  storyFiles(messageId?: string) {
    return this.db.directMessageAttachment.findMany({
      where: {
        messageId,
        state: 'storyRemoval',
        OR: [{ transferUntil: null }, { transferUntil: { lte: new Date() } }],
      },
      orderBy: [{ retryAt: 'asc' }, { id: 'asc' }],
      take: 25,
      select: { id: true, storageKey: true },
    });
  }

  clearStory(id: string) {
    return this.db.directMessageAttachment.deleteMany({
      where: { id, state: 'storyRemoval' },
    });
  }

  claim(providers: readonly DirectMessageProvider[]) {
    if (!providers.length)
      return Promise.resolve([] as { id: string; platform: string }[]);
    return this.db.$queryRaw<{ id: string; platform: string }[]>`
      WITH claimed AS (
        SELECT a.id, c.platform
        FROM "DirectMessageAttachment" a
        JOIN "DirectMessage" m ON m.id = a."messageId"
        JOIN "DirectConversation" c
          ON c.id = m."conversationId"
         AND c."integrationId" = m."integrationId"
         AND c."organizationId" = m."organizationId"
        WHERE a.state IN ('pending', 'retryable')
          AND a."retryAt" <= NOW()
          AND c.platform IN (${Prisma.join(providers)})
        ORDER BY a."retryAt", a.id
        LIMIT 25
        FOR UPDATE OF a SKIP LOCKED
      )
      UPDATE "DirectMessageAttachment" a
      SET "retryAt" = NOW() + INTERVAL '1 minute'
      FROM claimed
      WHERE a.id = claimed.id
      RETURNING a.id, claimed.platform`;
  }

  acknowledge(id: string) {
    return this.db.directMessageAttachment.updateMany({
      where: { id, state: { in: ['pending', 'retryable'] } },
      data: { retryAt: null },
    });
  }

  // Re-arm a previously acknowledged attachment when its provider switch turns
  // off before transfer completes, including after an expired worker lease, so
  // recovery can pick it up once re-enabled.
  defer(id: string) {
    const now = new Date();
    return this.db.directMessageAttachment.updateMany({
      where: {
        id,
        state: { in: ['pending', 'retryable'] },
        OR: [{ transferUntil: null }, { transferUntil: { lte: now } }],
        retryAt: null,
      },
      data: { transferUntil: null, retryAt: now },
    });
  }

  parent(id: string) {
    return this.db.directMessageAttachment.findUnique({
      where: { id },
      select: {
        message: {
          select: {
            organizationId: true,
            integrationId: true,
            conversation: { select: { platform: true } },
          },
        },
      },
    });
  }

  accessibleFile(
    tx: Tx,
    capability: DirectMessageCapability,
    owner: FileOwner
  ) {
    return tx.directMessageAttachment.findFirst({
      where: {
        id: owner.attachmentId,
        state: { in: ['stored', 'remote'] },
        receivedAt: { gt: mediaRetentionCutoff() },
        messageId: owner.messageId,
        message: {
          ...nonStoryParent(capability),
          conversationId: owner.conversationId,
        },
      },
      select: {
        state: true,
        sourceUrl: true,
        previewUrl: true,
        storageKey: true,
        mimeType: true,
        fileName: true,
        byteSize: true,
        kind: true,
      },
    });
  }

  async begin(tx: Tx, capability: DirectMessageCapability, id: string) {
    const { organizationId, integrationId, archiveGeneration } = capability;
    const attachment = await tx.directMessageAttachment.findFirst({
      where: {
        id,
        state: { in: ['pending', 'retryable'] },
        receivedAt: { gt: mediaRetentionCutoff() },
        message: nonStoryParent(capability),
      },
      include: {
        message: {
          select: {
            conversationId: true,
            platformMessageId: true,
            conversation: {
              select: { platformConversationId: true, accountId: true },
            },
          },
        },
      },
    });
    if (!attachment) return;
    if (attachment.transferUntil && attachment.transferUntil > new Date())
      throw Error('Transfer active');
    // Record the key and a bounded lease before leaving the transaction.
    // A crash leaves a known object for the retry or the deletion worker.
    const storageKey =
      attachment.storageKey ??
      privateMediaKey(organizationId, attachment.message.conversationId, id);
    const transferUntil = new Date(Date.now() + 180_000);
    await tx.directMessageAttachment.update({
      where: { id },
      data: { storageKey, transferUntil },
    });
    const credential =
      capability.providerIdentifier === 'tiktok-business'
        ? await tx.integration.findUniqueOrThrow({
            where: { id: integrationId, organizationId },
            select: { token: true },
          })
        : undefined;
    return {
      ...attachment,
      hadStorageKey: !!attachment.storageKey,
      transferUntil,
      storageKey,
      provider: capability.providerIdentifier,
      accountId: capability.internalId,
      credentialRevision: capability.credentialRevision,
      archiveGeneration,
      token: credential?.token,
    };
  }

  // A temporary revocation can concern another person in this binding.
  // If this row survives cleanup the dispatcher can resume it after access returns.
  async release(id: string, transferUntil: Date) {
    const { count } = await this.db.directMessageAttachment.updateMany({
      where: { id, transferUntil, state: { in: ['pending', 'retryable'] } },
      data: { transferUntil: null, retryAt: new Date(Date.now() + 60000) },
    });
    // Retention can revoke an active transfer just before a channel cleanup.
    // Both removers can proceed as soon as the writer has stopped.
    if (!count)
      await this.db.directMessageAttachment.updateMany({
        where: {
          id,
          transferUntil,
          state: { in: ['retentionExpired', 'storyRemoval'] },
        },
        data: { transferUntil: null },
      });
  }

  async finish(
    tx: Tx,
    capability: DirectMessageCapability,
    attachment: NonNullable<
      Awaited<ReturnType<DirectMessageMediaRepository['begin']>>
    >,
    state: DirectAttachmentState,
    stored?: {
      byteSize: number;
      mimeType: string;
      kind?: 'image' | 'video' | 'audio' | 'file';
    }
  ) {
    const { id, transferUntil, messageId } = attachment;
    const { integrationId } = capability;
    const row = await tx.directMessageAttachment.findFirst({
      where: {
        id,
        transferUntil,
        state: { in: ['pending', 'retryable', 'retentionExpired'] },
        message: nonStoryParent(capability),
      },
      select: {
        receivedAt: true,
        state: true,
        message: {
          select: { conversationId: true, platformMessageId: true, type: true },
        },
      },
    });
    if (!row) return;
    // A lease can span the cutoff or a sweep. The writer is finished now,
    // so release the lease and remove any bytes even if policy changed again.
    const cutoff = mediaRetentionCutoff();
    const expired =
      row.state === 'retentionExpired' ||
      !!(cutoff && row.receivedAt <= cutoff);
    await tx.directMessageAttachment.update({
      where: { id },
      data: expired
        ? {
            ...expiredData(attachment.storageKey),
            transferUntil: null,
            storageKey: attachment.storageKey,
          }
        : {
            state,
            transferUntil: null,
            ...(state !== 'retryable' && {
              sourceUrl: null,
              previewUrl: null,
              mediaId: null,
              retryAt: null,
            }),
            // A failed earlier attempt can have left partial bytes. Retry
            // only their removal, never the expired platform request.
            ...((state === 'sourceExpired' || state === 'unsupportedFormat') &&
              (attachment.hadStorageKey
                ? { retryAt: new Date() }
                : { storageKey: null })),
            ...(stored && { ...stored, acquiredAt: new Date() }),
          },
    });
    if (row.state === 'retentionExpired') return { expired };
    const syncSeq = await this.archive.nextVersion(tx, capability);
    const { conversationId, platformMessageId } = row.message;
    const type =
      !expired && attachment.ordinal === 0 && row.message.type === 'file'
        ? stored?.kind
        : undefined;
    await tx.directMessage.update({
      where: { id: messageId },
      data: { syncSeq, type },
    });
    if (type && type !== row.message.type) {
      if (platformMessageId)
        await tx.directMessage.updateMany({
          where: {
            conversationId,
            integrationId,
            replyToId: platformMessageId,
          },
          data: { syncSeq },
        });
      await tx.directConversation.updateMany({
        where: { id: conversationId, lastMessageId: messageId },
        data: { syncSeq },
      });
    }
    return {
      expired,
      change: {
        integrationId,
        messageId,
        conversationId: row.message.conversationId,
        version: String(syncSeq),
      },
    };
  }
}
