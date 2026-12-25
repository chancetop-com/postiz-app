// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const walletState = vi.hoisted(() => ({
  buttonState: 'connected',
  publicKey: { toString: () => '11111111111111111111111111111111' },
  signMessage: vi.fn(),
  connect: vi.fn(async () => undefined),
  disconnect: vi.fn(async () => undefined),
  select: vi.fn(),
  setVisible: vi.fn(),
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({
    backendUrl: '',
    isGeneral: true,
    isSecured: true,
    oauthLogoUrl: 'https://example.test/logo.png',
    oauthDisplayName: 'CustomSSO',
  }),
}));

vi.mock('@gitroom/react/helpers/safe.image', () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => <img {...props} />,
}));

vi.mock('@solana/wallet-adapter-react', () => ({
  ConnectionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  WalletProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useWallet: () => ({
    publicKey: walletState.publicKey,
    signMessage: walletState.signMessage,
    connect: walletState.connect,
    disconnect: walletState.disconnect,
    select: walletState.select,
  }),
}));

vi.mock('@solana/wallet-adapter-base-ui', () => ({
  useWalletMultiButton: () => ({ buttonState: walletState.buttonState }),
}));

vi.mock('@solana/wallet-adapter-react-ui', () => ({
  WalletModalProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useWalletModal: () => ({ setVisible: walletState.setVisible }),
}));

vi.mock('@solana/web3.js', () => ({
  clusterApiUrl: () => 'https://rpc.example.test',
}));

vi.mock('@postiz/wallets', () => {
  class FakeAdapter {}
  return {
    TorusWalletAdapter: FakeAdapter,
    BitgetWalletAdapter: FakeAdapter,
    CloverWalletAdapter: FakeAdapter,
    Coin98WalletAdapter: FakeAdapter,
    FractalWalletAdapter: FakeAdapter,
    HyperPayWalletAdapter: FakeAdapter,
    KeystoneWalletAdapter: FakeAdapter,
    KrystalWalletAdapter: FakeAdapter,
    LedgerWalletAdapter: FakeAdapter,
    MathWalletAdapter: FakeAdapter,
    NightlyWalletAdapter: FakeAdapter,
    NufiWalletAdapter: FakeAdapter,
    OntoWalletAdapter: FakeAdapter,
    ParticleAdapter: FakeAdapter,
    PhantomWalletAdapter: FakeAdapter,
    SafePalWalletAdapter: FakeAdapter,
    SaifuWalletAdapter: FakeAdapter,
    SalmonWalletAdapter: FakeAdapter,
    SolflareWalletAdapter: FakeAdapter,
    TokenaryWalletAdapter: FakeAdapter,
    TrustWalletAdapter: FakeAdapter,
    XDEFIWalletAdapter: FakeAdapter,
    TokenPocketWalletAdapter: FakeAdapter,
  };
});

vi.mock(
  '@gitroom/frontend/components/auth/providers/placeholder/wallet.ui.provider',
  () => ({ WalletUiProvider: () => <button type="button">Wallet</button> })
);

import { AppleProvider } from '@gitroom/frontend/components/auth/providers/apple.provider';
import { GithubProvider } from '@gitroom/frontend/components/auth/providers/github.provider';
import { GoogleProvider } from '@gitroom/frontend/components/auth/providers/google.provider';
import { OauthProvider } from '@gitroom/frontend/components/auth/providers/oauth.provider';
import WalletProvider from '@gitroom/frontend/components/auth/providers/wallet.provider';

const stubLocation = () => {
  const location = {
    href: 'http://localhost:4200/auth/login',
    pathname: '/auth/login',
    origin: 'http://localhost:4200',
    protocol: 'http:',
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (window as any).location;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).location = location;
  return location;
};

beforeEach(() => {
  window.sessionStorage.clear();
  walletState.buttonState = 'connected';
  walletState.signMessage.mockReset();
  walletState.signMessage.mockResolvedValue(new Uint8Array([1, 2, 3, 4]));
  walletState.connect.mockClear();
  walletState.disconnect.mockClear();
  walletState.select.mockClear();
  walletState.setVisible.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('S-31-3 OAuth login buttons double-click guard', () => {
  it.each([
    ['Apple', () => <AppleProvider />, '/auth/oauth/APPLE'],
    ['GitHub', () => <GithubProvider />, '/auth/oauth/GITHUB'],
    ['Google', () => <GoogleProvider />, '/auth/oauth/GOOGLE'],
    ['Generic', () => <OauthProvider />, '/auth/oauth/GENERIC'],
  ])('issues only one login request on rapid double click for %s', async (_name, renderBtn, expectedUrl) => {
    const location = stubLocation();
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(renderBtn());
    const trigger = container.firstElementChild!;
    fireEvent.click(trigger);
    fireEvent.click(trigger);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe(expectedUrl);

    resolveFetch(
      new Response('https://provider.example/authorize', {
        status: 200,
        headers: { 'oauth-state-token': 'proof-1' },
      })
    );
    await waitFor(() =>
      expect(location.href).toBe('https://provider.example/authorize')
    );
    // Keep locked after initiating navigation so a pre-unload click cannot clobber oauth-state-token
    fireEvent.click(trigger);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Apple', () => <AppleProvider />, '/auth/oauth/APPLE'],
    ['GitHub', () => <GithubProvider />, '/auth/oauth/GITHUB'],
    ['Google', () => <GoogleProvider />, '/auth/oauth/GOOGLE'],
    ['Generic', () => <OauthProvider />, '/auth/oauth/GENERIC'],
  ])('unlocks for retry when %s login link request fails', async (_name, renderBtn, expectedUrl) => {
    const location = stubLocation();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Server Error', { status: 500 }))
      .mockResolvedValueOnce(
        new Response('https://provider.example/retry', { status: 200 })
      );
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(renderBtn());
    const trigger = container.firstElementChild!;
    fireEvent.click(trigger);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(location.href).toBe('http://localhost:4200/auth/login');

    fireEvent.click(trigger);
    await waitFor(() =>
      expect(location.href).toBe('https://provider.example/retry')
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(expectedUrl);
  });
});

describe('S-31-2 WalletProvider frontend guard and oauth-state header', () => {
  it('prevents duplicate wallet challenge fetches in StrictMode and encodes oauth-state', async () => {
    const location = stubLocation();
    const fetchMock = vi.fn(
      async () =>
        new Response('challenge-text', {
          status: 200,
          headers: { 'oauth-state': 'login+state/1' },
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <React.StrictMode>
        <WalletProvider />
      </React.StrictMode>
    );

    await waitFor(() =>
      expect(location.href).toContain('/auth?provider=WALLET&code=')
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(walletState.signMessage).toHaveBeenCalledTimes(1);
    expect(location.href).toContain(
      `&state=${encodeURIComponent('login+state/1')}`
    );
    expect(location.href).not.toContain('FARCASTER');
  });

  it('falls back to challenge text when oauth-state header is absent', async () => {
    const location = stubLocation();
    const fetchMock = vi.fn(
      async () => new Response('challenge+fallback', { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<WalletProvider />);

    await waitFor(() =>
      expect(location.href).toContain(
        `&state=${encodeURIComponent('challenge+fallback')}`
      )
    );
    expect(screen.getByRole('button', { name: 'Wallet' })).toBeTruthy();
  });
});
