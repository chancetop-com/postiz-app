'use client';

import { FC, useCallback, useEffect, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { Button } from '@gitroom/react/form/button';
import { clearSessionAuth } from '@gitroom/frontend/components/layout/layout.context';
import { useDeleteAccountConfirm } from '@gitroom/frontend/components/settings/delete-account.component';

interface DeletionLink {
  deleted: boolean;
  valid: boolean;
  expires?: string;
  email?: string;
  providerName?: string;
  hasSubscription?: boolean;
  hasAdditionalMembers?: boolean;
}

export const useDeletionLink = (token: string) => {
  const fetch = useFetch();

  const load = useCallback(async (): Promise<DeletionLink> => {
    const response = await fetch('/public/delete-account-link', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
    return response.ok
      ? await response.json()
      : { deleted: false, valid: false };
  }, [fetch, token]);

  return useSWR<DeletionLink>(
    token ? `delete-account-link:${token}` : null,
    load,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
};

// Opened from the deletion link email without signing in: the link is the
// proof, and it is checked again on delete
export const DeleteAccountLink: FC<{
  token: string;
  hasLegacySession?: boolean;
}> = ({ token, hasLegacySession = false }) => {
  const fetch = useFetch();
  const t = useT();
  const confirmDelete = useDeleteAccountConfirm();
  const { data: link, isLoading } = useDeletionLink(token);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [logged, setLogged] = useState(hasLegacySession);
  const [actionState, setActionState] = useState<'deleted' | 'error' | null>(
    null
  );

  useEffect(() => {
    setLogged(
      Boolean(window.sessionStorage.getItem('auth')) || hasLegacySession
    );
  }, [hasLegacySession]);

  const deleteAccount = useCallback(async () => {
    if (!(await confirmDelete(link))) {
      return;
    }

    setDeleting(true);
    const response = await fetch('/public/delete-account-link/delete', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });

    if (response.status !== 200 && response.status !== 201) {
      const { message } = await response.json().catch(() => ({
        message: '',
      }));
      setDeleting(false);
      setError(message);
      setActionState('error');
      return;
    }

    clearSessionAuth();
    setLogged(false);
    setActionState('deleted');
  }, [fetch, token, link, confirmDelete]);

  if (!actionState && (isLoading || !link)) {
    return <LoadingComponent />;
  }

  const state: 'confirm' | 'expired' | 'deleted' | 'already_deleted' | 'error' =
    actionState ||
    (link?.deleted ? 'already_deleted' : link?.valid ? 'confirm' : 'expired');

  const methods: Record<string, string> = {
    LOCAL: t('auth_method_local', 'Email and password'),
    GITHUB: t('auth_method_github', 'GitHub'),
    GOOGLE: t('auth_method_google', 'Google'),
    APPLE: t('auth_method_apple', 'Apple'),
    FARCASTER: t('auth_method_farcaster', 'Farcaster'),
    WALLET: t('auth_method_wallet', 'Wallet'),
    GENERIC: t('auth_method_generic', 'Single sign-on'),
  };

  const expiredText = t(
    'deletion_link_expired',
    'This deletion link has expired or is not valid. You can delete your account yourself from Settings in the app, or contact support for a new deletion link.'
  );

  return (
    <div className="text-newTextColor fixed start-0 top-0 w-full h-full flex justify-center items-center p-[20px]">
      <div className="flex flex-col items-center gap-[16px] max-w-[420px] p-[24px] rounded-[12px] bg-newBgColorInner border border-newTableBorder text-center">
        {state === 'confirm' && (
          <>
            <div className="text-[14px] font-[600]">
              {t('deletion_link_account', 'Account to delete: {{account}}', {
                account: `${link?.email}${
                  link?.providerName && methods[link.providerName]
                    ? ` (${methods[link.providerName]})`
                    : ''
                }`,
                interpolation: { escapeValue: false },
              })}
            </div>
            <div className="text-[14px]">
              {t(
                'deletion_link_valid_until',
                'This deletion link is valid until {{date}}. If it has expired, you can delete your account yourself from Settings in the app, or contact support for a new deletion link.',
                {
                  date: new Date(link?.expires!).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                  interpolation: { escapeValue: false },
                }
              )}
            </div>
            <Button
              onClick={deleteAccount}
              loading={deleting}
              className="!bg-red-700 rounded-[4px]"
            >
              {t('delete_account', 'Delete Account')}
            </Button>
          </>
        )}
        {state === 'already_deleted' && (
          <div className="text-[16px]">
            {t(
              'account_already_deleted',
              'This account has already been deleted.'
            )}
          </div>
        )}
        {state === 'deleted' && (
          <div className="text-[16px]">
            {t('account_deleted', 'Your account has been deleted.')}
          </div>
        )}
        {(state === 'expired' || state === 'error') && (
          <>
            <div className="text-[14px]">
              {state === 'error'
                ? error ||
                  t('could_not_delete_account', 'Could not delete your account')
                : expiredText}
            </div>
            <Button
              onClick={() =>
                (window.location.href = logged ? '/' : '/auth/login')
              }
              className="rounded-[4px]"
            >
              {logged
                ? t('go_to_dashboard', 'Go to dashboard')
                : t('sign_in', 'Sign In')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
};
