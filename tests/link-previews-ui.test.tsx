// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import { SWRConfig } from 'swr';

vi.mock('@gitroom/helpers/utils/internal.fetch', () => ({
  internalFetch: vi.fn(),
}));

vi.mock('next/font/local', () => ({
  default: () => ({ className: 'mock-font' }),
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback?: string) => fallback || _key,
}));

const mockFetch = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));

const mockShowToast = vi.hoisted(() => vi.fn());
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: mockShowToast }),
}));

vi.mock('use-debounce', () => ({
  useDebounce: (val: any) => [val],
}));

vi.mock('@gitroom/frontend/components/settings/authentication.component', () => ({
  default: () => <div>authentication section</div>,
}));
vi.mock(
  '@gitroom/frontend/components/settings/email-notifications.component',
  () => ({
    default: () => <div>email notifications section</div>,
  })
);
vi.mock(
  '@gitroom/frontend/components/settings/shortlink-preference.component',
  () => ({
    default: () => <div>shortlink section</div>,
  })
);
vi.mock('@gitroom/frontend/components/settings/metric.component', () => ({
  default: () => <div>metric section</div>,
}));
vi.mock('@gitroom/frontend/components/settings/delete-account.component', () => ({
  default: () => <div>delete my account entry</div>,
}));

import { internalFetch } from '@gitroom/helpers/utils/internal.fetch';
import { GlobalSettings } from '@gitroom/frontend/components/settings/global.settings';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { FacebookPreview } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.preview';
import { LinkedinPreview } from '@gitroom/frontend/components/new-launch/providers/linkedin/linkedin.preview';
import { LinkPreviewCard } from '@gitroom/frontend/components/new-launch/providers/link.preview.card';

const previewPost = (overrides: Record<string, unknown> = {}) => ({
  id: 'post-1',
  organizationId: 'org-1',
  publishDate: '2026-11-01T10:00:00.000Z',
  content: '<p>Hello world</p>',
  image: '[]',
  creationMethod: 'WEB',
  integration: {
    id: 'int-1',
    name: 'Acme Studio',
    profile: 'acme',
    picture: 'https://cdn.example.invalid/avatar.png',
    providerIdentifier: 'facebook',
  },
  ...overrides,
});

const renderSharePage = async () => {
  const page = await import(
    '@gitroom/frontend/app/(app)/(preview)/p/[id]/page'
  );
  const tree = await page.default({
    params: Promise.resolve({ id: 'preview-1' }),
    searchParams: Promise.resolve({}),
  });
  return render(tree);
};

beforeEach(() => {
  vi.mocked(internalFetch).mockReset();
  mockFetch.mockReset();
  mockShowToast.mockReset();
  mockFetch.mockImplementation(async (url: any) => {
    const str = String(url);
    if (str.startsWith('/settings/auto-link-preview')) {
      return Response.json({ autoLinkPreview: false });
    }
    if (str.startsWith('/posts/link-preview')) {
      return Response.json({
        url: 'https://example.com/article',
        title: 'Preview Card Title',
        description: 'Preview Card Desc',
        image: 'https://cdn.example.invalid/og.png',
      });
    }
    return Response.json({});
  });
});

afterEach(() => {
  cleanup();
});

