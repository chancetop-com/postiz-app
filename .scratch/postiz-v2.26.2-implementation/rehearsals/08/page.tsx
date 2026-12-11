import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  FetchWrapperComponent,
  useFetch,
} from '@gitroom/helpers/utils/custom.fetch';
import { TeamsComponent } from '@gitroom/frontend/components/settings/teams.component';
import { ContextWrapper } from '@gitroom/frontend/components/layout/user.context';
import {
  DecisionEverywhere,
  ModalManager,
} from '@gitroom/frontend/components/layout/new-modal';
import { Toaster } from '@gitroom/react/toaster/toaster';

function TeamSettings() {
  const fetch = useFetch();
  const [user, setUser] =
    useState<React.ComponentProps<typeof ContextWrapper>['user']>();
  useEffect(() => {
    fetch('/user/self')
      .then((res) => res.json())
      .then(setUser);
  }, [fetch]);
  if (!user) return null;
  return (
    <ContextWrapper user={user}>
      <ModalManager>
        <DecisionEverywhere />
        <TeamsComponent />
        <Toaster />
      </ModalManager>
    </ContextWrapper>
  );
}

createRoot(document.getElementById('app')!).render(
  <FetchWrapperComponent baseUrl={location.origin}>
    <TeamSettings />
  </FetchWrapperComponent>
);
