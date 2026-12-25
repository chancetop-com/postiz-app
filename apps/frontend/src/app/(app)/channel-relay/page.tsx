'use client';

import type { JSX } from 'react';
import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  CHANNEL_SESSION_KEYS,
  isSafeRelayRedirect,
  markChannelPopup,
} from '@gitroom/frontend/components/launches/channel.popup';

export default function ChannelRelayPage(): JSX.Element | null {
  const searchParams = useSearchParams();

  useEffect(() => {
    const redirect = searchParams.get('redirect')?.trim();

    const hash = window.location.hash.slice(1);
    const hashParams = new URLSearchParams(hash);
    const auth = hashParams.get('auth');

    // Without a safe target and a session there is nothing to hand over: stay put.
    if (!redirect || !auth || !isSafeRelayRedirect(redirect)) return;

    // `auth` is always written; showorg/impersonate only when the parent sent
    // them. A missing value therefore leaves whatever the popup already had —
    // the recorded session behaviour, not a cleanup this merge adds.
    hashParams.forEach((value, key) => {
      if (
        value &&
        (CHANNEL_SESSION_KEYS as readonly string[]).includes(key)
      ) {
        window.sessionStorage.setItem(key, value);
      }
    });
    markChannelPopup();

    // Replace the relay entry so #auth and connect_browser_token are not kept in history.
    if (typeof window.location.replace === 'function') {
      window.location.replace(redirect);
    } else {
      window.location.href = redirect;
    }
  }, []);

  return null;
}
