import { tikTokBackoff } from './tiktok.outgoing';
import type {
  ManualDispatch,
  ManualOutcome,
} from './social.integrations.interface';

export async function sendTikTokReply(
  baseUrl: string,
  {
    accountId,
    token,
    recipientId,
    text,
    attachment,
    ownPostId,
    replyToId,
  }: ManualDispatch
): Promise<ManualOutcome> {
  const response = await fetch(baseUrl + '/business/message/send/', {
    method: 'POST',
    redirect: 'error',
    headers: { 'Access-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_id: accountId,
      recipient_type: 'CONVERSATION',
      recipient: recipientId,
      ...(replyToId && {
        referenced_message_info: { referenced_message_id: replyToId },
      }),
      ...(ownPostId
        ? { message_type: 'SHARE_POST', share_post: { item_id: ownPostId } }
        : attachment
        ? {
            message_type: 'IMAGE',
            image: { media_id: attachment.payload.attachment_id },
          }
        : { message_type: 'TEXT', text: { body: text } }),
    }),
    signal: AbortSignal.timeout(10000),
  });
  return messageOutcome(response);
}

export async function sendTikTokCommentReply(
  channel: import('../../database/prisma/social-comments/social-comment.repository').CommentChannel,
  commentId: string,
  text: string
) {
  const response = await channel.commentFetch(
    'https://business-api.tiktok.com/open_api/v1.3/business/message/send/',
    {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Access-Token': channel.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        business_id: channel.internalId,
        direct_reply: {
          reply_type: 'COMMENT_REPLY',
          comment_reply: { comment_id: commentId },
        },
        message_type: 'TEXT',
        text: { body: text },
      }),
      signal: AbortSignal.timeout(10000),
    }
  );
  return messageOutcome(response);
}

async function messageOutcome(response: Response): Promise<ManualOutcome> {
  const body = await response.json().catch(() => null);
  const until = tikTokBackoff(response, body?.code);
  if (until) return { state: 'failed', reason: 'throttled', until };
  const id = body?.data?.message?.message_id;
  if (
    response.ok &&
    body?.code === 0 &&
    typeof id === 'string' &&
    id &&
    id !== 'sent' &&
    id.length <= 512 &&
    id.trim() === id &&
    !/[\u0000\uD800-\uDFFF]/u.test(id)
  )
    return { state: 'accepted', platformMessageId: id };
  // The Business Messaging API also reports rejections on HTTP 200.
  // Missing confirmation and server errors must keep the reservation.
  const code = body?.code;
  if (
    response.status < 500 &&
    response.status !== 408 &&
    Number.isInteger(code) &&
    code >= 40000 &&
    code < 50000
  )
    return {
      state: 'failed',
      reason:
        code === 40064
          ? 'window_rejected'
          : code === 40001 || code === 40105
          ? 'missing_consent'
          : 'platform_rejected',
    };
  return { state: 'sending', reason: 'confirmation_pending' };
}
