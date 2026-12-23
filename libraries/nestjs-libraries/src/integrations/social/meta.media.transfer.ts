import { metaAttachmentUrl } from './meta.media';
import { ssrfSafeDispatcher } from '../../dtos/webhooks/ssrf.safe.dispatcher';
import { isSafePublicHttpsUrl } from '../../dtos/webhooks/webhook.url.validator';

export async function fetchMetaAttachment(
  url: string | null,
  signal: AbortSignal
) {
  if (!url) return;
  if (!metaAttachmentUrl(url) || !(await isSafePublicHttpsUrl(url)))
    throw Error('Unsafe attachment');
  const options = {
    dispatcher: ssrfSafeDispatcher,
    redirect: 'error' as const,
    signal,
  };
  return fetch(url, options);
}
