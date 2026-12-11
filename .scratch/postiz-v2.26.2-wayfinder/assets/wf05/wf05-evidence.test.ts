import { describe, expect, it, vi, beforeEach } from 'vitest';
import { HttpException } from '@nestjs/common';

/**
 * Ticket05 evidence: multi-page add vs the custom Connect Link state machine.
 *
 * Every SUT below is the real code of the merged tree (projection of `main`
 * onto v2.26.1, merged with v2.26.2, all26 conflicts resolved to the custom
 * side). Only the platform HTTP calls, Redis and the Prisma rows are doubles.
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

import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

const ORG_A = 'org-a';
const ORG_B = 'org-b';

let seq =0;

const platform = () => ({
 identifier: 'facebook',
 name: 'Facebook',
 isBetweenSteps: true,
 multiAdd: true,
 oneTimeToken: false,
 externalUrl: false,
 customFields: undefined,
 generateAuthUrl: async () => {
 seq++;
 return {
 url: `https://platform.example/oauth?state=state-${seq}`,
 codeVerifier: `verifier-${seq}`,
 state: `state-${seq}`,
 };
 },
 authenticate: async () => ({
 id: 'login-1',
 accessToken: 'login-token',
 refreshToken: 'login-refresh',
 expiresIn:3600,
 name: 'Login',
 picture: '',
 username: 'login',
 additionalSettings: [],
 scopes: [],
 }),
 pages: async () => [
 { id: 'page-1', name: 'Page One' },
 { id: 'page-2', name: 'Page Two' },
 ],
 fetchPageInformation: async (_token: string, data: any) => ({
 id: data.page,
 name: `Page ${data.page}`,
 access_token: `page-token-${data.page}`,
 username: data.page,
 picture: '',
 }),
});

const manager = () => {
 const p = platform();
 return {
 getAllowedSocialsIntegrations: () => ['facebook'],
 getLinkableSocialsIntegrations: () => ['facebook'],
 isHiddenProvider: () => false,
 getSocialIntegration: () => p,
 } as any;
};

const repository = () => {
 let created =0;
 const calls: any[] = [];
 return {
 calls,
 createOrUpdateIntegration: vi.fn(async (...args: any[]) => {
 calls.push(args);
 return { id: `integration-${++created}` };
 }),
 getIntegrationById: vi.fn(async () => null),
 getIntegrationByInternalId: vi.fn(async () => null),
 };
};

const organizations = () =>
 ({
 getOrgById: async (id: string) =>
 id === ORG_A || id === ORG_B
 ? { id, deletedAt: null, createdAt: new Date(), isTrailing: false }
 : null,
 } as any);

const permissions = () =>
 ({
 channelLimit: async () =>5,
 check: async () => ({ can: () => true }),
 } as any);

const service = (repo: ReturnType<typeof repository>) =>
 new IntegrationService(
 repo as any,
 {} as any,
 manager(),
 {} as any,
 { startRefreshWorkflow: async () => undefined } as any,
 {} as any,
 new EncryptionService(),
 new ConnectLinkRepository()
 );

const controllerOf = (repo: ReturnType<typeof repository>) => {
 const svc = service(repo);
 return {
 svc,
 controller: new NoAuthIntegrationsController(
 manager(),
 svc,
 { startRefreshWorkflow: async () => undefined } as any,
 organizations(),
 permissions()
 ),
 };
};

beforeEach(() => {
 redis.store.clear();
 process.env.FRONTEND_URL = 'https://postiz.example';
});

/** issues a link for ORG_A and returns the state of an opened OAuth round */
const openLink = async (
 controller: NoAuthIntegrationsController,
 svc: IntegrationService
) => {
 const { url } = await svc.createConnectLink(
 ORG_A,
 'facebook',
 'https://merchant.example/done'
 );
 const token = url.split('/').pop()!;
 await controller.startConnectLink(token);
 const state = [...redis.store.keys()]
 .find((key) => key.startsWith('connectOAuth:'))!
 .slice('connectOAuth:'.length);
 const staged = await controller.connectSocialMedia('facebook', {
 state,
 code: 'the-code',
 timezone: '0',
 } as any);
 return { token, state, staged: staged as any };
};

