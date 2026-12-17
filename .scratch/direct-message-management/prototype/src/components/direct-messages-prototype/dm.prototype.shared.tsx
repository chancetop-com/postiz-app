// PROTOTYPE (throwaway) — shared atoms for the three DM inbox variants.
// Layouts differ per variant; only small presentational pieces live here.
'use client';

import {
  FC,
  ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import clsx from 'clsx';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';
import { EmojiIcon, TagIcon } from '@gitroom/frontend/components/ui/icons';
import { createPortal } from 'react-dom';
import { TransformComponent, TransformWrapper } from 'react-zoom-pan-pinch';
import {
  channelOf,
  DmChannel,
  DmConversation,
  DmMessage,
  DmTemplateEditorRequest,
  DmWindow,
  PROTO_AUTOMATIONS,
} from './dm.prototype.data';
import { getDmStoreSnapshot, subscribeDmStore } from './dm.prototype.store';

// List rows show only the window type; remaining quota/time is shown
// only in the detail drawer (detailed=true).
export const windowLabel = (w: DmWindow, detailed = false): string => {
  switch (w.kind) {
    case 'meta_open':
      // List rows do not distinguish standard vs ad windows; the exact
      // type and remaining time are shown only in the detail drawer.
      return detailed ? `标准窗 · ${w.remainingLabel}` : '可回复';
    case 'meta_ad':
      return detailed ? `广告窗 · ${w.remainingLabel}` : '可回复';
    case 'meta_expired_human':
      return detailed
        ? `已超窗 · 可人工回复（${w.remainingLabel}）`
        : '已超窗 · 可人工回复';
    case 'tiktok_initial':
      return detailed
        ? `初始窗 · 剩余 ${w.limit - w.used}/${w.limit} 条`
        : '初始窗';
    case 'tiktok_active':
      return '活跃窗 · 48 小时内';
    case 'tiktok_inactive':
      return '静默期 · 已发满';
  }
};

export const windowTone = (w: DmWindow): string => {
  if (w.kind === 'meta_expired_human' || w.kind === 'tiktok_inactive') {
    return 'bg-red-500/10 text-red-400 border-red-500/30';
  }
  if (w.kind === 'tiktok_initial') {
    return 'bg-amber-500/10 text-amber-400 border-amber-500/30';
  }
  return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30';
};

const windowTooltip = (w: DmWindow, detailed: boolean): string => {
  switch (w.kind) {
    case 'meta_open':
      return detailed
        ? `标准窗（Meta）\n用户最后一次动作后 24 小时内可正常发送（含促销内容），自动化也可发。\n当前：${w.remainingLabel}`
        : `可回复窗口（Meta）\n标准窗为用户最后动作后 24 小时、广告窗为首条消息起最长 7 天；窗内可正常发送（含促销内容），自动化也可发。精确类型与剩余时间在详情里看。`;
    case 'meta_ad':
      return detailed
        ? `广告窗（Meta）\n用户点广告后发出第一条消息起最长 7 天，窗内可正常发送。\n当前：${w.remainingLabel}`
        : `可回复窗口（Meta）\n标准窗为用户最后动作后 24 小时、广告窗为首条消息起最长 7 天；窗内可正常发送（含促销内容），自动化也可发。精确类型与剩余时间在详情里看。`;
    case 'meta_expired_human':
      return `已超窗（Meta）\n标准 24 小时窗已过，只能由人工客服以 human_agent 标签回复：7 天内、非促销、须与用户咨询相关，自动化禁用。${detailed ? `\n当前：${w.remainingLabel}` : ''}`;
    case 'tiktok_initial':
      return `TikTok 初始窗\n用户首条消息后 48 小时内最多发 ${w.limit} 条，文本/图片等每条各计 1 条。${detailed ? `\n已发 ${w.used} 条，剩余 ${w.limit - w.used} 条（${w.remainingLabel}）` : ''}`;
    case 'tiktok_active':
      return `TikTok 活跃窗\n用户回复过商家消息后进入该段，48 小时内可继续回复。官方口径存在冲突，本地保守按每周期 10 条拦截，待定案。${detailed ? `\n当前：${w.remainingLabel}` : ''}`;
    case 'tiktok_inactive':
      return `TikTok 静默期额度已用完\n距用户最后回复已超过 48 小时且追加的 ${w.limit} 条已发完，必须等用户再次回复后才能继续发送。`;
  }
};

export const WindowBadge: FC<{
  window: DmWindow;
  detailed?: boolean;
  // Human Agent is an optional capability: when the channel has not
  // been granted it, an expired Meta window cannot be human-replied.
  humanAgentBlocked?: boolean;
}> = ({ window, detailed = false, humanAgentBlocked = false }) => {
  // Window status is detail-only: list rows render no window badge at
  // all (Meta or TikTok); the drawer shows type, remaining and rules.
  if (!detailed) {
    return null;
  }
  return (
    <span
    className={clsx(
      'inline-flex max-w-full cursor-help items-center truncate rounded-full border px-2 py-[1px] text-[11px] leading-[18px]',
      windowTone(window)
    )}
    data-tooltip-id="tooltip"
    data-tooltip-content={
      humanAgentBlocked && window.kind === 'meta_expired_human'
        ? `已超窗（Meta），本渠道未开通 Human Agent 功能\n标准 24 小时窗已过且不能人工回复；自动化同样禁用。等用户再次发消息重开标准窗，或为应用申请开通 Human Agent 功能后才能回复。${detailed ? `\n当前：${window.remainingLabel}` : ''}`
        : windowTooltip(window, detailed)
    }
    data-tooltip-class-name="!max-w-[320px] whitespace-pre-line text-[12px] leading-[18px]"
  >
      {humanAgentBlocked && window.kind === 'meta_expired_human'
        ? '已超窗 · 未开通人工回复'
        : windowLabel(window, detailed)}
    </span>
  );
};

export const Avatar: FC<{
  conv: DmConversation;
  size?: 'sm' | 'md' | 'lg';
}> = ({ conv, size = 'md' }) => {
  const sizeCls =
    size === 'lg'
      ? 'size-11 text-[16px]'
      : size === 'sm'
        ? 'size-6 text-[11px]'
        : 'size-9 text-[14px]';
  // Avatar image only exists when the channel holds the profile
  // permission (BAUPA on Meta); otherwise fall back to the initial tile.
  if (conv.avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- avatar URL may be an external/signed platform URL
      <img
        src={conv.avatarUrl}
        alt=""
        className={clsx('shrink-0 rounded-full object-cover', sizeCls)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: conv.color }}
      className={clsx(
        'flex shrink-0 items-center justify-center rounded-full font-[600] text-white',
        sizeCls
      )}
    >
      {conv.initials}
    </span>
  );
};

