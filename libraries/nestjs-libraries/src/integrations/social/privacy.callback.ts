import {
  type DirectMessageProvider,
  isMetaDirectMessageProvider,
} from '@gitroom/helpers/utils/automations.enabled';
import type { PlatformWebhookRequest } from './social.integrations.interface';
import { verifyTikTokDelivery } from './tiktok.messaging';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const identifier = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (id) => id === id.trim() && !/[\u0000-\u001f\uD800-\uDFFF]/u.test(id)
  );

// Strip extra provider metadata before fingerprinting, but never treat a
// login result or a Page tab signed_request as an erasure.
const metaPrivacy = z.object({
  algorithm: z.literal('HMAC-SHA256'),
  user_id: identifier,
  issued_at: z.number().int().positive(),
  expires: z.number().int().nonnegative().optional(),
  app_id: identifier.optional(),
  oauth_token: z.never().optional(),
  access_token: z.never().optional(),
  code: z.never().optional(),
  page: z.never().optional(),
  user: z.never().optional(),
  registration: z.never().optional(),
  // A signed account + correspondent pair narrows the scope. A partial
  // mapping must never fall back to deleting all of an owner's channels.
  page_id: identifier.optional(),
  psid: identifier.optional(),
  instagram_account_id: identifier.optional(),
  igsid: identifier.optional(),
});

export type PrivacySubject =
  | { ownerId: string; issuedAt: number }
  | {
      platform: DirectMessageProvider;
      accountId: string;
      correspondentId: string;
      issuedAt: number;
    };

export function verifyMetaPrivacy(
  platform: string,
  action: string,
  signed: unknown
) {
  if (!isMetaDirectMessageProvider(platform) || typeof signed !== 'string')
    return;
  const standalone = platform === 'instagram-standalone';
  const secret = standalone
    ? process.env.INSTAGRAM_APP_SECRET
    : process.env.FACEBOOK_APP_SECRET;
  if (
    !secret ||
    secret ===
      (standalone
        ? process.env.FACEBOOK_APP_SECRET
        : process.env.INSTAGRAM_APP_SECRET)
  )
    return;
  const parts = /^([\w-]{43})=?\.([\w-]+={0,2})$/.exec(signed);
  if (!parts) return;
  const [, mac, payload] = parts;
  const expected = createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(mac))) return;

  try {
    const fields = metaPrivacy.parse(
      JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    );
    const now = Math.floor(Date.now() / 1000);
    const app = standalone
      ? process.env.INSTAGRAM_APP_ID
      : process.env.FACEBOOK_APP_ID;
    if (
      fields.issued_at > now + 300 ||
      (fields.expires && fields.expires < now) ||
      (fields.app_id && fields.app_id !== app)
    )
      return;
    const issuedAt = fields.issued_at;
    const facebook = fields.page_id || fields.psid;
    const instagram = fields.instagram_account_id || fields.igsid;
    if (!facebook && !instagram) {
      return { fields, subject: { ownerId: fields.user_id, issuedAt } };
    }
    if (action !== 'data-deletion' || (facebook && (standalone || instagram)))
      return;
    const accountId = facebook ? fields.page_id : fields.instagram_account_id;
    const correspondentId = facebook ? fields.psid : fields.igsid;
    if (!accountId || !correspondentId || accountId === correspondentId) return;
    const subject: PrivacySubject = {
      platform: standalone
        ? 'instagram-standalone'
        : facebook
        ? 'facebook'
        : 'instagram',
      accountId,
      correspondentId,
      issuedAt,
    };
    return { fields, subject };
  } catch {
    return;
  }
}

const tikTokPrivacy = z.object({
  client_key: identifier,
  user_openid: identifier,
  create_time: z.number().int().positive(),
  event: z.enum(['authorization.removed', 'data.deletion']),
  content: z.string(),
});

// As with inbound messages, user_openid identifies the authorized business.
// Only a separate, signed account-scoped correspondent can narrow deletion.
export function verifyTikTokPrivacy(
  action: string,
  req: PlatformWebhookRequest
) {
  if (!verifyTikTokDelivery(req)) return;
  try {
    const fields = tikTokPrivacy.parse(
      JSON.parse(req.rawBody!.toString('utf8'))
    );
    if (
      fields.client_key !== process.env.TIKTOK_BUSINESS_CLIENT_ID ||
      fields.create_time > Math.floor(Date.now() / 1000) + 300
    )
      return;
    const accountId = fields.user_openid;
    const issuedAt = fields.create_time;
    const content = JSON.parse(fields.content);
    let subject: PrivacySubject | undefined;
    if (action === 'deauthorize') {
      if (fields.event !== 'authorization.removed') return;
      z.object({ reason: z.number().int() }).strict().parse(content);
      subject = { ownerId: accountId, issuedAt };
    } else {
      if (fields.event !== 'data.deletion') return;
      const { correspondent_id: correspondentId } = z
        .object({
          correspondent_id: identifier.optional(),
        })
        .strict()
        .parse(content);
      if (correspondentId && correspondentId !== accountId)
        subject = {
          platform: 'tiktok-business',
          accountId,
          correspondentId,
          issuedAt,
        };
    }
    return { fields, subject };
  } catch {
    return;
  }
}
