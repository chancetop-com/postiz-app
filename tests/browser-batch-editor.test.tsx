// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ModalManagerInner } from '@gitroom/frontend/components/layout/new-modal';
import { DatePickerPanel } from '@gitroom/frontend/components/launches/helpers/date.picker';
import {
  fromUtc,
  setUserTimezone,
} from '@gitroom/frontend/components/layout/set.timezone';
import { AddEditModal } from '@gitroom/frontend/components/new-launch/add.edit.modal';
import { ExistingDataContextProvider } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import {
  channelValues,
  useLaunchStore,
} from '@gitroom/frontend/components/new-launch/store';

vi.mock('@copilotkit/react-core', () => ({
  useCopilotAction: () => {},
  useCopilotReadable: () => {},
}));
vi.mock('@copilotkit/react-ui', () => ({ CopilotPopup: () => null }));
vi.mock('@copilotkit/react-textarea', () => ({ CopilotTextarea: () => null }));

const privacyFor = (accountId: string) =>
  within(
    document.querySelector<HTMLElement>(
      `#social-settings [data-id="${accountId}"]`
    )!
  ).getByLabelText('Privacy') as HTMLSelectElement;

function mockEditorApi(
  channels: { id: string; name: string; identifier: string }[]
) {
  const submissions: any[] = [];
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    const method = options.method ?? 'GET';
    if (method === 'GET' && path === '/settings/shortlink')
      return Response.json({ shortlink: 'NO' });
    if (
      method === 'GET' &&
      channels.some(
        ({ identifier }) =>
          path === '/integrations/' + identifier + '/internal-plugs'
      )
    )
      return Response.json({ internalPlugs: [] });
    if (method === 'POST' && path === '/posts/should-shortlink')
      return Response.json({ ask: false });
    if (method === 'POST' && (path === '/posts/valid' || path === '/posts')) {
      const request = JSON.parse(String(options.body));
      const targets: typeof channels = request.posts.map(
        (post: { integration: { id: string } }) => {
          const channel = channels.find(({ id }) => id === post.integration.id);
          if (!channel)
            throw new Error('Unknown test channel: ' + post.integration.id);
          return channel;
        }
      );
      if (path === '/posts/valid') {
        return Response.json(
          targets.map(({ id, name, identifier }) => ({
            id,
            name,
            identifier,
            valid: true,
            errors: true,
            settingsError: '',
            emptyContent: false,
            tooLong: false,
            maximumCharacters: 100000,
          })),
          { status: 201 }
        );
      }
      submissions.push(request);
      return Response.json(
        targets.map(({ id }) => ({
          postId: 'saved-' + id,
          integration: id,
        })),
        { status: 201 }
      );
    }
    return Response.json({ message: 'Unknown editor route' }, { status: 404 });
  });
  return submissions;
}

function editorChannel(
  id: string,
  identifier: string,
  name: string,
  supportsComments: boolean
) {
  return {
    id,
    name,
    identifier,
    supportsComments,
    browserPublishing: identifier.startsWith('browser-'),
    picture: '/no-picture.jpg',
    editor: 'normal' as const,
    inBetweenSteps: false,
    display: name,
    type: 'social',
    changeProfilePicture: false,
    changeNickName: false,
    additionalSettings: '[]',
    time: [],
  };
}

const webChannel = editorChannel('web', 'browser-rednote', 'Rednote', false);
const apiChannel = editorChannel('api', 'bluesky', 'Bluesky', true);
const addSharedComment = () =>
  screen.queryAllByText(/^Add comment (?:\/|or) post$/i);

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  useLaunchStore.setState(useLaunchStore.getInitialState());
  vi.unstubAllGlobals();
});

