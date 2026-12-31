import { referralSource } from './direct-message-content';
import { createHash } from 'node:crypto';
import { toUSVString } from 'node:util';
import type { DirectMessageEvent } from './social.integrations.interface';

function field(value: unknown) {
  return typeof value === 'string' && value && !value.includes('\0')
    ? toUSVString(value)
    : undefined;
}

export function adReference(referral: any) {
  if (
    referral?.source !== 'ADS' ||
    (referral.type != null && referral.type !== 'OPEN_THREAD')
  )
    return;
  const id = field(referral.ad_id);
  return id && /^[1-9][0-9]{0,127}$/.test(id) ? id : undefined;
}

export function quickReplyPayload(message: any) {
  return field(message.quick_reply?.payload);
}

// Messenger also wraps a postback as a field change. Canonicalize Unix
// seconds and milliseconds before validation and fingerprinting.
export function* messagingItems(entry: any) {
  const changes = Array.isArray(entry.changes) ? entry.changes : [entry];
  const fields = changes
    .filter(
      (change: any) =>
        (['message_edit', 'message_edits'].includes(change?.field) &&
          change.value?.message_edit) ||
        (change?.field === 'response_feedback' &&
          change.value?.response_feedback) ||
        (change?.field === 'messages' && change.value?.message) ||
        (change?.field === 'message_reactions' && change.value?.reaction) ||
        (['messaging_seen', 'message_reads'].includes(change?.field) &&
          change.value?.read) ||
        (change?.field === 'message_deliveries' && change.value?.delivery) ||
        (change?.field === 'message_echoes' &&
          change.value?.message?.is_echo) ||
        (change?.field === 'messaging_postbacks' && change.value?.postback) ||
        (['messaging_referrals', 'messaging_referral'].includes(
          change?.field
        ) &&
          change.value?.referral)
    )
    .map((change: any) =>
      change.field === 'messages'
        ? { ...change.value, fieldMessage: true }
        : change.value
    );
  const messages = Array.isArray(entry.messaging) ? entry.messaging : [];
  for (const item of [...messages, ...fields]) {
    const at = item?.timestamp;
    if (
      (item?.postback ||
        item?.referral ||
        item?.read ||
        item?.delivery ||
        item?.message_edit ||
        item?.response_feedback ||
        item?.message?.is_deleted ||
        item?.reaction) &&
      (typeof at === 'string' || typeof at === 'number') &&
      /^(?:\d{10}|\d{13})$/.test(String(at))
    ) {
      yield {
        ...item,
        timestamp: String(at).length === 10 ? Number(at) * 1000 : Number(at),
      };
    } else yield item;
  }
}

// Sender, recipient and timestamp are validated by the shared Meta adapter.
export function metaPostback(
  item: any,
  accountId: string,
  object: 'page' | 'instagram'
): DirectMessageEvent | undefined {
  const correspondentId = String(item.sender.id);
  if (
    item.message ||
    accountId !== String(item.recipient.id) ||
    correspondentId === accountId
  )
    return;
  const { postback, timestamp } = item;
  const text = field(postback.title);
  const postbackPayload = field(postback.payload);
  const platformMessageId = field(postback.mid);
  if (!text && !postbackPayload) return;
  if (
    postback.mid != null &&
    (!platformMessageId || platformMessageId.length > 512)
  )
    return;
  // Messenger attaches this referral *inside* a postback when a person
  // enters a conversation and clicks a CTA. Titles and payloads are
  // merchant-defined. A standalone referral is just a visit.
  const entry = postback.referral;
  const startsConversation =
    object === 'page' &&
    entry?.type === 'OPEN_THREAD' &&
    ['SHORTLINK', 'SHORT-URL', 'ADS', 'QR_CODE', 'WELCOME_SCREEN'].includes(
      entry.source
    );
  return {
    accountId,
    correspondentId,
    direction: 'inbound',
    type: 'postback',
    occurredAt: new Date(timestamp),
    text,
    postbackPayload,
    adId: adReference(entry),
    ...(referralSource(entry) &&
      !adReference(entry) && { display: { source: referralSource(entry) } }),
    postbackAction: startsConversation ? 'getStarted' : undefined,
    platformMessageId,
    eventKey: platformMessageId
      ? undefined
      : createHash('sha256')
          .update(
            JSON.stringify([
              'postback',
              accountId,
              correspondentId,
              timestamp,
              text,
              postbackPayload,
              field(entry?.type),
              field(entry?.source),
              field(entry?.ref),
              field(entry?.ad_id),
            ])
          )
          .digest('hex'),
  };
}
