import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { resolve } from 'node:path';
import { VideoActivity } from '@gitroom/orchestrator/activities/video.activity';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GenerateImageTool } from '@gitroom/nestjs-libraries/chat/tools/generate.image.tool';
import {
  PrismaRepository,
  type PrismaService,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { startAzureMediaStorage } from './azure-media-storage.fixture';
import {
  chargesOnSavedMedia,
  databaseCreditService,
} from './media-credit.fixture';

const databaseUrl = process.env.AZURE_CONFIRM_TEST_DATABASE_URL;
describe.runIf(databaseUrl)(
  'generated media on PostgreSQL with Stripe disabled',
  () => {
    const db = new PrismaClient({ datasourceUrl: databaseUrl });
    const org = randomUUID();
    const other = randomUUID();
    const keys = new Map([
      ['first-key', org],
      ['second-key', other],
    ]);
    const creditService = databaseCreditService(db);
    let storage: Awaited<ReturnType<typeof startAzureMediaStorage>>;
    let app: INestApplication;
    let media: MediaService;
    let repository: MediaRepository;
    let temporal: Client | undefined;
    let baseUrl: string;
    let png: Buffer;
    const imageGenerator = {
      generatePromptForPicture: async (s: string) => 'Illustrate: ' + s,
      generateImage: async () => png.toString('base64'),
    };

    beforeAll(async () => {
      vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');
      vi.stubEnv('STRIPE_SECRET_KEY', '');
      storage = await startAzureMediaStorage();
      const { MediaController } = await import(
        '@gitroom/backend/api/routes/media.controller'
      );
      png = await sharp({
        create: { width: 2, height: 1, channels: 3, background: '#123456' },
      })
        .png()
        .toBuffer();
      const video = await readFile(
        new URL('./fixtures/blue-frame.mp4', import.meta.url)
      );
      await db.organization.createMany({
        data: [org, other].map((id) => ({ id, name: 'Media credit fixture' })),
      });
      repository = new MediaRepository(
        new PrismaRepository(db as PrismaService)
      );
      media = new MediaService(
        repository,
        imageGenerator as any,
        creditService,
        {
          getVideoByName: () => ({
            available: true,
            trial: true,
            instance: {
              processAndValidate: async () => {},
              process: async () =>
                'data:video/mp4;base64,' + video.toString('base64'),
            },
          }),
        } as any,
        { client: { getRawClient: () => temporal } } as never
      );
      const testingModule = await Test.createTestingModule({
        controllers: [MediaController],
        providers: [
          { provide: MediaService, useValue: media },
          { provide: SubscriptionService, useValue: creditService },
        ],
      }).compile();
      app = testingModule.createNestApplication({ logger: false });
      app.use((req, res, next) => {
        const id = keys.get(req.headers.authorization);
        if (!id) return res.sendStatus(401);
        req.org = {
          id,
          subscription: {
            subscriptionTier: 'TEAM',
            createdAt: new Date(2025, 0, 1),
          },
        };
        next();
      });
      await app.listen(0, '127.0.0.1');
      baseUrl = await app.getUrl();
    }, 30000);

    afterAll(async () => {
      await app?.close();
      await storage?.close();
      const where = { organizationId: { in: [org, other] } };
      await db.credits.deleteMany({ where });
      await db.media.deleteMany({ where });
      await db.organization.deleteMany({ where: { id: where.organizationId } });
      await db.$disconnect();
      vi.unstubAllEnvs();
    });

    async function post(
      path: string,
      body: Record<string, unknown> | FormData,
      authorization = 'first-key'
    ) {
      const multipart = body instanceof FormData;
      const response = await fetch(baseUrl + '/media/' + path, {
        method: 'POST',
        headers: {
          authorization,
          ...(!multipart && { 'content-type': 'application/json' }),
        },
        body: multipart ? body : JSON.stringify(body),
      });
      expect(response.status).toBe(201);
      return response.json();
    }

    async function upload(
      bytes: Buffer,
      creditId?: string,
      authorization?: string
    ) {
      const data = new FormData();
      data.set(
        'file',
        new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
        'canvas.png'
      );
      if (creditId) data.set('creditIds', creditId);
      return post('upload-simple', data, authorization);
    }

    async function savedBytes(
      saved: { id: string; path: string },
      owner = org
    ) {
      expect(
        await db.media.findUniqueOrThrow({ where: { id: saved.id } })
      ).toMatchObject({
        organizationId: owner,
        path: saved.path,
        status: 'ready',
      });
      expect(
        saved.path.startsWith(storage.origin + '/postiz/dev/' + owner + '/')
      ).toBe(true);
      const response = await fetch(saved.path);
      expect(response.status).toBe(200);
      return Buffer.from(await response.arrayBuffer());
    }

    async function decodeImage(bytes: Buffer) {
      const { data, info } = await sharp(bytes)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(info).toMatchObject({ width: 2, height: 1, channels: 3 });
      expect([...data]).toEqual([18, 52, 86, 18, 52, 86]);
    }

    it('decodes the designer PNG and associates its charge with the first save by its own organization', async () => {
      const { output, creditId } = await post('generate-image', {
        prompt: 'Blue tile',
      });
      expect(output).toMatch(/^data:image\/png;base64,/);
      expect(creditId).toEqual(expect.any(String));
      const bytes = Buffer.from(output.split(',')[1], 'base64');
      await decodeImage(bytes);
      const charge = () =>
        db.credits.findUniqueOrThrow({ where: { id: creditId } });
      expect(await charge()).toMatchObject({
        organizationId: org,
        source: 'design_editor',
        type: 'ai_images',
        credits: 1,
        mediaId: null,
      });
      const wrongOrg = await upload(bytes, creditId, 'second-key');
      await decodeImage(await savedBytes(wrongOrg, other));
      expect((await charge()).mediaId).toBeNull();
      const first = await upload(bytes, creditId);
      await decodeImage(await savedBytes(first));
      expect((await charge()).mediaId).toBe(first.id);
      const second = await upload(bytes, creditId);
      expect(second.id).not.toBe(first.id);
      expect(await chargesOnSavedMedia(db, first.id)).toMatchObject([
        {
          id: creditId,
          organizationId: org,
          mediaOwner: org,
          source: 'design_editor',
        },
      ]);
    });

    it('records zero charges for an ordinary multipart upload', async () => {
      const before = await db.credits.count({
        where: { organizationId: other },
      });
      const saved = await upload(png, undefined, 'second-key');
      await decodeImage(await savedBytes(saved, other));
      expect(await db.credits.count({ where: { organizationId: other } })).toBe(
        before
      );
    });

    it('stores a decodable prompt-generated image with its charge', async () => {
      const saved = await post('generate-image-with-prompt', {
        prompt: 'Blue tile',
      });
      await decodeImage(await savedBytes(saved));
      expect(await chargesOnSavedMedia(db, saved.id)).toMatchObject([
        {
          organizationId: org,
          mediaOwner: org,
          credits: 1,
          type: 'ai_images',
          source: null,
        },
      ]);
    });

    it('stores a decodable image and its charge in the MCP authentication context', async () => {
      const generate = new GenerateImageTool(media).run();
      const result = await generate.execute!({ prompt: 'Blue tile' }, {
        mcp: { extra: { authInfo: { id: other } } },
        requestContext: new Map(),
      } as any);
      expect(result).toEqual({
        id: expect.any(String),
        path: expect.any(String),
      });
      const saved = result as { id: string; path: string };
      await decodeImage(await savedBytes(saved, other));
      expect(await chargesOnSavedMedia(db, saved.id)).toMatchObject([
        {
          organizationId: other,
          mediaOwner: other,
          credits: 1,
          type: 'ai_images',
          source: null,
        },
      ]);
    });

    it.each(['HTTP image', 'MCP image', 'HTTP video'])(
      'recovers a failed final credit write for %s with no supplied request key',
      async (entry) => {
        // A PostgreSQL trigger makes the actual association statement fail.
        const fixture = 'generation_' + randomUUID().replaceAll('-', '');
        const prompt = fixture;
        const generate = async () => {
          if (entry === 'MCP image') {
            return new GenerateImageTool(media).run().execute!({ prompt }, {
              agent: { toolCallId: randomUUID() },
              mcp: { extra: { authInfo: { id: org } } },
              requestContext: new Map(),
            } as any);
          }
          const isVideo = entry === 'HTTP video';
          const response = await fetch(
            baseUrl +
              '/media/' +
              (isVideo ? 'generate-video' : 'generate-image-with-prompt'),
            {
              method: 'POST',
              headers: {
                authorization: 'first-key',
                'content-type': 'application/json',
              },
              body: JSON.stringify(
                isVideo
                  ? {
                      type: 'fixture',
                      output: 'horizontal',
                      customParams: { prompt },
                    }
                  : { prompt }
              ),
            }
          );
          return response.ok
            ? response.json()
            : { error: await response.text() };
        };
        const where = { organizationId: org };
        const before = await db.credits.count({ where });
        const blobs = storage.committed.size;
        await db.$executeRawUnsafe(`CREATE FUNCTION "${fixture}"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'fault linking generated asset'; END; $$`);
        try {
          await db.$executeRawUnsafe(`CREATE TRIGGER "${fixture}" BEFORE UPDATE OF "mediaId" ON "Credits"
            FOR EACH ROW WHEN (NEW."organizationId" = '${org}' AND NEW."mediaId" IS NOT NULL) EXECUTE FUNCTION "${fixture}"()`);
          const failed = await generate();
          expect(failed.error).toBeTruthy();
          expect(failed.error).not.toMatch(/credit was not used/i);
          expect(await db.credits.count({ where })).toBe(before + 1);
          expect(storage.committed.size).toBe(blobs + 1);
        } finally {
          await db.$executeRawUnsafe(
            `DROP TRIGGER IF EXISTS "${fixture}" ON "Credits"`
          );
          await db.$executeRawUnsafe(`DROP FUNCTION "${fixture}"()`);
        }
        const saved = await generate();
        expect(await chargesOnSavedMedia(db, saved.id)).toHaveLength(1);
        expect(await db.credits.count({ where })).toBe(before + 1);
        expect(storage.committed.size).toBe(blobs + 1);
        expect((await generate()).id).not.toBe(saved.id);
        expect(await db.credits.count({ where })).toBe(before + 2);
      }
    );

    it('joins a replayed image request to its original credit after two keyed submissions overlap', async () => {
      const key = randomUUID();
      let finish!: (value: string) => void;
      const generator = vi
        .spyOn(imageGenerator, 'generateImage')
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = resolve;
            })
        );
      const issue = () =>
        fetch(baseUrl + '/media/generate-image-with-prompt', {
          method: 'POST',
          headers: {
            authorization: 'first-key',
            'content-type': 'application/json',
            'idempotency-key': key,
          },
          body: JSON.stringify({ prompt: 'Keyed request' }),
        });
      const before = await db.credits.count({ where: { organizationId: org } });
      try {
        const first = issue();
        await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
        expect((await issue()).status).toBe(409);
        finish(png.toString('base64'));
        const saved = await (await first).json();
        expect((await (await issue()).json()).id).toBe(saved.id);
        expect(generator).toHaveBeenCalledTimes(1);
        expect(await db.credits.count({ where: { organizationId: org } })).toBe(
          before + 1
        );
      } finally {
        finish?.(png.toString('base64'));
        generator.mockRestore();
      }
    });

    it('returns the saved response when the final transaction loses its acknowledgement', async () => {
      const finish = repository.finishGeneratedMedia.bind(repository);
      const fault = vi
        .spyOn(repository, 'finishGeneratedMedia')
        .mockImplementationOnce(async (...args) => {
          await finish(...args);
          throw new Error('Connection closed after commit');
        });
      try {
        const saved = await post('generate-image-with-prompt', {
          prompt: randomUUID(),
        });
        expect(await chargesOnSavedMedia(db, saved.id)).toHaveLength(1);
      } finally {
        fault.mockRestore();
      }
    });

    it('reclaims a stale keyless reservation and prevents the former worker from refunding its successor', async () => {
      const prompt = randomUUID();
      const send = () =>
        fetch(baseUrl + '/media/generate-image-with-prompt', {
          method: 'POST',
          headers: {
            authorization: 'first-key',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ prompt }),
        });
      let rejectOld!: (reason: Error) => void;
      let finishNew!: (value: string) => void;
      const generate = vi
        .spyOn(imageGenerator, 'generateImage')
        .mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              rejectOld = reject;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishNew = resolve;
            })
        );
      const where = { organizationId: org };
      const before = await db.credits.count({ where });
      try {
        const old = send();
        await vi.waitFor(() => expect(rejectOld).toBeTypeOf('function'));
        const reservation = await db.credits.findFirstOrThrow({
          where,
          orderBy: { createdAt: 'desc' },
        });
        await db.credits.update({
          where: { id: reservation.id },
          data: { updatedAt: new Date(Date.now() - 3 * 3600000) },
        });
        const retry = send();
        await vi.waitFor(() => expect(finishNew).toBeTypeOf('function'));
        rejectOld(new Error('Previous worker failed'));
        expect((await old).ok).toBe(false);
        expect(await db.credits.count({ where })).toBe(before + 1);
        finishNew(png.toString('base64'));
        const saved = await (await retry).json();
        expect(await chargesOnSavedMedia(db, saved.id)).toMatchObject([
          { id: reservation.id },
        ]);
      } finally {
        rejectOld?.(new Error('Fixture cleanup'));
        finishNew?.(png.toString('base64'));
        generate.mockRestore();
      }
    });
    it.runIf(process.env.BROWSER_TRACER_TEMPORAL)(
      'resumes a failed video job with its last reserved credit and returns its completed job on replay',
      async () => {
        const address = process.env.BROWSER_TRACER_TEMPORAL!;
        const connection = await Connection.connect({ address });
        const native = await NativeConnection.connect({ address });
        const namespace = 'media-credit-' + randomUUID();
        const fixture = 'video_' + randomUUID().replaceAll('-', '');
        const account = {
          id: other,
          subscription: {
            subscriptionTier: 'TEAM',
            createdAt: new Date(2025, 0, 1),
          },
        } as any;
        const remaining = (
          await creditService.checkCredits(account, 'ai_videos')
        ).credits;
        await db.credits.create({
          data: {
            organizationId: other,
            credits: remaining - 1,
            type: 'ai_videos',
          },
        });
        try {
          await connection.workflowService.registerNamespace({
            namespace,
            workflowExecutionRetentionPeriod: { seconds: 86400 },
          });
          await connection.operatorService.addSearchAttributes({
            namespace,
            searchAttributes: { organizationId: 1 },
          });
          temporal = new Client({ connection, namespace });
          // Registration can finish before the new namespace recognizes the
          // attribute. Probe visibility without starting or retrying a job.
          await vi.waitFor(
            () => temporal!.workflow.count("organizationId = 'probe'"),
            { timeout: 20000, interval: 250 }
          );
          const activity = new VideoActivity(media, {
            getOrgByIdWithSubscription: async () => account,
          } as never);
          const worker = await Worker.create({
            connection: native,
            namespace,
            taskQueue: 'main',
            workflowsPath: resolve(
              'apps/orchestrator/src/workflows/generate.video.workflow.ts'
            ),
            activities: {
              generateVideo: activity.generateVideo.bind(activity),
            },
          });
          await db.$executeRawUnsafe(`CREATE FUNCTION "${fixture}"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'fault linking generated video'; END; $$`);
          await db.$executeRawUnsafe(`CREATE TRIGGER "${fixture}" BEFORE UPDATE OF "mediaId" ON "Credits"
          FOR EACH ROW WHEN (NEW."organizationId" = '${other}') EXECUTE FUNCTION "${fixture}"()`);
          await worker.runUntil(async () => {
            const body = {
              type: 'fixture',
              output: 'horizontal',
              customParams: {},
            } as const;
            const start = () =>
              media.startGenerateVideo(account, body, fixture);
            const blobs = storage.committed.size;
            const { jobId } = await start();
            await vi.waitFor(
              async () =>
                expect(
                  await db.media.count({
                    where: { organizationId: other, status: 'processing' },
                  })
                ).toBe(1),
              { timeout: 10000 }
            );
            expect(
              (await creditService.checkCredits(account, 'ai_videos')).credits
            ).toBe(0);
            expect((await start()).jobId).toBe(jobId);
            await expect(
              temporal!.workflow.getHandle(jobId).result()
            ).rejects.toThrow();
            await db.$executeRawUnsafe(
              `DROP TRIGGER "${fixture}" ON "Credits"`
            );
            expect((await start()).jobId).toBe(jobId);
            const saved = await temporal!.workflow.getHandle(jobId).result();
            expect(await chargesOnSavedMedia(db, saved.id)).toHaveLength(1);
            expect((await start()).jobId).toBe(jobId);
            expect(storage.committed.size).toBe(blobs + 1);
          });
        } finally {
          temporal = undefined;
          await db.$executeRawUnsafe(
            `DROP TRIGGER IF EXISTS "${fixture}" ON "Credits"`
          );
          await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${fixture}"()`);
          await native.close();
          await connection.close();
        }
      },
      90000
    );

    it('decodes a saved video frame and records the associated video charge', async () => {
      const saved = await post('generate-video', {
        type: 'fixture',
        output: 'horizontal',
        customParams: {},
      });
      const bytes = await savedBytes(saved);
      const rgb = execFileSync(
        'ffmpeg',
        [
          '-loglevel',
          'error',
          '-i',
          'pipe:0',
          '-frames:v',
          '1',
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          'pipe:1',
        ],
        { input: bytes }
      );
      expect(rgb.length).toBe(16 * 16 * 3);
      expect(rgb[2]).toBeGreaterThan(240);
      expect(await chargesOnSavedMedia(db, saved.id)).toMatchObject([
        {
          organizationId: org,
          mediaOwner: org,
          credits: 1,
          type: 'ai_videos',
          source: null,
        },
      ]);
    });
  }
);