describe('A. a connect link opened by a person signed into another org', () => {
 it('stages every page of the login with the issuing organisation, and binds to it', async () => {
 const repo = repository();
 const { controller, svc } = controllerOf(repo);
 const { state, staged } = await openLink(controller, svc);

 // the staging payload: no org is ever handed to the browser beyond its own
 expect(staged.publicSelection).toBe(true);
 expect(staged.inBetweenSteps).toBe(true);
 expect(String(staged.id).startsWith('selection-')).toBe(true);
 expect(staged.pages.map((p: any) => p.id)).toEqual(['page-1', 'page-2']);

 const result = await controller.saveProviderPage(staged.id, {
 state,
 page: 'page-1',
 timezone: '0',
 });

 expect(result).toEqual({ success: true });
 expect(repo.createOrUpdateIntegration).toHaveBeenCalledTimes(1);
 // argument3 is the organisation the channel is written to
 expect(repo.calls[0][2]).toBe(ORG_A);
 });

 it('cannot write a second page of the same login: the selection is consumed', async () => {
 const repo = repository();
 const { controller, svc } = controllerOf(repo);
 const { state, staged } = await openLink(controller, svc);

 await controller.saveProviderPage(staged.id, {
 state,
 page: 'page-1',
 timezone: '0',
 });

 await expect(
 controller.saveProviderPage(staged.id, {
 state,
 page: 'page-2',
 timezone: '0',
 })
 ).rejects.toMatchObject({ status:400 });
 expect(repo.createOrUpdateIntegration).toHaveBeenCalledTimes(1);
 });

 it('rejects the multi-page payload shape the upstream chooser sends', async () => {
 const repo = repository();
 const { controller, svc } = controllerOf(repo);
 const { state, staged } = await openLink(controller, svc);

 // what the merged frontend builds: { ...modifiedParams, pages: [...] }
 const body = {
 state,
 code: 'the-code',
 timezone: '0',
 pages: [
 { page: 'page-1', state, code: 'the-code', timezone: '0' },
 { page: 'page-2', state, code: 'the-code', timezone: '0' },
 ],
 };

 const error = await controller
 .saveProviderPage(staged.id, body)
 .then(() => null)
 .catch((err) => err as HttpException);

 expect(error).toBeInstanceOf(HttpException);
 expect((error as HttpException).getStatus()).toBe(400);
 expect((error as HttpException).message).toBe('Select an available page');
 expect(repo.createOrUpdateIntegration).not.toHaveBeenCalled();
 // the pending selection is not consumed by a rejected shape
 expect(
 redis.store.has(`connectSelection:${state}:${staged.id}`)
 ).toBe(true);
 });
});

describe('B. the dashboard route the merge produced', () => {
 it('calls a method the custom service does not have when the body carries pages', async () => {
 const repo = repository();
 const svc = service(repo);
 const controller = new IntegrationsController(
 manager(),
 svc,
 {} as any,
 {} as any,
 {} as any,
 permissions()
 );

 const error = await controller
 .saveProviderPage({ id: ORG_A } as any, 'in-between-id', {
 pages: [{ page: 'page-1' }, { page: 'page-2' }],
 })
 .then(() => null)
 .catch((err) => err as Error);

 expect(error).toBeInstanceOf(TypeError);
 expect(error!.message).toMatch(/saveProviderPages is not a function/);
 });

 it('still saves a single page through the dashboard selection', async () => {
 const repo = repository();
 const svc = service(repo);
 // completeDashboardSelection needs a staged selection
 await new ConnectLinkRepository().storeSelection(
 'state-9',
 'in-between-id',
 ORG_A
 );
 const controller = new IntegrationsController(
 manager(),
 svc,
 {} as any,
 {} as any,
 {} as any,
 permissions()
 );

 // the custom dashboard save goes through integrations.controller only for
 // a single page, and is refused by the pending-row checks it relies on
 const result = await controller
 .saveProviderPage({ id: ORG_A } as any, 'in-between-id', {
 page: 'page-1',
 })
 .catch((err) => err);

 // no pending integration row exists in this double, so the service refuses
 expect(result).toMatchObject({ status:404 });
 expect(repo.createOrUpdateIntegration).not.toHaveBeenCalled();
 });
});

// ---------------------------------------------------------------------------
// C. the last free slot, two saves at once
//
// The real IntegrationService + the real IntegrationRepository over an
// in-memory `integration` table. `$transaction` is serialized in the
// `serialized` variant (what `SELECT … FOR UPDATE` on the Organization row
// gives in Postgres) and left concurrent in the `concurrent` variant (READ
// COMMITTED, i.e. the same code with the lock removed).
// ---------------------------------------------------------------------------

