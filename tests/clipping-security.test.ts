import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { storageMock, ingestMock, clipperMock, redisMock } = vi.hoisted(() => ({
  storageMock: {
    signDownloadUrl: vi.fn(),
    signUploadUrl: vi.fn(),
    publicUrl: vi.fn(),
    writeFile: vi.fn(),
    readFile: vi.fn(),
    removeFile: vi.fn(),
    isStoredUrl: vi.fn(() => false),
  },
  ingestMock: {
    submit: vi.fn(),
    status: vi.fn(),
  },
  clipperMock: {
    submit: vi.fn(),
    status: vi.fn(),
  },
  redisMock: {
    set: vi.fn(),
    del: vi.fn(),
    get: vi.fn(),
  },
}));

vi.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: {
    processorEnabled: () => false,
    createStorage: () => storageMock,
    createProcessor: () => null,
    createIngestProcessor: () => ingestMock,
    createClipProcessor: () => clipperMock,
  },
}));

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: redisMock,
}));

import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import {
  ClippingService,
  ClippingStop,
} from '@gitroom/nestjs-libraries/database/prisma/clipping/clipping.service';

const ONLY_LIBRARY_VIDEOS =
  'Only videos from your media library can be clipped, upload the video first and use the url of the uploaded file';
const validUuid = '550e8400-e29b-41d4-a716-446655440000';

