// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import { SWRConfig } from 'swr';

/**
 * Ticket 12: one Location control in the Instagram settings.
 *
 * Instagram (Facebook Login) displays the Enter Location ID / Search mode
 * switcher, opens in manual Facebook Page ID mode by default, and lets users
 * switch to location search. It is absent for Instagram Standalone, and hidden
 * (but mounted, with its value kept) on a Story.
 */

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

const request = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));

const integrationRef = vi.hoisted(() => ({
  current: { identifier: 'instagram', id: 'channel-1' },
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
import { getProviderSettingsMeta } from '@gitroom/frontend/components/new-launch/providers/high.order.provider';

const SettingsComponent = getProviderSettingsMeta(InstagramSettingsProvider)!
  .SettingsComponent!;

const renderSettings = (
  defaultValues: Record<string, unknown>,
  identifier = 'instagram'
) => {
  integrationRef.current = { identifier, id: 'channel-1' };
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

  const view = render(<Harness />, {
    wrapper: ({ children }) => (
      <SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>
    ),
  });

  return {
    form: () => form!,
    changeChannel: () => {
      integrationRef.current = { ...integrationRef.current, id: 'channel-2' };
      view.rerender(<Harness />);
    },
    setPostType: (postType: 'post' | 'story') =>
      act(() => {
        form!.setValue('post_type', postType);
      }),
  };
};

const hiddenLocation = () => screen.getByText('Location').closest('.invisible');
const openLocationPicker = () =>
  fireEvent.click(screen.getByText('Add location'));
const openLocationSearch = () => {
  openLocationPicker();
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
};
const pageIdInput = () =>
  screen.getByPlaceholderText(
    'Facebook Page ID (e.g. 102938475610293)'
  ) as HTMLInputElement;
const displayNameInput = () =>
  screen.getByPlaceholderText('Display name (optional)') as HTMLInputElement;

const savedPlace = {
  id: '102938475610293',
  name: 'Test Place',
  address: '1 Main St, Springfield, IL, USA',
};

beforeEach(() => {
  request.mockReset();
  request.mockImplementation(async (url, init) => {
    const { name, id, data } = JSON.parse(String(init?.body));
    if (
      url !== '/integrations/function' ||
      init?.method !== 'POST' ||
      name !== 'locationSearch' ||
      data.q !== 'coffee'
    ) {
      throw new Error('Unexpected location search request');
    }
    const places: Record<string, { id: string; name: string; address?: string }[]> = {
      'channel-1': [{ id: 'page-1', name: 'Coffee Corner', address: '2 Side St' }],
      'channel-2': [{ id: 'page-2', name: 'Second Cafe' }],
    };
    return Response.json({ status: 'ok', data: places[id] ?? [] });
  });
});

afterEach(() => {
  cleanup();
  integrationRef.current = { identifier: 'instagram', id: 'channel-1' };
});

describe('Instagram Location setting', () => {
  it('stores the location picked from the search results', async () => {
    const settings = renderSettings({ post_type: 'post' });

    openLocationSearch();
    fireEvent.change(screen.getByPlaceholderText('Search location'), {
      target: { value: 'coffee' },
    });

    await waitFor(
      () => expect(screen.getByText('Coffee Corner')).toBeTruthy(),
      { timeout: 3000 }
    );

    fireEvent.click(screen.getByText('Coffee Corner'));

    expect(settings.form().getValues('location')).toEqual({
      id: 'page-1',
      name: 'Coffee Corner',
      address: '2 Side St',
    });
  });

  it('does not show a manual ID subtitle for a searched location without an address', async () => {
    const settings = renderSettings({ post_type: 'post' });
    settings.changeChannel();

    openLocationSearch();
    fireEvent.change(screen.getByPlaceholderText('Search location'), {
      target: { value: 'coffee' },
    });

    await waitFor(
      () => expect(screen.getByText('Second Cafe')).toBeTruthy(),
      { timeout: 3000 }
    );

    fireEvent.click(screen.getByText('Second Cafe'));

    expect(settings.form().getValues('location')).toEqual({
      id: 'page-2',
      name: 'Second Cafe',
    });
    expect(screen.getByText('Second Cafe')).toBeTruthy();
    expect(screen.queryByText(/ID:/)).toBeNull();
    expect(screen.queryByText('Facebook Page ID')).toBeNull();
  });

  it('refreshes the same search when the active channel changes', async () => {
    const settings = renderSettings({ post_type: 'post' });
    openLocationSearch();
    fireEvent.change(screen.getByPlaceholderText('Search location'), {
      target: { value: 'coffee' },
    });
    await screen.findByText('Coffee Corner');

    settings.changeChannel();

    await screen.findByText('Second Cafe');
    expect(screen.queryByText('Coffee Corner')).toBeNull();
  });

  it('renders a location loaded after mount from the form value', async () => {
    const settings = renderSettings({ post_type: 'post' });

    expect(screen.queryByText('Test Place')).toBeNull();

    act(() => {
      settings.form().setValue('location', savedPlace);
    });

    await waitFor(() => expect(screen.getByText('Test Place')).toBeTruthy());
    expect(screen.getByText('1 Main St, Springfield, IL, USA')).toBeTruthy();
  });

  it('shows the request-failure message when the search fails', async () => {
    request.mockRejectedValue(new TypeError('Failed to fetch'));
    renderSettings({ post_type: 'post' });

    openLocationSearch();
    fireEvent.change(screen.getByPlaceholderText('Search location'), {
      target: { value: 'coffee' },
    });

    await waitFor(
      () =>
        expect(
          screen.getByText(
            'Facebook Page search could not be completed right now. Enter the Location ID manually instead.'
          )
        ).toBeTruthy(),
      { timeout: 3000 }
    );
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Enter Location ID' })
    ).toBeTruthy();
    expect(screen.queryByText('Enter Location ID manually')).toBeNull();
    expect(screen.queryByText(/Use as Location ID/)).toBeNull();
    expect(request).toHaveBeenCalledOnce();
  });

  it('explains missing public Page metadata approval without claiming there is no match', async () => {
    request.mockResolvedValue(
      Response.json({ status: 'no_permission', data: [] })
    );
    renderSettings({ post_type: 'post' });

    openLocationSearch();
    fireEvent.change(screen.getByPlaceholderText('Search location'), {
      target: { value: 'coffee' },
    });

    await waitFor(
      () =>
        expect(
          screen.getByText(
            'Page search is unavailable because this app has not been approved for Facebook public Page metadata access. Enter the Location ID manually instead.'
          )
        ).toBeTruthy(),
      { timeout: 3000 }
    );
    // Manual entry stays available and the copy never claims the Page is missing.
    expect(
      screen.getByRole('button', { name: 'Enter Location ID' })
    ).toBeTruthy();
    expect(screen.queryByText(/No Facebook Pages with location data matched/)).toBeNull();
  });

  it('shows the empty-result message that is distinct from a failure', async () => {
    request.mockResolvedValue(Response.json({ status: 'ok', data: [] }));
    renderSettings({ post_type: 'post' });

    openLocationSearch();
    fireEvent.change(screen.getByPlaceholderText('Search location'), {
      target: { value: 'coffee' },
    });

    await waitFor(
      () =>
        expect(
          screen.getByText(
            'No Facebook Pages with location data matched this search. Enter the Location ID manually instead.'
          )
        ).toBeTruthy(),
      { timeout: 3000 }
    );
    expect(
      screen.queryByText(
        'Facebook Page search could not be completed right now. Enter the Location ID manually instead.'
      )
    ).toBeNull();
  });

  it('does not render the Location control for Instagram Standalone', () => {
    renderSettings({ post_type: 'post' }, 'instagram-standalone');

    expect(screen.queryByText('Location')).toBeNull();
    expect(screen.queryByText('Add location')).toBeNull();
  });

  it('restores the control and the selected value when switching back from Story', () => {
    const settings = renderSettings({
      post_type: 'post',
      location: savedPlace,
    });

    expect(hiddenLocation()).toBeNull();

    settings.setPostType('story');
    expect(hiddenLocation()).not.toBeNull();
    expect(settings.form().getValues('location')).toEqual(savedPlace);

    settings.setPostType('post');
    expect(hiddenLocation()).toBeNull();
    expect(screen.getByText('Test Place')).toBeTruthy();
    expect(settings.form().getValues('location')).toEqual(savedPlace);
  });

  it('opens in manual Facebook Page ID mode by default with Enter Location ID first and the ID guide', () => {
    const settings = renderSettings({ post_type: 'post' });

    openLocationPicker();

    const manualTab = screen.getByRole('button', {
      name: 'Enter Location ID',
    });
    const searchTab = screen.getByRole('button', { name: 'Search' });
    expect(
      Boolean(
        manualTab.compareDocumentPosition(searchTab) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
    expect(manualTab.getAttribute('aria-pressed')).toBe('true');
    expect(searchTab.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByPlaceholderText('Search location')).toBeNull();

    expect(screen.getByText('How to find a Facebook Page ID')).toBeTruthy();
    const adLibraryLink = screen.getByRole('link', {
      name: 'Open Meta Ad Library ↗',
    });
    expect(adLibraryLink.getAttribute('href')).toBe(
      'https://www.facebook.com/ads/library/'
    );
    expect(adLibraryLink.getAttribute('target')).toBe('_blank');
    expect(adLibraryLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByText(/physical address/i)).toBeTruthy();
    expect(screen.getByText(/view_all_page_id=/)).toBeTruthy();
    expect(
      screen.getByText(/Meta Business Suite → Settings → Accounts → Pages/)
    ).toBeTruthy();

    const idInput = pageIdInput();
    const nameInput = displayNameInput();
    const applyButton = screen.getByRole('button', { name: 'Apply' });

    expect((applyButton as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(idInput, { target: { value: '   ' } });
    expect((applyButton as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(idInput, { target: { value: ' 102938475610293 ' } });
    expect((applyButton as HTMLButtonElement).disabled).toBe(false);

    fireEvent.change(nameInput, { target: { value: ' Flagship Store ' } });
    fireEvent.click(applyButton);

    expect(request).not.toHaveBeenCalled();
    expect(settings.form().getValues('location')).toEqual({
      id: '102938475610293',
      name: 'Flagship Store',
    });
    expect(screen.getByText('Flagship Store')).toBeTruthy();
    expect(screen.getByText('ID: 102938475610293')).toBeTruthy();
  });

  it('applies a manual Facebook Page ID on Enter and shows Facebook Page ID subtitle when name is omitted', () => {
    const settings = renderSettings({ post_type: 'post' });

    openLocationPicker();

    const idInput = pageIdInput();
    fireEvent.change(idInput, { target: { value: '1234567890' } });
    fireEvent.keyDown(idInput, { key: 'Enter', code: 'Enter' });

    expect(settings.form().getValues('location')).toEqual({
      id: '1234567890',
      name: '1234567890',
    });
    expect(screen.getByText('1234567890')).toBeTruthy();
    expect(screen.getByText('Facebook Page ID')).toBeTruthy();
  });

  it('shows ID subtitle even when explicit display name matches the Page ID', () => {
    const settings = renderSettings({ post_type: 'post' });

    openLocationPicker();
    fireEvent.change(pageIdInput(), { target: { value: '1234567890' } });
    fireEvent.change(displayNameInput(), { target: { value: '1234567890' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(settings.form().getValues('location')).toEqual({
      id: '1234567890',
      name: '1234567890',
    });
    expect(screen.getByText('ID: 1234567890')).toBeTruthy();
    expect(screen.queryByText('Facebook Page ID')).toBeNull();
  });

  it('submits manual Location ID when pressing Enter in the display name input', () => {
    const settings = renderSettings({ post_type: 'post' });

    openLocationPicker();
    fireEvent.change(pageIdInput(), { target: { value: '153817204635459' } });
    const nameInput = displayNameInput();
    fireEvent.change(nameInput, {
      target: { value: 'Empire State Building' },
    });
    fireEvent.keyDown(nameInput, { key: 'Enter', code: 'Enter' });

    expect(settings.form().getValues('location')).toEqual({
      id: '153817204635459',
      name: 'Empire State Building',
    });
    expect(screen.getByText('Empire State Building')).toBeTruthy();
    expect(screen.getByText('ID: 153817204635459')).toBeTruthy();
  });

  it('rejects non-numeric manual Location IDs with inline validation and blocks Enter submit', () => {
    const settings = renderSettings({ post_type: 'post' });

    openLocationPicker();

    const idInput = pageIdInput();
    const applyButton = screen.getByRole('button', {
      name: 'Apply',
    }) as HTMLButtonElement;

    fireEvent.change(idInput, {
      target: { value: 'https://facebook.com/place' },
    });

    expect(applyButton.disabled).toBe(true);
    expect(
      screen.getByText(
        'Location ID must contain digits only (e.g. 102938475610293).'
      )
    ).toBeTruthy();

    fireEvent.keyDown(idInput, { key: 'Enter', code: 'Enter' });
    expect(settings.form().getValues('location')).toBeUndefined();
  });

  it('ignores Enter while composing with an IME or when Safari fires keyCode 229', () => {
    const settings = renderSettings({ post_type: 'post' });

    openLocationPicker();
    const idInput = pageIdInput();
    fireEvent.change(idInput, { target: { value: '153817204635459' } });

    fireEvent.keyDown(idInput, {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
    });
    expect(settings.form().getValues('location')).toBeUndefined();

    const nameInput = displayNameInput();
    fireEvent.change(nameInput, {
      target: { value: 'Empire State Building' },
    });
    fireEvent.keyDown(nameInput, {
      key: 'Enter',
      code: 'Enter',
      keyCode: 229,
    });
    expect(settings.form().getValues('location')).toBeUndefined();

    fireEvent.keyDown(nameInput, { key: 'Enter', code: 'Enter' });
    expect(settings.form().getValues('location')).toEqual({
      id: '153817204635459',
      name: 'Empire State Building',
    });
  });

  it('resets manual inputs on Cancel and returns to default manual mode after cancelling search', async () => {
    renderSettings({ post_type: 'post' });

    openLocationPicker();
    fireEvent.change(pageIdInput(), { target: { value: '153817204635459' } });
    fireEvent.change(displayNameInput(), { target: { value: 'Temp Place' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    openLocationPicker();
    expect(pageIdInput().value).toBe('');
    expect(displayNameInput().value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.change(screen.getByPlaceholderText('Search location'), {
      target: { value: 'coffee' },
    });

    await screen.findByText('Coffee Corner');
    expect(request).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    openLocationPicker();

    expect(
      screen
        .getByRole('button', { name: 'Enter Location ID' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(request).toHaveBeenCalledOnce();
  });
});
