'use client';

import { FiCheckCircle } from '@meronex/icons/fi';
import useSWRMutation from 'swr/mutation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type {
  DiscussionHandling,
  HandlingChange,
} from '@gitroom/helpers/utils/social-comments';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

import type { MentionHandling } from '@gitroom/helpers/utils/social-mentions';

export function useHandling(channelId: string, mentions = false) {
  const fetch = useFetch();
  return useSWRMutation(
    '/social-comments/' +
      channelId +
      (mentions ? '/mentions/handling' : '/handling'),
    async (url: string, { arg }: { arg: HandlingChange | MentionHandling }) => {
      const response = await fetch(
        url,
        {
          method: 'POST',
          body: JSON.stringify(arg),
        },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw response;
      return (await response.json()) as { changed: number; skipped: number };
    }
  );
}

export function HandlingAction({
  channelId,
  discussionId,
  handling,
  refresh,
  block,
}: {
  channelId: string;
  discussionId: string;
  handling: DiscussionHandling;
  refresh: () => Promise<unknown>;
  block: (status: number) => void;
}) {
  const t = useT();
  const { trigger, data, error, isMutating } = useHandling(channelId);
  const { generation, handled, lastSeenVisitorCommentId } = handling;
  async function change() {
    try {
      await trigger({
        generation,
        discussionId,
        handled: !handled,
        ...(!handled && { lastSeenVisitorCommentId }),
      });
      await refresh();
    } catch (error) {
      if (error instanceof Response && [403, 409].includes(error.status))
        block(error.status);
    }
  }

  return (
    <div className="space-y-2 text-sm">
      <button
        type="button"
        disabled={
          isMutating || (!handled && lastSeenVisitorCommentId === undefined)
        }
        onClick={change}
        className="inline-flex items-center gap-1.5 rounded-lg border border-newTableBorder px-3 py-1.5 text-[13px] font-semibold text-newTextColor hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60"
      >
        <FiCheckCircle aria-hidden="true" size={15} />
        {handled
          ? t('social_comments_mark_unhandled', 'Mark as unhandled')
          : t('social_comments_mark_handled', 'Mark as handled')}
      </button>
      {!handled && lastSeenVisitorCommentId === undefined && (
        <p role="status">
          {t(
            'social_comments_handling_unknown',
            'The latest visitor comment is unconfirmed. You can’t mark this discussion as handled yet.'
          )}
        </p>
      )}
      {!isMutating &&
        (error ? (
          <p role="alert">
            {t(
              'social_comments_handling_failed',
              'Could not update this discussion. Try again.'
            )}
          </p>
        ) : (
          !!data?.skipped &&
          !handled && (
            <p role="alert">
              {t(
                'social_comments_handling_conflict',
                'A new visitor comment arrived. Review it before marking this discussion as handled.'
              )}
            </p>
          )
        ))}
    </div>
  );
}
