import 'reflect-metadata';
import { openComments } from './social-comment-ui';
import { createHmac, randomUUID } from 'node:crypto';
import { AutomationsController } from '@gitroom/backend/api/routes/automations.controller';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { TemporalService } from 'nestjs-temporal-core';
import { AutomationActivity } from '@gitroom/orchestrator/activities/automation.activity';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  it,
  expect,
  vi,
} from 'vitest';
import { dmDatabase, type InboxHarness } from './direct-message-harness';
import { startComments } from './social-comment-harness';

describe.runIf(!!dmDatabase)('TikTok Comment-to-Message', () => {
  let inbox: InboxHarness;
  const request = globalThis.fetch;
  let jobs: AutomationActivity;
  beforeAll(async () => {
    inbox = await startComments({
      controllers: [AutomationsController],
      providers: [
        NotificationService,
        NotificationsRepository,
        AutomationActivity,
        {
          provide: TemporalService,
          useValue: {
            client: {
              getRawClient: () => ({
                workflow: { signalWithStart: async () => undefined },
              }),
            },
          },
        },
      ],
    });
    jobs = inbox.app.get(AutomationActivity);
    vi.stubEnv('AUTOMATIONS_VERIFY_TOKEN', 'local-only');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });
  const platform = 'tiktok-business';
  async function shop() {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'test-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'local-tiktok');
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    vi.stubEnv('TIKTOK_COMMENT_TO_MESSAGE_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://inbox.test');
    const workspace = await inbox.workspace();
    const account = randomUUID();
    const id = await workspace.channel(account, platform);
    const scope = [
      'comment.list',
      'comment.list.manage',
      'message.list.read',
      'message.list.send',
      'user.account.type',
    ];
    await inbox.db.integration.update({
      where: { id },
      data: {
        scopes: JSON.stringify(scope),
        directMessageCapability: {
          update: {
            grants: scope,
            tiktokEligible: true,
            tiktokAppId: 'test-app',
          },
        },
      },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    const comment = {
      comment_id: '901',
      video_id: '900',
      text: 'Shipping?',
      unique_identifier: 'visitor',
      status: 'public',
      create_time: timestamp,
    };
    const intent = {
      comment_id: '901',
      comment_text: 'Shipping?',
      from_user: { id: 'visitor', role: 'personal_account' },
      to_user: { id: account, role: 'business_account' },
      unique_identifier: 'visitor',
      is_follower: true,
    };
    const delivery: {
      code?: number;
      pause?: () => Promise<void>;
      publicReply?: () => Promise<void>;
      invalid?: boolean;
    } = {};
    const sends: unknown[] = [];
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const { origin, pathname } = new URL(input);
      if (origin !== 'https://business-api.tiktok.com')
        throw Error('Unexpected origin');
      calls.push(pathname);
      const respond = (data: unknown) => Response.json({ code: 0, data });
      if (pathname.endsWith('/token_info/get/'))
        return respond({ scope, app_id: 'test-app' });
      if (pathname.endsWith('/webhook/list/'))
        return respond({
          app_id: 'test-app',
          event_type: 'COMMENT',
          callback_url: 'https://inbox.test/public/automations/tiktok-business',
        });
      if (pathname.endsWith('/video/list/'))
        return respond({
          videos: [{ item_id: '900', caption: 'Shop', create_time: timestamp }],
        });
      if (pathname.endsWith('/comment/list/'))
        return respond({ comments: [comment] });
      if (pathname.endsWith('/business/message/send/')) {
        sends.push(JSON.parse(String(init?.body)));
        await delivery.pause?.();
        if (delivery.code)
          return Response.json({
            code: delivery.code,
            message: 'Private quote refused',
          });
        if (delivery.invalid)
          return respond({ message: { message_id: 'sent' } });
        return respond({ message: { message_id: 'confirmed' } });
      }
      if (pathname.endsWith('/business/comment/reply/create/')) {
        sends.push(JSON.parse(String(init?.body)));
        await delivery.publicReply?.();
        return respond({ comment_id: '902' });
      }
      throw Error('Unexpected request ' + pathname);
    });
    async function sign(event: string, content: object, app = 'test-app') {
      const now = Math.floor(Date.now() / 1000);
      const body = JSON.stringify({
        event,
        client_key: app,
        user_openid: account,
        create_time: now,
        content: JSON.stringify(content),
      });
      const signature = createHmac('sha256', 'local-tiktok')
        .update(now + '.' + body)
        .digest('hex');
      const response = await request(
        inbox.base + '/public/automations/tiktok-business',
        {
          method: 'POST',
          body,
          headers: {
            'content-type': 'application/json',
            'tiktok-signature': 't=' + now + ',s=' + signature,
          },
        }
      );
      expect(response.status).toBe(200);
    }
    const path = '/social-comments/' + id + '/';
    async function read() {
      const response = await workspace.http(path + 'discussions');
      expect(response.status).toBe(200);
      return (await response.json()).rows.find((r: any) => r.id === '901')
        ?.root;
    }
    await read();
    async function manual(target: string, extra: object = {}) {
      const response = await workspace.http(path + 'private-reply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ target, postId: '900', ...extra }),
      });
      return response.json();
    }
    async function rule(reply = true) {
      const response = await workspace.http('/automations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Shipping rates',
          platform,
          channels: [id],
          trigger: { match: 'word', keywords: ['shipping'] },
          reply: reply ? ['We deliver'] : [],
          dm: ['Private quote'],
        }),
      });
      expect(response.status).toBe(201);
    }
    async function run() {
      const runId = await jobs.nextAutomationRun({ integrationId: id });
      expect(runId).toBeTruthy();
      await jobs.runAutomation({ runId: runId! });
    }
    return {
      ...workspace,
      id,
      sends,
      rule,
      run,
      delivery,
      scope,
      calls,
      manual,
      account,
      sign,
      intent,
      read,
      comment,
      high: (patch: object = {}, app?: string) =>
        sign('im_receive_high_intent_comment', { ...intent, ...patch }, app),
      insert: (patch: object = {}) =>
        sign('comment.update', {
          ...comment,
          comment_type: 'comment',
          comment_action: 'insert',
          timestamp,
          ...patch,
        }),
      next: () => jobs.nextAutomationRun({ integrationId: id }),
    };
  }
  it('offers the action only for a matching signed high-intent root on this channel, without any rule', async () => {
    const other = await shop();
    await other.insert();
    const customer = await shop();
    await customer.insert();
    expect((await customer.read()).privateReply).toBeUndefined();
    await customer.high({}, 'other-app');
    await customer.high({ parent_comment_id: '1' });
    await customer.high({ to_user: other.intent.to_user });
    expect((await customer.read()).privateReply).toBeUndefined();
    await customer.high();
    expect((await customer.read()).privateReply?.target).toEqual(
      expect.any(String)
    );
    expect((await other.read()).privateReply).toBeUndefined();
    expect(await customer.next()).toBeNull();
  });
  it('sends one manual direct reply by comment ID and links only the signed message receipt', async () => {
    const customer = await shop();
    await customer.high();
    await customer.insert();
    const { target } = (await customer.read()).privateReply;
    expect(await customer.manual(target)).toEqual({ status: 'ready' });
    const key = randomUUID();
    expect(
      await customer.manual(target, { key, text: 'Private offer' })
    ).toEqual({ status: 'sent', submitted: true });
    expect(customer.sends).toEqual([
      {
        business_id: customer.account,
        direct_reply: {
          reply_type: 'COMMENT_REPLY',
          comment_reply: { comment_id: '901' },
        },
        message_type: 'TEXT',
        text: { body: 'Private offer' },
      },
    ]);
    const calls = customer.calls.length;
    expect(
      await customer.manual(target, { key: randomUUID(), text: 'Again' })
    ).toEqual({ status: 'sent' });
    expect(customer.calls).toHaveLength(calls);
    await customer.sign('im_send_msg', {
      from_user: customer.intent.to_user,
      to_user: { id: 'buyer', role: 'personal_account' },
      message_id: 'confirmed',
      conversation_id: 'conversation',
      timestamp: Date.now(),
      type: 'text',
      text: { body: 'Private offer' },
    });
    const [conversation] = (
      await customer.get('conversations?integrationId=' + customer.id)
    ).conversations;
    expect(await customer.manual(target, { verify: key })).toEqual({
      status: 'sent',
      submitted: true,
      conversation: { integrationId: customer.id, id: conversation.id },
    });
    expect(JSON.stringify(await customer.read())).not.toContain(
      'Private offer'
    );
  });
  it('expires exactly 48 hours after publication and does no outbound work for a stale dialog', async () => {
    const customer = await shop();
    await customer.insert();
    await customer.high();
    const { target } = (await customer.read()).privateReply;
    const calls = customer.calls.length;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const deadline = customer.comment.create_time * 1000 + 48 * 3600000;
      vi.setSystemTime(deadline - 1);
      expect(await customer.manual(target)).toEqual({ status: 'ready' });
      vi.setSystemTime(deadline);
      expect(
        await customer.manual(target, { key: randomUUID(), text: 'Too late' })
      ).toEqual({ status: 'expired' });
      expect(customer.calls).toHaveLength(calls);
    } finally {
      vi.useRealTimers();
    }
  });
  it('matches only an ordinary insert after the high-intent signal and sends each action once across duplicates', async () => {
    const customer = await shop();
    await customer.rule();
    await customer.high();
    await customer.high();
    expect(await customer.next()).toBeNull();
    await customer.insert();
    await customer.insert();
    await customer.run();
    await customer.insert();
    await customer.high();
    expect(await customer.next()).toBeNull();
    expect(customer.sends).toHaveLength(2);
    expect(customer.sends).toContainEqual({
      business_id: customer.account,
      comment_id: '901',
      video_id: '900',
      text: 'We deliver',
    });
    expect(customer.sends).toContainEqual({
      business_id: customer.account,
      direct_reply: {
        reply_type: 'COMMENT_REPLY',
        comment_reply: { comment_id: '901' },
      },
      message_type: 'TEXT',
      text: { body: 'Private quote' },
    });
    expect((await customer.read()).run).toMatchObject({
      public: { status: 'sent' },
      private: { status: 'sent' },
    });
  });
  it('resumes only the private action if intent arrives after a public delivery has completed', async () => {
    const customer = await shop();
    await customer.rule();
    await customer.insert();
    await customer.run();
    expect(customer.sends).toEqual([
      {
        business_id: customer.account,
        comment_id: '901',
        video_id: '900',
        text: 'We deliver',
      },
    ]);
    expect(await customer.next()).toBeNull();
    expect((await customer.read()).run.private).toMatchObject({
      status: 'skipped',
      reason: 'intent',
    });
    await Promise.all([customer.high(), customer.high()]);
    await customer.run();
    await customer.insert();
    await customer.high();
    expect(await customer.next()).toBeNull();
    expect(customer.sends).toHaveLength(2);
    expect(customer.sends).toContainEqual(
      expect.objectContaining({
        direct_reply: {
          reply_type: 'COMMENT_REPLY',
          comment_reply: { comment_id: '901' },
        },
      })
    );
    expect((await customer.read()).run).toMatchObject({
      public: { status: 'sent' },
      private: { status: 'sent' },
    });
  });
  it('disables queued and manual private sends by default without suppressing signed comments, public rules or ordinary messages', async () => {
    const customer = await shop();
    await customer.rule();
    await customer.high();
    await customer.insert();
    const { target } = (await customer.read()).privateReply;
    vi.stubEnv('TIKTOK_COMMENT_TO_MESSAGE_ENABLED', undefined);
    expect((await customer.read()).privateReply).toBeUndefined();
    const types = await (await customer.http('/automations/types')).json();
    expect(
      types.find((type: any) => type.identifier === platform).actions
    ).toMatchObject([{ type: 'reply' }]);
    expect(
      await customer.manual(target, { key: randomUUID(), text: 'Again' })
    ).toEqual({ status: 'restricted' });
    await customer.run();
    expect(customer.sends).toEqual([
      {
        business_id: customer.account,
        comment_id: '901',
        video_id: '900',
        text: 'We deliver',
      },
    ]);
    expect((await customer.read()).run).toMatchObject({
      public: { status: 'sent' },
      private: { status: 'skipped', reason: 'disabled' },
    });
    await customer.sign('im_receive_msg', {
      ...customer.intent,
      message_id: 'inbound',
      conversation_id: 'conversation',
      timestamp: Date.now(),
      type: 'text',
      text: { body: 'Hello' },
    });
    expect(
      (await customer.get('conversations?integrationId=' + customer.id))
        .conversations
    ).toHaveLength(1);
    await customer.insert({ comment_id: '905', text: 'Hello' });
    const feed = await (
      await customer.http('/social-comments/' + customer.id + '/discussions')
    ).json();
    expect(feed.rows.map((row: any) => row.id)).toContain('905');
  });
  it.each([
    ['TIKTOK_COMMENTS_ENABLED', '0'],
    ['DIRECT_MESSAGES_ENABLED', '0'],
    ['DIRECT_MESSAGES_TIKTOK_ENABLED', '0'],
    ['DIRECT_MESSAGES_WEBHOOKS_ONLY', '1'],
  ])(
    'rechecks %s on a queued high-intent reply without asking for new consent',
    async (flag, disabled) => {
      const customer = await shop();
      await customer.rule();
      await customer.high();
      await customer.insert();
      const { target } = (await customer.read()).privateReply;
      const before = customer.calls.length;
      const original = process.env[flag];
      vi.stubEnv(flag, disabled);
      const commentsOff = flag === 'TIKTOK_COMMENTS_ENABLED';
      try {
        const stale = await customer.http(
          '/social-comments/' + customer.id + '/private-reply',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              target,
              postId: '900',
              key: randomUUID(),
              text: 'Stale',
            }),
          }
        );
        expect(stale.status).toBe(403);
        expect(customer.calls).toHaveLength(before);
        await customer.run();
        if (commentsOff) {
          expect(customer.calls).toHaveLength(before);
          expect(customer.sends).toEqual([]);
        } else {
          expect(customer.sends).toEqual([
            expect.objectContaining({ comment_id: '901', text: 'We deliver' }),
          ]);
        }
        expect(
          (await (await customer.http('/notifications/list')).json())
            .notifications
        ).toEqual([]);
      } finally {
        vi.stubEnv(flag, original);
      }
      expect((await customer.read()).run).toMatchObject({
        public: commentsOff
          ? { status: 'skipped', reason: 'disabled' }
          : { status: 'sent' },
        private: { status: 'skipped', reason: 'disabled' },
      });
    }
  );

  it('keeps the draft retryable after a provider refusal and reserves an ambiguous retry indefinitely', async () => {
    const customer = await shop();
    await customer.insert();
    await customer.high();
    const { target } = (await customer.read()).privateReply;
    const key = randomUUID();
    customer.delivery.code = 40002;
    expect(await customer.manual(target, { key, text: 'Offer' })).toEqual({
      status: 'failed',
    });
    expect(await customer.manual(target, { key, text: 'Offer' })).toEqual({
      status: 'failed',
    });
    expect(customer.sends).toHaveLength(1);
    customer.delivery.code = undefined;
    customer.delivery.invalid = true;
    expect(
      await customer.manual(target, { key: randomUUID(), text: 'Retry' })
    ).toEqual({ status: 'uncertain' });
    const calls = customer.calls.length;
    expect(
      await customer.manual(target, { key: randomUUID(), text: 'Duplicate' })
    ).toEqual({ status: 'uncertain' });
    expect(customer.calls).toHaveLength(calls);
    expect(customer.sends).toHaveLength(2);
  });
  it.runIf(!!process.env.CHROME_PATH)(
    'shows the translated 48-hour deadline and preserves both drafts on a message grant denial',
    async () => {
      const customer = await shop();
      await customer.insert();
      await customer.high();
      const { page, browser } = await openComments(inbox, customer, 'zh');
      try {
        await page
          .getByRole('button', { name: /Shipping/ })
          .first()
          .click();
        const publicDraft = page.getByRole('textbox', { name: '公开回复' });
        await publicDraft.fill('Public');
        await page.getByRole('button', { name: '私信', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: '私信' });
        const text = dialog.getByRole('textbox');
        await text.fill('Private');
        expect(await dialog.innerText()).toContain('48 小时');
        expect(
          await dialog.getByText(/^发送截止时间/).getAttribute('datetime')
        ).toBe(
          new Date(
            customer.comment.create_time * 1000 + 48 * 3600000
          ).toISOString()
        );
        customer.delivery.code = 40001;
        await dialog.getByRole('button', { name: '发送私信' }).click();
        await dialog.getByRole('button', { name: /重新授权/ }).waitFor();
        expect(await text.inputValue()).toBe('Private');
        await dialog.getByRole('button', { name: '关闭' }).click();
        expect(await publicDraft.inputValue()).toBe('Public');
        expect(customer.sends).toHaveLength(1);
      } finally {
        await browser.close();
      }
    },
    30000
  );
  it.each(['manual', 'rule'])(
    'reserves one private opportunity when the %s request is in flight',
    async (first) => {
      const customer = await shop();
      await customer.rule();
      await customer.insert();
      await customer.high();
      const { target } = (await customer.read()).privateReply;
      const manual = () =>
        customer.manual(target, { key: randomUUID(), text: 'Personal offer' });
      let dispatch!: () => void, finish!: () => void;
      const entered = new Promise<void>((resolve) => (dispatch = resolve));
      const hold = new Promise<void>((resolve) => (finish = resolve));
      customer.delivery.pause = async () => {
        dispatch();
        await hold;
      };
      const pending = first === 'manual' ? manual() : customer.run();
      try {
        await Promise.race([
          entered,
          pending.then(() => {
            throw Error('No private dispatch');
          }),
        ]);
        if (first === 'manual') await customer.run();
        else expect(await manual()).toEqual({ status: 'uncertain' });
      } finally {
        finish();
        await pending;
      }
      expect(customer.sends).toHaveLength(2);
      expect((await customer.read()).run).toMatchObject({
        public: { status: 'sent' },
        private:
          first === 'manual'
            ? { status: 'skipped', reason: 'used' }
            : { status: 'sent' },
      });
      const calls = customer.calls.length;
      expect(await manual()).toEqual({ status: 'sent' });
      expect(customer.calls).toHaveLength(calls);
    },
    20000
  );
  it('blocks both private paths after messaging access is lost without suppressing the public reply', async () => {
    const customer = await shop();
    await customer.rule();
    await customer.high();
    await customer.insert();
    const { target } = (await customer.read()).privateReply;
    await inbox.db.directMessageCapability.update({
      where: { integrationId: customer.id },
      data: { grants: ['message.list.read', 'user.account.type'] },
    });
    const calls = customer.calls.length;
    expect(
      await customer.manual(target, { key: randomUUID(), text: 'No grant' })
    ).toEqual({ status: 'missing_consent' });
    expect(customer.calls).toHaveLength(calls);
    await customer.run();
    expect(customer.sends).toEqual([
      {
        business_id: customer.account,
        comment_id: '901',
        video_id: '900',
        text: 'We deliver',
      },
    ]);
    expect((await customer.read()).run).toMatchObject({
      public: { status: 'sent' },
      private: { status: 'skipped', reason: 'permission' },
    });
  });
  it('records a private send permission rejection without leaking text or offering another attempt on that grant', async () => {
    const customer = await shop();
    await customer.rule(false);
    await customer.insert();
    await customer.high();
    customer.delivery.code = 40001;
    await customer.run();
    const root = await customer.read();
    expect(root.run.private).toMatchObject({
      status: 'failed',
      reason: 'permission',
    });
    expect(JSON.stringify(root)).not.toContain('Private quote');
    expect(await customer.manual(root.privateReply.target)).toEqual({
      status: 'missing_consent',
    });
    await customer.high();
    expect(await customer.next()).toBeNull();
    expect(customer.sends).toHaveLength(1);
  });
  it('rechecks the current consent at private dispatch when it changes during the public send', async () => {
    const customer = await shop();
    await customer.rule();
    await customer.insert();
    await customer.high();
    customer.delivery.publicReply = async () => {
      await inbox.db.integration.update({
        where: { id: customer.id },
        data: {
          scopes: JSON.stringify(
            customer.scope.filter((name) => name !== 'message.list.send')
          ),
        },
      });
    };
    await customer.run();
    expect(customer.sends).toEqual([
      {
        business_id: customer.account,
        comment_id: '901',
        video_id: '900',
        text: 'We deliver',
      },
    ]);
    const root = await customer.read();
    expect(root.run.private).toMatchObject({
      status: 'skipped',
      reason: 'permission',
    });
    const calls = customer.calls.length;
    expect(
      await customer.manual(root.privateReply.target, {
        key: randomUUID(),
        text: 'Try',
      })
    ).toEqual({ status: 'missing_consent' });
    expect(customer.calls).toHaveLength(calls);
  });
  it('does no provider work for an expired private-only rule after a late high-intent delivery', async () => {
    const customer = await shop();
    await customer.rule(false);
    await customer.insert({
      create_time: customer.comment.create_time - 48 * 3600,
    });
    await customer.high();
    const calls = customer.calls.length;
    await customer.run();
    expect(customer.calls).toHaveLength(calls);
    expect(customer.sends).toHaveLength(0);
    expect((await customer.read()).run.private).toMatchObject({
      status: 'skipped',
      reason: 'expired',
    });
  });
  it('offers messaging consent to a comments-only channel with no messaging probe yet', async () => {
    const customer = await shop();
    await inbox.db.directMessageCapability.delete({
      where: { integrationId: customer.id },
    });
    await customer.insert();
    await customer.high();
    const { target } = (await customer.read()).privateReply;
    const calls = customer.calls.length;
    expect(await customer.manual(target)).toEqual({
      status: 'missing_consent',
    });
    expect(customer.calls).toHaveLength(calls);
  });
  it('does not let a high-intent body match the rule for a child or a nonmatching ordinary comment', async () => {
    const customer = await shop();
    await customer.rule();
    await customer.high({ comment_id: '905' });
    await customer.insert({
      comment_type: 'reply',
      comment_id: '905',
      parent_comment_id: '901',
    });
    await customer.high();
    await customer.insert({ text: 'Thank you' });
    expect(await customer.next()).toBeNull();
    const root = await customer.read();
    expect(root.run).toBeUndefined();
    expect(root.privateReply.target).toEqual(expect.any(String));
    expect(customer.sends).toHaveLength(0);
  });
});
