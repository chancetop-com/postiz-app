'use client';

import { useState } from 'react';
import {
  Channels,
  useInboxChannels,
} from '@gitroom/frontend/components/ui/channels';
import { AccessReason } from '@gitroom/frontend/components/ui/access.reason';
import { ReconnectChannel } from '@gitroom/frontend/components/ui/reconnect.channel';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { SendReconnect } from './reply.composer';
import { Conversations } from './conversations';
import { SWRConfig } from 'swr';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { ListState } from '@gitroom/frontend/components/collaboration/paginated.list';

type Location = { target?: { integrationId: string; conversationId: string } };
export function DirectMessages({ target }: Location = {}) {
  const user = useUser();
  const orgId = user?.orgId;
  const { directMessages, directMessagesAutomations } = useVariables();
  const t = useT();
  if (!orgId || !directMessages) return null;

  return (
    <SWRConfig
      key={JSON.stringify([orgId, user?.id])}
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
            <Inbox key={JSON.stringify(target)} target={target} />
          </div>
        </div>
      </div>
    </SWRConfig>
  );
}

type Channel = Integrations & {
  directMessages?: { status: string; reconnect?: boolean; send?: boolean };
};

function Inbox({ target }: Location) {
  const t = useT();
  const [locked, lock] = useState(false);
  const [syncing, setSyncing] = useState<string>();
  const { directMessagesAutomations, directMessagesTikTok } = useVariables();
  const { active, channels, current, select, isLoading, error, refresh } =
    useInboxChannels<Channel>(
      (channel) =>
        !!channel.directMessages &&
        channel.directMessages.status !== 'ineligible',
      target?.integrationId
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
  if (target && !channels.some((item) => item.id === target.integrationId)) {
    return (
      <ListState
        message={t(
          'direct_messages_unavailable',
          'Messaging is temporarily unavailable.'
        )}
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
          ) : directMessagesTikTok ? (
            t(
              'direct_messages_no_channel',
              'Connect a Facebook Page, Instagram account or TikTok Business account with messaging access.'
            )
          ) : (
            t(
              'direct_messages_no_channel_meta',
              'Connect a Facebook Page or Instagram account with messaging access.'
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
                  initialId={
                    target?.integrationId === current.id
                      ? target.conversationId
                      : undefined
                  }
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
