'use client';

import {
  tikTokMessages,
  TikTokIssue,
} from '@gitroom/helpers/utils/tiktok.direct';
import { tikTokIssueText } from './tiktok.review';
import { useId } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { useUser } from '@gitroom/frontend/components/layout/user.context';

type PostStatus = {
  id: string;
  state: 'DRAFT' | 'QUEUE' | 'PUBLISHED' | 'ERROR';
  publishDate: string;
  scheduled: boolean;
  releaseURL?: string;
  error?: string;
  integration?: { name: string };
};

function useTikTokPostStatus(id: string) {
  const fetch = useFetch();
  const orgId = useUser()?.orgId;
  const receipt = useId();
  return useSWR<PostStatus>(
    ['tiktok-status', orgId, id, receipt],
    async () => {
      const response = await fetch('/posts/' + encodeURIComponent(id));
      if (!response.ok) throw new Error('Post unavailable');
      const post = (await response.json()).posts?.[0];
      if (post?.id !== id) throw new Error('Post unavailable');
      return {
        ...post,
        scheduled:
          post.state === 'QUEUE' && Date.parse(post.publishDate) > Date.now(),
      };
    },
    {
      shouldRetryOnError: false,
      // Temporal owns platform polling. Only refresh the local state while
      // this receipt is visible and the scheduled time has arrived.
      refreshInterval: (post) =>
        post?.state === 'QUEUE'
          ? Math.min(
              86400000,
              Math.max(10000, Date.parse(post.publishDate) - Date.now())
            )
          : 0,
    }
  );
}

// Temporal also records an ERROR when the platform accepted a post but we
// lost confirmation. Never display raw workflow exceptions or suggest a retry
// unless the error identifies a definite rejection.
function postingError(t: ReturnType<typeof useT>, error?: string) {
  const issue = (Object.keys(tikTokMessages) as TikTokIssue[]).find((key) =>
    error?.includes(tikTokMessages[key])
  );
  if (issue) return tikTokIssueText(t, issue);
  try {
    const cause = JSON.parse(error || '{}')?.cause;
    if (
      cause?.type === 'bad_body' &&
      cause.details?.[0]?.outcome !== 'unconfirmed'
    ) {
      return t(
        'tiktok_direct_failed',
        'Publishing failed. Check the post in the calendar before retrying.'
      );
    }
  } catch {
    // A polling timeout is stored as plain text.
  }
  return t(
    'tiktok_direct_unconfirmed',
    'Publication unconfirmed. Check your TikTok account before posting again to avoid duplicates.'
  );
}

export function TikTokPostStatus({ id }: { id: string }) {
  const t = useT();
  const { data, error, mutate } = useTikTokPostStatus(id);
  const queued = data?.state === 'QUEUE';
  const scheduled = data?.scheduled;
  return (
    <section role="status" className="space-y-2 py-[12px] break-words">
      <strong>
        {data?.integration?.name || 'TikTok'} · {id}
      </strong>
      {error ? (
        <p>
          {t(
            'tiktok_direct_status_error',
            'Post saved. Could not check the status. Check the calendar before posting again.'
          )}
        </p>
      ) : !data ? (
        <p>
          {t('tiktok_direct_submitted', 'Saved. Checking the posting status…')}
        </p>
      ) : data.state === 'PUBLISHED' ? (
        <>
          <p>
            {t(
              'tiktok_direct_published',
              'TikTok confirmed publication. Private posts may only be visible on your profile.'
            )}
          </p>
          {data.releaseURL?.startsWith('https://www.tiktok.com/') && (
            <a
              className="underline"
              href={data.releaseURL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('tiktok_direct_view', 'View on TikTok')}
            </a>
          )}
        </>
      ) : data.state === 'ERROR' ? (
        <p>{postingError(t, data.error)}</p>
      ) : data.state === 'DRAFT' ? (
        <p>{t('draft', 'Draft')}</p>
      ) : scheduled ? (
        <p>
          {t('tiktok_direct_scheduled', 'Scheduled for')}{' '}
          {fromUtc(data.publishDate).format('YYYY-MM-DD HH:mm Z')}
        </p>
      ) : (
        <p>
          {t(
            'tiktok_direct_queued',
            'Queued or processing. TikTok has not confirmed publication yet. You can check the calendar later.'
          )}
        </p>
      )}
      {(error || queued) && (
        <button
          type="button"
          className="underline"
          onClick={() => void mutate()}
        >
          {t('tiktok_direct_refresh', 'Refresh status')}
        </button>
      )}
    </section>
  );
}
