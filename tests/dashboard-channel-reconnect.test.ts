import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { NotEnoughScopes } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { makeDashboardHarness as makeHarness } from './fixtures/dashboard-harness';

beforeEach(() => {
  vi.restoreAllMocks();
  // Fixture portraits are already hosted. Keep the storage transport offline.
  vi.stubEnv('FRONTEND_URL', 'https://cdn.example');
  vi.stubEnv('CLOUDFLARE_BUCKET_URL', 'https://example.test');
});
afterEach(() => vi.unstubAllEnvs());

describe('Ticket 05: YouTube 0-channel OAuth', () => {
  it('rejects 0-channel YouTube OAuth without creating a row or consuming a slot, then succeeds on retry when channel exists', async () => {
    const provider = new YoutubeProvider();
    let channelsForAccount: Array<{ id: string; snippet: { title: string } }> = [];

    vi.spyOn(provider, 'generateAuthUrl').mockResolvedValue({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?state=yt-state-1',
      codeVerifier: 'yt-verifier-1',
      state: 'yt-state-1',
    });
    vi.spyOn(provider, 'authenticate').mockResolvedValue({
      id: 'google-user-1',
      name: 'Google User',
      picture: 'https://example.test/avatar.png',
      username: '',
      accessToken: 'yt-access-1',
      refreshToken: 'yt-refresh-1',
      expiresIn: 3600,
    });
    vi.spyOn(provider, 'pages').mockImplementation(async () => {
      if (!channelsForAccount.length) {
        throw new NotEnoughScopes(
          'This Google account has no YouTube channel, please create one or connect the Google account that owns your channel'
        );
      }
      return channelsForAccount.map((ch) => ({
        id: ch.id,
        name: ch.snippet.title,
        picture: { data: { url: 'https://example.test/ch.png' } },
        username: '@channel',
        subscriberCount: '10',
      }));
    });

    const { store, orgA, authController, callbackController } = makeHarness({
      youtube: provider,
    });
    const createSpy = vi.spyOn(
      IntegrationService.prototype,
      'createOrUpdateIntegration'
    );

    let tok1 = '';
    await authController.getIntegrationUrl('youtube', '', '', '', '', orgA as any, undefined, { setHeader: (k: string, v: string) => { if (k.toLowerCase() === 'connect-browser-token') tok1 = v; } } as any);

    await expect(
      callbackController.connectSocialMedia('youtube', {
        state: 'yt-state-1',
        code: 'google-code-1',
        timezone: '0',
      } as any, { headers: { 'connect-browser-token': tok1 } } as any)
    ).rejects.toThrow(
      'This Google account has no YouTube channel, please create one or connect the Google account that owns your channel'
    );

    expect(createSpy).not.toHaveBeenCalled();
    expect(store.rows).toHaveLength(0);

    // Retry from dashboard after creating a channel
    channelsForAccount = [{ id: 'yt-chan-1', snippet: { title: 'My Channel' } }];
    vi.spyOn(provider, 'generateAuthUrl').mockResolvedValue({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?state=yt-state-2',
      codeVerifier: 'yt-verifier-2',
      state: 'yt-state-2',
    });
    let tok2 = '';
    await authController.getIntegrationUrl('youtube', '', '', '', '', orgA as any, undefined, { setHeader: (k: string, v: string) => { if (k.toLowerCase() === 'connect-browser-token') tok2 = v; } } as any);

    const res = await callbackController.connectSocialMedia('youtube', {
      state: 'yt-state-2',
      code: 'google-code-2',
      timezone: '0',
    } as any, { headers: { 'connect-browser-token': tok2 } } as any);

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].organizationId).toBe('org-a');
    expect(res.pages).toHaveLength(1);
    expect(res.pages[0].id).toBe('yt-chan-1');
  });
});

