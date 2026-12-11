const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const local = createRequire(process.cwd() + '/package.json');
const { PrismaClient } = local('@prisma/client');
const Redis = local('ioredis');
const { sign } = local('jsonwebtoken');
const base = process.env.BACKEND_INTERNAL_URL;
assert.equal(
  process.env.DATABASE_URL,
  'postgresql://postiz:local-only@127.0.0.1:55416/startup16'
);
assert.equal(process.env.REDIS_URL, 'redis://127.0.0.1:56316');
assert.equal(base, 'http://127.0.0.1:52916');

const db = new PrismaClient(),
  redis = new Redis(process.env.REDIS_URL);
async function main() {
  const user = await db.user.upsert({
    where: { id: 'local-test-user' },
    update: {},
    create: {
      id: 'local-test-user',
      email: 'merchant@example.invalid',
      providerName: 'LOCAL',
      timezone: 0,
    },
  });
  const auth = sign(
    {
      id: user.id,
      email: user.email,
      providerName: user.providerName,
      activated: true,
    },
    process.env.JWT_SECRET
  );
  for (const name of ['a', 'b']) {
    const id = 'local-org-' + name;
    await db.organization.upsert({
      where: { id },
      update: {},
      create: { id, name },
    });
    await db.userOrganization.upsert({
      where: { userId_organizationId: { userId: user.id, organizationId: id } },
      update: {},
      create: { userId: user.id, organizationId: id, role: 'SUPERADMIN' },
    });
    await db.integration.upsert({
      where: { id: 'local-channel-' + name },
      update: {},
      create: {
        id: 'local-channel-' + name,
        internalId: 'local-id-' + name,
        organizationId: id,
        type: 'social',
        name: 'Local channel ' + name,
        providerIdentifier: 'x',
        token: 'synthetic',
        tokenExpiration: new Date('2099-01-01'),
      },
    });
    await redis.set(
      'integration:' + id + ':local-channel-' + name + ':7',
      JSON.stringify([{ label: 'impressions', total: name === 'a' ? 26 : 57 }])
    );
  }
  const request = async (path, options = {}) => {
    const res = await fetch(base + path, {
      ...options,
      headers: { auth, showorg: 'local-org-a', ...options.headers },
    });
    const body = await res.text();
    console.log(options.method || 'GET', path, res.status, body.slice(0, 350));
    return [res.status, body];
  };
  assert.deepEqual(await request('/'), [200, 'App is running!']);
  const file = new FormData();
  file.append(
    'file',
    new Blob(
      [
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64'
        ),
      ],
      { type: 'image/png' }
    ),
    'ordinary.png'
  );
  const [uploaded, rawMedia] = await request('/media/upload-server', {
    method: 'POST',
    body: file,
  });
  assert.equal(uploaded, 201);
  const media = JSON.parse(rawMedia);
  assert.ok(media.path.includes('/uploads/'));
  assert.equal(
    (await db.media.findUniqueOrThrow({ where: { id: media.id } }))
      .organizationId,
    'local-org-a'
  );
  const date = new Date(Date.now() + 86400000).toISOString();
  const [scheduled, rawPost] = await request('/posts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'schedule',
      date,
      shortLink: false,
      tags: [],
      posts: [
        {
          integration: { id: 'local-channel-a' },
          value: [{ content: 'local scheduled post', image: [] }],
          settings: { who_can_reply_post: 'everyone' },
        },
      ],
    }),
  });
  assert.equal(scheduled, 201);
  const post = await db.post.findUniqueOrThrow({
    where: { id: JSON.parse(rawPost)[0].postId },
  });
  assert.equal(post.organizationId, 'local-org-a');
  assert.equal(post.state, 'QUEUE');
  console.log(
    'Confirmed scheduled post',
    post.id,
    post.state,
    post.publishDate.toISOString()
  );
  for (const [org, channel, count] of [
    ['a', 'a', 26],
    ['b', 'b', 57],
  ]) {
    const [status, body] = await request(
      '/analytics/local-channel-' + channel + '?date=7',
      { headers: { showorg: 'local-org-' + org } }
    );
    assert.equal(status, 200);
    assert.equal(JSON.parse(body)[0].total, count);
  }
  const [status, body] = await request('/analytics/local-channel-a?date=7', {
    headers: { showorg: 'local-org-b' },
  });
  assert.ok(status >= 400);
  assert.ok(!body.includes('impressions'));
  console.log('Self-hosted HTTP acceptance passed');
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
    await redis.quit();
  });
