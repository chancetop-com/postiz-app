import 'reflect-metadata';
import {
  BadRequestException,
  type INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const { s3Send, getSignedUrlMock, fileTypeFromBufferMock } = vi.hoisted(
  () => ({
    s3Send: vi.fn(),
    getSignedUrlMock: vi.fn(),
    fileTypeFromBufferMock: vi.fn(),
  })
);

vi.mock('@aws-sdk/client-s3', () => {
  class BaseCommand {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  }
  return {
    S3Client: class {
      send = s3Send;
    },
    UploadPartCommand: class extends BaseCommand {
      command = 'UploadPartCommand';
    },
    ListPartsCommand: class extends BaseCommand {
      command = 'ListPartsCommand';
    },
    CreateMultipartUploadCommand: class extends BaseCommand {
      command = 'CreateMultipartUploadCommand';
    },
    CompleteMultipartUploadCommand: class extends BaseCommand {
      command = 'CompleteMultipartUploadCommand';
    },
    AbortMultipartUploadCommand: class extends BaseCommand {
      command = 'AbortMultipartUploadCommand';
    },
    PutObjectCommand: class extends BaseCommand {
      command = 'PutObjectCommand';
    },
    GetObjectCommand: class extends BaseCommand {
      command = 'GetObjectCommand';
    },
    DeleteObjectCommand: class extends BaseCommand {
      command = 'DeleteObjectCommand';
    },
  };
});

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => getSignedUrlMock(...args),
}));

vi.mock('file-type', () => ({
  fileTypeFromBuffer: (...args: unknown[]) => fileTypeFromBufferMock(...args),
}));

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {
    get: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
    rpush: vi.fn(),
    lrange: vi.fn(),
    expire: vi.fn(),
  },
}));

vi.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: {
    processorEnabled: () => false,
    createStorage: () => ({ isStoredUrl: () => false }),
    createProcessor: () => null,
  },
}));

import {
  completeMultipartUpload,
  prepareUploadParts,
  signMultipartUploadId,
  signPart,
  verifyMultipartUploadId,
} from '@gitroom/nestjs-libraries/upload/r2.uploader';
import { MediaController } from '@gitroom/backend/api/routes/media.controller';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

const validKey = 'r2-550e8400-e29b-41d4-a716-446655440000.mp4';
const rawUploadId = 'raw-upload-session-123';
const validParts = [{ PartNumber: 1, ETag: '"etag-1"' }];

