import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import {
  directMessagesAutomationsEnabled,
  directMessagesAutomationsEnabledFor,
  directMessagesEnabled,
  directMessagesEnabledFor,
  directMessagesHumanAgentEnabled,
  directMessagesProviders,
  directMessagesTikTokEnabled,
  META_DIRECT_MESSAGE_PROVIDERS,
  TIKTOK_DIRECT_MESSAGE_PROVIDER,
  tiktokCommentToMessageEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { TiktokBusinessProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.business.provider';
import { verifyTikTokSubscription } from '@gitroom/nestjs-libraries/integrations/social/tiktok.subscription';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { DirectMessageMediaDispatch } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.dispatch';
import { DirectMessageMediaRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.repository';
import { DirectMessageMediaService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.service';
import { DirectMessageRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/direct-message.repository';
import { DirectMessageSyncService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/sync.service';
import { PrivateReplyService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/private-reply.service';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Direct Messages provider switch helpers', () => {
  it('gates Meta on the master switch and requires an extra opt-in for TikTok', () => {
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    vi.stubEnv('TIKTOK_COMMENT_TO_MESSAGE_ENABLED', '1');

    expect(directMessagesEnabled()).toBe(false);
    expect(directMessagesTikTokEnabled()).toBe(false);
    expect(directMessagesProviders()).toEqual([]);
    expect(directMessagesEnabledFor('facebook')).toBe(false);
    expect(directMessagesEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER)).toBe(false);
    expect(directMessagesAutomationsEnabled()).toBe(false);
    expect(directMessagesAutomationsEnabledFor('facebook')).toBe(false);
    expect(
      directMessagesAutomationsEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER)
    ).toBe(false);
    expect(tiktokCommentToMessageEnabled()).toBe(false);

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');

    expect(directMessagesEnabled()).toBe(true);
    expect(directMessagesTikTokEnabled()).toBe(false);
    expect(directMessagesProviders()).toEqual([...META_DIRECT_MESSAGE_PROVIDERS]);
    for (const provider of META_DIRECT_MESSAGE_PROVIDERS) {
      expect(directMessagesEnabledFor(provider)).toBe(true);
      expect(directMessagesAutomationsEnabledFor(provider)).toBe(true);
    }
    expect(directMessagesEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER)).toBe(false);
    expect(
      directMessagesAutomationsEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER)
    ).toBe(false);
    expect(tiktokCommentToMessageEnabled()).toBe(false);

    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');

    expect(directMessagesTikTokEnabled()).toBe(true);
    expect(directMessagesProviders()).toEqual([
      ...META_DIRECT_MESSAGE_PROVIDERS,
      TIKTOK_DIRECT_MESSAGE_PROVIDER,
    ]);
    expect(directMessagesEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER)).toBe(true);
    expect(
      directMessagesAutomationsEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER)
    ).toBe(true);
    expect(tiktokCommentToMessageEnabled()).toBe(true);

    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    expect(directMessagesEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER)).toBe(true);
    expect(directMessagesAutomationsEnabled()).toBe(false);
    expect(
      directMessagesAutomationsEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER)
    ).toBe(false);
    expect(tiktokCommentToMessageEnabled()).toBe(false);
  });

  it('fails closed on missing or unknown providers', () => {
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');

    for (const unknown of [undefined, null, '', 'tiktok', 'youtube']) {
      expect(directMessagesEnabledFor(unknown)).toBe(false);
      expect(directMessagesAutomationsEnabledFor(unknown)).toBe(false);
    }
  });

  it('gates Human Agent on full DM mode and an explicit opt-in value', () => {
    vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', 'true');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    expect(directMessagesHumanAgentEnabled()).toBe(false);

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    expect(directMessagesHumanAgentEnabled()).toBe(false);

    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    for (const off of [undefined, '', '0', 'false', 'yes']) {
      vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', off);
      expect(directMessagesHumanAgentEnabled()).toBe(false);
    }
    for (const on of ['true', ' TRUE ', '1']) {
      vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', on);
      expect(directMessagesHumanAgentEnabled()).toBe(true);
    }
  });
});

