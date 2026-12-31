import { createHash } from 'node:crypto';
import { mediaDimensions } from '@gitroom/helpers/utils/direct-message.files';
import { templateUrl } from '@gitroom/helpers/utils/message.template';
import {
  directMetaMedia,
  isMetaCdnHost,
  isMetaSticker,
  isRestrictedShare,
  metaAttachmentUrl,
  metaList as list,
  metaMessageAttachments,
  metaStickerId,
  safeMetaMedia,
  metaStory,
} from './meta.media';
import type { DirectAttachmentKind, DirectMessageType } from '@prisma/client';

export type MessageCard = {
  kind:
    | 'qa'
    | 'card'
    | 'product'
    | 'post'
    | 'reel'
    | 'link'
    | 'location'
    | 'appointment';
  ordinal?: number;
  appointment?: {
    status?: string;
    start?: number;
    end?: number;
    timezone?: string;
  };
  qaStyle?: 'button' | 'text';
  optionKeys?: (string | null)[];
  selected?: number;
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

export type MessagePreviewType =
  | DirectMessageType
  | 'story'
  | 'withdrawn'
  | 'appointment';

export type MessageDisplay = {
  mediaRestricted?: true;
  storyKind?: 'reply' | 'mention' | 'story';
  cards?: MessageCard[];
  automation?: string;
  marketing?: boolean;
  stickerUrl?: string;
  selfReply?: boolean;
  source?: string;
  sourceTitle?: string;
  sourceImage?: string;
  commands?: string[];
  teamHint?: string;
  qaResponse?: boolean;
  optionKey?: string;
  missing?: {
    ordinal: number;
    reason: 'restricted' | 'unknown' | 'unavailable';
  }[];
};

export interface DirectMessageAttachmentEvent {
  ordinal: number;
  kind: DirectAttachmentKind;
  sourceUrl?: string;
  mediaId?: string;
  fileName?: string;
  detectKind?: boolean;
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
  if (isRestrictedShare(element))
    return { kind, restricted: true, unavailable: true };
  const choices = list(element?.buttons ?? element?.cta)
    .slice(0, kind === 'qa' ? 10 : 3)
    .flatMap((button) => {
      const label = caption(button?.title ?? button?.text);
      return label ? [{ label, button }] : [];
    });
  const buttons = choices.map(({ button, label }) => {
    const destination = kind !== 'qa' && webAction(button);
    return destination ? { title: label, url: destination } : label;
  });
  const url =
    kind !== 'qa' &&
    (webAction(element?.default_action) ??
      (!element?.media_type && webAction({ url: element?.url })));
  const optionKeys =
    kind === 'qa' ? choices.map(({ button }) => optionKey(button) ?? null) : [];
  const parsedImage =
    kind !== 'qa'
      ? templateUrl.safeParse(
          element?.image_url ?? element?.media_url ?? element?.medial_url
        )
      : undefined;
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
    ...(optionKeys.some(Boolean) && { optionKeys }),
    ...(!title &&
      !url &&
      !subtitle &&
      !imageUrl &&
      !buttons.length && {
        unavailable: true,
      }),
  };
}

function appointmentTime(input: unknown) {
  if (
    typeof input === 'number' &&
    Number.isSafeInteger(input) &&
    input > 0 &&
    input <= 253402300799999
  )
    return input < 100000000000 ? input * 1000 : input;
  if (
    typeof input === 'string' &&
    /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(input) &&
    Number.isFinite(Date.parse(input))
  )
    return Date.parse(input);
}

function metaCards(attachment: any): MessageCard[] {
  const booking =
    attachment?.appointment_booking ??
    (attachment?.type === 'appointment_booking'
      ? attachment.payload?.appointment_booking ??
        attachment.payload ??
        attachment
      : undefined);
  if (booking && !isRestrictedShare(attachment)) {
    const status = caption(booking.status)?.toLowerCase();
    const timezone = caption(booking.timezone);
    return [
      {
        kind: 'appointment',
        title: caption(booking.title ?? booking.service_name),
        appointment: {
          status,
          start: appointmentTime(booking.start_time),
          end: appointmentTime(booking.end_time),
          timezone,
        },
      },
    ];
  }
  if (
    isRestrictedShare(attachment) &&
    (attachment?.generic_template || attachment?.type === 'template')
  )
    return [{ kind: 'card', restricted: true, unavailable: true }];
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
      const imageUrl = nonCdnHttps(payload?.image_url, attachment.image_url);
      if (imageUrl) return [{ kind, title: shareTitle, url, imageUrl }];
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
  stickerId?: string,
  withFiles = false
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
  const cards: MessageCard[] = [];
  const seen = new Map<string, MessageCard>();
  items.forEach((item, ordinal) => {
    const id = idOf(item);
    if (!isRestrictedShare(item) && ids.has(id)) return;
    for (const card of metaCards(item)) {
      const url = card.url && new URL(card.url).href;
      if (url && links.has(url)) continue;
      if (
        item?.payload?.template_type === 'media' &&
        card.unavailable &&
        !card.restricted &&
        list(item.payload.elements).some(
          (el) =>
            !isRestrictedShare(el) &&
            ['image', 'video'].includes(el?.media_type) &&
            directMetaMedia('facebook', el?.url ?? el?.media_url)
        )
      )
        continue;
      const result = withFiles ? { ...card, ordinal } : card;
      if (['post', 'reel', 'link'].includes(card.kind)) {
        const keys = [
          id && card.kind + ':id:' + id,
          url && card.kind + ':url:' + url,
        ].filter(Boolean);
        const previous = keys.map((key) => seen.get(key)).find(Boolean);
        if (previous) {
          if (!previous.restricted && !card.restricted) {
            Object.assign(previous, mergeCard(previous, card));
            if (!card.unavailable) delete previous.unavailable;
          }
          continue;
        }
        keys.forEach((key) => seen.set(key, result));
      }
      cards.push(result);
    }
  });
  return (sticker ? stickerCards(cards) : cards).slice(0, 10);
}

