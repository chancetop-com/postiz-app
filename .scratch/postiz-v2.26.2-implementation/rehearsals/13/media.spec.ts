import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Worker } from '@temporalio/worker';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import {
  PrismaService,
  PrismaRepository,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { BrowserOccurrenceRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-occurrence.repository';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { startAzureMediaStorage } from '../../../../tests/azure-media-storage.fixture';

const orgId = randomUUID();
const nativeFetch = globalThis.fetch;
let app: INestApplication;
let api: string;
let db: PrismaService;
let publisher: PostActivity;
let blob: Awaited<ReturnType<typeof startAzureMediaStorage>>;
let png: Buffer;
const video = readFileSync(new URL('narrated-slide.mp4', import.meta.url));
const name = 'historical-narration.mp4';

beforeAll(async () => {
  const dbUrl = new URL(process.env.DATABASE_URL!);
  if (dbUrl.hostname !== '127.0.0.1' || dbUrl.pathname !== '/postiz_v2262_13') {
    throw new Error(
      'This rehearsal requires the dedicated loopback postiz_v2262_13 database.'
    );
  }
  blob = await startAzureMediaStorage();
  png = await sharp({
    create: { width: 4, height: 4, channels: 3, background: 'blue' },
  })
    .png()
    .toBuffer();
  const module = await Test.createTestingModule({
    controllers: [PublicIntegrationsController],
    providers: [
      PrismaService,
      PrismaRepository,
      MediaRepository,
      MediaService,
      PostsRepository,
      PostsService,
      IntegrationService,
      IntegrationRepository,
      IntegrationManager,
      EncryptionService,
      BrowserOccurrenceRepository,
      PostActivity,
    ],
  })
    .useMocker(() => ({}))
    .compile();
  db = module.get(PrismaService);
  publisher = module.get(PostActivity);
  app = module.createNestApplication({ logger: ['error'] });
  app.use((req: any, _res: any, next: () => void) => {
    req.org = { id: orgId };
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  await app.listen(0, '127.0.0.1');
  api = (await app.getUrl()) + '/public/v1';
  await db.organization.create({
    data: { id: orgId, name: 'Synthetic media rehearsal' },
  });
}, 30_000);

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  if (db) {
    await db.post.deleteMany({ where: { organizationId: orgId } });
    await db.media.deleteMany({ where: { organizationId: orgId } });
    await db.integration.deleteMany({ where: { organizationId: orgId } });
    await db.organization.deleteMany({ where: { id: orgId } });
  }
  await app?.close();
  await blob?.close();
  vi.unstubAllEnvs();
});

async function seedChannel(providerIdentifier: string) {
  return db.integration.create({
    data: {
      organizationId: orgId,
      name: 'Merchant',
      internalId: providerIdentifier + '-account-13',
      providerIdentifier,
      type: 'social',
      token: 'synthetic-token',
    },
  });
}

async function calendar(date: Date) {
  const params = new URLSearchParams({
    startDate: new Date(date.getTime() - 60000).toISOString(),
    endDate: new Date(date.getTime() + 60000).toISOString(),
  });
  const response = await nativeFetch(api + '/posts?' + params);
  expect(response.status).toBe(200);
  return (await response.json()).posts;
}

it('reads both historical media assets and publishes the selected replacement with one persisted Mastodon receipt', async () => {
  const channel = await seedChannel('mastodon');
  const assets = [];
  for (const [fileName, type, bytes] of [
    ['original.png', 'image/png', png],
    [name, 'video/mp4', video],
  ] as const) {
    const key = '/postiz/dev/' + orgId + '/' + fileName;
    blob.committed.set(key, { parts: [bytes], type });
    assets.push(
      await db.media.create({
        data: {
          organizationId: orgId,
          name: fileName,
          path: blob.origin + key,
          type: type.split('/')[0],
        },
      })
    );
  }
  const media = await nativeFetch(api + '/media');
  expect(media.status).toBe(200);
  const { results } = await media.json();
  expect(results).toHaveLength(2);
  for (const { path, id, name: fileName } of results) {
    const status = await nativeFetch(api + '/media/' + id + '/status');
    expect(await status.json()).toMatchObject({ id, path, status: 'ready' });
    const file = await nativeFetch(path);
    expect(file.status).toBe(200);
    const bytes = Buffer.from(await file.arrayBuffer());
    if (fileName === name) {
      expect(bytes).toEqual(video);
      const codecs = JSON.parse(
        execFileSync(
          'ffprobe',
          [
            '-v',
            'error',
            '-show_entries',
            'stream=codec_name',
            '-of',
            'json',
            'pipe:0',
          ],
          { input: bytes, encoding: 'utf8' }
        )
      );
      expect(codecs.streams).toEqual([
        { codec_name: 'h264' },
        { codec_name: 'aac' },
      ]);
    } else {
      expect(await sharp(bytes).metadata()).toMatchObject({
        format: 'png',
        width: 4,
        height: 4,
      });
    }
  }

  const instance = 'https://mastodon.example.invalid';
  vi.stubEnv('MASTODON_URL', instance);
  const files: Buffer[] = [];
  const creates: string[][] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.origin === blob.origin)
      return nativeFetch(input, { headers: init?.headers });
    if (url.origin !== instance)
      throw new Error('Unexpected provider ' + url.origin);
    if (url.pathname === '/api/v2/media') {
      const form = await new Request(input, init).formData();
      files.push(Buffer.from(await (form.get('file') as File).arrayBuffer()));
      return Response.json({ id: 'accepted-video' }, { status: 202 });
    }
    if (url.pathname === '/api/v1/media/accepted-video')
      return Response.json({ id: 'accepted-video' });
    if (url.pathname === '/api/v1/statuses') {
      const form = await new Request(input, init).formData();
      creates.push(form.getAll('media_ids[]').map(String));
      return Response.json({ id: 'receipt-13' });
    }
    throw new Error('Unexpected Mastodon request ' + url.pathname);
  });

  const temporal = await TestWorkflowEnvironment.createLocal({
    server: {
      executable: { type: 'existing-path', path: process.env.TEMPORAL_CLI! },
    },
  });
  try {
    const worker = await Worker.create({
      taskQueue: 'media-13',
      connection: temporal.nativeConnection,
      workflowsPath: resolve('apps/orchestrator/src/workflows/index.ts'),
      activities: {
        getPost: publisher.getPost.bind(publisher),
        getPostsList: publisher.getPostsList.bind(publisher),
        getIntegrationById: publisher.getIntegrationById.bind(publisher),
        postSocialPending: publisher.postSocialPending.bind(publisher),
        checkPostStatus: publisher.checkPostStatus.bind(publisher),
        finalizePost: publisher.finalizePost.bind(publisher),
        updatePost: publisher.updatePost.bind(publisher),
        changeState: publisher.changeState.bind(publisher),
        inAppNotification: async () => {},
        sendWebhooks: async () => {},
        internalPlugs: async () => [],
        globalPlugs: async () => [],
      },
    });
    await worker.runUntil(async () => {
      const due = new Date(Date.now() + 8000);
      due.setUTCMilliseconds(678);
      const post = await db.post.create({
        data: {
          organizationId: orgId,
          integrationId: channel.id,
          content: 'Historical recurring post',
          group: randomUUID(),
          settings: '{}',
          publishDate: due,
          intervalInDays: 7,
          image: JSON.stringify([{ id: assets[0].id, path: assets[0].path }]),
        },
      });
      const handle = await temporal.client.workflow.start('postWorkflowV112', {
        workflowId: 'post_' + post.id,
        taskQueue: 'media-13',
        args: [
          { taskQueue: 'media-13', organizationId: orgId, postId: post.id },
        ],
      });
      try {
        const replacement = results.find(
          (asset: { name: string }) => asset.name === name
        );
        const edited = await nativeFetch(
          api + '/posts/' + post.id + '/attachments',
          {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              attachments: [{ id: replacement.id, path: replacement.path }],
            }),
          }
        );
        expect(edited.status).toBe(200);
        expect(await edited.json()).toMatchObject({
          postId: post.id,
          publishDate: due.toISOString(),
        });
        expect(creates).toHaveLength(0);
        await expect
          .poll(
            async () =>
              (
                await calendar(due)
              ).find((p: { id: string }) => p.id === post.id),
            { timeout: 45000, interval: 250 }
          )
          .toMatchObject({
            id: post.id,
            intervalInDays: 7,
            publishDate: due.toISOString(),
            state: 'PUBLISHED',
            releaseId: 'receipt-13',
            releaseURL: instance + '/statuses/receipt-13',
          });
        expect(files).toEqual([video]);
        expect(creates).toEqual([['accepted-video']]);
      } finally {
        await handle.terminate(
          'End synthetic recurrence after first publication'
        );
      }
    });
  } finally {
    await temporal.teardown();
  }
}, 100_000);

