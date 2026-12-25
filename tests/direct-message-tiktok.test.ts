import 'reflect-metadata';
import { DirectMessagePrivacyController } from '@gitroom/backend/api/routes/direct-message-privacy.controller';
import { DirectMessageDeletionActivity } from '@gitroom/orchestrator/activities/direct-message-deletion.activity';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import { DirectMessageDeletionRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.repository';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { randomUUID, createHmac } from 'node:crypto';
import { IntegrationsActivity } from '@gitroom/orchestrator/activities/integrations.activity';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { ThrottlerModule } from '@nestjs/throttler';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { TemporalService } from 'nestjs-temporal-core';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';

const webhook = '/public/automations/tiktok-business';
const request = globalThis.fetch;
type Shop = Awaited<ReturnType<InboxHarness['workspace']>>;
const publish = [
  'user.info.basic',
  'user.info.username',
  'user.info.stats',
  'video.list',
  'video.upload',
  'video.publish',
  'user.insights',
];
const reviewed = {
  read: 'message.list.read',
  send: 'message.list.send',
  manage: 'message.list.manage',
  accountType: 'user.account.type',
};

async function login(shop: Shop, refresh?: string) {
  const response = await shop.http(
    '/integrations/social/tiktok-business' +
      (refresh ? '?refresh=' + encodeURIComponent(refresh) : '')
  );
  expect(response.status).toBe(200);
  const browserToken = response.headers.get('connect-browser-token') || '';
  const params = new URL((await response.json()).url).searchParams;
  expect(params.get('client_key')).toBe('tt-test-app');
  if (browserToken) {
    (params as any).__browserToken = browserToken;
  }
  return params;
}

describe.runIf(!!dmDatabase)(
  'TikTok Business on the existing publishing channel',
  () => {
    let inbox: InboxHarness;
    let shop: Shop;
    let account: string;
    let consent: string[];
    let granted: string[];
    let tokenInfo: (() => Promise<Response>) | undefined;
    let access: string;
    let eligibility: Record<string, unknown>;
    let subscriptionCode: number;
    let subscriptions: unknown[];
    let eligibilityCode: number;
    let accountChecks: unknown[];
    let tokenChecks: unknown[];
    let unexpected: string[];
    const deletions: { deletionId: string }[] = [];
    const starts: unknown[] = [];
    const workflow = {
      start: async (name: string, options: { args: typeof deletions }) => {
        if (name === 'directMessageDeletionWorkflow')
          deletions.push(...options.args);
        if (name === 'directMessageSyncWorkflow') starts.push(options);
      },
    };
    const success = (data: unknown) => Response.json({ code: 0, data });
    async function connect(target = shop, refresh?: string) {
      const params = await login(target, refresh);
      const state = params.get('state');
      const browserToken = (params as any).__browserToken;
      const response = await target.http(
        '/integrations/social-connect/tiktok-business',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(browserToken
              ? { 'connect-browser-token': browserToken }
              : {}),
          },
          body: JSON.stringify({
            state,
            code: 'synthetic-login',
            timezone: '0',
            refresh,
          }),
        }
      );
      expect(response.status).toBe(201);
      return (await response.json()).id as string;
    }
    function deliver(
      payload: unknown,
      age = 0,
      tamper = false,
      path = webhook
    ) {
      const body =
        typeof payload === 'string'
          ? payload
          : JSON.stringify(payload, null, 2);
      const t = Math.floor(Date.now() / 1000) - age;
      const signature = createHmac('sha256', 'tt-test-secret')
        .update(String(t) + '.')
        .update(body)
        .digest('hex');
      return request(inbox.base + path, {
        method: 'POST',
        body: tamper ? body + ' ' : body,
        headers: {
          'content-type': 'application/json',
          'tiktok-signature': 't=' + t + ',s=' + signature,
        },
      });
    }
    const sentAt = 1713371523456;
    function incoming(
      id: string,
      text: string,
      extra: Record<string, unknown> = {}
    ) {
      return {
        client_key: 'tt-test-app',
        event: 'im_receive_msg',
        user_openid: account,
        create_time: Math.floor(Date.now() / 1000),
        content: JSON.stringify({
          from: 'alice',
          to: 'shop',
          unique_identifier: 'buyer-1',
          from_user: { id: 'buyer-1', role: 'personal_account' },
          to_user: { id: account, role: 'business_account' },
          message_id: id,
          conversation_id: 'thread',
          timestamp: sentAt,
          type: 'text',
          text: { body: text },
          ...extra,
        }),
      };
    }
    const messages = (target: Shop, id: string) =>
      target.get('conversations?integrationId=' + id);

    async function list(target = shop) {
      const result = await target.http('/integrations/list');
      expect(result.status).toBe(200);
      return (await result.json()).integrations;
    }
    beforeAll(async () => {
      vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
      vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 6).toString('base64'));
      vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'tt-test-app');
      vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'tt-test-secret');
      vi.stubEnv('FRONTEND_URL', 'https://local.example.test');
      vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://local.example.test/api');
      inbox = await startInbox({
        imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60000 }])],
        controllers: [
          DirectMessagePrivacyController,
          IntegrationsController,
          NoAuthIntegrationsController,
        ],
        providers: [
          DirectMessageDeletionActivity,
          DirectMessageDeletionService,
          DirectMessageDeletionRepository,
          IntegrationsActivity,
          PermissionsService,
          ConnectLinkRepository,
          OrganizationRepository,
          OrganizationService,
          RefreshIntegrationService,
          EncryptionService,
          {
            provide: TemporalService,
            useValue: { client: { getRawClient: () => ({ workflow }) } },
          },
        ],
      });
    });
    beforeEach(async () => {
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      shop = await inbox.workspace();
      account = '_tt_' + randomUUID();
      consent = [...publish, ...Object.values(reviewed)];
      granted = [...consent];
      tokenInfo = undefined;
      access = 'synthetic-access';
      unexpected = [];
      deletions.length = starts.length = 0;
      eligibility = { has_advanced_access: true };
      vi.stubEnv(
        'NEXT_PUBLIC_BACKEND_URL',
        'https://local.example.test/api/' + account
      );
      subscriptionCode = 0;
      subscriptions = [];
      eligibilityCode = 0;
      accountChecks = [];
      tokenChecks = [];
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        const { hostname, pathname, searchParams } = new URL(url);
        if (hostname !== 'business-api.tiktok.com')
          throw Error('Unexpected host');
        switch (pathname) {
          case '/open_api/v1.3/tt_user/oauth2/token/':
          case '/open_api/v1.3/tt_user/oauth2/refresh_token/':
            return success({
              access_token: access,
              refresh_token: 'synthetic-refresh',
              open_id: account,
              scope: consent.join(','),
            });
          case '/open_api/v1.3/tt_user/token_info/get/':
            tokenChecks.push({
              method: init?.method,
              body: JSON.parse(String(init?.body)),
            });
            if (tokenInfo) return tokenInfo();
            return success({ scope: granted.join(',') });
          case '/open_api/v1.3/business/webhook/update/':
            subscriptions.push({
              method: init?.method,
              body: JSON.parse(String(init?.body)),
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            return Response.json({ code: subscriptionCode });
          case '/open_api/v1.3/business/get/':
            if (searchParams.get('fields')?.includes('display_name'))
              return success({ username: 'shop', display_name: 'Shop' });
            accountChecks.push({
              account: searchParams.get('business_id'),
              fields: JSON.parse(searchParams.get('fields')!),
              token: new Headers(init?.headers).get('Access-Token'),
            });
            return Response.json({ code: eligibilityCode, data: eligibility });
        }
        unexpected.push(pathname);
        throw Error('Unexpected TikTok request');
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      expect(unexpected).toEqual([]);
    });
    afterAll(async () => {
      await inbox?.close();
      vi.unstubAllEnvs();
    });

    it('requests all four messaging scopes only in full DM mode, independently of comments', async () => {
      const scopes = async () => (await login(shop)).get('scope')?.split(',');
      expect(await scopes()).toEqual([...publish, ...Object.values(reviewed)]);
      vi.stubEnv('AUTOMATIONS_VERIFY_TOKEN', 'comment-only');
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
      expect(await scopes()).toEqual(publish);
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
      try {
        expect(await scopes()).toEqual(publish);
        vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
        vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
        expect(await scopes()).toEqual(publish);
      } finally {
        vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
        vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
      }
    });

    it.each([reviewed.read, reviewed.accountType])(
      'requires %s even when all other messaging scopes are granted',
      async (missing) => {
        granted = consent.filter((scope) => scope !== missing);
        const id = await connect();
        expect(await list()).toMatchObject([
          {
            id,
            refreshNeeded: false,
            directMessages: { status: 'missing_consent', reconnect: true },
          },
        ]);
        expect(accountChecks).toEqual([]);
        expect(subscriptions).toEqual([]);
        expect(starts).toEqual([]);
      }
    );

    it('keeps publishing connected on a declined read grant and verifies consent on the persisted credential', async () => {
      granted = publish;
      const id = await connect();
      expect(tokenChecks).toEqual([
        {
          method: 'POST',
          body: { app_id: 'tt-test-app', access_token: 'synthetic-access' },
        },
      ]);
      expect(await list()).toMatchObject([
        {
          id,
          identifier: 'tiktok-business',
          internalId: account,
          refreshNeeded: false,
          directMessages: { status: 'missing_consent', reconnect: true },
        },
      ]);
      consent = publish;
      granted = [...publish, ...Object.values(reviewed)];
      expect(await connect(shop, account)).toBe(id);
      expect(await list()).toMatchObject([
        {
          id,
          refreshNeeded: false,
          directMessages: { status: 'missing_consent' },
        },
      ]);
    });

    it('distinguishes unknown and denied eligibility without inferring age or location from a profile', async () => {
      eligibility = { has_advanced_access: false, audience_countries: ['US'] };
      const id = await connect();
      expect(accountChecks).toEqual([
        {
          account,
          fields: ['has_advanced_access', 'is_business_account'],
          token: 'synthetic-access',
        },
      ]);
      expect(await list()).toMatchObject([
        {
          id,
          refreshNeeded: false,
          directMessages: { status: 'unverified', reconnect: true },
        },
      ]);
      eligibility = { has_advanced_access: false, is_business_account: false };
      await connect(shop, account);
      expect(await list()).toMatchObject([
        {
          id,
          refreshNeeded: false,
          directMessages: { status: 'ineligible', reconnect: false },
        },
      ]);
      eligibility = { is_business_account: true };
      eligibilityCode = 40001;
      await connect(shop, account);
      expect(await list()).toMatchObject([
        { id, refreshNeeded: false, directMessages: { status: 'unverified' } },
      ]);
    });

    it('shares a successful DIRECT_MESSAGE registration across workspaces, retries failure and grants read independently of sending and managing', async () => {
      const other = await inbox.workspace();
      eligibility = { is_business_account: true };
      granted = [...publish, reviewed.read, reviewed.accountType];
      const registration = {
        method: 'POST',
        body: {
          app_id: 'tt-test-app',
          secret: 'tt-test-secret',
          event_type: 'DIRECT_MESSAGE',
          callback_url:
            'https://local.example.test/api/' +
            account +
            '/public/automations/tiktok-business',
        },
      };
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
      const id = await connect();
      expect(subscriptions).toEqual([]);
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      subscriptionCode = 40001;
      await connect(shop, account);
      expect(subscriptions).toEqual([registration]);
      expect(starts).toEqual([]);
      expect(await list()).toMatchObject([
        { id, refreshNeeded: false, directMessages: { status: 'unavailable' } },
      ]);
      subscriptionCode = 0;
      const [reauthorized, otherId] = await Promise.all([
        connect(shop, account),
        connect(other),
      ]);
      expect(reauthorized).toBe(id);
      expect(starts).toHaveLength(2);
      expect(starts).toEqual(
        expect.arrayContaining(
          [id, otherId].map((integrationId) =>
            expect.objectContaining({
              taskQueue: 'main',
              args: [expect.objectContaining({ integrationId })],
            })
          )
        )
      );
      expect(JSON.stringify(starts)).not.toContain(access);
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'ready', send: false, manage: false } },
      ]);
      expect(await list(other)).toMatchObject([
        { id: otherId, directMessages: { status: 'ready' } },
      ]);
      expect(await list()).toMatchObject([
        { id, directMessages: { reconnect: true } },
      ]);
      granted.push(reviewed.send);
      await connect(shop, account);
      expect(starts).toHaveLength(3);
      expect(await list()).toMatchObject([
        {
          id,
          directMessages: {
            status: 'ready',
            send: true,
            manage: false,
            reconnect: false,
          },
        },
      ]);
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
      expect(await list()).toMatchObject([
        {
          id,
          directMessages: {
            status: 'ready',
            send: false,
            manage: false,
            reconnect: false,
          },
        },
      ]);
      expect(subscriptions).toEqual([registration, registration]);
      granted = granted.filter((scope) => scope !== reviewed.read);
      await connect(shop, account);
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'missing_consent' } },
      ]);
      expect(
        (await shop.http('/direct-messages/conversations?integrationId=' + id))
          .status
      ).toBe(404);
    });

    it('handles the TikTok challenge and authenticates recent raw bytes before JSON parsing independently of Meta', async () => {
      const challenge = await request(
        inbox.base + webhook + '?challenge=4567812'
      );
      expect(challenge.status).toBe(200);
      expect(await challenge.text()).toBe('4567812');
      expect(
        (await request(inbox.base + webhook + '?hub.challenge=123')).status
      ).toBe(403);
      expect((await deliver('{', 0, true)).status).toBe(403);
      expect((await deliver('{')).status).toBe(400);
      const ping = { client_key: 'tt-test-app', event: 'unrelated' };
      expect((await deliver(ping, 301)).status).toBe(403);
      expect((await deliver(ping, -301)).status).toBe(403);
      expect((await deliver(ping, 0, true)).status).toBe(403);
      expect((await deliver(ping)).status).toBe(200);
      vi.stubEnv('AUTOMATIONS_VERIFY_TOKEN', 'active-meta-comments');
      vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
      try {
        expect((await deliver(ping)).status).toBe(404);
        expect(
          (await request(inbox.base + webhook + '?challenge=4567812')).status
        ).toBe(403);
        vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
        vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
        expect((await deliver(ping)).status).toBe(404);
        expect(
          (await request(inbox.base + webhook + '?challenge=4567812')).status
        ).toBe(403);
      } finally {
        vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
        vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
      }
    });

    it('acknowledges valid siblings once per eligible workspace, retaining provider time and identity through revocation and reauthorization', async () => {
      const other = await inbox.workspace();
      const a = await connect();
      const b = await connect(other);
      const first = incoming('m1', 'Hello 👋');
      const batch = [
        null,
        { ...first, content: '{' },
        first,
        incoming('m2', 'Hello 👋', { timestamp: sentAt + 1 }),
        { ...incoming('wrong-app', 'Invalid'), client_key: 'other-app' },
        {
          ...incoming('wrong-receiver', 'Invalid'),
          user_openid: 'another-account',
        },
        incoming('wrong-to', 'Invalid', {
          to_user: { id: 'x', role: 'business_account' },
        }),
        incoming('wrong-person', 'Invalid', {
          from_user: { id: 'x', role: 'business_account' },
        }),
        incoming('no-clock', 'Invalid', { timestamp: null }),
        incoming('empty', 'Invalid', { text: {} }),
        incoming('reaction', 'Invalid', { type: 'reaction' }),
      ];
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
      const result = await deliver(batch);
      expect(result.status).toBe(200);
      expect(await messages(shop, a)).toMatchObject({
        conversations: [
          {
            correspondentId: 'buyer-1',
            username: 'alice',
            preview: 'Hello 👋',
            unreadCount: 2,
          },
        ],
      });
      await deliver(batch);
      const [{ id }] = (await messages(shop, a)).conversations;
      const history = () =>
        shop.get('conversations/' + id + '/messages?integrationId=' + a);
      const timeline = (await history()).messages;
      expect(timeline).toMatchObject([
        {
          text: 'Hello 👋',
          direction: 'inbound',
          occurredAt: new Date(sentAt).toISOString(),
        },
        {
          text: 'Hello 👋',
          direction: 'inbound',
          occurredAt: new Date(sentAt + 1).toISOString(),
        },
      ]);
      expect((await messages(other, b)).conversations).toMatchObject([
        { unreadCount: 2 },
      ]);
      granted = publish;
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      await connect(shop, account);
      expect(
        (await shop.http('/direct-messages/conversations?integrationId=' + a))
          .status
      ).toBe(404);
      expect(
        (
          await deliver(
            incoming('m3', 'Other workspace only', { timestamp: sentAt + 2 })
          )
        ).status
      ).toBe(200);
      expect((await messages(other, b)).conversations).toMatchObject([
        { unreadCount: 3, preview: 'Other workspace only' },
      ]);
      granted = [...consent];
      expect(await connect(shop, account)).toBe(a);
      expect((await history()).messages).toEqual(timeline);
      expect(subscriptions).toHaveLength(1);
    });

    it.each(['revoked', 'failed'])(
      'honors verified privacy requests after a %s probe',
      async (failure) => {
        const id = await connect();
        await deliver(incoming('private', 'personal'));
        expect((await messages(shop, id)).conversations).toHaveLength(1);
        if (failure === 'failed')
          tokenInfo = async () => Response.json({ code: 40001 });
        else granted = publish;
        await connect(shop, account);
        expect(
          (
            await shop.http(
              '/direct-messages/conversations?integrationId=' + id
            )
          ).status
        ).toBe(404);
        const person = failure === 'revoked';
        const result = await deliver(
          {
            client_key: 'tt-test-app',
            user_openid: account,
            event: person ? 'data.deletion' : 'authorization.removed',
            create_time: Math.floor(Date.now() / 1000),
            content: JSON.stringify(
              person ? { correspondent_id: 'buyer-1' } : { reason: 1 }
            ),
          },
          0,
          false,
          '/public/direct-messages/tiktok-business/' +
            (person ? 'data-deletion' : 'deauthorize')
        );
        expect(await result.json()).toEqual({ received: true });
        expect(deletions).toHaveLength(1);
        expect(
          await inbox.app
            .get(DirectMessageDeletionActivity)
            .deleteDirectMessages(deletions[0])
        ).toMatchObject({ conversations: 1, capabilities: person ? 0 : 1 });
      }
    );

    it('shows rejected initial dispatch and shares a five-minute cooldown across entry and retry', async () => {
      vi.spyOn(workflow, 'start').mockRejectedValueOnce(
        Error('private-dispatch-error')
      );
      const id = await connect();
      await vi.waitFor(async () =>
        expect((await messages(shop, id)).sync).toMatchObject([
          { folder: 'inbox', status: 'failed', error: 'unavailable' },
        ])
      );
      const recover = async (mode: string) =>
        (
          await shop.http(
            '/direct-messages/recovery?integrationId=' + id + '&mode=' + mode,
            { method: 'POST' }
          )
        ).json();
      expect(await recover('entry')).toEqual({ queued: false });
      expect(await recover('retry')).toEqual({ queued: false });
      expect(starts).toHaveLength(0);
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 300000 });
      try {
        expect(await recover('retry')).toEqual({ queued: true });
        expect(await recover('entry')).toEqual({ queued: false });
        expect(await recover('retry')).toEqual({ queued: false });
        expect(starts).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('advances the reply cycle only on distinct newer inbound messages and preserves the latest explicit mutual-follow observation', async () => {
      const id = await connect();
      const conversation = async () =>
        (await messages(shop, id)).conversations[0];
      await deliver(incoming('m1', 'First', { is_follower: true }));
      expect(await conversation()).toMatchObject({
        cycleAnchor: new Date(sentAt).toISOString(),
        mutualFollow: null,
      });
      const latest = incoming('m3', 'Latest', {
        timestamp: sentAt + 3,
        is_mutual_follow: false,
        from: 'updated',
      });
      const echo = {
        ...incoming('m4', 'Echo', {
          timestamp: sentAt + 4,
          from_user: { id: account, role: 'business_account' },
          to_user: { id: 'buyer-1', role: 'personal_account' },
          from: 'shop',
          to: 'updated',
        }),
        event: 'im_send_msg',
      };
      await deliver([latest, echo]);
      await deliver([
        incoming('m2', 'Older', {
          timestamp: sentAt + 2,
          is_mutual_follow: true,
        }),
        latest,
        echo,
      ]);
      expect(await conversation()).toMatchObject({
        cycleAnchor: new Date(sentAt + 3).toISOString(),
        mutualFollow: false,
        mutualFollowObservedAt: new Date(sentAt + 3).toISOString(),
        username: 'updated',
        unreadCount: 3,
        preview: 'Echo',
      });
      await deliver(
        incoming('m5', 'New cycle', {
          timestamp: sentAt + 5,
          is_mutual_follow: true,
        })
      );
      expect(await conversation()).toMatchObject({
        cycleAnchor: new Date(sentAt + 5).toISOString(),
        mutualFollow: true,
      });
    });

    it('ignores a stale permission probe, verifies rotated credentials and rejects mismatched account evidence', async () => {
      const id = await connect();
      const worker = inbox.app.get(IntegrationsActivity);
      const rotate = async () =>
        worker.refreshToken(
          await worker.getIntegrationsById(id, shop.organization.id)
        );
      let release!: () => void;
      let entered!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      const pending = new Promise<void>((resolve) => {
        entered = resolve;
      });
      access = 'rotated';
      tokenInfo = async () => {
        entered();
        await blocked;
        return success({ scope: publish.join(',') });
      };
      const previous = rotate();
      await pending;
      try {
        tokenInfo = undefined;
        access = 'reauthorized';
        expect(await connect(shop, account)).toBe(id);
      } finally {
        release();
      }
      await previous;
      expect(tokenChecks.slice(-2)).toMatchObject([
        { body: { access_token: 'rotated' } },
        { body: { access_token: 'reauthorized' } },
      ]);
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'ready', send: true, manage: true } },
      ]);
      access = 'revoked';
      granted = publish;
      await rotate();
      expect(await list()).toMatchObject([
        {
          id,
          refreshNeeded: false,
          directMessages: { status: 'missing_consent' },
        },
      ]);
      access = 'mismatched';
      tokenInfo = async () =>
        success({ open_id: 'another-account', scope: consent.join(',') });
      await rotate();
      expect(await list()).toMatchObject([
        { id, refreshNeeded: false, directMessages: { status: 'unavailable' } },
      ]);
    }, 15000);

    it('isolates TikTok channels from list, API, SSE and webhooks while keeping Meta DMs enabled when DIRECT_MESSAGES_TIKTOK_ENABLED is off', async () => {
      const tiktokId = await connect();
      const metaId = await shop.channel('page-' + randomUUID(), 'facebook');
      vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
      try {
        const channels = await list();
        expect(
          channels.find((item: any) => item.id === tiktokId)?.directMessages
        ).toBeUndefined();
        expect(
          channels.find((item: any) => item.id === metaId)?.directMessages
        ).toMatchObject({ status: 'ready' });
        expect(
          (
            await shop.http(
              '/direct-messages/conversations?integrationId=' + tiktokId
            )
          ).status
        ).toBe(404);
        expect(
          (
            await shop.http(
              '/direct-messages/events?integrationId=' + tiktokId
            )
          ).status
        ).toBe(404);
        expect(
          (
            await shop.http(
              '/direct-messages/conversations?integrationId=' + metaId
            )
          ).status
        ).toBe(200);
        expect((await deliver(incoming('blocked-1', 'Hidden'))).status).toBe(
          404
        );
      } finally {
        vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
      }
    });
  }
);
