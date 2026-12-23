import { tiktokCommentToMessageEnabled } from '@gitroom/helpers/utils/automations.enabled';
import {
  tiktokPermissions,
  tiktokPrivateConsent,
} from '../../../integrations/social/tiktok.messaging';
import { privateReplyDeadline } from '@gitroom/helpers/utils/social-comments';
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { CommentChannel } from './social-comment.repository';

function fingerprint(...values: string[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export const intentKey = (account: string, id: string) =>
  fingerprint(process.env.TIKTOK_BUSINESS_CLIENT_ID ?? '', account, id);

export const privateKey = (account: string, id: string) =>
  'private:' + fingerprint(account, id);

export const privateReceipt = (messageId: string, recipient?: string) =>
  fingerprint(messageId, recipient ?? '');

export type PrivateTarget = {
  id: string;
  visitor: string;
  publishedAt?: string;
};

export function privateWindow(platform: string, publishedAt?: string) {
  const created = Date.parse(publishedAt ?? '');
  if (!Number.isFinite(created) || created > Date.now())
    return 'restricted' as const;
  if (privateReplyDeadline(platform, publishedAt) <= Date.now())
    return 'expired' as const;
}

export type RuleTarget = {
  integrationId: string;
  eventId: string;
  accountId: string;
  organizationId: string;
  platform: string;
  senderId: string;
};

export async function ruleRestriction(
  tx: Prisma.TransactionClient,
  run: RuleTarget
) {
  const { integrationId, eventId, accountId, organizationId, platform } = run;
  if (
    await tx.socialCommentWrite.count({
      where: {
        integrationId,
        key: privateKey(accountId, eventId),
        privateFailure: null,
      },
    })
  )
    return 'used' as const;
  const tiktok = platform === 'tiktok-business';
  if (tiktok && !tiktokCommentToMessageEnabled()) return 'disabled' as const;
  if (
    platform === 'facebook' &&
    (await tx.socialCommentBlock.count({
      where: { integrationId, internalId: accountId, authorId: run.senderId },
    }))
  )
    return 'blocked' as const;
  const original = await tx.socialComment.findFirst({
    where: {
      integrationId,
      organizationId,
      platformCommentId: eventId,
      post: {
        archive: { internalId: accountId, providerIdentifier: platform },
      },
    },
    select: {
      publishedAt: true,
      withdrawnAt: true,
      post: { select: { withdrawnAt: true } },
    },
  });
  if (original?.withdrawnAt || original?.post.withdrawnAt)
    return 'deleted' as const;
  if (
    original?.publishedAt &&
    privateWindow(platform, original.publishedAt.toISOString())
  )
    return 'expired' as const;
  // Comment rules can operate without an inbox subscription. A known
  // revocation or refusal for the current binding still forbids sending.
  const cap = await tx.directMessageCapability.findFirst({
    where: {
      integrationId,
      organizationId,
      internalId: accountId,
      providerIdentifier: platform,
    },
    select: {
      status: true,
      sendDeniedProbeId: true,
      probeId: true,
      retired: true,
      credentialRevision: true,
      grants: true,
      probedAt: true,
      tiktokEligible: true,
      tiktokAppId: true,
      integration: {
        select: {
          scopes: true,
          credentialRevision: true,
          directMessageCleanup: true,
          browserBindingId: true,
        },
      },
    },
  });
  if (
    cap &&
    (cap.retired ||
      cap.status === 'missing_consent' ||
      cap.sendDeniedProbeId === cap.probeId)
  )
    return 'permission' as const;
  if (tiktok) {
    const grants = tiktokPermissions(cap?.grants);
    if (
      !cap ||
      !tiktokPrivateConsent(cap.integration.scopes) ||
      !cap.probedAt ||
      cap.status !== 'ready' ||
      cap.integration.directMessageCleanup ||
      cap.integration.browserBindingId ||
      cap.credentialRevision !== cap.integration.credentialRevision ||
      !cap.tiktokEligible ||
      !cap.tiktokAppId ||
      cap.tiktokAppId !== process.env.TIKTOK_BUSINESS_CLIENT_ID ||
      !grants.read ||
      !grants.send
    )
      return 'permission' as const;
    if (
      !(await tx.tikTokHighIntent.count({
        where: { integrationId, key: intentKey(accountId, eventId) },
      }))
    )
      return 'intent' as const;
  }
}

export async function privateAttempt(
  tx: Prisma.TransactionClient,
  channel: CommentChannel,
  comment: PrivateTarget,
  userId: string,
  archiveGeneration: string | undefined,
  key?: string,
  verify?: string
) {
  const integrationId = channel.id;
  const address = {
    integrationId,
    key: privateKey(channel.internalId, comment.id),
  };
  const where = { integrationId_key: address };
  const existing = await tx.socialCommentWrite.findUnique({ where });
  const attempt = key && fingerprint(userId, key);
  const rule = await tx.automationRun.findFirst({
    where: {
      integrationId,
      organizationId: channel.organizationId,
      platform: channel.providerIdentifier,
      accountId: channel.internalId,
      eventId: comment.id,
    },
    select: {
      dispatchingAction: true,
      messageId: true,
      messageState: true,
      recipientId: true,
    },
  });
  // An enqueued action is still available to a person. Only a dispatch
  // marker, an unresolved outcome or an actual receipt consumes the slot.
  const sent = rule?.messageId && rule.messageId !== 'sent';
  if (existing?.confirmed || sent) {
    const linked =
      archiveGeneration &&
      (await tx.directMessage.findFirst({
        where: {
          integrationId,
          organizationId: channel.organizationId,
          direction: 'outbound',
          ...(sent
            ? { platformMessageId: rule.messageId! }
            : {
                dispatchKey: existing!.fingerprint,
                platformMessageId: { not: null },
              }),
          conversation: {
            accountId: channel.internalId,
            platform: channel.providerIdentifier,
            archiveGeneration,
            ...(sent &&
              rule.recipientId && { correspondentId: rule.recipientId }),
          },
        },
        select: { conversationId: true },
      }));
    return {
      status: 'sent' as const,
      ...(verify &&
        existing?.confirmed &&
        existing.privateAttempt === fingerprint(userId, verify) && {
          submitted: true,
        }),
      ...(linked && {
        conversation: { integrationId, id: linked.conversationId },
      }),
    };
  }
  if (
    (existing && !existing.privateFailure) ||
    rule?.messageId ||
    rule?.dispatchingAction === 'dm' ||
    rule?.messageState === 'unknown' ||
    rule?.messageState === 'sent'
  )
    return { status: 'uncertain' as const };
  if (
    channel.providerIdentifier === 'facebook' &&
    (await tx.socialCommentBlock.count({
      where: {
        integrationId,
        internalId: channel.internalId,
        authorId: comment.visitor,
      },
    }))
  )
    return { status: 'blocked' as const };
  // A signed, formerly visible target may have been withdrawn while the
  // dialog was open. Repeat under the dispatch lock after the provider read.
  const original = await tx.socialComment.findFirst({
    where: {
      integrationId,
      organizationId: channel.organizationId,
      platformCommentId: comment.id,
      post: {
        archive: {
          internalId: channel.internalId,
          providerIdentifier: channel.providerIdentifier,
        },
      },
    },
    select: {
      publishedAt: true,
      authorId: true,
      withdrawnAt: true,
      visibility: true,
      post: { select: { withdrawnAt: true } },
    },
  });
  if (
    original &&
    (original.withdrawnAt ||
      original.post.withdrawnAt ||
      original.visibility === 'hidden' ||
      (original.authorId && original.authorId !== comment.visitor))
  )
    return { status: 'restricted' as const };
  if (
    channel.providerIdentifier === 'tiktok-business' &&
    !(await tx.tikTokHighIntent.count({
      where: { integrationId, key: intentKey(channel.internalId, comment.id) },
    }))
  )
    return { status: 'restricted' as const };
  const closed =
    privateWindow(channel.providerIdentifier, comment.publishedAt) ??
    (original?.publishedAt &&
      privateWindow(
        channel.providerIdentifier,
        original.publishedAt.toISOString()
      ));
  if (closed) return { status: closed };
  if (!archiveGeneration) return { status: 'missing_consent' as const };
  if (
    existing?.privateFailure &&
    (!attempt || existing.privateAttempt === attempt)
  )
    return { status: 'failed' as const };
  if (!attempt) return { status: 'ready' as const };
  const dispatchKey = 'dm:' + randomUUID();
  const data = {
    userId,
    fingerprint: dispatchKey,
    privateAttempt: attempt,
    privateFailure: null,
    startedAt: new Date(),
  };
  await tx.socialCommentWrite.upsert({
    where,
    create: { ...address, ...data },
    update: data,
  });
  return { status: 'reserved' as const, dispatchKey };
}