describe('TikTok Business OAuth scope order and gating', () => {
  const publish = [
    'user.info.basic',
    'user.info.username',
    'user.info.stats',
    'video.list',
    'video.upload',
    'video.publish',
    'user.insights',
  ];

  async function requestedScopes() {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'tt-test-app');
    vi.stubEnv('FRONTEND_URL', 'https://local.example.test');
    const provider = new TiktokBusinessProvider();
    const { url } = await provider.generateAuthUrl();
    return new URL(url).searchParams.get('scope')?.split(',');
  }

  it('preserves the messaging scope order and isolates TikTok DMs from Mentions', async () => {
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '0');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');

    expect(await requestedScopes()).toEqual([
      ...publish,
      'message.list.read',
      'message.list.send',
      'message.list.manage',
      'user.account.type',
    ]);

    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
    expect(await requestedScopes()).toEqual(publish);

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
    expect(await requestedScopes()).toEqual(publish);

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    expect(await requestedScopes()).toEqual([
      ...publish,
      'biz.brand.insights',
      'user.account.type',
    ]);

    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
    expect(await requestedScopes()).toEqual([
      ...publish,
      'biz.brand.insights',
      'user.account.type',
      'message.list.read',
      'message.list.send',
      'message.list.manage',
    ]);
  });
});

