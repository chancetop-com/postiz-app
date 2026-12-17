'use client';

import { FiShare2 } from '@meronex/icons/fi';
import useSWRMutation from 'swr/mutation';
import { CloseIcon } from '@gitroom/frontend/components/ui/icons';
import { useDialog } from './use.drawer';
import { DrawerHint, hint, toolStyle } from './drawer.hint';
import { useEffect, useState, useId, useRef } from 'react';
import useSWRInfinite from 'swr/infinite';
import { SWRConfig } from 'swr';
import { Button } from '@gitroom/react/form/button';
import {
  ListState,
  Sentinel,
} from '@gitroom/frontend/components/collaboration/paginated.list';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { ReplyPolicy } from './reply.composer';

export type ImageObservation = {
  conversationType?: 'SINGLE' | 'STRANGER';
  imageAllowed?: boolean | null;
  imageObservedAt?: string | null;
  probedAt?: string | null;
};

export function useImageAccess(
  path: string | null,
  capability: ImageObservation | undefined,
  enabled: boolean
) {
  const fetch = useFetch();
  const t = useT();
  // Each probe publishes an inbox event. The result and timestamp must
  // not themselves trigger another probe.
  const scope = JSON.stringify([
    path,
    capability?.probedAt,
    capability?.conversationType,
  ]);
  const opened = useRef<string | null>(null);
  const { trigger, data, isMutating, error } = useSWRMutation(
    path,
    async (url: string) => {
      const baseline = capability?.imageObservedAt;
      const response = await fetch(
        url,
        { method: 'POST' },
        { returnHandledResponse: true }
      );
      const result = await response.json();
      return {
        scope,
        baseline,
        superseded:
          response.status === 409 && result?.reason === 'image_unknown',
        item: response.ok ? (result as ImageObservation) : undefined,
        blocked:
          !response.ok && result?.eligibility
            ? (result as ReplyPolicy)
            : undefined,
      };
    },
    { populateCache: false, revalidate: false, throwOnError: false }
  );

  useEffect(() => {
    if (!path || !enabled || opened.current === scope) return;
    opened.current = scope;
    void trigger();
  }, [enabled, path, scope, trigger]);

  if (!path) return;
  const checking = enabled && (isMutating || (!error && data?.scope !== scope));
  const observed = !error && data?.scope === scope ? data.item : undefined;
  // A concurrent check can supersede ours (409). Only trust an observation
  // newer than the one already visible when this check started.
  const since = observed?.imageObservedAt ?? data?.baseline;
  const item =
    !error &&
    data?.scope === scope &&
    (observed || data.superseded) &&
    capability?.imageObservedAt &&
    (!since || Date.parse(capability.imageObservedAt) > Date.parse(since))
      ? capability
      : observed;
  const allowed = enabled && !checking && item?.imageAllowed === true;

  return {
    allowed,
    checking,
    reason: checking
      ? t('dm_image_checking', 'Checking image access…')
      : item?.imageAllowed === false
      ? t('dm_image_denied', 'Images unavailable in this conversation')
      : t(
          'dm_image_reopen',
          'Image access unknown. Reopen the conversation to try again.'
        ),
    observedAt: !checking ? item?.imageObservedAt : undefined,
    // Opening the drawer only establishes picker availability. Confirm
    // again before uploading any bytes, including after a text reply.
    async check(onBlocked: (policy: ReplyPolicy) => void) {
      const result = await trigger();
      if (result?.blocked) onBlocked(result.blocked);
      return result?.scope === scope && result?.item?.imageAllowed === true;
    },
  };
}

type Post = {
  id: string;
  title: string;
  publishedAt?: string;
  selection: string;
};
function PostDate({ publishedAt }: { publishedAt: string }) {
  return (
    <time dateTime={publishedAt}>
      {newDayjs(publishedAt).format('YYYY-MM-DD HH:mm')}
    </time>
  );
}

