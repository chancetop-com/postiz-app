import 'reflect-metadata';
import { openComments } from './social-comment-ui';
import { createHmac, randomUUID } from 'node:crypto';
import { AutomationsController } from '@gitroom/backend/api/routes/automations.controller';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { TemporalService } from 'nestjs-temporal-core';
import { AutomationActivity } from '@gitroom/orchestrator/activities/automation.activity';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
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
import {
  commentJobs,
  instagram,
  startComments,
  subscriptionDenied,
} from './social-comment-harness';

describe.runIf(!!dmDatabase)('Comment-triggered rules', () => {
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
    vi.stubEnv('INSTAGRAM_APP_ID', '808');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-rule');
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });
  async function shopWithRule(
    success = false,
    pause?: () => Promise<void>,
    privateOnly = false
  ) {
    const account = Date.now().toString();
    const shop = await instagram(inbox, account);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: {
        scopes: JSON.stringify([
          'instagram_business_basic',
          'instagram_business_manage_comments',
          'instagram_business_manage_messages',
        ]),
      },
    });
    await inbox.db.automation.create({
      data: {
        organizationId: shop.organization.id,
        platform: 'instagram-standalone',
        name: 'Delivery questions',
        channels: [shop.id],
        data: JSON.stringify({
          trigger: { keywords: ['shipping'] },
          reply: privateOnly ? [] : ['We deliver'],
          dm: ['Private quote'],
        }),
      },
    });
    await inbox.db.directMessageCapability.update({
      where: { integrationId: shop.id },
      data: { grants: ['instagram_business_manage_messages'] },
    });
    const timestamp = new Date().toISOString();
    const post = {
      id: '90',
      is_comment_enabled: true,
      owner: { id: account },
      caption: 'Lilacs',
      timestamp,
    };
    const comment = {
      id: '91',
      hidden: false,
      text: 'Shipping?',
      from: { id: '99', username: 'Pat' },
      media: post,
      timestamp,
    };
    const delivery = {
      failure: 0,
      userId: account as string | undefined,
      subscribed: true,
    };
    const sends: string[] = [];
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const { pathname, origin, searchParams } = new URL(input);
      requests.push(pathname);
      if (origin !== 'https://graph.instagram.com')
        throw Error('Unexpected origin');
      if (pathname.endsWith('/me'))
        return Response.json({ user_id: delivery.userId });
      if (pathname.endsWith('/subscribed_apps') && !delivery.subscribed)
        return subscriptionDenied();
      if (pathname.endsWith('/subscribed_apps'))
        return Response.json({
          data: [{ id: '808', subscribed_fields: ['comments'] }],
        });
      if (pathname.endsWith('/media')) return Response.json({ data: [post] });
      if (pathname.endsWith('/90/comments'))
        return Response.json({ data: [{ ...comment, replies: { data: [] } }] });
      if (pathname.endsWith('/90')) return Response.json(post);
      if (pathname.endsWith('/91/replies') && !searchParams.has('access_token'))
        return Response.json({ id: '93' });
      if (pathname.endsWith('/91')) return Response.json(comment);
      if (pathname.endsWith('/92'))
        return Response.json({
          id: '92',
          parent_id: '91',
          from: { id: account },
          text: 'We deliver',
          timestamp: new Date(Date.parse(timestamp) + 1000).toISOString(),
        });
      if (pathname.endsWith('/91/replies')) {
        sends.push('reply');
        return Response.json({ id: '92' });
      }
      if (pathname.endsWith('/me/messages')) {
        sends.push('private');
        await pause?.();
        if (delivery.failure)
          return Response.json(
            { error: { code: delivery.failure } },
            { status: delivery.failure === 500 ? 500 : 400 }
          );
        if (success)
          return Response.json({
            message_id: 'private-mid',
            recipient_id: '99',
          });
        return Response.json(
          { error: { message: 'Private quote declined', code: 10 } },
          { status: 400 }
        );
      }
      throw Error('Unexpected provider request ' + pathname);
    });
    async function read(path = 'discussions') {
      const response = await shop.http(shop.path + path);
      expect(response.status).toBe(200);
      return response.json();
    }
    await read('capabilities');
    const importer = inbox.app.get(SocialCommentImportActivity);
    const job = (await commentJobs(importer)).find(
      (item) => item.integrationId === shop.id
    )!;
    for (let i = 0; i < 10; i++)
      if (!(await importer.importSocialComments(job))) break;
    const sign = (fields: object = {}) =>
      inbox.deliver(
        {
          object: 'instagram',
          entry: [
            {
              id: account,
              time: Math.ceil(Date.now() / 1000),
              field: 'comments',
              value: { ...comment, ...fields },
            },
          ],
        },
        'instagram-standalone',
        'local-rule'
      );
    return {
      ...shop,
      account,
      delivery,
      requests,
      comment,
      sends,
      read,
      sign,
      next: () => jobs.nextAutomationRun({ integrationId: shop.id }),
    };
  }
  async function privateShop(pause?: () => Promise<void>, privateOnly = false) {
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const shop = await shopWithRule(true, pause, privateOnly);
    const row = (await shop.read()).rows[0];
    const submit = (text?: string, key = randomUUID()) =>
      shop.http(shop.path + 'private-reply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          target: row.root.privateReply?.target,
          postId: row.post.id,
          ...(text !== undefined && { text, key }),
        }),
      });
    const send = async (...args: Parameters<typeof submit>) => {
      const response = await submit(...args);
      expect(response.status).toBe(200);
      return response.json();
    };
    return { ...shop, row, send, submit };
  }

  it('keeps saved comments on incomplete Instagram identity checks and revokes them for a different account', async () => {
    const shop = await privateShop();
    const saved = () =>
      shop.http(
        shop.path + 'discussions?generation=' + shop.row.handling.generation
      );
    for (const userId of [undefined, '', 'invalid-user']) {
      shop.delivery.userId = userId;
      const reply = await shop.submit('Personal quote');
      expect((await saved()).status).toBe(200);
      expect(reply.status).toBe(502);
    }
    shop.delivery.userId = '4522';
    expect((await shop.submit('Personal quote')).status).toBe(403);
    expect((await saved()).status).toBe(403);
    expect(shop.sends).toEqual([]);
  });

  it('removes an unavailable Instagram comment after private reply verification', async () => {
    const shop = await privateShop();
    const provider = globalThis.fetch;
    let denied = false;
    vi.stubGlobal('fetch', async (input: string | URL, init: any) => {
      const u = new URL(input);
      if (u.hostname === 'graph.instagram.com' && u.pathname.endsWith('/91')) {
        denied = true;
        return Response.json(
          { error: { code: 100, error_subcode: 33 } },
          { status: 400 }
        );
      }
      return provider(input, init);
    });
    expect(await shop.send('Personal quote')).toMatchObject({
      status: 'restricted',
    });
    expect(denied).toBe(true);
    expect(shop.sends).toEqual([]);
    const page = await shop.read(
      'discussions?generation=' + shop.row.handling.generation
    );
    expect(page.rows.map((r: any) => r.id)).not.toContain('91');
  });

  it('sends a manual private reply only into Messages and checks access again on a stale link', async () => {
    const shop = await privateShop();
    const result = await shop.send('Personal quote');
    expect(result).toMatchObject({
      status: 'sent',
      conversation: { integrationId: shop.id, id: expect.any(String) },
    });
    const row = (await shop.read()).rows[0];
    expect(row.replyStatus).toBe(shop.row.replyStatus);
    expect(row.handling).toEqual(shop.row.handling);
    expect(JSON.stringify([result, row])).not.toMatch(
      /Personal quote|private-mid/
    );
    const link =
      '/direct-messages/conversations/' +
      result.conversation.id +
      '/messages?integrationId=' +
      shop.id;
    expect((await (await shop.http(link)).json()).messages).toMatchObject([
      { direction: 'outbound', origin: 'manual', text: 'Personal quote' },
    ]);
    await inbox.db.directMessageCapability.update({
      where: { integrationId: shop.id },
      data: { status: 'missing_consent' },
    });
    expect(await shop.send()).toEqual({ status: 'sent' });
    expect((await shop.http(link)).status).toBe(404);
    expect(shop.sends).toEqual(['private']);
  });
  it.each(['manual', 'automated'])(
    'reserves just one private opportunity across a concurrent %s private dispatch and preserves the public reply',
    async (first) => {
      let enter!: () => void, resume!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const pending = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const shop = await privateShop(async () => {
        if (shop.sends.filter((s) => s === 'private').length === 1) {
          enter();
          await pending;
        }
      });
      await shop.sign();
      const runId = (await shop.next())!;
      const manual = () => shop.send('My offer');
      const auto = () => jobs.runAutomation({ runId });
      const active = first === 'manual' ? manual() : auto();
      try {
        await entered;
        if (first === 'manual') await auto();
        else expect(await manual()).toEqual({ status: 'uncertain' });
      } finally {
        resume();
        await active;
      }
      expect(shop.sends.sort()).toEqual(['private', 'reply']);
      expect((await shop.read()).rows[0].root.run).toMatchObject({
        public: { status: 'sent' },
        private:
          first === 'manual'
            ? { status: 'skipped', reason: 'used' }
            : { status: 'sent' },
      });
      const result = await manual();
      expect(result.status).toBe('sent');
      expect(shop.sends).toHaveLength(2);
    },
    20000
  );
  it.each([-1, 0, 1])(
    'checks the publication deadline locally at seven days plus %i ms even when the rule arrived late',
    async (offset) => {
      const shop = await privateShop();
      const deadline = Date.parse(shop.comment.timestamp) + 7 * 86400000;
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(deadline + offset);
        await shop.sign();
        shop.requests.length = 0;
        expect((await shop.send('One time')).status).toBe(
          offset < 0 ? 'sent' : 'expired'
        );
        if (offset < 0) expect(shop.sends).toEqual(['private']);
        else expect(shop.requests).toEqual([]);
        shop.requests.length = 0;
        await shop.send('Repeat');
        expect(shop.requests).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    }
  );
  it('allows a deliberate retry only after a definite private refusal and reports the known failure', async () => {
    const shop = await privateShop();
    shop.delivery.failure = 100;
    const key = randomUUID();
    expect(await shop.send('Private quote', key)).toEqual({ status: 'failed' });
    expect(await shop.send()).toEqual({ status: 'failed' });
    shop.delivery.failure = 0;
    expect(await shop.send('Private quote', key)).toEqual({ status: 'failed' });
    expect(shop.sends).toEqual(['private']);
    expect((await shop.send('Try again')).status).toBe('sent');
    expect(shop.sends).toEqual(['private', 'private']);
  });
  it.each(['expired', 'used', 'permission'])(
    'does no provider work for a locally %s private-only rule',
    async (reason) => {
      const shop = await privateShop(undefined, true);
      await shop.sign();
      const runId = (await shop.next())!;
      if (reason === 'used')
        expect((await shop.send('Personal offer')).status).toBe('sent');
      if (reason === 'permission')
        await inbox.db.directMessageCapability.update({
          where: { integrationId: shop.id },
          data: { status: 'missing_consent' },
        });
      shop.requests.length = 0;
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        if (reason === 'expired')
          vi.setSystemTime(Date.parse(shop.comment.timestamp) + 7 * 86400000);
        await jobs.runAutomation({ runId });
        expect(shop.requests).toEqual([]);
        const root = (
          await shop.read(
            'discussions?generation=' + shop.row.handling.generation
          )
        ).rows[0].root;
        expect(root.run.private).toMatchObject({ status: 'skipped', reason });
      } finally {
        vi.useRealTimers();
      }
    }
  );
  it.runIf(!!process.env.CHROME_PATH)(
    'keeps public and private drafts separate through consent and a refused send, with translated guidance',
    async () => {
      const shop = await privateShop();
      const grant = (status: 'missing_consent' | 'ready') =>
        inbox.db.directMessageCapability.update({
          where: { integrationId: shop.id },
          data: { status },
        });
      await grant('missing_consent');
      const { browser, page } = await openComments(inbox, shop, 'zh');
      try {
        await page
          .getByRole('button', { name: /Shipping/ })
          .first()
          .click();
        const publicDraft = page.getByRole('textbox', { name: '公开回复' });
        await publicDraft.fill('For everyone');
        const button = page.getByRole('button', { name: '私信', exact: true });
        const dialog = page.getByRole('dialog', { name: '私信' });
        const close = async () => {
          await dialog.getByRole('button', { name: '关闭' }).click();
          await dialog.waitFor({ state: 'hidden' });
        };
        await button.click();
        await dialog.getByRole('button', { name: /重新授权/ }).waitFor();
        expect(await dialog.innerText()).toContain('Shipping?');
        expect(await dialog.innerText()).toContain('Pat');
        expect(await dialog.innerText()).toContain('7 天');
        await close();
        expect(await publicDraft.inputValue()).toBe('For everyone');
        await grant('ready');
        await button.click();
        const submit = dialog.getByRole('button', { name: '发送私信' });
        const privateDraft = dialog.getByRole('textbox');
        await privateDraft.fill('   ');
        expect(await submit.isDisabled()).toBe(true);
        await privateDraft.fill('Personal quote');
        shop.delivery.failure = 100;
        await submit.click();
        await dialog.getByText('平台拒绝了请求').waitFor();
        await close();
        await button.click();
        await dialog.getByText('平台拒绝了请求').waitFor();
        expect(await privateDraft.inputValue()).toBe('Personal quote');
        shop.delivery.failure = 10;
        await submit.click();
        await dialog.getByRole('button', { name: /重新授权/ }).waitFor();
        await close();
        await inbox.db.directMessageCapability.update({
          where: { integrationId: shop.id },
          data: { probeId: randomUUID() },
        });
        await button.click();
        await dialog.getByText('平台拒绝了请求').waitFor();
        expect(await privateDraft.inputValue()).toBe('Personal quote');
        shop.delivery.failure = 0;
        // Hold the first history read so the handoff to the linked conversation
        // cannot hide the accepted message, even on a slow connection.
        const messages = /\/direct-messages\/conversations\/[^/]+\/messages\?/;
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route(
          messages,
          async (route) => {
            await pending;
            await route.continue();
          },
          { times: 1 }
        );
        const requested = page.waitForRequest(messages);
        const sent = dialog.getByText('Personal quote', { exact: true });
        try {
          await submit.click();
          await requested;
          await sent.waitFor();
          expect(await submit.count()).toBe(0);
        } finally {
          release();
        }
        await dialog
          .getByRole('log')
          .getByText('Personal quote', { exact: true })
          .waitFor();
        expect(await sent.count()).toBe(1);
        await close();
        await button.click();
        // This is a fresh read of the archived conversation, not the draft.
        await dialog.getByText('Personal quote', { exact: true }).waitFor();
        await close();
        expect(await publicDraft.inputValue()).toBe('For everyone');
        await grant('missing_consent');
        await button.click();
        await dialog.getByText('已发送', { exact: true }).waitFor();
        expect(
          await dialog.getByText('Personal quote', { exact: true }).count()
        ).toBe(0);
        expect(await submit.count()).toBe(0);
        expect(shop.sends).toEqual(['private', 'private', 'private']);
      } finally {
        await browser.close();
      }
    },
    60000
  );
  it.each(['expired', 'anonymous', 'uncertain'])(
    'keeps independent public actions when the private check is %s',
    async (reason) => {
      const shop = await privateShop();
      await shop.sign();
      if (reason === 'anonymous')
        Object.assign(shop.comment, { from: undefined });
      if (reason === 'expired')
        shop.comment.timestamp = new Date(
          Date.now() - 8 * 86400000
        ).toISOString();
      if (reason === 'uncertain') shop.delivery.failure = 500;
      await jobs.runAutomation({ runId: (await shop.next())! });
      const outcome = (await shop.read()).rows[0].root.run;
      expect(outcome.public.status).toBe('sent');
      if (reason === 'uncertain') {
        expect(outcome.private.status).toBe('unknown');
        shop.requests.length = 0;
        expect(await shop.send('No resend')).toEqual({ status: 'uncertain' });
        expect(shop.requests).toEqual([]);
      } else {
        expect(outcome.private.status).toBe('skipped');
        expect(shop.sends).toEqual(['reply']);
      }
    }
  );
  it('remembers a private send permission refusal until the next messaging probe and leaves public access alone', async () => {
    const shop = await privateShop();
    shop.delivery.failure = 10;
    expect(await shop.send('Offer')).toEqual({ status: 'missing_consent' });
    shop.requests.length = 0;
    expect(await shop.send('Again')).toEqual({ status: 'missing_consent' });
    expect(shop.requests).toEqual([]);
    expect(await shop.read('capabilities')).toMatchObject({
      manage: true,
      read: true,
    });
    await inbox.db.directMessageCapability.update({
      where: { integrationId: shop.id },
      data: { probeId: randomUUID() },
    });
    shop.delivery.failure = 0;
    expect((await shop.send('Allowed')).status).toBe('sent');
  });
  it('only clears the submitted private draft when checking a receipt after the response was lost', async () => {
    const shop = await privateShop();
    const key = randomUUID();
    const check = async (verify: string) =>
      (
        await shop.http(shop.path + 'private-reply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            target: shop.row.root.privateReply.target,
            postId: '90',
            verify,
          }),
        })
      ).json();
    await shop.send('The first draft', key);
    shop.requests.length = 0;
    expect(await check(key)).toMatchObject({ status: 'sent', submitted: true });
    const fromAnotherDraft = await check(randomUUID());
    expect(fromAnotherDraft.status).toBe('sent');
    expect(fromAnotherDraft.submitted).toBeFalsy();
    expect(shop.requests).toEqual([]);
  });
  it('stops a stale private dialog locally after a signed withdrawal even if an earlier provider read still shows the visitor', async () => {
    const shop = await privateShop();
    await shop.sign({ verb: 'delete' });
    shop.requests.length = 0;
    expect(await shop.send('Already removed')).toEqual({
      status: 'restricted',
    });
    expect(shop.requests).toEqual([]);
  });
  it('archives first and queues both actions only on a qualifying signed insert', async () => {
    const shop = await shopWithRule();
    expect(await shop.read()).toMatchObject({ rows: [{ id: '91' }] });
    expect(await shop.next()).toBeNull();
    expect((await shop.sign()).status).toBe(200);
    expect(await shop.next()).toBeTruthy();
    expect((await shop.read()).rows[0].root.run).toEqual({
      rule: 'Delivery questions',
      public: { status: 'waiting', enqueuedAt: expect.any(String) },
      private: { status: 'waiting', enqueuedAt: expect.any(String) },
    });
  });
  it('keeps the public receipt separate from a rejected private action after replay', async () => {
    const shop = await shopWithRule();
    await shop.sign();
    const runId = (await shop.next())!;
    await jobs.runAutomation({ runId });
    await shop.sign();
    await jobs.runAutomation({ runId });
    expect(shop.sends.sort()).toEqual(['private', 'reply']);
    expect(await shop.next()).toBeNull();
    const page = await shop.read();
    expect(JSON.stringify(page)).not.toContain('Private quote');
    expect(page.rows[0].root.run).toEqual({
      rule: 'Delivery questions',
      public: { status: 'sent', at: expect.any(String) },
      private: { status: 'failed', at: expect.any(String), reason: 'rejected' },
    });
  });
  it('shows the permission decision even though the public reply succeeded and filters independently in both views', async () => {
    const shop = await shopWithRule();
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: {
        scopes: JSON.stringify([
          'instagram_business_basic',
          'instagram_business_manage_comments',
        ]),
      },
    });
    await shop.sign();
    await jobs.runAutomation({ runId: (await shop.next())! });
    const page = await shop.read('discussions?automation=skipped');
    expect(page.rows[0].root.run.private).toEqual({
      status: 'skipped',
      at: expect.any(String),
      reason: 'permission',
    });
    for (const path of ['discussions', 'posts', 'discussions?post=90']) {
      const base = path + (path.includes('?') ? '&' : '?') + 'automation=';
      expect((await shop.read(base + 'skipped')).total).toBe(1);
      for (const other of ['public_failed', 'private_failed', 'waiting'])
        expect((await shop.read(base + other)).total).toBe(0);
    }
  });
  it('never treats editing or restoring a previously archived Instagram comment as a new trigger', async () => {
    const shop = await shopWithRule();
    for (const verb of ['edit', 'edited', 'hide', 'unhide'])
      expect((await shop.sign({ verb })).status).toBe(200);
    expect(await shop.next()).toBeNull();
    await shop.sign();
    expect(await shop.next()).toBeTruthy();
    expect((await shop.read('discussions?automation=waiting')).total).toBe(1);
  });
  async function tiktokRule(reply = 'We deliver') {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'test-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'local-tiktok');
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://inbox.test');
    const shop = await inbox.workspace();
    const account = randomUUID(),
      platform = 'tiktok-business';
    const id = await shop.channel(account, platform);
    const scope = ['comment.list', 'comment.list.manage'];
    await inbox.db.integration.update({
      where: { id },
      data: { scopes: JSON.stringify(scope) },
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
    const sends: unknown[] = [];
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const { origin, pathname } = new URL(input);
      if (origin !== 'https://business-api.tiktok.com')
        throw Error('Unexpected origin');
      const respond = (data: unknown) => Response.json({ code: 0, data });
      if (pathname.endsWith('/token_info/get/'))
        return respond({ scope, open_id: account, app_id: 'test-app' });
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
      if (pathname.endsWith('/reply/create/')) {
        const body = JSON.parse(String(init?.body));
        sends.push(body);
        if (body.text === 'Denied') return Response.json({ code: 40001 });
        return respond({ comment_id: '902' });
      }
      throw Error('Unexpected request ' + pathname);
    });
    const types = await (await shop.http('/automations/types')).json();
    expect(
      types.find((v: any) => v.identifier === platform)?.actions
    ).toMatchObject([{ type: 'reply' }]);
    expect(
      (
        await shop.http('/automations', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'Shipping rates',
            platform,
            channels: [id],
            trigger: { match: 'word', keywords: ['shipping'] },
            reply: [reply],
          }),
        })
      ).status
    ).toBe(201);
    const read = async () =>
      (
        await (
          await shop.http('/social-comments/' + id + '/discussions')
        ).json()
      ).rows;
    const send = (patch: object, secret = 'local-tiktok') => {
      const body = JSON.stringify({
        client_key: 'test-app',
        user_openid: account,
        event: 'comment.update',
        create_time: timestamp,
        content: JSON.stringify({
          ...comment,
          comment_type: 'comment',
          comment_action: 'insert',
          timestamp,
          ...patch,
        }),
      });
      const signature = createHmac('sha256', secret)
        .update(timestamp + '.' + body)
        .digest('hex');
      return request(inbox.base + '/public/automations/tiktok-business', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'tiktok-signature': 't=' + timestamp + ',s=' + signature,
        },
        body,
      });
    };
    const next = () => jobs.nextAutomationRun({ integrationId: id });
    return { shop, id, account, read, send, next, sends };
  }
  it('remembers a public TikTok automation denial before the first inbox visit', async () => {
    const { shop, id, send, next, sends } = await tiktokRule('Denied');
    expect((await send({})).ok).toBe(true);
    const runId = await next();
    expect(runId).toBeTruthy();
    await jobs.runAutomation({ runId: runId! });
    expect(sends).toEqual([expect.objectContaining({ text: 'Denied' })]);
    const access = await shop.http('/social-comments/' + id + '/capabilities');
    expect(await access.json()).toMatchObject({
      read: true,
      manage: false,
      reason: 'missing_consent',
    });
  });
  it('skips a queued public TikTok reply after a manual write confirms missing management consent', async () => {
    const { shop, id, read, send, next, sends } = await tiktokRule();
    expect(await read()).toEqual([]);
    expect((await send({})).ok).toBe(true);
    const runId = await next();
    expect(runId).toBeTruthy();
    const denied = await shop.http('/social-comments/' + id + '/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        key: randomUUID(),
        postId: '900',
        targetId: '901',
        text: 'Denied',
      }),
    });
    expect(denied.status).toBe(422);
    await jobs.runAutomation({ runId: runId! });
    expect(sends).toEqual([expect.objectContaining({ text: 'Denied' })]);
    expect(
      (await read()).find((r: any) => r.id === '901').root.run.public
    ).toMatchObject({
      status: 'skipped',
      reason: 'permission',
    });
  });
  it('enables only public TikTok Business rules and sends once on a verified top-level visitor insert', async () => {
    const { account, read, send, next, sends } = await tiktokRule();
    expect(await read()).toEqual([]);
    expect((await send({}, 'wrong')).ok).toBe(false);
    await send({
      comment_type: 'reply',
      comment_id: '911',
      parent_comment_id: '901',
    });
    await send({ comment_id: '912', unique_identifier: account });
    await send({ comment_id: '913', comment_action: 'set_to_hidden' });
    expect(await next()).toBeNull();
    expect((await send({})).ok).toBe(true);
    await send({});
    const runId = await next();
    expect(runId).toBeTruthy();
    await jobs.runAutomation({ runId: runId! });
    await send({});
    expect(await next()).toBeNull();
    expect(sends).toEqual([
      {
        business_id: account,
        comment_id: '901',
        video_id: '900',
        text: 'We deliver',
      },
    ]);
    expect((await read()).find((r: any) => r.id === '901').root.run).toEqual({
      rule: 'Shipping rates',
      public: { status: 'sent', at: expect.any(String) },
    });
  });
  it('only links the confirmed outbound message under the current grant and keeps private content and unread state in Messages', async () => {
    const shop = await shopWithRule(true);
    await inbox.deliver(
      {
        object: 'instagram',
        entry: [
          {
            id: shop.account,
            messaging: [
              {
                sender: { id: '99' },
                recipient: { id: shop.account },
                timestamp: Date.now() - 1000,
                message: { mid: 'before', text: 'Confidential inquiry' },
              },
            ],
          },
        ],
      },
      'instagram-standalone',
      'local-rule'
    );
    const list = async () =>
      (await shop.get('conversations?integrationId=' + shop.id))
        .conversations[0];
    const before = await list();
    expect(before.unreadCount).toBe(1);
    await shop.sign();
    await jobs.runAutomation({ runId: (await shop.next())! });
    const visible = await shop.read();
    expect(JSON.stringify(visible)).not.toMatch(
      /Private quote|Confidential inquiry|private-mid/
    );
    const run = visible.rows[0].root.run;
    expect(run.private).toMatchObject({ status: 'sent' });
    expect(run.conversation).toEqual({ integrationId: shop.id, id: before.id });
    const stale =
      '/direct-messages/conversations/' +
      run.conversation.id +
      '/messages?integrationId=' +
      shop.id;
    expect((await shop.http(stale)).ok).toBe(true);
    expect((await list()).unreadCount).toBe(1);
    await inbox.db.directMessageCapability.update({
      where: { integrationId: shop.id },
      data: { status: 'missing_consent' },
    });
    const after = (await shop.read()).rows[0].root.run;
    expect(after.private).toEqual(run.private);
    expect(after.conversation).toBeUndefined();
    expect((await shop.http(stale)).status).toBe(404);
  });
  it('permits a manual reply while queued and only attributes public sends with matching receipts', async () => {
    const shop = await shopWithRule();
    await shop.sign();
    const sent = await shop.http(shop.path + 'send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        postId: '90',
        targetId: '91',
        text: 'Personal response',
        key: randomUUID(),
      }),
    });
    expect(await sent.json()).toEqual({ status: 'confirmed', id: '93' });
    await jobs.runAutomation({ runId: (await shop.next())! });
    for (const id of ['92', '94'])
      await shop.sign({
        id,
        from: { id: shop.account },
        parent_id: '91',
        text: 'We deliver',
      });
    expect(await shop.next()).toBeNull();
    for (const origin of ['manual', 'automated']) {
      const { rows, total } = await shop.read('discussions?origin=' + origin);
      expect(total).toBe(1);
      expect(rows[0].replies.find((r: any) => r.id === '93').origin).toBe(
        'manual'
      );
      expect(rows[0].replies.find((r: any) => r.id === '92').origin).toBe(
        'automated'
      );
      expect(
        rows[0].replies.find((r: any) => r.id === '94').origin
      ).toBeUndefined();
    }
    expect(
      (await shop.read('posts?automation=private_failed&origin=manual')).total
    ).toBe(1);
  });
  it.runIf(!!process.env.CHROME_PATH)(
    'renders a translated action filter and the completed decision next to the original in both views',
    async () => {
      const shop = await shopWithRule();
      await shop.sign();
      await jobs.runAutomation({ runId: (await shop.next())! });
      const { browser, page } = await openComments(inbox, shop, 'zh');
      try {
        await page
          .getByRole('button', { name: /Shipping/ })
          .first()
          .click();
        await page.getByText('查看运行详情', { exact: true }).click();
        const run = page.getByRole('dialog', { name: '查看运行详情' });
        expect(await run.innerText()).toContain('平台拒绝了请求');
        expect(await run.locator('time').count()).toBe(2);
        await run.getByRole('button', { name: '关闭' }).click();
        await run.waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: '筛选', exact: true }).click();
        await page
          .getByLabel('评论触发自动化结果')
          .selectOption({ label: '私信失败' });
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '应用', exact: true })
          .click();
        await page
          .getByRole('button', { name: /Shipping/ })
          .first()
          .waitFor();
        await page.getByRole('button', { name: '按帖', exact: true }).click();
        await page
          .getByRole('button', { name: '查看同帖评论' })
          .first()
          .click();
        await page.getByText('查看运行详情', { exact: true }).first().waitFor();
      } finally {
        await browser.close();
      }
    },
    60000
  );
  it('publishes a live outcome and confirms public reply history without waiting for another delivery', async () => {
    const shop = await shopWithRule();
    await shop.sign();
    const before = await shop.read();
    await jobs.runAutomation({ runId: (await shop.next())! });
    const after = await shop.read(
      'discussions?generation=' + before.generation
    );
    expect(BigInt(after.version)).toBeGreaterThan(BigInt(before.version));
    expect(after.rows[0]).toMatchObject({
      replyStatus: 'answered',
      replies: [
        {
          id: '92',
          origin: 'automated',
          text: 'We deliver',
          publishedAt: new Date(
            Date.parse(shop.comment.timestamp) + 1000
          ).toISOString(),
        },
      ],
    });
    expect((await shop.read('posts?automation=private_failed')).total).toBe(1);
    expect((await shop.read('posts?automation=public_failed')).total).toBe(0);
  });
  it('reports a live outcome after the worker exhausts retries without proving either action was sent', async () => {
    const shop = await shopWithRule();
    await shop.sign();
    const before = await shop.read();
    await jobs.failAutomationRun({
      runId: (await shop.next())!,
      reason: 'The automation could not run, please try again later',
    });
    for (const filter of ['public_failed', 'private_failed']) {
      const page = await shop.read('discussions?automation=' + filter);
      expect(page.rows[0]?.root.run).toMatchObject({
        public: {
          status: 'failed',
          reason: 'interrupted',
          at: expect.any(String),
        },
        private: {
          status: 'failed',
          reason: 'interrupted',
          at: expect.any(String),
        },
      });
      expect(BigInt(page.version)).toBeGreaterThan(BigInt(before.version));
    }
    expect(shop.sends).toHaveLength(0);
  });
  it('reveals no inferred success or private link for a legacy run outside the most recent fifty, including on demand', async () => {
    const shop = await shopWithRule();
    const [rule] = await (await shop.http('/automations')).json();
    const row = {
      organizationId: shop.organization.id,
      automationId: rule.id,
      integrationId: shop.id,
      platform: 'instagram-standalone',
      accountId: shop.account,
      releaseId: '90',
      eventId: '91',
      status: 'SENT' as const,
      senderId: '99',
      text: 'Shipping?',
      replyId: 'sent',
      messageId: null,
    };
    await inbox.db.automationRun.createMany({
      data: [
        { ...row, createdAt: new Date(Date.now() - 100000) },
        ...Array.from({ length: 60 }, (_, i) => ({
          ...row,
          eventId: 'new' + i,
          senderId: 'customer' + i,
          releaseId: 'newPost' + i,
        })),
      ],
    });
    const unknown = {
      rule: 'Delivery questions',
      public: { status: 'unknown' },
      private: { status: 'unknown' },
    };
    expect((await shop.read()).rows[0].root.run).toEqual(unknown);
    shop.delivery.subscribed = false;
    await shop.read('capabilities');
    const current = await shop.read();
    expect(current.access.mode).toBe('on-demand');
    expect(current.rows[0].root.run).toEqual(unknown);
    await shop.sign();
    expect(await shop.next()).toBeNull();
  });
  it('provides a live outcome of skipped for locally confirmed removal, without sending after deletion', async () => {
    const shop = await shopWithRule();
    await shop.sign();
    await shop.sign({ verb: 'delete' });
    await jobs.runAutomation({ runId: (await shop.next())! });
    expect(shop.sends).toEqual([]);
    expect(
      (await (await shop.http('/automations')).json())[0].stats.skipped
    ).toBe(1);
  });
  it('attributes only confirmed TikTok receipts in Messages, independent of the sending switch', async () => {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'tt-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'tt-secret');
    const shop = await inbox.workspace();
    const organizationId = shop.organization.id;
    const accountId = randomUUID(),
      platform = 'tiktok-business';
    const integrationId = await shop.channel(accountId, platform);
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: {
        grants: ['message.list.read', 'user.account.type'],
        tiktokEligible: true,
        tiktokAppId: 'tt-app',
      },
    });
    const rule = await inbox.db.automation.create({
      data: { name: 'Winter sale', platform, organizationId, data: '{}' },
    });
    await inbox.db.automationRun.create({
      data: {
        organizationId,
        automationId: rule.id,
        integrationId,
        platform,
        accountId,
        releaseId: '43',
        eventId: '44',
        senderId: 'visitor',
        text: 'Shipping?',
        status: 'SENT',
        messageId: 'confirmed',
        recipientId: 'buyer',
      },
    });
    for (const message_id of ['unlinked', 'confirmed']) {
      const body = JSON.stringify({
        client_key: 'tt-app',
        event: 'im_send_msg',
        user_openid: accountId,
        content: JSON.stringify({
          from_user: { id: accountId, role: 'business_account' },
          to_user: { id: 'buyer', role: 'personal_account' },
          conversation_id: 'conversation',
          message_id,
          timestamp: Date.now(),
          type: 'text',
          text: { body: 'Offer' },
        }),
      });
      const t = Math.floor(Date.now() / 1000);
      const signature = createHmac('sha256', 'tt-secret')
        .update(t + '.' + body)
        .digest('hex');
      expect(
        (
          await shop.http('/public/automations/tiktok-business', {
            method: 'POST',
            body,
            headers: {
              'content-type': 'application/json',
              'tiktok-signature': 't=' + t + ',s=' + signature,
            },
          })
        ).status
      ).toBe(200);
    }
    const query = '?integrationId=' + integrationId;
    const [row] = (await shop.get('conversations' + query)).conversations;
    const { messages } = await shop.get(
      'conversations/' + row.id + '/messages' + query
    );
    expect(
      messages.filter((m: any) => m.origin === 'commentAutomation')
    ).toMatchObject([{ ruleName: 'Winter sale' }]);
    expect(messages).toHaveLength(2);
  });
});
