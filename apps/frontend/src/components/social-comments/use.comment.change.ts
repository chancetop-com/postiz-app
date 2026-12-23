import { useRef } from 'react';
import useSWRMutation from 'swr/mutation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type { CommentModeration } from '@gitroom/helpers/utils/social-comments';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useToaster } from '@gitroom/react/toaster/toaster';

type Changes = {
  moderate: Omit<CommentModeration, 'key'>;
  blocks:
    | { authorId: string; blocked: true; postId: string; targetId: string }
    | { authorId: string; blocked: false };
};

export function useCommentChange<T extends keyof Changes>(
  channel: string | undefined,
  endpoint: T
) {
  const fetch = useFetch();
  const toast = useToaster();
  const t = useT();
  const url = channel ? '/social-comments/' + channel + '/' + endpoint : null;
  const attempts = useRef(new Map<string, string>());
  const { trigger, isMutating } = useSWRMutation(
    url,
    async (
      path: string,
      { arg }: { arg: Changes[keyof Changes] & { key: string } }
    ) => {
      const response = await fetch(
        path,
        { method: 'POST', body: JSON.stringify(arg) },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw response;
      return (await response.json()) as { status: 'confirmed' | 'uncertain' };
    }
  );

  async function submit(
    input: Changes[T],
    options?: {
      dialog?: HTMLDialogElement | null;
      onRejected?: (status: number) => void;
    }
  ) {
    if (!url || isMutating) return false;
    // Reuse an unresolved write only for the same target and operation.
    // The server can verify it without dispatching a second platform write.
    const id = JSON.stringify([url, input]);
    const key = attempts.current.get(id) ?? crypto.randomUUID();
    attempts.current.set(id, key);
    const warn = (message: string) =>
      toast.show(
        message,
        'warning',
        options?.dialog?.open ? options.dialog : undefined
      );
    try {
      const result = await trigger({ ...input, key });
      if (result.status === 'confirmed') {
        attempts.current.delete(id);
        return true;
      }
    } catch (error) {
      if (error instanceof Response && error.status < 500) {
        attempts.current.delete(id);
        options?.onRejected?.(error.status);
        warn(
          t(
            'social_comments_write_failed',
            'Could not save this change. Try again.'
          )
        );
        return false;
      }
    }
    warn(
      t(
        'social_comments_not_confirmed',
        'Could not confirm the result. Try again shortly.'
      )
    );
    return false;
  }
  return { submit, isMutating };
}
