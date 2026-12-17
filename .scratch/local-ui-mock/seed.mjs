// Local UI preview seed: demo user/org, FB/IG/TikTok channels,
// DM conversations + collaboration sent posts. Never reset existing preview data.
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import sharp from 'sharp';
import reaction from './dm-reaction.cjs';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const uploadDir =
  process.env.UPLOAD_DIRECTORY || resolve(repoRoot, 'tmp/ui-mock-uploads');
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const EMAIL = 'demo@postiz.local';
const PASSWORD = 'Demo1234!';
const media = (name) => 'http://localhost:4200/uploads/ui-preview/' + name;
const now = Date.now();
const mins = (m) => new Date(now - m * 60000);
const uuid = (seed) =>
  `00000000-0000-4000-8000-${String(seed).padStart(12, '0')}`;

const dbUrl = new URL(process.env.DATABASE_URL);
assert(
  process.env.UI_MOCK_PLATFORMS === '1' &&
    ['localhost', '127.0.0.1'].includes(dbUrl.hostname) &&
    dbUrl.pathname === '/postiz_ui_mock' &&
    uploadDir === resolve(repoRoot, 'tmp/ui-mock-uploads'),
  'Run the seed only through the local UI mock launcher.'
);
const prisma = new PrismaClient();

async function gradientPng(seedHue) {
  const w = 800;
  const h = 600;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      raw[i] = (x / w) * 255;
      raw[i + 1] = (y / h) * 255;
      raw[i + 2] = seedHue;
    }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
}

function wavTone(seconds = 2, freq = 440) {
  const rate = 22050;
  const samples = rate * seconds;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const v = Math.sin((2 * Math.PI * freq * i) / rate) * 0.5;
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function writePrivate(storageKey, bytes) {
  const path = resolve(uploadDir + '-dm', storageKey);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, bytes, { mode: 0o600 });
}

const channels = [
  {
    key: 'facebook',
    id: 'mockintfacebook01',
    providerIdentifier: 'facebook',
    internalId: '100200300400',
    name: 'Mock FB Page',
    platform: 'facebook',
    grants: ['pages_messaging', 'pages_manage_metadata'],
    accountFields: ['messages', 'messaging_postbacks'],
  },
  {
    key: 'instagram',
    id: 'mockintinstagram1',
    providerIdentifier: 'instagram',
    internalId: '178955000000001',
    name: '@mockshop.studio',
    platform: 'instagram',
    grants: ['instagram_basic', 'pages_manage_metadata', 'instagram_manage_messages'],
    accountFields: ['messages'],
  },
  {
    key: 'tiktok',
    id: 'mockinttiktokbus1',
    providerIdentifier: 'tiktok-business',
    internalId: 'tt-openid-mock-1',
    name: 'Mock TikTok',
    platform: 'tiktok-business',
    grants: ['message.list.read', 'message.list.send', 'message.list.manage', 'user.account.type'],
    accountFields: ['dm.read'],
  },
];

let convSeq = 0;
let msgGlobalSeq = 0;

