import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeDashboardHarness } from './fixtures/dashboard-harness';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

function credentialChannel() {
  const provider = {
    identifier: 'wordpress',
    customFields: async () => [],
    generateAuthUrl: async () => {
      const state = randomUUID();
      return {
        url: 'http://localhost/authorize?state=' + state,
        state,
        codeVerifier: randomUUID(),
      };
    },
    authenticate: async () => ({
      id: 'local-channel',
      name: 'Local channel',
      username: 'local',
      accessToken: 'synthetic-token',
    }),
  };
  const h = makeDashboardHarness({ wordpress: provider });
  const issue = async () => {
    const { url } = await h.authController.getIntegrationUrl(
      provider.identifier,
      '',
      '',
      '',
      '',
      h.orgA as any
    );
    return new URL(url!).searchParams.get('state')!;
  };
  const finish = (state: string) =>
    h.callbackController.connectSocialMedia(provider.identifier, {
      state,
      timezone: '0',
      code: Buffer.from('{"label":"example"}').toString('base64'),
    });
  return { ...h, issue, finish };
}

beforeEach(() => vi.stubEnv('JWT_SECRET', 'local-authorization-fixture'));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('commits a submitted custom-fields form only once when its save overlaps a duplicate submission', async () => {
  const h = credentialChannel();
  const state = await h.issue();
  const receipts = await Promise.allSettled([h.finish(state), h.finish(state)]);
  expect(
    receipts.filter((receipt) => receipt.status === 'fulfilled')
  ).toHaveLength(1);
  expect(receipts).toContainEqual({
    status: 'rejected',
    reason: expect.objectContaining({ status: 400 }),
  });
  expect(h.store.rows).toHaveLength(1);
});

it('honors the remaining lifetime of a pre-upgrade authorization without a provider marker', async () => {
  const h = credentialChannel();
  const legacy = async (remainingSeconds: number) => {
    const state = randomUUID();
    await ioRedis.set(
      `organization:${state}`,
      h.orgA.id,
      'EX',
      remainingSeconds
    );
    await ioRedis.set(`login:${state}`, randomUUID(), 'EX', remainingSeconds);
    return state;
  };
  const current = await legacy(3600);
  const expiring = await legacy(1);
  expect(await h.finish(current)).toMatchObject({ organizationId: h.orgA.id });
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await expect(h.finish(expiring)).rejects.toMatchObject({ status: 400 });
});

it('preserves the original expiry and reconnect context after an unsuccessful save', async () => {
  const h = credentialChannel();
  const state = await h.issue();
  await ioRedis.set(`refresh:${state}`, 'local-channel', 'EX', 3600);
  await ioRedis.set(`onboarding:${state}`, 'true', 'EX', 3600);
  const verifier = await ioRedis.get(`login:${state}`);
  await ioRedis.set(`login:${state}`, verifier!, 'EX', 1);
  vi.spyOn(h.store.integration, 'upsert').mockRejectedValueOnce(
    new Error('Unavailable')
  );
  await expect(h.finish(state)).rejects.toThrow('Unavailable');
  expect(await ioRedis.get(`refresh:${state}`)).toBe('local-channel');
  expect(await ioRedis.get(`onboarding:${state}`)).toBe('true');
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await expect(h.finish(state)).rejects.toMatchObject({ status: 400 });
});

it('publishes the callback verifier only after its provider binding has been stored', async () => {
  const h = credentialChannel();
  const start = h.manager.getSocialIntegration('wordpress').generateAuthUrl;
  const receipt = await start();
  vi.spyOn(
    h.manager.getSocialIntegration('wordpress'),
    'generateAuthUrl'
  ).mockResolvedValue(receipt);
  const set = ioRedis.set.bind(ioRedis);
  vi.spyOn(ioRedis, 'set').mockImplementation((key: string, ...args: any[]) => {
    if (key === `provider:${receipt.state}`)
      throw new Error('Redis unavailable');
    return (set as any)(key, ...args);
  });
  await h.authController.getIntegrationUrl(
    'wordpress',
    '',
    '',
    '',
    '',
    h.orgA as any
  );
  expect(await ioRedis.get(`login:${receipt.state}`)).toBeFalsy();
});
