import { commentCursor } from './cursor';
import {
  directMessagesAutomationsEnabledFor,
  isMetaDirectMessageProvider,
  TIKTOK_DIRECT_MESSAGE_PROVIDER,
  tiktokCommentToMessageEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { intentKey, type PrivateTarget } from './private-reply.repository';
import type { Prisma } from '@prisma/client';
import type { CommentChannel } from './social-comment.repository';
import {
  type SocialComment,
  type CommentAction,
  commentActionReasons,
} from '@gitroom/helpers/utils/social-comments';

// No post-history limit. Select only the original comments on this page
// and never read the action templates or a raw provider failure.
export async function attachRuns(
  db: Prisma.TransactionClient,
  channel: CommentChannel,
  comments: SocialComment[]
) {
  const receipts = new Map<
    string,
    { recipient: string | null; original: SocialComment }
  >();
  if (!comments.length) return receipts;
  const tiktok =
    channel.providerIdentifier === TIKTOK_DIRECT_MESSAGE_PROVIDER &&
    tiktokCommentToMessageEnabled();
  if (
    tiktok ||
    (directMessagesAutomationsEnabledFor(channel.providerIdentifier) &&
      isMetaDirectMessageProvider(channel.providerIdentifier))
  ) {
    const evidence = tiktok
      ? new Set(
          (
            await db.tikTokHighIntent.findMany({
              where: {
                integrationId: channel.id,
                key: {
                  in: comments.map((c) => intentKey(channel.internalId, c.id)),
                },
              },
              select: { key: true },
            })
          ).map((row) => row.key)
        )
      : undefined;
    const targets = commentCursor<PrivateTarget>(channel, 'private-reply');
    for (const item of comments) {
      const visitor = item.author?.id;
      if (
        (!evidence ||
          (!item.parentId &&
            evidence.has(intentKey(channel.internalId, item.id)))) &&
        visitor &&
        visitor !== channel.internalId &&
        (!item.ownership || item.ownership === 'visitor')
      ) {
        item.privateReply = {
          target: targets.encode({
            id: item.id,
            visitor,
            publishedAt: item.publishedAt,
          }),
        };
      }
    }
  }
  const rows = await db.automationRun.findMany({
    where: {
      organizationId: channel.organizationId,
      integrationId: channel.id,
      accountId: channel.internalId,
      platform: channel.providerIdentifier,
      OR: [
        { eventId: { in: comments.map((c) => c.id) } },
        { replyId: { in: comments.map((c) => c.id), not: 'sent' } },
      ],
    },
    select: {
      recipientId: true,
      eventId: true,
      ruleName: true,
      automation: { select: { name: true } },
      status: true,
      createdAt: true,
      replyId: true,
      replyState: true,
      replyReason: true,
      replyDecidedAt: true,
      messageId: true,
      messageState: true,
      messageReason: true,
      messageDecidedAt: true,
    },
  });
  const originals = new Map(
    comments.filter((c) => !c.parentId).map((c) => [c.id, c])
  );
  const replies = new Set(
    rows.map((row) => row.replyId).filter((id) => id && id !== 'sent')
  );
  for (const item of comments) {
    if (
      replies.has(item.id) &&
      (item.ownership === 'channel' || item.author?.id === channel.internalId)
    )
      item.origin = 'automated';
  }
  for (const row of rows) {
    const action = (key: 'reply' | 'message'): CommentAction | undefined => {
      const receipt = row[`${key}Id`];
      const state = row[`${key}State`];
      const at = row[`${key}DecidedAt`]?.toISOString();
      if (receipt && receipt !== 'sent') return { status: 'sent', at };
      if (state === 'waiting' && row.status === 'QUEUED')
        return { status: 'waiting', enqueuedAt: row.createdAt.toISOString() };
      if (state === 'failed' || state === 'skipped' || state === 'unknown')
        return {
          status: state,
          at,
          // Legacy rows can contain free text. Return only supported reason codes.
          reason: commentActionReasons.find(
            (reason) => reason === row[`${key}Reason`]
          ),
        };
      if (state || receipt || !row.ruleName) return { status: 'unknown' };
    };
    const original = originals.get(row.eventId);
    if (!original) continue;
    if (row.messageId && row.messageId !== 'sent')
      receipts.set(row.messageId, { original, recipient: row.recipientId });
    original.run = {
      rule: row.ruleName ?? row.automation.name,
      public: action('reply'),
      private: action('message'),
    };
  }
  return receipts;
}
