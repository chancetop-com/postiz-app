// @vitest-environment jsdom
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

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback?: string) => fallback || _key,
}));

const showToast = vi.fn();
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: showToast }),
}));

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({
    telegramBotName: 'legacy_fallback_bot',
    isGeneral: false,
    extensionId: '',
    backendUrl: '',
  }),
}));

vi.mock('copy-to-clipboard', () => ({
  default: vi.fn(),
}));

const providerFuncGet = vi.fn();
vi.mock(
  '@gitroom/frontend/components/launches/helpers/use.custom.provider.function',
  () => ({
    useCustomProviderFunction: () => ({ get: providerFuncGet }),
  })
);

import { ExistingDataContextProvider } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import { PicksSocialsComponent } from '@gitroom/frontend/components/new-launch/picks.socials.component';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { TelegramProvider } from '@gitroom/frontend/components/launches/web3/providers/telegram.provider';
import { InstagramAudioSelector } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.audio';
import { TikTokMusicSelector } from '@gitroom/frontend/components/new-launch/providers/tiktok/tiktok.music';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';

const makeChannel = (
  overrides: Partial<Integrations> & { id: string; name: string }
): Integrations => ({
  identifier: 'instagram',
  type: 'social',
  picture: '/avatar.png',
  inBetweenSteps: false,
  disabled: false,
  refreshNeeded: false,
  editor: 'normal',
  display: '@acct',
  time: [],
  changeProfilePicture: false,
  changeNickName: false,
  ...overrides,
});

