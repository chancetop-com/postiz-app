// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const push = vi.fn();
const redirect = vi.fn((target: string) => {
  throw new Error(`NEXT_REDIRECT:${target}`);
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/automations',
  redirect: (target: string) => redirect(target),
}));

const mockVariables = vi.hoisted(() => ({
  isGeneral: true,
  billingEnabled: true,
  commentAutomations: true,
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => mockVariables,
}));

const mockUser = vi.hoisted(() => ({
  current: {
    id: 'user-1',
    orgId: 'org-1',
    role: 'ADMIN' as 'USER' | 'ADMIN' | 'SUPERADMIN',
    tier: { automation_runs: 1000 },
  },
}));
vi.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => mockUser.current,
}));

const mockToastShow = vi.fn();
vi.mock('@gitroom/react/helpers/delete.dialog', () => ({ deleteDialog: async () => true }));
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: mockToastShow }),
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback?: string) => fallback || _key,
}));

vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: vi.fn(), closeAll: vi.fn() }),
}));

const mockFetch = vi.fn();
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));

const mockMutateChannels = vi.fn();
const mockChannels = vi.hoisted(() => ({
  data: [
    {
      id: 'ch-ig-1',
      name: 'Legacy IG',
      identifier: 'instagram-standalone',
      internalId: 'ig-1',
      picture: '',
      automations: ['reply'],
    },
  ] as any[],
  isLoading: false,
}));
vi.mock('@gitroom/frontend/components/launches/helpers/use.integration.list', () => ({
  useIntegrationList: () => ({
    data: mockChannels.data,
    isLoading: mockChannels.isLoading,
    mutate: mockMutateChannels,
  }),
}));

const mockAutomationTypes = vi.hoisted(() => ({
  data: [
    {
      identifier: 'instagram-standalone',
      name: 'Instagram',
      actions: [
        { type: 'reply', label: 'Reply to comment', scopes: ['instagram_business_manage_comments'] },
        { type: 'dm', label: 'Send private message', scopes: ['instagram_business_manage_messages'] },
      ],
    },
  ] as any[],
  isLoading: false,
}));
const mockAutomations = vi.hoisted(() => ({
  data: [] as any[],
  isLoading: false,
}));
vi.mock('@gitroom/frontend/components/automations/use.automations', () => ({
  useAutomationTypes: () => mockAutomationTypes,
  useAutomations: () => ({
    data: mockAutomations.data,
    isLoading: mockAutomations.isLoading,
    mutate: vi.fn(),
  }),
  useAutomationRuns: () => ({ data: undefined }),
}));

vi.mock('@gitroom/helpers/utils/is.general.server.side', () => ({
  isGeneralServerSide: () => true,
}));

vi.mock('@gitroom/frontend/components/new-layout/menu-item', () => ({
  MenuItem: ({ path, label }: { path: string; label: string }) => (
    <a href={path}>{label}</a>
  ),
}));

vi.mock('@gitroom/frontend/components/launches/launches.component', () => ({
  SVGLine: () => null,
}));

import { Automations } from '@gitroom/frontend/components/automations/automations';
import AutomationsPage from '@gitroom/frontend/app/(app)/(site)/automations/page';
import { TopMenu } from '@gitroom/frontend/components/layout/top.menu';
import { channelUpdatedMessage } from '@gitroom/frontend/components/launches/channel.popup';

