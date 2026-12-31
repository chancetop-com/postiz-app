import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  metaMessageContent,
  tiktokMessageContent,
} from '@gitroom/nestjs-libraries/integrations/social/direct-message-content';
import { metaMessageAttachments } from '@gitroom/nestjs-libraries/integrations/social/meta.media';
import { metaRecovery } from '@gitroom/nestjs-libraries/integrations/social/meta.recovery';
import { tiktokMessageEvents } from '@gitroom/nestjs-libraries/integrations/social/tiktok.messaging';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { missingContext } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/message.context';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('metaMessageContent & metaMessageAttachments', () => {
  it('parses Instagram Graph generic_template attachments without marking them unavailable', () => {
    const content = metaMessageContent(
      {
        attachments: {
          data: [
            {
              generic_template: {
                title: 'Location expired',
                subtitle: 'Chen stopped sharing',
              },
            },
          ],
        },
      },
      'instagram'
    );
    expect(content).toEqual({
      type: 'template',
      text: undefined,
      stickerId: undefined,
      display: {
        cards: [
          {
            kind: 'card',
            title: 'Location expired',
            subtitle: 'Chen stopped sharing',
            buttons: [],
          },
        ],
      },
      replyToId: undefined,
    });
  });

  it('parses webhook template payload.generic.elements and payload.generic objects', () => {
    const fromElements = metaMessageContent(
      {
        attachments: [
          {
            type: 'template',
            payload: {
              generic: {
                elements: [
                  { title: 'Location expired', subtitle: 'Stopped sharing' },
                ],
              },
            },
          },
        ],
      },
      'instagram'
    );
    const fromObject = metaMessageContent(
      {
        attachments: [
          {
            type: 'template',
            payload: {
              generic: { title: 'Open map', subtitle: 'Tap to view' },
            },
          },
        ],
      },
      'instagram'
    );
    expect(fromElements?.display?.cards).toEqual([
      {
        kind: 'card',
        title: 'Location expired',
        subtitle: 'Stopped sharing',
        buttons: [],
      },
    ]);
    expect(fromObject?.display?.cards).toEqual([
      {
        kind: 'card',
        title: 'Open map',
        subtitle: 'Tap to view',
        buttons: [],
      },
    ]);
  });

  it('recognizes Facebook Graph stickers and drops duplicate CDN shares with matching sticker ID', () => {
    const cdn = 'https://scontent-iad3-2.xx.fbcdn.net/v/sticker.png?oh=abc';
    const content = metaMessageContent(
      {
        sticker: cdn,
        attachments: {
          data: [
            {
              id: 'sticker_529233884205640',
              image_data: {
                url: cdn,
                render_as_sticker: true,
                sticker_id: 529233884205640,
              },
            },
            {
              type: 'image',
              image_data: {
                url: cdn,
                render_as_sticker: true,
                sticker_id: 529233884205640,
              },
            },
          ],
        },
        shares: {
          data: [
            {
              id: '529233884205640',
              link: cdn,
            },
          ],
        },
      },
      'page'
    );
    expect(content).toMatchObject({
      type: 'sticker',
      stickerId: '529233884205640',
      attachments: [{ kind: 'image', ordinal: 0, sourceUrl: cdn }],
    });
    expect(content?.display?.cards).toBeUndefined();
  });

  it.each([true, false])(
    'keeps a single legacy sticker image and independent shares (image first %s)',
    (imageFirst) => {
      const url = 'https://scontent.fbcdn.net/sticker.png';
      const sticker = { type: 'sticker', payload: { sticker_id: '333', url } };
      const image = { type: 'image', payload: { url } };
      const other = {
        type: 'image',
        payload: { url: 'https://scontent.fbcdn.net/other.png' },
      };
      const permalink = 'https://www.instagram.com/p/separate/';
      const content = metaMessageContent(
        {
          attachments: imageFirst
            ? [image, sticker, other]
            : [sticker, image, other],
          shares: {
            data: [
              { id: '333', name: 'duplicate', link: url },
              { type: 'link', url },
              { title: 'Another post' },
              { payload: { permalink } },
            ],
          },
        },
        'page'
      );
      expect(content?.attachments).toEqual([
        { kind: 'image', ordinal: 0, sourceUrl: url },
        { kind: 'image', ordinal: 2, sourceUrl: other.payload.url },
      ]);
      expect(content?.display?.cards).toMatchObject([
        { kind: 'post', title: 'Another post' },
        { kind: 'post', url: permalink },
      ]);
    }
  );

  it('extracts Instagram story_mention and ig_story into storyId/storyUrl with no archived attachments', () => {
    for (const type of ['story_mention', 'ig_story']) {
      const url = 'https://scontent.cdninstagram.com/story.jpg';
      const content = metaMessageContent(
        {
          attachments: [
            { type, payload: { id: 'story-42', url } },
            { type: 'image', payload: { url } },
          ],
        },
        'instagram'
      );
      expect(content).toMatchObject({
        type: 'sharedContent',
        display: { storyKind: type === 'story_mention' ? 'mention' : 'story' },
        storyId: 'story-42',
        storyUrl: url,
      });
      expect(content?.attachments).toBeUndefined();
    }
  });

  it('handles ig_reel, ig_post, and share payload.url/link/description without leaking CDN temp URLs', () => {
    const reel = metaMessageContent(
      {
        attachments: [
          {
            type: 'ig_reel',
            payload: { url: 'https://www.instagram.com/reel/abc/' },
          },
        ],
      },
      'instagram'
    );
    expect(reel?.display?.cards).toEqual([
      {
        kind: 'reel',
        title: undefined,
        url: 'https://www.instagram.com/reel/abc/',
      },
    ]);

    const tempPost = metaMessageContent(
      {
        attachments: [
          {
            type: 'ig_post',
            payload: {
              title: 'Caption',
              url: 'https://scontent.fbcdn.net/temporary',
            },
          },
        ],
      },
      'instagram'
    );
    expect(tempPost?.display?.cards).toEqual([
      { kind: 'post', title: 'Caption', url: undefined },
    ]);
    expect(JSON.stringify(tempPost)).not.toContain('temporary');

    const graphShare = metaMessageContent(
      {
        shares: {
          data: [
            {
              description: 'Summer drop',
              link: 'https://www.facebook.com/page/posts/123',
            },
          ],
        },
      },
      'page'
    );
    expect(graphShare?.display?.cards).toEqual([
      {
        kind: 'post',
        title: 'Summer drop',
        url: 'https://www.facebook.com/page/posts/123',
      },
    ]);
  });

  it('keeps Graph sticker-only sources behind the attachment read check', () => {
    const sticker = 'https://scontent.fbcdn.net/fb-sticker.png';
    const content = metaMessageContent({ sticker }, 'page');
    expect(content).toMatchObject({
      type: 'sticker',
      attachments: [{ kind: 'image', ordinal: 0, sourceUrl: sticker }],
    });
    expect(content?.display).toBeUndefined();
  });

  it('rejects temporary destinations independently and still uses a public alternative', () => {
    const temp = 'https://lookaside.instagram.com/temporary';
    const url = 'https://www.instagram.com/reel/42/';
    const content = metaMessageContent(
      {
        attachments: [
          { type: 'ig_reel', url: temp, payload: { url } },
          { type: 'link', url: temp, link: url },
          {
            type: 'fallback',
            url: 'https://example.com/?Access_Token=secret',
            title: 'Note',
          },
          {
            type: 'template',
            payload: {
              title: 'Picture',
              image_url: temp,
              default_action: { url: temp },
              buttons: [{ title: 'Open', url: temp }],
            },
          },
        ],
      },
      'instagram'
    );
    expect(content?.display?.cards).toMatchObject([
      { kind: 'reel', url },
      { kind: 'link', url },
      { kind: 'link', title: 'Note' },
      { kind: 'card', title: 'Picture', buttons: ['Open'] },
    ]);
    expect(JSON.stringify(content)).not.toMatch(/temporary|secret/);
  });

  it('keeps only safe, distinct CDN previews and paired dimensions', () => {
    const url = 'https://scontent.xx.fbcdn.net/original';
    const preview = 'https://scontent.xx.fbcdn.net/small';
    const dimensions = { width: '540', height: 960 };
    expect(
      metaMessageAttachments(
        {
          attachments: [
            { image_data: { url, ...dimensions, preview_url: preview } },
            {
              image_data: {
                url,
                animated_gif_url: url + '.gif',
                animated_gif_preview_url: preview,
              },
            },
            { video_data: { url, ...dimensions, thumbnail_url: preview } },
            {
              type: 'image',
              payload: {
                url,
                width: '1e8',
                height: -1,
                preview_url: preview + '?access_token=secret',
              },
            },
            {
              image_data: {
                url,
                width: 200,
                preview_url: 'https://cdninstagram.com.invalid/preview',
              },
            },
            { image_data: { url, preview_url: url } },
            {
              type: 'image',
              is_deleted: true,
              image_data: { url, preview_url: preview },
            },
          ],
        },
        true
      )
    ).toEqual([
      {
        ordinal: 0,
        kind: 'image',
        sourceUrl: url,
        width: 540,
        height: 960,
        previewUrl: preview,
      },
      {
        ordinal: 1,
        kind: 'image',
        sourceUrl: url + '.gif',
        animated: true,
        previewUrl: preview,
      },
      {
        ordinal: 2,
        kind: 'video',
        sourceUrl: url,
        width: 540,
        height: 960,
        previewUrl: preview,
      },
      ...[3, 4, 5].map((ordinal) => ({
        ordinal,
        kind: 'image',
        sourceUrl: url,
      })),
    ]);
  });

  it('prefers animated_gif_url when valid in metaMessageAttachments', () => {
    const gif = 'https://scontent.xx.fbcdn.net/anim.gif';
    const fallback = 'https://scontent.xx.fbcdn.net/static.jpg';
    expect(
      metaMessageAttachments(
        {
          attachments: {
            data: [{ image_data: { url: fallback, animated_gif_url: gif } }],
          },
        },
        false
      )
    ).toEqual([{ kind: 'image', ordinal: 0, sourceUrl: gif, animated: true }]);
    expect(
      metaMessageAttachments(
        {
          attachments: {
            data: [
              {
                image_data: {
                  url: fallback,
                  animated_gif_url: 'https://evil.example/anim.gif',
                },
              },
            ],
          },
        },
        false
      )
    ).toEqual([{ kind: 'image', ordinal: 0, sourceUrl: fallback }]);
  });

  it('extracts safe image_url on templateCard and rejects unsafe URLs', () => {
    const valid = metaMessageContent(
      {
        attachments: [
          {
            type: 'template',
            payload: {
              template_type: 'generic',
              elements: [
                { image_url: 'https://cdn.shop.example/card.jpg' },
                { image_url: 'javascript:alert(1)' },
                {
                  image_url:
                    'https://cdn.shop.example/a.jpg?access_token=secret',
                },
              ],
            },
          },
        ],
      },
      'page'
    );
    expect(valid?.display?.cards).toEqual([
      {
        kind: 'card',
        title: undefined,
        subtitle: undefined,
        imageUrl: 'https://cdn.shop.example/card.jpg',
        buttons: [],
      },
      {
        kind: 'card',
        title: undefined,
        subtitle: undefined,
        buttons: [],
        unavailable: true,
      },
      {
        kind: 'card',
        title: undefined,
        subtitle: undefined,
        buttons: [],
        unavailable: true,
      },
    ]);
  });

  it('parses Messenger location cards and preserves fallback titles without URLs', () => {
    const loc = metaMessageContent(
      {
        attachments: [
          {
            type: 'location',
            title: 'Office',
            payload: { coordinates: { lat: 37.7749, long: -122.4194 } },
          },
          { type: 'location', payload: { coordinates: { lat: 999, long: 0 } } },
        ],
      },
      'page'
    );
    expect(loc).toMatchObject({
      type: 'sharedContent',
      display: {
        cards: [
          {
            kind: 'location',
            title: 'Office',
            subtitle: '37.77490, -122.41940',
            url: 'https://www.google.com/maps/search/?api=1&query=37.7749,-122.4194',
          },
          {
            kind: 'location',
            title: undefined,
            subtitle: undefined,
            url: undefined,
            unavailable: true,
          },
        ],
      },
    });

    const fb = metaMessageContent(
      {
        attachments: [
          { type: 'fallback', title: 'Shared note' },
          { type: 'fallback', url: 'javascript:invalid()' },
          {
            type: 'fallback',
            title: 'Temp',
            url: 'https://scontent.fbcdn.net/temp-file',
          },
          {
            type: 'link',
            url: 'https://scontent.cdninstagram.com/temp-link',
          },
          {
            type: 'location',
            url: 'https://scontent.fbcdn.net/temp-map',
            payload: { coordinates: { lat: 37.7, long: -122.4 } },
          },
        ],
      },
      'page'
    );
    expect(fb?.display?.cards).toEqual([
      { kind: 'link', title: 'Shared note', url: undefined },
      { kind: 'link', title: undefined, url: undefined, unavailable: true },
      { kind: 'link', title: 'Temp', url: undefined },
      { kind: 'link', title: undefined, url: undefined, unavailable: true },
      {
        kind: 'location',
        title: undefined,
        subtitle: '37.70000, -122.40000',
        url: 'https://www.google.com/maps/search/?api=1&query=37.7,-122.4',
      },
    ]);

    const stickerShare = metaMessageContent(
      {
        attachments: [
          {
            type: 'image',
            image_data: {
              url: 'https://scontent.fbcdn.net/sticker.png',
              render_as_sticker: true,
              sticker_id: 99,
            },
          },
        ],
        shares: {
          data: [{ url: 'https://scontent.fbcdn.net/dup-sticker.png' }],
        },
      },
      'page'
    );
    expect(stickerShare?.type).toBe('sticker');
    expect(stickerShare?.display?.cards).toBeUndefined();
  });
});

