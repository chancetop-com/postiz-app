import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { AutomationActivity } from '@gitroom/orchestrator/activities/automation.activity';

const when = Date.parse('2026-10-01T05:00:00Z');

describe.skipIf(!dmDatabase)(
  'Comment replies and Messenger interactions',
  () => {
    let inbox: InboxHarness;
    let remote: ReturnType<typeof vi.fn>;
    beforeAll(async () => {
      inbox = await startInbox({
        providers: [AutomationActivity, EncryptionService],
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', undefined);
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
      vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', undefined);
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    });
    afterAll(async () => {
      await inbox.close();
      vi.unstubAllEnvs();
    });

    async function page(id: string) {
      remote = vi.fn(async () => {
        throw Error('Unexpected platform call');
      });
      vi.stubGlobal('fetch', remote);
      const shop = await inbox.workspace();
      const integrationId = await shop.channel(id);
      const query = '?integrationId=' + integrationId;
      const event = {
        sender: { id: '13001' },
        recipient: { id },
        timestamp: when,
      };
      const send = async (...messaging: unknown[]) => {
        const res = await inbox.deliver({
          object: 'page',
          entry: [{ id, messaging }],
        });
        expect(res.status).toBe(200);
      };
      const list = async () =>
        (await shop.get('conversations' + query)).conversations;
      const history = async (conversation: string) =>
        (await shop.get('conversations/' + conversation + '/messages' + query))
          .messages;
      return { shop, integrationId, event, send, list, history };
    }

    it('shows different clicks with the same title once each without opening the window', async () => {
      const { event, send, list, history } = await page('13002');
      const click = (payload: string) => ({
        ...event,
        postback: { title: 'More', payload },
      });
      const first = click('details');
      const second = click('stock');
      const withId = {
        ...event,
        postback: { title: 'Other', mid: 'm.button' },
      };
      await send(first, second, withId);
      await send(first, second, { ...withId, timestamp: when + 100 });
      expect(await list()).toMatchObject([
        {
          unreadCount: 3,
          latestAction: null,
          latestActionAt: null,
          firstInboundAt: null,
        },
      ]);
      const messages = await history((await list())[0].id);
      expect(messages).toHaveLength(3);
      expect(messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'postback',
            text: 'More',
            postbackPayload: 'details',
          }),
          expect.objectContaining({
            type: 'postback',
            text: 'More',
            postbackPayload: 'stock',
          }),
          expect.objectContaining({
            type: 'postback',
            text: 'Other',
            postbackPayload: null,
          }),
        ])
      );
      expect(remote).not.toHaveBeenCalled();
    });

    it('advances eligibility only on a signed conversation-entry CTA, never a label or an open', async () => {
      const { event, send, list, history } = await page('13003');
      const referral = {
        type: 'OPEN_THREAD',
        source: 'SHORTLINK',
        ref: 'shop',
      };
      const postback = { title: 'Get Started', payload: 'GET_STARTED' };
      await send(
        { ...event, referral },
        { ...event, optin: {} },
        { ...event, read: {} }
      );
      expect(await list()).toEqual([]);
      await send({ ...event, timestamp: when + 200, postback });
      expect(await list()).toMatchObject([{ latestActionAt: null }]);
      const entry = {
        ...event,
        postback: { ...postback, payload: 'start.Shop', referral },
      };
      await send(entry, entry);
      await send({ ...entry, timestamp: when - 100 });
      const [row] = await list();
      expect(row).toMatchObject({
        latestAction: 'getStarted',
        latestActionAt: new Date(when).toISOString(),
        firstInboundAt: null,
        unreadCount: 3,
      });
      expect(await history(row.id)).toMatchObject([
        { text: 'Get Started', type: 'postback' },
        {
          text: 'Get Started',
          type: 'postback',
          postbackPayload: 'start.Shop',
        },
        {
          text: 'Get Started',
          type: 'postback',
          postbackPayload: 'GET_STARTED',
        },
      ]);
      expect(remote).not.toHaveBeenCalled();
    });

    it('normalizes a signed messaging_postbacks field and the equivalent messaging event to the same occurrence', async () => {
      const id = '13013';
      const { event, send, list, history } = await page(id);
      const postback = {
        title: 'Get Started',
        payload: 'start',
        referral: { source: 'SHORTLINK', type: 'OPEN_THREAD', ref: 'shop' },
      };
      const value = { ...event, timestamp: String(when / 1000), postback };
      const callback = {
        object: 'page',
        entry: [{ id, changes: [{ field: 'messaging_postbacks', value }] }],
      };
      expect((await inbox.deliver(callback)).status).toBe(200);
      expect(await list()).toMatchObject([
        {
          latestAction: 'getStarted',
          latestActionAt: new Date(when).toISOString(),
        },
      ]);
      await send({ ...event, postback });
      expect(await history((await list())[0].id)).toMatchObject([
        { text: 'Get Started' },
      ]);
      expect(remote).not.toHaveBeenCalled();
    });

    it('keeps the delivered quick reply and its separate payload when a plain copy arrived first', async () => {
      const { event, send, list, history } = await page('13004');
      const message = { mid: 'm.quick', text: 'By Friday' };
      await send({ ...event, message });
      const reply = {
        ...event,
        message: { ...message, quick_reply: { payload: 'DATE_5' } },
      };
      await send(reply, reply);
      const [row] = await list();
      expect(row).toMatchObject({
        unreadCount: 1,
        latestAction: 'message',
        latestActionAt: new Date(when).toISOString(),
      });
      expect(await history(row.id)).toMatchObject([
        { type: 'text', text: 'By Friday', postbackPayload: 'DATE_5' },
      ]);
      expect(remote).not.toHaveBeenCalled();
    });

    async function commentRule(pageId: string) {
      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'local-verify');
      const account = await page(pageId);
      const { shop, integrationId } = account;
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
          name: 'Stock updates',
          channels: [integrationId],
          platform: 'facebook',
          organizationId,
          data: JSON.stringify({
            trigger: { match: 'any' },
            reply: ['Thanks!'],
            dm: ['In stock'],
          }),
        },
      });
      const run = (eventId: string, receipt = false) =>
        inbox.db.automationRun.create({
          data: {
            organizationId,
            integrationId,
            automationId: rule.id,
            platform: 'facebook',
            accountId: pageId,
            eventId,
            releaseId: '1_' + eventId,
            text: 'Sizes?',
            senderId: '130000',
            ...(receipt && {
              status: 'SENT',
              messageId: 'm.shop',
              recipientId: '13001',
            }),
          },
        });
      const echo = (mid: string) => ({
        timestamp: when,
        sender: { id: pageId },
        recipient: account.event.sender,
        message: { mid, is_echo: true, text: 'In stock' },
      });
      return { ...account, rule, run, echo };
    }

    function platform(
      beforeReceipt?: () => Promise<void>,
      age: number | null = 1000,
      onPublicReply?: () => void
    ) {
      const publicReplies: unknown[] = [];
      const privateReplies: unknown[] = [];
      remote.mockImplementation(async (input: string, init?: RequestInit) => {
        const { hostname, pathname } = new URL(input);
        if (hostname !== 'graph.facebook.com')
          throw Error('Unexpected platform');
        if (pathname.endsWith('/comments')) {
          publicReplies.push(JSON.parse(String(init?.body)));
          onPublicReply?.();
          return Response.json({ id: 'comment-reply' });
        }
        if (pathname.endsWith('/me/messages')) {
          privateReplies.push(JSON.parse(String(init?.body)));
          await beforeReceipt?.();
          return Response.json({ message_id: 'm.shop', recipient_id: '13001' });
        }
        return Response.json({
          created_time:
            age === null ? undefined : new Date(Date.now() - age).toISOString(),
          from: { id: '130000' },
        });
      });
      return { publicReplies, privateReplies };
    }

    it.each(['before', 'after'])(
      'records one accepted comment reply when its echo arrives %s the send response',
      async (order) => {
        const { rule, run, send, echo, list, history, integrationId } =
          await commentRule(order === 'before' ? '13006' : '13007');
        vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
        vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', 'true');
        await inbox.db.directMessageCapability.update({
          where: { integrationId },
          data: { humanAgentApproved: true, humanAgentEnabled: true },
        });
        const { id: runId } = await run('51001');
        const receipt = () => send(echo('m.shop'));
        const { publicReplies, privateReplies } = platform(
          order === 'before' ? receipt : undefined
        );
        const worker = inbox.app.get(AutomationActivity);
        await worker.runAutomation({ runId });
        await worker.runAutomation({ runId });
        expect(publicReplies).toEqual([{ message: 'Thanks!' }]);
        expect(privateReplies).toEqual([
          { recipient: { comment_id: '51001' }, message: { text: 'In stock' } },
        ]);
        await inbox.db.automation.update({
          where: { id: rule.id },
          data: { name: 'Edited' },
        });
        const [row] = await list();
        expect(row).toMatchObject({
          unreadCount: 0,
          latestActionAt: null,
          firstInboundAt: null,
        });
        expect(await history(row.id)).toMatchObject([
          {
            direction: 'outbound',
            text: 'In stock',
            origin: 'commentAutomation',
            ruleName: 'Stock updates',
          },
        ]);
        await receipt();
        expect(await history(row.id)).toMatchObject([
          {
            text: 'In stock',
            origin: 'commentAutomation',
            ruleName: 'Stock updates',
          },
        ]);
      }
    );

    it('matches only this workspace’s comment send by message ID and snapshots the rule', async () => {
      const { rule, run, echo, send, list, history } = await commentRule(
        '13005'
      );
      const other = await page('13005');
      await run('50001', true);
      await send(echo('m.shop'));
      const [row] = await list();
      expect(row).toMatchObject({
        unreadCount: 0,
        latestActionAt: null,
        firstInboundAt: null,
      });
      await inbox.db.automation.update({
        where: { id: rule.id },
        data: { name: 'Changed' },
      });
      await send(echo('m.shop'), {
        ...echo('m.external'),
        timestamp: when + 1,
      });
      expect(await history(row.id)).toMatchObject([
        {
          origin: 'commentAutomation',
          ruleName: 'Stock updates',
          text: 'In stock',
          sendState: 'accepted',
        },
        { origin: null, ruleName: null, text: 'In stock' },
      ]);
      const [unrelated] = await other.list();
      expect(await other.history(unrelated.id)).toMatchObject([
        { origin: null, ruleName: null },
        { origin: null, ruleName: null },
      ]);
      expect(remote).not.toHaveBeenCalled();
    });

    it.each(['comment', 'inbox'])(
      'honors only genuine STOP via %s intake and preserves public replies',
      async (mode) => {
        const pageId = mode === 'comment' ? '13008' : '13009';
        const { run, event, send, list, history } = await commentRule(pageId);
        const worker = inbox.app.get(AutomationActivity);
        const { publicReplies, privateReplies } = platform();
        const intake = () => {
          vi.stubEnv(
            'META_WEBHOOK_VERIFY_TOKEN',
            mode === 'comment' ? 'local-verify' : undefined
          );
          vi.stubEnv('DIRECT_MESSAGES_ENABLED', mode === 'inbox' ? '1' : '0');
        };
        const process = async (eventId: string) => {
          vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'local-verify');
          vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
          const { id: runId } = await run(eventId);
          await worker.runAutomation({ runId });
        };
        const prior = await run('59000', true);
        intake();
        const stop = { ...event, message: { text: 'STOP' } };
        await send(
          { ...event, message: { text: 'stop please' } },
          { ...event, message: { text: 'SToP!' } },
          { ...event, postback: { title: 'STOP', payload: 'STOP' } },
          { ...stop, recipient: { id: '900001' } },
          {
            ...stop,
            sender: event.recipient,
            recipient: event.sender,
            message: { text: 'STOP', is_echo: true },
          },
          { ...event, message: { text: 'STOP', is_echo: 0 } }
        );
        expect(
          (
            await inbox.deliver({
              object: 'instagram',
              entry: [{ id: pageId, messaging: [stop] }],
            })
          ).status
        ).toBe(200);
        await process('59001');
        expect(privateReplies).toHaveLength(1);

        intake();
        const optOut = {
          ...event,
          timestamp: when + 2000,
          message: { mid: 'm.stop', text: ' sTOp  ' },
        };
        await send(optOut, optOut);
        // The comment log may age out before the next run.
        await inbox.db.automationRun.deleteMany({
          where: { integrationId: prior.integrationId },
        });
        await process('59002');
        expect(publicReplies).toHaveLength(2);
        expect(privateReplies).toHaveLength(1);
        const [row] = await list();
        if (mode === 'inbox') {
          expect(row).toMatchObject({
            latestAction: 'message',
            latestActionAt: new Date(when + 2000).toISOString(),
          });
          expect(
            (await history(row.id)).filter(
              (m: { text: string }) => m.text === ' sTOp  '
            )
          ).toHaveLength(1);
        } else expect(row.latestActionAt).toBeNull();
        expect(remote).toHaveBeenCalledTimes(5);
      }
    );

    it.each(['before receipt', 'after cleanup', 'after legacy cleanup'])(
      'suppresses automated private replies after log expiry when STOP arrives %s',
      async (order) => {
        const { run, event, send } = await commentRule(
          order === 'before receipt'
            ? '13013'
            : order === 'after cleanup'
            ? '13014'
            : '13015'
        );
        const stop = () =>
          send({ ...event, message: { mid: 'm.stop', text: 'STOP' } });
        const { publicReplies, privateReplies } = platform(
          order === 'before receipt' ? stop : undefined
        );
        const worker = inbox.app.get(AutomationActivity);
        const prior = order === 'after legacy cleanup';
        const { id: runId } = await run('63001', prior);
        if (!prior) await worker.runAutomation({ runId });
        const calls = prior ? 0 : 1;
        expect(privateReplies).toHaveLength(calls);
        await inbox.db.automationRun.update({
          where: { id: runId },
          data: { createdAt: new Date(Date.now() - 91 * 86400000) },
        });
        await worker.cleanupAutomationRuns();
        if (order !== 'before receipt') await stop();
        await worker.runAutomation({ runId: (await run('63002')).id });
        expect(publicReplies).toHaveLength(calls + 1);
        expect(privateReplies).toHaveLength(calls);
      }
    );

    it('honors a pre-upgrade STOP that arrived before the private receipt even after cleanup', async () => {
      const accountId = '13016';
      const { run } = await commentRule(accountId);
      const worker = inbox.app.get(AutomationActivity);
      const { publicReplies, privateReplies } = platform();
      // The old webhook recorded just the PSID when no receipt existed yet.
      await inbox.db.automationOptOut.create({
        data: {
          platform: 'facebook',
          accountId,
          senderId: '13001',
          createdAt: new Date(Date.now() - 92 * 86400000),
        },
      });
      const receipt = await run('64001', true);
      await inbox.db.automationRun.update({
        where: { id: receipt.id },
        data: { createdAt: new Date(Date.now() - 91 * 86400000) },
      });
      await worker.cleanupAutomationRuns();
      await worker.runAutomation({ runId: (await run('64002')).id });
      expect(publicReplies).toEqual([{ message: 'Thanks!' }]);
      expect(privateReplies).toEqual([]);
    });

    it('checks the comment deadline even when a retry already has a public reply', async () => {
      const { run, list } = await commentRule('13010');
      const { id: runId } = await run('61001');
      await inbox.db.automationRun.update({
        where: { id: runId },
        data: { replyId: 'public' },
      });
      const { publicReplies, privateReplies } = platform(
        undefined,
        7 * 24 * 3600000
      );
      await inbox.app.get(AutomationActivity).runAutomation({ runId });
      expect(privateReplies).toEqual([]);
      expect(publicReplies).toEqual([]);
      expect(await list()).toEqual([]);
    });

    it.each(['elapsed', 'missing'])(
      'keeps the public action when private reply time is %s at dispatch',
      async (reason) => {
        const { run, list } = await commentRule(
          reason === 'elapsed' ? '13011' : '13012'
        );
        const { id: runId } = await run('62001');
        const { publicReplies, privateReplies } = platform(
          undefined,
          reason === 'missing' ? null : 7 * 24 * 3600000 - 1,
          () => vi.setSystemTime(when + 1)
        );
        vi.setSystemTime(when);
        try {
          await inbox.app.get(AutomationActivity).runAutomation({ runId });
          expect(publicReplies).toEqual([{ message: 'Thanks!' }]);
          expect(privateReplies).toEqual([]);
          expect(await list()).toEqual([]);
        } finally {
          vi.useRealTimers();
        }
      }
    );
  }
);
