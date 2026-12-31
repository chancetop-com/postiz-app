// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { Conversations } from '@gitroom/frontend/components/direct-messages/conversations';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openDrawer(
  identity: object,
  entries: object[],
  older?: (cursor: string) => Promise<Response>
) {
  const at = new Date().toISOString();
  const conversation = {
    id: 'thread',
    version: '1',
    correspondentId: 'scoped-18',
    lastActivityAt: at,
    preview: 'View conversation',
    unreadCount: 0,
    ...identity,
  };
  const messages = entries.map((message, index) => ({
    id: String(index),
    direction: 'inbound',
    type: 'text',
    version: '1',
    occurredAt: at,
    ...message,
  }));
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/direct-messages/events')
      return new Response(new ReadableStream(), {
        headers: { 'content-type': 'text/event-stream' },
      });
    if (path === '/direct-messages/conversations?integrationId=store')
      return Response.json({
        version: '1',
        conversations: [conversation],
        cursor: null,
        sync: [],
        labels: [],
      });
    if (older && path.includes('/messages?integrationId=store&before='))
      return older(path.split('before=')[1]);
    if (
      path ===
      '/direct-messages/conversations/thread/messages?integrationId=store'
    )
      return Response.json({
        version: '1',
        conversation,
        messages,
        hasOlder: !!older,
        before: older ? 'one' : null,
      });
    throw Error('Unexpected request: ' + path);
  });
  render(<Conversations integrationId="store" />);
  fireEvent.click(
    await screen.findByRole('button', { name: /View conversation/ })
  );
  const dialog = within(await screen.findByRole('dialog'));
  await dialog.findByRole('log');
  return dialog;
}

it.each(['instagram', 'instagram-standalone'])(
  'renders %s Story directly and keeps the reply when it expires',
  async (platform) => {
    const story = {
      id: '987',
      url: 'https://scontent.cdninstagram.com/story.jpg',
    };
    const dialog = await openDrawer(
      { platform, name: 'Ada', username: 'ada.shop', adReferral: true },
      [{ text: 'When?', story }]
    );
    expect(
      dialog.getByRole('link', { name: '@ada.shop' }).getAttribute('href')
    ).toBe('https://www.instagram.com/ada.shop/');
    expect(
      dialog
        .getByRole('link', { name: '@ada.shop' })
        .hasAttribute('data-tooltip-id')
    ).toBe(false);
    expect(
      dialog
        .getByRole('button', { name: 'Close' })
        .hasAttribute('data-tooltip-id')
    ).toBe(false);
    expect(dialog.getByText('Reply to an Instagram Story')).toBeTruthy();
    expect(dialog.getByText('Ad referral')).toBeTruthy();
    const image = dialog.getByRole('img', { name: 'Instagram Story' });
    expect(image.getAttribute('src')).toBe(story.url);
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(dialog.queryByRole('link', { name: /Download/ })).toBeNull();
    fireEvent.error(image);
    expect(dialog.getByText('[Story expired or unavailable]')).toBeTruthy();
    expect(dialog.getByText('When?')).toBeTruthy();
  }
);

it('distinguishes a mention, an unidentified Story and a reply, including expired previews', async () => {
  const dialog = await openDrawer({ platform: 'instagram' }, [
    { story: {}, display: { storyKind: 'mention' } },
    { story: {}, display: { storyKind: 'story' } },
    { story: { id: '42' }, display: { storyKind: 'reply' } },
  ]);
  const log = within(dialog.getByRole('log'));
  expect(log.getByText('Mention in an Instagram Story')).toBeTruthy();
  expect(log.getByText('Instagram Story')).toBeTruthy();
  expect(log.getByText('Reply to an Instagram Story')).toBeTruthy();
  expect(log.getAllByText('[Story expired or unavailable]')).toHaveLength(3);
  expect(log.queryByText('[Message unavailable]')).toBeNull();
});