describe('Ticket 05: Dashboard OAuth for all seven channels preserves initiating org', () => {
  const dashboardChannels = [
    { id: 'youtube', isBetweenSteps: true },
    { id: 'linkedin', isBetweenSteps: false },
    { id: 'tiktok', isBetweenSteps: false },
    { id: 'tiktok-business', isBetweenSteps: false },
    { id: 'facebook', isBetweenSteps: true, pageRequiredToPost: true },
    { id: 'instagram', isBetweenSteps: true, pageRequiredToPost: true },
    { id: 'instagram-standalone', isBetweenSteps: false },
  ] as const;

  it.each(dashboardChannels)(
    'attributes $id callback to initiating org-a even after switching to org-b mid-flow',
    async ({ id, isBetweenSteps, pageRequiredToPost }: any) => {
      let state = `state-${id}`;
      let token = 'initial-access';
      const provider: any = {
        identifier: id,
        editor: 'normal',
        isBetweenSteps,
        pageRequiredToPost: !!pageRequiredToPost,
        generateAuthUrl: async () => ({
          url: `https://oauth.example/${id}?state=${state}`,
          codeVerifier: `verifier-${id}`,
          state,
        }),
        authenticate: async () => ({
          id: `native-${id}`,
          name: `Channel ${id}`,
          picture: '',
          username: `user_${id}`,
          accessToken: token,
          refreshToken: `refresh-${id}`,
          expiresIn: 3600,
        }),
        ...(isBetweenSteps
          ? {
              fetchPageInformation: async (_access: string, selected: { id: string }) => ({
                id: selected.id, name: 'Selected page', picture: '', username: 'page', access_token: token,
              }),
              reConnect: async (_root: string, selected: string) => ({
                id: selected, name: 'Selected page', picture: '', username: 'page', accessToken: token,
              }),
              pages: async () => [
                {
                  id: `page-${id}`,
                  name: `Page ${id}`,
                  picture: { data: { url: `https://cdn.example/${id}.png` } },
                },
              ],
            }
          : {}),
      };

      const { store, orgA, orgB, authController, callbackController } = makeHarness({
        [id]: provider,
      });

      // Org A initiates OAuth
      let tok1 = '';
      const { url } = await authController.getIntegrationUrl(
        id,
        '',
        '',
        '',
        '',
        orgA as any,
        undefined,
        { setHeader: (k: string, v: string) => { if (k.toLowerCase() === 'connect-browser-token') tok1 = v; } } as any
      );
      expect(url).toContain(state);

      // User switches to Org B mid-flow (represented by Org B querying list before/after)
      expect((await authController.getIntegrationList(orgB as any)).integrations).toHaveLength(0);

      // Callback completes without active org header — must bind to Org A
      const saved = await callbackController.connectSocialMedia(id, {
        state,
        code: `code-${id}`,
        timezone: '0',
      } as any, { headers: { 'connect-browser-token': tok1 } } as any);

      expect(saved.organizationId).toBe('org-a');
      const listA = await authController.getIntegrationList(orgA as any);
      const listB = await authController.getIntegrationList(orgB as any);
      expect(listA.integrations).toHaveLength(1);
      expect(listA.integrations[0].identifier).toBe(id);
      expect(listB.integrations).toHaveLength(0);

      const channelId = isBetweenSteps ? `page-${id}` : `native-${id}`;
      if (isBetweenSteps) {
        await authController.saveProviderPage(orgA as any, saved.id, { id: channelId });
      }
      token = 'reconnected-access';
      state = `reconnect-${id}`;
      let tok2 = '';
      await authController.getIntegrationUrl(id, channelId, '', '', '', orgA as any, undefined, { setHeader: (k: string, v: string) => { if (k.toLowerCase() === 'connect-browser-token') tok2 = v; } } as any);
      const reconnected = await callbackController.connectSocialMedia(id, {
        state, code: 'second-grant', timezone: '0',
      } as any, { headers: { 'connect-browser-token': tok2 } } as any);
      expect(reconnected.id).toBe(saved.id);
      expect(store.rows.filter(row => !row.deletedAt)).toHaveLength(1);
      expect(store.rows[0]).toMatchObject({
        organizationId: orgA.id, id: saved.id, internalId: channelId, token,
      });
    }
  );
});