// Only fill gaps. A private item never acquires a title, cover or action from a replay.
export function mergeCard(old: MessageCard, next: MessageCard): MessageCard {
  if (old.restricted || next.restricted || next.unavailable) return old;
  const card = { ...old };
  for (const field of [
    'title',
    'url',
    'subtitle',
    'imageUrl',
    'qaStyle',
    'appointment',
    'buttons',
  ] as const) {
    if (
      (!card[field] || (Array.isArray(card[field]) && !card[field].length)) &&
      next[field]
    )
      Object.assign(card, { [field]: next[field] });
  }
  // Never pair new IDs with reordered labels, or a partly different set.
  if (
    old.kind === 'qa' &&
    !old.optionKeys &&
    next.optionKeys &&
    JSON.stringify(card.buttons) === JSON.stringify(next.buttons)
  )
    card.optionKeys = next.optionKeys;
  if (old.buttons?.length && next.buttons?.length && old.kind !== 'qa') {
    const title = (button: NonNullable<MessageCard['buttons']>[number]) =>
      typeof button === 'string' ? button : button.title;
    const same = old.buttons.every(
      (button, i) => next.buttons[i] && title(button) === title(next.buttons[i])
    );
    if (same)
      card.buttons = next.buttons.map((button, i) =>
        typeof old.buttons[i] === 'object' ? old.buttons[i] : button
      );
  }
  if (card.appointment && next.appointment) {
    card.appointment = Object.fromEntries(
      Object.entries({ ...next.appointment, ...card.appointment }).filter(
        ([, value]) => value != null
      )
    );
  }
  if (
    card.unavailable &&
    (card.title ||
      card.url ||
      card.subtitle ||
      card.imageUrl ||
      card.buttons?.length ||
      card.appointment)
  )
    delete card.unavailable;
  return card;
}

export function referralSource(referral: any) {
  if (reference(referral?.product?.id) || referral?.source === 'SHOP')
    return 'shop';
  switch (referral?.source) {
    case 'ADS':
      return 'ad';
    case 'SHORTLINK':
    case 'SHORT-URL':
    case 'IG_DIRECT_LINK':
      return 'shortLink';
    case 'QR_CODE':
      return 'qr';
    case 'WELCOME_SCREEN':
      return 'welcome';
  }
}

