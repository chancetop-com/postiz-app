import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import NotificationComponent from '@gitroom/frontend/components/notifications/notification.component';
import {
  useVariables,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';
import { createRoot } from 'react-dom/client';
import { Toaster } from '@gitroom/react/toaster/toaster';
import { FetchWrapperComponent } from '@gitroom/helpers/utils/custom.fetch';
import { ContextWrapper } from '@gitroom/frontend/components/layout/user.context';
import SocialCommentsPage from '@gitroom/frontend/app/(app)/(site)/social-comments/page';
import i18next from '@gitroom/react/translation/i18next';

function Comments() {
  const vars = useVariables();
  return (
    <VariableContextComponent
      {...vars}
      directMessages
      directMessagesAutomations
    >
      <SocialCommentsPage />
    </VariableContextComponent>
  );
}

const user = {
  orgId: sessionStorage.getItem('showorg'),
  id: 'viewer',
  tier: 'PRO',
};
void i18next
  .changeLanguage(sessionStorage.getItem('language') || 'en')
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <FetchWrapperComponent baseUrl={location.origin}>
        <ContextWrapper user={user as any}>
          {location.search.includes('bell=1') && (
            <div className="absolute top-0 end-0 z-[700]">
              <AppRouterContext.Provider value={{} as never}>
                <NotificationComponent />
              </AppRouterContext.Provider>
            </div>
          )}
          <Toaster />
          <Comments />
        </ContextWrapper>
      </FetchWrapperComponent>
    )
  );
