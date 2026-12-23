'use client';

import useSWRMutation from 'swr/mutation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

// Only the channel-scoped upload endpoint receives file bytes. The send
// request refers to the private draft by its opaque ID.
export function useInboxUpload() {
  const fetch = useFetch();
  const { trigger } = useSWRMutation(
    'inbox-upload',
    async (
      _: string,
      { arg: { path, file } }: { arg: { path: string; file: File } }
    ) => {
      const form = new FormData();
      form.append('file', file);
      return fetch(
        path,
        { method: 'POST', body: form },
        { returnHandledResponse: true }
      );
    }
  );
  return async (path: string, file: File) => {
    // Validate each caller's own response, including an older overlapping
    // mutation whose error SWR no longer forwards.
    const response = await trigger({ path, file });
    if (!response) throw Error('Upload failed');
    if (!response.ok) throw response;
    const result = await response.json();
    if (typeof result?.uploadId !== 'string' || !result.uploadId)
      throw Error('Upload failed');
    return result.uploadId as string;
  };
}
