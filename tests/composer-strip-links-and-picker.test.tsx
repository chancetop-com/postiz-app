// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { AddEditModal } from '@gitroom/frontend/components/new-launch/add.edit.modal';
import { CalendarContext } from '@gitroom/frontend/components/launches/calendar.context';
import { CalendarItem } from '@gitroom/frontend/components/launches/calendar';
import { InformationComponent } from '@gitroom/frontend/components/launches/information.component';
import { PicksSocialsComponent } from '@gitroom/frontend/components/new-launch/picks.socials.component';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { ExistingDataContextProvider } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import { ModalManagerInner } from '@gitroom/frontend/components/layout/new-modal';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';

vi.mock('@copilotkit/react-core', () => ({
  useCopilotAction: () => {},
  useCopilotReadable: () => {},
}));
vi.mock('@copilotkit/react-ui', () => ({ CopilotPopup: () => null }));
vi.mock('@copilotkit/react-textarea', () => ({ CopilotTextarea: () => null }));

function makeXChannel(
  id: string,
  name: string,
  overrides: Partial<Integrations> = {}
): Integrations {
  return {
    id,
    name,
    identifier: 'x',
    type: 'social',
    picture: '/no-picture.jpg',
    editor: 'normal',
    inBetweenSteps: false,
    disabled: false,
    refreshNeeded: false,
    stripLinks: true,
    display: `@${id}`,
    changeProfilePicture: false,
    changeNickName: false,
    additionalSettings: '[]',
    time: [],
    ...overrides,
  };
}

function mockComposerApi(channels: Integrations[]) {
  const shortlinkChecks: string[][] = [];
  const submissions: any[] = [];
  vi.stubGlobal('fetch', async (path: string, options: RequestInit = {}) => {
    const method = options.method ?? 'GET';
    if (method === 'GET' && path === '/settings/shortlink') {
      return Response.json({ shortlink: 'YES' });
    }
    if (method === 'GET' && path === '/signatures/default') {
      return Response.json({});
    }
    if (method === 'GET' && path.startsWith('/integrations/')) {
      return Response.json({ internalPlugs: [] });
    }
    if (method === 'GET' && path.startsWith('/automations')) {
      return Response.json([]);
    }
    if (method === 'POST' && path === '/posts/should-shortlink') {
      const body = JSON.parse(String(options.body));
      shortlinkChecks.push(body.messages);
      return Response.json({ ask: body.messages.length > 0 });
    }
    if (method === 'POST' && path === '/posts/valid') {
      const body = JSON.parse(String(options.body));
      return Response.json(
        body.posts.map((post: any) => {
          const ch = channels.find((c) => c.id === post.integration.id)!;
          return {
            id: ch.id,
            name: ch.name,
            identifier: ch.identifier,
            valid: true,
            errors: true,
            settingsError: '',
            emptyContent: false,
            tooLong: false,
            maximumCharacters: 280,
          };
        }),
        { status: 201 }
      );
    }
    if (method === 'POST' && path === '/posts') {
      const body = JSON.parse(String(options.body));
      submissions.push(body);
      return Response.json(
        body.posts.map((post: any) => ({
          postId: `saved-${post.integration.id}`,
          integration: post.integration.id,
        })),
        { status: 201 }
      );
    }
    return Response.json({});
  });
  return { shortlinkChecks, submissions };
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  useLaunchStore.setState(useLaunchStore.getInitialState());
});

afterEach(() => {
  cleanup();
  useLaunchStore.setState(useLaunchStore.getInitialState());
  vi.unstubAllGlobals();
});

