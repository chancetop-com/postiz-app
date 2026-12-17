import { META_GRAPH_API_VERSION } from './facebook.provider';
import { metaMessageAttachments, metaAttachmentUrl } from './meta.media';
import type { DirectMessageAttachment } from '@prisma/client';
import { ssrfSafeDispatcher } from '../../dtos/webhooks/ssrf.safe.dispatcher';
import { isSafePublicHttpsUrl } from '../../dtos/webhooks/webhook.url.validator';

async function download(url: string, signal: AbortSignal) {
  if (!metaAttachmentUrl(url) || !(await isSafePublicHttpsUrl(url)))
    throw Error('Unsafe attachment');
  const options = {
    dispatcher: ssrfSafeDispatcher,
    redirect: 'error' as const,
    signal,
  };
  return fetch(url, options);
}

// Only the fixed Graph origin receives authorization. Even a Meta CDN
// redirect cannot move the token into a second request.
export async function fetchMetaAttachment(
  item: DirectMessageAttachment & {
    message: { platformMessageId: string | null };
    provider: string;
    token: string;
  },
  signal: AbortSignal
) {
  const original = item.sourceUrl
    ? await download(item.sourceUrl, signal)
    : undefined;
  if (original && ![401, 403, 404, 410].includes(original.status))
    return original;
  await original?.body?.cancel();
  const mid = item.message.platformMessageId;
  if (!mid) {
    if (original?.status === 410) return;
    throw Error('Source unavailable');
  }
  const standalone = item.provider === 'instagram-standalone';
  const host = standalone ? 'graph.instagram.com' : 'graph.facebook.com';
  const token = standalone ? item.token : item.token.split('___')[0];
  const response = await fetch(
    'https://' +
      host +
      '/' +
      META_GRAPH_API_VERSION +
      '/' +
      encodeURIComponent(mid) +
      '?fields=id,attachments{id,image_data,video_data,file_url}' +
      (item.provider !== 'facebook' ? ',story' : ''),
    { headers: { authorization: 'Bearer ' + token }, redirect: 'error', signal }
  );
  if (response.status === 410) return;
  if (!response.ok) throw Error('Renewal unavailable');
  const message = await response.json();
  if (message?.id !== mid || message.error) throw Error('Renewal unavailable');
  const fresh = metaMessageAttachments(
    message,
    item.provider !== 'facebook'
  ).find((value) => value.ordinal === item.ordinal && value.kind === item.kind);
  if (!fresh?.sourceUrl) {
    if (message.is_deleted === true) return;
    throw Error('Attachment missing');
  }
  return download(fresh.sourceUrl, signal);
}
