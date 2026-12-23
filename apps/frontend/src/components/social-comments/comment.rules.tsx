import { useState } from 'react';
import { FiSliders } from '@meronex/icons/fi';
import { dialogBody, InboxDialog } from './inbox.dialog';
import { BlockedUsers } from './comment.blocks';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { CommentKeywords } from './comment.keywords';

type Props = {
  channel: Integrations;
  subscribed: boolean;
  refresh?: () => Promise<unknown>;
};
function RulesDialog({
  channel,
  subscribed,
  refresh,
  dismiss,
}: Props & { dismiss: () => void }) {
  const t = useT();
  return (
    <InboxDialog
      title={t('social_comments_manage_rules', 'Manage rules')}
      icon={<FiSliders aria-hidden="true" />}
      dismiss={dismiss}
      size={
        !subscribed
          ? 'h-[246px]'
          : channel.identifier === 'facebook'
          ? 'h-[536px]'
          : 'h-[414px]'
      }
    >
      {(close) =>
        subscribed ? (
          <CommentKeywords channel={channel} close={close} refresh={refresh} />
        ) : (
          <div className={dialogBody}>
            <BlockedUsers channel={channel.id} refresh={refresh} />
          </div>
        )
      }
    </InboxDialog>
  );
}

export function ManageRules({
  pending,
  ...props
}: Props & { pending: boolean }) {
  const t = useT();
  const [open, show] = useState(false);
  // Keep the toolbar in place until this channel's subscription is known.
  if (!pending && !props.subscribed && props.channel.identifier !== 'facebook')
    return null;
  return (
    <>
      <button
        type="button"
        className="flex size-8 items-center justify-center rounded-lg text-[#686b78] hover:bg-boxHover hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-zinc-300"
        aria-label={t('social_comments_manage_rules', 'Manage rules')}
        title={t(
          'social_comments_manage_rules_for',
          'Manage rules for {{name}}',
          { name: props.channel.name }
        )}
        disabled={pending}
        aria-busy={pending || undefined}
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          stroke="currentColor"
          fill="none"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <path d="M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11" />
          <circle cx="10" cy="6" r="2" />
          <circle cx="16" cy="12" r="2" />
          <circle cx="8" cy="18" r="2" />
        </svg>
      </button>
      {open && <RulesDialog {...props} dismiss={() => show(false)} />}
    </>
  );
}
