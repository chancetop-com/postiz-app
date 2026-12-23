import type { DirectMessageAttachmentEvent } from './direct-message-content';

export function metaAttachmentUrl(raw: unknown): raw is string {
  if (
    typeof raw !== 'string' ||
    raw.length > 8192 ||
    raw.includes('\0') ||
    !URL.canParse(raw)
  )
    return false;
  const url = new URL(raw);
  return (
    url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    !url.password &&
    !Array.from(url.searchParams.keys()).some((key) =>
      /^(access_token|authorization|appsecret_proof)$/i.test(key)
    ) &&
    /(^|\.)(fbcdn\.net|cdninstagram\.com|facebook\.com|instagram\.com|fbsbx\.com)$/.test(
      url.hostname
    )
  );
}

// Never expose an API endpoint or a URL carrying Graph credentials as a
// browser source. Signed CDN links stay behind the per-attachment read check.
export function directMetaMedia(
  provider: string,
  source: unknown
): source is string {
  if (
    !['facebook', 'instagram', 'instagram-standalone'].includes(provider) ||
    !metaAttachmentUrl(source)
  )
    return false;
  const url = new URL(source);
  return (
    (/(\.|^)(fbcdn\.net|cdninstagram\.com|fbsbx\.com)$/.test(url.hostname) ||
      ['lookaside.instagram.com', 'lookaside.facebook.com'].includes(
        url.hostname
      )) &&
    !Array.from(url.searchParams.keys()).some((key) =>
      /^(token|oauth_token|refresh_token|client_secret)$/i.test(key)
    )
  );
}

// Webhooks carry typed payloads, Graph reads expose nested data. Preserve
// provider ordinals across filtered items to deduplicate later deliveries.
export function metaMessageAttachments(
  message: any,
  instagram: boolean
): DirectMessageAttachmentEvent[] {
  if (instagram && (message?.reply_to?.story || message?.story)) return [];
  const items = message?.attachments?.data ?? message?.attachments;
  if (!Array.isArray(items)) return [];
  // Some Story mentions include an image preview alongside the reference.
  if (
    instagram &&
    items.some((item) =>
      ['story', 'story_mention', 'ig_story'].includes(item?.type)
    )
  )
    return [];
  const attachments: DirectMessageAttachmentEvent[] = [];
  const stickers = new Set<string>();
  items.forEach((item, ordinal) => {
    if (!item || item.payload?.is_private || item.payload?.is_deleted) return;
    const shared = ['post', 'ig_post', 'share', 'reel', 'ig_reel'].includes(
      item.type
    );
    if (
      item.type &&
      !shared &&
      !['sticker', 'image', 'video', 'audio', 'file'].includes(item.type)
    )
      return;
    const direct = !shared && item.payload?.url;
    const kind = direct
      ? item.type === 'sticker'
        ? 'image'
        : item.type
      : item.image_data?.url
      ? 'image'
      : item.video_data?.url
      ? 'video'
      : item.audio_data?.url
      ? 'audio'
      : item.file_url
      ? 'file'
      : undefined;
    const sourceUrl =
      direct ||
      item.image_data?.url ||
      item.video_data?.url ||
      item.audio_data?.url ||
      item.file_url;
    if (!kind || !metaAttachmentUrl(sourceUrl)) return;
    if (
      item.type === 'sticker' ||
      item.payload?.sticker_id ||
      message.sticker_id
    ) {
      const id = String(
        item.payload?.sticker_id ?? message.sticker_id ?? sourceUrl
      );
      if (stickers.has(id)) return;
      stickers.add(id);
    }
    attachments.push({ kind, ordinal, sourceUrl });
  });
  return attachments;
}
