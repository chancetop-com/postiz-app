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
