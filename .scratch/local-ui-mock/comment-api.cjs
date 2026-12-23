'use strict';
const {
  channels,
  tiktok,
  tiktokUsernames,
  callbackOrigin,
  instagramUsernames,
  messages,
  fb,
  ig,
  tt,
  metaScopes,
  tiktokScopes,
  shop,
} = require('./comment-data.cjs');
const now = Date.now();
const ago = (minutes) => Math.floor((now - minutes * 60000) / 1000);
const nextId = () => String(require('node:crypto').randomInt(1, 1e14));
const reply = (value) => Response.json(value);
const ok = (data) => reply({ code: 0, message: 'OK', data });
const success = () => reply({ success: true });
const posts = new Map();
const comments = new Map();
const blockedVisitors = new Set();
// The simulated platform only keeps small previews in memory. Return the
// same HTTPS-shaped references as the real providers, even in HTTP preview.
const pictures = new Map();
const photoUrl = (id) => 'https://comment-images.invalid/' + id + '.webp';
async function uploadPhoto(file, tiktok) {
  if (!(file instanceof Blob)) return reply({ code: 40002 });
  const image = require('sharp')(Buffer.from(await file.arrayBuffer()), {
    limitInputPixels: 40000000,
  });
  const { width, height } = await image.metadata();
  const id = nextId();
  const thumbnail = await image
    .rotate()
    .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
    .webp()
    .toBuffer();
  if (pictures.size >= 16) pictures.delete(pictures.keys().next().value);
  pictures.set(
    photoUrl(id),
    'data:image/webp;base64,' + thumbnail.toString('base64')
  );
  return tiktok
    ? ok({ image_uri: id, width, height })
    : reply({ id, images: [{ source: photoUrl(id) }] });
}

function previewImage(key, value) {
  if (
    key !== 'url' ||
    typeof value !== 'string' ||
    !value.startsWith('https://comment-images.invalid/')
  )
    return value;
  return (
    pictures.get(value) ?? 'http://localhost:4200/uploads/ui-preview/coast.png'
  );
}

for (const channel of channels) {
  for (const post of channel.posts) {
    const owner =
      post.access === 'collaborator' ? '992211' : channel.internalId;
    const time = new Date(now - post.days * 86400000).toISOString();
    posts.set(
      post.id,
      channel.internalId === fb
        ? {
            id: post.id,
            from: { id: owner },
            message: post.caption,
            created_time: time,
          }
        : {
            id: post.id,
            owner: { id: owner },
            caption: post.caption,
            timestamp: time,
            is_comment_enabled: true,
            media_product_type: post.id.endsWith('5678') ? 'REELS' : 'FEED',
          }
    );
    for (const row of messages(channel, post, now))
      comments.set(row.platformCommentId, row);
  }
}

function graphRow(row) {
  const common = {
    id: row.platformCommentId,
    like_count: row.likeCount,
    from: {
      id: row.authorId,
      name: row.displayName,
      username: row.username,
    },
  };
  if (posts.get(row.platformPostId).owner)
    return {
      ...common,
      text: row.text,
      timestamp: row.publishedAt,
      media: { id: row.platformPostId },
      hidden: row.visibility === 'hidden',
      parent_id: row.parentId,
      replies_count: row.replyCount,
    };
  return {
    ...common,
    message: row.text,
    ...(row.photoId && {
      attachment: {
        target: { id: row.photoId },
        media: { image: { src: photoUrl(row.photoId) } },
      },
    }),
    created_time: row.publishedAt,
    parent: { id: row.parentId || row.platformPostId },
    is_hidden: row.visibility === 'hidden',
    can_comment: true,
    can_reply_privately: true,
    user_likes: row.liked,
    reactions: { summary: { viewer_reaction: row.liked ? 'LIKE' : 'NONE' } },
  };
}

