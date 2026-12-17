import 'reflect-metadata';
import { createHmac, randomUUID } from 'node:crypto';
import dns from 'node:dns/promises';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaController } from '@gitroom/backend/api/routes/media.controller';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { DirectMessageDeletionActivity } from '@gitroom/orchestrator/activities/direct-message-deletion.activity';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import { DirectMessageDeletionRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.repository';
import { DirectMessageMediaActivity } from '@gitroom/orchestrator/activities/direct-message-media.activity';
import { DirectMessageMediaService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { TemporalService } from 'nestjs-temporal-core';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';

describe.skipIf(!dmDatabase)('TikTok Business inbox media', () => {
  const workflow = { start: vi.fn().mockResolvedValue({}) };
  let inbox: InboxHarness;
  let root: string;

  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    root = mkdtempSync(join(tmpdir(), 'dm-tiktok-'));
    vi.stubEnv('UPLOAD_DIRECTORY', join(root, 'public'));
    vi.spyOn(dns, 'lookup').mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
    ] as never);
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'media-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'media-secret');
    inbox = await startInbox({
      controllers: [MediaController, IntegrationsController],
      providers: [
        DirectMessageDeletionActivity,
        DirectMessageDeletionService,
        DirectMessageDeletionRepository,
        DirectMessageMediaService,
        DirectMessageMediaActivity,
        MediaService,
        MediaRepository,
        {
          provide: TemporalService,
          useValue: { client: { getRawClient: () => ({ workflow }) } },
        },
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await inbox?.close();
    vi.restoreAllMocks();
    if (root) rmSync(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  async function shop() {
    const owner = await inbox.workspace();
    const accountId = randomUUID();
    const integrationId = await owner.channel(accountId, 'tiktok-business');
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: {
        tiktokAppId: 'media-app',
        tiktokEligible: true,
        grants: ['message.list.read', 'user.account.type'],
      },
    });
    async function deliver(...messages: object[]) {
      const timestamp = Date.now();
      const body = JSON.stringify(
        messages.map((message, index) => ({
          event: 'im_receive_msg',
          client_key: 'media-app',
          user_openid: accountId,
          content: JSON.stringify({
            from_user: { id: 'buyer', role: 'personal_account' },
            to_user: { id: accountId, role: 'business_account' },
            message_id: 'msg-' + index,
            conversation_id: 'thread-01',
            timestamp: timestamp + index,
            ...message,
          }),
        }))
      );
      const time = Math.floor(timestamp / 1000);
      const signature = createHmac('sha256', 'media-secret')
        .update(time + '.' + body)
        .digest('hex');
      const result = await owner.http('/public/automations/tiktok-business', {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'tiktok-signature': 't=' + time + ',s=' + signature,
        },
      });
      expect(result.status).toBe(200);
    }
    async function history() {
      const query = '?integrationId=' + integrationId;
      const { conversations } = await owner.get('conversations' + query);
      expect(conversations).toHaveLength(1);
      return owner.get(
        'conversations/' + conversations[0].id + '/messages' + query
      );
    }
    async function capture(...batch: object[]) {
      await deliver(...batch);
      const { conversation, messages } = await history();
      return messages.map((message: any) => {
        const attachmentId = message.attachments[0].id;
        const path =
          '/direct-messages/conversations/' +
          conversation.id +
          '/messages/' +
          message.id +
          '/attachments/' +
          attachmentId +
          '?integrationId=' +
          integrationId;
        return {
          path,
          transfer: () =>
            inbox.app
              .get(DirectMessageMediaActivity)
              .transferDirectMessageMedia({ attachmentId }),
        };
      });
    }
    return { owner, accountId, integrationId, deliver, history, capture };
  }

  const photo = { type: 'image', image: { media_id: 'secret-image' } };
  const clip = { type: 'video', video: { media_id: 'secret-video' } };
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP478AAAAOBAUCnYaqpAAAAAElFTkSuQmCC',
    'base64'
  );
  const mp4 = readFileSync('tests/fixtures/playback/blue.mp4');
  const api =
    'https://business-api.tiktok.com/open_api/v1.3/business/message/media/download/';
  const cdn = 'https://media.tiktokcdn.com/file?signature=temporary';
  const exchange = (download_url = cdn) =>
    Response.json({ code: 0, data: { download_url } });

  it('queues one private capture per signed image or video, leaving private shares and surrounding messages intact', async () => {
    const { deliver, history } = await shop();
    const batch = [
      { type: 'text', text: { body: 'Look' } },
      photo,
      { ...clip, text: { body: 'Clip' } },
      {
        type: 'share_post',
        share_post: { is_private: true },
        image: photo.image,
      },
      { type: 'image', image: { media_id: '   ' } },
    ];
    workflow.start.mockClear();
    await deliver(...batch);
    await deliver(...batch);
    const timeline = await history();
    expect(timeline.messages).toMatchObject([
      { text: 'Look', attachments: [] },
      {
        type: 'image',
        attachments: [{ ordinal: 0, kind: 'image', state: 'pending' }],
      },
      {
        type: 'video',
        text: 'Clip',
        attachments: [{ ordinal: 0, kind: 'video', state: 'pending' }],
      },
      {
        type: 'sharedPost',
        display: { cards: [{ unavailable: true }] },
        attachments: [],
      },
      { type: 'unsupported', attachments: [] },
    ]);
    expect(timeline.conversation.unreadCount).toBe(5);
    expect(JSON.stringify(timeline)).not.toMatch(/secret-|mediaId/);
    const starts = workflow.start.mock.calls.filter(
      ([name]) => name === 'directMessageMediaWorkflow'
    );
    expect(starts).toHaveLength(2);
    for (const message of timeline.messages.slice(1, 3)) {
      const attachmentId = message.attachments[0].id;
      expect(starts).toContainEqual([
        'directMessageMediaWorkflow',
        {
          workflowId: 'direct_message_media_' + attachmentId,
          taskQueue: 'main',
          args: [{ attachmentId }],
        },
      ]);
    }
  });

  it('exchanges scoped IDs and serves private images and playable video after temporary links expire', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { accountId, capture, owner, history } = await shop();
    const [image, video] = await capture(photo, clip);
    const provider = vi
      .fn()
      .mockResolvedValueOnce(exchange())
      .mockResolvedValueOnce(new Response(png))
      .mockResolvedValueOnce(exchange())
      .mockResolvedValueOnce(new Response(mp4));
    vi.stubGlobal('fetch', provider);
    await image.transfer();
    await video.transfer();
    vi.advanceTimersByTime(25 * 3600000);
    await video.transfer();
    const result = await history();
    expect(result.messages).toMatchObject([
      { attachments: [{ state: 'stored', mimeType: 'image/png' }] },
      { attachments: [{ state: 'stored', mimeType: 'video/mp4' }] },
    ]);
    expect(JSON.stringify(result)).not.toMatch(
      /tiktokcdn|temporary|synthetic-token/
    );
    const outsider = await inbox.workspace();
    for (const [index, file, bytes, mime] of [
      [0, image, png, 'image/png'],
      [1, video, mp4, 'video/mp4'],
    ] as const) {
      const [url, options] = provider.mock.calls[index * 2];
      expect(url).toBe(api);
      expect(options).toMatchObject({ method: 'POST', redirect: 'error' });
      expect(Object.fromEntries(new Headers(options.headers))).toEqual({
        'access-token': 'synthetic-token',
        'content-type': 'application/json',
      });
      expect(JSON.parse(options.body)).toEqual({
        business_id: accountId,
        conversation_id: 'thread-01',
        message_id: 'msg-' + index,
        media_id: index ? 'secret-video' : 'secret-image',
        media_type: index ? 'VIDEO' : 'IMAGE',
      });
      const [source, download] = provider.mock.calls[index * 2 + 1];
      expect(source).toBe(cdn);
      expect(download.redirect).toBe('error');
      expect(Object.fromEntries(new Headers(download.headers))).toEqual({
        'x-user': 'synthetic-token',
      });
      const preview = await owner.http(file.path, {
        headers: { range: 'bytes=0-' },
      });
      expect(preview.status).toBe(206);
      expect(preview.headers.get('content-type')).toBe(mime);
      expect(Buffer.from(await preview.arrayBuffer())).toEqual(bytes);
      const save = await owner.http(file.path + '&download=1');
      expect(save.headers.get('content-disposition')).toMatch(/^attachment/);
      expect(Buffer.from(await save.arrayBuffer())).toEqual(bytes);
      expect((await outsider.http(file.path)).status).toBe(404);
    }
    expect(await (await owner.http('/media')).json()).toMatchObject({
      results: [],
    });
    expect(provider).toHaveBeenCalledTimes(4);
  });

  it('renews expired URLs after interruption and marks only an irrecoverable reference as source expired', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { capture, history, owner, deliver } = await shop();
    const captioned = { ...photo, text: { body: 'Receipt' } };
    const [image, video] = await capture(captioned, clip);
    const gone = () => new Response(null, { status: 410 });
    const fresh = 'https://media.tiktokcdn.com/file?signature=renewed';
    const provider = vi
      .fn()
      .mockResolvedValueOnce(exchange())
      .mockResolvedValueOnce(gone())
      .mockResolvedValueOnce(exchange(fresh))
      .mockRejectedValueOnce(Error('connection interrupted ' + fresh))
      .mockResolvedValueOnce(exchange(fresh))
      .mockResolvedValueOnce(new Response(png))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(gone());
    vi.stubGlobal('fetch', provider);
    await expect(image.transfer()).rejects.toThrow(
      /^Attachment transfer interrupted$/
    );
    vi.advanceTimersByTime(24 * 3600000);
    await expect(image.transfer()).rejects.toThrow(
      /^Attachment transfer interrupted$/
    );
    expect((await history()).messages[0]).toMatchObject({
      text: 'Receipt',
      attachments: [{ state: 'retryable' }],
    });
    await image.transfer();
    await expect(video.transfer()).rejects.toThrow('interrupted');
    expect((await history()).messages[1].attachments[0].state).toBe(
      'retryable'
    );
    await video.transfer();
    await deliver(captioned, clip);
    await video.transfer();
    expect((await history()).messages).toMatchObject([
      { text: 'Receipt', attachments: [{ state: 'stored' }] },
      { type: 'video', attachments: [{ state: 'sourceExpired' }] },
    ]);
    expect((await owner.http(video.path)).status).toBe(404);
    expect(provider.mock.calls.map(([url]) => url)).toEqual([
      api,
      cdn,
      api,
      fresh,
      api,
      fresh,
      api,
      api,
    ]);
  });

  it('stops before disclosing the token for a download when the channel is unlinked during exchange', async () => {
    const { owner, capture, integrationId } = await shop();
    const [image] = await capture(photo);
    workflow.start.mockClear();
    const provider = vi
      .fn()
      .mockImplementationOnce(async () => {
        const unlink = await owner.http('/integrations', {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: integrationId }),
        });
        expect(unlink.ok).toBe(true);
        return exchange();
      })
      .mockResolvedValueOnce(new Response(png));
    vi.stubGlobal('fetch', provider);
    await image.transfer();
    const [, request] = workflow.start.mock.calls.find(
      ([name]) => name === 'directMessageDeletionWorkflow'
    )!;
    const erased = await inbox.app
      .get(DirectMessageDeletionActivity)
      .deleteDirectMessages(request.args[0]);
    expect(erased.conversations).toBe(1);
    await image.transfer();
    expect((await owner.http(image.path)).ok).toBe(false);
    expect(provider.mock.calls.map(([url]) => url)).toEqual([api]);
  });

  it('backs off the account across attachments on API, business-code and CDN throttling', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { capture, history } = await shop();
    const [first, second] = await capture(photo, clip);
    const limited = (retry: string) =>
      new Response(null, { status: 429, headers: { 'Retry-After': retry } });
    const provider = vi
      .fn()
      .mockResolvedValueOnce(limited('600'))
      .mockResolvedValueOnce(Response.json({ code: 40100 }))
      .mockResolvedValueOnce(exchange())
      .mockResolvedValueOnce(limited('60'))
      .mockResolvedValueOnce(exchange())
      .mockResolvedValueOnce(new Response(mp4));
    vi.stubGlobal('fetch', provider);
    for (const [delay, requests] of [
      [600, 1],
      [300, 2],
      [60, 4],
    ]) {
      await expect(first.transfer()).rejects.toThrow('interrupted');
      vi.advanceTimersByTime(delay * 1000 - 1);
      await expect(second.transfer()).rejects.toThrow('interrupted');
      expect(provider).toHaveBeenCalledTimes(requests);
      vi.advanceTimersByTime(1);
    }
    await second.transfer();
    expect((await history()).messages).toMatchObject([
      { attachments: [{ state: 'retryable' }] },
      { attachments: [{ state: 'stored' }] },
    ]);
  });

  it('refuses off-site, credential-bearing or non-public destinations before sending x-user', async () => {
    const { capture, history } = await shop();
    const [image] = await capture(photo);
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    for (const source of [
      'http://media.tiktokcdn.com/file',
      'https://media.tiktokcdn.com.example.org/file',
      'https://user@media.tiktokcdn.com/file',
      'https://media.tiktokcdn.com:8443/file',
      'https://media.tiktokcdn.com/file?access_token=synthetic-token',
      'https://internal.tiktokcdn.com/file',
    ]) {
      if (source.includes('internal')) {
        vi.mocked(dns.lookup).mockResolvedValueOnce([
          { address: '127.0.0.1', family: 4 },
        ] as never);
      }
      provider.mockClear().mockResolvedValueOnce(exchange(source));
      await expect(image.transfer()).rejects.toThrow(
        /^Attachment transfer interrupted$/
      );
      expect(provider.mock.calls.map(([url]) => url)).toEqual([api]);
    }
    expect((await history()).messages[0].attachments[0].state).toBe(
      'retryable'
    );
  });
});