describe('missingContext', () => {
  const baseRow = (overrides: Record<string, unknown> = {}) =>
    ({
      id: 'm1',
      direction: 'inbound',
      type: 'unsupported',
      text: null,
      stickerId: null,
      storyId: null,
      storyUrl: null,
      replyToId: null,
      origin: null,
      display: null,
      ...overrides,
    } as any);

  it('upgrades all-unavailable cards and message type when usable cards arrive', () => {
    const patch = missingContext(
      baseRow({
        type: 'unsupported',
        display: { cards: [{ kind: 'card', unavailable: true }] },
      }),
      {
        type: 'template',
        display: {
          cards: [
            { kind: 'card', title: 'Location expired', subtitle: 'Stopped' },
          ],
        },
      }
    );
    expect(patch).toEqual({
      type: 'template',
      display: {
        cards: [
          { kind: 'card', title: 'Location expired', subtitle: 'Stopped' },
        ],
      },
    });
  });

  it('removes duplicate public projections of a private share, preserving a separate post', () => {
    const url = 'https://www.facebook.com/page/posts/private';
    const other = 'https://www.facebook.com/page/posts/public';
    const content = metaMessageContent(
      {
        attachments: [
          { type: 'share', payload: { is_private: true, id: '33', url } },
        ],
        shares: {
          data: [
            { link: url },
            { id: '33', link: 'https://example.com/alias' },
            { id: '44', link: other },
          ],
        },
      },
      'page'
    );
    expect(content?.display?.cards).toEqual([
      { kind: 'post', unavailable: true, restricted: true },
      { kind: 'post', url: other },
    ]);
    expect(JSON.stringify(content)).not.toContain(url);
  });

  it('redacts newly deleted cards even when a different card is already private', () => {
    const hidden = { kind: 'post', unavailable: true, restricted: true };
    const active = { kind: 'post', url: 'https://www.facebook.com/p/2/' };
    const separate = { kind: 'post', url: 'https://www.facebook.com/p/3/' };
    const before = baseRow({
      type: 'sharedPost',
      display: { cards: [hidden, active, separate] },
    });
    const update = metaMessageContent(
      {
        shares: {
          data: [
            { is_private: true },
            { link: separate.url },
            { is_deleted: true },
          ],
        },
      },
      'page'
    )!;
    const patch = missingContext(before, update);
    expect(patch?.display).toEqual({ cards: [hidden, hidden, separate] });
    expect(
      missingContext(baseRow({ ...before, ...patch }), update)
    ).toBeUndefined();
  });

  it.each(['is_private', 'is_deleted'])(
    'never reopens a %s share when delivery order changes',
    (flag) => {
      const link = 'https://www.facebook.com/page/posts/123';
      const hidden = metaMessageContent(
        {
          attachments: [
            { type: 'share', payload: { [flag]: true, url: link } },
          ],
        },
        'page'
      )!;
      const publicShare = metaMessageContent(
        { shares: { data: [{ link }] } },
        'page'
      )!;
      expect(hidden.display?.cards).toEqual([
        { kind: 'post', unavailable: true, restricted: true },
      ]);
      expect(missingContext(baseRow(hidden), publicShare)).toBeUndefined();
      expect(missingContext(baseRow(publicShare), hidden)?.display).toEqual(
        hidden.display
      );
      const tiktok = tiktokMessageContent(
        { share_post: { [flag]: true } },
        'SHARE_POST'
      )!;
      expect(
        missingContext(
          baseRow(tiktok),
          tiktokMessageContent(
            {
              share_post: {
                embed_url: 'https://www.tiktok.com/@shop/video/123',
              },
            },
            'SHARE_POST'
          )!
        )
      ).toBeUndefined();
    }
  );

  it('fills missing titles and destinations on a single share in either order', () => {
    const url = 'https://www.facebook.com/page/posts/123';
    const title = 'Restaurant';
    const named = metaMessageContent(
      { attachments: [{ type: 'share', payload: { title } }] },
      'page'
    )!;
    const linked = metaMessageContent(
      { shares: { data: [{ link: url }] } },
      'page'
    )!;
    for (const [first, second] of [
      [named, linked],
      [linked, named],
    ]) {
      const patch = missingContext(baseRow(first), second);
      expect(patch?.display).toEqual({ cards: [{ kind: 'post', title, url }] });
      expect(
        missingContext(baseRow({ ...first, ...patch }), second)
      ).toBeUndefined();
    }
  });

  it('preserves a useful share when a sticker is recognized later', () => {
    const row = baseRow({
      type: 'sticker',
      display: {
        cards: [{ kind: 'post', title: 'User shared a post' }],
        marketing: true,
      },
    });
    expect(missingContext(row, { type: 'sticker' })).toBeUndefined();
  });

  it('keeps existing usable cards and fills missing stickerUrl', () => {
    expect(
      missingContext(
        baseRow({
          type: 'template',
          display: { cards: [{ kind: 'card', title: 'Original' }] },
        }),
        {
          type: 'template',
          display: { cards: [{ kind: 'card', title: 'Replacement' }] },
        }
      )
    ).toBeUndefined();

    expect(
      missingContext(baseRow({ type: 'sticker', display: {} }), {
        type: 'sticker',
        display: { stickerUrl: 'https://p16.tiktokcdn.com/sticker.webp' },
      })
    ).toEqual({
      display: { stickerUrl: 'https://p16.tiktokcdn.com/sticker.webp' },
    });
  });
});

