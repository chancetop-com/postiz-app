import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';

/**
 * Ticket 05: standard OAuth login keeps its state round trip and its failure
 * check without depending on third-party cookies. The signed proof is kept in
 * sessionStorage separately from the state exposed in the callback URL.
 */

process.env.JWT_SECRET = 'ticket-05-oauth-secret';

const build = (
  organizationService: any = {},
  user: any = {
    id: 'user-1',
    email: 'merchant@example.test',
    inviteId: null,
  }
) => {
  const getToken = vi.fn().mockResolvedValue('provider-token');
  const getUser = vi
    .fn()
    .mockResolvedValue({ id: 'provider-user', email: 'merchant@example.test' });
  const service = new AuthService(
    {
      getUserByProvider: vi.fn().mockResolvedValue(user),
    } as never,
    organizationService as never,
    {} as never,
    {
      getProvider: () => ({ getToken, getUser }),
    } as never,
    {} as never,
    { lead: async () => undefined } as never
  );
  return { service, getToken, organizationService };
};

afterEach(() => {
  delete process.env.NOT_SECURED;
  delete process.env.BACKEND_URL;
  delete process.env.APPLE_APP_BUNDLE_ID;
  vi.useRealTimers();
});

describe('standard OAuth state validation', () => {
  it('rejects a callback whose state does not match the stored proof', async () => {
    delete process.env.NOT_SECURED;
    const { service, getToken } = build();

    await expect(
      service.checkExists(
        'github',
        'code',
        undefined,
        'state-a',
        service.createOAuthStateToken('github', 'state-b')
      )
    ).rejects.toThrow('Invalid state');
    expect(getToken).not.toHaveBeenCalled();
  });

  it('rejects a callback with no session proof', async () => {
    delete process.env.NOT_SECURED;
    const { service, getToken } = build();

    await expect(
      service.checkExists('github', 'code', undefined, 'state-a', undefined)
    ).rejects.toThrow('Invalid state');
    expect(getToken).not.toHaveBeenCalled();
  });

  it('exchanges the code when the state matches', async () => {
    delete process.env.NOT_SECURED;
    const { service, getToken } = build();

    await expect(
      service.checkExists(
        'github',
        'code',
        undefined,
        'state-a',
        service.createOAuthStateToken('github', 'state-a')
      )
    ).resolves.toEqual({ jwt: expect.any(String), addedOrg: false });
    expect(getToken).toHaveBeenCalledWith('code', undefined);
  });

  it('rejects a proof issued for another provider', async () => {
    const { service, getToken } = build();
    await expect(
      service.checkExists(
        'github',
        'code',
        undefined,
        'state-a',
        service.createOAuthStateToken('google', 'state-a')
      )
    ).rejects.toThrow('Invalid state');
    expect(getToken).not.toHaveBeenCalled();
  });

  it('rejects expired proofs before contacting the provider', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { service, getToken } = build();
    const proof = service.createOAuthStateToken('github', 'state-a');
    vi.setSystemTime(new Date('2026-01-01T00:10:01Z'));
    await expect(
      service.checkExists('github', 'code', undefined, 'state-a', proof)
    ).rejects.toThrow('Invalid state');
    expect(getToken).not.toHaveBeenCalled();
  });

  it.each([
    ['an unsigned echo of the URL state', () => 'state-a'],
    [
      'a signed token for another purpose',
      () =>
        AuthChecker.signJWT({
          purpose: 'reset',
          state: 'state-a',
          provider: 'GITHUB',
          exp: Math.floor(Date.now() / 1000) + 600,
        }),
    ],
    [
      'a proof without an expiry',
      () =>
        AuthChecker.signJWT({
          purpose: 'oauth-state',
          state: 'state-a',
          provider: 'GITHUB',
        }),
    ],
  ])('rejects %s', async (_label, token) => {
    const { service, getToken } = build();
    await expect(
      service.checkExists('github', 'code', undefined, 'state-a', token())
    ).rejects.toThrow('Invalid state');
    expect(getToken).not.toHaveBeenCalled();
  });

  it('keeps state validation enabled on HTTP development deployments', async () => {
    process.env.NOT_SECURED = 'true';
    const { service, getToken } = build();
    await expect(
      service.checkExists('github', 'code', undefined, 'state-a')
    ).rejects.toThrow('Invalid state');
    expect(getToken).not.toHaveBeenCalled();
  });

  it('exempts only exact trailing-slash-normalized ${BACKEND_URL}/auth/oauth-mobile-callback for redirect_uri-bound mobile providers', async () => {
    delete process.env.NOT_SECURED;
    process.env.BACKEND_URL = 'https://api.example.test/';
    const { service, getToken } = build();
    const callback = 'https://api.example.test/auth/oauth-mobile-callback';

    await service.checkExists(
      'google',
      'code',
      callback,
      undefined,
      undefined
    );

    expect(getToken).toHaveBeenCalledWith('code', callback);

    getToken.mockClear();
    await service.checkExists(
      'apple',
      'apple-auth-code',
      `${callback}/`,
      undefined,
      undefined
    );
    expect(getToken).toHaveBeenCalledWith('apple-auth-code', `${callback}/`);

    // Native iOS Sign in with Apple id_token is exempt only when APPLE_APP_BUNDLE_ID matches aud
    process.env.APPLE_APP_BUNDLE_ID = 'com.postiz.mobile';
    const nativeIdToken = AuthChecker.signJWT({
      iss: 'https://appleid.apple.com',
      aud: 'com.postiz.mobile',
      sub: 'apple-user-1',
    });
    getToken.mockClear();
    await service.checkExists(
      'apple',
      nativeIdToken,
      callback,
      undefined,
      undefined
    );
    expect(getToken).toHaveBeenCalledWith(nativeIdToken, callback);
  });

  it.each(['github', 'generic', 'wallet', 'farcaster'])(
    'does not exempt provider %s (which ignores redirect_uri) on the mobile callback URL',
    async (provider) => {
      delete process.env.NOT_SECURED;
      process.env.BACKEND_URL = 'https://api.example.test';
      const { service, getToken } = build();
      const callback = 'https://api.example.test/auth/oauth-mobile-callback';

      await expect(
        service.checkExists(provider, 'code', callback, undefined, undefined)
      ).rejects.toMatchObject({ status: 400, message: 'Invalid state' });
      expect(getToken).not.toHaveBeenCalled();
    }
  );

  it('rejects Apple id_token on mobile callback when APPLE_APP_BUNDLE_ID is unset or audience mismatches', async () => {
    process.env.BACKEND_URL = 'https://api.example.test';
    const callback = 'https://api.example.test/auth/oauth-mobile-callback';
    const webIdToken = AuthChecker.signJWT({
      iss: 'https://appleid.apple.com',
      aud: 'com.postiz.web',
      sub: 'apple-user-1',
    });

    const { service, getToken } = build();
    await expect(
      service.checkExists('apple', webIdToken, callback, undefined, undefined)
    ).rejects.toMatchObject({ status: 400, message: 'Invalid state' });

    process.env.APPLE_APP_BUNDLE_ID = 'com.postiz.mobile';
    await expect(
      service.checkExists('apple', webIdToken, callback, undefined, undefined)
    ).rejects.toMatchObject({ status: 400, message: 'Invalid state' });
    expect(getToken).not.toHaveBeenCalled();
  });

  it.each([
    ['legacy custom scheme', 'https://api.example.test', 'postiz://callback'],
    [
      'attacker host with matching suffix',
      'https://api.example.test',
      'https://evil.example/auth/oauth-mobile-callback',
    ],
    [
      'query string appended',
      'https://api.example.test',
      'https://api.example.test/auth/oauth-mobile-callback?next=evil',
    ],
    [
      'fragment appended',
      'https://api.example.test',
      'https://api.example.test/auth/oauth-mobile-callback#evil',
    ],
    [
      'BACKEND_URL unset',
      undefined,
      'https://api.example.test/auth/oauth-mobile-callback',
    ],
  ])(
    'rejects spoofed redirect_uri (%s) without state proof',
    async (_label, backendUrl, redirectUri) => {
      process.env.NOT_SECURED = 'true';
      if (backendUrl) {
        process.env.BACKEND_URL = backendUrl;
      } else {
        delete process.env.BACKEND_URL;
      }
      const { service, getToken } = build();

      await expect(
        service.checkExists('github', 'code', redirectUri, undefined, undefined)
      ).rejects.toMatchObject({ status: 400, message: 'Invalid state' });
      expect(getToken).not.toHaveBeenCalled();
    }
  );
});