describe('Media getMediaByPath and ClippingService security (S-F-5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storageMock.signDownloadUrl = vi.fn(
      async (key: string) => `https://signed.example.test/get/${key}`
    );
    storageMock.signUploadUrl = vi.fn(
      async (key: string) => `https://signed.example.test/put/${key}`
    );
    storageMock.readFile = vi.fn(async () =>
      JSON.stringify({ version: 1, language: 'en', origin: 'transcribed', word_level: true, segments: [], words: [] })
    );
    storageMock.isStoredUrl = vi.fn(() => false);
    ingestMock.submit = vi.fn().mockResolvedValue('job-ingest-1');
    clipperMock.submit = vi.fn().mockResolvedValue('job-clip-1');
    redisMock.set = vi.fn().mockResolvedValue('OK');
    redisMock.del = vi.fn().mockResolvedValue(1);
    delete process.env.STRIPE_PUBLISHABLE_KEY;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const makeHarness = () => {
    const mediaRow = {
      id: 'media-1',
      name: `r2-${validUuid}.mp4`,
      originalName: 'Merchant Demo.mp4',
      path: `https://legacy-r2.example.com/r2-${validUuid}.mp4`,
      thumbnail: 'https://legacy-r2.example.com/thumb.jpg',
      status: 'ready',
    };
    const prismaMedia = {
      model: {
        media: {
          findFirst: vi.fn().mockResolvedValue(mediaRow),
        },
      },
    };
    const mediaRepo = new MediaRepository(prismaMedia as any);
    const mediaService = new MediaService(
      mediaRepo,
      {} as any,
      {} as any,
      {} as any,
      { client: { getRawClient: () => null } } as any
    );

    const clippingRepo = {
      getRunningClippings: vi.fn().mockResolvedValue([]),
      countClippingsSince: vi.fn().mockResolvedValue(0),
      createClipping: vi.fn().mockResolvedValue({
        id: 'clip-job-1',
        status: 'analysing',
      }),
      updateClipping: vi.fn().mockResolvedValue({
        id: 'clip-job-1',
        status: 'failed',
      }),
      getClippingById: vi.fn(),
    };
    const workflowStart = vi.fn().mockResolvedValue(undefined);
    const temporal = {
      client: { getRawClient: () => ({ workflow: { start: workflowStart } }) },
    };
    const service = new ClippingService(
      clippingRepo as any,
      {} as any,
      {} as any,
      { getIntegrationById: vi.fn() } as any,
      {} as any,
      mediaService,
      {} as any,
      {} as any,
      temporal as any
    );

    return { prismaMedia, mediaRepo, mediaService, clippingRepo, workflowStart, service, mediaRow };
  };

  it('rejects external URLs, foreign orgs, non-videos, processing rows, and malformed/colliding keys with 400', async () => {
    const { prismaMedia, service, workflowStart } = makeHarness();
    const org = { id: 'org-a', isTrailing: false } as any;

    // External URLs and foreign orgs (not returned by getMediaByPath)
    prismaMedia.model.media.findFirst.mockResolvedValue(null);
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      `https://foreign.example.com/r2-${validUuid}.mp4`,
    ]) {
      await expect(service.startClipping(org, { url })).rejects.toMatchObject({
        status: 400,
        message: ONLY_LIBRARY_VIDEOS,
      });
    }

    // Non-video extensions rejected even if DB had a row
    prismaMedia.model.media.findFirst.mockResolvedValue({
      id: 'm-img',
      name: 'AbCdEf1234.png',
      originalName: 'pic.png',
      path: 'https://legacy.example.com/AbCdEf1234.png',
      thumbnail: null,
      status: 'ready',
    });
    for (const url of [
      'https://legacy.example.com/AbCdEf1234.png',
      'https://legacy.example.com/AbCdEf1234.jpg',
      'https://legacy.example.com/AbCdEf1234.mp4.exe',
    ]) {
      await expect(service.startClipping(org, { url })).rejects.toMatchObject({
        status: 400,
        message: ONLY_LIBRARY_VIDEOS,
      });
    }

    // Processing video rejected with 400
    prismaMedia.model.media.findFirst.mockResolvedValueOnce({
      id: 'm-proc',
      name: `r2-${validUuid}.mp4`,
      originalName: 'raw.mp4',
      path: `https://legacy.example.com/r2-${validUuid}.mp4`,
      thumbnail: null,
      status: 'processing',
    });
    await expect(
      service.startClipping(org, {
        url: `https://legacy.example.com/r2-${validUuid}.mp4`,
      })
    ).rejects.toMatchObject({
      status: 400,
      message: 'This video is still being processed, try again when it is ready',
    });

    // Spoofed/traversal/non-matching bare object keys rejected EVEN IF DB contains the row
    const badKeyUrls = [
      'https://evil.example.com/custom-name.mp4',
      'https://evil.example.com/video.mp4',
      `https://evil.example.com/../r2-${validUuid}.mp4`,
      `https://evil.example.com/folder%2fr2-${validUuid}.mp4`,
      `https://evil.example.com/folder\\r2-${validUuid}.mp4`,
      `https://evil.example.com/clip-${validUuid}-source.mp4`,
      `https://evil.example.com/r2-${validUuid}.mp4?x=1`,
      `https://evil.example.com/r2-${validUuid}.mp4#frag`,
      `https://user:pass@evil.example.com/r2-${validUuid}.mp4`,
      `https://evil.example.com/..`,
      `https://evil.example.com/a/b/AbCdEf1234.mp4`,
      `https://evil.example.com/bad$prefix/r2-${validUuid}.mp4`,
    ];
    for (const url of badKeyUrls) {
      prismaMedia.model.media.findFirst.mockResolvedValue({
        id: 'm-spoof',
        name: 'spoof.mp4',
        originalName: 'spoof.mp4',
        path: url,
        thumbnail: null,
        status: 'ready',
      });
      await expect(service.startClipping(org, { url })).rejects.toMatchObject({
        status: 400,
        message: ONLY_LIBRARY_VIDEOS,
      });
    }

    expect(workflowStart).not.toHaveBeenCalled();
    expect(storageMock.signDownloadUrl).not.toHaveBeenCalled();
  });

  it('accepts valid legacy-domain media library records without isStoredUrl, starts clippingWorkflowV2, and validates signSource on submitAnalyse/submitRender', async () => {
    const { prismaMedia, clippingRepo, workflowStart, service } = makeHarness();
    const org = { id: 'org-a', isTrailing: false } as any;

    const validLegacyUrls = [
      `https://legacy-r2.example.com/r2-${validUuid}.mp4`,
      `https://legacy-r2.example.com//r2-${validUuid}.mp4`,
      `https://legacy-r2.example.com/r2-${validUuid}.mov`,
      'https://legacy-r2.example.com/AbCdEf1234.mp4',
      'https://legacy-r2.example.com/AbCdEf12345678901234.mov',
      `https://legacy-r2.example.com/clip-${validUuid}.mp4`,
      `https://legacy-r2.example.com/bucket/r2-${validUuid}.mp4`,
    ];

    for (const url of validLegacyUrls) {
      const key = url.split('/').pop()!;
      prismaMedia.model.media.findFirst.mockResolvedValueOnce({
        id: 'm-ok',
        name: key,
        originalName: 'Saved Video.mp4',
        path: url,
        thumbnail: 'https://legacy-r2.example.com/thumb.jpg',
        status: 'ready',
      });
      const result = await service.startClipping(org, { url });
      expect(result).toEqual({ id: 'clip-job-1' });
      expect(storageMock.isStoredUrl).not.toHaveBeenCalled();
      expect(clippingRepo.createClipping).toHaveBeenLastCalledWith(
        'org-a',
        url,
        'Saved Video.mp4',
        'https://legacy-r2.example.com/thumb.jpg',
        5,
        'blur',
        []
      );
      expect(workflowStart).toHaveBeenLastCalledWith(
        'clippingWorkflowV2',
        expect.objectContaining({
          workflowId: 'clipping_clip-job-1',
          taskQueue: 'main',
          args: [{ clippingId: 'clip-job-1' }],
        })
      );
    }

    // submitAnalyse sends via: 'direct' with bare key signed
    const goodUrl = validLegacyUrls[0];
    clippingRepo.getClippingById.mockResolvedValueOnce({
      id: 'clip-job-1',
      organizationId: 'org-a',
      url: goodUrl,
      fit: 'blur',
      clips: [],
    });
    prismaMedia.model.media.findFirst.mockResolvedValueOnce({
      id: 'm-ok',
      name: `r2-${validUuid}.mp4`,
      originalName: 'Saved Video.mp4',
      path: goodUrl,
      thumbnail: null,
      status: 'ready',
    });
    await expect(service.submitAnalyse('clip-job-1')).resolves.toBe(
      'job-ingest-1'
    );
    expect(storageMock.signDownloadUrl).toHaveBeenCalledWith(
      `r2-${validUuid}.mp4`
    );
    expect(ingestMock.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'ingest',
        source: {
          url: `https://signed.example.test/get/r2-${validUuid}.mp4`,
          via: 'direct',
        },
      })
    );

    // submitRender rejects a tampered/legacy bad key stored in DB with ClippingStop
    storageMock.signDownloadUrl.mockClear();
    clippingRepo.getClippingById.mockResolvedValueOnce({
      id: 'clip-bad-1',
      organizationId: 'org-a',
      url: `https://evil.example.com/..%2fr2-${validUuid}.mp4`,
      fit: 'blur',
      clips: [{ id: 'c1', status: 'pending', start: 0, end: 15 }],
    });
    await expect(service.submitRender('clip-bad-1')).rejects.toBeInstanceOf(
      ClippingStop
    );
    expect(storageMock.signDownloadUrl).not.toHaveBeenCalled();
    expect(clipperMock.submit).not.toHaveBeenCalled();

    // submitRender re-verifies org-scoped non-deleted Media row before presigning
    clippingRepo.getClippingById.mockResolvedValueOnce({
      id: 'clip-deleted-1',
      organizationId: 'org-a',
      url: goodUrl,
      fit: 'blur',
      clips: [{ id: 'c1', status: 'pending', start: 0, end: 15 }],
    });
    prismaMedia.model.media.findFirst.mockResolvedValueOnce(null);
    await expect(service.submitRender('clip-deleted-1')).rejects.toBeInstanceOf(
      ClippingStop
    );
    expect(storageMock.signDownloadUrl).not.toHaveBeenCalled();
    expect(clipperMock.submit).not.toHaveBeenCalled();

    // submitRender succeeds when Media row is still owned and active
    clippingRepo.getClippingById.mockResolvedValueOnce({
      id: 'clip-job-1',
      organizationId: 'org-a',
      url: goodUrl,
      fit: 'blur',
      clips: [{ id: 'c1', status: 'pending', start: 0, end: 15 }],
    });
    prismaMedia.model.media.findFirst.mockResolvedValueOnce({
      id: 'm-ok',
      name: `r2-${validUuid}.mp4`,
      originalName: 'Saved Video.mp4',
      path: goodUrl,
      thumbnail: null,
      status: 'ready',
    });
    await expect(service.submitRender('clip-job-1')).resolves.toBe(
      'job-clip-1'
    );
    expect(storageMock.signDownloadUrl).toHaveBeenCalledWith(
      `r2-${validUuid}.mp4`
    );

    // v1 submitClipFetch always stops with ClippingStop
    await expect(service.submitClipFetch('c1')).rejects.toBeInstanceOf(
      ClippingStop
    );
  });

  it('returns 503 when storage has no presigning methods (Azure Blob Storage)', async () => {
    const { service } = makeHarness();
    storageMock.signDownloadUrl = undefined as any;
    storageMock.signUploadUrl = undefined as any;

    await expect(
      service.startClipping(
        { id: 'org-a', isTrailing: false } as any,
        { url: `https://acct.blob.core.windows.net/org-a/r2-${validUuid}.mp4` }
      )
    ).rejects.toMatchObject({
      status: 503,
      message: 'Clipping is not available',
    });
  });
});
