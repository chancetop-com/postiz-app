import { useState, type ReactNode } from 'react';
import { InboxDialog, dialogBody } from './inbox.dialog';
import {
  FiCheckCircle,
  FiGitMerge,
  FiXCircle,
  FiChevronRight,
} from '@meronex/icons/fi';
import type {
  CommentAction,
  SocialComment,
} from '@gitroom/helpers/utils/social-comments';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';

type Run = NonNullable<SocialComment['run']>;
function Decision({ action }: { action: CommentAction }) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const reasons = {
    intent: t(
      'social_comments_tiktok_no_intent',
      'TikTok has not marked this comment as high intent.'
    ),
    blocked: t(
      'social_comments_private_blocked',
      'Unblock this visitor before sending a private message.'
    ),
    used: t(
      'social_comments_private_used',
      'The initial private reply is already reserved'
    ),
    rejected: t(
      'social_comments_run_rejected',
      'The platform rejected the request'
    ),
    unconfirmed: t(
      'social_comments_run_unconfirmed',
      'Delivery could not be confirmed'
    ),
    interrupted: t(
      'social_comments_run_interrupted',
      'Execution was interrupted'
    ),
    permission: t('social_comments_run_permission', 'Permission required'),
    stopped: t('social_comments_run_stopped', 'The recipient opted out'),
    expired: t(
      'social_comments_run_expired',
      'The private reply window expired or is unknown'
    ),
    disabled: t(
      'social_comments_run_disabled',
      'The rule, action or channel is disabled'
    ),
    deleted: t(
      'social_comments_run_deleted',
      'The post or comment was removed or could not be verified'
    ),
    quota: t('social_comments_run_quota', 'Monthly run limit reached'),
  };
  const at = action.status === 'waiting' ? action.enqueuedAt : action.at;
  return (
    <>
      {at && (
        <time className="opacity-80" dateTime={at}>
          {action.status === 'waiting' &&
            t('social_comments_run_enqueued', 'Queued') + ' '}
          {new Date(at).toLocaleString(language, {
            dateStyle: 'medium',
            timeStyle: 'medium',
          })}
        </time>
      )}
      {action.status !== 'waiting' && action.reason && (
        <span>{reasons[action.reason]}</span>
      )}
    </>
  );
}

export function CommentRun({
  run,
  compact,
  excerpt,
}: {
  run: Run;
  compact?: boolean;
  excerpt?: ReactNode;
}) {
  const t = useT();
  const [open, show] = useState(false);
  const label = t('social_comments_run_details', 'Run details');
  const labels = {
    waiting: t('run_waiting', 'Waiting'),
    sent: t('run_sent', 'Sent'),
    failed: t('run_failed', 'Failed'),
    skipped: t('run_skipped', 'Skipped'),
    unknown: t('social_comments_reply_unknown', 'Unknown'),
  };
  const actions = [
    [t('social_comments_public_reply', 'Public reply'), run.public],
    [t('social_comments_run_private', 'Private message'), run.private],
  ] as const;
  const { conversation } = run;
  const outcome = (title: string, action: CommentAction) => (
    <span
      key={title}
      className={
        'inline-flex items-center gap-1 rounded py-0.5 ' +
        (action.status === 'failed'
          ? 'text-red-700 dark:text-red-300'
          : action.status === 'sent'
          ? 'text-emerald-700 dark:text-emerald-300'
          : 'text-[#686b78] dark:text-zinc-300')
      }
    >
      {action.status === 'sent' && <FiCheckCircle aria-hidden="true" />}
      {action.status === 'failed' && <FiXCircle aria-hidden="true" />}
      {title} · {labels[action.status]}
    </span>
  );
  if (compact) {
    const failed =
      run.private?.status === 'failed'
        ? t('social_comments_run_private_failed', 'Private message failed')
        : run.public?.status === 'failed'
        ? t('social_comments_run_public_failed', 'Public reply failed')
        : null;
    const pending = actions.some(([, action]) => action?.status === 'waiting');
    const skipped = actions.some(([, action]) => action?.status === 'skipped');
    const status =
      failed || (pending ? labels.waiting : skipped ? labels.skipped : null);
    return (
      status && (
        <span
          title={run.rule}
          className={
            'shrink-0 max-w-[40%] truncate rounded bg-newTableHeader px-1.5 py-0.5 text-[11px] ' +
            (failed ? 'text-red-700 dark:text-red-300' : '')
          }
        >
          {status}
        </span>
      )
    );
  }
  return (
    <div className="mt-3 rounded-xl bg-[#f7f5ff] px-4 py-3.5 text-[13px] [overflow-wrap:anywhere] dark:bg-violet-950/50">
      <div className="flex items-center gap-2">
        <FiGitMerge
          aria-hidden="true"
          className="shrink-0 text-btnPrimary dark:text-violet-300"
        />
        <bdi className="font-semibold">{run.rule}</bdi>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => show(true)}
          className="ms-auto inline-flex shrink-0 items-center rounded text-xs font-semibold text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
        >
          {label}
          <FiChevronRight aria-hidden="true" className="rtl:rotate-180" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 text-xs">
        {actions.map(([title, action]) => action && outcome(title, action))}
      </div>
      {open && (
        <InboxDialog
          title={label}
          icon={<FiGitMerge aria-hidden="true" />}
          size={run.public && run.private ? 'h-[350px]' : 'h-[272px]'}
          dismiss={() => show(false)}
        >
          {() => (
            <div className={dialogBody}>
              <bdi className="block text-[15px] font-semibold">{run.rule}</bdi>
              {excerpt && (
                <div className="mt-3 rounded-lg bg-newTableHeader px-3 py-2.5 text-[13px]">
                  <div className="line-clamp-2">{excerpt}</div>
                </div>
              )}
              <dl className="mt-4 space-y-3.5 text-[13px]">
                {actions.map(
                  ([title, action]) =>
                    action && (
                      <div key={title} className="ps-0.5">
                        <dt className="font-semibold">
                          {outcome(title, action)}
                        </dt>
                        <dd className="mt-0.5 flex flex-col gap-1 ps-[17px] text-xs text-[#555969] dark:text-zinc-300">
                          <Decision action={action} />
                        </dd>
                      </div>
                    )
                )}
              </dl>
              {conversation && (
                <a
                  href={
                    '/direct-messages?' +
                    new URLSearchParams({
                      integrationId: conversation.integrationId,
                      conversationId: conversation.id,
                    })
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-block text-[13px] text-btnPrimary hover:underline dark:text-violet-300 focus-visible:ring-2 focus-visible:ring-btnPrimary"
                >
                  {t('social_comments_run_conversation', 'View conversation')}
                </a>
              )}
            </div>
          )}
        </InboxDialog>
      )}
    </div>
  );
}