describe('Ticket 13: Meta Automation Frontend UI', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    mockVariables.isGeneral = true;
    mockVariables.billingEnabled = true;
    mockVariables.commentAutomations = true;
    mockUser.current = {
      id: 'user-1',
      orgId: 'org-1',
      role: 'ADMIN',
      tier: { automation_runs: 1000 },
    };
    mockChannels.data = [
      {
        id: 'ch-ig-1',
        name: 'Legacy IG',
        identifier: 'instagram-standalone',
        internalId: 'ig-1',
        picture: '',
        automations: ['reply'],
      },
    ];
    mockAutomationTypes.data = [
      {
        identifier: 'instagram-standalone',
        name: 'Instagram',
        actions: [
          { type: 'reply', label: 'Reply to comment', scopes: ['instagram_business_manage_comments'] },
          { type: 'dm', label: 'Send private message', scopes: ['instagram_business_manage_messages'] },
        ],
      },
    ];
    mockAutomations.data = [];
  });

  it('reports failed deletion without telling the merchant the rule was removed', async () => {
    mockAutomations.data = [
      {
        id: 'rule',
        name: 'Replies',
        platform: 'instagram-standalone',
        activated: true,
        trigger: { match: 'any', keywords: [], exclude: [] },
        reply: ['hi'],
        dm: [],
        channels: [],
        stats: { sent: 0, failed: 0, skipped: 0 },
      },
    ];
    mockFetch.mockResolvedValueOnce(
      Response.json({ message: 'Could not delete rule' }, { status: 500 })
    );
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <Automations />
      </SWRConfig>
    );
    fireEvent.click(screen.getByRole('button', { name: /More actions/i }));
    fireEvent.click(screen.getByText('Delete'));
    await waitFor(() =>
      expect(mockToastShow).toHaveBeenCalledWith(
        'Could not delete rule',
        'warning'
      )
    );
    expect(mockToastShow).not.toHaveBeenCalledWith(
      'Automation deleted',
      'success'
    );
  });

  afterEach(() => {
    cleanup();
    process.env = originalEnv;
    vi.unstubAllGlobals();
  });

  describe('Server-configured mode gating (menu & direct page)', () => {
    it('hides Automations from TopMenu when commentAutomations=false and shows it when commentAutomations=true', () => {
      mockVariables.commentAutomations = false;
      const { rerender } = render(<TopMenu />);
      expect(screen.queryByText('Automations')).toBeNull();

      mockVariables.commentAutomations = true;
      rerender(<TopMenu />);
      expect(screen.getByText('Automations')).toBeTruthy();
    });

    it('redirects /automations to /launches when disabled or webhook-only, and renders when full enabled', async () => {
      delete process.env.AUTOMATIONS_VERIFY_TOKEN;
      delete process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY;
      await expect(AutomationsPage()).rejects.toThrow('NEXT_REDIRECT:/launches');

      process.env.AUTOMATIONS_VERIFY_TOKEN = 'verify-tok';
      process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = 'true';
      await expect(AutomationsPage()).rejects.toThrow('NEXT_REDIRECT:/launches');

      process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY = 'false';
      const el = await AutomationsPage();
      expect(el).toBeTruthy();
      expect(redirect).toHaveBeenCalledTimes(2);
    });
  });

  describe('Embedded iframe reconnect from permission prompt', () => {
    it('uses openChannelOAuth (/channel-relay popup) in iframe and refreshes channel list on CHANNEL_UPDATED', async () => {
      // Simulate embedded iframe (window.self !== window.top)
      Object.defineProperty(window, 'top', {
        configurable: true,
        get: () => ({} as Window),
      });
      window.sessionStorage.setItem('auth', 'jwt-token-a');
      window.sessionStorage.setItem('showorg', 'org-a');

      const openSpy = vi.spyOn(window, 'open').mockReturnValue({ closed: false } as Window);
      mockFetch.mockResolvedValue({
        json: async () => ({
          url: 'https://www.instagram.com/oauth/authorize?client_id=123',
        }),
      });

      render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <Automations />
        </SWRConfig>
      );

      const reconnectBtn = screen.getByRole('button', { name: 'Reconnect' });
      fireEvent.click(reconnectBtn);

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          '/integrations/social/instagram-standalone?refresh=ig-1'
        );
        expect(openSpy).toHaveBeenCalledTimes(1);
      });

      const [relayUrl] = openSpy.mock.calls[0];
      expect(String(relayUrl)).toContain('/channel-relay?redirect=');
      expect(String(relayUrl)).toContain('auth=jwt-token-a');
      expect(String(relayUrl)).toContain('showorg=org-a');

      // Popup finishes OAuth and notifies opener; parent refreshes channel list in-place
      window.dispatchEvent(
        new MessageEvent('message', {
          data: channelUpdatedMessage('instagram-standalone'),
        })
      );

      await waitFor(() => {
        expect(mockMutateChannels).toHaveBeenCalled();
      });
    });
  });

  describe('Member vs Admin billing feedback', () => {
    it('shows Upgrade button to /billing for ADMIN when plan lacks automation_runs', () => {
      mockUser.current = {
        id: 'admin-1',
        orgId: 'org-1',
        role: 'ADMIN',
        tier: { automation_runs: 0 },
      };

      render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <Automations />
        </SWRConfig>
      );

      expect(screen.getByText('Automations are part of the paid plans')).toBeTruthy();
      const upgradeBtn = screen.getByRole('button', { name: 'Upgrade' });
      fireEvent.click(upgradeBtn);
      expect(push).toHaveBeenCalledWith('/billing');
    });

    it('hides /billing Upgrade button for USER (member) and instructs them to ask an admin', () => {
      mockUser.current = {
        id: 'member-1',
        orgId: 'org-1',
        role: 'USER',
        tier: { automation_runs: 0 },
      };

      render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <Automations />
        </SWRConfig>
      );

      expect(screen.getByText('Automations are part of the paid plans')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Upgrade' })).toBeNull();
      expect(
        screen.getByText(/ask an admin/i)
      ).toBeTruthy();
    });
  });
});
