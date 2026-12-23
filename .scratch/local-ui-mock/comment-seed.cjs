'use strict';
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { mkdir, writeFile } = require('node:fs/promises');
const sharp = require('sharp');
const { PrismaClient } = require('@prisma/client');
const {
  channels,
  tiktok,
  instagramUsernames,
  placeholderGallery,
  messages,
  fb,
  tt,
  metaScopes,
  tiktokScopes,
} = require('./comment-data.cjs');

const organizationId = '11111111-1111-4111-8111-111111111111';
const user = '22222222-2222-4222-8222-222222222222';
const now = Date.now();
const url = new URL(process.env.DATABASE_URL);
assert(
  process.env.UI_MOCK_PLATFORMS === '1' &&
    url.protocol === 'postgresql:' &&
    url.host === '127.0.0.1:5432' &&
    url.pathname === '/postiz_ui_mock' &&
    !url.search &&
    process.env.UPLOAD_DIRECTORY ===
      resolve(__dirname, '../../tmp/ui-mock-uploads'),
  'Run comments-seed through the local UI mock launcher only.'
);

// Only render local fixture contents. Never turn private replies or live
// account data into files served by the preview server.
async function writeOriginal({ id, title, caption, media }, author) {
  const escape = (value) =>
    value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('"', '&quot;');
  const file = 'post-' + id + '.html';
  const photos = media
    .map(
      ({ url, thumbnail }) =>
        '<img alt="" src="' + escape(thumbnail || url) + '">'
    )
    .join('');
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'">
<title>${escape(title || caption)}</title>
<style>
body{max-width:680px;margin:4vh auto;padding:0 20px;color:#191a24;font:16px/1.65 system-ui}
small{color:#686b78}h1{font-size:24px;line-height:1.4}p{white-space:pre-wrap}
img{display:block;width:100%;margin:16px 0;border-radius:12px}
</style>
<small>本地模拟原帖 · ${escape(author)}</small>
<h1>${escape(title || caption)}</h1>${
    title ? '<p>' + escape(caption) + '</p>' : ''
  }
${photos}</html>`;
  await writeFile(
    resolve(process.env.UPLOAD_DIRECTORY, 'ui-preview', file),
    html
  );
  return 'http://localhost:4200/uploads/ui-preview/' + file;
}

async function seedPosts(db, channel, generation, accountName) {
  const { id: integrationId, internalId, providerIdentifier } = channel;
  const binding = { integrationId, internalId, providerIdentifier };
  const scope = { generation, organizationId, integrationId };
  for (const post of channel.posts) {
    const platformPostId = post.id;
    const permalink = await writeOriginal(post, accountName);
    const existing = await db.socialCommentPost.findUnique({
      where: {
        integrationId_platformPostId: { integrationId, platformPostId },
      },
      select: { generation: true, permalink: true },
    });
    if (existing) {
      assert.equal(existing.generation, generation);
      if (!existing.permalink)
        await db.socialCommentPost.updateMany({
          where: { ...scope, platformPostId, permalink: null },
          data: { permalink },
        });
      if (post.title)
        await db.socialCommentPost.updateMany({
          where: { ...scope, platformPostId, title: null },
          data: { title: post.title },
        });
      if (post.media?.[0]?.url?.endsWith('/snow-camp.png'))
        await db.socialCommentPost.updateMany({
          where: {
            ...scope,
            platformPostId,
            media: { equals: placeholderGallery },
          },
          data: { media: post.media },
        });
      continue; // Never undo edits, moderation, handling or unmuting.
    }
    const linked = await db.post.findFirst({
      where: {
        integrationId,
        organizationId,
        releaseId: platformPostId,
        state: 'PUBLISHED',
      },
      select: { id: true, releaseURL: true, publishedAt: true },
    });
    const rows = messages(channel, post, now);
    const saved = await db.socialCommentPost.create({
      data: {
        ...scope,
        providerIdentifier,
        platformPostId,
        postId: linked?.id,
        permalink: linked?.releaseURL ?? permalink,
        access: post.access || 'owner',
        source: linked ? 'postiz' : 'native',
        title: post.title,
        caption: post.caption,
        media: post.media,
        commentingEnabled: true,
        observedAt: new Date(now),
        publishedAt:
          linked?.publishedAt || new Date(now - post.days * 86400000),
        lastCommentAt: rows.length
          ? new Date(Math.max(...rows.map((row) => +row.publishedAt)))
          : null,
      },
    });
    if (rows.length)
      await db.socialComment.createMany({
        data: rows.map((row) => ({
          ...scope,
          ...row,
          socialPostId: saved.id,
          handlingChangedBy: row.handled ? user : null,
        })),
      });
    if (post === channel.posts[0])
      await db.socialCommentTemplate.createMany({
        data: [
          {
            title: '发货时效',
            body: '现货通常在 24 小时内发出，寄出后会同步物流信息。',
          },
          {
            title: '尺码建议',
            body: '这款是标准版型，喜欢宽松一点可以选大一码。',
          },
          {
            title: 'Shipping abroad',
            body: 'We ship internationally. Which country should we check for you?',
          },
        ].map((template) => ({ ...binding, ...template, updatedBy: user })),
      });
    if (post.muted)
      await db.socialCommentMute.create({
        data: { ...binding, postId: platformPostId },
      });
  }
}

async function seedArchive(db, channel) {
  const { id: integrationId, internalId, providerIdentifier } = channel;
  const page = internalId === fb;
  const binding = { integrationId, internalId, providerIdentifier };
  const original = 'mock-token-' + providerIdentifier;
  const token = page ? original : original + '___mock-user-instagram';
  const scopes = JSON.stringify(metaScopes);
  // Accept only the initial demo credentials or this fixture's upgraded pair.
  const updated = await db.integration.updateMany({
    where: {
      id: integrationId,
      organizationId,
      internalId,
      providerIdentifier,
      token: { in: [original, token] },
      OR: [{ refreshToken: null }, { refreshToken: 'mock-user-facebook' }],
    },
    data: {
      token,
      scopes,
      ...(page && { refreshToken: 'mock-user-facebook' }),
    },
  });
  assert.equal(
    updated.count,
    1,
    'Expected the built-in Mock Shop channel: ' + integrationId
  );
  const { credentialRevision } = await db.integration.findUniqueOrThrow({
    where: { id: integrationId },
    select: { credentialRevision: true },
  });
  const { generation } = await db.socialCommentArchive.upsert({
    where: { integrationId },
    update: {},
    create: {
      ...binding,
      organizationId,
      probeId: randomUUID(),
      scopes,
      credentialRevision,
      read: true,
      manage: true,
      subscribed: true,
      version: 1n,
      importedAt: new Date(now),
      keywordHiding: true,
      hideKeywords: ['扫码返现', '免费刷粉'],
      mentionSubscribed: true,
      mentionManage: true,
      mentionRevision: credentialRevision,
      mentionScopes: scopes,
      mentionVersion: 1n,
      mentionComplete: true,
    },
  });
  const scope = { generation, organizationId, integrationId };
  await seedPosts(
    db,
    channel,
    generation,
    page ? 'Mock FB Page' : '@mockshop.studio'
  );
  // Only mark untouched demo arrivals. Handling a discussion clears its bell.
  await db.socialComment.updateMany({
    where: {
      ...scope,
      platformCommentId: page ? '20101' : '30101',
      handled: false,
      handlingChangedAt: null,
      alertRestoredAt: null,
      newAlertAt: null,
      withdrawnAt: null,
      visibility: 'public',
    },
    data: { newAlertAt: new Date(now) },
  });
  if (!page) {
    for (const [authorId, username] of instagramUsernames) {
      await db.socialComment.updateMany({
        where: { ...scope, authorId, username: null, withdrawnAt: null },
        data: { username },
      });
    }
    await seedRun(
      db,
      channel,
      generation,
      '30103',
      '冬日穿搭 · 围巾细节',
      '围巾',
      '这里是冬日穿搭的围巾细节和选色建议。'
    );
    await seedRun(
      db,
      channel,
      generation,
      '30501',
      '冬季装备清单',
      '清单',
      '这是按温度整理的冬季装备清单。'
    );
  }
  for (const [
    i,
    [type, author, text, age, handled = false, reference],
  ] of channel.mentions.entries()) {
    const postId = reference?.id ?? (page ? '98002' : '180221') + i;
    const commentId = type === 'comment' ? '6600' + i : '';
    const at = new Date(now - age * 60000);
    await db.socialMention.upsert({
      where: {
        generation_type_postId_commentId: {
          generation,
          type,
          postId,
          commentId,
        },
      },
      update: {},
      create: {
        generation,
        type,
        postId,
        commentId,
        author,
        authorId: '7710' + i,
        text,
        media: reference?.media ?? channel.posts[i % 2].media,
        publishedAt: at,
        receivedAt: at,
        occurredAt: at,
        replyEligible: !page && type !== 'tag',
        handled,
        unhandledSince: handled ? null : at,
        ...(handled && {
          handledBy: user,
          handledAt: new Date(+at + 60000),
          responses: {
            create: {
              id: '7600' + i,
              author: 'mockshop.studio',
              text: '太好了，旅途愉快！',
              publishedAt: new Date(+at + 60000),
            },
          },
        }),
      },
    });
    if (reference && type !== 'comment') {
      const [title, ...lines] = text.split('\n');
      const permalink = await writeOriginal(
        { ...reference, title, caption: lines.join('\n') },
        author
      );
      await db.socialMention.updateMany({
        where: { generation, type, postId, commentId, permalink: null },
        data: { permalink },
      });
    }
    if (reference)
      await db.socialMention.updateMany({
        where: {
          generation,
          type,
          postId,
          commentId,
          media: { equals: placeholderGallery },
        },
        data: { media: reference.media },
      });
    if (!page && reference) {
      const target = createHash('sha256')
        .update(
          JSON.stringify([commentId ? 'comment' : 'media', postId, commentId])
        )
        .digest('hex');
      await db.socialMentionAction.upsert({
        where: { generation_target: { generation, target } },
        update: {},
        create: { generation, target, liked: !commentId },
      });
    }
  }
}

// Link a demo thread to a completed run. The rule stays
// inactive and nothing is dispatched, including on a second seed.
async function seedRun(
  db,
  channel,
  generation,
  eventId,
  ruleName,
  keyword,
  message
) {
  const {
    id: integrationId,
    internalId: accountId,
    providerIdentifier: platform,
  } = channel;
  const existing = await db.automationRun.findUnique({
    where: { integrationId_eventId: { integrationId, eventId } },
    select: { id: true },
  });
  if (existing) return;
  const rows = await db.socialComment.findMany({
    where: { generation, integrationId, rootId: eventId, withdrawnAt: null },
    select: {
      platformCommentId: true,
      platformPostId: true,
      authorId: true,
      displayName: true,
      text: true,
      receivedAt: true,
    },
  });
  const root = rows.find((row) => row.platformCommentId === eventId);
  const reply = rows.find((row) => row.platformCommentId === eventId + '01');
  if (!root?.authorId || !root.text || !reply?.text) return;
  const { id: automationId } = await db.automation.create({
    data: {
      organizationId,
      platform,
      name: ruleName,
      channels: [integrationId],
      activated: false,
      data: JSON.stringify({
        trigger: { match: 'word', keywords: [keyword], exclude: [] },
        reply: [reply.text],
        dm: [message],
      }),
    },
  });
  await db.automationRun.create({
    data: {
      organizationId,
      integrationId,
      automationId,
      accountId,
      platform,
      ruleName,
      releaseId: root.platformPostId,
      eventId,
      senderId: root.authorId,
      senderName: root.displayName,
      text: root.text,
      createdAt: root.receivedAt,
      status: 'FAILED',
      replyId: reply.platformCommentId,
      replyState: 'sent',
      replyDecidedAt: reply.receivedAt,
      messageState: 'failed',
      messageReason: 'rejected',
      messageDecidedAt: reply.receivedAt,
    },
  });
}

async function seedTikTok(db, app) {
  const { id: integrationId, providerIdentifier, internalId } = tiktok;
  const { credentialRevision, scopes } = await db.integration.findUniqueOrThrow(
    {
      where: {
        id: integrationId,
        organizationId,
        internalId,
        providerIdentifier,
      },
      select: { credentialRevision: true, scopes: true },
    }
  );
  // A prior on-demand visit creates an empty archive. Upgrade it once,
  // without overwriting rule edits when the fixtures are run again.
  const prior = await db.socialCommentArchive.findUnique({
    where: { integrationId },
    select: { importedAt: true, subscriptionAppId: true },
  });
  const subscription = {
    credentialRevision,
    scopes,
    read: true,
    manage: true,
    subscribed: true,
    subscriptionAppId: app,
    importedAt: prior?.importedAt ?? new Date(now),
    mentionRevision: credentialRevision,
    mentionScopes: scopes,
    mentionAppId: app,
    mentionSubscribed: true,
    mentionManage: true,
    mentionComments: true,
    mentionComplete: true,
    mentionCommentComplete: true,
    ...(!prior?.subscriptionAppId && {
      keywordHiding: true,
      hideKeywords: ['批量广告', '免费刷粉'],
    }),
  };
  const { generation } = await db.socialCommentArchive.upsert({
    where: { integrationId },
    create: {
      integrationId,
      organizationId,
      internalId,
      providerIdentifier,
      probeId: randomUUID(),
      version: 1n,
      mentionVersion: 1n,
      ...subscription,
    },
    update: subscription,
  });
  await seedPosts(db, tiktok, generation, 'Mock TikTok');
  for (const { age, ...mention } of tiktok.mentions) {
    const { type, postId, commentId } = mention;
    const at = new Date(now - age * 60000);
    const permalink = await writeOriginal(
      { id: postId, caption: mention.text, media: mention.media },
      mention.author
    );
    await db.socialMention.upsert({
      where: {
        generation_type_postId_commentId: {
          generation,
          type,
          postId,
          commentId,
        },
      },
      create: {
        generation,
        ...mention,
        permalink,
        replyEligible: type === 'comment',
        publishedAt: at,
        occurredAt: at,
        receivedAt: at,
        unhandledSince: at,
      },
      update: {},
    });
  }
}

async function seed(db) {
  const [target] = await db.$queryRaw`SELECT current_database() AS name`;
  assert.equal(target.name, 'postiz_ui_mock');
  await db.organization.findFirstOrThrow({
    where: {
      id: organizationId,
      name: 'Mock Shop (local UI)',
      users: { some: { userId: user } },
    },
    select: { id: true },
  });
  // Static artwork from the local comments prototype, served by the mock uploads route.
  const dir = resolve(process.env.UPLOAD_DIRECTORY, 'ui-preview');
  await mkdir(dir, { recursive: true });
  for (const cover of ['snow-camp', 'lake-night']) {
    await sharp(resolve(__dirname, cover + '.svg'))
      .png()
      .toFile(resolve(dir, cover + '.png'));
  }
  for (const channel of channels) await seedArchive(db, channel);
  const updated = await db.integration.updateMany({
    where: {
      id: 'mockinttiktokbus1',
      organizationId,
      providerIdentifier: 'tiktok-business',
      internalId: tt,
      token: 'mock-token-tiktok',
    },
    data: { scopes: JSON.stringify(tiktokScopes) },
  });
  assert.equal(updated.count, 1, 'Expected the built-in Mock TikTok channel.');
  // Existing local databases may still have the old tt.* placeholder grants.
  // Use the same permission names as the mock token_info response.
  await db.directMessageCapability.update({
    where: {
      integrationId: 'mockinttiktokbus1',
      organizationId,
      providerIdentifier: 'tiktok-business',
      internalId: tt,
    },
    data: { grants: tiktokScopes },
  });
  // Mirror the stored high-intent signal for Lily's top-level comment only.
  // Other visitors still demonstrate the normal restricted state.
  const app = process.env.TIKTOK_BUSINESS_CLIENT_ID;
  assert.equal(app, 'mock-tiktok-app-id');
  await seedTikTok(db, app);
  await db.tikTokHighIntent.createMany({
    data: [
      {
        integrationId: 'mockinttiktokbus1',
        key: createHash('sha256')
          .update(JSON.stringify([app, tt, '50101']))
          .digest('hex'),
      },
    ],
    skipDuplicates: true,
  });
  return Promise.all([
    db.socialCommentPost.count({ where: { organizationId } }),
    db.socialComment.count({ where: { organizationId } }),
    db.socialMention.count({ where: { archive: { organizationId } } }),
  ]);
}

const prisma = new PrismaClient();
prisma
  .$transaction(seed, { timeout: 30000 })
  .then(([posts, comments, mentions]) => {
    console.log(
      'Mock Shop —',
      posts,
      'posts,',
      comments,
      'comments and replies,',
      mentions,
      'mentions across Facebook, Instagram and TikTok.'
    );
  })
  .catch((error) => {
    console.error(
      'Comment seed rolled back:',
      error.code || error.message.split('\n')[0]
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
