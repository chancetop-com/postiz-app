import { BlobServiceClient, type IHttpClient } from '@azure/storage-blob';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { vi } from 'vitest';

// Exercise real SDK headers, paths and ranges. Only the HTTP transport is fake.
// The small fixtures each fit in one block.
export function azureInbox(base = '/dev/') {
  const settings = {
    STORAGE_PROVIDER: 'azure',
    AZURE_CONTAINER: 'postiz',
    AZURE_BASEPATH: base,
    AZURE_CONNECTIONURL:
      'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=' +
      Buffer.alloc(32, 1).toString('base64') +
      ';EndpointSuffix=core.windows.net',
  };
  const blocks = new Map<string, Buffer>();
  const paths: string[] = [];
  const deleted: string[] = [];
  const httpClient: IHttpClient = {
    async sendRequest(request) {
      const { pathname, searchParams } = new URL(request.url);
      const headers = request.headers.clone();
      for (const name of headers.headerNames()) headers.remove(name);
      if (request.method === 'DELETE') {
        deleted.push(pathname);
        blocks.delete(pathname);
        return { request, status: 202, headers };
      }
      if (
        request.headers
          .headerNames()
          .some((name) => /^x-ms-encryption-/i.test(name))
      )
        throw Error('DM uploads and reads must use Azure default encryption');
      const block = blocks.get(pathname);
      if (request.method === 'PUT') {
        if (searchParams.get('comp') === 'block') {
          if (typeof request.body !== 'function')
            throw Error('Expected block stream');
          blocks.set(pathname, await buffer(request.body() as Readable));
        } else if (searchParams.get('comp') === 'blocklist' && block) {
          paths.push(pathname);
        } else throw Error('Unexpected block upload');
        return { request, status: 201, headers };
      }
      const range = /^bytes=(\d+)-(\d+)$/.exec(
        request.headers.get('x-ms-range') ?? ''
      );
      if (request.method !== 'GET' || !block || !range)
        throw Error('Unexpected download');
      const data = block.subarray(+range[1], +range[2] + 1);
      headers.set('etag', '"test"');
      headers.set('content-length', String(data.length));
      headers.set(
        'content-range',
        `bytes ${range[1]}-${range[2]}/${block.length}`
      );
      return {
        request,
        status: 206,
        headers,
        readableStreamBody: Readable.from(data),
      };
    },
  };
  const connect = BlobServiceClient.fromConnectionString;
  const client = vi
    .spyOn(BlobServiceClient, 'fromConnectionString')
    .mockImplementation((value) =>
      connect(value, { httpClient, retryOptions: { maxTries: 1 } })
    );
  // Preserve any outer suite's stubs, including unset and empty values.
  const previous = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(settings)) {
    previous.set(name, process.env[name]);
    vi.stubEnv(name, value);
  }
  return {
    paths,
    deleted,
    restore() {
      client.mockRestore();
      for (const [name, value] of previous) vi.stubEnv(name, value);
    },
  };
}
