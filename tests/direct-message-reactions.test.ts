import { createHmac } from 'node:crypto';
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
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';

const now = Date.parse('2026-12-13T09:42:00.000Z');
const person = '19099';

describe.skipIf(!dmDatabase)('Message reactions', () => {
  let inbox: InboxHarness;
  const graph = vi.fn<typeof fetch>();
  beforeAll(async () => {
    inbox = await startInbox({ providers: [EncryptionService] });
  });
  beforeEach(() => {
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'reactions-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'reactions-secret');
    vi.stubGlobal('fetch', graph);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
    graph.mockReset();
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await inbox.close();
    vi.unstubAllEnvs();
  });

  async function meta(account: string, platform = 'facebook') {
    const shop = await inbox.workspace();
    const integrationId = await shop.channel(account, platform);
    if (platform !== 'facebook') {
      vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
      await inbox.db.integration.update({
        where: { id: integrationId },
        data: {
          token: platform === 'instagram' ? 'page___other' : 'synthetic-token',
          directMessageCapability: {
            update: {
              grants:
                platform === 'instagram'
                  ? ['instagram_manage_messages', 'pages_manage_metadata']
                  : ['instagram_business_manage_messages'],
            },
          },
        },
      });
    }
    const query = '?integrationId=' + integrationId;
    const fromCustomer = {
      sender: { id: person },
      recipient: { id: account },
      timestamp: now - 1000,
    };
    const deliver = async (...messaging: object[]) => {
      const res = await inbox.deliver(
        {
          object: platform === 'facebook' ? 'page' : 'instagram',
          entry: [{ id: account, messaging }],
        },
        platform,
        platform === 'instagram-standalone'
          ? 'local-instagram'
          : 'local-facebook'
      );
      expect(res.status).toBe(200);
    };
    await deliver({
      ...fromCustomer,
      message: { mid: 'mid.1', text: 'Open today?' },
    });
    const [conversationRow] = (await shop.get('conversations' + query))
      .conversations;
    const history = (cursor = '') =>
      shop.get(
        'conversations/' + conversationRow.id + '/messages' + query + cursor
      );
    return {
      shop,
      integrationId,
      deliver,
      conversationRow,
      fromCustomer,
      history,
    };
  }

  it('refreshes only the reacted-to older bubble without reopening or reordering a conversation', async () => {
    const {
      shop,
      integrationId,
      conversationRow,
      fromCustomer,
      history,
      deliver,
    } = await meta('19001');
    const [target] = (await history()).messages;
    await deliver(
      ...Array.from({ length: 20 }, (_, index) => ({
        ...fromCustomer,
        timestamp: now - 900 + index,
        message: { mid: 'newer.' + index, text: 'Details ' + index },
      }))
    );
    const before = await history();
    expect(before.messages).toHaveLength(20);
    await deliver({
      ...fromCustomer,
      timestamp: now,
      reaction: {
        mid: 'mid.1',
        action: 'react',
        emoji: '😍',
        reaction: 'love',
      },
    });
    const update = await shop.get(
      'conversations/changes?' +
        new URLSearchParams({
          integrationId,
          conversationId: conversationRow.id,
          sinceVersion: before.version,
          checkpoint: before.checkpoint,
        })
    );
    expect(update.messages).toMatchObject([
      { id: target.id, reactions: [{ actor: 'correspondent', emoji: '😍' }] },
    ]);
    expect(
      (await history('&before=' + encodeURIComponent(before.before))).messages
    ).toEqual(update.messages);
    const after = await history();
    expect(after.messages).toEqual(before.messages);
    expect(after.conversation).toEqual(before.conversation);
    expect(after.eligibility).toEqual(before.eligibility);
    expect(graph).not.toHaveBeenCalled();
  });

  it('retains removals through stale redeliveries and keeps the two actors independent', async () => {
    const { fromCustomer, deliver, history } = await meta('19002');
    const reaction = { mid: 'mid.1', action: 'react', emoji: '👍' };
    const original = { ...fromCustomer, timestamp: now - 70, reaction };
    const echo = {
      sender: fromCustomer.recipient,
      recipient: fromCustomer.sender,
      timestamp: now - 60,
      reaction,
    };
    const removal = {
      ...original,
      timestamp: now - 40,
      reaction: { ...reaction, action: 'unreact' },
    };
    await deliver(original, echo, removal);
    const removed = await history();
    expect(removed.messages).toMatchObject([
      { reactions: [{ actor: 'merchant', emoji: '👍' }] },
    ]);
    await deliver(
      original,
      echo,
      removal,
      { ...original, timestamp: now - 40 },
      original
    );
    expect((await history()).messages).toEqual(removed.messages);
    await deliver({ ...original, timestamp: now });
    expect((await history()).messages[0].reactions).toEqual([
      { actor: 'merchant', emoji: '👍', aiEmojiUrl: null },
      { actor: 'correspondent', emoji: '👍', aiEmojiUrl: null },
    ]);
  });

  async function tiktok(accountId: string) {
    const shop = await inbox.workspace();
    const integrationId = await shop.channel(accountId, 'tiktok-business');
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: {
        tiktokAppId: 'reactions-app',
        tiktokEligible: true,
        grants: ['message.list.read', 'user.account.type', 'message.list.send'],
      },
    });
    const deliver = async (...items: object[]) => {
      const body = JSON.stringify(
        items.map((message) => ({
          client_key: 'reactions-app',
          user_openid: accountId,
          event: 'im_receive_msg',
          content: JSON.stringify({
            message_id: 'event',
            conversation_id: 'conversation',
            from_user: { id: person, role: 'personal_account' },
            to_user: { id: accountId, role: 'business_account' },
            type: 'reaction',
            timestamp: now,
            ...message,
          }),
        }))
      );
      const time = Math.floor(now / 1000);
      const signature = createHmac('sha256', 'reactions-secret')
        .update(time + '.' + body)
        .digest('hex');
      const response = await shop.http('/public/automations/tiktok-business', {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'tiktok-signature': 't=' + time + ',s=' + signature,
        },
      });
      expect(response.status).toBe(200);
    };
    await deliver({
      type: 'text',
      message_id: 'target',
      text: { body: 'Any stock?' },
      timestamp: now - 1000,
    });
    const [conversationRow] = (
      await shop.get('conversations?integrationId=' + integrationId)
    ).conversations;
    const history = () =>
      shop.get(
        'conversations/' +
          conversationRow.id +
          '/messages?integrationId=' +
          integrationId
      );
    return { shop, integrationId, conversationRow, deliver, history };
  }

  it('shows signed TikTok emoji and AI emoji on their original message only, keeping the same quota', async () => {
    const { deliver, history } = await tiktok('business-19003');
    const before = await history();
    const aiEmojiUrl =
      'https://p16.tiktokcdn.com/emoji/a.png?x-expires=1945835639';
    const add = {
      operation: 'ADD',
      type: 'EMOJI',
      emoji: '👏',
      unique_identifier: person,
      timestamp: now - 2,
      original_msg_id: 'target',
    };
    const ai = {
      ...add,
      type: 'AI_EMOJI',
      emoji: undefined,
      ai_emoji_url: aiEmojiUrl,
      timestamp: now - 1,
    };
    await deliver(
      {
        reaction: [
          add,
          ai,
          { ...ai, ai_emoji_url: 'https://example.org/private' },
        ],
      },
      { reaction: [add] },
      { conversation_id: 'other', reaction: [{ ...add, emoji: '😁' }] },
      { reaction: [{ ...add, unique_identifier: 'other', emoji: '🤯' }] }
    );
    const after = await history();
    expect(after.messages).toMatchObject([
      {
        text: 'Any stock?',
        reactions: [
          { actor: 'correspondent', emoji: '👏' },
          { actor: 'correspondent', aiEmojiUrl },
        ],
      },
    ]);
    expect(before.remainingQuota).toBe(10);
    expect(after.remainingQuota).toEqual(before.remainingQuota);
    expect(after.conversation).toEqual(before.conversation);
    await deliver({
      reaction: [{ ...add, operation: 'REMOVE', timestamp: now }, add],
    });
    expect((await history()).messages).toMatchObject([
      { reactions: [{ actor: 'correspondent', aiEmojiUrl }] },
    ]);
    expect(graph).not.toHaveBeenCalled();
  });

  function request(
    {
      shop,
      conversationRow,
      integrationId,
    }: Pick<
      Awaited<ReturnType<typeof meta>>,
      'shop' | 'conversationRow' | 'integrationId'
    >,
    messageId: string,
    operation = 'add',
    extra: object = {}
  ) {
    return shop.http(
      '/direct-messages/conversations/' +
        conversationRow.id +
        '/reactions?integrationId=' +
        integrationId,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messageId, emoji: '👍', operation, ...extra }),
      }
    );
  }

  it.each(['facebook', 'instagram', 'instagram-standalone'])(
    'adds and removes one merchant reaction via %s without sending a message',
    async (platform) => {
      const account = '1901' + platform.length;
      const test = await meta(account, platform);
      const before = await test.history();
      const [{ id }] = before.messages;
      graph.mockImplementation(async () =>
        Response.json({ recipient_id: person })
      );
      const added = await request(test, id);
      expect(added.status).toBe(200);
      const active = await added.json();
      expect(active.message).toMatchObject({
        id,
        reactions: [{ actor: 'merchant', emoji: '👍' }],
      });
      expect((await test.history()).messages).toEqual([active.message]);
      expect((await request(test, id)).status).toBe(200);
      expect(graph).toHaveBeenCalledTimes(1);
      vi.setSystemTime(now + 20);
      const removed = await request(test, id, 'remove');
      expect(removed.status).toBe(200);
      expect((await removed.json()).message).toMatchObject({
        id,
        reactions: [],
      });
      expect(graph).toHaveBeenCalledTimes(2);
      for (const [index, [url, init]] of graph.mock.calls.entries()) {
        const host =
          platform === 'instagram-standalone'
            ? 'graph.instagram.com'
            : 'graph.facebook.com';
        expect(url).toBe(
          'https://' +
            host +
            '/v27.0/' +
            (platform === 'instagram' ? 'me' : account) +
            '/messages'
        );
        expect(init).toMatchObject({
          method: 'POST',
          headers: {
            Authorization:
              'Bearer ' +
              (platform === 'instagram' ? 'page' : 'synthetic-token'),
          },
        });
        expect(JSON.parse(String(init.body))).toEqual({
          recipient: { id: person },
          sender_action: index ? 'unreact' : 'react',
          payload: { message_id: 'mid.1', ...(!index && { reaction: '👍' }) },
        });
      }
      const after = await test.history();
      expect(after.messages).toMatchObject([{ id, reactions: [] }]);
      expect(after.conversation).toEqual(before.conversation);
      expect(after.eligibility).toEqual(before.eligibility);
    }
  );

  it('only enables an eligible platform-backed inbound target and rejects stale, forged and cross-workspace actions', async () => {
    const test = await meta('19004');
    const {
      shop,
      integrationId,
      conversationRow,
      fromCustomer,
      deliver,
      history,
    } = test;
    await deliver(
      {
        ...fromCustomer,
        timestamp: now - 900,
        message: { text: 'No provider ID' },
      },
      {
        ...fromCustomer,
        timestamp: now - 800,
        postback: { mid: 'click', title: 'Open', payload: 'button' },
      },
      {
        ...fromCustomer,
        timestamp: now - 600,
        message: { mid: 'unsupported', is_unsupported: true },
      },
      {
        sender: fromCustomer.recipient,
        recipient: fromCustomer.sender,
        timestamp: now - 500,
        message: { mid: 'reply', is_echo: true, text: 'Yes' },
      },
      {
        ...fromCustomer,
        sender: { id: '19098' },
        timestamp: now - 100,
        message: { mid: 'unrelated', text: 'Other conversation' },
      }
    );
    const before = await history();
    const [target, ...blocked] = before.messages;
    const outsider = await inbox.workspace();
    const other = await meta('19005');
    const [foreign] = (await other.history()).messages;
    const tiktokShop = await tiktok('business-19006');
    const tik = await tiktokShop.history();
    const { conversations } = await shop.get(
      'conversations?integrationId=' + integrationId
    );
    const second = conversations.find(
      (item: any) => item.id !== conversationRow.id
    );
    expect((await request({ ...test, shop: outsider }, target.id)).status).toBe(
      404
    );
    expect((await request(test, foreign.id)).status).toBe(404);
    expect(
      (await request({ ...test, conversationRow: second }, target.id)).status
    ).toBe(404);
    for (const message of blocked)
      expect((await request(test, message.id)).status).toBe(404);
    for (const extra of [
      { tag: 'HUMAN_AGENT' },
      { recipientId: '19098' },
      { emoji: 'custom' },
      { operation: 'invalid' },
    ])
      expect((await request(test, target.id, 'add', extra)).status).toBe(400);
    expect((await request(tiktokShop, tik.messages[0].id)).ok).toBe(false);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    expect((await request(test, target.id)).status).toBe(403);
    const staged = await history();
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.setSystemTime(now - 100 + 86400000);
    const expired = await request(test, target.id);
    expect(expired.status).toBe(409);
    expect(await expired.json()).toMatchObject({ reason: 'expired' });
    vi.setSystemTime(now);
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: { grants: [] },
    });
    expect((await request(test, target.id)).status).toBe(403);
    const revoked = await history();
    expect(revoked.messages).toEqual(before.messages);
    expect(graph).not.toHaveBeenCalled();
    expect(before.capabilities.reactions).toBe(true);
    expect(target.reactionTarget).toBe(true);
    expect(blocked.map((item: any) => item.reactionTarget)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(
      [staged, tik, revoked].map((data) => data.capabilities.reactions)
    ).toEqual([false, false, false]);
  });

  it('replaces an edited Meta reaction and honors an unreact without the old emoji', async () => {
    const { deliver, history, fromCustomer } = await meta(
      '19007',
      'instagram-standalone'
    );
    const react = (at: number, emoji?: string) => ({
      ...fromCustomer,
      timestamp: now + at,
      reaction: { mid: 'mid.1', action: emoji ? 'react' : 'unreact', emoji },
    });
    await deliver(react(-80, '💚'), react(-60, '❤️'));
    expect((await history()).messages[0].reactions).toMatchObject([
      { actor: 'correspondent', emoji: '❤️' },
    ]);
    await deliver(react(-20), react(-40, '😎'), react(-80, '💚'));
    expect((await history()).messages[0].reactions).toEqual([]);
    await deliver(react(0, '👍'));
    expect((await history()).messages[0].reactions).toMatchObject([
      { actor: 'correspondent', emoji: '👍' },
    ]);
  });

  it.each([true, false])(
    'keeps a reaction before the send response (echo first %s)',
    async (echo) => {
      const {
        shop,
        conversationRow,
        integrationId,
        deliver,
        fromCustomer,
        history,
      } = await meta(echo ? '19008' : '19129');
      graph.mockImplementationOnce(async () => {
        if (echo)
          await deliver({
            sender: fromCustomer.recipient,
            recipient: fromCustomer.sender,
            timestamp: now,
            message: { mid: 'm.echo', text: 'Yes', is_echo: true },
          });
        await deliver({
          ...fromCustomer,
          timestamp: now + 1,
          reaction: { mid: 'm.echo', action: 'react', emoji: '💚' },
        });
        return Response.json({ recipient_id: person, message_id: 'm.echo' });
      });
      const response = await shop.http(
        '/direct-messages/conversations/' +
          conversationRow.id +
          '/messages?integrationId=' +
          integrationId,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: 'Yes',
            clientIdempotencyKey: 'reaction-echo',
          }),
        }
      );
      expect(response.status).toBe(200);
      const { message } = await response.json();
      expect((await history()).messages).toMatchObject([
        { text: 'Open today?' },
        {
          id: message.id,
          text: 'Yes',
          reactions: [{ actor: 'correspondent', emoji: '💚' }],
        },
      ]);
      expect(message.reactions).toMatchObject([
        { actor: 'correspondent', emoji: '💚' },
      ]);
    }
  );

  it('applies a signed reaction even when its target comes later in the same batch', async () => {
    const { deliver, history, fromCustomer } = await meta('19009');
    await deliver(
      {
        ...fromCustomer,
        timestamp: now,
        reaction: { mid: 'later', action: 'react', emoji: '😄' },
      },
      {
        ...fromCustomer,
        timestamp: now - 50,
        message: { mid: 'later', text: 'One more thing' },
      },
      {
        ...fromCustomer,
        sender: { id: '19098' },
        timestamp: now + 2,
        reaction: { mid: 'later', action: 'react', emoji: '❌' },
      }
    );
    expect((await history()).messages).toMatchObject([
      { text: 'Open today?', reactions: [] },
      {
        text: 'One more thing',
        reactions: [{ actor: 'correspondent', emoji: '😄' }],
      },
    ]);
  });

  it('applies pending reactions across deliveries, preserving an early removal against replay', async () => {
    const { deliver, history, fromCustomer } = await meta('19128');
    const react = (mid: string) => ({
      ...fromCustomer,
      timestamp: now - 20,
      reaction: { mid, action: 'react', emoji: '😄' },
    });
    await deliver(react('add'), {
      ...fromCustomer,
      timestamp: now,
      reaction: { mid: 'removed', action: 'unreact' },
    });
    await deliver(react('removed'));
    expect((await history()).messages).toHaveLength(1);
    await deliver(
      ...['add', 'removed'].map((mid, i) => ({
        ...fromCustomer,
        timestamp: now - 50 + i,
        message: { mid, text: mid },
      }))
    );
    await deliver(react('removed'));
    expect((await history()).messages).toMatchObject([
      { text: 'Open today?' },
      { text: 'add', reactions: [{ actor: 'correspondent', emoji: '😄' }] },
      { text: 'removed', reactions: [] },
    ]);
  });

  it('never uses a Human Agent extension for a reaction', async () => {
    vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', '1');
    const test = await meta('19010');
    await inbox.db.directMessageCapability.update({
      where: { integrationId: test.integrationId },
      data: { humanAgentApproved: true, humanAgentEnabled: true },
    });
    vi.setSystemTime(now + 86400000);
    const before = await test.history();
    expect(before.eligibility).toMatchObject({
      allowed: true,
      source: 'human_agent',
    });
    const response = await request(test, before.messages[0].id);
    expect(response.status).toBe(403);
    expect(before.capabilities.reactions).toBe(false);
    expect((await test.history()).messages).toEqual(before.messages);
    expect(graph).not.toHaveBeenCalled();
  });
});
