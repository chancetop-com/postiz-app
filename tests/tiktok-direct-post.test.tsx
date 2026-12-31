// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import dayjs from 'dayjs';
import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { TikTokPostStatus } from '@gitroom/frontend/components/new-launch/providers/tiktok/tiktok.post.status';
import { ExistingDataContextProvider } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import { AddEditModal } from '@gitroom/frontend/components/new-launch/add.edit.modal';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { creator } from './fixtures/tiktok-creator';

vi.mock('@copilotkit/react-core', () => ({
  useCopilotAction: () => {},
  useCopilotReadable: () => {},
}));
vi.mock('@copilotkit/react-ui', () => ({ CopilotPopup: () => null }));
vi.mock('@copilotkit/react-textarea', () => ({ CopilotTextarea: () => null }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: toast }),
}));

const channel = {
  id: 'tt',
  internalId: 'actor',
  name: 'Studio',
  identifier: 'tiktok',
  editor: 'normal' as const,
  picture: '/no-picture.jpg',
  time: [],
  inBetweenSteps: false,
  display: 'Studio',
  type: 'social',
  changeProfilePicture: false,
  changeNickName: false,
  additionalSettings: '[]',
};

function openEditor(
  permission: (id: string) => unknown = () => ({ creator }),
  media = 'photo.jpg',
  accounts = [channel],
  draftSettings?: Record<string, unknown>
) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const writes: any[] = [];
  const reads = vi.fn(permission);
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    if (path === '/settings/shortlink')
      return Response.json({ shortlink: 'NO' });
    if (path.endsWith('/internal-plugs'))
      return Response.json({ internalPlugs: [] });
    if (path === '/integrations/function') {
      const body = JSON.parse(String(options.body));
      if (
        body.name !== 'creatorInfo' ||
        !accounts.some((c) => c.id === body.id)
      )
        throw Error('Wrong channel query');
      return Response.json(await reads(body.id));
    }
    if (path === '/posts/valid')
      return Response.json(
        accounts.map((c) => ({ ...c, valid: true, errors: true }))
      );
    if (path === '/posts/should-shortlink')
      return Response.json({ ask: false });
    if (path === '/posts') {
      writes.push(JSON.parse(String(options.body)));
      return Response.json([{ postId: 'saved', integration: channel.id }]);
    }
    return Response.json({}, { status: 404 });
  });
  const editor = (
    <AddEditModal
      integrations={accounts}
      allIntegrations={accounts}
      selectedChannels={accounts.map((c) => c.id)}
      date={dayjs().add(1, 'day')}
      onlyValues={[
        { content: 'My caption', image: [{ id: 'media', path: '/' + media }] },
      ]}
      mutate={() => {}}
      reopenModal={() => {}}
    />
  );
  render(
    draftSettings ? (
      <ExistingDataContextProvider
        value={{
          integration: channel.id,
          group: 'group',
          settings: draftSettings,
          posts: [
            {
              id: 'root',
              state: 'DRAFT',
              content: 'Photo description',
              image: [{ id: 'photo', path: '/photo.jpg' }],
              delay: 0,
              publishDate: dayjs().add(1, 'day').toISOString(),
            },
          ],
        }}
      >
        {editor}
      </ExistingDataContextProvider>
    ) : (
      editor
    )
  );
  return { writes, reads };
}

afterEach(() => {
  cleanup();
  useLaunchStore.setState(useLaunchStore.getInitialState());
  vi.unstubAllGlobals();
  toast.mockClear();
  vi.restoreAllMocks();
});

const privacy = () =>
  screen.getByLabelText('Who can see this post?') as HTMLSelectElement;
const choose = (value: string) =>
  fireEvent.change(privacy(), { target: { value } });
const action = (name: RegExp) =>
  screen.getAllByRole('button', { name }).at(-1) as HTMLButtonElement;

