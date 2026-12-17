'use client';

import { useState } from 'react';
import {
  Channels,
  useInboxChannels,
} from '@gitroom/frontend/components/ui/channels';
import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { SendReconnect } from './reply.composer';
import { Conversations } from './conversations';
import { SWRConfig } from 'swr';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { ListState } from '@gitroom/frontend/components/collaboration/paginated.list';

export function DirectMessages() {
  const orgId = useUser()?.orgId;
  const { directMessages, directMessagesAutomations } = useVariables();
  const t = useT();
  if (!orgId || !directMessages) return null;

  return (
    <SWRConfig
      key={orgId}
      value={{ provider: () => new Map(), shouldRetryOnError: false }}
    >
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-newBgColorInner">
        {!directMessagesAutomations && (
          <p
            role="status"
            className="border-b border-newBorder px-4 py-3 text-sm"
          >
            {t(
              'direct_messages_read_only',
              'Read-only. You can view messages, but replies and changes are disabled.'
            )}
          </p>
        )}
        <div className="relative min-h-0 min-w-0 flex-1 text-newTextColor">
          <div className="absolute inset-0 flex mobile:flex-col mobile:[@media(max-height:30rem)]:overflow-y-auto">
            <Inbox />
          </div>
        </div>
      </div>
    </SWRConfig>
  );
}

type Channel = Integrations & {
  directMessages?: { status: string; reconnect?: boolean; send?: boolean };
};

function Inbox() {
  const t = useT();
  const [locked, lock] = useState(false);
  const [syncing, setSyncing] = useState<string>();
  const { directMessagesAutomations } = useVariables();
  const { active, channels, current, select, isLoading, error, refresh } =
    useInboxChannels<Channel>(
      (channel) =>
        !!channel.directMessages &&
        channel.directMessages.status !== 'ineligible'
    );
  if (isLoading) return <ListState />;
  if (error) {
    return (
      <ListState
        message={t('collaboration_channels_error', 'Could not load channels.')}
        retry={refresh}
      />
    );
  }
  if (!current) {
    const denied = active.filter(
      (channel) => channel.directMessages?.status === 'ineligible'
    );
    const example =
      denied.find((channel) => channel.identifier === 'tiktok-business') ??
      denied[0];
    return (
      <ListState
        message={
          example ? (
            <AccessReason channel={example} />
          ) : (
            t(
              'direct_messages_no_channel',
              'Connect a Facebook Page, Instagram account or TikTok Business account with messaging access.'
            )
          )
        }
      />
    );
  }

  const access = current.directMessages;
  const readable = !current.refreshNeeded && access?.status === 'ready';
  return (
    <>
      <Channels
        busy={syncing === current.id}
        needsAttention={(channel) =>
          channel.directMessages?.status !== 'ready' ||
          !!channel.directMessages?.reconnect
        }
        channels={channels}
        current={current}
        select={(channel) => {
          if (!locked) select(channel);
        }}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto border-s border-newBgLineColor mobile:border-s-0 mobile:border-t p-5 mobile:p-3 mobile:[@media(max-height:30rem)]:min-h-full mobile:[@media(max-height:30rem)]:overflow-visible">
        {!readable ? (
          <ReconnectChannel
            key={current.id}
            channel={current}
            message={
              current.refreshNeeded ? undefined : (
                <AccessReason channel={current} />
              )
            }
            canReconnect={
              directMessagesAutomations &&
              !!(current.refreshNeeded || access?.reconnect)
            }
          />
        ) : (
          // Unmount the whole channel view and discard its cache on a switch.
          <SWRConfig
            key={current.id + ':' + access?.reconnect}
            value={{ provider: () => new Map() }}
          >
            <section
              aria-label={current.name}
              className="flex min-h-0 min-w-0 flex-1 flex-col"
            >
              {access?.reconnect && (
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  {t(
                    'direct_messages_consent',
                    'Messaging permission required.'
                  )}
                  {directMessagesAutomations && (
                    <ReconnectChannel channel={current} inline />
                  )}
                </div>
              )}
              <SendReconnect.Provider
                value={
                  directMessagesAutomations && (
                    <ReconnectChannel channel={current} inline />
                  )
                }
              >
                <Conversations
                  templates={{
                    channel: current,
                    lock,
                    writable: !access?.reconnect && access?.send !== false,
                  }}
                  integrationId={current.id}
                  platform={current.identifier}
                  onSync={setSyncing}
                />
              </SendReconnect.Provider>
            </section>
          </SWRConfig>
        )}
      </div>
    </>
  );
}

function AccessReason({ channel }: { channel: Channel }) {
  const t = useT();
  const reason = () => {
    switch (channel.directMessages?.status) {
      case 'missing_consent':
        return t('direct_messages_consent', 'Messaging permission required.');
      case 'ineligible':
        return t(
          'direct_messages_ineligible',
          'This account is not eligible for messaging.'
        );
      case 'unverified':
        return t(
          'direct_messages_unverified',
          'Messaging access has not been verified.'
        );
      default:
        return t(
          'direct_messages_unavailable',
          'Messaging is temporarily unavailable.'
        );
    }
  };
  return (
    <>
      <span>{reason()}</span>
      {channel.identifier === 'tiktok-business' && (
        <span className="mt-2 block max-w-2xl text-sm">
          {t(
            'direct_messages_tiktok_requirements',
            'TikTok requires Advanced Access or a verified business account. Account holders must be at least 18. Accounts registered in the EEA, Switzerland or the UK are excluded. US accounts require additional approval. In TikTok settings, allow direct messages from everyone.'
          )}
        </span>
      )}
    </>
  );
}
