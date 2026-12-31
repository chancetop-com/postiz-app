import {
  inboundAttachmentName,
  mediaDimensions,
} from '@gitroom/helpers/utils/direct-message.files';
import type { DirectMessageAttachmentEvent } from './direct-message-content';

export function isMetaCdnHost(host: string) {
  return (
    /(^|\.)(fbcdn\.net|cdninstagram\.com|fbsbx\.com)$/i.test(host) ||
    host === 'lookaside.instagram.com' ||
    host === 'lookaside.facebook.com'
  );
}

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
    (isMetaCdnHost(url.hostname) ||
      /(^|\.)(facebook\.com|instagram\.com)$/.test(url.hostname))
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
    isMetaCdnHost(url.hostname) &&
    !Array.from(url.searchParams.keys()).some((key) =>
      /^(token|oauth_token|refresh_token|client_secret)$/i.test(key)
    )
  );
}

export function metaList(value: any): any[] {
  return Array.isArray(value)
    ? value
    : Array.isArray(value?.data)
    ? value.data
    : [];
}

export function metaStory(message: any) {
  const reply = message?.reply_to?.story ?? message?.story?.reply_to;
  if (reply) return { kind: 'reply' as const, id: reply.id, url: reply.url };
  const item = metaList(message?.attachments).find((a) =>
    ['story', 'story_mention', 'ig_story'].includes(a?.type)
  );
  if (
    (!item && !message?.story) ||
    isRestrictedShare(item) ||
    isRestrictedShare(message?.story)
  )
    return;
  return {
    kind:
      item?.type === 'story_mention'
        ? ('mention' as const)
        : ('story' as const),
    id: message.story?.id ?? item?.payload?.id ?? item?.id,
    url: message.story?.url ?? item?.payload?.url ?? item?.url,
  };
}

export function isRestrictedShare(item: any) {
  return !!(
    item?.type === 'ephemeral' ||
    item?.is_ephemeral ||
    item?.payload?.is_ephemeral ||
    item?.is_private ||
    item?.is_deleted ||
    item?.payload?.is_private ||
    item?.payload?.is_deleted
  );
}

export function metaStickerId(item: any) {
  return item?.payload?.sticker_id ?? item?.image_data?.sticker_id;
}

export function isMetaSticker(item: any) {
  return (
    item?.type === 'sticker' ||
    !!metaStickerId(item) ||
    item?.image_data?.render_as_sticker === true
  );
}

// Exclude unflagged copies of the same private asset before parsing cards,
// missing placeholders or file downloads. A deleted copy alone does not
// revoke other attachments which happen to reuse its CDN URL.
export function safeMetaMedia(message: any) {
  const items = metaList(message?.attachments);
  const restricted = [...items, ...metaList(message?.shares)].filter(
    isRestrictedShare
  );
  if (!restricted.length) return message;
  const id = (item: any) => item?.id ?? item?.payload?.id;
  const blockedIds = new Set(restricted.map(id).filter(Boolean).map(String));
  const urls = (item: any) =>
    [
      item?.url,
      item?.payload?.url,
      item?.image_data?.url,
      item?.image_data?.animated_gif_url,
      item?.video_data?.url,
      item?.audio_data?.url,
      item?.file_url,
      item?.media_url,
    ].filter(Boolean);
  const blockedUrls = new Set(
    restricted
      .filter(
        (item) =>
          item.type === 'ephemeral' ||
          item.is_private ||
          item.is_ephemeral ||
          item.payload?.is_private ||
          item.payload?.is_ephemeral
      )
      .flatMap(urls)
  );
  const blocked = (item: any) =>
    blockedIds.has(String(id(item))) ||
    urls(item).some((url) => blockedUrls.has(url));
  return {
    ...message,
    sticker: blockedUrls.has(message.sticker) ? undefined : message.sticker,
    attachments: items.map((item) => {
      if (!item || isRestrictedShare(item)) return item;
      const media =
        item.payload?.template_type === 'media' &&
        metaList(item.payload.elements)[0];
      return blocked(item) || (media && blocked(media))
        ? { ...item, is_private: true }
        : item;
    }),
  };
}

