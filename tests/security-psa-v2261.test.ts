import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import type { Integration, Organization, Post } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const redisState = vi.hoisted(() => {
  const store = new Map<string, { value: string; ex?: string; ttl?: number }>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key)?.value ?? null),
    set: vi.fn(
      async (key: string, value: string, ex?: string, ttl?: number, nx?: string) => {
        if (nx === 'NX' && store.has(key)) return null;
        store.set(key, { value, ex, ttl });
        return 'OK';
      }
    ),
    replaceIfEqual: vi.fn(async (key: string, expected: string, replacement: string) => {
      const entry = store.get(key);
      if (entry?.value !== expected) return 0;
      entry.value = replacement;
      return 1;
    }),
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
  };
});

const telegramMock = vi.hoisted(() => ({
  getUpdates: vi.fn(),
  getMe: vi.fn(async () => ({ id: 999000 })),
  getChatMember: vi.fn(async () => ({ status: 'administrator' })),
  deleteMessage: vi.fn(async () => true),
  sendMessage: vi.fn(async () => ({ message_id: 1 })),
  getChat: vi.fn(),
  getFileLink: vi.fn(async () => ''),
}));

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: redisState,
}));

vi.mock('node-telegram-bot-api', () => ({
  default: class MockTelegramBot {
    getUpdates = telegramMock.getUpdates;
    getMe = telegramMock.getMe;
    getChatMember = telegramMock.getChatMember;
    deleteMessage = telegramMock.deleteMessage;
    sendMessage = telegramMock.sendMessage;
    getChat = telegramMock.getChat;
    getFileLink = telegramMock.getFileLink;
  },
}));

import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { MediaController } from '@gitroom/backend/api/routes/media.controller';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { GenerateImageTool } from '@gitroom/nestjs-libraries/chat/tools/generate.image.tool';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { SubscriptionRepository } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.repository';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { DiscordProvider } from '@gitroom/nestjs-libraries/integrations/social/discord.provider';
import { TelegramProvider } from '@gitroom/nestjs-libraries/integrations/social/telegram.provider';
import { WordpressProvider } from '@gitroom/nestjs-libraries/integrations/social/wordpress.provider';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

process.env.JWT_SECRET = 't17-security-verification-secret';
process.env.FRONTEND_URL = 'http://localhost:4200';

const recordedResponse = () => {
  const headers: Record<string, string> = {};
  const state: {
    status: number;
    contentType?: string;
    body?: unknown;
    sent?: string;
  } = { status: 200 };
  const response = {
    header(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return response;
    },
    status(code: number) {
      state.status = code;
      return response;
    },
    type(contentType: string) {
      state.contentType = contentType;
      return response;
    },
    json(body: unknown) {
      state.body = body;
      return response;
    },
    send(body: string) {
      state.sent = body;
      return response;
    },
  };
  return { response: response as any, headers, state };
};

