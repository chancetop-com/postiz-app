import { it, expect, vi, describe, afterEach } from 'vitest';
import {
  metaMessageContent,
  tiktokMessageContent,
} from '@gitroom/nestjs-libraries/integrations/social/direct-message-content';
import { tiktokMessageEvents } from '@gitroom/nestjs-libraries/integrations/social/tiktok.messaging';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { missingContext } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/message.context';
import { attachmentFilename } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.filename';
import { storePrivateMedia } from '@gitroom/nestjs-libraries/upload/direct-message.stream';
import { Readable } from 'node:stream';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('inbox display normalization', () => {
  it.each(['requested', 'confirmed', 'declined', 'cancelled'])(
    'keeps %s appointments beside captions without turning IDs into links',
    (status) => {
      const booking = {
        status,
        booking_id: 'private-booking',
        start_time: 1739612400,
        end_time: 1739616000,
        timezone: 'Asia/Shanghai',
      };
      const live = metaMessageContent(
        {
          text: 'A note',
          attachments: [{ type: 'appointment_booking', payload: booking }],
        },
        'page'
      );
      const backfill = metaMessageContent(
        {
          message: 'A note',
          attachments: { data: [{ appointment_booking: booking }] },
        },
        'page'
      );
      expect(live).toEqual(backfill);
      expect(live).toMatchObject({
        text: 'A note',
        display: {
          cards: [
            {
              kind: 'appointment',
              appointment: { status, start: 1739612400000, end: 1739616000000 },
            },
          ],
        },
      });
      expect(JSON.stringify(live)).not.toContain('private-booking');
    }
  );
  it.each(['qa_button_card', 'qa_link_card'])(
    'merges %s formats and keeps answer buttons inert',
    (type) => {
      const live = tiktokMessageContent(
        {
          template: {
            type,
            elements: [
              {
                title: 'Which?',
                buttons: [{ text: 'Tea', url: 'https://example.com' }],
              },
            ],
          },
        },
        'template'
      );
      const backfill = tiktokMessageContent(
        {
          template: {
            type: type.toUpperCase(),
            title: 'Which?',
            buttons: [{ title: 'Tea' }],
          },
        },
        'TEMPLATE'
      );
      expect(live).toEqual(backfill);
      expect(live?.display?.cards?.[0]).toMatchObject({
        title: 'Which?',
        buttons: ['Tea'],
      });
    }
  );
  it('keeps separate links, merges legacy and new post and enriches all compatible template elements', () => {
    const url = 'https://www.instagram.com/p/42/';
    const content = metaMessageContent(
      {
        attachments: [
          { type: 'share', payload: { url } },
          { type: 'ig_post', payload: { url, title: 'One' } },
          { type: 'link', url },
        ],
      },
      'instagram'
    );
    expect(content?.display?.cards).toEqual([
      { kind: 'post', title: 'One', url },
      { kind: 'link', url },
    ]);
    const first = metaMessageContent(
      {
        attachments: [
          {
            type: 'template',
            payload: {
              elements: [{ default_action: { url } }, { title: 'Two' }],
            },
          },
        ],
      },
      'page'
    )!;
    const next = metaMessageContent(
      {
        attachments: [
          {
            type: 'template',
            payload: {
              elements: [
                { title: 'One', default_action: { url } },
                { title: 'Two', buttons: [{ title: 'Yes' }] },
              ],
            },
          },
        ],
      },
      'page'
    )!;
    expect(first.display?.cards?.[0].unavailable).toBeFalsy();
    expect(missingContext(first as any, next)?.display).toMatchObject({
      cards: [
        { title: 'One', url },
        { title: 'Two', buttons: ['Yes'] },
      ],
    });
  });
  it('accounts for unsupported siblings and never stores ephemeral or private media', () => {
    const url = 'https://scontent.cdninstagram.com/a.mp4';
    const data = metaMessageContent(
      {
        text: 'A note',
        attachments: [
          { type: 'media', payload: { url } },
          { type: 'unknown' },
          {
            type: 'image',
            payload: { url: url + '?private', is_private: true },
          },
          { type: 'ephemeral', payload: { url: url + '?ephemeral' } },
        ],
      },
      'instagram'
    );
    expect(data?.attachments).toEqual([
      { ordinal: 0, kind: 'file', detectKind: true, sourceUrl: url },
    ]);
    expect(data?.display?.missing?.map((x) => x.reason)).toEqual([
      'unknown',
      'restricted',
      'restricted',
    ]);
  });
  it('blocks a public-looking copy of a restricted asset within the same message', () => {
    const url = 'https://scontent.cdninstagram.com/restricted.mp4';
    const data = metaMessageContent(
      {
        attachments: [
          { type: 'media', payload: { url } },
          { type: 'video', payload: { url, is_private: true } },
        ],
      },
      'instagram'
    );
    expect(data?.attachments).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain(url);
    expect(data?.display?.missing).toEqual([
      { ordinal: 0, reason: 'restricted' },
      { ordinal: 1, reason: 'restricted' },
    ]);
  });
  it('keeps TikTok captions and distinguishes missing media from private content', () => {
    expect(
      tiktokMessageContent({ text: { body: 'Caption' }, video: {} }, 'video')
    ).toMatchObject({
      text: 'Caption',
      display: { missing: [{ reason: 'unavailable' }] },
    });
    expect(
      tiktokMessageContent(
        {
          text: 'Caption',
          template: { type: 'qa_link_card', title: 'Which?' },
        },
        'template'
      )
    ).toMatchObject({ text: 'Caption', type: 'template' });
  });
  it('does not attach IDs to reordered Q&A answers', () => {
    const qa = (buttons: object[]) =>
      tiktokMessageContent(
        { template: { type: 'QA_LINK_CARD', title: 'Choose', buttons } },
        'template'
      )!;
    const card = qa([{ text: 'A' }, { text: 'B' }]);
    const history = qa([
      { text: 'B', custom_id: 'b' },
      { text: 'A', custom_id: 'a' },
    ]);
    expect(missingContext(card as any, history)).toBeUndefined();
    const same = qa([
      { text: 'A', custom_id: 'a' },
      { text: 'B', custom_id: 'b' },
    ]);
    expect(missingContext(card as any, same)?.display).toMatchObject({
      cards: [{ optionKeys: expect.any(Array) }],
    });
  });
  it('marks newly recognized changes.messages as ineligible for a profile lookup', () => {
    const value = {
      sender: { id: '102' },
      recipient: { id: '101' },
      timestamp: 1700000000000,
      message: { mid: '1', text: 'Hello' },
    };
    const events = FacebookProvider.metaDirectMessageEvents(
      {
        object: 'page',
        entry: [{ id: '101', changes: [{ field: 'messages', value }] }],
      },
      'page'
    );
    expect(events).toMatchObject([{ skipProfile: true }]);
  });
  it.each([
    ['Good response', 'positive'],
    ['Bad response', 'negative'],
    ['Thumbs up', 'positive'],
    ['Thumbs down', 'negative'],
  ])(
    'normalizes Messenger feedback label %s only on the named merchant reply',
    (feedback, value) => {
      const event = {
        sender: { id: '202' },
        recipient: { id: '101' },
        timestamp: 1700000000000,
        response_feedback: { mid: 'target', feedback },
      };
      const events = FacebookProvider.metaDirectMessageEvents(
        {
          object: 'page',
          entry: [
            {
              id: '101',
              changes: [{ field: 'response_feedback', value: event }],
            },
          ],
        },
        'page'
      );
      expect(events).toMatchObject([
        {
          direction: 'outbound',
          platformMessageId: 'target',
          correspondentId: '202',
          change: { kind: 'feedback', value },
        },
      ]);
    }
  );
  it('keeps a normal TikTok message when the optional outer clock is null', () => {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'shop');
    const events = tiktokMessageEvents({
      event: 'im_receive_msg',
      client_key: 'shop',
      user_openid: 'account',
      create_time: null,
      content: JSON.stringify({
        from_user: { id: 'user', role: 'personal_account' },
        to_user: { id: 'account', role: 'business_account' },
        type: 'text',
        text: 'Hello',
        timestamp: 1700000000000,
        message_id: 'first',
      }),
    });
    expect(events).toMatchObject([
      {
        text: 'Hello',
        platformMessageId: 'first',
        occurredAt: new Date(1700000000000),
      },
    ]);
  });
  it('hides template content on explicit restriction and rejects a later sparse replay', () => {
    const first = metaMessageContent(
      {
        attachments: [
          {
            type: 'template',
            payload: {
              title: 'Visible',
              default_action: { url: 'https://example.org' },
            },
          },
        ],
      },
      'page'
    )!;
    const hidden = metaMessageContent(
      { attachments: [{ type: 'template', is_private: true }] },
      'page'
    )!;
    expect(missingContext(first as any, hidden)?.display).toEqual({
      cards: [{ kind: 'card', restricted: true, unavailable: true }],
    });
    expect(missingContext(hidden as any, first)).toBeUndefined();
  });
  it.each(['message_edits', 'response_feedback'])(
    'keeps other Page features when Meta rejects %s',
    async (rejected) => {
      let installed = ['messages', 'feed', 'mention'];
      const desired = [
        'messages',
        'messaging_postbacks',
        'message_edits',
        'response_feedback',
      ];
      const read = vi.fn(async (url: string, init: RequestInit) => {
        if (init.method !== 'POST')
          return Response.json({
            data: [{ id: '100', subscribed_fields: installed }],
          });
        const fields = new URL(url).searchParams
          .get('subscribed_fields')!
          .split(',');
        if (fields.includes(rejected))
          return Response.json(
            {
              error: {
                code: 100,
                message: 'Param subscribed_fields - got "' + rejected + '"',
              },
            },
            { status: 400 }
          );
        installed = fields;
        return Response.json({ success: true });
      });
      const fields = await FacebookProvider.metaSubscribe(
        read,
        'graph.facebook.com',
        'local',
        '100',
        desired
      );
      expect(new Set(fields)).toEqual(
        new Set([...desired.filter((x) => x !== rejected), 'feed', 'mention'])
      );
      expect(read).toHaveBeenCalledTimes(4);
    }
  );
  it('does not repeat a subscription write after an ambiguous network error', async () => {
    const read = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') throw Error('timeout');
      return Response.json({
        data: [{ id: '100', subscribed_fields: ['feed'] }],
      });
    });
    await expect(
      FacebookProvider.metaSubscribe(
        read,
        'graph.facebook.com',
        'local',
        '100',
        ['messages', 'message_edits']
      )
    ).rejects.toThrow('timeout');
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('keeps existing subscriptions on optional field rejection and skips writes if complete', async () => {
    const current = ['feed', 'messages', 'messaging_postbacks', 'custom'];
    const fetch = vi.fn(async (_url: string, init: RequestInit) =>
      init.method === 'POST'
        ? Response.json({ error: { code: 100 } }, { status: 400 })
        : Response.json({ data: [{ id: '100', subscribed_fields: current }] })
    );
    const subscribe = (fields: string[]) =>
      FacebookProvider.metaSubscribe(
        fetch,
        'graph.facebook.com',
        'local',
        '100',
        fields
      );
    expect(await subscribe(current)).toEqual(current);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await subscribe([...current, 'response_feedback'])).toEqual(current);
    expect(
      fetch.mock.calls.filter(([, init]) => init.method === 'POST')
    ).toHaveLength(1);
  });
});

