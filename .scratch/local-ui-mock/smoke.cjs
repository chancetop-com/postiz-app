const assert = require('node:assert/strict');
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
  for (const url of [
    meta + 'unknown',
    'https://graph.instagram.com/v24.0/me/unknown',
    tt + 'unknown',
    'https://open.tiktokapis.com/v2/unknown',
  ])
    assert.equal((await api(url)).status, 501);
  assert.equal(calls.length, 0);
  console.log(
    'Simulation passed: IG accept/decline, IG/FB statuses, DMs, uploads, analytics, TikTok, blocked unsupported routes. Network calls:',
    calls.length
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