async function seedConversation(db, channel, spec) {
  convSeq += 1;
  const conversationId = uuid(1000 + convSeq);
  const seqStart = channel._seq;
  const messages = [];
  for (let i = 0; i < spec.messages.length; i++) {
    const m = spec.messages[i];
    const id = uuid(5000 + msgGlobalSeq);
    msgGlobalSeq += 1;
    messages.push({
      ...m,
      id,
      seq: seqStart + i,
      occurredAt: mins(m.at),
      conversationId,
    });
  }
  const last = messages[messages.length - 1];
  const firstInbound = messages.find((m) => m.direction === 'inbound');
  const readMsg =
    spec.readThroughIndex === undefined
      ? null
      : messages[spec.readThroughIndex];
  const unread = spec.unread ?? 0;

  await db.directConversation.create({
    data: {
      id: conversationId,
      organizationId: ORG,
      integrationId: channel.id,
      archiveGeneration: channel.archiveGeneration,
      platform: channel.platform,
      accountId: channel.internalId,
      correspondentId: spec.correspondentId,
      platformConversationId: `mock-thread-${channel.key}-${convSeq}`,
      name: spec.name,
      nameObservedAt: mins(spec.messages[0].at),
      username: spec.username,
      usernameObservedAt: mins(spec.messages[0].at),
      picture: spec.picture,
      pictureObservedAt: spec.picture ? mins(spec.messages[0].at) : null,
      folder: spec.folder || 'inbox',
      folderObservedAt: mins(spec.messages[0].at),
      firstInboundAt: firstInbound ? firstInbound.occurredAt : null,
      latestAction: 'message',
      latestActionAt: last.occurredAt,
      ...(spec.ad
        ? {
            referralType: 'ADS',
            referralReference: 'mock-ad-campaign-1',
            referralAt: firstInbound?.occurredAt,
            firstAdMessageAt: firstInbound?.occurredAt,
          }
        : {}),
      ...(spec.mutualFollow !== undefined
        ? {
            mutualFollow: spec.mutualFollow,
            mutualFollowObservedAt: mins(spec.messages[0].at),
          }
        : {}),
      ...(spec.tiktokSingle ? { tiktokSingle: true } : {}),
      ...(channel.platform === 'tiktok-business'
        ? {
            cycleAnchor: spec.cycleAnchorAt
              ? mins(spec.cycleAnchorAt)
              : firstInbound?.occurredAt,
            activeSends: spec.activeSends ?? 0,
            inactiveSends: spec.inactiveSends ?? 0,
          }
        : {}),
      readThroughAt: readMsg ? readMsg.occurredAt : null,
      readThroughId: readMsg ? readMsg.id : null,
      unreadCount: unread,
      preview: last.text ? last.text.slice(0, 180) : null,
      lastActivityAt: last.occurredAt,
      lastMessageId: last.id,
      syncSeq: BigInt(last.seq),
    },
  });

  for (const m of messages) {
    await db.directMessage.create({
      data: {
        id: m.id,
        conversationId,
        integrationId: channel.id,
        organizationId: ORG,
        platformMessageId: `mock-${channel.key}-${m.seq}`,
        direction: m.direction,
        type: m.type || 'text',
        text: m.text || null,
        senderId:
          m.direction === 'inbound'
            ? spec.correspondentId
            : channel.internalId,
        occurredAt: m.occurredAt,
        replyToId: m.replyToIndex !== undefined
          ? `mock-${channel.key}-${messages[m.replyToIndex].seq}`
          : null,
        display: m.display || null,
        stickerId: m.stickerId || null,
        origin: m.direction === 'outbound' ? 'manual' : null,
        sendState: m.direction === 'outbound' ? 'accepted' : null,
        attempt: m.direction === 'outbound' ? 1 : 0,
        acceptedAt: m.direction === 'outbound' ? m.occurredAt : null,
        syncSeq: BigInt(m.seq),
      },
    });
    if (m.attachment) {
      const attachmentId = randomUUID();
      const storageKey = `${ORG}/${conversationId}/${attachmentId}`;
      await writePrivate(storageKey, m.attachment.bytes);
      await db.directMessageAttachment.create({
        data: {
          messageId: m.id,
          ordinal: 0,
          kind: m.attachment.kind,
          state: 'stored',
          mimeType: m.attachment.mimeType,
          byteSize: m.attachment.bytes.length,
          storageKey,
          acquiredAt: m.occurredAt,
        },
      });
    }
    if (m.reaction) {
      await db.directMessageReaction.create({
        data: reaction(m, spec, m.reaction.emoji, m.reaction.actor),
      });
    }
  }
  return { conversationId, messages };
}

