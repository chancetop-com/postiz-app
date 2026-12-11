import React from 'react';
import { CopilotKit } from '@copilotkit/react-core';
import { MantineProvider } from '@mantine/core';
import { createRoot } from 'react-dom/client';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { FetchWrapperComponent } from '@gitroom/helpers/utils/custom.fetch';
import {
  CalendarWeekProvider,
  useCalendar,
  type Integrations,
} from '@gitroom/frontend/components/launches/calendar.context';
import { Filters } from '@gitroom/frontend/components/launches/filters';
import {
  ModalManager,
  DecisionEverywhere,
} from '@gitroom/frontend/components/layout/new-modal';
import { UserContext } from '@gitroom/frontend/components/layout/user.context';
import { Toaster } from '@gitroom/react/toaster/toaster';
import i18next from '@gitroom/react/translation/i18next';

const params = new URLSearchParams(location.search);
const orgId = sessionStorage.getItem('showorg')!;
const integrations = [
  {
    id: orgId,
    name: 'Calendar channel',
    identifier: 'x',
    picture: '',
    editor: 'normal',
    inBetweenSteps: false,
    supportsComments: true,
    type: 'social',
    additionalSettings: '[]',
    time: [],
  },
] as Integrations[];

function Calendar() {
  const { posts } = useCalendar();
  return (
    <>
      <Filters />
      <output aria-label="Calendar posts">
        {posts.map((p) => (
          <div key={p.id}>{p.content}</div>
        ))}
      </output>
    </>
  );
}

async function mount() {
  await i18next.changeLanguage(params.get('lang') || 'en');
  createRoot(document.body.appendChild(document.createElement('main'))).render(
    <AppRouterContext.Provider value={{} as never}>
      <SearchParamsContext.Provider value={params}>
        <FetchWrapperComponent baseUrl={location.origin}>
          <UserContext.Provider
            value={{ orgId, role: 'ADMIN', tier: {} } as never}
          >
            <CopilotKit
              runtimeUrl={location.origin + '/copilot/chat'}
              useSingleEndpoint
              showDevConsole={false}
            >
              <MantineProvider>
                <ModalManager>
                  <CalendarWeekProvider integrations={integrations}>
                    <Calendar />
                  </CalendarWeekProvider>
                  <DecisionEverywhere />
                  <Toaster />
                </ModalManager>
              </MantineProvider>
            </CopilotKit>
          </UserContext.Provider>
        </FetchWrapperComponent>
      </SearchParamsContext.Provider>
    </AppRouterContext.Provider>
  );
}
void mount();
