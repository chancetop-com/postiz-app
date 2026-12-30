import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { decode } from 'jsonwebtoken';
import { Provider, User } from '@prisma/client';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { SELF_REGISTRATION_ENABLED } from '@gitroom/helpers/auth/self.registration';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import { SSO_MERCHANT_EMAIL_SUFFIX } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/channel-access';
import { SsoService } from '@gitroom/backend/services/auth/sso.service';
import dayjs from 'dayjs';
import { ForgotReturnPasswordDto } from '@gitroom/nestjs-libraries/dtos/auth/forgot-return.password.dto';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { NewsletterService } from '@gitroom/nestjs-libraries/newsletter/newsletter.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { isDisposableEmailDomain } from 'disposable-email-domains-js';
import { isFakeDomain } from 'fakefilter';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return char;
    }
  });

export async function cancelBillingAndDeleteAccount(
  userService: Pick<UsersService, 'getOrgsToDeleteForAccount' | 'deleteAccount'>,
  paymentService: Pick<PaymentService, 'cancelAllSubscriptions'> | undefined,
  userId: string
) {
  // Cancel billing before scrubbing the account — once the account is
  // deleted there is no way to retry a failed cancellation
  const ownedOrgs = await userService.getOrgsToDeleteForAccount(userId);

  for (const org of ownedOrgs) {
    try {
      if (!paymentService) {
        throw new Error('Payment service is not configured');
      }
      await paymentService.cancelAllSubscriptions(org.id);
    } catch (err) {
      console.log(err);
      throw new HttpException(
        'Could not cancel your subscription, please try again or contact support',
        400
      );
    }
  }

  await userService.deleteAccount(userId);
}

@Injectable()
export class AuthService {
  constructor(
    private _userService: UsersService,
    private _organizationService: OrganizationService,
    private _emailService: EmailService,
    private _providerManager: AuthProviderManager,
    private _ssoService: SsoService,
    private _attributionService: AttributionService,
    private _trackService: TrackService,
    @Optional() private _paymentService?: PaymentService
  ) {}
  private isDisposableEmail(email: string) {
    const at = email.lastIndexOf('@');
    if (at === -1 || at === email.length - 1) {
      return false;
    }
    const domain = email.slice(at + 1);
    return isDisposableEmailDomain(domain) || !!isFakeDomain(domain);
  }

  async canRegister(provider: string) {
    if (!SELF_REGISTRATION_ENABLED) {
      return false;
    }
    if (
      process.env.DISABLE_REGISTRATION !== 'true' ||
      provider === Provider.GENERIC
    ) {
      return true;
    }

    return (await this._organizationService.getCount()) === 0;
  }

  private async requireRegistrationEnabled(provider: string) {
    if (!(await this.canRegister(provider))) {
      throw new ForbiddenException(
        'Registration is disabled. Register in the parent application.'
      );
    }
  }

