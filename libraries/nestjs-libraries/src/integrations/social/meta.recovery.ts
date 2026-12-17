import type { Integration } from '@prisma/client';
import {
  RecoveryError,
  type DirectMessageEvent,
  type InboxEvent,
  type RecoveryProvider,
} from './social.integrations.interface';

function key(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 512 ||
    value.includes(',') ||
    value.includes('\0') ||
    value === '..' ||
    value === '.'
  )
    throw Error('Invalid Graph identifier');
  return value;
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
  const host = standalone ? 'graph.instagram.com' : 'graph.facebook.com';
  const graph = 'https://' + host + '/' + version + '/';
  const token = linked ? channel.token.split('___')[0] : channel.token;
  let owner = linked ? undefined : standalone ? 'me' : key(account);
  async function read(path: string, query: Record<string, string>) {
    await current();
    const response = await fetch(
      graph + path + '?' + new URLSearchParams(query),
      {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      }
    );
    if (response.status === 429) throw new RecoveryError('throttled');
    const data = await response.json();
    if ([4, 17, 32, 341, 613, 80006].includes(data?.error?.code))
      throw new RecoveryError('throttled');
    if (query.after && data?.error?.code === 100)
      throw new RecoveryError('cursor');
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
    folders: ['inbox', 'requests', 'spam'],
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
        folder,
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
      return {
        next,
        summaries: result.data.map((item: any) => {
          const updatedAt = new Date(item.updated_time);
          if (!Number.isFinite(+updatedAt)) throw Error('Invalid update time');
          return { id: key(item.id), updatedAt };
        }),
      };
    },
    async messages(thread) {
      const result = await read(encodeURIComponent(key(thread)), {
        fields: 'messages.limit(20){id,created_time}',
      });
      const ids: string[] = result.messages.data
        .slice(0, 20)
        .map((item: any) => key(item.id));
      if (!ids.length) return [];
      const fields =
        'id,created_time,from,to,message,attachments{id,name,image_data,video_data,file_url},shares{id,name,description,type,url}' +
        (instagram ? ',story' : '');
      const batch = await read('', { ids: ids.join(','), fields }).catch(
        (error) => {
          if (error instanceof RecoveryError) throw error;
          return null;
        }
      );
      const events: DirectMessageEvent[] = [];
      for (const id of ids) {
        if ([4, 17, 32, 341, 613, 80006].includes(batch?.[id]?.error?.code))
          throw new RecoveryError('throttled');
        const m =
          batch?.[id]?.id === id
            ? batch[id]
            : await read(encodeURIComponent(id), { fields });
        if (m?.id !== id || m.to?.data?.length !== 1)
          throw Error('Invalid Graph message');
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
        if (!event || 'targetId' in event) throw Error('Invalid conversation');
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
      return events;
    },
  };
}
