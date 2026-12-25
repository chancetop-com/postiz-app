'use client';

import React, { FC, useCallback } from 'react';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import {
  clearSessionAuth,
  useLegacySession,
} from '@gitroom/frontend/components/layout/layout.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
export const LogoutComponent: FC<{ isShort?: boolean }> = ({ isShort }) => {
  const hasLegacySession = useLegacySession();
  const { isGeneral } = useVariables();
  const t = useT();

  const logout = useCallback(async () => {
    if (
      await deleteDialog(
        t(
          'are_you_sure_you_want_to_logout',
          'Are you sure you want to logout?'
        ),
        t('yes_logout', 'Yes logout')
      )
    ) {
      if (typeof window !== 'undefined') {
        clearSessionAuth();
      }
      window.location.href = hasLegacySession ? '/auth/logout' : '/auth/login';
    }
  }, [hasLegacySession, t]);
  return (
    <>
      <div className="cursor-pointer" onClick={logout}>
        {isShort ? (
          'Logout'
        ) : (
          <span className="text-red-400">
            {t('logout_from', 'Logout from')}
            {isGeneral ? ' Postiz' : ' Gitroom'}
          </span>
        )}
      </div>
    </>
  );
};
