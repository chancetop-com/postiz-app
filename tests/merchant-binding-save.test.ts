import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AdminMerchantsController } from '@gitroom/backend/api/routes/admin-merchants.controller';
import { BrowserPublishingController } from '@gitroom/backend/api/routes/browser-publishing.controller';
import { MerchantCatalogRepository } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.repository';
import { MerchantCatalogService } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.service';
import { BrowserPublishingRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.repository';
import { BrowserOccurrenceRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-occurrence.repository';
import { BrowserPublishingService } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService as Session } from '@gitroom/helpers/auth/auth.service';
import cookieParser from 'cookie-parser';

const url = process.env.BROWSER_CHANNEL_TEST_DATABASE_URL;

interface BindingResponse {
 id: string;
 name: string;
 channels: { id: string; name: string; providerIdentifier: string }[];
}

interface DetailResponse {
 organizationId: string;
 merchantId: string;
 name: string;
 configured: boolean;
 enabled: boolean | null;
 version: string;
 bindings: {
 id: string;
 provider: string;
 profileId: string;
 name: string;
 active: boolean;
 platforms: string[];
 channels: {
 id: string;
 name: string;
 providerIdentifier: string;
 disabled: boolean;
 }[];
 }[];
}

describe.skipIf(!url)('merchant binding bulk save API', () => {
 let db: PrismaService;
 let app: INestApplication;
 let operatorId = randomUUID();
 const operatorOrg = randomUUID();
 const createdOrgs: string[] = [];
 const createdUsers: string[] = [];

 const request = async (
 method: string,
 path: string,
 body?: unknown,
 actor = operatorId
 ) => {
 const response = await fetch((await app.getUrl()) + path, {
 method,
 headers: {
 'content-type': 'application/json',
 auth: Session.signJWT({
 id: actor,
 email: actor + '@example.test',
 providerName: 'LOCAL',
 activated: true,
 }),
 },
 ...(body !== undefined && { body: JSON.stringify(body) }),
 });
 const text = await response.text();
 return { status: response.status, body: text ? JSON.parse(text) : null };
 };

 const enable = (organizationId: string, merchantId: string, enabled: boolean) =>
 request('PUT', '/admin/browser-publishing/' + organizationId, {
 merchantId,
 enabled,
 });

 const seedBinding = async (
 organizationId: string,
 input: {
 provider: string;
 profileId: string;
 name: string;
 platforms: string[];
 }
 ) => {
 const { status, body } = await request(
 'PUT',
 '/admin/browser-publishing/' + organizationId + '/bindings',
 input
 );
 expect(status).toBe(200);
 return body as BindingResponse;
 };

 const save = (
 organizationId: string,
 body: {
 bindings: unknown[];
 removedBindingIds?: unknown[];
 expectedVersion?: unknown;
 }
 ) =>
 request(
 'PUT',
 '/admin/merchants/' + organizationId + '/bindings',
 body
 );

 const detail = async (organizationId: string) =>
 (await request('GET', '/admin/merchants/' + organizationId))
 .body as DetailResponse;

 const createMerchant = async (
 name: string,
 state: 'enabled' | 'disabled' | 'unconfigured'
 ) => {
 const organizationId = randomUUID();
 const merchantId = randomUUID();
 const memberId = randomUUID();
 createdOrgs.push(organizationId);
 createdUsers.push(memberId);
 await db.user.create({
 data: {
 id: memberId,
 providerName: 'GENERIC',
 email: merchantId + '@sso.merchant',
 providerId: merchantId,
 timezone:0,
 },
 });
 await db.organization.create({
 data: { id: organizationId, apiKey: organizationId, name },
 });
 await db.userOrganization.create({
 data: { userId: memberId, organizationId, role: 'SUPERADMIN' },
 });
 if (state !== 'unconfigured') {
 await db.browserPublishingMerchant.create({
 data: {
 organizationId,
 merchantId,
 enabled: state === 'enabled',
 },
 });
 }
 return { organizationId, merchantId, memberId };
 };

 const channelIds = (binding: DetailResponse['bindings'][number]) =>
 Object.fromEntries(
 binding.channels.map((channel) => [
 channel.providerIdentifier,
 channel.id,
 ])
 );

 beforeAll(async () => {
 vi.stubEnv('DATABASE_URL', url!);
 vi.stubEnv('JWT_SECRET', 'merchant-binding-save-test-only');
 vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
 const nestModule = await Test.createTestingModule({
 controllers: [AdminMerchantsController, BrowserPublishingController],
 providers: [
 AuthMiddleware,
 UsersService,
 UsersRepository,
 OrganizationService,
 OrganizationRepository,
 PrismaService,
 PrismaRepository,
 MerchantCatalogRepository,
 MerchantCatalogService,
 BrowserPublishingRepository,
 BrowserOccurrenceRepository,
 BrowserPublishingService,
 NotificationService,
 NotificationsRepository,
 ],
 })
 .useMocker(() => ({}))
 .compile();
 db = nestModule.get(PrismaService);

 operatorId = randomUUID();
 createdUsers.push(operatorId);
 const operator = await db.user.create({
 data: {
 id: operatorId,
 providerName: 'LOCAL',
 email: operatorId + '@example.test',
 timezone:0,
 isSuperAdmin: true,
 },
 });
 await db.organization.create({
 data: { id: operatorOrg, apiKey: operatorOrg, name: 'Operator home' },
 });
 await db.userOrganization.create({
 data: {
 userId: operator.id,
 organizationId: operatorOrg,
 role: 'SUPERADMIN',
 },
 });

 app = nestModule.createNestApplication({ logger: false });
 app.use(cookieParser());
 const auth = nestModule.get(AuthMiddleware);
 app.use((req: any, res: any, next: any) =>
 auth.use(req, res, next).catch(next)
 );
 await app.listen(0, '127.0.0.1');
 });

 afterAll(async () => {
 if (db) {
 const tenants = { in: [...createdOrgs, operatorOrg] };
 await db.browserPostOccurrence.deleteMany({
 where: { post: { organizationId: tenants } },
 });
 await db.browserPublicationDelivery.deleteMany({
 where: { organizationId: tenants },
 });
 await db.notifications.deleteMany({ where: { organizationId: tenants } });
 await db.post.deleteMany({ where: { organizationId: tenants } });
 await db.integration.deleteMany({ where: { organizationId: tenants } });
 await db.browserProfileBinding.deleteMany({
 where: { organizationId: tenants },
 });
 await db.browserPublishingMerchant.deleteMany({
 where: { organizationId: tenants },
 });
 await db.userOrganization.deleteMany({
 where: { organizationId: tenants },
 });
 await db.organization.deleteMany({ where: { id: tenants } });
 await db.user.deleteMany({ where: { id: { in: createdUsers } } });
 }
 await app?.close();
 vi.unstubAllEnvs();
 });

 it('renames a binding while keeping its binding id and every channel id', async () => {
 const merchant = await createMerchant('Rename Merchant', 'enabled');
 const seeded = await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-rename',
 name: 'Storefront',
 platforms: ['tiktok', 'instagram'],
 });
 const before = channelIds(
 (await detail(merchant.organizationId)).bindings[0]
 );

 const { status, body } = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-rename',
 name: 'Flagship',
 platforms: ['tiktok', 'instagram'],
 },
 ],
 removedBindingIds: [],
 });

 expect(status).toBe(200);
 expect(body).toEqual(await detail(merchant.organizationId));
 expect(body.bindings).toHaveLength(1);
 expect(body.bindings[0].id).toBe(seeded.id);
 expect(channelIds(body.bindings[0])).toEqual(before);
 expect(
 body.bindings[0].channels.map((channel: any) => channel.name).sort()
 ).toEqual(['Flagship · Instagram', 'Flagship · TikTok']);
 expect(body.enabled).toBe(true);
 });

 it('creates only the channel of a newly added platform', async () => {
 const merchant = await createMerchant('Add platform Merchant', 'enabled');
 await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-add',
 name: 'Storefront',
 platforms: ['tiktok'],
 });
 const before = channelIds(
 (await detail(merchant.organizationId)).bindings[0]
 );

 const { status, body } = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-add',
 name: 'Storefront',
 platforms: ['tiktok', 'rednote'],
 },
 ],
 removedBindingIds: [],
 });

 expect(status).toBe(200);
 const channels = channelIds(body.bindings[0]);
 expect(channels['browser-tiktok']).toBe(before['browser-tiktok']);
 expect(channels['browser-rednote']).toEqual(expect.any(String));
 expect(channels['browser-rednote']).not.toBe(before['browser-tiktok']);
 expect(body.bindings[0].channels).toHaveLength(2);
 expect(body.bindings[0].platforms).toEqual(['rednote', 'tiktok']);
 });

 it('retires a removed platform, keeps the remaining channel and revokes its queued posts', async () => {
 const merchant = await createMerchant('Remove platform Merchant', 'enabled');
 await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-drop',
 name: 'Storefront',
 platforms: ['tiktok', 'instagram'],
 });
 const listed = (await detail(merchant.organizationId)).bindings[0];
 const before = channelIds(listed);
 const instagram = listed.channels.find(
 (channel) => channel.providerIdentifier === 'browser-instagram'
 )!;
 const queued = await db.post.create({
 data: {
 organizationId: merchant.organizationId,
 integrationId: instagram.id,
 content: 'queued before the platform was removed',
 group: randomUUID(),
 publishDate: new Date(Date.now() +60_000),
 state: 'QUEUE',
 },
 });

 const { status, body } = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-drop',
 name: 'Storefront',
 platforms: ['tiktok'],
 },
 ],
 removedBindingIds: [],
 });

 expect(status).toBe(200);
 const after = channelIds(body.bindings[0]);
 expect(after['browser-tiktok']).toBe(before['browser-tiktok']);
 expect(after['browser-instagram']).toBeUndefined();

 const retired = await db.integration.findUnique({
 where: { id: instagram.id },
 });
 expect(retired?.deletedAt).not.toBeNull();
 expect(retired?.disabled).toBe(true);

 const post = await db.post.findUnique({ where: { id: queued.id } });
 expect(post?.state).toBe('ERROR');
 const occurrence = await db.browserPostOccurrence.findUnique({
 where: { workflowId: 'post_' + queued.id },
 });
 expect(occurrence?.status).toBe('failed');
 });

 it('unbinds a removed binding, retires its channels and keeps the merchant enabled', async () => {
 const merchant = await createMerchant('Unbind Merchant', 'enabled');
 const seeded = await seedBinding(merchant.organizationId, {
 provider: 'adspower',
 profileId: 'window-unbind',
 name: 'Backup',
 platforms: ['xiaohongshu'],
 });
 const queued = await db.post.create({
 data: {
 organizationId: merchant.organizationId,
 integrationId: seeded.channels[0].id,
 content: 'queued before the binding was removed',
 group: randomUUID(),
 publishDate: new Date(Date.now() +60_000),
 state: 'QUEUE',
 },
 });

 const { status, body } = await save(merchant.organizationId, {
 bindings: [],
 removedBindingIds: [seeded.id],
 });

 expect(status).toBe(200);
 expect(body.bindings).toEqual([]);
 expect(body.enabled).toBe(true);
 const stored = await db.browserProfileBinding.findUnique({
 where: { id: seeded.id },
 });
 expect(stored?.active).toBe(false);
 const retired = await db.integration.findUnique({
 where: { id: seeded.channels[0].id },
 });
 expect(retired?.deletedAt).not.toBeNull();
 expect(retired?.disabled).toBe(true);
 expect(
 (await db.post.findUnique({ where: { id: queued.id } }))?.state
 ).toBe('ERROR');
 const occurrence = await db.browserPostOccurrence.findUnique({
   where: { workflowId: 'post_' + queued.id },
 });
 expect(occurrence?.status).toBe('failed');
 expect(
 (
 await db.browserPublishingMerchant.findUnique({
 where: { organizationId: merchant.organizationId },
 })
 )?.enabled
 ).toBe(true);
 });

 it('rejects a removal id that belongs to another merchant or is not active', async () => {
 const mine = await createMerchant('Tenant mine Merchant', 'enabled');
 const other = await createMerchant('Tenant other Merchant', 'enabled');
 const foreign = await seedBinding(other.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-foreign',
 name: 'Foreign',
 platforms: ['tiktok'],
 });
 const inactive = await db.browserProfileBinding.create({
 data: {
 organizationId: mine.organizationId,
 provider: 'bitbrowser',
 profileId: 'window-inactive',
 name: 'Inactive',
 active: false,
 },
 });

 for (const removedBindingId of [foreign.id, randomUUID()]) {
 const { status, body } = await save(mine.organizationId, {
 bindings: [],
 removedBindingIds: [removedBindingId],
 });
 expect(status).toBe(404);
 expect(body.message).toBe('Browser profile binding not found');
 }

 // When the active state already matches, retrying the historical unbind
 // payload for this same merchant succeeds idempotently.
 const idempotentInactive = await save(mine.organizationId, {
 bindings: [],
 removedBindingIds: [inactive.id],
 });
 expect(idempotentInactive.status).toBe(200);

 // If the merchant now has an unconfirmed active binding, supplying a
 // stale/inactive removal id fails closed with 409 without mutating DB.
 const active = await seedBinding(mine.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-active-after-inactive',
 name: 'Active',
 platforms: ['tiktok'],
 });
 const conflictInactive = await save(mine.organizationId, {
 bindings: [],
 removedBindingIds: [inactive.id],
 });
 expect(conflictInactive.status).toBe(409);
 expect((await detail(mine.organizationId)).bindings).toHaveLength(1);
 expect((await detail(mine.organizationId)).bindings[0].id).toBe(active.id);

 expect(
 (await db.browserProfileBinding.findUnique({ where: { id: foreign.id } }))
 ?.active
 ).toBe(true);
 expect(
 (
 await db.integration.findUnique({
 where: { id: foreign.channels[0].id },
 })
 )?.deletedAt
 ).toBeNull();
 });

 it('rejects invalid binding payloads without writing anything', async () => {
 const merchant = await createMerchant('Validation Merchant', 'enabled');
 await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-validate',
 name: 'Storefront',
 platforms: ['tiktok'],
 });
 const baseline = await detail(merchant.organizationId);

 const valid = {
 provider: 'bitbrowser',
 profileId: 'window-validate',
 name: 'Storefront',
 platforms: ['tiktok'],
 };
 const invalid: { bindings: unknown[]; removedBindingIds?: unknown[] }[] = [
 {},
 { bindings: 'nope' },
 { bindings: [{ ...valid, provider: 'not-a-browser' }] },
 { bindings: [{ ...valid, provider: 'local-chrome', profileId: 'w2' }] },
 { bindings: [{ ...valid, platforms: [] }] },
 { bindings: [{ ...valid, platforms: ['tiktok', 'tiktok'] }] },
 { bindings: [{ ...valid, platforms: ['not-a-platform'] }] },
 { bindings: [{ ...valid, name: ' ' }] },
 { bindings: [{ ...valid, profileId: ' ' }] },
 { bindings: [valid, { ...valid, name: 'Duplicate pair' }] },
 { bindings: [valid], removedBindingIds: 'nope' },
 ];

 for (const body of invalid) {
 const response = await save(merchant.organizationId, body as any);
 expect(response.status).toBe(400);
 expect(response.body.message).toEqual(expect.any(String));
 }

 expect(await detail(merchant.organizationId)).toEqual(baseline);
 });

 it('blocks additions while the merchant is disabled but still allows removals', async () => {
 const merchant = await createMerchant('Disabled Merchant', 'enabled');
 const seeded = await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-disabled',
 name: 'Storefront',
 platforms: ['tiktok', 'instagram'],
 });
 await enable(merchant.organizationId, merchant.merchantId, false);
 const baseline = await detail(merchant.organizationId);

 const add = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-disabled',
 name: 'Storefront',
 platforms: ['tiktok', 'instagram', 'rednote'],
 },
 ],
 removedBindingIds: [],
 });
 expect(add.status).toBe(403);
 expect(add.body.message).toBe(
 'Browser publishing is disabled for this organization'
 );

 const newBinding = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'adspower',
 profileId: 'window-new',
 name: 'New window',
 platforms: ['tiktok'],
 },
 ],
 removedBindingIds: [],
 });
 expect(newBinding.status).toBe(403);
 expect(await detail(merchant.organizationId)).toEqual(baseline);

 const removePlatform = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-disabled',
 name: 'Storefront',
 platforms: ['tiktok'],
 },
 ],
 removedBindingIds: [],
 });
 expect(removePlatform.status).toBe(200);
 expect(removePlatform.body.bindings[0].platforms).toEqual(['tiktok']);

 const unbind = await save(merchant.organizationId, {
 bindings: [],
 removedBindingIds: [seeded.id],
 });
 expect(unbind.status).toBe(200);
 expect(unbind.body.bindings).toEqual([]);
 expect(unbind.body.enabled).toBe(false);
 });

 it('is idempotent across repeated saves and does not duplicate channels', async () => {
 const merchant = await createMerchant('Idempotent Merchant', 'enabled');
 await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-idempotent',
 name: 'Storefront',
 platforms: ['tiktok'],
 });
 const payload = {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-idempotent',
 name: 'Flagship',
 platforms: ['tiktok', 'instagram'],
 },
 ],
 removedBindingIds: [],
 };

 const first = await save(merchant.organizationId, payload);
 expect(first.status).toBe(200);
 const firstIds = channelIds(first.body.bindings[0]);

 const second = await save(merchant.organizationId, payload);
 expect(second.status).toBe(200);
 expect(channelIds(second.body.bindings[0])).toEqual(firstIds);
 expect(second.body).toEqual(first.body);

 const channels = await db.integration.findMany({
 where: {
 organizationId: merchant.organizationId,
 providerIdentifier: {
 in: ['browser-tiktok', 'browser-instagram'],
 },
 },
 });
 expect(channels).toHaveLength(2);
 });

 it('writes nothing when a later binding in the same save is invalid', async () => {
 const merchant = await createMerchant('Atomic Merchant', 'enabled');
 const seeded = await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-atomic',
 name: 'Storefront',
 platforms: ['tiktok'],
 });
 const queued = await db.post.create({
 data: {
 organizationId: merchant.organizationId,
 integrationId: seeded.channels[0].id,
 content: 'must survive the failed save',
 group: randomUUID(),
 publishDate: new Date(Date.now() +60_000),
 state: 'QUEUE',
 },
 });

 const { status } = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-atomic',
 name: 'Flagship',
 platforms: ['tiktok'],
 },
 {
 provider: 'bitbrowser',
 profileId: 'window-atomic-second',
 name: 'Second',
 platforms: ['tiktok', 'not-a-platform'],
 },
 ],
 removedBindingIds: [],
 });
 expect(status).toBe(400);

 const stored = await db.browserProfileBinding.findUnique({
 where: { id: seeded.id },
 });
 expect(stored?.name).toBe('Storefront');
 expect(
 await db.browserProfileBinding.count({
 where: { organizationId: merchant.organizationId },
 })
 ).toBe(1);
 expect(
 (await db.integration.findUnique({ where: { id: seeded.channels[0].id } }))
 ?.name
 ).toBe('Storefront · TikTok');
 expect(
 (await db.post.findUnique({ where: { id: queued.id } }))?.state
 ).toBe('QUEUE');
 });

 it('rejects ordinary members and workspace admins', async () => {
 const merchant = await createMerchant('Access Merchant', 'enabled');
 const memberId = randomUUID();
 createdUsers.push(memberId);
 await db.user.create({
 data: {
 id: memberId,
 providerName: 'LOCAL',
 email: memberId + '@example.test',
 timezone:0,
 },
 });
 await db.userOrganization.create({
 data: {
 userId: memberId,
 organizationId: merchant.organizationId,
 role: 'SUPERADMIN',
 },
 });

 const { status } = await request(
 'PUT',
 '/admin/merchants/' + merchant.organizationId + '/bindings',
 { bindings: [], removedBindingIds: [] },
 memberId
 );
 expect(status).toBe(403);
 });

 it('rejects stale expectedVersion and unconfirmed active removals with 409 without mutating state', async () => {
 const merchant = await createMerchant('Conflict Merchant', 'enabled');
 const first = await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-conflict-1',
 name: 'First',
 platforms: ['tiktok'],
 });
 const initialDetail = await detail(merchant.organizationId);
 expect(initialDetail.version).toEqual(expect.any(String));

 // Concurrent operator adds a second binding while queued post lives on it.
 const second = await seedBinding(merchant.organizationId, {
 provider: 'adspower',
 profileId: 'window-conflict-2',
 name: 'Second',
 platforms: ['instagram'],
 });
 const queuedOnSecond = await db.post.create({
 data: {
 organizationId: merchant.organizationId,
 integrationId: second.channels[0].id,
 content: 'concurrent window post',
 group: randomUUID(),
 publishDate: new Date(Date.now() + 60_000),
 state: 'QUEUE',
 },
 });

 // Stale expectedVersion: refused with 409 and leaves both bindings + queued post intact.
 const staleSave = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-conflict-1',
 name: 'First renamed',
 platforms: ['tiktok'],
 },
 ],
 removedBindingIds: [],
 expectedVersion: initialDetail.version,
 });
 expect(staleSave.status).toBe(409);

 // Even without expectedVersion, omitting an active binding not listed in
 // removedBindingIds is rejected with 409 rather than silently revoking it.
 const unconfirmedSave = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'bitbrowser',
 profileId: 'window-conflict-1',
 name: 'First renamed',
 platforms: ['tiktok'],
 },
 ],
 removedBindingIds: [],
 });
 expect(unconfirmedSave.status).toBe(409);

 const current = await detail(merchant.organizationId);
 expect(current.bindings.map((b) => b.id).sort()).toEqual(
 [first.id, second.id].sort()
 );
 expect(
 (await db.browserProfileBinding.findUnique({ where: { id: first.id } }))
 ?.name
 ).toBe('First');
 expect(
 (await db.post.findUnique({ where: { id: queuedOnSecond.id } }))?.state
 ).toBe('QUEUE');
 });

 it('rejects non-merchant workspaces with 404 before mutating bindings', async () => {
 const merchant = await createMerchant('Demoted Merchant', 'enabled');
 const seeded = await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'window-demoted',
 name: 'Demoted store',
 platforms: ['tiktok'],
 });
 await db.userOrganization.updateMany({
 where: { organizationId: merchant.organizationId, userId: merchant.memberId },
 data: { disabled: true },
 });

 const res = await save(merchant.organizationId, {
 bindings: [],
 removedBindingIds: [seeded.id],
 });
 expect(res.status).toBe(404);
 expect(
 (await db.browserProfileBinding.findUnique({ where: { id: seeded.id } }))
 ?.active
 ).toBe(true);
 expect(
 (
 await db.integration.findUnique({
 where: { id: seeded.channels[0].id },
 })
 )?.deletedAt
 ).toBeNull();
 });

 it('allows keeping, renaming, or shrinking an existing local-chrome binding while dev targets are off, but blocks adding or expanding one', async () => {
 vi.stubEnv('BROWSER_PUBLISHING_DEV_TEST_TARGETS', 'true');
 const merchant = await createMerchant('Dev Target Keep Merchant', 'enabled');
 const devBinding = await seedBinding(merchant.organizationId, {
 provider: 'local-chrome',
 profileId: 'dev-keep-1',
 name: 'Dev window',
 platforms: ['tiktok', 'instagram'],
 });
 const normalBinding = await seedBinding(merchant.organizationId, {
 provider: 'bitbrowser',
 profileId: 'bit-remove-1',
 name: 'Normal window',
 platforms: ['tiktok'],
 });

 vi.stubEnv('BROWSER_PUBLISHING_DEV_TEST_TARGETS', 'false');
 const snapshot = await detail(merchant.organizationId);

 // Keeping/renaming/shrinking existing local-chrome while removing another binding succeeds.
 const shrunk = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'local-chrome',
 profileId: 'dev-keep-1',
 name: 'Dev window renamed',
 platforms: ['tiktok'],
 },
 ],
 removedBindingIds: [normalBinding.id],
 expectedVersion: snapshot.version,
 });
 expect(shrunk.status, JSON.stringify(shrunk.body)).toBe(200);
 expect(shrunk.body.bindings).toHaveLength(1);
 expect(shrunk.body.bindings[0].id).toBe(devBinding.id);
 expect(shrunk.body.bindings[0].platforms).toEqual(['tiktok']);

 // Expanding platforms on an existing local-chrome binding while dev targets are off fails 400.
 const expand = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'local-chrome',
 profileId: 'dev-keep-1',
 name: 'Dev window renamed',
 platforms: ['tiktok', 'rednote'],
 },
 ],
 removedBindingIds: [],
 expectedVersion: shrunk.body.version,
 });
 expect(expand.status).toBe(400);

 // Adding a new local-chrome binding while dev targets are off also fails 400.
 const addNew = await save(merchant.organizationId, {
 bindings: [
 {
 provider: 'local-chrome',
 profileId: 'dev-keep-1',
 name: 'Dev window renamed',
 platforms: ['tiktok'],
 },
 {
 provider: 'local-chrome',
 profileId: 'dev-new-2',
 name: 'New dev window',
 platforms: ['tiktok'],
 },
 ],
 removedBindingIds: [],
 expectedVersion: shrunk.body.version,
 });
 expect(addNew.status).toBe(400);
 });
});