// Leave unrelated platform methods to the existing fixture (or its 501 fallback).
function metaComments(id, edge, q, method, body) {
  if (method === 'POST' && edge === 'messages' && body.recipient?.comment_id) {
    const source = comments.get(String(body.recipient.comment_id));
    if (!source?.authorId) return reply({ error: { code: 100 } });
    return reply({
      recipient_id: source.authorId,
      message_id: 'mid.local.' + require('node:crypto').randomUUID(),
    });
  }
  if (
    method === 'POST' &&
    id === 'me' &&
    edge === 'photos' &&
    body.published === 'false'
  )
    return uploadPhoto(body.source, false);
  if (id === fb && edge === 'blocked') {
    if (method === 'GET') {
      const uid = q.get('uid');
      return reply({ data: blockedVisitors.has(uid) ? [{ id: uid }] : [] });
    }
    if (method === 'POST') {
      const ids = JSON.parse(body.uid);
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        !ids.every((uid) => /^\d+$/.test(uid))
      )
        return Response.json({ error: { code: 100 } }, { status: 400 });
      for (const uid of ids) blockedVisitors.add(String(uid));
      return success();
    }
    if (method === 'DELETE' && body.uid) {
      blockedVisitors.delete(body.uid);
      return success();
    }
  }
  const post = posts.get(id);
  const item = comments.get(id);
  if (method === 'GET') {
    if (id === 'debug_token') {
      const input = q.get('input_token');
      if (
        ![
          'mock-token-facebook',
          'mock-token-instagram',
          'mock-user-instagram',
          'mock-user-facebook',
        ].includes(input)
      )
        return reply({ data: { is_valid: false } });
      return reply({
        data: {
          type: input.startsWith('mock-user-') ? 'USER' : 'PAGE',
          is_valid: true,
          app_id: 'mock-meta-app',
          profile_id: fb,
          scopes: metaScopes,
        },
      });
    }
    if (id === 'mock-meta-app' && edge === 'subscriptions')
      return reply({
        data: [
          {
            object: 'page',
            active: true,
            fields: ['feed', 'mention', 'messages', 'messaging_postbacks'],
          },
          {
            object: 'instagram',
            active: true,
            fields: ['comments', 'mentions', 'messages'],
          },
        ],
      });
    if (id === 'me' && !edge && q.get('fields') === 'id')
      return reply({ id: fb });
    if (id === 'me' && edge === 'accounts')
      return reply({
        data: [
          {
            id: fb,
            instagram_business_account: { id: ig },
            tasks: ['CREATE_CONTENT', 'MODERATE', 'MANAGE'],
          },
        ],
      });
    if (id === ig && edge === 'tags')
      return reply({
        data: [
          {
            id: '180770001',
            username: 'maple.outdoors',
            caption: '海岸系列 · 周末市集\n打卡周末市集，今天背的是海岸系列！',
            media_url: photoUrl('weekend-market'),
            permalink: 'https://www.instagram.com/p/MockMarket01/',
            timestamp: new Date(now - 5100000).toISOString(),
            media_type: 'IMAGE',
          },
        ],
      });
    if (post && !edge && q.get('fields') !== 'media_product_type')
      return reply(post);
    if (item && !edge) return reply(graphRow(item));
    if ((post || item) && (edge === 'comments' || edge === 'replies')) {
      const data = [...comments.values()].filter((row) =>
        item
          ? row.parentId === id
          : row.platformPostId === id &&
            (!row.parentId || q.get('filter') === 'stream')
      );
      return reply({ data: data.map(graphRow) });
    }
    return;
  }
  if (id === ig && edge === 'mentions' && body.message && body.media_id)
    return reply({ id: nextId() });
  if (
    (item || id === ig) &&
    edge === 'likes' &&
    ['POST', 'DELETE'].includes(method)
  ) {
    const target = item || comments.get(q.get('comment_id'));
    if (target) target.liked = method === 'POST';
    return success();
  }
  if (item && !edge) {
    if (method === 'DELETE') comments.delete(id);
    else if (method === 'POST' && body.message) item.text = body.message;
    else if (method === 'POST' && (body.is_hidden || body.hide))
      item.visibility =
        (body.is_hidden ?? body.hide) === 'true' ? 'hidden' : 'public';
    else return;
    return success();
  }
  if (
    method === 'POST' &&
    (body.message || pictures.has(photoUrl(body.attachment_id))) &&
    (edge === 'comments' || edge === 'replies') &&
    (post || item)
  ) {
    const platformPostId = item?.platformPostId || id;
    const channel = posts.get(platformPostId).owner?.id || fb;
    const key = nextId();
    comments.set(key, {
      platformPostId,
      platformCommentId: key,
      authorId: channel,
      username: instagramUsernames.get(channel),
      displayName: shop,
      parentId: item?.platformCommentId,
      text: body.message,
      photoId: body.attachment_id,
      publishedAt: new Date(),
      visibility: 'public',
      likeCount: 0,
      liked: false,
      replyCount: 0,
    });
    if (item) item.replyCount++;
    return reply({ id: key });
  }
}