describe('Per-channel link stripping for X articles and ordinary posts', () => {
  it('warns and skips shortlink check for ordinary X posts, and toggles warning live when switching post_type', async () => {
    const xChannel = makeXChannel('x-1', 'X Primary');
    const { shortlinkChecks, submissions } = mockComposerApi([xChannel]);

    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <AddEditModal
          allIntegrations={[xChannel]}
          integrations={[xChannel]}
          date={dayjs().add(1, 'day')}
          onlyValues={[{ content: 'Read https://example.com/a', image: [] }]}
          mutate={() => {}}
          reopenModal={() => {}}
        />
        <ModalManagerInner />
      </SWRConfig>
    );

    fireEvent.click(await screen.findByTitle('X Primary'));

    await waitFor(() =>
      expect(
        screen.getAllByText(/Links will be removed from: X Primary/).length
      ).toBeGreaterThan(0)
    );

    const settingsContainer = document.querySelector<HTMLElement>(
      '#social-settings [data-id="x-1"]'
    )!;
    const postTypeSelect = within(settingsContainer).getByDisplayValue(
      'Post'
    ) as HTMLSelectElement;

    // Switching to article hides the warning; switching back restores it
    fireEvent.change(postTypeSelect, { target: { value: 'article' } });
    await waitFor(() =>
      expect(screen.queryByText(/Links will be removed from/)).toBeNull()
    );
    fireEvent.change(postTypeSelect, { target: { value: 'post' } });
    await waitFor(() =>
      expect(
        screen.getAllByText(/Links will be removed from: X Primary/).length
      ).toBeGreaterThan(0)
    );

    // Saving as ordinary post excludes its message from /posts/should-shortlink
    fireEvent.click(
      screen.getAllByRole('button', { name: /add to calendar/i }).at(-1)!
    );
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(shortlinkChecks[0]).toEqual([]);
    expect(submissions[0].shortLink).toBe(false);
  });

  it('clears the warning and sends X article content to /posts/should-shortlink when saving an article', async () => {
    const xChannel = makeXChannel('x-1', 'X Primary');
    const { shortlinkChecks, submissions } = mockComposerApi([xChannel]);

    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <AddEditModal
          allIntegrations={[xChannel]}
          integrations={[xChannel]}
          date={dayjs().add(1, 'day')}
          onlyValues={[{ content: 'Read https://example.com/a', image: [] }]}
          mutate={() => {}}
          reopenModal={() => {}}
        />
        <ModalManagerInner />
      </SWRConfig>
    );

    fireEvent.click(await screen.findByTitle('X Primary'));
    await waitFor(() =>
      expect(
        screen.getAllByText(/Links will be removed from: X Primary/).length
      ).toBeGreaterThan(0)
    );

    const settingsContainer = document.querySelector<HTMLElement>(
      '#social-settings [data-id="x-1"]'
    )!;
    const postTypeSelect = within(settingsContainer).getByDisplayValue(
      'Post'
    ) as HTMLSelectElement;
    fireEvent.change(postTypeSelect, { target: { value: 'article' } });

    await waitFor(() =>
      expect(screen.queryByText(/Links will be removed from/)).toBeNull()
    );

    fireEvent.click(
      screen.getAllByRole('button', { name: /add to calendar/i }).at(-1)!
    );
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(shortlinkChecks[0]).toEqual(['<p>Read https://example.com/a</p>']);
    expect(submissions[0].shortLink).toBe(true);
  });

  it('tracks per-channel stripLinks independently across two X channels and preserves settings when opening an existing X article', async () => {
    const xArticle = makeXChannel('x-article', 'X Article');
    const xOrdinary = makeXChannel('x-post', 'X Ordinary');
    const channels = [xArticle, xOrdinary];
    const { shortlinkChecks, submissions } = mockComposerApi(channels);
    const date = dayjs().add(1, 'day');
    const shared = [
      {
        content: '<p>See https://example.com/article</p>',
        image: [],
        delay: 0,
      },
    ];

    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <ExistingDataContextProvider
          value={{
            integration: 'x-article',
            group: 'grp-1',
            settings: { post_type: 'article', article_title: 'Deep Dive' },
            draftEditor: { overridesShared: false, shared },
            posts: [
              {
                id: 'p-1',
                content: '<p>See https://example.com/article</p>',
                publishDate: date.toISOString(),
                state: 'DRAFT',
                image: [],
              },
            ],
            siblings: [
              {
                integration: 'x-post',
                group: 'grp-2',
                settings: { post_type: 'post' },
                draftEditor: { overridesShared: false, shared },
                posts: [
                  {
                    id: 'p-2',
                    content: '<p>See https://example.com/article</p>',
                    publishDate: date.toISOString(),
                    state: 'DRAFT',
                    image: [],
                  },
                ],
              },
            ],
          }}
        >
          <AddEditModal
            allIntegrations={channels}
            integrations={channels}
            date={date}
            mutate={() => {}}
            reopenModal={() => {}}
          />
          <ModalManagerInner />
        </ExistingDataContextProvider>
      </SWRConfig>
    );

    // Existing post opens focused on the X Article channel: no link removal warning
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'X Ordinary' })
      ).toBeTruthy()
    );
    expect(screen.queryByText(/Links will be removed from/)).toBeNull();

    // Switch to X Ordinary tab: shows warning for X Ordinary
    fireEvent.click(screen.getByRole('button', { name: 'X Ordinary' }));
    await waitFor(() =>
      expect(
        screen.getAllByText(/Links will be removed from: X Ordinary/).length
      ).toBeGreaterThan(0)
    );

    // Switch to Shared content (global) tab: only the ordinary X channel warns
    fireEvent.click(screen.getByRole('button', { name: 'Shared content' }));
    await waitFor(() => {
      const warnings = screen.getAllByText(
        /Links will be removed from: X Ordinary/
      );
      expect(warnings.length).toBeGreaterThan(0);
      for (const el of warnings) {
        expect(el.textContent).not.toContain('X Article');
      }
    });

    // Save both channels: only X Article's message is sent to /posts/should-shortlink
    fireEvent.click(
      screen.getAllByRole('button', { name: /schedule/i }).at(-1)!
    );
    await screen.findByText('Choose the channels to schedule.');
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Schedule' }).at(-1)!
    );
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(shortlinkChecks[0]).toEqual(['<p>See https://example.com/article</p>']);
  });

  it('falls back to integration.stripLinks in InformationComponent when store stripLinks has no entry for the channel', () => {
    const channel = makeXChannel('x-fallback', 'Fallback Channel', {
      stripLinks: true,
    });
    useLaunchStore.setState({
      integrations: [channel],
      selectedIntegrations: [{ integration: channel, settings: {} }],
      current: 'global',
      stripLinks: {},
    });

    const { rerender } = render(
      <InformationComponent
        chars={{ 'x-fallback': 280 }}
        totalChars={28}
        totalAllowedChars={280}
        isPicture={false}
        text="Visit https://example.com/x"
      />
    );

    expect(
      screen.getByText(/Links will be removed from: Fallback Channel/)
    ).toBeTruthy();

    // Also verify non-global fallback when store stripLinks lacks the id
    useLaunchStore.setState({ current: 'x-fallback', stripLinks: {} });
    rerender(
      <InformationComponent
        chars={{ 'x-fallback': 280 }}
        totalChars={28}
        totalAllowedChars={280}
        isPicture={false}
        text="Visit https://example.com/x"
      />
    );
    expect(
      screen.getByText(/Links will be removed from: Fallback Channel/)
    ).toBeTruthy();
  });

  it('falls back to integration.stripLinks in ManageModal shortlink filtering when store stripLinks is empty', async () => {
    const xChannel = makeXChannel('x-1', 'X Primary', { stripLinks: true });
    const xKeep = makeXChannel('x-2', 'X NoStrip', { stripLinks: false });
    const channels = [xChannel, xKeep];
    const { shortlinkChecks, submissions } = mockComposerApi(channels);

    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <AddEditModal
          allIntegrations={channels}
          integrations={channels}
          date={dayjs().add(1, 'day')}
          onlyValues={[{ content: 'Visit https://example.com/fallback', image: [] }]}
          mutate={() => {}}
          reopenModal={() => {}}
        />
        <ModalManagerInner />
      </SWRConfig>
    );

    fireEvent.click(await screen.findByTitle('X Primary'));
    fireEvent.click(await screen.findByTitle('X NoStrip'));
    await waitFor(() =>
      expect(Object.keys(useLaunchStore.getState().stripLinks)).toHaveLength(2)
    );

    // Clear store stripLinks to simulate missing per-channel record
    act(() => {
      useLaunchStore.setState({ stripLinks: {} });
    });

    fireEvent.click(
      screen.getAllByRole('button', { name: /add to calendar/i }).at(-1)!
    );
    await waitFor(() => expect(submissions).toHaveLength(1));
    // Only X NoStrip (integration.stripLinks=false) survives fallback filter
    expect(shortlinkChecks[0]).toEqual([
      '<p>Visit https://example.com/fallback</p>',
    ]);
  });
});

