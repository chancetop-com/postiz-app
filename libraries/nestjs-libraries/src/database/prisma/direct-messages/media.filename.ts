import { inboundAttachmentName } from '@gitroom/helpers/utils/direct-message.files';
import { extension, lookup } from 'mime-types';

// Keep the display and download names consistent with the detected MIME.
export function attachmentFilename(mime: string, name?: string | null) {
  const safe = inboundAttachmentName(name);
  if (safe && lookup(safe) === mime) return safe;
  return 'attachment.' + (extension(mime) || 'bin');
}
