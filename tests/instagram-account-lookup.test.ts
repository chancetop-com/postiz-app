import { afterEach, expect, it, vi } from 'vitest';
import { InstagramStandaloneProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.standalone.provider';

const credentials = { code: 'code', codeVerifier: 'verifier', refresh: '' };
const permissions = [
  'instagram_business_basic',
  'instagram_business_content_publish',
  'instagram_business_manage_comments',
  'instagram_business_manage_insights',
];

function instagram(account: Response, scopes = permissions) {
  const requestedFields: string[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input);
    if (
      url.hostname === 'api.instagram.com' &&
      url.pathname === '/oauth/access_token'
    ) {
      return Response.json({
        access_token: 'synthetic-short',
        permissions: scopes,
      });
    }
    if (url.hostname === 'graph.instagram.com') {
      if (['/access_token', '/refresh_access_token'].includes(url.pathname))
        return Response.json({
          access_token: 'synthetic-long',
          expires_in: 3600,
        });
      if (
        url.pathname.endsWith('/me') &&
        url.searchParams.get('access_token') === 'synthetic-long'
      ) {
        requestedFields.push(url.searchParams.get('fields')!);
        return account;
      }
    }
    throw new Error('Unexpected Instagram request');
  });
  return requestedFields;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('rejects a failed account lookup and records the Graph error code without logging credentials', async () => {
  instagram(
    Response.json(
      { error: { message: 'Account unavailable', code: 100 } },
      { status: 400 }
    )
  );
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(
    new InstagramStandaloneProvider().authenticate(credentials)
  ).rejects.toThrow('Instagram account lookup failed');
  const diagnostic = JSON.stringify(log.mock.calls);
  expect(log).toHaveBeenCalledWith('Instagram account lookup failed', {
    status: 400,
    code: 100,
  });
  expect(diagnostic).not.toMatch(/synthetic-(short|long)/);
});

it('records the diagnostic /me response when scopes are missing and preserves the scope failure', async () => {
  const fields = instagram(
    Response.json({ error: { code: 190 } }, { status: 403 }),
    []
  );
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(
    new InstagramStandaloneProvider().authenticate(credentials)
  ).rejects.toThrow();
  expect(fields).toEqual(['user_id,username']);
  const [message, payload] = log.mock.calls[0];
  expect(message).toBe('Instagram standalone scope check failed:');
  expect(JSON.parse(payload).me).toBe('{"error":{"code":190}}');
  expect(payload).not.toMatch(/synthetic-(short|long)/);
});

it('returns the looked-up account after a successful exchange', async () => {
  const fields = instagram(
    Response.json({
      id: '99990001',
      user_id: 'ig-21',
      username: 'merchant',
      name: 'Synthetic Merchant',
      profile_picture_url: 'picture',
    })
  );
  await expect(
    new InstagramStandaloneProvider().authenticate(credentials)
  ).resolves.toMatchObject({
    id: 'ig-21',
    appScopedId: '99990001',
    username: 'merchant',
    name: 'Synthetic Merchant',
    picture: 'picture',
    scopes: permissions,
  });
  expect(fields).toEqual(['id,user_id,username,name,profile_picture_url']);
});

it('refreshes the same account with its new token and previous picture fallback', async () => {
  instagram(
    Response.json({
      id: '99990001',
      user_id: 'ig-21',
      username: 'merchant',
      name: 'Merchant',
    })
  );
  await expect(
    new InstagramStandaloneProvider().refreshToken('synthetic-old')
  ).resolves.toMatchObject({
    id: 'ig-21',
    appScopedId: '99990001',
    accessToken: 'synthetic-long',
    refreshToken: 'synthetic-long',
    picture: '',
  });
});

it.each([undefined, 'not-a-meta-id', '123_456'])(
  'omits an invalid Instagram account ID %s',
  async (id) => {
    instagram(
      Response.json({
        id,
        user_id: 'ig-21',
        username: 'merchant',
        name: 'Merchant',
      })
    );
    const auth = await new InstagramStandaloneProvider().authenticate(
      credentials
    );
    expect(auth.appScopedId).toBeUndefined();
  }
);