it('loads a historical Instagram draft and sends the saved disclosure, collaborators and location to its feed container', async () => {
  const channel = await seedChannel('instagram');
  const date = new Date();
  const draft = await db.post.create({
    data: {
      organizationId: orgId,
      integrationId: channel.id,
      content: 'Historical Instagram caption',
      group: randomUUID(),
      publishDate: date,
      state: 'DRAFT',
      image: '[]',
      settings: JSON.stringify({
        post_type: 'post',
        is_ai_generated: true,
        collaborators: [{ label: '@local_artist' }],
        location: { id: '103001', name: 'Studio' },
      }),
    },
  });
  const loaded = (await calendar(date)).find(
    (p: { id: string }) => p.id === draft.id
  );
  expect(loaded.state).toBe('DRAFT');
  const settings = JSON.parse(loaded.settings);
  expect(settings).toMatchObject({
    made_with_ai: true,
    collaborators: [{ label: '@local_artist' }],
    location: { id: '103001' },
  });
  const urls: URL[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (
      url.hostname !== 'graph.facebook.com' ||
      !url.pathname.endsWith('/media') ||
      init?.method !== 'POST'
    ) {
      throw new Error('Unexpected Graph request');
    }
    urls.push(url);
    return Response.json({ id: 'draft-container' });
  });
  await new InstagramProvider().postPending(
    channel.internalId,
    channel.token,
    [
      {
        id: draft.id,
        message: draft.content,
        settings,
        media: [{ path: blob.origin + '/postiz/dev/draft.png' }],
      },
    ],
    channel
  );
  expect(urls).toHaveLength(1);
  expect(urls[0].searchParams.get('is_ai_generated')).toBe('true');
  expect(urls[0].searchParams.get('location_id')).toBe('103001');
  expect(JSON.parse(urls[0].searchParams.get('collaborators')!)).toEqual([
    'local_artist',
  ]);
});
