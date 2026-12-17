'use client';

import { useEffect, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';
import type { ReplyPolicy } from './reply.composer';
import type { Message } from './use.inbox';

export interface ReplyReview {
  messageId: string;
  attempt: number;
  attemptedAt: string;
  availableAt: string;
  canCloseUnconfirmed: boolean;
  text?: string | null;
  echoes: { id: string; occurredAt: string }[];
}

export function ReviewAttempt({
  review,
  policy,
  conversationPath,
  query,
  onResult,
  onReviewUnknown,
  discardDraft,
  busy,
  beginAction,
  releaseAction,
}: {
  review: ReplyReview;
  policy: ReplyPolicy;
  conversationPath: string;
  query: string;
  onResult: (policy: ReplyPolicy, message?: Message) => void;
  onReviewUnknown: () => void;
  discardDraft?: () => void;
  busy: boolean;
  beginAction: () => boolean;
  releaseAction: () => void;
}) {
  const fetch = useFetch();
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const t = useT();
  const [failed, setFailed] = useState(false);
  const [checked, setChecked] = useState(false);
  const [choice, setChoice] = useState<string | null>();
  const draftBlocksLink =
    !!discardDraft && choice !== null && !!review.echoes.length;
  const [openedAt] = useState(Date.now);
  const readyAt =
    (policy.observedAt ?? openedAt) +
    Date.parse(review.availableAt) -
    Date.parse(policy.serverTime);
  const [ready, setReady] = useState(() => Date.now() >= readyAt);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(
      () => setReady(true),
      Math.max(0, readyAt - Date.now())
    );
    return () => clearTimeout(timer);
  }, [readyAt, ready]);
  async function save() {
    if (draftBlocksLink || !checked || choice === undefined || !beginAction())
      return;
    setFailed(false);
    // A link may have invalidated the inbox cursor even if its response
    // never arrived. Only a definite rejection makes editing safe again.
    let mayReset = choice !== null;
    try {
      const response = await fetch(
        conversationPath +
          '/messages/' +
          encodeURIComponent(review.messageId) +
          '/review' +
          query,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(policy.tiktokReview
              ? { checkedTikTok: true }
              : { checkedInstagram: true }),
            expectedAttempt: review.attempt,
            echoId: choice,
          }),
        },
        { returnHandledResponse: true }
      );
      if ([400, 401, 403, 404, 409].includes(response.status)) mayReset = false;
      const data = await response.json();
      if (!response.ok) {
        if (!mayReset && data?.eligibility) onResult(data);
        throw new Error();
      }
      if (
        !data?.eligibility ||
        data.message?.id !== review.messageId ||
        (choice !== null && data.message.sendState !== 'accepted')
      )
        throw new Error();
      onResult(data, data.message);
    } catch {
      if (mayReset) onReviewUnknown();
      else setFailed(true);
    } finally {
      if (!mayReset) releaseAction();
    }
  }

  if (!ready) return null;
  const wait = (
    <p className="mb-2 text-sm">
      {t(
        'dm_review_wait',
        'If you cannot verify a match, wait for a new customer message.'
      )}
    </p>
  );
  if (!review.canCloseUnconfirmed && !review.echoes.length) return wait;
  return (
    <fieldset
      disabled={busy}
      className="mb-3 max-h-[35vh] space-y-2 overflow-auto rounded-lg bg-btnSimple p-3 text-sm"
    >
      <p>
        <time dateTime={review.attemptedAt}>
          {new Date(review.attemptedAt).toLocaleString(locale)}
        </time>
        {review.text && (
          <span className="block whitespace-pre-wrap font-medium [overflow-wrap:anywhere]">
            {review.text}
          </span>
        )}
      </p>
      <label className="flex items-start gap-2">
        <input
          className="mt-1"
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
        />
        {policy.tiktokReview
          ? t(
              'dm_tiktok_checked',
              'I checked this conversation on TikTok. This attempt will never be resent.'
            )
          : t(
              'dm_ig_checked',
              'I checked this conversation on Instagram. This attempt will never be resent.'
            )}
      </label>
      {review.echoes.map((echo) => (
        <label key={echo.id} className="flex items-start gap-2">
          <input
            className="mt-1"
            type="radio"
            name="review-result"
            checked={choice === echo.id}
            onChange={() => setChoice(echo.id)}
          />
          <span>
            {t(
              'dm_ig_link',
              'I verified the matching sent message. Link it to this reply.'
            )}{' '}
            <time dateTime={echo.occurredAt}>
              {new Date(echo.occurredAt).toLocaleString(locale)}
            </time>
          </span>
        </label>
      ))}
      {review.canCloseUnconfirmed ? (
        <label className="flex items-start gap-2">
          <input
            className="mt-1"
            type="radio"
            name="review-result"
            checked={choice === null}
            onChange={() => setChoice(null)}
          />
          {t('dm_ig_close', 'Close without confirming delivery.')}
        </label>
      ) : policy.tiktokReview ? null : (
        wait
      )}
      {draftBlocksLink && !busy && (
        <div className="flex flex-wrap items-center gap-2">
          <span role="status">
            {t(
              'dm_review_draft',
              'Send or clear your draft before linking a sent message.'
            )}
          </span>
          <button type="button" className="underline" onClick={discardDraft}>
            {t('dm_discard_draft', 'Discard draft')}
          </button>
        </div>
      )}
      <Button
        disabled={draftBlocksLink || !checked || choice === undefined || busy}
        onClick={save}
      >
        {t('dm_ig_save', 'Save review')}
      </Button>
      {failed && (
        <p role="alert">
          {t(
            'dm_retry_changed',
            'This reply has changed. Check its latest status.'
          )}
        </p>
      )}
    </fieldset>
  );
}
