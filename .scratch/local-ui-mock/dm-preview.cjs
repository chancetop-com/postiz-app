// Local Mock Shop only. No provider requests and no need to reseed existing users.
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { PrismaClient } = require('@prisma/client');
const Redis = require('ioredis');
const reaction = require('./dm-reaction.cjs');
const org = '11111111-1111-4111-8111-111111111111';
const integrations = {
  fb: 'mockintfacebook01',
  ig: 'mockintinstagram1',
  tk: 'mockinttiktokbus1',
};
const platforms = { fb: 'facebook', ig: 'instagram', tk: 'tiktok-business' };
const port = 4211;
const uploads = path.resolve('tmp/ui-mock-uploads');
const publicMedia = 'http://localhost:4200/uploads/ui-preview/';
const media = (file) => publicMedia + file;
const preview = 'http://localhost:4200/direct-messages';
const labels = ['Lookbook', 'Follow up', 'Wholesale'];
const count = 112;
const targets = [0, 1, 2, 3, 111];
const ago = (minutes) => new Date(Date.now() - minutes * 60000);
const stable = (key) => {
  const hex = createHash('sha256')
    .update('mock-shop:dm-ui-v1:' + key)
    .digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '4' + hex.slice(13, 16),
    'a' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
};
const thread = (key, i) => stable(key + '-' + i);
const prefix = 'demodm-';
const identity = (key, i) => prefix + key + '-' + i;
const dbUrl = new URL(process.env.DATABASE_URL);
const redisUrl = new URL(process.env.REDIS_URL);
for (const u of [dbUrl, redisUrl])
  assert(['localhost', '127.0.0.1'].includes(u.hostname), 'loopback only');