beforeEach(() => {
  window.sessionStorage.clear();
  window.sessionStorage.setItem('auth', 'jwt-token');
  window.sessionStorage.setItem('showorg', 'org-1');
  showToast.mockReset();
  providerFuncGet.mockReset();
  useLaunchStore.setState({
    integrations: [],
    selectedIntegrations: [],
    locked: false,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Picker refreshNeeded visibility', () => {
  const healthy = makeChannel({
    id: 'ch-healthy',
    name: 'Healthy Channel',
    identifier: 'x',
  });
  const needsReconnect = makeChannel({
    id: 'ch-reconnect',
    name: 'Reconnect Needed Channel',
    identifier: 'instagram',
    refreshNeeded: true,
  });
  const siblingHealthy = makeChannel({
    id: 'ch-sibling',
    name: 'Sibling Channel',
    identifier: 'facebook',
  });

  it.each([false, true])(
    'excludes refreshNeeded channels from new-post selection (list=%s) and leaves picker empty when sole channel needs reconnection',
    (list) => {
      useLaunchStore.setState({
        integrations: [healthy, needsReconnect],
      });

      const { unmount } = render(
        <ExistingDataContextProvider value={{ integration: '', siblings: [] }}>
          <PicksSocialsComponent list={list} />
        </ExistingDataContextProvider>
      );

      if (list) {
        expect(screen.getByText('Healthy Channel')).toBeTruthy();
        expect(screen.queryByText('Reconnect Needed Channel')).toBeNull();
      } else {
        expect(screen.getByTitle('Healthy Channel')).toBeTruthy();
        expect(screen.queryByTitle('Reconnect Needed Channel')).toBeNull();
      }
      unmount();

      // Sole channel needing reconnection leaves new-post picker empty
      useLaunchStore.setState({ integrations: [needsReconnect] });
      render(
        <ExistingDataContextProvider value={{ integration: '', siblings: [] }}>
          <PicksSocialsComponent list={list} />
        </ExistingDataContextProvider>
      );
      const find = list ? screen.queryByText : screen.queryByTitle;
      expect(find(needsReconnect.name)).toBeNull();
      expect(find(healthy.name)).toBeNull();
    }
  );

  it.each([false, true])(
    'shows the locked browser channel and its original sibling while awaiting reconnection (list=%s)',
    (list) => {
      const sauReconnect = makeChannel({
        id: 'ch-sau-reconnect',
        name: 'SAU Reconnect Channel',
        identifier: 'browser-tiktok',
        browserPublishing: true,
        refreshNeeded: true,
      });

      useLaunchStore.setState({
        integrations: [needsReconnect, siblingHealthy, sauReconnect],
        locked: true,
        selectedIntegrations: [
          {
            integration: sauReconnect,
            settings: {},
          } as any,
        ],
      });

      const { container } = render(
        <ExistingDataContextProvider
          value={{
            integration: 'ch-sau-reconnect',
            siblings: [{ integration: 'ch-reconnect' }],
          }}
        >
          <PicksSocialsComponent list={list} />
        </ExistingDataContextProvider>
      );

      if (list) {
        expect(screen.getByText('SAU Reconnect Channel')).toBeTruthy();
        expect(screen.getByText('Reconnect Needed Channel')).toBeTruthy();
        expect(screen.queryByText('Sibling Channel')).toBeNull();
      } else {
        expect(
          screen.getByTitle('SAU Reconnect Channel · Browser publishing')
        ).toBeTruthy();
        expect(screen.getByTitle('Reconnect Needed Channel')).toBeTruthy();
        expect(screen.queryByTitle('Sibling Channel')).toBeNull();
      }
      // Locked state disables pointer interaction
      expect(container.firstElementChild?.className).toContain(
        'pointer-events-none'
      );
    }
  );
});

describe('Telegram 3-choice bot linking, QR, and fallback', () => {
  it('offers channel/group tabs, QR code, direct open link, exact-username warning, continue/back, 60s hint, and completes pairing', async () => {
    const onComplete = vi.fn();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    let pollCount = 0;
    const fetchMock = vi.fn(async (input: string) => {
      if (input === '/integrations/telegram/links') {
        return Response.json({
          username: 'postiz_official_bot',
          channel: {
            url: 'https://t.me/postiz_official_bot?startchannel&admin=post_messages+delete_messages',
            qrCode: 'data:image/png;base64,CHANNELQR',
          },
          group: {
            url: 'https://t.me/postiz_official_bot?startgroup&admin=delete_messages',
            qrCode: 'data:image/png;base64,GROUPQR',
          },
        });
      }
      if (input.startsWith('/integrations/telegram/updates')) {
        pollCount += 1;
        return Response.json(
          pollCount >= 2 ? { chatId: -100777 } : { lastChatId: 55 }
        );
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <TelegramProvider nonce="secretword||state-1" onComplete={onComplete} />
      </SWRConfig>
    );

    await screen.findByText('@postiz_official_bot');

    // Channel QR & Open in Telegram
    const qrImg = document.querySelector('img') as HTMLImageElement;
    expect(qrImg?.getAttribute('src')).toBe('data:image/png;base64,CHANNELQR');

    // Exact-username anti-impersonation warning tooltip is attached
    const riskSpan = document.querySelector(
      '[data-tooltip-content*="third party access"]'
    );
    expect(riskSpan).toBeTruthy();

    fireEvent.click(screen.getByText('Open in Telegram'));
    expect(openSpy).toHaveBeenCalledWith(
      'https://t.me/postiz_official_bot?startchannel&admin=post_messages+delete_messages',
      '_blank'
    );

    // Switch to Group tab
    fireEvent.click(screen.getByText('Group'));
    expect(
      (document.querySelector('img') as HTMLImageElement)?.getAttribute('src')
    ).toBe('data:image/png;base64,GROUPQR');
    fireEvent.click(screen.getByText('Open in Telegram'));
    expect(openSpy).toHaveBeenCalledWith(
      'https://t.me/postiz_official_bot?startgroup&admin=delete_messages',
      '_blank'
    );

    // Continue -> shows /connect <word> + Back + 60s hint
    vi.useFakeTimers();
    fireEvent.click(screen.getByText(/I added the bot, continue/));
    expect(screen.getByDisplayValue('/connect secretword')).toBeTruthy();
    expect(screen.getByText('Back')).toBeTruthy();

    // Back returns to 3-choice links screen
    fireEvent.click(screen.getByText('Back'));
    expect(screen.getByText('@postiz_official_bot')).toBeTruthy();

    // Continue again and advance 60s to show slow waiting hint + complete pairing
    fireEvent.click(screen.getByText(/I added the bot, continue/));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(
      screen.getByText(/Still waiting\? Check that the bot is an admin/)
    ).toBeTruthy();
    expect(onComplete).toHaveBeenCalledWith(-100777, 'state-1');
  });

  it('falls back to legacy @telegramBotName + Connect Telegram flow when /integrations/telegram/links fails', async () => {
    const onComplete = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input === '/integrations/telegram/links') {
          return Response.json({ message: 'Telegram unavailable' }, { status: 500 });
        }
        if (input.startsWith('/integrations/telegram/updates')) {
          return Response.json({ chatId: -100888 });
        }
        return Response.json({});
      })
    );

    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <TelegramProvider nonce="fallbackword||state-2" onComplete={onComplete} />
      </SWRConfig>
    );

    await screen.findByText('@legacy_fallback_bot');
    fireEvent.click(screen.getByText('Connect Telegram'));
    await waitFor(() =>
      expect(onComplete).toHaveBeenCalledWith(-100888, 'state-2')
    );
  });
});