type PostPage = { posts: Post[]; cursor?: string };
export type PostIntent = {
  ownPostId: string;
  postSelection: string;
  clientIdempotencyKey: string;
};

function useOwnPosts(path: string) {
  const fetch = useFetch();
  return useSWRInfinite<PostPage>(
    (index, previous: PostPage | null) => {
      if (!index) return path;
      if (!previous?.cursor) return null;
      return path + '&' + new URLSearchParams({ cursor: previous.cursor });
    },
    async (url: string) => {
      const response = await fetch(url, {}, { returnHandledResponse: true });
      if (!response.ok) throw new Error('Posts unavailable');
      return response.json();
    },
    {
      shouldRetryOnError: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateFirstPage: false,
    }
  );
}

type PickerProps = {
  path: string;
  disabled: boolean;
  intent?: PostIntent;
  select: (item?: PostIntent) => void;
  send: (intent: PostIntent) => Promise<boolean>;
  notice?: string;
};

export function OwnPostPicker(props: PickerProps) {
  const t = useT();
  const [opener, open] = useState<HTMLButtonElement>();
  const label = t('dm_my_posts', 'My posts');
  return (
    <>
      <button
        type="button"
        className={toolStyle}
        disabled={props.disabled}
        aria-haspopup="dialog"
        aria-label={label}
        {...hint(t('dm_share_post', 'Share post'))}
        onClick={(e) => open(e.currentTarget)}
      >
        <FiShare2 size={18} />
      </button>
      {opener && (
        <SWRConfig value={{ provider: () => new Map() }}>
          <OwnPostDialog
            {...props}
            opener={opener}
            dismiss={() => open(undefined)}
          />
        </SWRConfig>
      )}
    </>
  );
}