it('shows quotes, stickers, cards and platform markers without a download for a private share', async () => {
  const dialog = await openDrawer({ platform: 'tiktok-business' }, [
    { quote: { text: 'Two coffees?', type: 'text' }, text: 'Yes' },
    { quote: { unavailable: true }, text: 'Sorry!' },
    { quote: { type: 'image' }, text: 'Nice!' },
    { type: 'sticker', stickerId: '369239263222822' },
    {
      type: 'sharedPost',
      display: { cards: [{ kind: 'post', unavailable: true }] },
    },
    {
      type: 'template',
      display: {
        cards: [{ kind: 'qa', title: 'Coffee?', buttons: ['Please'] }],
      },
    },
    { text: 'Welcome', display: { marketing: true, automation: 'AUTO_REPLY' } },
  ]);
  expect(dialog.getByText('Two coffees?').tagName).toBe('BLOCKQUOTE');
  expect(dialog.getByText('Quoted message')).toBeTruthy();
  expect(dialog.getByText('[Quoted message unavailable]')).toBeTruthy();
  expect(dialog.getByText('[Quoted media]')).toBeTruthy();
  expect(dialog.getByText('👍')).toBeTruthy();
  expect(dialog.getByText('Shared post')).toBeTruthy();
  expect(dialog.getByText('[Private, deleted or unavailable]')).toBeTruthy();
  expect(dialog.getByText('Coffee?')).toBeTruthy();
  expect(dialog.getByText('Please')).toBeTruthy();
  expect(dialog.getByText('Marketing message')).toBeTruthy();
  expect(dialog.getByText(/AUTO_REPLY/)).toBeTruthy();
  expect(dialog.queryByRole('link')).toBeNull();
  expect(dialog.queryByText('[Message unavailable]')).toBeNull();
});

it.each(['facebook', 'tiktok-business'])(
  'keeps %s display names and scoped IDs unlinked',
  async (platform) => {
    const facebook = platform === 'facebook';
    const dialog = await openDrawer(
      {
        name: 'Ada Liu',
        username: facebook ? null : 'ada.shop',
        platform,
        picture: facebook
          ? 'https://scontent.fbcdn.net/ada'
          : 'https://images.test/ada.jpg',
        mutualFollow: facebook ? null : true,
      },
      [{ text: 'Order' }]
    );
    expect(dialog.getByText('Ada Liu').closest('a')).toBeNull();
    expect(dialog.getByText('scoped-18').closest('a')).toBeNull();
    const header = dialog.getByRole('heading', { level: 2 }).closest('header')!;
    if (facebook) {
      expect(dialog.queryByRole('link')).toBeNull();
      fireEvent.error(dialog.getByRole('img', { name: 'Ada Liu' }));
      expect(within(header).getByText('AL')).toBeTruthy();
    } else {
      expect(
        dialog.getByRole('link', { name: '@ada.shop' }).getAttribute('href')
      ).toBe('https://www.tiktok.com/@ada.shop');
      expect(within(header).getByText('AL')).toBeTruthy();
      expect(dialog.getByText('Following each other')).toBeTruthy();
    }
  }
);

it('opens the whole share card once in a new tab and keeps unavailable cards inert', async () => {
  const url = 'https://www.instagram.com/reel/abc/';
  const dialog = await openDrawer({ platform: 'instagram' }, [
    {
      type: 'sharedPost',
      display: {
        cards: [
          {
            kind: 'reel',
            title: 'Sunrise',
            url,
            imageUrl: 'https://example.org/sun.jpg',
          },
          { kind: 'post', unavailable: true, url },
          { kind: 'post', title: 'No address' },
          { kind: 'link', title: 'Unsafe', url: 'javascript:alert(0)' },
        ],
      },
    },
  ]);
  const log = within(dialog.getByRole('log'));
  const card = log.getByRole('link');
  expect(card.getAttribute('href')).toBe(url);
  expect(card.getAttribute('target')).toBe('_blank');
  expect(card.getAttribute('rel')).toBe('noopener noreferrer');
  expect(log.getByText('Sunrise').closest('a')).toBe(card);
  expect(card.querySelector('img')).toBeTruthy();
  expect(log.queryByText('www.instagram.com')).toBeNull();
  expect(
    log.getByText('[Private, deleted or unavailable]').closest('a')
  ).toBeNull();
});

it('preserves surrounding text and opens only valid HTTP(S) addresses in a new tab', async () => {
  const text =
    '地址：https://example.com/p?q=a&b=2。Also (http://foo.test/x). javascript:bad https://user:secret@invalid.test https://%';
  const dialog = await openDrawer({ platform: 'facebook' }, [{ text }]);
  const links = within(dialog.getByRole('log')).getAllByRole('link');
  expect(links.map((a) => a.getAttribute('href'))).toEqual([
    'https://example.com/p?q=a&b=2',
    'http://foo.test/x',
  ]);
  expect(links[0].parentElement!.textContent).toBe(text);
  for (const link of links) {
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  }
});