beforeEach(() => {
  redisState.store.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('PSA-2026-AD91TP: WordPress post type validation on PostActivity -> WordpressProvider', () => {
  const wpDomain = 'https://wp.example.test';
  const cover = 'https://fixtureaccount.blob.core.windows.net/postiz/dev/org-1/cover.png';
  const wpChannel = {
    profile: 'wp-site',
    internalId: '42',
    token: Buffer.from(
      JSON.stringify({ domain: wpDomain, username: 'editor', password: 'secret' })
    ).toString('base64'),
    organizationId: 'org-1',
  } as Integration;

  const runPostActivity = (settings: Record<string, unknown>) => {
    const provider = new WordpressProvider();
    const activity = new PostActivity(
      Object.create(PostsService.prototype),
      undefined!,
      { getSocialIntegration: () => provider } as any,
      { decryptTokens: async (v: Integration) => v } as any,
      undefined!,
      undefined!,
      { client: { getRawClient: () => ({ workflow: { start: async () => {} } }) } } as any,
      undefined!
    );
    return activity.postSocialPending(
      { ...wpChannel, providerIdentifier: provider.identifier },
      [
        {
          id: 'wp-post-1',
          content: '<p>Hello WordPress</p>',
          settings: JSON.stringify(settings),
          image: '[]',
        } as Post,
      ]
    );
  };

  it('rejects a removed/undeclared WordPress post type before cover download or post write', async () => {
    const requests: Request[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const req = new Request(url, init);
      requests.push(req);
      if (url.endsWith('/wp-json/wp/v2/types')) {
        return Response.json({ post: { rest_base: 'posts' } });
      }
      throw new Error(`Unexpected downstream fetch: ${req.method} ${url}`);
    });

    await expect(
      runPostActivity({
        title: 'Removed type draft',
        type: 'removed_cpt',
        main_image: { id: 'cover-1', path: cover },
      })
    ).rejects.toThrow(/removed_cpt|not available|Invalid/i);

    expect(requests.map((r) => [r.method, r.url])).toEqual([
      ['GET', `${wpDomain}/wp-json/wp/v2/types`],
    ]);
  });

  it('publishes when the declared WordPress post type is present on the connected site', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP478AAAAOBAUCnYaqpAAAAAElFTkSuQmCC',
      'base64'
    );
    const requests: Request[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const req = new Request(url, init);
      requests.push(req);
      if (url.endsWith('/wp-json/wp/v2/types')) {
        return Response.json({ post: { rest_base: 'posts' } });
      }
      if (url === cover) {
        return new Response(png, { headers: { 'content-type': 'image/png' } });
      }
      if (url.endsWith('/wp-json/wp/v2/media')) {
        return Response.json({ id: 81 }, { status: 201 });
      }
      if (url.endsWith('/wp-json/wp/v2/posts')) {
        return Response.json({ id: 92, link: `${wpDomain}/article` }, { status: 201 });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const result = await runPostActivity({
      title: 'Valid post',
      type: 'posts',
      main_image: { id: 'cover-1', path: cover },
    });

    expect(requests.map((r) => [r.method, r.url])).toEqual([
      ['GET', `${wpDomain}/wp-json/wp/v2/types`],
      ['GET', cover],
      ['POST', `${wpDomain}/wp-json/wp/v2/media`],
      ['POST', `${wpDomain}/wp-json/wp/v2/posts`],
    ]);
    expect(result).toMatchObject([{ status: 'completed', postId: '92' }]);
  });
});

describe('PSA-2026-X4710P & PSA-2026-6B4FK5: Auth plain-text errors, Redis OAuth handoff ref, and merchant SSO', () => {
  const buildAuth = (opts: {
    user?: any;
    providerManager?: any;
    ssoService?: any;
  } = {}) => {
    const userService = {
    storeProviderToken: UsersRepository.prototype.storeProviderToken,
    loadProviderToken: UsersRepository.prototype.loadProviderToken,
      getUserByEmail: vi.fn().mockResolvedValue(opts.user ?? null),
      getUserByProvider: vi.fn().mockResolvedValue(opts.user ?? null),
    };
    const organizationService = {
      createOrgAndUser: vi.fn().mockResolvedValue({
        id: 'org-new',
        users: [{ user: { id: 'user-new', email: 'new@example.test', providerName: 'GOOGLE' } }],
      }),
      getSsoWorkspaceId: vi.fn().mockResolvedValue('org-sso-1'),
      getActiveMembership: vi.fn().mockResolvedValue(false),
      addUserToOrg: vi.fn().mockResolvedValue(false),
      getCount: vi.fn().mockResolvedValue(1),
    };
    const emailService = { hasProvider: () => false, sendEmailSync: vi.fn() };
    const attributionService = { lead: vi.fn().mockResolvedValue(undefined) };
    const authService = new AuthService(
      userService as never,
      organizationService as never,
      emailService as never,
      (opts.providerManager ?? {}) as never,
      (opts.ssoService ?? { verifyToken: vi.fn() }) as never,
      attributionService as never
    );
    const controller = new AuthController(authService);
    return { controller, authService, userService, organizationService };
  };

  it('PSA-2026-6B4FK5: enforces server-side Redis handoff ref (rejects raw/expired/cross-provider tokens) and keeps production self-registration closed', async () => {
    const mockGoogle = {
      getToken: vi.fn(async () => 'raw-google-access-token'),
      getUser: vi.fn(async (token: string) =>
        token === 'raw-google-access-token'
          ? { id: 'g-123', email: 'oauth@example.test' }
          : null
      ),
    };
    const { controller, authService } = buildAuth({
      user: null,
      providerManager: { getProvider: () => mockGoogle },
    });

    const invalid = Object.assign(new CreateOrgUserDto(), { provider: 'GOOGLE', providerToken: 'missing-local-ref' });
    const req = { headers: {}, cookies: {} } as any;
    for (const route of ['login', 'register'] as const) {
      const response = recordedResponse();
      vi.spyOn(authService, 'routeAuth').mockRejectedValueOnce(new Error('Local fixture rejected'));
      await controller[route](req, invalid as any, response.response, '127.0.0.1', 'vitest');
      expect(response.state).toMatchObject({ status: 400, contentType: 'text/plain', sent: 'Local fixture rejected' });
    }

    // Under production config (SELF_REGISTRATION_ENABLED=false), unknown user OAuth is rejected (403)
    const stateToken = authService.createOAuthStateToken('GOOGLE', 'state-1');
    await expect(
      authService.checkExists('GOOGLE', 'code-1', undefined, 'state-1', stateToken)
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Controlled fixture where registration is enabled to verify the 1h Redis handoff mechanism
    vi.spyOn(authService, 'canRegister').mockResolvedValue(true);
    const handoff = await authService.checkExists(
      'GOOGLE',
      'code-1',
      undefined,
      'state-1',
      stateToken
    );
    expect(handoff.token).toBeTruthy();
    expect(handoff.token).not.toBe('raw-google-access-token');
    expect(redisState.set).toHaveBeenCalledWith(
      `providerToken:GOOGLE:${handoff.token}`,
      'raw-google-access-token',
      'EX',
      3600
    );

    // Cross-provider ref (stored under GOOGLE, used on GITHUB) must fail
    await expect(
      authService.routeAuth(
        'GITHUB' as any,
        Object.assign(new CreateOrgUserDto(), {
          provider: 'GITHUB',
          providerToken: handoff.token,
          company: 'Acme',
        }),
        '127.0.0.1',
        'vitest'
      )
    ).rejects.toThrow('Invalid provider token');

    // Spoofed raw provider token (not a Redis ref) must fail
    await expect(
      authService.routeAuth(
        'GOOGLE' as any,
        Object.assign(new CreateOrgUserDto(), {
          provider: 'GOOGLE',
          providerToken: 'raw-google-access-token',
          company: 'Acme',
        }),
        '127.0.0.1',
        'vitest'
      )
    ).rejects.toThrow('Invalid provider token');

    // Valid ref for matching provider succeeds
    const ok = await authService.routeAuth(
      'GOOGLE' as any,
      Object.assign(new CreateOrgUserDto(), {
        provider: 'GOOGLE',
        providerToken: handoff.token,
        company: 'Acme',
      }),
      '127.0.0.1',
      'vitest'
    );
    expect(ok.jwt).toBeTruthy();

    // Expired/deleted ref must fail
    redisState.store.delete(`providerToken:GOOGLE:${handoff.token}`);
    await expect(
      authService.routeAuth(
        'GOOGLE' as any,
        Object.assign(new CreateOrgUserDto(), {
          provider: 'GOOGLE',
          providerToken: handoff.token,
          company: 'Acme',
        }),
        '127.0.0.1',
        'vitest'
      )
    ).rejects.toThrow('Invalid provider token');

    // Independent merchant SSO flow
    const sso = buildAuth({
      user: { id: 'sso-u-1', email: 'm-1@sso.merchant', providerName: 'GENERIC', providerId: 'm-1', activated: true },
      ssoService: {
        verifyToken: vi.fn().mockResolvedValue({ merchantId: 'm-1', merchantName: 'Merchant 1' }),
      },
    });
    const ssoRes = recordedResponse();
    await sso.controller.ssoLogin({ auth_code: 'valid-sso' }, ssoRes.response);
    expect(ssoRes.state.status).toBe(200);
    expect(ssoRes.headers.auth).toBeTruthy();
    expect(ssoRes.headers.showorg).toBe('org-sso-1');
  });
});

describe('PSA-2026-2EAZAA: Telegram server-confirmed pairing isolation', () => {
  it('binds org A and org B to their respective server-paired chats and rejects expired/unpaired codes', async () => {
    const provider = new TelegramProvider();
    const pairA = await provider.generateAuthUrl();
    const pairB = await provider.generateAuthUrl();

    telegramMock.getUpdates.mockResolvedValueOnce([
      { update_id: 10, message: { text: `/connect ${pairA.codeVerifier}`, chat: { id: -100111 }, message_id: 1 } },
    ]);
    const resA = await provider.getBotId({ word: pairA.codeVerifier });
    expect(resA).toEqual({ chatId: -100111 });

    telegramMock.getUpdates.mockResolvedValueOnce([
      { update_id: 11, channel_post: { text: `/connect ${pairB.codeVerifier}`, chat: { id: -100222 }, message_id: 2 } },
    ]);
    const resB = await provider.getBotId({ word: pairB.codeVerifier });
    expect(resB).toEqual({ chatId: -100222 });

    telegramMock.getChat.mockImplementation(async (chatId: string) => ({
      id: Number(chatId),
      title: chatId === '-100111' ? 'Org A Channel' : 'Org B Channel',
      username: chatId === '-100111' ? 'org_a_chat' : 'org_b_chat',
    }));

    telegramMock.getChat.mockRejectedValueOnce(new Error('Temporary Telegram failure'));
    await expect(provider.authenticate({ code: '', codeVerifier: pairA.codeVerifier })).rejects.toThrow('Temporary Telegram failure');
    const authA = await provider.authenticate({ code: '', codeVerifier: pairA.codeVerifier });
    expect(authA).toMatchObject({ id: 'org_a_chat', accessToken: '-100111' });

    // Reusing org A's consumed pairing code or an expired/forged code must fail
    const replayA = await provider.authenticate({ code: '', codeVerifier: pairA.codeVerifier });
    expect(replayA).toBe('No chat found');

    const forged = await provider.authenticate({ code: '', codeVerifier: 'forged-word' });
    expect(forged).toBe('No chat found');

    const authB = await provider.authenticateForCallback(pairB.codeVerifier, 'authorized-state');
    expect(authB).toMatchObject({ id: 'org_b_chat', accessToken: '-100222' });
    await expect(provider.authenticateForCallback(pairB.codeVerifier, 'authorized-state'))
      .resolves.toMatchObject({ id: 'org_b_chat' });
    await expect(provider.authenticateForCallback(pairB.codeVerifier, 'different-state'))
      .resolves.toBe('No chat found');
  });
});

describe('PSA-2026-XG31KA: Discord guild channel ownership check on post & comment', () => {
  it('blocks both post and comment with 0 sends when the channel is not in the connected guild', async () => {
    const provider = new DiscordProvider();
    const calls: string[] = [];

    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      if (url.endsWith('/guilds/guild-1/channels')) {
        return Response.json([{ id: 'other-room', name: 'general', type: 0 }]);
      }
      throw new Error(`Unexpected Discord write: ${url}`);
    });

    await expect(
      provider.post('guild-1', 'token', [
        { id: 'p1', message: 'Hello', settings: { channel: 'retired-room' }, media: [] },
      ])
    ).rejects.toThrow();

    await expect(
      provider.comment(
        'guild-1',
        'thread-1',
        undefined,
        'token',
        [{ id: 'p2', message: 'Reply', settings: { channel: 'retired-room' }, media: [] }],
        {} as Integration
      )
    ).rejects.toThrow();

    expect(calls).toEqual([
      'https://discord.com/api/guilds/guild-1/channels',
      'https://discord.com/api/guilds/guild-1/channels',
    ]);
  });
});

