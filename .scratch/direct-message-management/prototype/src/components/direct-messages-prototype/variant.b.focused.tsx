// PROTOTYPE (throwaway) — Variant B: focused single column.
// List page: one narrow column of conversation rows.
// Detail (opened in a modal): the same narrow column becomes the thread;
// tags and automation live in a card attached to the thread header.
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

export const VariantB: FC<VariantProps> = ({
  conversations,
  tagsById,
  activeId,
  onOpen,
  noChannels,
}) => {
  const [channelFilter, setChannelFilter] = useState<string>(
    PROTO_CHANNELS[0].id
  );

  if (noChannels) {
    return (
      <div className="flex flex-1 flex-col bg-newBgColorInner">
        <div className="mx-auto flex w-full max-w-[860px] flex-1 flex-col px-4">
          <Header />
          <NoChannelsEmpty />
        </div>
      </div>
    );
  }

  const shown = conversations.filter((c) => c.channelId === channelFilter);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-newBgColorInner">
      <div className="mx-auto flex min-h-0 w-full max-w-[860px] flex-1 flex-col px-4 mobile:px-3">
        <Header />

        <div className="flex shrink-0 gap-2 overflow-x-auto py-3">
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
                  'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px]',
                  channelFilter === ch.id
                    ? 'border-btnPrimary bg-btnPrimary text-white'
                    : 'border-newTableBorder bg-newTableHeader text-newTextColor/80 hover:border-newTextColor/50'
                )}
              >
                <PlatformIcon
                  identifier={ch.platform}
                  size={18}
                  iconClassName="rounded-[5px]"
                />
                {ch.name}
              </button>
            );
          })}
        </div>

        <div
          aria-label="会话列表"
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-24"
        >
          {shown.length === 0 && (
            <p className="py-10 text-center text-[13px] text-textItemBlur">
              该渠道暂无会话
            </p>
          )}
          {shown.map((conv) => (
            <button
              key={conv.id}
              type="button"
              onClick={() => onOpen(conv.id)}
              className={clsx(
                'flex items-center gap-3 rounded-[14px] border px-3.5 py-3 text-start transition-colors',
                conv.id === activeId
                  ? 'border-newTableBorder bg-boxHover'
                  : 'border-transparent hover:bg-boxHover'
              )}
            >
              <Avatar conv={conv} size="lg" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[15px] font-[600]">{conv.userName}</span>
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

              </span>
              <span className="flex shrink-0 flex-col items-end gap-1.5">
                <span className="text-[12px] text-textItemBlur">{conv.time}</span>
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
      </div>
    </div>
  );
};

export const VariantBDetail: FC<DetailProps> = ({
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
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-newTableBorder px-1 pb-2.5">
        <WindowBadge window={selected.window} detailed humanAgentBlocked={!channel.humanAgent} />
        <span className="text-[12px] text-textItemBlur">
          {channel.name} · {channel.platformLabel} · 来源：{selected.source}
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
  <header className="flex shrink-0 items-center gap-3 pt-4">
    <div className="min-w-0 flex-1">
      <h1 className="text-[20px] font-[600]">私信</h1>
      <p className="truncate text-[12px] text-textItemBlur">
        先选会话，再专心回复这一段对话
      </p>
    </div>
  </header>
);