it.each(['jpg', 'mp4'])(
  'opens a Story %s in the shared viewer without offering a download',
  async (ext) => {
    const url = 'https://scontent.cdninstagram.com/story.' + ext + '?v=2';
    const dialog = await openDrawer({ platform: 'instagram' }, [
      { text: 'Hi', story: { id: '1', url } },
    ]);
    fireEvent.click(dialog.getByRole('button', { name: 'Instagram Story' }));
    const viewer = dialog.getByRole('dialog', { name: 'Instagram Story' });
    expect(
      viewer.querySelector(ext === 'jpg' ? 'img' : 'video')?.getAttribute('src')
    ).toBe(url);
    if (ext === 'mp4')
      expect(viewer.querySelector('video')?.getAttribute('controlslist')).toBe(
        'nodownload'
      );
    else
      expect(viewer.querySelector('img')?.getAttribute('referrerpolicy')).toBe(
        'no-referrer'
      );
    expect(viewer.querySelector('[download]')).toBeNull();
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close' }));
    expect(
      dialog.queryByRole('dialog', { name: 'Instagram Story' })
    ).toBeNull();
  }
);

it('keeps card and button destinations separate, with inert archived and reply-only labels', async () => {
  const dialog = await openDrawer({ platform: 'facebook' }, [
    {
      type: 'template',
      display: {
        cards: [
          {
            kind: 'product',
            title: 'Travel bag',
            url: 'https://shop.test/bag',
            buttons: [
              { title: 'Size chart', url: 'https://shop.test/sizes' },
              'Ask',
            ],
          },
          { kind: 'qa', title: 'Size?', buttons: ['Large'] },
        ],
      },
    },
  ]);
  const links = within(dialog.getByRole('log')).getAllByRole('link');
  expect(links.map((a) => a.getAttribute('href'))).toEqual([
    'https://shop.test/bag',
    'https://shop.test/sizes',
  ]);
  expect(links[1].getAttribute('target')).toBe('_blank');
  expect(links[0].contains(links[1])).toBe(false);
  expect(dialog.getByText('Ask').closest('a')).toBeNull();
  expect(dialog.getByText('Large').closest('a')).toBeNull();
});

it('copies only the original message text including newlines, with feedback for clipboard denial', async () => {
  const writeText = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('denied'));
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const text = 'One\nhttps://shop.test/sizes';
  const dialog = await openDrawer({ platform: 'facebook' }, [
    { text, quote: { text: 'Do not copy' } },
    { type: 'image', text: 'Photo' },
    { direction: 'outbound', text: 'Second' },
  ]);
  const copies = dialog.getAllByRole('button', { name: 'Copy text' });
  expect(copies).toHaveLength(2);
  fireEvent.click(copies[0]);
  expect(await dialog.findByRole('button', { name: 'Copied' })).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith(text);
  fireEvent.click(copies[1]);
  expect(
    await dialog.findByRole('button', { name: 'Could not copy text' })
  ).toBeTruthy();
});

function historyPage(id: string, before?: string) {
  return Response.json({
    messages: [
      {
        id,
        version: '1',
        direction: 'outbound',
        type: 'text',
        text: 'Earlier ' + id,
        occurredAt: new Date().toISOString(),
      },
    ],
    hasOlder: !!before,
    before,
  });
}
async function pagedQuote(older: (cursor: string) => Promise<Response>) {
  const dialog = await openDrawer(
    { platform: 'facebook' },
    [{ text: 'Answer', quote: { id: 'original', text: 'Question' } }],
    older
  );
  fireEvent.click(
    dialog.getByRole('button', { name: /Quoted message.*Question/ })
  );
  return dialog;
}

it('locates an older quote in order and stops paging at the matching local ID', async () => {
  const older = vi.fn(async (cursor: string) =>
    cursor === 'one'
      ? historyPage('middle', 'two')
      : historyPage('original', 'three')
  );
  const dialog = await pagedQuote(older);
  const row = (await dialog.findByText('Earlier original')).closest(
    '[data-message-id]'
  );
  expect(row?.getAttribute('data-highlighted')).toBe('true');
  expect(document.activeElement).toBe(row);
  expect(older.mock.calls).toEqual([['one'], ['two']]);
});

it.each(['wheel', 'touchStart', 'pointerDown', 'keyDown'] as const)(
  'stops locating on %s before a delayed history response',
  async (event) => {
    let finish!: (r: Response) => void;
    const first = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const older = vi.fn(async (cursor: string) =>
      cursor === 'one' ? first : historyPage('original')
    );
    const dialog = await pagedQuote(older);
    const log = dialog.getByRole('log');
    fireEvent[event](log, { key: 'PageDown' });
    await act(async () => finish(historyPage('middle', 'two')));
    await dialog.findByText('Earlier middle');
    expect(older).toHaveBeenCalledTimes(1);
    expect(log.querySelector('[data-highlighted]')).toBeNull();
  }
);

