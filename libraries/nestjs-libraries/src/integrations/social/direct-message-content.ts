import { templateUrl } from '@gitroom/helpers/utils/message.template';
import { metaMessageAttachments } from './meta.media';
import type { DirectAttachmentKind, DirectMessageType } from '@prisma/client';

export type MessageCard = {
  kind: 'qa' | 'card' | 'product' | 'post' | 'reel' | 'link';
  title?: string;
  subtitle?: string;
  imageUrl?: string;
  // Existing archives and reply-only actions contain just a label.
  buttons?: (string | { title: string; url: string })[];
  url?: string;
  unavailable?: boolean;
};

export type MessageDisplay = {
  cards?: MessageCard[];
  automation?: string;
  marketing?: boolean;
};

export interface DirectMessageAttachmentEvent {
  ordinal: number;
  kind: DirectAttachmentKind;
  sourceUrl?: string;
  mediaId?: string;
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
    !url.searchParams.has('access_token')
  )
    return raw;
}

export function metaImageUrl(value: unknown) {
  const url = https(value);
  return url &&
    /(^|\.)(fbcdn\.net|cdninstagram\.com|fbsbx\.com|instagram\.com|facebook\.com)$/i.test(
      new URL(url).hostname
    )
    ? url
    : undefined;
}

function list(value: any): any[] {
  return Array.isArray(value)
    ? value
    : Array.isArray(value?.data)
    ? value.data
    : [];
}

const caption = (value: unknown) =>
  clean(value)
    ?.slice(0, 640)
    .replace(/[\uD800-\uDFFF]/gu, '');

function webAction(action: any) {
  if (action?.type && action.type !== 'web_url') return;
  const parsed = templateUrl.safeParse(action?.url);
  return parsed.success ? parsed.data : undefined;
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
  return {
    kind,
    title,
    subtitle,
    ...(url && { url }),
    buttons,
    ...(!title && !subtitle && !buttons.length && { unavailable: true }),
  };
}

function metaCards(attachment: any): MessageCard[] {
  const payload = attachment?.payload;
  const title = caption(
    payload?.title ?? attachment?.title ?? attachment?.name
  );
  switch (attachment?.type) {
    case 'template': {
      const elements = list(payload?.product?.elements ?? payload?.elements);
      return (elements.length ? elements : [payload])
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
    case 'link':
    case 'fallback': {
      const url = https(attachment.url ?? payload?.url);
      return [{ kind: 'link', title, url, ...(!url && { unavailable: true }) }];
    }
    case 'share':
    case 'post':
    case 'ig_post':
    case 'reel':
    case 'ig_reel': {
      const kind = attachment.type.endsWith('reel') ? 'reel' : 'post';
      const supplied = https(attachment.url);
      const permalink =
        supplied &&
        /(^|\.)(instagram|facebook)\.com$/i.test(new URL(supplied).hostname)
          ? supplied
          : undefined;
      const url = https(payload?.permalink ?? attachment?.link ?? permalink);
      const unavailable =
        (!url && !title) ||
        payload?.is_private === true ||
        payload?.is_deleted === true;
      return unavailable
        ? [{ kind, unavailable: true }]
        : [{ kind, title, url }];
    }
    default:
      return [];
  }
}

export function metaMessageContent(
  message: any,
  object: 'instagram' | 'page'
): MessageContent | undefined {
  if (!message) return;
  const text = clean(message.text ?? message.message);
  const story =
    object === 'instagram' &&
    (message.reply_to?.story ?? message.story?.reply_to ?? message.story);
  const attachments = list(message.attachments);
  const files = metaMessageAttachments(message, object === 'instagram');
  const shares = list(message.shares);
  const sticker = attachments.find(
    (a) => a?.type === 'sticker' || a?.payload?.sticker_id
  );
  const stickerId = reference(
    message.sticker_id ?? sticker?.payload?.sticker_id
  );
  const cards = [
    ...attachments.flatMap(metaCards),
    ...shares.flatMap((share) =>
      metaCards({ ...share, type: share?.type ?? 'share' })
    ),
  ].slice(0, 10);
  const marketing = message.is_marketing_message === true;
  if (
    !text &&
    !attachments.length &&
    !shares.length &&
    !stickerId &&
    !metaImageUrl(message.sticker) &&
    !story &&
    message.is_unsupported !== true
  )
    return;
  const kind = cards[0]?.kind;
  const type =
    sticker || stickerId || metaImageUrl(message.sticker)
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
      : 'unsupported';
  return {
    type,
    text,
    stickerId,
    ...(files.length && { attachments: files }),
    ...(cards.length || marketing
      ? {
          display: {
            ...(cards.length && { cards }),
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
      result.attachments = [{ ordinal: 0, kind: type, mediaId }];
      break;
    }
    case 'SHARE_POST': {
      const share = data.share_post;
      const url = https(share?.embed_url);
      result.type = 'sharedPost';
      display.cards = [
        url &&
        /(^|\.)tiktok\.com$/i.test(new URL(url).hostname) &&
        !share?.is_private &&
        !share?.is_deleted
          ? { kind: 'post', url, title: caption(share.title) }
          : { kind: 'post', unavailable: true },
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
    case 'EMOJI':
      result.type = 'sticker';
      result.stickerId = reference(data.sticker?.sticker_id);
      break;
  }
  if (Object.keys(display).length) result.display = display;
  return result;
}
