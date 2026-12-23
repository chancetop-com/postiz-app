import { FiEyeOff, FiEye, FiTrash2, FiLoader } from '@meronex/icons/fi';
import { useContext, useState } from 'react';
import { InboxConfirmation } from './inbox.dialog';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useCommentChange } from './use.comment.change';
import {
  mayModerate,
  type CommentModeration,
  type Discussion,
  type SocialComment,
  type CommentCapabilities,
} from '@gitroom/helpers/utils/social-comments';

import { usePreview } from './use.moderation.preview';
import { ReactionScope } from './comment.reaction';

type Target = { row: Discussion; item: SocialComment };

function DeleteDialog({
  row,
  item,
  dismiss,
  remove,
  busy,
}: Target & { dismiss: () => void; remove: () => void; busy: boolean }) {
  const t = useT();
  const title = t('social_comments_delete_target', 'Delete this comment?');
  const excerpt = (message: SocialComment) => (
    <div className="rounded-lg bg-newTableHeader px-3 py-2.5 text-sm text-newTextColor">
      <bdi className="block font-semibold">
        {message.author?.name ||
          message.author?.username ||
          message.author?.id ||
          t('social_comments_unknown', 'Unknown commenter')}
      </bdi>
      <bdi className="block whitespace-pre-wrap">
        {message.text?.trim()
          ? message.text
          : t('collaboration_image', 'Image')}
      </bdi>
    </div>
  );
  return (
    <InboxConfirmation
      title={title}
      icon={<FiTrash2 size={17} aria-hidden="true" />}
      label={t('delete', 'Delete')}
      busy={busy}
      destructive
      dismiss={dismiss}
      onConfirm={remove}
    >
      {excerpt(item)}
      <p className="text-sm">
        {t('social_comments_affected', 'Affected discussion')} ·{' '}
        <bdi>{row.post.title || row.post.caption || row.post.id}</bdi>
      </p>
      {row.id !== item.id && excerpt(row.root)}
      <p className="text-sm">
        {t(
          'social_comments_delete_impact',
          'The platform may also remove replies. Sent private messages remain.'
        )}
      </p>
    </InboxConfirmation>
  );
}

export function Moderation({
  row,
  item,
  channel,
  access,
  refresh,
  block,
  retire,
}: Target & {
  channel: { id: string; identifier: string; internalId?: string };
  access?: CommentCapabilities;
  refresh: () => Promise<unknown>;
  block: (status: number) => void;
  retire?: () => void;
}) {
  const t = useT();
  const { submit, isMutating } = useCommentChange(channel.id, 'moderate');
  const preview = usePreview();
  const scope = useContext(ReactionScope);
  const [confirm, ask] = useState(false);
  const visibility = item.hidden ? 'restore' : 'hide';
  const allowed = (action: CommentModeration['action']) =>
    mayModerate(
      channel.identifier,
      access,
      row.post,
      item,
      action,
      channel.internalId
    );
  async function execute(action: CommentModeration['action']) {
    if (isMutating || !allowed(action)) return;
    const change = { hidden: item.id };
    const finish =
      action === 'hide' && scope
        ? preview.begin(scope, change, row.id)
        : undefined;
    const confirmed = await submit(
      {
        action,
        postId: row.post.id,
        rootId: row.id,
        targetId: item.id,
      },
      {
        onRejected(status) {
          if ([403, 409].includes(status)) block(status);
          if (status === 422) void refresh().catch(() => {});
        },
      }
    );
    finish?.(confirmed);
    if (action === 'delete') ask(false);
    if (!confirmed) return;
    if (action !== 'restore') retire?.();
    if (action === 'delete') preview.remove(row.id, item.id);
    await refresh().catch(() => {});
    if (!scope?.version && item.id !== row.id)
      preview.invalidateReplies([row.id]);
    if (action === 'restore') preview.release(change);
  }
  if (!allowed(visibility) && !allowed('delete')) return null;
  return (
    <>
      <span className="order-last ms-auto inline-flex items-center gap-1">
        {allowed(visibility) && (
          <button
            type="button"
            title={
              item.hidden
                ? t('social_comments_restore', 'Restore')
                : t('social_comments_hide', 'Hide')
            }
            aria-label={
              item.hidden
                ? t('social_comments_restore', 'Restore')
                : t('social_comments_hide', 'Hide')
            }
            className="rounded-md p-1.5 hover:bg-boxHover hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60"
            disabled={isMutating}
            aria-busy={isMutating && !confirm}
            onClick={() => execute(visibility)}
          >
            {isMutating && !confirm ? (
              <FiLoader size={17} className="animate-spin" aria-hidden="true" />
            ) : item.hidden ? (
              <FiEye size={17} aria-hidden="true" />
            ) : (
              <FiEyeOff size={17} aria-hidden="true" />
            )}
          </button>
        )}
        {allowed('delete') && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={t('delete', 'Delete')}
            title={t('delete', 'Delete')}
            className="rounded-md p-1.5 hover:bg-red-50 hover:text-red-700 focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60"
            disabled={isMutating}
            onClick={() => ask(true)}
          >
            <FiTrash2 size={16} aria-hidden="true" />
          </button>
        )}
      </span>
      {confirm && (
        <DeleteDialog
          item={item}
          row={row}
          dismiss={() => ask(false)}
          busy={isMutating}
          remove={() => execute('delete')}
        />
      )}
    </>
  );
}
