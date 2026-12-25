'use client';

import Spinner from '@gitroom/frontend/components/layout/loading';
import clsx from 'clsx';
import { useCallback, useEffect, useId, useState } from 'react';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { subscribeToChannelUpdates } from '@gitroom/frontend/components/launches/channel.popup';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import useCookie from 'react-use-cookie';
import { SVGLine } from '@gitroom/frontend/components/ui/icons/sidebar.line';
import {
  isBrandMark,
  PlatformIcon,
} from '@gitroom/frontend/components/ui/platform.icon.component';

const platformLabels = new Map([
  ['instagram', 'Instagram'],
  ['instagram-standalone', 'Instagram'],
  ['facebook', 'Facebook'],
  ['tiktok-business', 'TikTok Business'],
]);

export function useInboxChannels<T extends Integrations = Integrations>(
  supports: (channel: T) => boolean,
  initialId?: string
) {
  const [selected, setSelected] = useState<string>(initialId);
  const select = (channel: T) => setSelected(channel.id);
  const { data, mutate, isLoading, error } = useIntegrationList();
  // An expired connection still belongs to the workspace and can be repaired.
  const active = ((data ?? []) as T[]).filter(
    (channel) =>
      !channel.browserPublishing && !channel.disabled && !channel.inBetweenSteps
  );
  const channels = active.filter(supports);
  const current =
    channels.find((channel) => channel.id === selected) ?? channels[0];
  const currentId = current?.id;
  const refresh = useCallback(() => {
    // Preserve even the implicit first selection when reauthorization reorders the list.
    if (currentId) setSelected(currentId);
    void mutate();
  }, [currentId, mutate]);
  useEffect(() => subscribeToChannelUpdates(refresh), [refresh]);
  return { active, channels, current, select, refresh, isLoading, error };
}