async function store(bytes: Buffer, mime: string, detect = false) {
  const chunks: Buffer[] = [];
  const storage = {
    write: async (stream: Readable) => {
      for await (const chunk of stream) chunks.push(chunk);
    },
  };
  const result = await storePrivateMedia(
    storage as any,
    new Response(bytes, { headers: { 'content-type': mime } }),
    'file',
    new AbortController().signal,
    detect
  );
  expect(Buffer.concat(chunks)).toEqual(bytes);
  return result;
}
it.each(['text/csv', 'text/plain'])(
  'validates %s through end of stream',
  async (mime) => {
    expect((await store(Buffer.from('名称,数量\n花,2'), mime)).mimeType).toBe(
      mime
    );
    await expect(store(Buffer.from([0, 1, 2]), mime)).rejects.toThrow();
    await expect(store(Buffer.from([97, 0xe8]), mime)).rejects.toThrow();
  }
);
it('identifies generic media from actual bytes and retains only verified filenames', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  expect(await store(png, 'application/octet-stream', true)).toMatchObject({
    kind: 'image',
    mimeType: 'image/png',
  });
  await expect(store(png, 'video/mp4', true)).rejects.toThrow();
  expect(attachmentFilename('text/csv', '订单.csv')).toBe('订单.csv');
  expect(attachmentFilename('application/pdf', '../bad.pdf')).toBe(
    'attachment.pdf'
  );
  expect(attachmentFilename('application/pdf', 'invoice.exe')).toBe(
    'attachment.pdf'
  );
});
