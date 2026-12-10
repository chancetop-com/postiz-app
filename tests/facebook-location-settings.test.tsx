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
} from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import { SWRConfig } from 'swr';

/**
 * Ticket01: Facebook Feed Location through manual Page ID entry.
 *
 * The Facebook settings expose a Location control that mirrors Instagram's
 * manual mode: it always opens in manual entry, accepts a numeric Page ID and
 * an optional display name, never looks the Page up, and stores exactly one
 * location selection.
 */

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

// No provider function may be called from manual entry - any attempt to reach
// the API is observed here.
const request = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));

const valueRef = vi.hoisted(() => ({ current: [] as any[] }));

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
        value: valueRef.current,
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

  const view = render(<Harness />, {
    wrapper: ({ children }) => (
      <SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>
    ),
  });

  return {
    form: () => form!,
    changeChannel: (id: string) => {
      integrationRef.current = { ...integrationRef.current, id };
      view.rerender(<Harness />);
    },
  };
};

const openLocationPicker = () =>
  fireEvent.click(screen.getByText('Add location'));
const pageIdInput = () =>
  screen.getByPlaceholderText(
    'Facebook Page ID (e.g. 102938475610293)'
  ) as HTMLInputElement;
const displayNameInput = () =>
  screen.getByPlaceholderText('Display name (optional)') as HTMLInputElement;
const locationValue = (form: ReturnType<typeof useForm>) =>
  form.getValues('location');

const savedPlace = {
  id: '153817204635459',
  name: 'Empire State Building',
  address: '20 W 34th St, New York, NY',
};

beforeEach(() => {
  request.mockReset();
  valueRef.current = [];
  integrationRef.current = { identifier: 'facebook', id: 'channel-1' };
});

afterEach(() => {
  cleanup();
});

