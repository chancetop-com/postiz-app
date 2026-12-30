import { azureContainer } from '@gitroom/nestjs-libraries/upload/azure.container';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

// FBR configures the expected account for Azure. Other installations retain
// the usual local-only Next.js behavior.
function storage() {
  if (
    process.env.STORAGE_PROVIDER !== 'azure' ||
    !process.env.AZURE_EXPECTED_ACCOUNT
  )
    return;
  const { container, keyPrefix } = azureContainer();
  if (!['dev/', 'uat/'].includes(keyPrefix))
    throw Error('Invalid asset prefix');
  // A period cannot appear in the workspace ID segment of an upload.
  return (asset: string) =>
    container.getBlockBlobClient(keyPrefix + '.postiz-next/static/' + asset);
}

const mediaTypes = new Map([
  ['.woff2', 'font/woff2'],
  ['.woff', 'font/woff'],
  ['.ttf', 'font/ttf'],
  ['.png', 'image/png'],
]);

function contentType(parts: string[]) {
  if (!parts.every((part) => /^(?!\.)[\w.()[\]@~+-]+$/.test(part))) return;
  if (
    parts.length === 2 &&
    /^[\w-]+$/.test(parts[0]) &&
    [
      '_buildManifest.js',
      '_ssgManifest.js',
      '_clientMiddlewareManifest.js',
    ].includes(parts[1])
  )
    return 'application/javascript';
  if (parts[0] === 'media' && parts.length === 2)
    return mediaTypes.get(extname(parts[1]));
  if (['css', 'chunks'].includes(parts[0]) && parts.at(-1)?.endsWith('.css'))
    return 'text/css';
  if (parts[0] === 'chunks' && parts.at(-1)?.endsWith('.js'))
    return 'application/javascript';
}

export async function retainAssets() {
  const client = storage();
  if (!client) return;
  const root = join(process.cwd(), '.next', 'static');
  if (!(await lstat(root)).isDirectory()) throw Error('Missing static assets');
  const files: string[][] = [];
  async function collect(parts: string[]) {
    const entries = await readdir(join(root, ...parts), {
      withFileTypes: true,
    });
    for (const entry of entries) {
      const path = [...parts, entry.name];
      if (entry.isDirectory()) await collect(path);
      if (entry.isFile()) files.push(path);
    }
  }
  await collect([]);
  // Hundreds of chunks can be published on startup. Bound simultaneous
  // reads and uploads while avoiding a serial round trip per object.
  const batchSize = 8;
  for (let index = 0; index < files.length; index += batchSize) {
    await Promise.all(
      files.slice(index, index + batchSize).map(async (parts) => {
        const file = join(root, ...parts);
        const type = contentType(parts);
        if (!type) return;
        const bytes = await readFile(file);
        const blob = client(parts.join('/'));
        try {
          await blob.upload(bytes, bytes.length, {
            conditions: { ifNoneMatch: '*' },
            blobHTTPHeaders: { blobContentType: type },
          });
        } catch (error) {
          if (
            ![409, 412].includes(
              (error as { statusCode: number }).statusCode
            ) ||
            !bytes.equals(await blob.downloadToBuffer())
          )
            throw error;
        }
      })
    );
  }
}

export async function retainedAsset(parts: string[]) {
  const type = contentType(parts);
  if (!type) return;
  const client = storage();
  if (!client) return;
  const bytes = await client(parts.join('/')).downloadToBuffer();
  return { type, bytes };
}