it.each(['schedule', 'draft'])(
  'sends shared follow-ups only to the supported channel on %s',
  async (type) => {
    const channels = [webChannel, apiChannel];
    const submissions = mockEditorApi(channels);
    const image = [{ id: 'photo', path: '/photo.jpg' }];
    render(
      <AddEditModal
        allIntegrations={channels}
        integrations={channels}
        date={dayjs().add(1, 'day')}
        onlyValues={[
          { content: 'Main post', image },
          { content: 'First reply', image: [] },
          { content: 'Second reply', image: [] },
        ]}
        mutate={() => {}}
        reopenModal={() => {}}
      />
    );
    fireEvent.click(await screen.findByTitle('Rednote · Browser publishing'));
    await waitFor(() => expect(addSharedComment()).toHaveLength(0));
    const bluesky = screen.getByTitle('Bluesky');
    fireEvent.click(bluesky);
    await waitFor(() => expect(addSharedComment().length).toBeGreaterThan(0));
    fireEvent.click(bluesky);
    await waitFor(() => expect(addSharedComment()).toHaveLength(0));
    fireEvent.click(bluesky);
    await waitFor(() => expect(addSharedComment().length).toBeGreaterThan(0));

    const action = type === 'draft' ? /save as draft/i : /add to calendar/i;
    fireEvent.click(screen.getAllByRole('button', { name: action }).at(-1)!);
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(submissions[0].type).toBe(type);
    const [web, api] = submissions[0].posts;
    expect(web.integration.id).toBe('web');
    expect(web.value).toHaveLength(1);
    expect(web.value[0]).toMatchObject({
      content: '<p>Main post</p>',
      image: [{ id: 'photo', path: '/photo.jpg' }],
    });
    expect(api.integration.id).toBe('api');
    expect(api.value.map((row: { content: string }) => row.content)).toEqual([
      '<p>Main post</p>',
      '<p>First reply</p>',
      '<p>Second reply</p>',
    ]);
  }
);

