import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import {
  PathParamsContext,
  SearchParamsContext,
} from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
import { VariableContextComponent } from '@gitroom/react/helpers/variable.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { expandPosts } from '@gitroom/helpers/utils/posts.list.minify';
import SsoLoginPage from '@gitroom/frontend/app/(app)/sso/page';
import { Login } from '@gitroom/frontend/components/auth/login';
import { Register } from '@gitroom/frontend/components/auth/register';
import { ForgotReturn } from '@gitroom/frontend/components/auth/forgot-return';
import { AfterActivate } from '@gitroom/frontend/components/auth/after.activate';

// Render the actual login pages. The small workspace view displays the results
// of the same calendar, channel and current-user requests as the dashboard.
function Workspace() {
  const request = useFetch();
  const [workspace, setWorkspace] = useState<object>();
  useEffect(() => {
    const load = async () => {
      const who = await request('/user/self');
      if (!who.ok) return;
      const { id, orgId, impersonate } = await who.json();
      const channels = await (await request('/integrations/list')).json();
      const calendar = await (
        await request('/posts?startDate=2030-01-01&endDate=2030-01-31')
      ).json();
      setWorkspace({
        id,
        orgId,
        impersonate,
        channels: channels.integrations.map((row: { id: string }) => row.id),
        posts: expandPosts(calendar).posts.map((row: { id: string }) => row.id),
      });
    };
    void load();
  }, []);
  const [target, setTarget] = useState('');
  const select = async (endpoint: string) => {
    const response = await request(endpoint, {
      method: 'POST',
      body: JSON.stringify({ id: target }),
    });
    if (response.ok) location.reload();
  };
  return (
    <>
      <output>{JSON.stringify(workspace)}</output>
      <input
        aria-label="Target membership or organization"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      />
      <button onClick={() => select('/user/change-org')}>
        Change workspace
      </button>
      <button onClick={() => select('/user/impersonate')}>
        Impersonate member
      </button>
    </>
  );
}

const { pathname, search } = location;
const code = pathname.split('/').at(-1)!;
const router = {
  push: (path: string) => location.assign(path),
  replace: (path: string) => location.replace(path),
  prefetch: () => {},
} as React.ContextType<typeof AppRouterContext>;
function Page() {
  if (pathname === '/sso') return <SsoLoginPage />;
  if (pathname === '/auth/login') return <Login />;
  if (pathname === '/auth') return <Register />;
  if (pathname.startsWith('/auth/activate/')) return <AfterActivate />;
  if (pathname.startsWith('/auth/forgot/'))
    return <ForgotReturn token={code} />;
  return <Workspace />;
}
createRoot(document.querySelector('main')!).render(
  <AppRouterContext.Provider value={router}>
    <SearchParamsContext.Provider value={new URLSearchParams(search)}>
      <PathParamsContext.Provider value={{ code }}>
        <VariableContextComponent {...({} as any)} isGeneral backendUrl="/api">
          <LayoutContext>
            <Page />
          </LayoutContext>
        </VariableContextComponent>
      </PathParamsContext.Provider>
    </SearchParamsContext.Provider>
  </AppRouterContext.Provider>
);
