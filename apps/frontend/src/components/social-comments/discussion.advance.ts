import { useContext, type RefObject } from 'react';
import useSWRMutation from 'swr/mutation';
import type {
  CommentQuery,
  Discussion,
} from '@gitroom/helpers/utils/social-comments';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { FilterContext, queryString } from './comment.filters';
import type { useCommentPages } from './use.comment.pages';

function useDiscussionOrder(channelId: string) {
  const fetch = useFetch();
  return useSWRMutation(
    '/social-comments/' + channelId + '/discussion-order',
    async (path: string, { arg }: { arg: string }): Promise<string[]> => {
      const response = await fetch(
        path + arg,
        { cache: 'no-store' },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw response;
      return response.json();
    }
  );
}

export type AdvanceHold = RefObject<{ id: string; owner: symbol } | undefined>;

export function useAdvance(
  channelId: string,
  pages: ReturnType<typeof useCommentPages<Discussion>>,
  query: CommentQuery,
  select: (id: string) => void,
  holdRef: AdvanceHold,
  postId?: string
) {
  const t = useT();
  const { trigger } = useDiscussionOrder(channelId);
  const queue = useContext(FilterContext);
  const owner = Symbol();
  const current = () => holdRef.current?.owner === owner;
  function order(filters: CommentQuery) {
    const params = new URLSearchParams(queryString(filters, postId));
    params.set('generation', pages.data![0].generation!);
    return trigger('?' + params);
  }
  return {
    async conflict(row: Discussion, message: string, replyId?: string) {
      if (
        query.reply &&
        !(await order(query)).includes(row.id) &&
        (await order({ ...query, reply: undefined })).includes(row.id)
      ) {
        if (!current()) return;
        queue?.review(
          { postId: row.post.id, rootId: row.id, replyId: replyId ?? row.id },
          message,
          postId ? query.sort : undefined
        );
        return;
      }
      if (!current()) return;
      queue?.announce(message);
      select(row.id);
    },
    interrupted() {
      if (!current()) return;
      queue?.announce(
        t(
          'social_comments_check_handling',
          'Reply sent. Check the handling status before continuing.'
        )
      );
    },
    cancelNavigation() {
      holdRef.current = undefined;
    },
    release() {
      if (current()) holdRef.current = undefined;
    },
    async capture(id: string, remainingIds?: string[]) {
      holdRef.current = { id: postId ?? id, owner };
      queue?.announce();
      if (remainingIds) return remainingIds;
      // Preserve the order already shown even if an event moves a loaded
      // discussion while fetching the unseen tail.
      const loaded = pages.rows.map((row) => row.id);
      const remaining = loaded.slice(loaded.indexOf(id) + 1);
      if (pages.cursor) {
        const known = new Set(loaded);
        for (const candidate of await order(query))
          if (!known.has(candidate)) remaining.push(candidate);
      }
      return remaining;
    },
    async next(remaining: string[]) {
      const unhandled = new Set(
        await order({ ...query, handling: 'unhandled' })
      );
      if (!current()) return;
      const next = remaining.find((id) => unhandled.has(id));
      if (next) select(next);
      else
        queue?.announce(
          t(
            'social_comments_queue_end',
            'No more unhandled discussions in this queue.'
          )
        );
      return next;
    },
  };
}
