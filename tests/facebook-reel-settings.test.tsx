// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import { SWRConfig } from 'swr';

/**
 * Ticket03: Facebook publication types.
 *
 * The type selector has to offer ordinary Video, Reel and Story as explicit
 * choices. Picking Reel is what routes the publication through the Reel
 * interface; nothing about the media infers the type. The AI disclosure and
 * Location controls stay available for Reel and ordinary Video. Ticket06: the
 * AI label names the applicable publication types instead of claiming to be
 * only for text and photo posts.
 */

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

const request = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));

const integrationRef = vi.hoisted(() => ({
  current: { identifier: 'facebook', id: 'channel-1' },
}));

vi.mock(
  '@gitroom/frontend/components/launches/helpers/use.integration',
  async (importOriginal) => {
    const actual = await importOriginal<
      typeof import('@gitroom/frontend/components/launches/helpers/use.integration')
    >();
    return {
      ...actual,
      useIntegration: () => ({
        integration: integrationRef.current,
        allIntegrations: [],
        value: [],
        date: undefined,
      }),
    };
  }
);

import FacebookSettingsProvider from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.provider';
import { getProviderSettingsMeta } from '@gitroom/frontend/components/new-launch/providers/high.order.provider';

const SettingsComponent = getProviderSettingsMeta(FacebookSettingsProvider)!
  .SettingsComponent!;

const renderSettings = (
  defaultValues: Record<string, unknown> = { post_type: 'post' }
) => {
  let form: ReturnType<typeof useForm> | undefined;

  const Harness = () => {
    const current = useForm({ defaultValues });
    form = current;
    return (
      <FormProvider {...current}>
        <SettingsComponent />
      </FormProvider>
    );
  };

  render(<Harness />, {
    wrapper: ({ children }) => (
      <SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>
    ),
  });

  return { form: () => form! };
};

const typeSelect = () =>
  screen.getAllByRole('combobox')[0] as HTMLSelectElement;
const chosenType = (form: ReturnType<typeof useForm>) =>
  form.getValues('post_type');

afterEach(() => {
  cleanup();
  request.mockReset();
});

describe('Facebook publication type selector', () => {
  it('offers ordinary Video, Reel and Story as explicit choices', () => {
    renderSettings();

    const options = Array.from(typeSelect().options).map((option) => ({
      value: option.value,
      label: option.textContent,
    }));

    expect(options).toEqual(
      expect.arrayContaining([
        { value: 'post', label: 'Post' },
        { value: 'video', label: 'Video' },
        { value: 'reel', label: 'Reel' },
        { value: 'story', label: 'Story' },
      ])
    );
    // the empty placeholder stays first
    expect(typeSelect().options[0].value).toBe('');
  });

  it('routes the choice only through the selection', () => {
    const settings = renderSettings({ post_type: 'post' });

    fireEvent.change(typeSelect(), { target: { value: 'reel' } });
    expect(chosenType(settings.form())).toBe('reel');

    fireEvent.change(typeSelect(), { target: { value: 'video' } });
    expect(chosenType(settings.form())).toBe('video');

    fireEvent.change(typeSelect(), { target: { value: 'story' } });
    expect(chosenType(settings.form())).toBe('story');
  });

  it('keeps AI disclosure and Location visible for Reel', () => {
    renderSettings({ post_type: 'reel' });

    const aiLabel = screen.getByText(
      'Made with AI (text, photo posts, videos, Reels, and Stories)'
    );
    expect(aiLabel).toBeTruthy();
    expect(
      screen.queryByText('Made with AI (only for text and photo posts)')
    ).toBeNull();
    expect(screen.getByText('Add location')).toBeTruthy();
  });

  it('applies AI disclosure and Location to ordinary Video', () => {
    const settings = renderSettings({ post_type: 'video' });

    expect(
      screen.getByText(
        'Made with AI (text, photo posts, videos, Reels, and Stories)'
      )
    ).toBeTruthy();
    expect(screen.getByText('Add location')).toBeTruthy();

    act(() => {
      fireEvent.click(
        screen.getByText(
          'Made with AI (text, photo posts, videos, Reels, and Stories)'
        )
      );
    });

    expect(settings.form().getValues('made_with_ai')).toBe(true);
    expect(chosenType(settings.form())).toBe('video');
  });

  it('shows AI disclosure and Location for a Story', () => {
    renderSettings({ post_type: 'story' });

    expect(
      screen.getByText(
        'Made with AI (text, photo posts, videos, Reels, and Stories)'
      )
    ).toBeTruthy();
    expect(screen.getByText('Add location')).toBeTruthy();
  });

  it('does not offer background presets for a Reel', () => {
    renderSettings({ post_type: 'reel' });

    expect(screen.queryByText(/Background/)).toBeNull();
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
  });

  it('selects AI disclosure for a Reel and keeps it in the form', () => {
    const settings = renderSettings({ post_type: 'reel' });

    act(() => {
      fireEvent.click(
        screen.getByText('Made with AI (text, photo posts, videos, Reels, and Stories)')
      );
    });

    expect(settings.form().getValues('made_with_ai')).toBe(true);
    expect(chosenType(settings.form())).toBe('reel');
  });
});
