// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import i18next from '@gitroom/react/translation/i18next';
import zh from '@gitroom/react/translation/locales/zh/translation.json';
import { FormProvider, useForm } from 'react-hook-form';

/**
 * Tickets 01 + 21: one "Made with AI" control (`made_with_ai`) in the
 * Instagram settings.
 *
 * It is visible and operable on both feed posts and Stories (image/video), for
 * both Instagram (Facebook Login) and Instagram Standalone, and preserves
 * pre-upgrade `is_ai_generated` when `made_with_ai` is absent.
 */

beforeAll(async () => {
  await i18next.changeLanguage('zh');
});

const integrationRef = vi.hoisted(() => ({
  current: { identifier: 'instagram' } as { identifier: string },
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

import InstagramSettingsProvider from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.collaborators';
import { InstagramAudioSelector } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.audio';
import { getProviderSettingsMeta } from '@gitroom/frontend/components/new-launch/providers/high.order.provider';

const SettingsComponent = getProviderSettingsMeta(InstagramSettingsProvider)!
  .SettingsComponent!;

const renderSettings = (
  defaultValues: Record<string, unknown>,
  identifier = 'instagram'
) => {
  integrationRef.current = { identifier };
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

  render(<Harness />);

  return {
    form: () => form!,
    setPostType: (postType: 'post' | 'story') =>
      act(() => {
        form!.setValue('post_type', postType);
      }),
    clickAi: () => {
      fireEvent.click(screen.getByText(zh.made_with_ai));
    },
  };
};

const hiddenAiControl = () => screen.getByText(zh.made_with_ai).closest('.invisible');

afterEach(() => {
  cleanup();
  integrationRef.current = { identifier: 'instagram' };
});

describe('Instagram "Made with AI" setting', () => {
  it('shows the control on both post and Story and preserves the selected value when switching', () => {
    const settings = renderSettings({ post_type: 'post' });

    settings.clickAi();
    expect(settings.form().getValues('made_with_ai')).toBe(true);
    expect(hiddenAiControl()).toBeNull();

    settings.setPostType('story');
    expect(hiddenAiControl()).toBeNull();
    expect(settings.form().getValues('made_with_ai')).toBe(true);

    settings.setPostType('post');
    expect(hiddenAiControl()).toBeNull();
    expect(settings.form().getValues('made_with_ai')).toBe(true);
  });

  it('shows and toggles the control for an Instagram Standalone post and Story', () => {
    const settings = renderSettings(
      { post_type: 'post' },
      'instagram-standalone'
    );

    expect(screen.getAllByText(zh.made_with_ai)).toHaveLength(1);
    expect(hiddenAiControl()).toBeNull();

    settings.clickAi();
    expect(settings.form().getValues('made_with_ai')).toBe(true);

    settings.setPostType('story');
    expect(hiddenAiControl()).toBeNull();
    expect(settings.form().getValues('made_with_ai')).toBe(true);
  });

  it('hydrates pre-upgrade is_ai_generated into made_with_ai on Story and lets made_with_ai take precedence', () => {
    const legacy = renderSettings(
      { post_type: 'story', is_ai_generated: true },
      'instagram-standalone'
    );

    expect(hiddenAiControl()).toBeNull();
    expect(legacy.form().getValues('made_with_ai')).toBe(true);
    expect(
      screen.getByRole('checkbox', { checked: true }).getAttribute('name')
    ).toBe('made_with_ai');

    cleanup();

    const overridden = renderSettings(
      { post_type: 'post', made_with_ai: false, is_ai_generated: true },
      'instagram'
    );
    expect(overridden.form().getValues('made_with_ai')).toBe(false);
    expect(
      screen
        .getAllByRole('checkbox', { checked: false })
        .some((el) => el.getAttribute('name') === 'made_with_ai')
    ).toBe(true);
  });

  it('shows Paid partnership only on Facebook Login (instagram) and hides it on instagram-standalone', () => {
    const fb = renderSettings({ post_type: 'post' }, 'instagram');
    const paidLabel = screen.getByText(zh.label_paid_partnership);
    expect(paidLabel).toBeTruthy();
    fireEvent.click(paidLabel);
    expect(fb.form().getValues('paid_partnership')).toBe(true);
    expect(fb.form().getValues('made_with_ai')).toBeFalsy();

    cleanup();

    renderSettings({ post_type: 'post' }, 'instagram-standalone');
    expect(screen.queryByText(zh.label_paid_partnership)).toBeNull();
  });

  it('sets audio volume slider min=1 and keeps original video volume slider min=0', () => {
    const Harness = () => {
      const current = useForm({
        defaultValues: {
          audio: {
            id: 'track-1',
            title: 'Track',
            audio_volume: 50,
            video_volume: 0,
          },
        },
      });
      return (
        <FormProvider {...current}>
          <InstagramAudioSelector name="audio" label="Audio" onChange={vi.fn()} />
        </FormProvider>
      );
    };

    render(<Harness />);
    const sliders = screen.getAllByRole('slider') as HTMLInputElement[];
    expect(sliders).toHaveLength(2);
    expect(sliders[0].min).toBe('1');
    expect(sliders[1].min).toBe('0');
  });
});