  async routeAuth(
    provider: Provider,
    body: CreateOrgUserDto | LoginUserDto,
    ip: string,
    userAgent: string,
    addToOrg?: boolean | { orgId: string; role: 'USER' | 'ADMIN'; id: string },
    pixel?: ReturnType<TrackService['identify']>
  ) {
    if (body instanceof CreateOrgUserDto) {
      await this.requireRegistrationEnabled(provider);
    }
    if (provider === Provider.LOCAL) {
      if (body instanceof CreateOrgUserDto) {
        body.email = body.email.toLowerCase();
        if (
          process.env.DISALLOW_PLUS === 'true' &&
          body.email.includes('+')
        ) {
          throw new BadRequestException('Email with plus sign is not allowed');
        }
        if (
          process.env.DISALLOW_DISPOSABLE_EMAILS === 'true' &&
          this.isDisposableEmail(body.email)
        ) {
          throw new BadRequestException('This email domain is not allowed');
        }
      }
      const user = await this._userService.getUserByEmail(body.email);
      if (body instanceof CreateOrgUserDto) {
        if (user) {
          throw new Error('Email already exists');
        }

        const create = await this._organizationService.createOrgAndUser(
          body,
          ip,
          userAgent
        );

        this._recordLead(create.users[0].user, body.attribution);
        this.trackRegistration(create.users[0].user, ip, userAgent, pixel);

        const addedOrg = await this.acceptInvite(
          create.users[0].user,
          this.asOrgInvite(addToOrg)
        );

        const obj = { addedOrg, jwt: await this.signJwt(create.users[0].user) };
        await this._emailService.sendEmailSync(
          body.email,
          'Activate your account',
          `Click <a href="${process.env.FRONTEND_URL}/auth/activate/${obj.jwt}">here</a> to activate your account`
        );
        return obj;
      }

      if (!user || !AuthChecker.comparePassword(body.password, user.password)) {
        throw new Error('Invalid user name or password');
      }

      // Existing user logging in with a valid team invite: join the inviting
      // org. Done BEFORE the activation gate on purpose, so a not-yet-activated
      // user still gets the membership recorded -- the same model as a brand-new
      // signup via invite, which is also added to the org while still
      // unactivated. Activation remains required to actually use it: the throw
      // below (and the auth middleware) keep an unactivated user out until they
      // verify their email.
      const addedOrg = await this.acceptInvite(
        user,
        this.asOrgInvite(addToOrg)
      );

      if (!user.activated) {
        throw new Error('User is not activated');
      }

      return { addedOrg, jwt: await this.signJwt(user) };
    }

    const user = await this.loginOrRegisterProvider(
      provider,
      body as CreateOrgUserDto,
      ip,
      userAgent,
      pixel
    );

    const addedOrg = await this.acceptInvite(
      user,
      this.asOrgInvite(addToOrg)
    );
    return { addedOrg, jwt: await this.signJwt(user) };
  }

  private asOrgInvite(
    addToOrg?: boolean | { orgId: string; role: 'USER' | 'ADMIN'; id: string }
  ) {
    return addToOrg && typeof addToOrg !== 'boolean' ? addToOrg : false;
  }

  /**
   * Accept a signed team invitation for one account.
   *
   * Every issued invitation names its recipient. The signed payload alone is a
   * bearer token, so the email must match the account that is actually signing
   * in (case-insensitively). An invitation without a recipient email cannot be
   * matched to an account and is not honoured.
   *
   * `inviteId` is written on the user when the membership is created. Seeing it
   * again for the same invitation means this account already accepted it --
   * notably an unactivated user whose membership was recorded before the
   * activation gate. Re-presenting that still-valid invitation selects the
   * invited organisation for this tab, while a different invitation for an
   * existing member changes nothing.
   */
  async acceptInvite(
    user: { id: string; email?: string | null; inviteId?: string | null },
    invite: false | { email?: string; orgId: string; role: 'USER' | 'ADMIN'; id: string }
  ) {
    if (!invite || !this.inviteMatchesEmail(invite, user.email)) {
      return false;
    }

    const addedOrg = await this._organizationService.addUserToOrg(
      user.id,
      invite.id,
      invite.orgId,
      invite.role
    );

    if (typeof addedOrg !== 'boolean') {
      return addedOrg;
    }

    if (user.inviteId && user.inviteId === invite.id) {
      return this._organizationService.getActiveMembership(
        user.id,
        invite.orgId
      );
    }

    return false;
  }

  async joinOrg(
    user: { id: string; email?: string | null; inviteId?: string | null },
    token?: string
  ) {
    const invite = this.getOrgFromCookie(token);
    if (!invite) {
      return false;
    }

    return this.acceptInvite(user, invite);
  }

  private inviteMatchesEmail(
    invite: { email?: string },
    email?: string | null
  ) {
    if (!invite.email || !email) {
      return false;
    }

    return invite.email.toLowerCase() === email.toLowerCase();
  }

