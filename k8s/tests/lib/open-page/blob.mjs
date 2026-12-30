import { once } from 'node:events';
import { createServer } from 'node:http';
import { buffer } from 'node:stream/consumers';

export async function blobFixture() {
  const objects = new Map();
  const server = createServer(async (req, res) => {
    const key = decodeURIComponent(req.url);
    if (req.method === 'PUT') {
      const bytes = await buffer(req);
      if (objects.has(key) && req.headers['if-none-match'] === '*')
        return res.writeHead(412).end();
      objects.set(key, bytes);
      return res.writeHead(201).end();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return res.writeHead(405).end();
    const bytes = objects.get(key);
    if (!bytes) return res.writeHead(404).end();
    res
      .writeHead(200, { 'Content-Length': bytes.length, ETag: '"local"' })
      .end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    objects,
    stop: () => server.close(),
    env: {
      TEST_BLOB_PORT: String(server.address().port),
      STORAGE_PROVIDER: 'azure',
      AZURE_EXPECTED_ACCOUNT: 'fixture',
      AZURE_CONTAINER: 'postiz',
      AZURE_BASEPATH: 'uat',
      AZURE_CONNECTIONURL:
        'DefaultEndpointsProtocol=https;AccountName=fixture;AccountKey=' +
        Buffer.alloc(32, 1).toString('base64') +
        ';EndpointSuffix=core.windows.net',
    },
  };
}