describe('Channel selection, saved templates and reconnect errors', () => {
  const healthy = makeXChannel('healthy', 'Healthy Channel', {
    identifier: 'x',
    refreshNeeded: false,
  });
  const reconnectNeeded = makeXChannel('reconnect', 'Needs Reconnect', {
    identifier: 'instagram',
    refreshNeeded: true,
  });

  it.each([true, false])(
    'keeps unavailable rows only when saving the original Set (editing=%s)',
    async (editing) => {
      const channels = [healthy, reconnectNeeded];
      const { submissions } = mockComposerApi(channels);
      const save = vi.fn();
      const hidden = {
        integration: { id: reconnectNeeded.id },
        value: [{ content: 'Private Instagram copy', image: [] }],
        settings: {
          made_with_ai: true,
          collaborators: [{ label: 'partner' }],
          location: { id: 'place-1' },
        },
      };
      const visible = {
        integration: { id: healthy.id },
        value: [{ content: 'Visible X copy', image: [] }],
        settings: { post_type: 'post' },
      };
      render(
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
          <AddEditModal
            allIntegrations={channels}
            integrations={channels}
            date={dayjs().add(1, 'day')}
            set={{ posts: [hidden, visible] }}
            addEditSets={editing ? save : undefined}
            mutate={() => {}}
            reopenModal={() => {}}
          />
          <ModalManagerInner />
        </SWRConfig>
      );
      const button = editing ? /save set/i : /add to calendar/i;
      const buttons = await screen.findAllByRole('button', { name: button });
      fireEvent.click(buttons.at(-1)!);
      await waitFor(() => expect(editing ? save.mock.calls : submissions).toHaveLength(1));
      const payload = editing ? save.mock.calls[0][0] : submissions[0];
      expect(payload.posts.map((post: any) => post.integration.id)).toEqual(
        editing ? [reconnectNeeded.id, healthy.id] : [healthy.id]
      );
      if (editing) expect(payload.posts[0]).toEqual(hidden);
      expect(payload.posts.at(-1).value[0].content).toContain('Visible X copy');
    }
  );

  it('applies the picker rules to presets and bulk customer selection', async () => {
    const customer = { id: 'team-a', name: 'Team A' };
    const channels = [
      { ...healthy, customer },
      { ...reconnectNeeded, customer },
      makeXChannel('disabled', 'Disabled', { disabled: true, customer }),
      makeXChannel('partial', 'Connecting', { inBetweenSteps: true, customer }),
      makeXChannel('other', 'Other', { customer: { id: 'team-b', name: 'Team B' } }),
    ];
    mockComposerApi(channels);
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <AddEditModal
          allIntegrations={channels}
          integrations={channels}
          date={dayjs().add(1, 'day')}
          selectedChannels={['other', 'reconnect', 'disabled', 'partial']}
          mutate={() => {}}
          reopenModal={() => {}}
        />
        <ModalManagerInner />
      </SWRConfig>
    );
    const selected = () =>
      useLaunchStore.getState().selectedIntegrations.map((s) => s.integration.id);
    await waitFor(() => expect(selected()).toEqual(['other']));
    fireEvent.click(document.querySelector('[data-tooltip-content="Select Customer"]')!);
    fireEvent.click(await screen.findByText('Team A'));
    await waitFor(() => expect(selected()).toEqual(['healthy']));
  });

  it.each([false, true])(
    'keeps only the original channel on an unlocked edit even if it needs reconnection (list=%s)',
    (list) => {
      useLaunchStore.setState({
        integrations: [healthy, reconnectNeeded],
        selectedIntegrations: [],
      });

      // Existing-post edit retains the refreshNeeded channel in both views
      render(
        <ExistingDataContextProvider
          value={{ integration: 'reconnect', siblings: [] }}
        >
          <PicksSocialsComponent list={list} />
        </ExistingDataContextProvider>
      );

      if (list) {
        expect(screen.getByText('Needs Reconnect')).toBeTruthy();
        expect(screen.queryByText('Healthy Channel')).toBeNull();
      } else {
        expect(screen.getByTitle('Needs Reconnect')).toBeTruthy();
        expect(screen.queryByTitle('Healthy Channel')).toBeNull();
      }
    }
  );

  it('displays stopped-post server reason on CalendarItem via existing post.error tooltip field', () => {
    const reason =
      'Instagram channel "Acme IG" needs to be reconnected before posting.';
    const { container } = render(
      <DndProvider backend={HTML5Backend}>
        <CalendarContext.Provider
          value={{ integrations: [], reloadCalendarView: () => {} } as any}
        >
          <CalendarItem
            date={dayjs()}
            isBeforeNow={false}
            editPost={() => {}}
            duplicatePost={() => {}}
            deletePost={() => {}}
            statistics={() => {}}
            openPost={() => {}}
            integrations={[]}
            state="ERROR"
            display="week"
            post={{
              id: 'post-err-1',
              content: '<p>Stopped post</p>',
              state: 'ERROR',
              error: reason,
              publishDate: new Date().toISOString(),
              group: 'grp-err',
              tags: [],
              integration: {
                id: 'ig-1',
                name: 'Acme IG',
                providerIdentifier: 'instagram',
                picture: '/no-picture.jpg',
              },
            } as any}
          />
        </CalendarContext.Provider>
      </DndProvider>
    );

    const badge = container.querySelector('[data-tooltip-id="tooltip"]');
    expect(badge?.getAttribute('data-tooltip-content')).toBe(reason);
  });
});
