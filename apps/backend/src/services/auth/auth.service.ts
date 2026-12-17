import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Provider, User } from '@prisma/client';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { SELF_REGISTRATION_ENABLED } from '@gitroom/helpers/auth/self.registration';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import { SsoService } from '@gitroom/backend/services/auth/sso.service';
import dayjs from 'dayjs';
import { ForgotReturnPasswordDto } from '@gitroom/nestjs-libraries/dtos/auth/forgot-return.password.dto';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { NewsletterService } from '@gitroom/nestjs-libraries/newsletter/newsletter.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';

@Injectable()
export class AuthService {
  constructor(
    private _userService: UsersService,
    private _organizationService: OrganizationService,
    private _emailService: EmailService,
    private _providerManager: AuthProviderManager,
    private _ssoService: SsoService,
    private _attributionService: AttributionService,
    private _trackService: TrackService
  ) {}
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
      if (process.env.DISALLOW_PLUS && body.email.includes('+')) {
        throw new Error('Email with plus sign is not allowed');
      }
      if (body instanceof CreateOrgUserDto) {
        body.email = body.email.toLowerCase();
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

    if (!providerUser) {
      throw new Error('Invalid provider token');
    }

    const user = await this._userService.getUserByProvider(
      providerUser.id,
      provider
    );
    if (user) {
      return user;
    }

    await this.requireRegistrationEnabled(provider);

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
      throw new Error('Invalid provider token');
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
    const user = AuthChecker.verifyJWT(code) as {
      id: string;
      activated: boolean;
      email: string;
    };
    if (user.id && !user.activated) {
      const getUserAgain = await this._userService.getUserByEmail(user.email);
      if (!getUserAgain || getUserAgain.activated) {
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

      await this._userService.activateUser(user.id);
      user.activated = true;
      this._track('register', user.email, tracking).catch((err) => {});
      await NewsletterService.register(user.email);
      return { jwt: await this.signJwt(user as any), ...selection };
    }

    return false;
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
    // Native clients keep their existing redirect_uri flow. Browser callbacks
    // must carry the signed, expiring proof stored in their sessionStorage.
    if (!redirectUri) {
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
    const user = await providerInstance.getUser(token);
    if (!user) {
      throw new Error('Invalid user');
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

    const existing = await this._userService.getUserByProvider(merchantId, Provider.GENERIC);
    if (existing) {
      const orgs = await this._organizationService.getOrgsByUserId(existing.id);
      return {
        user: existing,
        orgId: orgs[0]?.id ?? null,
      };
    }

    const create = await this._organizationService.createOrgAndUser(
      {
        company: merchantName,
        email: `${merchantId}@sso.merchant`,
        password: '',
        provider: Provider.GENERIC,
        providerId: merchantId,
        datafast_visitor_id: undefined,
      },
      'sso-auto',
      'sso-client'
    );

    return {
      user: create.users[0].user,
      orgId: create.id ?? null,
    };
  }
}
