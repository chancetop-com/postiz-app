// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsPopup } from '@gitroom/frontend/components/layout/settings.component';
import { UserContext } from '@gitroom/frontend/components/layout/user.context';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('tab=agents'),
}));
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => Response.json({}),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isGeneral: true, backendUrl: 'http://localhost' }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({}),
  useDecisionModal: () => vi.fn(),
}));
vi.mock('@gitroom/frontend/components/layout/logout.component', () => ({
  LogoutComponent: () => null,
}));
vi.mock('@gitroom/frontend/components/media/media.component', () => ({
  showMediaBox: vi.fn(),
}));
vi.mock('@gitroom/frontend/components/launches/launches.component', () => ({
  SVGLine: () => null,
}));
vi.mock('@gitroom/frontend/components/settings/global.settings', () => ({
  GlobalSettings: () => <div>Profile preferences</div>,
}));
vi.mock('@gitroom/frontend/components/settings/teams.component', () => ({
  TeamsComponent: () => null,
}));
vi.mock('@gitroom/frontend/components/webhooks/webhooks', () => ({
  Webhooks: () => null,
}));
vi.mock('@gitroom/frontend/components/sets/sets', () => ({ Sets: () => null }));
vi.mock('@gitroom/frontend/components/settings/signatures.component', () => ({
  SignaturesComponent: () => null,
}));
vi.mock('@gitroom/frontend/components/autopost/autopost', () => ({
  Autopost: () => null,
}));
vi.mock('@gitroom/frontend/components/settings/apps.component', () => ({
  AppsComponent: () => null,
}));
vi.mock(
  '@gitroom/frontend/components/third-parties/third-party.component',
  () => ({ ThirdPartyComponent: () => null })
);
vi.mock('@gitroom/frontend/components/plugs/plugs', () => ({
  Plugs: () => null,
}));

afterEach(cleanup);

function settings(role: string, entitled: boolean) {
  const user = {
    role,
    tier: { current: 'PRO', public_api: entitled },
    publicApi: 'local-fixture',
  };
  return (
    <UserContext.Provider value={user as never}>
      <SettingsPopup />
    </UserContext.Provider>
  );
}

it.each([
  ['USER', true],
  ['ADMIN', false],
] as const)(
  'hides the Agents / Dev tab and its directly requested content for %s with public_api=%s',
  (role, entitled) => {
    render(settings(role, entitled));
    expect(screen.queryByText('Agents / Dev')).toBeNull();
    expect(
      screen.queryByText('Use Postiz API to integrate with your tools.')
    ).toBeNull();
    expect(screen.getByText('Profile preferences')).toBeTruthy();
  }
);

it('shows the tab and API settings to an entitled admin and hides both after a role change', () => {
  const view = render(settings('ADMIN', true));
  expect(screen.getByText('Agents / Dev')).toBeTruthy();
  expect(
    screen.getByText('Use Postiz API to integrate with your tools.')
  ).toBeTruthy();
  view.rerender(settings('USER', true));
  expect(screen.queryByText('Agents / Dev')).toBeNull();
  expect(
    screen.queryByText('Use Postiz API to integrate with your tools.')
  ).toBeNull();
});
