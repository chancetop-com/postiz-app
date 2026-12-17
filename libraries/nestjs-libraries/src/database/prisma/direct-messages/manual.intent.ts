import {
  templateRef,
  type TemplateRef,
} from '@gitroom/helpers/utils/message.template';
import { matchesTemplate } from './template.snapshot';
import {
  likeStickerId,
  replyTextLimit,
} from '@gitroom/helpers/utils/direct-message.files';
import { toUSVString } from 'node:util';
import { HttpException } from '@nestjs/common';
import type { replyPolicy } from './reply.policy';
import type { lockIntent } from './manual.reply.repository';

export type ReplyPolicy = Awaited<ReturnType<typeof replyPolicy>>;
type Existing = NonNullable<Awaited<ReturnType<typeof lockIntent>>>;

export function reject(
  reason: string,
  policy: ReplyPolicy,
  status = 409
): never {
  throw new HttpException({ ...policy, reason }, status);
}

export type ManualIntent = {
  clientIdempotencyKey: string;
  text?: string;
  quoteMessageId?: string;
  uploadId?: string;
  ownPostId?: string;
  postSelection?: string;
  stickerId?: string;
  template?: TemplateRef;
};

export function parseManualIntent(
  body: unknown,
  policy: ReplyPolicy,
  platform: string
): ManualIntent {
  const {
    clientIdempotencyKey,
    text,
    quoteMessageId,
    uploadId,
    stickerId,
    ownPostId,
    postSelection,
    template,
  } = (body ?? {}) as Record<string, unknown>;
  // Each request has an idempotency key and exactly one payload. Only text
  // may add a quote. A new TikTok share is verified in ManualReplyService,
  // while a retry can reuse its archived selection without a signature.
  const quoted = quoteMessageId !== undefined;
  const signedPost = ownPostId !== undefined && postSelection !== undefined;
  const fieldCount = quoted || signedPost ? 3 : 2;
  if (
    typeof clientIdempotencyKey !== 'string' ||
    !/^[a-zA-Z0-9._:-]{1,128}$/.test(clientIdempotencyKey) ||
    (quoted &&
      (typeof quoteMessageId !== 'string' ||
        !/^[0-9a-f-]{36}$/i.test(quoteMessageId) ||
        typeof text !== 'string')) ||
    Object.keys(body).length !== fieldCount
  )
    reject('invalid_message', policy, 400);
  if (ownPostId !== undefined) {
    if (
      platform !== 'tiktok-business' ||
      typeof ownPostId !== 'string' ||
      !/^[1-9]\d{0,19}$/.test(ownPostId)
    )
      reject('invalid_message', policy, 400);
    if (postSelection !== undefined && typeof postSelection !== 'string')
      reject('invalid_message', policy, 400);
    return {
      clientIdempotencyKey,
      ownPostId,
      ...(typeof postSelection === 'string' && { postSelection }),
    };
  }
  if (template !== undefined) {
    const parsed = templateRef.safeParse(template);
    if (
      !['facebook', 'instagram', 'instagram-standalone'].includes(platform) ||
      !parsed.success
    )
      reject('invalid_message', policy, 400);
    return { clientIdempotencyKey, template: parsed.data };
  }
  if (stickerId !== undefined) {
    if (platform !== 'facebook' || stickerId !== likeStickerId)
      reject('unsupported_sticker', policy, 400);
    return { clientIdempotencyKey, stickerId };
  }
  if (typeof uploadId === 'string' && /^[a-f0-9-]{36}$/i.test(uploadId))
    return { clientIdempotencyKey, uploadId };
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.includes('\0') ||
    text !== toUSVString(text) ||
    Array.from(text).length > replyTextLimit(platform)
  )
    reject('invalid_message', policy, 400);
  return {
    clientIdempotencyKey,
    text,
    ...(typeof quoteMessageId === 'string' && { quoteMessageId }),
  };
}

export function sameIntent(
  item: Existing,
  intent: ManualIntent,
  replyToId?: string
) {
  if ((item.replyToId ?? undefined) !== replyToId) return false;
  if (intent.ownPostId)
    return item.type === 'sharedPost' && item.ownPostId === intent.ownPostId;
  if (intent.template)
    return (
      item.type === 'template' &&
      matchesTemplate(item.templateSnapshot, intent.template)
    );
  if (intent.stickerId)
    return item.type === 'sticker' && item.stickerId === intent.stickerId;
  if (intent.uploadId) return item.attachments[0]?.id === intent.uploadId;
  return item.type === 'text' && item.text === intent.text;
}
