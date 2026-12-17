import { extension } from 'mime-types';

// Private attachments have no original name. Keep the list and the download
// header consistent without exposing a storage key or a signed provider URL.
export function attachmentFilename(mime: string) {
  return 'attachment.' + (extension(mime) || 'bin');
}