it.each([
  ['schedule', /add to calendar/i],
  ['now', /post now/i],
] as const)(
  'requires manual selection, focuses the right account and submits only on another %s click',
  async (type, name) => {
    const { writes, reads } = openEditor(() => ({
      creator: {
        ...creator,
        privacy_level_options: ['SELF_ONLY'],
        comment_disabled: true,
      },
    }));
    await screen.findByText('Test creator');
    expect(privacy().value).toBe('');
    expect([...privacy().options].map((o) => o.value)).toEqual([
      '',
      'SELF_ONLY',
    ]);
    expect(screen.queryByText('Allow Duet')).toBeNull();
    expect(screen.queryByText('Allow Stitch')).toBeNull();
    fireEvent.click(screen.getByText('Allow Comments'));
    expect(action(name).disabled).toBe(false);
    fireEvent.click(action(name));
    await waitFor(() =>
      expect(document.activeElement === privacy()).toBe(true)
    );
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(
      'TikTok (Studio) — Choose who can see this post before publishing.',
      'warning'
    );
    expect(privacy().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Choose who can see this post.')).toBeTruthy();
    choose('SELF_ONLY');
    expect(screen.queryByText('Choose who can see this post.')).toBeNull();
    expect(writes).toHaveLength(0);
    fireEvent.click(action(name));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].type).toBe(type);
    expect(writes[0].posts[0].settings).toMatchObject({
      privacy_level: 'SELF_ONLY',
      audience_for: 'actor',
      comment: false,
      duet: false,
      stitch: false,
    });
    expect(reads).toHaveBeenCalledTimes(1);
  }
);

it('keeps the disclosure combinations, buttons and visible policy links in sync', async () => {
  const { writes } = openEditor();
  await screen.findByText('Test creator');
  expect(screen.getByText('Music Usage Confirmation')).toBeTruthy();
  fireEvent.click(screen.getByText('Disclose commercial content'));
  expect(action(/add to calendar/i).disabled).toBe(true);
  expect(action(/post now/i).disabled).toBe(true);
  expect(action(/save as draft/i).disabled).toBe(false);
  choose('SELF_ONLY');
  fireEvent.click(screen.getByText('Branded content'));
  expect(screen.queryByText('Branded Content Policy')).toBeNull();
  fireEvent.click(screen.getByText('Your brand'));
  expect(action(/post now/i).disabled).toBe(false);
  expect(screen.getByText(/Promotional content/)).toBeTruthy();
  choose('MUTUAL_FOLLOW_FRIENDS');
  fireEvent.click(screen.getByText('Branded content'));
  expect(screen.getByText(/Paid partnership/)).toBeTruthy();
  expect(screen.getByText('Branded Content Policy')).toBeTruthy();
  expect(
    privacy().querySelector<HTMLOptionElement>('[value="SELF_ONLY"]')?.disabled
  ).toBe(true);
  fireEvent.click(screen.getByText('Disclose commercial content'));
  expect(screen.queryByText('Branded Content Policy')).toBeNull();
  fireEvent.click(action(/add to calendar/i));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].posts[0].settings).toMatchObject({
    disclose: false,
    brand_content_toggle: false,
    brand_organic_toggle: false,
  });
});

it('can retry a quota error, requery when leaving Inbox and save an incomplete draft', async () => {
  let failed = true;
  const { writes, reads } = openEditor(() =>
    failed ? { error: 'limited' } : { creator }
  );
  await screen.findByText('Retry');
  expect(action(/post now/i).disabled).toBe(true);
  failed = false;
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByText('Test creator');
  const method = screen.getByLabelText(/Posting method/);
  fireEvent.change(method, { target: { value: 'UPLOAD' } });
  expect(screen.queryByText('Music Usage Confirmation')).toBeNull();
  fireEvent.change(method, { target: { value: 'DIRECT_POST' } });
  await screen.findByText('Test creator');
  expect(reads).toHaveBeenCalledTimes(3);
  fireEvent.click(action(/save as draft/i));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].type).toBe('draft');
  expect(writes[0].posts[0].settings.privacy_level).toBe('');
});