it('stops at a failed page and never resumes the jump on retry', async () => {
  const older = vi
    .fn(async (cursor: string) =>
      cursor === 'one' ? historyPage('middle', 'two') : historyPage('original')
    )
    .mockResolvedValueOnce(new Response(null, { status: 500 }));
  const dialog = await pagedQuote(older);
  const retry = await dialog.findByRole('button', { name: 'Retry' });
  expect(older).toHaveBeenCalledTimes(1);
  fireEvent.click(retry);
  await dialog.findByText('Earlier middle');
  expect(older.mock.calls).toEqual([['one'], ['one']]);
});

it('renders TikTok sticker images and falls back to the label on load error', async () => {
  const stickerUrl = 'https://p16.tiktokcdn.com/sticker.webp';
  const dialog = await openDrawer({ platform: 'tiktok-business' }, [
    { type: 'sticker', stickerId: 'stk-9', display: { stickerUrl } },
  ]);
  const img = dialog.getByRole('img', { name: 'Sticker' });
  expect(img.getAttribute('src')).toBe(stickerUrl);
  expect(img.className).toContain('max-h-28');
  expect(img.className).toContain('max-w-28');
  expect(img.className).toContain('object-contain');
  fireEvent.error(img);
  expect(dialog.getByText('[Sticker stk-9]')).toBeTruthy();
});

it('reports an unavailable image-only card but keeps a caption when its cover fails', async () => {
  const dialog = await openDrawer({ platform: 'facebook' }, [
    {
      type: 'template',
      display: {
        cards: [
          { kind: 'card', imageUrl: 'https://shop.example/only.png' },
          {
            kind: 'card',
            imageUrl: 'https://shop.example/cover.png',
            title: 'Still useful',
          },
        ],
      },
    },
  ]);
  const log = dialog.getByRole('log');
  const images = log.querySelectorAll('img[alt=""]');
  expect(images).toHaveLength(2);
  images.forEach((image) => fireEvent.error(image));
  expect(
    within(log).getByText(
      '[This card cannot be displayed here. View it in the original app.]'
    )
  ).toBeTruthy();
  expect(within(log).getByText('Still useful')).toBeTruthy();
});

it('renders location cards, differentiates unavailable card vs share copy, and labels unsupported messages', async () => {
  const mapsUrl = 'https://www.google.com/maps/search/?api=1&query=37.7,-122.4';
  const dialog = await openDrawer({ platform: 'facebook' }, [
    {
      type: 'sharedContent',
      display: {
        cards: [
          {
            kind: 'location',
            title: 'Office',
            subtitle: '37.70000, -122.40000',
            url: mapsUrl,
          },
          { kind: 'card', unavailable: true },
          { kind: 'post', unavailable: true },
        ],
      },
    },
    { type: 'unsupported' },
  ]);
  const log = within(dialog.getByRole('log'));
  expect(log.getByText('Location')).toBeTruthy();
  expect(log.getByText('Office').closest('a')?.getAttribute('href')).toBe(
    mapsUrl
  );
  expect(
    log.getByText(
      '[This card cannot be displayed here. View it in the original app.]'
    )
  ).toBeTruthy();
  expect(log.getByText('[Private, deleted or unavailable]')).toBeTruthy();
  expect(
    log.getByText('[Unsupported message type. View it in the original app.]')
  ).toBeTruthy();
});

