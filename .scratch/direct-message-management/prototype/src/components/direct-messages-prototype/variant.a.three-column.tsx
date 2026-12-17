// PROTOTYPE (throwaway) — Variant A: channel rail + conversation list.
// The rail replicates the existing Collaboration page Channels rail
// (collaboration.page.tsx): single-select channels only — no "all
// channels" aggregate, no add-channel button, no counts/menus.
// Detail opens in a right-hand drawer (see DmPrototype).
'use client';

import { FC, useMemo, useState } from 'react';
import clsx from 'clsx';
import { ChevronLeftIcon } from '@gitroom/frontend/components/ui/icons';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';
import {
  channelOf,
  DmConversation,
  DmMessage,
  DmTemplateEditorRequest,
  PROTO_CHANNELS,
} from './dm.prototype.data';
import {
  Avatar,
  Composer,
  DmReverseScroller,
  ThreadMessages,
  NoChannelsEmpty,
  SystemNote,
  TagChip,
  WindowBadge,
} from './dm.prototype.shared';

export interface VariantProps {
  conversations: DmConversation[];
  tagsById: Record<string, string[]>;
  activeId: string;
  onOpen: (id: string) => void;
  noChannels: boolean;
}

export interface DetailProps {
  conv: DmConversation;
  messages: DmMessage[];
  tags: string[];
  onSend: (text: string) => void;
  onAddTag: (tag: string) => void;
  hasOlder?: boolean;
  onLoadOlder?: () => void;
  onReact?: (msgId: string, emoji: string) => void;
  onQuickReply?: (text: string, payload?: string) => void;
  onSendMedia?: (
    m: Partial<DmMessage> & { kind: DmMessage['kind'] }
  ) => void;
  onOpenTemplateEditor?: (req: DmTemplateEditorRequest) => void;
}

