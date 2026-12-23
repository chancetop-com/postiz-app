import { ModerationPreview } from './use.moderation.preview';
import { useContext } from 'react';
import useSWR from 'swr';
import { useCommentChange } from './use.comment.change';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { SocialComment } from '@gitroom/helpers/utils/social-comments';
import { FiLoader } from '@meronex/icons/fi';
import { ReactionScope } from './comment.reaction';

const button =
  'rounded-md px-3 py-2 text-sm bg-btnSimple text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60';

type BlockList = {
  rows: { authorId: string; name?: string }[];
  canUnblock: boolean;
};
function useBlockedUsers(channel: string) {
  const fetch = useFetch();
  return useSWR<BlockList>(
    '/social-comments/' + channel + '/blocks',
    async (url) => {
      const result = await fetch(
        url,
        { cache: 'no-store' },
        { returnHandledResponse: true }
      );
      if (!result.ok) throw result;
      return result.json();
    },
    { shouldRetryOnError: false }
  );
}
function UnblockButton({
  channel,
  authorId,
  disabled,
  changed,
}: {
  channel: string;
  authorId: string;
  disabled: boolean;
  changed: () => void;
}) {
  const t = useT();
  const { submit, isMutating } = useCommentChange(channel, 'blocks');
  const label = t('social_comments_unblock', 'Unblock');
  return (
    <button
      type="button"
      className={button + ' relative'}
      disabled={disabled || isMutating}
      aria-busy={isMutating}
      aria-label={label}
      onClick={async (event) => {
        const dialog = event.currentTarget.closest('dialog');
        if (await submit({ authorId, blocked: false }, { dialog })) changed();
      }}
    >
      {isMutating && (
        <FiLoader
          className="absolute inset-0 m-auto animate-spin"
          size={16}
          aria-hidden="true"
        />
      )}
      <span className={isMutating ? 'invisible' : undefined}>{label}</span>
    </button>
  );
}

export function useVisitorBlock(item: SocialComment) {
  const scope = useContext(ReactionScope);
  const preview = useContext(ModerationPreview);
  const authorId = item.author?.id;
  const { submit, isMutating } = useCommentChange(scope?.channel.id, 'blocks');
  if (
    !scope ||
    scope.channel.identifier !== 'facebook' ||
    scope.post.access !== 'owner' ||
    !authorId ||
    authorId === scope.channel.internalId ||
    item.ownership !== 'visitor' ||
    !scope.access?.manage ||
    scope.access.actions?.[item.blocked ? 'unblock' : 'block'] !== 'allowed'
  )
    return null;
  return {
    isMutating,
    execute: async (dialog?: HTMLDialogElement | null) => {
      const change = { blocked: authorId };
      const finish = !item.blocked
        ? preview?.begin(scope, change, item.rootId ?? item.parentId ?? item.id)
        : undefined;
      const confirmed = await submit(
        item.blocked
          ? { authorId, blocked: false }
          : {
              authorId,
              blocked: true,
              postId: scope.post.id,
              targetId: item.id,
            },
        { dialog }
      );
      finish?.(confirmed);
      if (confirmed) {
        void scope
          .refresh()
          .catch(() => {})
          .then(() => {
            if (!scope.version)
              preview?.invalidateReplies(scope.rows.map((row) => row.id));
            if (item.blocked) preview?.release(change);
          });
      }
      return confirmed;
    },
  };
}

export function BlockedUsers({
  channel,
  refresh,
}: {
  channel: string;
  refresh?: () => Promise<unknown>;
}) {
  const t = useT();
  const { data, error, mutate } = useBlockedUsers(channel);
  const preview = useContext(ModerationPreview);
  return (
    <section className="space-y-3 border-newTableBorder text-sm [&:not(:first-child)]:border-t [&:not(:first-child)]:pt-3">
      <h3 className="font-semibold">
        {t('social_comments_blocked_users', 'Blocked users')}
      </h3>
      {error ? (
        <button type="button" className={button} onClick={() => void mutate()}>
          {t('collaboration_retry', 'Retry')}
        </button>
      ) : !data ? (
        <p role="status">{t('loading', 'Loading')}</p>
      ) : !data.rows.length ? (
        <p>{t('social_comments_no_blocks', 'No blocked users.')}</p>
      ) : (
        <ul className="space-y-2">
          {data.rows.map(({ authorId, name }) => (
            <li
              key={authorId}
              className="flex items-center justify-between gap-2"
            >
              <div>
                <bdi>{name || authorId}</bdi>
                {name && (
                  <bdi className="block text-xs opacity-75">{authorId}</bdi>
                )}
              </div>
              <UnblockButton
                channel={channel}
                authorId={authorId}
                disabled={!data.canUnblock}
                changed={() => {
                  void mutate();
                  preview?.release({ blocked: authorId });
                  void refresh?.().catch(() => {});
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