assert(
  dbUrl.pathname === '/postiz_ui_mock' &&
    process.env.UPLOAD_DIRECTORY === uploads &&
    process.env.UI_MOCK_PLATFORMS === '1',
  'use local UI mock launcher only'
);
const db = new PrismaClient();
const redis = new Redis(process.env.REDIS_URL, {
  maxRetriesPerRequest: 1,
  connectTimeout: 2200,
  enableOfflineQueue: true,
});
redis.on('error', () => console.warn('Local mock Redis unavailable'));
async function check() {
  const [row] = await db.$queryRaw`SELECT current_database() AS name`;
  assert(row.name === 'postiz_ui_mock');
  assert.equal(await fs.realpath(uploads), uploads);
  assert.equal(await fs.realpath(uploads + '-dm'), uploads + '-dm');
  assert.equal(await redis.ping(), 'PONG');
  const owner = await db.organization.findFirst({
    where: { id: org, name: 'Mock Shop (local UI)' },
    select: { id: true },
  });
  assert(owner, 'Mock Shop required');
}
async function channel(tx, key, delta) {
  const id = integrations[key];
  assert(Object.hasOwn(integrations, key));
  const result = await tx.directMessageCapability.update({
    where: {
      integrationId: id,
      organizationId: org,
      retired: false,
      providerIdentifier: platforms[key],
    },
    data: { syncSeq: { increment: BigInt(delta) } },
    select: {
      integrationId: true,
      archiveGeneration: true,
      internalId: true,
      providerIdentifier: true,
      syncSeq: true,
      probeId: true,
    },
  });
  return result;
}
async function wake(change) {
  return redis.publish('postiz:direct-messages:changes', JSON.stringify(change));
}
const inbound = (text, fields = {}) => ({ text, ...fields });
const outbound = (text, fields = {}) => ({ out: true, text, ...fields });
const attachment = (file, fields = {}) => ({
  type: file.endsWith('.mp4')
    ? 'video'
    : file.endsWith('.wav')
    ? 'audio'
    : file.endsWith('.txt')
    ? 'file'
    : 'image',
  files: [file],
  ...fields,
});
const card = (kind, title, subtitle, file, buttons) => ({
  kind,
  title,
  subtitle,
  ...(file ? { imageUrl: media(file), url: media(file) } : {}),
  ...(buttons ? { buttons } : {}),
});
const share = (...cards) => ({
  type: cards[0].kind === 'post' ? 'sharedPost' : 'sharedContent',
  display: { cards },
});
const template = (...cards) => ({
  type: 'template',
  out: true,
  display: { cards },
});
function gallery(key) {
  const scenes = [
    inbound(
      '你好，想给周末的旅行选一套轻便装备。',
      key === 'tk' ? {} : { ad: true }
    ),
    outbound('欢迎来到 Mock Shop ✨', {
      origin: 'platformAutomation',
      display: { automation: 'WELCOME_MESSAGE' },
    }),
    outbound('评论区提到的海边路线发给你啦。', {
      origin: 'commentAutomation',
      ruleName: '海岛路线',
    }),
    outbound('本周会员可以先看新品。', { display: { marketing: true } }),
    outbound('我来帮你确认尺码。', { tag: 'HUMAN_AGENT' }),
    template(
      card('card', '先选一个目的地', '我会按目的地推荐合适的装备。', null, [
        '海边',
        '山间',
        '城市',
      ])
    ),
    inbound('海边', { type: 'postback', postbackPayload: 'route_beach' }),
    inbound('两天一夜', { postbackPayload: 'weekend' }),
    share(card('post', '初夏海岸', '沿着海岸线看第一缕阳光。', 'coast.png')),
    share(
      card('reel', '帆船日记', 'Tap to watch the short film', 'sail-bay.png')
    ),
    share({
      kind: 'link',
      title: '查看旅行清单',
      subtitle: 'Mock Shop · Weekend edit',
      url: media('ridge.png'),
    }),
    share(
      card('product', 'Seaside Tote · 湖蓝', '¥ 268 · 28 L', 'sail-bay.png', [
        '查看详情',
        '询问库存',
      ])
    ),
    share(
      card('qa', '如何选尺寸？', 'How much can I carry?', null, [
        '20 L 日常',
        '28 L 周末',
      ])
    ),
    share({ kind: 'post', unavailable: true }),
    share({ kind: 'reel', unavailable: true }),
    { type: 'unsupported' },
    inbound('之前那个链接失效了。', { quote: 'missing' }),
    { type: 'sticker', stickerId: '688902424562211' },
    inbound('可以看看别的颜色吗？', { reaction: '💛' }),
    outbound('当然，下面是两款不同的配色。', { read: true }),
    template(
      card('card', '海风蓝', '轻量防泼水', 'coast.png', [
        '查看颜色',
        '加入心愿单',
      ]),
      card('card', '暮霞粉', '新品首发', 'dusk-balloon.png', ['查看尺寸'])
    ),
    inbound('我平时用 13 英寸的电脑，能装下吗？'),
    outbound('可以，内层有单独的电脑隔间。', {
      quote: 21,
      read: true,
      reaction: '❤️',
    }),
    inbound('发两张照片给你参考一下。'),
    attachment('coast.png', { files: ['coast.png', 'dusk-balloon.png'] }),
    outbound('这个配色和你的外套很搭。', { quote: 24, read: true }),
    attachment('sail-bay.mp4', { reaction: '🔥' }),
    attachment('sample.wav'),
    attachment('packing-list.txt', { out: true, read: true }),
    attachment('light.png', {
      out: true,
      text: '这是日出时的实拍。',
      read: true,
    }),
    { type: 'sticker', stickerId: '369239263222822' },
    inbound('太好了！🌊 🎒 ✨', { reaction: '👍' }),
    outbound('我先留一件，下午发货。', { read: true, reaction: '😍' }),
    inbound('能再确认一下发货时间吗？\n周五前要收到，周六一早就要出发了。'),
    outbound('没问题。\n• 今天 16:00 前确认\n• 明天发出\n• 预计周四送达', {
      quote: 33,
      read: true,
    }),
    inbound(
      'Great, thank you! Can I change the delivery address later? 还有一件事情，想顺便给朋友带一只同款，包装上能不能加一张手写的小卡片，写上「下次去看海」？'
    ),
    attachment('light.mp4', { out: true, read: true }),
    inbound('收到视频了，海边这款很喜欢！', { reaction: '❤️' }),
    outbound('已经帮你备注好了。'),
    inbound('这套就很合适。还有其他颜色吗？'),
  ];
  return scenes;
}
const topics = [
  '确认订单',
  '咨询发货',
  '修改地址',
  '选择尺码',
  '确认颜色',
  '查看库存',
  '礼品包装',
  '配送进度',
  '旅行清单',
  '新品预约',
];
function history() {
  return Array.from({ length: 123 }, (_, i) => {
    const human = i % 4 === 0 || i % 4 === 3;
    const a =
      String(i + 1).padStart(3, '0') +
      ' / 123 · ' +
      topics[Math.floor(i / 4) % topics.length] +
      ' · ';
    const text = [
      '想再确认一下这款的细节。',
      '当然，有什么可以帮你的？',
      '今天下午四点前可以安排，有需要随时联系我。',
      '好，收到，谢谢！',
    ][i % 4];
    const extra = i % 13 === 3 ? '\n对了，周末也可以配送吗？' : '';
    return (human ? inbound : outbound)(a + text + extra, {
      ...(i % 11 === 7 ? { reaction: '✨' } : {}),
      ...(i % 8 === 1 ? { quote: i - 1 } : {}),
      ...(!human && i < 119 ? { read: true } : {}),
    });
  });
}
function states() {
  return [
    inbound('附件加载和回执的例子在这里。'),
    ...['pending', 'retryable', 'sourceExpired', 'retentionExpired'].map(
      (state, i) => ({ type: 'file', state })
    ),
    inbound('有些文件好像已经过期了。', { quote: 'missing' }),
    outbound('这条对方已经看过了。', { read: true }),
    outbound('这条已发送，等待对方查看。'),
    outbound('网络繁忙时的提示', {
      sendState: 'failed',
      failureReason: 'throttled',
    }),
    outbound('发送失败时可以重试', {
      sendState: 'failed',
      failureReason: 'platform_rejected',
    }),
    outbound('等待发送的样式', { sendState: 'pending' }),
    inbound('可以再发一份文件吗？'),
  ];
}
function specials(key) {
  if (key === 'ig')
    return [
      inbound('这是我回复的那条 Story', {
        storyId: 'demo-photo',
        storyUrl: media('dusk-balloon.png'),
      }),
      inbound('视频里这款还有吗？', {
        storyId: 'demo-video',
        storyUrl: media('sail-bay.mp4'),
      }),
      inbound('这条动态过期了。', { storyId: 'demo-expired' }),
      outbound('有的，我发一张近照给你。', { read: true }),
      attachment('sail-bay.png', { out: true }),
      inbound('谢谢！我从你的 Story 过来的。'),
    ];
  if (key === 'tk')
    return [
      inbound('Hello! 我们已经互相关注啦。'),
      attachment('dusk-balloon.png'),
      outbound('谢谢关注！', { read: true }),
      inbound('可以帮我查一下到货时间吗？'),
    ];
  return [
    inbound('刚在广告里看到你们。', { ad: true }),
    outbound('欢迎咨询！', {
      origin: 'platformAutomation',
      display: { automation: 'INSTANT_REPLY' },
    }),
    template(
      card('card', '秋日系列', '新款已经到店。', 'ridge.png', [
        '询价',
        '门店地址',
      ])
    ),
    inbound('询价', { type: 'postback', postbackPayload: 'price' }),
  ];
}

