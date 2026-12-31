import dns from 'node:dns/promises';
import { azureInbox } from './direct-message-azure';
import { DirectMessageMediaActivity } from '@gitroom/orchestrator/activities/direct-message-media.activity';
import { DirectMessageMediaRecovery } from '@gitroom/backend/direct-message-media.recovery';
import { DirectMessageDeletionActivity } from '@gitroom/orchestrator/activities/direct-message-deletion.activity';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import { DirectMessageDeletionRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.repository';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { TemporalService } from 'nestjs-temporal-core';
import 'reflect-metadata';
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
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { DirectMessageMediaService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.service';
import { MediaController } from '@gitroom/backend/api/routes/media.controller';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg==',
  'base64'
);
const channels = [
  ['facebook', ['pages_messaging', 'pages_manage_metadata']],
  ['instagram', ['instagram_manage_messages', 'pages_manage_metadata']],
  ['instagram-standalone', ['instagram_business_manage_messages']],
] as const;

describe.skipIf(!dmDatabase)('Private composer uploads', () => {
  let root: string;
  let inbox: InboxHarness;
  let account = 23000;
  const workflow = { start: vi.fn().mockResolvedValue({}) };
  const graph = vi.fn<typeof fetch>();
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dm-drafts-'));
    vi.stubEnv('UPLOAD_DIRECTORY', join(root, 'public'));
    inbox = await startInbox({
      providers: [
        DirectMessageDeletionActivity,
        DirectMessageDeletionService,
        DirectMessageDeletionRepository,
        {
          provide: TemporalService,
          useValue: { client: { getRawClient: () => ({ workflow }) } },
        },
        EncryptionService,
        DirectMessageMediaService,
        DirectMessageMediaActivity,
        MediaService,
        MediaRepository,
      ],
      controllers: [MediaController, IntegrationsController],
    });
  });
  beforeEach(() => {
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    vi.stubGlobal('fetch', graph);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
  });
  afterEach(() => {
    graph.mockReset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
    if (root) rmSync(root, { recursive: true, force: true });
  });
  async function setup(
    platform: string = 'facebook',
    grants: readonly string[] = channels[0][1]
  ) {
    const merchant = await inbox.workspace();
    const id = String(++account);
    const integrationId = await merchant.channel(id, platform);
    await inbox.db.integration.update({
      where: { id: integrationId },
      data: {
        token: platform === 'instagram' ? 'page___other' : 'synthetic-token',
        directMessageCapability: { update: { grants: [...grants] } },
      },
    });
    const deliver = async (event: object) => {
      const result = await inbox.deliver(
        {
          object: platform === 'facebook' ? 'page' : 'instagram',
          entry: [
            { id, messaging: [{ timestamp: Date.now() - 1000, ...event }] },
          ],
        },
        platform,
        platform === 'instagram-standalone'
          ? 'local-instagram'
          : 'local-facebook'
      );
      expect(result.status).toBe(200);
    };
    await deliver({
      sender: { id: '8888' },
      recipient: { id },
      message: { mid: 'start', text: 'Can you send it?' },
    });
    const query = '?integrationId=' + integrationId;
    const [conversation] = (await merchant.get('conversations' + query))
      .conversations;
    const base = 'conversations/' + conversation.id + '/';
    const upload = (bytes: Buffer = png, type = 'image/png') => {
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(bytes)], { type }),
        'private.bin'
      );
      return merchant.http('/direct-messages/' + base + 'uploads' + query, {
        method: 'POST',
        body: form,
      });
    };
    const history = () => merchant.get(base + 'messages' + query);
    const folder = join(
      root,
      'public-dm',
      merchant.organization.id,
      conversation.id
    );
    const request = (item: object) =>
      merchant.http('/direct-messages/' + base + 'messages' + query, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clientIdempotencyKey: 'once', ...item }),
      });
    return {
      merchant,
      id,
      conversation,
      folder,
      upload,
      history,
      request,
      deliver,
      base,
      query,
      integrationId,
    };
  }

  it('stores an authorized draft outside the publishing library and message timeline', async () => {
    const { upload, folder, history, merchant } = await setup();
    const result = await upload();
    expect(result.status).toBe(201);
    const data = await result.json();
    expect(data).toEqual({
      uploadId: expect.any(String),
      kind: 'image',
      byteSize: png.length,
      mimeType: 'image/png',
    });
    expect(readdirSync(folder)).toEqual([data.uploadId]);
    expect(readFileSync(join(folder, data.uploadId))).toEqual(png);
    expect((await history()).messages).toHaveLength(1);
    expect(await (await merchant.http('/media')).json()).toMatchObject({
      results: [],
    });
    expect(graph).not.toHaveBeenCalled();
  });

  it('enforces the separate byte limits, declared and actual file types before storage', async () => {
    const { upload, folder, history } = await setup(
      'instagram',
      channels[1][1]
    );
    for (const [head, mime, limit, kind] of [
      [png, 'image/png', 8, 'image'],
      [Buffer.from('GIF89a'), 'image/gif', 8, 'image'],
      [Buffer.from('%PDF-1.7'), 'application/pdf', 25, 'file'],
      [
        Buffer.from('000000186674797069736f6d30303030', 'hex'),
        'video/mp4',
        25,
        'video',
      ],
      [Buffer.from('RIFF0000WAVEfmt '), 'audio/wav', 25, 'audio'],
    ] as const) {
      const byteSize = limit * 1024 * 1024;
      const bytes = Buffer.alloc(byteSize + 1);
      head.copy(bytes);
      const accepted = await upload(bytes.subarray(0, byteSize), mime);
      expect(await accepted.json()).toMatchObject({
        kind,
        mimeType: mime,
        byteSize,
      });
      expect([400, 413]).toContain((await upload(bytes, mime)).status);
    }
    for (const mime of [
      'image/gif',
      'video/mp4',
      'application/pdf',
      'text/html',
      'application/octet-stream',
    ])
      expect((await upload(png, mime)).status).toBe(400);
    expect((await upload(Buffer.from('broken'))).status).toBe(400);
    expect(readdirSync(folder)).toHaveLength(5);
    expect((await history()).messages).toHaveLength(1);
    expect(graph).not.toHaveBeenCalled();
  }, 60000);

  it('keeps the Azure blob readable when a draft becomes a sent attachment', async () => {
    const { merchant, upload, request, base, query, conversation } =
      await setup();
    const azure = azureInbox('');
    try {
      const uploaded = await upload();
      expect(uploaded.status).toBe(201);
      const draft = await uploaded.json();
      expect(azure.paths).toEqual([
        '/postiz/dm/' +
          merchant.organization.id +
          '/' +
          conversation.id +
          '/' +
          draft.uploadId,
      ]);
      graph
        .mockResolvedValueOnce(Response.json({ attachment_id: 'meta-only' }))
        .mockResolvedValueOnce(
          Response.json({ message_id: 'm.azure', recipient_id: '8888' })
        );
      const result = await request({ uploadId: draft.uploadId });
      expect(result.status).toBe(200);
      const { message } = await result.json();
      const preview = await merchant.http(
        '/direct-messages/' +
          base +
          'messages/' +
          message.id +
          '/attachments/' +
          draft.uploadId +
          query
      );
      expect(Buffer.from(await preview.arrayBuffer())).toEqual(png);
    } finally {
      azure.restore();
    }
  });

  it.each(channels)(
    'sends an uploaded file via %s exactly once and returns the protected canonical attachment',
    async (platform, grants) => {
      const { id, upload, request, history, base, query, merchant } =
        await setup(platform, grants);
      const { uploadId } = await (await upload()).json();
      const item = { uploadId };
      graph
        .mockResolvedValueOnce(Response.json({ attachment_id: 'meta-only' }))
        .mockResolvedValueOnce(
          Response.json({ message_id: 'm.file', recipient_id: '8888' })
        );
      const res = await request(item);
      expect(res.status).toBe(200);
      const result = await res.json();
      const expected = {
        id: expect.any(String),
        origin: 'manual',
        type: 'image',
        text: null,
        sendState: 'accepted',
        attachments: [
          {
            id: uploadId,
            state: 'stored',
            ordinal: 0,
            kind: 'image',
            mimeType: 'image/png',
            byteSize: png.length,
          },
        ],
      };
      expect(result.message).toMatchObject(expected);
      const again = await (await request(item)).json();
      expect(again.message).toEqual(result.message);
      expect((await request({ text: 'different' })).status).toBe(409);
      expect(
        (await request({ ...item, clientIdempotencyKey: 'different' })).status
      ).toBe(404);
      expect(graph).toHaveBeenCalledTimes(2);
      const actor = platform === 'instagram' ? 'me' : id;
      const host =
        platform === 'instagram-standalone'
          ? 'graph.instagram.com'
          : 'graph.facebook.com';
      const api = 'https://' + host + '/v27.0/' + actor;
      const [first, second] = graph.mock.calls;
      for (const [, init] of [first, second])
        expect(init).toMatchObject({
          method: 'POST',
          redirect: 'error',
          headers: {
            Authorization:
              'Bearer ' +
              (platform === 'instagram' ? 'page' : 'synthetic-token'),
          },
        });
      expect(first[0]).toBe(api + '/message_attachments');
      const form = first[1]?.body as FormData;
      expect(JSON.parse(String(form.get('message')))).toMatchObject({
        attachment: { type: 'image' },
      });
      expect(
        Buffer.from(await (form.get('filedata') as File).arrayBuffer())
      ).toEqual(png);
      expect(second[0]).toBe(api + '/messages');
      expect(JSON.parse(String(second[1]?.body))).toEqual({
        ...(platform === 'facebook' && { messaging_type: 'RESPONSE' }),
        recipient: { id: '8888' },
        message: {
          ...(platform === 'facebook' && {
            metadata: expect.stringMatching(/^dm:/),
          }),
          attachment: {
            type: 'image',
            payload: { attachment_id: 'meta-only' },
          },
        },
      });
      const timeline = await history();
      expect(timeline.messages).toMatchObject([
        { text: 'Can you send it?' },
        expected,
      ]);
      expect(JSON.stringify([result, again, timeline])).not.toMatch(
        /meta-only|storageKey|synthetic-token|private.bin/
      );
      const file = await merchant.http(
        '/direct-messages/' +
          base +
          'messages/' +
          result.message.id +
          '/attachments/' +
          uploadId +
          query
      );
      expect(Buffer.from(await file.arrayBuffer())).toEqual(png);
    }
  );

  it('rejects forged and cross-workspace draft references and checks each slow upload again before sending', async () => {
    const a = await setup(),
      b = await setup();
    const item = await (await a.upload()).json();
    const { uploadId } = item;
    expect((await b.request({ uploadId })).status).toBe(404);
    expect((await a.request({ uploadId, text: 'caption' })).status).toBe(400);
    expect((await a.request({ attachment_id: 'forged' })).status).toBe(400);
    expect(
      (await a.request({ uploadId: 'https://invalid.test/file' })).status
    ).toBe(400);
    expect(graph).not.toHaveBeenCalled();
    const now = Date.now();
    graph.mockImplementationOnce(async () => {
      vi.setSystemTime(now + 86400000 - 1000);
      return Response.json({ attachment_id: 'old' });
    });
    const late = await a.request({ uploadId });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ reason: 'expired' });
    vi.setSystemTime(now + 1000);
    graph.mockImplementationOnce(async () => {
      await inbox.db.directMessageCapability.update({
        where: { integrationId: a.integrationId },
        data: { grants: [] },
      });
      return Response.json({ attachment_id: 'revoked' });
    });
    expect((await a.request({ uploadId })).status).toBe(403);
    expect((await a.upload()).status).toBe(403);
    expect(
      graph.mock.calls.map(([url]) => String(url).split('/').pop())
    ).toEqual(['message_attachments', 'message_attachments']);
    expect((await a.history()).messages).toHaveLength(1);
    expect((await b.history()).messages).toHaveLength(1);
  });

  it.each(channels)(
    'allows only the Page like sticker on %s and rejects unsupported sticker IDs',
    async (platform, grants) => {
      const { request, history } = await setup(platform, grants);
      const stickerId = '369239263222822';
      expect((await request({ stickerId: '123' })).status).toBe(400);
      graph.mockResolvedValueOnce(Response.json({ message_id: 'm.like' }));
      const sent = await request({ stickerId });
      if (platform === 'facebook') {
        expect(sent.status).toBe(200);
        expect(await sent.json()).toMatchObject({
          message: { stickerId, type: 'sticker', sendState: 'accepted' },
        });
        expect(
          JSON.parse(String(graph.mock.calls[0][1]?.body)).message
        ).toEqual({
          sticker_id: stickerId,
          metadata: expect.stringMatching(/^dm:/),
        });
        expect((await request({ stickerId })).status).toBe(200);
        expect(graph).toHaveBeenCalledTimes(1);
      } else {
        expect(sent.status).toBe(400);
        expect(graph).not.toHaveBeenCalled();
        expect((await history()).messages).toHaveLength(1);
      }
    }
  );

  it('erases unclaimed files on unlink, and recovers abandoned drafts independently of intake', async () => {
    const a = await setup(),
      b = await setup();
    await a.upload();
    const { uploadId } = await (await b.upload()).json();
    workflow.start.mockClear();
    const result = await a.merchant.http('/integrations', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: a.integrationId }),
    });
    expect(result.ok).toBe(true);
    const [, job] = workflow.start.mock.calls.find(
      ([name]) => name === 'directMessageDeletionWorkflow'
    )!;
    const erase = () =>
      inbox.app
        .get(DirectMessageDeletionActivity)
        .deleteDirectMessages(job.args[0]);
    await erase();
    await erase();
    expect(readdirSync(a.folder)).toEqual([]);
    expect(readdirSync(b.folder)).toEqual([uploadId]);
    vi.setSystemTime(Date.now() + 86400000);
    const second = await startInbox({
      providers: [DirectMessageMediaRecovery],
    });
    await second.close();
    expect(readdirSync(b.folder)).toEqual([]);
  });

  it('applies upload and Send throttling across drafts and leaves an unattempted file available after backoff', async () => {
    const { request, upload, history } = await setup();
    const a = { uploadId: (await (await upload()).json()).uploadId };
    const b = {
      uploadId: (await (await upload()).json()).uploadId,
      clientIdempotencyKey: 'two',
    };
    const throttled = () =>
      Response.json(
        { error: { code: 4 } },
        { status: 429, headers: { 'Retry-After': '30' } }
      );
    graph.mockResolvedValueOnce(throttled());
    expect((await request(a)).status).toBe(429);
    expect((await request(b)).status).toBe(429);
    expect(graph).toHaveBeenCalledTimes(1);
    expect((await history()).messages).toHaveLength(1);
    vi.setSystemTime(Date.now() + 30000);
    graph
      .mockResolvedValueOnce(Response.json({ attachment_id: 'file-1' }))
      .mockResolvedValueOnce(throttled());
    const failed = await (await request(a)).json();
    expect(failed.message).toMatchObject({
      sendState: 'failed',
      failureReason: 'throttled',
      attachments: [{ id: a.uploadId, state: 'stored' }],
    });
    expect((await request(b)).status).toBe(429);
    expect(graph).toHaveBeenCalledTimes(3);
    vi.setSystemTime(Date.now() + 30000);
    graph
      .mockResolvedValueOnce(Response.json({ attachment_id: 'file-2' }))
      .mockResolvedValueOnce(Response.json({ message_id: 'm.2' }));
    expect((await (await request(b)).json()).message.sendState).toBe(
      'accepted'
    );
    expect((await history()).messages).toHaveLength(3);
    expect(graph).toHaveBeenCalledTimes(5);
  });

  it('reserves a draft across duplicate requests and starts retention at upload time', async () => {
    vi.stubEnv('DIRECT_MESSAGES_MEDIA_RETENTION_DAYS', '1');
    const { upload, request, history, merchant, base, query } = await setup();
    const item = { uploadId: (await (await upload()).json()).uploadId };
    const start = Date.now();
    vi.setSystemTime(start + 3600000);
    let duplicate!: Response;
    graph
      .mockImplementationOnce(async () => {
        duplicate = await request(item);
        return Response.json({ attachment_id: 'one' });
      })
      .mockResolvedValueOnce(Response.json({ message_id: 'm.one' }));
    const result = await request(item);
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({ reason: 'sending' });
    const { message } = await result.json();
    expect(message.sendState).toBe('accepted');
    expect(graph).toHaveBeenCalledTimes(2);
    const path =
      '/direct-messages/' +
      base +
      'messages/' +
      message.id +
      '/attachments/' +
      item.uploadId +
      query;
    vi.setSystemTime(start + 86400000 - 1);
    expect((await merchant.http(path)).status).toBe(200);
    vi.setSystemTime(start + 86400000);
    expect((await merchant.http(path)).status).toBe(404);
    expect((await history()).messages.at(-1).attachments[0].state).toBe(
      'retentionExpired'
    );
    vi.stubEnv('DIRECT_MESSAGES_MEDIA_RETENTION_DAYS', '0');
  });

  it.each([
    ['before', channels[0]],
    ['after', channels[0]],
    ['signed', channels[0]],
    ['after', channels[1]],
    ['before', channels[2]],
  ] as const)(
    'retires the sent copy once for a matching CDN echo (%s, %s)',
    async (timing, [platform, grants]) => {
      const { upload, folder, deliver, id, history, request } = await setup(
        platform,
        grants
      );
      const { uploadId } = await (await upload()).json();
      const echo = {
        sender: { id },
        recipient: { id: '8888' },
        timestamp: Date.now(),
        message: {
          is_echo: true,
          mid: 'echo.remote',
          attachments: [
            {
              type: 'image',
              payload: {
                width: 540,
                height: 960,
                preview_url: 'https://scontent.xx.fbcdn.net/preview.png',
                url:
                  platform === 'facebook'
                    ? 'https://scontent.xx.fbcdn.net/me.png'
                    : 'https://scontent.cdninstagram.com/me.png',
              },
            },
          ],
        },
      };
      graph
        .mockResolvedValueOnce(Response.json({ attachment_id: 'one' }))
        .mockImplementationOnce(async (_, init) => {
          if (timing === 'before') await deliver(echo);
          if (timing === 'signed') {
            const { metadata } = JSON.parse(String(init?.body)).message;
            await deliver({ ...echo, message: { ...echo.message, metadata } });
            throw Error('lost send response');
          }
          return Response.json({ message_id: echo.message.mid });
        });
      const sent = await (await request({ uploadId })).json();
      expect(sent.message.sendState).toBe('accepted');
      if (timing === 'after') {
        expect(sent.message.attachments[0].state).toBe('stored');
        expect(readdirSync(folder)).toEqual([uploadId]);
        await deliver(echo);
      }
      const { messages } = await history();
      expect(messages).toHaveLength(2);
      const manual = messages.find((m: any) => m.origin === 'manual');
      expect(manual.attachments).toMatchObject([
        {
          id: uploadId,
          state: 'remote',
          width: 540,
          height: 960,
          hasPreview: true,
        },
      ]);
      expect(JSON.stringify([sent, manual])).not.toMatch(
        /storageKey|transferUntil|sourceUrl|cdninstagram|fbcdn/
      );
      await deliver(echo);
      expect((await history()).messages).toEqual(messages);
      expect(graph).toHaveBeenCalledTimes(2);
      const second = await startInbox({
        providers: [DirectMessageMediaRecovery],
      });
      await second.close();
      expect(readdirSync(folder)).toEqual([]);
    }
  );

  it('keeps the upload and removes duplicate private bytes from an echo captured before acceptance', async () => {
    const { upload, folder, deliver, id, history, request } = await setup();
    const { uploadId } = await (await upload()).json();
    const echo = {
      sender: { id },
      recipient: { id: '8888' },
      timestamp: Date.now(),
      message: {
        is_echo: true,
        mid: 'echo.file',
        attachments: [
          {
            type: 'image',
            payload: { url: 'https://graph.facebook.com/123/file.png' },
          },
        ],
      },
    };
    const lookup = vi
      .spyOn(dns, 'lookup')
      .mockResolvedValue([{ address: '8.8.8.8', family: 4 }] as never);
    graph
      .mockResolvedValueOnce(Response.json({ attachment_id: 'one' }))
      .mockImplementationOnce(async () => {
        workflow.start.mockClear();
        await deliver(echo);
        const [, job] = workflow.start.mock.calls.find(
          ([name]) => name === 'directMessageMediaWorkflow'
        )!;
        await inbox.app
          .get(DirectMessageMediaActivity)
          .transferDirectMessageMedia(job.args[0]);
        expect(readdirSync(folder)).toHaveLength(2);
        return Response.json({ message_id: 'echo.file' });
      })
      .mockResolvedValueOnce(
        new Response(png, { headers: { 'Content-Type': 'image/png' } })
      );
    try {
      const sent = await (await request({ uploadId })).json();
      expect(sent.message).toMatchObject({
        sendState: 'accepted',
        attachments: [{ id: uploadId }],
      });
      await deliver(echo);
      const messages = (await history()).messages;
      expect(messages).toHaveLength(2);
      expect(
        messages.find((m: any) => m.origin === 'manual').attachments
      ).toEqual(sent.message.attachments);
      const second = await startInbox({
        providers: [DirectMessageMediaRecovery],
      });
      await second.close();
      expect(readdirSync(folder)).toEqual([uploadId]);
    } finally {
      lookup.mockRestore();
    }
  });

  it('does not use unretained bytes or a stale provider ID and requires support confirmation after an upload crosses windows', async () => {
    vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', '1');
    const { request, history, upload, folder } = await setup();
    const stale = { uploadId: (await (await upload()).json()).uploadId };
    rmSync(join(folder, stale.uploadId));
    expect((await request(stale)).status).toBe(404);
    expect(graph).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 86400000 - 2000);
    const file = { uploadId: (await (await upload()).json()).uploadId };
    graph.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 1000);
      return Response.json({ attachment_id: 'stale' });
    });
    expect(await (await request(file)).json()).toMatchObject({
      reason: 'support_required',
    });
    expect((await request(file)).status).toBe(400);
    expect(graph).toHaveBeenCalledTimes(1);
    expect((await history()).messages).toHaveLength(1);
    graph
      .mockResolvedValueOnce(Response.json({ attachment_id: 'fresh' }))
      .mockResolvedValueOnce(Response.json({ message_id: 'm.fresh' }));
    const result = await (
      await request({ ...file, inquiryAnswer: true })
    ).json();
    expect(result.message).toMatchObject({
      tag: 'HUMAN_AGENT',
      sendState: 'accepted',
    });
    expect(JSON.parse(String(graph.mock.calls[2][1]?.body))).toMatchObject({
      tag: 'HUMAN_AGENT',
      message: { attachment: { payload: { attachment_id: 'fresh' } } },
    });
    vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', '0');
  });

  it('retries from the same private attachment with a fresh handle and denies expired bytes', async () => {
    const { upload, request, history, id, deliver } = await setup();
    const { uploadId } = await (await upload()).json();
    const reject = () =>
      Response.json({ error: { code: 100 } }, { status: 400 });
    graph
      .mockResolvedValueOnce(Response.json({ attachment_id: 'initial' }))
      .mockResolvedValueOnce(reject());
    const { message } = await (await request({ uploadId })).json();
    const retry = {
      clientIdempotencyKey: undefined,
      retryMessageId: message.id,
      expectedAttempt: 1,
    };
    graph
      .mockResolvedValueOnce(Response.json({ attachment_id: 'fresh' }))
      .mockResolvedValueOnce(reject());
    const raced = await Promise.all([request(retry), request(retry)]);
    expect(raced.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(graph).toHaveBeenCalledTimes(4);
    expect(JSON.parse(String(graph.mock.calls[3][1]?.body))).toMatchObject({
      message: { attachment: { payload: { attachment_id: 'fresh' } } },
    });
    expect((await history()).messages).toMatchObject([
      { direction: 'inbound' },
      {
        id: message.id,
        attempt: 2,
        sendState: 'failed',
        attachments: [{ id: uploadId, state: 'stored' }],
      },
    ]);
    vi.stubEnv('DIRECT_MESSAGES_MEDIA_RETENTION_DAYS', '1');
    try {
      vi.setSystemTime(Date.now() + 86400000);
      // The next inbound re-opens the window but cannot renew the file.
      await deliver({
        sender: { id: '8888' },
        recipient: { id },
        message: { mid: 'again', text: 'Try again' },
      });
      const { messages } = await history();
      expect(messages[1].attachments[0].state).toBe('retentionExpired');
      expect((await request({ ...retry, expectedAttempt: 2 })).status).toBe(
        409
      );
      expect(graph).toHaveBeenCalledTimes(4);
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_MEDIA_RETENTION_DAYS', undefined);
    }
  });
});
