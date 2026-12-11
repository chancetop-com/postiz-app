import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';

/**
 * Which receipt paths break under upstream's exact predicate
 * (`!storedVerifier`)? Connect Link writes no login: key; Telegram's state does.
 */

const redis = vi.hoisted(() => {
 const store = new Map<string, string>();
 return {
 store,
 get: vi.fn(async (key: string) => store.get(key) ?? null),
 set: vi.fn(async (key: string, value: string) => {
 store.set(key, value);
 return 'OK';
 }),
 del: vi.fn(async (key: string) => (store.delete(key) ?1 :0)),
 };
});

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
 ioRedis: redis,
}));

import { NoAuthIntegrationsController as UpstreamPredicate } from './.wf02/receipt.bind';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';

const org = { id: 'org-a', createdAt: new Date(0), isTrailing: false, apiKey: 'k' };

const baseProvider = (identifier: string) => ({
 identifier,
 name: identifier,
 isBetweenSteps: false,
 isChromeExtension: false,
 oneTimeToken: false,
 isWeb3: false,
 authenticate: vi.fn(async () => ({
 id: `${identifier}-acct`,
 name: 'Channel',
 accessToken: 'at',
 refreshToken: 'rt',
 expiresIn:3600,
 username: 'chan',
 picture: 'p',
 additionalSettings: [],
 })),
});

const telegramProvider = {
 ...baseProvider('telegram'),
 authenticate: undefined,
};

const permissions = {
 check: vi.fn(async () => ({ can: () => true })),
 channelLimit: vi.fn(async () => undefined),
};

const make =
 (providers: Record<string, any>, serviceOverrides: any = {}) =>
 new UpstreamPredicate(
 {
 getAllowedSocialsIntegrations: () => Object.keys(providers),
 getSocialIntegration: (id: string) => providers[id],
 } as any,
 {
 claimConnectAuthorization: vi.fn(async () => undefined),
 telegramCallbackState: vi.fn(async (state: string) => ({
 verifier: redis.store.get(`login:${state}`) ?? null,
 org: redis.store.get(`organization:${state}`) ?? null,
 refresh: redis.store.get(`refresh:${state}`) ?? null,
 onboarding: redis.store.get(`onboarding:${state}`) ?? null,
 })),
 completeTelegramCallback: vi.fn(async () => undefined),
 getIntegrationByInternalId: vi.fn(async () => null),
 findMigrationOnConnect: vi.fn(async () => undefined),
 findReconnectMigration: vi.fn(async () => undefined),
 checkPreviousConnections: vi.fn(async () => false),
 createOrUpdateIntegration: vi.fn(async () => ({ id: 'i-1' })),
 authenticateTelegram: vi.fn(async () => ({
 id: 'tg-acct',
 name: 'TG',
 accessToken: 'at',
 refreshToken: 'rt',
 expiresIn:3600,
 username: 'tg',
 picture: 'p',
 additionalSettings: [],
 })),
 ...serviceOverrides,
 } as any,
 { startRefreshWorkflow: vi.fn(async () => undefined) } as any,
 { getOrgById: vi.fn(async () => org) } as any,
 permissions
 );

const settle = async (fn: () => Promise<any>) => {
 try {
 return { ok: true as const, value: await fn() };
 } catch (err: any) {
 return {
 ok: false as const,
 status: err instanceof HttpException ? err.getStatus() : undefined,
 message: err?.message,
 };
 }
};

beforeEach(() => {
 redis.store.clear();
 vi.clearAllMocks();
});

describe("upstream predicate (!storedVerifier)", () => {
 it('breaks Connect Link (state has only connectOAuth:)', async () => {
 const links = new ConnectLinkRepository();
 await links.storeLink('tok', { org: 'org-a', integration: 'x' });
 await links.startAuthorization('state-link', 'tok', 'verifier-l');
 const ctrl = make(
 { x: baseProvider('x') },
 {
 claimConnectAuthorization: (s: string, p: string) =>
 links.claimAuthorization(s, p),
 }
 );
 const res = await settle(() =>
 ctrl.connectSocialMedia('x', { state: 'state-link', code: 'c', timezone:0 } as any)
 );
 expect(res.ok).toBe(false);
 expect(res.status).toBe(400);
 });

 it('does not break Telegram (dashboard state writes login:)', async () => {
 redis.store.set('login:tg-state', 'word');
 redis.store.set('organization:tg-state', 'org-a');
 const ctrl = make({ telegram: telegramProvider });
 const res = await settle(() =>
 ctrl.connectSocialMedia('telegram', {
 state: 'tg-state',
 code: 'word||tg-state',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(true);
 });
});
