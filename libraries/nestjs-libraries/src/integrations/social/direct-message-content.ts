import { mediaDimensions } from '@gitroom/helpers/utils/direct-message.files';
import { templateUrl } from '@gitroom/helpers/utils/message.template';
import {
  isMetaCdnHost,
  isMetaSticker,
  isRestrictedShare,
  metaAttachmentUrl,
  metaList as list,
  metaMessageAttachments,
  metaStickerId,
  metaStory,
} from './meta.media';
import type { DirectAttachmentKind, DirectMessageType } from '@prisma/client';

export type MessageCard = {
  kind: 'qa' | 'card' | 'product' | 'post' | 'reel' | 'link' | 'location';
  title?: string;
  subtitle?: string;
  imageUrl?: string;
  // Existing archives and reply-only actions contain just a label.
  buttons?: (string | { title: string; url: string })[];
  url?: string;
  unavailable?: boolean;
  // An explicit private/deleted flag must survive less detailed replays.
  restricted?: true;
};

export type MessagePreviewType = DirectMessageType | 'story';

export type MessageDisplay = {
  storyKind?: 'reply' | 'mention' | 'story';
  cards?: MessageCard[];
  automation?: string;
  marketing?: boolean;
  stickerUrl?: string;
};

export interface DirectMessageAttachmentEvent {
  ordinal: number;
  kind: DirectAttachmentKind;
  sourceUrl?: string;
  mediaId?: string;
  width?: number;
  height?: number;
  previewUrl?: string;
  animated?: boolean;
}

export interface MessageContent {
  attachments?: DirectMessageAttachmentEvent[];
  type: DirectMessageType;
  text?: string;
  display?: MessageDisplay;
  stickerId?: string;
  replyToId?: string;
  storyId?: string;
  storyUrl?: string;
}

function clean(value: unknown) {
  return typeof value === 'string'
    ? value.replace(/[\u0000\uD800-\uDFFF]/gu, '') || undefined
    : undefined;
}

function reference(value: unknown) {
  const id = Number.isSafeInteger(value) ? String(value) : clean(value);
  return id && id.length <= 512 ? id : undefined;
}

function https(value: unknown) {
  const raw = clean(value);
  if (!raw || raw.length > 8192 || !URL.canParse(raw)) return;
  const url = new URL(raw);
  if (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !Array.from(url.searchParams.keys()).some((key) =>
      /^(access_token|authorization|appsecret_proof|token|oauth_token|refresh_token|client_secret)$/i.test(
        key
      )
    )
  )
    return raw;
}

function nonCdnHttps(...values: unknown[]) {
  for (const value of values) {
    const url = https(value);
    if (url && !isMetaCdnHost(new URL(url).hostname)) return url;
  }
}

function tiktokImageUrl(value: unknown) {
  const url = https(value);
  if (!url) return;
  const parsed = new URL(url);
  return !parsed.port &&
    /(^|\.)tiktokcdn(-us|-eu)?\.com$/i.test(parsed.hostname)
    ? url
    : undefined;
}

export function metaImageUrl(value: unknown) {
  return metaAttachmentUrl(value) ? https(value) : undefined;
}

const caption = (value: unknown) =>
  clean(value)
    ?.slice(0, 640)
    .replace(/[\uD800-\uDFFF]/gu, '');

function webAction(action: any) {
  if (action?.type && action.type !== 'web_url') return;
  const parsed = templateUrl.safeParse(action?.url);
  return parsed.success ? nonCdnHttps(parsed.data) : undefined;
}

