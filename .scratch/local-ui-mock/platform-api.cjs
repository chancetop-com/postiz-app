'use strict';
// Local-only fixture. This file is preloaded by the mock launcher, never imported by Postiz.
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const root = resolve(__dirname, '../..');
const origin = 'http://localhost:4200';
const media = origin + '/uploads/ui-preview/';
const {
  ig,
  fb,
  metaScopes,
  callbackOrigin,
  tiktok: tiktokChannel,
} = require('./comment-data.cjs');
const {
  metaComments,
  tiktokComments,
  videoIds,
  previewImage,
} = require('./comment-api.cjs');
const platforms =
  /(^|\.)(facebook\.com|instagram\.com|tiktok\.com|tiktokapis\.com|facebook\.net|fbcdn\.net|cdninstagram\.com|tiktokcdn\.com)$/i;
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
const reply = (payload, status = 200) => Response.json(payload, { status });
const empty = () => reply({ data: [] });
const unsupported = () =>
  reply(
    { error: { message: 'Unimplemented local fixture' }, code: 50000 },
    501
  );
const isPlatform = (host) =>
  platforms.test(host.toLowerCase().replace(/\.$/, ''));
const invites = [
  [
    '18700000000000001',
    'mira.studio',
    'Weekend in the hills — new colorways for the spring collection.',
    'ridge.png',
  ],
  [
    '18700000000000002',
    'juno.films',
    'First light on the water. A little behind the scenes from our sunrise shoot.',
    'light.mp4',
  ],
  [
    '18700000000000003',
    'kai.outside',
    'Coastal trails and our favorite picnic spots.',
    'coast.png',
  ],
  [
    '18700000000000004',
    'the.weekend.edit',
    'A short collaboration with licensed audio. Preview unavailable.',
    null,
  ],
];
const history = [
  [
    '18600000000000001',
    'north.archive',
    'In the studio with @mockshop.studio — the morning edition.',
    'light.mp4',
    ago(2),
  ],
  [
    '18600000000000002',
    'studio.olive',
    'The coastal collection is here.',
    'coast.png',
    ago(5),
  ],
  [
    '18600000000000003',
    'alpine.journal',
    'Last stop before sunset.',
    'ridge.png',
    ago(9),
  ],
];
const sent = {
  ...require('./carousel-fixtures.cjs').sent,
  18012345678901234: [
    { id: '301', username: 'mira', invite_status: 'Accepted' },
  ],
  18012345678905678: [
    { id: '302', username: 'juno', invite_status: 'Pending' },
  ],
  987654321098765: [
    { id: '9988776655', name: 'Partner Page', invite_status: 'Accepted' },
  ],
};
const videos = tiktokChannel.posts.map((post, index) => ({
  item_id: post.id,
  caption: post.caption,
  thumbnail_url: post.media[0].thumbnail,
  video_views: 1300 + index * 194,
  likes: 132 + index * 17,
  comments: 18 + index,
  shares: 23 + index,
}));
// More than two pages for the DM picker. Keep the existing analytics dataset.
const topics = [
  'Studio tour',
  'Packing tips',
  'On the coast',
  'A day at the workshop',
  'Weekend lookbook',
  'Travel essentials',
  'Rainy day outfits',
  'Our design process',
  'New arrivals',
  'Community picks',
];
const pickerVideos = [
  ...videos,
  ...Array.from({ length: 50 }, (_, i) => ({
    item_id: String(7500000000000000004n + BigInt(i)),
    caption:
      topics[i % topics.length] +
      ' · Episode ' +
      (Math.floor(i / topics.length) + 1),
  })),
].map((video, index) => ({
  ...video,
  create_time: String(Math.floor(Date.now() / 1000) - (index + 1) * 86400),
}));
function insights(query) {
  if (query.has('breakdown')) return empty();
  const since = Number(query.get('since'));
  const until = Number(query.get('until'));
  const days = Math.min(
    90,
    Math.max(1, Math.round((until - since) / 86400) || 1)
  );
  const start = since || Math.floor(Date.now() / 1000);
  const data = (query.get('metric') || '').split(',').map((name, i) => {
    const base = /follows|follower_count/.test(name)
      ? 8
      : /reach|views|media_view/.test(name)
      ? 1510
      : /likes|engagements|interactions/.test(name)
      ? 162
      : 26;
    const values = Array.from({ length: days }, (_, j) => {
      const t = start + 86400 * j;
      return {
        end_time: new Date(t * 1000).toISOString(),
        value: Math.round(
          base *
            (1 +
              0.28 * Math.sin(t / 123457 + i) +
              0.16 * Math.cos(t / 28239 + i))
        ),
      };
    });
    return query.get('metric_type') === 'total_value'
      ? {
          name,
          total_value: { value: values.reduce((a, v) => a + v.value, 0) },
        }
      : { name, values };
  });
  return reply({ data });
}
function meta(url, method, body) {
  const [id, edge] = url.pathname.replace(/^\/v[\d.]+\//, '').split('/');
  const q = url.searchParams;
  const comment = metaComments(id, edge, q, method, body);
  if (comment) return comment;
  if (id === ig && edge === 'collaboration_invites') {
    if (method === 'GET')
      return reply({
        data: invites.map(
          ([media_id, media_owner_username, caption, file]) => ({
            media_id,
            media_owner_username,
            caption,
            ...(file && { media_url: media + file }),
          })
        ),
      });
    if (method === 'POST' && typeof body.accept === 'boolean') {
      const index = invites.findIndex(([key]) => key === body.media_id);
      if (index < 0)
        return reply({ error: { code: 100, error_subcode: 33 } }, 404);
      const [item] = invites.splice(index, 1);
      if (body.accept) history.unshift([...item, ago(0)]);
      return reply({ success: true });
    }
    return unsupported();
  }
  if (method === 'GET' && id === ig && edge === 'collaborative_media') {
    return reply({
      data: history.map(([id, username, caption, file, timestamp]) => ({
        id,
        username,
        caption,
        timestamp,
        media_type: file?.endsWith('.mp4') ? 'VIDEO' : 'IMAGE',
        ...(file && {
          media_url: media + file,
          thumbnail_url: media + file.replace('.mp4', '.png'),
          permalink: media + file,
        }),
      })),
    });
  }
  if (method === 'GET' && edge === 'collaborators' && Object.hasOwn(sent, id))
    return reply({ data: sent[id] });
  if (method === 'POST' && edge === 'messages')
    return reply({
      success: true,
      recipient_id: body.recipient?.id,
      ...(body.message && { message_id: 'mid.local.' + randomUUID() }),
    });
  if (method === 'POST' && edge === 'message_attachments')
    return reply({ attachment_id: 'local-' + randomUUID() });
  if (method !== 'GET') return unsupported();
  if (id === 'me' && q.get('fields') === 'id,instagram_business_account')
    return reply({ id: fb, instagram_business_account: { id: ig } });
  if (edge === 'conversations') return empty(); // the DB already contains the demo history
  if (q.get('fields')?.startsWith('messages.'))
    return reply({ id, messages: { data: [] } });
  if (edge === 'insights') return insights(q);
  if (edge === 'video_insights')
    return reply({
      data: [
        { name: 'fb_reels_total_plays', values: [{ value: 3670 }] },
        {
          name: 'post_video_likes_by_reaction_type',
          values: [{ value: { like: 202, love: 48 } }],
        },
        {
          name: 'post_video_social_actions',
          values: [{ value: { comment: 24, share: 36 } }],
        },
      ],
    });
  if (q.get('fields') === 'media_product_type')
    return reply({
      id,
      media_product_type: id.endsWith('5678') ? 'REELS' : 'FEED',
    });
  if (edge === 'permissions')
    return reply({
      data: [
        ...metaScopes,
        'instagram_business_manage_messages',
        'pages_manage_posts',
      ].map((permission) => ({ permission, status: 'granted' })),
    });
  if (edge === 'subscribed_apps')
    return reply({
      data: [
        {
          id: 'mock-meta-app',
          subscribed_fields: [
            'messages',
            'messaging_postbacks',
            'feed',
            'mention',
            'comments',
            'mentions',
          ],
        },
      ],
    });
  if (
    edge === 'posts' ||
    edge === 'feed' ||
    edge === 'media' ||
    edge === 'published_posts'
  )
    return empty();
  return unsupported();
}
function tiktok(url, method, body) {
  const api = url.pathname
    .replace(/^\/open_api\/v[\d.]+\/business\//, '')
    .replace(/\/$/, '');
  const comment = tiktokComments(url, api, method, body);
  if (comment) return comment;
  const ok = (data) => reply({ code: 0, message: 'OK', data });
  if (method === 'POST' && api === 'message/send')
    return ok({ message: { message_id: 'tt-local-' + randomUUID() } });
  if (method === 'POST' && api === 'message/media/upload')
    return ok({ media_id: 'tt-local-' + randomUUID() });
  if (method !== 'GET') return unsupported();
  if (api === 'message/capabilities/get')
    return ok({
      capability_infos: [
        { capability_type: 'IMAGE_SEND', capability_result: true },
      ],
    });
  if (api === 'message/conversation/list')
    return ok({ conversations: [], has_more: false });
  if (api === 'message/content/list')
    return ok({ messages: [], participants: [], has_more: false });
  if (api === 'get')
    return ok({
      has_advanced_access: true,
      is_business_account: true,
      followers_count: 2180,
      following_count: 91,
      total_likes: 5400,
      videos_count: 3,
    });
  if (api === 'video/list') {
    if (
      JSON.parse(url.searchParams.get('fields') || '[]').includes('create_time')
    ) {
      const limit = Math.min(
        20,
        Number(url.searchParams.get('max_count') || 10)
      );
      const before = Number(url.searchParams.get('cursor') || Date.now());
      const ids = JSON.parse(url.searchParams.get('filters') || '{}').video_ids;
      const directory = JSON.parse(url.searchParams.get('fields')).includes(
        'share_url'
      )
        ? pickerVideos.slice(0, videoIds.length)
        : pickerVideos;
      const pending = directory.filter(
        (post) =>
          (!ids || ids.includes(post.item_id)) &&
          Number(post.create_time) * 1000 < before
      );
      const rows = pending.slice(0, limit);
      return ok({
        videos: rows,
        has_more: pending.length > rows.length,
        cursor: rows.length ? Number(rows.at(-1).create_time) * 1000 : 0,
      });
    }
    const ids = JSON.parse(url.searchParams.get('filters') || '{}').video_ids;
    return ok({
      videos: videos.filter((v) => !ids || ids.includes(v.item_id)),
      has_more: false,
    });
  }
  return unsupported();
}
function mockFetch(next, log = console.info) {
  return async (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!isPlatform(url.hostname)) return next(input, options);
    const method = (options.method || input.method || 'GET').toUpperCase();
    const signal = options.signal || input.signal;
    signal?.throwIfAborted();
    const metaHost = ['graph.facebook.com', 'graph.instagram.com'].includes(
      url.hostname
    );
    let body = {};
    if (method === 'POST' || method === 'DELETE') {
      if (
        options.body instanceof URLSearchParams ||
        options.body instanceof FormData
      )
        body = Object.fromEntries(options.body);
      else if (
        typeof options.body === 'string' &&
        options.body.trimStart().startsWith('{')
      )
        body = JSON.parse(options.body);
      else if (
        input instanceof Request &&
        input.headers.get('content-type')?.includes('json')
      )
        body = await input.clone().json();
    }
    const response = metaHost
      ? await meta(url, method, body)
      : url.hostname === 'business-api.tiktok.com'
      ? await tiktok(url, method, body)
      : unsupported();
    // Never log request strings, auth headers or message contents.
    const endpoint = url.pathname.split('/').filter(Boolean).pop();
    log(
      '[ui-mock]',
      method,
      url.hostname,
      /^[a-z_]+$/.test(endpoint) ? endpoint : 'object',
      response.status
    );
    return response;
  };
}
module.exports = { mockFetch };
if (
  /\/apps\/(backend|orchestrator)\/src\/main(?:\.js)?$/.test(
    process.argv[1] || ''
  )
) {
  if (
    process.env.UI_MOCK_PLATFORMS !== '1' ||
    process.env.FRONTEND_URL !== origin ||
    process.env.UPLOAD_DIRECTORY !== resolve(root, 'tmp/ui-mock-uploads') ||
    process.env.NODE_ENV === 'production'
  )
    throw Error('UI fixtures require the dedicated local preview launcher');
  // Only the mock server advertises an HTTPS callback. Webhook registration
  // and readback stay inside mockFetch. Next still talks to localhost over HTTP.
  const localApi = process.env.NEXT_PUBLIC_BACKEND_URL;
  if (localApi !== 'http://localhost:3000')
    throw Error('Expected the local mock backend');
  process.env.NEXT_PUBLIC_BACKEND_URL = callbackOrigin;
  // Only the isolated preview uses HTTP. Resolve the fake CDN when Express
  // serializes the response, leaving platform validation and stored URLs intact.
  const application = require('express').application;
  const init = application.init;
  application.init = function (...args) {
    const result = init.apply(this, args);
    this.set('json replacer', (key, value) =>
      typeof value === 'string' &&
      value.startsWith(
        callbackOrigin + '/public/direct-messages/template-images/'
      )
        ? localApi + value.slice(callbackOrigin.length)
        : previewImage(key, value)
    );
    return result;
  };
  // Nest calls listen(port) without a host. Keep the standalone preview on this machine.
  if (process.env.UI_MOCK_LOOPBACK === '1') {
    const { Server } = require('node:http');
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (port, ...args) {
      if (String(port) === process.env.PORT) {
        if (args[0] == null || typeof args[0] === 'string') args.shift();
        args.unshift('127.0.0.1');
      }
      return listen.call(this, port, ...args);
    };
  }
  // Keep the local-storage card URL policy aligned with next dev.
  process.env.NODE_ENV = 'development';
  globalThis.fetch = mockFetch(globalThis.fetch);
  // The preview uses fetch. Reject platform traffic via other HTTP clients as well.
  for (const transport of [require('node:http'), require('node:https')]) {
    for (const key of ['request', 'get']) {
      const original = transport[key];
      transport[key] = function (target, ...args) {
        const options = typeof target === 'string' ? new URL(target) : target;
        const host = options?.hostname || options?.host || '';
        if (isPlatform(host.split(':')[0]))
          throw Error(
            'Only preview fetch fixtures are allowed for this platform'
          );
        return original.call(this, target, ...args);
      };
    }
  }
  console.info('[ui-mock] Platform API fixtures active', process.pid);
}
