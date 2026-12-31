'use client';

import { createContext, useCallback, useState } from 'react';
import {
  tikTokMessages,
  TikTokIssue,
} from '@gitroom/helpers/utils/tiktok.direct';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export function tikTokIssueText(
  t: ReturnType<typeof useT>,
  issue: TikTokIssue
) {
  return t('tiktok_direct_' + issue, tikTokMessages[issue]);
}

export type TikTokReview = {
  blocked?: string;
  branded: boolean;
  correct: (issue?: TikTokIssue) => void;
};

type Report = (id: string, review?: TikTokReview) => void;
export const TikTokReviewContext = createContext<Report>(() => {});

// One composer can contain multiple independent react-hook-form portals.
export function useTikTokReviews() {
  const [reviews, setReviews] = useState<Record<string, TikTokReview>>({});
  const report = useCallback<Report>((id, review) => {
    setReviews((current) => {
      const next = { ...current };
      if (review) next[id] = review;
      else delete next[id];
      return next;
    });
  }, []);
  return { reviews, report };
}

export type TikTokTarget = TikTokReview & {
  id: string;
  name: string;
  date?: string;
};

export function TikTokConsent({ channels }: { channels: TikTokTarget[] }) {
  const t = useT();
  if (!channels.length) return null;
  const branded = channels.some((channel) => channel.branded);
  return (
    <div className="text-[13px] leading-[18px] text-textColor space-y-1">
      {channels.map(({ id, name, date, blocked }) => (
        <div key={id}>
          <strong>{name}</strong>
          {date && (
            <>
              {' '}
              ·{' '}
              {t(
                'tiktok_direct_schedule',
                'If scheduled, this post will publish automatically to TikTok at'
              )}{' '}
              {date}
            </>
          )}
          {blocked && (
            <div role="status" className="text-red-400">
              {blocked}
            </div>
          )}
        </div>
      ))}
      <div>
        {t(
          'tiktok_direct_processing',
          'After posting, it may take a few minutes for your content to appear on your TikTok profile.'
        )}
      </div>
      <div>
        {t('tiktok_direct_consent', "By posting, you agree to TikTok's")}{' '}
        {branded && (
          <>
            <a
              className="underline"
              target="_blank"
              rel="noopener noreferrer"
              href="https://www.tiktok.com/legal/page/global/bc-policy/en"
            >
              {t('tiktok_direct_policy', 'Branded Content Policy')}
            </a>{' '}
            {t('tiktok_direct_and', 'and')}{' '}
          </>
        )}
        <a
          className="underline"
          target="_blank"
          rel="noopener noreferrer"
          href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
        >
          {t('tiktok_direct_music', 'Music Usage Confirmation')}
        </a>
        .
      </div>
    </div>
  );
}