  public getOrgFromCookie(cookie?: string) {
    if (!cookie) {
      return false;
    }

    try {
      const getOrg: any = AuthChecker.verifyJWT(cookie);
      if (
        typeof getOrg.orgId !== 'string' ||
        typeof getOrg.id !== 'string' ||
        !['USER', 'ADMIN'].includes(getOrg.role) ||
        !getOrg.timeLimit ||
        dayjs(getOrg.timeLimit).isBefore(dayjs())
      ) {
        return false;
      }

      return getOrg as {
        email: string;
        role: 'USER' | 'ADMIN';
        orgId: string;
        id: string;
      };
    } catch (err) {
      return false;
    }
  }

  private async loginOrRegisterProvider(
    provider: Provider,
    body: CreateOrgUserDto,
    ip: string,
    userAgent: string,
    pixel?: ReturnType<TrackService['identify']>
  ) {
    const providerInstance = this._providerManager.getProvider(provider);
    const providerToken = await this.loadProviderToken(
      provider,
      body.providerToken
    );
    const providerUser = await providerInstance.getUser(providerToken);

    if (!providerUser || !providerUser.id) {
      throw new BadRequestException('Invalid provider token');
    }

    const user = await this._userService.getUserByProvider(
      providerUser.id,
      provider
    );
    if (user) {
      return user;
    }

    await this.requireRegistrationEnabled(provider);

    if (
      process.env.DISALLOW_DISPOSABLE_EMAILS === 'true' &&
      this.isDisposableEmail((providerUser.email || '').toLowerCase())
    ) {
      throw new BadRequestException('This email domain is not allowed');
    }

    const create = await this._organizationService.createOrgAndUser(
      {
        company: body.company,
        email: providerUser.email,
        password: '',
        provider,
        providerId: providerUser.id,
        datafast_visitor_id: body.datafast_visitor_id,
      },
      ip,
      userAgent
    );

    this._track('register', providerUser.email, body.datafast_visitor_id).catch(
      (err) => {}
    );

    this._recordLead(create.users[0].user, body.attribution);

    this.trackRegistration(create.users[0].user, ip, userAgent, pixel);

    await NewsletterService.register(providerUser.email);

    try {
      if (providerInstance?.postRegistration) {
        await providerInstance.postRegistration(providerToken, create.id);
      }
    } catch (err) {
      // Don't fail registration if postRegistration fails
    }

    return create.users[0].user;
  }

  private _recordLead(
    user: Pick<User, 'id' | 'email' | 'name' | 'lastName'>,
    attribution?: Record<string, string>
  ) {
    // Attribution is best-effort and must never fail registration.
    this._attributionService.lead(user, attribution).catch(() => undefined);
  }

  private async storeProviderToken(provider: string, token: string) {
    const id = makeSecureId(64);
    await this._userService.storeProviderToken(provider, id, token);
    return id;
  }

  private async loadProviderToken(provider: string, id: string) {
    const token = await this._userService.loadProviderToken(provider, id);
    if (!token) {
      throw new BadRequestException('Invalid provider token');
    }

    return token;
  }