describe('Facebook Location setting', () => {
  it('shows the shared Facebook Page ID lookup guide in manual entry', () => {
    renderSettings();

    openLocationPicker();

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
  });

  it('opens in manual entry every time and never looks up Page metadata', () => {
    const settings = renderSettings();

    openLocationPicker();

    expect(pageIdInput()).toBeTruthy();
    expect(displayNameInput()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();

    fireEvent.change(pageIdInput(), {
      target: { value: '153817204635459 ' },
    });
    fireEvent.change(displayNameInput(), {
      target: { value: ' Empire State Building ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(request).not.toHaveBeenCalled();
    expect(locationValue(settings.form())).toEqual({
      id: '153817204635459',
      name: 'Empire State Building',
    });
    expect(screen.getByText('Empire State Building')).toBeTruthy();
    expect(screen.getByText('ID: 153817204635459')).toBeTruthy();

    fireEvent.click(screen.getByText('X'));
    openLocationPicker();

    expect(pageIdInput()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('applies a Page ID on Enter and displays the ID when no name is given', () => {
    const settings = renderSettings();

    openLocationPicker();
    const idInput = pageIdInput();
    fireEvent.change(idInput, { target: { value: '102938475610293' } });
    fireEvent.keyDown(idInput, { key: 'Enter', code: 'Enter' });

    expect(locationValue(settings.form())).toEqual({
      id: '102938475610293',
      name: '102938475610293',
    });
    expect(screen.getByText('102938475610293')).toBeTruthy();
    expect(screen.getByText('Facebook Page ID')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('submits the manual entry from the display name input', () => {
    const settings = renderSettings();

    openLocationPicker();
    fireEvent.change(pageIdInput(), { target: { value: '153817204635459' } });
    const nameInput = displayNameInput();
    fireEvent.change(nameInput, {
      target: { value: 'Empire State Building' },
    });
    fireEvent.keyDown(nameInput, { key: 'Enter', code: 'Enter' });

    expect(locationValue(settings.form())).toEqual({
      id: '153817204635459',
      name: 'Empire State Building',
    });
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric Page ID locally and blocks submitting it', () => {
    const settings = renderSettings();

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
    expect(locationValue(settings.form())).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it('ignores Enter while composing with an IME', () => {
    const settings = renderSettings();

    openLocationPicker();
    const idInput = pageIdInput();
    fireEvent.change(idInput, { target: { value: '153817204635459' } });
    fireEvent.keyDown(idInput, {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
    });

    expect(locationValue(settings.form())).toBeUndefined();
  });

  it('discards a typed entry on Cancel and reopens in manual entry', () => {
    const settings = renderSettings();

    openLocationPicker();
    fireEvent.change(pageIdInput(), { target: { value: '153817204635459' } });
    fireEvent.change(displayNameInput(), { target: { value: 'Temp Place' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(locationValue(settings.form())).toBeUndefined();

    openLocationPicker();
    expect(pageIdInput().value).toBe('');
    expect(displayNameInput().value).toBe('');
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('removes the saved selection and keeps its display metadata in the form', () => {
    const settings = renderSettings({
      post_type: 'post',
      location: savedPlace,
    });

    expect(screen.getByText('Empire State Building')).toBeTruthy();
    expect(screen.getByText('20 W 34th St, New York, NY')).toBeTruthy();

    fireEvent.click(screen.getByText('X'));

    expect(locationValue(settings.form())).toBeUndefined();
    expect(screen.getByText('Add location')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('renders a location loaded after mount, e.g. from a draft', () => {
    const settings = renderSettings();

    expect(screen.queryByText('Empire State Building')).toBeNull();

    act(() => {
      settings.form().setValue('location', savedPlace);
    });

    expect(screen.getByText('Empire State Building')).toBeTruthy();
    expect(screen.getByText('20 W 34th St, New York, NY')).toBeTruthy();
  });
  const searchPages = (reply: (channelId: string, query: string) => unknown) =>
    request.mockImplementation(async (url, init) => {
      const { name, id, data } = JSON.parse(String(init?.body));
      if (url !== '/integrations/function' || name !== 'searchPages') {
        throw new Error('Unexpected provider function request');
      }
      return Response.json(reply(id, data.q));
    });

  const openLocationSearch = () => {
    openLocationPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  };
  const searchInput = () =>
    screen.getByPlaceholderText('Search location') as HTMLInputElement;

  it('switches between manual entry and search in both directions', () => {
    renderSettings();

    openLocationPicker();
    expect(
      screen
        .getByRole('button', { name: 'Enter Location ID' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(pageIdInput()).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(searchInput()).toBeTruthy();
    expect(screen.queryByPlaceholderText('Display name (optional)')).toBeNull();
    expect(
      screen
        .getByRole('button', { name: 'Search' })
        .getAttribute('aria-pressed')
    ).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Enter Location ID' }));
    expect(pageIdInput()).toBeTruthy();
    expect(screen.queryByPlaceholderText('Search location')).toBeNull();
    expect(
      screen
        .getByRole('button', { name: 'Enter Location ID' })
        .getAttribute('aria-pressed')
    ).toBe('true');
  });

  it('stores a searched Page with the same Location shape as manual entry', async () => {
    searchPages(() => ({
      status: 'ok',
      data: [
        {
          id: 'page-1',
          name: 'Coffee Corner',
          username: 'coffeecorner',
          link: 'https://www.facebook.com/coffeecorner',
          address: '2 Side St, Springfield, IL, US',
        },
      ],
    }));

    const settings = renderSettings();
    openLocationSearch();
    fireEvent.change(searchInput(), { target: { value: 'coffee' } });

    await screen.findByText('Coffee Corner');
    fireEvent.click(screen.getByText('Coffee Corner'));

    expect(locationValue(settings.form())).toEqual({
      id: 'page-1',
      name: 'Coffee Corner',
      address: '2 Side St, Springfield, IL, US',
    });
  });

  it('shows identifying information that tells same-name Pages apart', async () => {
    searchPages(() => ({
      status: 'ok',
      data: [
        {
          id: 'page-1',
          name: 'Joe Pizza',
          username: 'joepizza',
          link: 'https://www.facebook.com/joepizza',
          address: '1 Main St, Springfield, IL, US',
        },
        {
          id: 'page-2',
          name: 'Joe Pizza',
          username: 'joepizza-chicago',
          link: 'https://www.facebook.com/joepizza-chicago',
          address: '500 W Madison St, Chicago, IL, US',
        },
      ],
    }));

    renderSettings();
    openLocationSearch();
    fireEvent.change(searchInput(), { target: { value: 'joe pizza' } });

    await screen.findAllByText('Joe Pizza');
    expect(screen.getAllByText('Joe Pizza')).toHaveLength(2);
    expect(screen.getByText('joepizza')).toBeTruthy();
    expect(screen.getByText('joepizza-chicago')).toBeTruthy();
    expect(screen.getByText('1 Main St, Springfield, IL, US')).toBeTruthy();
    expect(screen.getByText('500 W Madison St, Chicago, IL, US')).toBeTruthy();
  });

  it('scopes cached search results to the selected channel', async () => {
    searchPages((channelId) => ({
      status: 'ok',
      data:
        channelId === 'channel-1'
          ? [
              {
                id: 'page-1',
                name: 'Coffee Corner',
                address: '2 Side St, Springfield, IL, US',
              },
            ]
          : [
              {
                id: 'page-2',
                name: 'Second Cafe',
                address: '9 Other Rd, Chicago, IL, US',
              },
            ],
    }));

    const settings = renderSettings();
    openLocationSearch();
    fireEvent.change(searchInput(), { target: { value: 'coffee' } });
    await screen.findByText('Coffee Corner');

    settings.changeChannel('channel-2');

    await screen.findByText('Second Cafe');
    expect(screen.queryByText('Coffee Corner')).toBeNull();
  });

  it('explains missing public Page metadata approval without asking to reconnect', async () => {
    searchPages(() => ({ status: 'no_permission', data: [] }));

    const settings = renderSettings();
    openLocationSearch();
    fireEvent.change(searchInput(), { target: { value: 'coffee' } });

    await screen.findByText(
      /not been approved for Facebook public Page metadata/i
    );
    expect(screen.queryByText(/does not exist/i)).toBeNull();
    expect(screen.queryByText(/reconnect/i)).toBeNull();
    expect(screen.queryByText(/No location found/i)).toBeNull();

    // Manual entry still works while search is unavailable.
    fireEvent.click(screen.getByRole('button', { name: 'Enter Location ID' }));
    fireEvent.change(pageIdInput(), { target: { value: '153817204635459' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(locationValue(settings.form())).toEqual({
      id: '153817204635459',
      name: '153817204635459',
    });
  });

  it('reports a failed search separately from an empty result', async () => {
    request.mockRejectedValue(new TypeError('Failed to fetch'));

    const settings = renderSettings();
    openLocationSearch();
    fireEvent.change(searchInput(), { target: { value: 'coffee' } });

    await screen.findByText(/could not be completed right now/i);
    expect(screen.queryByText(/does not exist/i)).toBeNull();
    expect(screen.queryByText(/reconnect/i)).toBeNull();
    expect(screen.queryByText(/matched this search/i)).toBeNull();
    // Manual entry still works while the search request fails.
    fireEvent.click(screen.getByRole('button', { name: 'Enter Location ID' }));
    fireEvent.change(pageIdInput(), { target: { value: '102938475610293' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(locationValue(settings.form())).toEqual({
      id: '102938475610293',
      name: '102938475610293',
    });
  });

  it('reports a controller failure (false) as a request failure, not an empty result', async () => {
    // The integrations controller turns a thrown non-auth error into the
    // literal `false`; that must not read as "nothing matched".
    searchPages(() => false);

    const settings = renderSettings();
    openLocationSearch();
    fireEvent.change(searchInput(), { target: { value: 'coffee' } });

    await screen.findByText(/could not be completed right now/i);
    expect(
      screen.queryByText(/No Facebook Pages with location data matched/i)
    ).toBeNull();
    expect(screen.queryByText(/does not exist/i)).toBeNull();
  });

  it('reports an empty result without claiming the Page does not exist', async () => {
    searchPages(() => ({ status: 'ok', data: [] }));

    const settings = renderSettings();
    openLocationSearch();
    fireEvent.change(searchInput(), { target: { value: 'nowhere' } });

    await screen.findByText(/matched this search/i);
    expect(screen.queryByText(/does not exist/i)).toBeNull();
    expect(screen.queryByText(/reconnect/i)).toBeNull();
    expect(screen.queryByText(/could not be completed right now/i)).toBeNull();
    // Manual entry still works when nothing matches.
    fireEvent.click(screen.getByRole('button', { name: 'Enter Location ID' }));
    fireEvent.change(pageIdInput(), { target: { value: '153817204635459' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(locationValue(settings.form())).toEqual({
      id: '153817204635459',
      name: '153817204635459',
    });
  });
});

describe('Facebook Story option applicability', () => {
  const photo = [{ id: 'photo-1', path: 'https://cdn.example.com/photo.jpg' }];
  const video = [{ id: 'video-1', path: 'https://cdn.example.com/clip.mp4' }];

  const renderStory = (
    media: any[],
    defaults: Record<string, unknown> = {}
  ) => {
    valueRef.current = [{ content: '', image: media }];
    return renderSettings({ post_type: 'story', ...defaults });
  };

  it('shows Location and AI Disclosure for a photo Story and explains that Collaborators need a video', () => {
    renderStory(photo);

    expect(screen.getByText('Add location')).toBeTruthy();
    expect(screen.getByRole('checkbox')).toBeTruthy();
    expect(screen.queryByText('Collaborators')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add collaborator' })
    ).toBeNull();
    expect(
      screen.getByText(/Collaborators apply only to video Story items/i)
    ).toBeTruthy();
  });

  it('shows AI Disclosure, Location and Collaborators for a video Story', () => {
    renderStory(video);

    expect(screen.getByText('Add location')).toBeTruthy();
    expect(screen.getByRole('checkbox')).toBeTruthy();
    expect(screen.getByText('Collaborators')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Add collaborator' })
    ).toBeTruthy();
  });

  it('shows AI Disclosure, Location and Collaborators for a mixed Story', () => {
    renderStory([...photo, ...video]);

    expect(screen.getByText('Add location')).toBeTruthy();
    expect(screen.getByRole('checkbox')).toBeTruthy();
    expect(screen.getByText('Collaborators')).toBeTruthy();
  });

  it('retains hidden Collaborators values when the Story has no video', () => {
    const saved = [
      { id: '820882001277849', name: 'Coca-Cola (United States)' },
    ];
    const settings = renderStory(photo, { collaborators: saved });

    expect(screen.queryByText('Collaborators')).toBeNull();
    expect(settings.form().getValues('collaborators')).toEqual(saved);

    act(() => {
      settings.form().setValue('post_type', 'reel');
    });

    expect(screen.getByText('Collaborators')).toBeTruthy();
    expect(screen.getByText('Coca-Cola (United States)')).toBeTruthy();
    expect(settings.form().getValues('collaborators')).toEqual(saved);
  });

  it('keeps Location and AI Disclosure on an ordinary post without Collaborators', () => {
    valueRef.current = [{ content: '', image: [] }];
    renderSettings({ post_type: 'post' });

    expect(screen.getByText('Add location')).toBeTruthy();
    expect(screen.getByRole('checkbox')).toBeTruthy();
    expect(screen.queryByText('Collaborators')).toBeNull();
  });
});
