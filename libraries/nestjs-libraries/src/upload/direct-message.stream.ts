import { Readable } from 'node:stream';
import { DirectAttachmentKind } from '@prisma/client';
import { sniffMediaStream } from './custom.upload.validation';
import type { PrivateMediaStore } from './direct-message.storage';

export const inboundLimit = 100 * 1024 * 1024;

export async function storePrivateMedia(
  file: PrivateMediaStore,
  response: Response,
  kind: DirectAttachmentKind,
  signal: AbortSignal
) {
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get('content-length')) > inboundLimit
  ) {
    await response.body?.cancel();
    throw Error('Attachment fetch failed');
  }
  const { body, type } = await sniffMediaStream(response.body);
  const declared = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  if (
    !type ||
    (kind !== 'file' && !type.mime.startsWith(kind + '/')) ||
    (declared &&
      declared !== 'application/octet-stream' &&
      declared !== type.mime)
  ) {
    await body.cancel();
    throw Error('Attachment type mismatch');
  }
  let byteSize = 0;
  async function* chunks() {
    for await (const bytes of Readable.fromWeb(body as any)) {
      byteSize += bytes.length;
      if (byteSize > inboundLimit) throw Error('Attachment too large');
      yield bytes;
    }
  }
  await file.write(Readable.from(chunks()), signal);
  return { byteSize, mimeType: type.mime };
}