const videoIds = tiktok.posts.map((post) => post.id);
const tiktokRows = tiktok.posts.flatMap((post) =>
  messages(tiktok, post, now).map((row) => ({
    video_id: row.platformPostId,
    comment_id: row.platformCommentId,
    parent_comment_id: row.parentId,
    display_name: row.displayName,
    username: row.username,
    text: row.text,
    create_time: Math.floor(row.publishedAt.getTime() / 1000),
    unique_identifier: row.authorId,
    status: row.visibility.toUpperCase(),
    like_count: row.likeCount,
    liked: row.liked,
  }))
);
const [caption, mention] = tiktok.mentions;
const videoMention = {
  item_id: caption.postId,
  caption: caption.text,
  creator_handle_name: caption.author,
  create_time: ago(caption.age),
};
const commentMention = {
  item_id: mention.postId,
  comment_id: mention.commentId,
  comment_text: mention.text,
  commenter_display_name: mention.author,
  video_create_time: ago(300),
  comment_create_time: ago(mention.age),
};
// In-memory readback only. Never register or contact a callback.
const callbackUrl = callbackOrigin + '/public/automations/tiktok-business';
const subscriptions = new Map([
  ['DIRECT_MESSAGE', callbackUrl],
  ['COMMENT', ''],
  ['BRAND_MENTION', ''],
]);
function tiktokComments(url, api, method, body) {
  const q = url.searchParams;
  if (api === 'webhook/list' || api === 'webhook/update') {
    const { app_id, event_type, secret } =
      method === 'GET' ? Object.fromEntries(q) : body;
    if (
      app_id !== 'mock-tiktok-app-id' ||
      secret !== 'local-preview-only' ||
      !subscriptions.has(event_type)
    )
      return;
    if (method === 'GET' && api === 'webhook/list')
      return ok({
        app_id,
        event_type,
        callback_url: subscriptions.get(event_type),
      });
    if (
      method === 'POST' &&
      api === 'webhook/update' &&
      !subscriptions.get(event_type) &&
      body.callback_url === callbackUrl
    ) {
      subscriptions.set(event_type, body.callback_url);
      return ok({});
    }
    return;
  }
  if (
    method === 'POST' &&
    url.pathname.endsWith('/tt_user/token_info/get/') &&
    body.app_id === 'mock-tiktok-app-id' &&
    body.access_token === 'mock-token-tiktok'
  )
    return ok({
      app_id: 'mock-tiktok-app-id',
      open_id: tt,
      scope: tiktokScopes,
    });
  if (method === 'GET') {
    if (api === 'mention/video/list')
      return ok({ videos: [videoMention], has_more: false });
    if (api === 'mention/comment/list')
      return ok({ comments: [commentMention], has_more: false });
    if (api === 'mention/comment/get') return ok({ comment: commentMention });
    if (api === 'mention/video/get') return ok({ video: videoMention });
    if (api !== 'comment/list' && api !== 'comment/reply/list') return;
    const rows = tiktokRows.filter((r) => r.video_id === q.get('video_id'));
    const ids = JSON.parse(q.get('comment_ids') || 'null');
    if (ids)
      return ok({
        comments: rows.filter((r) => ids.includes(r.comment_id)),
        has_more: false,
      });
    if (api === 'comment/reply/list')
      return ok({
        replies: rows.filter(
          (r) => r.parent_comment_id === q.get('comment_id')
        ),
        has_more: false,
      });
    const roots = rows
      .filter((r) => !r.parent_comment_id)
      .map((row) => {
        const replies = rows.filter(
          (r) => r.parent_comment_id === row.comment_id
        );
        return { ...row, reply_list: replies, reply_count: replies.length };
      });
    const field = {
      likes: 'like_count',
      replies: 'reply_count',
      create_time: 'create_time',
    }[q.get('sort_field')];
    if (field)
      roots.sort(
        (a, b) =>
          (q.get('sort_order') === 'asc' ? 1 : -1) * (a[field] - b[field])
      );
    return ok({ comments: roots, has_more: false });
  }
  if (method !== 'POST' || body.business_id !== tt) return;
  if (api === 'comment/image/upload') return uploadPhoto(body.image_file, true);
  const item = tiktokRows.find(
    (r) => r.comment_id === body.comment_id && r.video_id === body.video_id
  );
  if (
    (body.text || pictures.has(photoUrl(body.image_uri))) &&
    ((api === 'comment/create' && videoIds.includes(body.video_id)) ||
      (api === 'comment/reply/create' &&
        (item ||
          (body.video_id === commentMention.item_id &&
            body.comment_id === commentMention.comment_id))))
  ) {
    const created = {
      comment_id: nextId(),
      video_id: body.video_id,
      parent_comment_id: body.comment_id,
      display_name: shop,
      username: tiktokUsernames.get(shop),
      unique_identifier: tt,
      text: body.text,
      image_url: body.image_uri ? photoUrl(body.image_uri) : undefined,
      create_time: Math.floor(Date.now() / 1000),
      status: 'PUBLIC',
      like_count: 0,
      liked: false,
    };
    tiktokRows.push(created);
    return ok(created);
  }
  if (!item) return;
  if (api === 'comment/like') item.liked = body.action === 'LIKE';
  else if (api === 'comment/hide')
    item.status = body.action === 'HIDE' ? 'HIDDEN' : 'PUBLIC';
  else if (api === 'comment/delete')
    tiktokRows.splice(tiktokRows.indexOf(item), 1);
  else return;
  return ok({});
}
module.exports = { metaComments, tiktokComments, videoIds, previewImage };
