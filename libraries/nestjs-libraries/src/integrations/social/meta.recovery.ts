import { supportsConversationFolders } from '@gitroom/helpers/utils/direct-message-recovery';
import { Logger } from '@nestjs/common';
import { providerReset } from './provider-reset';
import type { Integration } from '@prisma/client';
import {
  RecoveryError,
  type DirectMessageEvent,
  type InboxEvent,
  type RecoveryProvider,
} from './social.integrations.interface';

function validKey(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 512 ||
    value.includes(',') ||
    value.includes('\0') ||
    value === '..' ||
    value === '.'
  )
    return false;
  return true;
}

function key(value: unknown) {
  if (!validKey(value)) throw Error('Invalid Graph identifier');
  return value;
}

function reportSkipped(kind: 'summary' | 'message', count: number) {
  if (count > 0)
    Logger.warn({
      operation: 'directMessageSync',
      reason: 'invalid_' + kind,
      count,
    });
}

export function metaRecovery(
  channel: Integration,
  version: string,
  normalize: (payload: unknown) => InboxEvent[],
  current: () => Promise<void>
): RecoveryProvider {
  const account = channel.internalId;
  const linked = channel.providerIdentifier === 'instagram';
  const standalone = channel.providerIdentifier === 'instagram-standalone';
  const instagram = standalone || linked;
  const grouped = supportsConversationFolders(channel.providerIdentifier);
  const host = standalone ? 'graph.instagram.com' : 'graph.facebook.com';
  const graph = 'https://' + host + '/' + version + '/';
  const token = linked ? channel.token.split('___')[0] : channel.token;
  let owner = linked ? undefined : standalone ? 'me' : key(account);
  const attachmentFields = [
    'audio_data',
    'generic_template',
    ...(!instagram ? ['appointment_booking'] : []),
  ];
  const shareFields = ['link'];
  const messageFields = [instagram ? 'is_unsupported' : 'sticker', 'reply_to'];
  const optional = new Set([
    ...attachmentFields,
    ...shareFields,
    ...messageFields,
  ]);
  function details() {
    const extra = (fields: string[]) =>
      fields
        .filter((field) => optional.has(field))
        .map((name) => ',' + name)
        .join('');
    return (
      'id,created_time,from,to,message,' +
      'attachments{id,name,image_data,video_data,file_url' +
      extra(attachmentFields) +
      '},' +
      'shares{id,name,description' +
      extra(shareFields) +
      ',type,url}' +
      (instagram ? ',story' : '') +
      extra(messageFields)
    );
  }
  async function read(
    path: string,
    query: Record<string, string>,
    singleMessage = false
  ): Promise<any> {
    await current();
    const response = await fetch(
      graph + path + '?' + new URLSearchParams(query),
      {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      }
    );
    const limited = () =>
      new RecoveryError('throttled', providerReset(response.headers, account));
    if (response.status === 429) throw limited();
    const data = await response.json();
    const isLimited = (code: number) =>
      [4, 17, 32, 341, 613, 80001, 80002, 80006].includes(code);
    if (
      isLimited(data?.error?.code) ||
      (query.ids &&
        query.ids.split(',').some((id) => isLimited(data?.[id]?.error?.code)))
    )
      throw limited();
    if (query.after && data?.error?.code === 100)
      throw new RecoveryError('cursor');
    // An individual object can disappear after Graph listed it. Never
    // suppress an authorization failure, a throttle or a transient error.
    if (
      singleMessage &&
      response.status === 400 &&
      data?.error?.code === 100 &&
      data.error.error_subcode === 33
    )
      return null;
    // Some Graph hosts reject the entire selection for one unknown field.
    // Drop only the named optional field, at most once per field per provider.
    if (
      query.fields === details() &&
      response.status === 400 &&
      data?.error?.code === 100
    ) {
      const field = /\bfield\s+['"(\x60]*([a-z_]+)\b/i.exec(
        data.error.message
      )?.[1];
      if (field && optional.delete(field))
        return read(path, { ...query, fields: details() }, singleMessage);
    }
    if (!response.ok || data?.error) throw Error('Graph read unavailable');
    return data;
  }
  const platform = instagram ? 'instagram' : 'messenger';
  async function conversations(query: Record<string, string>) {
    if (!owner) {
      const page = await read('me', {
        fields: 'id,instagram_business_account',
      });
      if (
        !/^\d+$/.test(page?.id) ||
        String(page?.instagram_business_account?.id) !== account
      )
        throw Error('Instagram link unavailable');
      owner = key(page.id);
    }
    return read(encodeURIComponent(owner) + '/conversations', {
      platform,
      ...query,
    });
  }
  return {
    // Instagram Login returns the same threads for every folder value.
    // 'inbox' is only the local checkpoint key for its unfiltered stream.
    folders: grouped ? ['inbox', 'requests', 'spam'] : ['inbox'],
    async resolve(correspondentId) {
      const page = await conversations({
        user_id: key(correspondentId),
        fields: 'id',
        limit: '2',
      });
      return page.data.length === 1 && !page.paging?.next
        ? key(page.data[0].id)
        : undefined;
    },
    async list(folder, cursor) {
      const result = await conversations({
        fields: 'id,updated_time',
        limit: '100',
        ...(grouped && { folder }),
        ...(cursor && { after: cursor }),
      });
      // Never persist or follow paging.next. It can contain credentials.
      const next = result.paging?.next
        ? result.paging.cursors?.after
        : undefined;
      if (
        result.paging?.next &&
        (typeof next !== 'string' ||
          !next ||
          next.length > 4096 ||
          next === cursor ||
          next.includes('://'))
      )
        throw Error('Invalid Graph page');
      if (!Array.isArray(result.data)) throw Error('Invalid Graph list');
      const summaries: { id: string; updatedAt: Date }[] = [];
      for (const item of result.data) {
        const updatedAt = new Date(item?.updated_time);
        if (
          validKey(item?.id) &&
          item.updated_time &&
          Number.isFinite(+updatedAt)
        )
          summaries.push({ id: item.id, updatedAt });
      }
      reportSkipped('summary', result.data.length - summaries.length);
      return { next, summaries };
    },
    async messages(thread) {
      const result = await read(encodeURIComponent(key(thread)), {
        fields: 'messages.limit(20){id,created_time}',
      });
      if (!Array.isArray(result.messages?.data))
        throw Error('Invalid Graph history');
      const items = result.messages.data.slice(0, 20);
      const ids = Array.from(
        new Set<string>(items.map((item: any) => item?.id).filter(validKey))
      );
      if (!ids.length) return [];
      const batch = await read('', {
        ids: ids.join(','),
        fields: details(),
      }).catch((error) => {
        if (error instanceof RecoveryError) throw error;
        return null;
      });
      const events: DirectMessageEvent[] = [];
      let unsupportedWithoutParticipants = 0;
      for (const id of ids) {
        const m =
          batch?.[id]?.id === id
            ? batch[id]
            : await read(encodeURIComponent(id), { fields: details() }, true);
        // An explicitly unsupported stub with no participants cannot be
        // attributed. Do not infer a sender or flag this as malformed data.
        if (
          m?.id === id &&
          m.is_unsupported === true &&
          !m.from?.id &&
          !m.to?.data?.length
        ) {
          unsupportedWithoutParticipants++;
          continue;
        }
        // A malformed delivery (notably an outgoing item with no recipient)
        // cannot be attributed. Keep its valid siblings and never invent a peer.
        if (
          m?.id !== id ||
          !m.from?.id ||
          !Array.isArray(m.to?.data) ||
          m.to.data.length !== 1 ||
          !m.to.data[0]?.id
        )
          continue;
        const sender = m.from;
        const recipient = m.to.data[0];
        const is_echo = String(sender?.id) === account;
        const [event] = normalize({
          object: instagram ? 'instagram' : 'page',
          entry: [
            {
              id: account,
              messaging: [
                {
                  sender,
                  recipient,
                  timestamp: Date.parse(m.created_time),
                  message: { ...m, mid: id, text: m.message, is_echo },
                },
              ],
            },
          ],
        });
        if (!event || 'targetId' in event) continue;
        const name = (is_echo ? recipient : sender).name;
        events.push({
          ...event,
          platformConversationId: thread,
          name:
            typeof name === 'string'
              ? name.split('\0').join('').slice(0, 256)
              : undefined,
        });
      }
      reportSkipped(
        'message',
        items.length - events.length - unsupportedWithoutParticipants
      );
      return events;
    },
  };
}
