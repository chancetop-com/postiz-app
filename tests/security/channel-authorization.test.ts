import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { EnterpriseController } from '@gitroom/backend/api/routes/enterprise.controller';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { makeDashboardHarness } from '../fixtures/dashboard-harness';

// Import the project's in-memory Redis client even when a developer has a local server configured.
vi.hoisted(() => {
  vi.stubEnv('REDIS_URL', '');
});

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', 'local-authorization-policy-fixture');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function dashboard() {
  const provider = (identifier: string) => ({
    identifier,
    customFields: [{ key: 'label', label: 'Label', type: 'text' }],
    generateAuthUrl: async () => {
      const state = randomUUID();
      return {
        url: 'https://provider.example.test/authorize?state=' + state,
        state,
        codeVerifier: 'local-verifier',
      };
    },
    authenticate: vi.fn(async () => ({
      id: 'local-channel',
      name: 'Local channel',
      username: 'local',
      accessToken: 'local-value',
    })),
  });
  const chosen = provider('wordpress');
  const other = provider('mastodon');
  const h = makeDashboardHarness({ wordpress: chosen, mastodon: other });
  const browserTokens = new Map<string, string>();
  const issue = async (identifier = chosen.identifier) => {
    let browserToken = '';
    const reply = await h.authController.getIntegrationUrl(
      identifier,
      '',
      '',
      '',
      '',
      h.orgA as any,
      undefined,
      { setHeader: (k: string, v: string) => { if (k.toLowerCase() === 'connect-browser-token') browserToken = v; } } as any
    );
    const state = new URL(reply.url!).searchParams.get('state')!;
    browserTokens.set(state, browserToken);
    return state;
  };
  const finish = (state: string, identifier = chosen.identifier) =>
    h.callbackController.connectSocialMedia(
      identifier,
      {
        state,
        timezone: '0',
        code: Buffer.from('{"label":"local"}').toString('base64'),
      } as any,
      {
        headers: browserTokens.has(state)
          ? { 'connect-browser-token': browserTokens.get(state) }
          : {},
      } as any
    );
  return { ...h, chosen, other, issue, finish };
}

it('01 accepts the selected provider and rejects a mismatched callback before the provider is contacted', async () => {
  const h = dashboard();
  await h.finish(await h.issue());
  expect(h.chosen.authenticate).toHaveBeenCalledOnce();
  const unusedState = await h.issue();
  h.other.authenticate.mockRejectedValueOnce(
    new Error('unexpected provider dispatch')
  );
  await expect(h.finish(unusedState, h.other.identifier)).rejects.toMatchObject(
    { status: 400 }
  );
  expect(h.other.authenticate).not.toHaveBeenCalled();
});

it('02 retains a custom-fields state after a storage failure and consumes it after a successful retry', async () => {
  const h = dashboard();
  const state = await h.issue();
  vi.spyOn(h.store.integration, 'upsert').mockRejectedValueOnce(
    new Error('storage unavailable')
  );
  await expect(h.finish(state)).rejects.toThrow('storage unavailable');
  await h.finish(state);
  expect(h.store.rows).toHaveLength(1);
  h.chosen.authenticate
    .mockClear()
    .mockRejectedValueOnce(new Error('unexpected repeat dispatch'));
  await expect(h.finish(state)).rejects.toMatchObject({ status: 400 });
  expect(h.chosen.authenticate).not.toHaveBeenCalled();
});

it('03 allows a same-provider reconnect and rejects a conflicting provider before a credential write', async () => {
  const h = dashboard();
  await h.finish(await h.issue());
  await h.finish(await h.issue());
  expect(h.store.rows).toHaveLength(1);
  const before = structuredClone(h.store.rows);
  const write = vi
    .spyOn(h.store.integration, 'upsert')
    .mockRejectedValue(new Error('unexpected credential write'));
  await expect(
    h.finish(await h.issue(h.other.identifier), h.other.identifier)
  ).rejects.toMatchObject({ status: 409 });
  expect(write).not.toHaveBeenCalled();
  expect(h.store.rows).toEqual(before);
});

it.each(['dashboard', 'public API', 'enterprise', 'Connect Link'])(
  '08 binds the provider when %s issues a normal authorization',
  async (entry) => {
    const h = dashboard();
    const provider = h.chosen.identifier;
    let state: string;
    if (entry === 'dashboard') {
      state = await h.issue();
    } else {
      let response: string | undefined;
      if (entry === 'public API') {
        const controller = new PublicIntegrationsController(
          h.service,
          undefined!,
          undefined!,
          undefined!,
          h.manager,
          h.refreshService,
          undefined!,
          undefined!,
          undefined!,
          undefined!,
          undefined!
        );
        response = (
          await controller.getIntegrationUrl(
            provider,
            '',
            h.orgA as any,
            undefined!
          )
        ).url;
      } else if (entry === 'enterprise') {
        const orgs = { getOrgByApiKey: async () => h.orgA };
        const controller = new EnterpriseController(
          h.manager,
          orgs as never,
          h.service,
          undefined!
        );
        response = await controller.redirectParams(
          AuthService.signJWT({
            provider,
            redirectUrl: 'http://localhost/done',
            apiKey: 'local-key',
          })
        );
      } else {
        const links = new ConnectLinkRepository();
        const service = new IntegrationService(
          undefined!,
          undefined!,
          h.manager,
          undefined!,
          undefined!,
          undefined!,
          undefined!,
          links
        );
        const token = randomUUID();
        await links.storeLink(token, { org: h.orgA.id, integration: provider });
        response = (await service.startConnectLink(token)).url;
      }
      state = new URL(response!).searchParams.get('state')!;
    }
    expect(state).toBeTruthy();
    expect(await ioRedis.get(`provider:${state}`)).toBe(provider);
  }
);
