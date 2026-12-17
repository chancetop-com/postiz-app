import { templateAttachment } from './meta.template';
import { MediaThrottle } from './media.throttle';
import { extension } from 'mime-types';
import type {
  ManualDispatch,
  DirectUpload,
  ManualOutcome,
} from './social.integrations.interface';

type Login = 'facebook' | 'instagram' | 'instagram-standalone';

export function metaEndpoint(
  login: Login,
  version: string,
  accountId: string,
  token: string
) {
  const standalone = login === 'instagram-standalone';
  const host = standalone ? 'graph.instagram.com' : 'graph.facebook.com';
  const actor = login === 'instagram' ? 'me' : encodeURIComponent(accountId);
  const access = login === 'instagram' ? token.split('___')[0] : token;
  return { endpoint: `https://${host}/${version}/${actor}`, access };
}

function mediaBackoff(response: Response, code: number) {
  if (
    response.status !== 429 &&
    !(
      response.status >= 400 &&
      response.status < 500 &&
      [4, 17, 32, 613].includes(code)
    )
  )
    return;
  const retry = response.headers.get('retry-after') ?? '';
  const until = /^\d+$/.test(retry)
    ? Date.now() + Number(retry) * 1000
    : Date.parse(retry);
  return new Date(
    Number.isFinite(until) && until > Date.now() && until < 8.64e15
      ? until
      : Date.now() + 60000
  );
}

export async function uploadMetaAttachment(
  login: Login,
  version: string,
  { accountId, token, kind, file }: DirectUpload
) {
  const { endpoint, access } = metaEndpoint(login, version, accountId, token);
  const form = new FormData();
  form.append(
    'message',
    JSON.stringify({
      attachment: { type: kind, payload: { is_reusable: true } },
    })
  );
  form.append(
    'filedata',
    file,
    'attachment.' + (extension(file.type) || 'bin')
  );
  const response = await fetch(endpoint + '/message_attachments', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + access },
    body: form,
    signal: AbortSignal.timeout(90000),
  });
  const body = await response.json().catch(() => undefined);
  const until = mediaBackoff(response, body?.error?.code);
  if (until) throw new MediaThrottle(until);
  const id = body?.attachment_id;
  if (
    !response.ok ||
    body?.error ||
    typeof id !== 'string' ||
    !id ||
    id.length > 512 ||
    id.includes('\0')
  )
    throw Error('Attachment upload failed');
  return id;
}

// Page login uses the Page token. For linked Instagram accounts /me
// resolves that Page without substituting the IG business account ID.
export async function sendMetaReply(
  login: 'facebook' | 'instagram' | 'instagram-standalone',
  version: string,
  {
    accountId,
    token,
    recipientId,
    text,
    template,
    attachment,
    stickerId,
    dispatchKey,
    replyToId,
    tag,
  }: ManualDispatch
): Promise<ManualOutcome> {
  const { endpoint, access } = metaEndpoint(login, version, accountId, token);
  // Never use the publishing transport's automatic retries on Send.
  const response = await fetch(endpoint + '/messages', {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + access,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      recipient: { id: recipientId },
      ...(replyToId && { reply_to: { mid: replyToId } }),
      ...(tag
        ? {
            tag,
            ...(login !== 'instagram-standalone' && {
              messaging_type: 'MESSAGE_TAG',
            }),
          }
        : login === 'facebook' && { messaging_type: 'RESPONSE' }),
      message: {
        ...(login === 'facebook' && { metadata: dispatchKey }),
        ...(template
          ? { attachment: templateAttachment(template) }
          : attachment
          ? { attachment }
          : stickerId
          ? { sticker_id: stickerId }
          : { text }),
      },
    }),
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json().catch(() => undefined);
  // A 429 is a definitive refusal even if the platform sends no JSON.
  // Network timeouts and unknown server outcomes still need confirmation.
  const until = mediaBackoff(response, body?.error?.code);
  if (until) return { state: 'failed', reason: 'throttled', until };
  const id = body?.message_id;
  if (
    response.ok &&
    !body?.error &&
    typeof id === 'string' &&
    id &&
    id.length <= 512 &&
    !id.includes('\0') &&
    (!body.recipient_id || String(body.recipient_id) === recipientId)
  )
    return { state: 'accepted', platformMessageId: id };
  if (
    response.status >= 400 &&
    response.status < 500 &&
    body?.error &&
    response.status !== 408
  ) {
    const { code, error_subcode } = body.error;
    // On a tagged request, a capability denial belongs to the feature.
    // Keep explicit token/scope and conversation expiry errors separate.
    const featureDenied =
      tag === 'HUMAN_AGENT' &&
      (code === 10 ||
        ([100, 200].includes(code) &&
          /human[ _-]?agent|message[ _-]?tag|feature[ _-]?not[ _-]?approved/i.test(
            body.error.message
          )));
    const reason =
      error_subcode === 2534022
        ? 'window_rejected'
        : featureDenied
        ? 'human_agent_rejected'
        : [10, 190, 200].includes(code)
        ? 'missing_consent'
        : 'platform_rejected';
    return { state: 'failed', reason };
  }
  return { state: 'sending', reason: 'confirmation_pending' };
}
