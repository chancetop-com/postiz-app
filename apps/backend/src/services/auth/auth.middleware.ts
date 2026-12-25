import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { User } from '@prisma/client';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { getCookieUrlFromDomain } from '@gitroom/helpers/subdomain/subdomain.management';
import { HttpForbiddenException } from '@gitroom/nestjs-libraries/services/exception.filter';
import { MastraService } from '@gitroom/nestjs-libraries/chat/mastra.service';
import { setSentryUserContext } from '@gitroom/nestjs-libraries/sentry/initialize.sentry';
import { trustedOrigins } from '@gitroom/backend/cors.config';

const authCookieClearOptions = () => ({
  ...(process.env.FRONTEND_URL
    ? { domain: getCookieUrlFromDomain(process.env.FRONTEND_URL) }
    : {}),
  path: '/',
  ...(!process.env.NOT_SECURED
    ? {
        secure: true,
        httpOnly: true,
        sameSite: 'none' as const,
      }
    : {}),
  expires: new Date(0),
  maxAge: -1,
});

export const removeAuth = (res: Response) => {
  res.cookie('auth', '', authCookieClearOptions());
  res.header('logout', 'true');
};

export const resolveRequestSessionAuth = (
  req: Request
): { id: string; iat?: number; conflictId: string | null } => {
  const headerAuth = req.headers.auth;
  const cookieAuth = req.cookies?.auth;
  const auth = headerAuth || cookieAuth;
  if (!auth || typeof auth !== 'string') {
    throw new Error('Missing session token');
  }

  const { id, iat } = AuthService.verifySessionJWT(auth);
  let conflictId: string | null = null;

  if (
    headerAuth &&
    typeof cookieAuth === 'string' &&
    cookieAuth &&
    headerAuth !== cookieAuth
  ) {
    try {
      const cookiePayload = AuthService.verifySessionJWT(cookieAuth);
      if (cookiePayload.id !== id) {
        conflictId = cookiePayload.id;
      }
    } catch {
      conflictId = null;
    }
  }

  return {
    id,
    ...(typeof iat === 'number' ? { iat } : {}),
    conflictId,
  };
};

// the selected org or impersonated user is gone: refuse the request instead
// of running it elsewhere, and let the app reload without the stale cookie
const refuseStaleSelection = (
  req: Request,
  res: Response,
  cookie: 'showorg' | 'impersonate'
) => {
  const rejected = req.headers[cookie] || req.cookies?.[cookie];
  if (typeof rejected === 'string') {
    res.header('stale-selection-value', encodeURIComponent(rejected));
  }
  if (req.cookies?.[cookie] === rejected)
    res.cookie(cookie, '', {
      domain: getCookieUrlFromDomain(process.env.FRONTEND_URL!),
      ...(!process.env.NOT_SECURED
        ? {
            secure: true,
            httpOnly: true,
            sameSite: 'none',
          }
        : {}),
      expires: new Date(0),
      maxAge: -1,
    });
  res.header('reload', 'true');
  res.header('stale-selection', cookie);
  res.status(403).send();
};

// A form on another website is sent with the visitor's legacy cookie and
// without a CORS preflight, so CORS never sees it. Tab-scoped header auth is
// written explicitly by the client and is not subject to this check.
const crossSiteWrite = (req: Request) => {
  if (
    process.env.NOT_SECURED ||
    ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
    req.headers['sec-fetch-site'] === 'same-origin'
  ) {
    return false;
  }

  const { origin } = req.headers;
  if (!origin) {
    return req.headers['sec-fetch-site'] === 'cross-site';
  }

  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  const requestPath = (req.originalUrl || req.url || '').split('?')[0];
  return !trustedOrigins(requestPath).includes(normalizedOrigin);
};

