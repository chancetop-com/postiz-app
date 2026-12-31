'use client';

import { useEffect, useId, useRef, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type { TikTokCreatorResult } from '@gitroom/helpers/utils/tiktok.direct';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { useUser } from '@gitroom/frontend/components/layout/user.context';

export function useTikTokCreator(id?: string, internalId?: string) {
  const fetch = useFetch();
  const orgId = useUser()?.orgId;
  // The panel mounts on each new composer, account and switch back from Inbox.
  // Never reuse the last editor's permissions while this request is pending.
  const session = useId();
  const current = useLaunchStore((state) => state.current);
  const lastAccount = useRef(current);
  const query = useSWR<TikTokCreatorResult>(
    id ? ['tiktok-creator', orgId, id, internalId, session] : null,
    async () => {
      const response = await fetch('/integrations/function', {
        method: 'POST',
        body: JSON.stringify({ id, name: 'creatorInfo', data: {} }),
      });
      if (!response.ok) return { error: 'unavailable' };
      const result = await response.json();
      if (result === false) return { error: 'reconnect' };
      if (!result?.creator && !result?.error) return { error: 'unavailable' };
      return result;
    },
    {
      shouldRetryOnError: false,
    }
  );
  const { mutate } = query;
  useEffect(() => {
    // All selected accounts remain mounted as the user switches tabs.
    if (current === 'global') return;
    if (
      current === id &&
      lastAccount.current !== 'global' &&
      lastAccount.current !== id
    ) {
      void mutate();
    }
    lastAccount.current = current;
  }, [current, id, mutate]);
  return query;
}

export function useVideoSeconds(src?: string) {
  const [duration, setDuration] = useState<{ src: string; seconds: number }>();
  useEffect(() => {
    if (!src) return;
    const video = document.createElement('video');
    const settle = (seconds: number) => {
      clearTimeout(timeout);
      video.onerror = video.onloadedmetadata = null;
      setDuration({
        src,
        seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0,
      });
    };
    const timeout = setTimeout(() => settle(0), 15000);
    video.onloadedmetadata = () => settle(video.duration);
    video.onerror = () => settle(0);
    video.preload = 'metadata';
    video.src = src;
    return () => {
      clearTimeout(timeout);
      video.onerror = video.onloadedmetadata = null;
      video.removeAttribute('src');
    };
  }, [src]);
  return duration?.src === src ? duration?.seconds : undefined;
}
