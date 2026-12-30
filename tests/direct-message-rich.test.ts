import 'reflect-metadata';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { createHmac } from 'node:crypto';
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

const linked = 'instagram';
const standalone = 'instagram-standalone';
const story = {
  id: '1929',
  url: 'https://scontent.cdninstagram.com/story.jpg',
};
const sender = { id: '18100', username: 'ada.shop' };
const now = Date.now();

describe.runIf(!!dmDatabase)('Direct message context', () => {
  let inbox: InboxHarness;
  beforeAll(async () => {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'rich-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'rich-secret');
    vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 18).toString('base64'));
    inbox = await startInbox({ providers: [EncryptionService] });
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  async function channel(
    platform: string,
    accountId: string,
    participant: object = sender
  ) {
    accountId += String(now);
    const shop = await inbox.workspace();
    const integrationId = await shop.channel(accountId, platform);
    const list = () => shop.get('conversations?integrationId=' + integrationId);
    return {
      ...shop,
      integrationId,
      accountId,
      list,
      async history() {
        const { conversations } = await list();
        expect(conversations).toHaveLength(1);
        return shop.get(
          'conversations/' +
            conversations[0].id +
            '/messages?integrationId=' +
            integrationId
        );
      },
      async deliver(...messages: object[]) {
        const messaging = messages.map((message, index) => ({
          sender: participant,
          recipient: { id: accountId },
          timestamp: now + index,
          message,
        }));
        const response = await inbox.deliver(
          {
            object: platform === 'facebook' ? 'page' : 'instagram',
            entry: [{ id: accountId, messaging }],
          },
          platform,
          platform === standalone ? 'local-instagram' : 'local-facebook'
        );
        expect(response.status).toBe(200);
      },
    };
  }

  it('keeps a returned Facebook username in the conversation without using the scoped ID as a handle', async () => {
    const named = await channel('facebook', '18901', {
      id: '88801',
      username: 'mina.park',
    });
    const unnamed = await channel('facebook', '18902', {
      id: '88802',
      username: '88802',
    });
    await named.deliver({ mid: 'named', text: 'Hello' });
    await unnamed.deliver({ mid: 'unnamed', text: 'Hi' });
    expect((await named.history()).conversation.username).toBe('mina.park');
    expect((await unnamed.history()).conversation.username).toBeFalsy();
  });

  it.each([linked, standalone])(
    'keeps a %s Story reply addressed to the IGSID with no archived media or ordinary quote',
    async (platform) => {
      const shop = await channel(platform, '18001');
      const external = vi.fn(() => Response.error());
      vi.stubGlobal('fetch', external);
      await shop.deliver({
        mid: 'question',
        text: 'When?',
        reply_to: {
          mid: 'ignore-this-quote',
          story: { ...story, link_sticker_url: 'private-link' },
        },
      });
      const history = await shop.history();
      expect(history.conversation).toMatchObject({
        correspondentId: sender.id,
        latestAction: 'message',
        unreadCount: 1,
      });
      expect(history.messages).toMatchObject([
        { text: 'When?', story, attachments: [] },
      ]);
      expect(history.messages[0].story).toEqual(story);
      expect(history.messages[0].quote).toBeFalsy();
      expect(JSON.stringify(history)).not.toMatch(
        /private-link|ignore-this-quote/
      );
      expect(external).not.toHaveBeenCalled();
    }
  );

  it.each([linked, standalone])(
    'retains expired %s Story mentions across sparse redelivery and later Graph context',
    async (platform) => {
      const shop = await channel(platform, '18122');
      const mid = 'expired-story';
      await shop.deliver({
        mid,
        attachments: [
          {
            type: 'story_mention',
            payload: { url: 'https://other.example/expired' },
          },
        ],
      });
      expect((await shop.list()).conversations).toMatchObject([
        { previewType: 'story', unreadCount: 1 },
      ]);
      await shop.deliver({
        mid,
        reply_to: { mid: 'not-an-ordinary-quote' },
        attachments: [{ type: 'image', payload: { url: story.url } }],
      });
      const initial = (await shop.history()).messages;
      expect(initial).toMatchObject([
        {
          display: { storyKind: 'mention' },
          story: { id: null, url: null },
          attachments: [],
        },
      ]);
      expect(initial[0].quote).toBeUndefined();
      await shop.deliver({ mid, story });
      expect((await shop.history()).messages).toMatchObject([
        {
          display: { storyKind: 'mention' },
          story,
          attachments: [],
        },
      ]);
      expect((await shop.list()).conversations[0].unreadCount).toBe(1);
    }
  );

  it('removes an earlier image and quote when an expired Story is recognized later', async () => {
    const shop = await channel(linked, '18123');
    const mid = 'late-story';
    await shop.deliver({
      mid,
      reply_to: { mid: 'ordinary' },
      attachments: [{ type: 'image', payload: { url: story.url } }],
    });
    expect((await shop.history()).messages[0].attachments).toHaveLength(1);
    await shop.deliver({
      mid,
      attachments: [{ type: 'ig_story', payload: {} }],
    });
    const { messages } = await shop.history();
    expect(messages).toMatchObject([
      {
        display: { storyKind: 'story' },
        story: { id: null, url: null },
        attachments: [],
      },
    ]);
    expect(messages[0].quote).toBeUndefined();
    expect((await shop.list()).conversations[0].previewType).toBe('story');
  });

  it.each([true, false])(
    'keeps one sticker without the duplicate share (share first %s)',
    async (shareFirst) => {
      const shop = await channel('facebook', '18124');
      const mid = 'sticker-share';
      const share = { mid, shares: { data: [{ id: '333' }] } };
      const sticker = {
        mid,
        attachments: [
          {
            type: 'image',
            payload: {
              sticker_id: '333',
              url: 'https://scontent.fbcdn.net/333.png',
            },
          },
        ],
      };
      for (const item of shareFirst ? [share, sticker] : [sticker, share])
        await shop.deliver(item);
      const { messages } = await shop.history();
      expect(messages).toMatchObject([{ type: 'sticker', stickerId: '333' }]);
      expect(messages[0].display?.cards).toBeUndefined();
      expect((await shop.list()).conversations).toMatchObject([
        { previewType: 'sticker', unreadCount: 1 },
      ]);
    }
  );

  it.each([true, false])(
    'discards a separate sticker CDN link in either order (link first %s)',
    async (linkFirst) => {
      const shop = await channel('facebook', '18125');
      const mid = 'sticker-link';
      const url = 'https://scontent.fbcdn.net/sticker.png';
      const link = { mid, shares: { data: [{ type: 'link', url }] } };
      const sticker = { mid, sticker: url };
      for (const item of linkFirst ? [link, sticker] : [sticker, link])
        await shop.deliver(item);
      const { messages } = await shop.history();
      expect(messages).toMatchObject([
        { type: 'sticker', attachments: [{ kind: 'image', state: 'remote' }] },
      ]);
      expect(messages[0].display?.cards).toBeUndefined();
      expect(JSON.stringify(messages)).not.toContain(url);
    }
  );

  it('hides a legacy duplicate sticker card without waiting for a redelivery', async () => {
    const shop = await channel('facebook', '18126');
    await shop.deliver({ mid: 'legacy-card', sticker_id: '333' });
    const { messages } = await shop.history();
    await inbox.db.directMessage.update({
      where: { id: messages[0].id },
      data: {
        display: {
          cards: [
            { kind: 'post', unavailable: true },
            { kind: 'link', title: 'Shop', url: 'https://example.com/shop' },
          ],
        },
      },
    });
    expect((await shop.history()).messages[0].display.cards).toEqual([
      { kind: 'link', title: 'Shop', url: 'https://example.com/shop' },
    ]);
  });

  it('quotes only local messages from the same conversation, including when a missing quote arrives later', async () => {
    const shop = await channel('facebook', '18002');
    const other = await channel('facebook', '18003');
    await other.deliver({ mid: 'original', text: 'different channel' });
    await shop.deliver({
      mid: 'answer',
      text: 'Yes',
      reply_to: { mid: 'original', story },
    });
    const first = await shop.history();
    expect(first.messages[0].story).toBeFalsy();
    expect(first.messages[0].quote).toEqual({ unavailable: true });
    await shop.deliver({ mid: 'original', text: 'Two coffees?' });
    const changed = await shop.get(
      'conversations/changes?' +
        new URLSearchParams({
          integrationId: shop.integrationId,
          conversationId: first.conversation.id,
          sinceVersion: first.version,
          checkpoint: first.checkpoint,
        })
    );
    expect(changed.messages).toContainEqual(
      expect.objectContaining({
        id: first.messages[0].id,
        quote: {
          id: changed.messages.find((m: any) => m.text === 'Two coffees?').id,
          text: 'Two coffees?',
          type: 'text',
        },
      })
    );
    expect((await shop.history()).conversation.unreadCount).toBe(2);
  });

  it('keeps web destinations separate from postbacks and rejects credential URLs', async () => {
    const shop = await channel('facebook', '18902');
    const destination = 'https://shop.example/item';
    await shop.deliver({
      mid: 'web-actions',
      attachments: [
        {
          type: 'template',
          payload: {
            product: {
              elements: [
                {
                  title: 'In stock',
                  default_action: { type: 'web_url', url: destination },
                  buttons: [
                    {
                      title: 'Open',
                      type: 'web_url',
                      url: destination + '/details',
                    },
                    {
                      title: 'Ask',
                      type: 'postback',
                      payload: 'private-action',
                      url: destination,
                    },
                    {
                      title: 'Invalid',
                      type: 'web_url',
                      url: destination + '?ACCESS_TOKEN=private-secret',
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
    });
    const [message] = (await shop.history()).messages;
    expect(message.display.cards[0]).toMatchObject({
      kind: 'product',
      url: destination,
      buttons: [
        { title: 'Open', url: destination + '/details' },
        'Ask',
        'Invalid',
      ],
    });
    expect(JSON.stringify(message)).not.toContain('private-');
  });

  it('collapses a matching legacy sticker preview pair in either order without losing a different image', async () => {
    const shop = await channel('facebook', '18010');
    const url = 'https://scontent.fbcdn.net/sticker.jpg';
    const sticker = { type: 'sticker', payload: { sticker_id: '333', url } };
    const image = { type: 'image', payload: { url } };
    const messaging = [
      image,
      sticker,
      {
        type: 'image',
        payload: { url: 'https://scontent.fbcdn.net/separate.jpg' },
      },
    ].map((attachment, index) => ({
      sender,
      recipient: { id: shop.accountId },
      timestamp: now,
      message: { mid: 'legacy' + index, attachments: [attachment] },
    }));
    for (const items of [messaging, messaging.slice().reverse()]) {
      await inbox.deliver({
        object: 'page',
        entry: [{ id: shop.accountId, messaging: items }],
      });
    }
    const { messages, conversation } = await shop.history();
    expect(messages).toHaveLength(2);
    expect(conversation.unreadCount).toBe(2);
    expect(messages).toContainEqual(
      expect.objectContaining({ type: 'sticker', stickerId: '333' })
    );
  });

  it('uses the Graph shares list without treating private media URLs as sticker IDs or download links', async () => {
    const shop = await channel(linked, '18011');
    await shop.deliver(
      {
        mid: 'recovered-link',
        shares: {
          data: [
            {
              name: 'Opening hours',
              type: 'link',
              url: 'https://example.test/opening-hours',
            },
          ],
        },
      },
      {
        mid: 'recovered-reel',
        shares: {
          data: [
            {
              name: 'Latte art',
              type: 'ig_reel',
              url: 'https://www.instagram.com/reel/short/',
            },
          ],
        },
      },
      {
        mid: 'recovered-sticker',
        sticker: 'https://scontent.fbcdn.net/secret.jpg',
      }
    );
    const { messages } = await shop.history();
    expect(messages).toMatchObject([
      {
        type: 'sharedContent',
        display: {
          cards: [
            {
              kind: 'link',
              title: 'Opening hours',
              url: 'https://example.test/opening-hours',
            },
          ],
        },
      },
      {
        type: 'sharedContent',
        display: {
          cards: [
            {
              kind: 'reel',
              title: 'Latte art',
              url: 'https://www.instagram.com/reel/short/',
            },
          ],
        },
      },
      { type: 'sticker' },
    ]);
    expect(JSON.stringify(messages)).not.toContain('secret.jpg');
  });

  it('normalizes Meta cards, shares, sticker duplicates and unsupported references without exposing provider payloads', async () => {
    const shop = await channel(linked, '18004');
    const sticker = {
      sticker_id: '369239263222822',
      url: 'https://scontent.fbcdn.net/temporary',
    };
    await shop.deliver(
      {
        mid: 'sticker',
        attachments: [
          { type: 'image', payload: sticker },
          { type: 'sticker', payload: sticker },
        ],
      },
      { mid: 'sticker', attachments: [{ type: 'image', payload: sticker }] },
      {
        mid: 'post',
        attachments: [
          {
            type: 'ig_post',
            payload: {
              id: '77',
              title: 'New roast',
              url: 'https://scontent.fbcdn.net/temporary',
            },
          },
        ],
      },
      {
        mid: 'reel',
        attachments: [
          {
            type: 'ig_reel',
            payload: { reel_video_id: '72', title: 'How to brew' },
          },
        ],
      },
      {
        mid: 'card',
        is_marketing_message: true,
        attachments: [
          {
            type: 'template',
            payload: {
              template_type: 'generic',
              elements: [
                {
                  title: 'Join',
                  buttons: [{ title: 'Subscribe', payload: 'private-payload' }],
                },
              ],
            },
          },
        ],
      },
      {
        mid: 'fallback',
        attachments: [
          {
            type: 'fallback',
            title: 'Source',
            url: 'https://example.test/article',
          },
        ],
      },
      {
        mid: 'deleted',
        attachments: [{ type: 'fallback', url: 'javascript:invalid()' }],
      },
      { mid: 'unknown', is_unsupported: true }
    );
    const { messages } = await shop.history();
    expect(messages).toMatchObject([
      { type: 'sticker', stickerId: sticker.sticker_id },
      {
        type: 'sharedPost',
        display: { cards: [{ kind: 'post', title: 'New roast' }] },
      },
      {
        type: 'sharedContent',
        display: { cards: [{ kind: 'reel', title: 'How to brew' }] },
      },
      {
        type: 'template',
        display: {
          marketing: true,
          cards: [{ kind: 'card', title: 'Join', buttons: ['Subscribe'] }],
        },
      },
      {
        type: 'sharedContent',
        display: {
          cards: [
            {
              kind: 'link',
              url: 'https://example.test/article',
              title: 'Source',
            },
          ],
        },
      },
      {
        type: 'sharedContent',
        display: { cards: [{ kind: 'link', unavailable: true }] },
      },
      { type: 'unsupported' },
    ]);
    expect(JSON.stringify(messages)).not.toMatch(
      /temporary|private-payload|javascript/
    );
  });

  async function tiktok() {
    const shop = await channel('tiktok-business', '18005');
    const user = { id: 'person', role: 'personal_account' };
    const account = { id: shop.accountId, role: 'business_account' };
    await inbox.db.directMessageCapability.update({
      where: { integrationId: shop.integrationId },
      data: {
        tiktokAppId: 'rich-app',
        tiktokEligible: true,
        grants: ['message.list.read', 'user.account.type'],
      },
    });
    const body = JSON.stringify(
      [
        {
          type: 'share_post',
          share_post: {
            item_id: '75',
            embed_url: 'https://www.tiktok.com/embed/75',
          },
        },
        { type: 'share_post', share_post: { item_id: '77', is_private: true } },
        {
          type: 'text',
          text: { body: 'Another?' },
          reply_to: { message_id: 'gone', message_type: 'OTHER' },
        },
        {
          type: 'template',
          template: {
            type: 'QA_BUTTON_CARD',
            title: 'Coffee?',
            buttons: [{ type: 'REPLY', title: 'Yes' }],
          },
        },
        {
          type: 'text',
          text: { body: 'Welcome' },
          auto_message_type: 'AUTO_REPLY',
          is_marketing_message: true,
        },
      ].map((message, index) => ({
        client_key: 'rich-app',
        user_openid: shop.accountId,
        event: index < 3 ? 'im_receive_msg' : 'im_send_msg',
        content: JSON.stringify({
          ...message,
          from_user: index < 3 ? user : account,
          to_user: index < 3 ? account : user,
          from: index < 3 ? 'shopper' : 'store',
          to: index < 3 ? 'store' : 'shopper',
          is_mutual_follow: true,
          message_id: String(index),
          conversation_id: 'coffee',
          timestamp: now + index,
        }),
      }))
    );
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', 'rich-secret')
      .update(time + '.' + body)
      .digest('hex');
    const result = await shop.http('/public/webhooks/tiktok-business', {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        'tiktok-signature': 't=' + time + ',s=' + signature,
      },
    });
    expect(result.status).toBe(200);
    return shop;
  }

  it('keeps TikTok shares, QA and native automation distinct from manual or unattributed sends', async () => {
    const shop = await tiktok();
    const { conversation, messages } = await shop.history();
    expect(conversation).toMatchObject({
      username: 'shopper',
      mutualFollow: true,
    });
    expect(messages).toMatchObject([
      {
        type: 'sharedPost',
        display: {
          cards: [{ kind: 'post', url: 'https://www.tiktok.com/embed/75' }],
        },
      },
      {
        type: 'sharedPost',
        display: { cards: [{ kind: 'post', unavailable: true }] },
      },
      { type: 'text', quote: { unavailable: true } },
      {
        type: 'template',
        origin: null,
        display: {
          cards: [{ kind: 'qa', title: 'Coffee?', buttons: ['Yes'] }],
        },
      },
      {
        type: 'text',
        origin: 'platformAutomation',
        display: { automation: 'AUTO_REPLY', marketing: true },
      },
    ]);
  });

  it.each([linked, standalone])(
    'upgrades a previously archived %s quote to the recovered Story exactly once',
    async (platform) => {
      const shop = await channel(platform, '18006');
      const minimal = {
        mid: 'answer',
        text: 'Still available?',
        reply_to: { mid: 'original' },
      };
      await shop.deliver(minimal);
      const first = await shop.history();
      expect(first.messages[0].quote).toEqual({ unavailable: true });
      const recovered = { ...minimal, story: { reply_to: story } };
      await shop.deliver(recovered);
      const second = await shop.history();
      expect(second.messages).toMatchObject([
        { id: first.messages[0].id, story },
      ]);
      expect(second.messages[0].quote).toBeFalsy();
      expect(second.messages[0].version).not.toBe(first.messages[0].version);
      await shop.deliver(recovered);
      await shop.deliver(minimal);
      const latest = await shop.history();
      expect(latest.messages).toEqual(second.messages);
      expect(latest.conversation.unreadCount).toBe(1);
    }
  );

  it('uses returned Facebook names and no profile data before approval, opt-in or when the provider refuses access', async () => {
    const shop = await channel('facebook', '18007', {
      ...sender,
      name: 'Ada Liu',
      profile_pic: 'unapproved',
      locale: 'private-locale',
      gender: 'private-gender',
      timezone: 'private-timezone',
    });
    const upstream = vi.fn(async (_url: string) =>
      Response.json({ error: { code: 100 } }, { status: 403 })
    );
    vi.stubGlobal('fetch', upstream);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    await shop.deliver({ mid: 'a', text: 'Hello' });
    const first = await shop.history();
    expect(first.conversation).toMatchObject({
      name: 'Ada Liu',
      correspondentId: sender.id,
    });
    expect(JSON.stringify(first)).not.toMatch(/private-|unapproved/);
    expect(upstream).not.toHaveBeenCalled();
    vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', 'true');
    const other = await channel('facebook', '18008');
    await inbox.deliver({
      object: 'page',
      entry: [
        {
          id: other.accountId,
          messaging: [
            {
              sender: { id: other.accountId },
              recipient: sender,
              timestamp: now,
              message: { mid: 'echo', is_echo: true, text: 'Shop reply' },
            },
          ],
        },
      ],
    });
    expect((await other.history()).conversation.firstInboundAt).toBeNull();
    expect(upstream).not.toHaveBeenCalled();
    await other.deliver({ mid: 'opted-in', text: 'Thanks' });
    const denied = await other.history();
    expect(denied.messages).toHaveLength(2);
    expect(denied.conversation.picture).toBeFalsy();
    expect(upstream).toHaveBeenCalledTimes(1);
    const url = new URL(upstream.mock.calls[0][0]);
    expect(url.hostname).toBe('graph.facebook.com');
    expect(url.pathname.endsWith('/' + sender.id)).toBe(true);
    expect(url.searchParams.get('fields')).toBe('name,profile_pic');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', '0');
  });

  it('shows only a matching opted-in Messenger profile while BAUPA is enabled', async () => {
    const shop = await channel('facebook', '18009');
    const picture = 'https://scontent.fbcdn.net/ada';
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', 'true');
    const provider = vi.fn(async () =>
      Response.json({
        id: sender.id,
        name: 'Ada Liu',
        profile_pic: picture,
        locale: 'hidden-locale',
      })
    );
    vi.stubGlobal('fetch', provider);
    try {
      await shop.deliver({ mid: 'active', text: 'Hello' });
      const observed = await shop.history();
      expect(observed.conversation).toMatchObject({
        name: 'Ada Liu',
        picture,
        unreadCount: 1,
      });
      expect(JSON.stringify(observed)).not.toContain('hidden-locale');
      vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', '0');
      expect((await shop.history()).conversation.picture).toBeFalsy();
      expect(provider).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
      vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', '0');
    }
  });
});
