// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import enTranslations from '@gitroom/react/translation/locales/en/translation.json';
import zhTranslations from '@gitroom/react/translation/locales/zh/translation.json';

/**
 * Ticket 14: Frontend `/analytics` surface across two organizations, date ranges,
 * breakdowns, top posts, populated vs empty states, and en/zh translations.
 */

const chartOptions: any[] = [];

vi.mock('chart.js/auto', () => ({
  default: class {
    constructor(_element: unknown, options: unknown) {
      chartOptions.push(options);
    }
    destroy() {}
  },
}));

const pushSpy = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushSpy }),
}));

vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: vi.fn() }),
}));

vi.mock('@gitroom/react/helpers/use.media.directory', () => ({
  useMediaDirectory: () => ({ set: (p: string) => p }),
}));

let currentLocale: 'en' | 'zh' = 'en';
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => {
    const dict = (currentLocale === 'zh' ? zhTranslations : enTranslations) as Record<
      string,
      string
    >;
    return dict[key] || fallback || key;
  },
}));

let activeOrg = 'org-a';
const fetchMock = vi.fn(async (url: string) => {
  if (url === '/integrations/list') {
    if (activeOrg === 'org-a') {
      return {
        ok: true,
        json: async () => ({
          integrations: [
            {
              id: 'int-ig',
              name: 'Acme IG',
              identifier: 'instagram',
              internalId: 'ig-1',
              type: 'social',
              picture: '/ig.png',
              disabled: false,
              analyticsDays: [7, 30, 90],
            },
            {
              id: 'int-li',
              name: 'Acme LI',
              identifier: 'linkedin',
              internalId: 'li-1',
              type: 'social',
              picture: '/li.png',
              disabled: false,
              analyticsDays: [7, 30],
            },
            {
              id: 'int-no-analytics',
              name: 'No Analytics Channel',
              identifier: 'discord',
              internalId: 'dc-1',
              type: 'social',
              picture: '/dc.png',
              disabled: false,
              analyticsDays: [],
            },
          ],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        integrations: [
          {
            id: 'int-b-discord',
            name: 'Org B Discord',
            identifier: 'discord',
            internalId: 'dc-b',
            type: 'social',
            picture: '/dc.png',
            disabled: false,
            analyticsDays: [],
          },
        ],
      }),
    };
  }

  if (url === '/integrations') {
    return {
      json: async () => ({
        social: [
          { name: 'Instagram', identifier: 'instagram', analyticsDays: [7, 30] },
          { name: 'LinkedIn', identifier: 'linkedin', analyticsDays: [7, 30, 90] },
          { name: 'Discord', identifier: 'discord', analyticsDays: [] },
        ],
      }),
    };
  }

  if (url === '/analytics/int-ig?date=7' || url === '/analytics/int-ig?date=30') {
    const is30 = url.endsWith('30');
    return {
      json: async () => [
        {
          label: 'Impressions',
          data: [
            { date: '2026-11-01', total: is30 ? '400' : '100' },
            { date: '2026-11-02', total: is30 ? '600' : '150' },
          ],
          breakdowns: [
            {
              label: 'Content type',
              values: [
                { label: 'Reels', total: '70' },
                { label: 'Carousel', total: '30' },
              ],
            },
          ],
        },
        {
          label: 'Reach',
          data: [{ date: '2026-11-01', total: '90' }],
          breakdowns: [
            {
              label: 'Audience country',
              values: [
                { label: 'US', total: '50' },
                { label: 'UK', total: '20' },
                { label: 'CA', total: '15' },
                { label: 'DE', total: '10' },
                { label: 'SG', total: '5' },
              ],
            },
          ],
        },
        { label: 'Likes', data: [{ date: '2026-11-01', total: '15' }] },
        { label: 'Comments', data: [{ date: '2026-11-01', total: '4' }] },
        { label: 'Shares', data: [{ date: '2026-11-01', total: '2' }] },
        { label: 'Saves', data: [{ date: '2026-11-01', total: '8' }] },
      ],
    };
  }

  if (url === '/analytics/int-ig/posts?date=7' || url === '/analytics/int-ig/posts?date=30') {
    return {
      json: async () => [
        {
          id: 'p-1',
          content: 'Spring campaign video',
          image: '',
          publishDate: '2026-11-02T10:00:00.000Z',
          releaseURL: 'https://instagram.com/p/p-1',
          analytics: [{ label: 'Likes', total: '42' }],
        },
      ],
    };
  }

  if (url.startsWith('/analytics/int-li')) {
    return { json: async () => [] };
  }

  return { json: async () => [] };
});

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => fetchMock,
}));

