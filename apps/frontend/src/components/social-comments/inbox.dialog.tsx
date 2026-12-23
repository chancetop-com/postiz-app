'use client';

import { useState, type ReactNode } from 'react';
import { FiFilter, FiLoader, FiX } from '@meronex/icons/fi';
import { useDialog } from '@gitroom/frontend/components/ui/use.modal';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const dialogBody =
  'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4';
export const dialogFooter =
  'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-newTableBorder px-5 py-3.5';
export const secondary =
  'h-9 rounded-lg border border-newTableBorder px-4 text-[13px] font-medium hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary';
export const primary =
  'h-9 rounded-lg bg-btnPrimary px-4 text-[13px] font-semibold text-white hover:brightness-110 focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-50';

export function InboxDialog({
  title,
  icon,
  size,
  dismiss,
  children,
}: {
  title: string;
  icon: ReactNode;
  size: string;
  dismiss: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const t = useT();
  const { dialog, close, events } = useDialog(dismiss, undefined);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      aria-modal="true"
      {...events}
      className="fixed inset-0 m-0 h-full max-h-full w-full max-w-full items-center justify-center bg-popup p-3 text-sm text-newTextColor backdrop:bg-transparent open:flex"
    >
      <div
        className={
          'flex w-full max-w-[500px] max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-2xl border border-newTableBorder bg-newBgColorInner shadow-xl [overflow-wrap:anywhere] ' +
          size
        }
      >
        <header className="flex shrink-0 items-center gap-2.5 border-b border-newTableBorder px-5 py-3.5">
          <span className="text-lg text-btnPrimary dark:text-violet-300">
            {icon}
          </span>
          <h2 className="min-w-0 flex-1 text-[17px] font-semibold">{title}</h2>
          <button
            type="button"
            aria-label={t('close', 'Close')}
            className="grid size-8 place-items-center rounded-lg text-[#686b78] hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-zinc-300"
            onClick={close}
          >
            <FiX size={18} aria-hidden="true" />
          </button>
        </header>
        {children(close)}
      </div>
    </dialog>
  );
}

export function InboxConfirmation({
  title,
  icon,
  children,
  label,
  busy,
  destructive,
  dismiss,
  onConfirm,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  label: string;
  busy: boolean;
  destructive?: boolean;
  dismiss: () => void;
  onConfirm: (dialog: HTMLDialogElement | null) => void;
}) {
  const t = useT();
  return (
    <InboxDialog
      title={title}
      icon={
        <span
          className={
            'grid size-8 place-items-center rounded-lg ' +
            (destructive
              ? 'bg-red-50 text-red-600 dark:bg-red-400/15 dark:text-red-300'
              : 'bg-violet-50 dark:bg-violet-400/15')
          }
        >
          {icon}
        </span>
      }
      size="!max-w-[420px]"
      dismiss={dismiss}
    >
      {(close) => (
        <>
          <div
            className={
              dialogBody +
              ' space-y-3 text-start text-sm leading-6 text-[#555969] dark:text-zinc-300'
            }
          >
            {children}
          </div>
          <footer className={dialogFooter}>
            <button
              type="button"
              className={secondary + ' min-w-[76px]'}
              onClick={close}
              disabled={busy}
            >
              {t('cancel', 'Cancel')}
            </button>
            <button
              type="button"
              className={
                primary +
                ' relative min-w-[76px]' +
                (destructive ? ' !bg-red-600' : '')
              }
              aria-label={label}
              aria-busy={busy}
              disabled={busy}
              onClick={(event) =>
                onConfirm(event.currentTarget.closest('dialog'))
              }
            >
              {busy && (
                <FiLoader
                  size={15}
                  className="absolute inset-0 m-auto animate-spin"
                  aria-hidden="true"
                />
              )}
              <span className={busy ? 'invisible' : undefined}>{label}</span>
            </button>
          </footer>
        </>
      )}
    </InboxDialog>
  );
}

