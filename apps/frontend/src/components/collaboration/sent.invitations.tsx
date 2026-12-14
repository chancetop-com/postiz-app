'use client';

import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { useEffect, useRef, useState } from 'react';
import { useDebounce } from 'use-debounce';
import { Button } from '@gitroom/react/form/button';
import { Select } from '@gitroom/react/form/select';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import {
  getDateRange,
  type RecentDays,
} from '@gitroom/frontend/components/launches/helpers/date.range';
import { Input } from '@gitroom/react/form/input';
import { SearchIcon } from '@gitroom/frontend/components/ui/icons';
import useSWR, { SWRConfig } from 'swr';
import { useCollaborationRequest } from './use.collaboration.request';
import {
  StatusBadge,
  MediaType,
  PostTime,
  PostLink,
  PostThumbnail,
} from './post.info';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type {
  SentInvitation,
  SentInvitationDetail,
} from '@gitroom/helpers/utils/collaboration';
import { SentDate } from './sent.date';
import { ListState, PaginatedList } from './paginated.list';

type SentProps = { channelId: string; instagram: boolean };

type PublishRange = 'all' | 'custom' | RecentDays;

export function SentInvitations({ channelId, instagram }: SentProps) {
  const t = useT();
  const media = useMediaDirectory();
  // Only the untouched list waits for a selection. Clearing filters still previews row one.
  const [search, setSearch] = useState<string>();
  const [keywords] = useDebounce(search?.trim(), 300);
  const [range, setRange] = useState<PublishRange>();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const params = new URLSearchParams();
  if (keywords) params.set('keywords', keywords);
  if (range && range !== 'all') {
    const { startDate, endDate } =
      range === 'custom'
        ? { startDate: from, endDate: to }
        : getDateRange(range);
    if (startDate)
      params.set(
        'startDate',
        newDayjs(startDate).startOf('day').utc().toISOString()
      );
    if (endDate)
      params.set('endDate', newDayjs(endDate).endOf('day').utc().toISOString());
  }
  const path = `/collaborations/${channelId}/sent${
    params.size ? '?' + params : ''
  }`;
  const label = t('collaboration_search_caption', 'Search post captions');
  const prompt = t(
    'collaboration_select_post',
    'Select a post to see its collaborators.'
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <Input
            name="keywords"
            label=""
            type="search"
            disableForm
            removeError
            aria-label={label}
            placeholder={label}
            value={search ?? ''}
            icon={<SearchIcon aria-hidden="true" />}
            className="focus-within:ring-2 focus-within:ring-btnPrimary [&_input]:min-w-0"
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Select
          disableForm
          hideErrors
          name="publishRange"
          label=""
          aria-label={t('collaboration_publish_range', 'Publish date range')}
          value={range ?? 'all'}
          className="focus-visible:ring-2 focus-visible:ring-btnPrimary"
          onChange={(event) => setRange(event.target.value as PublishRange)}
        >
          <option value="all">
            {t('collaboration_all_dates', 'All dates')}
          </option>
          <option value="7">
            {t('collaboration_last_7_days', 'Last 7 days')}
          </option>
          <option value="30">
            {t('collaboration_last_30_days', 'Last 30 days')}
          </option>
          <option value="90">
            {t('collaboration_last_90_days', 'Last 90 days')}
          </option>
          <option value="custom">
            {t('collaboration_custom_range', 'Custom range')}
          </option>
        </Select>
        {range === 'custom' && (
          <>
            <SentDate
              label={t('collaboration_start_date', 'Start date')}
              value={from}
              max={to}
              onChange={setFrom}
            />
            <SentDate
              label={t('collaboration_end_date', 'End date')}
              value={to}
              min={from}
              onChange={setTo}
            />
          </>
        )}
      </div>
      <SWRConfig
        key={`${range ?? 'all'}:${path}`}
        value={{ provider: () => new Map() }}
      >
        <PaginatedList<SentInvitation>
          path={path}
          empty={
            params.size
              ? t('collaboration_no_matches', 'No posts match your search.')
              : t('collaboration_empty_sent', 'No posts with invitations yet.')
          }
          selectionPrompt={
            keywords === undefined && !range ? prompt : undefined
          }
          renderRow={(row) => (
            <span className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="size-12 shrink-0 overflow-hidden rounded-lg bg-newTableHeader"
              >
                {row.thumbnailUrl ? (
                  <SafeImage
                    className="size-full object-cover"
                    alt=""
                    src={media.set(row.thumbnailUrl)}
                    loading="lazy"
                    onError={(event) => {
                      event.currentTarget.hidden = true;
                    }}
                  />
                ) : row.videoUrl ? (
                  <LazyVideoFrame url={media.set(row.videoUrl)} />
                ) : null}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-semibold">
                  {row.caption || t('collaboration_untitled', 'Untitled post')}
                </span>
                <span className="text-sm opacity-80">
                  <MediaType type={row.mediaType} /> ·{' '}
                  <PostTime publishedAt={row.publishedAt} />
                </span>
              </span>
            </span>
          )}
          renderDetail={(row, openPreview) => (
            <>
              <PostThumbnail
                src={row.thumbnailUrl ? media.set(row.thumbnailUrl) : null}
                videoSrc={row.videoUrl && media.set(row.videoUrl)}
              />
              <p className="my-4 whitespace-pre-wrap break-words">
                {row.caption || t('collaboration_untitled', 'Untitled post')}
              </p>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <MediaType type={row.mediaType} />
                <PostTime publishedAt={row.publishedAt} />
                {row.permalink && <PostLink permalink={row.permalink} />}
              </div>
              <h3 className="mt-5 font-semibold">
                {t('collaboration_collaborators', 'Collaborators')}
              </h3>
              {openPreview ? (
                <Button
                  className="mt-2 rounded-lg !bg-btnPrimary"
                  onClick={openPreview}
                >
                  {t('show_details', 'Show details')}
                </Button>
              ) : (
                <Collaborators
                  channelId={channelId}
                  instagram={instagram}
                  postId={row.postId}
                />
              )}
            </>
          )}
        />
      </SWRConfig>
    </>
  );
}

