'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import useSWRMutation from 'swr/mutation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { openChannelOAuth } from '@gitroom/frontend/components/launches/channel.popup';
import { ChannelEmptyState } from './channel.empty.state';

function useReconnectChannel(
  identifier: string,
  internalId?: string,
  purpose?: 'social-comments'
) {
  const fetch = useFetch();
  const request = useRef<AbortController | null>(null);
  const path = internalId
    ? '/integrations/social/' +
      identifier +
      '?refresh=' +
      encodeURIComponent(internalId) +
      (purpose ? '&purpose=' + purpose : '')
    : null;
  useEffect(() => () => request.current?.abort(), [path]);
  return useSWRMutation(
    path,
    async (path: string) => {
      request.current?.abort();
      const { signal } = (request.current = new AbortController());
      const response = await fetch(path, { signal, cache: 'no-store' });
      const { url } = await response.json();
      if (signal.aborted) return;
      if (!response.ok || !url) throw Error('Authorization unavailable');
      // Never expose the one-time URL to SWR state.
      return (
        openChannelOAuth(
          url,
          purpose === 'social-comments' &&
            (identifier === 'tiktok-business' || identifier === 'instagram')
        ) === 'blocked'
      );
    },
    { populateCache: false, revalidate: false, throwOnError: false }
  );
}

export function ReconnectChannel({
  channel,
  message,
  canReconnect = true,
  inline,
  purpose,
}: {
  channel: Integrations;
  message?: ReactNode;
  canReconnect?: boolean;
  inline?: boolean;
  purpose?: 'social-comments';
}) {
  const t = useT();
  const { identifier, internalId, name } = channel;
  const {
    trigger,
    isMutating: busy,
    data: blocked,
    error: failed,
  } = useReconnectChannel(identifier, internalId, purpose);
  const error = busy
    ? null
    : failed
    ? t('channel_reconnect_error', 'Could not start authorization. Try again.')
    : blocked
    ? t('channel_popup_blocked', 'Allow pop-ups for this site and try again.')
    : null;
  const reconnect =
    canReconnect && internalId
      ? (): void => {
          void trigger();
        }
      : undefined;
  const alert = error && (
    <p role="alert" className="mt-2 text-sm">
      {error}
    </p>
  );
  const refreshLabel = purpose === 'social-comments'
    ? t('social_comments_reauthorize', 'Reauthorize')
    : t('reconnect_channel', 'Reconnect channel');
  if (inline) {
    if (!reconnect) return null;
    return (
      <>
        <button
          type="button"
          onClick={reconnect}
          disabled={busy}
          className="underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-50"
        >
          {refreshLabel}
          <span className="sr-only"> {name}</span>
        </button>
        {alert}
      </>
    );
  }

  return (
    <section aria-label={name} className="min-w-0 text-newTextColor">
      <h2 className="mb-4 truncate text-lg font-semibold">{name}</h2>
      <ChannelEmptyState
        name={name}
        message={
          message ?? t('channel_disconnected', 'This channel is disconnected.')
        }
        onRefresh={reconnect}
        refreshLabel={refreshLabel}
        busy={busy}
      />
      {alert}
    </section>
  );
}