import { PlatformAnalytics } from '@gitroom/frontend/components/platform-analytics/platform.analytics';

beforeEach(() => {
  activeOrg = 'org-a';
  currentLocale = 'en';
  chartOptions.length = 0;
  fetchMock.mockClear();
  pushSpy.mockClear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=;path=/;max-age=0`;
  }
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
  })) as any;
});

afterEach(() => {
  cleanup();
});

const renderAnalytics = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <PlatformAnalytics />
    </SWRConfig>
  );

describe('PlatformAnalytics two-org and state coverage', () => {
  it('remembers the Channels collapse setting and keeps the current account accessible', async () => {
    const view = renderAnalytics();
    const account = { name: 'Acme IG (Instagram)', pressed: true };
    await screen.findByRole('button', account);
    fireEvent.click(screen.getByRole('button', { name: 'Channels', expanded: true }));
    expect(screen.getByRole('button', account)).toBeTruthy();
    view.unmount();
    renderAnalytics();
    await screen.findByRole('button', { name: 'Channels', expanded: false });
    expect(screen.getByRole('button', account)).toBeTruthy();
  });

  it('renders org-a analytics channels, date ranges, chart, breakdowns, more metrics, top posts, and channel empty state', async () => {
    renderAnalytics();

    // Channels with analyticsDays appear; channel with analyticsDays=[] is excluded
    await waitFor(() => {
      expect(screen.getAllByText('Acme IG').length).toBeGreaterThan(0);
    });
    expect(screen.getByText('Acme LI')).toBeTruthy();
    expect(screen.queryByText('No Analytics Channel')).toBeNull();

    // Date range buttons for Acme IG ([7, 30, 90])
    expect(screen.getByRole('button', { name: '7 Days' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '30 Days' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '90 Days' })).toBeTruthy();

    // Populated metrics, chart (default light tooltip), breakdowns, more metrics, top posts
    await waitFor(() => {
      expect(screen.getByText('Spring campaign video')).toBeTruthy();
    });
    expect(screen.getByText('Top posts')).toBeTruthy();
    expect(screen.getByText('More metrics')).toBeTruthy();
    expect(screen.getByText('Content type')).toBeTruthy();
    expect(screen.getByText('Reels')).toBeTruthy();
    expect(screen.getByText('Audience country')).toBeTruthy();
    expect(screen.getByText('US')).toBeTruthy();
    expect(chartOptions.at(-1).options.plugins.tooltip.backgroundColor).toBe('#ffffff');

    // Selecting 30 Days triggers a fetch for date=30
    fireEvent.click(screen.getByRole('button', { name: '30 Days' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/analytics/int-ig?date=30');
      expect(fetchMock).toHaveBeenCalledWith('/analytics/int-ig/posts?date=30');
    });

    // Switching to Acme LI (empty metrics) shows channel EmptyState and restricts ranges to [7, 30]
    fireEvent.click(screen.getByText('Acme LI'));
    await waitFor(() => {
      expect(
        screen.getByText(
          'No analytics to show for this channel. If you expected to see data, try reconnecting the channel.'
        )
      ).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'Reconnect channel' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '90 Days' })).toBeNull();
  });

  it('switches to org-b with no analytics-capable channels and renders supported providers empty state', async () => {
    activeOrg = 'org-b';
    renderAnalytics();

    await waitFor(() => {
      expect(screen.getByText(/Can't show analytics yet/)).toBeTruthy();
      expect(screen.getByText(/Instagram, LinkedIn/)).toBeTruthy();
    });
    expect(screen.queryByText(/Discord/)).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: 'Go to the calendar to add channels' })
    );
    expect(pushSpy).toHaveBeenCalledWith('/launches');
  });

  it('renders zh translations for analytics date ranges, top posts, and more metrics', async () => {
    currentLocale = 'zh';
    renderAnalytics();

    await waitFor(() => {
      expect(screen.getByText('热门帖子')).toBeTruthy();
    });
    expect(screen.getByText('更多指标')).toBeTruthy();
    expect(screen.getByRole('button', { name: '7天' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '30天' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '90天' })).toBeTruthy();
  });
});