function LazyVideoFrame({ url }: { url: string }) {
  const target = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!target.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
    });
    observer.observe(target.current);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={target} className="block size-full">
      {visible && !failed && (
        <VideoFrame url={url} onError={() => setFailed(true)} />
      )}
    </span>
  );
}

function useSentDetail(channelId: string, postId: string) {
  const request = useCollaborationRequest();
  return useSWR<SentInvitationDetail>(
    `/collaborations/${channelId}/sent/${encodeURIComponent(postId)}`,
    request,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      shouldRetryOnError: false,
    }
  );
}

function Collaborators({
  channelId,
  postId,
  instagram,
}: SentProps & { postId: string }) {
  const t = useT();
  const { data, error, isValidating, mutate } = useSentDetail(
    channelId,
    postId
  );
  if (error?.status === 404)
    return <ListState message={t('post_not_found', 'Post not found')} />;
  if (error && !isValidating)
    return (
      <ListState
        error={error}
        source={instagram ? 'instagram' : 'facebook'}
        message={t(
          'collaboration_detail_error',
          'Could not load collaborators.'
        )}
        retry={() => void mutate()}
      />
    );
  if (!data) return <ListState />;
  if (!data.collaborators.length)
    return (
      <ListState
        message={t(
          'collaboration_no_collaborators',
          'No collaborators returned.'
        )}
      />
    );
  return (
    <ul className="divide-y divide-newTableBorder">
      {data.collaborators.map(({ counterpartyName, status }, index) => (
        <li
          key={index}
          className="flex items-center justify-between gap-3 py-3 text-sm"
        >
          <span className="min-w-0 break-words">
            {!counterpartyName ? (
              t('collaboration_missing_name', 'Name unavailable')
            ) : instagram ? (
              <bdi className="lbox">@{counterpartyName}</bdi>
            ) : (
              counterpartyName
            )}
          </span>
          <StatusBadge status={data.queryable ? status : null} />
        </li>
      ))}
    </ul>
  );
}