describe('metaRecovery fields', () => {
  it('falls back on an unsupported Graph field and keeps attributed messages without inventing senders', async () => {
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(Logger, 'log').mockImplementation(() => {});
    const calls: string[] = [];
    const stub = {
      id: 'stub',
      created_time: '2026-12-30T09:00:00Z',
      is_unsupported: true,
    };
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      if (!url.searchParams.has('ids'))
        return Response.json({
          messages: { data: [stub, { id: 'attributed' }] },
        });
      const fields = url.searchParams.get('fields')!;
      calls.push(fields);
      if (fields.includes('audio_data'))
        return Response.json(
          {
            error: {
              code: 100,
              message: 'Tried accessing nonexisting field (audio_data)',
            },
          },
          { status: 400 }
        );
      const recovered = {
        ...stub,
        is_unsupported: fields.includes('is_unsupported'),
      };
      return Response.json({
        stub: recovered,
        attributed: {
          ...recovered,
          id: 'attributed',
          from: { id: '200' },
          to: { data: [{ id: '100' }] },
        },
      });
    });
    const recovery = metaRecovery(
      {
        internalId: '100',
        providerIdentifier: 'instagram-standalone',
        token: 'synthetic',
      } as any,
      'v27.0',
      (payload) =>
        FacebookProvider.metaDirectMessageEvents(payload, 'instagram'),
      async () => {}
    );
    expect(await recovery.messages('thread-1')).toMatchObject([
      {
        platformMessageId: 'attributed',
        type: 'unsupported',
        correspondentId: '200',
      },
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toBe(calls[0].replace(',audio_data', ''));
    expect(calls[1]).toContain('is_unsupported');
    expect(warn).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it.each(['facebook', 'instagram', 'instagram-standalone'] as const)(
    'requests expected fields for %s without querying sticker on Instagram hosts',
    async (providerIdentifier) => {
      const requested: URL[] = [];
      vi.stubGlobal('fetch', async (input: string) => {
        const url = new URL(input);
        requested.push(url);
        if (url.searchParams.has('ids')) {
          return Response.json({
            m1: {
              id: 'm1',
              created_time: '2026-12-30T09:00:00+0000',
              from: { id: '200' },
              to: { data: [{ id: '100' }] },
              message: 'hi',
            },
          });
        }
        return Response.json({ messages: { data: [{ id: 'm1' }] } });
      });
      const recovery = metaRecovery(
        {
          internalId: '100',
          providerIdentifier,
          token: 'synthetic',
        } as any,
        'v27.0',
        (payload) =>
          FacebookProvider.metaDirectMessageEvents(
            payload,
            providerIdentifier === 'facebook' ? 'page' : 'instagram'
          ),
        async () => {}
      );
      await recovery.messages('thread-1');
      const fields = requested
        .find((u) => u.searchParams.has('ids'))!
        .searchParams.get('fields')!;
      expect(fields.includes('is_unsupported')).toBe(
        providerIdentifier !== 'facebook'
      );
      expect(fields).toContain('generic_template');
      expect(fields).toContain('audio_data');
      expect(fields).toContain('shares{id,name,description,link,type,url}');
      if (providerIdentifier === 'facebook') {
        expect(fields).toContain(',sticker');
        expect(fields).not.toContain(',story');
      } else {
        expect(fields).toContain(',story');
        expect(fields).not.toContain(',sticker');
      }
    }
  );
});

describe('TikTok stickers & webhook validation', () => {
  it('extracts stickerId and validated tiktokcdn stickerUrl for STICKER and EMOJI', () => {
    const validUrl = 'https://p16-sign.tiktokcdn-us.com/sticker.webp?x=1';
    expect(
      tiktokMessageContent(
        { sticker: { sticker_id: 's1', url: validUrl } },
        'STICKER'
      )
    ).toMatchObject({
      type: 'sticker',
      stickerId: 's1',
      display: { stickerUrl: validUrl },
    });
    expect(
      tiktokMessageContent(
        { emoji: { emoji_id: 'e1', url: 'https://p16.tiktokcdn.com/e.png' } },
        'EMOJI'
      )
    ).toMatchObject({
      type: 'sticker',
      stickerId: 'e1',
      display: { stickerUrl: 'https://p16.tiktokcdn.com/e.png' },
    });
    expect(
      tiktokMessageContent(
        { sticker: { sticker_id: 's2', url: 'https://evil.example/s.png' } },
        'STICKER'
      )
    ).toEqual({
      type: 'sticker',
      stickerId: 's2',
      replyToId: undefined,
    });
  });

  it('accepts null/empty optional fields and string text in tiktokMessageEvents', () => {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'tk-app');
    const events = tiktokMessageEvents({
      event: 'im_receive_msg',
      client_key: 'tk-app',
      user_openid: 'biz-1',
      content: JSON.stringify({
        from_user: { id: 'user-1', role: 'personal_account' },
        to_user: { id: 'biz-1', role: 'business_account' },
        from: null,
        to: '',
        unique_identifier: null,
        conversation_id: null,
        message_id: 'm-1',
        timestamp: 1700000000000,
        type: 'text',
        text: 'plain string',
      }),
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'text',
      text: 'plain string',
      direction: 'inbound',
      correspondentId: 'user-1',
    });
  });
});

describe('FacebookProvider sanitized fallback logging', () => {
  it('logs structural metadata only without raw URLs, query strings, text, or tokens', () => {
    const log = vi.spyOn(Logger, 'log').mockImplementation(() => {});
    const events = FacebookProvider.metaDirectMessageEvents(
      {
        object: 'instagram',
        entry: [
          {
            id: '100',
            messaging: [
              {
                sender: { id: '200' },
                recipient: { id: '100' },
                timestamp: 1700000000000,
                message: {
                  mid: 'm-fallback',
                  is_unsupported: false,
                  attachments: [
                    {
                      type: 'ig_sticker',
                      payload: {
                        access_token: 'sensitive',
                        signature: 'sensitive',
                        url: 'https://media.giphy.com/media/abc/giphy.gif?secret=1&access_token=tok',
                      },
                    },
                  ],
                  shares: [{ type: 'custom_share' }],
                },
              },
            ],
          },
        ],
      },
      'instagram'
    );
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('unsupported');
    expect(log).toHaveBeenCalledWith({
      operation: 'directMessageFallback',
      object: 'instagram',
      type: 'unsupported',
      isUnsupported: false,
      attachments: [
        {
          type: 'ig_sticker',
          keys: ['type', 'payload'],
          payloadKeys: ['url'],
          urlHost: 'media.giphy.com',
        },
      ],
      shareTypes: ['custom_share'],
    });
    const serialized = JSON.stringify(log.mock.calls);
    expect(serialized).not.toMatch(
      /secret=|access_token|sensitive|signature|giphy\.gif|m-fallback/
    );
  });
});
