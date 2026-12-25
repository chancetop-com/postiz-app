import { AutomationRepository } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import { AutomationActivity } from '@gitroom/orchestrator/activities/automation.activity';
import { DirectMessageSyncActivity } from '@gitroom/orchestrator/activities/direct-message-sync.activity';
import { DirectMessageSyncService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/sync.service';
import type { RecoveryJob } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/recovery.job';
import { DirectMessagePrivacyController } from '@gitroom/backend/api/routes/direct-message-privacy.controller';
import { AutomationsController } from '@gitroom/backend/api/routes/automations.controller';
import 'reflect-metadata';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { createHmac } from 'node:crypto';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { TemporalService } from 'nestjs-temporal-core';
import { DirectMessageDeletionActivity } from '@gitroom/orchestrator/activities/direct-message-deletion.activity';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import { DirectMessageDeletionRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.repository';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';

const request = globalThis.fetch;

describe.runIf(!!dmDatabase)('Provider privacy callbacks', () => {
  let inbox: InboxHarness;
  const jobs: { deletionId: string }[] = [];
  const syncJobs: RecoveryJob[] = [];
  const workflow = {
    async start(name: string, options: { args: typeof jobs | RecoveryJob[] }) {
      if (name === 'directMessageDeletionWorkflow')
        jobs.push(...(options.args as typeof jobs));
      if (name === 'directMessageSyncWorkflow')
        syncJobs.push(...(options.args as RecoveryJob[]));
    },
  };
  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    inbox = await startInbox({
      controllers: [AutomationsController, DirectMessagePrivacyController],
      providers: [
        EncryptionService,
        AutomationActivity,
        DirectMessageSyncService,
        DirectMessageSyncActivity,
        DirectMessageDeletionActivity,
        DirectMessageDeletionRepository,
        DirectMessageDeletionService,
        {
          provide: TemporalService,
          useValue: { client: { getRawClient: () => ({ workflow }) } },
        },
      ],
    });
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://example.test/api');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
  });
  beforeEach(() => {
    jobs.length = 0;
    syncJobs.length = 0;
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  function meta(
    fields: object,
    path = 'facebook/data-deletion',
    secret = 'local-facebook'
  ) {
    const payload = Buffer.from(
      JSON.stringify({
        algorithm: 'HMAC-SHA256',
        issued_at: Math.floor(Date.now() / 1000),
        user_id: 'owner-07',
        ...fields,
      })
    ).toString('base64url');
    const mac = createHmac('sha256', secret)
      .update(payload)
      .digest('base64url');
    return request(inbox.base + '/public/direct-messages/' + path, {
      method: 'POST',
      body: new URLSearchParams({ signed_request: mac + '.' + payload }),
    });
  }

  it('rejects invalid or cross-login signatures, algorithms and malformed identities before issuing a receipt', async () => {
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    for (const response of [
      await meta({}, undefined, 'wrong-secret'),
      await meta({}, 'instagram-standalone/data-deletion'),
      await meta({ algorithm: 'none' }),
      await meta({ user_id: [] }),
      await meta({ oauth_token: 'synthetic-login-response' }),
    ]) {
      expect(response.status).toBe(403);
      expect(await response.text()).toBe('');
    }
    expect(jobs).toEqual([]);
  });

  const list = (id: string) => 'conversations?integrationId=' + id;
  const message = (account: string, person: string, text = 'private') => ({
    object: 'page',
    entry: [
      {
        id: account,
        messaging: [
          {
            sender: { id: person },
            recipient: { id: account },
            timestamp: Date.now(),
            message: { mid: person + '-' + text, text },
          },
        ],
      },
    ],
  });
  const status = (code: string) =>
    fetch(inbox.base + '/public/direct-messages/status/' + code);

  it('records an unmapped app user durably and exposes only an opaque receipt while intake is off', async () => {
    const shop = await inbox.workspace();
    const id = await shop.channel('7001');
    await inbox.deliver(message('7001', '771'));
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    const fields = { user_id: '771', issued_at: 1740000000 };
    const [first, second] = await Promise.all([meta(fields), meta(fields)]);
    expect(first.status).toBe(200);
    const receipt = await first.json();
    expect(receipt).toEqual({
      confirmation_code: expect.stringMatching(/^[a-f0-9-]{36}$/),
      url:
        'https://example.test/api/public/direct-messages/status/' +
        receipt.confirmation_code,
    });
    expect(await second.json()).toEqual(receipt);
    const response = await status(receipt.confirmation_code);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ status: 'unresolved' });
    expect((await status('771')).status).toBe(404);
    expect(jobs).toEqual([]);
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    expect((await shop.get(list(id))).conversations).toMatchObject([
      { correspondentId: '771' },
    ]);
  });

  const erase = (job: { deletionId: string }) =>
    inbox.app.get(DirectMessageDeletionActivity).deleteDirectMessages(job);
  it('revokes all channels authorized by that Meta login and ignores identical recipient or channel IDs', async () => {
    const a = await inbox.workspace(),
      b = await inbox.workspace();
    const first = await a.channel('7002'),
      second = await b.channel('7002'),
      other = await a.channel('772');
    await inbox.db.integration.updateMany({
      where: { id: { in: [first, second] } },
      data: { rootInternalId: '772' },
    });
    await inbox.deliver(message('7002', '777'));
    await inbox.deliver(message('772', '777'));
    const fields = { user_id: '772', issued_at: Math.floor(Date.now() / 1000) };
    const revoke = () => meta(fields, 'facebook/deauthorize');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    expect((await revoke()).status).toBe(200);
    expect((await revoke()).status).toBe(200);
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    expect(jobs).toHaveLength(2);
    for (const [shop, id] of [
      [a, first],
      [b, second],
    ] as const) {
      expect((await shop.http('/direct-messages/' + list(id))).status).toBe(
        404
      );
    }
    for (const job of jobs)
      expect(await erase(job)).toMatchObject({
        conversations: 1,
        capabilities: 1,
      });
    expect((await a.get(list(other))).conversations).toMatchObject([
      { correspondentId: '777' },
    ]);
  });

  it('deletes only the signed page and PSID in all workspaces, and invalidates cached views', async () => {
    const a = await inbox.workspace(),
      b = await inbox.workspace();
    const first = await a.channel('7003'),
      second = await b.channel('7003'),
      other = await a.channel('7004');
    await inbox.deliver(message('7003', '773'));
    await inbox.deliver(message('7003', '774', 'retain'));
    await inbox.deliver(message('7004', '773', 'other page'));
    const reactions = {
      object: 'page',
      entry: [
        {
          id: '7003',
          messaging: [
            ['773', 'private'],
            ['774', 'retain'],
          ].map(([id, text]) => ({
            sender: { id },
            recipient: { id: '7003' },
            timestamp: Date.now(),
            reaction: { mid: id + '-' + text, action: 'react', emoji: '✅' },
          })),
        },
      ],
    };
    expect((await inbox.deliver(reactions)).status).toBe(200);
    const baseline = await a.get(list(first));
    const person = baseline.conversations.find(
      (row: { correspondentId: string }) => row.correspondentId === '773'
    );
    await inbox.db.directMessageLabel.create({
      data: {
        organizationId: a.organization.id,
        name: 'channel label',
        memberships: {
          create: baseline.conversations.map(({ id }: { id: string }) => ({
            conversationId: id,
          })),
        },
      },
    });
    const fields = {
      user_id: '774',
      page_id: '7003',
      psid: '773',
      issued_at: Math.floor(Date.now() / 1000),
    };
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    const request = await meta(fields);
    expect(request.status).toBe(200);
    const receipt = await request.json();
    expect(await (await meta(fields)).json()).toEqual(receipt);
    expect(jobs).toHaveLength(2);
    expect(JSON.stringify(jobs)).not.toContain('page_id');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    const history = () =>
      a.http(
        '/direct-messages/conversations/' +
          person.id +
          '/messages?integrationId=' +
          first
      );
    expect((await history()).status).toBe(404);
    expect(await (await status(receipt.confirmation_code)).json()).toEqual({
      status: 'pending',
    });
    for (const job of jobs) {
      expect(await erase(job)).toMatchObject({
        conversations: 1,
        capabilities: 0,
        labels: 0,
        syncStates: 0,
        reactions: 1,
      });
      expect(await erase(job)).toMatchObject({
        conversations: 0,
        reactions: 0,
      });
    }
    expect(await (await status(receipt.confirmation_code)).json()).toEqual({
      status: 'completed',
    });
    expect((await history()).status).toBe(404);
    await inbox.deliver(reactions);
    const survivors = (await a.get(list(first))).conversations;
    expect(survivors).toMatchObject([
      { correspondentId: '774', labels: [{ name: 'channel label' }] },
    ]);
    const retained = await a.get(
      'conversations/' + survivors[0].id + '/messages?integrationId=' + first
    );
    expect(retained.messages).toMatchObject([
      { text: 'retain', reactions: [{ emoji: '✅' }] },
    ]);
    expect((await b.get(list(second))).conversations).toMatchObject([
      { correspondentId: '774' },
    ]);
    expect((await a.get(list(other))).conversations).toMatchObject([
      { correspondentId: '773' },
    ]);
    const stale = await a.get(
      'conversations/changes?integrationId=' +
        first +
        '&sinceVersion=' +
        baseline.version +
        '&checkpoint=' +
        baseline.checkpoint
    );
    expect(stale.reset).toBe(true);
  });

  it('erases a pending reaction before its target arrives and preserves other people’s pending evidence', async () => {
    const shop = await inbox.workspace(),
      id = await shop.channel('7028');
    const pending = {
      object: 'page',
      entry: [
        {
          id: '7028',
          messaging: ['701', '702'].map((sender) => ({
            sender: { id: sender },
            recipient: { id: '7028' },
            timestamp: Date.now(),
            reaction: { mid: sender + '-hello', action: 'react', emoji: '💚' },
          })),
        },
      ],
    };
    await inbox.deliver(pending);
    expect((await meta({ page_id: '7028', psid: '701' })).status).toBe(200);
    await erase(jobs[0]);
    await inbox.deliver(pending);
    for (const sender of ['701', '702'])
      await inbox.deliver(message('7028', sender, 'hello'));
    const { conversations } = await shop.get(list(id));
    expect(conversations).toHaveLength(2);
    for (const row of conversations) {
      const { messages } = await shop.get(
        'conversations/' + row.id + '/messages?integrationId=' + id
      );
      expect(messages[0].reactions).toHaveLength(
        row.correspondentId === '701' ? 0 : 1
      );
    }
  });

  it('rejects delayed delivery and historical sync after a worker restart but keeps fresh messages', async () => {
    const shop = await inbox.workspace(),
      id = await shop.channel('7005');
    const old = message('7005', '775');
    const capability = await inbox.db.directMessageCapability.findUniqueOrThrow(
      { where: { integrationId: id } }
    );
    await inbox.deliver(old);
    const callback = await meta({ page_id: '7005', psid: '775' });
    expect(callback.status).toBe(200);
    const restarted = await startInbox({
      providers: [
        DirectMessageDeletionActivity,
        DirectMessageDeletionService,
        DirectMessageDeletionRepository,
      ],
    });
    try {
      await restarted.app
        .get(DirectMessageDeletionActivity)
        .deleteDirectMessages(jobs[0]);
    } finally {
      await restarted.close();
    }
    await inbox.deliver(old);
    const sync = (platformMessageId: string, occurredAt: Date) =>
      inbox.archive.archive(capability, {
        accountId: '7005',
        correspondentId: '775',
        platformMessageId,
        occurredAt,
        direction: 'inbound',
        type: 'text',
        text: 'late sync',
      });
    await sync('unseen', new Date(old.entry[0].messaging[0].timestamp));
    await sync('775-private', new Date(Date.now() + 3000));
    expect((await shop.get(list(id))).conversations).toEqual([]);
    await inbox.deliver(message('7005', '775', 'new inquiry'));
    expect((await shop.get(list(id))).conversations).toMatchObject([
      { preview: 'new inquiry', unreadCount: 1 },
    ]);
  });

  it('clears matching STOP aliases and anonymizes comment history without matching a display name', async () => {
    const shop = await inbox.workspace(),
      integrationId = await shop.channel('7006');
    const organizationId = shop.organization.id;
    const platform = 'facebook',
      accountId = '7006';
    const automation = await inbox.db.automation.create({
      data: { organizationId, name: 'private reply', platform, data: '{}' },
    });
    const log = async (
      senderId: string,
      recipientId: string | null,
      postId: string
    ) => {
      await inbox.db.automationRun.create({
        data: {
          automationId: automation.id,
          organizationId,
          integrationId,
          platform,
          accountId,
          postId,
          releaseId: postId,
          eventId: 'comment-' + senderId,
          senderId,
          senderName: 'Sam',
          recipientId,
          status: 'SENT',
          text: 'Written by ' + senderId,
          messageId: 'message-' + recipientId,
          replyId: 'reply-' + senderId,
        },
      });
    };
    await log('670', '776', 'post1');
    await log('671', '777', 'post2');
    // Equal-looking Page comment IDs do not establish a PSID mapping.
    await log('776', null, 'unrelated');
    const runs = async (post: string) =>
      (await (await shop.http('/automations/post/' + post)).json()).runs;
    const stop = message(accountId, '776', 'stop');
    await inbox.deliver(stop);
    await inbox.deliver(message(accountId, '777', 'stop'));
    expect(await runs('post1')).toMatchObject([{ senderName: 'Sam' }]);
    const fields = {
      page_id: accountId,
      psid: '776',
      issued_at: Math.floor(Date.now() / 1000),
    };
    expect((await meta(fields)).status).toBe(200);
    expect(await erase(jobs[0])).toMatchObject({
      conversations: 1,
      optOuts: 2,
      commentRuns: 1,
    });
    expect(await runs('post1')).toMatchObject([
      {
        senderName: null,
        text: '',
        replyId: null,
        messageId: null,
        status: 'SENT',
      },
    ]);
    expect(await runs('unrelated')).toMatchObject([
      { senderName: 'Sam', text: 'Written by 776' },
    ]);
    expect(await runs('post2')).toMatchObject([
      { senderName: 'Sam', text: 'Written by 671' },
    ]);
    await inbox.deliver(stop);
    expect(
      (await meta({ ...fields, issued_at: fields.issued_at + 1 })).status
    ).toBe(200);
    expect(await erase(jobs[1])).toMatchObject({
      optOuts: 0,
      commentRuns: 0,
      conversations: 0,
    });
    expect((await meta({ ...fields, psid: '777' })).status).toBe(200);
    expect(await erase(jobs[2])).toMatchObject({
      optOuts: 2,
      commentRuns: 1,
      conversations: 1,
    });
  });

  it('verifies TikTok raw delivery, app, purpose and timestamp before honoring person and channel callbacks', async () => {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'privacy-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'privacy-synthetic');
    const shop = await inbox.workspace();
    const accountId = 'tt-shop-07';
    const id = await shop.channel(accountId, 'tiktok-business');
    const binding = await inbox.db.directMessageCapability.update({
      where: { integrationId: id },
      data: {
        tiktokEligible: true,
        tiktokAppId: 'privacy-app',
        grants: ['message.list.read', 'user.account.type'],
      },
    });
    for (const correspondentId of ['tt-a', 'tt-b']) {
      await inbox.archive.archive(binding, {
        accountId,
        correspondentId,
        platformMessageId: 'mid-' + correspondentId,
        direction: 'inbound',
        type: 'text',
        text: 'private',
        occurredAt: new Date(),
      });
    }
    expect((await shop.get(list(id))).conversations).toHaveLength(2);
    const time = Math.floor(Date.now() / 1000);
    const payload = {
      client_key: 'privacy-app',
      user_openid: accountId,
      event: 'data.deletion',
      create_time: time,
      content: JSON.stringify({ correspondent_id: 'tt-b' }),
    };
    function deliver(
      body: object,
      action = 'data-deletion',
      age = 0,
      tamper = false
    ) {
      const bytes = JSON.stringify(body, null, 2);
      const t = time - age;
      const sig = createHmac('sha256', 'privacy-synthetic')
        .update(t + '.' + bytes)
        .digest('hex');
      return fetch(
        inbox.base + '/public/direct-messages/tiktok-business/' + action,
        {
          method: 'POST',
          body: bytes + (tamper ? ' ' : ''),
          headers: {
            'content-type': 'application/json',
            'tiktok-signature': 't=' + t + ',s=' + sig,
          },
        }
      );
    }
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    for (const response of [
      await deliver(payload, undefined, 0, true),
      await deliver(payload, undefined, 3600),
      await deliver({ ...payload, client_key: 'another-app' }),
      await deliver(payload, 'deauthorize'),
      await deliver({ ...payload, event: 'im_receive_msg' }),
    ])
      expect(response.status).toBe(403);
    expect(jobs).toEqual([]);
    for (let i = 0; i < 2; i++)
      expect(await (await deliver(payload)).json()).toEqual({ received: true });
    expect(jobs).toHaveLength(1);
    expect(await erase(jobs[0])).toMatchObject({
      conversations: 1,
      capabilities: 0,
    });
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    expect((await shop.get(list(id))).conversations).toMatchObject([
      { correspondentId: 'tt-a' },
    ]);
    const removed = {
      ...payload,
      event: 'authorization.removed',
      content: '{"reason":1}',
    };
    expect(await (await deliver(removed, 'deauthorize')).json()).toEqual({
      received: true,
    });
    expect(await erase(jobs[1])).toMatchObject({
      conversations: 1,
      capabilities: 1,
    });
    expect((await shop.http('/direct-messages/' + list(id))).status).toBe(404);
  });

  it('honors a later person request for retained opt-outs after a verified channel revocation', async () => {
    const shop = await inbox.workspace(),
      id = await shop.channel('7007');
    await inbox.db.integration.update({
      where: { id },
      data: { rootInternalId: '9907' },
    });
    const stop = message('7007', '778', 'stop');
    await inbox.deliver(stop);
    expect(
      (await meta({ user_id: '9907' }, 'facebook/deauthorize')).status
    ).toBe(200);
    expect(await erase(jobs[0])).toMatchObject({
      conversations: 1,
      optOuts: 0,
    });
    const receipt = await (await meta({ page_id: '7007', psid: '778' })).json();
    expect(await (await status(receipt.confirmation_code)).json()).toEqual({
      status: 'pending',
    });
    expect(await erase(jobs[1])).toMatchObject({
      conversations: 0,
      optOuts: 1,
    });
    expect(await (await status(receipt.confirmation_code)).json()).toEqual({
      status: 'completed',
    });
    stop.entry[0].messaging[0].timestamp = Date.now() + 1000;
    await inbox.deliver(stop);
    expect(
      await inbox.db.automationOptOut.count({
        where: { platform: 'facebook', accountId: '7007', senderId: '778' },
      })
    ).toBe(0);
  });

  it('discards a delayed opted-in profile after erasure and never retries it for a deleted message', async () => {
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', 'true');
    const shop = await inbox.workspace();
    const id = await shop.channel('7008');
    const original = message('7008', '779');
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const graph = vi
      .fn(async (_url: string) => Response.error())
      .mockReturnValueOnce(pending);
    vi.stubGlobal('fetch', graph);
    const first = inbox.deliver(original);
    try {
      await vi.waitFor(() => expect(graph).toHaveBeenCalledTimes(1), {
        timeout: 3000,
      });
      expect(new URL(graph.mock.calls[0][0]).pathname).toMatch(/\/779$/);
      expect((await meta({ page_id: '7008', psid: '779' })).status).toBe(200);
      expect(await erase(jobs[0])).toMatchObject({ conversations: 1 });
      expect((await inbox.deliver(original)).status).toBe(200);
      expect((await shop.get(list(id))).conversations).toEqual([]);
      expect(graph).toHaveBeenCalledTimes(1);

      // A new inbound qualifies for its own request. It cannot inherit
      // the earlier conversation's in-flight name or picture.
      await inbox.deliver(message('7008', '779', 'new question'));
      expect(graph).toHaveBeenCalledTimes(2);
      finish(
        Response.json({
          id: '779',
          name: 'Old identity',
          profile_pic: 'https://scontent.fbcdn.net/old',
        })
      );
      expect((await first).status).toBe(200);
      const result = (await shop.get(list(id))).conversations;
      expect(result).toMatchObject([
        { preview: 'new question', unreadCount: 1 },
      ]);
      expect(JSON.stringify(result)).not.toMatch(/Old identity|fbcdn/);
    } finally {
      finish(Response.error());
      await first;
      vi.unstubAllGlobals();
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
      vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', '0');
    }
  });

  it('requires a stored inbound opt-in before looking up a correspondent after erasure', async () => {
    const shop = await inbox.workspace();
    const id = await shop.channel('7009');
    await inbox.deliver(message('7009', '780'));
    await meta({ page_id: '7009', psid: '780' });
    await erase(jobs[0]);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', 'true');
    const graph = vi.fn(async () => Response.error());
    vi.stubGlobal('fetch', graph);
    try {
      // A native echo after erasure has no opt-in. A contradictory duplicate
      // with a newly available name does not change the stored direction.
      const duplicate = message('7009', '780', 'native');
      const original = duplicate.entry[0].messaging[0];
      await inbox.deliver({
        object: 'page',
        entry: [
          {
            id: '7009',
            messaging: [
              {
                ...original,
                sender: { id: '7009' },
                recipient: { id: '780' },
                message: { ...original.message, is_echo: true },
              },
            ],
          },
        ],
      });
      Object.assign(original.sender, { name: 'Available' });
      await inbox.deliver(duplicate);
      expect((await shop.get(list(id))).conversations).toMatchObject([
        { firstInboundAt: null },
      ]);
      expect(graph).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
      vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', '0');
    }
  });

  it('keeps erased history out of Graph backfill while importing another person', async () => {
    const account = '7010';
    const shop = await inbox.workspace();
    const integrationId = await shop.channel(account);
    await inbox.deliver(message(account, '781'));
    expect((await meta({ page_id: account, psid: '781' })).status).toBe(200);
    expect(await erase(jobs[0])).toMatchObject({ conversations: 1 });
    const timestamp = '2026-01-01T00:00:00Z';
    const requests: string[] = [];
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/conversations')) {
        const ids =
          url.searchParams.get('folder') === 'inbox' ? ['781', '782'] : [];
        return Response.json({
          data: ids.map((id) => ({ id, updated_time: timestamp })),
        });
      }
      const id = url.searchParams.get('ids');
      if (id) {
        requests.push(id);
        return Response.json({
          [id]: {
            id,
            created_time: timestamp,
            message: 'History ' + id,
            from: { id: id.slice(1), name: 'Recovered' },
            to: { data: [{ id: account }] },
          },
        });
      }
      return Response.json({
        messages: { data: [{ id: 'm' + url.pathname.split('/').pop() }] },
      });
    });
    try {
      const response = await shop.http(
        '/direct-messages/recovery?integrationId=' +
          integrationId +
          '&mode=entry',
        { method: 'POST' }
      );
      expect(await response.json()).toEqual({ queued: true });
      await inbox.app
        .get(DirectMessageSyncActivity)
        .syncDirectMessages(syncJobs.at(-1)!);
      expect(requests.sort()).toEqual(['m781', 'm782']);
      expect((await shop.get(list(integrationId))).conversations).toMatchObject(
        [{ correspondentId: '782', preview: 'History m782' }]
      );
    } finally {
      vi.unstubAllGlobals();
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    }
  });

  it('DM review - STOP cleanup on Instagram standalone person deletion', async () => {
    const shop = await inbox.workspace(),
      accountId = '8111',
      senderId = '888',
      platform = 'instagram-standalone';
    const integrationId = await shop.channel(accountId, platform);
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: { grants: ['instagram_business_manage_messages'] },
    });
    const data = {
      ...message(accountId, senderId, 'stop'),
      object: 'instagram',
    };
    expect(
      (await inbox.deliver(data, platform, 'local-instagram')).status
    ).toBe(200);
    const rows = async () =>
      (
        await inbox.db.automationOptOut.findMany({
          where: { accountId, senderId },
        })
      ).map((r) => r.platform);
    expect(await rows()).toEqual([platform]);
    // A STOP independently authenticated by the other app is its own
    // scope, even with identical account, message and recipient IDs.
    await inbox.deliver(data, 'instagram', 'local-facebook');
    expect((await rows()).sort()).toEqual(['instagram', platform]);
    const response = await meta(
      { instagram_account_id: accountId, igsid: senderId },
      platform + '/data-deletion',
      'local-instagram'
    );
    const receipt = await response.json();
    expect(jobs).toHaveLength(1);
    expect(await erase(jobs[0])).toMatchObject({ optOuts: 1 });
    expect(await (await status(receipt.confirmation_code)).json()).toEqual({
      status: 'completed',
    });
    await inbox.deliver(data, platform, 'local-instagram');
    expect(await rows()).toEqual(['instagram']);
  });

  it('does not restore a Facebook alias or conversation when erasure completes during the private send', async () => {
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'local-verify');
    const shop = await inbox.workspace();
    const accountId = '89020',
      platform = 'facebook';
    const integrationId = await shop.channel(accountId);
    const organizationId = shop.organization.id;
    await inbox.db.integration.update({
      where: { id: integrationId },
      data: {
        scopes: JSON.stringify([
          'pages_manage_engagement',
          'pages_manage_metadata',
          'pages_messaging',
        ]),
      },
    });
    const rule = await inbox.db.automation.create({
      data: {
        organizationId,
        name: 'auto',
        platform,
        channels: [integrationId],
        data: JSON.stringify({
          trigger: { match: 'any' },
          reply: [],
          dm: ['Answer'],
        }),
      },
    });
    const post = await inbox.db.post.create({
      data: {
        organizationId,
        integrationId,
        content: 'Post',
        group: 'late',
        publishDate: new Date(),
      },
    });
    const { id: runId } = await inbox.db.automationRun.create({
      data: {
        automationId: rule.id,
        organizationId,
        integrationId,
        accountId,
        platform,
        postId: post.id,
        releaseId: 'late',
        eventId: '6001',
        senderId: '680',
        senderName: 'Customer',
        text: 'Comment',
      },
    });
    const graph = vi.fn(async (path: string) => {
      if (new URL(path).pathname.endsWith('/me/messages')) {
        await meta({ page_id: accountId, psid: '786' });
        await erase(jobs[0]);
        return Response.json({
          message_id: 'late-receipt',
          recipient_id: '786',
        });
      }
      return Response.json({
        from: { id: '680' },
        created_time: new Date().toISOString(),
      });
    });
    vi.stubGlobal('fetch', graph);
    try {
      const worker = inbox.app.get(AutomationActivity);
      await worker.runAutomation({ runId });
      await worker.runAutomation({ runId });
      expect(graph).toHaveBeenCalledTimes(2);
      expect(jobs).toHaveLength(1);
      expect((await shop.get(list(integrationId))).conversations).toEqual([]);
      const { runs } = await (
        await shop.http('/automations/post/' + post.id)
      ).json();
      expect(runs).toMatchObject([
        { senderName: null, text: '', messageId: null },
      ]);
    } finally {
      vi.unstubAllGlobals();
      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', undefined);
    }
  });

  it('erases Facebook comment references after unlink with only an expired private receipt as evidence', async () => {
    const shop = await inbox.workspace();
    const accountId = '89019',
      platform = 'facebook';
    const integrationId = await shop.channel(accountId);
    const organizationId = shop.organization.id;
    await inbox.db.integration.update({
      where: { id: integrationId },
      data: { rootInternalId: '9919' },
    });
    const rule = await inbox.db.automation.create({
      data: { organizationId, name: 'auto', platform, data: '{}' },
    });
    const log = (
      eventId: string,
      recipientId: string | null,
      expired = false
    ) =>
      inbox.db.automationRun.create({
        data: {
          automationId: rule.id,
          organizationId,
          integrationId,
          accountId,
          platform,
          postId: eventId,
          releaseId: eventId,
          eventId,
          senderId: '680',
          recipientId,
          senderName: 'Customer',
          text: 'Comment',
          status: 'SENT',
          ...(recipientId && { messageId: 'm.' + eventId }),
          ...(expired && { createdAt: new Date(Date.now() - 91 * 86400000) }),
        },
      });
    await log('old', '786', true);
    await inbox.app.get(AutomationRepository).deleteOldRuns();
    await log('pending', null);
    await log('other', '787');
    await meta({ user_id: '9919' }, 'facebook/deauthorize');
    await erase(jobs[0]);
    const fields = { page_id: accountId, psid: '786' };
    const receipt = await (await meta(fields)).json();
    expect(await (await status(receipt.confirmation_code)).json()).toEqual({
      status: 'pending',
    });
    expect(await erase(jobs[1])).toMatchObject({
      commentRuns: 1,
      conversations: 0,
    });
    const runs = async (id: string) =>
      (await (await shop.http('/automations/post/' + id)).json()).runs;
    expect(await runs('pending')).toMatchObject([
      { senderName: null, text: '' },
    ]);
    expect(await runs('other')).toMatchObject([
      { senderName: 'Customer', text: 'Comment' },
    ]);
    const again = await (
      await meta({ ...fields, issued_at: Math.floor(Date.now() / 1000) + 1 })
    ).json();
    expect(await (await status(again.confirmation_code)).json()).toEqual({
      status: 'unresolved',
    });
  });

  it.each([
    ['current', '89018'],
    ['pre-upgrade before receipt', '89021'],
    ['pre-upgrade after receipt', '89022'],
    ['pre-upgrade and current sharing a comment ID', '89023'],
  ])(
    'erases only verified Facebook opt-outs after receipt expiry (%s)',
    async (order, accountId) => {
      const shop = await inbox.workspace(),
        platform = 'facebook';
      const integrationId = await shop.channel(accountId),
        organizationId = shop.organization.id;
      const automation = await inbox.db.automation.create({
        data: { organizationId, name: 'auto', platform, data: '{}' },
      });
      const receipt = (recipientId: string) =>
        inbox.db.automationRun.create({
          data: {
            automationId: automation.id,
            organizationId,
            integrationId,
            platform,
            accountId,
            postId: 'p',
            releaseId: 'p-' + recipientId,
            eventId: 'c-' + recipientId,
            senderId: '680',
            recipientId,
            status: 'SENT',
            text: '',
            messageId: 'out-' + recipientId,
          },
        });
      const prior = await receipt('786');
      const otherPage = accountId + '9';
      await shop.channel(otherPage);
      await inbox.db.automationOptOut.createMany({
        data: [
          { platform, accountId, senderId: '681' },
          { platform, accountId: otherPage, senderId: '680' },
          { platform, accountId: otherPage, senderId: '786' },
        ],
      });
      const before = order === 'pre-upgrade before receipt';
      const shared = order === 'pre-upgrade and current sharing a comment ID';
      if (order === 'current')
        await inbox.deliver(message(accountId, '786', 'stop'));
      else
        await inbox.db.automationOptOut.createMany({
          data: (before ? ['786'] : ['786', '680']).map((senderId) => ({
            platform,
            accountId,
            senderId,
            createdAt: new Date(Date.now() - (before ? 92 : 90) * 86400000),
          })),
        });
      if (shared) await receipt('787');
      // Only expose an expired run to concurrent cleanup workers once the
      // complete pre-upgrade snapshot is present.
      await inbox.db.automationRun.update({
        where: { id: prior.id },
        data: { createdAt: new Date(Date.now() - 91 * 86400000) },
      });
      await Promise.all([
        inbox.app.get(AutomationActivity).cleanupAutomationRuns(),
        shared && inbox.deliver(message(accountId, '787', 'stop')),
      ]);
      const remove = async (
        page_id: string,
        psid: string,
        issued_at = 1750000000
      ) => {
        const next = jobs.length;
        expect((await meta({ page_id, psid, issued_at })).status).toBe(200);
        return erase(jobs[next]);
      };
      expect(await remove(accountId, '786')).toMatchObject({
        optOuts: before || shared ? 1 : 2,
        commentRuns: 0,
      });
      if (shared)
        expect(await remove(accountId, '787')).toMatchObject({ optOuts: 2 });
      expect(await remove(accountId, '681')).toMatchObject({ optOuts: 1 });
      expect(await remove(otherPage, '786')).toMatchObject({ optOuts: 1 });
      expect(await remove(otherPage, '680')).toMatchObject({ optOuts: 1 });
      const fresh = message(accountId, '786', 'STOP');
      fresh.entry[0].messaging[0].timestamp = Date.now() + 1000;
      await inbox.deliver(fresh);
      expect(await remove(accountId, '786', 1750000001)).toMatchObject({
        optOuts: 1,
      });
    }
  );
});
