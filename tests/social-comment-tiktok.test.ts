import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import 'reflect-metadata';
import sharp from 'sharp';
import { openComments } from './social-comment-ui';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
import { createHmac, randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { dmDatabase, type InboxHarness } from './direct-message-harness';
import {
  startComments,
  verifyMentions,
  commentJobs,
  scheduleComments,
} from './social-comment-harness';

import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { TemporalService } from 'nestjs-temporal-core';
import { ThrottlerModule } from '@nestjs/throttler';

const business = 'tiktok-business';
const read = 'comment.list';
const manage = 'comment.list.manage';
const base = [
  'user.info.basic',
  'user.info.username',
  'user.info.stats',
  'video.list',
  'video.upload',
  'video.publish',
  'user.insights',
];
const request = globalThis.fetch;
describe.runIf(!!dmDatabase)('TikTok Business owned discussions', () => {
  let inbox: InboxHarness;
  let uploadRoot: string;
  beforeAll(async () => {
    uploadRoot = mkdtempSync(join(tmpdir(), 'comment-upload-'));
    vi.stubEnv('UPLOAD_DIRECTORY', join(uploadRoot, 'public'));
    vi.stubEnv('STORAGE_PROVIDER', 'local');
    inbox = await startComments({
      imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60000 }])],
      controllers: [NoAuthIntegrationsController],
      providers: [
        PermissionsService,
        OrganizationRepository,
        OrganizationService,
        RefreshIntegrationService,
        {
          provide: TemporalService,
          useValue: {
            client: {
              getRawClient: () => ({ workflow: { start: async () => {} } }),
            },
          },
        },
      ],
    });
  });
  beforeEach(() => {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'test-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'local-tiktok');
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '0');
    vi.stubEnv('FRONTEND_URL', inbox.base);
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', '');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubGlobal('fetch', async () => {
      throw Error('Unexpected provider request');
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await inbox?.close();
    if (uploadRoot) rmSync(uploadRoot, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  async function channel(scopes: string[]) {
    const shop = await inbox.workspace();
    const account = randomUUID();
    const id = await shop.channel(account, business);
    await inbox.db.integration.update({
      where: { id },
      data: { scopes: JSON.stringify([...base, ...scopes]) },
    });
    return {
      ...shop,
      account,
      id,
      path: '/social-comments/' + id + '/',
      consent:
        '/integrations/social/tiktok-business?refresh=' +
        account +
        '&purpose=social-comments',
    };
  }

  it('retries just the limited daily subscription without downgrading a verified archive', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const shop = await channel([read, manage]);
    const open = async () =>
      (await shop.http(shop.path + 'discussions')).json();
    platform(shop.account, [read, manage], () => configuration);
    expect((await open()).access.manage).toBe(true);
    const attempts: number[] = [];
    vi.stubGlobal('fetch', async () => {
      attempts.push((Date.now() - start) / 1000);
      return Response.json({ code: 40100 }, { status: 429 });
    });
    const worker = inbox.app.get(SocialCommentImportActivity);
    // Other suites share this database. Start with only this binding.
    const check = () =>
      worker.reconcileSocialSubscriptions(null, {
        id: shop.id,
        providerIdentifier: business,
        credentialRevision: null,
        resource: 'comments',
        attempts: 0,
        retryAt: Date.now(),
      });
    let batch = await check();
    expect((await open()).access.manage).toBe(true);
    for (const seconds of [60, 180, 420]) {
      expect(batch.retries).toMatchObject([
        { id: shop.id, retryAt: start + seconds * 1000 },
      ]);
      vi.setSystemTime(start + seconds * 1000);
      batch = await worker.reconcileSocialSubscriptions(null, batch.retries[0]);
    }
    expect(batch.retries).toEqual([]);
    expect(attempts).toEqual([0, 60, 180, 420]);
    expect((await open()).access.manage).toBe(true);
    vi.setSystemTime(start + 900000);
    vi.stubGlobal('fetch', async () =>
      Response.json(
        { code: 40100 },
        { status: 429, headers: { 'Retry-After': '123' } }
      )
    );
    const delayed = await check();
    expect(delayed.retries).toMatchObject([
      { id: shop.id, retryAt: Date.now() + 123000 },
    ]);
    vi.setSystemTime(Date.now() + 123000);
    platform(shop.account, [read, manage], () => configuration);
    const result = await worker.reconcileSocialSubscriptions(
      null,
      delayed.retries[0]
    );
    expect(result.retries).toEqual([]);
    expect((await open()).access.manage).toBe(true);
  });

  it('requests both comment scopes together on a full prompt for this existing channel', async () => {
    const shop = await channel([read]);
    async function prompt() {
      const { url } = await (await shop.http(shop.consent)).json();
      const redirect = new URL(url);
      expect(redirect.hostname).toBe('www.tiktok.com');
      expect(redirect.searchParams.get('disable_auto_auth')).toBe('1');
      return redirect.searchParams.get('scope')?.split(',');
    }
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    expect(await prompt()).toEqual(base);
    const disabled = await (await shop.http('/integrations/list')).json();
    expect(disabled.integrations[0].socialComments).toBeUndefined();
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', ' 1 ');
    vi.stubEnv('MIGRATE_PROVIDERS', 'tiktok-business:tiktok');
    expect(await prompt()).toEqual([...base, read, manage]);
    const list = await (await shop.http('/integrations/list')).json();
    expect(list.integrations).toMatchObject([
      {
        id: shop.id,
        identifier: business,
        refreshNeeded: false,
        socialComments: true,
      },
    ]);
  });

  it('requests approved mention and account lookup scopes independently of comments and messaging', async () => {
    const shop = await channel([]);
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', ' TrUe ');
    const { url } = await (await shop.http(shop.consent)).json();
    expect(new URL(url).searchParams.get('scope')?.split(',')).toEqual([
      ...base,
      'biz.brand.insights',
      'user.account.type',
    ]);
    const list = await (await shop.http('/integrations/list')).json();
    expect(list.integrations).toMatchObject([
      { id: shop.id, socialComments: true },
    ]);
  });

  it('keeps the shared account lookup scope for mentions but requests no DM scopes while TikTok DMs are off', async () => {
    const shop = await channel([]);
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '0');
    const requested = async () =>
      new URL((await (await shop.http(shop.consent)).json()).url).searchParams
        .get('scope')
        ?.split(',');
    expect(await requested()).toEqual([
      ...base,
      'biz.brand.insights',
      'user.account.type',
    ]);
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
    expect(await requested()).toEqual([
      ...base,
      'biz.brand.insights',
      'user.account.type',
      'message.list.read',
      'message.list.send',
      'message.list.manage',
    ]);
  });

  const brand = 'biz.brand.insights';
  const accountType = 'user.account.type';
  it('never exposes inbox access for a TikTok channel backed by a browser binding', async () => {
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    vi.stubEnv('BROWSER_PUBLISHING_DISCOVERY', 'true');
    const scopes = [brand, accountType, read, manage];
    const shop = await channel(scopes);
    const organizationId = shop.organization.id;
    const merchantId = randomUUID();
    await inbox.db.user.update({
      where: { id: shop.member.id },
      data: {
        providerName: 'GENERIC',
        providerId: merchantId,
        email: merchantId + '@sso.merchant',
      },
    });
    await inbox.db.browserPublishingMerchant.create({
      data: { organizationId, merchantId, enabled: true },
    });
    const binding = await inbox.db.browserProfileBinding.create({
      data: {
        organizationId,
        provider: 'sau',
        profileId: randomUUID(),
        name: 'Browser channel',
      },
    });
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { browserBindingId: binding.id },
    });
    const calls = platform(shop.account, scopes);
    const { integrations } = await (
      await shop.http('/integrations/list')
    ).json();
    expect(integrations).toMatchObject([
      { id: shop.id, browserPublishing: true },
    ]);
    expect(integrations[0].socialComments).toBeUndefined();
    for (const path of ['capabilities', 'discussions', 'mentions'])
      expect((await shop.http(shop.path + path)).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('distinguishes mention consent from account eligibility and rejects mismatched workspaces before any provider read', async () => {
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    const shop = await channel([accountType, read]);
    const live = [brand, accountType, read];
    let eligible = false;
    const calls = platform(shop.account, live, (url) => {
      if (url.pathname.endsWith('/business/get/'))
        return { has_advanced_access: false, is_business_account: eligible };
    });
    const path = shop.path + 'mentions';
    expect((await (await inbox.workspace()).http(path)).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect((await shop.http(path)).status).toBe(422);
    eligible = true;
    expect((await shop.http(path)).status).toBe(409);
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { scopes: JSON.stringify(live) },
    });
    live.shift();
    expect((await shop.http(path)).status).toBe(409);
    expect(calls.some((url) => url.pathname.includes('/mention/'))).toBe(false);
    calls.length = 0;
    expect((await shop.http(path)).status).toBe(409);
    expect(calls).toHaveLength(0);
  });

  const now = 1790000000;
  const mentionVideo = {
    item_id: '789123456789123456',
    video_link:
      'https://www.tiktok.com/@/video/789123456789123456?tracking=yes',
    caption: 'Visit @shop',
    creator_handle_name: 'visitor',
    create_time: String(now - 7200),
  };
  const mentionComment = {
    item_id: mentionVideo.item_id,
    comment_id: '305',
    comment_create_time: String(now - 3600),
    commenter_display_name: 'Reader',
    comment_text: 'Ask @shop',
    video_link: 'https://evil.test/@/video/789123456789123456',
    thumbnail_url: 'https://media.test/cover.png',
  };

  it.each(['newest', 'oldest'])(
    'keeps live %s mentions ordered across uneven provider pages',
    async (order) => {
      mentionsEnabled();
      vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', '');
      const live = [brand, accountType, read, manage];
      const shop = await channel(live);
      const time = (i: number) => now - 100 + (order === 'oldest' ? i : -i);
      platform(shop.account, live, (url) => {
        if (url.pathname.endsWith('/business/get/'))
          return { is_business_account: true };
        const cursor = Number(url.searchParams.get('cursor'));
        if (url.pathname.endsWith('/mention/video/list/'))
          return {
            videos: Array.from({ length: 10 }, (_, i) => ({
              ...mentionVideo,
              item_id: String(800 + i),
              caption: String(i + 12),
              create_time: time(i + 12),
            })),
          };
        if (url.pathname.endsWith('/mention/comment/list/'))
          return {
            comments: Array.from({ length: cursor ? 2 : 10 }, (_, i) => ({
              ...mentionComment,
              comment_id: String(400 + i + cursor),
              comment_text: String(i + cursor),
              comment_create_time: time(i + cursor),
            })),
            cursor: 10,
            has_more: !cursor,
          };
      });
      const path = shop.path + 'mentions?order=' + order;
      const first = await (await shop.http(path)).json();
      expect(first.rows.map((r: { text: string }) => r.text)).toEqual(
        Array.from({ length: 20 }, (_, i) => String(i))
      );
      const last = await (
        await shop.http(path + '&cursor=' + first.cursor)
      ).json();
      expect(last).toMatchObject({
        rows: [{ text: '20' }, { text: '21' }],
        cursor: null,
      });
    }
  );

  it.each(['read', 'probe', 'expired', 'manage'])(
    'reuses a confirmed %s denial without losing independently authorized captions',
    async (reason) => {
      mentionsEnabled();
      const live = [brand, accountType, read, manage];
      const shop = await channel(live);
      const calls = platform(shop.account, live, (url) => {
        if (url.pathname.endsWith('/business/get/'))
          return { is_business_account: true };
        if (url.pathname.endsWith('/webhook/list/'))
          return { ...configuration, event_type: 'BRAND_MENTION' };
        if (url.pathname.endsWith('/video/list/'))
          return { videos: [{ item_id: '11' }], has_more: false };
        if (url.pathname.endsWith('/comment/list/'))
          return Response.json({ code: reason === 'expired' ? 40105 : 40001 });
      });
      const get = (path: string) => shop.http(shop.path + path);
      expect(await (await get('mentions')).json()).toMatchObject({
        types: ['caption', 'comment'],
        manage: true,
      });
      if (reason === 'probe' || reason === 'manage') {
        live.splice(live.indexOf(reason === 'probe' ? read : manage), 1);
        expect(await (await get('capabilities')).json()).toMatchObject({
          read: reason === 'manage',
          manage: false,
        });
      } else expect((await get('discussions')).status).toBe(409);

      calls.length = 0;
      if (reason === 'expired')
        expect((await get('mentions')).status).toBe(409);
      else
        expect(await (await get('mentions')).json()).toMatchObject({
          types: reason === 'manage' ? ['caption', 'comment'] : ['caption'],
          manage: false,
        });
      if (reason !== 'manage')
        expect((await get('discussions')).status).toBe(409);
      expect(calls).toHaveLength(0);
      if (reason === 'probe') live.push(read);
      if (reason === 'manage') live.push(manage);
      await verifyMentions(inbox, shop);
      expect(await (await get('mentions')).json()).toMatchObject({
        types: ['caption', 'comment'],
        manage: true,
      });
    }
  );

  it.each(['read', 'manage', 'brand', 'read before webhook failure'])(
    'narrows only verified comment access during a mention check after loss of %s',
    async (loss) => {
      mentionsEnabled();
      const live = [brand, accountType, read, manage];
      const shop = await channel(live);
      let outage = false;
      const calls = platform(shop.account, live, (url) => {
        if (url.pathname.endsWith('/business/get/'))
          return { is_business_account: true };
        if (url.pathname.endsWith('/webhook/list/'))
          return outage
            ? Response.json({ code: 50000 }, { status: 503 })
            : {
                ...configuration,
                event_type: url.searchParams.get('event_type'),
              };
      });
      const get = (path: string) => shop.http(shop.path + path);
      expect((await (await get('discussions')).json()).access).toMatchObject({
        manage: true,
        mode: 'archive',
      });
      expect(await (await get('mentions')).json()).toMatchObject({
        types: ['caption', 'comment'],
        manage: true,
        commentSubscribed: true,
      });
      live.splice(
        live.indexOf(
          loss === 'manage' ? manage : loss === 'brand' ? brand : read
        ),
        1
      );
      outage = loss === 'read before webhook failure';
      if (outage) {
        const worker = inbox.app.get(SocialCommentImportActivity);
        const { retries } = await worker.reconcileSocialSubscriptions(null, {
          id: shop.id,
          providerIdentifier: business,
          credentialRevision: null,
          resource: 'mentions',
          attempts: 0,
          retryAt: Date.now(),
        });
        expect(retries).toHaveLength(1);
      } else {
        const result = await shop.http(shop.path + 'mentions/send', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            key: randomUUID(),
            mentionId: randomUUID(),
            text: 'Reply',
          }),
        });
        expect(result.status).toBe(loss === 'brand' ? 409 : 422);
      }
      calls.length = 0;
      if (loss.startsWith('read')) {
        expect((await get('discussions')).status).toBe(409);
        expect(await (await get('mentions')).json()).toMatchObject({
          types: ['caption'],
          manage: false,
          commentSubscribed: false,
        });
      } else {
        expect((await (await get('discussions')).json()).access).toMatchObject({
          manage: loss === 'brand',
          mode: 'archive',
        });
      }
      expect(calls).toHaveLength(0);
    }
  );

  it('combines authorized live mention lists, following only unfinished sources and never using the caption for an unavailable comment', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now * 1000);
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    const live = [brand, accountType, read, manage];
    const shop = await channel(live);
    const calls = platform(shop.account, live, (url) => {
      if (url.pathname.endsWith('/business/get/'))
        return { has_advanced_access: true };
      if (url.pathname.endsWith('/mention/video/list/'))
        return {
          videos: [
            mentionVideo,
            { ...mentionVideo, item_id: '801', create_time: now - 91 * 86400 },
          ],
          has_more: false,
        };
      if (url.pathname.endsWith('/mention/comment/list/'))
        return url.searchParams.get('cursor') === '3'
          ? {
              comments: [
                {
                  ...mentionComment,
                  comment_id: '310',
                  comment_text: 'Later page',
                },
              ],
              has_more: false,
            }
          : {
              comments: [
                mentionComment,
                mentionComment,
                {
                  ...mentionComment,
                  comment_id: '307',
                  video_create_time: now - 91 * 86400,
                },
                {
                  comment_id: '308',
                  item_id: mentionVideo.item_id,
                  caption: 'Not a comment!',
                },
              ],
              cursor: 3,
              has_more: true,
            };
    });
    const path = shop.path + 'mentions';
    const page = await (await shop.http(path)).json();
    expect(page).toMatchObject({
      directory: false,
      types: ['caption', 'comment'],
      cursor: null,
      rows: [
        {
          type: 'comment',
          canReply: true,
          text: 'Ask @shop',
          author: 'Reader',
          media: [{ thumbnail: 'https://media.test/cover.png' }],
        },
        { text: 'Later page' },
        {
          type: 'caption',
          canReply: false,
          text: 'Visit @shop',
          author: 'visitor',
          permalink: 'https://www.tiktok.com/@/video/789123456789123456',
        },
      ],
    });
    expect(page.rows[0].permalink).toBeUndefined();
    expect(page.rows[0].id).not.toContain(mentionVideo.item_id);
    expect(page.rows[0].reference).not.toContain(mentionVideo.item_id);
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    const previous = calls.length;
    for (const query of ['?type=comment', '?target=' + page.rows[0].id]) {
      const response = await shop.http(path + query);
      expect(calls).toHaveLength(previous);
      expect(response.status).toBe(404);
    }
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    const lists = calls.filter((u) => u.pathname.includes('/mention/'));
    expect(lists).toHaveLength(3);
    expect(
      lists.every(
        (u) =>
          u.searchParams.get('number_of_days') === '90' &&
          u.searchParams.get('business_id') === shop.account
      )
    ).toBe(true);
    live.pop();
    await verifyMentions(inbox, shop);
    expect(
      await (await shop.http(path + '?q=reader&reply=no')).json()
    ).toMatchObject({
      rows: [
        { canReply: false, text: 'Ask @shop' },
        { canReply: false, text: 'Later page' },
      ],
    });
    live.pop();
    await verifyMentions(inbox, shop);
    calls.length = 0;
    expect(await (await shop.http(path)).json()).toMatchObject({
      types: ['caption'],
      rows: [{ type: 'caption' }],
    });
    expect(calls.some((u) => u.pathname.includes('/mention/comment/'))).toBe(
      false
    );
    expect((await shop.http(shop.path + 'discussions')).status).toBe(409);
  });

  function brandEvent(account: string, time: number, fields = {}) {
    return {
      client_key: 'test-app',
      user_openid: 'video-author',
      event: 'brand.mention.event',
      create_time: time,
      content: JSON.stringify({
        type_of_event: 'CREATE',
        mention_type: 'VIDEO MENTION',
        video_id: mentionVideo.item_id,
        video_create_time: time,
        open_id_of_mentioned_user: account,
        share_url: mentionVideo.video_link,
        video_caption: mentionVideo.caption,
        comment_id: '0',
        ...fields,
      }),
    };
  }

  function mentionsEnabled() {
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now * 1000);
  }

  it('replies to live TikTok comment mentions only with actual consent, preserving an uncertain write and rejecting a caption', async () => {
    mentionsEnabled();
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', '');
    const live = [brand, accountType, read, manage];
    const shop = await channel(live);
    const path = shop.path + 'mentions';
    const requests: any[] = [];
    platform(shop.account, live, (url, body) => {
      if (url.pathname.endsWith('/business/get/'))
        return { is_business_account: true };
      if (url.pathname.endsWith('/mention/video/list/'))
        return { videos: [mentionVideo] };
      if (url.pathname.endsWith('/mention/comment/list/'))
        return { comments: [mentionComment] };
      if (url.pathname.endsWith('/mention/comment/get/'))
        return { comment: mentionComment };
      if (url.pathname.endsWith('/business/comment/reply/create/')) {
        requests.push(body);
        if (body.text === 'Denied') return Response.json({ code: 40001 });
        return {
          video_id: mentionVideo.item_id,
          comment_id: '9388',
          parent_comment_id: body.text === 'Wrong' ? '888' : '305',
        };
      }
    });
    const readMentions = async () => (await shop.http(path)).json();
    const page = await readMentions();
    const [comment, caption] = page.rows;
    const send = (mentionId: string, text: string, key = randomUUID()) =>
      shop.http(path + '/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key, mentionId, text }),
      });
    expect((await send(caption.id, 'Never')).ok).toBe(false);
    expect(await (await send(comment.id, 'Welcome')).json()).toMatchObject({
      status: 'confirmed',
      id: '9388',
    });
    const handle = () =>
      shop.http(path + '/handling', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          generation: page.actionGeneration,
          handled: true,
          items: [{ mentionId: comment.id, lastSeenVisitorCommentId: '305' }],
        }),
      });
    expect(await (await handle()).json()).toEqual({ changed: 1, skipped: 0 });
    expect((await readMentions()).rows[0].handled).toBe(true);
    const key = randomUUID();
    for (let i = 0; i < 2; i++)
      expect(await (await send(comment.id, 'Wrong', key)).json()).toEqual({
        status: 'uncertain',
      });
    expect((await send(comment.id, 'Denied')).status).toBe(422);
    expect((await readMentions()).rows[0].canReply).toBe(false);
    expect((await handle()).status).toBe(403);
    expect((await send(comment.id, 'Never')).status).toBe(422);
    expect(requests).toEqual(
      ['Welcome', 'Wrong', 'Denied'].map((text) => ({
        business_id: shop.account,
        video_id: mentionVideo.item_id,
        comment_id: '305',
        text,
      }))
    );
  });

  it('confirms a lost live mention receipt only from a matching public reply and never sends twice', async () => {
    mentionsEnabled();
    vi.useRealTimers();
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', '');
    const live = [brand, accountType, read, manage];
    const shop = await channel(live);
    let author = '666';
    const calls = platform(shop.account, live, (url) => {
      if (url.pathname.endsWith('/business/get/'))
        return { is_business_account: true };
      if (url.pathname.endsWith('/mention/comment/list/'))
        return { comments: [mentionComment] };
      if (url.pathname.endsWith('/mention/comment/get/'))
        return { comment: mentionComment };
      if (url.pathname.endsWith('/business/comment/reply/create/'))
        throw Error('Lost receipt');
      if (url.pathname.endsWith('/business/comment/reply/list/'))
        return {
          replies: [
            {
              comment_id: '941',
              text: 'Welcome',
              parent_comment_id: '305',
              video_id: mentionVideo.item_id,
              unique_identifier: author,
              status: 'PUBLIC',
              create_time: Math.floor(Date.now() / 1000),
            },
          ],
        };
    });
    const path = shop.path + 'mentions';
    const { rows } = await (await shop.http(path + '?type=comment')).json();
    const key = randomUUID();
    const send = async () =>
      (
        await shop.http(path + '/send', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ key, mentionId: rows[0].id, text: 'Welcome' }),
        })
      ).json();
    expect(await send()).toEqual({ status: 'uncertain' });
    expect(await send()).toEqual({ status: 'uncertain' });
    author = shop.account;
    expect(await send()).toMatchObject({ status: 'confirmed', id: '941' });
    expect(
      calls.filter((url) => url.pathname.endsWith('/reply/create/'))
    ).toHaveLength(1);
  });

  it('does not complete a live comment mention from an unresolved visitor or a post ID', async () => {
    mentionsEnabled();
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', '');
    const live = [brand, accountType, read, manage];
    const shop = await channel(live);
    const path = shop.path + 'mentions';
    platform(shop.account, live, (url) => {
      if (url.pathname.endsWith('/business/get/'))
        return { is_business_account: true };
      if (url.pathname.endsWith('/mention/comment/list/'))
        return {
          comments: [
            { ...mentionComment, commenter_display_name: undefined },
            { ...mentionComment, comment_id: mentionVideo.item_id },
          ],
        };
    });
    const result = await (await shop.http(path + '?type=comment')).json();
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].lastSeenVisitorCommentId).toBeUndefined();
    const response = await shop.http(path + '/handling', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        generation: result.actionGeneration,
        handled: true,
        items: [
          { mentionId: result.rows[0].id, lastSeenVisitorCommentId: '305' },
        ],
      }),
    });
    expect(await response.json()).toEqual({ changed: 0, skipped: 1 });
  });

  it('routes late signed mention deliveries to the referenced business and requests only missing authorized details', async () => {
    mentionsEnabled();
    const live = [brand, accountType, read, manage];
    const shop = await channel(live);
    const author = await channel(live);
    const path = shop.path + 'mentions';
    const get = async () => (await shop.http(path)).json();
    const current = () =>
      platform(shop.account, live, (url) => {
        if (url.pathname.endsWith('/business/get/'))
          return { is_business_account: true };
        if (url.pathname.endsWith('/webhook/list/'))
          return { ...configuration, event_type: 'BRAND_MENTION' };
        if (url.pathname.endsWith('/mention/comment/get/'))
          return {
            comment:
              url.searchParams.get('comment_id') === '305'
                ? { ...mentionComment, commenter_handle_name: 'Reader' }
                : null,
          };
        if (url.pathname.endsWith('/mention/video/get/'))
          return {
            video: {
              ...mentionVideo,
              item_id: '502',
              create_time: now - 7300,
              caption: 'Details',
            },
          };
      });
    const calls = current();
    expect((await get()).generation).toBeTruthy();
    const authorCalls = platform(author.account, live, (url) => {
      if (url.pathname.endsWith('/business/get/'))
        return { has_advanced_access: true };
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, event_type: 'BRAND_MENTION' };
    });
    expect((await author.http(author.path + 'mentions')).ok).toBe(true);
    const comment = (comment_id: string, extra = {}) => ({
      ...brandEvent(shop.account, now - 3600, {
        mention_type: 'COMMENT',
        comment_id,
        video_create_time: now - 89 * 86400,
        ...extra,
      }),
      user_openid: author.account,
    });
    const valid = comment('305');
    await deliver(valid, 'bad');
    await deliver([
      { ...valid, client_key: 'wrong' },
      comment('300', { video_create_time: now - 91 * 86400 }),
      comment('0'),
    ]);
    expect(authorCalls.some((u) => u.pathname.includes('/mention/'))).toBe(
      false
    );
    expect(
      (await (await author.http(author.path + 'mentions')).json()).rows
    ).toEqual([]);
    const details = current();
    const batch = [
      valid,
      comment('306'),
      brandEvent(shop.account, now - 7200),
      brandEvent(shop.account, now - 7300, {
        video_id: '502',
        video_caption: null,
      }),
    ];
    expect((await deliver(batch)).ok).toBe(true);
    expect((await deliver(batch)).ok).toBe(true);
    expect((await get()).rows).toMatchObject([
      {
        type: 'comment',
        canReply: true,
        text: 'Ask @shop',
        permalink: 'https://www.tiktok.com/@/video/789123456789123456',
      },
      { type: 'caption', text: 'Visit @shop', canReply: false },
      { type: 'caption', text: 'Details', canReply: false },
    ]);
    const lookups = [...calls, ...details].filter((u) =>
      u.pathname.includes('/mention/')
    );
    expect(lookups).toHaveLength(3);
    expect(lookups.map((u) => u.searchParams.get('comment_id'))).toEqual(
      expect.arrayContaining(['305', '306', null])
    );
    expect(
      lookups.every(
        (u) =>
          u.searchParams.get('business_id') === shop.account &&
          u.pathname.endsWith('/get/')
      )
    ).toBe(true);
    live.splice(2, 2);
    await verifyMentions(inbox, shop);
    expect((await get()).rows.map((row: any) => row.type)).toEqual([
      'caption',
      'caption',
    ]);
    await deliver(comment('307'));
    expect(
      details.filter((u) => u.pathname.includes('/mention/'))
    ).toHaveLength(3);
  });

  it.each([
    ['comment', 503, 'next eligible Los Angeles day'],
    ['video', 503, 'next eligible Los Angeles day'],
    ['comment', 429, 'next eligible Los Angeles day'],
    ['video', 429, 'next eligible Los Angeles day'],
    ['video', 429, 'restoration of expired access'],
  ] as const)(
    'resumes an exhausted mention %s cursor after %s at the %s',
    async (type, status, recovery) => {
      mentionsEnabled();
      if (type === 'video') vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
      const start = Date.parse('2027-01-01T16:00:00Z');
      vi.setSystemTime(start);
      const live = [brand, accountType, read];
      const shop = await channel(live);
      let ready = false;
      const attempts: number[] = [];
      const calls = platform(shop.account, live, (url) => {
        if (url.pathname.endsWith('/business/get/'))
          return { is_business_account: true };
        if (url.pathname.endsWith('/webhook/list/'))
          return { ...configuration, event_type: 'BRAND_MENTION' };
        if (url.pathname.endsWith('/mention/' + type + '/list/')) {
          if (url.searchParams.get('cursor') === '0')
            return { comments: [], videos: [], cursor: 7, has_more: true };
          attempts.push((Date.now() - start) / 60000);
          if (!ready) return Response.json({ code: status }, { status });
          return {
            comments: [
              { ...mentionComment, comment_create_time: start / 1000 },
            ],
            videos: [{ ...mentionVideo, create_time: start / 1000 }],
          };
        }
        return { videos: [] };
      });
      const get = async () => (await shop.http(shop.path + 'mentions')).json();
      expect((await get()).rows).toEqual([]);
      const worker = inbox.app.get(SocialCommentImportActivity);
      const pending = async () =>
        (await commentJobs(worker, [business])).find(
          (job) => job.mentionImport && job.integrationId === shop.id
        );
      for (const minute of [0, 1, 2, 3, 4, 5, 6, 7, 12]) {
        vi.setSystemTime(start + minute * 60000);
        for (let i = 0; i < 3; i++) {
          const job = await pending();
          if (job) await worker.importSocialComments(job);
        }
      }
      const cursors = () =>
        calls
          .filter((u) => u.pathname.endsWith('/mention/' + type + '/list/'))
          .map((u) => u.searchParams.get('cursor'));
      expect(attempts).toEqual([0, 1, 3, 7]);
      expect(cursors()).toEqual(['0', '7', '7', '7', '7']);
      expect(await pending()).toBeUndefined();
      ready = true;
      if (recovery === 'restoration of expired access') {
        await get();
        expect(await pending()).toBeUndefined();
        await inbox.db.integration.update({
          where: { id: shop.id },
          data: { refreshNeeded: true },
        });
        expect((await shop.http(shop.path + 'mentions')).status).toBe(409);
        await inbox.db.integration.update({
          where: { id: shop.id },
          data: { refreshNeeded: false },
        });
        await get();
      } else {
        vi.setSystemTime(new Date('2027-01-02T13:59:00Z'));
        if (type === 'comment') {
          vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
          await scheduleComments(worker);
          vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
          expect(await pending()).toBeUndefined();
        }
        await scheduleComments(worker);
      }
      const retry = await pending();
      expect(retry).toBeDefined();
      await worker.importSocialComments(retry!);
      expect(cursors()).toEqual(['0', '7', '7', '7', '7', '7']);
      expect((await get()).rows).toHaveLength(1);
    }
  );

  it('resumes comment mentions after opening the caption inbox while comments are disabled', async () => {
    mentionsEnabled();
    const live = [brand, accountType, read, manage];
    const shop = await channel(live);
    const calls = platform(shop.account, live, (url) => {
      if (url.pathname.endsWith('/business/get/'))
        return { is_business_account: true };
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, event_type: 'BRAND_MENTION' };
      if (url.pathname.endsWith('/mention/comment/list/'))
        return { comments: [mentionComment], has_more: false };
      if (url.pathname.endsWith('/mention/video/list/'))
        return { videos: [mentionVideo], has_more: false };
    });
    const get = async (q = '') =>
      (await shop.http(shop.path + 'mentions' + q)).json();
    const { generation } = await get();
    const worker = inbox.app.get(SocialCommentImportActivity);
    const pending = async () =>
      (await commentJobs(worker, [business])).find(
        (job) => job.mentionImport && job.integrationId === shop.id
      );
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    expect(await get()).toMatchObject({
      types: ['caption'],
      manage: false,
      needsManagementConsent: false,
      needsCommentConsent: false,
    });
    await worker.importSocialComments((await pending())!);
    expect(await pending()).toBeUndefined();
    expect(calls.some((u) => u.pathname.includes('/mention/comment/'))).toBe(
      false
    );
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    const resumed = await pending();
    expect(resumed).toBeDefined();
    await worker.importSocialComments(resumed!);
    const previous = calls.length;
    expect(await get('?generation=' + generation)).toMatchObject({
      types: ['caption', 'comment'],
      manage: true,
      rows: [
        { type: 'comment', canReply: true },
        { type: 'caption', canReply: false },
      ],
    });
    expect(calls).toHaveLength(previous);
  });

  it('merges mention events before or after a one-time subscribed import, retains old rows and never polls for late notifications', async () => {
    mentionsEnabled();
    const live = [brand, accountType, read];
    const shop = await channel(live);
    const calls = platform(shop.account, live, (url) => {
      if (url.pathname.endsWith('/business/get/'))
        return { is_business_account: true };
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, event_type: 'BRAND_MENTION' };
      if (url.pathname.endsWith('/mention/comment/list/'))
        return { comments: [mentionComment], has_more: false };
      if (url.pathname.endsWith('/mention/video/list/'))
        return url.searchParams.get('cursor') === '5'
          ? {
              videos: [
                {
                  ...mentionVideo,
                  item_id: '410',
                  caption: 'Other @shop',
                  create_time: String(now - 7400),
                },
              ],
              has_more: false,
            }
          : { videos: [mentionVideo], has_more: true, cursor: 5 };
    });
    const get = async (q = '') =>
      (await shop.http(shop.path + 'mentions' + q)).json();
    expect((await get()).rows).toEqual([]);
    const first = brandEvent(shop.account, now - 7200, {
      video_caption: 'Fresh @shop',
    });
    await deliver(first);
    const before = await get();
    expect(before.rows).toMatchObject([{ text: 'Fresh @shop' }]);
    const worker = inbox.app.get(SocialCommentImportActivity);
    const pending = async () =>
      (await commentJobs(worker, [business])).find(
        (job) => job.mentionImport && job.integrationId === shop.id
      );
    const queued = await pending();
    expect(queued).toBeDefined();
    const callCount = calls.length;
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '0');
    expect(await pending()).toBeUndefined();
    await worker.importSocialComments(queued!);
    expect(calls.slice(callCount).map((url) => url.pathname)).toEqual([]);
    expect(
      (await shop.http(shop.path + 'mentions?generation=' + before.generation))
        .status
    ).toBe(412);
    await deliver(brandEvent(shop.account, now - 7100, { video_id: '411' }));
    expect(calls).toHaveLength(callCount);
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    for (let i = 0; i < 3; i++) {
      const job = await pending();
      expect(job).toBeDefined();
      await worker.importSocialComments(job!);
    }
    const last = brandEvent(shop.account, now - 3600, {
      mention_type: 'COMMENT',
      comment_id: '305',
    });
    await deliver([first, last, last]);
    expect((await get()).rows).toMatchObject([
      { type: 'comment', text: 'Ask @shop', canReply: false },
      {
        id: before.rows[0].id,
        type: 'caption',
        author: 'visitor',
        text: 'Fresh @shop',
      },
      { type: 'caption', text: 'Other @shop' },
    ]);
    expect((await get('?q=reader')).rows).toHaveLength(1);
    const saved = '?generation=' + before.generation;
    const all = await get(saved);
    expect(all.needsManagementConsent).toBe(true);
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    const previous = calls.length;
    const stale = await shop.http(
      shop.path + 'mentions?target=' + all.rows[0].id
    );
    expect(calls).toHaveLength(previous);
    expect(stale.status).toBe(404);
    expect(await get('?target=' + all.rows[1].id)).toMatchObject({
      rows: [{ type: 'caption' }],
    });
    const afterCaption = calls.length;
    expect(await get(saved)).toMatchObject({
      types: ['caption'],
      manage: false,
      needsCommentConsent: false,
      needsManagementConsent: false,
      rows: [{ type: 'caption' }, { type: 'caption' }],
    });
    expect((await shop.http(shop.path + 'discussions' + saved)).status).toBe(
      403
    );
    const reply = await shop.http(shop.path + 'mentions/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        key: randomUUID(),
        mentionId: all.rows[0].id,
        text: 'Thank you',
      }),
    });
    expect(reply.status).toBe(403);
    expect(calls).toHaveLength(afterCaption);
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    expect((await get(saved)).rows).toEqual(all.rows);
    vi.setSystemTime((now + 100 * 86400) * 1000);
    expect((await get()).rows).toHaveLength(3);
    expect(await pending()).toBeUndefined();
    expect(calls.filter((u) => u.pathname.includes('/mention/'))).toHaveLength(
      3
    );
  });

  it('keeps mention consent independent when a shared callback is ambiguous or unavailable and installs only after a verified empty setting', async () => {
    mentionsEnabled();
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    const live = [brand, accountType];
    const shop = await channel(live);
    const writes: unknown[] = [];
    const branded = { ...configuration, event_type: 'BRAND_MENTION' };
    let config: unknown = configuration;
    const calls = platform(shop.account, live, (url, body) => {
      if (url.pathname.endsWith('/business/get/'))
        return { is_business_account: true };
      if (url.pathname.endsWith('/webhook/list/')) return config;
      if (url.pathname.endsWith('/webhook/update/')) {
        writes.push(body);
        config = branded;
        return {};
      }
      if (url.pathname.endsWith('/mention/video/list/'))
        return { videos: [mentionVideo] };
    });
    const page = async () => (await shop.http(shop.path + 'mentions')).json();
    for (const observed of [
      configuration,
      { ...branded, callback_url: 'https://other.test' },
      { ...branded, callback_url: '', item_list: [mentionVideo.item_id] },
      Response.json({ code: 50000 }, { status: 503 }),
    ]) {
      config = observed;
      await verifyMentions(inbox, shop);
      const result = await page();
      expect(result.rows).toMatchObject([{ type: 'caption' }]);
      expect(result.generation).toBeUndefined();
    }
    expect(writes).toHaveLength(0);
    config = { ...branded, callback_url: '' };
    await verifyMentions(inbox, shop);
    const archive = await page();
    expect(archive.generation).toBeTruthy();
    expect(archive.rows).toEqual([]);
    expect(writes).toEqual([expect.objectContaining(branded)]);
    expect((await deliver(brandEvent(shop.account, now - 7200))).ok).toBe(true);
    expect((await page()).rows).toMatchObject([{ type: 'caption' }]);
    config = { ...branded, callback_url: 'https://other.test' };
    await verifyMentions(inbox, shop);
    expect((await page()).generation).toBeUndefined();
    config = configuration;
    await verifyMentions(inbox, shop);
    expect((await page()).generation).toBeUndefined();
    expect(writes).toHaveLength(1);
    expect(
      calls
        .filter((url) => url.pathname.endsWith('/webhook/list/'))
        .every((url) => url.searchParams.get('event_type') === 'BRAND_MENTION')
    ).toBe(true);
  });

  it('enables a verified empty brand subscription with an omitted callback and stops exposing a video after a privacy change', async () => {
    mentionsEnabled();
    const live = [brand, accountType, read, manage];
    const shop = await channel(live);
    const path = shop.path + 'mentions';
    const get = async () => (await shop.http(path)).json();
    let installed = false;
    platform(shop.account, live, (url, body) => {
      if (url.pathname.endsWith('/business/get/'))
        return { is_business_account: true };
      if (url.pathname.endsWith('/webhook/list/'))
        return {
          app_id: 'test-app',
          event_type: 'BRAND_MENTION',
          ...(installed && { callback_url: configuration.callback_url }),
        };
      if (url.pathname.endsWith('/webhook/update/')) {
        installed = body.event_type === 'BRAND_MENTION';
        return {};
      }
      if (url.pathname.endsWith('/mention/comment/get/'))
        return { comment: mentionComment };
      if (url.pathname.endsWith('/mention/video/get/')) return { video: null };
      if (url.pathname.endsWith('/mention/video/list/')) return { videos: [] };
      if (url.pathname.endsWith('/mention/comment/list/'))
        return { comments: [] };
    });
    expect((await get()).generation).toBeTruthy();
    const first = brandEvent(shop.account, now - 500);
    await deliver(first);
    await deliver(
      brandEvent(shop.account, now - 450, {
        mention_type: 'COMMENT',
        comment_id: '305',
      })
    );
    expect((await get()).rows).toHaveLength(2);
    await deliver(
      brandEvent(shop.account, now - 300, { type_of_event: 'PRIVACY_CHANGE' })
    );
    await deliver(first);
    expect((await get()).rows).toEqual([]);
  });

  it('reports a disabled mention rollout without asking the provider about account eligibility', async () => {
    const shop = await channel([brand, accountType]);
    const calls = platform(shop.account, [brand, accountType]);
    expect((await shop.http(shop.path + 'mentions')).status).toBe(412);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['HTTP outage', () => Response.json({ code: 50000 }, { status: 503 })],
    ['business error', () => Response.json({ code: 50000 })],
    ['invalid JSON', () => new Response('{')],
    ['invalid configuration', () => Response.json({ code: 0, data: {} })],
    ['different event', () => configuration],
    [
      'different app',
      () => ({
        ...configuration,
        event_type: 'BRAND_MENTION',
        app_id: 'other-app',
      }),
    ],
  ] as const)(
    'preserves restricted BRAND_MENTION coverage on %s',
    async (_, failure) => {
      mentionsEnabled();
      vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
      const live = [brand, accountType];
      const shop = await channel(live);
      let outage = false;
      platform(shop.account, live, (url) => {
        if (url.pathname.endsWith('/business/get/'))
          return { is_business_account: true };
        if (url.pathname.endsWith('/webhook/list/'))
          return outage
            ? failure()
            : {
                ...configuration,
                event_type: 'BRAND_MENTION',
                item_list: [mentionVideo.item_id],
              };
        if (url.pathname.endsWith('/mention/video/list/'))
          return { videos: [] };
      });
      const page = async () => (await shop.http(shop.path + 'mentions')).json();
      const before = await page();
      expect(before.generation).toBeTruthy();
      outage = true;
      expect((await page()).generation).toBe(before.generation);
      expect((await deliver(brandEvent(shop.account, now - 7200))).ok).toBe(
        true
      );
      await deliver(brandEvent(shop.account, now - 3600, { video_id: '888' }));
      expect((await page()).rows).toHaveLength(1);
      outage = false;
      const after = await page();
      expect(after.generation).toBe(before.generation);
      expect(after.rows).toHaveLength(1);
    }
  );

  it('honors changing BRAND_MENTION coverage and never delivers a reference to the original video author', async () => {
    mentionsEnabled();
    const live = [brand, accountType, read];
    const shop = await channel(live);
    const author = await channel(live);
    let coverage: string[] = [];
    const lookups: URL[] = [];
    function open(target: typeof shop) {
      platform(target.account, live, (url) => {
        if (url.pathname.endsWith('/business/get/'))
          return { has_advanced_access: true };
        if (url.pathname.endsWith('/webhook/list/'))
          return {
            ...configuration,
            event_type: 'BRAND_MENTION',
            item_list: coverage,
          };
        lookups.push(url);
      });
      return target.http(target.path + 'mentions').then((r) => r.json());
    }
    expect((await open(shop)).rows).toEqual([]);
    expect((await open(author)).rows).toEqual([]);
    const signed = {
      ...brandEvent(shop.account, now - 7200),
      user_openid: author.account,
    };
    expect((await deliver(signed)).ok).toBe(true);
    expect((await open(author)).rows).toEqual([]);
    expect((await open(shop)).rows).toHaveLength(1);
    coverage = ['888'];
    await verifyMentions(inbox, shop);
    expect((await open(shop)).rows).toEqual([]);
    await deliver(
      brandEvent(shop.account, now - 50, {
        mention_type: 'COMMENT',
        comment_id: '222',
      })
    );
    expect(lookups).toHaveLength(0);
    coverage = [];
    await verifyMentions(inbox, shop);
    expect((await open(shop)).rows).toHaveLength(1);
  });

  function publish(shop: Awaited<ReturnType<typeof channel>>, input: object) {
    return shop.http(shop.path + 'send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  function platform(
    account: string,
    scope: string[],
    respond?: (url: URL, body: any) => unknown
  ) {
    const requests: URL[] = [];
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);
      const body =
        init?.body instanceof FormData
          ? init.body
          : init?.body && JSON.parse(String(init.body));
      if (url.origin !== 'https://business-api.tiktok.com')
        throw Error('Unexpected service');
      requests.push(url);
      if (url.pathname.endsWith('/token_info/get/'))
        return Response.json({
          code: 0,
          data: {
            open_id: account,
            app_id: process.env.TIKTOK_BUSINESS_CLIENT_ID,
            scope,
          },
        });
      const result = await respond?.(url, body);
      if (result === undefined)
        throw Error('Unexpected request ' + url.pathname);
      return result instanceof Response
        ? result
        : Response.json({ code: 0, data: result });
    });
    return requests;
  }
  it('checks both live and saved scopes independently and never probes messaging eligibility', async () => {
    const shop = await channel([read]);
    const access = async () =>
      (await shop.http(shop.path + 'capabilities')).json();
    const calls = platform(shop.account, [read, manage]);
    expect(await access()).toMatchObject({
      read: true,
      manage: false,
      mode: 'on-demand',
      reason: 'missing_consent',
    });
    expect(calls.map((url) => url.pathname)).toEqual([
      '/open_api/v1.3/tt_user/token_info/get/',
    ]);
    platform(shop.account, [manage]);
    expect(await access()).toMatchObject({
      read: false,
      manage: false,
      reason: 'missing_consent',
    });
    expect((await shop.http(shop.path + 'discussions')).status).toBe(409);
    const writer = await channel([read, manage]);
    platform(writer.account, [read]);
    expect(
      await (await writer.http(writer.path + 'capabilities')).json()
    ).toMatchObject({ read: true, manage: false });
    platform(writer.account, [read, manage]);
    expect(
      await (await writer.http(writer.path + 'capabilities')).json()
    ).toMatchObject({ read: true, manage: true });
    platform('wrong-account', [read, manage]);
    expect((await writer.http(writer.path + 'capabilities')).status).toBe(403);
  });

  it('pages short native video and discussion lists, using embedded replies before paging each visible root independently', async () => {
    const shop = await channel([read]);
    const avatar =
      'https://images.test/guest.jpg?x-expires=2100000000&x-signature=a%2Bb';
    const requests = platform(shop.account, [read], (url) => {
      const after = url.searchParams.get('cursor');
      if (url.pathname.endsWith('/video/list/'))
        return after
          ? { videos: [{ item_id: '12' }], has_more: false }
          : {
              videos: [
                {
                  item_id: '11',
                  caption: 'First video',
                  create_time: 1700000000,
                },
              ],
              has_more: true,
              cursor: 'videos-2',
            };
      if (url.pathname.endsWith('/comment/list/'))
        return after
          ? { comments: [], has_more: false }
          : {
              comments: [
                {
                  comment_id: '22',
                  create_time: 1700000010,
                  text: 'Hope',
                  status: 'FRIENDS_ONLY',
                  unique_identifier: 'guest',
                  profile_image: avatar,
                  reply_count: 4,
                  replies: [
                    {
                      comment_id: '23',
                      username: 'jo',
                      profile_image:
                        'https://images.test/jo.jpg?access_token=bad',
                      text: 'one',
                    },
                    { comment_id: '24', text: 'two', profile_image: {} },
                    { comment_id: '25', text: 'three' },
                  ],
                },
                {
                  comment_id: '28',
                  text: 'Hidden',
                  status: 'HIDDEN',
                  reply_count: 1,
                },
                { comment_id: '29', text: 'Done', reply_count: 0 },
              ],
              has_more: true,
              cursor: 'comments-2',
            };
      if (url.pathname.endsWith('/reply/list/'))
        return after
          ? { replies: [{ comment_id: '27', text: 'last' }], has_more: false }
          : {
              replies: [
                { comment_id: '25', text: 'three' },
                {
                  comment_id: '26',
                  text: 'four',
                  username: 'lee',
                  profile_image: 'https://images.test/lee.jpg',
                },
              ],
              has_more: true,
              cursor: 'replies-2',
            };
    });
    const get = async (path: string, cursor?: string) =>
      (
        await shop.http(
          shop.path +
            path +
            (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
        )
      ).json();
    const page = await get('discussions');
    expect(page.rows).toMatchObject([
      {
        id: '22',
        post: {
          caption: 'First video',
          publishedAt: '2023-11-14T22:13:20.000Z',
        },
        root: {
          visibility: 'friends_only',
          text: 'Hope',
          author: { id: 'guest', avatar },
        },
        replies: [{ id: '23' }, { id: '24' }, { id: '25' }],
      },
      { id: '29', replyCursor: null },
    ]);
    expect(page.rows[0].replies[0].author).toEqual({ username: 'jo' });
    expect((await get('discussions?visibility=hidden')).rows).toMatchObject([
      { id: '28', root: { hidden: true }, replyCursor: null },
    ]);
    const next = await get('replies', page.rows[0].replyCursor);
    expect(next.rows).toMatchObject([
      {
        id: '26',
        rootId: '22',
        author: { avatar: 'https://images.test/lee.jpg' },
      },
    ]);
    expect((await get('replies', next.cursor)).rows).toMatchObject([
      { id: '27' },
    ]);
    const second = await get('discussions', page.cursor);
    expect(second.rows).toEqual([]);
    expect(
      (await get('posts', (await get('posts')).cursor)).rows
    ).toMatchObject([{ id: '12' }]);
    const queries = requests
      .filter((url) => url.pathname.includes('/business/'))
      .map((url) => Object.fromEntries(url.searchParams));
    expect(queries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          business_id: shop.account,
          max_count: '20',
          cursor: 'videos-2',
        }),
        expect.objectContaining({
          video_id: '11',
          max_count: '30',
          cursor: 'comments-2',
          include_replies: 'true',
          status: 'ALL',
        }),
        expect.objectContaining({
          video_id: '11',
          comment_id: '22',
          max_count: '30',
          cursor: 'replies-2',
        }),
      ])
    );
  });

  it('prevents a stale native cursor from reading replies beneath a now-hidden root until verified restoration', async () => {
    const shop = await channel([read]);
    const root = { comment_id: '45', reply_count: 1, status: 'PUBLIC' };
    const calls = platform(shop.account, [read], ({ pathname }) => {
      if (pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (pathname.endsWith('/comment/list/')) return { comments: [root] };
      if (pathname.endsWith('/reply/list/'))
        return { comments: [{ comment_id: '46', text: 'Reply' }] };
    });
    const load = async (path: string) =>
      (await shop.http(shop.path + path)).json();
    const { rows } = await load('discussions');
    const path = 'replies?cursor=' + encodeURIComponent(rows[0].replyCursor);
    root.status = 'HIDDEN';
    expect((await load(path)).rows).toEqual([]);
    expect(
      calls.filter((url) => url.pathname.endsWith('/reply/list/'))
    ).toHaveLength(0);
    root.status = 'FRIENDS_ONLY';
    expect((await load(path)).rows).toMatchObject([
      { id: '46', text: 'Reply' },
    ]);
  });

  const backend = 'https://inbox.test';
  const callback_url = backend + '/public/webhooks/tiktok-business';
  const configuration = {
    app_id: 'test-app',
    event_type: 'COMMENT',
    callback_url,
  };
  it('requires a verified COMMENT configuration and leaves existing messaging, mention and restricted configurations intact', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    let current: any = { ...configuration, event_type: 'DIRECT_MESSAGE' };
    const updates: any[] = [];
    const requests = platform(shop.account, [read], (url, body) => {
      if (url.pathname.endsWith('/webhook/list/')) return current;
      if (url.pathname.endsWith('/webhook/update/')) {
        updates.push(body);
        current = configuration;
        return {};
      }
    });
    const mode = async () =>
      (await (await shop.http(shop.path + 'capabilities')).json()).mode;
    expect(await mode()).toBe('on-demand');
    current = Response.json({ code: 40001 });
    expect(await mode()).toBe('on-demand');
    current = { ...configuration, callback_url: 'https://other.test' };
    expect(await mode()).toBe('on-demand');
    current = { ...configuration, app_id: 'other-app' };
    expect(await mode()).toBe('on-demand');
    current = { ...configuration, event_type: 'BRAND_MENTION' };
    expect(await mode()).toBe('on-demand');
    current = { ...configuration, callback_url: '', item_list: ['123'] };
    expect(await mode()).toBe('on-demand');
    expect(updates).toEqual([]);
    current = { ...configuration, item_list: ['123'] };
    expect(await mode()).toBe('archive');
    expect(updates).toEqual([]);
    current = { ...configuration, callback_url: '' };
    expect(await mode()).toBe('archive');
    expect(updates).toEqual([
      expect.objectContaining({
        app_id: 'test-app',
        event_type: 'COMMENT',
        callback_url,
      }),
    ]);
    expect(
      requests
        .filter((url) => url.pathname.endsWith('/webhook/list/'))
        .every((url) => url.searchParams.get('event_type') === 'COMMENT')
    ).toBe(true);
  });

  function event(
    account: string,
    comment_id: string,
    action: string,
    timestamp: number,
    extra = {}
  ) {
    return {
      client_key: 'test-app',
      user_openid: account,
      event: 'comment.update',
      create_time: timestamp,
      content: JSON.stringify({
        comment_type: 'comment',
        video_id: '123',
        comment_id,
        comment_action: action,
        timestamp,
        unique_identifier: 'person',
        ...(action === 'insert' && { text: 'Question ' + comment_id }),
        ...extra,
      }),
    };
  }
  async function deliver(payload: unknown, secret = 'local-tiktok') {
    const body = JSON.stringify(payload);
    const t = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', secret)
      .update(t + '.' + body)
      .digest('hex');
    return request(inbox.base + '/public/webhooks/tiktok-business', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'tiktok-signature': 't=' + t + ',s=' + signature,
      },
      body,
    });
  }

  it('follows a TikTok reply to a reply on the same video', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    platform(shop.account, [read, manage], (url) => {
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, item_list: ['123'] };
      if (url.pathname.endsWith('/video/list/'))
        return {
          videos: [
            { item_id: '123', create_time: 1600000000, caption: 'Old video' },
          ],
        };
    });
    const load = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    await load();
    await deliver(
      event(shop.account, '45', 'insert', 1700000000, { status: 'PUBLIC' })
    );
    const reply = (id: string, parent: string, at: number) =>
      deliver(
        event(shop.account, id, 'insert', at, {
          comment_type: 'reply',
          parent_comment_id: parent,
          status: 'PUBLIC',
        })
      );
    await reply('46', '45', 1700000001);
    const [root] = await load();
    expect(root.replies[0].id).toBe('46');
    expect(root.handling.lastSeenVisitorCommentId).toBe('46');
    const marked = await shop.http(shop.path + 'handling', {
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        generation: root.handling.generation,
        discussionId: '45',
        handled: true,
        lastSeenVisitorCommentId: '46',
      }),
    });
    expect(await marked.json()).toMatchObject({ changed: 1 });
    await reply('47', '46', 1700000002);
    const [current] = await load();
    expect(current.replies.map((item: any) => item.id)).toEqual(['46', '47']);
    expect(current.handling).toMatchObject({
      handled: false,
      lastSeenVisitorCommentId: '47',
    });
    await reply('49', '48', 1700000004);
    await reply('48', '47', 1700000003);
    const [linked] = await load();
    expect(linked.replies.map((item: any) => item.id)).toEqual([
      '46',
      '47',
      '48',
      '49',
    ]);
    expect(linked.handling.lastSeenVisitorCommentId).toBe('49');
  });

  it('removes comment writes and high intent when an owner deletes the workspace', async () => {
    const shop = await channel([read, manage]);
    const where = { integrationId: shop.id };
    const userId = shop.member.id;
    const organizationId = shop.organization.id;
    await inbox.db.userOrganization.updateMany({
      where: { organizationId, userId },
      data: { role: 'SUPERADMIN' },
    });
    await inbox.db.socialCommentWrite.create({
      data: { ...where, userId, key: randomUUID(), fingerprint: 'fixture' },
    });
    await inbox.db.tikTokHighIntent.create({
      data: { ...where, key: randomUUID() },
    });
    const integrations = inbox.app.get(IntegrationRepository);
    const organizations = inbox.app.get(OrganizationRepository);
    await organizations.deleteOrganization(organizationId, userId, (tx) =>
      integrations.deleteIntegrationsForAccount(tx, organizationId)
    );
    expect(
      (
        await inbox.db.organization.findUnique({
          where: { id: organizationId },
          select: { deletedAt: true },
        })
      )?.deletedAt
    ).toBeTruthy();
    const remaining = [
      await inbox.db.socialCommentWrite.count({ where }),
      await inbox.db.tikTokHighIntent.count({ where }),
    ];
    expect(remaining).toEqual([0, 0]);
  });

  it('archives only signed, covered comments with messaging off, preserving audience and publication through replays and deletion', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    const grants = [read];
    const calls = platform(shop.account, grants, (url) => {
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, item_list: ['123'] };
      if (url.pathname.endsWith('/video/list/'))
        return {
          videos: [
            { item_id: '123', create_time: 1600000000, caption: 'Old video' },
          ],
        };
    });
    const load = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    expect(await load()).toEqual([]);
    const change = (action: string, time: number) =>
      event(shop.account, '45', action, 1700000000 + time);
    const add = change('insert', 0);
    await deliver(event(shop.account, '44', 'insert', 1700000000), 'wrong');
    expect(
      (
        await deliver([
          { ...add, event: 'brand.mention.event' },
          { ...add, event: 'im_receive_msg' },
          { ...add, client_key: 'wrong' },
          { ...add, content: 'broken' },
          event(shop.account, '49', 'insert', 1700000000, { video_id: '124' }),
        ])
      ).ok
    ).toBe(true);
    expect(await load()).toEqual([]);
    expect((await deliver(add)).ok).toBe(true);
    const reply = event(shop.account, '46', 'insert', 1700000001, {
      comment_type: 'reply',
      parent_comment_id: '45',
    });
    await deliver([reply, change('set_to_hidden', 2)]);
    expect(await load()).toEqual([]);
    expect(
      (
        await (
          await shop.http(shop.path + 'discussions?visibility=hidden')
        ).json()
      ).rows
    ).toMatchObject([{ root: { hidden: true }, replies: [] }]);
    await deliver([
      change('set_to_friends_only', 4),
      change('set_to_public', 3),
      add,
    ]);
    expect(await load()).toMatchObject([
      {
        id: '45',
        post: { caption: 'Old video' },
        root: {
          visibility: 'friends_only',
          text: 'Question 45',
          publishedAt: '2023-11-14T22:13:20.000Z',
        },
        replies: [{ id: '46' }],
      },
    ]);
    expect(
      calls.filter((url) => url.pathname.endsWith('/video/list/'))
    ).toHaveLength(1);
    expect(
      calls.filter((url) => url.pathname.endsWith('/comment/list/'))
    ).toHaveLength(0);
    await deliver([change('delete', 5), add, reply]);
    expect(await load()).toEqual([]);
    grants.length = 0;
    await shop.http(shop.path + 'capabilities');
    expect((await shop.http(shop.path + 'discussions')).status).toBe(409);
    await deliver(event(shop.account, '47', 'insert', 1700000007));
    grants.push(read);
    calls.length = 0;
    expect((await shop.http(shop.path + 'discussions')).status).toBe(409);
    expect(calls).toHaveLength(0);
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({
      read: true,
      mode: 'archive',
    });
    expect(await load()).toEqual([]);
  });

  it('coalesces incomplete events by channel and video and never infers deletion from missing details', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    const groups: { video: string | null; ids: string[] }[] = [];
    platform(shop.account, [read], (url) => {
      const query = url.searchParams;
      if (url.pathname.endsWith('/webhook/list/')) return configuration;
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }, { item_id: '124' }] };
      if (url.pathname.endsWith('/comment/list/')) {
        const ids = JSON.parse(query.get('comment_ids')!);
        const video = query.get('video_id');
        groups.push({ video, ids });
        return {
          comments: ids
            .filter((id: string) => id !== '2')
            .map((comment_id: string) => ({
              comment_id,
              text: 'Live ' + comment_id,
              create_time: 1700000031,
            })),
        };
      }
    });
    await shop.http(shop.path + 'capabilities');
    const batch = Array.from({ length: 32 }, (_, i) =>
      event(shop.account, String(i + 1), 'insert', 1700000000 + i, {
        text: undefined,
        video_id: i === 31 ? '124' : '123',
      })
    );
    expect((await deliver([...batch, batch[0]])).ok).toBe(true);
    expect(
      groups.map((group) => group.ids.length).sort((a, b) => b - a)
    ).toEqual([30, 1, 1]);
    expect(groups.find((group) => group.video === '124')?.ids).toEqual(['32']);
    const page = await (await shop.http(shop.path + 'discussions')).json();
    expect(page.rows).toContainEqual(
      expect.objectContaining({
        root: expect.objectContaining({ text: 'Live 32' }),
      })
    );
    expect(
      (
        await deliver(
          event(shop.account, '2', 'insert', 1700000040, { text: 'Recovered' })
        )
      ).ok
    ).toBe(true);
    expect(
      (
        await (
          await shop.http(
            shop.path + 'discussions?cursor=' + encodeURIComponent(page.cursor)
          )
        ).json()
      ).rows
    ).toContainEqual(
      expect.objectContaining({
        root: expect.objectContaining({ text: 'Recovered' }),
      })
    );
  });

  it('posts a first comment only on a verified owned video with nonblank text up to 1200 characters', async () => {
    const shop = await channel([read, manage]);
    const writes: unknown[] = [];
    platform(shop.account, [read, manage], (url, body) => {
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (url.pathname.endsWith('/comment/create/')) {
        writes.push(body);
        return { comment_id: '89' };
      }
    });
    const text = '🌱'.repeat(1200);
    const draft = { key: randomUUID(), postId: '123', text };
    for (const change of [
      { text: '  ' },
      { text: text + '!' },
      { postId: '234' },
    ]) {
      expect((await publish(shop, { ...draft, ...change })).status).toBe(400);
    }
    expect(await (await publish(shop, draft)).json()).toEqual({
      status: 'confirmed',
      id: '89',
    });
    expect(writes).toEqual([
      { business_id: shop.account, video_id: '123', text },
    ]);
  });

  it('hides a signed keyword reply on a covered video only when its visitor identity agrees with the lookup', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    const writes: unknown[] = [];
    platform(shop.account, [read, manage], (url, body) => {
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, item_list: ['123'] };
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (url.pathname.endsWith('/comment/list/'))
        return {
          comments: [
            {
              video_id: '123',
              comment_id: '46',
              parent_comment_id: '45',
              unique_identifier: 'person',
              status: 'FRIENDS_ONLY',
            },
            {
              video_id: '123',
              comment_id: '47',
              parent_comment_id: '45',
              unique_identifier: 'other',
              status: 'PUBLIC',
            },
          ],
        };
      if (url.pathname.endsWith('/hide/')) {
        writes.push(body);
        return {};
      }
    });
    const path = shop.path + 'keyword-hiding';
    const { generation } = await (await shop.http(path)).json();
    expect(
      (
        await shop.http(path, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ generation, enabled: true, keywords: 'sale' }),
        })
      ).ok
    ).toBe(true);
    const reply = {
      comment_type: 'reply',
      parent_comment_id: '45',
      text: 'SALE!',
    };
    await deliver([
      event(shop.account, '45', 'insert', 1700000000, { status: 'PUBLIC' }),
      event(shop.account, '46', 'insert', 1700000001, reply),
      event(shop.account, '47', 'insert', 1700000002, reply),
      event(shop.account, '48', 'insert', 1700000003, {
        ...reply,
        video_id: '124',
      }),
    ]);
    expect(writes).toEqual([
      {
        business_id: shop.account,
        video_id: '123',
        comment_id: '46',
        action: 'HIDE',
      },
    ]);
    expect(
      (
        await (
          await shop.http(shop.path + 'discussions?visibility=hidden')
        ).json()
      ).rows
    ).toMatchObject([
      { id: '45', replies: [{ id: '46', matchedKeywords: ['sale'] }] },
    ]);
  });

  it('keeps a TikTok root hidden until restoration is verified and reloads replies with the real audience', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    const root = {
      comment_id: '45',
      video_id: '123',
      unique_identifier: 'person',
      status: 'PUBLIC',
      reply_count: 1,
    };
    const own = {
      comment_id: '47',
      video_id: '123',
      unique_identifier: shop.account,
      status: 'PUBLIC',
    };
    const writes: unknown[] = [];
    const requests = platform(shop.account, [read, manage], (url, body) => {
      if (url.pathname.endsWith('/webhook/list/')) return configuration;
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (url.pathname.endsWith('/comment/list/'))
        return { comments: [root, own] };
      if (url.pathname.endsWith('/reply/list/'))
        return {
          replies: [
            {
              comment_id: '46',
              text: 'Under the root',
              status: 'FRIENDS_ONLY',
            },
          ],
        };
      if (
        url.pathname.endsWith('/hide/') ||
        url.pathname.endsWith('/delete/')
      ) {
        writes.push(body);
        if (body.action === 'HIDE') root.status = 'HIDDEN';
        return {};
      }
    });
    const load = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    await load();
    await deliver(event(shop.account, '45', 'insert', 1700000000));
    const moderate = (action: string, targetId = '45', key = randomUUID()) =>
      shop.http(shop.path + 'moderate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          postId: '123',
          targetId,
          rootId: targetId,
          action,
          key,
        }),
      });
    expect((await moderate('delete')).ok).toBe(false);
    expect((await moderate('hide', '47')).ok).toBe(false);
    expect(await (await moderate('hide')).json()).toEqual({
      status: 'confirmed',
    });
    const key = randomUUID();
    expect(await (await moderate('restore', '45', key)).json()).toEqual({
      status: 'uncertain',
    });
    expect(await load()).toEqual([]);
    expect(requests.some((url) => url.pathname.endsWith('/reply/list/'))).toBe(
      false
    );
    root.status = 'FRIENDS_ONLY';
    expect(await (await moderate('restore', '45', key)).json()).toEqual({
      status: 'confirmed',
    });
    expect(await load()).toMatchObject([
      {
        root: { visibility: 'friends_only' },
        replies: [{ id: '46', visibility: 'friends_only' }],
      },
    ]);
    expect(await (await moderate('delete', '47')).json()).toEqual({
      status: 'confirmed',
    });
    const expected = {
      business_id: shop.account,
      video_id: '123',
      comment_id: '45',
    };
    expect(writes).toEqual([
      { ...expected, action: 'HIDE' },
      { ...expected, action: 'UNHIDE' },
      { ...expected, comment_id: '47' },
    ]);
  });

  it('blocks stale TikTok likes before provider access when disabled and requires actual management consent when enabled', async () => {
    const shop = await channel([read]);
    const calls = platform(shop.account, [read]);
    const attempt = () =>
      publish(shop, {
        key: randomUUID(),
        targetId: '46',
        postId: '123',
        liked: true,
      });
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    expect((await attempt()).status).toBe(403);
    expect(calls).toHaveLength(0);
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    expect(await (await attempt()).json()).toMatchObject({
      reason: 'missing_consent',
    });
    expect(
      calls.some((url) => url.pathname.includes('/business/comment/'))
    ).toBe(false);
  });

  it('verifies TikTok likes on an eligible reply, checks a lost response before retry and preserves reads on management denial', async () => {
    const shop = await channel([read, manage]);
    const root = { comment_id: '45', video_id: '123', status: 'HIDDEN' };
    const child = {
      comment_id: '46',
      parent_comment_id: '45',
      video_id: '123',
      status: 'FRIENDS_ONLY',
      liked: false,
    };
    const writes: unknown[] = [];
    let deny = false;
    platform(shop.account, [read, manage], (url, body) => {
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (url.pathname.endsWith('/comment/list/')) {
        const ids = JSON.parse(url.searchParams.get('comment_ids')!);
        return {
          comments: [root, child].filter((row) => ids.includes(row.comment_id)),
        };
      }
      if (url.pathname.endsWith('/comment/like/')) {
        writes.push(body);
        if (deny) return Response.json({ code: 40001 });
        child.liked = body.action === 'LIKE';
        if (child.liked) throw Error('Receipt lost');
        return {};
      }
    });
    const like = {
      key: randomUUID(),
      targetId: '46',
      postId: '123',
      liked: true,
    };
    expect((await publish(shop, like)).status).toBe(400);
    root.status = 'PUBLIC';
    expect(await (await publish(shop, like)).json()).toEqual({
      status: 'uncertain',
    });
    expect(await (await publish(shop, like)).json()).toMatchObject({
      status: 'confirmed',
    });
    const unlike = { ...like, key: randomUUID(), liked: false };
    expect(await (await publish(shop, unlike)).json()).toMatchObject({
      status: 'confirmed',
    });
    expect(await (await publish(shop, unlike)).json()).toMatchObject({
      status: 'confirmed',
    });
    deny = true;
    expect((await publish(shop, { ...like, key: randomUUID() })).status).toBe(
      422
    );
    expect(
      await (await shop.http(shop.path + 'capabilities')).json()
    ).toMatchObject({ read: true, manage: false, reason: 'missing_consent' });
    expect((await publish(shop, { ...like, key: randomUUID() })).status).toBe(
      422
    );
    expect(writes).toEqual(
      ['LIKE', 'UNLIKE', 'LIKE'].map((action) => ({
        business_id: shop.account,
        video_id: '123',
        comment_id: '46',
        action,
      }))
    );
  });

  it('rechecks the child and every ancestor before replying with the original audience and direct parent', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    const writes: unknown[] = [];
    const root = { comment_id: '45', status: 'HIDDEN', video_id: '123' };
    const child = {
      comment_id: '46',
      parent_comment_id: '45',
      status: 'PUBLIC',
      video_id: '123',
    };
    platform(shop.account, [read, manage], (url, body) => {
      if (url.pathname.endsWith('/webhook/list/')) return configuration;
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (url.pathname.endsWith('/comment/list/')) {
        const query = url.searchParams;
        if (query.get('video_id') !== '123') return;
        const ids = JSON.parse(query.get('comment_ids')!);
        return {
          comments: [root, child].filter((row) => ids.includes(row.comment_id)),
        };
      }
      if (url.pathname.endsWith('/reply/create/')) {
        writes.push(body);
        return { comment_id: '47' };
      }
    });
    const load = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    await load();
    await deliver([
      event(shop.account, '45', 'insert', 1700000000, {
        status: 'FRIENDS_ONLY',
      }),
      event(shop.account, '46', 'insert', 1700000001, {
        comment_type: 'reply',
        parent_comment_id: '45',
        status: 'PUBLIC',
      }),
    ]);
    const draft = {
      key: randomUUID(),
      postId: '123',
      targetId: '46',
      text: 'Reply',
    };
    expect((await publish(shop, draft)).status).toBe(400);
    root.status = 'FRIENDS_ONLY';
    child.video_id = '234';
    expect((await publish(shop, draft)).status).toBe(400);
    child.video_id = '123';
    expect(await (await publish(shop, draft)).json()).toEqual({
      status: 'confirmed',
      id: '47',
    });
    expect(writes).toEqual([
      {
        business_id: shop.account,
        video_id: '123',
        comment_id: '46',
        text: 'Reply',
      },
    ]);
    expect(await load()).toMatchObject([
      {
        id: '45',
        root: { visibility: 'friends_only' },
        handling: { handled: false, lastSeenVisitorCommentId: '46' },
        replies: expect.arrayContaining([
          expect.objectContaining({
            id: '47',
            rootId: '45',
            parentId: '46',
            visibility: 'friends_only',
            text: 'Reply',
          }),
        ]),
      },
    ]);
  });

  async function picture(width = 360, height = 360) {
    return sharp({ create: { width, height, channels: 3, background: 'blue' } })
      .png()
      .toBuffer();
  }

  function photoDraft(
    shop: Awaited<ReturnType<typeof channel>>,
    targetId?: string,
    text = ''
  ) {
    const key = randomUUID();
    return (image: Buffer) => {
      const body = new FormData();
      body.set('key', key);
      body.set('postId', '123');
      if (targetId) body.set('targetId', targetId);
      body.set('text', text);
      body.set(
        'image',
        new Blob([new Uint8Array(image)], { type: 'image/png' }),
        'draft.png'
      );
      return shop.http(shop.path + 'send', { method: 'POST', body });
    };
  }

  it('sends only eligible images, retries definite failures and keeps one confirmed image-only reply on replay', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    const image = await picture();
    const url = 'https://cdn.test/blue.png';
    const uploads: unknown[] = [];
    const writes: unknown[] = [];
    platform(shop.account, [read, manage], async ({ pathname }, body) => {
      if (pathname.endsWith('/webhook/list/')) return configuration;
      if (pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (pathname.endsWith('/comment/list/'))
        return { comments: [{ comment_id: '45', status: 'PUBLIC' }] };
      if (pathname.endsWith('/comment/image/upload/')) {
        uploads.push({
          business: body.get('business_id'),
          file: Buffer.from(await body.get('image_file').arrayBuffer()),
        });
        if (uploads.length === 1) throw Error('Lost upload response');
        return { image_uri: 'upload', width: 360, height: 360 };
      }
      if (
        pathname.endsWith('/reply/create/') ||
        pathname.endsWith('/comment/create/')
      ) {
        writes.push(body);
        if (writes.length === 1) return Response.json({ code: 40002 });
        return { comment_id: body.comment_id ? '49' : '50', image_url: url };
      }
    });
    const load = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    await load();
    await deliver(event(shop.account, '45', 'insert', 1700000000));
    const reply = photoDraft(shop, '45');
    for (const invalid of [
      await picture(359),
      await picture(1100, 1100),
      Buffer.alloc(5 * 1024 * 1024 + 1),
    ]) {
      expect((await reply(invalid)).status).toBe(400);
    }
    expect(uploads).toEqual([]);
    expect((await reply(image)).status).toBe(400);
    expect(uploads).toEqual([{ business: shop.account, file: image }]);
    expect(writes).toEqual([]);
    expect((await reply(image)).status).toBe(400);
    expect((await load())[0].replies).toEqual([]);
    expect(await (await reply(image)).json()).toEqual({
      status: 'confirmed',
      id: '49',
    });
    expect(await (await reply(image)).json()).toMatchObject({
      status: 'confirmed',
    });
    expect((await reply(await picture(361))).status).toBe(400);
    expect(uploads).toHaveLength(3);
    const payload = {
      business_id: shop.account,
      video_id: '123',
      image_uri: 'upload',
      image_width: 360,
      image_height: 360,
    };
    expect(writes).toEqual([
      { ...payload, comment_id: '45' },
      { ...payload, comment_id: '45' },
    ]);
    expect(await load()).toMatchObject([
      {
        id: '45',
        handling: { handled: false },
        replies: [{ id: '49', attachments: [{ type: 'image', url }] }],
      },
    ]);
    expect(await (await photoDraft(shop)(image)).json()).toEqual({
      status: 'confirmed',
      id: '50',
    });
    expect(writes[2]).toEqual(payload);
  });

  it('reads back a confirmed image with a missing URL and rejects mismatched reply receipts', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    const asset = 'https://cdn.test/sent.webp';
    let replies = 0;
    platform(shop.account, [read, manage], ({ pathname, searchParams }) => {
      if (pathname.endsWith('/webhook/list/')) return configuration;
      if (pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (pathname.endsWith('/comment/list/'))
        return {
          comments:
            searchParams.get('comment_ids') === '["47"]'
              ? [
                  {
                    comment_id: '47',
                    parent_comment_id: '45',
                    image_url: asset,
                    status: 'PUBLIC',
                    unique_identifier: shop.account,
                  },
                ]
              : [{ comment_id: '45', status: 'PUBLIC' }],
        };
      if (pathname.endsWith('/image/upload/'))
        return { image_uri: 'sent', width: 360, height: 360 };
      if (pathname.endsWith('/reply/create/'))
        return ++replies === 1
          ? { comment_id: '46', parent_comment_id: '99', image_url: asset }
          : { comment_id: '47', parent_comment_id: '45' };
    });
    const load = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    await load();
    await deliver(event(shop.account, '45', 'insert', 1700000000));
    const file = await picture();
    expect(await (await photoDraft(shop, '45')(file)).json()).toEqual({
      status: 'uncertain',
    });
    expect((await load())[0].replies).toEqual([]);
    expect(
      await (await photoDraft(shop, '45', 'With caption')(file)).json()
    ).toEqual({ status: 'confirmed', id: '47' });
    expect((await load())[0].replies).toMatchObject([
      { id: '47', attachments: [{ url: asset }] },
    ]);
  });

  it('verifies an ambiguous image reply against unique recent channel evidence on its exact target, without publishing again', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    const image = await picture();
    const text = 'See dimensions';
    const url = 'https://cdn.test/sent.png';
    const reply = photoDraft(shop, '45', text);
    const evidence: object[] = [];
    const calls = platform(shop.account, [read, manage], ({ pathname }) => {
      if (pathname.endsWith('/webhook/list/')) return configuration;
      if (pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (pathname.endsWith('/comment/list/'))
        return { comments: [{ comment_id: '45', status: 'PUBLIC' }] };
      if (pathname.endsWith('/reply/list/')) return { comments: evidence };
      if (pathname.endsWith('/comment/image/upload/'))
        return { image_uri: 'sent', width: 360, height: 360 };
      if (pathname.endsWith('/reply/create/'))
        throw Error('Lost after dispatch');
    });
    const load = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    await load();
    await deliver(event(shop.account, '45', 'insert', 1700000000));
    expect(await (await reply(image)).json()).toEqual({ status: 'uncertain' });
    const sent = {
      comment_id: '80',
      parent_comment_id: '45',
      video_id: '123',
      status: 'PUBLIC',
      unique_identifier: shop.account,
      text,
      create_time: Math.floor(Date.now() / 1000),
      image_url: url,
    };
    evidence.push(
      { ...sent, parent_comment_id: '44' },
      { ...sent, unique_identifier: 'visitor' },
      { ...sent, create_time: 1700000000 },
      { ...sent, image_url: undefined },
      { ...sent, comment_id: '79', image_url: 'https://cdn.test/different.png' }
    );
    expect(await (await reply(image)).json()).toEqual({ status: 'uncertain' });
    expect((await load())[0].replies).toEqual([]);
    evidence.push(sent);
    expect(await (await reply(image)).json()).toEqual({
      status: 'confirmed',
      id: '80',
    });
    expect(await (await reply(image)).json()).toEqual({ status: 'confirmed' });
    expect(
      calls.filter((url) => url.pathname.endsWith('/reply/create/'))
    ).toHaveLength(1);
    expect(
      calls.filter((url) => url.pathname.endsWith('/image/upload/'))
    ).toHaveLength(1);
    expect((await load())[0].replies).toMatchObject([
      { id: '80', text, attachments: [{ url }] },
    ]);
  });

  it.runIf(!!process.env.CHROME_PATH)(
    'offers same-channel reauthorization in both the banner and By post action area with read access alone',
    async () => {
      const shop = await channel([read]);
      platform(shop.account, [read], ({ pathname }) => {
        if (pathname.endsWith('/video/list/'))
          return { videos: [{ item_id: '123', caption: 'Studio' }] };
        if (pathname.endsWith('/comment/list/')) return { comments: [] };
      });
      const { browser, page } = await openComments(inbox, shop);
      try {
        const reauthorize = page.getByRole('button', {
          name: 'Reauthorize Shop',
        });
        await reauthorize.waitFor();
        await page.getByText('By post', { exact: true }).click();
        await page
          .getByRole('button', { name: 'View comments on this post' })
          .click();
        await page.getByText('No comments yet.').waitFor();
        expect(await reauthorize.count()).toBe(2);
        expect(await page.getByRole('textbox').count()).toBe(0);
        expect(await page.getByRole('switch').count()).toBe(0);
      } finally {
        await browser.close();
      }
    },
    30000
  );

  it.runIf(!!process.env.CHROME_PATH)(
    'recovers the original image reply in the browser through a 40001, cancellation, reauthorization and uncertain delivery',
    async () => {
      vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
      const shop = await channel([read, manage]);
      const writes: unknown[] = [];
      const evidence: object[] = [];
      const root = { comment_id: '45', status: 'FRIENDS_ONLY' };
      const child = {
        comment_id: '46',
        parent_comment_id: '45',
        status: 'PUBLIC',
      };
      const asset = 'https://cdn.test/answer.png';
      const text = 'Here it is';
      platform(
        shop.account,
        [read, manage],
        ({ pathname, searchParams }, body) => {
          if (pathname.endsWith('/webhook/list/')) return configuration;
          if (pathname.endsWith('/video/list/'))
            return { videos: [{ item_id: '123', caption: 'Our video' }] };
          if (pathname.endsWith('/comment/list/')) {
            const ids = JSON.parse(searchParams.get('comment_ids')!);
            return {
              comments: [root, child].filter((row) =>
                ids.includes(row.comment_id)
              ),
            };
          }
          if (pathname.endsWith('/reply/list/')) return { comments: evidence };
          if (pathname.endsWith('/image/upload/'))
            return { image_uri: 'answer', width: 360, height: 360 };
          if (pathname.endsWith('/reply/create/')) {
            writes.push(body);
            if (writes.length === 1) return Response.json({ code: 40002 });
            if (writes.length === 2) return Response.json({ code: 40001 });
            evidence.push({
              comment_id: '48',
              parent_comment_id: '46',
              video_id: '123',
              text,
              image_url: asset,
              unique_identifier: shop.account,
              status: 'FRIENDS_ONLY',
              create_time: Math.floor(Date.now() / 1000),
            });
            throw Error('Response lost');
          }
          if (pathname.endsWith('/oauth2/token/'))
            return {
              open_id: shop.account,
              scope: [...base, read, manage].join(','),
              access_token: 'synthetic-token',
              refresh_token: 'synthetic-refresh',
            };
          if (pathname.endsWith('/business/get/'))
            return { username: 'shop', display_name: 'Shop' };
        }
      );
      const load = async () =>
        (await (await shop.http(shop.path + 'discussions')).json()).rows;
      await load();
      await deliver([
        event(shop.account, '45', 'insert', 1700000000, {
          status: 'FRIENDS_ONLY',
        }),
        event(shop.account, '46', 'insert', 1700000001, {
          comment_type: 'reply',
          parent_comment_id: '45',
          status: 'PUBLIC',
        }),
      ]);
      expect((await load())[0].post.access).toBe('owner');
      const { page, browser } = await openComments(inbox, shop);
      try {
        const file = {
          name: 'example.png',
          mimeType: 'image/png',
          buffer: await picture(),
        };
        await page.route('https://cdn.test/**', (route) =>
          route.fulfill({ body: file.buffer, contentType: file.mimeType })
        );
        await page
          .context()
          .route('https://www.tiktok.com/**', (route) =>
            route.fulfill({ contentType: 'text/html', body: 'Consent' })
          );
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const composer = page.getByRole('textbox', {
          name: 'Reply to friends only',
        });
        const reauthorize = button('Reauthorize Shop');
        const preview = button('View image');
        const input = page.locator('input[type=file]');
        await page.getByRole('button', { name: /Question 45/ }).click();
        await composer.fill('Original draft');
        await button('Reply').nth(1).click();
        expect(await composer.inputValue()).toBe('');
        expect(await button('Send').isDisabled()).toBe(true);
        await input.setInputFiles(file);
        await preview.click();
        await page.getByRole('dialog').waitFor();
        await button('Close').click();
        await button('Remove').click();
        expect(await button('Send').isDisabled()).toBe(true);
        await composer.fill(text);
        await input.setInputFiles(file);
        await button('Send').click();
        await page.getByRole('alert').waitFor();
        expect(await composer.inputValue()).toBe(text);
        await preview.waitFor();
        await button('Send').click();
        await reauthorize.nth(1).waitFor();
        expect(await reauthorize.count()).toBe(2);
        expect(await button('Send').count()).toBe(0);
        const consent = async (index: number) => {
          const next = page.waitForEvent('popup');
          await reauthorize.nth(index).click();
          const popup = await next;
          await popup.waitForURL('https://www.tiktok.com/**');
          return popup;
        };
        await (await consent(0)).close();
        await deliver(event(shop.account, '49', 'insert', 1700000002));
        await page.getByRole('button', { name: /Question 49/ }).waitFor();
        expect(await reauthorize.count()).toBe(2);
        const popup = await consent(1);
        const state = new URL(popup.url()).searchParams.get('state');
        const connected = await shop.http(
          '/integrations/social-connect/tiktok-business',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              state,
              code: 'synthetic',
              refresh: shop.account,
              timezone: '0',
              confirmed: true,
            }),
          }
        );
        expect(await connected.json()).toMatchObject({ id: shop.id });
        await popup.evaluate(() =>
          window.opener.postMessage(
            { type: 'CHANNEL_UPDATED', provider: 'tiktok-business' },
            '*'
          )
        );
        await popup.close();
        await composer.waitFor();
        expect(await reauthorize.count()).toBe(0);
        expect(await composer.inputValue()).toBe(text);
        await preview.waitFor();
        expect(writes).toHaveLength(2);
        root.status = 'HIDDEN';
        await button('Send').click();
        await page
          .getByText('Restore the hidden comment before replying.')
          .waitFor();
        expect(await reauthorize.count()).toBe(0);
        expect(writes).toHaveLength(2);
        root.status = 'PUBLIC';
        await button('Send').click();
        await page
          .getByText(
            'This reply would be public. Review the audience before sending.'
          )
          .waitFor();
        expect(writes).toHaveLength(2);
        expect(await composer.inputValue()).toBe(text);
        root.status = 'FRIENDS_ONLY';
        await button('Send').click();
        await button('Check delivery').waitFor();
        await preview.waitFor();
        expect(await composer.inputValue()).toBe(text);
        await button('Check delivery').click();
        await page.locator('img[src="https://cdn.test/answer.png"]').waitFor();
        expect(await button('Remove').count()).toBe(0);
        expect(await composer.inputValue()).toBe('');
        await button('Reply').first().click();
        expect(await composer.inputValue()).toBe('Original draft');
        expect(writes).toHaveLength(3);
        expect(writes[2]).toMatchObject({
          business_id: shop.account,
          video_id: '123',
          comment_id: '46',
          image_uri: 'answer',
          text,
        });
        expect(
          (await load()).find((row: { id: string }) => row.id === '45').handling
            .handled
        ).toBe(false);
      } finally {
        await browser.close();
      }
    },
    40000
  );

  it('rejects an on-demand mute reference locally after TikTok denies management', async () => {
    const shop = await channel([read, manage]);
    const calls = platform(shop.account, [read, manage], (url) => {
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (url.pathname.endsWith('/comment/list/'))
        return { comments: [{ comment_id: '45', status: 'PUBLIC' }] };
      if (url.pathname.endsWith('/reply/create/'))
        return Response.json({ code: 40001 });
    });
    const { rows } = await (await shop.http(shop.path + 'posts')).json();
    const reference = rows[0].muteReference;
    const mute = (muted: boolean) =>
      shop.http(shop.path + 'mute', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reference, postId: '123', muted }),
      });
    expect((await mute(true)).status).toBe(201);
    const result = await publish(shop, {
      key: randomUUID(),
      postId: '123',
      targetId: '45',
      text: 'Sample',
    });
    expect(result.status).toBe(422);
    const before = calls.length;
    expect((await mute(false)).status).toBe(403);
    expect(calls).toHaveLength(before);
  });

  it('retains reading and delivery after a 200 write denial until the same account completes management reauthorization', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    let denied = true;
    const writes: unknown[] = [];
    platform(shop.account, [read, manage], (url, body) => {
      if (url.pathname.endsWith('/webhook/list/')) return configuration;
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123', caption: 'Old video' }] };
      if (url.pathname.endsWith('/comment/list/'))
        return { comments: [{ comment_id: '45', status: 'PUBLIC' }] };
      if (url.pathname.endsWith('/reply/create/')) {
        writes.push(body);
        return denied ? Response.json({ code: 40001 }) : { comment_id: '67' };
      }
      if (url.pathname.endsWith('/oauth2/token/'))
        return {
          open_id: shop.account,
          scope: [...base, read, manage].join(','),
          access_token: 'synthetic-token',
          refresh_token: 'synthetic-refresh',
        };
      if (url.pathname.endsWith('/business/get/'))
        return { username: 'shop', display_name: 'Shop' };
    });
    const access = async () =>
      (await shop.http(shop.path + 'capabilities')).json();
    const draft = {
      key: randomUUID(),
      postId: '123',
      targetId: '45',
      text: 'Sample',
    };
    const reply = () => publish(shop, draft);
    expect(await access()).toMatchObject({ manage: true, mode: 'archive' });
    expect((await reply()).status).toBe(422);
    denied = false;
    await shop.http(shop.consent); // canceled, no callback
    expect(await access()).toMatchObject({
      read: true,
      manage: false,
      mode: 'archive',
      reason: 'missing_consent',
    });
    expect((await reply()).status).toBe(422);
    expect(writes).toHaveLength(1);
    await deliver(event(shop.account, '46', 'insert', 1700000000));
    expect(
      (await (await shop.http(shop.path + 'discussions')).json()).rows
    ).toMatchObject([{ id: '46' }]);
    const start = await shop.http(shop.consent);
    const browserToken = start.headers.get('connect-browser-token') || '';
    const { url } = await start.json();
    const state = new URL(url).searchParams.get('state');
    const completed = await shop.http(
      '/integrations/social-connect/tiktok-business',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(browserToken ? { 'connect-browser-token': browserToken } : {}),
        },
        body: JSON.stringify({
          state,
          code: 'synthetic',
          refresh: shop.account,
          timezone: '0',
        }),
      }
    );
    expect(await completed.json()).toMatchObject({ id: shop.id });
    expect(await access()).toMatchObject({
      read: true,
      manage: true,
      mode: 'archive',
    });
    expect(await (await reply()).json()).toEqual({
      status: 'confirmed',
      id: '67',
    });
    expect(await (await reply()).json()).toMatchObject({ status: 'confirmed' });
    expect(writes[1]).toEqual({
      business_id: shop.account,
      video_id: '123',
      comment_id: '45',
      text: 'Sample',
    });
    expect(writes).toHaveLength(2);
  });

  it('keeps current messaging and publishing access through declined management and routes all three event types separately', async () => {
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const scopes = [
      ...base,
      read,
      'message.list.read',
      'message.list.send',
      'message.list.manage',
      'user.account.type',
      brand,
    ];
    const shop = await channel(scopes);
    const updates: any[] = [];
    const calls = platform(shop.account, scopes, (url, body) => {
      if (url.pathname.endsWith('/webhook/list/'))
        return {
          ...configuration,
          event_type: url.searchParams.get('event_type'),
        };
      if (url.pathname.endsWith('/webhook/update/')) {
        updates.push(body);
        return {};
      }
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123', caption: 'Old video' }] };
      if (url.pathname.endsWith('/oauth2/token/'))
        return {
          open_id: shop.account,
          scope: scopes.join(','),
          access_token: 'synthetic-token',
          refresh_token: 'synthetic-refresh',
        };
      if (url.pathname.endsWith('/business/get/'))
        return {
          username: 'shop',
          display_name: 'Shop',
          has_advanced_access: true,
        };
    });
    const start = await shop.http(shop.consent);
    const browserToken = start.headers.get('connect-browser-token') || '';
    const { url } = await start.json();
    const auth = new URL(url);
    expect(auth.searchParams.get('scope')?.split(',').sort()).toEqual(
      [...scopes, manage].sort()
    );
    const state = auth.searchParams.get('state');
    const completed = await shop.http(
      '/integrations/social-connect/tiktok-business',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(browserToken ? { 'connect-browser-token': browserToken } : {}),
        },
        body: JSON.stringify({
          state,
          code: 'synthetic',
          refresh: shop.account,
          timezone: '0',
        }),
      }
    );
    expect(completed.status).toBe(201);
    expect(updates).toEqual([]);
    expect(
      calls
        .filter((url) => url.pathname.endsWith('/webhook/list/'))
        .map((url) => url.searchParams.get('event_type'))
    ).toEqual(
      expect.arrayContaining(['COMMENT', 'DIRECT_MESSAGE', 'BRAND_MENTION'])
    );
    expect(
      (await (await shop.http('/integrations/list')).json()).integrations
    ).toMatchObject([
      {
        id: shop.id,
        refreshNeeded: false,
        directMessages: { status: 'ready', send: true },
        socialComments: true,
      },
    ]);
    const message = (id: string, text: string) => ({
      client_key: 'test-app',
      user_openid: shop.account,
      event: 'im_receive_msg',
      content: JSON.stringify({
        from_user: { id: 'buyer', role: 'personal_account' },
        to_user: { id: shop.account, role: 'business_account' },
        unique_identifier: 'buyer',
        message_id: id,
        conversation_id: 'thread',
        timestamp: Date.now(),
        type: 'text',
        text: { body: text },
      }),
    });
    expect(
      (
        await deliver([
          event(shop.account, '40', 'insert', 1700000000),
          brandEvent(shop.account, Math.floor(Date.now() / 1000) - 7200),
          message('private-1', 'Private question'),
        ])
      ).ok
    ).toBe(true);
    const discussions = await (
      await shop.http(shop.path + 'discussions')
    ).json();
    expect(discussions).toMatchObject({
      access: { read: true, manage: false, reason: 'missing_consent' },
      rows: [{ id: '40' }],
    });
    const mentions = await (await shop.http(shop.path + 'mentions')).json();
    expect(mentions).toMatchObject({
      generation: expect.any(String),
      rows: [{ text: 'Visit @shop', type: 'caption', canReply: false }],
    });
    expect(mentions.rows[0].reference).not.toContain(mentionVideo.item_id);
    expect(calls.some((u) => u.pathname.includes('/mention/'))).toBe(false);
    expect(
      (await shop.get('conversations?integrationId=' + shop.id)).conversations
    ).toHaveLength(1);

    const worker = inbox.app.get(SocialCommentImportActivity);
    const queued = (await commentJobs(worker, [business])).find(
      (job) => !job.mentionImport && job.integrationId === shop.id
    );
    expect(queued).toBeDefined();
    const before = calls.length;
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '0');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '0');
    await worker.importSocialComments(queued!);
    const saved =
      shop.path + 'discussions?generation=' + discussions.generation;
    expect((await shop.http(saved)).status).toBe(403);
    expect((await shop.http(shop.path + 'mentions')).status).toBe(412);
    expect(
      (
        await deliver([
          message('private-2', 'After rollback'),
          event(shop.account, '41', 'insert', 1700000010),
          brandEvent(shop.account, Math.floor(Date.now() / 1000) - 3600, {
            video_id: '911',
          }),
        ])
      ).ok
    ).toBe(true);
    expect(calls).toHaveLength(before);
    expect(
      (await shop.get('conversations?integrationId=' + shop.id)).conversations
    ).toMatchObject([{ unreadCount: 2, preview: 'After rollback' }]);
    vi.stubEnv('TIKTOK_COMMENTS_ENABLED', '1');
    vi.stubEnv('TIKTOK_MENTIONS_ENABLED', '1');
    expect(await (await shop.http(saved)).json()).toMatchObject({
      access: { read: true, manage: false, reason: 'missing_consent' },
      rows: [{ id: '40' }],
    });
    const restored = await shop.http(
      shop.path + 'mentions?generation=' + mentions.generation
    );
    expect((await restored.json()).rows).toEqual(mentions.rows);
    expect(updates).toEqual([]);
  });

  it('follows native order through the first 500 results and discards repeated IDs on later pages without stopping early', async () => {
    const shop = await channel([read]);
    const calls = platform(shop.account, [read], (url) => {
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '11' }] };
      if (!url.pathname.endsWith('/comment/list/')) return;
      const page = Number(url.searchParams.get('cursor') || 0);
      const ids =
        page < 25
          ? Array.from({ length: 20 }, (_, i) => page * 20 + i + 1)
          : page === 25
          ? [1, 22, 450, 501]
          : [502];
      return {
        comments: ids.map((id) => ({
          comment_id: String(7000000000000000000n + BigInt(id)),
          text: String(id),
        })),
        has_more: page < 26,
        cursor: page + 1,
      };
    });
    const access = await (await shop.http(shop.path + 'capabilities')).json();
    expect(access.orders).toEqual([
      'smart',
      'newest',
      'oldest',
      'likes',
      'replies',
    ]);
    const texts: string[] = [];
    let cursor;
    do {
      const result = await shop.http(
        shop.path +
          'discussions' +
          (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
      );
      expect(result.status).toBe(200);
      const page = await result.json();
      texts.push(...page.rows.map((r: any) => r.root.text));
      cursor = page.cursor;
      if (texts.length > 510) throw Error('Repeated page');
    } while (cursor);
    expect(texts.slice(498)).toEqual(['499', '500', '501', '502']);
    expect(
      calls
        .find((url) => url.pathname.endsWith('/comment/list/'))
        ?.searchParams.get('sort_order')
    ).toBe('smart');
  }, 20000);

  it('honors changed app-wide video coverage across workspaces without losing previously authorized reads during an outage', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const first = await channel([read]);
    const second = await channel([read]);
    let coverage: string[] = [];
    let outage = false;
    async function open(shop: typeof first, verify = false) {
      platform(shop.account, [read], (url) => {
        if (url.pathname.endsWith('/webhook/list/')) {
          if (outage) throw Error('Transient outage');
          return { ...configuration, item_list: coverage };
        }
        if (url.pathname.endsWith('/video/list/'))
          return {
            videos: [
              { item_id: '123', caption: 'Day' },
              { item_id: '124', caption: 'Night' },
            ],
          };
      });
      if (verify) await shop.http(shop.path + 'capabilities');
      return shop
        .http(shop.path + 'discussions')
        .then((result) => result.json());
    }
    expect((await open(second)).rows).toEqual([]);
    await deliver(event(second.account, '50', 'insert', 1700000000));
    await deliver(
      event(second.account, '51', 'insert', 1700000001, { video_id: '124' })
    );
    expect((await open(second)).rows).toHaveLength(2);
    coverage = ['123'];
    await open(first);
    await deliver(
      event(second.account, '52', 'insert', 1700000002, { video_id: '124' })
    );
    expect((await open(second)).rows).toMatchObject([{ id: '50' }]);
    outage = true;
    expect((await open(second, true)).rows).toMatchObject([{ id: '50' }]);
    outage = false;
    coverage = [];
    expect((await open(second, true)).rows).toMatchObject([
      { id: '51' },
      { id: '50' },
    ]);
  });

  it('refreshes edited text from reads and passes through eligible images, counts and scoped author data', async () => {
    const shop = await channel([read]);
    let text = 'Initial';
    platform(shop.account, [read], (url) => {
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '11' }] };
      if (url.pathname.endsWith('/comment/list/'))
        return {
          comments: [
            {
              comment_id: '20',
              text,
              unique_identifier: 'guest',
              display_name: 'Jo',
              likes: 5,
              replies: 1,
              reply_list: [
                {
                  comment_id: '21',
                  image_url: 'https://images.test/reply.jpg',
                },
              ],
            },
            {
              comment_id: '22',
              status: 'HIDDEN',
              reply_count: 1,
              replies: [{ comment_id: '23', text: 'restricted' }],
            },
          ],
        };
    });
    const rows = async () =>
      (await (await shop.http(shop.path + 'discussions')).json()).rows;
    expect(await rows()).toMatchObject([
      {
        root: {
          text: 'Initial',
          likeCount: 5,
          replyCount: 1,
          author: { name: 'Jo' },
        },
        replies: [
          {
            attachments: [
              { type: 'image', url: 'https://images.test/reply.jpg' },
            ],
          },
        ],
        replyCursor: null,
      },
    ]);
    expect(
      (
        await (
          await shop.http(shop.path + 'discussions?visibility=hidden')
        ).json()
      ).rows
    ).toMatchObject([
      { id: '22', root: { hidden: true }, replies: [], replyCursor: null },
    ]);
    text = 'Changed by author';
    expect((await rows())[0].root.text).toBe('Changed by author');
  });

  it('rechecks archive handling against live management consent and restricted videos without turning denial into read loss', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    let coverage: string[] = [];
    const live = [read, manage];
    platform(shop.account, live, (url) => {
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, item_list: coverage };
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123', caption: 'Sample' }] };
    });
    const load = async (suffix = '') =>
      (await shop.http(shop.path + 'discussions' + suffix)).json();
    const { generation } = await load();
    await deliver(event(shop.account, '19', 'insert', 1700000000));
    const change = () =>
      shop.http(shop.path + 'handling', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          generation,
          discussionId: '19',
          handled: true,
          lastSeenVisitorCommentId: '19',
        }),
      });
    live.pop();
    await shop.http(shop.path + 'capabilities');
    expect(await load()).toMatchObject({ access: { manage: false } });
    const page = await load('?generation=' + generation);
    expect(page.rows[0].handling.canManage).toBe(false);
    expect(page.access.manage).toBe(false);
    expect(page.access.reason).toBe('missing_consent');
    expect((await change()).status).toBe(403);
    live.push(manage);
    coverage = ['124'];
    await shop.http(shop.path + 'capabilities');
    expect((await load()).rows).toEqual([]);
    expect((await change()).status).toBe(403);
  });

  it('imports only covered videos, including their embedded replies, for a read-only channel', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    await inbox.db.post.create({
      data: {
        organizationId: shop.organization.id,
        integrationId: shop.id,
        group: '126',
        content: 'Private',
        state: 'PUBLISHED',
        releaseId: '126',
        publishDate: new Date(),
      },
    });
    const calls = platform(shop.account, [read], (url) => {
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, item_list: ['123'] };
      if (url.pathname.endsWith('/video/list/'))
        return {
          videos: [
            { item_id: '123', caption: 'Day' },
            { item_id: '124', caption: 'Night' },
          ],
        };
      if (url.pathname.endsWith('/comment/list/'))
        return {
          comments: [
            {
              comment_id: '540',
              text: 'Seen',
              reply_count: 1,
              replies: [
                {
                  comment_id: '541',
                  text: 'Reply',
                  display_name: 'Mia',
                  profile_image: 'https://images.test/mia.jpg',
                },
              ],
            },
          ],
        };
    });
    const worker = inbox.app.get(SocialCommentImportActivity);
    await shop.http(shop.path + 'capabilities');
    const pending = async () =>
      (await commentJobs(worker)).find((job) => job.integrationId === shop.id);
    const job = await pending();
    expect(job).toBeDefined();
    for (let page = 0; page < 10; page++)
      if (!(await worker.importSocialComments(job!))) break;
    const saved = await (await shop.http(shop.path + 'discussions')).json();
    expect(saved.rows).toMatchObject([
      {
        id: '540',
        post: { id: '123' },
        replies: [
          { id: '541', author: { avatar: 'https://images.test/mia.jpg' } },
        ],
      },
    ]);
    expect(
      calls
        .filter((url) => url.pathname.endsWith('/comment/list/'))
        .map((url) => url.searchParams.get('video_id'))
    ).toEqual(['123']);
    expect(
      calls.some(
        (url) =>
          url.pathname.endsWith('/reply/list/') ||
          url.searchParams.has('filters')
      )
    ).toBe(false);
    expect(await pending()).toBeUndefined();
  });

  it('offers native reads for uncovered videos without extending saved coverage', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    let coverage = ['123'];
    const calls = platform(shop.account, [read], (url) => {
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, item_list: coverage };
      if (url.pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }, { item_id: '124' }] };
      if (url.pathname.endsWith('/comment/list/'))
        return {
          comments: [
            {
              comment_id: '88',
              status: 'PUBLIC',
              reply_count: 1,
              text: 'Live',
            },
          ],
        };
      if (url.pathname.endsWith('/reply/list/'))
        return { replies: [{ comment_id: '89', text: 'Live reply' }] };
    });
    const get = async (path: string) =>
      (await shop.http(shop.path + path)).json();
    const directory = await get('posts');
    expect(directory.rows).toMatchObject([
      { id: '123' },
      { id: '124', nativeOrder: expect.any(String) },
    ]);
    expect(directory.rows[0].nativeOrder).toBeUndefined();
    const path = 'native-post/' + directory.rows[1].nativeOrder + '/oldest';
    const { rows } = await get(path);
    expect(rows).toMatchObject([{ id: '88', replyCursor: expect.any(String) }]);
    const params = calls.find((url) =>
      url.pathname.endsWith('/comment/list/')
    )!.searchParams;
    expect(params.get('video_id')).toBe('124');
    expect(params.get('sort_order')).toBe('asc');
    const replies = 'replies?cursor=' + encodeURIComponent(rows[0].replyCursor);
    expect((await get(replies)).rows).toMatchObject([{ id: '89' }]);
    expect((await get('discussions')).rows).toEqual([]);
    coverage = ['123', '124'];
    await shop.http(shop.path + 'capabilities');
    expect((await shop.http(shop.path + path)).status).toBe(400);
    expect((await shop.http(shop.path + replies)).status).toBe(400);
    expect((await get('discussions')).rows).toEqual([]);
  });

  it('does not present a temporary token probe failure as missing management consent on stored reads', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    const open = async (suffix = '') =>
      (await shop.http(shop.path + 'discussions' + suffix)).json();
    const current = [read, manage];
    const configure = () =>
      platform(shop.account, current, (url) => {
        if (url.pathname.endsWith('/webhook/list/')) return configuration;
      });
    configure();
    const { generation, access } = await open();
    expect(access.manage).toBe(true);
    vi.stubGlobal('fetch', async () => {
      throw Error('Temporarily unavailable');
    });
    const local = () => open('?generation=' + generation);
    await shop.http(shop.path + 'capabilities');
    const unavailable = await open();
    expect(unavailable.access.manage).toBe(false);
    expect(unavailable.access.reason).toBeUndefined();
    expect((await local()).access.reason).toBeUndefined();
    current.pop();
    configure();
    await shop.http(shop.path + 'capabilities');
    expect((await open()).access.reason).toBe('missing_consent');
    expect((await local()).access.reason).toBe('missing_consent');
  });

  it('offers the available TikTok cover and keeps unverified links and guessed video streams out of the inbox', async () => {
    const shop = await channel([read]);
    const requests = platform(shop.account, [read], (url) => {
      if (url.pathname.endsWith('/video/list/'))
        return {
          videos: [
            {
              item_id: '124',
              caption: 'Ice',
              thumbnail_url: 'https://cdn.example/tiktok.jpg',
              share_url: 'https://www.tiktok.com/@shop/video/124?utm=private',
            },
            {
              item_id: '125',
              thumbnail_url:
                'https://cdn.example/post.jpg?access_token=private',
              share_url: 'https://www.tiktok.com/@shop/video/124',
            },
          ],
        };
    });
    const directory = await (await shop.http(shop.path + 'posts')).json();
    expect(directory.rows[0]).toMatchObject({
      caption: 'Ice',
      permalink: 'https://www.tiktok.com/@shop/video/124',
      media: [{ type: 'video', thumbnail: 'https://cdn.example/tiktok.jpg' }],
    });
    expect(directory.rows[0].media[0]).not.toHaveProperty('url');
    expect(directory.rows[1]).not.toHaveProperty('permalink');
    expect(JSON.stringify(directory.rows)).not.toContain('private');
    expect(
      requests
        .find((url) => url.pathname.endsWith('/video/list/'))
        ?.searchParams.get('fields')
    ).toContain('thumbnail_url');
  });

  it('waits for TikTok 40100 daily reset across accounts, including during foreground reads', async () => {
    const app_id = randomUUID();
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', app_id);
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    const other = await channel([read]);
    vi.useFakeTimers({ toFake: ['Date'] });
    const midnight = Date.UTC(2026, 11, 23);
    vi.setSystemTime(midnight - 3600000);
    const worker = inbox.app.get(SocialCommentImportActivity);
    const calls = platform(shop.account, [read], ({ pathname }) => {
      if (pathname.endsWith('/webhook/list/'))
        return { ...configuration, app_id };
      if (pathname.endsWith('/video/list/'))
        return Date.now() < midnight
          ? Response.json(
              { code: 40100, message: 'QPD limit reached' },
              { headers: { 'Retry-After': '30' } }
            )
          : { videos: [] };
    });
    await shop.http(shop.path + 'capabilities');
    const job = (await commentJobs(worker, [business])).find(
      (job) => job.integrationId === shop.id
    )!;
    await worker.importSocialComments(job);
    const before = calls.length;
    vi.setSystemTime(midnight - 1);
    await worker.importSocialComments(job);
    await other.http(other.path + 'capabilities');
    expect(calls).toHaveLength(before);
    vi.setSystemTime(midnight);
    await worker.importSocialComments(job);
    expect(
      calls.filter((url) => url.pathname.endsWith('/video/list/'))
    ).toHaveLength(2);
  });

  it('holds the 41st call for one account and endpoint over a rolling minute without charging a retry', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const worker = inbox.app.get(SocialCommentImportActivity);
    const pages: string[] = [];
    const calls = platform(
      shop.account,
      [read],
      ({ pathname, searchParams }) => {
        if (pathname.endsWith('/webhook/list/')) return configuration;
        if (pathname.endsWith('/video/list/'))
          return {
            videos: [{ item_id: '123', create_time: Math.floor(start / 1000) }],
          };
        if (pathname.endsWith('/comment/list/')) {
          pages.push(searchParams.get('cursor') ?? 'first');
          return { comments: [], has_more: true, cursor: String(pages.length) };
        }
      }
    );
    await shop.http(shop.path + 'capabilities');
    const job = (await commentJobs(worker, [business])).find(
      (job) => job.integrationId === shop.id
    )!;
    for (let i = 0; i < 45; i++) {
      await worker.importSocialComments(job);
    }
    expect(pages).toHaveLength(40);
    const before = calls.length;
    vi.setSystemTime(start + 59999);
    await worker.importSocialComments(job);
    await shop.http(shop.path + 'capabilities');
    expect(
      calls.slice(before).map((url) => url.pathname.split('/').at(-2))
    ).toEqual(['get', 'list']);
    vi.setSystemTime(start + 60000);
    await worker.importSocialComments(job);
    expect(pages).toHaveLength(41);
    expect(pages.at(-1)).toBe('40');
  });

  it('ignores the obsolete TikTok app quota across authorized accounts', async () => {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', randomUUID());
    vi.stubEnv('TIKTOK_COMMENTS_APP_QPM', '1');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (let i = 0; i < 2; i++) {
        const shop = await channel([read]);
        platform(shop.account, [read], ({ pathname }) => {
          if (pathname.endsWith('/video/list/'))
            return { videos: [{ item_id: '123' }] };
        });
        const posts = await shop.http(shop.path + 'posts');
        expect(await posts.json()).toMatchObject({ rows: [{ id: '123' }] });
      }
    } finally {
      vi.stubEnv('TIKTOK_COMMENTS_APP_QPM', undefined);
    }
  });

  it('shares an app-wide 429 across accounts until TikTok allows reads again', async () => {
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', randomUUID());
    const first = await channel([read]);
    const second = await channel([read]);
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const calls: string[] = [];
    async function posts(shop: typeof first) {
      platform(shop.account, [read], ({ pathname, searchParams }) => {
        if (!pathname.endsWith('/video/list/')) return;
        calls.push(searchParams.get('business_id')!);
        if (calls.length === 2)
          return Response.json(
            { code: 40100, message: 'Too many requests' },
            {
              status: 429,
              headers: { 'X-RateLimit-Scope': 'app', 'Retry-After': '75' },
            }
          );
        return { videos: [] };
      });
      return shop.http(shop.path + 'posts');
    }

    expect((await posts(first)).ok).toBe(true);
    expect((await posts(second)).ok).toBe(false);
    vi.setSystemTime(start + 74999);
    expect((await posts(first)).ok).toBe(false);
    expect(calls).toEqual([first.account, second.account]);
    vi.setSystemTime(start + 75000);
    expect((await posts(first)).ok).toBe(true);
    expect(calls).toEqual([first.account, second.account, first.account]);
  });

  it('coalesces TikTok 40100 event detail retries per covered video and waits out the QPM window', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const worker = inbox.app.get(SocialCommentImportActivity);
    const batches: string[][] = [];
    platform(shop.account, [read], ({ pathname, searchParams }) => {
      if (pathname.endsWith('/webhook/list/'))
        return { ...configuration, item_list: ['123'] };
      if (pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123', caption: 'Video' }] };
      if (pathname.endsWith('/comment/list/')) {
        const ids: string[] = JSON.parse(
          searchParams.get('comment_ids') ?? '[]'
        );
        if (!ids.length) return { comments: [] };
        batches.push(ids.sort());
        if (Date.now() < start + 300000)
          return Response.json({ code: 40100, message: 'QPM exceeded' });
        return {
          comments: ids.map((comment_id) => ({
            comment_id,
            text: 'Recovered',
          })),
        };
      }
    });
    await shop.http(shop.path + 'capabilities');
    const job = (await commentJobs(worker, [business])).find(
      (job) => job.integrationId === shop.id
    )!;
    for (let i = 0; i < 5; i++) await worker.importSocialComments(job);
    const events = ['11', '12', '13'].map((id, i) =>
      event(shop.account, id, 'insert', 1700000000 + i, { text: undefined })
    );
    await deliver(events);
    await deliver(events);
    vi.setSystemTime(start + 299999);
    await worker.importSocialComments(job);
    expect(batches).toEqual([['11', '12', '13']]);
    vi.setSystemTime(start + 300000);
    await worker.importSocialComments(job);
    expect(batches).toEqual([
      ['11', '12', '13'],
      ['11', '12', '13'],
    ]);
    expect(
      (await (await shop.http(shop.path + 'discussions')).json()).rows
    ).toMatchObject([
      { root: { text: 'Recovered' } },
      { root: { text: 'Recovered' } },
      { root: { text: 'Recovered' } },
    ]);
  });

  it('applies endpoint reset guidance to writes and never schedules an uncertain send as a read retry', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read, manage]);
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    let sends = 0;
    platform(shop.account, [read, manage], ({ pathname }) => {
      if (pathname.endsWith('/webhook/list/')) return configuration;
      if (pathname.endsWith('/video/list/'))
        return { videos: [{ item_id: '123' }] };
      if (pathname.endsWith('/comment/list/'))
        return { comments: [{ comment_id: '45', status: 'PUBLIC' }] };
      if (pathname.endsWith('/reply/create/')) {
        sends++;
        if (sends === 1)
          return Response.json(
            { code: 40100 },
            { headers: { 'Retry-After': '20', 'RateLimit-Reset': '90' } }
          );
        throw new Error('Connection lost after submit');
      }
    });
    const draft = {
      key: randomUUID(),
      postId: '123',
      targetId: '45',
      text: 'Sample',
    };
    const send = () => publish(shop, draft);
    expect((await send()).ok).toBe(false);
    vi.setSystemTime(start + 89999);
    expect((await send()).ok).toBe(false);
    expect(sends).toBe(1);
    vi.setSystemTime(start + 90000);
    expect(await (await send()).json()).toMatchObject({ status: 'uncertain' });
    expect(sends).toBe(2);
    vi.setSystemTime(start + 900000);
    const worker = inbox.app.get(SocialCommentImportActivity);
    const job = (await commentJobs(worker, [business])).find(
      (job) => job.integrationId === shop.id
    )!;
    for (let i = 0; i < 4; i++) await worker.importSocialComments(job);
    expect(sends).toBe(2);
  });

  it('keeps an invalid TikTok parameter out of the rate retry queue', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    const shop = await channel([read]);
    vi.useFakeTimers({ toFake: ['Date'] });
    const worker = inbox.app.get(SocialCommentImportActivity);
    const calls = platform(shop.account, [read], ({ pathname }) => {
      if (pathname.endsWith('/webhook/list/')) return configuration;
      if (pathname.endsWith('/video/list/'))
        return Response.json({ code: 40002, message: 'Invalid parameter' });
    });
    await shop.http(shop.path + 'capabilities');
    const job = (await commentJobs(worker, [business])).find(
      (job) => job.integrationId === shop.id
    )!;
    await worker.importSocialComments(job);
    vi.setSystemTime(Date.now() + 600000);
    await worker.importSocialComments(job);
    expect(
      calls.filter((url) => url.pathname.endsWith('/video/list/'))
    ).toHaveLength(1);
    expect((await shop.http(shop.path + 'capabilities')).ok).toBe(true);
  });

  it('queues one immediate incremental check on confirmed reauthorization without needing an inbox visit and respects video coverage', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', backend);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-04-09T19:00:00Z'));
    const shop = await channel([read]);
    let restored = false;
    const calls = platform(shop.account, [read], (url) => {
      if (url.pathname.endsWith('/webhook/list/'))
        return { ...configuration, item_list: ['123', '125'] };
      if (url.pathname.endsWith('/video/list/'))
        return {
          videos: [
            { item_id: '123', create_time: Date.now() - 3600000 },
            { item_id: '124', create_time: Date.now() - 3600000 },
            { item_id: '125', create_time: Date.now() - 60 * 86400000 },
          ],
        };
      if (url.pathname.endsWith('/comment/list/'))
        return {
          comments: restored
            ? [
                {
                  comment_id: '741',
                  text: 'Missed',
                  reply_count: 0,
                  unique_identifier: 'visitor',
                  create_time: Date.now(),
                },
              ]
            : [],
        };
      if (url.pathname.endsWith('/oauth2/token/'))
        return {
          open_id: shop.account,
          scope: [...base, read].join(','),
          access_token: 'synthetic-token',
          refresh_token: 'synthetic-refresh',
        };
      if (url.pathname.endsWith('/business/get/'))
        return { username: 'shop', display_name: 'Shop' };
    });
    const worker = inbox.app.get(SocialCommentImportActivity);
    const pending = async () =>
      (await commentJobs(worker, [business])).find(
        (job) => job.integrationId === shop.id
      );
    await shop.http(shop.path + 'capabilities');
    const job = await pending();
    async function drain() {
      for (
        let i = 0;
        i < 12 && (await worker.importSocialComments(job!));
        i++
      ) {}
    }
    await drain();
    expect(await pending()).toBeUndefined();
    await inbox.db.integration.update({
      where: { id: shop.id },
      data: { refreshNeeded: true },
    });
    restored = true;
    calls.length = 0;
    const start = await shop.http(shop.consent);
    const browserToken = start.headers.get('connect-browser-token') || '';
    const { url } = await start.json();
    const state = new URL(url).searchParams.get('state');
    const response = await shop.http(
      '/integrations/social-connect/tiktok-business',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(browserToken ? { 'connect-browser-token': browserToken } : {}),
        },
        body: JSON.stringify({
          state,
          code: 'synthetic',
          refresh: shop.account,
          timezone: '0',
        }),
      }
    );
    expect(await response.json()).toMatchObject({ id: shop.id });
    expect(await pending()).toEqual(job);
    await drain();
    const page = await (await shop.http(shop.path + 'discussions')).json();
    expect(page.rows).toMatchObject([
      { id: '741', post: { id: '123' }, handling: { canManage: false } },
    ]);
    await scheduleComments(worker);
    expect(await pending()).toBeUndefined();
    expect(
      calls.filter((url) => url.pathname.endsWith('/video/list/'))
    ).toHaveLength(1);
    expect(
      calls
        .filter((url) => url.pathname.endsWith('/comment/list/'))
        .map((url) => url.searchParams.get('video_id'))
    ).toEqual(['123']);
  });
});
