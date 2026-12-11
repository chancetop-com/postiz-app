import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';

/**
 * Wayfinder ticket02 evidence (throwaway).
 *
 * Builds the real issuance paths from the v2.26.2 merge tree and runs the real
 * receipt controller in three variants:
 * HEAD - current custom code, no provider binding
 * BIND - custom code + upstream's `provider:${state}` company check
 * STRICT - BIND but missing key is rejected (pre-upgrade states)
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

import { NoAuthIntegrationsController as HeadReceipt } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { NoAuthIntegrationsController as BindReceipt } from './.wf02/receipt.bind';
import { NoAuthIntegrationsController as StrictReceipt } from './.wf02/receipt.strict';
import { IntegrationsController as MergedDashboardIssuer } from './.wf02/merged.dashboard.issuer';
import { PublicIntegrationsController as MergedPublicIssuer } from './.wf02/merged.public.issuer';
import { EnterpriseController as MergedEnterpriseIssuer } from './.wf02/merged.enterprise.issuer';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';

const org = { id: 'org-a', createdAt: new Date(0), isTrailing: false, apiKey: 'key-a' };

const makeProvider = (identifier: string, state: string, verifier: string) => ({
 identifier,
 name: identifier,
 isBetweenSteps: false,
 isChromeExtension: false,
 oneTimeToken: false,
 isWeb3: false,
 generateAuthUrl: vi.fn(async () => ({
 url: `https://platform.example/${identifier}?state=${state}`,
 codeVerifier: verifier,
 state,
 })),
 authenticate: vi.fn(async () => ({
 id: `${identifier}-account`,
 name: 'Channel',
 accessToken: 'at',
 refreshToken: 'rt',
 expiresIn:3600,
 username: 'chan',
 picture: 'https://merchant.example/p.png',
 additionalSettings: [],
 })),
});

const managerFor = (providers: Record<string, any>) =>
 ({
 getAllowedSocialsIntegrations: () => Object.keys(providers),
 getLinkableSocialsIntegrations: () => Object.keys(providers),
 getSocialIntegration: (id: string) => providers[id],
 getMigrationTarget: () => undefined,
 isHiddenProvider: () => false,
 } as any);

const orgService = {
 getOrgById: vi.fn(async () => org),
 getOrgByApiKey: vi.fn(async () => org),
};

const permissions = {
 check: vi.fn(async () => ({ can: () => true })),
 channelLimit: vi.fn(async () => undefined),
};

const integrationService = (overrides: any = {}) => ({
 claimConnectAuthorization: vi.fn(async () => undefined),
 getIntegrationByInternalId: vi.fn(async () => null),
 checkPreviousConnections: vi.fn(async () => false),
 findMigrationOnConnect: vi.fn(async () => undefined),
 findReconnectMigration: vi.fn(async () => undefined),
 createOrUpdateIntegration: vi.fn(async () => ({ id: 'integration-1' })),
 getIntegrationById: vi.fn(async () => undefined),
 ...overrides,
});

const receipt = (Ctor: any, providers: Record<string, any>, overrides: any = {}) =>
 new Ctor(
 managerFor(providers),
 integrationService(overrides),
 { startRefreshWorkflow: vi.fn(async () => undefined) },
 orgService,
 permissions
 );

const settle = async (fn: () => Promise<any>) => {
 try {
 return { ok: true as const, value: await fn() };
 } catch (err: any) {
 return {
 ok: false as const,
 status: err instanceof HttpException ? err.getStatus() : undefined,
 response: err instanceof HttpException ? err.getResponse() : String(err),
 message: err?.message,
 };
 }
};

beforeEach(() => {
 redis.store.clear();
 vi.clearAllMocks();
 process.env.FRONTEND_URL = 'https://postiz.example';
});

afterEach(() => {
 delete process.env.FRONTEND_URL;
});

describe('A. what each merged entrance writes at issuance', () => {
 it('dashboard /social/:integration writes provider:<state>', async () => {
 const issuer = new MergedDashboardIssuer(
 managerFor({ facebook: makeProvider('facebook', 's-dash', 'v-a') }),
 {} as any,
 {} as any,
 {} as any,
 {} as any,
 permissions as any
 );
 const res = await issuer.getIntegrationUrl(
 'facebook',
 '',
 '',
 '',
 '',
 org as any
 );
 expect(res).toEqual({
 url: expect.stringContaining('state=s-dash'),
 });
 expect(redis.store.get('provider:s-dash')).toBe('facebook');
 expect(redis.store.get('login:s-dash')).toBe('v-a');
 expect(redis.store.get('organization:s-dash')).toBe('org-a');
 });

 it('public API /social/:integration writes provider:<state>', async () => {
 const issuer = new MergedPublicIssuer(
 {} as any,
 {} as any,
 {} as any,
 {} as any,
 managerFor({ facebook: makeProvider('facebook', 's-pub', 'v-a') }),
 {} as any,
 {} as any,
 {} as any,
 orgService as any,
 {} as any,
 {} as any
 );
 const res = await issuer.getIntegrationUrl(
 'facebook',
 '',
 org as any,
 {} as any
 );
 expect(res).toEqual({ url: expect.stringContaining('state=s-pub') });
 expect(redis.store.get('provider:s-pub')).toBe('facebook');
 });

 it('enterprise /url writes provider:<state>', async () => {
 const issuer = new MergedEnterpriseIssuer(
 managerFor({ facebook: makeProvider('facebook', 's-ent', 'v-a') }),
 orgService as any,
 {} as any,
 {} as any
 );
 vi.spyOn(issuer as any, 'verifyEnterpriseToken').mockReturnValue({
 redirectUrl: 'https://merchant.example/done',
 apiKey: 'key-a',
 provider: 'facebook',
 webhookUrl: 'https://merchant.example/hook',
 });
 await issuer.redirectParams('signed');
 expect(redis.store.get('provider:s-ent')).toBe('facebook');
 expect(redis.store.get('organization:s-ent')).toBe('org-a');
 });
});

describe('B. provider A state replayed at provider B callback', () => {
 const B = (state: string) => {
 redis.store.set(`login:${state}`, 'v-a');
 redis.store.set(`organization:${state}`, 'org-a');
 redis.store.set(`provider:${state}`, 'facebook');
 };

 it('HEAD: no binding, B connects into the signing organisation', async () => {
 B('s1');
 const providers = {
 facebook: makeProvider('facebook', 's1', 'v-a'),
 tiktok: makeProvider('tiktok', 'other', 'other'),
 };
 const svc = integrationService();
 const ctrl = new HeadReceipt(
 managerFor(providers),
 svc,
 { startRefreshWorkflow: vi.fn(async () => undefined) },
 orgService,
 permissions
 );
 const res = await settle(() =>
 ctrl.connectSocialMedia('tiktok', {
 state: 's1',
 code: 'code-b',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(true);
 expect(providers.tiktok.authenticate).toHaveBeenCalledTimes(1);
 // args: [, , org, , , , internalId, providerIdentifier]
 expect(svc.createOrUpdateIntegration.mock.calls[0][2]).toBe('org-a');
 expect(svc.createOrUpdateIntegration.mock.calls[0][7]).toBe('tiktok');
 });

 it('BIND: rejected with400 before authenticate', async () => {
 B('s2');
 const providers = {
 facebook: makeProvider('facebook', 's2', 'v-a'),
 tiktok: makeProvider('tiktok', 'other', 'other'),
 };
 const res = await settle(() =>
 receipt(BindReceipt, providers).connectSocialMedia('tiktok', {
 state: 's2',
 code: 'code-b',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(false);
 expect(res.status).toBe(400);
 expect(providers.tiktok.authenticate).not.toHaveBeenCalled();
 });

 it('BIND: matching provider still connects', async () => {
 B('s3');
 redis.store.set('provider:s3', 'facebook');
 const providers = {
 facebook: makeProvider('facebook', 's3', 'v-a'),
 tiktok: makeProvider('tiktok', 'other', 'other'),
 };
 const res = await settle(() =>
 receipt(BindReceipt, providers).connectSocialMedia('facebook', {
 state: 's3',
 code: 'code-a',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(true);
 expect(providers.facebook.authenticate).toHaveBeenCalledTimes(1);
 });
});

describe('C. state minted before the upgrade (no provider:<state>)', () => {
 const preUpgrade = () => {
 redis.store.set('login:s-old', 'v-a');
 redis.store.set('organization:s-old', 'org-a');
 };

 it('BIND allows it for the rest of the hour', async () => {
 preUpgrade();
 const providers = {
 facebook: makeProvider('facebook', 's-old', 'v-a'),
 tiktok: makeProvider('tiktok', 'other', 'other'),
 };
 const res = await settle(() =>
 receipt(BindReceipt, providers).connectSocialMedia('tiktok', {
 state: 's-old',
 code: 'code-b',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(true);
 });

 it('STRICT rejects it', async () => {
 preUpgrade();
 const providers = {
 facebook: makeProvider('facebook', 's-old', 'v-a'),
 tiktok: makeProvider('tiktok', 'other', 'other'),
 };
 const res = await settle(() =>
 receipt(StrictReceipt, providers).connectSocialMedia('tiktok', {
 state: 's-old',
 code: 'code-b',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(false);
 expect(res.status).toBe(400);
 });
});

describe('D. Connect Link states', () => {
 const links = () => new ConnectLinkRepository();

 it('binding is enforced by claimAuthorization before finishOAuth', async () => {
 const store = links();
 await store.storeLink('tok-1', { org: 'org-a', integration: 'x' });
 await store.startAuthorization('state-link', 'tok-1', 'verifier-l');
 const providers = {
 x: makeProvider('x', 'state-link', 'verifier-l'),
 tiktok: makeProvider('tiktok', 'other', 'other'),
 };
 const ctrl = receipt(HeadReceipt, providers, {
 claimConnectAuthorization: (s: string, p: string) =>
 store.claimAuthorization(s, p),
 });
 const res = await settle(() =>
 ctrl.connectSocialMedia('tiktok', {
 state: 'state-link',
 code: 'c',
 timezone:0,
 } as any)
 );
 expect(res.ok).toBe(false);
 expect(res.status).toBe(400);
 expect(res.message).toContain('Invalid connection state for this provider');
 // a rejected cross-provider attempt does not burn the state
 expect(redis.store.has('connectOAuth:state-link')).toBe(true);
 });

 it('matching provider consumes the state; a second callback falls through', async () => {
 const store = links();
 await store.storeLink('tok-2', { org: 'org-a', integration: 'x' });
 await store.startAuthorization('state-ok', 'tok-2', 'verifier-l');
 const providers = { x: makeProvider('x', 'state-ok', 'verifier-l') };
 const ctrl = receipt(HeadReceipt, providers, {
 claimConnectAuthorization: (s: string, p: string) =>
 store.claimAuthorization(s, p),
 });
 const first = await settle(() =>
 ctrl.connectSocialMedia('x', {
 state: 'state-ok',
 code: 'c',
 timezone:0,
 } as any)
 );
 expect(first.ok).toBe(true);
 const second = await settle(() =>
 ctrl.connectSocialMedia('x', {
 state: 'state-ok',
 code: 'c',
 timezone:0,
 } as any)
 );
 expect(second.ok).toBe(false);
 expect(second.status).toBe(400);
 });
});

describe('E. rejection shape', () => {
 it('dashboard cross-provider rejection is a bare400 message', async () => {
 redis.store.set('login:s9', 'v-a');
 redis.store.set('organization:s9', 'org-a');
 redis.store.set('provider:s9', 'facebook');
 const providers = {
 facebook: makeProvider('facebook', 's9', 'v-a'),
 tiktok: makeProvider('tiktok', 'other', 'other'),
 };
 const res = await settle(() =>
 receipt(BindReceipt, providers).connectSocialMedia('tiktok', {
 state: 's9',
 code: 'b',
 timezone:0,
 } as any)
 );
 expect(res.status).toBe(400);
 // string response -> Nest's default filter renders
 // {"statusCode":400,"message":"..."} to the browser
 expect(res.response).toBe(
 'This connection link expired or was already used, please connect the channel again'
 );
 });
});
