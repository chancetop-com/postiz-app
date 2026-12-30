import {
  CorsOptions,
  CorsOptionsDelegate,
} from '@nestjs/common/interfaces/external/cors-options.interface';
import { ORG_INVITE_HEADER } from '@gitroom/helpers/auth/org.invite';

// the main website only reports page views (with the visitor's tracking
// cookies), so that is all it may call cross-origin
const mainUrlPaths = ['/public/t'];

export const normalizeOrigin = (value?: string): string | undefined => {
  const trimmed = value?.trim().replace(/\/+$/, '');
  return trimmed || undefined;
};

export const trustedOrigins = (path?: string): string[] => {
  const frontendUrl = normalizeOrigin(process.env.FRONTEND_URL);
  const mainUrl = normalizeOrigin(process.env.MAIN_URL);
  const cleanPath = path?.split('?')[0];
  // Embedding permission does not grant access to the application's session.
  if (cleanPath === '/auth/sso' || cleanPath === '/auth/sso/') {
    return frontendUrl ? [frontendUrl] : [];
  }

  const canvaOrigin = normalizeOrigin(
    process.env.CANVA_APP_ORIGIN
  )?.toLowerCase();

  return [
    ...(frontendUrl ? [frontendUrl] : []),
    'http://localhost:6274',
    ...(mainUrl && cleanPath && mainUrlPaths.includes(cleanPath)
      ? [mainUrl]
      : []),
    // Optional: the Canva app calls the public API from its iframe origin
    // (browsers send it lowercase, e.g. https://app-aabbcc.canva-apps.com)
    ...(canvaOrigin ? [canvaOrigin] : []),
  ];
};

/**
 * Browser clients keep `auth`, `showorg` and `impersonate` in the current
 * tab's sessionStorage instead of relying on cookies. They must be allowed on
 * requests and readable from responses even when the backend is on another
 * origin. App startup passes this same source to Nest, so the list has one
 * source for every deployment.
 */
export const getCorsOptions = (path?: string): CorsOptions => ({
  ...(!process.env.NOT_SECURED ? { credentials: true } : {}),
  allowedHeaders: [
    'Content-Type',
    'Idempotency-Key',
    'Last-Event-ID',
    'Authorization',
    'auth',
    'showorg',
    'impersonate',
    'oauth-state-token',
    'connect-browser-token',
    ORG_INVITE_HEADER,
    'x-postiz-org',
    'x-postiz-include-deleted',
    'x-copilotkit-runtime-client-gql-version',
  ],
  exposedHeaders: [
    'reload',
    'stale-selection',
    'stale-selection-value',
    'onboarding',
    'activate',
    'auth',
    'showorg',
    'impersonate',
    'logout',
    'oauth-state',
    'oauth-state-token',
    'connect-browser-token',
    'x-copilotkit-runtime-client-gql-version',
  ],
  origin: trustedOrigins(path),
});

export const getCorsOptionsDelegate =
  (): CorsOptionsDelegate<{ url?: string; originalUrl?: string }> =>
  (req, callback) =>
    callback(
      null,
      getCorsOptions((req.originalUrl || req.url || '').split('?')[0])
    );
