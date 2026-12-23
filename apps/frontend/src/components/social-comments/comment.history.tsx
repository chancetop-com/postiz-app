import { FilterContext } from './comment.filters';
import { useContext, useRef, useState } from 'react';
import { SWRConfig } from 'swr';
import type { Interaction } from '@gitroom/helpers/utils/social-comments';
import { useModal } from '@gitroom/frontend/components/ui/use.modal';
import {
  ListState,
  Sentinel,
} from '@gitroom/frontend/components/collaboration/paginated.list';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import { useCommentPages } from './use.comment.pages';

type Visitor = {
  channelId: string;
  generation: string;
  commenter: string;
  visit: (
    item: Interaction,
    commenter: string,
    name: string,
    opener: HTMLElement | null
  ) => void;
  name: string;
};

export function VisitorHistory({
  authorLabelId,
  version,
  ...visitor
}: Visitor & { authorLabelId: string; version?: string }) {
  const t = useT();
  const [opener, show] = useState<HTMLButtonElement>();
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="shrink-0 text-xs text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary dark:text-violet-300"
        aria-describedby={authorLabelId}
        onClick={(event) => show(event.currentTarget)}
      >
        {t('social_comments_history', 'Interaction history')}
      </button>
      {opener && (
        <SWRConfig key={version} value={{ provider: () => new Map() }}>
          <History
            {...visitor}
            opener={opener}
            dismiss={() => show(undefined)}
          />
        </SWRConfig>
      )}
    </>
  );
}

function History({
  channelId,
  generation,
  commenter,
  name,
  visit,
  opener,
  dismiss,
}: Visitor & { opener: HTMLElement | null; dismiss: () => void }) {
  const t = useT();
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const visibility = useContext(FilterContext)?.visibility;
  const label = t('social_comments_history', 'Interaction history');
  const { dialog, onBackdropClick, close } = useModal({
    dismiss,
    opener: opener ?? undefined,
    motion: 'slide',
  });
  const list = useRef<HTMLDivElement>(null);
  const { rows, cursor, next, setSize, isValidating, error, retry } =
    useCommentPages<Interaction>(
      '/social-comments/' +
        channelId +
        '/history?commenter=' +
        encodeURIComponent(commenter) +
        (visibility ? '&visibility=' + visibility : ''),
      undefined,
      generation
    );
  return (
    <dialog
      ref={dialog}
      onClick={onBackdropClick}
      aria-label={label}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className="fixed inset-y-0 my-0 ms-auto me-0 h-dvh max-h-full w-full max-w-md bg-newBgColorInner text-newTextColor backdrop:bg-black/50"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start gap-3 border-b border-newTableBorder p-4">
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">{label}</h2>
            <bdi className="block truncate">{name}</bdi>
          </div>
          <button
            type="button"
            className="rounded-md bg-btnSimple px-3 py-2 text-sm text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary"
            onClick={close}
          >
            {t('close', 'Close')}
          </button>
        </header>
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto">
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => {
                dismiss();
                visit(row, commenter, name, opener);
              }}
              className="block w-full border-b border-newTableBorder p-4 text-start hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary"
            >
              <bdi className="block truncate font-semibold">{row.post}</bdi>
              {row.publishedAt && (
                <time
                  className="block text-xs opacity-75"
                  dateTime={row.publishedAt}
                >
                  {new Date(row.publishedAt).toLocaleString(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </time>
              )}
              <bdi className="mt-2 block whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                {row.text?.trim()
                  ? row.text
                  : t('collaboration_image', 'Image')}
              </bdi>
            </button>
          ))}
          {isValidating ? (
            <ListState />
          ) : error ? (
            <ListState
              message={t('social_comments_failed', 'Could not load comments.')}
              retry={retry}
            />
          ) : cursor ? (
            <Sentinel key={next} root={list} next={next} setSize={setSize} />
          ) : (
            !rows.length && (
              <ListState
                message={t(
                  'social_comments_no_matches',
                  'No discussions match this filter.'
                )}
              />
            )
          )}
        </div>
      </div>
    </dialog>
  );
}
