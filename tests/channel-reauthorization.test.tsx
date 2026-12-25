// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const toastShow = vi.fn();
const openChannelOAuthSpy = vi.fn(() => 'popup' as const);
const openModalSpy = vi.fn();
const pushSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushSpy }),
}));
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: toastShow }),
}));
vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: openModalSpy, closeAll: vi.fn(), closeCurrent: vi.fn() }),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ disableXAnalytics: false, billingEnabled: false }),
}));
vi.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ id: 'u1', role: 'ADMIN' }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string, vars?: Record<string, any>) => {
    let text = fallback || key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        if (k !== 'interpolation') {
          text = text.replaceAll(`{{${k}}}`, String(v));
        }
      }
    }
    return text;
  },
}));
vi.mock('@gitroom/frontend/components/launches/channel.popup', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    openChannelOAuth: (...args: any[]) => openChannelOAuthSpy(...args),
  };
});
vi.mock('react-dnd', () => ({
  useDrag: () => [{ opacity: 1 }, () => {}],
  useDrop: () => [{ canDrop: false }, () => {}],
}));
vi.mock('@gitroom/react/helpers/use.media.directory', () => ({
  useMediaDirectory: () => ({ set: (p: string) => p }),
}));
vi.mock('@gitroom/frontend/components/new-launch/add.edit.modal', () => ({
  AddEditModal: () => null,
}));
vi.mock('@gitroom/frontend/components/launches/statistics', () => ({
  StatisticsModal: () => null,
}));
vi.mock('@gitroom/frontend/components/launches/missing-release.modal', () => ({
  MissingReleaseModal: () => null,
}));
vi.mock('@gitroom/frontend/components/launches/add.provider.component', () => ({
  useAddProvider: () => () => {},
}));
vi.mock('@gitroom/frontend/components/launches/browser-review', () => ({
  BrowserReviewForm: () => null,
}));

const fetchMock = vi.fn(async (url: string) => {
  if (url.startsWith('/integrations/social/')) {
    return {
      ok: true,
      json: async () => ({ url: 'https://oauth.example/reauth' }),
    };
  }
  if (url === '/integrations/list') {
    return {
      ok: true,
      json: async () => ({
        integrations: [
          {
            id: 'ch-1',
            internalId: 'ext-1',
            name: 'Brand IG',
            identifier: 'instagram',
            type: 'social',
            picture: '/ig.png',
            disabled: false,
            refreshNeeded: false,
            inBetweenSteps: false,
            analyticsDays: [7, 30],
            missingFeatures: [
              {
                key: 'account_insights',
                title: 'Insights',
                description: 'Enable analytics',
                pages: ['analytics'],
              },
            ],
          },
        ],
      }),
    };
  }
  if (url.startsWith('/analytics/')) {
    return { ok: true, json: async () => [] };
  }
  return { ok: true, json: async () => [] };
});

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => fetchMock,
}));

import { useReconnect } from '@gitroom/frontend/components/launches/reconnect.suggested';
import { Channels } from '@gitroom/frontend/components/ui/channels';
import { PlatformAnalytics } from '@gitroom/frontend/components/platform-analytics/platform.analytics';
import { RenderAnalytics } from '@gitroom/frontend/components/platform-analytics/render.analytics';
import { CalendarItem } from '@gitroom/frontend/components/launches/calendar';
import dayjs from 'dayjs';

beforeEach(() => {
  toastShow.mockClear();
  openChannelOAuthSpy.mockReset().mockReturnValue('popup');
  openModalSpy.mockClear();
  pushSpy.mockClear();
  fetchMock.mockClear();
});

afterEach(() => {
  cleanup();
});

