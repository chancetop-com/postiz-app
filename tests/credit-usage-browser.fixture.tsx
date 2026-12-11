import 'reflect-metadata';
import { createRoot } from 'react-dom/client';
import { useEffect, useState, type ComponentProps } from 'react';
import { Impersonate } from '@gitroom/frontend/components/layout/impersonate';
import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
import { ModalManager } from '@gitroom/frontend/components/layout/new-modal';
import { ContextWrapper } from '@gitroom/frontend/components/layout/user.context';
import {
  VariableContextComponent,
  useVariables,
} from '@gitroom/react/helpers/variable.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

function SelectedAccount() {
  const fetch = useFetch();
  const [user, setUser] =
    useState<ComponentProps<typeof ContextWrapper>['user']>();
  useEffect(() => {
    fetch('/user/self')
      .then((response) => response.json())
      .then(setUser);
  }, [fetch]);
  return (
    user && (
      <ContextWrapper user={user}>
        <ModalManager>
          <Impersonate />
        </ModalManager>
      </ContextWrapper>
    )
  );
}

function Page() {
  const defaults = useVariables();
  return (
    <VariableContextComponent
      {...defaults}
      billingEnabled
      backendUrl={location.origin}
    >
      <LayoutContext>
        <SelectedAccount />
      </LayoutContext>
    </VariableContextComponent>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