export const VariantA: FC<VariantProps> = ({
  conversations,
  tagsById,
  activeId,
  onOpen,
  noChannels,
}) => {
  const [channelId, setChannelId] = useState<string>(PROTO_CHANNELS[0].id);
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [folder, setFolder] = useState<'all' | 'inbox' | 'requests' | 'spam'>('all');
  const [collapsed, setCollapsed] = useState(false);
  const [keyword, setKeyword] = useState('');

  const allTagList = useMemo(
    () =>
      Array.from(
        new Set(
          conversations
            .filter((c) => c.channelId === channelId)
            .flatMap((c) => c.tags)
        )
      ),
    [conversations, channelId]
  );
  const q = keyword.trim().toLowerCase();
  const currentChannel = PROTO_CHANNELS.find((c) => c.id === channelId);
  const showFolderTabs = currentChannel?.platform !== 'tiktok';
  const shown = conversations.filter((c) => {
    if (c.channelId !== channelId) return false;
    if (showFolderTabs && folder !== 'all' && (c.folder ?? 'inbox') !== folder)
      return false;
    if (
      tagFilter !== 'all' &&
      !(tagsById[c.id] || c.tags).includes(tagFilter)
    )
      return false;
    if (q) {
      const hit =
        c.userName.toLowerCase().includes(q) ||
        c.handle.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const clearFilters = () => {
    setKeyword('');
    setTagFilter('all');
    setFolder('all');
  };

  if (noChannels) {
    return (
      <div className="relative flex-1 bg-newBgColorInner">
        <div className="absolute inset-0 flex">
          <NoChannelsEmpty />
        </div>
      </div>
    );
  }

  // Same skeleton as the Collaboration page: full-height left Channels
  // rail + scrolling right content column, no in-page header band (the
  // site top bar carries the page title in the real app). Unlike the real
  // Collaboration page, the prototype keeps the left-right split even
  // below Postiz's 1025px mobile breakpoint so it can be judged in a
  // narrow preview pane; the real page follows Collaboration's stacking.
  return (
    <div className="relative flex-1 min-h-0 bg-newBgColorInner">
      <div className="absolute inset-0 flex overflow-hidden">
        <aside
          aria-label="渠道"
          className={clsx(
            'flex shrink-0 flex-col gap-4 border-e border-newTableBorder p-5 mobile:p-3',
            collapsed ? 'w-[100px]' : 'w-[260px]'
          )}
        >
          <div className="flex items-center justify-center">
            {!collapsed && (
              <h2 className="flex-1 text-xl font-medium">渠道</h2>
            )}
            <button
              type="button"
              aria-label={collapsed ? '展开渠道栏' : '折叠渠道栏'}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
              className="flex size-6 items-center justify-center rounded-md bg-btnSimple text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary"
            >
              <ChevronLeftIcon
                size={18}
                className={
                  collapsed ? 'rotate-180 rtl:rotate-0' : 'rtl:rotate-180'
                }
              />
            </button>
          </div>
          <div className="flex flex-col gap-3 overflow-y-auto mobile:gap-1">
            {PROTO_CHANNELS.map((ch) => {
              const active = ch.id === channelId;
              const label = `${ch.name} (${ch.platformLabel})`;
              return (
                <div
                  key={ch.id}
                  className={clsx(
                    'group flex shrink-0 items-center gap-1 rounded-s-[3px] rounded-e-lg border-s-4 py-2 pe-1.5 ps-1.5 hover:bg-boxHover',
                    active
                      ? 'border-btnPrimary bg-boxHover'
                      : 'border-transparent opacity-50 hover:opacity-100 focus-visible:opacity-100'
                  )}
                >
                <button
                  type="button"
                  title={`${label} · ${ch.note}`}
                  aria-label={label}
                  aria-pressed={active}
                  onClick={() => {
                    setChannelId(ch.id);
                    clearFilters();
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary"
                >
                  <span aria-hidden="true" className="relative shrink-0">
                    <span
                      style={{ backgroundColor: ch.tileBg, color: ch.tileFg }}
                      className="flex size-9 items-center justify-center rounded-lg text-[15px] font-[600] mobile:size-8"
                    >
                      {ch.name.charAt(0)}
                    </span>
                    <PlatformIcon
                      identifier={ch.platform}
                      size={18}
                      className="absolute -bottom-0.5 -end-1"
                      iconClassName="rounded-md border border-fifth"
                    />
                  </span>
                  <span className={clsx('truncate', collapsed && 'hidden')}>
                    {ch.name}
                  </span>
                </button>
                </div>
              );
            })}
          </div>
        </aside>

        <section
          aria-label="会话列表"
          className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5 mobile:gap-3 mobile:p-3"
        >
          {currentChannel?.syncState === 'syncing' && (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-[8px] border border-newTableBorder bg-newTableHeader px-3 py-2 text-[12px] text-textItemBlur"
            >
              <span
                aria-hidden="true"
                className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-btnPrimary border-t-transparent"
              />
              <span>
                <span className="font-[500] text-newTextColor">
                  正在同步会话…
                </span>{' '}
                首次同步可能需要几分钟，新会话会陆续出现在这里，同步完成后自动消失。
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative w-[280px] max-w-full">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-textItemBlur"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="M21 21l-4.3-4.3" />
                </svg>
              </span>
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索发信人、用户名或消息内容…"
                aria-label="搜索会话"
                className="h-[38px] w-full rounded-[8px] border border-newTableBorder bg-newTableHeader ps-9 pe-8 text-[13px] text-newTextColor placeholder:text-textItemBlur focus:border-btnPrimary focus:outline-none"
              />
              {keyword && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setKeyword('')}
                  className="absolute end-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-textItemBlur hover:bg-boxHover hover:text-newTextColor"
                >
                  ×
                </button>
              )}
            </label>


          </div>

          {showFolderTabs && (
          <div
            role="tablist"
            aria-label="文件夹"
            className="flex w-fit rounded-[8px] border border-newTableBorder p-[3px] text-[13px]"
          >
            {(
              [
                ['all', '全部'],
                ['inbox', '收件箱'],
                ['requests', '请求'],
                ['spam', '垃圾箱'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={folder === key}
                onClick={() => setFolder(key)}
                className={
                  'rounded-[6px] px-3 py-1 ' +
                  (folder === key
                    ? 'bg-boxFocused font-[500] text-textItemFocused'
                    : 'text-textItemBlur hover:text-newTextColor')
                }
              >
                {label}
              </button>
            ))}
          </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-newTableBorder pb-2">
            <span className="text-[12px] font-[600] text-textItemBlur">
              按标签筛选
            </span>
            <FilterChip
              label="全部标签"
              active={tagFilter === 'all'}
              onClick={() => setTagFilter('all')}
            />
            {allTagList.map((t) => (
              <FilterChip
                key={t}
                label={t}
                active={tagFilter === t}
                onClick={() => setTagFilter(t)}
              />
            ))}
          </div>
          <div className="flex flex-col gap-1">
            {shown.length === 0 && (
              <div className="flex flex-col items-center gap-3 p-6 text-center">
                <p className="text-[13px] text-textItemBlur">
                  该渠道暂无符合筛选条件的会话
                </p>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-[8px] bg-btnSimple px-3 py-1.5 text-[13px] text-btnText hover:bg-boxHover"
                >
                  清除筛选条件
                </button>
              </div>
            )}
            {shown.map((conv) => (
              <button
                key={conv.id}
                type="button"
                onClick={() => onOpen(conv.id)}
                className={clsx(
                  'mb-1 flex items-center gap-3 rounded-[12px] border px-3.5 py-3 text-start hover:bg-boxHover',
                  conv.id === activeId
                    ? 'border-newTableBorder bg-boxHover'
                    : 'border-transparent'
                )}
              >
                <Avatar conv={conv} size="lg" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[15px] font-[600]">
                      {conv.userName}
                    </span>
                  </span>
                  {(tagsById[conv.id] || conv.tags).length > 0 && (
                    <span className="mt-1 flex flex-wrap items-center gap-1.5">
                      {(tagsById[conv.id] || conv.tags).map((t) => (
                        <TagChip key={t} label={t} />
                      ))}
                    </span>
                  )}
                  <span className="mt-0.5 block truncate text-[13px] text-textItemBlur">
                    {conv.preview}
                  </span>

                  <span className="text-[11px] text-textItemBlur">
                    {conv.handle} · 来源：{conv.source}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1.5">
                  <span className="text-[12px] text-textItemBlur">
                    {conv.time}
                  </span>
                  {conv.unread > 0 && (
                    <span className="flex min-w-[20px] items-center justify-center rounded-full bg-btnPrimary px-1.5 py-[1px] text-[12px] font-[600] text-white">
                      {conv.unread > 99 ? '99+' : conv.unread}
                    </span>
                  )}
                  <span aria-hidden="true" className="text-textItemBlur">
                    ›
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

export const VariantADetail: FC<DetailProps> = ({
  conv: selected,
  messages: selMessages,
  onSend,
  onSendMedia,
  onOpenTemplateEditor,
  hasOlder,
  onLoadOlder,
  onReact,
  onQuickReply,
}) => {
  const channel = channelOf(selected);

  return (
    <div className="flex h-full min-h-0">
      <section aria-label="会话详情" className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-newTableBorder px-4 py-2">
          <WindowBadge window={selected.window} detailed humanAgentBlocked={!channel.humanAgent} />
          <span className="truncate text-[12px] text-textItemBlur">
            {selected.handle} · 来源：{selected.source}
          </span>
        </div>

        <DmReverseScroller
          hasOlder={hasOlder}
          onLoadOlder={onLoadOlder}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-newBgLineColor/40 p-4"
        >
          <ThreadMessages messages={selMessages} userName={selected.userName} onReact={onReact} reactEnabled={channelOf(selected).platform !== 'tiktok'}
            onQuickReply={onQuickReply}
          />
        </DmReverseScroller>

        <Composer key={selected.id} conv={selected} onSend={onSend} onSendMedia={onSendMedia} onOpenTemplateEditor={onOpenTemplateEditor} />
      </section>

    </div>
  );
};

const FilterChip: FC<{
  label: string;
  active: boolean;
  onClick: () => void;
}> = ({ label, active, onClick }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={clsx(
      'rounded-full px-2.5 py-[3px] text-[12px]',
      active
        ? 'bg-btnPrimary text-white'
        : 'bg-newTableHeader text-textItemBlur hover:text-newTextColor'
    )}
  >
    {label}
  </button>
);
