// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { SWRConfig } from 'swr';
import type {
  AutomationInterface,
  AutomationTypeInterface,
} from '@gitroom/frontend/components/automations/use.automations';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/automations',
  redirect: (target: string) => {
    throw new Error(`NEXT_REDIRECT:${target}`);
  },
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
vi.mock('@gitroom/react/helpers/delete.dialog', () => ({
  deleteDialog: async () => true,
}));
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: mockToastShow }),
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback?: string) => fallback || _key,
}));

vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: vi.fn(), closeAll: vi.fn() }),
}));

const instagram: AutomationTypeInterface = {
  identifier: 'instagram-standalone',
  name: 'Instagram\n(Standalone)',
  actions: [
    {
      type: 'reply',
      title: 'Reply to the comment',
      description: 'A public reply under the comment',
      scopes: ['instagram_business_manage_comments'],
      maxLength: 2200,
      linksClickable: false,
      methodName: 'automationReply',
    },
    {
      type: 'dm',
      title: 'Send a DM',
      description: 'A private message to the person who commented',
      scopes: ['instagram_business_manage_messages'],
      maxLength: 1000,
      linksClickable: true,
      methodName: 'automationDm',
    },
  ],
};

vi.mock('@gitroom/helpers/utils/is.general.server.side', () => ({
  isGeneralServerSide: () => true,
}));

// Importing the decorative icon would load the full publishing editor in JSDOM.
vi.mock('@gitroom/frontend/components/launches/launches.component', () => ({
  SVGLine: (): null => null,
}));

import { AutomationModal } from '@gitroom/frontend/components/automations/automation.modal';
import { Automations } from '@gitroom/frontend/components/automations/automations';
import AutomationsPage from '@gitroom/frontend/app/(app)/(site)/automations/page';
import { TopMenu } from '@gitroom/frontend/components/layout/top.menu';
import { channelUpdatedMessage } from '@gitroom/frontend/components/launches/channel.popup';

function showSettings(view = <Automations />) {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>{view}</SWRConfig>
  );
}

