'use client';

import clsx from 'clsx';
import {
  Channels,
  useInboxChannels,
} from '@gitroom/frontend/components/ui/channels';
import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import { useState } from 'react';
import { SWRConfig } from 'swr';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { CollaborationChannel, ListState } from './paginated.list';
import {
  ReceivedInvitations,
  useInvitationDecisions,
} from './received.invitations';
import { SentInvitations, type SentFilters } from './sent.invitations';

const supportedPlatforms = new Set(['instagram', 'facebook']);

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
  const { channels, current, select, isLoading, error, refresh } =
    useInboxChannels((channel) => supportedPlatforms.has(channel.identifier));
  if (isLoading) return <ListState />;
  if (error)
    return (
      <ListState
        message={t('collaboration_channels_error', 'Could not load channels.')}
        retry={refresh}
      />
    );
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
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto border-s border-newBgLineColor mobile:border-s-0 mobile:border-t gap-4 p-5 mobile:gap-3 mobile:p-3 mobile:[@media(max-height:30rem)]:min-h-full mobile:[@media(max-height:30rem)]:overflow-visible">
        {current.refreshNeeded ? (
          <ReconnectChannel key={current.id} channel={current} />
        ) : (
          <CollaborationChannel.Provider value={{ channel: current, refresh }}>
            <ChannelInvitations
              key={current.id}
              channel={current}
              session={session}
            />
          </CollaborationChannel.Provider>
        )}
      </div>
    </>
  );
}

function ChannelInvitations({
  channel,
  session,
}: {
  channel: Integrations;
  session: ReturnType<typeof useInvitationDecisions>;
}) {
  const t = useT();
  const instagram = channel.identifier === 'instagram';
  const [sent, setSent] = useState(!instagram);
  // Keep the controls for this channel while each tab reopens at page one.
  const [sentFilters, setSentFilters] = useState<SentFilters>({});
  const [showAccepted, setShowAccepted] = useState(false);
  const tip = t(
    'collaboration_sent_tip',
    'Only posts successfully published through Postiz with collaborator invitations appear here. Invitation statuses load automatically for the selected post.'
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
      <SWRConfig
        key={sent ? 'sent' : 'received'}
        value={{ provider: () => new Map() }}
      >
        {sent ? (
          <SentInvitations
            channelId={channel.id}
            instagram={instagram}
            filters={sentFilters}
            onFiltersChange={setSentFilters}
          />
        ) : (
          <ReceivedInvitations
            session={session}
            channelId={channel.id}
            showAccepted={showAccepted}
            onTabChange={setShowAccepted}
          />
        )}
      </SWRConfig>
    </>
  );
}
