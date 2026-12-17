import type { DirectMessageAttachment } from '@prisma/client';
import { createHash } from 'node:crypto';
import { ioRedis } from '../../redis/redis.service';
import { isTikTokThrottle } from './tiktok.messaging';
import { ssrfSafeDispatcher } from '../../dtos/webhooks/ssrf.safe.dispatcher';
import { isSafePublicHttpsUrl } from '../../dtos/webhooks/webhook.url.validator';

const endpoint =
  'https://business-api.tiktok.com/open_api/v1.3/business/message/media/download/';

type TikTokAttachment = DirectMessageAttachment & {
  token: string;
  accountId: string;
  message: {
    platformMessageId: string | null;
    conversation: { platformConversationId: string | null; accountId: string };
  };
};

// A worker handling a different file for this account must see the same
// deadline. Concurrent throttles can lengthen the wait, never shorten it.
async function throttle(key: string, response: Response): Promise<never> {
  if (!response.bodyUsed) await response.body?.cancel();
  const retry = response.headers.get('retry-after') ?? '';
  const now = Date.now();
  const requested = /^\d+$/.test(retry)
    ? Number(retry) * 1000
    : Date.parse(retry) - now;
  const delay =
    Number.isSafeInteger(requested) && requested > 0 ? requested : 300000;
  const until = now + delay;
  if (ioRedis.eval) {
    await ioRedis.eval(
      `if tonumber(redis.call('GET', KEYS[1]) or '0') < tonumber(ARGV[1]) then
        redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
      end`,
      1,
      key,
      until,
      delay
    );
  } else if (!(Number(await ioRedis.get(key)) >= until)) {
    await ioRedis.set(key, until, 'PXAT', until);
  }
  throw Error('TikTok media throttled');
}

export async function fetchTikTokAttachment(
  item: TikTokAttachment,
  signal: AbortSignal,
  current: () => Promise<boolean>
) {
  const { accountId, token, message, mediaId, kind } = item;
  const { platformMessageId, conversation } = message;
  if (
    !platformMessageId ||
    !conversation.platformConversationId ||
    conversation.accountId !== accountId ||
    !mediaId ||
    (kind !== 'image' && kind !== 'video')
  )
    throw Error('Missing TikTok attachment reference');
  const key =
    'dm:tiktok:media:' + createHash('sha256').update(accountId).digest('hex');
  if (Number(await ioRedis.get(key)) > Date.now())
    throw Error('TikTok media throttled');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Access-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_id: accountId,
      conversation_id: conversation.platformConversationId,
      message_id: platformMessageId,
      media_id: mediaId,
      media_type: kind.toUpperCase(),
    }),
    redirect: 'error',
    signal,
  });
  if (response.status === 429) return throttle(key, response);
  if (!response.ok) {
    await response.body?.cancel();
    // Gone at the exchange means the reference is lost. Gone at the CDN
    // only invalidates this temporary URL. Each activity retry gets a new one.
    if (response.status === 410) return;
    throw Error('TikTok exchange unavailable');
  }
  const result = await response.json();
  if (isTikTokThrottle(result?.code)) return throttle(key, response);
  const source = result?.code === 0 && result.data?.download_url;
  if (typeof source !== 'string') throw Error('TikTok exchange unavailable');
  // The second request carries a credential too. Never use a URL from the
  // message or follow redirects, even between approved hosts.
  const url = new URL(source);
  if (
    url.username ||
    url.password ||
    url.port ||
    [...url.searchParams].some(
      ([name, value]) => /^access[-_]token$/i.test(name) || value === token
    ) ||
    !(
      url.hostname === 'business-api.tiktok.com' ||
      url.hostname.endsWith('.tiktokcdn.com')
    ) ||
    !(await isSafePublicHttpsUrl(source))
  )
    throw Error('Unsafe attachment');
  if (!(await current())) throw Error('TikTok access changed');
  const options = {
    headers: { 'x-user': token },
    redirect: 'error' as const,
    dispatcher: ssrfSafeDispatcher,
    signal,
  };
  const download = await fetch(source, options);
  if (download.status === 429) return throttle(key, download);
  return download;
}