describe('Comment automation settings', () => {
  let platform: AutomationTypeInterface;
  let rules: AutomationInterface[];
  let grants: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    mockVariables.commentAutomations = true;
    mockUser.current = {
      id: 'user-1',
      orgId: 'org-1',
      role: 'ADMIN',
      tier: { automation_runs: 1000 },
    };
    platform = instagram;
    rules = [];
    grants = ['reply'];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE' && url === '/automations/rule')
        return Response.json(
          { message: 'Could not delete rule' },
          { status: 500 }
        );
      if (init.method && init.method !== 'GET')
        return new Response(null, { status: 405 });
      if (url === '/automations/types') return Response.json([platform]);
      if (url === '/automations') return Response.json(rules);
      if (url === '/integrations/list')
        return Response.json({
          integrations: [
            {
              id: 'channel',
              name: platform.name,
              identifier: platform.identifier,
              internalId:
                platform.identifier === 'instagram-standalone'
                  ? 'ig-1'
                  : '1234',
              automations: grants,
            },
          ],
        });
      if (url === '/integrations/social/instagram-standalone?refresh=ig-1')
        return Response.json({
          url: 'https://www.instagram.com/oauth/authorize?client_id=123',
        });
      return new Response(null, { status: 404 });
    });
  });

  it('shows the high-intent limit on TikTok private rules without the Meta window', () => {
    platform = {
      identifier: 'tiktok-business',
      name: 'TikTok',
      actions: [
        {
          type: 'dm',
          title: 'Private message',
          description:
            'One private reply to a high-intent comment within 48 hours',
          scopes: [
            'comment.list',
            'user.account.type',
            'message.list.read',
            'message.list.send',
          ],
          maxLength: 6000,
          linksClickable: false,
          methodName: 'automationPrivateReply',
        },
      ],
    };
    grants = ['dm'];
    showSettings(<AutomationModal type={platform} reload={() => {}} />);
    expect(screen.getByText(/48 hours.*high-intent/)).toBeTruthy();
    expect(screen.queryByText(/within 7 days/)).toBeNull();
  });

  it('reports failed deletion without telling the merchant the rule was removed', async () => {
    rules = [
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
    showSettings();
    fireEvent.click(
      await screen.findByRole('button', { name: /More actions/i })
    );
    fireEvent.click(screen.getByText('Delete'));
    await waitFor(() =>
      expect(mockToastShow).toHaveBeenCalledWith(
        'Could not delete rule',
        'warning'
      )
    );
    expect(screen.getByText('Replies')).toBeTruthy();
    expect(mockToastShow).not.toHaveBeenCalledWith(
      'Automation deleted',
      'success'
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  describe('Server-configured mode gating (menu & direct page)', () => {
    it('shows the Automations link only when comment rules are enabled', () => {
      mockVariables.commentAutomations = false;
      const { rerender } = render(<TopMenu />);
      expect(screen.queryByRole('link', { name: 'Automations' })).toBeNull();

      mockVariables.commentAutomations = true;
      rerender(<TopMenu />);
      expect(
        screen.getByRole('link', { name: 'Automations' }).getAttribute('href')
      ).toBe('/automations');
    });

    it('redirects disabled and webhook-only visits and opens the enabled page', async () => {
      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', undefined);
      vi.stubEnv('COMMENT_AUTOMATIONS_WEBHOOKS_ONLY', undefined);
      await expect(AutomationsPage()).rejects.toThrow(
        'NEXT_REDIRECT:/launches'
      );

      vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'verify-tok');
      vi.stubEnv('COMMENT_AUTOMATIONS_WEBHOOKS_ONLY', 'true');
      await expect(AutomationsPage()).rejects.toThrow(
        'NEXT_REDIRECT:/launches'
      );

      vi.stubEnv('COMMENT_AUTOMATIONS_WEBHOOKS_ONLY', 'false');
      showSettings(await AutomationsPage());
      await screen.findByRole('button', { name: 'Reconnect' });
    });
  });

  describe('Embedded iframe reconnect from permission prompt', () => {
    it('opens the Instagram relay and removes the prompt when the refreshed channel has both grants', async () => {
      vi.stubGlobal('top', {});
      window.sessionStorage.setItem('auth', 'jwt-token-a');
      window.sessionStorage.setItem('showorg', 'org-a');

      const openSpy = vi
        .spyOn(window, 'open')
        .mockReturnValue({ closed: false } as Window);
      showSettings();

      fireEvent.click(await screen.findByRole('button', { name: 'Reconnect' }));
      await waitFor(() => expect(openSpy).toHaveBeenCalledOnce());

      const relay = new URL(
        String(openSpy.mock.calls[0][0]),
        window.location.href
      );
      expect(relay.pathname).toBe('/channel-relay');
      expect(relay.searchParams.get('redirect')).toBe(
        'https://www.instagram.com/oauth/authorize?client_id=123'
      );
      const session = new URLSearchParams(relay.hash.slice(1));
      expect(session.get('auth')).toBe('jwt-token-a');
      expect(session.get('showorg')).toBe('org-a');

      grants = ['reply', 'dm'];
      window.dispatchEvent(
        new MessageEvent('message', {
          data: channelUpdatedMessage('instagram-standalone'),
        })
      );

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Instagram' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
      });
    });
  });

  describe('Member vs Admin billing feedback', () => {
    it('shows Upgrade button to /billing for ADMIN when plan lacks automation_runs', async () => {
      mockUser.current = {
        id: 'admin-1',
        orgId: 'org-1',
        role: 'ADMIN',
        tier: { automation_runs: 0 },
      };

      showSettings();

      await screen.findByText('Automations are part of the paid plans');
      const upgradeBtn = screen.getByRole('button', { name: 'Upgrade' });
      fireEvent.click(upgradeBtn);
      expect(push).toHaveBeenCalledWith('/billing');
    });

    it('hides /billing Upgrade button for USER (member) and instructs them to ask an admin', async () => {
      mockUser.current = {
        id: 'member-1',
        orgId: 'org-1',
        role: 'USER',
        tier: { automation_runs: 0 },
      };

      showSettings();

      await screen.findByText('Automations are part of the paid plans');
      expect(screen.queryByRole('button', { name: 'Upgrade' })).toBeNull();
      expect(screen.getByText(/ask an admin/i)).toBeTruthy();
    });
  });
});