  private async _track(
    name: string,
    email: string,
    datafast_visitor_id: string
  ) {
    if (email && datafast_visitor_id && process.env.DATAFAST_API_KEY) {
      try {
        await fetch('https://datafa.st/api/v1/goals', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.DATAFAST_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            datafast_visitor_id: datafast_visitor_id,
            name: name,
            metadata: {
              email,
            },
          }),
        });
      } catch (err) {}
    }
  }

  // The web app's sign-up goes to the ads platforms from here, where the user
  // (and the email every platform matches with) exists, with the event id the
  // browser pixels get in the response
  private trackRegistration(
    user: User,
    ip: string,
    userAgent: string,
    pixel?: ReturnType<TrackService['identify']>
  ) {
    if (!pixel) {
      return;
    }

    this._trackService
      .track({
        eventId: pixel.uniqueId,
        event: TrackEnum.CompleteRegistration,
        ip,
        userAgent,
        user,
        identifiers: pixel.identifiers,
      })
      .catch((err) => {});
  }

  async forgot(email: string) {
    const user = await this._userService.getUserByEmail(email);
    if (!user || user.providerName !== Provider.LOCAL) {
      return false;
    }

    const resetValues = AuthChecker.signPasswordResetToken(
      user.id,
      user.sessionsValidAfter
    );

    await this._emailService.sendEmailSync(
      user.email,
      'Reset your password',
      `You have requested to reset your password. <br />Click <a href="${process.env.FRONTEND_URL}/auth/forgot/${resetValues}">here</a> to reset your password<br />The link will expire in 20 minutes`
    );
  }

  async sendDeletionLink(user: User) {
    if (user.providerName === Provider.GENERIC) {
      throw new HttpException(
        'Deletion links cannot be sent for shared merchant accounts',
        400
      );
    }

    const token = AuthChecker.signDeleteAccountToken(
      user.id,
      user.sessionsValidAfter
    );
    const { exp } = AuthChecker.verifyDeleteAccountToken(token);
    const expires = new Date(exp * 1000);

    const format = (timeZone: string) =>
      new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone,
        timeZoneName: 'short',
      }).format(expires);

    let validUntil: string;
    try {
      validUntil = format(user.timezoneName || 'UTC');
    } catch {
      // an unknown stored time zone name
      validUntil = format('UTC');
    }

    const frontendUrl = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
    await this._emailService.sendEmailSync(
      user.email,
      'Confirm your account deletion',
      `You have asked us to delete your account (${escapeHtml(
        user.email
      )}).<br />To confirm, open <a href="${frontendUrl}/delete-account/${token}">this link</a>, then click Delete Account.<br />This deletion link will expire in 20 minutes (valid until ${validUntil}). If it has expired, you can delete your account yourself from Settings in the app, or contact support for a new deletion link.<br />If you did not ask for this, you can ignore this email.`
    );
  }

  // Opened without signing in: the domain-separated 20-minute token is the
  // proof, bound to sessionsValidAfter. Never expose an expiration or
  // account-deletion oracle.
  async getDeletionLink(token: string) {
    let payload: ReturnType<typeof AuthChecker.verifyDeleteAccountToken>;
    try {
      payload = AuthChecker.verifyDeleteAccountToken(token);
    } catch {
      return { deleted: false, valid: false };
    }

    const user = await this._userService.getUserById(payload.id);
    const version = user?.sessionsValidAfter?.getTime() ?? null;
    if (
      !user ||
      user.providerName === Provider.GENERIC ||
      payload.deleteVersion !== version
    ) {
      return { deleted: false, valid: false };
    }

    return {
      deleted: false,
      valid: true,
      expires: new Date(payload.exp * 1000).toISOString(),
      email: user.email,
      providerName: user.providerName,
      ...(await this._userService.getDeleteAccountInfo(user.id)),
    };
  }

  async deleteAccountFromLink(token: string) {
    const link = await this.getDeletionLink(token);
    if (!link.valid) {
      throw new HttpException(
        'This deletion link has expired. You can delete your account yourself from Settings in the app, or contact support for a new deletion link.',
        400
      );
    }

    const { id } = AuthChecker.verifyDeleteAccountToken(token);
    await cancelBillingAndDeleteAccount(
      this._userService,
      this._paymentService,
      id
    );
  }

  async forgotReturn(body: ForgotReturnPasswordDto) {
    let resetPayload: ReturnType<typeof AuthChecker.verifyPasswordResetToken>;
    try {
      resetPayload = AuthChecker.verifyPasswordResetToken(body.token);
    } catch {
      return false;
    }

    const user = await this._userService.getUserById(resetPayload.id);
    if (!user || user.providerName !== Provider.LOCAL) {
      return false;
    }

    // Older domain-separated links have only second precision. For those,
    // reject ambiguous same-second resets but keep valid in-flight links.
    const version = user.sessionsValidAfter?.getTime() ?? null;
    if (resetPayload.resetVersion === undefined) {
      if (version !== null && resetPayload.iat * 1000 <= version) return false;
    } else if (resetPayload.resetVersion !== version) {
      return false;
    }

    return this._userService.updatePassword(
      user.id,
      body.password,
      user.sessionsValidAfter
    );
  }

  async activate(
    code: string,
    tracking: string,
    invite?: boolean | { email?: string; orgId: string; role: 'USER' | 'ADMIN'; id: string }
  ) {
    let user: Record<string, unknown>;
    try {
      const decoded = AuthChecker.verifyJWT(code);
      if (!decoded || typeof decoded !== 'object') {
        return false;
      }
      user = decoded as Record<string, unknown>;
    } catch {
      // A missing, expired, or forged code returns "cannot activate", not 500.
      return false;
    }

    if (
      typeof user.id !== 'string' ||
      !user.id ||
      typeof user.email !== 'string' ||
      !user.email ||
      user.activated !== false ||
      AuthChecker.hasCrossPurposeClaims(user)
    ) {
      return false;
    }

    const getUserAgain = await this._userService.getUserByEmail(user.email);
    if (
      !getUserAgain ||
      getUserAgain.activated ||
      getUserAgain.id !== user.id
    ) {
      return false;
    }

    // A valid team invitation presented in the activation tab is accepted
    // now. The membership was usually recorded before the activation gate;
    // `acceptInvite` then recognises the same invitation via `inviteId` so
    // this tab still receives showorg for the invited organisation.
    const selection =
      !invite && getUserAgain.inviteId
        ? await this._organizationService.activationInvitation(
            getUserAgain.id,
            getUserAgain.inviteId
          )
        : {
            addedOrg: await this.acceptInvite(
              getUserAgain,
              this.asOrgInvite(invite)
            ),
          };

    await this._userService.activateUser(getUserAgain.id);
    const activatedUser = { ...getUserAgain, activated: true };
    this._track('register', getUserAgain.email, tracking).catch(() => {});
    await NewsletterService.register(getUserAgain.email);
    return { jwt: await this.signJwt(activatedUser as any), ...selection };
  }

  async resendActivationEmail(email: string) {
    const user = await this._userService.getUserByEmail(email);

    if (!user) {
      throw new Error('User not found');
    }

    if (user.activated) {
      throw new Error('Account is already activated');
    }

    const jwt = await this.signJwt(user);

    await this._emailService.sendEmailSync(
      user.email,
      'Activate your account',
      `Click <a href="${process.env.FRONTEND_URL}/auth/activate/${jwt}">here</a> to activate your account`
    );

    return true;
  }

  oauthLink(provider: string, query?: any) {
    const providerInstance = this._providerManager.getProvider(provider);
    return providerInstance.generateLink(query);
  }

  createOAuthStateToken(provider: string, state: string) {
    // Kept in the initiating tab, separately from the public callback state.
    return AuthChecker.signJWT({
      purpose: 'oauth-state',
      provider: provider.toUpperCase(),
      state,
      exp: Math.floor(Date.now() / 1000) + 10 * 60,
    });
  }

  async checkExists(
    provider: string,
    code: string,
    redirectUri?: string,
    state?: string,
    stateToken?: string,
    addToOrg?: boolean | { orgId: string; role: 'USER' | 'ADMIN'; id: string }
  ) {
    // Only the backend's exact mobile callback URL is exempt from the
    // sessionStorage state proof, and only for providers whose token exchange
    // binds redirect_uri (GOOGLE, or APPLE authorization code / verified native
    // iOS bundle-id token). Providers that ignore redirect_uri (GITHUB, GENERIC,
    // WALLET, FARCASTER) always require a valid oauth-state proof.
    const backendUrl = process.env.BACKEND_URL?.trim().replace(/\/+$/, '');
    const mobileCallbackUrl = backendUrl
      ? `${backendUrl}/auth/oauth-mobile-callback`
      : undefined;
    const normalizedRedirectUri = redirectUri?.trim().replace(/\/+$/, '');
    const normalizedProvider = provider.toUpperCase();
    const isAppleNativeIdTokenAllowed = (() => {
      if (normalizedProvider !== 'APPLE') return false;
      const decoded = decode(code);
      if (
        !decoded ||
        typeof decoded !== 'object' ||
        decoded.iss !== 'https://appleid.apple.com'
      ) {
        // Standard Apple authorization code: exchanged with redirect_uri
        return true;
      }
      // Native iOS Sign in with Apple id_token: only exempt when native bundle ID is configured and matches aud
      const bundleId = process.env.APPLE_APP_BUNDLE_ID?.trim();
      return Boolean(bundleId) && decoded.aud === bundleId;
    })();
    const isMobileCallback =
      Boolean(mobileCallbackUrl) &&
      normalizedRedirectUri === mobileCallbackUrl &&
      (normalizedProvider === 'GOOGLE' || isAppleNativeIdTokenAllowed);

    if (!isMobileCallback) {
      try {
        const proof = AuthChecker.verifyJWT(stateToken || '') as {
          purpose?: string;
          provider?: string;
          state?: string;
          exp?: number;
        };
        if (
          !state ||
          proof.purpose !== 'oauth-state' ||
          proof.provider !== provider.toUpperCase() ||
          proof.state !== state ||
          typeof proof.exp !== 'number'
        ) {
          throw new Error('Invalid state');
        }
      } catch {
        throw new BadRequestException('Invalid state');
      }
    }

    const providerInstance = this._providerManager.getProvider(provider);
    const token = await providerInstance.getToken(code, redirectUri);
    const user = !!token && (await providerInstance.getUser(token));
    if (!user || !user.id) {
      throw new BadRequestException('Sign-in expired, please sign in again');
    }
    const checkExists = await this._userService.getUserByProvider(
      user.id,
      provider as Provider
    );
    if (checkExists) {
      // Existing user signing in via OAuth while holding a valid team invite.
      // This path bypasses routeAuth, so join the inviting org here too (OAuth
      // accounts are always activated, so there is no activation gate to clear).
      const addedOrg = await this.acceptInvite(
        checkExists,
        this.asOrgInvite(addToOrg)
      );
      return { jwt: await this.signJwt(checkExists), addedOrg };
    }

    await this.requireRegistrationEnabled(provider);
    return { token: await this.storeProviderToken(provider, token) };
  }

  public async signJwt(user: User) {
    if (user.password) {
      delete user.password;
    }

    // A user read back from a token (activation) still has its times; the
    // new token gets its own fresh iat and 365d expiry.
    const { iat: _iat, exp: _exp, ...payload } = user as User & {
      iat?: number;
      exp?: number;
    };

    // As long as the auth cookie lives
    // Separate simultaneous logins even when the account and iat match.
    return AuthChecker.signJWT({ ...payload, jti: randomUUID() }, { expiresIn: '365d' });
  }

  async ssoLogin(ssoToken: string) {
    const { merchantId, merchantName } = await this._ssoService.verifyToken(ssoToken);

    const email = merchantId + SSO_MERCHANT_EMAIL_SUFFIX;
    const existing = await this._userService.getUserByProvider(merchantId, Provider.GENERIC);
    if (
      existing &&
      (!existing.activated ||
        existing.deletedAt ||
        existing.providerName !== Provider.GENERIC ||
        existing.providerId !== merchantId ||
        existing.email !== email)
    ) {
      throw new ForbiddenException('Merchant account mismatch');
    }
    const orgId = await this._organizationService.getSsoWorkspaceId(
      existing?.id,
      merchantId
    );
    if (existing && orgId) return { user: existing, orgId };
    if (existing || orgId) throw new ForbiddenException('Merchant workspace mismatch');

    const create = await this._organizationService.createOrgAndUser(
      {
        company: merchantName,
        email,
        password: '',
        provider: Provider.GENERIC,
        providerId: merchantId,
        datafast_visitor_id: undefined,
      },
      'sso-auto',
      'sso-client'
    );

    if (!create.id || create.users.length !== 1) {
      throw new ForbiddenException('Merchant creation failed');
    }
    return { user: create.users[0].user, orgId: create.id };
  }
}
