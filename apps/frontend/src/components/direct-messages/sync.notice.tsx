'use client';

import { useEffect, useRef, useState } from 'react';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { Button } from '@gitroom/react/form/button';
import Spinner from '@gitroom/frontend/components/layout/loading';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { Sync } from './inbox.stream';

export function useRecovery(
  integrationId: string,
  ready: boolean,
  conversationId?: string
) {
  const { directMessagesAutomations: enabled } = useVariables();
  const fetch = useFetch();
  const requested = useRef(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const recoveryPath =
    '/direct-messages/recovery?' +
    new URLSearchParams({
      integrationId,
      ...(conversationId && { conversationId }),
    });
  useEffect(() => {
    if (!enabled || !ready || requested.current) return;
    requested.current = true;
    const mode = conversationId ? 'detail' : 'entry';
    void fetch(
      recoveryPath + '&mode=' + mode,
      { method: 'POST' },
      { returnHandledResponse: true }
    )
      .then(async (response) => {
        if (!response.ok) throw response;
        const data = await response.json();
        setPending(!!data.queued);
      })
      .catch(() => setFailed(true));
  }, [ready, enabled, fetch, recoveryPath, conversationId]);
  return { pending, failed };
}

export function SyncNotice({
  integrationId,
  failed,
  empty,
  progress,
}: {
  integrationId: string;
  failed: boolean;
  empty: boolean;
  progress: Sync[];
}) {
  const t = useT();
  const fetch = useFetch();
  const { directMessagesAutomations: enabled } = useVariables();
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(false);
  async function retry() {
    setBusy(true);
    try {
      const params = new URLSearchParams({
        integrationId,
        mode: progress.some((p) => p.status === 'failed') ? 'retry' : 'entry',
      });
      const response = await fetch(
        '/direct-messages/recovery?' + params,
        { method: 'POST' },
        { returnHandledResponse: true }
      );
      setWait(!response.ok || !(await response.json()).queued);
    } catch {
      setWait(true);
    } finally {
      setBusy(false);
    }
  }
  const count = progress.reduce((sum, item) => sum + (item.scanned ?? 0), 0);
  return (
    <div
      role={failed ? 'alert' : 'status'}
      className={
        'flex flex-wrap items-center justify-center gap-3 p-3 text-center text-sm ' +
        (empty ? 'm-auto' : 'mb-3 rounded-lg bg-boxHover')
      }
    >
      {failed ? (
        <>
          {wait
            ? t('dm_sync_wait', 'Try again in five minutes.')
            : t('dm_sync_failed', 'Some conversations could not be synced.')}
          {enabled && (
            <Button disabled={busy} onClick={retry}>
              {t('collaboration_retry', 'Retry')}
            </Button>
          )}
        </>
      ) : (
        <>
          <Spinner width={20} height={20} />
          {t('dm_sync_running', 'Syncing conversations…')}
          {count > 0 && <span>{count}</span>}
        </>
      )}
    </div>
  );
}