// Keep only visible fields. In particular do not retain postback payloads,
// temporary attachment URLs or the surrounding provider object.
function templateCard(kind: MessageCard['kind'], element: any): MessageCard {
  const title = caption(element?.title ?? element?.text ?? element?.name);
  const subtitle = caption(element?.subtitle ?? element?.description);
  const buttons = list(element?.buttons)
    .slice(0, 3)
    .flatMap<string | { title: string; url: string }>((button) => {
      const label = caption(button?.title ?? button?.text);
      if (!label) return [];
      // TikTok QA links are replies. Neither IDs nor payloads are destinations.
      const url = kind !== 'qa' && webAction(button);
      return url ? [{ title: label, url }] : [label];
    });
  const url = kind !== 'qa' && webAction(element?.default_action);
  const parsedImage =
    kind !== 'qa' ? templateUrl.safeParse(element?.image_url) : undefined;
  const imageUrl = parsedImage?.success
    ? nonCdnHttps(parsedImage.data)
    : undefined;
  return {
    kind,
    title,
    subtitle,
    ...(imageUrl && { imageUrl }),
    ...(url && { url }),
    buttons,
    ...(!title &&
      !subtitle &&
      !imageUrl &&
      !buttons.length && {
        unavailable: true,
      }),
  };
}

function metaCards(attachment: any): MessageCard[] {
  const payload = attachment?.payload;
  const title = caption(
    payload?.title ?? attachment?.title ?? attachment?.name
  );
  if (
    attachment?.generic_template &&
    typeof attachment.generic_template === 'object'
  ) {
    const generic = attachment.generic_template;
    const elements = list(generic.elements);
    return (elements.length ? elements : [generic])
      .slice(0, 10)
      .map((item) => templateCard('card', item));
  }
  switch (attachment?.type) {
    case 'template': {
      const elements = list(
        payload?.product?.elements ??
          payload?.generic?.elements ??
          payload?.elements
      );
      const fallback =
        payload?.generic && typeof payload.generic === 'object'
          ? payload.generic
          : payload;
      return (elements.length ? elements : [fallback])
        .slice(0, 10)
        .map((item) =>
          templateCard(
            payload?.product || payload?.template_type === 'product'
              ? 'product'
              : 'card',
            item
          )
        );
    }
    case 'location': {
      const lat = payload?.coordinates?.lat;
      const lng = payload?.coordinates?.long;
      const validCoords =
        typeof lat === 'number' &&
        Number.isFinite(lat) &&
        lat >= -90 &&
        lat <= 90 &&
        typeof lng === 'number' &&
        Number.isFinite(lng) &&
        lng >= -180 &&
        lng <= 180;
      const subtitle =
        (validCoords ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : undefined) ??
        caption(payload?.subtitle ?? attachment?.description);
      const url =
        nonCdnHttps(attachment.url, payload?.url) ??
        (validCoords
          ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
          : undefined);
      return [
        {
          kind: 'location',
          title,
          subtitle,
          url,
          ...(!title && !subtitle && !url && { unavailable: true }),
        },
      ];
    }
    case 'link':
    case 'fallback': {
      if (isRestrictedShare(attachment))
        return [{ kind: 'link', unavailable: true, restricted: true }];
      const url = nonCdnHttps(attachment.url, payload?.url, attachment?.link);
      return [
        {
          kind: 'link',
          title,
          url,
          ...(!url && !title && { unavailable: true }),
        },
      ];
    }
    case 'share':
    case 'post':
    case 'ig_post':
    case 'reel':
    case 'ig_reel': {
      const kind = attachment.type.endsWith('reel') ? 'reel' : 'post';
      if (isRestrictedShare(attachment))
        return [{ kind, unavailable: true, restricted: true }];
      const url =
        nonCdnHttps(payload?.permalink, attachment.link) ??
        [attachment.url, payload?.url]
          .map((value) => nonCdnHttps(value))
          .find(
            (value) =>
              value &&
              /(^|\.)(instagram|facebook)\.com$/i.test(new URL(value).hostname)
          );
      const shareTitle =
        title ?? caption(attachment?.description ?? payload?.description);
      return !url && !shareTitle
        ? [{ kind, unavailable: true }]
        : [{ kind, title: shareTitle, url }];
    }
    default:
      return [];
  }
}

function isEmptyStickerShare(card: MessageCard) {
  return (
    card.unavailable &&
    !card.restricted &&
    (card.kind === 'post' || card.kind === 'link') &&
    !card.title &&
    !card.subtitle &&
    !card.url
  );
}

