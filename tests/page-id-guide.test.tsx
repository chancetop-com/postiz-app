// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import en from '../libraries/react-shared-libraries/src/translation/locales/en/translation.json';
import zh from '../libraries/react-shared-libraries/src/translation/locales/zh/translation.json';
import { PageIdLookupGuide } from '@gitroom/frontend/components/new-launch/providers/page.id.guide';

const i18n = createInstance();
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => i18n.t.bind(i18n),
}));

afterEach(cleanup);

async function openGuide(
  variant: 'collaborator' | 'location',
  language = 'en'
) {
  await i18n.init({
    lng: language,
    resources: { en: { translation: en }, zh: { translation: zh } },
  });
  render(<PageIdLookupGuide variant={variant} />);
}

it.each([
  ['location', 'Disneyland', '11081890741', '100064316636350'],
  [
    'collaborator',
    'CocaColaUnitedStates',
    '820882001277849',
    '100064359142431',
  ],
] as const)(
  'shows a %s Page ID and both URL formats as plain text without copy buttons',
  async (variant, slug, pageId, profileId) => {
    await openGuide(variant);
    expect(screen.getByText(/Meta Business Suite.*asset_id=/)).toBeTruthy();
    expect(screen.getByText(/Advertisers.*Profile.*small/i)).toBeTruthy();
    expect(
      screen.getByText(/logged out of Facebook.*\?sk=.*&sk=/i)
    ).toBeTruthy();
    expect(
      screen.getByText(
        /View Page Source.*associated_page_id.*delegate_page.*bare "page_id"/i
      )
    ).toBeTruthy();
    expect(screen.getByText(/615\.\.\..*Library ID/)).toBeTruthy();
    expect(
      screen.getByText(
        new RegExp('logged out.*' + pageId + '.*' + profileId, 'i')
      )
    ).toBeTruthy();
    expect(screen.getByText(/"associated_page_id":/).textContent).toContain(
      '"associated_page_id":"' + pageId + '"'
    );
    expect(screen.getByText(/"delegate_page":/).textContent).toContain(
      '"delegate_page":{"id":"' + pageId + '"}'
    );
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://www.facebook.com/ads/library/',
      expect.stringContaining('view_all_page_id=' + pageId),
    ]);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    const urls = [
      'https://www.facebook.com/' + slug + '/?sk=about_profile_transparency',
      'https://www.facebook.com/profile.php?id=' +
        profileId +
        '&sk=about_profile_transparency',
    ];
    for (const url of urls) {
      expect(screen.getByText(url).closest('button, a')).toBeNull();
    }
    expect(screen.queryByRole('button')).toBeNull();
  }
);

it('shows the logged-out URL examples in Chinese', async () => {
  await openGuide('location', 'zh');
  expect(screen.getByText(/广告主.*档案.*新建/)).toBeTruthy();
  expect(screen.getByText(/未登录.*11081890741.*100064316636350/)).toBeTruthy();
  expect(screen.getByText('公共主页信息公示网址示例')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText(/^https:.*Disneyland/)).toBeTruthy();
});