it.each([60, 60.01])(
  'checks real video metadata and enforces interaction permissions at %s s',
  async (duration) => {
    let probe: HTMLMediaElement | undefined;
    vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(
      function (this: HTMLMediaElement) {
        if (this.preload === 'metadata' && this.onloadedmetadata) probe = this;
      }
    );
    const { writes } = openEditor(
      () => ({ creator: { ...creator, stitch_disabled: true } }),
      'clip.mp4'
    );
    await screen.findByText('Test creator');
    expect(screen.getByText(/Video caption \/ title/)).toBeTruthy();
    expect(action(/add to calendar/i).disabled).toBe(true);
    expect(probe).toBeTruthy();
    Object.defineProperty(probe!, 'duration', { value: duration });
    fireEvent.loadedMetadata(probe!);
    const disabled = screen
      .getByText('Allow Stitch')
      .parentElement!.querySelector('[role=checkbox]')!;
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(disabled, { key: 'Enter' });
    fireEvent.click(screen.getByText('Allow Stitch'));
    expect(disabled.getAttribute('aria-checked')).toBe('false');
    expect(action(/post now/i).disabled).toBe(duration > 60);
    if (duration > 60) {
      expect(
        screen.getAllByText(/exceeds the duration limit/).length
      ).toBeGreaterThan(0);
      return;
    }
    choose('SELF_ONLY');
    fireEvent.click(screen.getByText('Allow Duet'));
    fireEvent.click(screen.getByText('Allow Comments'));
    fireEvent.click(action(/show publishing options/i));
    expect(
      action(/show publishing options/i).getAttribute('aria-expanded')
    ).toBe('true');
    fireEvent.click(action(/post now/i));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].posts[0].settings).toMatchObject({
      duet: true,
      comment: true,
      stitch: false,
    });
  }
);

it('keeps two creator queries independent, rechecks returning tabs, and clears a revoked audience', async () => {
  const second = {
    ...channel,
    id: 'tt2',
    internalId: 'actor2',
    name: 'Other studio',
  };
  let finish: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  let restricted = false;
  const { writes } = openEditor(
    (id) =>
      id === second.id
        ? pending
        : {
            creator: {
              ...creator,
              privacy_level_options: restricted
                ? ['SELF_ONLY']
                : ['PUBLIC_TO_EVERYONE'],
            },
          },
    'photo.jpg',
    [channel, second]
  );
  await screen.findByText('Test creator');
  const audience = (id: string) =>
    document.querySelector<HTMLSelectElement>(
      '#social-settings [data-id="' + id + '"] [name=privacy_level]'
    )!;
  expect(audience('tt2').disabled).toBe(true);
  fireEvent.change(audience('tt'), { target: { value: 'PUBLIC_TO_EVERYONE' } });
  await act(async () => {
    finish({
      creator: {
        ...creator,
        creator_nickname: 'Other',
        privacy_level_options: ['SELF_ONLY'],
      },
    });
  });
  await screen.findByText('Other');
  expect(audience('tt2').value).toBe('');
  expect(audience('tt').value).toBe('PUBLIC_TO_EVERYONE');
  act(() => useLaunchStore.getState().setCurrent('tt2'));
  restricted = true;
  act(() => useLaunchStore.getState().setCurrent('tt'));
  await waitFor(() =>
    expect(audience('tt').options[1]?.value).toBe('SELF_ONLY')
  );
  expect(audience('tt').value).toBe('');
  fireEvent.click(action(/post now/i));
  await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
  expect(writes).toHaveLength(0);
});

