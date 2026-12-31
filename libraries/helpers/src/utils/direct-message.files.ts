export type ReplyFileKind = 'image' | 'audio' | 'video' | 'file';

// Strip directory components, control characters and unsafe download names.
export function inboundAttachmentName(value: unknown) {
  if (typeof value !== 'string') return;
  const name = value.trim();
  if (
    /^[\p{L}\p{M}\p{N} _().-]{1,150}$/u.test(name) &&
    !name.startsWith('.') &&
    name.includes('.')
  )
    return name;
}

// Accept dimensions only as a usable pair. Never let a malformed delivery
// overflow Prisma Int or reserve unbounded space in the conversation.
export function mediaDimensions(
  data: { width?: unknown; height?: unknown } | null | undefined
) {
  const dimension = (value: unknown) => {
    const n =
      typeof value === 'string' && /^\d{1,6}$/.test(value)
        ? Number(value)
        : value;
    return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 100000
      ? n
      : undefined;
  };
  const width = dimension(data?.width);
  const height = dimension(data?.height);
  return width && height ? { width, height } : {};
}

export function isExpiredMediaStatus(status: number) {
  return [401, 403, 404, 410].includes(status);
}

const meta: Record<string, ReplyFileKind> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/gif': 'image',
  'audio/aac': 'audio',
  'audio/mp4': 'audio',
  'audio/mpeg': 'audio',
  'audio/wav': 'audio',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/ogg': 'video',
  'video/vnd.avi': 'video',
  'video/webm': 'video',
  'application/pdf': 'file',
};

// Use a conservative set on Messenger where a complete format list isn't published.
const page: Record<string, ReplyFileKind> = { ...meta, 'audio/ogg': 'audio' };
const aliases = new Map([
  ['audio/mp3', 'audio/mpeg'],
  ['audio/x-wav', 'audio/wav'],
  ['audio/x-m4a', 'audio/mp4'],
  ['video/x-msvideo', 'video/vnd.avi'],
  ['video/avi', 'video/vnd.avi'],
]);
export function replyFormats(platform: string): Record<string, ReplyFileKind> {
  switch (platform) {
    case 'tiktok-business':
      return { 'image/jpeg': 'image', 'image/png': 'image' };
    case 'facebook':
      return page;
    case 'instagram':
    case 'instagram-standalone':
      return meta;
    default:
      return {};
  }
}
// A native quoted reply needs a real message on a supported account.
export function canQuoteMessage(platform: string, type?: string) {
  if (!type || type === 'unsupported' || type === 'postback') return false;
  if (platform === 'tiktok-business')
    return ['text', 'image', 'sharedPost'].includes(type);
  return platform === 'facebook' || platform === 'instagram';
}

export function isTikTokPostCursor(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[1-9]\d{0,15}$/.test(value) &&
    Number.isSafeInteger(Number(value))
  );
}

export function replyTextLimit(platform: string) {
  return platform === 'tiktok-business' ? 6000 : 2000;
}

export function replyFileLimitMB(platform: string, kind: ReplyFileKind) {
  return platform === 'tiktok-business' ? 3 : kind === 'image' ? 8 : 25;
}

export function replyFile(
  platform: string,
  declared: string,
  byteSize: number,
  detected = declared
) {
  const mimeType = aliases.get(declared) ?? declared;
  const formats = replyFormats(platform);
  if (!Object.prototype.hasOwnProperty.call(formats, mimeType))
    return { error: 'unsupported_file' } as const;
  const kind = formats[mimeType];
  const limit = replyFileLimitMB(platform, kind);
  if (byteSize > limit * 1024 * 1024)
    return { error: 'too_large', limit } as const;
  if (!byteSize || (aliases.get(detected) ?? detected) !== mimeType)
    return { error: 'file_mismatch' } as const;
  return { kind, mimeType, byteSize };
}

// Messenger documents this first-party sticker as always available.
export const likeStickerId = '369239263222822';