function OwnPostDialog({
  path,
  disabled,
  intent,
  select,
  send,
  notice,
  opener,
  dismiss,
}: PickerProps & { opener: HTMLButtonElement; dismiss: () => void }) {
  const t = useT();
  const [attempted, setAttempted] = useState(false);
  const { dialog, close, events } = useDialog(() => {
    if (!attempted) select(undefined);
    dismiss();
  }, opener);
  const list = useRef<HTMLDivElement>(null);
  const { data, error, isValidating, setSize, mutate } = useOwnPosts(path);
  // Pages can overlap if a post changes while this dialog is open.
  const posts = Array.from(
    new Map(
      data?.flatMap((page) =>
        page.posts.map((post) => [post.id, post] as const)
      )
    ).values()
  );
  const more = !!data?.at(-1)?.cursor;
  const selected = posts.find((post) => post.id === intent?.ownPostId);
  const label = t('dm_my_posts', 'My posts');
  const group = useId();
  const prompt = t('dm_choose_post', 'Choose a recent post');
  function caption(post: Post) {
    const title = post.title?.trim();
    return title && title !== post.id
      ? title
      : t('dm_untitled_post', 'Untitled post');
  }
  function choose(post: Post) {
    if (
      intent?.ownPostId === post.id &&
      intent.postSelection === post.selection
    )
      return;
    setAttempted(false);
    select({
      ownPostId: post.id,
      postSelection: post.selection,
      clientIdempotencyKey: crypto.randomUUID(),
    });
  }
  async function share() {
    if (disabled || !selected || !intent) return;
    setAttempted(true);
    if (await send({ ...intent, postSelection: selected.selection })) {
      select(undefined);
      close();
    }
  }
  return (
    <dialog
      ref={dialog}
      {...events}
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 m-auto w-[48rem] max-w-[94vw] rounded-2xl bg-newBgColorInner p-0 text-newTextColor shadow-xl backdrop:bg-popup backdrop:backdrop-blur-sm"
    >
      <div className="flex h-[min(80dvh,46rem)] flex-col text-sm mobile:h-[86dvh]">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-newTableBorder px-5 py-4 mobile:px-4 mobile:py-3">
          <div>
            <h3 className="text-xl font-semibold">{label}</h3>
            <p className="text-sm text-newTextColor/70 mobile:hidden">
              {prompt}
            </p>
          </div>
          <button
            type="button"
            className={toolStyle}
            aria-label={t('close', 'Close')}
            {...hint(t('close', 'Close'), 'dm-post-tip')}
            onClick={close}
          >
            <CloseIcon />
          </button>
        </header>
        <div
          ref={list}
          aria-busy={isValidating}
          className={
            posts.length
              ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain'
              : 'flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain'
          }
        >
          {posts.map((post) => (
            <label
              className="flex w-full cursor-pointer items-center gap-4 border-b border-newTableBorder px-5 py-4 text-start hover:bg-boxHover has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-btnPrimary has-[:checked]:bg-boxFocused has-[:checked]:text-textItemFocused has-[:disabled]:cursor-not-allowed mobile:gap-2 mobile:px-4"
              key={post.id}
            >
              <span className="min-w-0 flex-1 space-y-1">
                <span className="line-clamp-2 text-[15px] font-semibold [overflow-wrap:anywhere]">
                  {caption(post)}
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-newTextColor/70 mobile:flex-col mobile:gap-y-0">
                  <span>ID · {post.id}</span>
                  {post.publishedAt && (
                    <PostDate publishedAt={post.publishedAt} />
                  )}
                </span>
              </span>
              <input
                type="radio"
                name={group}
                value={post.id}
                className="size-[18px] shrink-0 cursor-pointer accent-btnPrimary disabled:cursor-not-allowed"
                disabled={disabled}
                checked={selected?.id === post.id}
                onChange={() => choose(post)}
              />
            </label>
          ))}
          {error ? (
            <ListState
              message={t('dm_post_load_error', 'Could not load posts.')}
              retry={() =>
                void (data?.length ? setSize(data.length + 1) : mutate())
              }
            />
          ) : isValidating || !data ? (
            <ListState />
          ) : more ? (
            <>
              {typeof IntersectionObserver !== 'undefined' && (
                <Sentinel
                  root={list}
                  next={data.length + 1}
                  setSize={setSize}
                />
              )}
              <Button
                className="mx-auto"
                onClick={() => void setSize(data.length + 1)}
              >
                {t('load_more', 'Load more')}
              </Button>
            </>
          ) : (
            !posts.length && (
              <ListState message={t('no_posts_found', 'No posts found')} />
            )
          )}
        </div>
        {notice && (disabled || attempted) && (
          <p role="status" className="px-5 pt-2">
            {notice}
          </p>
        )}
        <div className="flex shrink-0 items-center justify-end gap-3 border-t border-newTableBorder p-4 mobile:flex-wrap mobile:gap-2">
          <div
            className="me-auto flex min-h-9 min-w-0 flex-1 flex-col justify-center text-xs text-newTextColor/70 mobile:basis-full"
            role="status"
            aria-atomic="true"
          >
            {selected ? (
              <>
                <span className="truncate text-sm font-semibold text-newTextColor">
                  {caption(selected)}
                </span>
                {selected.publishedAt ? (
                  <PostDate publishedAt={selected.publishedAt} />
                ) : (
                  <span>ID · {selected.id}</span>
                )}
              </>
            ) : (
              <span className="hidden mobile:block">{prompt}</span>
            )}
          </div>
          <button
            type="button"
            className="shrink-0 rounded-lg bg-btnSimple px-4 py-2 hover:bg-boxHover"
            onClick={close}
          >
            {t('cancel', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={disabled || !selected}
            onClick={() => void share()}
            className="shrink-0 rounded-lg bg-btnPrimary px-4 py-2 font-medium text-white disabled:opacity-40"
          >
            {t('dm_share_post', 'Share post')}
          </button>
        </div>
      </div>
      <DrawerHint id="dm-post-tip" />
    </dialog>
  );
}
