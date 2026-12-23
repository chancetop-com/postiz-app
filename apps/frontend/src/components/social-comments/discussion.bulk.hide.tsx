import { useState } from 'react';
import useSWRMutation from 'swr/mutation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useModal } from '@gitroom/frontend/components/ui/use.modal';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import type {
  DiscussionScope,
  HandlingItem,
  SocialComment,
} from '@gitroom/helpers/utils/social-comments';

type Selection = DiscussionScope & { generation: string; allMatching?: true };
type Preview = {
  targetId: string;
  author: NonNullable<SocialComment['author']>;
  text?: string;
  reference: string;
};
type Review = {
  scope: Selection & { key: string };
  targets: Preview[];
  opener: HTMLElement;
};
type Result = { hidden: number; failed: number; skipped: number };

const button =
  'rounded-md bg-btnSimple px-3 py-2 text-sm text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60';

function useHideRequest<T>(path: string) {
  const fetch = useFetch();
  return useSWRMutation(
    path,
    async (url: string, { arg }: { arg: object }): Promise<T> => {
      const response = await fetch(
        url,
        { method: 'POST', body: JSON.stringify(arg) },
        { returnHandledResponse: true }
      );
      if (!response.ok) throw response;
      return response.json();
    }
  );
}

function PreviewDialog({
  targets,
  dismiss,
  confirm,
  saving,
  error,
  opener,
}: {
  opener: HTMLElement;
  targets: Preview[];
  dismiss: () => void;
  confirm: (references: string[]) => void;
  saving: boolean;
  error: boolean;
}) {
  const t = useT();
  const title = t('social_comments_bulk_hide', 'Bulk hide');
  const { dialog, onBackdropClick, close } = useModal({ dismiss, opener });
  const [removed, setRemoved] = useState(new Set<string>());
  return (
    <dialog
      aria-label={title}
      aria-modal="true"
      ref={dialog}
      onClick={saving ? undefined : onBackdropClick}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!saving) close();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      className="m-auto w-[min(92vw,36rem)] rounded-2xl p-5 text-newTextColor bg-newBgColorInner shadow-xl backdrop:bg-popup [overflow-wrap:anywhere] space-y-4"
    >
      <h2 className="font-semibold text-base">{title}</h2>
      <p>
        {t(
          'social_comments_bulk_impact',
          'Hiding a top-level comment may also collapse its replies on the platform.'
        )}
      </p>
      <div className="max-h-[48dvh] overflow-y-auto space-y-2">
        {!targets.length && (
          <p role="status">
            {t(
              'social_comments_bulk_empty',
              'No selected comments can be hidden.'
            )}
          </p>
        )}
        {targets.map(({ targetId, author, text }) => (
          <label
            key={targetId}
            className="flex items-start gap-3 rounded-md bg-newTableHeader p-3 focus-within:ring-inset focus-within:ring-2 focus-within:ring-btnPrimary"
          >
            <input
              className="mt-1 size-4 shrink-0 accent-btnPrimary"
              type="checkbox"
              disabled={saving}
              checked={!removed.has(targetId)}
              onChange={(event) => {
                const next = new Set(removed);
                if (event.target.checked) next.delete(targetId);
                else next.add(targetId);
                setRemoved(next);
              }}
            />
            <span className="min-w-0">
              <bdi className="block font-semibold">
                {author.name || author.username || author.id}
              </bdi>
              <bdi className="block whitespace-pre-wrap">
                {text?.trim() ? text : t('collaboration_image', 'Image')}
              </bdi>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p role="alert">
          {t(
            'social_comments_bulk_failed',
            'The result could not be confirmed. Check visibility before trying again.'
          )}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className={button}
          disabled={saving}
          onClick={close}
        >
          {t('cancel', 'Cancel')}
        </button>
        <button
          type="button"
          className="rounded-md bg-btnPrimary text-white px-3 py-2 focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60"
          disabled={saving || error || targets.length === removed.size}
          onClick={() =>
            confirm(
              targets
                .filter((target) => !removed.has(target.targetId))
                .map((target) => target.reference)
            )
          }
        >
          {t('social_comments_bulk_confirm', 'Hide selected comments')}
        </button>
      </div>
    </dialog>
  );
}

export function BulkHide({
  channelId,
  scope,
  choices,
  disabled,
  refresh,
  block,
}: {
  channelId: string;
  scope: Selection;
  choices: Map<string, HandlingItem>;
  disabled: boolean;
  refresh: () => Promise<unknown>;
  block: (status: number) => void;
}) {
  const t = useT();
  const language = useTranslationSettings().resolvedLanguage || 'en';
  const path = '/social-comments/' + channelId + '/bulk-hide';
  const preview = useHideRequest<{ targets: Preview[] }>(path + '/preview');
  const submit = useHideRequest<Result>(path);
  const [review, setReview] = useState<Review>();
  function onError(error: unknown) {
    if (error instanceof Response && [403, 409].includes(error.status))
      block(error.status);
  }
  async function open(opener: HTMLElement) {
    submit.reset();
    const request = { ...scope, key: crypto.randomUUID() };
    try {
      const items = [...choices.values()];
      const { targets } = items.length
        ? await preview.trigger({ ...request, items })
        : { targets: [] };
      setReview({ scope: request, targets, opener });
    } catch (error) {
      onError(error);
    }
  }
  async function confirm(references: string[]) {
    if (!review || submit.isMutating || !references.length) return;
    try {
      await submit.trigger({ ...review.scope, references });
      setReview(undefined);
      await refresh();
    } catch (error) {
      onError(error);
    }
  }
  const result = submit.data;
  return (
    <>
      <button
        type="button"
        className="rounded py-1.5 font-medium text-btnPrimary hover:underline focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-40 dark:text-violet-300"
        disabled={disabled || preview.isMutating || submit.isMutating}
        onClick={(event) => void open(event.currentTarget)}
      >
        {t('social_comments_bulk_hide', 'Bulk hide')}
      </button>
      {preview.error && (
        <p role="alert">
          {t(
            'social_comments_bulk_preview_failed',
            'Could not load the preview. Try again.'
          )}
        </p>
      )}
      {review && (
        <PreviewDialog
          opener={review.opener}
          targets={review.targets}
          dismiss={() => setReview(undefined)}
          confirm={confirm}
          saving={submit.isMutating}
          error={!!submit.error}
        />
      )}
      {result && (
        <p role="status">
          {t(
            'social_comments_bulk_result',
            'Hidden {{hidden}} · Failed {{failed}} · Skipped {{skipped}}',
            {
              hidden: result.hidden.toLocaleString(language),
              failed: result.failed.toLocaleString(language),
              skipped: result.skipped.toLocaleString(language),
            }
          )}
        </p>
      )}
    </>
  );
}