describe('PSA-2026-6DAJ4T: Workspace tags cross-org update isolation', () => {
  it('updates own org tag and rejects cross-org tag edit leaving both orgs unchanged', async () => {
    const tagRows = new Map<string, { id: string; orgId: string; name: string; color: string }>([
      ['tag-a', { id: 'tag-a', orgId: 'org-a', name: 'Launch A', color: '#111111' }],
      ['tag-b', { id: 'tag-b', orgId: 'org-b', name: 'Launch B', color: '#222222' }],
    ]);

    const prismaTagsModel = {
      tags: {
        update: vi.fn(async ({ where, data }: any) => {
          const existing = tagRows.get(where.id);
          if (!existing || existing.orgId !== where.orgId) {
            throw new Error('Record to update not found.');
          }
          const updated = { ...existing, ...data };
          tagRows.set(where.id, updated);
          return updated;
        }),
      },
    };

    const repo = new PostsRepository(
      {} as any,
      {} as any,
      {} as any,
      { model: prismaTagsModel } as any,
      {} as any
    );
    const service = Object.create(PostsService.prototype) as PostsService;
    (service as any)._postRepository = repo;
    const controller = new PostsController(
      service,
      {} as any,
      {} as any,
      {} as any
    );

    // Org A edits Org A's tag -> succeeds
    const updated = await controller.editTag(
      { id: 'org-a' } as Organization,
      { name: 'Launch A v2', color: '#333333' },
      'tag-a'
    );
    expect(updated).toMatchObject({ id: 'tag-a', orgId: 'org-a', name: 'Launch A v2', color: '#333333' });

    // Stale Tab A form submits against Tab B (showorg = org-b) targeting tag-a -> fails
    await expect(
      controller.editTag(
        { id: 'org-b' } as Organization,
        { name: 'Hijacked', color: '#ff0000' },
        'tag-a'
      )
    ).rejects.toThrow('Record to update not found.');

    expect(tagRows.get('tag-a')).toEqual({
      id: 'tag-a',
      orgId: 'org-a',
      name: 'Launch A v2',
      color: '#333333',
    });
    expect(tagRows.get('tag-b')).toEqual({
      id: 'tag-b',
      orgId: 'org-b',
      name: 'Launch B',
      color: '#222222',
    });
  });
});

