import { providerReset } from './provider-reset';
import type { Integration } from '@prisma/client';
import { timer } from '@gitroom/helpers/utils/timer';
import { z } from 'zod';
import { tiktokReactions } from './direct.reactions';
import { tiktokMessageContent } from './direct-message-content';
import { isTikTokThrottle } from './tiktok.messaging';
import {
  type InboxEvent,
  type RecoveryProvider,
  RecoveryError,
} from './social.integrations.interface';

const id = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => !value.includes('\0'));
const timestamp = z.number().int().positive().max(253402300799999);
const summary = z.object({ conversation_id: id, update_time: timestamp });
const cursorValue = z.number().int().nonnegative().safe();
const checkpoint = z
  .array(
    z.object({
      type: z.enum(['SINGLE', 'STRANGER']),
      cursor: cursorValue.optional(),
    })
  )
  .min(1)
  .max(2);
const page = z.object({
  conversations: z.array(summary),
  has_more: z.boolean().optional(),
  cursor: cursorValue.optional(),
});
const participant = z.object({
  id,
  role: z.enum(['BUSINESS_ACCOUNT', 'PERSONAL_ACCOUNT']),
});
const profiles = z.array(participant.extend({ display_name: id.nullish() }));
const message = z
  .object({
    conversation_id: id,
    message_id: id,
    timestamp,
    from_user: participant,
    to_user: participant,
    sender: id.nullish(),
    recipient: id.nullish(),
    is_mutual_follow: z.boolean().nullish(),
    message_type: z.string().min(1),
  })
  .passthrough();

export function tiktokRecovery(
  channel: Integration,
  baseUrl: string,
  current: () => Promise<void>
): RecoveryProvider {
  const accountId = channel.internalId;
  let called = false;
  // SINGLE summaries remain authoritative even if the latest 20 messages are all inbound.
  const singles = new Set<string>();
  async function read(
    resource: 'conversation' | 'content',
    params: Record<string, string>
  ) {
    const query = new URLSearchParams({ business_id: accountId, ...params });
    if (called) await timer(100);
    await current();
    called = true;
    const response = await fetch(
      baseUrl + '/business/message/' + resource + '/list/?' + query,
      {
        headers: { 'Access-Token': channel.token },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      }
    );
    const limited = () =>
      new RecoveryError(
        'throttled',
        providerReset(response.headers, accountId)
      );
    if (response.status === 429) throw limited();
    const result = await response.json();
    if (isTikTokThrottle(result?.code)) throw limited();
    if (params.cursor && result?.code === 40002)
      throw new RecoveryError('cursor');
    if (!response.ok || result?.code !== 0)
      throw Error('TikTok read unavailable');
    return result.data;
  }
  return {
    folders: ['inbox'],
    async list(_folder, cursor, scanned) {
      // Both types share one durable stream. Alternate pages so neither
      // conversation type can exhaust the channel budget on its own.
      const pending = checkpoint.parse(
        cursor ? JSON.parse(cursor) : [{ type: 'SINGLE' }, { type: 'STRANGER' }]
      );
      const task = pending.shift()!;
      const remaining = 100 - scanned;
      if (remaining <= 0) return { summaries: [] };
      const result = page.parse(
        await read('conversation', {
          conversation_type: task.type,
          limit: String(Math.min(50, remaining)),
          ...(task.cursor !== undefined && { cursor: String(task.cursor) }),
        })
      );
      if (result.has_more) {
        if (result.cursor === undefined || result.cursor === task.cursor)
          throw Error('Invalid TikTok cursor');
        pending.push({ type: task.type, cursor: result.cursor });
      }
      if (task.type === 'SINGLE')
        for (const row of result.conversations)
          singles.add(row.conversation_id);
      const since = Date.now() - 90 * 86_400_000;
      const summaries = result.conversations
        .filter((row) => row.update_time >= since)
        .slice(0, remaining)
        .map((row) => ({
          id: row.conversation_id,
          updatedAt: new Date(row.update_time),
        }));
      return {
        summaries,
        next:
          pending.length && summaries.length < remaining
            ? JSON.stringify(pending)
            : undefined,
      };
    },
    async messages(thread) {
      const result = await read('content', { conversation_id: thread });
      const people = profiles.safeParse(result.participants);
      const events: InboxEvent[] = [];
      const latest = z
        .array(message)
        .parse(result.messages)
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-20);
      for (const item of latest) {
        const incoming = item.to_user.id === accountId;
        const business = incoming ? item.to_user : item.from_user;
        const person = incoming ? item.from_user : item.to_user;
        if (
          item.conversation_id !== thread ||
          business.id !== accountId ||
          business.role !== 'BUSINESS_ACCOUNT' ||
          person.role !== 'PERSONAL_ACCOUNT' ||
          person.id === accountId
        )
          throw Error('Invalid TikTok conversation');
        const content = tiktokMessageContent(item, item.message_type);
        if (!content) continue;
        const profile =
          people.success &&
          people.data.find(
            (row) => row.id === person.id && row.role === 'PERSONAL_ACCOUNT'
          );
        events.push({
          accountId,
          correspondentId: person.id,
          username: incoming ? item.sender : item.recipient,
          name: profile ? profile.display_name ?? undefined : undefined,
          tiktokSingle:
            !incoming ||
            singles.has(thread) ||
            item.conversation_type === 'SINGLE',
          mutualFollow: item.is_mutual_follow ?? undefined,
          platformConversationId: thread,
          platformMessageId: item.message_id,
          occurredAt: new Date(item.timestamp),
          direction: incoming ? 'inbound' : 'outbound',
          ...content,
        });
        events.push(
          ...tiktokReactions(
            item.reactions,
            {
              accountId,
              correspondentId: person.id,
              platformConversationId: thread,
            },
            { messageId: item.message_id }
          )
        );
      }
      return events;
    },
  };
}
