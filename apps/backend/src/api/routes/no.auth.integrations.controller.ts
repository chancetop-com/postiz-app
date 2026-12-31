import { timingSafeEqual } from 'crypto';
import {
  Body,
  Controller,
  Get,
  HttpException,
  Param,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { ConnectIntegrationDto } from '@gitroom/nestjs-libraries/dtos/integrations/connect.integration.dto';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import { ApiTags } from '@nestjs/swagger';
import { NotEnoughScopesFilter } from '@gitroom/nestjs-libraries/integrations/integration.missing.scopes';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { AuthTokenDetails } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { NotEnoughScopes } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';

const browserTokensEqual = (expected: string, actual: string): boolean => {
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(actual);
  return (
    expectedBuf.length === actualBuf.length &&
    timingSafeEqual(expectedBuf, actualBuf)
  );
};

@ApiTags('Integrations')
@Controller('/integrations')
export class NoAuthIntegrationsController {
  constructor(
    private _integrationManager: IntegrationManager,
    private _integrationService: IntegrationService,
    private _refreshIntegrationService: RefreshIntegrationService,
    private _organizationService: OrganizationService,
    private _permissionsService: PermissionsService
  ) {}

  @Get('/')
  getIntegrations() {
    return this._integrationManager.getAllIntegrations();
  }

  @Post('/social-connect/:integration')
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  @UseFilters(new NotEnoughScopesFilter())
  async connectSocialMedia(
    @Param('integration') integration: string,
    @Body() body: ConnectIntegrationDto,
    @Req() req?: Request
  ) {
    if (
      !this._integrationManager
        .getAllowedSocialsIntegrations()
        .includes(integration)
    ) {
      throw new HttpException('Integration not allowed', 400);
    }

    const integrationProvider =
      this._integrationManager.getSocialIntegration(integration);

    // Read-only authorization lookup and cross-browser confirmation happen
    // strictly before claiming/consuming state, before beginCallback(), and
    // outside any link.redirectUrl error-wrapping catch.
    const peekedLink = await this._integrationService.peekConnectAuthorization(
      body.state,
      integration
    );
    const authorization = await this._integrationService.callbackAuthorization(
      body.state,
      integration,
      peekedLink
    );
    const org = await this._organizationService.getOrgById(
      authorization.organization
    );
    if (!org || org.deletedAt)
      throw new HttpException('Organization not found', 404);

    // Dashboard and Connect Link flows mint a tab-scoped connect-browser-token
    // header instead of cookies; Public API and Enterprise links mint none and
    // therefore require explicit confirmation on callback (no NOT_SECURED skip).
    const expectedBrowser = await this._integrationService.readConnectBrowser(
      body.state
    );
    const rawBrowserHeader = req?.headers?.['connect-browser-token'];
    const clientBrowser = Array.isArray(rawBrowserHeader)
      ? rawBrowserHeader[0]
      : rawBrowserHeader;
    if (
      !body.confirmed &&
      (!expectedBrowser ||
        !clientBrowser ||
        !browserTokensEqual(expectedBrowser, clientBrowser))
    ) {
      throw new HttpException(
        {
          confirm: {
            platform: integrationProvider.name,
            workspace: org.name,
          },
        },
        428
      );
    }

    const link = peekedLink
      ? await this._integrationService.claimConnectAuthorization(
          body.state,
          integration
        )
      : undefined;
    if (peekedLink && !link) {
      throw new HttpException(
        'This connection link expired or was already used, please connect the channel again',
        400
      );
    }

    if (!link) {
      try {
        return await this.finishOAuth(
          integration,
          body,
          undefined,
          authorization,
          org
        );
      } catch (err) {
        if (err instanceof NotEnoughScopes) {
          const { returnURL } =
            await this._integrationService.callbackDestinations(body.state);
          throw new NotEnoughScopes(err.message, returnURL || undefined);
        }
        throw err;
      }
    }

    try {
      if (!body.code)
        throw new HttpException('Authorization was cancelled', 400);
      return await this.finishOAuth(
        integration,
        body,
        link,
        authorization,
        org
      );
    } catch (err) {
      if (!link.redirectUrl) throw err;
      const status =
        err instanceof HttpException
          ? err.getStatus()
          : err instanceof NotEnoughScopes
          ? 409
          : 500;
      const message =
        err instanceof HttpException || err instanceof NotEnoughScopes
          ? err.message
          : 'Could not connect the channel';
      throw new HttpException({ message, returnURL: link.redirectUrl }, status);
    }
  }

  private async finishOAuth(
    integration: string,
    body: ConnectIntegrationDto,
    link:
      | {
          org: string;
          token: string;
          codeVerifier: string;
          redirectUrl?: string;
          allowMultiple?: boolean;
        }
      | undefined,
    authorization: {
      verifier: string;
      organization: string;
      dashboardTelegram: Awaited<
        ReturnType<IntegrationService['telegramCallbackState']>
      >;
    },
    org: any
  ) {
    const integrationProvider =
      this._integrationManager.getSocialIntegration(integration);

    const telegram = integration === 'telegram';
    const { verifier: storedVerifier, dashboardTelegram } = authorization;

    const retryable = !link && !!integrationProvider.customFields;
    const { details, refresh, onboarding } =
      await this._integrationService.beginCallback(
        body.state,
        {
          link: !!link,
          telegram,
          retryable,
          external: !!integrationProvider.externalUrl,
        },
        dashboardTelegram
      );

    // a sign-in cancelled or denied on the platform comes back without a code
    if (!telegram && !body.code) {
      console.log(
        `Connect rejected for ${integration} in organization ${org.id}: no code in the callback`
      );
      throw new NotEnoughScopes('Authentication failed');
    }

    // the login that did a reconnect, the channel's root moves to it
    let reconnectedBy: string | undefined;

    const {
      error,
      accessToken,
      expiresIn,
      refreshToken,
      id,
      name,
      picture,
      username,
      additionalSettings,
      appScopedId,
      scopes,
    } = await new Promise<AuthTokenDetails>(async (res) => {
      try {
        const auth = telegram
          ? await this._integrationService.authenticateTelegram(
              storedVerifier,
              dashboardTelegram ? body.state : undefined
            )
          : await integrationProvider.authenticate(
              {
                code: body.code,
                codeVerifier: integrationProvider.customFields
                  ? 'none'
                  : storedVerifier,
                refresh: link ? undefined : body.refresh,
              },
              details ? JSON.parse(details) : undefined
            );

        if (typeof auth === 'string') {
          return res({
            error: auth,
            accessToken: '',
            id: '',
            name: '',
            picture: '',
            username: '',
            additionalSettings: [],
          });
        }

        if (refresh && integrationProvider.reConnect) {
          console.log('reconnect');
          try {
            const newAuth = await integrationProvider.reConnect(
              auth.id,
              refresh,
              auth.accessToken
            );
            reconnectedBy = auth.id ? String(auth.id) : undefined;
            // keep the fresh refresh token and expiration from the new
            // authentication, otherwise the stored refresh token is wiped and
            // the channel breaks again as soon as the access token expires
            return res({
              ...newAuth,
              refreshToken: auth.refreshToken,
              expiresIn: auth.expiresIn,
              scopes: auth.scopes,
            });
          } catch (err: any) {
            return res({
              error: err.message,
              accessToken: '',
              id: '',
              name: '',
              picture: '',
              username: '',
              additionalSettings: [],
            });
          }
        }

        return res(auth);
      } catch (err) {
        if (err instanceof NotEnoughScopes) {
          return res({
            error: err.message,
            accessToken: '',
            id: '',
            name: '',
            picture: '',
            username: '',
            additionalSettings: [],
          });
        }

        console.log(`Authentication failed for ${integration}:`, err);
        return res({
          error: 'Authentication failed',
          accessToken: '',
          id: '',
          name: '',
          picture: '',
          username: '',
          additionalSettings: [],
        });
      }
    });

    if (error) {
      console.log(
        `Connect rejected for ${integration} in organization ${org.id}${
          refresh ? `, reconnect of channel ${refresh}` : ''
        }: ${error}`
      );
      throw new NotEnoughScopes(error);
    }

    if (!id) {
      throw new NotEnoughScopes('Invalid API key');
    }

    let validName = name;
    if (!validName) {
      if (username) {
        validName = username.split('.')[0] ?? username;
      } else {
        validName = `Channel_${String(id).slice(0, 8)}`;
      }
    }

    if (
      process.env.STRIPE_PUBLISHABLE_KEY &&
      org.isTrailing &&
      (await this._integrationService.checkPreviousConnections(
        org.id,
        String(id)
      ))
    ) {
      throw new HttpException('', 412);
    }

    if (link && integrationProvider.isBetweenSteps) {
      const pending = await this._integrationService.stageConnectLinkPages(
        link.token,
        body.state,
        integrationProvider,
        {
          id,
          name: validName,
          accessToken,
          refreshToken,
          expiresIn,
          username,
          picture,
          additionalSettings,
          scopes,
        },
        +body.timezone
      );
      const picker =
        link.allowMultiple === true && integrationProvider.multiAdd
          ? await this.multiplePagePicker(org.id, pending.pages, 0)
          : {};
      return {
        ...pending,
        ...picker,
        onboarding: false,
        returnURL: link.redirectUrl,
      };
    }

    // Fetch pages if this is a two-step provider and not a refresh, before
    // writing any row or consuming a plan slot (e.g. YouTube with 0 channels).
    let pages: any[] = [];
    if (integrationProvider.isBetweenSteps && !refresh) {
      try {
        pages = await this._integrationService.listConnectPages(
          integrationProvider,
          accessToken
        );
      } catch (err) {
        console.log('Failed to fetch pages:', err);
        throw new NotEnoughScopes(
          err instanceof NotEnoughScopes
            ? err.message
            : 'We could not load the pages or accounts of this channel right now, please try connecting it again in a few minutes'
        );
      }
    }

    // Resolve the source here, then move it together with the credential and
    // quota writes. A rejected connect leaves its original channel intact.
    const account = { id: String(id), username };
    let migration:
      | Awaited<ReturnType<IntegrationService['findReconnectMigration']>>
      | Awaited<ReturnType<IntegrationService['findMigrationOnConnect']>>;
    if (refresh && String(id) !== String(refresh)) {
      try {
        migration = await this._integrationService.findReconnectMigration(
          org.id,
          refresh,
          integration,
          account
        );
      } catch (err) {
        console.log(
          `Reconnect rejected for ${integration} channel ${refresh} in organization ${org.id}, connected account ${id}:`,
          err
        );
        throw err;
      }
    } else if (!refresh && !link) {
      migration = await this._integrationService.findMigrationOnConnect(
        org.id,
        integration,
        account
      );
    }

    const existing = await this._integrationService.getIntegrationByInternalId(
      org.id,
      String(id)
    );

    // The guard skips this route (no org on the request), and the plan was
    // checked when the auth URL was made, up to an hour ago
    if (!migration && !existing) {
      const ability = await this._permissionsService.check(
        org.id,
        org.createdAt,
        'USER',
        [[AuthorizationActions.Create, Sections.CHANNEL]]
      );
      if (!ability.can(AuthorizationActions.Create, Sections.CHANNEL)) {
        throw new NotEnoughScopes(
          'This Postiz workspace reached the channel limit of its plan, it has to be upgraded before another channel can be added'
        );
      }
    }

    const createUpdate =
      await this._integrationService.createOrUpdateIntegration(
        additionalSettings,
        !!integrationProvider.oneTimeToken,
        org.id,
        validName.trim(),
        picture,
        'social',
        String(id),
        integration,
        accessToken,
        refreshToken,
        expiresIn,
        username,
        refresh ? false : integrationProvider.isBetweenSteps,
        link ? undefined : body.refresh,
        +body.timezone,
        details
          ? AuthService.fixedEncryption(details)
          : integrationProvider.customFields
          ? AuthService.fixedEncryption(
              Buffer.from(body.code, 'base64').toString()
            )
          : integrationProvider.isChromeExtension
          ? AuthService.fixedEncryption(
              Buffer.from(body.code, 'base64').toString()
            )
          : undefined,
        {
          ...(!link && { dashboard: true }),
          ...((integrationProvider.customFields ||
            integrationProvider.isWeb3 ||
            integrationProvider.externalUrl ||
            integrationProvider.isChromeExtension) && {
            requireSameProvider: true,
          }),
          ...(retryable && {
            customFieldsState: { state: body.state, verifier: storedVerifier },
          }),
          ...(migration && {
            migration: {
              id: migration.id,
              internalId: migration.internalId,
              providerIdentifier: migration.providerIdentifier,
            },
          }),
          channelLimit: await this._permissionsService.channelLimit(org.id),
          scopes,
          ...(appScopedId ? { appScopedId } : {}),
          rootInternalId: link
            ? undefined
            : reconnectedBy ||
              (integrationProvider.oneTimeToken &&
              !(refresh && integrationProvider.reConnect)
                ? String(id)
                : undefined),
        }
      );

    if (retryable) {
      await this._integrationService.completeCustomFieldsCallback(body.state);
    }
    this._refreshIntegrationService
      .startRefreshWorkflow(org.id, createUpdate.id, integrationProvider)
      .catch((err) => {
        console.log(err);
      });

    if (dashboardTelegram && createUpdate)
      await this._integrationService.completeTelegramCallback(body.state);

    if (integrationProvider.isBetweenSteps && !refresh) {
      await this._integrationService.rememberDashboardSelection(
        body.state,
        createUpdate.id,
        org.id
      );
    }
    const { webhookUrl, returnURL } =
      await this._integrationService.callbackDestinations(
        body.state,
        link?.redirectUrl
      );
    if (webhookUrl) {
      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            params: AuthService.signJWT({
              apiKey: org.apiKey,
            }),
          }),
          // @ts-ignore — undici option, not in lib.dom fetch types
          dispatcher: getSsrfSafeDispatcher(),
        });
      } catch (err) {}

    }
    await this._integrationService.completeCallbackDestinations(
      body.state,
      webhookUrl,
      returnURL
    );

    const multiAdd =
      integrationProvider.multiAdd && (!link || link.allowMultiple === true);
    const picker =
      multiAdd && pages.length
        ? await this.multiplePagePicker(org.id, pages, 1)
        : {};

    const extensionToken = integrationProvider.isChromeExtension
      ? AuthService.signJWT({
          integrationId: createUpdate.id,
          organizationId: org.id,
          internalId: String(id),
          provider: integration,
        })
      : undefined;

    // Never leak stored credentials (signed/encrypted secrets) back to the
    // caller. These columns hold the integration access token, refresh token
    // and encrypted custom instance details and must stay server-side.
    const {
      token: _token,
      refreshToken: _refreshToken,
      customInstanceDetails: _customInstanceDetails,
      ...safeIntegration
    } = createUpdate as any;

    return {
      ...safeIntegration,
      onboarding: onboarding === 'true',
      pages,
      ...(multiAdd && { multiAdd: true }),
      ...picker,
      ...(returnURL ? { returnURL } : {}),
      ...(extensionToken ? { extensionToken } : {}),
    };
  }

  // A pending dashboard login has already occupied a slot. A Connect Link
  // keeps its credentials in Redis until the recipient actually selects pages.
  private async multiplePagePicker<T extends { id: string }>(
    org: string,
    pages: T[],
    reservedSlots: number
  ) {
    const connected = new Set(
      (await this._integrationService.getIntegrationsList(org))
        .filter((channel) => !channel.refreshNeeded)
        .map((channel) => channel.internalId)
    );
    const limit = await this._permissionsService.channelLimit(org);
    return {
      multiAdd: true,
      pages: pages.map((page) => ({
        ...page,
        connected: connected.has(String(page.id)),
      })),
      maxNew:
        limit === undefined
          ? undefined
          : Math.max(0, limit - connected.size) + reservedSlots,
    };
  }

  // Capped per IP, since a save can ask the platform about many pages
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 30, ttl: 3600000 } })
  @Post('/public/provider/:id/connect')
  async saveProviderPage(@Param('id') id: string, @Body() body: any) {
    if (!body.state) {
      throw new Error('Invalid state');
    }

    if (id.startsWith('selection-')) {
      return this._integrationService.completeConnectLinkPage(
        body.state,
        id,
        body,
        (org) => this._permissionsService.channelLimit(org)
      );
    }
    return this._integrationService.completeDashboardSelection(
      body.state,
      id,
      body,
      (org) => this._permissionsService.channelLimit(org)
    );
  }

  // The page of a connect link (POST /public/v1/integrations/connect), the
  // person who opens it may have no Postiz account
  @Get('/public/connect/:token')
  getConnectLink(@Param('token') token: string) {
    return this._integrationService.getConnectLink(token);
  }

  // Capped per IP, since every attempt asks the platform for a new auth URL
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 30, ttl: 3600000 } })
  @Post('/public/connect/:token')
  async startConnectLink(
    @Param('token') token: string,
    @Res({ passthrough: true }) response?: Response
  ) {
    // There is no org on the request for @CheckPolicies, and the link can be
    // older than the last channel the plan allows (or come from the MCP)
    const org = await this._organizationService.getOrgById(
      await this._integrationService.getConnectLinkOrganization(token)
    );
    if (!org || org.deletedAt) {
      throw new HttpException(
        'This connection link expired, please ask for a new one',
        404
      );
    }

    const ability = await this._permissionsService.check(
      org.id,
      org.createdAt,
      'USER',
      [[AuthorizationActions.Create, Sections.CHANNEL]]
    );
    if (!ability.can(AuthorizationActions.Create, Sections.CHANNEL)) {
      throw new HttpException(
        'This Postiz workspace reached the channel limit of its plan, it has to be upgraded before another channel can be added',
        400
      );
    }

    const browser = makeSecureId(32);
    const result = await this._integrationService.startConnectLink(
      token,
      browser
    );
    response?.setHeader('connect-browser-token', browser);
    return result;
  }

  @Post('/extension-refresh')
  async extensionRefreshCookies(
    @Body() body: { jwt: string; cookies: string }
  ) {
    let payload: any;
    try {
      payload = AuthService.verifyJWT(body.jwt);
    } catch {
      throw new HttpException('Invalid token', 401);
    }

    const { integrationId, organizationId, internalId, provider } = payload;
    if (
      !integrationId ||
      typeof integrationId !== 'string' ||
      !organizationId ||
      typeof organizationId !== 'string' ||
      !internalId ||
      typeof internalId !== 'string' ||
      !provider ||
      typeof provider !== 'string' ||
      AuthService.hasCrossPurposeClaims(payload)
    ) {
      throw new HttpException('Invalid token payload', 400);
    }

    const integration = await this._integrationService.getIntegrationById(
      organizationId,
      integrationId
    );
    if (
      !integration ||
      integration.internalId !== internalId ||
      integration.providerIdentifier !== provider
    ) {
      throw new HttpException('Integration not found', 404);
    }

    const integrationProvider =
      this._integrationManager.getSocialIntegration(provider);
    if (!integrationProvider?.isChromeExtension) {
      throw new HttpException('Not a Chrome extension integration', 400);
    }

    const authResult = await integrationProvider.authenticate({
      code: body.cookies,
      codeVerifier: '',
    });

    if (typeof authResult === 'string') {
      throw new HttpException(authResult, 400);
    }

    if (String(authResult.id) !== String(integration.internalId)) {
      await this._integrationService.refreshNeeded(
        organizationId,
        integrationId
      );
      return { success: false, reason: 'account_mismatch' };
    }

    await this._integrationService.createOrUpdateIntegration(
      undefined,
      false,
      organizationId,
      integration.name,
      undefined,
      'social',
      integration.internalId,
      integration.providerIdentifier,
      authResult.accessToken,
      '',
      authResult.expiresIn,
      undefined,
      false,
      undefined,
      undefined,
      // stored encrypted like connectSocialMedia does, never signed: the
      // cookies JSON comes from the request
      AuthService.fixedEncryption(
        Buffer.from(body.cookies, 'base64').toString()
      )
    );

    return { success: true };
  }
}
