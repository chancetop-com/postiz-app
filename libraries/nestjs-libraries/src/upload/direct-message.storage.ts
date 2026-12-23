import {
  S3Client,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { BlobServiceClient } from '@azure/storage-blob';
import { createWriteStream } from 'node:fs';
import { mkdir, open, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';

// Never hand out a storage URL or create a publishing media entry.
export function privateMediaKey(
  organizationId: string,
  conversationId: string,
  id: string
) {
  if (
    ![organizationId, conversationId, id].every((part) => /^[\w-]+$/.test(part))
  )
    throw Error('Invalid file owner');
  return [organizationId, conversationId, id].join('/');
}

export interface PrivateMediaStore {
  write(body: Readable, signal: AbortSignal): Promise<void>;
  read(start: number, length: number): Promise<Readable>;
  remove(): Promise<void>;
}

export function privateMediaStore(key: string): PrivateMediaStore {
  if (!/^[\w-]+\/[\w-]+\/[\w-]+$/.test(key)) throw Error('Invalid file key');
  return dmStore(key);
}

// Comment drafts share the storage backend, never the conversation namespace.
export function commentUploadStore({
  organizationId,
  integrationId,
  id,
}: {
  organizationId: string;
  integrationId: string;
  id: string;
}) {
  const key = privateMediaKey(organizationId, integrationId, id);
  return dmStore('comments/' + key);
}

export function writePrivateUpload(store: PrivateMediaStore, bytes: Buffer) {
  return store.write(Readable.from(bytes), AbortSignal.timeout(120000));
}

export async function readPrivateUpload(
  store: PrivateMediaStore,
  byteSize: number
) {
  const bytes = await buffer(await store.read(0, byteSize));
  if (bytes.length !== byteSize) throw Error('Incomplete private upload');
  return bytes;
}

// Template cards have their own namespace. A public card URL must never
// resolve to a conversation file, even if a persisted key is malformed.
export function templateImageStore(key: string): PrivateMediaStore {
  if (!/^[\w-]+\/[\w-]+\/templates\/[a-f0-9-]{36}\.(png|jpg)$/.test(key))
    throw Error('Invalid template image key');
  return dmStore(key);
}

function dmStore(key: string): PrivateMediaStore {
  if (process.env.STORAGE_PROVIDER === 'cloudflare') return privateR2(key);
  if (process.env.STORAGE_PROVIDER === 'azure') return azureDmStore(key);
  if (
    (process.env.STORAGE_PROVIDER &&
      process.env.STORAGE_PROVIDER !== 'local') ||
    !process.env.UPLOAD_DIRECTORY
  )
    throw Error('Private media storage unavailable');
  const path = resolve(resolve(process.env.UPLOAD_DIRECTORY) + '-dm', key);
  return {
    async write(body, signal) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await pipeline(body, createWriteStream(path, { mode: 0o600 }), {
        signal,
      });
    },
    async read(start, length) {
      const handle = await open(path, 'r');
      return handle.createReadStream({
        start,
        end: start + length - 1,
        highWaterMark: 512 * 1024,
      });
    },
    remove: () => rm(path, { force: true }),
  };
}

function azureDmStore(key: string): PrivateMediaStore {
  const base = process.env.AZURE_BASEPATH?.trim().replace(/^\/+|\/+$/g, '');
  const name = process.env.AZURE_CONTAINER?.trim();
  if (
    !name ||
    !process.env.AZURE_CONNECTIONURL ||
    (base && !base.split('/').every((part) => /^[\w-]+$/.test(part)))
  )
    throw Error('Invalid Azure storage configuration');
  const container = BlobServiceClient.fromConnectionString(
    process.env.AZURE_CONNECTIONURL
  ).getContainerClient(name);
  if (new URL(container.url).protocol !== 'https:')
    throw Error('HTTPS required');
  // Use the same encryption and access policy as publishing media. The
  // dm prefix organizes objects but does not restrict direct blob access.
  const blob = container.getBlockBlobClient(
    [base, 'dm', key].filter(Boolean).join('/')
  );
  return {
    async write(body, signal) {
      await blob.uploadStream(body, 4 * 1024 * 1024, 2, {
        abortSignal: signal,
      });
    },
    async read(start, length) {
      const { readableStreamBody } = await blob.download(start, length);
      if (!readableStreamBody) throw Error('Missing attachment');
      return readableStreamBody as Readable;
    },
    async remove() {
      await blob.deleteIfExists();
    },
  };
}

// R2 public domains must be disabled on this separate bucket. The publishing
// adapter requests public-read and must never handle these objects.
function privateR2(key: string): PrivateMediaStore {
  const {
    CLOUDFLARE_ACCOUNT_ID: account,
    CLOUDFLARE_BUCKETNAME: bucket,
    CLOUDFLARE_REGION: region,
    CLOUDFLARE_ACCESS_KEY: accessKeyId,
    CLOUDFLARE_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;
  if (
    !account ||
    !/^[a-z0-9]+$/i.test(account) ||
    !bucket ||
    !region ||
    !accessKeyId ||
    !secretAccessKey
  )
    throw Error('Missing private bucket configuration');
  const client = new S3Client({
    endpoint: 'https://' + account + '.r2.cloudflarestorage.com',
    region,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  const object = { Bucket: bucket + '-dm', Key: key };
  return {
    async write(body, signal) {
      const upload = new Upload({
        client,
        params: { ...object, Body: body },
        queueSize: 2,
      });
      const stop = () => {
        body.destroy();
        void upload.abort();
      };
      signal.throwIfAborted();
      signal.addEventListener('abort', stop, { once: true });
      try {
        await upload.done();
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
    async read(start, length) {
      const result = await client.send(
        new GetObjectCommand({
          ...object,
          Range: 'bytes=' + start + '-' + (start + length - 1),
        })
      );
      if (!(result.Body instanceof Readable)) throw Error('Missing attachment');
      return result.Body;
    },
    async remove() {
      await client.send(new DeleteObjectCommand(object));
    },
  };
}
