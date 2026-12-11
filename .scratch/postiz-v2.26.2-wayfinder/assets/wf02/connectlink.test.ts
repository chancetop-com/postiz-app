import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';

/**
 * Wayfinder ticket02 follow-up evidence: does the strict missing-key policy
 * break Connect Link states? The custom startConnectLink writes only
 * connectOAuth:<state>; it never writes login:<state> or provider:<state>.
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

import { NoAuthIntegrationsController as BindReceipt } from './.wf02/receipt.bind';
import { NoAuthIntegrationsController as StrictReceipt } from './.wf02/receipt.strict';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';

const org = { id: 'org-a', createdAt: new Date(0), isTrailing: false, apiKey: 'key-a' };

const provider = {
 identifier: 'x',
 name: 'X',
 isBetweenSteps: false,
 isChromeExtension: false,
 oneTimeToken: false,
 isWeb3: false,
 authenticate: vi.fn(async () => ({
 id: 'x-account',
 name: 'Channel',
 accessToken: 'at',
 refreshToken: 'rt',
 expiresIn:3600,
 username: 'chan',
 picture: 'https://merchant.example/p.png',
 additionalSettings: [],
 })),
};

const manager = {
 getAllowedSocialsIntegrations: () => ['x'],
 getSocialIntegration: () => provider,
} as any;

const permissions = {
 check: vi.fn(async () => ({ can: () => true })),
 channelLimit: vi.fn(async () => undefined),
};

const service = (links: ConnectLinkRepository) => ({
 claimConnectAuthorization: (state: string, p: string) =>
 links.claimAuthorization(state, p),
 getIntegrationByInternalId: vi.fn(async () => null),
 checkPreviousConnections: vi.fn(async () => false),
 createOrUpdateIntegration: vi.fn(async () => ({ id: 'integration-1' })),
});

const ctrl = (Ctor: any, links: ConnectLinkRepository) =>
 new Ctor(
 manager,
 service(links),
 { startRefreshWorkflow: vi.fn(async () => undefined) },
 { getOrgById: vi.fn(async () => org) },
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

describe('Connect Link callback when the state carries no provider key', () => {
 const linkState = async () => {
 const links = new ConnectLinkRepository();
 await links.storeLink('tok', { org: 'org-a', integration: 'x' });
 await links.startAuthorization('state-link', 'tok', 'verifier-l');
 return links;
 };

 it('BIND lets it through (claimAuthorization already matched the provider)', async () => {
 const links = await linkState();
 const res = await settle(() =>
 ctrl(BindReceipt, links).connectSocialMedia('x', {
 state: 'state-link',
 code: 'c',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(true);
 });

 it('STRICT rejects every Connect Link callback', async () => {
 const links = await linkState();
 const res = await settle(() =>
 ctrl(StrictReceipt, links).connectSocialMedia('x', {
 state: 'state-link',
 code: 'c',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(false);
 expect(res.status).toBe(400);
 });
});