describe('R2 multipart security (S-27-2, S-28-2, D16)', () => {
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalBucketUrl = process.env.CLOUDFLARE_BUCKET_URL;

  beforeAll(() => {
    process.env.JWT_SECRET = 'test-r2-hmac-secret';
    process.env.CLOUDFLARE_BUCKET_URL = 'https://media.example.test';
  });

  afterAll(() => {
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
    if (originalBucketUrl === undefined)
      delete process.env.CLOUDFLARE_BUCKET_URL;
    else process.env.CLOUDFLARE_BUCKET_URL = originalBucketUrl;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    getSignedUrlMock.mockImplementation(
      async (_client: unknown, cmd: { input: { PartNumber: number } }) =>
        `https://r2.example.test/part-${cmd.input.PartNumber}`
    );
    fileTypeFromBufferMock.mockResolvedValue({ mime: 'video/mp4', ext: 'mp4' });
  });

  const makeService = () => {
    const repo = {
      getMediaStatus: vi.fn().mockResolvedValue(null),
      saveFile: vi.fn().mockResolvedValue({
        id: 'media-1',
        name: validKey,
        path: `https://media.example.test/${validKey}`,
        status: 'ready',
      }),
    };
    const temporal = {
      client: { getRawClient: () => null },
    };
    const service = new MediaService(
      repo as any,
      {} as any,
      {} as any,
      {} as any,
      temporal as any
    );
    return { service, repo };
  };

  it('keeps stateless HMAC r2-<uuid>.<ext> ownership without Redis and rejects cross-org or 20-char keys with 404', async () => {
    const { service } = makeService();
    s3Send.mockResolvedValueOnce({ UploadId: rawUploadId });

    const created = await service.r2UploadOperation(
      'org-a',
      'create-multipart-upload',
      { file: { name: 'clip.mp4' }, fileHash: 'hash-1' }
    );
    expect(created.key).toMatch(
      /^r2-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/
    );
    expect(created.uploadId).toContain(`.${rawUploadId}`);
    expect(ioRedis.set).not.toHaveBeenCalled();

    expect(verifyMultipartUploadId('org-a', created.key, created.uploadId)).toBe(
      rawUploadId
    );
    expect(() =>
      verifyMultipartUploadId('org-b', created.key, created.uploadId)
    ).toThrow(NotFoundException);

    const twentyCharKey = 'AbCdEfGhIjKlMnOpQrSt.mp4';
    const forgedToken = signMultipartUploadId(
      'org-a',
      twentyCharKey,
      rawUploadId
    );
    expect(() =>
      verifyMultipartUploadId('org-a', twentyCharKey, forgedToken)
    ).toThrow(NotFoundException);

    for (const [endpoint, body] of [
      [
        'prepare-upload-parts',
        {
          partData: {
            key: created.key,
            uploadId: created.uploadId,
            parts: [{ number: 1 }],
          },
        },
      ],
      [
        'sign-part',
        { key: created.key, uploadId: created.uploadId, partNumber: 1 },
      ],
      ['list-parts', { key: created.key, uploadId: created.uploadId }],
      [
        'abort-multipart-upload',
        { key: created.key, uploadId: created.uploadId },
      ],
    ] as const) {
      await expect(
        service.r2UploadOperation('org-b', endpoint, body)
      ).rejects.toBeInstanceOf(NotFoundException);
    }

    await expect(
      service.completeR2Upload('org-b', {
        key: created.key,
        uploadId: created.uploadId,
        parts: validParts,
      })
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.r2UploadOperation('org-a', 'sign-part', {})
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.r2UploadOperation('org-a', 'save-media', { name: 'evil.mp4' })
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s3Send).toHaveBeenCalledTimes(1);
    expect(getSignedUrlMock).not.toHaveBeenCalled();
  });

  it('rejects invalid parts arrays and out-of-range/non-integer part numbers on prepareUploadParts and signPart with 400', async () => {
    const { service } = makeService();
    const token = signMultipartUploadId('org-a', validKey, rawUploadId);

    const badPartsLists: unknown[] = [
      undefined,
      null,
      'not-an-array',
      { number: 1 },
      [null],
      ['bad'],
      [{}],
      [{ number: 0 }],
      [{ number: -1 }],
      [{ number: 10001 }],
      [{ number: 1.5 }],
      [{ number: Number.NaN }],
      [{ number: Number.POSITIVE_INFINITY }],
      [{ number: true }],
      [{ number: [1] }],
      [{ number: '' }],
      [{ number: '1abc' }],
      [{ number: ' 1 ' }],
    ];

    for (const parts of badPartsLists) {
      await expect(
        prepareUploadParts(validKey, rawUploadId, parts as any)
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.r2UploadOperation('org-a', 'prepare-upload-parts', {
          partData: { key: validKey, uploadId: token, parts: parts as any },
        })
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    const okPrepared = await service.r2UploadOperation(
      'org-a',
      'prepare-upload-parts',
      {
        partData: {
          key: validKey,
          uploadId: token,
          parts: [{ number: 1 }, { number: '2' as any }, { number: 10000 }],
        },
      }
    );
    expect(okPrepared).toEqual({
      presignedUrls: {
        1: 'https://r2.example.test/part-1',
        2: 'https://r2.example.test/part-2',
        10000: 'https://r2.example.test/part-10000',
      },
    });

    const badPartNumbers: unknown[] = [
      undefined,
      null,
      0,
      -5,
      10001,
      1.2,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      true,
      [1],
      '',
      '1abc',
      ' 1 ',
      '1.5',
    ];
    for (const partNumber of badPartNumbers) {
      await expect(
        signPart(validKey, rawUploadId, partNumber as any)
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.r2UploadOperation('org-a', 'sign-part', {
          key: validKey,
          uploadId: token,
          partNumber: partNumber as any,
        })
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    await expect(
      service.r2UploadOperation('org-a', 'sign-part', {
        key: validKey,
        uploadId: token,
        partNumber: '10000',
      })
    ).resolves.toEqual({ url: 'https://r2.example.test/part-10000' });
  });

  it('rejects malformed parts on completeMultipartUpload and preserves idempotent completion plus P2002 recovery', async () => {
    const { service, repo } = makeService();
    const token = signMultipartUploadId('org-a', validKey, rawUploadId);

    const badCompletedParts: unknown[] = [
      undefined,
      null,
      'parts',
      {},
      [null],
      [{}],
      [{ PartNumber: 0, ETag: '"e"' }],
      [{ PartNumber: 10001, ETag: '"e"' }],
      [{ PartNumber: 1.5, ETag: '"e"' }],
      [{ PartNumber: '1', ETag: '"e"' }],
      [{ PartNumber: true, ETag: '"e"' }],
      [{ PartNumber: 1 }],
      [{ PartNumber: 1, ETag: '' }],
      [{ PartNumber: 1, ETag: 123 }],
    ];

    for (const parts of badCompletedParts) {
      await expect(
        completeMultipartUpload(
          { key: validKey, uploadId: token, parts: parts as any },
          rawUploadId
        )
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.completeR2Upload('org-a', {
          key: validKey,
          uploadId: token,
          parts: parts as any,
        })
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    // Even when a previous record exists, malformed parts are rejected with 400
    const savedRow = {
      id: 'media-existing',
      name: validKey,
      path: `https://media.example.test/${validKey}`,
      status: 'ready',
    };
    repo.getMediaStatus.mockResolvedValueOnce(savedRow);
    await expect(
      service.completeR2Upload('org-a', {
        key: validKey,
        uploadId: token,
        parts: 'invalid' as any,
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    // Valid completion retry returns existing media without touching S3
    repo.getMediaStatus.mockResolvedValueOnce(savedRow);
    await expect(
      service.completeR2Upload('org-a', {
        key: validKey,
        uploadId: token,
        parts: validParts,
      })
    ).resolves.toEqual({ Location: savedRow.path, saved: savedRow });
    expect(s3Send).not.toHaveBeenCalled();

    // P2002 race recovery re-reads the committed row
    s3Send.mockResolvedValueOnce({}).mockResolvedValueOnce({
      Body: (async function* () {
        yield Buffer.from('mp4bytes');
      })(),
    });
    repo.saveFile.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '6.5.0',
      })
    );
    repo.getMediaStatus
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(savedRow);
    await expect(
      service.completeR2Upload('org-a', {
        key: validKey,
        uploadId: token,
        parts: validParts,
      })
    ).resolves.toEqual({ Location: savedRow.path, saved: savedRow });
  });

  it('returns 404 JSON for POST /media/save-media and keeps concrete multipart routes ahead of POST /media/:endpoint (S-28-3)', async () => {
    const { service, repo } = makeService();
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [
        { provide: MediaService, useValue: service },
        { provide: SubscriptionService, useValue: {} },
      ],
    }).compile();

    const app: INestApplication = moduleRef.createNestApplication();
    app.use((req: any, _res: any, next: () => void) => {
      req.org = { id: 'org-a' };
      next();
    });
    await app.listen(0, '127.0.0.1');

    try {
      const baseUrl = await app.getUrl();
      const saveMediaRes = await fetch(`${baseUrl}/media/save-media`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'arbitrary.mp4', originalName: 'x.mp4' }),
      });
      expect(saveMediaRes.status).toBe(404);
      expect(await saveMediaRes.json()).toMatchObject({ statusCode: 404 });
      expect(repo.saveFile).not.toHaveBeenCalled();

      const token = signMultipartUploadId('org-a', validKey, rawUploadId);
      const badComplete = await fetch(
        `${baseUrl}/media/complete-multipart-upload`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ key: validKey, uploadId: token, parts: 'bad' }),
        }
      );
      expect(badComplete.status).toBe(400);
      expect(await badComplete.json()).toMatchObject({ statusCode: 400 });

      const badSignPart = await fetch(`${baseUrl}/media/sign-part`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key: validKey,
          uploadId: token,
          partNumber: 10001,
        }),
      });
      expect(badSignPart.status).toBe(400);
      expect(await badSignPart.json()).toMatchObject({ statusCode: 400 });
    } finally {
      await app.close();
    }
  });
});
