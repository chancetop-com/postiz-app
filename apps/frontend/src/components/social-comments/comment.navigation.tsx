import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  CommentQuery,
  CommentSort,
} from '@gitroom/helpers/utils/social-comments';
import type { FilterLabels } from './comment.filters';
import { CommentDrafts } from './comment.composer';
import type { PostTarget } from './post.directory';

type Jump = {
  byPost: boolean;
  generation?: string;
  filters: CommentQuery;
  notice?: string;
  sorts?: { list?: CommentSort; posts?: CommentSort; detail?: CommentSort };
  labels?: FilterLabels;
  target: PostTarget;
};
type Navigation = {
  destination?: Jump;
  jump: (
    fromPost: boolean,
    destination: Jump,
    opener?: HTMLElement | null
  ) => void;
  restore?: () => void;
  original?: boolean;
  suspended?: boolean;
};
const Context = createContext<Navigation | null>(null);
export function useNavigation() {
  return useContext(Context)!;
}

// Keep a single live origin. Nested jumps replace the temporary queue, never
// the original panes or the personal draft store shared by both views.
export function QueueNavigation({ children }: { children: ReactNode }) {
  const [visit, setVisit] = useState<{
    id: number;
    original: boolean;
    destination: Jump;
  }>();
  const origin = useRef<HTMLElement | null>(null);
  function jump(
    fromPost: boolean,
    destination: Jump,
    opener?: HTMLElement | null
  ) {
    if (!visit)
      origin.current =
        opener ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
    setVisit({
      id: (visit?.id ?? 0) + 1,
      original: visit?.original ?? fromPost,
      destination,
    });
  }
  useLayoutEffect(() => {
    if (!visit) {
      origin.current?.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [visit]);
  return (
    <>
      <Context.Provider value={{ jump, suspended: !!visit }}>
        {children}
      </Context.Provider>
      {visit && (
        <Context.Provider
          key={visit.id}
          value={{
            jump,
            destination: visit.destination,
            original: visit.original,
            restore: () => setVisit(undefined),
          }}
        >
          <CommentDrafts>{children}</CommentDrafts>
        </Context.Provider>
      )}
    </>
  );
}
