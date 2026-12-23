import {
  createContext,
  useCallback,
  useContext,
  useState,
  useRef,
  useLayoutEffect,
} from 'react';
import type {
  Discussion,
  SocialComment,
  SocialPost,
} from '@gitroom/helpers/utils/social-comments';

type Detail = {
  post: SocialPost;
  rows: Discussion[];
};
type Change = { hidden: string } | { blocked: string };
type Position<T> = { row: T; index: number };
type Thread = Position<Discussion> & {
  replies: Position<SocialComment>[];
};
type Preview = {
  change: Change;
  posts: Position<SocialPost>[];
  threads: Thread[];
  confirmed: boolean;
};

// Live pages own the cursor and may already include a replacement row from
// the next page. Insert only retained IDs, once, at their previous positions.
function keepPositions<T extends { id: string }>(
  rows: T[],
  kept: Map<string, Position<T>>
) {
  if (!kept.size) return rows;
  const current = new Map(rows.map((row) => [row.id, row]));
  const live = rows.filter((row) => !kept.has(row.id));
  const result: T[] = [];
  let next = 0;
  for (const { index, row } of [...kept.values()].sort(
    (a, b) => a.index - b.index
  )) {
    while (next < live.length && result.length < index)
      result.push(live[next++]);
    result.push(current.get(row.id) ?? row);
  }
  return result.concat(live.slice(next));
}

