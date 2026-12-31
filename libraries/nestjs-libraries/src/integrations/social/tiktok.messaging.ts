import {
  TIKTOK_ACCOUNT_TYPE_SCOPE,
  TIKTOK_COMMENT_SCOPES,
} from '@gitroom/helpers/utils/automations.enabled';
import { tiktokReactions } from './direct.reactions';
import { tiktokMessageContent } from './direct-message-content';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  PlatformWebhookRequest,
  InboxEvent,
} from './social.integrations.interface';
import { z } from 'zod';

export function isTikTokThrottle(code: number) {
  return [40016, 40100, 40133].includes(code);
}

// TikTok Business messaging OAuth scope names (DM-only). Only the grants
// confirmed by token_info and the last consent can enable an operation.
// DM reads additionally need the shared TIKTOK_ACCOUNT_TYPE_SCOPE.
export const TIKTOK_MESSAGING_SCOPES = {
  read: 'message.list.read',
  send: 'message.list.send',
  manage: 'message.list.manage',
} as const;

export const tiktokPrivateScopes = [
  TIKTOK_COMMENT_SCOPES.read,
  TIKTOK_ACCOUNT_TYPE_SCOPE,
  TIKTOK_MESSAGING_SCOPES.read,
  TIKTOK_MESSAGING_SCOPES.send,
];

export function tiktokPrivateConsent(scopes: string | null) {
  try {
    const grants = scopeNames(JSON.parse(scopes ?? 'null'));
    return tiktokPrivateScopes.every((name) => grants?.includes(name));
  } catch {
    return false;
  }
}

const scope = z.string().regex(/^[a-zA-Z0-9._-]+$/);

export function scopeNames(value: unknown): string[] | undefined {
  const list =
    typeof value === 'string'
      ? decodeURIComponent(value).split(/[ ,]+/).filter(Boolean)
      : value;
  return Array.isArray(list) &&
    list.every((name) => scope.safeParse(name).success)
    ? list
    : undefined;
}

export function tiktokPermissions(grants: unknown) {
  const { read, send, manage } = TIKTOK_MESSAGING_SCOPES;
  const has = (name: string) => Array.isArray(grants) && grants.includes(name);
  return {
    read: has(read) && has(TIKTOK_ACCOUNT_TYPE_SCOPE),
    send: has(send),
    manage: has(manage),
  };
}

export function verifyTikTokDelivery({
  method,
  rawBody,
  headers,
}: PlatformWebhookRequest): boolean {
  const secret = process.env.TIKTOK_BUSINESS_CLIENT_SECRET;
  const signature = headers['tiktok-signature'];
  if (method !== 'POST' || !secret || !rawBody || typeof signature !== 'string')
    return false;
  const parts = /^t=(\d{10}),\s*s=([a-fA-F0-9]{64})$/.exec(signature);
  if (
    !parts ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(parts[1])) > 300
  )
    return false;
  const expected = createHmac('sha256', secret)
    .update(parts[1] + '.')
    .update(rawBody)
    .digest();
  return timingSafeEqual(expected, Buffer.from(parts[2], 'hex'));
}

const identifier = z
  .string()
  .min(1)
  .max(512)
  .refine((id) => !/[\u0000\uD800-\uDFFF]/u.test(id) && id.trim() === id);
const participant = z.object({
  id: identifier,
  role: z.enum(['business_account', 'personal_account']),
});
const delivery = z.object({
  event: z.enum([
    'im_receive_msg',
    'im_send_msg',
    'im_mark_read_msg',
    'im_referral_msg',
  ]),
  client_key: identifier,
  user_openid: identifier,
  // Only control events need this fallback. Ordinary messages carry their
  // own timestamp and must not depend on an optional envelope clock.
  create_time: z
    .number()
    .int()
    .positive()
    .max(253402300799)
    .optional()
    .catch(undefined),
  content: z.string(),
});
const optionalIdentifier = z.preprocess(
  (value) => (value === '' || value === null ? undefined : value),
  identifier.optional()
);
const message = z.object({
  from_user: participant,
  to_user: participant,
  from: optionalIdentifier,
  to: optionalIdentifier,
  unique_identifier: optionalIdentifier,
  message_id: identifier,
  conversation_id: optionalIdentifier,
  conversation_type: z.string().nullish(),
  timestamp: z.number().int().positive().max(253402300799999),
  type: z.string().min(1),
  reaction: z.unknown(),
  reactions: z.unknown(),
  is_mutual_follow: z.boolean().nullish(),
  text: z.union([z.object({ body: z.string() }), z.string()]).nullish(),
});

const notification = z.object({
  conversation_id: identifier,
  from_user: participant.optional(),
  to_user: participant.optional(),
  unique_identifier: optionalIdentifier,
  timestamp: z.number().int().positive().max(253402300799999).optional(),
  read: z
    .object({
      last_read_timestamp: z.number().int().positive().max(253402300799999),
    })
    .optional(),
  referral: z.object({ source: z.enum(['ad', 'short_link']) }).optional(),
});

