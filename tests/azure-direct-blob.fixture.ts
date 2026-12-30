import {
  BlobSASPermissions,
  BlobServiceClient,
  SASProtocol,
  StorageSharedKeyCredential,
} from '@azure/storage-blob';
import { createServer } from 'node:https';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { randomUUID } from 'node:crypto';
import { createBlobTestTls } from './azure-blob-tls.fixture';

// Verify the exact SDK scope against this synthetic account. A non-empty
// signature alone would also let the same grant create a different blob.
const account = new StorageSharedKeyCredential(
  'testaccount',
  Buffer.alloc(32, 1).toString('base64')
);
async function allowsCreate({ pathname, searchParams }: URL) {
  const expiresOn = new Date(searchParams.get('se') ?? '');
  if (
    !pathname.startsWith('/postiz/') ||
    searchParams.get('sr') !== 'b' ||
    searchParams.get('sp') !== 'c' ||
    searchParams.get('spr') !== 'https' ||
    !(expiresOn.getTime() > Date.now())
  )
    return false;
  // Use an IP-style loopback endpoint just like the issuing client.
  const expected = await new BlobServiceClient('https://127.0.0.1', account)
    .getContainerClient('postiz')
    .getBlockBlobClient(pathname.slice('/postiz/'.length))
    .generateSasUrl({
      expiresOn,
      permissions: BlobSASPermissions.parse('c'),
      protocol: SASProtocol.Https,
    });
  return new URL(expected).searchParams.get('sig') === searchParams.get('sig');
}

const policy = JSON.parse(
  readFileSync(
    new URL('../k8s/azure-media-policy.json', import.meta.url),
    'utf8'
  )
);