function day(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

const dateField =
  'min-w-0 w-full rounded-lg border border-newTableBorder bg-newBgColorInner p-2 text-[13px] focus-visible:ring-2 focus-visible:ring-btnPrimary';
type Range = { from?: string; to?: string };
export function FilterDialog<T extends Range>({
  query,
  apply,
  dismiss,
  children,
  kind,
}: {
  kind: 'comments' | 'mentions' | 'live';
  query: T;
  apply: (query: T) => void;
  dismiss: () => void;
  children: (draft: T, edit: (value: T) => void) => ReactNode;
}) {
  const t = useT();
  const [draft, edit] = useState(query);
  const [start, setStart] = useState(day(query.from));
  const [end, setEnd] = useState(day(query.to));
  const [error, fail] = useState(false);
  function days(count: number) {
    const now = new Date();
    setEnd(count ? day(now.toISOString()) : '');
    now.setDate(now.getDate() - count + 1);
    setStart(count ? day(now.toISOString()) : '');
    fail(false);
  }
  const live = kind === 'live';
  return (
    <InboxDialog
      title={
        kind === 'mentions'
          ? t('social_mentions_filter_title', 'Filter mentions')
          : t('social_comments_filter_title', 'Filter comments')
      }
      icon={<FiFilter aria-hidden="true" />}
      size={
        live ? 'h-[246px]' : kind === 'mentions' ? 'h-[496px]' : 'h-[580px]'
      }
      dismiss={dismiss}
    >
      {(close) => (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (start && end && start > end) return fail(true);
            // Applying a live filter can unmount this dialog until the next
            // page arrives. Clear the open state before changing the query.
            dismiss();
            apply(
              live
                ? draft
                : {
                    ...draft,
                    from: start
                      ? new Date(start + 'T00:00:00').toISOString()
                      : undefined,
                    to: end
                      ? new Date(end + 'T23:59:59.999').toISOString()
                      : undefined,
                  }
            );
          }}
        >
          <div className={dialogBody}>
            <div className="grid grid-cols-1 gap-3 text-[13px] font-medium [&>label]:grid [&>label]:grid-cols-[minmax(96px,28%)_minmax(0,1fr)] [&>label]:items-center [&>label]:gap-3">
              {children(draft, edit)}
            </div>
            {!live && (
              <fieldset className="mt-5 space-y-3 border-t border-newTableBorder pt-4">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="me-auto text-[13px] font-semibold">
                    {kind === 'mentions'
                      ? t('social_mentions_date', 'Mention date')
                      : t(
                          'social_comments_activity_date',
                          'Last activity date'
                        )}
                  </span>
                  {(
                    [
                      [1, t('today', 'Today')],
                      [7, t('social_comments_week', 'Last 7 days')],
                      [30, t('social_comments_month', 'Last 30 days')],
                      [0, t('social_comments_all_time', 'All time')],
                    ] as const
                  ).map(([count, label]) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => days(count)}
                      className="rounded-md bg-newTableHeader px-2.5 py-1.5 text-xs hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary dark:hover:text-violet-300"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    className={dateField}
                    aria-label={t('social_comments_start', 'Start date')}
                    max="9999-12-31"
                    type="date"
                    value={start}
                    onChange={(e) => {
                      setStart(e.target.value);
                      fail(false);
                    }}
                  />
                  <span aria-hidden="true" className="opacity-50">
                    –
                  </span>
                  <input
                    className={dateField}
                    aria-label={t('social_comments_end', 'End date')}
                    max="9999-12-31"
                    type="date"
                    value={end}
                    onChange={(e) => {
                      setEnd(e.target.value);
                      fail(false);
                    }}
                  />
                </div>
                {error && (
                  <p
                    role="alert"
                    className="text-xs text-red-600 dark:text-red-300"
                  >
                    {t(
                      'social_comments_invalid_range',
                      'The end date must be on or after the start date.'
                    )}
                  </p>
                )}
              </fieldset>
            )}
          </div>
          <footer className={dialogFooter}>
            <button
              type="button"
              className="me-auto rounded-md py-2 text-[13px] text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
              onClick={() => {
                edit({} as T);
                days(0);
              }}
            >
              {t('direct_messages_clear_filters', 'Clear filters')}
            </button>
            <button type="button" className={secondary} onClick={close}>
              {t('cancel', 'Cancel')}
            </button>
            <button type="submit" className={primary}>
              {t('apply', 'Apply')}
            </button>
          </footer>
        </form>
      )}
    </InboxDialog>
  );
}