export function stickerCards(cards: MessageCard[]) {
  return cards.some(isEmptyStickerShare)
    ? cards.filter((card) => !isEmptyStickerShare(card))
    : cards;
}

// Graph can repeat an attachment as a share without repeating its privacy
// flags. Match inside this delivery only, never archive a private URL or ID.
function metaDisplayCards(
  attachments: any[],
  shares: any[],
  sticker: boolean,
  stickerId?: string
) {
  const items = [
    ...attachments,
    ...shares
      .filter((share) => !stickerId || reference(share?.id) !== stickerId)
      .map((share) => ({ ...share, type: share?.type ?? 'share' })),
  ];
  const restricted = items.filter(isRestrictedShare);
  const idOf = (item: any) => reference(item?.id ?? item?.payload?.id);
  const ids = new Set(restricted.map(idOf).filter(Boolean));
  const links = new Set<string>();
  for (const item of restricted) {
    for (const value of [
      item.url,
      item.link,
      item.payload?.url,
      item.payload?.permalink,
    ]) {
      const url = https(value);
      if (url) links.add(new URL(url).href);
    }
  }
  const cards = items.flatMap((item) => {
    if (!isRestrictedShare(item) && ids.has(idOf(item))) return [];
    return metaCards(item).filter(
      (card) => !card.url || !links.has(new URL(card.url).href)
    );
  });
  return (sticker ? stickerCards(cards) : cards).slice(0, 10);
}

export function metaMessageContent(
  message: any,
  object: 'instagram' | 'page'
): MessageContent | undefined {
  if (!message) return;
  const text = clean(message.text ?? message.message);
  const attachments = list(message.attachments);
  const story = object === 'instagram' ? metaStory(message) : undefined;
  const files = metaMessageAttachments(message, object === 'instagram');
  const shares = list(message.shares);
  const sticker = attachments.find(isMetaSticker);
  const stickerId = reference(message.sticker_id ?? metaStickerId(sticker));
  const isSticker = Boolean(
    sticker || stickerId || metaImageUrl(message.sticker)
  );
  const cards = metaDisplayCards(attachments, shares, isSticker, stickerId);
  const marketing = message.is_marketing_message === true;
  if (
    !text &&
    !attachments.length &&
    !shares.length &&
    !isSticker &&
    !story &&
    message.is_unsupported !== true
  )
    return;
  const kind = cards[0]?.kind;
  const type = isSticker
    ? 'sticker'
    : kind === 'card' || kind === 'product'
    ? 'template'
    : kind === 'post'
    ? 'sharedPost'
    : kind
    ? 'sharedContent'
    : files[0]?.kind
    ? files[0].kind
    : text
    ? 'text'
    : story
    ? 'sharedContent'
    : 'unsupported';
  return {
    type,
    text,
    stickerId,
    ...(files.length && { attachments: files }),
    ...(cards.length || marketing || story
      ? {
          display: {
            ...(cards.length && { cards }),
            ...(story && { storyKind: story.kind }),
            ...(marketing && { marketing }),
          },
        }
      : {}),
    ...(story
      ? { storyId: reference(story.id), storyUrl: metaImageUrl(story.url) }
      : {
          replyToId: reference(message.reply_to?.mid ?? message.reply_to?.id),
        }),
  };
}

// Bound diagnostics to structural names and hosts. Never log payload values.
function fieldName(value: unknown) {
  return typeof value === 'string' &&
    /^[a-z][a-z0-9_]{0,63}$/i.test(value) &&
    !/token|secret|authorization|signature/i.test(value)
    ? value
    : undefined;
}

function fieldNames(value: unknown) {
  return value && typeof value === 'object'
    ? Object.keys(value).filter(fieldName).slice(0, 10)
    : [];
}

