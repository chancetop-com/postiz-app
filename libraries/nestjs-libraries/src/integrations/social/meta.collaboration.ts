import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import {
  Disconnect,
  RefreshToken,
  SocialAbstract,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';

export class CollaborationObjectUnavailable extends Error {}

export class InstagramQuotaError extends Error {}

// Make exactly one request. Keep the transport status for both providers and
// never replay an accept/decline, even on a transient or auth failure.
export async function fetchCollaboration(
  provider: SocialAbstract,
  url: string,
  accessToken: string,
  body?: object
) {
  const request = {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    dispatcher: getSsrfSafeDispatcher(),
  };
  const response = await fetch(url, request);
  const instagram = provider.identifier === 'instagram';
  if (instagram && response.status === 429) throw new InstagramQuotaError();
  const raw = await response.text();
  // A bodyless 401 indicates unauthorized access. A non-JSON error page
  // (for instance, from a proxy) is not evidence of revoked credentials.
  if (response.status === 401 && !raw.trim())
    throw new RefreshToken(provider.identifier, '{}', '{}');
  const payload = JSON.parse(raw);
  if (
    instagram &&
    [4, 17, 32, 613, 80002, 80006].includes(payload?.error?.code)
  )
    throw new InstagramQuotaError();
  if (!response.ok || !payload || payload.error)
    throwCollaborationError(provider, payload, response.status);
  return payload;
}

// Graph may report an error inside a successful HTTP response. Consult the
// provider's usual credential rules, keeping Graph diagnostics private.
function throwCollaborationError(
  provider: SocialAbstract,
  payload: {
    error?: { code?: number; error_subcode?: number; message?: string };
  } | null,
  status: number
): never {
  // Provider message heuristics also match missing posts. Never disable a
  // whole channel when Graph is reporting a missing/inaccessible object.
  const { code, error_subcode, message } = payload?.error ?? {};
  if (code === 100 && error_subcode === 33)
    throw new CollaborationObjectUnavailable();
  if (
    code === 190 ||
    code === 102 ||
    (provider.identifier === 'instagram' &&
      typeof message === 'string' &&
      message.includes('Error validating access token: Session has expired'))
  )
    throw new RefreshToken(provider.identifier, '{}', '{}');
  const issue = provider.handleErrors(JSON.stringify(payload) || '{}', status);
  if (issue?.type === 'disconnect')
    throw new Disconnect(provider.identifier, '{}', '{}');
  if (issue?.type === 'refresh-token')
    throw new RefreshToken(provider.identifier, '{}', '{}');
  throw new Error('Collaboration request failed');
}

export type FacebookCollaboratorIds = {
  collaborator_id?: unknown;
  target_id?: unknown;
  page_id?: unknown;
  id?: unknown;
};

// Some responses also have an edge id. Use a Page-specific id first and
// never coerce a rounded Graph number into somebody else's Page id.
export function facebookCollaboratorId(entry: FacebookCollaboratorIds) {
  for (const value of [
    entry?.collaborator_id,
    entry?.target_id,
    entry?.page_id,
    entry?.id,
  ]) {
    if (typeof value === 'string' && /^\d+$/.test(value)) return value;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
      return String(value);
  }
  return undefined;
}