export const ChannelBadge: FC<{ channel: DmChannel; size?: number }> = ({
  channel,
  size = 16,
}) => (
  <span
    className="inline-flex items-center gap-1 rounded-md bg-newTableHeader px-1.5 py-[2px] text-[11px] text-newTextColor/80"
    data-tooltip-id="tooltip"
    data-tooltip-content={`${channel.name} · ${channel.platformLabel}\n${channel.note}`}
    data-tooltip-class-name="!max-w-[320px] whitespace-pre-line text-[12px] leading-[18px]"
  >
    <PlatformIcon
      identifier={channel.platform}
      size={size}
      iconClassName="rounded-[4px]"
    />
    <span className="max-w-[110px] truncate">
      {channel.platformLabel.split(' · ')[0]}
    </span>
  </span>
);

export const TagChip: FC<{ label: string; onRemove?: () => void }> = ({
  label,
  onRemove,
}) => (
  <span className="inline-flex items-center gap-1 rounded-full bg-boxFocused px-2 py-[2px] text-[12px] text-textItemFocused">
    {label}
    {onRemove && (
      <button
        type="button"
        aria-label={`移除标签 ${label}`}
        onClick={onRemove}
        className="leading-none opacity-70 hover:opacity-100"
      >
        ×
      </button>
    )}
  </span>
);

const parseDurationSec = (d?: string): number => {
  if (!d) return 30;
  const parts = d.split(':').map((x) => parseInt(x, 10) || 0);
  return parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] || 30;
};

const fmtSec = (sec: number): string =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

