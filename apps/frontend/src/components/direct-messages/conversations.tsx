'use client';

import { TemplateWorkspace, type TemplateChannel } from './template.library';
import { SyncNotice, useRecovery } from './sync.notice';

import {
  ConversationFilters,
  useConversationFilters,
  NoMatches,
} from './conversation.filters';
import type { Label } from './use.inbox';
import {
  Avatar,
  identity,
  MessageTime,
  ConversationSource,
} from './correspondent';
import { ConversationDrawer } from './conversation.drawer';
import { SWRConfig } from 'swr';
import { rememberPosition, restorePosition } from './scroll.anchor';
import {
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  useEffect,
} from 'react';
import { messagePlaceholder } from './message.placeholder';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  ListState,
  Sentinel,
} from '@gitroom/frontend/components/collaboration/paginated.list';
import { Button } from '@gitroom/react/form/button';
import { Conversation, useConversations } from './use.inbox';

function LatestMessage({ row }: { row: Conversation }) {
  const t = useT();
  return row.preview || messagePlaceholder(previewLabel(row.previewType, t));
}

function previewLabel(
  type: Conversation['previewType'],
  t: ReturnType<typeof useT>
) {
  switch (type) {
    case 'withdrawn':
      return t('dm_withdrawn', 'Message unsent');
    case 'appointment':
      return t('dm_appointment', 'Appointment');
    case 'image':
      return t('collaboration_image', 'Image');
    case 'video':
      return t('collaboration_video', 'Video');
    case 'audio':
      return t('dm_audio_message', 'Audio message');
    case 'file':
      return t('dm_attachments', 'Attachments');
    case 'sticker':
      return t('dm_sticker', 'Sticker');
    case 'sharedPost':
      return t('dm_shared_post', 'Shared post');
    case 'sharedContent':
    case 'template':
      return t('dm_card', 'Message card');
    case 'story':
      return t('dm_instagram_story', 'Instagram Story');
    case 'postback':
      return t('direct_message_button_selected', 'Button selected');
    default:
      return t('direct_message_unavailable', 'Message unavailable');
  }
}

export function Conversations({
  templates,
  integrationId,
  platform,
  onSync,
  filters: initial = '',
  initialId,
}: {
  integrationId: string;
  templates?: TemplateChannel;
  platform?: string;
  onSync?: (id?: string) => void;
  filters?: string;
  initialId?: string;
}) {
  const state = useConversationFilters(initial, platform);
  const { filters, clear, setLabels } = state;
  const t = useT();
  const [generation, reset] = useState(0);
  const [lost, setLost] = useState(false);
  const invalidate = useCallback((denied = false) => {
    if (denied) setLost(true);
    else reset((value) => value + 1);
  }, []);
  useEffect(() => {
    const logout = () => invalidate(true);
    window.addEventListener('postiz:sign-out', logout);
    return () => window.removeEventListener('postiz:sign-out', logout);
  }, [invalidate]);
  if (lost)
    return (
      <ListState
        message={t(
          'direct_messages_unavailable',
          'Messaging is temporarily unavailable.'
        )}
      />
    );
  const content = (
    <>
      <ConversationFilters state={state} platform={platform} />
      <SWRConfig
        key={JSON.stringify([integrationId, filters, generation])}
        value={{ provider: () => new Map(), shouldRetryOnError: false }}
      >
        <ConversationList
          initialId={!generation && !filters ? initialId : undefined}
          channelName={templates?.channel.name}
          integrationId={integrationId}
          onSync={onSync}
          filters={filters}
          clear={clear}
          setLabels={setLabels}
          invalidate={invalidate}
        />
      </SWRConfig>
    </>
  );
  return templates ? (
    <TemplateWorkspace {...templates}>{content}</TemplateWorkspace>
  ) : (
    content
  );
}

