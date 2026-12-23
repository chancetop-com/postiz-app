const assert = require('node:assert/strict');
const { previewImage } = require('./comment-api.cjs');
const { mockFetch } = require('./platform-api.cjs');
const calls = [];
const api = mockFetch(
  (url) => {
    calls.push(url);
    throw Error('No network allowed');
  },
  () => {}
);
const meta = 'https://graph.facebook.com/v24.0/';
const ig = meta + '178955000000001/';
const tt = 'https://business-api.tiktok.com/open_api/v1.3/business/';
async function get(url, body) {
  const r = await api(
    url,
    body ? { method: 'POST', body: JSON.stringify(body) } : undefined
  );
  assert.equal(r.status, 200);
  return r.json();
}
(async () => {
  const inbox = async () =>
    (await get(ig + 'collaboration_invites?limit=50')).data;
  const accepted = async () => (await get(ig + 'collaborative_media')).data;
  const before = await inbox();
  assert.equal(before.length, 4);
  assert.equal((await accepted()).length, 3);
  for (const [i, accept] of [
    [0, true],
    [1, false],
  ])
    assert.equal(
      (
        await get(ig + 'collaboration_invites', {
          media_id: before[i].media_id,
          accept,
        })
      ).success,
      true
    );
  assert.equal((await inbox()).length, 2);
  assert.equal((await accepted())[0].id, before[0].media_id);
  assert.equal((await accepted()).length, 4);
  for (const id of [
    '18012345678901234',
    '18012345678905678',
    '987654321098765',
  ])
    assert.ok((await get(meta + id + '/collaborators')).data[0].invite_status);
  for (const id of ['me', '100200300400']) {
    const res = await get(meta + id + '/messages', {
      recipient: { id: '123' },
      message: { text: 'preview' },
    });
    assert(res.message_id.startsWith('mid.local.'));
    assert.equal(res.recipient_id, '123');
    assert.equal(
      (
        await get(meta + id + '/messages', {
          recipient: { id: '123' },
          sender_action: 'react',
        })
      ).recipient_id,
      '123'
    );
    assert((await get(meta + id + '/message_attachments', {})).attachment_id);
    assert(
      (
        await get(
          meta + id + '/insights?metric=views&since=1777777777&until=1778382577'
        )
      ).data[0].values.length === 7
    );
  }
  assert(
    (await get(tt + 'message/send/', {})).data.message.message_id.startsWith(
      'tt-local-'
    )
  );
  assert.equal((await get(tt + 'video/list/')).data.videos.length, 3);
  // Each resource has its own setting, even when they share a destination.
  const callback_url =
    'https://preview.invalid/public/automations/tiktok-business';
  const app = { app_id: 'mock-tiktok-app-id', secret: 'local-preview-only' };
  const subscription = async (event_type) =>
    (
      await get(
        tt + 'webhook/list/?' + new URLSearchParams({ ...app, event_type })
      )
    ).data;
  const messaging = await subscription('DIRECT_MESSAGE');
  assert.equal(messaging.callback_url, callback_url);
  for (const event_type of ['COMMENT', 'BRAND_MENTION']) {
    assert.equal((await subscription(event_type)).callback_url, '');
    assert.equal(
      (await get(tt + 'webhook/update/', { ...app, event_type, callback_url }))
        .code,
      0
    );
    assert.deepEqual(await subscription(event_type), {
      app_id: app.app_id,
      event_type,
      callback_url,
    });
  }
  assert.equal((await subscription('COMMENT')).callback_url, callback_url);
  assert.deepEqual(await subscription('DIRECT_MESSAGE'), messaging);
  const [page] = (await get(meta + 'me/subscribed_apps')).data;
  const objects = (await get(meta + page.id + '/subscriptions')).data;
  for (const [object, fields] of [
    ['page', ['messages', 'messaging_postbacks', 'feed', 'mention']],
    ['instagram', ['messages', 'comments', 'mentions']],
  ]) {
    const active = objects.find(
      (item) => item.active && item.object === object
    );
    for (const field of fields) {
      assert(active.fields.includes(field));
      assert(page.subscribed_fields.includes(field));
    }
  }
  const picker = new URL(tt + 'video/list/');
  picker.searchParams.set('fields', JSON.stringify(['item_id', 'create_time']));
  picker.searchParams.set('max_count', '20');
  const ids = new Set();
  for (const size of [20, 20, 13]) {
    const { videos, cursor, has_more } = (await get(picker.href)).data;
    assert.equal(videos.length, size);
    videos.forEach((post) => ids.add(post.item_id));
    assert.equal(has_more, size === 20);
    picker.searchParams.set('cursor', cursor);
  }
  assert.equal(ids.size, 53);
  assert.equal(
    (await get(tt + 'message/capabilities/get/')).data.capability_infos[0]
      .capability_result,
    true
  );
  assert.equal(
    (await get(tt + 'message/conversation/list/')).data.has_more,
    false
  );
  // The UI and the providers must agree on thread IDs, affiliation and write readback.
  const pagePost = meta + '987654321098765/comments?filter=stream';
  const thread = (await get(pagePost)).data;
  const followup = thread.find((row) =>
    row.message?.includes('Shanghai store')
  );
  assert(thread.some((row) => row.id === followup.parent.id));
  const target = thread.find((row) => row.message?.includes('daypack'));
  const blocked = meta + require('./comment-data.cjs').fb + '/blocked';
  const uid = target.from.id;
  for (const method of ['POST', 'DELETE']) {
    const change = await api(blocked, {
      method,
      body: new URLSearchParams({
        uid: method === 'POST' ? JSON.stringify([uid]) : uid,
      }),
    });
    assert.equal((await change.json()).success, true);
    const current = await get(blocked + '?uid=' + uid);
    assert.deepEqual(current.data, method === 'POST' ? [{ id: uid }] : []);
  }
  const fbReply = await api(meta + target.id + '/comments', {
    method: 'POST',
    body: new URLSearchParams({ message: 'Yes, it fits.' }),
  });
  const published = await fbReply.json();
  const saved = (await get(pagePost)).data.find(
    (row) => row.id === published.id
  );
  assert.equal(saved.parent.id, target.id);
  assert.equal(saved.message, 'Yes, it fits.');
  assert.equal((await get(meta + '30101')).media.id, '18012345678901234');
  assert(
    (await get(ig + 'tags')).data.some(
      (row) => row.username === 'maple.outdoors'
    )
  );

  const file = new Blob(
    [
      await require('sharp')({
        create: { width: 360, height: 420, channels: 3, background: 'blue' },
      })
        .png()
        .toBuffer(),
    ],
    { type: 'image/png' }
  );
  const upload = new FormData();
  upload.set('source', file, 'reply.png');
  upload.set('published', 'false');
  const photo = await (
    await api(meta + 'me/photos', { method: 'POST', body: upload })
  ).json();
  const withImage = await (
    await api(meta + target.id + '/comments', {
      method: 'POST',
      body: new URLSearchParams({ attachment_id: photo.id }),
    })
  ).json();
  const sent = (await get(pagePost)).data.find(
    (row) => row.id === withImage.id
  );
  assert.equal(sent.attachment.media.image.src, photo.images[0].source);
  assert.match(
    previewImage('url', photo.images[0].source),
    /^data:image\/webp;base64,/
  );
  const item = '7500000000000000001';
  const form = new FormData();
  form.set('business_id', 'tt-openid-mock-1');
  form.set('image_file', file, 'reply.png');
  const { data: picture } = await (
    await api(tt + 'comment/image/upload/', { method: 'POST', body: form })
  ).json();
  assert.equal(picture.height, 420);
  const sentPicture = await get(tt + 'comment/create/', {
    business_id: 'tt-openid-mock-1',
    video_id: item,
    image_uri: picture.image_uri,
  });
  assert.match(
    previewImage('url', sentPicture.data.image_url),
    /^data:image\/webp;base64,/
  );
  const list = tt + 'comment/list/?video_id=' + item;
  const liked = (await get(list + '&sort_field=likes&sort_order=desc')).data
    .comments;
  assert.equal(liked[0].display_name, 'Ari Wu');
  const { comment_id } = (
    await get(tt + 'comment/reply/create/', {
      business_id: 'tt-openid-mock-1',
      video_id: item,
      comment_id: liked[0].comment_id,
      text: 'In stock.',
    })
  ).data;
  const replies = (
    await get(
      tt +
        'comment/reply/list/?video_id=' +
        item +
        '&comment_id=' +
        liked[0].comment_id
    )
  ).data.replies;
  assert.equal(
    replies.find((row) => row.comment_id === comment_id).text,
    'In stock.'
  );
  assert.equal(
    (await get(tt + 'mention/comment/list/')).data.comments.length,
    1
  );
  for (const url of [
    meta + 'unknown',
    'https://graph.instagram.com/v24.0/me/unknown',
    tt + 'unknown',
    'https://open.tiktokapis.com/v2/unknown',
  ])
    assert.equal((await api(url)).status, 501);
  assert.equal(calls.length, 0);
  console.log(
    'Simulation passed: IG accept/decline, IG/FB statuses, DMs, uploads, analytics, comments, mentions, subscriptions, TikTok, blocked unsupported routes. Network calls:',
    calls.length
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
