import { replyFormats } from '@gitroom/helpers/utils/direct-message.files';
import { Readable } from 'node:stream';
import { DirectAttachmentKind } from '@prisma/client';
import {
  sniffMediaStream,
  UPLOAD_ALLOWED_MIME,
} from './custom.upload.validation';
import type { PrivateMediaStore } from './direct-message.storage';

export class UnsupportedDirectMedia extends Error {}

export const inboundLimit = 100 * 1024 * 1024;

export async function storePrivateMedia(
  file: PrivateMediaStore,
  response: Response,
  kind: DirectAttachmentKind,
  signal: AbortSignal,
  detectKind = false,
  fileName?: string | null
) {
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get('content-length')) > inboundLimit
  ) {
    await response.body?.cancel();
    throw Error('Attachment fetch failed');
  }
  const declared = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  // Text formats have no magic bytes. Decode the entire bounded stream
  // strictly (including multibyte characters split between chunks).
  const textMime =
    kind === 'file' &&
    (declared === 'text/plain' || declared === 'text/csv'
      ? declared
      : (!declared || declared === 'application/octet-stream') &&
        fileName?.match(/\.(txt|csv)$/i)
      ? fileName.toLowerCase().endsWith('.csv')
        ? 'text/csv'
        : 'text/plain'
      : undefined);
  const { body, type } = textMime
    ? { body: response.body, type: { mime: textMime } }
    : await sniffMediaStream(response.body);
  if (
    !type ||
    (detectKind &&
      !textMime &&
      !UPLOAD_ALLOWED_MIME.has(type.mime) &&
      !Object.prototype.hasOwnProperty.call(
        replyFormats('instagram'),
        type.mime
      ) &&
      type.mime !== 'audio/ogg') ||
    (kind !== 'file' && !type.mime.startsWith(kind + '/')) ||
    (declared &&
      declared !== 'application/octet-stream' &&
      declared !== type.mime)
  ) {
    await body.cancel();
    throw new UnsupportedDirectMedia('Attachment type mismatch');
  }
  let byteSize = 0;
  const decoder = textMime
    ? new TextDecoder('utf-8', { fatal: true })
    : undefined;
  async function* chunks() {
    for await (const bytes of Readable.fromWeb(body as any)) {
      byteSize += bytes.length;
      if (byteSize > inboundLimit) throw Error('Attachment too large');
      if (
        decoder &&
        /[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(
          decoder.decode(bytes, { stream: true })
        )
      )
        throw Error('Invalid text attachment');
      yield bytes;
    }
    decoder?.decode();
    if (!byteSize) throw Error('Empty attachment');
  }
  await file.write(Readable.from(chunks()), signal);
  const family = type.mime.split('/')[0];
  const detected: DirectAttachmentKind =
    family === 'image' || family === 'video' || family === 'audio'
      ? family
      : 'file';
  return {
    byteSize,
    mimeType: type.mime,
    ...(detectKind && { kind: detected }),
  };
}