export function metaMessageContent(
  message: any,
  object: 'instagram' | 'page'
): MessageContent | undefined {
  if (!message) return;
  message = safeMetaMedia(message);
  const text = clean(message.text ?? message.message);
  const concealed =
    message.is_ephemeral === true || message.is_private === true;
  const attachments = concealed
    ? [{ type: 'ephemeral' }]
    : list(message.attachments);
  const story =
    !concealed && object === 'instagram' ? metaStory(message) : undefined;
  const files = metaMessageAttachments(message, object === 'instagram');
  const shares = concealed ? [] : list(message.shares);
  const sticker = attachments.find(
    (item) => isMetaSticker(item) && !isRestrictedShare(item)
  );
  const stickerId = concealed
    ? undefined
    : reference(message.sticker_id ?? metaStickerId(sticker));
  const isSticker = Boolean(
    sticker || stickerId || (!concealed && metaImageUrl(message.sticker))
  );
  const cards = metaDisplayCards(
    attachments,
    shares,
    isSticker,
    stickerId,
    !!files.length ||
      attachments.some(
        (item) => !metaCards(item).length && !isMetaSticker(item)
      )
  );
  const context = message.referral?.ads_context_data;
  // Valid ad IDs already have a durable attribution record. A second
  // delivery with just the ID must not create a new timeline version.
  const referral = referralSource(message.referral);
  const source =
    referral === 'ad' && !context && message.referral?.ad_id
      ? undefined
      : referral;
  const commands = list(message.commands)
    .slice(0, 8)
    .map((command) => caption(command?.name))
    .filter(Boolean);
  const teamHint =
    caption(message.admin_text) ?? caption(message.admin_text?.text);
  const missing: MessageDisplay['missing'] = [];
  if (!story)
    attachments.forEach((item, ordinal) => {
      if (
        files.some((file) => file.ordinal === ordinal) ||
        metaCards(item).length ||
        (isMetaSticker(item) && !isRestrictedShare(item))
      )
        return;
      const known = ['image', 'audio', 'file', 'video', 'media'].includes(
        item?.type
      );
      if (isSticker && item?.type === 'image' && !isRestrictedShare(item))
        return;
      missing.push({
        ordinal,
        reason:
          message.is_unsupported === true || isRestrictedShare(item)
            ? 'restricted'
            : known
            ? 'unavailable'
            : 'unknown',
      });
    });
  if (
    !attachments.length &&
    message.is_unsupported === true &&
    !story &&
    !isSticker &&
    !cards.length
  )
    missing.push({ ordinal: 0, reason: 'restricted' });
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
    ...(cards.length ||
    marketing ||
    story ||
    teamHint ||
    source ||
    commands.length ||
    missing.length ||
    message.reply_to?.is_self_reply === true
      ? {
          display: {
            ...(source && {
              source,
              sourceTitle: caption(context?.ad_title ?? context?.title),
              sourceImage: metaImageUrl(context?.photo_url),
            }),
            ...(commands.length && { commands }),
            ...(teamHint && { teamHint }),
            ...(message.reply_to?.is_self_reply === true && {
              selfReply: true,
            }),
            ...(concealed && { mediaRestricted: true }),
            ...(missing.length && { missing: missing.slice(0, 20) }),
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
    !content.display?.missing?.length &&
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

function optionKey(button: any) {
  const id = reference(
    button?.custom_id ?? button?.button_id ?? button?.custom_button_id
  );
  return id ? createHash('sha256').update(id).digest('hex') : undefined;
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
    text: clean(data.text?.body ?? data.text),
    replyToId: reference(
      data.reply_to?.message_id ??
        data.referenced_message_info?.referenced_message_id ??
        data.reply_to_message_id ??
        data.reply_message_id
    ),
  };
  const display: MessageDisplay = {};
  const source = caption(data.message_tag?.source);
  if (source && /^[a-z0-9_ -]{1,48}$/i.test(source)) display.source = source;
  const answer = data.reply_source_payload;
  if (answer && typeof answer === 'object' && !Array.isArray(answer)) {
    const key = optionKey(answer.button ?? answer);
    if (key || /^qa_(link|button)_card$/i.test(answer.type))
      display.qaResponse = true;
    if (key) display.optionKey = key;
  }
  if (
    [
      'WELCOME',
      'WELCOME_MESSAGE',
      'FOLLOW_WELCOME',
      'SUGGESTED',
      'SUGGESTED_QUESTION',
      'CHAT_PROMPT',
      'AUTO_REPLY',
    ].includes(caption(data.auto_message_type)?.toUpperCase())
  )
    display.automation = data.auto_message_type.toUpperCase();
  if (data.is_marketing_message === true) display.marketing = true;
  switch (kind) {
    case 'TEXT': {
      if (!result.text) return;
      result.type = 'text';
      break;
    }
    case 'IMAGE':
    case 'VIDEO': {
      const type = kind === 'IMAGE' ? 'image' : 'video';
      const mediaId = data[type]?.media_id;
      if (
        !mediaId ||
        mediaId !== reference(mediaId) ||
        mediaId.trim() !== mediaId ||
        isRestrictedShare(data[type])
      ) {
        display.missing = [
          {
            ordinal: 0,
            reason: isRestrictedShare(data[type])
              ? 'restricted'
              : 'unavailable',
          },
        ];
        break;
      }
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
    case 'TEMPLATE': {
      const variant = caption(data.template?.type)?.toUpperCase();
      if (['QA_LINK_CARD', 'QA_BUTTON_CARD'].includes(variant)) {
        result.type = 'template';
        const elements = list(data.template.elements);
        display.cards = (elements.length ? elements : [data.template])
          .slice(0, 10)
          .map((element) => ({
            ...templateCard('qa', element),
            qaStyle: variant === 'QA_LINK_CARD' ? 'text' : 'button',
          }));
      }
      break;
    }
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
  if (result.text && result.type === 'unsupported' && !display.missing)
    display.missing = [{ ordinal: 0, reason: 'unknown' }];
  if (Object.keys(display).length) result.display = display;
  return result;
}