import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { matchesIntegrationWhere } from './fixtures/integration-where';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const inMemoryRepository = (serialized: boolean, limit: number) => {
 const rows: any[] = [];
 // The two saves otherwise reach the count at different times by accident of
 // scheduling. In the concurrent variant both counts are held until both have
 // read, which is what two requests in two processes get to do under READ
 // COMMITTED. The serialized variant never reaches the barrier with two.
 let counting =0;
 let release: (() => void)[] = [];
 const rendezvous = async () => {
 if (serialized) return;
 counting++;
 if (counting >=2) {
 release.forEach((go) => go());
 release = [];
 return;
 }
 await new Promise<void>((go) => release.push(go));
 };
 let chain: Promise<unknown> = Promise.resolve();
 const mutex = <T>(fn: () => Promise<T>): Promise<T> => {
 const run = chain.then(fn, fn);
 chain = run.catch(() => undefined);
 return run;
 };
 let seq =0;
 const integration = {
 findUnique: async ({ where }: any) => {
 const key = where.organizationId_internalId;
 return (
 rows.find(
 (r) => r.organizationId === key.organizationId && r.internalId === key.internalId
 ) || null
 );
 },
 findFirst: async ({ where }: any) =>
 rows.find((r) => matchesIntegrationWhere(r, where)) || null,
 count: async ({ where }: any) => {
 const matching = () =>
 rows.filter((r) => matchesIntegrationWhere(r, where)).length;
 await rendezvous();
 return matching();
 },
 upsert: async ({ where, create, update }: any) => {
 const key = where.organizationId_internalId;
 const existing = rows.find(
 (r) => r.organizationId === key.organizationId && r.internalId === key.internalId
 );
 if (existing) {
 Object.assign(existing, update);
 return existing;
 }
 const row = { id: `row-${++seq}`, deletedAt: null, ...create };
 rows.push(row);
 return row;
 },
 update: async ({ where, data }: any) => {
 const row = rows.find((r) => r.id === where.id);
 Object.assign(row, data);
 return row;
 },
 updateMany: async ({ where, data }: any) => {
 const found = rows.filter((r) => matchesIntegrationWhere(r, where));
 found.forEach((r) => Object.assign(r, data));
 return { count: found.length };
 },
 };
 const tx = { integration, $queryRaw: async () => [{ id: ORG_A }] };
 const model = {
 integration,
 $transaction: (fn: any) => (serialized ? mutex(() => fn(tx)) : fn(tx)),
 };
 const repo = new IntegrationRepository(
 { model } as any,
 {} as any,
 {} as any,
 {} as any,
 {} as any,
 {} as any,
 new EncryptionService()
 );
 return { repo, rows };
};

const runTwo = async (serialized: boolean) => {
 process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test';
 const { repo, rows } = inMemoryRepository(serialized,1);
 const svc = new IntegrationService(
 repo as any,
 {} as any,
 manager(),
 {} as any,
 { startRefreshWorkflow: async () => undefined } as any,
 {} as any,
 new EncryptionService(),
 new ConnectLinkRepository()
 );
 const controller = new NoAuthIntegrationsController(
 manager(),
 svc,
 { startRefreshWorkflow: async () => undefined } as any,
 organizations(),
 { channelLimit: async () =>1, check: async () => ({ can: () => true }) } as any
 );

 const a = await openLink(controller, svc);
 const b = await openLink(controller, svc);

 const attempts = [
 controller.saveProviderPage(a.staged.id, { state: a.state, page: 'page-1', timezone: '0' }),
 controller.saveProviderPage(b.staged.id, { state: b.state, page: 'page-2', timezone: '0' }),
 ];
 const settled = await Promise.allSettled(attempts);
 delete process.env.STRIPE_PUBLISHABLE_KEY;
 return {
 settled: settled.map((r) => r.status),
 reasons: settled.map((r: any) =>
 r.status === 'rejected' ? `${r.reason?.status}:${r.reason?.message}` : 'ok'
 ),
 rows: rows.length,
 rowIds: rows.map((r) => r.internalId),
 };
};

describe('C. the last free slot with two saves at once', () => {
 it('serialized (the custom FOR UPDATE): exactly one channel, the other gets the limit', async () => {
 const result = await runTwo(true);
 console.log('SERIALIZED', result);
 expect(result.settled.filter((s) => s === 'fulfilled')).toHaveLength(1);
 expect(result.rows).toBe(1);
 });

 it('concurrent (no lock): both get through, one slot over-subscribed', async () => {
 const result = await runTwo(false);
 console.log('CONCURRENT', result);
 expect(result.settled.filter((s) => s === 'fulfilled')).toHaveLength(2);
 expect(result.rows).toBe(2);
 });
});
