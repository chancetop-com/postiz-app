import { createHmac } from 'crypto';
import {
  Disconnect,
  RefreshToken,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';

// At most twenty place candidates are offered for a Page search.
export const PAGE_SEARCH_LIMIT = 20;

export type PageSearchStatus = 'ok' | 'no_permission' | 'error';

export interface PageSearchCandidate {
  id: string;
  name: string;
  username?: string;
  link?: string;
  address?: string;
}

export interface PageSearchOutcome {
  // `no_permission` means the App lacks the App-level Page Public Metadata
  // Access (PPMA) or covering Page Public Content Access (PPCA) feature.
  // `error` covers transport/Graph request failures. Both are distinct from
  // `ok` with an empty `data`, which is the only "no match" answer.
  status: PageSearchStatus;
  data: PageSearchCandidate[];
}

// Turn a Graph Page node into a search candidate. The address is only
// display text - the selected setting keeps the Page id and name - and a Page
// without one simply has no address field. Both providers map results here so
// the shape of a candidate is defined once.
export const toPageCandidate = (page: any): PageSearchCandidate => {
  const location = page?.location;
  const address = location
    ? [location.street, location.city, location.state, location.country]
      .filter(Boolean)
      .join(', ')
    : '';
  return {
    id: String(page?.id),
    name: page?.name || '',
    ...(page?.username ? { username: page.username } : {}),
    ...(page?.link ? { link: page.link } : {}),
    ...(address ? { address } : {}),
  };
};

export const hasValidLocation = (location: any) => {
  if (!location || typeof location !== 'object') {
    return false;
  }
  return Array.isArray(location)
    ? location.length > 0
    : Object.keys(location).length > 0;
};

// Graph reports missing public Page search approval as a permission error.
// The wording of the code/message is not stable, so match the documented
// PPMA/PPCA feature names and the common permission error shape.
const isPageSearchPermissionFailure = (body: string) =>
  /ppma|ppca|page public|pages_read_engagement|pages_read_user_content/i.test(
    body
  ) ||
  /"(?:code|error_subcode)"\s*:\s*(?:10|200)\b/.test(body) ||
  /\(#(?:10|200)\)/.test(body);

// BadBody keeps the Graph response body as text in details[0].json. Some
// callers may pass a parsed object instead, so accept both - but never
// re-encode a string: JSON.stringify would escape the quotes and defeat the
// code/subcode matching above.
const pageSearchFailureBody = (err: unknown) => {
  const detail = (err as any)?.details?.[0]?.json;
  if (typeof detail === 'string') {
    return detail;
  }
  return detail && typeof detail === 'object' ? JSON.stringify(detail) : '';
};

// A user-token call proves it came from this server by sending an HMAC of the
// token made with the app secret. The search stays a plain request only when
// the app is configured without one, which is not a supported deployment: the
// secret is already required to exchange the OAuth code.
const withAppSecretProof = (url: string, token: string) => {
  const appSecret = process.env.FACEBOOK_APP_SECRET;
  if (!appSecret) {
    return url;
  }
  const proof = createHmac('sha256', appSecret).update(token).digest('hex');
  return `${url}&appsecret_proof=${proof}`;
};

// Normalise a Graph error body into the shared outcome status.
const pageSearchFailure = (payload: string): PageSearchOutcome => ({
  status: isPageSearchPermissionFailure(payload) ? 'no_permission' : 'error',
  data: [],
});

// One shared implementation of the public Page search request for the
// Facebook and Instagram (Facebook Login) providers. It keeps the request
// shape, the non-2xx classification, the HTTP-200 error envelope and the
// RefreshToken handling in one place; both providers filter the returned
// Pages and map them with `toPageCandidate`.
export const searchPublicPages = async (options: {
  token: string;
  query: string;
  fields: string;
  version: string;
  identifier: string;
  fetchPage: (url: string, init: { retry: false }) => Promise<Response>;
  handleErrors: (
    body: string,
    status: number
  ) => { type: string; value: string } | undefined;
}): Promise<{ outcome: PageSearchOutcome; pages: any[] }> => {
  const { token, query, fields, version, identifier, fetchPage, handleErrors } =
    options;
  const searchUrl = `https://graph.facebook.com/${version}/pages/search?q=${encodeURIComponent(
    query
  )}&fields=${fields}&access_token=${token}`;

  let json: any;
  try {
    json = await (
      await fetchPage(withAppSecretProof(searchUrl, token), { retry: false })
    ).json();
  } catch (err) {
    if (err instanceof RefreshToken || err instanceof Disconnect) {
      throw err;
    }
    // Non-2xx answers arrive as BadBody, whose details keep the Graph body.
    return {
      outcome: pageSearchFailure(pageSearchFailureBody(err)),
      pages: [],
    };
  }

  // Graph answers some failures with HTTP200 and an error envelope.
  if (json?.error) {
    const body = JSON.stringify(json);
    const handleError = handleErrors(body, 200);
    if (handleError?.type === 'refresh-token') {
      throw new RefreshToken(identifier, body, '{}', handleError.value);
    }
    return { outcome: pageSearchFailure(body), pages: [] };
  }

  return {
    outcome: { status: 'ok', data: [] },
    pages: Array.isArray(json?.data) ? json.data : [],
  };
};