it.each(['legacy', 'inherited', 'customized'])(
  'restores a mixed draft with a %s Bluesky sibling and keeps its saved IDs',
  async (mode) => {
    const channels = [webChannel, apiChannel];
    const submissions = mockEditorApi(channels);
    const date = dayjs().add(1, 'day');
    const shared = ['Main', 'Old reply'].map((text) => ({
      content: '<p>' + text + '</p>',
      image: [],
      delay: 0,
    }));
    const saved = (id: string, index: number) => ({
      ...shared[index],
      id,
      publishDate: date.toISOString(),
      state: 'DRAFT',
    });
    render(
      <ExistingDataContextProvider
        value={{
          integration: 'web',
          group: 'web-group',
          settings: {},
          posts: [saved('web-main', 0)],
          draftEditor: { overridesShared: false, shared },
          siblings: [
            {
              integration: 'api',
              group: 'api-group',
              settings: {},
              posts: [saved('api-main', 0), saved('api-reply', 1)],
              ...(mode !== 'legacy' && {
                draftEditor: { overridesShared: mode === 'customized', shared },
              }),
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
    );
    fireEvent.click(await screen.findByLabelText('Shared content'));
    await waitFor(() =>
      expect(addSharedComment().length > 0).toBe(mode !== 'customized')
    );
    if (mode !== 'customized') {
      act(() =>
        useLaunchStore.getState().setGlobalValueText(1, '<p>Edited reply</p>')
      );
    }
    fireEvent.click(
      screen.getAllByRole('button', { name: /save as draft/i }).at(-1)!
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Just update the post details',
      })
    );
    await waitFor(() => expect(submissions).toHaveLength(1));
    const [web, api] = submissions[0].posts;
    expect(web.value.map((row: { id: string }) => row.id)).toEqual([
      'web-main',
    ]);
    expect(api.draftEditor.overridesShared).toBe(mode === 'customized');
    expect(api.value).toMatchObject([
      { id: 'api-main', content: '<p>Main</p>' },
      {
        id: 'api-reply',
        content:
          mode === 'customized' ? '<p>Old reply</p>' : '<p>Edited reply</p>',
      },
    ]);
  }
);

it.each([
  ['inherited', false],
  ['customized', false],
  ['inherited', true],
  ['customized', true],
] as const)(
  'preserves reply IDs after a middle insertion (%s, undo=%s) when the Web sibling is gone',
  async (mode, undo) => {
    const submissions = mockEditorApi([apiChannel]);
    const date = dayjs().add(1, 'day');
    const shared = ['Main', 'Original reply'].map((text) => ({
      content: '<p>' + text + '</p>',
      image: [],
      delay: 0,
    }));
    const posts = shared.map((row, i) => ({
      ...row,
      id: 'stored-' + i,
      state: 'DRAFT',
      publishDate: date.toISOString(),
    }));
    render(
      <ExistingDataContextProvider
        value={{
          integration: apiChannel.id,
          group: 'survivor',
          settings: {},
          posts,
          draftEditor: { shared, overridesShared: mode === 'customized' },
        }}
      >
        <AddEditModal
          allIntegrations={[apiChannel]}
          integrations={[apiChannel]}
          date={date}
          mutate={() => {}}
          reopenModal={() => {}}
        />
      </ExistingDataContextProvider>
    );
    const tab = await screen.findByLabelText('Shared content');
    if (mode === 'inherited') fireEvent.click(tab);
    const inserted = [
      { id: 'new-editor-id', content: '<p>Inserted</p>', delay: 0, media: [] },
    ];
    act(() => {
      const state = useLaunchStore.getState();
      if (mode === 'inherited') {
        state.addGlobalValue(0, inserted);
        if (undo) state.deleteGlobalValue(1);
      } else {
        state.addInternalValue(0, apiChannel.id, inserted);
        if (undo) state.deleteInternalValue(apiChannel.id, 1);
      }
    });
    fireEvent.click(
      screen.getAllByRole('button', { name: /save as draft/i }).at(-1)!
    );
    await waitFor(() => expect(submissions).toHaveLength(1));
    const [api] = submissions[0].posts;
    expect(api.draftEditor.overridesShared).toBe(mode === 'customized');
    expect(api.value.map((row: { id?: string }) => row.id)).toEqual(
      undo ? ['stored-0', 'stored-1'] : ['stored-0', undefined, 'stored-1']
    );
  }
);

it.each([false, true])(
  'keeps every saved row when updating a legacy Pinterest draft (mixed=%s)',
  async (mixed) => {
    const pin = editorChannel('pin', 'pinterest', 'Pinterest', false);
    const channels = mixed ? [pin, webChannel, apiChannel] : [pin];
    const submissions = mockEditorApi(channels);
    const date = dayjs().add(1, 'day');
    const posts = ['Main', 'Remember this'].map((text, i) => ({
      id: 'pin-' + i,
      content: '<p>' + text + '</p>',
      image: [],
      delay: 0,
      state: 'DRAFT',
      publishDate: date.toISOString(),
    }));
    render(
      <ExistingDataContextProvider
        value={{
          integration: pin.id,
          group: 'g',
          settings: {},
          posts,
          siblings: mixed
            ? [
                {
                  integration: webChannel.id,
                  group: 'web-g',
                  settings: {},
                  posts: posts.map((row) => ({ ...row, id: 'web-' + row.id })),
                  draftEditor: {
                    overridesShared: false,
                    shared: posts.map(({ content, image, delay }) => ({
                      content,
                      image,
                      delay,
                    })),
                  },
                },
                {
                  integration: apiChannel.id,
                  group: 'api-g',
                  settings: {},
                  posts: posts.map((row) => ({ ...row, id: 'api-' + row.id })),
                },
              ]
            : [],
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
    );
    if (mixed) {
      fireEvent.click(await screen.findByLabelText('Shared content'));
      await waitFor(() => expect(addSharedComment().length).toBeGreaterThan(0));
      act(() => {
        const state = useLaunchStore.getState();
        state.setGlobalValueText(1, '<p>Edited reply</p>');
        state.addGlobalValue(0, [
          { id: 'inserted', content: '<p>New reply</p>', delay: 0, media: [] },
        ]);
      });
    }
    fireEvent.click(
      (await screen.findAllByRole('button', { name: /save as draft/i })).at(-1)!
    );
    if (mixed)
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Just update the post details',
        })
      );
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(submissions[0].type).toBe('draft');
    expect(submissions[0].posts[0].value).toMatchObject(
      posts.map(({ id, content }) => ({ id, content }))
    );
    if (mixed) {
      const channelRows = (id: string) =>
        submissions[0].posts.find((p: any) => p.integration.id === id).value;
      expect(channelRows(webChannel.id)).toHaveLength(1);
      expect(channelRows(apiChannel.id)).toMatchObject([
        { content: '<p>Main</p>' },
        { content: '<p>New reply</p>' },
        { id: 'api-pin-1', content: '<p>Edited reply</p>' },
      ]);
    }
  }
);

it.each(['draft', 'schedule'])(
  'sends only the root to Web and WordPress on %s',
  async (type) => {
    const wordpress = editorChannel('wp', 'wordpress', 'WordPress', false);
    const channels = [webChannel, wordpress];
    const submissions = mockEditorApi(channels);
    render(
      <AddEditModal
        allIntegrations={channels}
        integrations={channels}
        date={dayjs().add(1, 'day')}
        onlyValues={[{ content: 'Main' }, { content: 'Shared reply' }]}
        mutate={() => {}}
        reopenModal={() => {}}
      />
    );
    fireEvent.click(await screen.findByTitle('Rednote · Browser publishing'));
    fireEvent.click(screen.getByTitle('WordPress'));
    await waitFor(() => expect(addSharedComment()).toHaveLength(0));
    const action = type === 'draft' ? /save as draft/i : /add to calendar/i;
    fireEvent.click(screen.getAllByRole('button', { name: action }).at(-1)!);
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(
      submissions[0].posts.map((p: { value: unknown[] }) => p.value.length)
    ).toEqual([1, 1]);
  }
);

it('reopens two named TikTok accounts and lets the author change their shared content or customize one', async () => {
  const date = dayjs().add(1, 'day');
  const clip = { id: 'video', path: '/campaign.mp4' };
  const shared = [{ content: 'Shared copy', delay: 0, image: [clip] }];
  const channels = ['Renamed Studio · TikTok', 'Shop · TikTok'].map(
    (name, i) => ({
      id: 'account-' + i,
      name,
      identifier: 'browser-tiktok',
      browserPublishing: true,
      picture: '/no-picture.jpg',
      editor: 'normal',
    })
  ) as any;
  mockEditorApi(channels);
  const existing = channels.map((channel: any, index: number) => ({
    integration: channel.id,
    group: 'group-' + index,
    settings: index ? { privacy: 'friends' } : {},
    draftEditor: { overridesShared: !!index, shared },
    posts: [
      {
        id: 'post-' + index,
        state: 'DRAFT',
        publishDate: date.toISOString(),
        content: index ? 'Shop copy' : 'Shared copy',
        delay: 0,
        image: [clip],
      },
    ],
  }));
  render(
    <ExistingDataContextProvider
      value={{ ...existing[0], siblings: [existing[1]] }}
    >
      <AddEditModal
        allIntegrations={channels}
        integrations={channels}
        date={date}
        mutate={() => {}}
        reopenModal={() => {}}
      />
    </ExistingDataContextProvider>
  );
  const sharedTab = await screen.findByLabelText('Shared content');
  fireEvent.click(sharedTab);
  await waitFor(() =>
    expect(
      document.querySelector('[contenteditable="true"]')?.textContent
    ).toContain('Shared copy')
  );
  fireEvent.click(screen.getByLabelText('Shop · TikTok'));
  await waitFor(() =>
    expect(
      document.querySelector('[contenteditable="true"]')?.textContent
    ).toContain('Shop copy')
  );
  expect(privacyFor('account-1').value).toBe('friends');
  fireEvent.click(screen.getByLabelText('Renamed Studio · TikTok'));
  fireEvent.click(await screen.findByText('Edit content'));
  await waitFor(() =>
    expect(
      document.querySelector('[contenteditable="true"]')?.textContent
    ).toContain('Shared copy')
  );
});

it.each([true, false])(
  'keeps both copies when reopening a mixed Set after reconnect (hidden first=%s)',
  async (hiddenFirst) => {
    const instagram = editorChannel('ig', 'instagram', 'Instagram', false);
    const channels = [instagram, webChannel];
    const submissions = mockEditorApi(channels);
    const original = [{
      content: '<p>Original text</p>',
      image: [{ id: 'photo', path: '/photo.jpg' }],
      delay: 0,
    }];
    const ordered = hiddenFirst ? channels : [webChannel, instagram];
    const posts = ordered.map(({ id }) => ({
      integration: { id },
      value: original,
      settings: {},
      draftEditor: { shared: original, overridesShared: false },
    }));
    const save = vi.fn();
    const open = (rows: typeof posts, editing: boolean) => {
      const available = [{ ...instagram, refreshNeeded: editing }, webChannel];
      return render(
        <AddEditModal
          allIntegrations={available}
          integrations={available}
          date={dayjs().add(1, 'day')}
          set={{ posts: rows }}
          addEditSets={editing ? save : undefined}
          mutate={() => {}}
          reopenModal={() => {}}
        />
      );
    };

    const editor = open(posts, true);
    const saveButtons = await screen.findAllByRole('button', { name: /save set/i });
    act(() => useLaunchStore.getState().setGlobalValueText(0, '<p>New text</p>'));
    fireEvent.click(saveButtons.at(-1)!);
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    const saved = save.mock.calls[0][0].posts;
    const copy = (rows: any[], id: string) =>
      rows.find((row) => row.integration.id === id).value[0].content;
    expect(copy(saved, 'ig')).toContain('Original text');
    expect(copy(saved, 'web')).toContain('New text');
    editor.unmount();

    open(saved, false);
    const submit = await screen.findAllByRole('button', { name: /add to calendar/i });
    fireEvent.click(submit.at(-1)!);
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(copy(submissions[0].posts, 'ig')).toContain('Original text');
    expect(copy(submissions[0].posts, 'web')).toContain('New text');
  }
);

it.each(['draft', 'set'])(
  'restores Instagram Alt from a %s while continuing to inherit shared text',
  async (source) => {
    const date = dayjs().add(1, 'day');
    const channel = {
      id: 'ig',
      name: 'Studio · Instagram',
      identifier: 'browser-instagram',
      browserPublishing: true,
      picture: '/no-picture.jpg',
      editor: 'normal',
    } as any;
    mockEditorApi([channel]);
    const image = { id: 'image', path: '/image.png', alt: 'Shared' };
    const shared = [{ content: 'Caption', delay: 0, image: [image, image] }];
    const settings = { title: 'Caption', altText: ['First', 'Second'] };
    const modal = (
      <AddEditModal
        allIntegrations={[channel]}
        integrations={[channel]}
        date={date}
        mutate={() => {}}
        reopenModal={() => {}}
        set={
          source === 'set'
            ? {
                posts: [
                  { integration: { id: channel.id }, settings, value: shared },
                ],
              }
            : undefined
        }
      />
    );
    render(
      source === 'set' ? (
        modal
      ) : (
        <ExistingDataContextProvider
          value={{
            integration: channel.id,
            group: 'group-ig',
            settings,
            draftEditor: { overridesShared: false, shared },
            posts: [
              {
                ...shared[0],
                content: 'Saved with a short URL',
                id: 'post-ig',
                state: 'DRAFT',
                publishDate: date.toISOString(),
              },
            ],
          }}
        >
          {modal}
        </ExistingDataContextProvider>
      )
    );
    await waitFor(() =>
      expect(useLaunchStore.getState().global[0]?.media).toHaveLength(2)
    );
    act(() =>
      useLaunchStore
        .getState()
        .setGlobalValueText(0, '<p>Updated shared copy</p>')
    );
    const state = useLaunchStore.getState();
    const effective = channelValues(state.global, channel.id);
    expect(state.internal).toHaveLength(0);
    expect(effective[0].content).toBe('<p>Updated shared copy</p>');
    expect(state.selectedIntegrations[0].settings).toEqual({
      title: 'Caption',
    });
    expect(effective[0].media).toMatchObject([
      { ...image, alt: 'First' },
      { ...image, alt: 'Second' },
    ]);
    expect(state.global[0].media).toMatchObject([image, image]);
    expect(screen.queryByLabelText('Alt text for image 1')).toBeNull();
    if (source === 'set') {
      act(() => state.addOrRemoveSelectedIntegration(channel, {}));
      expect(useLaunchStore.getState().selectedIntegrations).toHaveLength(0);
      expect(useLaunchStore.getState().global[0].content).toBe(
        '<p>Updated shared copy</p>'
      );
    }
  }
);

it('submits shared media and per-account drafts using both selected profile IDs', async () => {
  const channels = ['Studio · TikTok', 'Shop · TikTok'].map((name, index) => ({
    id: 'profile-channel-' + index,
    name,
    identifier: 'browser-tiktok',
    browserPublishing: true,
    picture: '/no-picture.jpg',
    editor: 'normal',
  })) as any;
  const submissions = mockEditorApi(channels);
  const image = [{ id: 'clip', path: '/campaign.mp4' }];
  render(
    <AddEditModal
      allIntegrations={channels}
      integrations={channels}
      date={dayjs().add(1, 'day')}
      onlyValues={[{ content: 'Campaign copy', image }]}
      mutate={() => {}}
      reopenModal={() => {}}
    />
  );
  for (const channel of channels) {
    fireEvent.click(
      await screen.findByTitle(channel.name + ' · Browser publishing')
    );
  }
  fireEvent.click(screen.getByLabelText(channels[1].name));
  fireEvent.change(privacyFor(channels[1].id), {
    target: { value: 'friends' },
  });
  fireEvent.click(await screen.findByText('Edit content'));
  fireEvent.click(
    screen.getAllByRole('button', { name: /save as draft/i }).at(-1)!
  );
  await waitFor(() => expect(submissions).toHaveLength(1));
  expect(submissions[0].posts[0].settings).not.toHaveProperty('privacy');
  expect(submissions[0]).toMatchObject({
    type: 'draft',
    posts: [
      {
        integration: { id: channels[0].id },
        value: [
          {
            content: '<p>Campaign copy</p>',
            image: [{ id: 'clip', path: '/campaign.mp4' }],
          },
        ],
        draftEditor: { overridesShared: false },
      },
      {
        integration: { id: channels[1].id },
        settings: { privacy: 'friends' },
        value: [
          {
            content: '<p>Campaign copy</p>',
            image: [{ id: 'clip', path: '/campaign.mp4' }],
          },
        ],
        draftEditor: {
          overridesShared: true,
          shared: [
            {
              content: '<p>Campaign copy</p>',
              image: [{ id: 'clip', path: '/campaign.mp4' }],
            },
          ],
        },
      },
    ],
  });
});

it.each([1, 2])(
  'preserves the exact API schedule when editing privacy for %i scheduled accounts',
  async (count) => {
    const instants = ['2038-05-11T10:00:00.750Z', '2038-05-12T00:01:59.375Z'];
    const channels = ['Studio', 'Shop'].slice(0, count).map((name, index) => ({
      id: 'scheduled-' + index,
      name,
      identifier: 'browser-tiktok',
      browserPublishing: true,
      picture: '/no-picture.jpg',
      editor: 'normal',
    })) as any;
    const submissions = mockEditorApi(channels);
    const existing = channels.map((c: any, i: number) => ({
      integration: c.id,
      group: 'g' + i,
      settings: {},
      posts: [
        {
          id: 'p' + i,
          state: 'QUEUE',
          publishDate: instants[i],
          content: 'Stored API copy',
          delay: 0,
          image: [{ id: 'clip', path: '/campaign.mp4' }],
        },
      ],
    }));
    setUserTimezone('America/New_York');
    try {
      render(
        <ExistingDataContextProvider
          value={{ ...existing[0], siblings: existing.slice(1) }}
        >
          <AddEditModal
            allIntegrations={channels}
            integrations={channels}
            date={fromUtc(instants[0])}
            mutate={() => {}}
            reopenModal={() => {}}
          />
          <ModalManagerInner />
        </ExistingDataContextProvider>
      );
      await waitFor(() => expect(privacyFor(channels[0].id)).toBeTruthy());
      fireEvent.change(privacyFor(channels[0].id), {
        target: { value: 'friends' },
      });
      fireEvent.click(
        screen.getAllByRole('button', { name: /^update$/i }).at(-1)!
      );
      if (count === 2)
        fireEvent.click(
          await screen.findByRole('button', {
            name: 'Just update the post details',
          })
        );
      await waitFor(() => expect(submissions).toHaveLength(1));
      expect(submissions[0].date).toBe(instants[0]);
      expect(
        submissions[0].posts.map((p: any) => p.date || submissions[0].date)
      ).toEqual(instants.slice(0, count));
      expect(submissions[0].posts[0].settings.privacy).toBe('friends');
    } finally {
      setUserTimezone(null);
    }
  }
);

it('retains sub-minute precision on a minute picker round trip and applies an intentional change', () => {
  setUserTimezone('Asia/Shanghai');
  try {
    const date = fromUtc('2038-05-11T10:00:00.750Z');
    const changed = vi.fn();
    const ui = render(<DatePickerPanel date={date} onChange={changed} sheet />);
    const minute = ui.container.querySelectorAll('input')[1];
    for (const value of ['00', '12']) {
      fireEvent.focus(minute);
      fireEvent.change(minute, { target: { value } });
      fireEvent.blur(minute);
    }
    expect(changed.mock.calls.map(([d]) => d.toISOString())).toEqual([
      '2038-05-11T10:00:00.750Z',
      '2038-05-11T10:12:00.750Z',
    ]);
  } finally {
    setUserTimezone(null);
  }
});

it.each([
  [
    'first 01:15',
    '2027-11-07T05:15:45.750Z',
    'minute',
    '16',
    '2027-11-07T05:16:45.750Z',
  ],
  [
    'second 01:15',
    '2027-11-07T06:15:45.750Z',
    'minute',
    '16',
    '2027-11-07T06:16:45.750Z',
  ],
  [
    'after the fall transition',
    '2027-11-07T05:15:45.750Z',
    'hour',
    '02',
    '2027-11-07T07:15:45.750Z',
  ],
  [
    'day after the fall transition',
    '2027-11-07T05:15:45.750Z',
    'day',
    '8',
    '2027-11-08T06:15:45.750Z',
  ],
  [
    'skipped spring hour',
    '2027-03-14T06:15:45.750Z',
    'hour',
    '02',
    '2027-03-14T07:15:45.750Z',
  ],
])(
  'edits the New York picker at the %s',
  (_case, before, field, value, after) => {
    setUserTimezone('America/New_York');
    try {
      const changed = vi.fn();
      const ui = render(
        <DatePickerPanel date={fromUtc(before)} onChange={changed} sheet />
      );
      if (field === 'day') {
        fireEvent.click(screen.getByText(value, { selector: 'button' }));
      } else {
        const control =
          ui.container.querySelectorAll('input')[field === 'minute' ? 1 : 0];
        fireEvent.focus(control);
        fireEvent.change(control, { target: { value } });
        fireEvent.blur(control);
      }
      expect(changed.mock.calls.map(([d]) => d.toISOString())).toEqual([after]);
    } finally {
      setUserTimezone(null);
    }
  }
);

it('preserves the newly replaced attachment after opening and saving an inherited SAU draft', async () => {
  const channels = [webChannel, apiChannel];
  const submissions = mockEditorApi(channels);
  const date = dayjs().add(1, 'day');
  const oldMedia = { id: 'before', path: '/before.jpg' };
  const newMedia = { id: 'after', path: '/after.jpg' };
  const shared = [{ content: '<p>Main</p>', image: [oldMedia], delay: 0 }];
  const row = {
    ...shared[0],
    id: 'web-main',
    image: [newMedia],
    state: 'DRAFT',
    publishDate: date.toISOString(),
  };
  render(
    <ExistingDataContextProvider
      value={{
        integration: 'web',
        group: 'web-group',
        settings: {},
        posts: [row],
        draftEditor: { overridesShared: false, shared },
        siblings: [
          {
            integration: 'api',
            group: 'api-group',
            settings: {},
            posts: [{ ...row, id: 'api-main', image: [oldMedia] }],
            draftEditor: { overridesShared: false, shared },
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
  );
  fireEvent.click(
    (await screen.findAllByRole('button', { name: /save as draft/i })).at(-1)!
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Just update the post details' })
  );
  await waitFor(() => expect(submissions).toHaveLength(1));
  const selected = submissions[0].posts;
  expect(
    selected.find((p) => p.integration.id === 'web').value[0].image
  ).toEqual([{ id: 'after', path: '/after.jpg' }]);
  expect(
    selected.find((p) => p.integration.id === 'api').value[0].image
  ).toEqual([{ id: 'before', path: '/before.jpg' }]);
});