// Prototype download: emits a small placeholder file so the download
// affordance behaves like a real attachment download.
const downloadPrototypeFile = (msg: DmMessage) => {
  const text =
    msg.kind === 'audio'
      ? `语音消息（原型占位文件）\n${msg.caption || ''} · ${msg.duration || ''}`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#44403c"/><text x="40" y="300" fill="#ffffff" font-size="28">${msg.caption || msg.id}</text></svg>`;
  const blob = new Blob([text], {
    type: msg.kind === 'audio' ? 'text/plain' : 'image/svg+xml',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${msg.id}.${msg.kind === 'audio' ? 'txt' : 'svg'}`;
  a.click();
  URL.revokeObjectURL(url);
};

// Shared placeholder video player (inline + fullscreen): play/pause,
// draggable seek bar, playback-rate cycle, PiP mock, optional fullscreen
// trigger. Real implementation swaps this for the native <video> element
// the same way (Collaboration Preview pattern), keeping these controls.
const PrototypeVideoPlayer: FC<{
  duration?: string;
  onFullscreen?: () => void;
  large?: boolean;
  autoplay?: boolean;
}> = ({ duration, onFullscreen, large, autoplay }) => {
  const [playing, setPlaying] = useState(!!autoplay);
  const [elapsed, setElapsed] = useState(0);
  const [rate, setRate] = useState(1);
  const [pip, setPip] = useState(false);
  const seekRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const total = parseDurationSec(duration);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setElapsed((prev) => {
        if (prev + 1 >= total) {
          setPlaying(false);
          return 0;
        }
        return prev + 1;
      });
    }, 1000 / rate);
    return () => clearInterval(t);
  }, [playing, rate, total]);

  const seekFromClientX = (clientX: number) => {
    const el = seekRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    setElapsed(Math.round(ratio * total));
  };

  const pct = Math.min(100, Math.round((elapsed / Math.max(1, total)) * 100));
  const rates = [1, 1.5, 2];
  const cycleRate = () =>
    setRate(rates[(rates.indexOf(rate) + 1) % rates.length]);

  return (
    <>
      <div
        className={
          'relative flex aspect-video items-center justify-center overflow-hidden bg-gradient-to-br from-slate-700 to-slate-950 ' +
          (large
            ? 'max-h-full w-[min(1100px,88vw)] rounded-[12px]'
            : 'w-[300px] max-w-full rounded-[8px]')
        }
      >
        <button
          type="button"
          aria-label={playing ? '暂停视频（原型占位）' : '播放视频（原型占位）'}
          onClick={() => setPlaying(!playing)}
          className="flex size-12 items-center justify-center rounded-full bg-white/90 text-[17px] text-black"
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <span className="absolute bottom-2 left-2 right-2 flex items-center gap-2">
          <span
            ref={seekRef}
            role="slider"
            aria-label="视频进度（可拖拽）"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={elapsed}
            onPointerDown={(e) => {
              draggingRef.current = true;
              (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
              seekFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (draggingRef.current) seekFromClientX(e.clientX);
            }}
            onPointerUp={() => {
              draggingRef.current = false;
            }}
            onPointerCancel={() => {
              draggingRef.current = false;
            }}
            className="h-3 flex-1 cursor-pointer touch-none"
          >
            <span className="mt-[4px] block h-1 overflow-hidden rounded bg-white/25">
              <span className="block h-full bg-white" style={{ width: `${pct}%` }} />
            </span>
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-white/80">
            {fmtSec(elapsed)} / {duration}
          </span>
          <button
            type="button"
            aria-label="播放倍速"
            title="倍速"
            onClick={cycleRate}
            className="shrink-0 rounded bg-black/50 px-1.5 py-[2px] text-[11px] tabular-nums text-white hover:bg-black/70"
          >
            {rate}x
          </button>
          <button
            type="button"
            aria-label="画中画（原型占位）"
            title="画中画（原型）"
            onClick={() => setPip(true)}
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-black/50 text-[13px] text-white hover:bg-black/70"
          >
            ▣
          </button>
          {onFullscreen && (
            <button
              type="button"
              aria-label="全屏查看视频"
              title="全屏"
              onClick={(e) => {
                e.stopPropagation();
                onFullscreen();
              }}
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-black/50 text-[13px] text-white hover:bg-black/70"
            >
              ⛶
            </button>
          )}
        </span>
      </div>
      {pip &&
        createPortal(
          <div className="fixed bottom-6 right-6 z-[420] flex aspect-video w-[280px] items-center justify-center rounded-[10px] bg-gradient-to-br from-slate-700 to-slate-950 shadow-menu">
            <button
              type="button"
              aria-label={playing ? '暂停视频（原型占位）' : '播放视频（原型占位）'}
              onClick={() => setPlaying(!playing)}
              className="flex size-10 items-center justify-center rounded-full bg-white/90 text-[14px] text-black"
            >
              {playing ? '❚❚' : '▶'}
            </button>
            <span className="absolute bottom-2 left-2 text-[10px] tabular-nums text-white/80">
              {fmtSec(elapsed)} / {duration}
            </span>
            <button
              type="button"
              aria-label="关闭画中画"
              onClick={() => setPip(false)}
              className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-full bg-black/50 text-[11px] text-white hover:bg-black/70"
            >
              ✕
            </button>
          </div>,
          document.body
        )}
    </>
  );
};

const MessageBody: FC<{
  msg: DmMessage;
  onOpenMedia?: (m: DmMessage) => void;
  onQuickReply?: (text: string, payload?: string) => void;
}> = ({ msg, onOpenMedia, onQuickReply }) => {
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioElapsed, setAudioElapsed] = useState(0);
  useEffect(() => {
    if (!audioPlaying || msg.kind !== 'audio') return;
    const total = parseDurationSec(msg.duration);
    const t = setInterval(() => {
      setAudioElapsed((prev) => {
        if (prev + 1 >= total) {
          setAudioPlaying(false);
          return 0;
        }
        return prev + 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [audioPlaying, msg]);
  if (msg.kind === 'expired') {
    return (
      <div className="flex w-[240px] max-w-full flex-col gap-1 rounded-[8px] border border-dashed border-newTableBorder bg-newBgColorInner p-3 text-newTextColor">
        <span className="truncate text-[13px] font-[500]">
          {msg.caption}
        </span>
        <span className="text-[12px] opacity-60">已过期</span>
      </div>
    );
  }
  if (msg.kind === 'sticker') {
    return <div className="text-[44px] leading-none">{msg.text}</div>;
  }
  if (msg.kind === 'file') {
    return (
      <div className="flex w-[240px] max-w-full flex-col gap-1.5">
        <div className="flex items-center gap-2 rounded-[8px] bg-newBgColorInner p-2.5 text-newTextColor">
          <span aria-hidden="true" className="text-[18px]">📄</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-[500]">
              {msg.caption}
            </span>
            <span className="text-[11px] text-textItemBlur">
              文件{msg.sizeLabel ? ` · ${msg.sizeLabel}` : ''}
            </span>
          </span>
        </div>
        {msg.localUrl && (
          <a
            href={msg.localUrl}
            download={msg.caption || 'attachment'}
            className="self-start rounded-[6px] bg-btnSimple px-2 py-1 text-[11px] text-btnText hover:bg-boxHover"
          >
            ↓ 下载（原型）
          </a>
        )}
      </div>
    );
  }
  if (msg.kind === 'other') {
    return (
      <div className="flex w-[220px] max-w-full flex-col gap-1 rounded-[8px] border border-dashed border-newTableBorder bg-newBgColorInner p-2.5 text-newTextColor">
        <span className="text-[12px] opacity-70">
          {msg.caption}：引用内容不可用
        </span>
      </div>
    );
  }
  if (msg.kind === 'fallback') {
    return (
      <div className="flex w-[240px] max-w-full flex-col gap-1 rounded-[8px] bg-newBgColorInner p-2.5 text-newTextColor">
        <span className="text-[11px] text-textItemBlur">{msg.caption}</span>
        <span className="truncate text-[13px] text-textItemFocused underline">
          {msg.text}
        </span>
      </div>
    );
  }
  if (msg.kind === 'image') {
    if (msg.localUrl) {
      return (
        <div className="flex flex-col gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
          <img
            src={msg.localUrl}
            alt={msg.caption || '图片附件'}
            className="max-h-[240px] w-[240px] max-w-full rounded-[8px] object-cover"
          />
          {msg.caption && (
            <div className="text-[12px] opacity-80">{msg.caption}</div>
          )}
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={() => onOpenMedia?.(msg)}
          aria-label="查看大图"
          className="flex h-[120px] w-[200px] max-w-full cursor-zoom-in items-end rounded-[8px] bg-gradient-to-br from-amber-700 via-amber-900 to-stone-900 p-2 text-left text-[11px] text-white/80 hover:ring-2 hover:ring-white/60"
        >
          图片附件（原型占位）· JPG
        </button>
        {msg.caption && <div className="text-[12px] opacity-80">{msg.caption}</div>}
      </div>
    );
  }
  if (msg.kind === 'video') {
    if (msg.localUrl) {
      return (
        <div className="flex flex-col gap-1">
          <video
            src={msg.localUrl}
            controls
            playsInline
            className="max-h-[200px] w-[240px] max-w-full rounded-[8px] bg-black"
          />
          {msg.caption && (
            <div className="text-[12px] opacity-80">{msg.caption}</div>
          )}
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={() => onOpenMedia?.(msg)}
          aria-label="全屏查看视频"
          className="relative flex h-[120px] w-[200px] max-w-full cursor-pointer items-center justify-center rounded-[8px] bg-gradient-to-br from-slate-700 to-slate-950 hover:ring-2 hover:ring-white/60"
        >
          <span className="flex size-10 items-center justify-center rounded-full bg-white/90 text-[14px] text-black">
            ▶
          </span>
          <span className="absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-[1px] text-[11px] text-white">
            {msg.duration}
          </span>
        </button>
        {msg.caption && <div className="text-[12px] opacity-80">{msg.caption}</div>}
      </div>
    );
  }
  if (msg.kind === 'audio') {
    if (msg.localUrl) {
      return (
        <div className="flex items-center gap-2">
          <audio src={msg.localUrl} controls className="h-[36px] w-[200px]" />
          <a
            href={msg.localUrl}
            download={msg.caption || 'voice'}
            aria-label="下载语音附件"
            className="flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-white/20"
          >
            ↓
          </a>
        </div>
      );
    }
    const total = parseDurationSec(msg.duration);
    const bars = [10, 18, 8, 22, 14, 20, 9, 16, 12, 18];
    const filled = Math.floor((audioElapsed / Math.max(1, total)) * bars.length);
    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={audioPlaying ? '暂停语音' : '播放语音'}
          onClick={() => setAudioPlaying(!audioPlaying)}
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/20 text-[11px] hover:bg-white/30"
        >
          {audioPlaying ? '❚❚' : '▶'}
        </button>
        <span className="flex items-center gap-[3px]" aria-hidden="true">
          {bars.map((h, i) => (
            <span
              key={i}
              style={{ height: h }}
              className={
                'w-[3px] rounded bg-current ' +
                (audioPlaying && i <= filled ? 'opacity-100' : 'opacity-50')
              }
            />
          ))}
        </span>
        <span className="text-[12px] tabular-nums">
          {fmtSec(audioElapsed)} / {msg.duration}
        </span>
        <button
          type="button"
          onClick={() => downloadPrototypeFile(msg)}
          aria-label="下载语音附件"
          title="下载附件（原型）"
          className="flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-white/20"
        >
          ↓
        </button>
      </div>
    );
  }
  if (msg.kind === 'template') {
    return (
      <div className="w-[240px] max-w-full overflow-hidden rounded-[8px] bg-newBgColorInner text-newTextColor">
        {msg.templateImage !== false && (
          <div className="flex h-[72px] items-end bg-gradient-to-br from-amber-800 to-stone-900 p-2 text-[11px] text-white/80">
            商品图片（原型占位）
          </div>
        )}
        <div className="p-3">
          <div className="text-[14px] font-[600]">{msg.templateTitle}</div>
          <div className="mt-[2px] text-[12px] text-textItemBlur">
            {msg.templateSubtitle}
          </div>
          <div className="mt-2 flex flex-col gap-1">
            {(msg.templateButtons || []).map((b) => (
              <span
                key={b}
                className="cursor-pointer rounded-[6px] border border-newTableBorder py-1 text-center text-[13px] text-textItemFocused hover:bg-boxHover"
              >
                {b}
              </span>
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (msg.kind === 'share_post') {
    return (
      <div className="flex flex-col gap-1.5">
      <div className="flex w-[240px] max-w-full items-center gap-2 rounded-[8px] bg-newBgColorInner p-2 text-newTextColor">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[6px] bg-gradient-to-br from-rose-700 to-slate-900 text-[10px] text-white/80">
          帖子
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-[500]">
            {msg.caption}
          </span>
          <span className="text-[11px] text-textItemBlur">分享的帖子</span>
        </span>
      </div>
      <button
        type="button"
        onClick={() => downloadPrototypeFile(msg)}
        className="self-start rounded-[6px] bg-btnSimple px-2 py-1 text-[11px] text-btnText hover:bg-boxHover"
      >
        ↓ 下载附件（原型）
      </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="whitespace-pre-wrap break-words">{msg.text}</div>
      {!!msg.quickReplies?.length && (
        <div className="flex flex-wrap gap-1.5">
          {msg.quickReplies.map((qq) => (
            <button
              key={qq}
              type="button"
              onClick={() => onQuickReply?.(qq, qq)}
              className={
                'rounded-full border px-2.5 py-1 text-[12px] ' +
                (msg.from === 'me'
                  ? 'border-white/50 text-white hover:bg-white/15'
                  : 'border-newTableBorder bg-newBgColorInner text-textItemFocused hover:bg-boxHover')
              }
            >
              {qq}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const MessageBubble: FC<{
  msg: DmMessage;
  userName: string;
  onOpenMedia?: (m: DmMessage) => void;
  onReact?: (msgId: string, emoji: string) => void;
  reactEnabled?: boolean;
  onQuickReply?: (text: string, payload?: string) => void;
}> = ({
  msg,
  userName,
  onOpenMedia,
  onReact,
  reactEnabled = true,
  onQuickReply,
}) => {
  const [showPicker, setShowPicker] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showPicker) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (
        pickerRef.current &&
        !pickerRef.current.contains(e.target as Node)
      ) {
        setShowPicker(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [showPicker]);

  const incoming = msg.from === 'user';
  const bubbleInner = (
    <div
      ref={pickerRef}
      className="relative"
    >
      <div
        className={
          'px-3 py-2 text-[14px] leading-[20px] ' +
          (incoming
            ? 'rounded-[14px] rounded-ss-[4px] bg-newTableHeader'
            : 'rounded-[14px] rounded-se-[4px] bg-btnPrimary text-white')
        }
      >
        {msg.storyId && (
          <div className="mb-1.5 flex w-[200px] max-w-full flex-col overflow-hidden rounded-[8px] border border-newTableBorder bg-newBgColorInner text-newTextColor">
            {msg.storyExpired ? (
              <div className="flex h-[52px] items-center justify-center bg-newTableBorder/40 px-2 text-center text-[11px] text-textItemBlur">
                快拍已过期
              </div>
            ) : (
              <div className="flex h-[52px] items-end bg-gradient-to-br from-amber-800 to-stone-900 p-1.5 text-[10px] text-white/80">
                快拍图片（原型占位）
              </div>
            )}
            <div className="px-2 py-1">
              <div className="truncate text-[12px]">
                {msg.storyLabel || '快拍'}
              </div>
              <div className="text-[11px] text-textItemBlur">
                {msg.storyExpired
                  ? '内容已过期不可查看'
                  : '回复了这条快拍'}
              </div>
            </div>
          </div>
        )}
        {msg.quote && (
          <div className="mb-1.5 border-s-2 border-btnPrimary bg-newBgColorInner/60 px-2 py-1 text-[12px] text-textItemBlur">
            引用：{msg.quote}
          </div>
        )}
        <MessageBody msg={msg} onOpenMedia={onOpenMedia} onQuickReply={onQuickReply} />
      </div>
      {!!msg.reactions?.length && (
        <span
          className={
            'absolute -bottom-2 z-10 inline-flex items-center gap-1 rounded-full border border-newTableBorder bg-white px-1.5 py-[1px] text-[11px] shadow-sm ' +
            (incoming ? 'right-2' : 'left-2')
          }
        >
          {msg.reactions.map((r) => (
            <span key={r}>{r}</span>
          ))}
          {msg.reactions.length > 1 && (
            <span className="text-textItemBlur">{msg.reactions.length}</span>
          )}
        </span>
      )}
      {reactEnabled && (
        <button
          type="button"
          aria-label="添加反应"
          aria-expanded={showPicker}
          onClick={() => setShowPicker(!showPicker)}
          className={
            'absolute top-1/2 z-20 flex size-7 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[14px] opacity-0 shadow-menu transition-opacity hover:scale-110 focus-visible:opacity-100 group-hover/bubble:opacity-100 ' +
            (incoming ? '-right-9' : '-left-9')
          }
        >
          😊
        </button>
      )}
      {showPicker && reactEnabled && (
        <span
          className={
            'absolute -top-10 z-30 flex items-center gap-1 rounded-full border border-newTableBorder bg-white px-1.5 py-[3px] shadow-menu ' +
            (incoming ? 'left-0' : 'right-0')
          }
        >
          {['❤️', '👍', '😂', '😮', '😢', '😡'].map((e) => (
            <button
              key={e}
              type="button"
              aria-label={`反应 ${e}`}
              onClick={() => onReact?.(msg.id, e)}
              className="text-[16px] leading-none hover:scale-125"
            >
              {e}
            </button>
          ))}
        </span>
      )}
    </div>
  );

  if (incoming) {
    return (
      <div className="group/bubble flex max-w-[78%] flex-col items-start gap-1">
        {msg.automation && (
          <span className="text-[11px] text-textItemBlur">
            {msg.automation} · 自动发送
          </span>
        )}
        {bubbleInner}
        <span className="text-[11px] text-textItemBlur">
          {userName} · {msg.time}
          {msg.marketing ? ' · 营销消息' : ''}
          {msg.postbackPayload ? ` · postback:${msg.postbackPayload}` : ''}
        </span>
      </div>
    );
  }
  return (
    <div className="group/bubble flex max-w-[78%] flex-col items-end gap-1 self-end">
      {msg.automation && (
        <span className="text-[11px] text-textItemBlur">
          私信自动化 · {msg.automation}
        </span>
      )}
      {bubbleInner}
      <span className="text-[11px] text-textItemBlur">
        {msg.time}
        {msg.status ? ` · ${msg.status}` : ''}
        {msg.marketing ? ' · 营销消息' : ''}
        {msg.postbackPayload ? ` · postback:${msg.postbackPayload}` : ''}
      </span>
    </div>
  );
};

export const ThreadMessages: FC<{
  messages: DmMessage[];
  userName: string;
  onReact?: (msgId: string, emoji: string) => void;
  reactEnabled?: boolean;
  onQuickReply?: (text: string, payload?: string) => void;
}> = ({ messages, userName, onReact, reactEnabled, onQuickReply }) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  const selectMedia = (id: string | null) => {
    setActiveId(id);
  };
  const media = messages.filter(
    (m) => m.kind === 'image' || m.kind === 'video'
  );
  const idx = media.findIndex((m) => m.id === activeId);
  const active = idx >= 0 ? media[idx] : undefined;

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') selectMedia(null);
      if (e.key === 'ArrowLeft' && idx > 0) {
        e.stopPropagation();
        selectMedia(media[idx - 1].id);
      }
      if (e.key === 'ArrowRight' && idx < media.length - 1) {
        e.stopPropagation();
        selectMedia(media[idx + 1].id);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, idx, media]);

  return (
    <>
      {messages.map((m) =>
        m.systemNote ? (
          <SystemNote key={m.id} text={m.systemNote} />
        ) : (
          <MessageBubble
            key={m.id}
            msg={m}
            userName={userName}
            onReact={onReact}
            reactEnabled={reactEnabled}
            onQuickReply={onQuickReply}
            onOpenMedia={(x) => {
              selectMedia(x.id);
            }}
          />
        )
      )}
      {active &&
        createPortal(
          <div
          data-dm-lightbox
          role="dialog"
          aria-label="媒体查看器"
          className="fixed inset-0 z-[400] bg-black text-white"
          onClick={(e) => {
            if (e.target === e.currentTarget) selectMedia(null);
          }}
        >
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-2 bg-gradient-to-b from-black/70 to-transparent px-4 py-3">
            <span className="text-[13px] tabular-nums text-white/70">
              {idx + 1} / {media.length}
            </span>
            <span className="pointer-events-auto ms-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => downloadPrototypeFile(active)}
                className="rounded-[8px] bg-white/10 px-3 py-1.5 text-[13px] hover:bg-white/20"
              >
                ↓ 下载（原型）
              </button>
              <button
                type="button"
                aria-label="关闭查看器"
                onClick={() => selectMedia(null)}
                className="flex size-8 items-center justify-center rounded-full bg-white/10 text-[15px] hover:bg-white/20"
              >
                ✕
              </button>
            </span>
          </div>
          {active.kind === 'image' ? (
            <div className="absolute inset-0 flex items-center justify-center px-14 py-16">
              <TransformWrapper
                key={active.id}
                initialScale={1}
                minScale={1}
                maxScale={4}
                doubleClick={{ step: 1.4 }}
                wheel={{ step: 0.15 }}
                pinch={{ step: 5 }}
                panning={{ velocityDisabled: true }}
              >
                <TransformComponent
                  wrapperStyle={{ width: '100%', height: '100%' }}
                  contentStyle={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <div className="relative flex aspect-[4/3] max-h-full w-[min(1100px,88vw)] select-none items-end justify-center rounded-[12px] bg-gradient-to-br from-amber-700 via-amber-900 to-stone-900 p-4 text-[13px] text-white/70">
                    <span>图片大图（原型占位）· 双击缩放，拖拽平移</span>
                  </div>
                </TransformComponent>
              </TransformWrapper>
            </div>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center px-14 py-16">
              <PrototypeVideoPlayer key={active.id} duration={active.duration} large autoplay />
            </div>
          )}
          {idx > 0 && (
            <button
              type="button"
              aria-label="上一个媒体"
              onClick={() => selectMedia(media[idx - 1].id)}
              className="absolute left-3 top-1/2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-[18px] hover:bg-white/20"
            >
              ‹
            </button>
          )}
          {idx < media.length - 1 && (
            <button
              type="button"
              aria-label="下一个媒体"
              onClick={() => selectMedia(media[idx + 1].id)}
              className="absolute right-3 top-1/2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-[18px] hover:bg-white/20"
            >
              ›
            </button>
          )}
          {active.caption && (
            <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 text-center text-[13px] text-white/70">
              {active.caption}
            </div>
          )}
          </div>,
          document.body
        )}
    </>
  );
};

export const SystemNote: FC<{ text: string }> = ({ text }) => (
  <div className="self-center rounded-full bg-newTableHeader px-3 py-1 text-center text-[11px] text-textItemBlur">
    {text}
  </div>
);

export const AutomationRules: FC<{ compact?: boolean }> = ({ compact }) => (
  <ul className="flex flex-col gap-2">
    {PROTO_AUTOMATIONS.map((r) => (
      <li
        key={r.id}
        className="flex items-start gap-2 rounded-[8px] border border-newTableBorder bg-newTableHeader p-2.5"
      >
        <span
          aria-hidden="true"
          className={clsx(
            'mt-[3px] size-2 shrink-0 rounded-full',
            r.on ? 'bg-emerald-400' : 'bg-textItemBlur/50'
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-[500]">{r.name}</span>
          <span className="block text-[12px] text-textItemBlur">
            {r.trigger}
            {!compact && ` · ${r.scope}`}
          </span>
        </span>
        <span className="shrink-0 text-[11px] text-textItemBlur">
          {r.on ? '生效中' : '已暂停'}
        </span>
      </li>
    ))}
  </ul>
);

export const NoChannelsEmpty: FC = () => (
  <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
    <div className="flex size-16 items-center justify-center rounded-[16px] bg-newTableHeader text-[28px]">
      ✉
    </div>
    <div className="flex flex-col gap-1">
      <h3 className="text-[18px] font-[600]">暂无可用渠道</h3>
      <p className="max-w-[440px] text-[13px] leading-[20px] text-textItemBlur">
        连接已获消息权限的 Facebook Page / Instagram 专业账号，或完成 TikTok
        Business Messaging
        准入的账号后，私信会出现在这里。未获权限的渠道不会列在「私信」中。
      </p>
    </div>
    <div className="flex flex-wrap items-center justify-center gap-2">
      <button
        type="button"
        className="rounded-[8px] bg-btnPrimary px-4 py-2 text-[14px] font-[500] text-white"
      >
        去连接渠道
      </button>
      <button
        type="button"
        className="rounded-[8px] border border-newTableBorder bg-btnSimple px-4 py-2 text-[14px] text-btnText"
      >
        查看准入要求
      </button>
    </div>
    <p className="text-[12px] text-textItemBlur">
      （原型：用浮动底栏的「无可用渠道」开关可切回有渠道状态）
    </p>
  </div>
);

// Generic reverse infinite-scroll container for chat threads: starts
// pinned to the latest message, scrolling to the top loads older
// messages and compensates scroll height so the reading position does
// not jump. Reusable for any thread view (real version would take
// cursor-based page fetching; here onLoadOlder is wired to the store).
export const DmReverseScroller: FC<{
  children: ReactNode;
  hasOlder?: boolean;
  onLoadOlder?: () => void;
  className?: string;
}> = ({ children, hasOlder = false, onLoadOlder, className }) => {
  const ref = useRef<HTMLDivElement>(null);
  const anchorHeight = useRef<number | null>(null);
  const loadingRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && anchorHeight.current !== null) {
      el.scrollTop += el.scrollHeight - anchorHeight.current;
      anchorHeight.current = null;
    }
  });

  const onScroll = () => {
    const el = ref.current;
    if (!el || !hasOlder || loadingRef.current) return;
    if (el.scrollTop > 48) return;
    loadingRef.current = true;
    anchorHeight.current = el.scrollHeight;
    onLoadOlder?.();
    // release the guard on the next frame; layout effect re-anchors
    requestAnimationFrame(() => {
      loadingRef.current = false;
    });
  };

  return (
    <div ref={ref} onScroll={onScroll} className={className}>
      {children}
    </div>
  );
};

const windowBannerText = (conv: DmConversation): string => {
  const w = conv.window;
  switch (w.kind) {
    case 'meta_open':
      return `标准窗 ${w.remainingLabel} · 窗内可发送（含促销）`;
    case 'meta_ad':
      return `广告窗 ${w.remainingLabel}（自首条消息起最长 7 天）· 窗内可发送`;
    case 'meta_expired_human':
      return channelOf(conv).humanAgent
        ? `已超过 24 小时标准窗 · 仅人工回复：内容须与咨询相关、非促销`
        : `已超过 24 小时标准窗 · 本渠道未开通 Human Agent 功能，暂不能回复`;
    case 'tiktok_initial':
      return `TikTok 初始窗 · ${w.remainingLabel} · 已发 ${w.used}/${w.limit} 条，剩余 ${w.limit - w.used} 条`;
    case 'tiktok_active':
      return `TikTok 活跃窗（${w.remainingLabel}）· 可继续回复`;
    case 'tiktok_inactive':
      return `TikTok 静默期已发满 ${w.limit} 条 · 等待用户再次回复后才能继续发送`;
  }
};

const MESSAGE_TAG_OPTIONS: { id: string; label: string; tip: string }[] = [
  {
    id: 'CONFIRMED_EVENT_REMINDER',
    label: '活动提醒',
    tip: 'CONFIRMED_EVENT_REMINDER（活动提醒）\n仅可发给已确认参加活动/预约的用户，内容须与该活动相关，误用会被平台拒绝并不当使用可能被限流。',
  },
  {
    id: 'ISSUE_RESOLUTION',
    label: '问题处理通知',
    tip: 'ISSUE_RESOLUTION（问题处理通知）\n仅用于告知用户其报告的问题已解决/进度，禁止夹带促销，使用范围受平台审核约束。',
  },
  {
    id: 'ACCOUNT_UPDATE',
    label: '账户变更通知',
    tip: 'ACCOUNT_UPDATE（账户变更通知）\n仅用于账户状态变更等系统通知、非营销内容，具体允许场景以平台政策为准。',
  },
];

export const Composer: FC<{
  conv: DmConversation;
  onSend: (text: string) => void;
  onSendMedia?: (
    m: Partial<DmMessage> & { kind: DmMessage['kind'] }
  ) => void;
  onOpenTemplateEditor?: (req: DmTemplateEditorRequest) => void;
  compact?: boolean;
}> = ({ conv, onSend, onSendMedia, onOpenTemplateEditor, compact }) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendTag, setSendTag] = useState<string | null>(null);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const dmStore = useSyncExternalStore(
    subscribeDmStore,
    getDmStoreSnapshot,
    getDmStoreSnapshot
  );
  const channelSavedTemplates = dmStore.savedTemplates.filter(
    (t) => t.channelId === conv.channelId
  );
  const [shareOpen, setShareOpen] = useState(false);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const pickFiles = (files: FileList | null) => {
    if (!files || !onSendMedia || blocked) return;
    Array.from(files).forEach((f) => {
      const localUrl = URL.createObjectURL(f);
      const sizeLabel = `${Math.max(1, Math.round(f.size / 1024))}KB`;
      if (f.type.startsWith('image/'))
        onSendMedia({ kind: 'image', localUrl, caption: f.name });
      else if (f.type.startsWith('video/'))
        onSendMedia({ kind: 'video', localUrl, caption: f.name });
      else if (f.type.startsWith('audio/'))
        onSendMedia({ kind: 'audio', localUrl, caption: f.name });
      else onSendMedia({ kind: 'file', localUrl, caption: f.name, sizeLabel });
    });
  };
  const [tagOpen, setTagOpen] = useState(false);
  const w = conv.window;
  const isTikTok = w.kind.startsWith('tiktok');
  const zeroQuota =
    w.kind === 'tiktok_inactive' ||
    (w.kind === 'tiktok_initial' && w.used >= w.limit);
  const expiredMeta = w.kind === 'meta_expired_human';
  // Human Agent is an OPTIONAL capability (the feature may not have been
  // applied for / granted): only channels carrying it may human-reply in
  // an expired Meta window, where the send automatically carries the
  // HUMAN_AGENT tag (composer sends are always human; automations use a
  // separate queued path and never use the tag). Without it the composer
  // is disabled until the user messages again and reopens the window.
  const humanAgentBlocked = expiredMeta && !channelOf(conv).humanAgent;
  const blocked = zeroQuota || humanAgentBlocked;
  const blockedReason = humanAgentBlocked
    ? '未开通 Human Agent 功能，超窗暂不可回复'
    : zeroQuota
      ? '当前窗口无发送额度，输入框禁用'
      : undefined;

  const send = () => {
    const text = draft.trim();
    if (!text || blocked || sending) return;
    // Simulates sender_action typing_on + send latency (Meta/TikTok both
    // expose a typing-state action; the real send follows it).
    setSending(true);
    setTimeout(() => {
      onSend(text);
      setDraft('');
      setSending(false);
    }, 700);
  };

  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-newTableBorder bg-newBgColorInner p-3">
      {(expiredMeta || zeroQuota) && (
        <div
          className={clsx(
            'flex flex-wrap items-center gap-2 rounded-[8px] border px-2.5 py-1.5 text-[12px]',
            windowTone(w)
          )}
        >
          <span aria-hidden="true">◷</span>
          <span className="flex-1">{windowBannerText(conv)}</span>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {!isTikTok && tagOpen && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-[12px] border border-newTableBorder bg-newTableHeader p-1.5">
            {MESSAGE_TAG_OPTIONS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={sendTag === t.id}
                data-tooltip-id="tooltip"
                data-tooltip-content={t.tip}
                data-tooltip-class-name="!max-w-[320px] whitespace-pre-line text-[12px] leading-[18px]"
                onClick={() => {
                  setSendTag(sendTag === t.id ? null : t.id);
                  setTagOpen(false);
                }}
                className={
                  'rounded-full px-2.5 py-1 text-[12px] ' +
                  (sendTag === t.id
                    ? 'bg-btnPrimary text-white'
                    : 'bg-btnSimple text-btnText hover:bg-boxHover')
                }
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        {!isTikTok && stickerOpen && (
          <div className="flex w-fit items-center gap-1 rounded-[12px] border border-newTableBorder bg-newTableHeader p-1.5">
            {['🧸', '🐶', '🌹', '❤️'].map((e) => (
              <button
                key={e}
                type="button"
                aria-label={`发送贴纸 ${e}`}
                onClick={() => {
                  if (blocked) return;
                  onSendMedia?.({ kind: 'sticker', text: e });
                  setStickerOpen(false);
                }}
                className="flex size-9 items-center justify-center rounded-[8px] text-[20px] hover:bg-boxHover"
              >
                {e}
              </button>
            ))}
          </div>
        )}
        <input
          ref={mediaInputRef}
          type="file"
          multiple
          accept={isTikTok ? 'image/*' : undefined}
          className="hidden"
          aria-label="选择附件（原型，本地预览）"
          onChange={(e) => {
            pickFiles(e.target.files);
            e.target.value = '';
          }}
        />
        {!isTikTok && templateOpen && (
          <div className="flex flex-col gap-2 rounded-[12px] border border-newTableBorder bg-newTableHeader p-2.5">
            <div className="flex items-center gap-2 px-0.5">
              <span className="text-[12px] font-[600]">选择模板发送</span>
              <span className="flex-1 text-[11px] text-textItemBlur">
                本渠道 · {channelSavedTemplates.length} 个
              </span>
              <button
                type="button"
                aria-label="关闭模板选择器"
                onClick={() => setTemplateOpen(false)}
                className="flex size-6 shrink-0 items-center justify-center rounded-full text-textItemBlur hover:bg-boxHover"
              >
                ×
              </button>
            </div>
            {channelSavedTemplates.length === 0 && (
              <div className="px-0.5 text-[12px] leading-[18px] text-textItemBlur">
                还没有模板，去模板库新建一个再回来发送。
              </div>
            )}
            {channelSavedTemplates.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-2 rounded-[8px] bg-newBgColorInner px-2.5 py-1.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-[500]">
                    {t.name}
                  </span>
                  <span className="block truncate text-[11px] text-textItemBlur">
                    {t.typeLabel} · {t.templateButtons.join(' / ') || '无按钮'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (blocked) return;
                    onSendMedia?.({
                      kind: 'template',
                      templateImage: t.templateImage,
                      templateTitle: t.templateTitle,
                      templateSubtitle: t.templateSubtitle,
                      templateButtons: t.templateButtons,
                    });
                    setTemplateOpen(false);
                  }}
                  className="shrink-0 rounded-full bg-btnPrimary px-3 py-1 text-[12px] text-white"
                >
                  发送
                </button>
                <button
                  type="button"
                  aria-label={`编辑模板 ${t.name}`}
                  onClick={() =>
                    onOpenTemplateEditor?.({
                      channelId: conv.channelId,
                      mode: 'manage',
                      templateId: t.id,
                    })
                  }
                  className="shrink-0 rounded-full bg-btnSimple px-2.5 py-1 text-[12px] text-btnText hover:bg-boxHover"
                >
                  编辑
                </button>
              </div>
            ))}
            <div className="flex items-center gap-1.5 border-t border-newTableBorder px-0.5 pt-2">
              <button
                type="button"
                onClick={() =>
                  onOpenTemplateEditor?.({ channelId: conv.channelId, mode: 'new' })
                }
                className="rounded-full bg-btnSimple px-3 py-1 text-[12px] text-btnText hover:bg-boxHover"
              >
                + 新建模板
              </button>
              <button
                type="button"
                onClick={() =>
                  onOpenTemplateEditor?.({ channelId: conv.channelId, mode: 'manage' })
                }
                className="rounded-full bg-btnSimple px-3 py-1 text-[12px] text-btnText hover:bg-boxHover"
              >
                管理模板
              </button>
              <span className="flex-1 text-right text-[11px] text-textItemBlur">
                在独立模板库页编辑
              </span>
            </div>
          </div>
        )}
        {isTikTok && shareOpen && (
          <div className="flex flex-col gap-1 rounded-[12px] border border-newTableBorder bg-newTableHeader p-1.5">
            {[
              ['山野咖啡｜挂耳咖啡测评', '3天前 · 1.2万播放'],
              ['新产季耶加雪菲到店', '1周前 · 8600播放'],
            ].map(([title, meta]) => (
              <button
                key={title}
                type="button"
                onClick={() => {
                  if (blocked) return;
                  onSendMedia?.({ kind: 'share_post', caption: title });
                  setShareOpen(false);
                }}
                className="flex items-center gap-2.5 rounded-[8px] p-1.5 text-left hover:bg-boxHover"
              >
                <span
                  aria-hidden="true"
                  className="flex size-10 shrink-0 items-center justify-center rounded-[6px] bg-gradient-to-br from-rose-700 to-slate-900 text-[10px] text-white/80"
                >
                  帖子
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-[500]">
                    {title}
                  </span>
                  <span className="text-[11px] text-textItemBlur">{meta}</span>
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-1 rounded-[20px] border border-newTableBorder bg-newTableHeader py-1.5 ps-1.5 pe-1.5 focus-within:border-btnPrimary">
          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            data-tooltip-id="tooltip"
            data-tooltip-content={
              isTikTok
                ? '添加附件（原型）\n仅图片可发送（JPG/PNG · ≤3MB），视频无发送端点'
                : '添加附件（原型）\n图片 ≤8MB · 视频/文件 ≤25MB（含音频）'
            }
            data-tooltip-class-name="!max-w-[320px] whitespace-pre-line text-[12px] leading-[18px]"
            aria-label="添加附件（图片、视频或文件）"
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-btnText hover:bg-boxHover"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          {!isTikTok && (
            <button
              type="button"
              aria-label="选择消息标签"
              title="消息标签（Meta）"
              aria-expanded={tagOpen}
              onClick={() => setTagOpen(!tagOpen)}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-btnText hover:bg-boxHover"
            >
              <TagIcon size={17} />
            </button>
          )}
          {!isTikTok && sendTag && (
            <span className="flex shrink-0 items-center gap-1 rounded-full bg-boxFocused px-2 py-[3px] text-[11px] text-textItemFocused">
              {MESSAGE_TAG_OPTIONS.find((t) => t.id === sendTag)?.label}
              <button
                type="button"
                aria-label="清除消息标签"
                onClick={() => setSendTag(null)}
                className="leading-none opacity-70 hover:opacity-100"
              >
                ×
              </button>
            </span>
          )}
          {!isTikTok && (
            <button
              type="button"
              aria-label="发送模板卡"
              title="模板消息（Meta）"
              aria-expanded={templateOpen}
              onClick={() => {
                setTemplateOpen(!templateOpen);
                setShareOpen(false);
                setTagOpen(false);
                setStickerOpen(false);
              }}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-btnText hover:bg-boxHover"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M3 9h18M9 21V9" />
              </svg>
            </button>
          )}
          {isTikTok && (
            <button
              type="button"
              aria-label="分享自己的帖子"
              title="分享帖子（TikTok）"
              aria-expanded={shareOpen}
              onClick={() => {
                setShareOpen(!shareOpen);
                setTemplateOpen(false);
                setTagOpen(false);
                setStickerOpen(false);
              }}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-btnText hover:bg-boxHover"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="18" cy="5" r="3" />
                <circle cx="6" cy="12" r="3" />
                <circle cx="18" cy="19" r="3" />
                <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" />
              </svg>
            </button>
          )}
          <textarea
            value={draft}
            disabled={blocked}
            onChange={(e) => setDraft(e.target.value)}
            onInput={(e) => {
              const t = e.currentTarget;
              t.style.height = 'auto';
              t.style.height = `${t.scrollHeight}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={1}
            placeholder={
              blocked
                ? blockedReason
                : '输入回复…（原型不会真实发送）'
            }
            aria-label="回复输入框"
            className="max-h-[96px] min-h-[34px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-1.5 py-[6px] text-[14px] leading-[22px] text-newTextColor placeholder:text-textItemBlur focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          />
          <button
            type="button"
            title="表情（原型）"
            aria-label="表情（原型）"
            aria-expanded={stickerOpen}
            onClick={() => setStickerOpen(!stickerOpen)}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-textItemBlur hover:bg-boxHover"
          >
            <EmojiIcon size={19} />
          </button>
          <button
            type="button"
            onClick={send}
            disabled={blocked || !draft.trim() || sending}
            className="shrink-0 rounded-full bg-btnPrimary px-4 py-[7px] text-[13px] font-[500] text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sending ? '发送中…' : '发送'}
          </button>
        </div>
      </div>
    </div>
  );
};

export { PROTO_AUTOMATIONS };
