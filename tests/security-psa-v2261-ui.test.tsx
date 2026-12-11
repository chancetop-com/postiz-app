// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';

vi.mock('@gitroom/helpers/utils/internal.fetch', () => ({
  internalFetch: vi.fn(),
}));

vi.mock('next/font/local', () => ({
  default: () => ({ className: 'mock-font' }),
}));

vi.mock('@gitroom/react/helpers/use.media.directory', () => ({
  useMediaDirectory: () => ({
    set: (path: string) => path,
  }),
}));

vi.mock('@gitroom/frontend/components/new-launch/store', () => ({
  useLaunchStore: (selector: (s: any) => any) =>
    selector({
      current: 'int-1',
      selected: [],
    }),
}));

import { internalFetch } from '@gitroom/helpers/utils/internal.fetch';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { GeneralPreviewComponent } from '@gitroom/frontend/components/launches/general.preview.component';
import { FacebookPreview } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.preview';
import { InstagramPreview } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.preview';
import { LinkedinPreview } from '@gitroom/frontend/components/new-launch/providers/linkedin/linkedin.preview';
import { PinterestPreview } from '@gitroom/frontend/components/new-launch/providers/pinterest/pinterest.preview';
import { TiktokPreview } from '@gitroom/frontend/components/new-launch/providers/tiktok/tiktok.preview';
import { YoutubePreview } from '@gitroom/frontend/components/new-launch/providers/youtube/youtube.preview';

beforeEach(() => {
  vi.mocked(internalFetch).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PSA-2026-5N2BTF: Public post preview HTML sanitization (/p/[id])', () => {
  it('strips arbitrary data-editor-note, script, and data: img while preserving mention attrs, links, formatting, and media', async () => {
    vi.mocked(internalFetch).mockResolvedValue(
      Response.json([
        {
          id: 'post-sec-1',
          organizationId: 'org-1',
          publishDate: '2026-11-01T10:00:00.000Z',
          content:
            '<p data-editor-note="internal-secret">Hello <strong>world</strong></p>' +
            '<p><a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">Docs</a></p>' +
            '<p><span data-mention-id="u-1" data-mention-label="@alice">@alice</span></p>' +
            '<script type="application/json">{}</script>' +
            '<img src="data:image/png;base64,AAAA" alt="bad" />',
          image: JSON.stringify([
            { name: 'photo.png', path: 'https://cdn.example.test/photo.png' },
          ]),
          creationMethod: 'WEB',
          integration: {
            name: 'Acme Studio',
            profile: 'acme',
            picture: 'https://cdn.example.test/avatar.png',
            providerIdentifier: 'x',
          },
        },
      ])
    );

    const page = await import(
      '@gitroom/frontend/app/(app)/(preview)/p/[id]/page'
    );
    const tree = await page.default({
      params: Promise.resolve({ id: 'preview-sec-1' }),
      searchParams: Promise.resolve({}),
    });
    const { container } = render(tree);

    await waitFor(() =>
      expect(container.textContent).toContain('Hello world')
    );

    expect(container.querySelector('[data-editor-note]')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img[src^="data:"]')).toBeNull();

    const mention = container.querySelector(
      '[data-mention-id="u-1"][data-mention-label="@alice"]'
    );
    expect(mention).not.toBeNull();
    expect(mention?.textContent).toBe('@alice');

    const link = container.querySelector('a[href="https://example.com/docs"]');
    expect(link).not.toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('world');
  });
});

describe('PSA-2026-W6DCQ0: Editor channel preview escaped text rendering', () => {
  const PreviewHarness: React.FC<{
    identifier: string;
    Component: React.FC<{ maximumCharacters?: number }>;
  }> = ({ identifier, Component }) => {
    const form = useForm({
      defaultValues: {
        title: 'Video <Title> & More',
        type: 'public',
        postType: 'post',
        url: 'https://example.com',
      },
    });
    return (
      <IntegrationContext.Provider
        value={{
          date: {} as any,
          integration: {
            id: 'int-1',
            name: 'Acme <Channel>',
            identifier,
            picture: '',
            display: '@acme',
          } as any,
          allIntegrations: [],
          value: [
            {
              id: 'draft-1',
              content:
                '<p>Book &lt;Title&gt; &amp; &lt;script type="application/json"&gt;{}&lt;/script&gt; <span data-mention-id="m-1">@bob</span></p>',
              image: [],
            },
          ],
        }}
      >
        <FormProvider {...form}>
          <Component maximumCharacters={25} />
        </FormProvider>
      </IntegrationContext.Provider>
    );
  };

  it.each([
    ['GeneralPreviewComponent (browser/x)', 'x', GeneralPreviewComponent],
    ['FacebookPreview', 'facebook', FacebookPreview],
    ['InstagramPreview', 'instagram', InstagramPreview],
    ['LinkedinPreview', 'linkedin', LinkedinPreview],
    ['PinterestPreview', 'pinterest', PinterestPreview],
    ['TiktokPreview', 'tiktok', TiktokPreview],
    ['YoutubePreview', 'youtube', YoutubePreview],
  ] as const)(
    '%s renders encoded angle brackets and ampersands as literal text without creating script elements',
    (_label, identifier, Component) => {
      const { container } = render(
        <PreviewHarness identifier={identifier} Component={Component} />
      );

      expect(container.querySelectorAll('script')).toHaveLength(0);
      expect(container.textContent).toContain('Book <Title> &');
      expect(container.textContent).toContain('<script type="application/json">{}</script>');
    }
  );
});
