'use client';

import Spinner from '@gitroom/frontend/components/layout/loading';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import clsx from 'clsx';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { ReconnectChannel as ReconnectAction } from '@gitroom/frontend/components/ui/reconnect.channel';
import {
  createContext,
  useContext,
  ReactNode,
  RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import useSWRInfinite from 'swr/infinite';
import {
  useCollaborationRequest,
  collaborationFailure,
  type CollaborationSource,
} from './use.collaboration.request';
import type { CollaborationPage } from '@gitroom/helpers/utils/collaboration';

const visibleMobileRows = 2;

function pagePath(path: string, after?: string | null) {
  if (!after) return path;
  const cursor = new URLSearchParams({ cursor: after });
  return `${path}${path.includes('?') ? '&' : '?'}${cursor}`;
}

function useCollaborationPages<Row>(path: string) {
  const request = useCollaborationRequest();
  return useSWRInfinite<CollaborationPage<Row>>(
    (index, previous: CollaborationPage<Row> | null) => {
      if (!index) return path;
      if (!previous?.hasMore || !previous.cursor) return null;
      return pagePath(path, previous.cursor);
    },
    request,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateFirstPage: false,
    }
  );
}

export const CollaborationChannel = createContext<{
  channel: Integrations;
  refresh: () => void;
} | null>(null);

export function ReconnectChannel() {
  const t = useT();
  const current = useContext(CollaborationChannel);
  // A 409 can arrive after the initial channel list, including during a decision.
  // Refresh connection state without replaying the failed request.
  const refresh = current?.channel.internalId ? current.refresh : undefined;
  useEffect(() => {
    refresh?.();
  }, [refresh]);
  if (current?.channel.internalId)
    return <ReconnectAction channel={current.channel} inline />;
  return (
    <p role="alert" className="m-auto p-4 text-center">
      <a
        href="/launches"
        className="underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-btnPrimary"
      >
        {t('reconnect_channel', 'Reconnect channel')}
      </a>
    </p>
  );
}

export function ListState({
  message,
  retry,
  error,
  source = 'local',
}: {
  message?: ReactNode;
  retry?: () => void;
  error?: Response;
  source?: CollaborationSource;
}) {
  const t = useT();
  const failure = collaborationFailure(error, source);
  if (failure === 'reconnect') return <ReconnectChannel />;
  if (failure === 'quota')
    message = t(
      'collaboration_quota',
      'Instagram request limit reached. Try again later.'
    );
  return (
    <div className="flex flex-col items-center justify-center gap-3 m-auto p-4 text-center">
      {message ? (
        <p role={retry ? 'alert' : 'status'}>{message}</p>
      ) : (
        <div role="status" className="flex items-center gap-2">
          <Spinner width={24} height={24} />
          {t('loading', 'Loading')}
        </div>
      )}
      {retry && (
        <Button className="rounded-lg !bg-btnPrimary" onClick={retry}>
          {t('collaboration_retry', 'Retry')}
        </Button>
      )}
    </div>
  );
}

export function Sentinel({
  root,
  next,
  setSize,
}: {
  root: RefObject<HTMLDivElement | null>;
  next: number;
  setSize: (size: number) => void;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = sentinel.current;
    if (!target) return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (active && entries.some((entry) => entry.isIntersecting)) {
          active = false;
          observer.disconnect();
          setSize(next);
        }
      },
      { root: root.current, rootMargin: '0px 0px 400px 0px' }
    );
    observer.observe(target);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [root, next, setSize]);
  return <div ref={sentinel} aria-hidden="true" className="h-px" />;
}

export function PaginatedList<
  Row extends { postId: string },
  Remote extends Row = Row
>({
  path,
  renderRow,
  renderDetail,
  source,
  empty,
  transformRows,
  active = true,
}: {
  path: string;
  active?: boolean;
  transformRows?: (rows: Remote[]) => Row[];
  source?: CollaborationSource;
  empty: string;
  renderRow: (row: Row) => ReactNode;
  renderDetail: (row: Row) => ReactNode;
}) {
  const t = useT();
  const [selectedId, select] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const { data, error, isValidating, mutate, setSize } =
    useCollaborationPages<Remote>(path);
  const failure = t('collaboration_load_error', 'Could not load invitations.');
  const byId = new Map<string, Remote>();
  for (const page of data ?? []) {
    for (const row of page.rows)
      if (!byId.has(row.postId)) byId.set(row.postId, row);
  }
  const loaded = [...byId.values()];
  const rows = transformRows ? transformRows(loaded) : loaded;
  // A confirmed decision is already visible while the first remote page loads.
  const firstPageState =
    !data &&
    (error && !isValidating ? (
      <ListState
        error={error}
        source={source}
        message={failure}
        retry={() => void mutate()}
      />
    ) : (
      <ListState />
    ));
  if (!rows.length && firstPageState) return firstPageState;
  const selected = rows.find((row) => row.postId === selectedId) ?? rows[0];
  const last = data?.[data.length - 1];
  const hasMore = last?.hasMore;
  // A non-advancing cursor would append a cached SWR page indefinitely.
  // Keep any new rows visible and retry the page that produced the bad cursor.
  const stalled =
    hasMore &&
    (!last.cursor ||
      data.some(
        (page, i) => i < data.length - 1 && page.cursor === last.cursor
      ));
  function retryBatch(): void {
    if (!stalled) return void setSize(data.length + 1);
    const pathToRetry = pagePath(path, data[data.length - 2]?.cursor);
    void mutate(data, { revalidate: (_, key) => key === pathToRetry });
  }
  if (!rows.length && !hasMore) return <ListState message={empty} />;
  const items = rows.map((row) => (
    <button
      key={row.postId}
      type="button"
      onClick={() => select(row.postId)}
      aria-pressed={selected === row}
      className={clsx(
        'block w-full border-b border-newTableBorder p-3 sm:p-4 text-start focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary',
        selected === row
          ? 'bg-boxFocused text-textItemFocused'
          : 'hover:bg-boxHover'
      )}
    >
      {renderRow(row)}
    </button>
  ));
  return (
    <div className="grid grid-cols-1 grid-rows-[max-content_minmax(25dvh,1fr)] min-h-min flex-1 overflow-hidden sm:flex sm:min-h-[45dvh] rounded-xl border border-newTableBorder">
      <div
        ref={list}
        className="w-full overflow-y-auto border-b border-newTableBorder sm:w-1/3 sm:border-b-0 sm:border-e"
      >
        {/* On phones the visible rows size the list, including wrapped dates.
            Later rows and the footer scroll inside it without adding height. */}
        {items.slice(0, visibleMobileRows)}
        <div className="h-0 first:h-auto sm:h-auto">
          {items.slice(visibleMobileRows)}
          {firstPageState}
          {active &&
            hasMore &&
            (isValidating ? (
              <ListState />
            ) : error || stalled ? (
              <ListState
                error={error}
                source={source}
                message={failure}
                retry={retryBatch}
              />
            ) : (
              <Sentinel
                key={rows.length}
                root={list}
                next={data.length + 1}
                setSize={setSize}
              />
            ))}
        </div>
      </div>
      {active && selected && (
        <div
          key={selected.postId}
          className="flex-1 min-w-0 overflow-y-auto [contain:size] sm:[contain:none] p-5 mobile:p-3"
        >
          {renderDetail(selected)}
        </div>
      )}
    </div>
  );
}