it('renders the appointment, verified answer, partial media and feedback states in the production drawer', async () => {
  const drawer = await openDrawer({ platform: 'facebook' }, [
    {
      text: 'Please confirm',
      display: {
        cards: [
          {
            kind: 'appointment',
            appointment: {
              status: 'confirmed',
              start: 1739612400000,
              end: 1739616000000,
              timezone: 'Asia/Shanghai',
            },
          },
        ],
      },
    },
    {
      direction: 'outbound',
      type: 'template',
      display: {
        cards: [
          {
            kind: 'qa',
            title: 'Which?',
            buttons: ['A', 'B'],
            selected: 1,
            qaStyle: 'text',
          },
        ],
      },
    },
    {
      text: 'Still visible',
      edited: true,
      display: {
        teamHint: 'Please help',
        missing: [{ ordinal: 1, reason: 'restricted' }],
      },
      attachments: [
        { id: 'one', ordinal: 0, kind: 'image', state: 'pending' },
        { id: 'two', ordinal: 2, kind: 'video', state: 'sourceExpired' },
      ],
    },
    { type: 'unsupported', withdrawn: true },
    {
      direction: 'outbound',
      feedback: 'positive',
      text: 'A reply',
      reactions: [{ emoji: '❤️', actor: 'correspondent' }],
    },
    { direction: 'outbound', feedback: 'negative', text: 'Another reply' },
    {
      type: 'template',
      display: {
        cards: [{ kind: 'card', url: 'https://example.org/details' }],
      },
    },
  ]);
  const log = within(drawer.getByRole('log'));
  for (const label of [
    'Confirmed',
    'Please confirm',
    'Still visible',
    'Edited',
    'Message unsent',
    'Team only',
    'Customer feedback · Helpful',
    'Customer feedback · Not helpful',
  ])
    expect(log.getByText(label)).toBeTruthy();
  expect(log.getByText(/Asia\/Shanghai/)).toBeTruthy();
  expect(log.getByLabelText('Selected answer').parentElement?.textContent).toBe(
    'B'
  );
  expect(log.getByRole('link').getAttribute('href')).toBe(
    'https://example.org/details'
  );
  expect(drawer.getByRole('log').textContent).toMatch(
    /Waiting for attachment.*Content restricted by platform.*Source expired/
  );
  expect(log.queryByText(/Unsupported message type/)).toBeNull();
});

it('displays coexisting referral and button labels and specific media failures', async () => {
  const drawer = await openDrawer({ platform: 'facebook' }, [
    { text: 'Yes', postbackPayload: 'internal', adReferral: true },
    { type: 'postback', text: 'Confirm', adReferral: true },
    {
      type: 'file',
      attachments: [
        { id: 'unsupported', state: 'unsupportedFormat', kind: 'file' },
        { id: 'expired', state: 'sourceExpired', kind: 'file' },
      ],
    },
  ]);
  const log = within(drawer.getByRole('log'));
  expect(log.getAllByText('Ad referral')).toHaveLength(2);
  for (const text of [
    'Quick reply',
    'Button selected',
    '[Source expired]',
    '[Unknown attachment format]',
  ])
    expect(log.getByText(text)).toBeTruthy();
  expect(log.queryByText('internal')).toBeNull();
});
it('shows a bottom-aligned decorative correspondent avatar on inbound messages only', async () => {
  const picture = 'https://scontent.fbcdn.net/ada';
  const dialog = await openDrawer(
    { platform: 'facebook', name: 'Ada Liu', picture },
    [
      { id: 'in-1', direction: 'inbound', text: 'Hello there' },
      { id: 'out-1', direction: 'outbound', text: 'Hi back' },
    ]
  );
  const log = dialog.getByRole('log');
  const inboundRow = log.querySelector('[data-message-id="in-1"]')!;
  const outboundRow = log.querySelector('[data-message-id="out-1"]')!;
  const avatar = inboundRow.querySelector('[aria-hidden="true"]');
  expect(avatar?.className).toContain('size-7');
  const img = avatar?.querySelector('img');
  expect(dialog.getAllByRole('img', { name: 'Ada Liu' })).toHaveLength(1);
  expect(img?.getAttribute('src')).toBe(picture);
  const alignRow = avatar?.parentElement;
  expect(alignRow?.className).toContain('items-end');
  expect(alignRow?.className).not.toContain('items-center');
  expect(alignRow?.textContent).toContain('Hello there');
  const time = inboundRow.querySelector('time')!;
  expect(alignRow?.className).toContain('grid-cols-[auto_minmax(0,1fr)]');
  expect(time.parentElement?.className).toContain('col-start-2');
  expect(
    outboundRow.querySelector('span[aria-hidden="true"].size-7')
  ).toBeNull();
  expect(outboundRow.querySelector('img')).toBeNull();

  cleanup();
  const igDialog = await openDrawer(
    { platform: 'instagram', name: 'Ada Liu' },
    [{ id: 'ig-1', direction: 'inbound', text: 'Question' }]
  );
  const igInbound = igDialog
    .getByRole('log')
    .querySelector('[data-message-id="ig-1"]')!;
  const initialsAvatar = igInbound.querySelector('[aria-hidden="true"]');
  expect(initialsAvatar?.className).toContain('size-7');
  expect(initialsAvatar?.textContent).toBe('AL');
});
