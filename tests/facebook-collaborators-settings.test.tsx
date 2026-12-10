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
 * Ticket04: Facebook Collaborators through manual Page ID entry on a Reel.
 *
 * The selector opens in manual entry, accepts a numeric Page ID with an
 * optional display name, never looks the Page up, has no physical-address
 * requirement and no Instagram-style three-collaborator cap.
 */

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

// Manual entry must never call a provider function or any Page metadata
// endpoint; any attempt to reach the API is observed here.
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
  defaultValues: Record<string, unknown> = { post_type: 'reel' }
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

  return {
    form: () => form!,
    setPostType: (postType: 'post' | 'reel') =>
      act(() => {
        form!.setValue('post_type', postType);
      }),
  };
};

const collaboratorValue = (form: ReturnType<typeof useForm>) =>
  form.getValues('collaborators');

const openAdd = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Add collaborator' }));
const idInput = () =>
  screen.getByPlaceholderText(
    'Collaborator Page ID (e.g.820882001277849)'
  ) as HTMLInputElement;
const nameInput = () =>
  screen.getByPlaceholderText(
    'Collaborator display name (optional)'
  ) as HTMLInputElement;
const addButton = () =>
  screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement;

const addCollaborator = (id: string, name = '') => {
  openAdd();
  fireEvent.change(idInput(), { target: { value: id } });
  if (name) {
    fireEvent.change(nameInput(), { target: { value: name } });
  }
  fireEvent.click(addButton());
};

beforeEach(() => {
  request.mockReset();
  valueRef.current = [];
  integrationRef.current = { identifier: 'facebook', id: 'channel-1' };
});

afterEach(() => {
  cleanup();
});

