'use client';

import clsx from 'clsx';
import { useState } from 'react';
import { SWRConfig } from 'swr';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { ChevronLeftIcon } from '@gitroom/frontend/components/ui/icons';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';
import { ListState } from './paginated.list';
import {
  ReceivedInvitations,
  useInvitationDecisions,
} from './received.invitations';
import { SentInvitations } from './sent.invitations';

type Channel = Integrations & { refreshNeeded?: boolean };

const platformLabels = new Map([
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook'],
]);

export function CollaborationPage() {
  const orgId = useUser()?.orgId;
  return (
    <SWRConfig
      key={orgId}
      value={{ provider: () => new Map(), shouldRetryOnError: false }}
    >
      <div className="relative flex-1 min-h-0 min-w-0 bg-newBgColorInner">
        <div className="absolute inset-0 flex mobile:flex-col mobile:[@media(max-height:30rem)]:overflow-y-auto">
          <Inbox orgId={orgId} />
        </div>
      </div>
    </SWRConfig>
  );
}

function Inbox({ orgId }: { orgId?: string }) {
  const t = useT();
  const session = useInvitationDecisions(orgId);
  const [selected, select] = useState<string>();
  const { data, isLoading, error, mutate } = useIntegrationList();
  if (isLoading) return <ListState />;
  if (error)
    return (
      <ListState
        message={t('collaboration_channels_error', 'Could not load channels.')}
        retry={() => void mutate()}
      />
    );
  const channels: Channel[] = data.filter(
    (channel: Channel) =>
      platformLabels.has(channel.identifier) &&
      !channel.browserPublishing &&
      !channel.disabled &&
      !channel.refreshNeeded &&
      !channel.inBetweenSteps
  );
  const current =
    channels.find((channel) => channel.id === selected) || channels[0];
  if (!current)
    return (
      <ListState
        message={t(
          'collaboration_no_channel',
          'Connect an Instagram account via Facebook Login or a Facebook Page to manage invitations.'
        )}
      />
    );
  return (
    <>
      <Channels channels={channels} current={current} select={select} />
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto gap-4 p-5 mobile:gap-3 mobile:p-3 mobile:[@media(max-height:30rem)]:min-h-full mobile:[@media(max-height:30rem)]:overflow-visible">
        <ChannelInvitations
          key={current.id}
          channel={current}
          session={session}
        />
      </div>
    </>
  );
}

function Channels({
  channels,
  current,
  select,
}: {
  channels: Channel[];
  current: Channel;
  select: (id: string) => void;
}) {
  const t = useT();
  const title = t('channels', 'Channels');
  const [collapsed, setCollapsed] = useState(false);
  return (
    <aside
      aria-label={title}
      className={clsx(
        'flex shrink-0 flex-col gap-4 border-e border-newTableBorder p-5 mobile:max-h-[max(125px,25%)] mobile:w-full mobile:border-b mobile:border-e-0 mobile:p-3',
        collapsed ? 'w-[100px]' : 'w-[260px]'
      )}
    >
      <div className="flex items-center justify-center mobile:hidden">
        {!collapsed && <h2 className="flex-1 text-xl font-medium">{title}</h2>}
        <button
          type="button"
          aria-label={title}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          className="flex size-6 items-center justify-center rounded-md bg-btnSimple text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary"
        >
          <ChevronLeftIcon
            size={18}
            className={collapsed ? 'rotate-180 rtl:rotate-0' : 'rtl:rotate-180'}
          />
        </button>
      </div>
      <div className="flex flex-col gap-3 overflow-y-auto mobile:gap-1">
        {channels.map((channel) => {
          const active = channel.id === current.id;
          const platform = platformLabels.get(channel.identifier);
          const label = `${channel.name} (${platform})`;
          return (
            <button
              key={channel.id}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={active}
              onClick={() => select(channel.id)}
              className={clsx(
                'flex shrink-0 items-center gap-3 rounded-s-[3px] rounded-e-lg border-s-4 py-2 px-1.5 text-start hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-btnPrimary',
                active
                  ? 'border-btnPrimary bg-boxHover'
                  : 'border-transparent opacity-50 hover:opacity-100 focus-visible:opacity-100'
              )}
            >
              <span aria-hidden="true" className="relative shrink-0">
                <ImageWithFallback
                  src={channel.picture || '/no-picture.jpg'}
                  fallbackSrc="/no-picture.jpg"
                  width={36}
                  height={36}
                  className="size-9 rounded-lg object-cover mobile:size-8"
                />
                <PlatformIcon
                  identifier={channel.identifier}
                  size={18}
                  className="absolute -bottom-0.5 -end-1"
                  iconClassName="rounded-md border border-fifth"
                />
              </span>
              <span
                className={clsx('truncate', collapsed && 'hidden mobile:block')}
              >
                {channel.name}
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

function ChannelInvitations({
  channel,
  session,
}: {
  channel: Channel;
  session: ReturnType<typeof useInvitationDecisions>;
}) {
  const t = useT();
  const instagram = channel.identifier === 'instagram';
  const [sent, setSent] = useState(!instagram);
  const tip = t(
    'collaboration_sent_tip',
    'Only posts successfully published through Postiz with collaborator invitations appear here. The list uses local records. Open a post to check invitation statuses.'
  );
  return (
    <>
      <div className="flex items-center gap-4 border-b border-newTableBorder">
        {(instagram ? [false, true] : [true]).map((outgoing) => (
          <button
            key={String(outgoing)}
            type="button"
            aria-pressed={sent === outgoing}
            className={clsx(
              'border-b-2 py-2 focus-visible:ring-2 focus-visible:ring-btnPrimary',
              sent === outgoing
                ? 'border-btnPrimary font-semibold'
                : 'border-transparent text-newTextColor/70'
            )}
            onClick={() => setSent(outgoing)}
          >
            {outgoing
              ? t('collaboration_sent', 'Sent invitations')
              : t('collaboration_received', 'Received invitations')}
          </button>
        ))}
        <span
          role="img"
          tabIndex={0}
          aria-label={tip}
          data-tooltip-id="tooltip"
          data-tooltip-content={tip}
          data-tooltip-class-name="!max-w-[min(25rem,90vw)] break-words"
          className="-ms-3 cursor-help rounded-full focus-visible:ring-2 focus-visible:ring-btnPrimary"
        >
          ⓘ
        </span>
      </div>
      {sent ? (
        <SentInvitations channelId={channel.id} instagram={instagram} />
      ) : (
        <SWRConfig value={{ provider: () => new Map() }}>
          <ReceivedInvitations session={session} channelId={channel.id} />
        </SWRConfig>
      )}
    </>
  );
}