export function useModerationPreview(source: {
  byPost: boolean;
  list: Discussion[];
  posts: SocialPost[];
}) {
  const [entries, set] = useState<Preview[]>([]);
  // Confirmed deletions outlive detail previews because the queue may still
  // contain stale pages after a failed refresh. Changing channels or workspace
  // remounts this queue and discards its IDs.
  const [removed, setRemoved] = useState(new Set<string>());
  const [versions, setVersions] = useState(new Map<string, number>());
  function replyVersion(id: string, serverVersion?: string) {
    return serverVersion ?? versions.get(id)?.toString();
  }
  function invalidateReplies(ids: string[]) {
    setVersions((previous) => {
      const next = new Map(previous);
      for (const id of ids) next.set(id, (next.get(id) ?? 0) + 1);
      return next;
    });
  }
  // Restoring the last preview must not mark an unseen follow-up as read.
  // Keep the last displayed visitor per affected discussion until exit.
  const [seen, setSeen] = useState(
    new Map<string, string | null | undefined>()
  );
  const clear = useCallback(() => {
    set((previous) => (previous.length ? [] : previous));
    setVersions((previous) => (previous.size ? new Map() : previous));
    setSeen((previous) => (previous.size ? new Map() : previous));
  }, []);
  const expanded = useRef(new Map<string, SocialComment[]>());
  const threads = new Map<string, Thread>();
  for (const entry of entries) {
    for (const thread of entry.threads) {
      const previous = threads.get(thread.row.id);
      threads.set(
        thread.row.id,
        previous
          ? { ...previous, replies: [...previous.replies, ...thread.replies] }
          : thread
      );
    }
  }
  const posts = new Map(
    entries.flatMap((entry) =>
      entry.posts.map((post) => [post.row.id, post] as const)
    )
  );
  const visible = (item: SocialComment) =>
    !removed.has(item.id) && !(item.rootId && removed.has(item.rootId));
  const match = (item?: SocialComment) =>
    item && visible(item) ? item : undefined;
  function cleanPost(post: SocialPost): SocialPost {
    const embedded = post.embeddedComments;
    return {
      ...post,
      match: match(post.match),
      embeddedComments: embedded && { ...embedded, rows: clean(embedded.rows) },
    };
  }
  function clean(rows: Discussion[]): Discussion[] {
    if (!removed.size) return rows;
    return rows
      .filter((row) => !removed.has(row.id))
      .map((row) => ({
        ...row,
        match: match(row.match),
        post: cleanPost(row.post),
        replies: row.replies.filter(visible),
      }));
  }
  const list = clean(
    source.byPost ? source.list : keepPositions(source.list, threads)
  );
  const ordered = keepPositions(source.posts, posts);
  const directory = removed.size ? ordered.map(cleanPost) : ordered;
  const hidden = new Set<string>();
  const blocked = new Set<string>();
  for (const { change, confirmed } of entries) {
    if (!confirmed) continue;
    if ('hidden' in change) hidden.add(change.hidden);
    else blocked.add(change.blocked);
  }
  function message(item: SocialComment) {
    const hide = hidden.has(item.id);
    const block = item.author?.id && blocked.has(item.author.id);
    if (!hide && !block) return item;
    return {
      ...item,
      ...(hide && { hidden: true }),
      ...(block && { blocked: true }),
    };
  }
  function discussions(rows: Discussion[], showAll = false) {
    if (!entries.length && !seen.size) return clean(rows);
    // All visibility owns its page boundaries independently of the list.
    const displayed = showAll
      ? clean(rows)
      : source.byPost
      ? clean(keepPositions(rows, threads))
      : list;
    return displayed.map((row) => {
      if (!seen.has(row.id)) return row;
      const latest = row.handling?.lastSeenVisitorCommentId;
      const current = { ...row, root: message(row.root) };
      if (
        !row.handling ||
        !latest ||
        latest === row.id ||
        latest === seen.get(row.id)
      )
        return current;
      // Do not acknowledge a follow-up on a collapsed, pending or failed
      // page. Both the composer and handling action use this same snapshot.
      return {
        ...current,
        unseen: latest,
        handling: { ...row.handling, lastSeenVisitorCommentId: undefined },
      };
    });
  }
  function replies(row: Discussion, pages: SocialComment[]) {
    const live = new Map(
      [...row.replies, ...pages].map((item) => [item.id, item])
    );
    const kept = new Map(
      threads.get(row.id)?.replies.map((item) => [item.row.id, item])
    );
    return keepPositions([...live.values()], kept)
      .filter(visible)
      .map(message);
  }
  function begin(detail: Detail, change: Change, rootId: string) {
    // The channel event can precede the response. Pin now, but display the
    // new status only after the provider confirms this specific write.
    const byAuthor = (item?: SocialComment) =>
      'blocked' in change && item?.author?.id === change.blocked;
    const children = (row: Discussion) =>
      expanded.current.get(row.id) ?? row.replies;
    const affected = (row: Discussion) =>
      row.id === rootId ||
      byAuthor(row.root) ||
      byAuthor(row.match) ||
      children(row).some(byAuthor);
    const pending: Preview = {
      change,
      confirmed: false,
      threads: (source.byPost ? detail.rows : list).flatMap((row, index) => {
        if (!affected(row)) return [];
        const affectedItem = (item: SocialComment) =>
          'hidden' in change ? item.id === change.hidden : byAuthor(item);
        const replies = children(row).flatMap((reply, index) =>
          affectedItem(reply) ? [{ row: reply, index }] : []
        );
        // Only a missing discussion falls back to the snapshot. Never follow
        // its old cursor after the root left the authorized live page.
        return [
          {
            row: {
              ...row,
              match:
                row.match && affectedItem(row.match) ? row.match : undefined,
              replies: affectedItem(row.root) ? children(row) : [],
              replyCursor: null,
            },
            index,
            replies,
          },
        ];
      }),
      posts: source.byPost
        ? directory.flatMap((row, index) =>
            row.id === detail.post.id ||
            byAuthor(row.match) ||
            row.embeddedComments?.rows.some(affected)
              ? [posts.get(row.id) ?? { row, index }]
              : []
          )
        : [],
    };
    setSeen((previous) => {
      const next = new Map(previous);
      for (const { row } of pending.threads)
        if (!next.has(row.id))
          next.set(row.id, row.handling?.lastSeenVisitorCommentId);
      return next;
    });
    set((previous) => [...previous, pending]);
    return (confirmed: boolean) =>
      set((previous) =>
        previous.flatMap((entry) =>
          entry !== pending
            ? [entry]
            : confirmed
            ? [{ ...entry, confirmed }]
            : []
        )
      );
  }
  function release(change: Change) {
    set((previous) =>
      previous.filter(({ change: old }) =>
        'hidden' in change
          ? !('hidden' in old && change.hidden === old.hidden)
          : !('blocked' in old && change.blocked === old.blocked)
      )
    );
  }
  function remove(rootId: string, id: string) {
    setRemoved((previous) => new Set(previous).add(id));
    set((previous) =>
      previous.flatMap((entry) => {
        if ('hidden' in entry.change && entry.change.hidden === id) return [];
        if (id !== rootId) return [entry];
        const remaining = entry.threads.filter(({ row }) => row.id !== rootId);
        return remaining.length ? [{ ...entry, threads: remaining }] : [];
      })
    );
  }
  return {
    queue: !!entries.length,
    list,
    directory,
    replyVersion,
    invalidateReplies,
    begin,
    release,
    remove,
    clear,
    expanded,
    replies,
    setSeen,
    discussions,
    threads,
  };
}

export const ModerationPreview = createContext<ReturnType<
  typeof useModerationPreview
> | null>(null);
export function usePreview() {
  return useContext(ModerationPreview)!;
}

// Use the same ordered set for rendering and for snapshots, including any
// expanded pages. Store only the affected positions when moderation starts.
export function usePreviewReplies(row: Discussion, pages: SocialComment[]) {
  const preview = usePreview();
  const replies = preview.replies(row, pages);
  useLayoutEffect(() => {
    const loaded = preview.expanded.current;
    loaded.set(row.id, replies);
    return () => {
      loaded.delete(row.id);
    };
  }, [preview.expanded, row.id, replies]);
  return replies;
}

export function useVisibleReplies(
  { id, unseen }: Discussion & { unseen?: string },
  replies: SocialComment[]
) {
  const { setSeen } = usePreview();
  useLayoutEffect(() => {
    if (unseen && replies.some((reply) => reply.id === unseen))
      setSeen((seen) => new Map(seen).set(id, unseen));
  }, [id, unseen, replies, setSeen]);
}