describe('Facebook Collaborators setting', () => {
  it('opens in manual entry on a Reel and never requests Page metadata', () => {
    const settings = renderSettings();

    expect(screen.getByText('Collaborators')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();

    openAdd();

    expect(idInput()).toBeTruthy();
    expect(nameInput()).toBeTruthy();
    expect(request).not.toHaveBeenCalled();

    fireEvent.change(idInput(), { target: { value: '820882001277849 ' } });
    fireEvent.change(nameInput(), {
      target: { value: ' Coca-Cola (United States) ' },
    });
    fireEvent.click(addButton());

    expect(request).not.toHaveBeenCalled();
    expect(collaboratorValue(settings.form())).toEqual([
      { id: '820882001277849', name: 'Coca-Cola (United States)' },
    ]);
  });

  it('rejects non-numeric Page IDs locally and blocks Enter submit', () => {
    const settings = renderSettings();

    openAdd();
    const id = idInput();

    expect(addButton().disabled).toBe(true);

    fireEvent.change(id, {
      target: { value: 'https://facebook.com/CocaColaUnitedStates' },
    });

    expect(addButton().disabled).toBe(true);
    expect(screen.getByText('Page ID must contain digits only.')).toBeTruthy();

    fireEvent.keyDown(id, { key: 'Enter', code: 'Enter' });
    expect(collaboratorValue(settings.form())).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it('prevents duplicate Page IDs', () => {
    const settings = renderSettings();

    addCollaborator('820882001277849', 'Coca-Cola');
    openAdd();
    fireEvent.change(idInput(), { target: { value: '820882001277849' } });

    expect(addButton().disabled).toBe(true);
    expect(
      screen.getByText('This Page is already in the collaborators list.')
    ).toBeTruthy();

    fireEvent.keyDown(idInput(), { key: 'Enter', code: 'Enter' });
    expect(collaboratorValue(settings.form())).toEqual([
      { id: '820882001277849', name: 'Coca-Cola' },
    ]);
  });

  it('shows the Page ID when no display name is given', () => {
    const settings = renderSettings();

    addCollaborator('11081890741');

    expect(collaboratorValue(settings.form())).toEqual([{ id: '11081890741' }]);
    expect(screen.getByText('11081890741')).toBeTruthy();
  });

  it('supports add and remove for more than three collaborators', () => {
    const settings = renderSettings();
    const ids = ['101', '102', '103', '104'];

    ids.forEach((id) => addCollaborator(id, `Page-${id}`));

    expect(collaboratorValue(settings.form())).toEqual(
      ids.map((id) => ({ id, name: `Page-${id}` }))
    );
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(4);
    expect(screen.queryByText(/max3/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Page-102' }));

    expect(collaboratorValue(settings.form())).toEqual([
      { id: '101', name: 'Page-101' },
      { id: '103', name: 'Page-103' },
      { id: '104', name: 'Page-104' },
    ]);
    expect(screen.queryByText('Page-102')).toBeNull();
  });

  it('discards a typed entry on Cancel and keeps the saved selections', () => {
    const settings = renderSettings();

    addCollaborator('820882001277849', 'Coca-Cola');
    openAdd();
    fireEvent.change(idInput(), { target: { value: '11081890741' } });
    fireEvent.change(nameInput(), { target: { value: 'Disneyland' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(collaboratorValue(settings.form())).toEqual([
      { id: '820882001277849', name: 'Coca-Cola' },
    ]);
    expect(screen.getByText('Coca-Cola')).toBeTruthy();
    expect(screen.queryByText('Disneyland')).toBeNull();

    openAdd();
    expect(idInput().value).toBe('');
    expect(nameInput().value).toBe('');
  });

  it('renders saved collaborators and keeps them through a type switch', () => {
    const saved = [
      { id: '820882001277849', name: 'Coca-Cola (United States)' },
      { id: '11081890741' },
    ];
    const settings = renderSettings({
      post_type: 'reel',
      collaborators: saved,
    });

    expect(screen.getByText('Coca-Cola (United States)')).toBeTruthy();
    expect(screen.getByText('11081890741')).toBeTruthy();

    settings.setPostType('post');
    expect(screen.queryByText('Coca-Cola (United States)')).toBeNull();
    expect(collaboratorValue(settings.form())).toEqual(saved);

    settings.setPostType('reel');
    expect(screen.getByText('Coca-Cola (United States)')).toBeTruthy();
    expect(screen.getByText('11081890741')).toBeTruthy();
    expect(collaboratorValue(settings.form())).toEqual(saved);
  });

  it('renders collaborators loaded after mount, e.g. from a draft', () => {
    const settings = renderSettings();

    expect(screen.queryByText('Coca-Cola (United States)')).toBeNull();

    act(() => {
      settings
        .form()
        .setValue('collaborators', [
          { id: '820882001277849', name: 'Coca-Cola (United States)' },
        ]);
    });

    expect(screen.getByText('Coca-Cola (United States)')).toBeTruthy();

    // A later add appends to the late-loaded draft instead of overwriting it.
    addCollaborator('11081890741', 'Disneyland');
    expect(collaboratorValue(settings.form())).toEqual([
      { id: '820882001277849', name: 'Coca-Cola (United States)' },
      { id: '11081890741', name: 'Disneyland' },
    ]);
  });

  it('does not require a physical address for a collaborator Page', () => {
    renderSettings();

    openAdd();

    expect(screen.getByText(/does not need a physical address/i)).toBeTruthy();
    expect(screen.queryByPlaceholderText(/address/i)).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('shows the verified Ad Library Page ID guide and its limits', () => {
    renderSettings();

    openAdd();

    expect(
      screen.getByText("How to find a collaborator's Facebook Page ID")
    ).toBeTruthy();
    const adLibrary = screen.getByRole('link', {
      name: 'Open Meta Ad Library ↗',
    });
    expect(adLibrary.getAttribute('href')).toBe(
      'https://www.facebook.com/ads/library/'
    );
    expect(adLibrary.getAttribute('target')).toBe('_blank');
    expect(adLibrary.getAttribute('rel')).toBe('noopener noreferrer');

    expect(screen.getByText(/All ads/)).toBeTruthy();
    expect(screen.getByText(/Advertisers/)).toBeTruthy();
    expect(screen.getByText(/Facebook username and region/)).toBeTruthy();
    expect(screen.getAllByText(/view_all_page_id=/).length).toBeGreaterThan(0);

    // Verified Coca-Cola United States example
    expect(
      screen.getByText(/Verified example: Coca-Cola \(United States\)/)
    ).toBeTruthy();
    expect(screen.getByText(/@CocaColaUnitedStates/)).toBeTruthy();
    expect(screen.getByText(/view_all_page_id=820882001277849/)).toBeTruthy();
    const example = screen.getByRole('link', {
      name: 'Open the verified Coca-Cola example ↗',
    });
    expect(example.getAttribute('href')).toBe(
      'https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&search_type=page&view_all_page_id=820882001277849'
    );

    // Page ID vs the ad card's Library ID
    expect(screen.getByText(/not the Library ID/i)).toBeTruthy();

    // Finding a Page does not confirm eligibility, and no invented delegate-ID conversion
    expect(screen.getByText(/does not confirm/i)).toBeTruthy();
    expect(screen.getByText(/delegate Page ID/i)).toBeTruthy();
    expect(screen.getByText(/not confirmed/i)).toBeTruthy();
    expect(screen.getByText(/does not convert/i)).toBeTruthy();
  });

  it('shows Collaborators for a Reel and an ordinary Video only', () => {
    const settings = renderSettings({ post_type: 'post' });
    expect(screen.queryByText('Collaborators')).toBeNull();

    settings.setPostType('story');
    expect(screen.queryByText('Collaborators')).toBeNull();

    settings.setPostType('video');
    expect(screen.getByText('Collaborators')).toBeTruthy();
    expect(
      screen.getByText(/invited to the video right after it is published/i)
    ).toBeTruthy();

    settings.setPostType('reel');
    expect(screen.getByText('Collaborators')).toBeTruthy();
    // The shared note is also used for video Story items, so it must not
    // claim the invitation is for a Reel specifically.
    expect(
     screen.getByText(/invited before the post is published/i)
    ).toBeTruthy();
    expect(screen.queryByText(/invited to the Reel/i)).toBeNull();
  });
});

describe('Facebook Collaborator search', () => {
  const openSearch = () => {
    openAdd();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  };
  const searchInput = () =>
    screen.getByPlaceholderText('Search Facebook Pages') as HTMLInputElement;
  const manualTab = () => screen.getByRole('button', { name: 'Enter Page ID' });
  const searchTab = () => screen.getByRole('button', { name: 'Search' });
  const searchPages = (reply: (channelId: string, query: string) => unknown) =>
    request.mockImplementation(async (url, init) => {
      const { name, id, data } = JSON.parse(String(init?.body));
      if (url !== '/integrations/function' || name !== 'searchPages') {
        throw new Error('Unexpected provider function request');
      }
      return Response.json(reply(id, data.q));
    });
  const selectResult = (text: string) => {
    fireEvent.click(screen.getByText(text));
  };

  it('opens in manual entry and switches between search and manual in both directions', () => {
    renderSettings();

    openAdd();
    expect(manualTab().getAttribute('aria-pressed')).toBe('true');
    expect(idInput()).toBeTruthy();
    expect(screen.queryByPlaceholderText('Search Facebook Pages')).toBeNull();
    expect(request).not.toHaveBeenCalled();

    fireEvent.click(searchTab());
    expect(searchInput()).toBeTruthy();
    expect(
      screen.queryByPlaceholderText(
        'Collaborator Page ID (e.g.820882001277849)'
      )
    ).toBeNull();
    expect(searchTab().getAttribute('aria-pressed')).toBe('true');
    expect(request).not.toHaveBeenCalled();

    fireEvent.click(manualTab());
    expect(idInput()).toBeTruthy();
    expect(screen.queryByPlaceholderText('Search Facebook Pages')).toBeNull();
    expect(manualTab().getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(searchTab());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    openAdd();
    expect(manualTab().getAttribute('aria-pressed')).toBe('true');
    expect(idInput()).toBeTruthy();
  });

  it('requests collaborator results without the location address filter', async () => {
    let payload: any;
    request.mockImplementation(async (url, init) => {
      payload = JSON.parse(String(init?.body));
      return Response.json({
        status: 'ok',
        data: [
          {
            id: 'brand-1',
            name: 'Brand Page',
            username: 'brandpage',
            link: 'https://www.facebook.com/brandpage',
          },
        ],
      });
    });

    renderSettings();
    openSearch();
    fireEvent.change(searchInput(), { target: { value: 'brand' } });

    await screen.findByText('Brand Page');
    expect(payload.name).toBe('searchPages');
    expect(payload.id).toBe('channel-1');
    expect(payload.data).toEqual({ q: 'brand', includeWithoutLocation: true });
  });

  it('adds a searched Page with the same shape as manual entry', async () => {
    searchPages(() => ({
      status: 'ok',
      data: [
        {
          id: 'brand-1',
          name: 'Brand Page',
          username: 'brandpage',
          link: 'https://www.facebook.com/brandpage',
        },
      ],
    }));

    const settings = renderSettings();
    openSearch();
    fireEvent.change(searchInput(), { target: { value: 'brand' } });

    await screen.findByText('Brand Page');
    selectResult('Brand Page');

    expect(collaboratorValue(settings.form())).toEqual([
      { id: 'brand-1', name: 'Brand Page' },
    ]);
    // Display-only identifiers never become part of the setting.
    expect(screen.queryByPlaceholderText('Search Facebook Pages')).toBeNull();
    openAdd();
    expect(manualTab().getAttribute('aria-pressed')).toBe('true');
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
        },
        {
          id: 'page-2',
          name: 'Joe Pizza',
          link: 'https://www.facebook.com/joepizza-chicago',
        },
      ],
    }));

    renderSettings();
    openSearch();
    fireEvent.change(searchInput(), { target: { value: 'joe pizza' } });

    await screen.findAllByText('Joe Pizza');
    expect(screen.getAllByText('Joe Pizza')).toHaveLength(2);
    expect(screen.getByText('joepizza')).toBeTruthy();
    // A username identifies a Page; without one, the Page link does.
    expect(
      screen.getByText('https://www.facebook.com/joepizza-chicago')
    ).toBeTruthy();
  });

  it('does not add a result that is already a collaborator', async () => {
    const settings = renderSettings();
    addCollaborator('820882001277849', 'Coca-Cola');

    searchPages(() => ({
      status: 'ok',
      data: [
        { id: '820882001277849', name: 'Coca-Cola', username: 'cocacola' },
        { id: '11081890741', name: 'Disneyland', username: 'disneyland' },
      ],
    }));

    openSearch();
    fireEvent.change(searchInput(), { target: { value: 'ca' } });

    await screen.findByText('Already added');
    const addedRow = screen
      .getByText('Already added')
      .closest('button') as HTMLButtonElement;
    expect(addedRow.disabled).toBe(true);
    fireEvent.click(addedRow);
    expect(collaboratorValue(settings.form())).toEqual([
      { id: '820882001277849', name: 'Coca-Cola' },
    ]);

    selectResult('Disneyland');
    expect(collaboratorValue(settings.form())).toEqual([
      { id: '820882001277849', name: 'Coca-Cola' },
      { id: '11081890741', name: 'Disneyland' },
    ]);
  });

  it('explains missing public Page metadata approval without asking to reconnect and keeps manual entry usable', async () => {
    searchPages(() => ({ status: 'no_permission', data: [] }));

    const settings = renderSettings();
    openSearch();
    fireEvent.change(searchInput(), { target: { value: 'creator' } });

    await screen.findByText(
      /not been approved for Facebook public Page metadata/i
    );
    expect(screen.queryByText(/does not exist/i)).toBeNull();
    expect(screen.queryByText(/reconnect/i)).toBeNull();
    expect(screen.queryByText(/could not be completed right now/i)).toBeNull();

    fireEvent.click(manualTab());
    fireEvent.change(idInput(), { target: { value: '11081890741' } });
    fireEvent.change(nameInput(), { target: { value: 'Disneyland' } });
    fireEvent.click(addButton());
    expect(collaboratorValue(settings.form())).toEqual([
      { id: '11081890741', name: 'Disneyland' },
    ]);
  });

  it('reports a failed search separately from an empty result', async () => {
    request.mockRejectedValue(new TypeError('Failed to fetch'));

    const settings = renderSettings();
    openSearch();
    fireEvent.change(searchInput(), { target: { value: 'creator' } });

    await screen.findByText(/could not be completed right now/i);
    expect(screen.queryByText(/does not exist/i)).toBeNull();
    expect(screen.queryByText(/reconnect/i)).toBeNull();
    expect(screen.queryByText(/matched this search/i)).toBeNull();

    fireEvent.click(manualTab());
    fireEvent.change(idInput(), { target: { value: '11081890741' } });
    fireEvent.click(addButton());
    expect(collaboratorValue(settings.form())).toEqual([{ id: '11081890741' }]);
  });

  it('reports a controller failure (false) as a request failure, not an empty result', async () => {
    // The integrations controller turns a thrown non-auth error into the
    // literal `false`; that must not read as "nothing matched".
    searchPages(() => false);

    const settings = renderSettings();
    openSearch();
    fireEvent.change(searchInput(), { target: { value: 'creator' } });

    await screen.findByText(/could not be completed right now/i);
    expect(screen.queryByText(/matched this search/i)).toBeNull();
    expect(screen.queryByText(/not been approved/i)).toBeNull();
  });

  it('reports an empty result without claiming the Page does not exist', async () => {
    searchPages(() => ({ status: 'ok', data: [] }));

    const settings = renderSettings();
    openSearch();
    fireEvent.change(searchInput(), { target: { value: 'nowhere' } });

    await screen.findByText(/matched this search/i);
    expect(screen.queryByText(/does not exist/i)).toBeNull();
    expect(screen.queryByText(/reconnect/i)).toBeNull();
    expect(screen.queryByText(/could not be completed right now/i)).toBeNull();

    fireEvent.click(manualTab());
    fireEvent.change(idInput(), { target: { value: '11081890741' } });
    fireEvent.click(addButton());
    expect(collaboratorValue(settings.form())).toEqual([{ id: '11081890741' }]);
  });
});