describe('S-F-1: GlobalSettings autoLinkPreview row', () => {
  it('renders AutoLinkPreview while keeping delete-account entry hidden', async () => {
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <GlobalSettings />
      </SWRConfig>
    );

    await waitFor(() =>
      expect(screen.getByText('Automatic link preview cards')).toBeTruthy()
    );
    expect(screen.queryByText('delete my account entry')).toBeNull();
    expect(screen.queryByText(/delete account/i)).toBeNull();
    expect(screen.getByText('authentication section')).toBeTruthy();
  });
  it('reverts toggle and does not claim success when POST /settings/auto-link-preview returns 403', async () => {
    mockFetch.mockImplementation(async (url: any, init?: RequestInit) => {
      if (String(url).startsWith('/settings/auto-link-preview')) {
        if (init?.method === 'POST') {
          return new Response(JSON.stringify({ message: 'Forbidden' }), {
            status: 403,
          });
        }
        return Response.json({ autoLinkPreview: false });
      }
      return Response.json({});
    });

    const rendered = render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <GlobalSettings />
      </SWRConfig>
    );

    await waitFor(() =>
      expect(screen.getByText('Automatic link preview cards')).toBeTruthy()
    );
    const toggle = rendered.container.querySelector('[class*="cursor-pointer"]');
    expect(toggle).toBeTruthy();
    fireEvent.click(toggle!);

    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(
        '/settings/auto-link-preview',
        expect.objectContaining({ method: 'POST' })
      )
    );
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'warning')
    );
    expect(
      mockShowToast.mock.calls.some(([, kind]) => kind === 'success')
    ).toBe(false);
  });
});

describe('S-F-2: /p/[id] share cards (index 0 only, XSS escaping, http(s) guards)', () => {
  it('overlays link preview card only on post index 0 while preserving per-post channel headers', async () => {
    vi.mocked(internalFetch).mockResolvedValue(
      Response.json([
        previewPost({
          id: 'p-1',
          content: '<p>First</p>',
          integration: {
            id: 'int-1',
            name: 'Channel One',
            profile: 'one',
            picture: '/icons/platforms/instagram.png',
            providerIdentifier: 'browser-instagram',
          },
          linkPreview: {
            url: 'https://example.com/first',
            title: 'Card On First Only',
            description: 'Safe description',
            image: 'https://cdn.example.invalid/card1.png',
          },
        }),
        previewPost({
          id: 'p-2',
          content: '<p>Second</p>',
          integration: {
            id: 'int-2',
            name: 'Channel Two',
            profile: 'two',
            picture: 'https://cdn.example.invalid/two.png',
            providerIdentifier: 'linkedin',
          },
          linkPreview: {
            url: 'https://example.com/second',
            title: 'Should Never Render',
            description: 'Second card',
            image: 'https://cdn.example.invalid/card2.png',
          },
        }),
      ])
    );

    const { container } = await renderSharePage();
    await waitFor(() =>
      expect(screen.getByText('Card On First Only')).toBeTruthy()
    );
    expect(screen.queryByText('Should Never Render')).toBeNull();
    expect(screen.getByText('Channel One')).toBeTruthy();
    expect(screen.getByText('Channel Two')).toBeTruthy();
    expect(container.querySelectorAll('a[href="https://example.com/first"]').length).toBe(1);
    expect(container.querySelector('a[href="https://example.com/second"]')).toBeNull();
  });

  it('escapes XSS titles/descriptions via JSX with zero script elements', async () => {
    const xssTitle = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
    const xssDesc = '<b>bold</b><script>window.pwned=1</script>';
    vi.mocked(internalFetch).mockResolvedValue(
      Response.json([
        previewPost({
          linkPreview: {
            url: 'https://example.com/xss',
            title: xssTitle,
            description: xssDesc,
            image: '',
          },
        }),
      ])
    );

    const { container } = await renderSharePage();
    await waitFor(() =>
      expect(container.textContent).toContain(xssTitle)
    );
    expect(container.textContent).toContain(xssDesc);
    expect(container.querySelectorAll('script')).toHaveLength(0);
    expect(container.querySelector('img[src="x"]')).toBeNull();
  });

  it('suppresses cards with javascript:/data:/file: href and strips non-http(s) card images', async () => {
    vi.mocked(internalFetch).mockResolvedValue(
      Response.json([
        previewPost({
          linkPreview: {
            url: 'javascript:alert(1)',
            title: 'Evil JS Card',
            description: 'bad',
            image: 'https://cdn.example.invalid/ok.png',
          },
        }),
      ])
    );
    const first = await renderSharePage();
    await waitFor(() =>
      expect(first.container.textContent).toContain('Hello world')
    );
    expect(first.container.textContent).not.toContain('Evil JS Card');
    expect(first.container.querySelector('a[href^="javascript:"]')).toBeNull();
    cleanup();

    vi.mocked(internalFetch).mockResolvedValue(
      Response.json([
        previewPost({
          linkPreview: {
            url: 'https://example.com/safe',
            title: 'Safe Link Bad Img',
            description: 'ok',
            image: 'javascript:alert(2)',
          },
        }),
      ])
    );
    const second = await renderSharePage();
    await waitFor(() =>
      expect(second.container.textContent).toContain('Safe Link Bad Img')
    );
    expect(
      second.container.querySelector('a[href="https://example.com/safe"]')
    ).toBeTruthy();
    expect(second.container.querySelector('img[src^="javascript:"]')).toBeNull();
  });
});

