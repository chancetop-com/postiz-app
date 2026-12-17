// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  isInaccessible,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import { FormProvider, useForm } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';

/**
 * Tickets 10 + 11: the TikTok settings panel has one media-type-independent
 * "Made with AI" checkbox, and TikTok Business hides its Location control in
 * UPLOAD mode without losing the selected value.
 */

const integrationMock = vi.hoisted(() => ({ current: null as any }));
const mediaMock = vi.hoisted(() => ({ current: [] as any[] }));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

vi.mock('@gitroom/frontend/components/launches/helpers/use.integration', () => ({
  useIntegration: () => ({
    integration: integrationMock.current,
    value: mediaMock.current,
    date: undefined,
    allIntegrations: [],
  }),
}));

import TikTokSettingsProvider from '@gitroom/frontend/components/new-launch/providers/tiktok/tiktok.provider';
import { getProviderSettingsMeta } from '@gitroom/frontend/components/new-launch/providers/high.order.provider';

const VIDEO_MEDIA = [
  { id: 'media-1', path: 'https://media.test/clip.MP4' },
];
const PHOTO_MEDIA = [
  { id: 'media-1', path: 'https://media.test/photo.jpg' },
];

type RenderOptions = {
  identifier?: 'tiktok' | 'tiktok-business';
  media?: typeof VIDEO_MEDIA;
  method?: 'DIRECT_POST' | 'UPLOAD';
  values?: Record<string, any>;
};

const renderSettings = (options: RenderOptions = {}) => {
  integrationMock.current = { identifier: options.identifier ?? 'tiktok' };
  mediaMock.current = [{ content: '', image: options.media ?? VIDEO_MEDIA }];

  const meta = getProviderSettingsMeta(TikTokSettingsProvider)!;
  const SettingsComponent = meta.SettingsComponent!;
  const formRef: { current?: UseFormReturn<any> } = {};

  const Harness = () => {
    const form = useForm({
      defaultValues: {
        content_posting_method: options.method ?? 'DIRECT_POST',
        ...options.values,
      },
    });
    formRef.current = form;

    return (
      <FormProvider {...form}>
        <SettingsComponent />
      </FormProvider>
    );
  };

  render(<Harness />);
  return formRef.current!;
};

// JSDOM does not load the app stylesheet. Compile the provider's actual
// utilities so visibility can be checked without assuming a wrapper or class.
beforeAll(async () => {
  const css = await postcss([
    tailwind({
      content: ['apps/frontend/src/components/new-launch/providers/tiktok/tiktok.provider.tsx'],
      corePlugins: ['display', 'visibility'],
    }),
  ]).process('@tailwind utilities;', { from: undefined });
  const style = document.createElement('style');
  style.textContent = css.css;
  document.head.appendChild(style);
  return () => style.remove();
});

const aiLabel = () => screen.getByText('Made with AI');

const aiControlHidden = () => isInaccessible(aiLabel());

const toggleAi = () => fireEvent.click(aiLabel());

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TikTok settings — Made with AI', () => {
  it('offers AI disclosure without Business location for a legacy DIRECT_POST video', () => {
    const form = renderSettings({ identifier: 'tiktok', media: VIDEO_MEDIA });
    expect(screen.queryByText('Location')).toBeNull();
    expect(screen.queryByText('Add location')).toBeNull();

    expect(aiControlHidden()).toBe(false);

    toggleAi();
    expect(form.getValues('made_with_ai')).toBe(true);
    const checked = screen.getAllByRole('checkbox', { checked: true });
    expect(checked.some((input) => input.getAttribute('name') === 'made_with_ai')).toBe(true);

    toggleAi();
    expect(form.getValues('made_with_ai')).toBe(false);
  });

  it('hides the control for an UPLOAD video but keeps and restores its value', () => {
    const form = renderSettings({ media: VIDEO_MEDIA });
    toggleAi();
    act(() => form.setValue('content_posting_method', 'UPLOAD'));
    expect(aiControlHidden()).toBe(true);
    expect(form.getValues('made_with_ai')).toBe(true);

    act(() => form.setValue('content_posting_method', 'DIRECT_POST'));
    expect(aiControlHidden()).toBe(false);
    expect(form.getValues('made_with_ai')).toBe(true);
  });

  it.each([
    { method: 'UPLOAD', media: PHOTO_MEDIA, kind: 'photo' },
    { method: 'DIRECT_POST', media: PHOTO_MEDIA, kind: 'photo' },
    { method: 'DIRECT_POST', media: [], kind: 'empty composer' },
  ] as const)('records AI disclosure for $kind in $method', ({ media, method }) => {
    const form = renderSettings({ media: [...media], method });
    expect(aiControlHidden()).toBe(false);
    toggleAi();
    expect(form.getValues('made_with_ai')).toBe(true);
  });

  it('hydrates pre-upgrade is_ai_generated into made_with_ai and lets made_with_ai take precedence', () => {
    const legacy = renderSettings({
      media: VIDEO_MEDIA,
      values: { is_ai_generated: true },
    });
    expect(legacy.getValues('made_with_ai')).toBe(true);
    expect(
      screen.getAllByRole('checkbox', { checked: true }).some(
        (input) => input.getAttribute('name') === 'made_with_ai'
      )
    ).toBe(true);

    cleanup();

    const overridden = renderSettings({
      media: VIDEO_MEDIA,
      values: { made_with_ai: false, is_ai_generated: true },
    });
    expect(overridden.getValues('made_with_ai')).toBe(false);
  });
});

describe('TikTok settings — Business location', () => {
  const LOCATION = {
    id: 'loc-1',
    name: 'Test Place',
    address: '1 Test St',
  };

  const locationHidden = () => isInaccessible(screen.getByText('Location'));

  it('renders a location loaded after mount from the form value', () => {
    const form = renderSettings({ identifier: 'tiktok-business' });

    expect(screen.queryByText('Test Place')).toBeNull();

    act(() => form.setValue('location', LOCATION));

    expect(screen.getByText('Test Place')).toBeTruthy();
  });

  it.each([
    { kind: 'video', media: VIDEO_MEDIA },
    { kind: 'photo', media: PHOTO_MEDIA },
  ])('restores the saved location after leaving $kind UPLOAD', ({ media }) => {
    const form = renderSettings({
      identifier: 'tiktok-business',
      media,
      method: 'UPLOAD',
      values: { location: LOCATION },
    });

    expect(locationHidden()).toBe(true);
    expect(screen.getByText('Test Place')).toBeTruthy();
    expect(form.getValues('location')).toEqual(LOCATION);

    act(() => form.setValue('content_posting_method', 'DIRECT_POST'));

    expect(locationHidden()).toBe(false);
    expect(form.getValues('location')).toEqual(LOCATION);
  });

  it('keeps TikTok Business Location search-only without manual Location ID entry', () => {
    renderSettings({ identifier: 'tiktok-business' });

    fireEvent.click(screen.getByText('Add location'));

    expect(screen.getByPlaceholderText('Search location')).toBeTruthy();
    expect(screen.queryByText('Enter Location ID')).toBeNull();
  });
});