async function seed(db) {
  const existing = await db.organization.findUnique({
    where: { id: ORG },
    select: { name: true },
  });
  if (existing) {
    assert.equal(existing.name, 'Mock Shop (local UI)');
    const count = await db.integration.count({
      where: { organizationId: ORG, id: { in: channels.map((ch) => ch.id) } },
    });
    assert.equal(count, channels.length, 'Mock Shop is missing a base channel');
    console.log('Mock Shop already exists. Keeping existing conversations and posts.');
    return;
  }

  await db.organization.create({
    data: { id: ORG, name: 'Mock Shop (local UI)', apiKey: randomUUID() },
  });
  const password = bcrypt.hashSync(PASSWORD, 10);
  await db.user.create({
    data: {
      id: USER,
      email: EMAIL,
      password,
      providerName: 'LOCAL',
      name: 'Demo',
      lastName: 'Merchant',
      timezone: 0,
      activated: true,
    },
  });
  await db.userOrganization.create({
    data: { userId: USER, organizationId: ORG, role: 'ADMIN' },
  });

  const pngBlue = await gradientPng(200);
  const pngWarm = await gradientPng(60);
  const wav = wavTone();

  const channelByKey = {};
  for (const ch of channels) {
    const archiveGeneration = randomUUID();
    channelByKey[ch.key] = { ...ch, archiveGeneration };
    await db.integration.create({
      data: {
        id: ch.id,
        organizationId: ORG,
        internalId: ch.internalId,
        providerIdentifier: ch.providerIdentifier,
        token: `mock-token-${ch.key}`,
        type: 'social',
        name: ch.name,
        picture: 'https://picsum.photos/seed/' + ch.key + 'shop/100/100',
        directMessageCapability: {
          create: {
            organizationId: ORG,
            providerIdentifier: ch.providerIdentifier,
            internalId: ch.internalId,
            status: 'ready',
            probeId: randomUUID(),
            probedAt: new Date(),
            grants: ch.grants,
            accountFields: ch.accountFields,
            archiveGeneration,
            ...(ch.key === 'tiktok'
              ? { tiktokEligible: true, tiktokAppId: 'mock-tiktok-app-id' }
              : {}),
          },
        },
      },
    });
  }

  // ---- Facebook conversations ----
  const fb = channelByKey.facebook;
  fb._seq = 1;
  const fbMina = await seedConversation(db, fb, {
    correspondentId: 'fb-user-mina',
    name: 'Mina Park',
    username: 'mina.park',
    picture: 'https://i.pravatar.cc/80?img=47',
    unread: 1,
    readThroughIndex: 1,
    messages: [
      { direction: 'inbound', at: 180, text: 'Hi! Do you ship internationally?', reaction: { actor: 'correspondent', emoji: '❤️' } },
      { direction: 'outbound', at: 175, text: 'Hi Mina! Yes, we ship worldwide in 3–5 days. Anything else I can check for you?', replyToIndex: 0 },
      { direction: 'inbound', at: 28, type: 'image', attachment: { kind: 'image', mimeType: 'image/png', bytes: pngWarm } },
    ],
  });
  fb._seq += 3;
  const fbJordan = await seedConversation(db, fb, {
    correspondentId: 'fb-user-jordan',
    name: 'Jordan Lee',
    username: 'jordan.lee',
    picture: 'https://i.pravatar.cc/80?img=12',
    ad: true,
    unread: 1,
    readThroughIndex: 1,
    messages: [
      { direction: 'inbound', at: 150, text: 'I saw your ad for the summer dress — is it still in stock in size M?' },
      { direction: 'outbound', at: 120, text: 'Hi Jordan! Yes, size M is back in stock. Want me to hold one for you?' },
      { direction: 'inbound', at: 90, text: 'Thanks! One more question about the hem length 🙏' },
    ],
  });
  fb._seq += 3;
  await seedConversation(db, fb, {
    correspondentId: 'fb-user-sofia',
    name: 'Sofia Reyes',
    username: 'sofia.reyes',
    picture: 'https://i.pravatar.cc/80?img=32',
    folder: 'requests',
    unread: 1,
    messages: [
      { direction: 'inbound', at: 2880, text: 'Hello, do you have this bag in brown?' },
    ],
  });
  fb._seq += 1;
  await seedConversation(db, fb, {
    correspondentId: 'fb-user-spam',
    name: 'CryptoBoost Offers',
    username: 'cryptoboost.offers',
    folder: 'spam',
    unread: 2,
    messages: [
      { direction: 'inbound', at: 4320, text: '🎉 You won a 1000 USDT bonus! Claim now.' },
      { direction: 'inbound', at: 4300, text: 'Last chance — verify your wallet today.' },
    ],
  });
  fb._seq += 2;

  // ---- Instagram conversations ----
  const ig = channelByKey.instagram;
  ig._seq = 1;
  await seedConversation(db, ig, {
    correspondentId: 'ig-user-iris',
    name: 'Iris Chen',
    username: 'iris.creates',
    picture: 'https://i.pravatar.cc/80?img=44',
    unread: 0,
    readThroughIndex: 2,
    messages: [
      { direction: 'inbound', at: 1440, text: 'Loved the winter lookbook! Can we plan another collab shoot?' },
      { direction: 'outbound', at: 1400, text: 'Absolutely — how about next Friday at the studio?' },
      { direction: 'inbound', at: 20, type: 'audio', attachment: { kind: 'audio', mimeType: 'audio/wav', bytes: wav }, reaction: { actor: 'correspondent', emoji: '😍' } },
    ],
  });
  ig._seq += 3;
  await seedConversation(db, ig, {
    correspondentId: 'ig-user-mam',
    name: 'Mam Makes',
    username: 'mam.makes',
    picture: 'https://i.pravatar.cc/80?img=25',
    unread: 2,
    readThroughIndex: 0,
    messages: [
      { direction: 'inbound', at: 300, text: 'Hi! I would like a custom tote with my initials, is that possible?' },
      { direction: 'outbound', at: 280, text: 'Of course! Send me the initials and pick a font style.' },
      { direction: 'inbound', at: 240, text: '“SK” in the serif font please', reaction: { actor: 'merchant', emoji: '👍' } },
      { direction: 'inbound', at: 235, text: 'Also, matching pouch if possible!' },
    ],
  });
  ig._seq += 4;
  await seedConversation(db, ig, {
    correspondentId: 'ig-user-kenji',
    name: 'Kenji Sato',
    username: 'kenji.takes',
    picture: 'https://i.pravatar.cc/80?img=53',
    folder: 'requests',
    unread: 1,
    messages: [
      { direction: 'inbound', at: 600, type: 'image', attachment: { kind: 'image', mimeType: 'image/png', bytes: pngBlue } },
    ],
  });
  ig._seq += 1;

  // ---- TikTok conversations ----
  const tt = channelByKey.tiktok;
  tt._seq = 1;
  await seedConversation(db, tt, {
    correspondentId: 'tt-user-luna',
    name: 'Luna Waves',
    username: 'luna.wav',
    picture: 'https://i.pravatar.cc/80?img=24',
    mutualFollow: true,
    cycleAnchorAt: 300,
    activeSends: 1,
    inactiveSends: 0,
    unread: 1,
    readThroughIndex: 1,
    messages: [
      { direction: 'inbound', at: 300, text: 'hey! is the hoodie restocking soon?' },
      { direction: 'outbound', at: 240, text: 'hi luna! restock drops friday 10am — want a reminder?' },
      { direction: 'inbound', at: 60, text: 'yes please!! following up 🙌' },
    ],
  });
  tt._seq += 3;
  await seedConversation(db, tt, {
    correspondentId: 'tt-user-dev',
    name: 'Dev Diaries',
    username: 'dev.diaries',
    picture: 'https://i.pravatar.cc/80?img=59',
    mutualFollow: false,
    tiktokSingle: true,
    cycleAnchorAt: 2880,
    activeSends: 1,
    inactiveSends: 0,
    unread: 0,
    readThroughIndex: 1,
    messages: [
      { direction: 'inbound', at: 2880, text: 'your unboxing video sold me on this lamp lol' },
      { direction: 'outbound', at: 2800, text: 'haha glad it helped! code DEV10 gets you 10% off' },
    ],
  });
  tt._seq += 2;

  // capability syncSeq + completed sync rows
  for (const ch of [fb, ig, tt]) {
    const total = BigInt(ch._seq);
    await db.directMessageCapability.update({
      where: { integrationId: ch.id },
      data: { syncSeq: total },
    });
    for (const folder of ['inbox', 'requests', 'spam']) {
      await db.directMessageSync.create({
        data: {
          integrationId: ch.id,
          organizationId: ORG,
          archiveGeneration: ch.archiveGeneration,
          folder,
          status: 'completed',
          scanned: 0,
          startedAt: mins(120),
          endedAt: mins(119),
          completedThrough: mins(119),
          syncSeq: total,
        },
      });
    }
  }

  // labels (FB channel conversations; global per channel catalog uses org level)
  const vip = await db.directMessageLabel.create({
    data: { organizationId: ORG, name: 'VIP customer' },
  });
  const followUp = await db.directMessageLabel.create({
    data: { organizationId: ORG, name: 'Needs follow-up' },
  });
  await db.directConversationLabel.create({
    data: { organizationId: ORG, conversationId: fbMina.conversationId, labelId: vip.id },
  });
  await db.directConversationLabel.create({
    data: { organizationId: ORG, conversationId: fbJordan.conversationId, labelId: followUp.id },
  });

  // templates on FB channel
  await db.directMessageTemplate.createMany({
    data: [
      {
        organizationId: ORG,
        integrationId: fb.id,
        archiveGeneration: fb.archiveGeneration,
        name: 'Returns help',
        type: 'button',
        content: {
          text: 'How can we help?',
          buttons: [
            { type: 'web_url', title: 'Our policy', url: 'https://example.com/returns' },
            { type: 'postback', title: 'Help', payload: 'NEED_HELP' },
          ],
        },
      },
      {
        organizationId: ORG,
        integrationId: fb.id,
        archiveGeneration: fb.archiveGeneration,
        name: 'Size guide card',
        type: 'generic',
        content: {
          title: 'Size guide',
          subtitle: 'True to size — size up for a relaxed fit.',
          imageUrl: 'https://picsum.photos/seed/sizeguide/600/400',
          buttons: [{ type: 'web_url', title: 'View chart', url: 'https://example.com/sizes' }],
        },
      },
    ],
  });

  // ---- collaboration sent posts ----
  const mkPost = (integration, spec) =>
    db.post.create({
      data: {
        organizationId: ORG,
        integrationId: integration.id,
        content: spec.content,
        group: randomUUID(),
        state: 'PUBLISHED',
        publishedAt: spec.publishedAt,
        publishDate: spec.publishedAt,
        releaseId: spec.releaseId,
        releaseURL: spec.releaseURL,
        image: JSON.stringify(spec.media),
        settings: JSON.stringify({
          post_type: spec.postType,
          collaborators: spec.collaborators,
        }),
      },
    });
  await mkPost(ig, {
    content: '<p>Winter lookbook shoot with @mira — behind the scenes 📸</p>',
    media: [{ path: media('coast.png') }],
    postType: 'post',
    collaborators: [{ label: '@mira' }],
    releaseId: '18012345678901234',
    releaseURL: 'https://www.instagram.com/p/MOCKWINTER/',
    publishedAt: mins(2880),
  });
  await mkPost(ig, {
    content: '<p>Morning routine reel 🌅 #mockshop</p>',
    media: [
      {
        path: media('light.mp4'),
        thumbnail: media('light.png'),
      },
    ],
    postType: 'post',
    collaborators: [{ label: '@juno' }],
    releaseId: '18012345678905678',
    releaseURL: 'https://www.instagram.com/reel/MOCKREEL/',
    publishedAt: mins(1440),
  });
  await mkPost(fb, {
    content: '<p>Spring launch reel with our partner page 🌸</p>',
    media: [
      {
        path: media('sail-bay.mp4'),
        thumbnail: media('sail-bay.png'),
      },
    ],
    postType: 'reel',
    collaborators: [{ id: '9988776655', name: 'Partner Page' }],
    releaseId: '987654321098765',
    releaseURL: 'https://www.facebook.com/reel/987654321098765',
    publishedAt: mins(4320),
  });
}

async function main() {
  const [row] = await prisma.$queryRaw`SELECT current_database() AS name`;
  assert.equal(row.name, 'postiz_ui_mock');
  if (process.argv[2] === 'check-target') return;
  await prisma.$transaction(seed, { timeout: 30000 });
}

main()
  .catch((error) => {
    console.error('Local seed failed:', error.code || error.message.split('\n')[0]);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