it('keeps a queued post distinct from a platform-confirmed publication', async () => {
  let state = 'QUEUE';
  let error = 'Could not confirm the post status';
  vi.stubGlobal('fetch', async (path: string) => {
    expect(path).toBe('/posts/receipt');
    return Response.json({
      posts: [
        {
          id: 'receipt',
          state,
          error,
          publishDate: '2020-01-01T00:00:00Z',
          integration: { name: 'Studio' },
        },
      ],
    });
  });
  render(<TikTokPostStatus id="receipt" />);
  await screen.findByText(/Queued or processing/);
  expect(screen.queryByText(/TikTok confirmed publication/)).toBeNull();
  state = 'ERROR';
  fireEvent.click(screen.getByText('Refresh status'));
  await screen.findByText(/Publication unconfirmed/);
  expect(screen.queryByText(/Publishing failed/)).toBeNull();
  cleanup();
  error = JSON.stringify({
    cause: { type: 'bad_body', message: 'internal-only' },
  });
  render(<TikTokPostStatus id="receipt" />);
  await screen.findByText(/Publishing failed/);
  expect(screen.queryByText(/internal-only/)).toBeNull();
  expect(screen.queryByText(/TikTok confirmed publication/)).toBeNull();
  cleanup();
  state = 'PUBLISHED';
  render(<TikTokPostStatus id="receipt" />);
  await screen.findByText(/TikTok confirmed publication/);
  expect(screen.queryByText('Refresh status')).toBeNull();
});

it.each([
  ['actor', 'SELF_ONLY'],
  ['another-actor', ''],
  [undefined, ''],
] as const)(
  'restores only choices made for the same saved account (%s)',
  async (audience_for, expected) => {
    openEditor(undefined, 'photo.jpg', [channel], {
      content_posting_method: 'DIRECT_POST',
      audience_for,
      privacy_level: 'SELF_ONLY',
      comment: true,
      title: 'Original title',
    });
    await screen.findByText('Test creator');
    expect(privacy().value).toBe(expected);
    const comments = screen
      .getByText('Allow Comments')
      .parentElement!.querySelector('[role=checkbox]')!;
    expect(comments.getAttribute('aria-checked')).toBe(String(!!expected));
    expect(screen.getByText('Original title')).toBeTruthy();
    fireEvent.change(document.querySelector('input[name="title"]')!, {
      target: { value: 'New title' },
    });
    await screen.findByText('New title');
  }
);

it('opens the mobile actions with consent, then closes the menu and focuses missing privacy', async () => {
  const { writes } = openEditor();
  await screen.findByText('Test creator');
  const menu = action(/^post$/i);
  fireEvent.click(menu);
  expect(screen.getAllByText('Music Usage Confirmation')).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('button', { name: /post now/i })[0]);
  await waitFor(() => expect(document.activeElement === privacy()).toBe(true));
  expect(screen.getAllByText('Music Usage Confirmation')).toHaveLength(1);
  expect(writes).toHaveLength(0);
  expect(toast).toHaveBeenCalledTimes(1);
});

it('waits to focus the second account until its permissions have reloaded', async () => {
  const second = {
    ...channel,
    id: 'tt2',
    internalId: 'actor2',
    name: 'Second',
  };
  let finish: (result: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  let rechecking = false;
  const { writes } = openEditor(
    (id) => (id === 'tt2' && rechecking ? pending : { creator }),
    'photo.jpg',
    [channel, second]
  );
  await waitFor(() =>
    expect(screen.getAllByText('Test creator')).toHaveLength(2)
  );
  act(() => useLaunchStore.getState().setCurrent('tt'));
  const inputs = screen.getAllByLabelText(
    'Who can see this post?'
  ) as HTMLSelectElement[];
  fireEvent.change(inputs[0], { target: { value: 'SELF_ONLY' } });
  rechecking = true;
  fireEvent.click(action(/post now/i));
  await waitFor(() => expect(inputs[1].disabled).toBe(true));
  await act(async () => finish({ creator }));
  await waitFor(() => expect(document.activeElement === inputs[1]).toBe(true));
  expect(writes).toHaveLength(0);
  expect(toast).toHaveBeenCalledTimes(1);
});
