'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { clearSessionAuth } from '@gitroom/frontend/components/layout/layout.context';
import { useVariables } from '@gitroom/react/helpers/variable.context';

async function redeem() {
  const codes = new URLSearchParams(window.location.search).getAll('auth_code');
  window.history.replaceState(null, '', '/sso');
  clearSessionAuth();
  if (codes.length !== 1 || !codes[0].trim()) return null;

  // The regular client attaches the previous tab identity and consumes
  // response headers before this page can validate the exchange.
  const res = await fetch('/api/auth/sso', {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ auth_code: codes[0] }),
  });
  const auth = res.headers.get('auth');
  const orgId = res.headers.get('showorg');
  if (!res.ok || !auth || !orgId || (await res.json())?.login !== true) {
    return null;
  }
  return { auth, orgId };
}

export default function SsoLoginPage() {
  const router = useRouter();
  const { isGeneral } = useVariables();
  const [failed, setFailed] = useState(false);
  const exchange = useRef<ReturnType<typeof redeem> | null>(null);

  // Clear the URL before page-view effects in the surrounding layout run.
  useLayoutEffect(() => {
    // React may restart the effect. A URL code can only be redeemed once.
    let active = true;
    exchange.current ??= redeem();
    exchange.current
      .then((session) => {
        if (!active) return;
        if (!session) {
          setFailed(true);
          return;
        }
        window.sessionStorage.setItem('showorg', session.orgId);
        window.sessionStorage.setItem('auth', session.auth);
        document.cookie = 'mode=light;path=/;max-age=31536000';
        router.replace(isGeneral ? '/launches' : '/analytics');
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [isGeneral, router]);

  if (!failed) return null;

  return (
    <div className="text-center">
      <p role="alert" className="text-red-500 mb-4">
        SSO login failed
      </p>
      <button
        onClick={() => router.push('/auth/login')}
        className="underline text-newTextColor"
      >
        Go to login page
      </button>
    </div>
  );
}
