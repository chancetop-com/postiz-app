import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Ticket 10: new uploads write to the same local layout as the old files, and
 * media repository queries preserve organization scope and soft-delete rules.
 */

import { LocalStorage } from '@gitroom/nestjs-libraries/upload/local.storage';
import { uploadStreamToStorage } from '@gitroom/nestjs-libraries/upload/custom.upload.validation';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';

let root: string;
const originalEnv = { ...process.env };

const bytes = (buffer: Buffer) => new Blob([new Uint8Array(buffer)]).stream();

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'postiz-media-write-'));
  process.env.UPLOAD_DIRECTORY = root;
  process.env.FRONTEND_URL = 'http://localhost:4200';
});

afterEach(() => {
  process.env = { ...originalEnv };
  rmSync(root, { recursive: true, force: true });
});

describe('local upload writes', () => {
  it('stores an MP4 with its original bytes', async () => {
    const video = readFileSync(
      new URL('./fixtures/one-frame.mp4', import.meta.url)
    );
    const uploaded = await uploadStreamToStorage(
      new LocalStorage(root),
      bytes(video),
      0,
      'org-a'
    );

    expect(uploaded.mimetype).toBe('video/mp4');
    const pathname = new URL(uploaded.path).pathname;
    expect(pathname).toMatch(/^\/uploads\/.+\.mp4$/);
    expect(
      readFileSync(path.join(root, pathname.slice('/uploads/'.length)))
    ).toEqual(video);
  });
});

const fakeModel = () => {
  const calls: { method: string; args: any }[] = [];
  const record = (method: string, result: any) => (args: any) => {
    calls.push({ method, args });
    return Promise.resolve(result);
  };
  const model = {
    media: {
      create: record('create', { id: 'new-1', path: 'p' }),
      update: record('update', { id: 'old-1' }),
      findFirst: record('findFirst', { id: 'old-1' }),
      findMany: record('findMany', []),
      count: record('count', 0),
      findUnique: record('findUnique', null),
    },
  };
  return { model, calls };
};

describe('media records stay organization scoped', () => {
  it('lists and deletes only the organization own non-deleted media', async () => {
    const { model, calls } = fakeModel();
    const repository = new MediaRepository({ model } as any);

    await repository.getMedia('org-a', 1, 'legacy');
    // reading the library never rewrites a media row or its path
    expect(calls.some((call) => call.method === 'update' || call.method === 'create')).toBe(
      false
    );
    const findMany = calls.find((call) => call.method === 'findMany')!;
    expect(findMany.args.where).toMatchObject({
      organizationId: 'org-a',
      deletedAt: null,
      status: { not: 'processing' },
      originalName: { contains: 'legacy', mode: 'insensitive' },
    });

    await repository.deleteMedia('org-a', 'media-old-1');
    const update = calls.find((call) => call.method === 'update')!;
    expect(update.args.where).toEqual({
      id: 'media-old-1',
      organizationId: 'org-a',
    });
    expect(update.args.data.deletedAt).toBeInstanceOf(Date);

    await repository.getMediaStatus('org-a', 'media-old-1');
    const findFirst = calls.find((call) => call.method === 'findFirst')!;
    expect(findFirst.args.where).toEqual({
      id: 'media-old-1',
      organizationId: 'org-a',
      deletedAt: null,
    });
  });
});