describe('Backend provider isolation for TikTok DMs', () => {
  it('hides TikTok directMessageAccess when TikTok DMs are off while keeping Meta ready', () => {
    const provider = { probeDirectMessages: vi.fn() };
    const manager = {
      isHiddenProvider: vi.fn(() => false),
      getSocialIntegration: vi.fn(() => provider),
    };
    const service = new IntegrationService(
      {} as any,
      {} as any,
      manager as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    const makeChannel = (providerIdentifier: string) =>
      ({
        id: 'ch-' + providerIdentifier,
        organizationId: 'org-1',
        providerIdentifier,
        internalId: 'acct-1',
        credentialRevision: 'rev-1',
        browserBindingId: null,
        disabled: false,
        deletedAt: null,
        inBetweenSteps: false,
        refreshNeeded: false,
        directMessageCleanup: false,
      }) as any;
    const makeCap = (providerIdentifier: string) =>
      ({
        integrationId: 'ch-' + providerIdentifier,
        organizationId: 'org-1',
        providerIdentifier,
        internalId: 'acct-1',
        credentialRevision: 'rev-1',
        probedAt: new Date(),
        probeId: 'probe-1',
        sendDeniedProbeId: null,
        status: 'ready',
        retired: false,
        grants: [],
      }) as any;

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');

    expect(
      service.directMessageAccess(
        makeChannel('tiktok-business'),
        makeCap('tiktok-business')
      )
    ).toBeUndefined();
    expect(
      service.directMessageAccess(makeChannel('facebook'), makeCap('facebook'))
    ).toEqual({ status: 'ready', reconnect: false });

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
    expect(
      service.directMessageAccess(
        makeChannel('tiktok-business'),
        makeCap('tiktok-business')
      )
    ).toBeUndefined();
    expect(
      service.directMessageAccess(makeChannel('facebook'), makeCap('facebook'))
    ).toBeUndefined();
  });

  it('rejects TikTok DM webhooks when TikTok DMs are off while preserving TikTok comments and Meta DMs', async () => {
    const directMessages = { receive: vi.fn(async () => {}) };
    const socialComments = { receive: vi.fn(async () => {}) };
    const tiktokProvider = {
      identifier: 'tiktok-business',
      webhookVerification: vi.fn(async () => true),
      directMessageEvents: vi.fn(() => [{ kind: 'message' }]),
    };
    const facebookProvider = {
      identifier: 'facebook',
      webhookVerification: vi.fn(async () => true),
      directMessageEvents: vi.fn(() => [{ kind: 'message' }]),
    };
    const manager = {
      getSocialIntegration: vi.fn((id: string) =>
        id === 'tiktok-business' ? tiktokProvider : facebookProvider
      ),
      getAllowedSocialsIntegrations: vi.fn(() => ['facebook', 'tiktok-business']),
      isHiddenProvider: vi.fn(() => false),
    };
    const service = new AutomationService(
      {} as any,
      manager as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      directMessages as any,
      socialComments as any
    );

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '0');

    expect(service.receivesWebhooks('tiktok-business')).toBe(false);
    expect(service.receivesWebhooks('facebook')).toBe(true);

    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    expect(service.receivesWebhooks('tiktok-business')).toBe(true);
    await service.processWebhook('tiktok-business', { event: 'im' }, 'tiktok-business');
    expect(directMessages.receive).not.toHaveBeenCalled();
    expect(socialComments.receive).toHaveBeenCalledWith('tiktok-business', {
      event: 'im',
    });

    await service.processWebhook('facebook', { entry: [] }, 'facebook');
    expect(directMessages.receive).toHaveBeenCalledWith('facebook', [
      { kind: 'message' },
    ]);
  });

  it('short-circuits empty provider lists in repositories and routes media recovery without N+1 parent lookups', async () => {
    const queryRaw = vi.fn();
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const findMany = vi.fn();
    const mediaRepo = new DirectMessageMediaRepository(
      {
        $queryRaw: queryRaw,
        directMessageAttachment: { updateMany },
      } as any,
      {} as any
    );
    const dmRepo = new DirectMessageRepository({
      directMessageCapability: { findMany },
    } as any);

    expect(await mediaRepo.claim([])).toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(await dmRepo.recoveryChannels(null, [])).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();

    await mediaRepo.defer('att-crashed');
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'att-crashed',
        state: { in: ['pending', 'retryable'] },
        OR: [{ transferUntil: null }, { transferUntil: { lte: expect.any(Date) } }],
        retryAt: null,
      },
      data: { transferUntil: null, retryAt: expect.any(Date) },
    });

    const workflowStart = vi.fn(async () => {});
    const temporal = {
      client: { getRawClient: () => ({ workflow: { start: workflowStart } }) },
    };
    const claim = vi.fn(async () => [
      { id: 'att-fb', platform: 'facebook' },
      { id: 'att-tt', platform: 'tiktok-business' },
    ]);
    const parent = vi.fn();
    const dispatch = new DirectMessageMediaDispatch(
      {
        storyFiles: vi.fn(async () => []),
        detachedTemplateImages: vi.fn(async () => []),
        abandonedDrafts: vi.fn(async () => []),
        expiredCommentUploads: vi.fn(async () => []),
        claim,
        parent,
        acknowledge: vi.fn(async () => {}),
      } as any,
      temporal as any
    );

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
    await dispatch.recover();

    expect(claim).toHaveBeenCalledWith([...META_DIRECT_MESSAGE_PROVIDERS]);
    expect(parent).not.toHaveBeenCalled();
    expect(workflowStart).toHaveBeenCalledTimes(1);
    expect(workflowStart).toHaveBeenCalledWith(
      'directMessageMediaWorkflow',
      expect.objectContaining({ args: [{ attachmentId: 'att-fb' }] })
    );

    const syncRepo = {
      recoveryChannels: vi.fn(async () => []),
    };
    const sync = new DirectMessageSyncService(
      {} as any,
      syncRepo as any,
      {} as any,
      {} as any,
      temporal as any
    );
    await sync.reconcile(null);
    expect(syncRepo.recoveryChannels).toHaveBeenCalledWith(null, [
      ...META_DIRECT_MESSAGE_PROVIDERS,
    ]);

    const defer = vi.fn(async () => ({ count: 1 }));
    const authorized = vi.fn();
    const mediaService = new DirectMessageMediaService(
      {} as any,
      dispatch,
      { authorized } as any,
      {
        parent: vi.fn(async () => ({
          message: {
            organizationId: 'org-1',
            integrationId: 'ch-tt',
            conversation: { platform: 'tiktok-business' },
          },
        })),
        defer,
      } as any
    );
    await mediaService.transfer('att-tt');
    expect(defer).toHaveBeenCalledWith('att-tt');
    expect(authorized).not.toHaveBeenCalled();
  });

  it('blocks TikTok private replies and DIRECT_MESSAGE webhook subscription checks when TikTok DMs are off', async () => {
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    vi.stubEnv('TIKTOK_COMMENT_TO_MESSAGE_ENABLED', '1');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'tt-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'tt-secret');

    const service = new PrivateReplyService(
      {
        channel: vi.fn(async () => ({ providerIdentifier: 'tiktok-business' })),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    await expect(
      service.send(
        {
          organizationId: 'org-1',
          integrationId: 'ch-1',
          userId: 'u-1',
          subject: { id: 'u-1' } as any,
        },
        {
          target: 'tok',
          postId: '900',
          key: '11111111-1111-4111-8111-111111111111',
          text: 'hello',
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(
      await verifyTikTokSubscription('DIRECT_MESSAGE', async () => true)
    ).toBe(false);

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
    expect(
      await verifyTikTokSubscription('DIRECT_MESSAGE', async () => true)
    ).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