describe('Editor preview cards & Facebook background hiding', () => {
  const Harness: React.FC<{
    identifier: string;
    defaultValues: Record<string, unknown>;
    image?: Array<{ id: string; path: string }>;
    children: React.ReactNode;
  }> = ({ identifier, defaultValues, image = [], children }) => {
    const form = useForm({ defaultValues });
    return (
      <SWRConfig value={{ provider: () => new Map() }}>
        <IntegrationContext.Provider
          value={{
            date: {} as any,
            integration: {
              id: 'int-1',
              name: 'Acme',
              identifier,
              picture: '',
              display: '@acme',
            } as any,
            allIntegrations: [],
            value: [{ id: 'd-1', content: '<p>Hello post</p>', image }],
          }}
        >
          <FormProvider {...form}>{children}</FormProvider>
        </IntegrationContext.Provider>
      </SWRConfig>
    );
  };

  it('hides Facebook background preset when url is set and renders LinkPreviewCard without media', async () => {
    const withUrl = render(
      <Harness
        identifier="facebook"
        defaultValues={{
          text_format_preset_id: '106018623298955',
          url: 'https://example.com/article',
        }}
      >
        <FacebookPreview />
      </Harness>
    );
    await waitFor(() =>
      expect(withUrl.container.textContent).toContain('Preview Card Title')
    );
    // Background preset applies min-h-[320px] only when visible
    expect(withUrl.container.querySelector('.min-h-\\[320px\\]')).toBeNull();
    cleanup();

    const withoutUrl = render(
      <Harness
        identifier="facebook"
        defaultValues={{
          text_format_preset_id: '106018623298955',
          url: '',
        }}
      >
        <FacebookPreview />
      </Harness>
    );
    expect(withoutUrl.container.querySelector('.min-h-\\[320px\\]')).toBeTruthy();
    expect(withoutUrl.container.textContent).not.toContain('Preview Card Title');
  });

  it('renders LinkedinPreview card when no media and not carousel', async () => {
    const rendered = render(
      <Harness
        identifier="linkedin"
        defaultValues={{
          post_as_images_carousel: false,
          url: 'https://example.com/article',
        }}
      >
        <LinkedinPreview />
      </Harness>
    );
    await waitFor(() =>
      expect(rendered.container.textContent).toContain('Preview Card Title')
    );
    expect(rendered.container.querySelector('a[href="https://example.com/article"]')).toBeTruthy();
  });

  it('guards LinkPreviewCard image src to http(s): in editor', async () => {
    mockFetch.mockResolvedValueOnce(
      Response.json({
        url: 'https://example.com/article',
        title: 'Editor Card',
        description: 'Desc',
        image: 'javascript:alert(1)',
      })
    );
    const rendered = render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <LinkPreviewCard url="https://example.com/article" variant="facebook" />
      </SWRConfig>
    );
    await waitFor(() =>
      expect(rendered.container.textContent).toContain('Editor Card')
    );
    expect(rendered.container.querySelector('img[src^="javascript:"]')).toBeNull();
  });

  it('does not fetch or render a link preview for malformed URLs via safeHttpUrl', async () => {
    const rendered = render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <LinkPreviewCard url="https://[invalid-host]/path" variant="facebook" />
      </SWRConfig>
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(rendered.container.querySelector('a')).toBeNull();
  });
});
