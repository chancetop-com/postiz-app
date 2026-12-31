import { SocialCommentService } from '../social-comments/social-comment.service';
import { recheckInbox } from '../direct-messages/inbox.signals';
import { DirectMessageDeletionService } from '../direct-messages/deletion.service';
import {
  collaborationReconnect,
  collaborationReconnectLink,
} from '@gitroom/helpers/utils/collaboration-reconnect';
import { analyticsPeriodTotal } from '@gitroom/helpers/utils/analytics-period-total';
import { TelegramProvider } from '@gitroom/nestjs-libraries/integrations/social/telegram.provider';
import { browserIntegrationName } from '@gitroom/helpers/utils/browser-publishing';
import { BrowserChannelActor } from '../browser-publishing/channel-access';
import {
  forwardRef,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  IntegrationRepository,
  ConnectLinkBinding,
} from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import {
  ConnectLinkRepository,
  type ChannelAuthorizationOptions,
} from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import {
  AnalyticsData,
  AuthTokenDetails,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import type { InboxChannel, InboxGrant } from '../direct-messages/viewer.access';
import { Integration, Organization } from '@prisma/client';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import dayjs from 'dayjs';
import { timer } from '@gitroom/helpers/utils/timer';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import {
  commentAutomationsEnabled,
  socialInboxIntakeEnabled,
  directMessagesEnabledFor,
  directMessagesAutomationsEnabledFor,
} from '@gitroom/helpers/utils/automations.enabled';
import {
  NotEnoughScopes,
  RefreshToken,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { IntegrationTimeDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.time.dto';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { PlugDto } from '@gitroom/nestjs-libraries/dtos/plugs/plug.dto';
import { difference, uniq } from 'lodash';
import utc from 'dayjs/plugin/utc';
import { AutopostRepository } from '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.repository';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { publishInboxChange } from '../direct-messages/inbox.events';
import { queueRecovery } from '../direct-messages/recovery.job';
import { TemporalService } from 'nestjs-temporal-core';
import { randomBytes } from 'crypto';
import { ApplicationFailure } from '@temporalio/common';
import {
  EncryptionService,
  integrationEncryptedFields,
} from '@gitroom/nestjs-libraries/services/encryption.service';
import { isReusableRefreshCredential } from '@gitroom/nestjs-libraries/integrations/refresh.credential';

import { confirmSelectedPage, runPageBatch, selectedPageId } from './page-selection';

interface ChannelCredentials {
  additionalSettings?:
    | {
        title: string;
        description: string;
        type: 'checkbox' | 'text' | 'textarea';
        value: any;
        regex?: string;
      }[]
    | undefined;
  oneTimeToken: boolean;
  org: string;
  name: string;
  picture?: string | undefined;
  type: 'article' | 'social';
  internalId: string;
  provider: string;
  token: string;
  refreshToken?: string;
  expiresIn?: number;
  username?: string;
  isBetweenSteps?: boolean;
  refresh?: string;
  timezone?: number;
  customInstanceDetails?: string;
  bindingOrRoot?: ConnectLinkBinding | string;
}

interface ConnectPage {
  id: string;
  name: string;
  username?: string;
  pageId?: string;
  locationName?: string;
  accountName?: string;
  picture?: string | { data: { url: string } };
  address?: string;
  subscriberCount?: string;
  disabledReason?: string;
}

interface PendingConnectSelection {
  token: string;
  auth: AuthTokenDetails;
  pages: ConnectPage[];
  timezone: number;
  authorizedAt: number;
}

dayjs.extend(utc);

@Injectable()
export class IntegrationService {
  private storage = UploadFactory.createStorage();
  constructor(
    private _integrationRepository: IntegrationRepository,
    private _autopostsRepository: AutopostRepository,
    private _integrationManager: IntegrationManager,
    private _notificationService: NotificationService,
    @Inject(forwardRef(() => RefreshIntegrationService))
    private _refreshIntegrationService: RefreshIntegrationService,
    private _temporalService: TemporalService,
    private _encryptionService: EncryptionService,
    private readonly connectLinks: ConnectLinkRepository,
    private readonly deletions?: DirectMessageDeletionService,
    private readonly socialComments?: SocialCommentService
  ) {}

  async changeActiveCron(orgId: string) {
    const data = await this._autopostsRepository.getAutoposts(orgId);

    for (const item of data.filter((f) => f.active)) {
      try {
        await this._temporalService.terminateWorkflow(`autopost-${item.id}`);
      } catch (err) {}
    }

    return true;
  }

  getMentions(platform: string, q: string) {
    return this._integrationRepository.getMentions(platform, q);
  }

  insertMentions(
    platform: string,
    mentions: { name: string; username: string; image: string }[]
  ) {
    return this._integrationRepository.insertMentions(platform, mentions);
  }

  async setTimes(
    orgId: string,
    integrationId: string,
    times: IntegrationTimeDto
  ) {
    return this._integrationRepository.setTimes(orgId, integrationId, times);
  }

  updateProviderSettings(org: string, id: string, additionalSettings: string) {
    return this._integrationRepository.updateProviderSettings(
      org,
      id,
      additionalSettings
    );
  }

  checkPreviousConnections(org: string, id: string) {
    return this._integrationRepository.checkPreviousConnections(org, id);
  }

  private async storeProfilePicture(
    merchantId: string,
    picture?: string,
    currentPicture?: string
  ) {
    if (!picture) return picture;

    if (process.env.STORAGE_PROVIDER === 'azure') {
      // Reuse a path already saved for this organization's channel.
      if (
        picture === currentPicture &&
        !/[?#]/.test(picture) &&
        this.storage.publicUrl &&
        picture.startsWith(this.storage.publicUrl(''))
      ) {
        return picture;
      }
    } else {
      const hosted = [
        process.env.FRONTEND_URL,
        process.env.CLOUDFLARE_BUCKET_URL,
        'https://imagedelivery.net',
      ];
      if (
        hosted.some(
          (base) => base && picture.startsWith(base.replace(/\/$/, '') + '/')
        )
      ) {
        return picture;
      }
    }

    return this.storage.uploadSimple(picture, merchantId);
  }

  async createOrUpdateIntegration(
    additionalSettings:
      | {
          title: string;
          description: string;
          type: 'checkbox' | 'text' | 'textarea';
          value: any;
          regex?: string;
        }[]
      | undefined,
    oneTimeToken: boolean,
    org: string,
    name: string,
    picture: string | undefined,
    type: 'article' | 'social',
    internalId: string,
    provider: string,
    token: string,
    refreshToken = '',
    expiresIn?: number,
    username?: string,
    isBetweenSteps = false,
    refresh?: string,
    timezone?: number,
    customInstanceDetails?: string,
    bindingOrRoot?: ConnectLinkBinding | string
  ) {
    return this.saveChannelCredentials({
      additionalSettings,
      oneTimeToken,
      org,
      name,
      picture,
      type,
      internalId,
      provider,
      token,
      refreshToken,
      expiresIn,
      username,
      isBetweenSteps,
      refresh,
      timezone,
      customInstanceDetails,
      bindingOrRoot,
    });
  }

  private async saveChannelCredentials({
    additionalSettings,
    oneTimeToken,
    org,
    name,
    picture,
    type,
    internalId,
    provider,
    token,
    refreshToken = '',
    expiresIn,
    username,
    isBetweenSteps = false,
    refresh,
    timezone,
    customInstanceDetails,
    bindingOrRoot,
  }: ChannelCredentials) {
    const binding: ConnectLinkBinding | undefined =
      typeof bindingOrRoot === 'string'
        ? { rootInternalId: bindingOrRoot }
        : bindingOrRoot;
    const uploadedPicture = await this.storeProfilePicture(org, picture).catch(
      (err) => {
        console.log('Failed to upload profile picture:', err);
        return undefined;
      }
    );

    const migration =
      binding &&
      !binding.migration &&
      !binding.dashboard &&
      !binding.rootInternalId
        ? await this.findMigrationOnConnect(org, provider, {
            id: internalId,
            username: username || '',
          })
        : undefined;
    const save = () =>
      this._integrationRepository.createOrUpdateIntegration(
        additionalSettings,
        oneTimeToken,
        org,
        name,
        uploadedPicture,
        type,
        internalId,
        provider,
        token,
        refreshToken,
        expiresIn,
        username,
        isBetweenSteps,
        refresh,
        timezone,
        customInstanceDetails,
        migration
          ? {
              ...binding,
              migration: {
                id: migration.id,
                internalId: migration.internalId,
                providerIdentifier: migration.providerIdentifier,
              },
            }
          : binding
      );
    const saved = await (binding?.customFieldsState
      ? this.connectLinks.saveWithCustomFieldsState(
          binding.customFieldsState,
          save
        )
      : save());
    if (saved && !saved.inBetweenSteps) {
      if (socialInboxIntakeEnabled(saved.providerIdentifier))
        await this.socialComments?.connected(saved).catch(() => {});
      await this.checkDirectMessages(saved, true).catch(() => {});
    }
    return saved;
  }

  // Channels connected before their permissions were saved: the platform is
  // asked what their token has, in the background and once a day at most per
  // channel, so a channel that already has a permission is not asked to
  // reconnect for it. Only when a feature needs them (automations).
  async fillMissingScopes(
    org: string,
    integrations: Pick<
      Integration,
      'id' | 'scopes' | 'providerIdentifier' | 'disabled' | 'refreshNeeded'
    >[]
  ) {
    if (!commentAutomationsEnabled()) {
      return;
    }

    for (const integration of integrations) {
      if (
        integration.scopes ||
        integration.disabled ||
        integration.refreshNeeded ||
        !this._integrationManager.getSocialIntegration(
          integration.providerIdentifier
        )?.grantedScopes
      ) {
        continue;
      }

      try {
        if (
          !(await this._integrationRepository.claimScopeProbe(integration.id))
        ) {
          continue;
        }

        const full = await this._integrationRepository.getIntegrationById(
          org,
          integration.id
        );
        if (!full || full.scopes || full.deletedAt) {
          continue;
        }

        const scopes = await this._integrationManager.getSocialIntegration(
          full.providerIdentifier
        ).grantedScopes!(full);
        if (scopes?.length) {
          await this._integrationRepository.fillScopes(org, full.id, scopes);
        }
      } catch (err) {
        /** tried again tomorrow **/
      }
    }
  }

  // The permissions a channel has: the ones it was connected with, or for
  // channels connected before they were saved, the required ones (a connect
  // without them fails) except those a reconnect feature needs: these were
  // added after it was connected
  getGrantedScopes(
    integration: Pick<Integration, 'scopes' | 'providerIdentifier'>
  ) {
    try {
      const scopes = JSON.parse(integration.scopes || 'null');
      if (Array.isArray(scopes)) {
        return scopes as string[];
      }
    } catch (err) {
      /** saved before **/
    }

    const provider = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    );
    return (provider?.scopes || []).filter(
      (scope) =>
        !(provider?.features || []).some(
          (feature) => feature.pages?.length && feature.scopes.includes(scope)
        )
    );
  }

  // A channel that works but would gain features from reauthorization
  reconnectSuggested(
    integration: Pick<
      Integration,
      | 'scopes'
      | 'providerIdentifier'
      | 'disabled'
      | 'refreshNeeded'
      | 'inBetweenSteps'
      | 'internalId'
      | 'rootInternalId'
    >
  ) {
    return (
      !integration.disabled &&
      !integration.refreshNeeded &&
      !this.needsPageSelection(
        integration,
        this._integrationManager.getSocialIntegration(
          integration.providerIdentifier
        )
      ) &&
      !!this.missingFeatures(integration).length
    );
  }

  // The features reauthorization would add to a channel
  missingFeatures(
    integration: Pick<Integration, 'scopes' | 'providerIdentifier'>
  ) {
    const granted = this.getGrantedScopes(integration);
    const provider = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    );
    return (provider?.features || [])
      .filter(
        (feature) =>
          feature.pages?.length &&
          !feature.scopes.every((s) => granted.includes(s))
      )
      .map(({ key, title, description, pages }) => ({
        key,
        title,
        description,
        pages,
      }));
  }

  updateIntegrationGroup(org: string, id: string, group: string) {
    return this._integrationRepository.updateIntegrationGroup(org, id, group);
  }

  updateOnCustomerName(org: string, id: string, name: string) {
    return this._integrationRepository.updateOnCustomerName(org, id, name);
  }

  async getIntegrationsList(
    org: string,
    discoverBrowser = false,
    actor?: BrowserChannelActor
  ) {
    const channels = await this._integrationRepository.getIntegrationsList(
      org,
      discoverBrowser,
      actor,
      true
    );
    return channels.map(({ directMessageCapability, ...channel }) => ({
      ...channel,
      name: browserIntegrationName(channel),
      directMessages: this.directMessageAccess(
        channel,
        directMessageCapability
      ),
    }));
  }

  directMessageAccess(
    channel: InboxChannel,
    capability?: InboxGrant | null
  ) {
    if (
      !directMessagesEnabledFor(channel.providerIdentifier) ||
      channel.browserBindingId ||
      this._integrationManager.isHiddenProvider(channel.providerIdentifier)
    )
      return;
    const provider = this._integrationManager.getSocialIntegration(
      channel.providerIdentifier
    );
    if (!provider?.probeDirectMessages) return;
    if (
      capability?.retired ||
      channel.disabled ||
      channel.deletedAt ||
      channel.inBetweenSteps ||
      this.needsPageSelection(channel, provider)
    )
      return { status: 'ineligible' };
    const operations = provider.directMessagePermissions?.(capability?.grants);
    const current =
      capability?.integrationId === channel.id &&
      capability.organizationId === channel.organizationId &&
      capability.providerIdentifier === channel.providerIdentifier &&
      capability.internalId === channel.internalId &&
      capability.credentialRevision === channel.credentialRevision &&
      capability.probedAt;
    let status = channel.refreshNeeded || channel.directMessageCleanup
      ? 'unavailable'
      : current
      ? capability.status
      : 'unverified';
    if (status === 'ready' && operations) {
      if (
        !capability.tiktokEligible ||
        !capability.tiktokAppId ||
        capability.tiktokAppId !== process.env.TIKTOK_BUSINESS_CLIENT_ID
      )
        status = 'unverified';
      else if (!operations.read) status = 'missing_consent';
    }
    const enabled =
      status === 'ready' &&
      directMessagesAutomationsEnabledFor(channel.providerIdentifier);
    const sendDenied =
      !!capability && capability.sendDeniedProbeId === capability.probeId;
    const needsSendConsent = sendDenied || operations?.send === false;
    return {
      status,
      ...(operations && {
        send: enabled && operations.send && !sendDenied,
        manage: enabled && operations.manage,
      }),
      reconnect:
        directMessagesAutomationsEnabledFor(channel.providerIdentifier) &&
        (status !== 'ready' || needsSendConsent) &&
        status !== 'ineligible',
    };
  }

  private async ensureAppSubscription(
    appId: string,
    callbackUrl: string,
    install: () => Promise<boolean>,
    provider: string
  ) {
    // One installer across workspaces and server instances. Other connections
    // wait for durable success or retry a failed installation.
    const until = Date.now() + 6000;
    do {
      const claim = await this._integrationRepository.claimAppSubscription(
        appId,
        callbackUrl,
        directMessagesAutomationsEnabledFor(provider)
      );
      if (claim === 'pending') {
        await timer(100);
        continue;
      }
      if (typeof claim === 'string') return claim === 'ready';
      const success = await install().catch(() => false);
      const saved = await this._integrationRepository.finishAppSubscription(
        appId,
        claim.leaseId,
        success ? callbackUrl : undefined
      );
      return success && !!saved.count;
    } while (Date.now() < until);
    return false;
  }

  private async checkDirectMessages(channel: Integration, connected = false) {
    if (
      !channel ||
      !directMessagesEnabledFor(channel.providerIdentifier) ||
      this._integrationManager.isHiddenProvider(channel.providerIdentifier)
    )
      return;
    const provider = this._integrationManager.getSocialIntegration(
      channel.providerIdentifier
    );
    if (
      !provider?.probeDirectMessages ||
      this.needsPageSelection(channel, provider)
    )
      return;
    const claim = await this._integrationRepository.claimDirectMessageProbe(
      channel
    );
    if (!claim) return;
    const observation = await provider
      .probeDirectMessages(
        channel,
        async () =>
          !this._integrationManager.isHiddenProvider(channel.providerIdentifier) &&
          this._integrationRepository.directMessageProbeCurrent(
            channel,
            claim.probeId
          ),
        (appId, callbackUrl, install) =>
          this.ensureAppSubscription(
            appId,
            callbackUrl,
            install,
            channel.providerIdentifier
          )
      )
      .catch(() => ({ status: 'unavailable' as const }));
    const requestedAt =
      connected &&
      observation.status === 'ready' &&
      provider.directMessageRecovery
        ? new Date()
        : undefined;
    const committed =
      await this._integrationRepository.finishDirectMessageProbe(
        claim,
        channel.credentialRevision,
        observation,
        requestedAt
      );
    if (committed?.count)
      recheckInbox(
        observation.status === 'ready'
          ? { organizationId: channel.organizationId }
          : { integrationId: channel.id }
      );
    if (requestedAt && committed?.count) {
      // Queue only after committing the current observation. Never hold up OAuth
      // on worker availability or the provider's conversation list.
      void queueRecovery(this._temporalService, claim)
        .catch(() => this.failRecoveryDispatch(claim, requestedAt))
        .catch(() =>
          Logger.warn({
            operation: 'directMessageSyncDispatch',
            correlationId: claim.probeId,
            outcome: 'retry',
          })
        );
    }
  }

  async failRecoveryDispatch(
    claim: Parameters<IntegrationRepository['failDirectMessageDispatch']>[0],
    requestedAt: Date
  ) {
    const signal = await this._integrationRepository.failDirectMessageDispatch(
      claim,
      requestedAt
    );
    if (signal) publishInboxChange(signal);
  }

  getChannelHealth(org: string, includeDeleted = false) {
    return this._integrationRepository.getChannelHealth(org, includeDeleted);
  }

  // Only for providers that cannot post without a selected page: the channel
  // is still in between steps, or its internalId still equals the account id
  // because a token refresh flipped inBetweenSteps off
  needsPageSelection(
    integration: Pick<
      Integration,
      'inBetweenSteps' | 'internalId' | 'rootInternalId'
    >,
    provider: SocialProvider
  ) {
    return (
      (provider?.identifier === 'tumblr' && integration.inBetweenSteps) ||
      (!!provider?.pageRequiredToPost &&
        (integration.inBetweenSteps ||
          (!!integration.rootInternalId &&
            integration.internalId === integration.rootInternalId &&
            !provider.isPageId?.(integration.internalId))))
    );
  }

  getIntegrationForOrder(id: string, order: string, user: string, org: string) {
    return this._integrationRepository.getIntegrationForOrder(
      id,
      order,
      user,
      org
    );
  }

  updateCustomName(org: string, id: string, name: string) {
    return this._integrationRepository.updateCustomName(org, id, name);
  }

  updateNameAndUrl(id: string, name: string, url: string) {
    return this._integrationRepository.updateNameAndUrl(id, name, url);
  }

  getIntegrationById(org: string, id: string, actor?: BrowserChannelActor) {
    return this._integrationRepository.getIntegrationById(org, id, actor);
  }

  getIntegrationByInternalId(org: string, internalId: string) {
    return this._integrationRepository.getIntegrationByInternalId(
      org,
      internalId
    );
  }

  async refreshToken(provider: SocialProvider, refresh: string) {
    try {
      const { refreshToken, accessToken, expiresIn, appScopedId } =
        await provider.refreshToken(refresh);

      if (!refreshToken || !accessToken || !expiresIn) {
        return false;
      }

      return {
        refreshToken,
        accessToken,
        expiresIn,
        ...(appScopedId && { appScopedId }),
      };
    } catch (e) {
      return false;
    }
  }

  async disconnectChannel(orgId: string, integration: Integration, err = '') {
    await this._integrationRepository.disconnectChannel(orgId, integration.id);
    recheckInbox({ integrationId: integration.id });
    await this.informAboutRefreshError(orgId, integration, err);
  }

  // A reconnect that came back from a different provider (MIGRATE_PROVIDERS):
  // match the disconnected channel by profile and move it to the new provider
  // in place, so scheduled posts, settings and customers survive. Throws the
  // same error as a mismatched reconnect when the migration is not configured
  // or the user connected a different account.
  async findReconnectMigration(
    org: string,
    oldInternalId: string,
    newProvider: string,
    auth: { id: string; username: string }
  ) {
    const existing =
      await this._integrationRepository.getIntegrationByInternalId(
        org,
        oldInternalId
      );

    if (!existing) {
      throw new NotEnoughScopes(
        'Please refresh the channel that needs to be refreshed'
      );
    }

    if (
      this._integrationManager.getMigrationTarget(
        existing.providerIdentifier
      ) !== newProvider
    ) {
      throw new NotEnoughScopes(
        `Please connect the same account (@${existing.profile}) that needs to be refreshed`
      );
    }

    const oldProvider = this._integrationManager.getSocialIntegration(
      existing.providerIdentifier
    );

    if (!oldProvider.migrationMatch(auth, existing)) {
      throw new NotEnoughScopes(
        `Please connect the same account (@${existing.profile}) that needs to be refreshed`
      );
    }

    if (
      await this._integrationRepository.getIntegrationByInternalId(org, auth.id)
    ) {
      throw new NotEnoughScopes(
        'This account is already connected as another channel, please delete one of them first'
      );
    }

    return existing;
  }

  async findMigrationOnConnect(
    org: string,
    newProvider: string,
    auth: { id: string; username: string }
  ) {
    const sources = this._integrationManager.getMigrationSources(newProvider);
    if (
      !sources.length ||
      this._integrationManager.getSocialIntegration(newProvider).isBetweenSteps
    ) {
      return;
    }

    // the account already exists on the new provider: the normal upsert
    // updates it, nothing to adopt
    if (
      await this._integrationRepository.getIntegrationByInternalId(org, auth.id)
    ) {
      return;
    }

    return (await this._integrationRepository.getIntegrationsList(org)).find(
      (p) =>
        sources.includes(p.providerIdentifier) &&
        this._integrationManager
          .getSocialIntegration(p.providerIdentifier)
          .migrationMatch(auth, p)
    );
  }

  async informAboutRefreshError(
    orgId: string,
    integration: Integration,
    err = ''
  ) {
    await this._notificationService.inAppNotification(
      orgId,
      `Could not refresh your ${integration.providerIdentifier} channel`,
      `Could not refresh your ${integration.providerIdentifier} channel ${err}. Please go back to the system and connect it again ${process.env.FRONTEND_URL}/launches`,
      true,
      false,
      'info'
    );
  }

  async refreshNeeded(org: string, id: string, attempted?: Integration) {
    const result = await this._integrationRepository.refreshNeeded(org, id, attempted);
    if (result) recheckInbox({ integrationId: id });
    return result;
  }

  // Only the request that flags the failed credential should notify. A
  // concurrent reconnect may already have replaced it with a working one.
  async requireReconnect(integration: Integration, language?: string) {
    const flagged = await this.refreshNeeded(
      integration.organizationId,
      integration.id,
      integration
    );
    if (!flagged) return;
    // A notification failure cannot undo revoked credentials or change the
    // reconnect response. Keep upstream and delivery details out of logs.
    try {
      await this.notifyReconnect(integration, language);
    } catch {
      console.warn(
        'Failed to send reconnect notification for channel',
        integration.id
      );
    }
  }

  private async notifyReconnect(integration: Integration, language?: string) {
    // Collaboration requests supply the active UI language. Accounts have
    // no stored locale, so use it for email and localize again on display.
    const provider = integration.providerIdentifier;
    const subject =
      language !== undefined && collaborationReconnect(provider, language);
    if (!subject) {
      return this.informAboutRefreshError(
        integration.organizationId,
        integration
      );
    }
    const url = `${process.env.FRONTEND_URL || ''}/launches`;
    await this._notificationService.inAppNotification(
      integration.organizationId,
      subject,
      `${subject} ${url}`,
      true,
      false,
      'info',
      collaborationReconnectLink(url, provider)
    );
  }

  async setBetweenRefreshSteps(attempted: Integration) {
    return this._integrationRepository.setBetweenRefreshSteps(attempted);
  }

  async refreshTokens() {
    const integrations = await this._integrationRepository.needsToBeRefreshed();
    for (const integration of integrations) {
      const provider = this._integrationManager.getSocialIntegration(
        integration.providerIdentifier
      );

      const data = await this.refreshToken(provider, integration.refreshToken!);

      if (!data) {
        // A per-channel refresh may have rotated this row between the batch
        // snapshot and our own provider call. The provider then rejects the
        // old refresh token even though the channel is healthy; reuse the
        // winner instead of flagging a channel the merchant just fixed.
        if (await this.reuseParallelRefresh(integration)) {
          continue;
        }

        await this.requireReconnect(integration);
        continue;
      }

      await this.saveRefreshedCredentials(integration, data, provider);
    }
  }

  async saveRefreshedCredentials(
    integration: Integration,
    data: Pick<
      AuthTokenDetails,
      'accessToken' | 'refreshToken' | 'expiresIn' | 'appScopedId'
    >,
    provider: SocialProvider
  ) {
    const shareLogin =
      !!provider.oneTimeToken &&
      !provider.isPageId?.(integration.rootInternalId || '');
    const winner = await this._integrationRepository.saveRefreshedCredentials(
      integration,
      data,
      shareLogin
    );
    // A concurrent renewal or reauthorization may have won the write.
    // Probe only the stored winner, never the losing provider response.
    if (winner && socialInboxIntakeEnabled(winner.providerIdentifier))
      await this.socialComments?.connected(winner).catch(() => {});
    if (winner) await this.checkDirectMessages(winner).catch(() => {});
    return winner;
  }

  // Same reuse rule as the per-channel refresh: wait briefly for the parallel
  // writer, then accept only a rotated, unexpired credential of the same
  // channel. A broken channel never becomes "fresh" by reading it again.
  // The batch retries faster (250/500 ms) because it must not stall a whole
  // pass; the per-channel path waits 1/2 s inside its own workflow.
  private async reuseParallelRefresh(integration: Integration) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const stored = await this._integrationRepository.getIntegrationById(
        integration.organizationId,
        integration.id
      );

      if (isReusableRefreshCredential(stored, integration)) {
        return true;
      }

      if (attempt < 2) {
        await timer(250 * (attempt + 1));
      }
    }

    return false;
  }

  async disableChannel(org: string, id: string) {
    const result = await this._integrationRepository.disableChannel(org, id);
    recheckInbox({ integrationId: id });
    return result;
  }

  async enableChannel(org: string, totalChannels: number, id: string) {
    const integrations = (
      await this._integrationRepository.getIntegrationsList(org)
    ).filter((f) => !f.disabled);
    if (
      !!process.env.STRIPE_PUBLISHABLE_KEY &&
      integrations.length >= totalChannels
    ) {
      throw new Error('You have reached the maximum number of channels');
    }

    const result = await this._integrationRepository.enableChannel(org, id);
    recheckInbox({ organizationId: org });
    return result;
  }

  async getPostsForChannel(org: string, id: string) {
    return this._integrationRepository.getPostsForChannel(org, id);
  }

  async deleteChannel(org: string, id: string) {
    const deletion = await this._integrationRepository.deleteChannel(org, id);
    recheckInbox({ integrationId: id });
    if (deletion) await this.deletions?.dispatch(deletion);
    return { id };
  }

  async disableIntegrations(org: string, totalChannels: number) {
    const result = await this._integrationRepository.disableIntegrations(org, totalChannels);
    recheckInbox({ organizationId: org });
    return result;
  }

  async enableAllIntegrations(org: string) {
    const result = await this._integrationRepository.enableAllIntegrations(org);
    recheckInbox({ organizationId: org });
    return result;
  }

  private async pendingPageLogin(org: string, id: string) {
    const login = await this._integrationRepository.getIntegrationById(org, id);
    if (!login)
      throw new HttpException('Integration not found', HttpStatus.NOT_FOUND);
    if (login.refreshNeeded) {
      throw new HttpException(
        'Reconnect this channel before selecting a page.',
        409
      );
    }
    const provider = this._integrationManager.getSocialIntegration(
      login.providerIdentifier
    );
    if (!login.inBetweenSteps && !this.needsPageSelection(login, provider)) {
      throw new HttpException('Invalid request', HttpStatus.BAD_REQUEST);
    }
    return { login, provider };
  }

  private async bindLoginPage(
    login: Integration,
    provider: SocialProvider,
    data: any
  ) {
    const org = login.organizationId;
    // Snapshot both sides before the provider call. A newer grant must win
    // even if an older lookup is the last one to finish.
    const connected =
      await this._integrationRepository.getIntegrationByInternalId(
        org,
        selectedPageId(data)
      );
    if (
      connected &&
      connected.id !== login.id &&
      connected.providerIdentifier !== login.providerIdentifier
    ) {
      throw new HttpException(
        'This account is already connected as another channel, please delete one of them first',
        400
      );
    }
    const info = await confirmSelectedPage(provider, login.token, data);
    const saved = await this._integrationRepository.updateIntegration(
      login.id,
      {
        picture: await this.storeProfilePicture(
          org,
          info.picture,
          login.picture
        ),
        internalId: String(info.id),
        organizationId: org,
        name: info.name,
        inBetweenSteps: false,
        token: info.access_token,
        profile: info.username,
      },
      login,
      connected && connected.id !== login.id ? connected : null
    );
    if (!saved)
      throw new HttpException('Invalid request', HttpStatus.BAD_REQUEST);
    if (socialInboxIntakeEnabled(provider.identifier))
      await this.socialComments
        ?.connected({ ...saved, providerIdentifier: provider.identifier })
        .catch(() => {});
    // Messaging setup must never make a successful publishing login fail.
    if (
      directMessagesEnabledFor(provider.identifier) &&
      provider.probeDirectMessages
    ) {
      await this._integrationRepository
        .getIntegrationById(org, saved.id)
        .then((channel) =>
          channel?.credentialRevision === saved.credentialRevision
            ? this.checkDirectMessages(channel, true)
            : undefined
        )
        .catch(() => {});
    }
    return { channel: saved, id: String(info.id), name: info.name };
  }

  async saveProviderPage(org: string, id: string, data: any) {
    const { login, provider } = await this.pendingPageLogin(org, id);
    await this.bindLoginPage(login, provider, data);
    return { success: true };
  }

  async saveProviderPages(
    org: string,
    id: string,
    pages: any[],
    channelLimit?: number
  ) {
    const { login, provider } = await this.pendingPageLogin(org, id);
    if (!provider.multiAdd) throw new HttpException('Invalid request', 400);
    let available: Promise<ConnectPage[]> | undefined;
    let anchor: Pick<Integration, 'id' | 'credentialRevision'> | undefined;
    return runPageBatch(pages, async (selection) => {
      available ??= this.listConnectPages(provider, login.token);
      const selected = (await available).find(
        (page) => String(page.id) === selectedPageId(selection)
      );
      if (!selected || selected.disabledReason)
        throw new HttpException('Select an available page', 400);
      const page = { ...selected, page: selected.id };
      if (!anchor) {
        const { channel, id, name } = await this.bindLoginPage(
          login,
          provider,
          page
        );
        anchor = channel;
        return { id, name };
      }
      const target =
        await this._integrationRepository.getIntegrationByInternalId(
          org,
          String(selected.id)
        );
      const info = await confirmSelectedPage(provider, login.token, page);
      const bound = await this.saveChannelCredentials({
        additionalSettings: login.additionalSettings
          ? JSON.parse(login.additionalSettings)
          : undefined,
        oneTimeToken: false,
        org,
        name: info.name,
        picture: info.picture,
        type: 'social',
        internalId: String(info.id),
        provider: provider.identifier,
        token: info.access_token,
        refreshToken: login.refreshToken || '',
        expiresIn: login.tokenExpiration
          ? Math.max(
              1,
              Math.floor((login.tokenExpiration.getTime() - Date.now()) / 1000)
            )
          : undefined,
        username: info.username,
        customInstanceDetails: login.customInstanceDetails || undefined,
        bindingOrRoot: {
          rootInternalId: login.rootInternalId || login.internalId,
          channelLimit,
          selectedPage: {
            login: anchor,
            target,
            postingTimes: login.postingTimes,
            customerId: login.customerId,
          },
          scopes: login.scopes ? JSON.parse(login.scopes) : undefined,
        },
      });
      this._refreshIntegrationService
        .startRefreshWorkflow(org, bound.id, provider)
        .catch(console.error);
      return { id: String(info.id), name: info.name };
    });
  }

  // Connect links (public API): the link opens a Postiz page that explains what
  // connecting the channel means, and only from there the person is sent to
  // the platform. Like the invite links of the dashboard, only providers that
  // connect with a plain redirect can be linked.
  async createConnectLink(
    org: string,
    integration: string,
    redirectUrl?: string,
    allowMultiple?: boolean
  ) {
    if (
      !this._integrationManager
        .getAllowedSocialsIntegrations()
        .includes(integration) ||
      this._integrationManager.isHiddenProvider(integration)
    ) {
      throw new HttpException(
        'Integration not allowed',
        HttpStatus.BAD_REQUEST
      );
    }

    if (
      !this._integrationManager
        .getLinkableSocialsIntegrations()
        .includes(integration)
    ) {
      throw new HttpException(
        'This integration cannot be connected with a link',
        HttpStatus.BAD_REQUEST
      );
    }

    const token = randomBytes(32).toString('hex');
    await this.connectLinks.storeLink(token, {
      org,
      integration,
      ...(allowMultiple === true && { allowMultiple: true }),
      redirectUrl,
      redirectTo: redirectUrl
        ? this.connectLinkRedirectHost(redirectUrl)
        : undefined,
    });

    return { url: `${process.env.FRONTEND_URL}/integrations/connect/${token}` };
  }

  validateConnectRedirectUrl(redirectUrl: string) {
    return this.connectLinkRedirectHost(redirectUrl);
  }

  validateDashboardRedirectUrl(redirectUrl: string) {
    if (redirectUrl === 'postiz://integrations') {
      return redirectUrl;
    }
    this.connectLinkRedirectHost(redirectUrl);
    return redirectUrl;
  }

  // The browser is sent to this URL with the result added to its query string,
  // and the page shows its host: it has to be http(s), parse the way a browser
  // reads it and carry no fragment
  private connectLinkRedirectHost(redirectUrl: string) {
    try {
      const { protocol, host } = new URL(redirectUrl);
      if (
        ['http:', 'https:'].includes(protocol) &&
        !redirectUrl.includes('#')
      ) {
        return host;
      }
    } catch (err) {}

    throw new HttpException(
      'The redirect URL must be an http(s) URL without a fragment',
      HttpStatus.BAD_REQUEST
    );
  }

  storeChannelAuthorization(
    state: string,
    org: string,
    provider: string,
    verifier: string,
    options?: ChannelAuthorizationOptions
  ) {
    return this.connectLinks.storeChannelAuthorization(
      state,
      org,
      provider,
      verifier,
      options
    );
  }

  peekConnectAuthorization(state: string, provider: string) {
    return this.connectLinks.peekAuthorization(state, provider);
  }

  readConnectBrowser(state: string) {
    return this.connectLinks.readCallbackField(state, 'browser');
  }

  claimConnectAuthorization(state: string, provider: string) {
    return this.connectLinks.claimAuthorization(state, provider);
  }

  async callbackAuthorization(
    state: string,
    provider: string,
    link?: { org: string; codeVerifier: string }
  ) {
    const dashboardTelegram =
      provider === 'telegram' && !link
        ? await this.telegramCallbackState(state)
        : undefined;
    const [verifier, marker, organization] = await Promise.all([
      link
        ? link.codeVerifier
        : dashboardTelegram
        ? dashboardTelegram.verifier
        : this.connectLinks.readCallbackField(state, 'login'),
      this.connectLinks.readCallbackField(state, 'provider'),
      link
        ? link.org
        : dashboardTelegram
        ? dashboardTelegram.org
        : this.connectLinks.readCallbackField(state, 'organization'),
    ]);
    // Pre-upgrade states retain their verifier and organization for their original one-hour TTL.
    if (!verifier || (marker != null && marker !== provider)) {
      console.log(
        `Connect link expired or already used for ${provider} in organization ${organization}`
      );
      throw new HttpException(
        'This connection link expired or was already used, please connect the channel again',
        400
      );
    }
    if (!organization) throw new HttpException('Organization not found', 400);
    return { verifier, organization, dashboardTelegram };
  }

  async beginCallback(
    state: string,
    options: {
      link: boolean;
      telegram: boolean;
      retryable: boolean;
      external: boolean;
    },
    dashboardTelegram?: Awaited<
      ReturnType<IntegrationService['telegramCallbackState']>
    >
  ) {
    const { link, telegram, retryable, external } = options;
    const [details, refresh, onboarding] = await Promise.all([
      external
        ? this.connectLinks.readCallbackField(state, 'external')
        : undefined,
      link
        ? undefined
        : dashboardTelegram
        ? dashboardTelegram.refresh
        : this.connectLinks.readCallbackField(state, 'refresh'),
      dashboardTelegram
        ? dashboardTelegram.onboarding
        : this.connectLinks.readCallbackField(state, 'onboarding'),
    ]);
    if (!retryable) {
      if (!link && !telegram)
        await this.connectLinks.clearCallbackFields(state, 'login');
      if (details)
        await this.connectLinks.clearCallbackFields(state, 'external');
      if (refresh && !telegram)
        await this.connectLinks.clearCallbackFields(state, 'refresh');
      if (onboarding && !telegram)
        await this.connectLinks.clearCallbackFields(state, 'onboarding');
    }
    return { details, refresh, onboarding };
  }

  completeCustomFieldsCallback(state: string) {
    return this.connectLinks.clearCallbackFields(
      state,
      'external',
      'refresh',
      'onboarding'
    );
  }

  async callbackDestinations(state: string, redirectUrl?: string) {
    const [webhookUrl, returnURL] = await Promise.all([
      this.connectLinks.readCallbackField(state, 'webhookUrl'),
      redirectUrl ?? this.connectLinks.readCallbackField(state, 'redirect'),
    ]);
    return { webhookUrl, returnURL };
  }

  completeCallbackDestinations(
    state: string,
    webhookUrl?: string | null,
    returnURL?: string | null
  ) {
    return Promise.all([
      webhookUrl && this.connectLinks.clearCallbackFields(state, 'webhookUrl'),
      returnURL && this.connectLinks.clearCallbackFields(state, 'redirect'),
      this.connectLinks.clearCallbackFields(state, 'browser'),
    ]);
  }

  rememberDashboardSelection(state: string, id: string, org: string) {
    return this.connectLinks.storeSelection(state, id, org);
  }

  async completeDashboardSelection(
    state: string,
    id: string,
    body: any,
    getLimit: (org: string) => Promise<number | undefined>
  ) {
    const organization = await this.connectLinks.readSelection(state, id);
    await this.connectLinks.consumeSelection(state, id);
    try {
      if (Array.isArray(body.pages)) {
        const result = await this.saveProviderPages(
          organization,
          id,
          body.pages,
          await getLimit(organization)
        );
        if (!result.saved.length)
          await this.connectLinks.storeSelection(state, id, organization);
        return result;
      }
      return await this.saveProviderPage(organization, id, body);
    } catch (err) {
      await this.connectLinks.storeSelection(state, id, organization);
      throw err;
    }
  }

  // The organization the channel is added to, the controller checks its plan
  async getConnectLinkOrganization(token: string) {
    return (await this.connectLinks.loadLink(token)).org;
  }

  // What the page shows: the platform, and where the person ends up afterwards
  async getConnectLink(token: string) {
    const { integration, redirectTo } = await this.connectLinks.loadLink(token);
    const provider = this._integrationManager.getSocialIntegration(integration);
    return {
      identifier: provider.identifier,
      name: provider.name,
      ...(redirectTo ? { redirectTo } : {}),
    };
  }

  // The person agreed: from here it is the same flow as connecting from the
  // dashboard, the platform sends them back to /integrations/social/:provider.
  // The link stays valid until it expires, so they can come back and try again
  async startConnectLink(token: string, browser?: string) {
    const { integration } = await this.connectLinks.loadLink(token);
    const provider = this._integrationManager.getSocialIntegration(integration);

    try {
      const { codeVerifier, state, url } = await provider.generateAuthUrl();

      await this.connectLinks.startAuthorization(
        state,
        token,
        codeVerifier,
        integration,
        browser
      );

      return { url };
    } catch (err) {
      throw new HttpException(
        'Failed to generate auth URL',
        HttpStatus.INTERNAL_SERVER_ERROR
      );
    }
  }

  async listConnectPages(provider: SocialProvider, accessToken: string) {
    const load =
      'pages' in provider
        ? provider.pages
        : 'companies' in provider
        ? provider.companies
        : undefined;
    if (typeof load !== 'function')
      throw new HttpException('Page selection is unavailable', 400);
    const listed: ConnectPage[] = await load.call(provider, accessToken);
    return listed.map(
      ({
        id,
        name,
        username,
        pageId,
        locationName,
        accountName,
        picture,
        address,
        subscriberCount,
        disabledReason,
      }) => ({
        id,
        name,
        username,
        pageId,
        locationName,
        accountName,
        picture,
        address,
        subscriberCount,
        disabledReason,
      })
    );
  }

  async stageConnectLinkPages(
    token: string,
    state: string,
    provider: SocialProvider,
    auth: AuthTokenDetails,
    timezone: number
  ) {
    const pages = await this.listConnectPages(provider, auth.accessToken);
    if (!pages.length)
      throw new HttpException(
        'No manageable pages were returned by the provider',
        400
      );
    const id = 'selection-' + randomBytes(24).toString('hex');
    const selection: PendingConnectSelection = {
      token,
      auth,
      pages,
      timezone,
      authorizedAt: Date.now(),
    };
    const value = await this._encryptionService.encrypt(
      JSON.stringify(selection)
    );
    await this.connectLinks.storeSelection(state, id, value);
    return { id, inBetweenSteps: true, publicSelection: true, pages };
  }

  async completeConnectLinkPage(
    state: string,
    id: string,
    body: { page?: unknown; id?: unknown; pages?: unknown },
    getLimit: (org: string) => Promise<number | undefined>
  ) {
    const value = await this.connectLinks.claimSelection(state, id);
    try {
      const pending: PendingConnectSelection = JSON.parse(
        await this._encryptionService.decrypt(value)
      );
      const link = await this.connectLinks.loadLink(pending.token);
      const provider = this._integrationManager.getSocialIntegration(
        link.integration
      );
      const limit = await getLimit(link.org);
      const save = (selection: unknown) =>
        this.bindConnectLinkPage(link.org, provider, pending, selection, limit);
      if (body.pages === undefined) {
        await save(body);
        return { success: true };
      }
      if (
        !Array.isArray(body.pages) ||
        link.allowMultiple !== true ||
        !provider.multiAdd
      ) {
        throw new HttpException(
          'This link does not allow that page selection',
          400
        );
      }
      const result = await runPageBatch(body.pages, save);
      if (!result.saved.length) {
        await this.connectLinks.restoreSelection(state, id, value);
      }
      return result;
    } catch (err) {
      await this.connectLinks.restoreSelection(state, id, value);
      throw err;
    }
  }

  private async bindConnectLinkPage(
    org: string,
    provider: SocialProvider,
    pending: PendingConnectSelection,
    selection: unknown,
    channelLimit?: number
  ) {
    const selected = selectedPageId(selection);
    const page = pending.pages.find((item) => String(item.id) === selected);
    if (!page || page.disabledReason) {
      throw new HttpException('Select an available page', 400);
    }
    const info = await confirmSelectedPage(provider, pending.auth.accessToken, {
      ...page,
      page: page.id,
    });
    const { auth, authorizedAt, timezone } = pending;
    const bound = await this.saveChannelCredentials({
      additionalSettings: auth.additionalSettings,
      oneTimeToken: !!provider.oneTimeToken,
      org,
      name: info.name,
      picture: info.picture,
      type: 'social',
      internalId: String(info.id),
      provider: provider.identifier,
      token: info.access_token,
      refreshToken: auth.refreshToken,
      expiresIn: auth.expiresIn
        ? Math.max(
            1,
            auth.expiresIn - Math.floor((Date.now() - authorizedAt) / 1000)
          )
        : undefined,
      username: info.username,
      timezone,
      bindingOrRoot: {
        rootInternalId: String(auth.id),
        channelLimit,
        scopes: auth.scopes,
      },
    });
    this._refreshIntegrationService
      .startRefreshWorkflow(org, bound.id, provider)
      .catch(console.error);
    return { id: String(info.id), name: info.name };
  }

  getTelegramLinks() {
    const telegram = this._integrationManager.getSocialIntegration(
      'telegram'
    ) as TelegramProvider;
    return telegram.getBotLinks();
  }

  telegramUpdates(query: { word: string; id?: number }) {
    const telegram = this._integrationManager.getSocialIntegration(
      'telegram'
    ) as TelegramProvider;
    return telegram.getBotId(query);
  }

  telegramCallbackState(state: string) {
    return this._integrationRepository.telegramCallbackState(state);
  }

  completeTelegramCallback(state: string) {
    return this._integrationRepository.completeTelegramCallback(state);
  }

  authenticateTelegram(codeVerifier: string, state?: string) {
    const telegram = this._integrationManager.getSocialIntegration(
      'telegram'
    ) as TelegramProvider;
    return telegram.authenticateForCallback(codeVerifier, state);
  }

  async checkAnalytics(
    org: Organization,
    integration: string,
    date: string,
    forceRefresh = false
  ): Promise<AnalyticsData[]> {
    // Days to load, missing or invalid on some public API calls (same default as the app)
    const days = Number(date) > 0 ? Number(date) : 7;
    const getIntegration = await this.getIntegrationById(org.id, integration);

    if (!getIntegration) {
      throw new Error('Invalid integration');
    }

    if (getIntegration.type !== 'social') {
      return [];
    }

    const integrationProvider = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );

    // A deleted channel is neither refreshed nor called
    if (!integrationProvider?.analytics || getIntegration.deletedAt) {
      return [];
    }

    if (
      (dayjs(getIntegration?.tokenExpiration).isBefore(dayjs()) &&
        !integrationProvider.noRefreshBeforeCall) ||
      forceRefresh
    ) {
      const data = await this._refreshIntegrationService.refresh(
        getIntegration
      );
      if (!data) {
        return [];
      }

      const { accessToken } = data;

      if (accessToken) {
        getIntegration.token = accessToken;

        if (integrationProvider.refreshWait) {
          await timer(10000);
        }
      } else {
        await this.disconnectChannel(org.id, getIntegration);
        return [];
      }
    }

    const getIntegrationData = await ioRedis.get(
      `integration:${org.id}:${integration}:${days}`
    );
    if (getIntegrationData) {
      return JSON.parse(getIntegrationData);
    }

    if (integrationProvider.analytics) {
      try {
        const loadAnalytics = await integrationProvider.analytics(
          getIntegration.internalId,
          getIntegration.token,
          days
        );

        // The same window one period earlier, for the comparison, when the
        // provider can load it, for the ranges the app offers and only when
        // there is something to compare. Otherwise no comparison.
        const previousAnalytics =
          integrationProvider.analyticsPreviousPeriod &&
          loadAnalytics?.length &&
          integrationProvider.analyticsDays?.().includes(days)
            ? await integrationProvider
                .analytics(
                  getIntegration.internalId,
                  getIntegration.token,
                  days,
                  days
                )
                .catch((): AnalyticsData[] => [])
            : [];

        const analytics = this.withPeriodTotals(
          loadAnalytics,
          previousAnalytics,
          days
        );

        await ioRedis.set(
          `integration:${org.id}:${integration}:${days}`,
          JSON.stringify(analytics),
          'EX',
          !process.env.NODE_ENV || process.env.NODE_ENV === 'development'
            ? 1
            : 3600
        );
        return analytics;
      } catch (e) {
        if (e instanceof RefreshToken) {
          return this.checkAnalytics(org, integration, date, true);
        }
      }
    }

    return [];
  }

  // Each metric's value for the whole period (the sum of its points, their
  // average or the latest one, as the provider says), and the same value one
  // period earlier when it was loaded
  withPeriodTotals(
    analytics: AnalyticsData[],
    previous: AnalyticsData[] = [],
    days = 0
  ): AnalyticsData[] {
    return (analytics || []).map((metric) => {
      const total = analyticsPeriodTotal(metric);
      const current =
        total === undefined ? metric : { ...metric, total: String(total) };
      const earlier = previous.find((p) => p.label === metric.label);
      if (!days || total === undefined || !earlier?.data?.length)
        return current;

      // Compare the corresponding reported days, including sparse or delayed
      // series. A period-wide total already represents the complete window.
      let points = earlier.data;
      if (!metric.notDaily && !earlier.notDaily) {
        const dates = new Set(
          metric.data.map((p) =>
            dayjs(p.date).subtract(days, 'day').format('YYYY-MM-DD')
          )
        );
        points = points.filter((p) => dates.has(p.date));
        if (new Set(points.map((p) => p.date)).size !== dates.size)
          return current;
      }
      const before = analyticsPeriodTotal({ ...earlier, data: points });
      if (before === undefined) return current;
      const dates = points.map((p) => p.date).sort();
      const to = dates[dates.length - 1];
      const from = earlier.notDaily
        ? dayjs(to)
            .subtract(days - 1, 'day')
            .format('YYYY-MM-DD')
        : dates[0];
      return { ...current, previous: { total: String(before), from, to } };
    });
  }

  customers(orgId: string) {
    return this._integrationRepository.customers(orgId);
  }

  async updateCustomerName(orgId: string, id: string, name: string) {
    const exists = await this._integrationRepository.getCustomerByName(
      orgId,
      name
    );
    if (exists && exists.id !== id) {
      throw new HttpException(
        'A group with this name already exists',
        HttpStatus.BAD_REQUEST
      );
    }
    return this._integrationRepository.updateCustomerName(orgId, id, name);
  }

  getPlugsByIntegrationId(org: string, integrationId: string) {
    return this._integrationRepository.getPlugsByIntegrationId(
      org,
      integrationId
    );
  }

  async processInternalPlug(
    data: {
      post: string;
      originalIntegration: string;
      integration: string;
      plugName: string;
      orgId: string;
      delay: number;
      information: any;
    },
    forceRefresh = false
  ): Promise<any> {
    const originalIntegration =
      await this._integrationRepository.getIntegrationById(
        data.orgId,
        data.originalIntegration
      );

    const getIntegration = await this._integrationRepository.getIntegrationById(
      data.orgId,
      data.integration
    );

    if (!getIntegration || !originalIntegration) {
      return;
    }

    const getAllInternalPlugs = this._integrationManager
      .getInternalPlugs(getIntegration.providerIdentifier)
      .internalPlugs.find((p: any) => p.identifier === data.plugName);

    if (!getAllInternalPlugs) {
      return;
    }

    const getSocialIntegration = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );

    // @ts-ignore
    await getSocialIntegration?.[getAllInternalPlugs.methodName]?.(
      getIntegration,
      originalIntegration,
      data.post,
      data.information
    );

    return;
  }

  async processPlugs(data: {
    plugId: string;
    postId: string;
    delay: number;
    totalRuns: number;
    currentRun: number;
  }) {
    const getPlugById = await this._integrationRepository.getPlug(data.plugId);
    if (!getPlugById) {
      return true;
    }

    const integration = this._integrationManager.getSocialIntegration(
      getPlugById.integration.providerIdentifier
    );

    // @ts-ignore
    const process = await integration[getPlugById.plugFunction](
      getPlugById.integration,
      data.postId,
      JSON.parse(getPlugById.data).reduce((all: any, current: any) => {
        all[current.name] = current.value;
        return all;
      }, {})
    );

    if (process) {
      return true;
    }

    if (data.totalRuns === data.currentRun) {
      return true;
    }

    return false;
  }

  async createOrUpdatePlug(
    orgId: string,
    integrationId: string,
    body: PlugDto
  ) {
    const { activated } = await this._integrationRepository.createOrUpdatePlug(
      orgId,
      integrationId,
      body
    );

    return {
      activated,
    };
  }

  async changePlugActivation(orgId: string, plugId: string, status: boolean) {
    const { id, integrationId, plugFunction } =
      await this._integrationRepository.changePlugActivation(
        orgId,
        plugId,
        status
      );

    return { id };
  }

  async getPlugs(orgId: string, integrationId: string) {
    return this._integrationRepository.getPlugs(orgId, integrationId);
  }

  async loadExisingData(
    methodName: string,
    integrationId: string,
    id: string[]
  ) {
    const exisingData = await this._integrationRepository.loadExisingData(
      methodName,
      integrationId,
      id
    );
    const loadOnlyIds = exisingData.map((p) => p.value);
    return difference(id, loadOnlyIds);
  }

  // The tokens of a channel that came from a workflow. A workflow carries the
  // channel from one activity to the next, so an activity can get its tokens
  // encrypted (an activity handed them out that way) or plain (the workflow
  // started before the tokens were encrypted, or the install has no
  // encryption), and even one of each. Every activity that uses a token of a
  // channel it got from a workflow goes through here first; a plain token is
  // used as it is.
  async decryptTokens<T extends Partial<Integration>>(integration: T) {
    return integration
      ? this._encryptionService.decryptFields(
          integration,
          integrationEncryptedFields
        )
      : integration;
  }

  // One page of the encryptTokensWorkflow: encrypts the tokens that are still
  // stored plain. New tokens are already stored encrypted, this is for the
  // ones that were stored before the encryption.
  async encryptStoredTokens(afterId?: string) {
    if (!this._encryptionService.canEncrypt()) {
      // a configuration that has to change first, no retry will fix it
      throw ApplicationFailure.nonRetryable(
        'The encryption is off, set ENCRYPTION_PROVIDER and remove ENCRYPTION_READ_ONLY'
      );
    }

    const integrations = await this._integrationRepository.getPlainTokens(
      afterId
    );

    // A channel that cannot be encrypted is counted and skipped, it must not
    // stop all the channels after it
    let changed = 0;
    let failed = 0;
    for (const integration of integrations) {
      try {
        if (
          await this._integrationRepository.encryptStoredTokens(integration)
        ) {
          changed++;
        }
      } catch (err) {
        failed++;
        console.error(
          `Could not encrypt the stored tokens of integration ${integration.id}:`,
          (err as Error)?.message
        );
      }
    }

    return {
      changed,
      failed,
      lastId: integrations[integrations.length - 1]?.id,
    };
  }

  async findFreeDateTime(
    orgId: string,
    integrationsId?: string
  ): Promise<number[]> {
    const findTimes = await this._integrationRepository.getPostingTimes(
      orgId,
      integrationsId
    );
    return uniq(
      findTimes.reduce((all: any, current: any) => {
        return [
          ...all,
          ...JSON.parse(current.postingTimes).map(
            (p: { time: number }) => p.time
          ),
        ];
      }, [] as number[])
    );
  }
}