@Injectable()
export class AuthMiddleware implements NestMiddleware {
  constructor(
    private _organizationService: OrganizationService,
    private _userService: UsersService
  ) {}
  async use(req: Request, res: Response, next: NextFunction) {
    const auth = req.headers.auth || req.cookies?.auth;
    if (!auth || typeof auth !== 'string') {
      throw new HttpForbiddenException();
    }

    // Only the legacy cookie rides along automatically: a request carrying the
    // tab auth header was written explicitly by its sender. Answer directly so
    // HttpForbiddenException does not emit a logout header.
    if (!req.headers.auth && req.cookies?.auth && crossSiteWrite(req)) {
      res.status(403).json({ msg: 'Cross-site request refused' });
      return;
    }

    try {
      // Check the signature and session format before resolving current
      // activation and privileges from the database.
      const payload = resolveRequestSessionAuth(req);
      // This fork keeps the selected organisation in the current tab and
      // sends it as a header. A legacy shared cookie is still read for old
      // sessions, but the tab header wins so accepting an invitation (or
      // switching organisation) never moves every tab.
      const orgHeader = req.headers.showorg || req.cookies?.showorg;

      let user = (await this._userService.getUserById(payload.id)) as User | null;

      if (!user) {
        throw new HttpForbiddenException();
      }

      if (!user.activated) {
        throw new HttpForbiddenException();
      }

      // Signed before the password was reset or the account was activated:
      // enforce on the authenticated token subject before conflict/impersonation.
      if (AuthService.issuedBefore(payload, user.sessionsValidAfter)) {
        throw new HttpForbiddenException();
      }

      // Reject when both header and legacy cookie resolve to different active
      // users; clear only the legacy cookie so the tab's own session survives.
      if (payload.conflictId) {
        const cookieUser = (await this._userService.getUserById(
          payload.conflictId
        )) as User | null;
        if (cookieUser && cookieUser.activated) {
          res.cookie('auth', '', authCookieClearOptions());
          res.status(403).send();
          return;
        }
      }

      const impersonate = req.headers.impersonate || req.cookies?.impersonate;
      if (user?.isSuperAdmin && impersonate) {
        const loadImpersonate = await this._organizationService.getUserOrg(
          impersonate
        );

        if (loadImpersonate) {
          user = loadImpersonate.user;
          user.isSuperAdmin = true;
          delete user.password;

          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-expect-error
          req.user = user;

          // @ts-ignore
          loadImpersonate.organization.users =
            loadImpersonate.organization.users.filter(
              (f) => f.userId === user.id
            );
          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-expect-error
          req.org = loadImpersonate.organization;

          setSentryUserContext({
            userId: user.id,
            email: user.email,
            orgId: loadImpersonate.organization.id,
            paymentId: loadImpersonate.organization.paymentId,
          });
          next();
          return;
        }

        refuseStaleSelection(req, res, 'impersonate');
        return;
      }

      delete user.password;
      const organization = (
        await this._organizationService.getOrgsByUserId(user.id)
      ).filter((f) => !f.users[0].disabled);
      const selectedOrg = orgHeader
        ? organization.find((org) => org.id === orgHeader)
        : undefined;

      if (orgHeader && !selectedOrg) {
        refuseStaleSelection(req, res, 'showorg');
        return;
      }

      // Keep the pre-upgrade attribution: the explicit selection wins and the
      // default is the first usable membership. Upstream's subscription-first
      // fallback is deliberately not adopted because it silently moves an
      // existing session to a different organisation.
      const setOrg = selectedOrg || organization[0];

      if (!setOrg) {
        throw new HttpForbiddenException();
      }

      if (!setOrg.apiKey) {
        await this._organizationService.updateApiKey(setOrg.id);
      }

      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-expect-error
      req.user = user;

      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-expect-error
      req.org = setOrg;

      setSentryUserContext({
        userId: user.id,
        email: user.email,
        orgId: setOrg.id,
        paymentId: setOrg.paymentId,
      });
    } catch (err) {
      throw new HttpForbiddenException();
    }
    next();
  }
}
