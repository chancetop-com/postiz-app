// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isGeneral: false, extensionId: '', backendUrl: '' }),
}));
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: vi.fn() }),
}));
vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: vi.fn(), closeAll: vi.fn() }),
  useDecisionModal: () => ({ open: vi.fn() }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));
vi.mock('@gitroom/frontend/components/launches/calendar.context', () => ({
  CalendarWeekProvider: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock('@gitroom/frontend/components/launches/calendar', () => ({
  Calendar: () => null,
}));
vi.mock('@gitroom/frontend/components/launches/filters', () => ({
  Filters: () => null,
}));
vi.mock('@gitroom/frontend/components/onboarding/onboarding', () => ({
  Onboarding: () => null,
}));
vi.mock('@gitroom/frontend/components/launches/generator/generator', () => ({
  GeneratorComponent: () => null,
}));
vi.mock('@gitroom/frontend/components/layout/check.payment', () => ({
  ChannelsAfterPayment: () => null,
}));
vi.mock('@gitroom/frontend/components/launches/new.post', () => ({
  NewPost: () => null,
}));
vi.mock('@gitroom/frontend/components/launches/menu/menu', () => ({
  Menu: () => null,
}));

const storeState = {
  integrations: [] as any[],
  selectedIntegrations: [] as any[],
  addOrRemoveSelectedIntegration: vi.fn(),
  locked: false,
};
vi.mock('@gitroom/frontend/components/new-launch/store', () => ({
  useLaunchStore: (selector: any) => selector(storeState),
}));
vi.mock('@gitroom/frontend/components/launches/helpers/use.existing.data', () => ({
  useExistingData: () => ({ integration: undefined, siblings: [] }),
}));

import { LaunchesComponent } from '@gitroom/frontend/components/launches/launches.component';
import { PicksSocialsComponent } from '@gitroom/frontend/components/new-launch/picks.socials.component';

const stubLocation = () => {
  const location = { href: 'http://localhost:4200/launches', hash: '' };
  delete (window as any).location;
  (window as any).location = location;
  return location;
};

beforeEach(() => {
  window.sessionStorage.clear();
  window.sessionStorage.setItem('auth', 'jwt-org-a');
  window.sessionStorage.setItem('showorg', 'org-a');
  storeState.integrations = [];
  storeState.selectedIntegrations = [];
  storeState.addOrRemoveSelectedIntegration.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Ticket 05 UI: Historical YouTube pending-selection rows in calendar and composer', () => {
  it('shows no continue-selection overlay on non-refreshNeeded historical YouTube row, retains reconnect on refreshNeeded, and allows composer selection', async () => {
    const legacyHealthy = {
      id: 'yt-legacy-1',
      name: 'Legacy Healthy YT',
      identifier: 'youtube',
      type: 'social',
      picture: 'https://cdn.example/yt1.png',
      internalId: 'google-1',
      disabled: false,
      inBetweenSteps: false,
      refreshNeeded: false,
    };
    const legacyRefreshNeeded = {
      id: 'yt-legacy-2',
      name: 'Legacy Expired YT',
      identifier: 'youtube',
      type: 'social',
      picture: 'https://cdn.example/yt2.png',
      internalId: 'google-2',
      disabled: false,
      inBetweenSteps: false,
      refreshNeeded: true,
    };

    const fetchMock = vi.fn(async (input: string) => {
      if (input === '/integrations/list') {
        return Response.json({
          integrations: [legacyHealthy, legacyRefreshNeeded],
        });
      }
      if (input.startsWith('/integrations/social/youtube?refresh=')) {
        return Response.json({ url: 'https://oauth.example/youtube-reconnect' });
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <LaunchesComponent />
      </SWRConfig>
    );

    await screen.findByText('Legacy Healthy YT');
    await screen.findByText('Legacy Expired YT');

    // Only the refreshNeeded row has the "!" reconnect badge, NOT legacyHealthy
    const badges = Array.from(container.querySelectorAll('div')).filter(
      (el) => el.textContent === '!' && el.className.includes('bg-red-500')
    );
    expect(badges).toHaveLength(1);

    // Clicking the refreshNeeded row triggers reconnect OAuth URL fetch
    const location = stubLocation();
    fireEvent.click(screen.getByText('Legacy Expired YT'));
    await waitFor(() =>
      expect(location.href).toBe('https://oauth.example/youtube-reconnect')
    );

    // Composer allows selecting non-disabled historical YouTube row
    storeState.integrations = [legacyHealthy];
    render(<PicksSocialsComponent list />);
    const composerRow = screen.getAllByText('Legacy Healthy YT').at(-1)!;
    fireEvent.click(composerRow);
    expect(storeState.addOrRemoveSelectedIntegration).toHaveBeenCalledWith(
      legacyHealthy,
      {}
    );
  });
});
