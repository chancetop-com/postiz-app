import 'reflect-metadata';
import { DirectMessageMediaService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.service';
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
    inbox = await startInbox({
      providers: [EncryptionService, DirectMessageMediaService],
    });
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

  it.each([true, false])(
    'keeps every file hidden after a whole-message restriction, restricted first=%s',
    async (first) => {
      const shop = await channel(linked, first ? '166611' : '166612');
      const visible = {
        mid: 'all-private',
        text: 'Caption',
        attachments: ['one', 'two'].map((name) => ({
          type: 'image',
          payload: {
            url: 'https://scontent.cdninstagram.com/' + name + '.png',
          },
        })),
      };
      const hidden = {
        mid: visible.mid,
        text: visible.text,
        is_ephemeral: true,
      };
      await shop.deliver(first ? hidden : visible);
      await shop.deliver(first ? visible : hidden);
      await shop.deliver(visible);
      const { messages } = await shop.history();
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({
        text: 'Caption',
        display: { missing: [{ ordinal: 0, reason: 'restricted' }] },
      });
      expect(messages[0].attachments ?? []).toEqual([]);
      expect(
        await inbox.db.directMessageAttachment.count({
          where: { messageId: messages[0].id, sourceUrl: { not: null } },
        })
      ).toBe(0);
    }
  );

  it.each([true, false])(
    'keeps restricted media hidden through replay, restricted first=%s',
    async (first) => {
      const shop = await channel(linked, first ? '166601' : '166602');
      const file = {
        type: 'image',
        payload: { url: 'https://scontent.cdninstagram.com/original.png' },
      };
      const sibling = {
        type: 'image',
        payload: { url: 'https://scontent.cdninstagram.com/public.png' },
      };
      const visible = {
        mid: 'private-replay',
        text: 'Caption',
        attachments: [file, sibling],
      };
      const hidden = {
        mid: 'private-replay',
        text: 'Caption',
        attachments: [{ type: 'ephemeral' }, sibling],
      };
      await shop.deliver(first ? hidden : visible);
      const original = (await shop.history()).messages[0];
      await shop.deliver(first ? visible : hidden);
      await shop.deliver(visible);
      const { messages, conversation } = await shop.history();
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({
        text: 'Caption',
        display: { missing: [{ ordinal: 0, reason: 'restricted' }] },
        attachments: [{ ordinal: 1 }],
      });
      if (!first) {
        const path =
          '/direct-messages/conversations/' +
          conversation.id +
          '/messages/' +
          original.id +
          '/attachments/' +
          original.attachments[0].id +
          '?integrationId=' +
          shop.integrationId +
          '&preview=1';
        expect((await shop.http(path)).status).toBe(404);
      }
      expect(
        await inbox.db.directMessageAttachment.count({
          where: {
            messageId: original.id,
            ordinal: 0,
            sourceUrl: { not: null },
          },
        })
      ).toBe(0);
    }
  );

  async function metaControl(
    shop: Awaited<ReturnType<typeof channel>>,
    platform: string,
    body: object,
    at = now + 20,
    peer = sender.id,
    outbound = false
  ) {
    const recipient = { id: shop.accountId };
    const customer = { id: peer };
    const item = {
      sender: outbound ? recipient : customer,
      recipient: outbound ? customer : recipient,
      timestamp: at,
      ...body,
    };
    const result = await inbox.deliver(
      {
        object: platform === 'facebook' ? 'page' : 'instagram',
        entry: [{ id: shop.accountId, messaging: [item] }],
      },
      platform,
      platform === standalone ? 'local-instagram' : 'local-facebook'
    );
    expect(result.status).toBe(200);
  }

  it.each([linked, standalone])(
    'propagates %s edits and terminal withdrawals to quotes, list, changes, search and media',
    async (platform) => {
      const shop = await channel(platform, '18191');
      const message = {
        mid: 'signed-a',
        text: 'OriginalA',
        attachments: [
          {
            type: 'image',
            payload: { url: 'https://scontent.cdninstagram.com/for-test.png' },
          },
        ],
      };
      await shop.deliver(message);
      const before = await shop.history();
      const original = before.messages[0];
      expect(original.attachments).toHaveLength(1);
      const preview =
        '/direct-messages/conversations/' +
        before.conversation.id +
        '/messages/' +
        original.id +
        '/attachments/' +
        original.attachments[0].id +
        '?integrationId=' +
        shop.integrationId +
        '&preview=1';
      expect((await shop.http(preview)).status).toBe(200);
      const edit = (text: string, num_edit: number) =>
        metaControl(shop, platform, {
          message_edit: { mid: message.mid, text, num_edit },
        });
      await edit('EditedB', 2);
      await edit('Stale', 1);
      await shop.deliver(message);
      const edited = await shop.history();
      expect(edited.messages).toMatchObject([
        { id: original.id, text: 'EditedB', edited: true },
      ]);
      expect(edited.conversation).toMatchObject({
        preview: 'EditedB',
        unreadCount: 1,
        lastActivityAt: before.conversation.lastActivityAt,
        latestActionAt: before.conversation.latestActionAt,
      });
      await metaControl(
        shop,
        platform,
        {
          message: {
            mid: 'quoted',
            text: 'Question',
            reply_to: { mid: message.mid },
          },
        },
        now - 500
      );
      const quoted = await shop.history();
      expect(quoted.messages[0].quote.text).toBe('EditedB');
      await shop.deliver({ mid: message.mid, is_deleted: true });
      await edit('Restored', 3);
      await shop.deliver(message);
      const changes = await shop.get(
        'conversations/changes?' +
          new URLSearchParams({
            integrationId: shop.integrationId,
            conversationId: before.conversation.id,
            sinceVersion: quoted.version,
            checkpoint: quoted.checkpoint,
          })
      );
      expect(changes.messages).toHaveLength(2);
      const after = await shop.history();
      expect(after.messages).toMatchObject([
        { quote: { withdrawn: true } },
        { withdrawn: true, text: null, attachments: [], reactionTarget: false },
      ]);
      expect(JSON.stringify(after)).not.toMatch(
        /OriginalA|EditedB|Restored|for-test/
      );
      expect((await shop.list()).conversations[0]).toMatchObject({
        previewType: 'withdrawn',
        preview: null,
        unreadCount: 2,
      });
      expect(
        await inbox.db.directMessage.count({
          where: {
            integrationId: shop.integrationId,
            text: { contains: 'EditedB' },
          },
        })
      ).toBe(0);
      expect((await shop.http(preview)).status).toBe(404);
      expect((await shop.http(preview.replace('&preview=1', ''))).status).toBe(
        404
      );
    }
  );

  it('holds out-of-order changes until the exact sender and message arrive', async () => {
    const shop = await channel(linked, '18192');
    await metaControl(shop, linked, {
      message_edit: { mid: 'edit', text: 'right', num_edit: 2 },
    });
    await metaControl(
      shop,
      linked,
      { message_edit: { mid: 'edit', text: 'wrong', num_edit: 3 } },
      now,
      '77777'
    );
    await shop.deliver({ mid: 'gone', is_deleted: true });
    expect((await shop.list()).conversations).toEqual([]);
    await shop.deliver(
      { mid: 'edit', text: 'old' },
      {
        mid: 'gone',
        text: 'private',
        attachments: [
          {
            type: 'media',
            payload: { url: 'https://scontent.cdninstagram.com/for-test' },
          },
        ],
      }
    );
    expect((await shop.history()).messages).toMatchObject([
      { edited: true, text: 'right' },
      { withdrawn: true, text: null, attachments: [] },
    ]);
  });

  it('matches Messenger feedback before and after an echo without creating activity or converting reactions', async () => {
    const shop = await channel('facebook', '18193');
    const feedback = (value: string, at: number, peer?: string) =>
      metaControl(
        shop,
        'facebook',
        { response_feedback: { mid: 'reply', feedback: value } },
        at,
        peer
      );
    await feedback('positive', now + 5);
    expect((await shop.list()).conversations).toEqual([]);
    await metaControl(
      shop,
      'facebook',
      { message: { is_echo: true, mid: 'reply', text: 'Pick up today' } },
      now,
      sender.id,
      true
    );
    const first = await shop.history();
    expect(first.messages).toMatchObject([
      { feedback: 'positive', text: 'Pick up today' },
    ]);
    await feedback('negative', now + 8);
    const current = await shop.history();
    await feedback('negative', now + 8);
    await feedback('positive', now + 7);
    await feedback('positive', now + 8);
    await feedback('positive', now + 9, '9991');
    expect(await shop.history()).toEqual({
      ...current,
      serverTime: expect.any(String),
    });
    await metaControl(shop, 'facebook', {
      reaction: { mid: 'reply', emoji: '❤️', action: 'react' },
    });
    const latest = await shop.history();
    expect(latest.messages).toMatchObject([
      {
        id: first.messages[0].id,
        feedback: 'negative',
        reactions: [{ emoji: '❤️' }],
      },
    ]);
    expect(latest.conversation).toMatchObject({
      unreadCount: 0,
      preview: first.conversation.preview,
      lastActivityAt: first.conversation.lastActivityAt,
      latestActionAt: first.conversation.latestActionAt,
    });
    expect(latest.eligibility).toEqual(first.eligibility);
  });

  it('applies both the delivery watermark and exact IDs without setting read', async () => {
    const shop = await channel('facebook', '18194');
    for (const index of [1, 2, 3])
      await metaControl(
        shop,
        'facebook',
        { message: { mid: 'out' + index, is_echo: true, text: 'Test' } },
        now + index,
        sender.id,
        true
      );
    await metaControl(shop, 'facebook', {
      delivery: { mids: ['out3'], watermark: now + 1 },
    });
    const rows = (await shop.history()).messages;
    expect(rows.map((row: any) => [!!row.deliveredAt, !!row.readAt])).toEqual([
      [true, false],
      [false, false],
      [true, false],
    ]);
  });

  it('never requests a profile for new Messenger appointments or their edits', async () => {
    const shop = await channel('facebook', '18195');
    const graph = vi.fn(() => Response.error());
    vi.stubGlobal('fetch', graph);
    vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', 'true');
    try {
      await shop.deliver({
        mid: 'booking',
        attachments: [
          {
            type: 'appointment_booking',
            payload: {
              status: 'confirmed',
              start_time: 1739612400,
              timezone: 'Asia/Shanghai',
            },
          },
        ],
      });
      await metaControl(shop, 'facebook', {
        message_edit: { mid: 'booking', text: 'A note', num_edit: 1 },
      });
      expect((await shop.history()).messages[0]).toMatchObject({
        edited: true,
        display: {
          cards: [
            { kind: 'appointment', appointment: { status: 'confirmed' } },
          ],
        },
      });
      expect(graph).not.toHaveBeenCalled();
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED', undefined);
    }
  });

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

  it('applies TikTok receipt ranges, verified Q&A responses and standalone referrals without phantom activity', async () => {
    const shop = await channel('tiktok-business', '18196');
    const user = { id: 'shopper', role: 'personal_account' };
    const account = { id: shop.accountId, role: 'business_account' };
    await inbox.db.directMessageCapability.update({
      where: { integrationId: shop.integrationId },
      data: {
        tiktokAppId: 'rich-app',
        tiktokEligible: true,
        grants: ['message.list.read', 'user.account.type'],
      },
    });
    const send = async (event: string, data: object) => {
      const sent = event === 'im_send_msg';
      const body = JSON.stringify({
        event,
        client_key: 'rich-app',
        user_openid: shop.accountId,
        content: JSON.stringify({
          from_user: sent ? account : user,
          to_user: sent ? user : account,
          conversation_id: 'thread',
          timestamp: now + 30,
          ...data,
        }),
      });
      const time = Math.floor(Date.now() / 1000);
      const signature = createHmac('sha256', 'rich-secret')
        .update(time + '.' + body)
        .digest('hex');
      const response = await shop.http('/public/webhooks/tiktok-business', {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'tiktok-signature': 't=' + time + ',s=' + signature,
        },
      });
      expect(response.status).toBe(200);
    };
    await send('im_referral_msg', {
      referral: { source: 'short_link', text: 'Never sent' },
    });
    expect((await shop.list()).conversations).toEqual([]);
    await send('im_send_msg', {
      timestamp: now,
      message_id: 'q1',
      type: 'template',
      template: {
        type: 'qa_button_card',
        elements: [
          {
            title: 'Color?',
            buttons: [{ text: 'Purple', custom_id: 'hidden-choice' }],
          },
        ],
      },
    });
    await send('im_send_msg', {
      timestamp: now + 10,
      message_id: 'q2',
      type: 'text',
      text: 'Another',
    });
    const before = await shop.history();
    expect(before.conversation.entrySource).toBe('shortLink');
    await send('im_mark_read_msg', { read: { last_read_timestamp: now } });
    await send('im_mark_read_msg', {
      conversation_id: 'elsewhere',
      read: { last_read_timestamp: now + 20 },
    });
    const result = await shop.history();
    expect(result.messages[0].readAt).toBeTruthy();
    expect(result.messages[1].readAt).toBeNull();
    expect(result.conversation).toMatchObject({
      unreadCount: 0,
      preview: before.conversation.preview,
      lastActivityAt: before.conversation.lastActivityAt,
    });
    await send('im_receive_msg', {
      type: 'text',
      message_id: 'answer',
      text: 'Purple',
      reply_to: { message_id: 'q1' },
      reply_source_payload: { custom_id: 'hidden-choice' },
    });
    const after = await shop.history();
    expect(after.messages).toHaveLength(3);
    expect(after.messages[0].display.cards[0]).toMatchObject({
      title: 'Color?',
      buttons: ['Purple'],
      selected: 0,
    });
    expect(after.messages[2].display.qaResponse).toBe(true);
    expect(JSON.stringify(after)).not.toMatch(
      /hidden-choice|optionKey|Never sent/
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