describe('Instagram audio & TikTok music pickers', () => {
  const FormWrapper: React.FC<{
    defaultValues?: Record<string, any>;
    children: React.ReactNode;
  }> = ({ defaultValues = {}, children }) => {
    const methods = useForm({ defaultValues });
    return <FormProvider {...methods}>{children}</FormProvider>;
  };

  it.each(['instagram', 'tiktok'])(
    'does not play a removed %s track when a delayed preview arrives',
    async (provider) => {
      const play = vi.fn(async () => {});
      vi.stubGlobal('Audio', class { play = play; pause = vi.fn(); });
      let resolve!: (tracks: unknown[]) => void;
      providerFuncGet.mockReturnValueOnce(
        new Promise<unknown[]>((done) => { resolve = done; })
      );
      const track = { id: 'late', title: 'Late song', artist: 'Artist' };
      const props = { name: 'audio', label: 'Audio', onChange: vi.fn() };
      render(
        <FormWrapper defaultValues={{ audio: track }}>
          {provider === 'instagram' ? (
            <InstagramAudioSelector {...props} />
          ) : (
            <TikTokMusicSelector {...props} showVolumes={false} />
          )}
        </FormWrapper>
      );
      fireEvent.click(await screen.findByTitle('Play'));
      await waitFor(() => expect(providerFuncGet).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByText('X'));
      await act(async () => {
        resolve([{ ...track, previewUrl: 'https://cdn.example/late.mp3' }]);
      });
      expect(providerFuncGet).toHaveBeenCalledTimes(1);
      expect(play).not.toHaveBeenCalled();
    }
  );

  it('renders InstagramAudioSelector, auditions selected audio via query, and resets play state on playback rejection', async () => {
    const pauseSpy = vi.fn();
    const playSpy = vi.fn(async () => {
      throw new Error('Autoplay blocked');
    });
    vi.stubGlobal(
      'Audio',
      class {
        onended: any = null;
        pause = pauseSpy;
        play = playSpy;
      }
    );

    providerFuncGet.mockResolvedValue([
      {
        id: 'track-1',
        title: 'Sunrise Beat',
        artist: 'Artist A',
        image: '',
        duration: 30000,
        previewUrl: 'https://cdn.example/preview.mp3',
      },
    ]);

    const onChange = vi.fn();
    render(
      <FormWrapper
        defaultValues={{
          audio: {
            id: 'track-1',
            title: 'Sunrise Beat (Remix)',
            artist: 'Artist A',
          },
        }}
      >
        <InstagramAudioSelector name="audio" label="Audio" onChange={onChange} />
      </FormWrapper>
    );

    await screen.findByText('Sunrise Beat (Remix)');
    fireEvent.click(screen.getByTitle('Play'));
    await waitFor(() => expect(providerFuncGet).toHaveBeenCalledWith(
      'audioSearch',
      expect.objectContaining({ q: 'Sunrise Beat Artist A', type: 'music' })
    ));
    await waitFor(() => expect(playSpy).toHaveBeenCalled());
    // Rejected playback resets back to Play instead of getting stuck on Stop
    await waitFor(() => expect(screen.getByTitle('Play')).toBeTruthy());
  });

  it('renders TikTokMusicSelector search rows with separate play/add buttons and handles preview rejection', async () => {
    const playSpy = vi.fn(async () => {
      throw new Error('Blocked');
    });
    vi.stubGlobal(
      'Audio',
      class {
        onended: any = null;
        pause = vi.fn();
        play = playSpy;
      }
    );

    providerFuncGet.mockResolvedValue([
      {
        id: 'tt-1',
        title: 'City Pop',
        artist: 'DJ B',
        image: '',
        duration: 15000,
        previewUrl: 'https://cdn.example/tt.mp3',
      },
    ]);

    const onChange = vi.fn();
    render(
      <FormWrapper>
        <TikTokMusicSelector
          name="music"
          label="Music"
          showVolumes={true}
          onChange={onChange}
        />
      </FormWrapper>
    );

    fireEvent.click(screen.getByText('Add music'));
    await screen.findByText('City Pop');

    fireEvent.click(screen.getByTitle('Play'));
    await waitFor(() => expect(playSpy).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTitle('Play')).toBeTruthy());

    fireEvent.click(screen.getByTitle('Add'));
    expect(onChange).toHaveBeenCalledWith({
      target: {
        name: 'music',
        value: expect.objectContaining({ id: 'tt-1', title: 'City Pop' }),
      },
    });
  });
});