export function Channels<T extends Integrations>({
  channels,
  current,
  compactRail,
  busy,
  needsAttention,
  reauthSuggested,
  onReauthSuggested,
  select,
}: {
  compactRail?: boolean;
  channels: T[];
  current: T;
  needsAttention?: (channel: T) => boolean;
  reauthSuggested?: (channel: T) => boolean;
  onReauthSuggested?: (channel: T) => void;
  busy?: boolean;
  select: (channel: T) => void;
}) {
  const t = useT();
  const title = t('channels', 'Channels');
  const warningId = useId();
  // Show account names by default when a platform has several channels.
  const distinctPlatforms =
    new Set(channels.map((c) => c.identifier)).size === channels.length;
  const [collapseMenu, setCollapseMenu] = useCookie(
    compactRail ? 'commentChannelsCollapsed' : 'collapseMenu',
    compactRail && distinctPlatforms ? '1' : '0'
  );
  const collapsed = collapseMenu === '1';
  const rail = compactRail && collapsed;
  return (
    <aside
      aria-label={title}
      className={clsx(
        'flex min-h-0 shrink-0 flex-col gap-3 overflow-y-auto bg-newBgColorInner p-5 transition-all mobile:w-full mobile:p-3',
        rail ? 'w-[100px] !px-3' : collapsed ? 'w-[100px]' : 'w-[260px]'
      )}
    >
      <span id={warningId} hidden>
        {t('channel_needs_attention', 'Channel needs attention')}
      </span>
      <div className="flex items-center justify-center mobile:hidden">
        {!collapsed && (
          <h2 className="flex-1 text-[20px] font-medium">{title}</h2>
        )}
        <button
          type="button"
          aria-label={title}
          aria-expanded={!collapsed}
          onClick={() => setCollapseMenu(collapsed ? '0' : '1')}
          className={clsx(
            'flex size-6 items-center justify-center rounded-md bg-btnSimple text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary',
            collapsed ? 'rotate-180 rtl:rotate-0' : 'rtl:rotate-180'
          )}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="7"
            height="13"
            viewBox="0 0 7 13"
            fill="none"
          >
            <path
              d="M6 11.5L1 6.5L6 1.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      <div className="flex flex-col gap-[15px] mobile:flex-row mobile:gap-3 mobile:overflow-x-auto mobile:ps-3 mobile:py-1.5 scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor">
        {channels.map((channel) => {
          const active = channel.id === current.id;
          const warning =
            channel.refreshNeeded ||
            channel.inBetweenSteps ||
            needsAttention?.(channel);
          const showReauth =
            !warning && !!onReauthSuggested && !!reauthSuggested?.(channel);
          const platform =
            platformLabels.get(channel.identifier) ?? channel.identifier;
          const label = `${channel.name} (${platform})`;
          const brand = isBrandMark(channel.identifier);
          // A brand mark stays at full opacity. Dim only its avatar and name.
          const dimmed =
            brand && !active
              ? 'opacity-20 group-hover/profile:opacity-100 group-focus-visible/profile:opacity-100'
              : channel.disabled && 'opacity-50';
          const button = (
            <button
              key={showReauth ? undefined : channel.id}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={active}
              aria-describedby={warning ? warningId : undefined}
              aria-busy={(active && busy) || undefined}
              onClick={() => select(channel)}
              className={clsx(
                'group/profile flex shrink-0 items-center justify-center gap-3 rounded-e-lg text-start hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary',
                showReauth && 'w-full',
                rail && 'h-16 rounded-xl mobile:size-11',
                rail && active && 'bg-[#ede9ff] dark:bg-violet-950',
                !active &&
                  !brand &&
                  !rail &&
                  'opacity-20 hover:opacity-100 focus-visible:opacity-100'
              )}
            >
              <span
                className={clsx(
                  'relative flex items-center justify-center gap-1.5 rounded-full',
                  brand ? 'isolate' : dimmed
                )}
              >
                {warning ? (
                  <span
                    aria-hidden="true"
                    className="absolute start-0 top-0 h-[46px] w-[39px]"
                  >
                    <span className="absolute -start-[7px] top-[5px] z-[200] flex size-[15px] items-center justify-center rounded-full bg-red-500 text-[10px]">
                      !
                    </span>
                    <span className="absolute inset-0 z-[199] rounded-full bg-primary/60" />
                  </span>
                ) : (
                  active &&
                  busy && (
                    <span className="absolute -start-1 top-1 rounded-full bg-newBgColorInner p-0.5">
                      <Spinner width={16} height={16} />
                    </span>
                  )
                )}
                {rail && distinctPlatforms && !warning ? (
                  <PlatformIcon
                    identifier={channel.identifier}
                    size={27}
                    iconClassName="rounded-[7px]"
                  />
                ) : (
                  <>
                    <span className="h-full w-1 -ms-3 rounded-s-[3px] opacity-0 transition-opacity group-hover/profile:opacity-100">
                      <SVGLine />
                    </span>
                    <ImageWithFallback
                      src={channel.picture || '/no-picture.jpg'}
                      fallbackSrc={`/icons/platforms/${channel.identifier}.png`}
                      width={36}
                      height={36}
                      className={clsx('rounded-lg', brand && dimmed)}
                    />
                    <PlatformIcon
                      identifier={channel.identifier}
                      size={18.41}
                      inactive={channel.disabled}
                      className="absolute bottom-[5px] -end-[5px]"
                      iconClassName="z-10 rounded-lg border border-fifth"
                      markClassName={clsx(
                        'z-[201] -mb-[5px] -me-[3px] bg-newBgColorInner group-hover/profile:bg-boxHover',
                        !active &&
                          'hidden group-hover/profile:flex group-focus-visible/profile:flex'
                      )}
                    />
                  </>
                )}
              </span>
              <span
                className={clsx(
                  'flex-1 truncate mobile:hidden',
                  collapsed && 'hidden',
                  dimmed
                )}
              >
                {channel.name}
              </span>
            </button>
          );
          if (!showReauth) {
            return button;
          }
          const reauthLabel = t(
            'reconnect_suggested',
            'Reconnect suggested, click to see why.'
          );
          return (
            <div key={channel.id} className="relative flex shrink-0">
              {button}
              <button
                type="button"
                aria-label={reauthLabel}
                data-tooltip-id="tooltip"
                data-tooltip-content={reauthLabel}
                onClick={(event) => {
                  event.stopPropagation();
                  onReauthSuggested(channel);
                }}
                className="bg-amber-600 text-white font-bold w-[15px] h-[15px] rounded-full -start-[7px] top-[5px] absolute z-[200] text-[10px] flex justify-center items-center cursor-pointer"
              >
                ↻
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