export function metaFallbackSummary(
  message: any,
  object: 'instagram' | 'page',
  content: MessageContent
) {
  if (
    content.type !== 'unsupported' &&
    !content.display?.cards?.some((card) => card.unavailable)
  )
    return;
  return {
    operation: 'directMessageFallback',
    object,
    type: content.type,
    isUnsupported: message.is_unsupported === true,
    attachments: list(message.attachments)
      .slice(0, 5)
      .map((item) => {
        const url = [
          item?.url,
          item?.payload?.url,
          item?.image_data?.url,
          item?.video_data?.url,
          item?.audio_data?.url,
          item?.file_url,
        ].find(
          (value) =>
            typeof value === 'string' &&
            value.length <= 8192 &&
            /^https?:\/\//i.test(value) &&
            URL.canParse(value)
        );
        return {
          type: fieldName(item?.type),
          keys: fieldNames(item),
          payloadKeys: fieldNames(item?.payload),
          ...(url && { urlHost: new URL(url).hostname }),
        };
      }),
    shareTypes: list(message.shares)
      .slice(0, 5)
      .map((share) => fieldName(share?.type) ?? 'unknown'),
  };
}

// TikTok uses lowercase event types and uppercase message_type in history.
export function tiktokMessageContent(
  data: any,
  type: string
): MessageContent | undefined {
  const kind = type.toUpperCase();
  // Control events are not messages and must never start a reply cycle.
  if (
    !kind ||
    ['REACTION', 'SENDER_ACTION', 'READ_RECEIPT', 'DELIVERY_RECEIPT'].includes(
      kind
    )
  )
    return;
  const result: MessageContent = {
    type: 'unsupported',
    replyToId: reference(
      data.reply_to?.message_id ??
        data.referenced_message_info?.referenced_message_id ??
        data.reply_to_message_id ??
        data.reply_message_id
    ),
  };
  const display: MessageDisplay = {};
  if (
    [
      'WELCOME',
      'WELCOME_MESSAGE',
      'FOLLOW_WELCOME',
      'SUGGESTED',
      'SUGGESTED_QUESTION',
      'CHAT_PROMPT',
      'AUTO_REPLY',
    ].includes(data.auto_message_type)
  )
    display.automation = data.auto_message_type;
  if (data.is_marketing_message === true) display.marketing = true;
  switch (kind) {
    case 'TEXT': {
      const text = clean(data.text?.body ?? data.text);
      if (!text) return;
      result.type = 'text';
      result.text = text;
      break;
    }
    case 'IMAGE':
    case 'VIDEO': {
      result.text = clean(data.text?.body ?? data.text);
      const type = kind === 'IMAGE' ? 'image' : 'video';
      const mediaId = data[type]?.media_id;
      if (
        !mediaId ||
        mediaId !== reference(mediaId) ||
        mediaId.trim() !== mediaId
      )
        break;
      result.type = type;
      result.attachments = [
        { ordinal: 0, kind: type, mediaId, ...mediaDimensions(data[type]) },
      ];
      break;
    }
    case 'SHARE_POST': {
      const share = data.share_post;
      const url = https(share?.embed_url);
      const restricted = isRestrictedShare(share);
      result.type = 'sharedPost';
      display.cards = [
        url && /(^|\.)tiktok\.com$/i.test(new URL(url).hostname) && !restricted
          ? { kind: 'post', url, title: caption(share.title) }
          : {
              kind: 'post',
              unavailable: true,
              ...(restricted && { restricted: true as const }),
            },
      ];
      break;
    }
    case 'TEMPLATE':
      if (['QA_LINK_CARD', 'QA_BUTTON_CARD'].includes(data.template?.type)) {
        result.type = 'template';
        display.cards = [templateCard('qa', data.template)];
      }
      break;
    case 'STICKER':
    case 'EMOJI': {
      result.type = 'sticker';
      result.stickerId = reference(
        data.sticker?.sticker_id ?? data.emoji?.emoji_id
      );
      const stickerUrl = tiktokImageUrl(data.sticker?.url ?? data.emoji?.url);
      if (stickerUrl) display.stickerUrl = stickerUrl;
      break;
    }
  }
  if (Object.keys(display).length) result.display = display;
  return result;
}
