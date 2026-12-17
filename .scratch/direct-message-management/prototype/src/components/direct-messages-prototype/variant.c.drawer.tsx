// PROTOTYPE (throwaway) — Variant C: list-first.
// List page: full-width table (search, channel pills, automation panel).
// Detail (opened in a modal): a wide full-page thread in a modal card.
'use client';

import { FC, useState } from 'react';
import clsx from 'clsx';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';
import { channelOf, PROTO_CHANNELS } from './dm.prototype.data';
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
import { DetailProps, VariantProps } from './variant.a.three-column';

export const VariantC: FC<VariantProps> = ({
  conversations,
  tagsById,
  activeId,
  onOpen,
  noChannels,
}) => {
  const [channelFilter, setChannelFilter] = useState<string>(
    PROTO_CHANNELS[0].id
  );
  const [query, setQuery] = useState('');

  if (noChannels) {
    return (
      <div className="flex flex-1 flex-col bg-newBgColorInner">
        <Header />
        <NoChannelsEmpty />
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const shown = conversations.filter(
    (c) =>
      c.channelId === channelFilter &&
      (!q ||
        c.userName.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q) ||
        c.handle.toLowerCase().includes(q))
  );
  const unreadTotal = conversations.reduce((n, c) => n + c.unread, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-newBgColorInner">
      <Header />

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-newTableBorder px-4 py-2.5">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索发信人或消息内容…"
          aria-label="搜索会话"
          className="w-[220px] max-w-full rounded-[8px] border border-newTableBorder bg-newTableHeader px-3 py-1.5 text-[13px] focus:border-btnPrimary focus:outline-none"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {PROTO_CHANNELS.map((ch) => {
            const count = conversations.filter(
              (c) => c.channelId === ch.id
            ).length;
            if (!count) return null;
            return (
              <button
                key={ch.id}
                type="button"
                aria-pressed={channelFilter === ch.id}
                onClick={() => setChannelFilter(ch.id)}
                className={clsx(
                  'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px]',
                  channelFilter === ch.id
                    ? 'border-btnPrimary bg-btnPrimary text-white'
                    : 'border-newTableBorder bg-newTableHeader text-newTextColor/80'
                )}
              >
                <PlatformIcon
                  identifier={ch.platform}
                  size={16}
                  iconClassName="rounded-[4px]"
                />
                {ch.name}
              </button>
            );
          })}
        </div>
        <span className="ms-auto flex items-center gap-2">
          <span className="text-[12px] text-textItemBlur">未读 {unreadTotal}</span>
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-20">
        <div className="grid shrink-0 grid-cols-[minmax(220px,1.4fr)_minmax(180px,1.6fr)_200px_110px] items-center gap-3 border-b border-newTableBorder px-4 py-2 text-[11px] font-[600] uppercase tracking-wide text-textItemBlur mobile:hidden">
          <span>会话</span>
          <span>最后消息</span>
          <span>窗口 / 标签</span>
          <span className="text-end">时间</span>
        </div>
        {shown.length === 0 && (
          <p className="p-8 text-center text-[13px] text-textItemBlur">
            没有符合条件的会话，试试清空搜索或切换渠道
          </p>
        )}
        {shown.map((conv) => (
          <button
            key={conv.id}
            type="button"
            onClick={() => onOpen(conv.id)}
            className={clsx(
              'grid shrink-0 grid-cols-[minmax(220px,1.4fr)_minmax(180px,1.6fr)_200px_110px] items-center gap-3 border-b border-newTableBorder/60 px-4 py-3 text-start hover:bg-boxHover mobile:grid-cols-[1fr_auto]',
              conv.id === activeId && 'bg-boxHover'
            )}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Avatar conv={conv} />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[14px] font-[600]">
                    {conv.userName}
                  </span>
                  {conv.unread > 0 && (
                    <span className="flex min-w-[18px] shrink-0 items-center justify-center rounded-full bg-btnPrimary px-1 text-[11px] font-[600] text-white">
                      {conv.unread > 99 ? '99+' : conv.unread}
                    </span>
                  )}
                </span>
                <span className="block truncate text-[12px] text-textItemBlur">
                  {conv.handle} · {conv.source}
                </span>
              </span>
            </span>
            <span className="block truncate text-[13px] text-newTextColor/80 mobile:hidden">
              {conv.preview}
            </span>
            <span className="flex flex-wrap items-center gap-1 mobile:hidden">
              <WindowBadge window={conv.window} />
              {(tagsById[conv.id] || conv.tags).slice(0, 1).map((t) => (
                <TagChip key={t} label={t} />
              ))}
            </span>
            <span className="text-end text-[12px] text-textItemBlur">
              {conv.time}
            </span>
            <span aria-hidden="true" className="text-textItemBlur mobile:hidden">
              ›
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

export const VariantCDetail: FC<DetailProps> = ({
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
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-newTableBorder pb-2">
        <WindowBadge window={selected.window} detailed humanAgentBlocked={!channel.humanAgent} />
        <span className="truncate text-[12px] text-textItemBlur">
          {selected.handle} · {channel.platformLabel} · {channel.note} ·
          来源：{selected.source}
        </span>
      </div>
      <DmReverseScroller
        hasOlder={hasOlder}
        onLoadOlder={onLoadOlder}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-newBgLineColor/40 p-3"
      >
        <ThreadMessages messages={selMessages} userName={selected.userName} onReact={onReact} reactEnabled={channel.platform !== 'tiktok'}
            onQuickReply={onQuickReply}
          />
      </DmReverseScroller>

      <Composer key={selected.id} conv={selected} onSend={onSend} onSendMedia={onSendMedia} onOpenTemplateEditor={onOpenTemplateEditor} compact />
    </div>
  );
};

const Header: FC = () => (
  <header className="flex shrink-0 items-center gap-3 border-b border-newTableBorder px-4 py-3">
    <div className="min-w-0 flex-1">
      <h1 className="text-[18px] font-[600]">私信</h1>
      <p className="truncate text-[12px] text-textItemBlur">
        先看当前渠道的会话列表，再点开滑出抽屉回复
      </p>
    </div>
    <button
      type="button"
      className="shrink-0 rounded-[8px] border border-newTableBorder bg-btnSimple px-3 py-1.5 text-[13px] text-btnText"
      title="原型按钮，不会真的同步"
    >
      手动同步（原型）
    </button>
  </header>
);