function ConversationList({
  initialId,
  channelName,
  onSync,
  integrationId,
  filters,
  clear,
  setLabels,
  invalidate,
}: {
  integrationId: string;
  channelName?: string;
  initialId?: string;
  filters: string;
  onSync?: (id?: string) => void;
  clear: () => void;
  setLabels: (labels: Label[]) => void;
  invalidate: (denied?: boolean) => void;
}) {
  const t = useT();
  const [active, open] = useState<{
    id: string;
    row?: Conversation;
    opener?: HTMLButtonElement;
  }>(initialId ? { id: initialId } : undefined);
  const list = useRef<HTMLDivElement>(null);
  const {
    rows,
    sync,
    refresh,
    labels,
    version,
    data,
    error,
    isLoading,
    isValidating,
    mutate,
    size,
    setSize,
  } = useConversations(integrationId, filters, invalidate);
  const [enteredAt] = useState(Date.now);
  const baseline = data?.[0];
  const recovery = useRecovery(
    integrationId,
    !!baseline &&
      !filters &&
      (baseline.conversations?.length === 0 ||
        baseline.sync?.length === 0 ||
        !!baseline.sync?.some(
          (item) =>
            !item.completedThrough ||
            enteredAt - Date.parse(item.completedThrough) > 86_400_000
        ))
  );
  // A completed import predating this entry says nothing about whether
  // its new request reached the worker. Clear the local error only once
  // newer sync progress arrives, never on an unrelated inbox event.
  const progressed = sync?.some(
    (item) => BigInt(item.version ?? '0') > BigInt(baseline?.version ?? '0')
  );
  const failed =
    !!sync?.some((item) => item.status === 'failed') ||
    (recovery.failed && !progressed);
  const running =
    sync?.some((item) => item.status === 'running') ||
    (!sync?.length && recovery.pending);
  useEffect(() => {
    if (!running || !onSync) return;
    onSync(integrationId);
    return () => onSync();
  }, [running, onSync, integrationId]);
  const notice = (failed || running) && (
    <SyncNotice
      key={sync?.map((item) => item.retryAt).join(',')}
      integrationId={integrationId}
      failed={failed}
      empty={!rows.length}
      progress={sync ?? []}
    />
  );

  // The first action on the new result must see the same label catalog.
  useLayoutEffect(() => {
    if (labels) setLabels(labels);
  }, [labels, setLabels]);
  const tag = new URLSearchParams(filters).get('tag');
  const deleted = tag && labels && !labels.some((item) => item.id === tag);
  const more = !deleted && data?.[data.length - 1]?.cursor;
  const anchor = useRef<ReturnType<typeof rememberPosition>>(undefined);
  useLayoutEffect(() => {
    const node = list.current;
    if (node) restorePosition(node, anchor.current);
  }, [rows]);
  const failure = (
    <ListState
      message={t('direct_messages_load_failed', 'Could not load messages.')}
      retry={() => void mutate()}
    />
  );
  if (isLoading) return <ListState />;
  if (!active && !rows.length && !more)
    return error ? (
      failure
    ) : filters ? (
      <>
        <NoMatches clear={clear} />
        {notice}
      </>
    ) : (
      notice || (
        <ListState
          message={t('there_are_no_messages_yet', 'There are no messages yet.')}
        />
      )
    );
  return (
    <>
      {notice}
      <div
        ref={list}
        role="list"
        onScroll={(event) => {
          const node = event.currentTarget;
          anchor.current =
            node.scrollTop > 0 ? rememberPosition(node) : undefined;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
      >
        {rows.map((row) => {
          const name = identity(row);
          return (
            <div role="listitem" key={row.id}>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={(event) =>
                  open({ id: row.id, row, opener: event.currentTarget })
                }
                className="mb-1 flex w-full items-center gap-3 rounded-xl border border-transparent px-3.5 py-3 text-start hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary"
              >
                <Avatar row={row} decorative />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">
                    {name}
                  </span>
                  <ConversationSource row={row} showHandle />
                  {!!row.labels?.length && (
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {row.labels.map(({ id, name }) => (
                        <span
                          key={id}
                          className="max-w-full truncate rounded-full bg-boxFocused px-2 py-0.5 text-xs text-textItemFocused"
                        >
                          {name}
                        </span>
                      ))}
                    </span>
                  )}
                  <span className="mt-0.5 block truncate text-[13px] text-newTextColor/70">
                    <LatestMessage row={row} />
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1.5">
                  <MessageTime value={row.lastActivityAt} />
                  {row.unreadCount > 0 && (
                    <span className="min-w-5 rounded-full bg-btnPrimary px-1.5 py-0.5 text-center text-xs font-semibold text-white">
                      {row.unreadCount > 99 ? '99+' : row.unreadCount}
                    </span>
                  )}
                </span>
              </button>
            </div>
          );
        })}
        {error ? (
          failure
        ) : isValidating ? (
          <ListState />
        ) : (
          more && (
            <>
              {typeof IntersectionObserver !== 'undefined' && (
                <Sentinel root={list} next={size + 1} setSize={setSize} />
              )}
              <Button
                className="mx-auto"
                onClick={() => void setSize(size + 1)}
              >
                {t('load_more', 'Load more')}
              </Button>
            </>
          )
        )}
      </div>
      {active && (
        <SWRConfig value={{ provider: () => new Map() }}>
          <ConversationDrawer
            channelName={channelName}
            catalog={labels ?? []}
            refresh={refresh}
            integrationId={integrationId}
            version={version}
            invalidate={invalidate}
            {...active}
            row={rows.find((row) => row.id === active.id) ?? active.row}
            close={() => open(undefined)}
          />
        </SWRConfig>
      )}
    </>
  );
}