describe('reauthorization UI, popup safety, analytics sidebar, and calendar post.note badge', () => {
  it('routes useReconnect through openChannelOAuth and shows a warning toast when popup is blocked', async () => {
    openChannelOAuthSpy.mockReturnValueOnce('blocked');
    const Probe = () => {
      const reconnect = useReconnect();
      return (
        <button
          type="button"
          onClick={reconnect({
            id: 'ch-1',
            name: 'Brand IG',
            identifier: 'instagram',
            internalId: 'ext-1',
          })}
        >
          Reauth
        </button>
      );
    };

    render(<Probe />);
    fireEvent.click(screen.getByRole('button', { name: 'Reauth' }));

    await waitFor(() =>
      expect(openChannelOAuthSpy).toHaveBeenCalledWith('https://oauth.example/reauth')
    );
    expect(toastShow).toHaveBeenCalledWith(
      'Allow pop-ups for this site and try again.',
      'warning'
    );
  });

  it('routes RenderAnalytics empty-state refreshChannel through openChannelOAuth with popup-blocked toast', async () => {
    openChannelOAuthSpy.mockReturnValueOnce('blocked');
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <RenderAnalytics
          integration={{
            id: 'ch-1',
            internalId: 'ext-1',
            identifier: 'instagram',
          } as any}
          date={7}
        />
      </SWRConfig>
    );

    fireEvent.click(await screen.findByRole('button', { name: /Reconnect/i }));
    await waitFor(() =>
      expect(openChannelOAuthSpy).toHaveBeenCalledWith('https://oauth.example/reauth')
    );
    expect(toastShow).toHaveBeenCalledWith(
      'Allow pop-ups for this site and try again.',
      'warning'
    );
  });

  it('renders no reauthorization badge in shared Channels by default, and renders clickable badge on PlatformAnalytics', async () => {
    const channel = {
      id: 'ch-1',
      name: 'Brand IG',
      identifier: 'instagram',
      picture: '/ig.png',
      internalId: 'ext-1',
      inBetweenSteps: false,
      editor: 'normal' as const,
      display: 'brand',
      type: 'social',
      changeProfilePicture: false,
      additionalSettings: '[]',
      changeNickName: false,
      time: [],
      missingFeatures: [
        {
          key: 'account_insights',
          title: 'Insights',
          description: 'Enable analytics',
          pages: ['analytics' as const],
        },
      ],
    };

    const plain = render(
      <Channels channels={[channel]} current={channel} select={vi.fn()} />
    );
    expect(plain.queryByText('↻')).toBeNull();
    plain.unmount();

    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <PlatformAnalytics />
      </SWRConfig>
    );

    const badge = await screen.findByRole('button', {
      name: /Reconnect suggested/i,
    });
    expect(badge.textContent).toBe('↻');
    fireEvent.click(badge);
    expect(openModalSpy).toHaveBeenCalledOnce();

    // Also subscribes to CHANNEL_UPDATED messages to refresh integrations list
    const beforeCalls = fetchMock.mock.calls.filter(
      (c) => c[0] === '/integrations/list'
    ).length;
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'CHANNEL_UPDATED', provider: 'instagram' },
      })
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter((c) => c[0] === '/integrations/list').length
      ).toBeGreaterThan(beforeCalls)
    );
  });

  it('renders z-[16] ERROR badge, blue post.note tooltip with reauth link, and keeps browser needs_review action', () => {
    const channel = {
      id: 'ch-1',
      name: 'Brand Reddit',
      identifier: 'reddit',
      picture: '/r.png',
      inBetweenSteps: false,
      editor: 'normal' as const,
      display: 'brand',
      type: 'social',
      changeProfilePicture: false,
      additionalSettings: '[]',
      changeNickName: false,
      time: [],
      missingFeatures: [
        {
          key: 'media_post_links',
          title: 'Media links',
          description: 'Read post history',
          pages: ['calendar' as const],
        },
      ],
    };

    const view = render(
      <CalendarItem
        date={dayjs()}
        isBeforeNow={false}
        editPost={vi.fn()}
        duplicatePost={vi.fn()}
        deletePost={vi.fn()}
        statistics={vi.fn()}
        openPost={vi.fn()}
        integrations={[channel]}
        state="ERROR"
        display="week"
        post={{
          id: 'p-1',
          group: 'g-1',
          content: 'Hello world',
          state: 'ERROR',
          error: 'Boom',
          note: 'Post submitted without permalink',
          browserStatus: 'needs_review',
          browserWorkflowId: 'wf-1',
          tags: [],
          integration: {
            id: 'ch-1',
            providerIdentifier: 'reddit',
            picture: '/r.png',
          } as any,
        } as any}
      />
    );

    const errBadge = view.getByText('!');
    expect(errBadge.className).toContain('z-[16]');
    expect(errBadge.className).not.toContain('z-20');

    const noteBadge = view.getByText('i');
    expect(noteBadge.className).toContain('z-[16]');
    expect(noteBadge.className).toContain('bg-blue-500');
    expect(noteBadge.getAttribute('data-tooltip-content')).toBe(
      'Post submitted without permalink Reconnecting the channel is required to fix this for future posts, click this icon to reconnect.'
    );
    fireEvent.click(noteBadge);
    expect(openModalSpy).toHaveBeenCalledOnce();

    // Browser publishing review button stays intact
    expect(view.getByRole('button', { name: 'Needs review' })).toBeTruthy();
  });
});