describe('PSA-2026-AE19ST: AI image monthly quota concurrency across Dashboard & MCP', () => {
  const buildBillingHarness = () => {
    const creditRows: { id: string; organizationId: string; type: string; credits: number; createdAt: Date }[] = [];
    const mediaRows: { id: string; organizationId: string; path: string }[] = [];
    const orgLocks = new Map<string, Promise<void>>();

    const withOrgLock = async <T>(orgId: string, fn: () => Promise<T>): Promise<T> => {
      const prev = orgLocks.get(orgId) ?? Promise.resolve();
      let release!: () => void;
      const next = new Promise<void>((resolve) => {
        release = resolve;
      });
      orgLocks.set(orgId, prev.then(() => next));
      await prev;
      try {
        return await fn();
      } finally {
        release();
      }
    };

    const tx = {
      organization: {
        update: vi.fn(async ({ where }: any) => ({ id: where.id })),
      },
      credits: {
        findUnique: async ({ where }: any) =>
          creditRows.find((r) => r.id === where.id),
        groupBy: vi.fn(async ({ where }: any) => {
          const sum = creditRows
            .filter(
              (r) =>
                r.organizationId === where.organizationId &&
                r.type === where.type &&
                r.createdAt >= where.createdAt.gte
            )
            .reduce((acc, r) => acc + r.credits, 0);
          return sum > 0
            ? [{ organizationId: where.organizationId, _sum: { credits: sum } }]
            : [];
        }),
        create: vi.fn(async ({ data }: any) => {
          const row = {
            id: `cred-${creditRows.length + 1}`,
            ...data,
            createdAt: new Date(),
          };
          creditRows.push(row);
          return { id: row.id };
        }),
      },
    };

    // Wrap $transaction to serialize per organizationId (matching PostgreSQL tx.organization.update row lock)
    const txModel = {
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<any>) => {
        let locked = false;
        const wrappedTx = {
          organization: {
            update: async (args: any) => {
              if (!locked) {
                locked = true;
                throw new Error('Internal: use outer lock');
              }
              return tx.organization.update(args);
            },
          },
          credits: tx.credits,
        };
        // Peek orgId by intercepting the first organization.update call
        let orgId = 'unknown';
        try {
          await cb({
            organization: {
              update: async (args: any) => {
                orgId = args.where.id;
                throw new Error('__PEEK_ORG__');
              },
            },
            credits: tx.credits,
          } as any);
        } catch (err: any) {
          if (err?.message !== '__PEEK_ORG__') throw err;
        }
        return withOrgLock(orgId, () => cb(tx));
      }),
    };

    const creditsModel = {
      credits: {
        ...tx.credits,
        updateMany: async ({ where, data }: any) => {
          const rows = creditRows.filter(row => where.id.in.includes(row.id) && row.organizationId === where.organizationId);
          rows.forEach(row => Object.assign(row, data));
          return { count: rows.length };
        },
        deleteMany: vi.fn(async ({ where }: any) => {
          const idx = creditRows.findIndex(
            (r) => r.id === where.id && r.organizationId === where.organizationId
          );
          if (idx >= 0) creditRows.splice(idx, 1);
          return { count: idx >= 0 ? 1 : 0 };
        }),
      },
    };

    const subRepo = new SubscriptionRepository(
      { model: { subscription: { findFirst: vi.fn(async () => ({ subscriptionTier: 'STANDARD', updatedAt: new Date() })) } } } as any,
      {} as any,
      {} as any,
      { model: creditsModel } as any,
      {} as any,
      {} as any,
      {} as any,
      { model: txModel } as any
    );

    const subService = new SubscriptionService(
      subRepo,
      {} as any,
      {} as any,
      {} as any
    );
    vi.spyOn(subService, 'creditsLimit').mockResolvedValue({
      from: (require('dayjs'))().startOf('month'),
      max: 1,
    });
    vi.spyOn(subService, 'checkCredits').mockResolvedValue({ credits: 1 });

    const openAi = {
      generateImage: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 20));
        return 'base64-png-data';
      }),
    };

    const mediaRepo = {
      unfinishedGenerationId: async () => undefined,
      findGeneratedMedia: async (org: string, id: string) =>
        mediaRows.find((m) => m.id === id && m.organizationId === org),
      stageGeneratedMedia: async (
        organizationId: string,
        id: string,
        _credit: string,
        _lease: Date,
        path: string
      ) => {
        const row = { id, organizationId, path, status: 'processing' };
        mediaRows.push(row);
        return row;
      },
      finishGeneratedMedia: async (
        org: string,
        id: string,
        creditId: string
      ) => {
        const row = mediaRows.find(
          (m) => m.organizationId === org && m.id === id
        )!;
        const credit = creditRows.find(
          (c) => c.organizationId === org && c.id === creditId
        )!;
        Object.assign(credit, { mediaId: id });
        return Object.assign(row, { status: 'ready' });
      },
    };
    const mediaService = new MediaService(
      mediaRepo as any,
      openAi as any,
      subService,
      undefined!,
      undefined!
    );
    vi.spyOn((mediaService as any).storage, 'uploadSimple').mockResolvedValue(
      'https://cdn.example.test/gen.png'
    );

    const mediaController = new MediaController(mediaService, subService);
    const mcpTool = new GenerateImageTool(mediaService).run();

    return { creditRows, mediaRows, openAi, mediaController, mcpTool, subService };
  };

  it.each(['Dashboard', 'MCP'])(
    'allows only the first request (%s) when Dashboard and MCP race for the last credit, refunds on error, and isolates org B',
    async (winner) => {
      vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_123');
      const h = buildBillingHarness();
      const orgA = { id: 'org-a', paymentId: 'cus_a' } as Organization;
      const orgB = { id: 'org-b', paymentId: 'cus_b' } as Organization;

      const dashboard = () =>
        h.mediaController.generateImage(orgA, {} as any, 'A sunset');
      const mcp = () =>
        h.mcpTool.execute!({ prompt: 'A sunset' }, {
          requestContext: new Map([['organization', JSON.stringify(orgA)]]),
        } as any);
      const first = winner === 'Dashboard' ? dashboard() : mcp();
      await vi.waitFor(
        () => expect(h.openAi.generateImage).toHaveBeenCalledOnce(),
        { interval: 1 }
      );
      const second = winner === 'Dashboard' ? mcp() : dashboard();
      const [saved, refused] = await Promise.all([first, second]);
      if (winner === 'Dashboard') {
        expect(saved).toHaveProperty('output');
        expect(refused).toEqual({
          error: 'No AI image credits are available on this account.',
        });
      } else {
        expect(saved).toHaveProperty('path');
        expect(refused).toBe(false);
      }
      expect(h.openAi.generateImage).toHaveBeenCalledTimes(1);
      expect(
        h.creditRows.filter((r) => r.organizationId === 'org-a')
      ).toHaveLength(1);

      // Org B's quota is completely independent
      const orgBRes = await h.mediaController.generateImage(
        orgB,
        {} as any,
        'Org B image'
      );
      expect(orgBRes).toEqual({
        output: 'data:image/png;base64,base64-png-data',
        creditId: h.creditRows.find((row) => row.organizationId === 'org-b')!
          .id,
      });
      expect(
        h.creditRows.filter((r) => r.organizationId === 'org-b')
      ).toHaveLength(1);

      // Refund on generation failure -> retry succeeds for Org C
      const orgC = { id: 'org-c', paymentId: 'cus_c' } as Organization;
      h.openAi.generateImage.mockRejectedValueOnce(new Error('OpenAI 500'));
      await expect(
        h.mediaController.generateImage(orgC, {} as any, 'Fail once')
      ).rejects.toThrow(/AI generation failed/);
      expect(
        h.creditRows.filter((r) => r.organizationId === 'org-c')
      ).toHaveLength(0);

      const retryOk = await h.mediaController.generateImage(
        orgC,
        {} as any,
        'Retry ok'
      );
      expect(retryOk).toEqual({
        output: 'data:image/png;base64,base64-png-data',
        creditId: h.creditRows.find((row) => row.organizationId === 'org-c')!
          .id,
      });
      expect(
        h.creditRows.filter((r) => r.organizationId === 'org-c')
      ).toHaveLength(1);
    }
  );
});
