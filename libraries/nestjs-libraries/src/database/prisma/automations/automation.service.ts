import { tiktokHighIntentEvents } from '../../../integrations/social/tiktok.messaging';
import { CommentManagementDenied } from '../social-comments/provider';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { CommentActionReason } from '@gitroom/helpers/utils/social-comments';
import { SocialCommentService } from '../social-comments/social-comment.service';
import { DirectMessageService } from '../direct-messages/direct-message.service';
import { HttpException, Injectable } from '@nestjs/common';
import { Integration, Prisma } from '@prisma/client';
import { TemporalService } from 'nestjs-temporal-core';
import { ApplicationFailure, TypedSearchAttributes } from '@temporalio/common';
import dayjs from 'dayjs';
import { uniq } from 'lodash';
import {
  AutomationRepository,
  unconfirmedAutomationDelivery,
  storableText,
} from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import {
  AutomationDto,
  AutomationMatch,
} from '@gitroom/nestjs-libraries/dtos/automations/automation.dto';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import {
  AutomationActionParams,
  AutomationActionType,
} from '@gitroom/nestjs-libraries/integrations/automation.decorator';
import {
  commentAutomationsEnabled,
  tiktokCommentToMessageEnabled,
  commentIntakeEnabled,
  directMessagesEnabledFor,
  metaWebhookIntakeEnabled,
  socialInboxIntakeEnabled,
  TIKTOK_DIRECT_MESSAGE_PROVIDER,
} from '@gitroom/helpers/utils/automations.enabled';
import {
  AutomationEvent,
  AutomationWebhookRequest,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { organizationId } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { timer } from '@gitroom/helpers/utils/timer';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';

export interface AutomationData {
  trigger: {
    match: AutomationMatch;
    keywords: string[];
    exclude: string[];
  };
  reply: string[];
  dm: string[];
}

// an organization can have this many automations
const MAX_AUTOMATIONS = 100;

// a person gets the same automation once a day at most, also when it runs on
// many posts, and an organization's automations a few times a month: a few
// accounts commenting everywhere can't drain the quota or make the channel
// look like spam
const ONE_RUN_PER_PERSON_HOURS = 24;
const RUNS_PER_PERSON_A_MONTH = 5;

// a channel of the account a webhook event is for
type ChannelOfAccount = {
  id: string;
  name: string;
  organizationId: string;
  providerIdentifier: string;
};

// a delivery holds many events of the same few accounts and posts: each
// lookup is made once per delivery
type DeliveryCache = <T>(key: string, load: () => Promise<T>) => Promise<T>;

const clean = (values?: string[]) =>
  (values || []).map((value) => (value || '').trim()).filter(Boolean);

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// the notifications are also sent by email as html
const plain = (value: string) => (value || '').replace(/[<>]/g, '');

@Injectable()
export class AutomationService {
  constructor(
    private _automationRepository: AutomationRepository,
    private _integrationManager: IntegrationManager,
    private _integrationService: IntegrationService,
    private _notificationService: NotificationService,
    private _organizationService: OrganizationService,
    private _subscriptionService: SubscriptionService,
    private _temporalService: TemporalService,
    private directMessages?: DirectMessageService,
    private socialComments?: SocialCommentService
  ) {}

  // the platforms that can run automations on this instance
  getAutomationTypes() {
    return commentAutomationsEnabled()
      ? this._integrationManager.getAllAutomations()
      : [];
  }

  // the automation actions the permissions of a channel allow, a channel
  // connected before automations must be reconnected to get them
  channelActions(
    integration: Pick<Integration, 'scopes' | 'providerIdentifier'> & {
      managementDenied?: boolean;
    }
  ): AutomationActionType[] {
    const type = this.getAutomationTypes().find(
      (p) => p.identifier === integration.providerIdentifier
    );
    if (!type) {
      return [];
    }

    const granted = this._integrationService.getGrantedScopes(integration);
    return type.actions
      .filter(
        (action) =>
          !(action.type === 'reply' && integration.managementDenied) &&
          action.scopes.every((scope) => granted.includes(scope))
      )
      .map((action) => action.type);
  }

  parseData(data: string): AutomationData {
    let parsed: any = {};
    try {
      parsed = JSON.parse(data || '{}');
    } catch (err) {
      parsed = {};
    }

    return {
      trigger: {
        match: parsed?.trigger?.match || 'word',
        keywords: clean(parsed?.trigger?.keywords),
        exclude: clean(parsed?.trigger?.exclude),
      },
      reply: clean(parsed?.reply),
      dm: clean(parsed?.dm),
    };
  }

  async getAutomations(orgId: string) {
    const [automations, stats] = await Promise.all([
      this._automationRepository.getAutomations(orgId),
      this._automationRepository.runStats(
        orgId,
        dayjs().subtract(30, 'day').toDate()
      ),
    ]);

    return automations.map((automation) => {
      const count = (status: string) =>
        stats.find(
          (stat) =>
            stat.automationId === automation.id && stat.status === status
        )?._count?._all || 0;

      return {
        id: automation.id,
        name: automation.name,
        platform: automation.platform,
        activated: automation.activated,
        createdAt: automation.createdAt,
        channels: automation.channels,
        ...this.parseData(automation.data),
        // the last 30 days
        stats: {
          sent: count('SENT'),
          failed: count('FAILED'),
          skipped: count('SKIPPED'),
        },
      };
    });
  }

  async getAutomation(orgId: string, id: string) {
    const automation = await this._automationRepository.getAutomation(
      orgId,
      id
    );
    if (!automation) {
      throw new HttpException('Automation not found', 404);
    }

    return {
      id: automation.id,
      name: automation.name,
      platform: automation.platform,
      activated: automation.activated,
      channels: automation.channels,
      ...this.parseData(automation.data),
    };
  }

  async createOrUpdateAutomation(
    orgId: string,
    body: AutomationDto,
    id?: string
  ) {
    // only the webhooks are answered on this instance for now
    if (!commentAutomationsEnabled()) {
      throw new HttpException('Automations are not available yet', 403);
    }

    // the plan must include automations, an automation can still be edited
    // when this month's runs are used
    if (!(await this.hasAutomationsPlan(orgId))) {
      throw new SubscriptionException({
        action: AuthorizationActions.Create,
        section: Sections.AUTOMATIONS,
      });
    }

    // the posts an automation is attached to are of its platform, it can
    // never move to another one
    const existing = id
      ? await this._automationRepository.getAutomation(orgId, id)
      : null;
    if (id && !existing) {
      throw new HttpException('Automation not found', 404);
    }
    if (existing && existing.platform !== body.platform) {
      throw new HttpException(
        'The platform of an automation can not be changed',
        400
      );
    }

    if (
      !id &&
      (await this._automationRepository.countAutomations(orgId)) >=
        MAX_AUTOMATIONS
    ) {
      throw new HttpException(
        `An organization can have up to ${MAX_AUTOMATIONS} automations`,
        400
      );
    }

    const type = this.getAutomationTypes().find(
      (p) => p.identifier === body.platform
    );
    if (!type) {
      throw new HttpException(
        'This platform does not support automations',
        400
      );
    }

    const name = (body.name || '').trim();
    if (!name) {
      throw new HttpException('Name is required', 400);
    }

    const data: AutomationData = {
      trigger: {
        match: body.trigger.match,
        keywords: clean(body.trigger.keywords),
        exclude: clean(body.trigger.exclude),
      },
      reply: clean(body.reply),
      dm: clean(body.dm),
    };
    const channels = [...new Set(clean(body.channels))];

    if (data.trigger.match !== 'any' && !data.trigger.keywords.length) {
      throw new HttpException('Add at least one keyword', 400);
    }

    if (!data.reply.length && !data.dm.length) {
      throw new HttpException('Add a reply, a private message or both', 400);
    }

    for (const actionType of ['reply', 'dm'] as AutomationActionType[]) {
      const values = data[actionType];
      if (!values.length) {
        continue;
      }

      const action = type.actions.find((p) => p.type === actionType);
      if (!action) {
        throw new HttpException(
          `${type.name.split('\n')[0]} does not support ${
            actionType === 'dm' ? 'private messages' : 'replies'
          }`,
          400
        );
      }

      if (values.some((value) => value.length > action.maxLength)) {
        throw new HttpException(
          `${action.title} can have up to ${action.maxLength} characters`,
          400
        );
      }
    }

    // a channel deleted since, or of another organization, is left out
    const existingChannels = channels.length
      ? await this._automationRepository.existingIntegrationIds(
          orgId,
          body.platform,
          channels
        )
      : [];

    const saved = await this._automationRepository.createOrUpdateAutomation(
      orgId,
      {
        name,
        platform: body.platform,
        data: JSON.stringify(data),
        channels: existingChannels,
      },
      id,
      body.activated !== false
    );

    if (!saved) {
      throw new HttpException('Automation not found', 404);
    }

    this.subscribePlatformSoon(orgId, body.platform).catch(() => {});

    return saved;
  }

  async changeActivation(orgId: string, id: string, status: boolean) {
    if (status && !commentAutomationsEnabled()) {
      throw new HttpException('Automations are not available yet', 403);
    }

    if (status && !(await this.hasAutomationsPlan(orgId))) {
      throw new SubscriptionException({
        action: AuthorizationActions.Create,
        section: Sections.AUTOMATIONS,
      });
    }

    const automation = await this._automationRepository.getAutomation(
      orgId,
      id
    );
    if (
      !automation ||
      !(await this._automationRepository.changeActivation(orgId, id, status))
    ) {
      throw new HttpException('Automation not found', 404);
    }

    if (status) {
      this.subscribePlatformSoon(orgId, automation.platform).catch(() => {});
    }

    return { id };
  }

  async deleteAutomation(orgId: string, id: string) {
    if (!(await this._automationRepository.deleteAutomation(orgId, id))) {
      throw new HttpException('Automation not found', 404);
    }

    return { id };
  }

  // the automation a post is saved with must be of the same organization and
  // of the post's platform
  async canAttach(orgId: string, automationId: string, platform: string) {
    if (!commentAutomationsEnabled()) {
      return false;
    }

    const automation = await this._automationRepository.getAutomation(
      orgId,
      automationId
    );
    return !!automation && automation.platform === platform;
  }

  async getPostRuns(orgId: string, postId: string) {
    const [runs, counts] = await Promise.all([
      this._automationRepository.getPostRuns(orgId, postId),
      this._automationRepository.countPostRuns(orgId, postId),
    ]);

    return {
      stats: counts.reduce(
        (all, current) => ({
          ...all,
          [current.status.toLowerCase()]: current._count._all,
        }),
        { queued: 0, sent: 0, failed: 0, skipped: 0 } as Record<string, number>
      ),
      runs,
    };
  }

  private async plan(orgId: string) {
    const org = await this._organizationService.getOrgByIdWithSubscription(
      orgId
    );
    const tier = org?.subscription?.subscriptionTier || 'FREE';
    return {
      subscription: org?.subscription,
      total: pricing[tier]?.automation_runs || 0,
    };
  }

  async hasAutomationsPlan(orgId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return true;
    }

    return (await this.plan(orgId)).total > 0;
  }

  // The people this month can still reach, Infinity without billing
  async runsQuota(orgId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return Infinity;
    }

    const { subscription, total } = await this.plan(orgId);
    if (!total || !subscription) {
      return 0;
    }

    const used = await this._automationRepository.countSentRuns(
      orgId,
      this._subscriptionService
        .currentPeriodStart(subscription.createdAt)
        .toDate()
    );

    return total - used;
  }

  private async reserveRun(orgId: string, runId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) return true;
    const { subscription, total } = await this.plan(orgId);
    return (
      !!subscription &&
      total > 0 &&
      this._automationRepository.reserveRun(
        orgId,
        runId,
        this._subscriptionService
          .currentPeriodStart(subscription.createdAt)
          .toDate(),
        total
      )
    );
  }

  // a burst of saves subscribes the channels once, a try that subscribed
  // nothing doesn't hold the next save back
  private async subscribePlatformSoon(orgId: string, platform: string) {
    const key = `automation_subscribe:${orgId}:${platform}`;
    if (!(await this._automationRepository.acquireLock(key, 600))) {
      return;
    }

    if (!(await this.subscribePlatform(orgId, platform))) {
      await this._automationRepository.releaseLock(key);
    }
  }

  // Without a subscription of the channel to the app, the platform sends no
  // webhook for it. Runs when an automation is created or turned on.
  async subscribePlatform(orgId: string, platform: string) {
    const integrations =
      await this._automationRepository.getIntegrationIdsByPlatform(
        orgId,
        platform
      );

    let subscribed = 0;
    for (const integration of integrations) {
      if (await this.subscribeIntegration(orgId, integration.id)) {
        subscribed++;
      }
    }
    return subscribed;
  }

  // Runs for the channels of an automation when it is created or turned on,
  // for a post's channel when the post is saved with an automation, and
  // daily for every channel with an automation (a reconnected channel, or
  // one the platform unsubscribed, gets it again)
  async subscribeIntegration(orgId: string, integrationId: string) {
    if (!commentAutomationsEnabled()) {
      return false;
    }

    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (
      !integration ||
      integration.deletedAt ||
      integration.disabled ||
      integration.inBetweenSteps ||
      integration.refreshNeeded
    ) {
      return false;
    }

    // a channel connected before automations can't be subscribed, the
    // automations page and the composer ask to reconnect it
    if (!this.channelActions(integration).length) {
      return false;
    }

    const provider = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    );
    if (
      !provider?.subscribeToAutomations ||
      !(await this._automationRepository.hasActiveAutomations(
        orgId,
        integration.providerIdentifier
      ))
    ) {
      return false;
    }

    try {
      await provider.subscribeToAutomations(integration);
      return true;
    } catch (err) {
      console.error(
        `[automations] could not subscribe ${integration.providerIdentifier} channel ${integration.id}:`,
        (err as Error)?.message
      );
      // without the subscription no comment of the channel arrives
      await this.notifyFailure(
        orgId,
        `subscribe_${integration.id}`,
        integration.name,
        'the platform did not accept the subscription to its comments, reconnect the channel to allow automations'
      ).catch(() => {});
      return false;
    }
  }

  matches(trigger: AutomationData['trigger'], text: string) {
    const comment = text.toLowerCase().replace(/\s+/g, ' ').trim();
    const keywords = trigger.keywords.map((p) =>
      p.toLowerCase().replace(/\s+/g, ' ')
    );

    if (trigger.exclude.some((word) => comment.includes(word.toLowerCase()))) {
      return false;
    }

    switch (trigger.match) {
      case 'any':
        return true;
      case 'contains':
        return keywords.some((keyword) => comment.includes(keyword));
      case 'exact':
        return keywords.some((keyword) => comment === keyword);
      case 'word':
      default:
        return keywords.some((keyword) =>
          new RegExp(
            `(^|[^\\p{L}\\p{N}])${escapeRegex(keyword)}($|[^\\p{L}\\p{N}])`,
            'u'
          ).test(comment)
        );
    }
  }

  // The providers a webhook route receives for: its own one first, then the
  // ones of its webhook group, the platform can send all of their
  // deliveries to a single callback. Hidden providers stay in, so both routes
  // of a group always take the same deliveries.
  private webhookProviders(platform: string) {
    if (
      platform === TIKTOK_DIRECT_MESSAGE_PROVIDER &&
      !directMessagesEnabledFor(platform) &&
      !socialInboxIntakeEnabled(platform)
    )
      return [];
    const provider = this._integrationManager.getSocialIntegration(platform);
    if (!provider?.automationVerification) {
      return [];
    }

    if (!provider.automationWebhookGroup) {
      return [provider];
    }

    return [
      provider,
      ...this._integrationManager
        .getAllowedSocialsIntegrations()
        .map((p) => this._integrationManager.getSocialIntegration(p))
        .filter(
          (p) =>
            p !== provider &&
            !!p?.automationVerification &&
            p.automationWebhookGroup === provider.automationWebhookGroup
        ),
    ];
  }

  // the platform supports the shared signed callback
  receivesWebhooks(platform: string) {
    return (
      (metaWebhookIntakeEnabled() || socialInboxIntakeEnabled(platform)) &&
      this.webhookProviders(platform).length > 0
    );
  }

  // one line a minute at most, the route is open to anyone
  async logRejectedWebhook() {
    if (
      await this._automationRepository
        .acquireLock('automation_rejected_webhook', 60)
        .catch(() => null)
    ) {
      console.error('[automations] rejected an unsigned webhook');
    }
  }

  // GET is the platform's subscription handshake, POST must be signed, by
  // the secret of any provider of the route
  async verifyWebhook(platform: string, request: AutomationWebhookRequest) {
    for (const provider of this.webhookProviders(platform)) {
      const verification = await provider.automationVerification!(request);
      if (verification !== false) {
        return verification === true
          ? { provider: provider.identifier }
          : verification;
      }
    }

    return false;
  }

  // the automation a comment triggers: the post's own one first, then one
  // that runs on every post of the post's channel
  private async findAutomation(
    integrations: ChannelOfAccount[],
    postIds: string[],
    text: string,
    once: DeliveryCache
  ) {
    const integrationIds = integrations.map((p) => p.id);
    const post = await once(
      `post:${integrationIds.join(',')}:${postIds.join(',')}`,
      () =>
        this._automationRepository.getPostByReleaseIds(integrationIds, postIds)
    );

    if (post?.automationId) {
      const integration = integrations.find((p) => p.id === post.integrationId);
      const automation =
        integration &&
        (await once(
          `automation:${post.organizationId}:${post.automationId}:${integration.providerIdentifier}`,
          () =>
            this._automationRepository.getActiveAutomation(
              post.organizationId,
              post.automationId!,
              integration.providerIdentifier
            )
        ));
      return automation &&
        this.matches(this.parseData(automation.data).trigger, text)
        ? { post, integration, automation }
        : undefined;
    }

    const candidates = post
      ? integrations.filter((p) => p.id === post.integrationId)
      : integrations;
    const candidateIds = candidates.map((p) => p.id);
    const automations = await once(`channel:${candidateIds.join(',')}`, () =>
      this._automationRepository.getChannelAutomations(
        candidateIds,
        uniq(candidates.map((p) => p.providerIdentifier))
      )
    );

    for (const integration of candidates) {
      const automation = automations.find(
        (p) =>
          p.organizationId === integration.organizationId &&
          p.platform === integration.providerIdentifier &&
          p.channels.includes(integration.id) &&
          this.matches(this.parseData(p.data).trigger, text)
      );
      if (automation) {
        return { post, integration, automation };
      }
    }

    return undefined;
  }

  // The webhook intake: answers fast, only finds the comments that trigger an
  // automation and queues them on their channel. Throws when a run could not
  // be queued, the platform then delivers the events again.
  async processWebhook(
    platform: string,
    payload: any,
    verifiedProvider: string
  ) {
    if (
      !metaWebhookIntakeEnabled() &&
      !socialInboxIntakeEnabled(verifiedProvider)
    ) {
      return { received: true };
    }

    // the route's own provider reads the delivery, the channels of every
    // provider of the route can be the account it is for. A hidden provider
    // has no automations, its channels never take a comment from another one.
    const providers = this.webhookProviders(platform);
    const platforms = providers.map((p) => p.identifier);
    const channelPlatforms = platforms.filter(
      (p) => !this._integrationManager.isHiddenProvider(p)
    );
    let failed: unknown;
    if (directMessagesEnabledFor(verifiedProvider) && this.directMessages) {
      const sender = providers.find(
        (provider) => provider.identifier === verifiedProvider
      );
      try {
        if (sender?.directMessageEvents)
          await this.directMessages.receive(
            sender.identifier,
            sender.directMessageEvents(payload)
          );
      } catch (err) {
        // A storage interruption must not suppress STOP or comment handling.
        failed = err;
      }
    }
    if (
      socialInboxIntakeEnabled(verifiedProvider) &&
      platforms.includes(verifiedProvider)
    ) {
      try {
        await this.socialComments?.receive(verifiedProvider, payload);
      } catch (err) {
        failed = err;
      }
    }
    const events = metaWebhookIntakeEnabled()
      ? providers[0]?.automationEvents?.(payload) || []
      : [];

    const cache = new Map<string, Promise<unknown>>();
    const once: DeliveryCache = (key, load) => {
      if (!cache.has(key)) {
        cache.set(key, load());
      }
      return cache.get(key) as ReturnType<typeof load>;
    };

    // one event that fails never stops the others of the delivery (other
    // organizations' comments), the request fails at the end so the platform
    // delivers it again, and the ones already queued are skipped then
    for (const event of events) {
      try {
        await this.processEvent(
          verifiedProvider,
          channelPlatforms,
          event,
          once
        );
      } catch (err) {
        // an event the database refuses would fail every delivery again,
        // only a failure of the infrastructure is worth one more delivery
        if (this.isPermanentFailure(err)) {
          console.error('[automations] dropped an event the database refused');
          continue;
        }
        failed = err;
      }
    }

    if (
      verifiedProvider === 'tiktok-business' &&
      channelPlatforms.includes(verifiedProvider) &&
      tiktokCommentToMessageEnabled()
    ) {
      for (const { accountId, commentId, notifiedAt } of tiktokHighIntentEvents(
        payload
      )) {
        const channels = await once('intent:' + accountId, () =>
          this._automationRepository.getIntegrationsByInternalId(
            [verifiedProvider],
            accountId
          )
        );
        for (const channel of channels) {
          const saved = await this._automationRepository.recordIntent(
            channel.id,
            accountId,
            commentId,
            notifiedAt
          );
          if (saved?.changed)
            await this.socialComments?.runChanged(channel.id, accountId);
          if (saved?.pending)
            await this.wakeChannel(
              verifiedProvider,
              channel.id,
              channel.organizationId
            );
        }
      }
    }
    if (failed) {
      throw failed;
    }

    return { received: true };
  }

  // the channels of the account a comment can start an automation on: none
  // when no organization of the account has a live automation on the
  // platforms, which is where most comments of a delivery stop. The count can
  // only be too wide, findAutomation makes the exact match.
  private async channelsOfAccount(platforms: string[], accountId: string) {
    const integrations =
      await this._automationRepository.getIntegrationsByInternalId(
        platforms,
        accountId
      );
    if (!integrations.length) {
      return [];
    }

    const live = await this._automationRepository.countLiveAutomations(
      uniq(integrations.map((p) => p.organizationId)),
      uniq(integrations.map((p) => p.providerIdentifier))
    );

    return live ? integrations : [];
  }

  private async processEvent(
    verifiedProvider: string,
    channelPlatforms: string[],
    event: AutomationEvent,
    once: DeliveryCache
  ) {
    if (!event.senderId) {
      return;
    }

    if (event.type === 'message') {
      if (event.text.trim().toLowerCase() === 'stop') {
        // The two Instagram logins share the suppression lookup, not proof
        // of identity. Store STOP only under the login that verified it.
        await this._automationRepository.optOut(
          verifiedProvider,
          event.accountId,
          event.senderId,
          event
        );
      }
      return;
    }

    // only the webhooks are answered: a STOP is still kept, a comment starts
    // nothing and counts for nobody's limits
    if (!commentAutomationsEnabled()) {
      return;
    }

    const integrations = await once(`channels:${event.accountId}`, () =>
      this.channelsOfAccount(channelPlatforms, event.accountId)
    );
    if (!integrations.length) {
      return;
    }

    const existing = await this._automationRepository.runForEvent(
      integrations.map((channel) => channel.id),
      event.commentId
    );
    if (existing) {
      if (existing.status === 'QUEUED') {
        await this.wakeChannel(
          existing.platform,
          existing.integrationId,
          existing.organizationId
        );
      }
      return;
    }

    const match = await this.findAutomation(
      integrations,
      event.postIds,
      event.text,
      once
    );
    if (!match) {
      return;
    }

    // an organization without runs left gets nothing queued, and is told
    // once a day why its automations went quiet
    const orgId = match.automation.organizationId;
    if ((await once(`quota:${orgId}`, () => this.runsQuota(orgId))) <= 0) {
      this.notifyFailure(
        orgId,
        `quota_${orgId}`,
        match.integration.name,
        'all the automation runs of this month were used, upgrade the subscription to reach more people'
      ).catch(() => {});
      return;
    }

    const actions = this.parseData(match.automation.data);
    const runId = await this._automationRepository.createRun(
      {
        organizationId: orgId,
        automationId: match.automation.id,
        ruleName: match.automation.name,
        replyState: actions.reply.length ? 'waiting' : undefined,
        messageState: actions.dm.length ? 'waiting' : undefined,
        integrationId: match.integration.id,
        platform: match.integration.providerIdentifier,
        accountId: event.accountId,
        postId: match.post?.id,
        releaseId: match.post?.releaseId || event.postIds[0],
        eventId: event.commentId,
        senderId: event.senderId,
        senderName: event.senderName,
        text: event.text,
      },
      {
        sinceLastRun: dayjs()
          .subtract(ONE_RUN_PER_PERSON_HOURS, 'hour')
          .toDate(),
        sinceMonthlyLimit: dayjs().subtract(30, 'day').toDate(),
        monthlyLimit: RUNS_PER_PERSON_A_MONTH,
      }
    );

    if (runId && commentIntakeEnabled(match.integration.providerIdentifier)) {
      await this.socialComments
        ?.runChanged(match.integration.id, event.accountId)
        .catch(() => {});
    }
    if (!runId) {
      // Another delivery may have committed this event after our first read
      // and stopped before waking the channel.
      const raced = await this._automationRepository.runForEvent(
        [match.integration.id],
        event.commentId
      );
      if (raced?.status !== 'QUEUED') return;
    }
    await this.wakeChannel(
      match.integration.providerIdentifier,
      match.integration.id,
      orgId
    );
  }

  // only what the database refuses for this event itself, a connection or
  // pool problem is worth another delivery
  private isPermanentFailure(err: any) {
    return (
      err instanceof Prisma.PrismaClientValidationError ||
      (err instanceof Prisma.PrismaClientKnownRequestError &&
        [
          'P2000',
          'P2006',
          'P2007',
          'P2011',
          'P2019',
          'P2020',
          'P2023',
        ].includes(err.code))
    );
  }

  // the channel's workflow takes its queued runs from the database, the
  // signal only wakes it up
  private async wakeChannel(
    platform: string,
    integrationId: string,
    orgId: string
  ) {
    const client = this._temporalService.client.getRawClient();
    if (!client) {
      throw new Error('Temporal is not connected');
    }

    await client.workflow.signalWithStart('automationWorkflow', {
      workflowId: `automation_${integrationId}`,
      taskQueue: 'main',
      workflowIdConflictPolicy: 'USE_EXISTING',
      signal: 'newAutomationRun',
      signalArgs: [],
      args: [
        {
          organizationId: orgId,
          integrationId,
          taskQueue: platform.split('-')[0],
        },
      ],
      typedSearchAttributes: new TypedSearchAttributes([
        {
          key: organizationId,
          value: orgId,
        },
      ]),
    });
  }

  // the oldest waiting run of a channel
  nextRun(integrationId: string) {
    return this._automationRepository.nextRun(integrationId);
  }

  private actionOf(platform: string, type: AutomationActionType) {
    return this._integrationManager
      .getAllAutomations()
      .find((p) => p.identifier === platform)
      ?.actions.find((p) => p.type === type) as
      | (AutomationActionParams & { methodName: string })
      | undefined;
  }

  private pick(values: string[]) {
    return values[Math.floor(Math.random() * values.length)];
  }

  // the platform's own explanation of a failure, when it gave one. Anything
  // else (a timeout, the database) stays out of what the user sees.
  private failureReason(err: any) {
    if (!(err instanceof ApplicationFailure) && !err?.type) {
      return 'The platform could not be reached, the next comment is tried again';
    }

    let reason = err?.message || '';
    try {
      const json = JSON.parse(err?.details?.[0]?.json || '{}');
      reason = json?.error?.message || json?.message || reason;
    } catch (e) {
      /** not json **/
    }

    return String(reason || 'Unknown error').slice(0, 400) || 'Unknown error';
  }

  // one notification a day for the same problem, a failing channel fails
  // every run
  private async notifyFailure(
    orgId: string,
    key: string,
    name: string,
    reason: string
  ) {
    if (
      !(await this._automationRepository.acquireLock(
        `automation_failure:${key}`,
        86400
      ))
    ) {
      return;
    }

    await this._notificationService.inAppNotification(
      orgId,
      `An automation failed on ${plain(storableText(name, 200))}`,
      `An automation failed on ${plain(storableText(name, 200))}: ${plain(
        storableText(reason, 500)
      )}`,
      true,
      true,
      'fail'
    );
  }

  // Runs one queued run, called by the channel's workflow. The actions that
  // already went through are never sent twice. It never refreshes or flags
  // the channel: what a commenter does (deleting the comment) can make the
  // platform answer with an error that looks like a token error, and an
  // automation must never be a way to disconnect someone's channel.
  async runAutomation(runId: string) {
    const run = await this._automationRepository.getRun(runId);
    if (!run || run.status !== 'QUEUED') {
      return;
    }

    // A concurrent activity may still be recording its receipt. Temporal retries
    // this read, then failRun records an uncertain outcome if the marker persists.
    if (run.dispatchingAction) throw new Error(unconfirmedAutomationDelivery);

    try {
      return await this.execute(run);
    } finally {
      if (commentIntakeEnabled(run.platform))
        await this.socialComments
          ?.runChanged(run.integrationId, run.accountId)
          .catch(() => {});
    }
  }

  private async execute(
    run: NonNullable<Awaited<ReturnType<AutomationRepository['getRun']>>>
  ) {
    const runId = run.id;
    const pending = (
      cause: CommentActionReason,
      state: 'skipped' | 'failed' = 'skipped'
    ) => ({
      ...(!run.replyId &&
        run.replyState === 'waiting' && {
          replyState: state,
          replyReason: cause,
          replyDecidedAt: new Date(),
        }),
      ...(!run.messageId &&
        run.messageState === 'waiting' && {
          messageState: state,
          messageReason: cause,
          messageDecidedAt: new Date(),
        }),
    });
    const skip = (reason: string, cause: CommentActionReason) =>
      this._automationRepository.updateRun(runId, {
        status: 'SKIPPED',
        ...pending(cause),
        reason,
      });

    if (!commentAutomationsEnabled()) {
      return skip('Automations are turned off', 'disabled');
    }

    const commentsDisabled =
      run.platform === 'tiktok-business' && !commentIntakeEnabled(run.platform);
    if (
      commentsDisabled ||
      !run.automation.activated ||
      run.automation.deletedAt
    ) {
      return this._automationRepository.updateRun(runId, {
        status: run.replyId || run.messageId ? 'SENT' : 'SKIPPED',
        ...pending('disabled'),
        reason: commentsDisabled
          ? 'TikTok comments are turned off'
          : 'The automation was turned off',
      });
    }

    if (
      run.postId &&
      !(await this._automationRepository.isPostActive(run.postId))
    ) {
      return skip('The post was deleted', 'deleted');
    }

    const current = await this._integrationService.getIntegrationById(
      run.organizationId,
      run.integrationId
    );
    if (
      !current ||
      current.deletedAt ||
      current.disabled ||
      current.internalId !== run.accountId ||
      current.providerIdentifier !== run.platform
    ) {
      return skip('The channel was deleted or disabled', 'disabled');
    }
    if (current.refreshNeeded || current.inBetweenSteps) {
      return this._automationRepository.updateRun(runId, {
        status: 'FAILED',
        ...pending('permission', 'failed'),
        reason: 'The channel must be reconnected',
      });
    }

    const integration =
      run.platform === 'tiktok-business'
        ? await this.socialComments?.automationChannel(current)
        : current;
    if (!integration) {
      return skip('The channel was deleted or disabled', 'disabled');
    }

    const data = this.parseData(run.automation.data);
    // only the actions the channel's permissions allow
    const allowed = this.channelActions(integration);
    const reply =
      data.reply.length && allowed.includes('reply')
        ? this.actionOf(integration.providerIdentifier, 'reply')
        : undefined;
    // a person that answered STOP gets no more private messages, the public
    // reply is not a message to them. The STOP can have come in for another
    // provider of the account's webhook group.
    const tiktok = run.platform === 'tiktok-business';
    const privateDisabled = tiktok && !tiktokCommentToMessageEnabled();
    const wantsDm =
      !!data.dm.length &&
      allowed.includes('dm') &&
      (!tiktok || run.messageState === 'waiting');
    const optOutPlatforms = uniq([
      run.platform,
      ...this.webhookProviders(run.platform).map((p) => p.identifier),
    ]);
    const isOptedOut = async () =>
      !!(await this._automationRepository.isOptedOut(
        optOutPlatforms,
        run.accountId,
        run.senderId
      ));
    const optedOut = wantsDm && (await isOptedOut());
    const dm =
      wantsDm && !optedOut
        ? this.actionOf(integration.providerIdentifier, 'dm')
        : undefined;

    // an action of the automation the channel can't run, the user expects it
    if (
      (data.reply.length && !allowed.includes('reply')) ||
      (!privateDisabled && data.dm.length && !allowed.includes('dm'))
    ) {
      await this.notifyFailure(
        run.organizationId,
        `permissions_${run.integrationId}`,
        integration.name,
        'the channel is missing the permissions of this automation, reconnect it to allow replies and private messages'
      );
    }

    const omitted: Parameters<AutomationRepository['updateRun']>[1] = {
      ...(!run.replyId &&
        run.replyState === 'waiting' &&
        !reply && {
          replyState: 'skipped',
          replyReason: data.reply.length ? 'permission' : 'disabled',
          replyDecidedAt: new Date(),
        }),
      ...(!run.messageId &&
        run.messageState === 'waiting' &&
        !dm && {
          messageState: 'skipped',
          messageReason: privateDisabled
            ? 'disabled'
            : optedOut
            ? 'stopped'
            : data.dm.length
            ? 'permission'
            : 'disabled',
          messageDecidedAt: new Date(),
        }),
    };
    // nothing left to send: a retry after everything went through, a person
    // that only had a private message coming and answered STOP, or a channel
    // without the permissions
    if ((!reply || run.replyId) && (!dm || run.messageId)) {
      if (run.replyId || run.messageId) {
        return this._automationRepository.updateRun(runId, {
          status: 'SENT',
          ...omitted,
          reason: null,
        });
      }

      if (privateDisabled && !data.reply.length)
        return skip('The private action is disabled', 'disabled');
      if (optedOut) {
        return skip('The person asked to stop automated messages', 'stopped');
      }

      return skip(
        'The channel must be reconnected to allow this automation',
        'permission'
      );
    }

    const provider = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    ) as any;
    if (
      dm &&
      !run.messageId &&
      (!reply || run.replyId) &&
      run.privateRestriction
    ) {
      if (run.privateRestriction === 'intent')
        return this._automationRepository.deferIntent(run);
      return this._automationRepository.updateRun(runId, {
        status: run.replyId ? 'SENT' : 'SKIPPED',
        ...omitted,
        messageState: 'skipped',
        messageReason: run.privateRestriction,
        messageDecidedAt: new Date(),
        reason: 'The initial private reply is unavailable',
      });
    }
    const comment = {
      id: run.eventId,
      postId: run.releaseId,
      senderId: run.senderId,
      replyText: reply && !run.replyId ? this.pick(data.reply) : undefined,
    };

    if (
      commentIntakeEnabled(run.platform) &&
      (await this.socialComments?.removedOriginal(run))
    )
      return skip('The comment was deleted', 'deleted');
    // a forged or replayed webhook, or a comment deleted since, is never
    // answered: the platform confirms it with the channel's own token
    const check =
      !run.messageId && provider.automationCommentExists
        ? await provider.automationCommentExists(integration, comment)
        : true;
    if (!check) {
      const reason = 'The comment was deleted or could not be confirmed';
      return run.replyId
        ? this._automationRepository.updateRun(runId, {
            status: 'SENT',
            ...pending('deleted'),
            reason,
          })
        : skip(reason, 'deleted');
    }

    // only the first action of a run uses the quota
    if (
      !run.replyId &&
      !run.messageId &&
      !(await this.reserveRun(run.organizationId, runId))
    ) {
      await this.notifyFailure(
        run.organizationId,
        `quota_${run.organizationId}`,
        integration.name,
        'all the automation runs of this month were used, upgrade the subscription to reach more people'
      );
      return skip('All the automation runs of this month were used', 'quota');
    }

    let dispatching: 'reply' | 'dm' | null = null;
    try {
      if (reply && !run.replyId) {
        if (!(await this._automationRepository.claimAction(runId, 'reply')))
          return;
        dispatching = 'reply';
        const text = comment.replyText!;
        const { id, visibility } = await provider[reply.methodName](
          integration,
          check.prepared ? { ...comment, prepared: check.prepared } : comment,
          text
        );
        // the reply went out: a failure to store it must not make the
        // activity retry and send it again
        const retained = await this.storeSent(
          runId,
          {
            replyId: String(id || 'sent'),
            replyState: id ? 'sent' : 'unknown',
            replyDecidedAt: new Date(),
            dispatchingAction: null,
          },
          'reply'
        );
        dispatching = null;
        if (!retained) return;
        // A durable receipt is authoritative. Failure to mirror it must
        // never retry a public send or suppress the private action.
        if (id && id !== 'sent' && commentIntakeEnabled(run.platform))
          await this.socialComments
            ?.automaticReply(run, String(id), text, visibility)
            .catch(() => {
              console.warn(
                '[automations] could not archive a confirmed public reply'
              );
            });
      }

      if (dm && !run.messageId) {
        if (
          reply &&
          commentIntakeEnabled(run.platform) &&
          (await this.socialComments?.removedOriginal(run))
        ) {
          return this._automationRepository.updateRun(runId, {
            status: 'SENT',
            reason: 'The comment was deleted',
            messageState: 'skipped',
            messageReason: 'deleted',
            messageDecidedAt: new Date(),
          });
        }
        const scope = directMessagesEnabledFor(run.platform)
          ? await this.directMessages?.commentScope(
              run.organizationId,
              run.integrationId
            )
          : undefined;
        if (await isOptedOut()) {
          return this._automationRepository.updateRun(runId, {
            status: reply || run.replyId ? 'SENT' : 'SKIPPED',
            ...omitted,
            messageState: 'skipped',
            messageReason: 'stopped',
            messageDecidedAt: new Date(),
            reason: 'The person asked to stop automated messages',
          });
        }
        if (
          tiktok &&
          (!scope || !check.privateAllowed || !tiktokCommentToMessageEnabled())
        ) {
          return this._automationRepository.updateRun(runId, {
            status: reply || run.replyId ? 'SENT' : 'SKIPPED',
            ...omitted,
            messageState: 'skipped',
            messageReason: tiktokCommentToMessageEnabled()
              ? 'permission'
              : 'disabled',
            messageDecidedAt: new Date(),
            reason: 'The initial private reply is unavailable',
          });
        }
        const claim = await this._automationRepository.claimAction(
          runId,
          'dm',
          {
            ...run,
            credentialRevision: integration.credentialRevision,
          }
        );
        if (!claim) return;
        if (claim === 'intent')
          return this._automationRepository.deferIntent(run);
        if (claim !== true)
          return this._automationRepository.updateRun(runId, {
            status: reply || run.replyId ? 'SENT' : 'SKIPPED',
            messageState: 'skipped',
            messageReason: claim,
            messageDecidedAt: new Date(),
            reason: 'The initial private reply is unavailable',
          });
        // Sending the public reply may have crossed the private deadline.
        if (check !== true && !(Date.now() < check.privateReplyUntil)) {
          return this.storeSent(
            runId,
            {
              status: reply || run.replyId ? 'SENT' : 'SKIPPED',
              dispatchingAction: null,
              ...omitted,
              messageState: 'skipped',
              messageReason: 'expired',
              messageDecidedAt: new Date(),
              reason:
                'The private reply window expired or could not be confirmed',
            },
            'dm'
          );
        }
        dispatching = 'dm';
        const text = this.pick(data.dm);
        const attemptedAt = new Date();
        const { id, recipientId, refused } = await provider[dm.methodName](
          integration,
          comment,
          text
        );
        if (tiktok && refused) {
          if (refused === 'permission' && scope)
            await this.directMessages.declineCommentSend(scope).catch(() => {});
          return this.storeSent(
            runId,
            {
              status: 'FAILED',
              ...omitted,
              messageState: 'failed',
              messageReason: refused,
              messageDecidedAt: new Date(),
              dispatchingAction: null,
              reason: 'TikTok refused the private reply',
            },
            'dm'
          );
        }
        const retained = await this.storeSent(
          runId,
          {
            messageId: String(id || 'sent'),
            messageState: id ? 'sent' : 'unknown',
            messageDecidedAt: new Date(),
            messageRuleName: run.automation.name,
            dispatchingAction: null,
            ...(recipientId ? { recipientId: String(recipientId) } : {}),
          },
          'dm'
        );
        dispatching = null;
        if (!retained) return;
        // The receipt is durable before touching the inbox. Never resend
        // because archiving failed. A missing PSID must wait for the echo.
        if (scope && id && recipientId)
          await this.directMessages.archive(scope, {
            accountId: run.accountId,
            correspondentId: String(recipientId),
            platformMessageId: String(id),
            direction: 'outbound',
            occurredAt: attemptedAt,
            type: 'text',
            text,
          });
      }

      await this.storeSent(runId, {
        status: 'SENT',
        ...omitted,
        reason: null,
      });
    } catch (err) {
      if (!dispatching) throw err;
      const reconnect = (err as ApplicationFailure)?.type === 'refresh_token';
      const refused =
        reconnect ||
        err instanceof CommentManagementDenied ||
        err instanceof BadRequestException ||
        err instanceof ConflictException ||
        (err as any)?.details?.[0]?.outcome === 'rejected';
      const reason = reconnect
        ? `The platform refused the request (${this.failureReason(
            err
          )}). If this keeps happening, reconnect the channel`
        : (refused ? '' : unconfirmedAutomationDelivery + ' ') +
          this.failureReason(err);
      await this._automationRepository.updateRun(
        runId,
        {
          status: 'FAILED',
          reason: reason.slice(0, 500),
          ...omitted,
          ...(dispatching === 'reply' &&
            dm &&
            !run.messageId && {
              messageState: 'skipped',
              messageReason: 'interrupted',
              messageDecidedAt: new Date(),
            }),
          ...(dispatching === 'reply'
            ? {
                replyState: refused ? 'failed' : 'unknown',
                replyDecidedAt: new Date(),
                replyReason: refused ? 'rejected' : 'unconfirmed',
              }
            : {
                messageState: refused ? 'failed' : 'unknown',
                messageDecidedAt: new Date(),
                messageReason: refused ? 'rejected' : 'unconfirmed',
              }),
          ...(refused ? { dispatchingAction: null } : {}),
        },
        dispatching
      );
      if (
        err instanceof CommentManagementDenied &&
        'commentFetch' in integration
      )
        await this.socialComments?.denyAutomationManagement(integration);
      await this.notifyFailure(
        run.organizationId,
        `${run.integrationId}_${(err as ApplicationFailure)?.type || 'other'}`,
        integration.name,
        reason
      );
    }
  }

  // what went out is stored with a few tries, a send is never repeated
  // because the database could not be reached for a moment
  private async storeSent(
    runId: string,
    data: Parameters<AutomationRepository['updateRun']>[1],
    expectedAction: string | null = null
  ) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const saved = await this._automationRepository.updateRun(
          runId,
          data,
          expectedAction
        );
        if ('erased' in saved && saved.erased) return false;
        if (!saved.count)
          throw new Error('Automation run is no longer queued for this action');
        return true;
      } catch (err) {
        if (attempt === 2) throw err;
        await timer(1000);
      }
    }
  }

  // a run that could not run at all
  async failRun(runId: string, reason: string) {
    const run = await this._automationRepository.getRun(runId);
    if (!run || run.status !== 'QUEUED') {
      return;
    }

    await this._automationRepository.updateRun(
      runId,
      {
        status: 'FAILED',
        ...(!run.replyId &&
          run.replyState === 'waiting' && {
            replyState:
              run.dispatchingAction === 'reply' ? 'unknown' : 'failed',
            replyDecidedAt: new Date(),
            replyReason:
              run.dispatchingAction === 'reply' ? 'unconfirmed' : 'interrupted',
          }),
        ...(!run.messageId &&
          run.messageState === 'waiting' && {
            messageState:
              run.dispatchingAction === 'dm'
                ? 'unknown'
                : run.dispatchingAction
                ? 'skipped'
                : 'failed',
            messageDecidedAt: new Date(),
            messageReason:
              run.dispatchingAction === 'dm' ? 'unconfirmed' : 'interrupted',
          }),
        reason: run.dispatchingAction ? unconfirmedAutomationDelivery : reason,
      },
      run.dispatchingAction
    );
    if (commentIntakeEnabled(run.platform))
      await this.socialComments
        ?.runChanged(run.integrationId, run.accountId)
        .catch(() => {});
  }

  // Daily: the run log is kept for 90 days, and a run a failed or
  // terminated workflow left queued is closed. One step that fails never
  // stops the other.
  async cleanupRuns() {
    await this._automationRepository.failStuckRuns().catch((err) => {
      console.error('[automations] could not close stuck runs:', err?.message);
    });

    try {
      while ((await this._automationRepository.deleteOldRuns()) > 0) {
        await timer(1000);
      }
    } catch (err) {
      console.error(
        '[automations] could not delete old runs:',
        (err as Error)?.message
      );
    }
  }

  // Daily, one page of automations at a time: the channels with an
  // automation are subscribed again (Meta drops the subscription of an
  // account after an hour of failed deliveries). Returns the next page.
  async resubscribePage(cursor?: string) {
    if (!commentAutomationsEnabled()) {
      return null;
    }

    const page = await this._automationRepository.getActiveAutomationPlatforms(
      cursor
    );
    const day = new Date().toISOString().slice(0, 10);
    for (const automation of page) {
      // once a day for each organization and platform
      if (
        !(await this._automationRepository
          .acquireLock(
            `automation_resubscribe:${day}:${automation.organizationId}:${automation.platform}`,
            86400
          )
          .catch(() => 'OK'))
      ) {
        continue;
      }

      await this.subscribePlatform(
        automation.organizationId,
        automation.platform
      ).catch(() => {});
    }

    return page.length ? page[page.length - 1].id : null;
  }

  async cleanup() {
    await this.cleanupRuns();
    let cursor: string | null | undefined;
    do {
      cursor = await this.resubscribePage(cursor || undefined);
    } while (cursor);
  }
}
