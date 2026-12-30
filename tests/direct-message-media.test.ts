import { PrismaClient } from '@prisma/client';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { DirectMessageMediaRecovery } from '@gitroom/backend/direct-message-media.recovery';
import { PlatformPrivacyController } from '@gitroom/backend/api/routes/platform-privacy.controller';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { startDirectBlobOrigin } from './azure-direct-blob.fixture';
import {
  privateMediaStore,
  writePrivateUpload,
} from '@gitroom/nestjs-libraries/upload/direct-message.storage';
import { azureInbox } from './direct-message-azure';
import { DirectMessageDeletionActivity } from '@gitroom/orchestrator/activities/direct-message-deletion.activity';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import { DirectMessageDeletionRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.repository';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { DirectMessageMediaActivity } from '@gitroom/orchestrator/activities/direct-message-media.activity';
import { DirectMessageMediaService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { MediaController } from '@gitroom/backend/api/routes/media.controller';
import dns from 'node:dns/promises';
import {
  mkdtempSync,
  existsSync,
  rmSync,
  readdirSync,
  renameSync,
  mkdirSync,
  rmdirSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TemporalService } from 'nestjs-temporal-core';
import { DirectMessageMediaDispatch } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.dispatch';
import { DirectMessageMediaRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.repository';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  dmDatabase,
  InboxHarness,
  startInbox,
  signedMetaRequest,
} from './direct-message-harness';

const anonymous = globalThis.fetch;

describe.skipIf(!dmDatabase)('Private inbox attachments', () => {
  const workflow = { start: vi.fn().mockResolvedValue({}) };
  const providers = [
    DirectMessageDeletionActivity,
    DirectMessageDeletionService,
    DirectMessageDeletionRepository,
    UsersRepository,
    UsersService,
    OrganizationRepository,
    {
      provide: PaymentService,
      useValue: { cancelAllSubscriptions: async () => {} },
    },
    DirectMessageMediaService,
    DirectMessageMediaActivity,
    MediaService,
    MediaRepository,
    DirectMessageMediaDispatch,
    DirectMessageMediaRepository,
    {
      provide: TemporalService,
      useValue: { client: { getRawClient: () => ({ workflow }) } },
    },
  ];
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg==',
    'base64'
  );
  let root: string;
  let inbox: InboxHarness;
  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    root = mkdtempSync(join(tmpdir(), 'dm-media-'));
    vi.stubEnv('UPLOAD_DIRECTORY', join(root, 'public'));
    vi.spyOn(dns, 'lookup').mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
    ] as never);
    inbox = await startInbox({
      providers,
      controllers: [
        PlatformPrivacyController,
        MediaController,
        IntegrationsController,
        UsersController,
      ],
    });
  });
  afterAll(async () => {
    await inbox?.close();
    vi.restoreAllMocks();
    if (root) rmSync(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function shop(login = 'facebook') {
    const owner = await inbox.workspace();
    const accountId = BigInt(
      '0x' + randomUUID().replaceAll('-', '')
    ).toString();
    const integrationId = await owner.channel(accountId, login);
    const deliver = (message: object) =>
      inbox.deliver(
        {
          object: login === 'facebook' ? 'page' : 'instagram',
          entry: [
            {
              id: accountId,
              messaging: [
                {
                  sender: { id: '444' },
                  recipient: { id: accountId },
                  timestamp: Date.now(),
                  message,
                },
              ],
            },
          ],
        },
        login
      );
    const query = '?integrationId=' + integrationId;
    const list = () => owner.get('conversations' + query);
    const history = async () => {
      const { conversations } = await list();
      expect(conversations).toHaveLength(1);
      return owner.get(
        'conversations/' + conversations[0].id + '/messages' + query
      );
    };
    return { owner, accountId, integrationId, deliver, list, history };
  }
  // A Graph resource is not a direct browser CDN source.
  const photo = {
    type: 'image',
    payload: { url: 'https://graph.facebook.com/123/photo' },
  };
  const directPhoto = {
    type: 'image',
    payload: { url: 'https://scontent.xx.fbcdn.net/photo?sig=temporary' },
  };

  it('captures media-only and mixed signed messages once with stable ordinals and no temporary references', async () => {
    const { deliver, history } = await shop();
    const message = {
      mid: 'gallery',
      attachments: [
        directPhoto,
        {
          type: 'audio',
          payload: { url: 'https://scontent.xx.fbcdn.net/audio' },
        },
      ],
    };
    for (const item of [
      message,
      message,
      { mid: 'caption', text: 'Receipt', attachments: [directPhoto] },
    ])
      expect((await deliver(item)).ok).toBe(true);
    const result = await history();
    expect(result.messages).toMatchObject([
      {
        text: null,
        type: 'image',
        attachments: [
          { kind: 'image', ordinal: 0, state: 'remote' },
          { kind: 'audio', ordinal: 1, state: 'remote' },
        ],
      },
      {
        text: 'Receipt',
        attachments: [{ kind: 'image', ordinal: 0, state: 'remote' }],
      },
    ]);
    expect(result.conversation.unreadCount).toBe(2);
    expect(JSON.stringify(result)).not.toMatch(
      /fbcdn|temporary|sourceUrl|storageKey|synthetic-token/
    );
  });

  async function withRestartedMedia(
    timeZone: string,
    check: (dispatch: DirectMessageMediaDispatch) => Promise<void>
  ) {
    // Restart with a different database session time zone on a dedicated connection.
    const url = new URL(dmDatabase!);
    url.searchParams.set('connection_limit', '1');
    const db = new PrismaClient({ datasourceUrl: url.href });
    let restart: InboxHarness | undefined;
    try {
      await db.$queryRaw`SELECT set_config('TimeZone', ${timeZone}, false)`;
      restart = await startInbox({
        providers: [
          ...providers,
          { provide: PrismaService, useValue: db },
          DirectMessageMediaRecovery,
        ],
      });
      await check(restart.app.get(DirectMessageMediaDispatch));
    } finally {
      await restart?.close();
      await db.$disconnect();
    }
  }

  it('restarts an interrupted dispatch across database time zones without exposing private details to Temporal', async () => {
    const { deliver, history } = await shop();
    const mid = 'new';
    workflow.start.mockRejectedValueOnce(Error('connection interrupted'));
    expect((await deliver({ mid, attachments: [photo] })).ok).toBe(true);
    const attachment = (await history()).messages[0].attachments[0];
    const job = [
      'directMessageMediaWorkflow',
      {
        taskQueue: 'main',
        workflowId: 'direct_message_media_' + attachment.id,
        args: [{ attachmentId: attachment.id }],
      },
    ];
    expect(workflow.start.mock.calls.at(-1)).toEqual(job);
    workflow.start.mockClear();
    await withRestartedMedia('America/Los_Angeles', async (dispatch) => {
      expect(workflow.start.mock.calls).toContainEqual(job);
      workflow.start.mockClear();
      await dispatch.recover();
      expect(workflow.start.mock.calls).toEqual([]);
    });
  });

  async function capture(login = 'facebook', source = photo) {
    const context = await shop(login);
    expect(
      (
        await context.deliver({
          mid: 'picture',
          text: 'Invoice',
          attachments: [source],
        })
      ).ok
    ).toBe(true);
    const initial = await context.history();
    const attachmentId = initial.messages[0].attachments[0].id;
    const transfer = () =>
      inbox.app
        .get(DirectMessageMediaActivity)
        .transferDirectMessageMedia({ attachmentId });
    const path =
      '/direct-messages/conversations/' +
      initial.conversation.id +
      '/messages/' +
      initial.messages[0].id +
      '/attachments/' +
      attachmentId +
      '?integrationId=' +
      context.integrationId;
    return { ...context, initial, attachmentId, path, transfer };
  }
  it('keeps a CDN preview owner-only and never proxies or stores a remote attachment', async () => {
    workflow.start.mockClear();
    const { owner, path, attachmentId, history, transfer } = await capture(
      'facebook',
      directPhoto
    );
    const other = await shop();
    expect(workflow.start).not.toHaveBeenCalled();
    expect((await other.owner.http(path + '&preview=1')).status).toBe(404);
    const response = await owner.http(path + '&preview=1');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ url: directPhoto.payload.url });
    expect(localFiles(attachmentId)).toEqual([]);
    const fetch = vi.fn().mockResolvedValue(new Response(png));
    vi.stubGlobal('fetch', fetch);
    expect((await owner.http(path)).status).toBe(404);
    expect((await owner.http(path + '&download=1')).status).toBe(404);
    expect(
      (await owner.http(path, { headers: { range: 'bytes=1-3' } })).status
    ).toBe(404);
    await transfer();
    expect(fetch).not.toHaveBeenCalled();
    expect((await history()).messages[0].attachments[0].state).toBe('remote');
    expect(localFiles(attachmentId)).toEqual([]);
  });

  it('enriches a URL-only webhook once and protects the recovered preview like its original', async () => {
    const { owner, deliver, history, initial, path, attachmentId } =
      await capture('facebook', directPhoto);
    const previewUrl = 'https://scontent.xx.fbcdn.net/preview?sig=private';
    const replay = {
      mid: 'picture',
      text: 'Invoice',
      attachments: {
        data: [
          {
            image_data: {
              url: directPhoto.payload.url + '2',
              preview_url: previewUrl,
              width: 540,
              height: 960,
            },
          },
        ],
      },
    };
    await deliver(replay);
    const updated = await history();
    const message = updated.messages[0];
    expect(message.version).not.toBe(initial.messages[0].version);
    expect(message.attachments).toMatchObject([
      {
        id: attachmentId,
        state: 'remote',
        hasPreview: true,
        width: 540,
        height: 960,
      },
    ]);
    expect(JSON.stringify(updated)).not.toMatch(
      /fbcdn|previewUrl|private|sourceUrl/
    );
    const other = await shop();
    expect((await other.owner.http(path + '&preview=1')).status).toBe(404);
    expect(await (await owner.http(path + '&preview=1')).json()).toEqual({
      url: directPhoto.payload.url,
      previewUrl,
    });
    await deliver(replay);
    expect((await history()).messages[0].version).toBe(message.version);
    expect(localFiles(attachmentId)).toEqual([]);
  });

  it('serves captured bytes only under an active parent including protected range reads and downloads', async () => {
    const { owner, history, path, transfer, initial, integrationId } =
      await capture();
    const other = await shop();
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
      requests.push(String(url));
      expect(new Headers(options.headers).has('authorization')).toBe(false);
      return new Response(png, { headers: { 'Content-type': 'image/png' } });
    });
    expect((await owner.http(path)).status).toBe(404);
    await transfer();
    await transfer();
    expect(requests).toEqual([photo.payload.url]);
    const updated = await history();
    const file = updated.messages[0].attachments[0];
    expect(file).toMatchObject({
      state: 'stored',
      mimeType: 'image/png',
      byteSize: png.length,
    });
    const delta = await owner.get(
      'conversations/changes?' +
        new URLSearchParams({
          integrationId,
          sinceVersion: initial.version,
          checkpoint: initial.checkpoint,
          conversationId: initial.conversation.id,
        })
    );
    expect(delta.messages[0].attachments).toEqual([file]);
    const preview = await owner.http(path);
    expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toContain('no-store');
    expect(preview.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(png);
    const range = { headers: { range: 'bytes=1-3' } };
    const part = await owner.http(path, range);
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 1-3/' + png.length);
    expect(Buffer.from(await part.arrayBuffer())).toEqual(png.subarray(1, 4));
    expect(
      (await owner.http(path, { headers: { range: 'bytes=10000-' } })).status
    ).toBe(416);
    expect(
      (await owner.http(path + '&download=1')).headers.get(
        'content-disposition'
      )
    ).toMatch(/^attachment;.*\.png/);
    expect((await other.owner.http(path, range)).status).toBe(404);
    expect(
      (
        await other.owner.http(
          path.replace(integrationId, other.integrationId),
          range
        )
      ).status
    ).toBe(404);
    expect(
      (await owner.http(path.replace(initial.messages[0].id, randomUUID())))
        .status
    ).toBe(404);
    expect(
      (await owner.http(path.replace(initial.conversation.id, randomUUID())))
        .status
    ).toBe(404);
    expect(await (await owner.http('/media')).json()).toMatchObject({
      results: [],
    });
    expect(existsSync(join(root, 'public'))).toBe(false);
  });

  it('keeps text and retries interrupted, mismatched and over-limit streams before accepting the exact byte limit', async () => {
    const { transfer, owner, path, history } = await capture();
    const chunk = Buffer.alloc(1024 * 1024);
    png.copy(chunk);
    function media(count: number, extra = false) {
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (count-- > 0) controller.enqueue(chunk);
            else {
              if (extra) controller.enqueue(new Uint8Array(1));
              controller.close();
            }
          },
        }),
        { headers: { 'Content-Type': 'image/png' } }
      );
    }
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(Error(photo.payload.url))
      .mockResolvedValueOnce(
        new Response(png, { headers: { 'Content-Type': 'image/jpeg' } })
      )
      .mockResolvedValueOnce(media(100, true))
      .mockResolvedValueOnce(media(100));
    vi.stubGlobal('fetch', fetch);
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(transfer()).rejects.toThrow(
        /^Attachment transfer interrupted$/
      );
      expect((await history()).messages).toMatchObject([
        { text: 'Invoice', attachments: [{ state: 'retryable' }] },
      ]);
      expect((await owner.http(path)).status).toBe(404);
    }
    await transfer();
    expect((await history()).messages[0].attachments[0]).toMatchObject({
      state: 'stored',
      byteSize: 104857600,
    });
  }, 20000);

  it.each([401, 403, 404, 410])(
    'ends a rejected Meta download (%s) without a Graph lookup or retry',
    async (status) => {
      const { transfer, history, attachmentId, owner, path } = await capture();
      const fetch = vi.fn().mockResolvedValue(new Response(null, { status }));
      vi.stubGlobal('fetch', fetch);
      await transfer();
      await transfer();
      expect((await history()).messages[0]).toMatchObject({
        text: 'Invoice',
        attachments: [{ state: 'sourceExpired' }],
      });
      expect((await owner.http(path)).status).toBe(404);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([photo.payload.url]);
      expect(localFiles(attachmentId)).toEqual([]);
    }
  );

  it('excludes Story assets, credentials and share links, coalesces a legacy sticker and captures Graph media', async () => {
    const { deliver, history } = await shop();
    const sticker = {
      type: 'sticker',
      payload: { ...photo.payload, sticker_id: 5 },
    };
    await deliver({
      mid: 'legacy',
      attachments: [sticker, { ...photo, payload: sticker.payload }],
    });
    await deliver({
      mid: 'history',
      attachments: {
        data: [
          { image_data: { url: photo.payload.url } },
          { video_data: { url: 'https://xx.fbcdn.net/clip' } },
          { file_url: 'https://xx.fbcdn.net/doc' },
          { type: 'share', payload: { url: 'https://www.facebook.com/post' } },
          { type: 'share', video_data: { url: 'https://xx.fbcdn.net/video' } },
          {
            type: 'image',
            payload: { url: 'https://xx.fbcdn.net/img?access_token=private' },
          },
          { type: 'image', payload: { url: 'https://localhost/img' } },
          {
            type: 'image',
            payload: { url: 'https://xx.fbcdn.net.example.com/photo' },
          },
          { type: 'story_mention', payload: { url: photo.payload.url } },
        ],
      },
    });
    expect(
      (await history()).messages.map((m: any) =>
        m.attachments.map((a: any) => a.kind)
      )
    ).toEqual([['image'], ['image', 'video', 'file', 'video']]);
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-insta');
    for (const login of ['instagram', 'instagram-standalone']) {
      const owner = await inbox.workspace();
      const accountId = String(Date.now());
      const integrationId = await owner.channel(accountId, login);
      const reply = {
        accountId,
        correspondentId: '444',
        occurredAt: new Date(),
      };
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: accountId,
            messaging: [
              {
                timestamp: +reply.occurredAt,
                sender: { id: reply.correspondentId },
                recipient: { id: accountId },
                message: {
                  mid: 'story',
                  text: 'story',
                  reply_to: { story: { id: '123', url: photo.payload.url } },
                  attachments: [photo],
                },
              },
            ],
          },
        ],
      };
      workflow.start.mockClear();
      const result = await inbox.deliver(
        payload,
        login,
        login === 'instagram' ? 'local-facebook' : 'local-insta'
      );
      expect(result.ok).toBe(true);
      // A later Graph-like redelivery can omit the Story information.
      // A known Story must not be promoted to an ordinary attachment.
      const replay = structuredClone(payload);
      Reflect.deleteProperty(replay.entry[0].messaging[0].message, 'reply_to');
      await inbox.deliver(
        replay,
        login,
        login === 'instagram' ? 'local-facebook' : 'local-insta'
      );
      const mention = {
        ...payload,
        entry: [
          {
            id: accountId,
            messaging: [
              {
                ...payload.entry[0].messaging[0],
                timestamp: +reply.occurredAt + 1,
                message: {
                  mid: 'mention',
                  text: 'mention',
                  attachments: [
                    { type: 'story_mention', payload: photo.payload },
                    photo,
                  ],
                },
              },
            ],
          },
        ],
      };
      expect(
        (
          await inbox.deliver(
            mention,
            login,
            login === 'instagram' ? 'local-facebook' : 'local-insta'
          )
        ).ok
      ).toBe(true);
      const { conversations } = await owner.get(
        'conversations?integrationId=' + integrationId
      );
      const timeline = await owner.get(
        'conversations/' +
          conversations[0].id +
          '/messages?integrationId=' +
          integrationId
      );
      expect(timeline.messages).toMatchObject([
        { text: 'story', attachments: [] },
        { text: 'mention', attachments: [] },
      ]);
      expect(
        workflow.start.mock.calls.filter(
          ([name]) => name === 'directMessageMediaWorkflow'
        )
      ).toHaveLength(0);
      expect(existsSync(join(root, 'public-dm', owner.organization.id))).toBe(
        false
      );
    }
  });

  function localFiles(id: string) {
    if (!existsSync(join(root, 'public-dm'))) return [];
    return readdirSync(join(root, 'public-dm'), { recursive: true })
      .map((name) => join(root, 'public-dm', String(name)))
      .filter((path) => path.endsWith('/' + id));
  }
  async function revoke(
    context: Awaited<ReturnType<typeof capture>>,
    trigger: string
  ) {
    const { owner, integrationId } = context;
    if (trigger === 'close') {
      await inbox.db.userOrganization.updateMany({
        where: {
          organizationId: owner.organization.id,
          userId: owner.member.id,
        },
        data: { role: 'SUPERADMIN' },
      });
    }
    workflow.start.mockClear();
    const result =
      trigger === 'close'
        ? await owner.http('/user/delete-account', { method: 'POST' })
        : await owner.http('/integrations', {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: integrationId }),
          });
    expect(result.ok).toBe(true);
    const [name, options] = workflow.start.mock.calls.find(
      ([name]) => name === 'directMessageDeletionWorkflow'
    )!;
    expect(name).toBeTruthy();
    return () =>
      inbox.app
        .get(DirectMessageDeletionActivity)
        .deleteDirectMessages(options.args[0]);
  }
  it.each(['unlink', 'close'])(
    'erases files before rows across interrupted %s and repeat, preserving the other workspace',
    async (trigger) => {
      const first = await capture(),
        other = await capture();
      vi.stubGlobal('fetch', async () => new Response(png));
      await first.transfer();
      await other.transfer();
      const [path] = localFiles(first.attachmentId);
      expect(path).toBeTruthy();
      const erase = await revoke(first, trigger);
      expect(
        (await first.owner.http(first.path, { headers: { range: 'bytes=0-' } }))
          .ok
      ).toBe(false);
      renameSync(path, path + '.backup');
      mkdirSync(path);
      await expect(erase()).rejects.toThrow('deletion interrupted');
      rmdirSync(path);
      renameSync(path + '.backup', path);
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
      try {
        expect((await erase()).conversations).toBe(1);
        expect((await erase()).conversations).toBe(0);
        expect(localFiles(first.attachmentId)).toEqual([]);
      } finally {
        vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
      }
      expect((await other.owner.http(other.path)).status).toBe(200);
    }
  );

  it('purges an already captured preview when Instagram identifies the Story, even after a failed removal and restart', async () => {
    try {
      const target = await capture('instagram');
      vi.stubGlobal('fetch', async () => new Response(png));
      await target.transfer();
      const [path] = localFiles(target.attachmentId);
      renameSync(path, path + '.backup');
      mkdirSync(path);
      const story = {
        mid: 'picture',
        reply_to: { story: { id: '123', url: photo.payload.url } },
      };
      expect((await target.deliver(story)).ok).toBe(true);
      expect((await target.owner.http(target.path)).status).toBe(404);
      expect((await target.history()).messages).toMatchObject([
        { attachments: [] },
      ]);
      await withRestartedMedia('Asia/Shanghai', async (dispatch) => {
        vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
        rmdirSync(path);
        renameSync(path + '.backup', path);
        await dispatch.recover();
      });
      expect(localFiles(target.attachmentId)).toEqual([]);
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
      await target.deliver({ mid: 'picture', attachments: [photo] });
      expect((await target.history()).messages).toMatchObject([
        { text: 'Invoice', story: { id: '123' }, attachments: [] },
      ]);
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    }
  });

  it('removes an in-flight preview as soon as its writer finishes after Story recognition', async () => {
    const target = await capture('instagram');
    let finish!: (response: Response) => void;
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
          ready();
        })
    );
    const transfer = target.transfer();
    await started;
    await target.deliver({
      mid: 'picture',
      reply_to: { story: { id: '123', url: photo.payload.url } },
    });
    finish(new Response(png));
    await transfer;
    expect(localFiles(target.attachmentId)).toEqual([]);
    expect((await target.history()).messages).toMatchObject([
      { story: { id: '123' }, attachments: [] },
    ]);
  });

  it('revokes access while a transfer is in flight and cannot resurrect the object after cleanup', async () => {
    const context = await capture();
    let started!: () => void;
    let complete!: (value: Response) => void;
    const begin = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve;
          started();
        })
    );
    const late = context.transfer();
    await begin;
    const erase = await revoke(context, 'unlink');
    expect((await context.owner.http(context.path)).ok).toBe(false);
    await expect(erase()).rejects.toThrow('deletion interrupted');
    complete(new Response(png));
    await late;
    // A released worker's one-minute delay must survive a restart in a later zone.
    workflow.start.mockClear();
    await withRestartedMedia('Asia/Shanghai', async () => {
      expect(workflow.start.mock.calls).toEqual([]);
    });
    expect((await erase()).conversations).toBe(1);
    await context.transfer();
    expect(localFiles(context.attachmentId)).toEqual([]);
  });

  it('reads an Azure DM byte range with account defaults and keeps blob URLs out of the inbox', async () => {
    const { owner, initial, path, transfer, history, attachmentId } =
      await capture();
    vi.stubGlobal('fetch', async () => new Response(png));
    const azure = azureInbox();
    try {
      await transfer();
      expect(azure.paths).toEqual([
        '/postiz/dev/dm/' +
          owner.organization.id +
          '/' +
          initial.conversation.id +
          '/' +
          attachmentId,
      ]);
      const response = await owner.http(path, {
        headers: { range: 'bytes=1-3' },
      });
      expect(response.status).toBe(206);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(
        png.subarray(1, 4)
      );
      expect(JSON.stringify(await history())).not.toMatch(
        /storageKey|blob\.core\.windows\.net/
      );
    } finally {
      azure.restore();
    }
  });

  it.each(['dev', 'uat'])(
    'protects the %s inbox API while complete Blob links stay readable until cleanup',
    async (environment) => {
      const origin = await startDirectBlobOrigin();
      const other = environment === 'dev' ? 'uat' : 'dev';
      const read = (name: string, base = environment) =>
        anonymous(origin.url + '/postiz/' + base + '/dm/' + name);
      vi.stubEnv('STORAGE_PROVIDER', 'azure');
      vi.stubEnv('AZURE_CONTAINER', 'postiz');
      vi.stubEnv('AZURE_BASEPATH', environment);
      vi.stubEnv(
        'AZURE_CONNECTIONURL',
        'DefaultEndpointsProtocol=https;AccountName=testaccount;AccountKey=' +
          Buffer.alloc(32, 1).toString('base64') +
          ';BlobEndpoint=' +
          origin.url
      );
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://inbox.example/api');
      vi.stubGlobal('fetch', async () => new Response(png));
      try {
        const target = await capture();
        const { owner, path, initial, attachmentId, integrationId } = target;
        const stranger = await inbox.workspace();
        const workspace = owner.organization.id;
        const conversation = initial.conversation.id;
        const attachment = [workspace, conversation, attachmentId].join('/');
        vi.stubEnv('AZURE_BASEPATH', other);
        const control = Buffer.from('different bytes');
        await writePrivateUpload(privateMediaStore(attachment), control);
        vi.stubEnv('AZURE_BASEPATH', environment);
        await target.transfer();
        const response = await owner.http(path);
        expect(response.status).toBe(200);
        expect(Buffer.from(await response.arrayBuffer()).equals(png)).toBe(
          true
        );
        expect((await stranger.http(path)).status).toBe(404);
        expect(
          (await owner.http(path.replace(conversation, randomUUID()))).status
        ).toBe(404);
        expect(
          JSON.stringify(await target.history()).includes(origin.url)
        ).toBe(false);

        const image = new Blob([new Uint8Array(png)], { type: 'image/png' });
        const draft = new FormData();
        draft.set('file', image, 'image.png');
        const query = '?integrationId=' + integrationId;
        const upload = await owner.http(
          '/direct-messages/conversations/' + conversation + '/uploads' + query,
          { method: 'POST', body: draft }
        );
        expect(upload.status).toBe(201);
        const { uploadId } = await upload.json();
        const card = new FormData();
        card.set(
          'template',
          JSON.stringify({
            name: 'Cover',
            type: 'generic',
            content: { title: 'Photo' },
          })
        );
        card.set('image', image, 'cover.png');
        const saved = await owner.http('/direct-messages/templates' + query, {
          method: 'POST',
          body: card,
        });
        expect(saved.status).toBe(201);
        const { content } = await saved.json();
        const filename = new URL(content.imageUrl).pathname.split('/').pop();
        expect(filename).toMatch(/^[a-f0-9-]{36}\.png$/);

        const erase = await revoke(target, 'unlink');
        expect((await owner.http(path)).ok).toBe(false);
        const files = [
          attachment,
          [workspace, conversation, uploadId].join('/'),
          [workspace, integrationId, 'templates', filename].join('/'),
        ];
        for (const key of files) {
          const direct = await read(key);
          expect(direct.status).toBe(200);
          expect(Buffer.from(await direct.arrayBuffer()).equals(png)).toBe(
            true
          );
        }
        await erase();
        for (const key of files) expect((await read(key)).status).toBe(404);
        const sibling = await read(attachment, other);
        expect(Buffer.from(await sibling.arrayBuffer()).equals(control)).toBe(
          true
        );
      } finally {
        vi.stubEnv('STORAGE_PROVIDER', undefined);
        vi.stubEnv('AZURE_CONTAINER', undefined);
        vi.stubEnv('AZURE_BASEPATH', undefined);
        vi.stubEnv('AZURE_CONNECTIONURL', undefined);
        vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
        vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', undefined);
        vi.unstubAllGlobals();
        await origin.close();
      }
    },
    30000
  );

  it.each(['unlink', 'membership', 'session'] as const)(
    'serves private R2 bytes only while authorized and closes a stalled stream after %s revocation',
    async (scope) => {
      const context = await capture();
      vi.stubGlobal('fetch', async () => new Response(png));
      vi.stubEnv('STORAGE_PROVIDER', 'other');
      await expect(context.transfer()).rejects.toThrow('interrupted');
      expect((await context.owner.http(context.path)).status).toBe(404);
      vi.stubEnv('STORAGE_PROVIDER', 'cloudflare');
      vi.stubEnv('CLOUDFLARE_BUCKETNAME', 'publish');
      vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'local');
      vi.stubEnv('CLOUDFLARE_REGION', 'auto');
      vi.stubEnv('CLOUDFLARE_ACCESS_KEY', 'example');
      vi.stubEnv('CLOUDFLARE_SECRET_ACCESS_KEY', 'example');
      const commands: any[] = [];
      const send = vi
        .spyOn(S3Client.prototype, 'send')
        .mockImplementation((async (command: any) => {
          commands.push(command.input);
          return command instanceof GetObjectCommand
            ? { Body: Readable.from([png]) }
            : { ETag: 'test' };
        }) as any);
      try {
        await context.transfer();
        expect(commands[0].Bucket).toBe('publish-dm');
        expect(commands[0].ACL).toBeUndefined();
        const preview = await context.owner.http(context.path);
        expect(Buffer.from(await preview.arrayBuffer())).toEqual(png);
        expect(commands[1].Bucket).toBe('publish-dm');
        // A storage call can stall before opening, or between any two chunks.
        if (scope === 'session') {
          let next!: () => void;
          const wait = new Promise<void>((resolve) => {
            next = resolve;
          });
          const source = Readable.from(
            (async function* () {
              yield png.subarray(0, 8);
              await wait;
              yield png.subarray(8);
            })()
          );
          send.mockResolvedValueOnce({ Body: source } as never);
          const response = await context.owner.http(context.path);
          const reader = response.body!.getReader();
          expect(Buffer.from((await reader.read()).value!)).toEqual(
            png.subarray(0, 8)
          );
          await inbox.db.user.update({
            where: { id: context.owner.member.id },
            data: { sessionsValidAfter: new Date(Date.now() + 60000) },
          });
          next();
          await expect(reader.read()).rejects.toThrow();
          expect(source.destroyed).toBe(true);
          return;
        }
        let wake!: () => void;
        let release!: (value: any) => void;
        const started = new Promise<void>((resolve) => {
          wake = resolve;
        });
        send.mockImplementationOnce(
          (async () =>
            new Promise((resolve) => {
              release = resolve;
              wake();
            })) as any
        );
        const stalled = context.owner.http(context.path, {
          headers: { range: 'bytes=0-' },
        });
        await started;
        const erase =
          scope === 'unlink' ? await revoke(context, 'unlink') : null;
        if (!erase) {
          await inbox.db.userOrganization.updateMany({
            where: {
              organizationId: context.owner.organization.id,
              userId: context.owner.member.id,
            },
            data: { disabled: true },
          });
        }
        const source = Readable.from([png]);
        release({ Body: source });
        expect((await stalled).status).toBe(404);
        expect(source.destroyed).toBe(true);
        if (erase) await erase();
        else expect((await context.owner.http(context.path)).status).toBe(403);
        expect(commands.at(-1).Bucket).toBe('publish-dm');
      } finally {
        send.mockRestore();
        vi.stubEnv('STORAGE_PROVIDER', 'local');
      }
    }
  );

  it('fills missing attachments once when a caption arrives before Graph media without re-counting the message', async () => {
    const { history, deliver } = await shop();
    const mid = 'same-message';
    await deliver({ mid, text: 'Yearbook' });
    const first = await history();
    await Promise.all([
      deliver({ mid, attachments: [photo] }),
      deliver({ mid, attachments: [photo] }),
    ]);
    const later = await history();
    expect(later.messages).toMatchObject([
      {
        id: first.messages[0].id,
        text: 'Yearbook',
        attachments: [{ kind: 'image' }],
      },
    ]);
    expect(BigInt(later.messages[0].version)).toBeGreaterThan(
      BigInt(first.version)
    );
    expect(later.conversation.unreadCount).toBe(1);
  });

  it('removes only the verified person’s files and preserves a sibling conversation on the same channel', async () => {
    const context = await capture();
    const { owner, accountId, integrationId } = context;
    vi.stubGlobal('fetch', async () => new Response(png));
    await context.transfer();
    await inbox.deliver({
      object: 'page',
      entry: [
        {
          id: accountId,
          messaging: [
            {
              sender: { id: '445' },
              recipient: { id: accountId },
              timestamp: Date.now(),
              message: { mid: 'other-photo', attachments: [photo] },
            },
          ],
        },
      ],
    });
    const other = (await context.list()).conversations.find(
      (item: any) => item.correspondentId === '445'
    );
    const otherHistory = await owner.get(
      'conversations/' + other.id + '/messages?integrationId=' + integrationId
    );
    const attachmentId = otherHistory.messages[0].attachments[0].id;
    await inbox.app
      .get(DirectMessageMediaActivity)
      .transferDirectMessageMedia({ attachmentId });
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://example.test/api');
    const fields = {
      issued_at: Math.floor(Date.now() / 1000),
      user_id: 'owner',
      page_id: accountId,
      psid: '444',
    };
    workflow.start.mockClear();
    const submit = () =>
      owner.http(
        '/public/privacy/facebook/data-deletion',
        signedMetaRequest(fields)
      );
    const callback = await submit();
    expect(callback.status).toBe(200);
    expect(await (await submit()).json()).toEqual(await callback.json());
    expect((await owner.http(context.path)).ok).toBe(false);
    const [, request] = workflow.start.mock.calls.find(
      ([name]) => name === 'directMessageDeletionWorkflow'
    )!;
    const erase = () =>
      inbox.app
        .get(DirectMessageDeletionActivity)
        .deleteDirectMessages(request.args[0]);
    expect((await erase()).conversations).toBe(1);
    expect((await erase()).conversations).toBe(0);
    expect(localFiles(context.attachmentId)).toEqual([]);
    expect(localFiles(attachmentId)).toHaveLength(1);
    expect((await context.list()).conversations).toMatchObject([
      { id: other.id },
    ]);
    expect((await owner.http(context.path)).status).toBe(404);
  });

  describe('retention', () => {
    const setting = 'DIRECT_MESSAGES_MEDIA_RETENTION_DAYS';
    const day = 86_400_000;
    const now = Date.now();
    const receipt = async (id: string, age: number) =>
      inbox.db.directMessageAttachment.update({
        where: { id },
        data: { receivedAt: new Date(now - age) },
      });

    afterEach(() => {
      vi.useRealTimers();
      vi.stubEnv(setting, undefined);
      vi.stubEnv('RUN_CRON', undefined);
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    });

    const address = process.env.DIRECT_MESSAGES_TEST_TEMPORAL;
    async function runWorkflow(name: string, args: unknown[]) {
      if (!address || !/^127\.0\.0\.1:\d+$/.test(address))
        throw Error('Use a disposable local Temporal server');
      const { Connection, Client } = await import('@temporalio/client');
      const { NativeConnection, Worker } = await import('@temporalio/worker');
      const namespace = 'inbox-' + randomUUID();
      const connection = await Connection.connect({ address });
      const native = await NativeConnection.connect({ address });
      try {
        await connection.workflowService.registerNamespace({
          namespace,
          workflowExecutionRetentionPeriod: { seconds: 86400 },
        });
        const client = new Client({ connection, namespace });
        const deletion = inbox.app.get(DirectMessageDeletionActivity);
        const media = inbox.app.get(DirectMessageMediaActivity);
        const worker = await Worker.create({
          namespace,
          taskQueue: 'main',
          connection: native,
          workflowsPath: join(
            process.cwd(),
            'apps/orchestrator/src/workflows/index.ts'
          ),
          activities: {
            deleteDirectMessages: deletion.deleteDirectMessages.bind(deletion),
            transferDirectMessageMedia:
              media.transferDirectMessageMedia.bind(media),
            expireDirectMessageMedia:
              media.expireDirectMessageMedia.bind(media),
          },
        });
        await worker.runUntil(() =>
          client.workflow.execute(name, {
            workflowId: randomUUID(),
            taskQueue: 'main',
            workflowExecutionTimeout: '15 seconds',
            args,
          })
        );
      } finally {
        await native.close();
        await connection.close();
      }
    }

    it.runIf(address)(
      'removes a private file through the Temporal deletion workflow with intake off',
      async () => {
        const file = await capture();
        vi.stubGlobal('fetch', async () => new Response(png));
        await file.transfer();
        expect(localFiles(file.attachmentId)).toHaveLength(1);
        await revoke(file, 'unlink');
        const [name, options] = workflow.start.mock.calls.find(
          ([name]) => name === 'directMessageDeletionWorkflow'
        )!;
        vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
        await runWorkflow(name, options.args);
        expect(localFiles(file.attachmentId)).toEqual([]);
      },
      60000
    );

    it.runIf(address).each(['transfer', 'retention'])(
      'changes protected file availability through the Temporal media %s workflow',
      async (operation) => {
        const file = await capture();
        vi.stubGlobal('fetch', async () => new Response(png));
        if (operation === 'transfer') {
          expect((await file.owner.http(file.path)).status).toBe(404);
          await runWorkflow('directMessageMediaWorkflow', [
            { attachmentId: file.attachmentId },
          ]);
          expect((await file.owner.http(file.path)).status).toBe(200);
        } else {
          await file.transfer();
          expect(localFiles(file.attachmentId)).toHaveLength(1);
          await receipt(file.attachmentId, 3 * day);
          vi.stubEnv('RUN_CRON', '1');
          vi.stubEnv(setting, '2');
          await runWorkflow('directMessageRetentionWorkflow', []);
          expect(localFiles(file.attachmentId)).toEqual([]);
          expect((await file.owner.http(file.path)).status).toBe(404);
        }
      },
      60000
    );

    it('expires protected access at the receipt cutoff before a sweep, keeping text and the distinct source-loss reason', async () => {
      const file = await capture();
      const lost = await capture();
      vi.stubGlobal('fetch', async () => new Response(png));
      await file.transfer();
      vi.stubGlobal('fetch', async () => new Response(null, { status: 410 }));
      await lost.transfer();
      vi.useFakeTimers({ toFake: ['Date'], now });
      await receipt(file.attachmentId, day);
      await receipt(lost.attachmentId, day);
      for (const disabled of [undefined, '0', '-1', '1.5', '1day']) {
        vi.stubEnv(setting, disabled);
        expect((await file.owner.http(file.path)).status).toBe(200);
      }
      vi.stubEnv(setting, '1');
      vi.setSystemTime(now - 1);
      expect((await file.owner.http(file.path)).status).toBe(200);
      expect(
        (await file.history()).messages[0].attachments[0].retentionExpiresAt
      ).toBe(now);
      vi.setSystemTime(now);
      expect((await file.owner.http(file.path)).status).toBe(404);
      expect(
        (await file.owner.http(file.path, { headers: { range: 'bytes=0-' } }))
          .status
      ).toBe(404);
      expect((await file.owner.http(file.path + '&download=1')).status).toBe(
        404
      );
      expect((await file.history()).messages).toMatchObject([
        {
          text: 'Invoice',
          occurredAt: file.initial.messages[0].occurredAt,
          attachments: [{ state: 'retentionExpired' }],
        },
      ]);
      expect((await lost.history()).messages[0].attachments).toMatchObject([
        { state: 'sourceExpired' },
      ]);
    });

    const sweep = () =>
      inbox.app.get(DirectMessageMediaActivity).expireDirectMessageMedia();

    it('rechecks cron and retention settings and deletes once with change recovery even if intake is off', async () => {
      const target = await capture();
      const recent = await capture();
      vi.stubGlobal('fetch', async () => new Response(png));
      await target.transfer();
      await recent.transfer();
      const before = await target.history();
      vi.useFakeTimers({ toFake: ['Date'], now });
      await receipt(target.attachmentId, 2 * day);
      await receipt(recent.attachmentId, 2 * day - 1);
      vi.stubEnv('RUN_CRON', '1');
      expect(await sweep()).toMatchObject({ outcome: 'disabled' });
      vi.stubEnv(setting, '0');
      expect(await sweep()).toMatchObject({ outcome: 'disabled' });
      vi.stubEnv(setting, '2');
      vi.stubEnv('RUN_CRON', 'false');
      expect(await sweep()).toMatchObject({ outcome: 'disabled' });
      expect(localFiles(target.attachmentId)).toHaveLength(1);
      vi.stubEnv('RUN_CRON', '1');
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
      // The sweep is global, including older receipts from other suites.
      // Check this pair's exact cutoff and the idempotent second sweep.
      const first = await sweep();
      expect(first.outcome).toBe('complete');
      expect(first.count).toBeGreaterThan(0);
      expect(localFiles(target.attachmentId)).toEqual([]);
      expect(localFiles(recent.attachmentId)).toHaveLength(1);
      expect(await sweep()).toMatchObject({ outcome: 'complete', count: 0 });
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
      vi.stubEnv(setting, '0');
      expect((await target.owner.http(target.path)).status).toBe(404);
      const delta = await target.owner.get(
        'conversations/changes?' +
          new URLSearchParams({
            integrationId: target.integrationId,
            sinceVersion: before.version,
            checkpoint: before.checkpoint,
            conversationId: before.conversation.id,
          })
      );
      expect(delta.messages).toMatchObject([
        {
          id: before.messages[0].id,
          text: 'Invoice',
          attachments: [{ id: target.attachmentId, state: 'retentionExpired' }],
        },
      ]);
      expect((await recent.owner.http(recent.path)).status).toBe(200);
    });

    it('resumes interrupted object removal without restoring access or reacquiring a replayed file', async () => {
      const target = await capture();
      const origin = vi.fn(async () => new Response(png));
      vi.stubGlobal('fetch', origin);
      await target.transfer();
      vi.useFakeTimers({ toFake: ['Date'], now });
      await receipt(target.attachmentId, 3 * day);
      const [path] = localFiles(target.attachmentId);
      vi.stubEnv('RUN_CRON', '1');
      vi.stubEnv(setting, '3');
      renameSync(path, path + '.backup');
      mkdirSync(path);
      await expect(sweep()).rejects.toThrow(
        /^Direct message retention interrupted$/
      );
      rmdirSync(path);
      renameSync(path + '.backup', path);
      vi.stubEnv(setting, '0');
      expect((await target.owner.http(target.path)).status).toBe(404);
      await target.deliver({ mid: 'picture', attachments: [photo] });
      await target.transfer();
      expect(origin).toHaveBeenCalledTimes(1);
      expect((await target.history()).messages).toMatchObject([
        { text: 'Invoice', attachments: [{ state: 'retentionExpired' }] },
      ]);
      vi.stubEnv(setting, '3');
      await sweep();
      expect(localFiles(target.attachmentId)).toEqual([]);
    });

    it('never renews or downloads a pending source once the receipt cutoff passes', async () => {
      const target = await capture();
      vi.useFakeTimers({ toFake: ['Date'], now });
      vi.stubEnv(setting, '4');
      await receipt(target.attachmentId, 4 * day);
      const origin = vi.fn(async () => new Response(png));
      vi.stubGlobal('fetch', origin);
      await target.transfer();
      expect(origin).not.toHaveBeenCalled();
      expect((await target.history()).messages[0].attachments).toMatchObject([
        { state: 'retentionExpired' },
      ]);
    });

    it.each([false, true])(
      'does not resurrect a transfer finishing across expiry (swept %s)',
      async (swept) => {
        const target = await capture();
        vi.useFakeTimers({ toFake: ['Date'], now: now - 1 });
        vi.stubEnv('RUN_CRON', '1');
        vi.stubEnv(setting, '5');
        await receipt(target.attachmentId, 5 * day);
        const started = Promise.withResolvers<void>();
        const response = Promise.withResolvers<Response>();
        vi.stubGlobal('fetch', () => {
          started.resolve();
          return response.promise;
        });
        const late = target.transfer();
        await started.promise;
        vi.setSystemTime(now);
        if (swept) {
          await sweep();
          vi.stubEnv(setting, '0');
        }
        response.resolve(new Response(png));
        await late;
        vi.stubEnv(setting, '0');
        expect((await target.owner.http(target.path)).status).toBe(404);
        expect((await target.history()).messages[0].attachments).toMatchObject([
          { state: 'retentionExpired' },
        ]);
        expect(localFiles(target.attachmentId)).toEqual([]);
      }
    );

    it('pages a backlog sharing the same server receipt time with no gap or repeat', async () => {
      const { deliver, history } = await shop();
      vi.useFakeTimers({ toFake: ['Date'], now: now - 7 * day });
      const message = {
        mid: 'backlog',
        attachments: Array(26).fill(directPhoto),
      };
      expect((await deliver(message)).ok).toBe(true);
      vi.stubEnv('RUN_CRON', '1');
      vi.stubEnv(setting, '7');
      vi.setSystemTime(now - 1);
      expect(await sweep()).toMatchObject({ count: 0, outcome: 'complete' });
      vi.setSystemTime(now);
      expect(await sweep()).toMatchObject({ count: 25, outcome: 'continue' });
      expect(await sweep()).toMatchObject({ count: 1, outcome: 'complete' });
      expect(await sweep()).toMatchObject({ count: 0, outcome: 'complete' });
      vi.stubEnv(setting, '0');
      expect((await deliver(message)).ok).toBe(true);
      expect((await history()).messages).toMatchObject([
        { attachments: Array(26).fill({ state: 'retentionExpired' }) },
      ]);
    });

    it('hands a late transfer to concurrent unlink and retention cleanup without waiting for the lease to time out', async () => {
      const target = await capture();
      const other = await capture();
      vi.stubGlobal('fetch', async () => new Response(png));
      await other.transfer();
      vi.useFakeTimers({ toFake: ['Date'], now: now - 1 });
      vi.stubEnv('RUN_CRON', '1');
      vi.stubEnv(setting, '8');
      await receipt(target.attachmentId, 8 * day);
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<Response>();
      vi.stubGlobal('fetch', () => {
        started.resolve();
        return response.promise;
      });
      const late = target.transfer();
      await started.promise;
      vi.setSystemTime(now);
      await sweep();
      const erase = await revoke(target, 'unlink');
      await expect(erase()).rejects.toThrow('deletion interrupted');
      response.resolve(new Response(png));
      await late;
      const [result] = await Promise.all([erase(), sweep()]);
      expect(result.conversations).toBe(1);
      expect((await erase()).conversations).toBe(0);
      expect(localFiles(target.attachmentId)).toEqual([]);
      expect((await other.owner.http(other.path)).status).toBe(200);
    });
  });
});