const first =
  'Ada Leo Hannah Ian Alex Sam Bea Jordan Max Ali Elise Zoey Nia Luca Renee Erin Iris Lena Stefan'.split(
    ' '
  );
const last =
  'Taylor Cao Morris Gray Diaz Cui Ng Collins Shen Liu Silva Wagner Wang Miller Hall Brown Kato Singh Gomez'.split(
    ' '
  );
const names = [
  'Avery Lin',
  'Noah Chen',
  'Mia Zhou',
  'Juno Xu',
  'Eli Frost',
  'Cora Mills',
];
function nameFor(i) {
  return (
    names[i] ||
    (i === 111
      ? 'Zion Reed'
      : first[i % first.length] + ' ' + last[Math.floor(i / first.length)])
  );
}
const previews = [
  '请问还有库存吗？',
  'Thanks for the quick reply 🙌',
  '想确认一下寄送地址。',
  'Do you ship to Singapore?',
  '可以发张实物图给我吗？',
  '太喜欢这个颜色了！',
  'I’m looking for a matching set.',
  'Wholesale inquiry · Summer 2027',
  '这款有其他尺寸吗？',
  '收到货啦，谢谢！',
  'Can you help me with my order?',
  '请问这个周末会补货吗？',
  'How long does delivery take?',
];
function scenes(key, i) {
  if (!i) return gallery(key);
  if (i === 1) return history();
  if (i === 2) return states();
  if (i === 3) return specials(key);
  if (i === 4)
    return [
      inbound('上周订的商品收到了，谢谢！'),
      outbound('很高兴你喜欢。', { read: true }),
      inbound('另外那套之后还会补货吗？'),
    ];
  if (i === 5)
    return [
      inbound('请帮我看看这款。'),
      outbound('稍等，我查询一下状态。', {
        sendState: 'sending',
        failureReason: 'confirmation_pending',
      }),
    ];
  const tail = [
    attachment('coast.png'),
    attachment('sail-bay.mp4'),
    attachment('sample.wav'),
    attachment('packing-list.txt'),
    { type: 'sticker', stickerId: '369239263222822' },
    share(card('post', 'Weekend edit', '海风与日落', 'light.png')),
    template(
      card('card', '门店服务', '你需要什么帮助？', null, ['物流', '找门店'])
    ),
    inbound(null, { type: 'postback', postbackPayload: 'details' }),
    { type: 'unsupported' },
  ][i - 6];
  const text = previews[(i * 5) % previews.length];
  return [
    inbound('Hi, I saw your new collection!'),
    outbound('Hi ' + nameFor(i).split(' ')[0] + ', how can I help?', {
      read: true,
    }),
    tail || inbound(text, { ...(i % 14 === 1 ? { reaction: '❤️' } : {}) }),
  ];
}
function makeMessage(c, m, id, at, seq) {
  const status = m.out ? m.sendState || 'accepted' : null;
  const { out, read, ad, quote, reaction, files, state, ...rest } = m;
  return {
    id,
    organizationId: org,
    integrationId: c.integrationId,
    conversationId: c.id,
    platformMessageId: status && status !== 'accepted' ? null : prefix + id,
    direction: out ? 'outbound' : 'inbound',
    senderId: out ? c.accountId : c.correspondentId,
    type: 'text',
    occurredAt: at,
    syncSeq: seq,
    ...(out
      ? {
          origin: 'manual',
          clientIdempotencyKey: prefix + id,
          sendState: status,
          attempt: 1,
          attemptedAt: at,
          ...(status === 'accepted' ? { acceptedAt: at } : {}),
          ...(read ? { deliveredAt: at, readAt: at } : {}),
        }
      : {}),
    ...rest,
  };
}
const assets = new Map();
async function prepareAssets() {
  const sample = await db.directMessageAttachment.findFirst({
    where: {
      message: {
        organizationId: org,
        integrationId: integrations.ig,
        conversationId: '00000000-0000-4000-8000-000000001005',
      },
      kind: 'audio',
      state: 'stored',
      mimeType: 'audio/wav',
    },
    select: { storageKey: true },
  });
  if (
    !sample ||
    !sample.storageKey?.startsWith(
      org + '/00000000-0000-4000-8000-000000001005/'
    ) ||
    sample.storageKey.includes('..')
  )
    throw Error('Demo audio missing');
  assets.set(
    'sample.wav',
    await fs.readFile(path.join(uploads + '-dm', sample.storageKey))
  );
  assets.set(
    'packing-list.txt',
    Buffer.from(
      'Mock Shop · 海边周末清单\n01 · 防水旅行袋\n02 · 轻薄外套\n03 · 水壶和防晒霜\n'
    )
  );
  for (const file of [
    'coast.png',
    'sail-bay.png',
    'sail-bay.mp4',
    'dusk-balloon.png',
    'light.mp4',
    'light.png',
    'ridge.png',
  ]) {
    assets.set(file, await fs.readFile(path.join(uploads, 'ui-preview', file)));
  }
}
async function stored(c, m, file, ordinal) {
  const id = stable(m.id + '-media-' + ordinal);
  const storageKey = org + '/' + c.id + '/' + id;
  const dest = path.join(uploads + '-dm', storageKey);
  const bytes = assets.get(file);
  assert(bytes);
  await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
  assert.equal(await fs.realpath(path.dirname(dest)), path.dirname(dest));
  try {
    await fs.writeFile(dest, bytes, { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (
      e.code !== 'EEXIST' ||
      !(await fs.lstat(dest)).isFile() ||
      !(await fs.readFile(dest)).equals(bytes)
    )
      throw e;
  }
  return {
    id,
    messageId: m.id,
    ordinal,
    kind: m.type,
    state: 'stored',
    storageKey,
    acquiredAt: m.occurredAt,
    receivedAt: m.occurredAt,
    retryAt: null,
    byteSize: bytes.length,
    mimeType: {
      png: 'image/png',
      mp4: 'video/mp4',
      txt: 'text/plain',
      wav: 'audio/wav',
    }[file.split('.').pop()],
  };
}
// Update only malformed seed rows. Preserve retries, edits and removed reactions.
async function repairExamples() {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "DirectMessage" m SET "replyToId" = original."platformMessageId"
      FROM "DirectMessage" original
      WHERE m."organizationId" = ${org} AND m."integrationId" = ${integrations.fb}
        AND m."platformMessageId" = 'mock-facebook-2'
        AND m."replyToId" = original.id AND original."conversationId" = m."conversationId"
        AND original."platformMessageId" = 'mock-facebook-1'`;
    for (const [key, integrationId] of Object.entries(integrations)) {
      const conversationId = thread(key, 2);
      for (const [n, item] of states().entries()) {
        if (item.sendState !== 'failed') continue;
        const id = stable(conversationId + ':' + n);
        await tx.directMessage.updateMany({
          where: {
            id, organizationId: org, integrationId, conversationId,
            clientIdempotencyKey: null, sendState: 'failed', attempt: 1,
          },
          data: { clientIdempotencyKey: prefix + id },
        });
      }
    }
    const reactions = await tx.directMessageReaction.findMany({
      where: {
        actor: 'merchant', operation: 'add', emoji: { not: null },
        message: {
          organizationId: org, integrationId: { in: Object.values(integrations) },
          OR: [{ platformMessageId: { startsWith: prefix } }, { platformMessageId: 'mock-instagram-6' }],
        },
      },
      include: { message: { select: { conversation: { select: { accountId: true, correspondentId: true } } } } },
    });
    for (const { messageId, actor, reference, emoji, message } of reactions) {
      const { accountId, correspondentId } = message.conversation;
      if (reference !== accountId && reference !== correspondentId) continue;
      const replacement = await tx.directMessageReaction.findUnique({
        where: { messageId_actor_reference: { messageId, actor, reference: emoji } },
      });
      await tx.directMessageReaction.updateMany({
        where: { messageId, actor, reference, operation: 'add' },
        data: replacement ? { operation: 'remove' } : { reference: emoji },
      });
    }
  });
}

async function seed(key) {
  const ids = Array.from({ length: count }, (_, i) => thread(key, i));
  const existing = await db.directConversation.findMany({
    where: {
      organizationId: org,
      integrationId: integrations[key],
      id: { in: ids },
    },
    select: { id: true },
  });
  const seen = new Set(existing.map((x) => x.id));
  const batch = [];
  for (let i = 0; i < count; i++) {
    if (seen.has(ids[i])) continue;
    const items = scenes(key, i);
    batch.push({ i, items });
  }
  if (!batch.length) {
    console.log(key, 'already seeded');
    return;
  }
  const amount = batch.reduce((sum, x) => sum + x.items.length, 0);
  const signal = await db.$transaction(
    async (tx) => {
      const cap = await channel(tx, key, amount);
      let version = cap.syncSeq - BigInt(amount);
      const rows = [],
        messages = [],
        files = [],
        reactions = [],
        ads = [],
        links = [],
        catalog = [];
      const scope = {
        organizationId: org,
        integrationId: cap.integrationId,
        archiveGeneration: cap.archiveGeneration,
      };
      for (const name of labels) {
        const label = await tx.directMessageLabel.upsert({
          where: { organizationId_name: { organizationId: org, name } },
          create: { name, organizationId: org },
          update: {},
          select: { id: true },
        });
        catalog.push(label.id);
      }
      for (const { i, items } of batch) {
        const who = nameFor(i);
        const num = Object.keys(integrations).indexOf(key);
        const c = {
          ...scope,
          id: ids[i],
          accountId: cap.internalId,
          platform: cap.providerIdentifier,
          platformConversationId: identity(key, i),
          correspondentId: String(8130000000000 + num * 1000 + i),
          name: who,
          username: who.toLowerCase().replace(' ', '.') + '.mock',
          folder:
            i >= 17 && i <= 25
              ? 'requests'
              : i >= 26 && i <= 30
              ? 'spam'
              : 'inbox',
        };
        if (key !== 'fb') c.folder = 'inbox';
        const recent = ago(
          i === 4
            ? 9 * 1440
            : i < 15
            ? i + 1
            : i === 111
            ? 13 * 1440
            : 350 + (i - 15) * 61
        );
        const anchor = +recent - (items.length - 1) * 60000;
        const current = [];
        for (const [n, m] of items.entries()) {
          const id = stable(c.id + ':' + n);
          const row = makeMessage(
            c,
            m,
            id,
            new Date(anchor + n * 60000),
            ++version
          );
          if (m.quote !== undefined)
            row.replyToId = current[m.quote]?.platformMessageId || 'gone-' + id;
          if (m.ad)
            ads.push({
              ...scope,
              correspondentId: c.correspondentId,
              adId: 'local-ad-' + i,
              occurredAt: row.occurredAt,
              firstMessageId: id,
            });
          if (m.reaction) reactions.push(reaction(row, c, m.reaction));
          if (m.files)
            for (const [index, file] of m.files.entries())
              files.push(await stored(c, row, file, index));
          if (m.state)
            files.push({
              messageId: id,
              kind: 'file',
              ordinal: 0,
              state: m.state,
              receivedAt: row.occurredAt,
              retryAt: null,
              transferUntil: null,
              dispatchUntil: null,
            });
          current.push(row);
        }
        messages.push(...current);
        const final = current.at(-1),
          action = current.findLast(
            (m) => m.direction === 'inbound' && m.type !== 'postback'
          );
        const unread =
          final.direction === 'inbound' && (i === 0 || i % 5 === 2 || i === 3)
            ? 1
            : 0;
        const through = current.at(-1 - unread);
        const at = current[0].occurredAt;
        Object.assign(c, {
          nameObservedAt: at,
          usernameObservedAt: at,
          folderObservedAt: at,
          firstInboundAt: at,
          latestAction: 'message',
          latestActionAt: action.occurredAt,
          readThroughAt: through.occurredAt,
          readThroughId: through.id,
          unreadCount: unread,
          preview: final.text?.slice(0, 180) || null,
          lastActivityAt: final.occurredAt,
          lastMessageId: final.id,
          syncSeq: final.syncSeq,
        });
        if (items[0].ad)
          Object.assign(c, {
            referralType: 'ADS',
            referralAt: at,
            referralReference: 'mock-trip',
            firstAdMessageAt: at,
          });
        if (key === 'tk') {
          const mutual = i % 3 === 0;
          Object.assign(c, {
            cycleAnchor: action.occurredAt,
            activeSends: i === 2 ? 10 : i === 3 ? 9 : i % 4,
            inactiveSends: i === 4 ? 3 : 0,
            tiktokSingle: mutual,
            mutualFollow: mutual,
            mutualFollowObservedAt: at,
            imageObservedAt: at,
            imageAllowed: i !== 2,
            imageScope: cap.probeId + ':' + (mutual ? 'SINGLE' : 'STRANGER'),
          });
        }
        for (const pos of i === 0
          ? [0, 1]
          : i < 4 || i % 4 === 0
          ? [i % 3]
          : [])
          links.push({
            organizationId: org,
            conversationId: c.id,
            labelId: catalog[pos],
          });
        rows.push(c);
      }
      assert.equal(version, cap.syncSeq);
      for (const [model, data] of [
        ['directConversation', rows],
        ['directMessage', messages],
        ['directMessageReaction', reactions],
        ['directMessageAttachment', files],
        ['directAdReferral', ads],
        ['directConversationLabel', links],
      ]) {
        if (data.length) await tx[model].createMany({ data });
      }
      return { integrationId: cap.integrationId, version: String(version) };
    },
    { timeout: 30000, maxWait: 6000 }
  );
  await wake(signal);
  console.log(
    key,
    'inserted',
    batch.length,
    'conversations,',
    amount,
    'messages'
  );
}

const actions = [
  'receive',
  'photo',
  'reply',
  'reaction',
  'seen',
  'batch',
  'deep',
];
const phrases = [
  '我刚看到新品了，浅蓝色还有吗？',
  '今天下单的话，什么时候可以发货？',
  '可以帮我留两件吗？',
  '确认收到了，包装很漂亮！',
  '能看看其他配色吗？',
  '周末去海边，正好用得上！',
];
const emojis = ['❤️', '👍', '🔥', '😍', '😂'];
async function apply({ key, index, action, text }) {
  assert(
    Object.hasOwn(integrations, key) &&
      targets.includes(index) &&
      actions.includes(action)
  );
  assert(typeof text === 'string' && text.length <= 240);
  if (action === 'deep') index = 111;
  const amount = action === 'batch' ? 5 : 1;
  const id = thread(key, index);
  const change = await db.$transaction(async (tx) => {
    const cap = await channel(tx, key, amount);
    const c = await tx.directConversation.findFirstOrThrow({
      where: {
        id,
        organizationId: org,
        integrationId: cap.integrationId,
        archiveGeneration: cap.archiveGeneration,
        platformConversationId: identity(key, index),
      },
    });
    const signal = {
      integrationId: c.integrationId,
      conversationId: id,
      version: String(cap.syncSeq),
    };
    const now = Date.now();
    if (action === 'reaction' || action === 'seen') {
      const m = await tx.directMessage.findFirst({
        where: {
          conversationId: id,
          platformMessageId: { startsWith: prefix },
          direction: 'outbound',
          sendState: 'accepted',
        },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      });
      if (!m || (action === 'seen' && m.readAt)) throw Error('send-first');
      const data = { syncSeq: cap.syncSeq };
      let info = '已读 ✓✓';
      if (action === 'seen') {
        Object.assign(data, { deliveredAt: new Date(), readAt: new Date() });
      } else {
        const r = reaction(m, c, emojis[0]);
        const where = {
          messageId_actor_reference: {
            messageId: m.id,
            actor: r.actor,
            reference: r.reference,
          },
        };
        const prev = await tx.directMessageReaction.findUnique({ where });
        r.emoji = emojis[(emojis.indexOf(prev?.emoji) + 1) % emojis.length];
        r.occurredAt = new Date();
        await tx.directMessageReaction.upsert({
          where,
          create: r,
          update: {
            emoji: r.emoji,
            operation: 'add',
            occurredAt: r.occurredAt,
          },
        });
        info = '表情 ' + r.emoji;
      }
      await tx.directMessage.update({ where: { id: m.id }, data });
      await tx.directConversation.update({
        where: { id },
        data: { syncSeq: cap.syncSeq },
      });
      return { signal: { ...signal, messageId: m.id }, info };
    }
    const rows = [];
    for (let i = 0; i < amount; i++) {
      const seq = cap.syncSeq - BigInt(amount - 1 - i);
      const number = String(seq);
      const at = new Date(
        Math.max(+c.lastActivityAt + 1, now - amount + 1) + i
      );
      const spec =
        action === 'reply'
          ? outbound(text || '已经帮你核对好了，今天就能寄出。 · ' + number)
          : action === 'photo'
          ? attachment('dusk-balloon.png')
          : action === 'deep'
          ? inbound('从第三页回到列表顶部啦！ · ' + number)
          : inbound(
              action === 'receive' && text
                ? text
                : (amount > 1 ? i + 1 + '/5 · ' : '') +
                    phrases[Number(seq % 6n)] +
                    ' · ' +
                    number
            );
      rows.push(makeMessage(c, spec, randomUUID(), at, seq));
    }
    await tx.directMessage.createMany({ data: rows });
    const final = rows.at(-1);
    if (action === 'photo')
      await tx.directMessageAttachment.create({
        data: await stored(c, final, 'dusk-balloon.png', 0),
      });
    const data = {
      syncSeq: cap.syncSeq,
      lastActivityAt: final.occurredAt,
      lastMessageId: final.id,
      preview: final.text
        ? Array.from(final.text).slice(0, 180).join('')
        : null,
    };
    if (final.direction === 'inbound') {
      Object.assign(data, {
        latestAction: 'message',
        latestActionAt: final.occurredAt,
        unreadCount: { increment: rows.length },
      });
      if (key === 'tk')
        Object.assign(data, {
          cycleAnchor: final.occurredAt,
          activeSends: 0,
          inactiveSends: 0,
        });
    } else if (key === 'tk') data.activeSends = { increment: 1 };
    await tx.directConversation.update({ where: { id }, data });
    return {
      signal: { ...signal, messageId: final.id },
      info: final.text || '[图片]',
    };
  });
  const subscribers = await wake(change.signal);
  return {
    who: nameFor(index),
    version: change.signal.version,
    info: change.info,
    subscribers,
  };
}
async function serve() {
  const html = await fs.readFile(path.join(__dirname, 'dm-preview.html'));
  const host = '127.0.0.1:' + port;
  const server = http.createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    );
    if (req.headers.host !== host) return res.writeHead(403).end();
    if (req.url === '/' && req.method === 'GET')
      return res
        .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        .end(html);
    if (
      req.url !== '/event' ||
      req.method !== 'POST' ||
      req.headers.origin !== 'http://' + host ||
      req.headers['content-type'] !== 'application/json' ||
      req.headers['x-local-dm'] !== '1'
    )
      return res.writeHead(403).end();
    res.setHeader('Content-Type', 'application/json');
    try {
      let data = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        data += chunk;
        if (data.length > 2048) throw Error('invalid');
      }
      res.end(JSON.stringify(await apply(JSON.parse(data))));
    } catch (error) {
      if (error.message !== 'send-first')
        console.warn('Local event:', error.name, error.code);
      res
        .writeHead(400)
        .end(
          JSON.stringify({
            error:
              error.message === 'send-first'
                ? '请先点「我方回复」，再模拟对方已读。'
                : '未能提交，请检查本地 mock 服务。',
          })
        );
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  console.log('DM preview controls ready: http://' + host);
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.once(sig, () => server.close(close));
}
async function close() {
  redis.disconnect();
  await db.$disconnect();
}
async function main() {
  await check();
  await prepareAssets();
  const mode = process.argv[2];
  if (mode === 'seed') {
    for (const key of Object.keys(integrations)) await seed(key);
    await repairExamples();
    await close();
  } else if (mode === 'serve') await serve();
  else throw Error('mode');
}
main().catch(async (e) => {
  console.warn(
    'Local mock:',
    e.name,
    e.code,
    e.meta?.target || '',
    e.stack
      ?.split('\n')
      .filter((line) => line.includes('dm-preview.cjs:'))
      .slice(-3)
  );
  if (e.name === 'PrismaClientValidationError')
    console.warn(e.message.split('\n').slice(-3).join(' ').slice(0, 160));
  await close();
  process.exitCode = 1;
});