describe('Ticket 05: Reconnect preserves ID/posts and wins over interleaved stale refresh', () => {
  it.each(['root-old', 'root-new'])('preserves the reconnect to %s during an in-flight refresh', async (freshRoot) => {
    let resolveStaleRefresh!: (v: any) => void;
    const staleRefreshPromise = new Promise((res) => {
      resolveStaleRefresh = res;
    });

    const provider: any = {
      identifier: 'instagram',
      editor: 'normal',
      isBetweenSteps: true,
      pageRequiredToPost: true,
      oneTimeToken: true,
      generateAuthUrl: async () => ({
        url: 'https://oauth.example/ig?state=reconn-1',
        codeVerifier: 'ver-reconn-1',
        state: 'reconn-1',
      }),
      authenticate: async () => ({
        id: freshRoot,
        name: 'New Root',
        picture: '',
        username: 'rootnew',
        accessToken: 'fresh-user-token',
        refreshToken: 'fresh-refresh-token',
        expiresIn: 7200,
      }),
      reConnect: async (rootId: string, requiredId: string, accessToken: string) => {
        expect(requiredId).toBe('page-1');
        return {
          id: 'page-1',
          name: 'Page One',
          accessToken:
            accessToken === 'fresh-user-token' ? 'fresh-page-token' : 'stale-page-token',
          picture: 'https://cdn.example/page1.png',
          username: 'pageone',
        };
      },
      refreshToken: async () => staleRefreshPromise,
    };

    const { store, orgA, refreshService, authController, callbackController } =
      makeHarness({ instagram: provider });

    // Seed org-a channel with scheduled post, and same platform account in org-b
    store.rows.push(
      {
        id: 'existing-int-1',
        organizationId: 'org-a',
        internalId: 'page-1',
        rootInternalId: 'root-old',
        providerIdentifier: 'instagram',
        name: 'Page One',
        picture: 'https://cdn.example/page1.png',
        profile: 'pageone',
        token: 'old-page-token',
        refreshToken: 'old-refresh-token',
        tokenExpiration: new Date(Date.now() - 60_000),
        disabled: false,
        deletedAt: null,
        refreshNeeded: true,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: '[]',
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      },
      {
        id: 'other-org-int-2',
        organizationId: 'org-b',
        internalId: 'page-1',
        rootInternalId: 'root-old',
        providerIdentifier: 'instagram',
        name: 'Page One (Org B)',
        picture: null,
        profile: 'pageone',
        token: 'org-b-token',
        refreshToken: 'org-b-refresh',
        tokenExpiration: new Date(Date.now() + 3600_000),
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: '[]',
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      }
    );

    const staleSnapshot = { ...store.rows[0] };

    // 1. Start stale refresh in background (paused on controlled platform)
    const inflightRefresh = refreshService.refresh(staleSnapshot as any);

    // 2. User initiates & completes fresh reconnect in org-a
    let tok = '';
    await authController.getIntegrationUrl(
      'instagram',
      'page-1',
      '',
      '',
      '',
      orgA as any,
      undefined,
      { setHeader: (k: string, v: string) => { if (k.toLowerCase() === 'connect-browser-token') tok = v; } } as any
    );
    await callbackController.connectSocialMedia('instagram', {
      state: 'reconn-1',
      code: 'fresh-code',
      refresh: 'page-1',
      timezone: '0',
    } as any, { headers: { 'connect-browser-token': tok } } as any);

    // 3. Stale refresh finally resolves with old tokens
    resolveStaleRefresh({
      id: 'page-1',
      name: 'Page One',
      accessToken: 'stale-page-token',
      refreshToken: 'stale-refresh-token',
      expiresIn: 3600,
    });
    expect(await inflightRefresh).toMatchObject({ accessToken: 'fresh-page-token', refreshToken: 'fresh-refresh-token' });

    // Verify existing id & scheduled post preserved, fresh credentials won, org-b untouched
    const orgARow = store.rows.find((r) => r.id === 'existing-int-1')!;
    const orgBRow = store.rows.find((r) => r.id === 'other-org-int-2')!;
    expect(orgARow.id).toBe('existing-int-1');
    expect(orgARow.organizationId).toBe('org-a');
    expect(orgARow.internalId).toBe('page-1');
    expect(orgARow.rootInternalId).toBe(freshRoot);
    expect(orgARow.token).toBe('fresh-page-token');
    expect(orgARow.refreshToken).toBe('fresh-refresh-token');
    expect(orgARow.refreshNeeded).toBe(false);
    expect(orgBRow.token).toBe('org-b-token');
    expect(orgBRow.refreshToken).toBe('org-b-refresh');
  });
});

describe('Ticket 05: Historical YouTube pending-selection rows', () => {
  it('classifies legacy YouTube inBetweenSteps=true row as non-pending while preserving name, picture, id, and refreshNeeded', async () => {
    const provider = new YoutubeProvider();
    const { store, orgA, authController } = makeHarness({ youtube: provider });

    store.rows.push(
      {
        id: 'legacy-yt-1',
        organizationId: 'org-a',
        internalId: 'google-account-legacy-1',
        rootInternalId: 'google-account-legacy-1',
        providerIdentifier: 'youtube',
        name: 'Legacy Google Account',
        picture: 'https://cdn.example/legacy-yt.png',
        profile: '',
        token: 'legacy-token',
        refreshToken: 'legacy-refresh',
        tokenExpiration: new Date(Date.now() + 3600_000),
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: true,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: '[]',
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      },
      {
        id: 'legacy-yt-2',
        organizationId: 'org-a',
        internalId: 'google-account-legacy-2',
        rootInternalId: 'google-account-legacy-2',
        providerIdentifier: 'youtube',
        name: 'Legacy Expired YT',
        picture: 'https://cdn.example/legacy-yt-2.png',
        profile: '',
        token: 'legacy-token-2',
        refreshToken: 'legacy-refresh-2',
        tokenExpiration: new Date(Date.now() - 3600_000),
        disabled: false,
        deletedAt: null,
        refreshNeeded: true,
        inBetweenSteps: true,
        type: 'social',
        customInstanceDetails: null,
        additionalSettings: '[]',
        scopes: null,
        postingTimes: '[]',
        customerId: null,
      }
    );

    const { integrations } = await authController.getIntegrationList(orgA as any);
    expect(integrations).toHaveLength(2);
    expect(integrations[0]).toMatchObject({
      id: 'legacy-yt-1',
      name: 'Legacy Google Account',
      picture: 'https://cdn.example/legacy-yt.png',
      inBetweenSteps: false,
      refreshNeeded: false,
    });
    expect(integrations[1]).toMatchObject({
      id: 'legacy-yt-2',
      name: 'Legacy Expired YT',
      picture: 'https://cdn.example/legacy-yt-2.png',
      inBetweenSteps: false,
      refreshNeeded: true,
    });
  });
});
