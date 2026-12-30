import { inspect } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import {
  privateMediaStore,
  writePrivateUpload,
} from '@gitroom/nestjs-libraries/upload/direct-message.storage';
import { startAzureMediaStorage } from './azure-media-storage.fixture';

beforeEach(() => {
  vi.stubEnv('STORAGE_PROVIDER', 'azure');
  vi.stubEnv('AZURE_CONTAINER', 'postiz');
  vi.stubEnv('AZURE_BASEPATH', 'dev');
});
afterEach(() => vi.unstubAllEnvs());

it('uses the account Blob endpoint for a shared-key connection string', () => {
  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    'DefaultEndpointsProtocol=https;AccountName=fbrdevstorage;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net'
  );

  expect(
    UploadFactory.createStorage().publicUrl!('dev/merchant-1/video.mp4')
  ).toBe(
    'https://fbrdevstorage.blob.core.windows.net/postiz/dev/merchant-1/video.mp4'
  );
});

it('returns a permanent encoded Blob URL from a SAS-authenticated account endpoint', () => {
  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    'BlobEndpoint=https://blob.example.test:8443/account;SharedAccessSignature=sv=2023-11-03&sig=test%2Bsignature'
  );
  const storage = UploadFactory.createStorage();

  expect(storage.publicUrl!('dev/merchant-1/photo #1%+?雪.png')).toBe(
    'https://blob.example.test:8443/account/postiz/dev/merchant-1/photo%20%231%25%2B%3F%E9%9B%AA.png'
  );
  expect(storage.publicUrl!('')).toBe(
    'https://blob.example.test:8443/account/postiz/'
  );
});

it('requires HTTPS before returning a public media URL', () => {
  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    'BlobEndpoint=http://blob.example.test;SharedAccessSignature=sv=2023-11-03&sig=test'
  );
  expect(() => UploadFactory.createStorage()).toThrow(/HTTPS/);
});

it('reads back uploads under the merchant ID with or without a prefix', async () => {
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const blob = await startAzureMediaStorage();
  try {
    for (const [prefix, directory] of [
      [undefined, '/postiz/merchant-1/'],
      ['', '/postiz/merchant-1/'],
      ['dev', '/postiz/dev/merchant-1/'],
      ['/qa/east/', '/postiz/qa/east/merchant-1/'],
    ] as const) {
      vi.stubEnv('AZURE_BASEPATH', prefix);
      const storage = UploadFactory.createStorage();
      expect(storage.publicUrl!('')).toBe(blob.origin + '/postiz/');
      const path = await storage.uploadSimple(
        'data:image/png;base64,' + png,
        'merchant-1'
      );
      const url = new URL(path);
      const name = url.pathname.split('/').pop();
      expect(name).toMatch(/^[\da-f-]{36}\.png$/);
      expect(path).toBe(blob.origin + directory + name);
      const read = await fetch(path);
      expect(read.status).toBe(200);
      expect(read.headers.get('content-type')).toBe('image/png');
      expect(Buffer.from(await read.arrayBuffer())).toEqual(
        Buffer.from(png, 'base64')
      );
    }
  } finally {
    await blob.close();
  }
});

it('refuses a Blob endpoint outside the account selected for this release', () => {
  vi.stubEnv('AZURE_EXPECTED_ACCOUNT', 'fbrdevstorage');
  const connection =
    'DefaultEndpointsProtocol=https;AccountName=fbrdevstorage;AccountKey=' +
    Buffer.alloc(32, 1).toString('base64');
  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    connection + ';BlobEndpoint=https://other.blob.core.windows.net'
  );
  expect(() => UploadFactory.createStorage()).toThrow(
    'Unexpected Azure storage account'
  );

  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    connection + ';EndpointSuffix=core.windows.net'
  );
  expect(UploadFactory.createStorage().publicUrl!('')).toBe(
    'https://fbrdevstorage.blob.core.windows.net/postiz/'
  );
});

it('stops inbox storage and cleanup before using a different account', () => {
  vi.stubEnv('AZURE_EXPECTED_ACCOUNT', 'fbrdevstorage');
  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    'DefaultEndpointsProtocol=https;AccountName=other;AccountKey=' +
      Buffer.alloc(32, 1).toString('base64') +
      ';EndpointSuffix=core.windows.net'
  );
  expect(() => privateMediaStore('workspace/chat/attachment')).toThrow(
    'Unexpected Azure storage account'
  );
});

it.each(['read', 'write', 'remove'])(
  'omits private addresses from loggable errors during %s',
  async (operation) => {
    const blob = await startAzureMediaStorage();
    try {
      // The origin rejects all operations outside its one configured container.
      vi.stubEnv('AZURE_CONTAINER', 'absent');
      const store = privateMediaStore('workspace/conversation/missing');
      const request =
        operation === 'read'
          ? store.read(0, 1)
          : operation === 'write'
          ? writePrivateUpload(store, Buffer.from('test'))
          : store.remove();
      const error = await request.catch((failure: unknown) => failure);
      expect(error instanceof Error).toBe(true);
      const details = inspect(error, { depth: 8 });
      expect(
        [blob.origin, 'workspace/conversation/missing', 'sig='].some((value) =>
          details.includes(value)
        )
      ).toBe(false);
    } finally {
      await blob.close();
    }
  }
);

it('recognizes workspace previews only within the selected prefix, preserving legacy unprefixed media', () => {
  vi.stubEnv('AZURE_BASEPATH', 'uat');
  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    'DefaultEndpointsProtocol=https;AccountName=localtest;AccountKey=' +
      Buffer.alloc(32, 1).toString('base64') +
      ';EndpointSuffix=core.windows.net'
  );
  const storage = UploadFactory.createStorage();
  const root = storage.publicUrl!('');
  expect(storage.isStoredUrl(root + 'uat/shop/clip.mp4')).toBe(true);
  expect(storage.isStoredUrl(root + 'shop/legacy.mp4')).toBe(true);
  for (const relative of [
    'dev/shop/clip.mp4',
    'uat-other/shop/clip.mp4',
    'uat/../dev/shop/clip.mp4',
    'uat/dm/shop/conversation/clip.mp4',
  ]) {
    expect(storage.isStoredUrl(root + relative)).toBe(false);
  }
});

it('rejects a connection endpoint that would write outside the selected container', () => {
  vi.stubEnv('AZURE_EXPECTED_ACCOUNT', 'fbrdevstorage');
  vi.stubEnv(
    'AZURE_CONNECTIONURL',
    'DefaultEndpointsProtocol=https;AccountName=fbrdevstorage;AccountKey=' +
      Buffer.alloc(32, 1).toString('base64') +
      ';BlobEndpoint=https://fbrdevstorage.blob.core.windows.net/other'
  );
  expect(() => UploadFactory.createStorage()).toThrow(
    'Unexpected Azure storage container'
  );
});
