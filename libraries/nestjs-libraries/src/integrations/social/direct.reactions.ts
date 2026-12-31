import { metaEndpoint } from './meta.reply';
import { reactionEmojis } from '@gitroom/helpers/utils/direct-message-reactions';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import type {
  DirectReactionEvent,
  ReactionDispatch,
} from './social.integrations.interface';

function emojiText(raw: unknown) {
  return typeof raw === 'string' &&
    raw.length <= 64 &&
    /^[\p{Extended_Pictographic}\p{Emoji_Component}\p{Regional_Indicator}\u20e3]+$/u.test(
      raw
    )
    ? raw
    : undefined;
}

// Invoked only after validating the envelope, account IDs and platform clock.
export function metaReaction(
  item: any,
  accountId: string
): DirectReactionEvent | undefined {
  const { mid, action } = item.reaction;
  const names = new Map([
    ['love', '❤️'],
    ['like', '👍'],
    ['haha', '😆'],
    ['wow', '😮'],
    ['sad', '😢'],
    ['angry', '😡'],
    ['dislike', '👎'],
  ]);
  const emoji =
    emojiText(item.reaction.emoji) ??
    (item.reaction.emoji == null && typeof item.reaction.reaction === 'string'
      ? names.get(item.reaction.reaction.toLowerCase())
      : undefined);
  const merchant = String(item.sender.id) === accountId;
  const correspondentId = String(merchant ? item.recipient.id : item.sender.id);
  if (
    correspondentId === accountId ||
    (!merchant && String(item.recipient.id) !== accountId) ||
    typeof mid !== 'string' ||
    !mid ||
    mid.length > 512 ||
    mid.includes('\0') ||
    (!emoji && (action !== 'unreact' || item.reaction.emoji != null)) ||
    (action !== 'react' && action !== 'unreact')
  )
    return;
  return {
    accountId,
    correspondentId,
    targetId: mid,
    actor: merchant ? 'merchant' : 'correspondent',
    occurredAt: new Date(item.timestamp),
    operation: action === 'react' ? 'add' : 'remove',
    reference: emoji ?? '*',
    emoji,
  };
}

export function tiktokReactions(
  items: unknown,
  scope: Pick<
    DirectReactionEvent,
    'accountId' | 'correspondentId' | 'platformConversationId'
  >,
  source: { sender: string } | { messageId: string }
) {
  const events: DirectReactionEvent[] = [];
  if (!Array.isArray(items)) return events;
  for (const item of items) {
    const { timestamp, type, unique_identifier: actorId } = item ?? {};
    if (actorId !== scope.accountId && actorId !== scope.correspondentId)
      continue;
    // A list snapshot names the parent message and reports active reactions.
    // A webhook instead carries an explicit operation and original_msg_id.
    const listed = 'messageId' in source;
    const targetId = listed ? source.messageId : item.original_msg_id;
    const operation = item.operation ?? (listed ? 'ADD' : undefined);
    if (
      listed
        ? item.original_msg_id && item.original_msg_id !== targetId
        : actorId !== source.sender
    )
      continue;
    if (
      !Number.isSafeInteger(timestamp) ||
      timestamp <= 0 ||
      timestamp > 253402300799999 ||
      typeof targetId !== 'string' ||
      !targetId ||
      targetId.length > 512 ||
      targetId.includes('\0') ||
      (operation !== 'ADD' && operation !== 'REMOVE')
    )
      continue;
    const base = {
      ...scope,
      targetId,
      occurredAt: new Date(timestamp),
      actor: actorId === scope.accountId ? 'merchant' : 'correspondent',
      operation: operation === 'ADD' ? 'add' : 'remove',
    } as const;
    if (type === 'EMOJI') {
      const emoji = emojiText(item.emoji);
      if (emoji) events.push({ ...base, reference: emoji, emoji });
    } else if (type === 'AI_EMOJI') {
      const raw = item.ai_emoji_url;
      if (typeof raw !== 'string' || raw.length > 8192 || !URL.canParse(raw))
        continue;
      const url = new URL(raw);
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.port ||
        !/(^|\.)tiktokcdn(-us|-eu)?\.com$/i.test(url.hostname)
      )
        continue;
      // URL signatures expire. Use the stable object path as the reaction key.
      const reference =
        'ai:' +
        createHash('sha256')
          .update(url.origin + url.pathname)
          .digest('hex');
      events.push({ ...base, reference, aiEmojiUrl: url.href });
    }
  }
  return events;
}

export const reactionIntent = z
  .object({
    messageId: z.string().regex(/^[a-zA-Z0-9_-]{1,512}$/),
    emoji: z.enum(reactionEmojis),
    operation: z.enum(['add', 'remove']),
  })
  .strict();

export async function sendMetaReaction(
  login: 'facebook' | 'instagram' | 'instagram-standalone',
  version: string,
  {
    accountId,
    token,
    recipientId,
    targetId,
    operation,
    emoji,
  }: ReactionDispatch
) {
  const { endpoint, access } = metaEndpoint(login, version, accountId, token);
  const response = await fetch(endpoint + '/messages', {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + access,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      recipient: { id: recipientId },
      sender_action: operation === 'add' ? 'react' : 'unreact',
      payload: {
        message_id: targetId,
        ...(operation === 'add' && { reaction: emoji }),
      },
    }),
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json();
  return (
    response.ok && !body?.error && String(body?.recipient_id) === recipientId
  );
}