// Webhooks carry typed payloads, Graph reads expose nested data. Preserve
// provider ordinals across filtered items to deduplicate later deliveries.
export function metaMessageAttachments(
  message: any,
  instagram: boolean
): DirectMessageAttachmentEvent[] {
  // Some Story mentions include an image preview alongside the reference.
  if (
    (instagram && metaStory(message)) ||
    message?.is_ephemeral ||
    message?.is_private
  )
    return [];
  const items = metaList(message?.attachments);
  const attachments: DirectMessageAttachmentEvent[] = [];
  const stickers = new Set<string>();
  const stickerUrls = new Set<string>();
  items.forEach((item, ordinal) => {
    if (!item || isRestrictedShare(item)) return;
    // A media template has one media element. Never construct a URL from
    // an attachment ID or use a CTA destination as the asset.
    if (item.type === 'template' && item.payload?.template_type === 'media') {
      const [element] = metaList(item.payload.elements);
      const url = element?.url ?? element?.media_url;
      if (
        !element ||
        isRestrictedShare(element) ||
        !['image', 'video'].includes(element.media_type) ||
        !directMetaMedia(instagram ? 'instagram' : 'facebook', url)
      )
        return;
      attachments.push({ ordinal, kind: element.media_type, sourceUrl: url });
      return;
    }
    const generic = instagram && item.type === 'media';
    const shared = ['post', 'ig_post', 'share', 'reel', 'ig_reel'].includes(
      item.type
    );
    if (
      item.type &&
      !shared &&
      !generic &&
      !['sticker', 'image', 'video', 'audio', 'file'].includes(item.type)
    )
      return;
    const direct = !shared && item.payload?.url;
    const imageUrl = metaAttachmentUrl(item.image_data?.animated_gif_url)
      ? item.image_data.animated_gif_url
      : item.image_data?.url;
    const kind = direct
      ? generic
        ? 'file'
        : item.type === 'sticker'
        ? 'image'
        : item.type
      : imageUrl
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
      imageUrl ||
      item.video_data?.url ||
      item.audio_data?.url ||
      item.file_url;
    if (!kind || !metaAttachmentUrl(sourceUrl)) return;
    const stickerId = metaStickerId(item) ?? message.sticker_id;
    if (isMetaSticker(item) || message.sticker_id) {
      stickerUrls.add(sourceUrl);
      const id = String(stickerId ?? sourceUrl);
      if (stickers.has(id)) return;
      stickers.add(id);
    }
    const visual = kind === 'image' || kind === 'video';
    const data = kind === 'video' ? item.video_data : item.image_data;
    const animated =
      kind === 'image' &&
      (metaAttachmentUrl(data?.animated_gif_url) ||
        metaAttachmentUrl(data?.animated_gif_preview_url));
    const provider = instagram ? 'instagram' : 'facebook';
    const previewUrl =
      visual && directMetaMedia(provider, sourceUrl)
        ? [
            animated && data?.animated_gif_preview_url,
            data?.preview_url,
            data?.thumbnail_url,
            item.payload?.preview_url,
            item.payload?.thumbnail_url,
          ].find((url) => url !== sourceUrl && directMetaMedia(provider, url))
        : undefined;
    const name = inboundAttachmentName(
      item.name ?? item.payload?.filename ?? item.payload?.file_name
    );
    attachments.push({
      ...(generic && { detectKind: true }),
      ...(kind === 'file' && name && { fileName: name }),
      kind,
      ordinal,
      sourceUrl,
      ...(visual && {
        ...mediaDimensions(item.payload),
        ...mediaDimensions(data),
      }),
      ...(animated && { animated: true }),
      ...(previewUrl && { previewUrl }),
    });
  });
  // Graph can return the sticker URL alone. Keep it behind the same
  // attachment read check as an image_data preview.
  if (
    !attachments.length &&
    !instagram &&
    directMetaMedia('facebook', message?.sticker)
  )
    attachments.push({ kind: 'image', ordinal: 0, sourceUrl: message.sticker });
  // A legacy image sibling can precede its sticker and omit sticker_id.
  // Collapse only the matching image URL, keeping other provider ordinals.
  if (!stickerUrls.size) return attachments;
  const seen = new Set<string>();
  return attachments.filter(({ kind, sourceUrl }) => {
    if (kind !== 'image' || !stickerUrls.has(sourceUrl)) return true;
    if (seen.has(sourceUrl)) return false;
    seen.add(sourceUrl);
    return true;
  });
}