// Business Messaging envelopes contain a serialized content object. Reject a
// malformed sibling locally without losing the rest of a signed batch.
export function tiktokMessageEvents(payload: unknown): InboxEvent[] {
  const events: InboxEvent[] = [];
  for (const item of Array.isArray(payload) ? payload : [payload]) {
    const envelope = delivery.safeParse(item);
    if (
      !envelope.success ||
      envelope.data.client_key !== process.env.TIKTOK_BUSINESS_CLIENT_ID
    )
      continue;
    const { event, user_openid: accountId, content } = envelope.data;
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      continue;
    }
    if (event === 'im_mark_read_msg' || event === 'im_referral_msg') {
      const control = notification.safeParse(parsed);
      if (!control.success) continue;
      const {
        from_user: from,
        to_user: to,
        conversation_id: thread,
        unique_identifier: peer,
        read,
        referral,
        timestamp,
      } = control.data;
      if (
        (from && (from.role !== 'personal_account' || from.id === accountId)) ||
        (to && (to.role !== 'business_account' || to.id !== accountId)) ||
        (peer && (peer === accountId || (from && peer !== from.id)))
      )
        continue;
      const through = read?.last_read_timestamp;
      const at =
        timestamp ??
        (envelope.data.create_time
          ? envelope.data.create_time * 1000 + 999
          : through);
      if (!at) continue;
      const base = {
        accountId,
        correspondentId: from?.id ?? peer ?? '',
        platformConversationId: thread,
        direction: 'outbound',
        type: 'unsupported',
        occurredAt: new Date(at),
      } as const;
      if (event === 'im_mark_read_msg' && through && through <= at)
        events.push({
          ...base,
          receipt: { read: true, through: new Date(through) },
        });
      if (event === 'im_referral_msg' && referral)
        events.push({
          ...base,
          entrySource: referral.source === 'ad' ? 'ad' : 'shortLink',
        });
      continue;
    }
    const result = message.safeParse(parsed);
    if (!result.success) continue;
    const data = result.data;
    const incoming = event === 'im_receive_msg';
    const business = incoming ? data.to_user : data.from_user;
    const person = incoming ? data.from_user : data.to_user;
    if (
      business.role !== 'business_account' ||
      business.id !== accountId ||
      person.role !== 'personal_account' ||
      person.id === accountId ||
      (data.unique_identifier && data.unique_identifier !== person.id)
    )
      continue;
    if (data.type === 'read_receipt' || data.type === 'delivery_receipt') {
      if (incoming && data.conversation_id)
        events.push({
          accountId,
          correspondentId: person.id,
          platformMessageId: data.message_id,
          platformConversationId: data.conversation_id,
          direction: 'outbound',
          occurredAt: new Date(data.timestamp),
          type: 'unsupported',
          receipt: { read: data.type === 'read_receipt' },
        });
      continue;
    }
    if (data.type === 'reaction') {
      events.push(
        ...tiktokReactions(
          data.reaction ?? data.reactions,
          {
            accountId,
            correspondentId: person.id,
            platformConversationId: data.conversation_id,
          },
          { sender: incoming ? person.id : accountId }
        )
      );
      continue;
    }
    const normalized = tiktokMessageContent(parsed, data.type);
    if (!normalized) continue;
    events.push({
      accountId,
      correspondentId: person.id,
      username: incoming ? data.from : data.to,
      // A one-way is_follower flag cannot establish a mutual relationship.
      tiktokSingle: !incoming || data.conversation_type === 'SINGLE',
      mutualFollow: data.is_mutual_follow ?? undefined,
      platformMessageId: data.message_id,
      platformConversationId: data.conversation_id,
      direction: incoming ? 'inbound' : 'outbound',
      occurredAt: new Date(data.timestamp),
      ...normalized,
    });
  }
  return events;
}

const intentDelivery = delivery.extend({
  event: z.literal('im_receive_high_intent_comment'),
  create_time: z.number().int().positive().max(253402300799),
});
const highIntent = z.object({
  comment_id: identifier,
  comment_type: z.literal('comment').optional(),
  parent_comment_id: z.null().optional(),
  from_user: participant,
  to_user: participant,
});

// A messaging event supplies evidence only. Its text never enters the rule
// matcher and its sender is not a conversation ID or a public comment author.
export function tiktokHighIntentEvents(payload: unknown) {
  return (Array.isArray(payload) ? payload : [payload]).flatMap((item) => {
    const envelope = intentDelivery.safeParse(item);
    if (
      !envelope.success ||
      envelope.data.client_key !== process.env.TIKTOK_BUSINESS_CLIENT_ID
    )
      return [];
    const { user_openid: accountId, create_time, content } = envelope.data;
    try {
      const {
        comment_id: commentId,
        from_user,
        to_user,
      } = highIntent.parse(JSON.parse(content));
      if (
        to_user.id === accountId &&
        to_user.role === 'business_account' &&
        from_user.id !== accountId &&
        from_user.role === 'personal_account'
      )
        return [
          { accountId, commentId, notifiedAt: new Date(create_time * 1000) },
        ];
    } catch {
      // Discard only the malformed envelope.
    }
    return [];
  });
}
