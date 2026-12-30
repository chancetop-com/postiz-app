import 'reflect-metadata';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InfiniteWorkflowRegister } from '@gitroom/nestjs-libraries/temporal/infinite.workflow.register';
import {
  commentAlertsEnabled,
  commentAutomationsEnabled,
  directMessagesAutomationsEnabled,
  directMessagesHumanAgentEnabled,
  directMessagesProviders,
  directMessagesTemplatesEnabled,
  instagramLikesEnabled,
  socialCommentFeatures,
  tiktokCommentToMessageEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { InstagramStandaloneProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.standalone.provider';
import { TiktokBusinessProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.business.provider';
import { verifyTikTokSubscription } from '@gitroom/nestjs-libraries/integrations/social/tiktok.subscription';
import { signedMetaRequest } from './direct-message-harness';
import { startComments } from './social-comment-harness';
import { TemporalService } from 'nestjs-temporal-core';
import { DirectMessageDeletionActivity } from '@gitroom/orchestrator/activities/direct-message-deletion.activity';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';

// FBR tests/test_postiz_channels.py passes only reviewed public settings and
// disposable database endpoints, once per target. Never use live credentials.
const target = process.env.POSTIZ_CHANNEL_TARGET;
const site = `https://postiz.connexup-${target}.net`;
const release = createRequire(import.meta.url)(
  '../var/docker/ecosystem.config.cjs'
);

function useProcess(name: string) {
  const app = release.apps.find((item: { name: string }) => item.name === name);
  for (const [key, value] of Object.entries<string>(app.env))
    vi.stubEnv(key, value);
}

// The ordinary inbox fixture opts into TikTok and receive-only mode for other
// tests. Exercise the actual release values instead, including missing ones.
const inboxSettings = {
  DIRECT_MESSAGES_ENABLED: process.env.DIRECT_MESSAGES_ENABLED,
  DIRECT_MESSAGES_TIKTOK_ENABLED: process.env.DIRECT_MESSAGES_TIKTOK_ENABLED,
  DIRECT_MESSAGES_WEBHOOKS_ONLY: process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY,
};

function disableInboxes() {
  for (const flag of [
    'DIRECT_MESSAGES_ENABLED',
    'META_COMMENTS_ENABLED',
    'TIKTOK_COMMENTS_ENABLED',
    'TIKTOK_MENTIONS_ENABLED',
  ]) {
    vi.stubEnv(flag, 'false');
  }
}

function useInboxSettings() {
  for (const [key, value] of Object.entries(inboxSettings))
    vi.stubEnv(key, value);
  useProcess('backend');
}

describe.runIf(target)('Channel release ' + target, () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('schedules comment intake and message reconciliation without expiring media', async () => {
    expect(['dev', 'uat']).toContain(target);
    const starts: string[] = [];
    const workflow = {
      async start(name: string) {
        starts.push(name);
      },
    };
    useProcess('backend');
    await new InfiniteWorkflowRegister({
      client: { getRawClient: () => ({ workflow }) },
    } as never).onModuleInit();
    expect(starts.sort()).toEqual([
      'automationCleanupWorkflow',
      'directMessageReconciliationWorkflow',
      'missingPostWorkflow',
      'socialCommentDispatchWorkflow',
      'socialCommentSubscriptionWorkflow',
    ]);
  });

  it.each(['frontend', 'backend', 'orchestrator'])(
    'exposes full Meta access and the same approved inbox features in %s',
    (app) => {
      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'local-only');
      useProcess(app);
      expect(process.env.FRONTEND_URL).toBe(site);
      expect(process.env.NEXT_PUBLIC_BACKEND_URL).toBe(site + '/api');
      expect(process.env.RUN_CRON).toBe('true');
      expect(isGeneralServerSide()).toBe(true);
      expect(process.env.BROWSER_PUBLISHING_DISCOVERY).toBe('true');
      expect(process.env.DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED).toBe('true');
      expect(process.env.DIRECT_MESSAGES_MEDIA_RETENTION_DAYS).toBe('0');
      expect(process.env.DIRECT_MESSAGES_TEMPLATES_ENABLED).toBeUndefined();
      expect(process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY).toBeUndefined();
      expect(directMessagesProviders()).toEqual([
        'facebook',
        'instagram',
        'instagram-standalone',
      ]);
      expect(directMessagesAutomationsEnabled()).toBe(true);
      expect(directMessagesHumanAgentEnabled()).toBe(true);
      expect(directMessagesTemplatesEnabled()).toBe(false);
      expect(commentAutomationsEnabled()).toBe(true);
      expect(socialCommentFeatures()).toEqual({
        meta: true,
        tiktokComments: true,
        tiktokMentions: true,
      });
      expect(instagramLikesEnabled()).toBe(true);
      expect(commentAlertsEnabled()).toBe(false);
      expect(tiktokCommentToMessageEnabled()).toBe(false);
    }
  );

  it('requests grants for this environment and redirects each login to its own channel', async () => {
    useProcess('backend');
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'local-only');
    vi.stubEnv('FACEBOOK_APP_ID', target + '-page');
    vi.stubEnv('INSTAGRAM_APP_ID', target + '-ig');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', target + '-business');
    for (const [provider, path, app, permissions] of [
      [
        new FacebookProvider(),
        'facebook',
        'page',
        ['pages_messaging', 'pages_read_user_content', 'pages_manage_metadata'],
      ],
      [
        new InstagramProvider(),
        'instagram',
        'page',
        [
          'instagram_manage_messages',
          'instagram_manage_comments',
          'instagram_manage_engagement',
          'pages_read_user_content',
        ],
      ],
      [
        new InstagramStandaloneProvider(),
        'instagram-standalone',
        'ig',
        [
          'instagram_business_manage_comments',
          'instagram_business_manage_messages',
        ],
      ],
      [
        new TiktokBusinessProvider(),
        'tiktok-business/',
        'business',
        [
          'comment.list',
          'comment.list.manage',
          'biz.brand.insights',
          'user.account.type',
        ],
      ],
    ] as const) {
      const query = new URL((await provider.generateAuthUrl()).url)
        .searchParams;
      expect(query.get('redirect_uri')).toBe(
        site + '/integrations/social/' + path
      );
      expect(query.get(app === 'business' ? 'client_key' : 'client_id')).toBe(
        target + '-' + app
      );
      const grants = query.get('scope')!.split(',');
      expect(grants).toEqual(expect.arrayContaining([...permissions]));
      expect(grants.some((scope) => scope.startsWith('message.list.'))).toBe(
        false
      );
    }
  });

  it('registers only comments and mentions on the local TikTok callback', async () => {
    useProcess('backend');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', target + '-business');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'local-only');
    const callbacks = new Map<string, string>();
    for (const event of [
      'COMMENT',
      'BRAND_MENTION',
      'DIRECT_MESSAGE',
    ] as const) {
      const result = await verifyTikTokSubscription(
        event,
        async () => true,
        async (url, request) => {
          if (request.method === 'POST') {
            const { event_type, callback_url } = JSON.parse(
              String(request.body)
            );
            callbacks.set(event_type, callback_url);
            return Response.json({ code: 0 });
          }
          const params = new URL(url).searchParams;
          const event_type = params.get('event_type')!;
          return Response.json({
            code: 0,
            data: {
              app_id: params.get('app_id'),
              event_type,
              callback_url: callbacks.get(event_type),
            },
          });
        }
      );
      if (event === 'DIRECT_MESSAGE') expect(result).toBe(false);
      else expect(result).toMatchObject({ ready: true });
    }
    expect(Object.fromEntries(callbacks)).toEqual({
      COMMENT: site + '/api/public/webhooks/tiktok-business',
      BRAND_MENTION: site + '/api/public/webhooks/tiktok-business',
    });
  });

  it('returns an environment-specific status page with HTTPS support even with inboxes off', async () => {
    const inbox = await startComments();
    try {
      disableInboxes();
      const shop = await inbox.workspace();
      const response = await shop.http(
        '/public/privacy/facebook/data-deletion',
        signedMetaRequest({ user_id: randomUUID() })
      );
      expect(response.status).toBe(200);
      const receipt = await response.json();
      const link = new URL(receipt.url);
      expect(link.origin).toBe(site);
      expect(
        link.pathname ===
          '/api/public/privacy/status/' + receipt.confirmation_code
      ).toBe(true);
      const path = link.pathname.slice('/api'.length);
      expect(await (await shop.http(path)).json()).toEqual({
        status: 'unresolved',
      });
      const page = await shop.http(path, { headers: { accept: 'text/html' } });
      expect(
        (await page.text()).includes('href="https://www.connexup.ai/faq"')
      ).toBe(true);
    } finally {
      await inbox.close();
    }
  });

  it('deduplicates a signed message and completes revocation and deletion with inboxes off', async () => {
    const jobs: { deletionId: string }[] = [];
    const workflow = {
      async start(name: string, options: { args: typeof jobs }) {
        if (name === 'directMessageDeletionWorkflow')
          jobs.push(...options.args);
      },
    };
    const inbox = await startComments({
      providers: [
        DirectMessageDeletionActivity,
        {
          provide: TemporalService,
          useValue: { client: { getRawClient: () => ({ workflow }) } },
        },
      ],
    });
    try {
      useInboxSettings();
      const owner = randomUUID();
      const page = String(Date.now());
      const shop = await inbox.workspace();
      const integrationId = await shop.channel(page);
      await inbox.db.integration.update({
        where: { id: integrationId },
        data: { rootInternalId: owner },
      });
      const actor = '20221234';
      const profile = vi.fn(async (input: string) => {
        const url = new URL(input);
        if (
          url.hostname !== 'graph.facebook.com' ||
          !url.pathname.endsWith('/' + actor)
        )
          throw Error('Unexpected platform request');
        return Response.json({ id: actor, name: 'Test visitor' });
      });
      vi.stubGlobal('fetch', profile);
      const event = {
        object: 'page',
        entry: [
          {
            id: page,
            messaging: [
              {
                sender: { id: actor },
                recipient: { id: page },
                timestamp: Date.now(),
                message: { mid: randomUUID(), text: 'Fixture' },
              },
            ],
          },
        ],
      };
      const signing = 'fixture-' + target;
      vi.stubEnv('FACEBOOK_APP_SECRET', signing);
      expect(
        (await inbox.deliver(event, 'facebook', 'different-app')).status
      ).toBe(403);
      for (let n = 0; n < 2; n++)
        expect((await inbox.deliver(event, 'facebook', signing)).status).toBe(
          200
        );
      const { conversations } = await shop.get(
        'conversations?integrationId=' + integrationId
      );
      expect(conversations).toHaveLength(1);
      expect(conversations[0].unreadCount).toBe(1);
      expect(conversations[0].name).toBe('Test visitor');
      expect(profile).toHaveBeenCalledTimes(1);
      disableInboxes();
      const fields = {
        user_id: owner,
        issued_at: Math.ceil(Date.now() / 1000),
      };
      const callback = (action: string) =>
        shop.http(
          '/public/privacy/facebook/' + action,
          signedMetaRequest(fields, signing)
        );
      for (let n = 0; n < 2; n++)
        expect((await callback('deauthorize')).status).toBe(200);
      const receipt = await (await callback('data-deletion')).json();
      const status = async () =>
        (
          await shop.http('/public/privacy/status/' + receipt.confirmation_code)
        ).json();
      expect(await status()).toEqual({ status: 'pending' });
      expect(jobs).toHaveLength(1);
      expect(
        await inbox.app
          .get(DirectMessageDeletionActivity)
          .deleteDirectMessages(jobs[0])
      ).toMatchObject({ conversations: 1, capabilities: 1 });
      expect(await status()).toEqual({ status: 'completed' });
    } finally {
      await inbox.close();
    }
  });

  it('reopens a plain draft on an inbox-enabled Page without dispatch or platform traffic', async () => {
    const workflow = {
      list: (): never[] => [],
      start: vi.fn(),
      signalWithStart: vi.fn(),
    };
    const platform = vi.fn(async () => {
      throw Error('Unexpected platform request');
    });
    vi.stubGlobal('fetch', platform);
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'local-only');
    const inbox = await startComments({
      controllers: [PostsController],
      providers: [
        PostsService,
        PostsRepository,
        MediaService,
        MediaRepository,
        OrganizationService,
        OrganizationRepository,
        {
          provide: TemporalService,
          useValue: { client: { getRawClient: () => ({ workflow }) } },
        },
      ],
    });
    try {
      useInboxSettings();
      const shop = await inbox.workspace();
      const id = await shop.channel(String(Date.now()));
      expect(
        (await shop.http('/direct-messages/conversations?integrationId=' + id))
          .status
      ).toBe(200);
      const content = 'Unscheduled draft';
      const save = await shop.http('/posts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'draft',
          date: new Date().toISOString(),
          tags: [],
          shortLink: false,
          posts: [
            {
              integration: { id },
              group: randomUUID(),
              settings: {},
              value: [{ content, delay: 0, image: [] }],
            },
          ],
        }),
      });
      expect(save.status).toBe(201);
      const [{ postId }] = await save.json();
      const loaded = await (await shop.http('/posts/' + postId)).json();
      expect(loaded.integration).toBe(id);
      expect(loaded.posts).toMatchObject([
        { id: postId, content, state: 'DRAFT' },
      ]);
      expect(loaded.settings).not.toHaveProperty('automationId');
      expect(workflow.start).not.toHaveBeenCalled();
      expect(workflow.signalWithStart).not.toHaveBeenCalled();
      expect(platform).not.toHaveBeenCalled();
    } finally {
      await inbox.close();
    }
  });
});
