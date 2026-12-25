import 'reflect-metadata';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';
import { AutomationActivity } from '@gitroom/orchestrator/activities/automation.activity';
import { IntegrationsActivity } from '@gitroom/orchestrator/activities/integrations.activity';
import { TemporalService } from 'nestjs-temporal-core';
import { ThrottlerModule } from '@nestjs/throttler';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from 'vitest';
import {
  dmDatabase,
  InboxHarness,
  inboxWindow,
  startInbox,
} from './direct-message-harness';

const linked = 'instagram';
const standalone = 'instagram-standalone';
function delivery(id: string, text: string) {
  const sender = { id: '888', username: 'ada.shop' };
  const recipient = { id };
  const timestamp = 1700000000000;
  return {
    object: 'instagram',
    entry: [
      {
        id,
        messaging: [
          { sender, recipient, timestamp, message: { mid: 'm1', text } },
          {
            sender: recipient,
            recipient: sender,
            timestamp: timestamp + 1,
            message: { mid: 'm2', text: 'reply', is_echo: true },
          },
          {
            sender,
            recipient: { id: '4111' },
            timestamp,
            message: { mid: 'm3', text: 'wrong' },
          },
        ],
      },
    ],
  };
}

describe.runIf(!!dmDatabase)('Signed Instagram inbox', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 5).toString('base64'));
    inbox = await startInbox({
      imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60000 }])],
      controllers: [IntegrationsController, NoAuthIntegrationsController],
      providers: [
        OrganizationService,
        OrganizationRepository,
        PermissionsService,
        ConnectLinkRepository,
        EncryptionService,
        RefreshIntegrationService,
        IntegrationsActivity,
        AutomationActivity,
        PostActivity,
        {
          provide: TemporalService,
          useValue: { client: { getRawClient: () => undefined } },
        },
      ],
    });
    vi.stubEnv('FRONTEND_URL', inbox.base);
    vi.stubEnv('FACEBOOK_APP_ID', '4010');
    vi.stubEnv('INSTAGRAM_APP_ID', '4011');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });
  it('routes shared callbacks by signer and receiving account and deduplicates overlapping IDs in receive-only mode', async () => {
    const a = await inbox.workspace();
    const b = await inbox.workspace();
    const first = await a.channel('4101', linked);
    const second = await b.channel('4101', standalone);
    const other = await b.channel('4111', standalone);
    const one = delivery('4101', 'linked');
    const two = delivery('4101', 'standalone');
    expect((await inbox.deliver(one, standalone, 'wrong')).status).toBe(403);
    expect((await inbox.deliver(one, standalone)).status).toBe(200);
    expect((await inbox.deliver(one, linked)).status).toBe(200);
    expect(
      (await b.get('conversations?integrationId=' + second)).conversations
    ).toEqual([]);
    expect((await inbox.deliver(two, linked, 'local-instagram')).status).toBe(
      200
    );
    expect(
      (await b.get('conversations?integrationId=' + other)).conversations
    ).toEqual([]);
    for (const [shop, id, platform, text] of [
      [a, first, linked, 'linked'],
      [b, second, standalone, 'standalone'],
    ] as const) {
      const { conversations } = await shop.get(
        'conversations?integrationId=' + id
      );
      expect(conversations).toMatchObject([
        {
          platform,
          correspondentId: '888',
          username: 'ada.shop',
          unreadCount: 1,
        },
      ]);
      const history = await shop.get(
        'conversations/' + conversations[0].id + '/messages?integrationId=' + id
      );
      expect(history.messages).toMatchObject([
        { direction: 'inbound', text },
        { direction: 'outbound', text: 'reply' },
      ]);
    }
  });

  it('does not let the callback URL choose between identical signing secrets', async () => {
    const shop = await inbox.workspace();
    const id = await shop.channel('4132', standalone);
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-facebook');
    try {
      expect(
        (await inbox.deliver(delivery('4132', 'Ambiguous'), standalone)).status
      ).toBe(500);
      expect(
        (await shop.get('conversations?integrationId=' + id)).conversations
      ).toEqual([]);
    } finally {
      vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    }
  });

  it('acknowledges valid Instagram siblings even when the batch contains malformed comment entries', async () => {
    const shop = await inbox.workspace();
    const id = await shop.channel('4131', linked);
    const payload = delivery('4131', 'Request');
    const batch = {
      ...payload,
      entry: [{ id: '4131', changes: 'bad' }, ...payload.entry],
    };
    expect((await inbox.deliver(batch, linked)).status).toBe(200);
    expect(
      (await shop.get('conversations?integrationId=' + id)).conversations
    ).toMatchObject([{ unreadCount: 1 }]);
  });

  describe('Workspace OAuth', () => {
    const publish = [
      'instagram_basic',
      'pages_show_list',
      'pages_read_engagement',
      'business_management',
      'instagram_content_publish',
      'instagram_manage_comments',
      'instagram_manage_insights',
    ];
    const extra = ['pages_manage_metadata', 'instagram_manage_messages'];
    const igPublish = [
      'instagram_business_basic',
      'instagram_business_content_publish',
      'instagram_business_manage_comments',
      'instagram_business_manage_insights',
    ];
    const igMessage = 'instagram_business_manage_messages';
    const fields = [
      'messages',
      'messaging_postbacks',
      'messaging_seen',
      'messaging_referral',
      'message_reactions',
    ];
    const unexpected: string[] = [];
    let grants: string[];
    let igGrants: string[] | string;
    let igFields: string[];
    let igToken: string;
    let accessFailure: number | undefined;
    let appFields: string[];
    let grantedAccount: string;
    let linkedAccount: string;
    let provider: string;
    let delayAccess: (() => Promise<Response>) | undefined;
    let accountFields: string[];
    let shop: Awaited<ReturnType<InboxHarness['workspace']>>;
    const account = { id: '4202', name: 'Boutique', username: 'shop' };
    const page = {
      id: '4200',
      name: 'Shop',
      instagram_business_account: { id: account.id },
      access_token: 'local-page',
    };

    async function request(
      path: string,
      body?: unknown,
      extraHeaders: Record<string, string> = {}
    ) {
      const result = await shop.http(
        '/integrations/' + path,
        body
          ? {
              method: 'POST',
              body: JSON.stringify(body),
              headers: { 'content-type': 'application/json', ...extraHeaders },
            }
          : undefined
      );
      expect(result.status, path).toBe(body ? 201 : 200);
      return result.json();
    }
    const list = async () => (await request('list')).integrations;
    async function connect(login: string, refresh?: string) {
      provider = login;
      const start = await shop.http(
        '/integrations/social/' + login + (refresh ? '?refresh=' + refresh : '')
      );
      expect(start.status).toBe(200);
      const browserToken = start.headers.get('connect-browser-token') || '';
      const { url } = await start.json();
      const oauth = new URL(url);
      const callback = await request(
        'social-connect/' + login,
        {
          code: 'login',
          state: oauth.searchParams.get('state'),
          refresh,
          timezone: '0',
        },
        browserToken ? { 'connect-browser-token': browserToken } : {}
      );
      if (login === linked && !refresh) {
        expect(callback.pages).toMatchObject([
          { id: account.id, pageId: page.id },
        ]);
        await request('provider/' + callback.id + '/connect', {
          id: account.id,
          pageId: page.id,
        });
      } else expect(callback.pages).toEqual([]);
      return {
        id: callback.id,
        scopes: oauth.searchParams.get('scope')!.split(',').sort(),
      };
    }

    // Keep Prisma in Node and mount the real inbox against this workspace's
    // HTTP server only after OAuth and signed webhook delivery.
    async function openDrawer(integrationId: string, text: string) {
      const window = await inboxWindow(inbox.base);
      vi.stubGlobal('fetch', shop.http);
      const { render, fireEvent, within, cleanup } = await import(
        '@testing-library/react/pure'
      );
      try {
        const { createElement } = await import('react');
        const { Conversations } = await import(
          '@gitroom/frontend/components/direct-messages/conversations'
        );
        const page = render(createElement(Conversations, { integrationId }));
        fireEvent.click(await page.findByRole('button', { name: /ada\.shop/ }));
        const dialog = within(await page.findByRole('dialog'));
        expect(await dialog.findByText(text)).toBeTruthy();
        expect(dialog.getByText('reply')).toBeTruthy();
        expect(
          dialog.getByRole('link', { name: '@ada.shop' }).getAttribute('href')
        ).toBe('https://www.instagram.com/ada.shop/');
      } finally {
        cleanup();
        // Let React finish scheduled unmount work before removing the DOM.
        await new Promise<void>((done) => setImmediate(done));
        window.close();
      }
    }

    function conversationAccess() {
      if (delayAccess) {
        const delayed = delayAccess;
        delayAccess = undefined;
        return delayed();
      }
      return accessFailure
        ? Response.json(
            { error: { code: accessFailure === 403 ? 200 : 2 } },
            { status: accessFailure }
          )
        : Response.json({ data: [] });
    }
    beforeEach(async () => {
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '');
      shop = await inbox.workspace();
      unexpected.length = 0;
      grants = [...publish, ...extra];
      igGrants = [...igPublish, igMessage];
      igFields = ['comments', 'live_comments'];
      igToken = 'local-ig';
      accessFailure = undefined;
      appFields = fields;
      grantedAccount = linkedAccount = account.id;
      accountFields = ['ratings', 'feed', 'message_deliveries'];
      vi.stubGlobal('fetch', async (input: string, options?: RequestInit) => {
        const url = new URL(input);
        const path = url.pathname.replace(/^\/v[\d.]+/, '');
        const token = url.searchParams.get('access_token');
        if (path === '/4202/media_publish') {
          if (
            options?.method !== 'POST' ||
            token !== (provider === linked ? 'local-page' : igToken)
          )
            unexpected.push('wrong publishing credential');
          return Response.json({ id: '4301' });
        }
        if (path === '/4301')
          return Response.json({
            permalink: 'https://www.instagram.com/p/posted/',
          });
        if (provider === linked && url.hostname !== 'graph.facebook.com')
          unexpected.push('wrong host');
        if (
          url.hostname === 'api.instagram.com' &&
          path === '/oauth/access_token'
        ) {
          return Response.json({
            access_token: 'short',
            permissions: igGrants,
          });
        }
        if (url.hostname === 'graph.instagram.com') {
          if (path === '/refresh_access_token') {
            if (token !== igToken) unexpected.push('refresh token');
            igToken += '-rotated';
            return Response.json({ access_token: igToken });
          }
          if (path === '/access_token')
            return Response.json({ access_token: igToken });
          if (token !== igToken) unexpected.push('wrong Instagram token');
          if (path === '/me')
            return Response.json({
              user_id: account.id,
              username: account.username,
              name: account.name,
            });
          if (path === '/me/conversations') return conversationAccess();
          if (path === '/me/subscribed_apps') {
            if (options?.method === 'POST') {
              const requested = url.searchParams
                .get('subscribed_fields')!
                .split(',');
              if (requested.includes('message_echoes'))
                return Response.json(
                  { error: { code: 100 } },
                  { status: 400 }
                );
              igFields = requested;
              return Response.json({ success: true });
            }
            return Response.json({
              data: [
                {
                  id: '17869712679695644',
                  subscribed_fields: igFields,
                },
              ],
            });
          }
        }
        if (url.hostname !== 'graph.facebook.com' || provider !== linked)
          unexpected.push('wrong host');
        switch (path) {
          case '/oauth/access_token':
            return Response.json({ access_token: 'local-user' });
          case '/me/permissions':
            return Response.json({
              data: grants.map((permission) => ({
                permission,
                status: 'granted',
              })),
            });
          case '/me':
            if (token === 'local-user')
              return Response.json({ id: '4201', name: 'Owner' });
            if (token !== 'local-page') unexpected.push('binding token');
            return Response.json({
              id: page.id,
              instagram_business_account: { id: linkedAccount },
            });
          case '/me/businesses':
            return Response.json({ data: [] });
          case '/me/accounts':
            return Response.json({ data: [page] });
          case '/4200':
            return Response.json(page);
          case '/4202':
            return Response.json(account);
          case '/debug_token':
            if (url.searchParams.get('input_token') !== 'local-page')
              unexpected.push('probe token');
            return Response.json({
              data: {
                app_id: '4010',
                profile_id: page.id,
                is_valid: true,
                scopes: grants,
                granular_scopes: [
                  {
                    scope: 'instagram_manage_messages',
                    target_ids: [grantedAccount],
                  },
                  { scope: 'pages_manage_metadata', target_ids: [page.id] },
                ],
              },
            });
          case '/4010/subscriptions':
            if (token !== '4010|local-facebook' || options?.method === 'POST')
              unexpected.push('app subscription');
            return Response.json({
              data: [{ object: 'instagram', active: true, fields: appFields }],
            });
          case '/4200/conversations':
            if (
              token !== 'local-page' ||
              url.searchParams.get('platform') !== 'instagram' ||
              url.searchParams.get('limit') !== '1'
            )
              unexpected.push('Connected Tools check');
            return conversationAccess();
          case '/me/subscribed_apps':
            if (token !== 'local-page') unexpected.push('subscription token');
            if (options?.method === 'POST') {
              const requested = url.searchParams
                .get('subscribed_fields')!
                .split(',');
              if (
                requested.some((field) =>
                  [
                    'messaging_referral',
                    'messaging_seen',
                    'comments',
                    'mentions',
                  ].includes(field)
                )
              )
                return Response.json(
                  { error: { code: 100 } },
                  { status: 400 }
                );
              accountFields = requested;
              return Response.json({ success: true });
            }
            return Response.json({
              data: [{ id: '4010', subscribed_fields: accountFields }],
            });
          default:
            unexpected.push(path);
            throw Error('Unexpected Graph request');
        }
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      expect(unexpected).toEqual([]);
    });

    it.each([linked, standalone])(
      'keeps publishing on %s and discards stale probe success after messaging consent is declined',
      async (login) => {
        const { id } = await connect(login);
        accountFields = ['ratings', 'feed'];
        igFields = ['comments'];
        let pause!: () => void;
        const paused = new Promise<void>((resolve) => {
          pause = resolve;
        });
        let resume!: () => void;
        const blocked = new Promise<void>((resolve) => {
          resume = resolve;
        });
        delayAccess = async () => {
          pause();
          await blocked;
          return Response.json({ data: [] });
        };
        const previous = connect(login, account.id);
        await paused;
        grants = publish;
        igGrants = igPublish;
        try {
          expect((await connect(login, account.id)).id).toBe(id);
        } finally {
          resume();
          await previous;
        }
        expect(await list()).toMatchObject([
          {
            id,
            refreshNeeded: false,
            inBetweenSteps: false,
            directMessages: { status: 'missing_consent', reconnect: true },
          },
        ]);
        expect(accountFields).toEqual(['ratings', 'feed']);
        expect(igFields).toEqual(['comments']);
        const worker = inbox.app.get(PostActivity);
        const channel = await worker.getIntegrationById(
          shop.organization.id,
          id
        );
        expect(
          await worker.finalizePost(channel, {
            postType: 'single',
            containers: ['4300'],
            type:
              login === linked ? 'graph.facebook.com' : 'graph.instagram.com',
          })
        ).toMatchObject({ status: 'completed', postId: '4301' });
      },
      15000
    );

    it.each([linked, standalone])(
      'requests only publishing scopes for %s in receive-only mode and recognizes existing consent',
      async (login) => {
        vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
        grants = publish;
        igGrants = igPublish;
        const { id, scopes } = await connect(login);
        const base = login === linked ? publish : igPublish;
        expect(scopes).toEqual([...base].sort());
        expect(await list()).toMatchObject([
          {
            id,
            disabled: false,
            inBetweenSteps: false,
            refreshNeeded: false,
            directMessages: { status: 'missing_consent', reconnect: false },
          },
        ]);
        grants = [...publish, ...extra];
        igGrants = [...igPublish, igMessage].join(' ');
        accountFields = ['feed', 'messages', 'messaging_postbacks'];
        igFields = ['comments', 'messages', 'messaging_postbacks'];
        expect((await connect(login, account.id)).scopes).toEqual(scopes);
        expect(await list()).toMatchObject([
          { id, identifier: login, directMessages: { status: 'ready' } },
        ]);
        expect(accountFields).toEqual([
          'feed',
          'messages',
          'messaging_postbacks',
        ]);
        expect(igFields).toEqual([
          'comments',
          'messages',
          'messaging_postbacks',
        ]);
      }
    );

    it('rechecks the Instagram grant on rotation and distinguishes revocation from an outage without disconnecting publishing', async () => {
      const { id } = await connect(standalone);
      const worker = inbox.app.get(IntegrationsActivity);
      const rotate = async () => {
        const channel = await worker.getIntegrationsById(
          id,
          shop.organization.id
        );
        await worker.refreshToken(channel);
      };
      accessFailure = 503;
      await rotate();
      expect(await list()).toMatchObject([
        { id, refreshNeeded: false, directMessages: { status: 'unavailable' } },
      ]);
      accessFailure = 403;
      await rotate();
      expect(await list()).toMatchObject([
        {
          id,
          refreshNeeded: false,
          directMessages: { status: 'missing_consent', reconnect: true },
        },
      ]);
      expect(
        (await shop.http('/direct-messages/conversations?integrationId=' + id))
          .status
      ).toBe(404);
      igGrants = igPublish;
      accessFailure = undefined;
      await connect(standalone, account.id);
      await rotate();
      expect(await list()).toMatchObject([
        {
          id,
          refreshNeeded: false,
          directMessages: { status: 'missing_consent' },
        },
      ]);
    });

    it('renews Instagram comments without replacing existing inbox or third-party subscriptions', async () => {
      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'comments-only');
      const { id } = await connect(standalone);
      // The worker scans every workspace. Give this fixture a page after
      // generated UUIDs so other suites' Facebook rules use their own fake.
      const cursor = 'instagram-renewal-' + shop.organization.id;
      await inbox.db.automation.create({
        data: {
          id: cursor + '-rule',
          organizationId: shop.organization.id,
          platform: standalone,
          channels: [id],
          name: 'Comments',
          data: '{}',
        },
      });
      igFields = ['live_comments', 'story_insights', ...fields];
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
      try {
        await inbox.app
          .get(AutomationActivity)
          .resubscribeAutomationChannels({ cursor });
        expect(igFields.sort()).toEqual(
          ['comments', 'live_comments', 'story_insights', ...fields].sort()
        );
      } finally {
        vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
      }
    });

    it('uses Instagram Login and the account token alone and preserves messages and comment fields after a reconnect', async () => {
      const { id, scopes } = await connect(standalone);
      expect(scopes).toEqual([...igPublish, igMessage].sort());
      expect(await list()).toMatchObject([
        { id, identifier: standalone, directMessages: { status: 'ready' } },
      ]);
      expect(igFields.sort()).toEqual(
        ['comments', 'live_comments', ...fields].sort()
      );
      expect(
        (
          await inbox.deliver(
            delivery(account.id, 'Question'),
            linked,
            'local-instagram'
          )
        ).status
      ).toBe(200);
      const { conversations } = await shop.get(
        'conversations?integrationId=' + id
      );
      expect(conversations).toMatchObject([
        { platform: standalone, username: 'ada.shop' },
      ]);
      igToken = 'local-ig-new';
      expect((await connect(standalone, account.id)).id).toBe(id);
      const history = await shop.get(
        'conversations/' + conversations[0].id + '/messages?integrationId=' + id
      );
      expect(history.messages).toMatchObject([
        { text: 'Question' },
        { text: 'reply' },
      ]);
      await openDrawer(id, 'Question');
    }, 15000);

    it('requires the correct Page link, asset-specific consent, Connected Tools and active app fields before installing messaging', async () => {
      linkedAccount = '4242';
      const { id } = await connect(linked);
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'unavailable' } },
      ]);
      linkedAccount = account.id;
      grantedAccount = '4242';
      await connect(linked, account.id);
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'missing_consent' } },
      ]);
      grantedAccount = account.id;
      accessFailure = 403;
      await connect(linked, account.id);
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'missing_consent' } },
      ]);
      accessFailure = undefined;
      appFields = ['messages'];
      await connect(linked, account.id);
      expect(await list()).toMatchObject([
        { id, directMessages: { status: 'unavailable' } },
      ]);
      expect(accountFields).toEqual(['ratings', 'feed', 'message_deliveries']);
    });

    it('checks Instagram access on the selected Page and keeps other subscriptions and history through reauthorization', async () => {
      const { id, scopes } = await connect(linked);
      expect(scopes).toEqual([...publish, ...extra].sort());
      expect(await list()).toMatchObject([
        { id, identifier: linked, directMessages: { status: 'ready' } },
      ]);
      expect(accountFields.sort()).toEqual(
        [
          'feed',
          'ratings',
          'message_deliveries',
          'messages',
          'messaging_postbacks',
          'message_reads',
          'messaging_referrals',
          'message_reactions',
        ].sort()
      );
      expect(
        (await inbox.deliver(delivery(account.id, 'Order'), standalone)).status
      ).toBe(200);
      const { conversations } = await shop.get(
        'conversations?integrationId=' + id
      );
      expect(conversations).toMatchObject([
        { platform: linked, username: 'ada.shop' },
      ]);
      expect((await connect(linked, account.id)).id).toBe(id);
      const history = await shop.get(
        'conversations/' + conversations[0].id + '/messages?integrationId=' + id
      );
      expect(history.messages).toMatchObject([
        { text: 'Order' },
        { text: 'reply' },
      ]);
      await openDrawer(id, 'Order');
    }, 15000);
  });
});
