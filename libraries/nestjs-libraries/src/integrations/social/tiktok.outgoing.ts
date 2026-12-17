import { isTikTokPostCursor } from '@gitroom/helpers/utils/direct-message.files';
import { isTikTokThrottle } from './tiktok.messaging';
import { MediaThrottle } from './media.throttle';
import type {
  DirectUpload,
  ImageTarget,
} from './social.integrations.interface';

export function tikTokBackoff(response: Response, code: number) {
  if (
    response.status !== 429 &&
    !(response.status < 500 && isTikTokThrottle(code))
  )
    return;
  const delay = response.headers.get('retry-after') ?? '';
  const until = /^\d+$/.test(delay)
    ? Date.now() + Number(delay) * 1000
    : Date.parse(delay);
  return new Date(
    Number.isFinite(until) && until > Date.now() && until < 8.64e15
      ? until
      : Date.now() + 300000
  );
}

async function data(response: Response) {
  const body = await response.json().catch(() => null);
  const until = tikTokBackoff(response, body?.code);
  if (until) throw new MediaThrottle(until);
  if (!response.ok || body?.code !== 0) throw Error('TikTok request failed');
  return body.data;
}

export async function checkTikTokImage(baseUrl: string, target: ImageTarget) {
  const query = new URLSearchParams({
    business_id: target.accountId,
    conversation_id: target.recipientId,
    conversation_type: target.conversationType,
    capability_types: JSON.stringify(['IMAGE_SEND']),
  });
  const result = await data(
    await fetch(baseUrl + '/business/message/capabilities/get/?' + query, {
      headers: { 'Access-Token': target.token },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
  );
  const matches = result?.capability_infos?.filter(
    (entry: { capability_type?: string }) =>
      entry?.capability_type === 'IMAGE_SEND'
  );
  return matches?.length === 1 &&
    typeof matches[0].capability_result === 'boolean'
    ? (matches[0].capability_result as boolean)
    : null;
}

export async function uploadTikTokImage(
  baseUrl: string,
  { accountId, token, file, kind }: DirectUpload
) {
  if (kind !== 'image') throw Error('Unsupported TikTok attachment');
  const form = new FormData();
  form.append('business_id', accountId);
  form.append('media_type', 'IMAGE');
  form.append(
    'file',
    file,
    file.type === 'image/png' ? 'attachment.png' : 'attachment.jpg'
  );
  const result = await data(
    await fetch(baseUrl + '/business/message/media/upload/', {
      method: 'POST',
      headers: { 'Access-Token': token },
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
    })
  );
  const id = result?.media_id;
  if (
    typeof id !== 'string' ||
    !id ||
    id.trim() !== id ||
    id.length > 512 ||
    /[\u0000\uD800-\uDFFF]/u.test(id)
  )
    throw Error('Missing TikTok media ID');
  return id;
}

// Scope both the picker and the send-time ownership check to the bound
// account. Never accept an arbitrary share URL or round a 64-bit item ID.
export async function tikTokPosts(
  baseUrl: string,
  accountId: string,
  token: string,
  cursor?: string
) {
  const query = new URLSearchParams({
    business_id: accountId,
    fields: JSON.stringify(['item_id', 'caption', 'create_time']),
    max_count: '20',
    ...(cursor && { cursor }),
  });
  const result = await data(
    await fetch(baseUrl + '/business/video/list/?' + query, {
      headers: { 'Access-Token': token },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
  );
  if (!Array.isArray(result?.videos)) throw Error('TikTok list unavailable');
  const posts: { id: string; title: string; publishedAt?: string }[] = [];
  for (const video of result.videos) {
    const item = video?.item_id;
    if (typeof item !== 'string' || !/^[1-9]\d{0,19}$/.test(item)) continue;
    const caption =
      typeof video.caption === 'string'
        ? video.caption.replace(/[\u0000\uD800-\uDFFF]/gu, '').trim()
        : '';
    const seconds = Number(video.create_time);
    posts.push({
      id: item,
      title: Array.from(caption).slice(0, 160).join('') || item,
      ...(Number.isSafeInteger(seconds) &&
        seconds > 0 &&
        seconds <= 8640000000000 && {
          publishedAt: new Date(seconds * 1000).toISOString(),
        }),
    });
  }
  if (!result.has_more) return { posts };
  // A short (or even empty) page can still have more results. Only follow a
  // valid, strictly older timestamp so a broken response cannot loop.
  const next = String(result.cursor);
  if (!isTikTokPostCursor(next) || (cursor && Number(next) >= Number(cursor)))
    throw Error('Invalid TikTok cursor');
  return { posts, cursor: next };
}
