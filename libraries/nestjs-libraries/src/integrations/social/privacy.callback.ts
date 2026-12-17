import type { AutomationWebhookRequest } from './social.integrations.interface';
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

// Do not accept a login result or a Page tab signed_request as an erasure.
const metaPrivacy = z
  .object({
    algorithm: z.literal('HMAC-SHA256'),
    user_id: identifier,
    issued_at: z.number().int().positive(),
    expires: z.number().int().nonnegative().optional(),
    app_id: identifier.optional(),
    // Optional, explicitly signed mapping. A standard Meta user_id alone
    // cannot identify a PSID or IGSID and remains unresolved.
    page_id: identifier.optional(),
    psid: identifier.optional(),
    instagram_account_id: identifier.optional(),
    igsid: identifier.optional(),
  })
  .strict();

export type PrivacySubject =
  | { ownerId: string; issuedAt: number }
  | { accountId: string; correspondentId: string; issuedAt: number };

export function verifyMetaPrivacy(
  platform: string,
  action: string,
  signed: unknown
) {
  if (
    !['facebook', 'instagram', 'instagram-standalone'].includes(platform) ||
    typeof signed !== 'string'
  )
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
  const parts = /^([\w-]{43})\.([\w-]+)$/.exec(signed);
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
    let subject: PrivacySubject | undefined;
    if (
      fields.page_id ||
      fields.psid ||
      fields.instagram_account_id ||
      fields.igsid
    ) {
      if (action !== 'data-deletion') return;
      const facebook = platform === 'facebook';
      if (
        facebook
          ? fields.instagram_account_id || fields.igsid
          : fields.page_id || fields.psid
      )
        return;
      const accountId = facebook ? fields.page_id : fields.instagram_account_id;
      const correspondentId = facebook ? fields.psid : fields.igsid;
      if (!accountId || !correspondentId || accountId === correspondentId)
        return;
      subject = { accountId, correspondentId, issuedAt };
    } else if (action === 'deauthorize') {
      subject = { ownerId: fields.user_id, issuedAt };
    }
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
  req: AutomationWebhookRequest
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
        subject = { accountId, correspondentId, issuedAt };
    }
    return { fields, subject };
  } catch {
    return;
  }
}