// Loopback Blob REST service for the real SDK, including create-only SAS semantics.
export async function startDirectBlobOrigin(
  options: {
    publicAccess?: 'blob' | 'container' | 'private';
    // Inspect the requests that actually reached the origin. Returning a status
    // rejects that attempt before changing any staged or committed bytes.
    receive?: (
      url: URL,
      bytes: Buffer
    ) => number | void | Promise<number | void>;
  } = {}
) {
  const access = options.publicAccess ?? policy.publicAccess;
  if (!['blob', 'container', 'private'].includes(access))
    throw new Error('Unknown Blob container access policy');
  const tls = createBlobTestTls();
  const blobs = new Map<
    string,
    {
      bytes: Buffer;
      type: string;
      etag: string;
      metadata: Record<string, string>;
    }
  >();
  let loseCommitResponse = false;
  const blocks = new Map<string, Buffer>();
  const origin = createServer(tls, async (req, res) => {
    // CORS on the shared account allows both Postiz frontends. The
    // loopback picker has a random local port during Chromium tests.
    const browser = req.headers.origin;
    if (browser) {
      if (
        ![
          'https://postiz.connexup-dev.net',
          'https://postiz.connexup-uat.net',
        ].includes(browser) &&
        !/^http:\/\/127\.0\.0\.1:\d+$/.test(browser)
      ) {
        res.writeHead(403).end();
        return;
      }
      res.setHeader('access-control-allow-origin', browser);
    }
    res.setHeader('access-control-expose-headers', 'etag,x-ms-request-id');
    if (req.method === 'OPTIONS') {
      res.setHeader('access-control-allow-private-network', 'true');
      res.setHeader('access-control-allow-methods', 'PUT,GET,HEAD');
      res.setHeader(
        'access-control-allow-headers',
        req.headers['access-control-request-headers'] || '*'
      );
      res.writeHead(204).end();
      return;
    }
    const url = new URL(req.url!, 'https://blob.test');
    const path = url.pathname;
    const existing = blobs.get(path);
    const headers = req.headers;
    const error = (status: number) => res.writeHead(status).end();
    const metadata = Object.fromEntries(
      Object.entries(headers)
        .filter(([name]) => name.startsWith('x-ms-meta-'))
        .map(([name, value]) => [name.slice(10), String(value)])
    );
    if (req.method === 'PUT') {
      const inboxWrite =
        !!headers.authorization &&
        /^\/postiz\/(dev|uat)\/dm\//.test(path) &&
        ['block', 'blocklist'].includes(url.searchParams.get('comp') ?? '');
      if (headers.authorization && !inboxWrite) {
        if (!existing || url.searchParams.get('comp') !== 'properties')
          return void error(405);
        if (headers['if-match'] !== existing.etag) return void error(412);
        existing.type = String(headers['x-ms-blob-content-type']);
        existing.etag = '"' + randomUUID() + '"';
        res.writeHead(200).end();
        return;
      }
      if (
        (!inboxWrite && !(await allowsCreate(url))) ||
        headers.auth ||
        headers.showorg ||
        headers.cookie
      )
        return void error(403);
      let bytes = await buffer(req);
      if (
        url.searchParams.has('comp') &&
        (headers['x-ms-version'] ?? '') < '2026-04-06'
      )
        return void error(403);
      const failure = await options.receive?.(url, bytes);
      if (failure) {
        res.setHeader('x-ms-error-code', 'ServerBusy');
        res.setHeader('retry-after', '1');
        return void error(failure);
      }
      if (blobs.has(path)) return void error(403);
      if (url.searchParams.get('comp') === 'block') {
        blocks.set(path + '/' + url.searchParams.get('blockid'), bytes);
        res.writeHead(201).end();
        return;
      }
      if (url.searchParams.get('comp') === 'blocklist') {
        const ordered = Array.from(
          bytes.toString().matchAll(/<Latest>([^<]+)<\/Latest>/g),
          ([, id]) => blocks.get(path + '/' + id)!
        );
        bytes = Buffer.concat(ordered);
      }
      blobs.set(path, {
        bytes,
        metadata,
        type: String(
          headers['x-ms-blob-content-type'] || 'application/octet-stream'
        ),
        etag: '"' + randomUUID() + '"',
      });
      if (loseCommitResponse) {
        loseCommitResponse = false;
        req.socket.destroy();
        return;
      }
      res.writeHead(201).end();
      return;
    }
    const anonymous = !headers.authorization && !url.searchParams.has('sig');
    const requireAuthentication = () => {
      if (String(headers['x-ms-version'] || '') < '2019-12-12')
        return void error(404);
      res.setHeader(
        'www-authenticate',
        'Bearer authorization_uri=https://login.microsoftonline.com/fixture/oauth2/authorize resource_id=https://storage.azure.com'
      );
      error(401);
    };
    if (
      req.method === 'GET' &&
      path === '/' + policy.container &&
      url.searchParams.get('restype') === 'container' &&
      url.searchParams.get('comp') === 'list'
    ) {
      if (anonymous && access !== 'container') return requireAuthentication();
      const first = [...blobs.keys()].find((key) => key.startsWith(path + '/'));
      const entry = first
        ? '<Blob><Name>' + first.slice(path.length + 1) + '</Name></Blob>'
        : '';
      res
        .writeHead(200, { 'content-type': 'application/xml' })
        .end(
          '<EnumerationResults><Blobs>' +
            entry +
            '</Blobs></EnumerationResults>'
        );
      return;
    }
    if (!existing) return void error(404);
    if (req.method === 'DELETE' && headers.authorization) {
      if (headers['if-match'] && headers['if-match'] !== existing.etag)
        return void error(412);
      blobs.delete(path);
      res.writeHead(202).end();
      return;
    }
    if (req.method !== 'HEAD' && req.method !== 'GET') return void error(405);
    if (anonymous && access === 'private') return requireAuthentication();
    if (headers['if-match'] && headers['if-match'] !== existing.etag)
      return void error(412);
    const range = headers['x-ms-range'] || headers.range;
    const bounds = range && /^bytes=(\d+)-(\d*)$/.exec(String(range));
    if (range && !bounds) return void error(416);
    const start = bounds ? Number(bounds[1]) : 0;
    const end =
      bounds && bounds[2] ? Number(bounds[2]) : existing.bytes.length - 1;
    if (range && (start > end || start >= existing.bytes.length))
      return void error(416);
    const bytes = existing.bytes.subarray(start, end + 1);
    res
      .writeHead(range ? 206 : 200, {
        'content-length': bytes.length,
        'content-type': existing.type,
        'x-ms-blob-type': 'BlockBlob',
        ...Object.fromEntries(
          Object.entries(existing.metadata).map(([k, v]) => [
            'x-ms-meta-' + k,
            v,
          ])
        ),
        ...(range
          ? {
              'content-range':
                'bytes ' +
                start +
                '-' +
                (start + bytes.length - 1) +
                '/' +
                existing.bytes.length,
            }
          : {}),
        etag: existing.etag,
      })
      .end(req.method === 'GET' ? bytes : undefined);
  });
  origin.listen(0, '127.0.0.1');
  await once(origin, 'listening');
  return {
    url: 'https://127.0.0.1:' + (origin.address() as AddressInfo).port,
    loseNextCommitResponse() {
      loseCommitResponse = true;
    },
    async close() {
      origin.closeAllConnections();
      await new Promise<void>((resolve) => origin.close(() => resolve()));
      tls.restoreTrust();
    },
  };
}
