import 'reflect-metadata';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DirectMessageTemplateImageController } from '@gitroom/backend/api/routes/direct-message-template-image.controller';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { DirectMessageDeletionRecovery } from '@gitroom/backend/direct-message-deletion.recovery';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { TemporalService } from 'nestjs-temporal-core';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { DirectMessageDeletionActivity } from '@gitroom/orchestrator/activities/direct-message-deletion.activity';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import { DirectMessageDeletionRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.repository';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';

const publicRequest = globalThis.fetch;

type Shop = Awaited<ReturnType<InboxHarness['workspace']>>;
const unlink = (shop: Shop, id: string) =>
  shop.http('/integrations', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  });
const list = (id: string) => 'conversations?integrationId=' + id;

const delivery = (page: string, text: string, timestamp = Date.now()) => ({
  object: 'page',
  entry: [
    {
      id: page,
      messaging: [
        {
          sender: { id: '6600' },
          recipient: { id: page },
          timestamp,
          message: { mid: 'mid-' + text, text },
        },
      ],
    },
  ],
});

describe.runIf(!!dmDatabase)('Private archive deletion', () => {
  let inbox: InboxHarness;
  const jobs: Array<{
    name: string;
    options: {
      taskQueue: string;
      workflowId: string;
      args: [{ deletionId: string }];
    };
  }> = [];
  let unavailable = false;
  const workflow = {
    async start(name: string, options: (typeof jobs)[number]['options']) {
      jobs.push({ name, options });
      if (unavailable) throw Error('private transport diagnostic');
    },
  };
  const deletionProviders = [
    DirectMessageDeletionActivity,
    DirectMessageDeletionService,
    DirectMessageDeletionRepository,
    {
      provide: TemporalService,
      useValue: { client: { getRawClient: () => ({ workflow }) } },
    },
  ];
  beforeAll(async () => {
    inbox = await startInbox({
      controllers: [
        DirectMessageTemplateImageController,
        IntegrationsController,
        UsersController,
      ],
      providers: [
        UsersRepository,
        UsersService,
        OrganizationRepository,
        {
          provide: PaymentService,
          useValue: { cancelAllSubscriptions: async () => {} },
        },
        ...deletionProviders,
      ],
    });
  });
  beforeEach(() => {
    jobs.length = 0;
    unavailable = false;
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  it('erases saved templates once on unlink and closure without affecting another workspace', async () => {
    const shop = await inbox.workspace(),
      other = await inbox.workspace();
    const first = await shop.channel('6250'),
      second = await shop.channel('6251'),
      neighbor = await other.channel('6250');
    const library = (id: string) => 'templates?integrationId=' + id;
    const worker = inbox.app.get(DirectMessageDeletionActivity);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    try {
      for (const [owner, id] of [
        [shop, first],
        [shop, second],
        [other, neighbor],
      ] as const) {
        const response = await owner.http('/direct-messages/' + library(id), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            type: 'generic',
            name: 'Size',
            content: { title: 'Fit', subtitle: 'Sizes' },
          }),
        });
        expect(response.status).toBe(201);
      }
      expect((await unlink(shop, first)).status).toBe(200);
      const job = jobs.at(-1)!.options.args[0];
      expect(
        (await shop.http('/direct-messages/' + library(first))).status
      ).toBe(404);
      expect(await worker.deleteDirectMessages(job)).toMatchObject({
        templates: 1,
      });
      expect(await worker.deleteDirectMessages(job)).toMatchObject({
        templates: 0,
      });
      expect(await shop.get(library(second))).toHaveLength(1);
      await inbox.db.userOrganization.updateMany({
        where: { organizationId: shop.organization.id, userId: shop.member.id },
        data: { role: 'SUPERADMIN' },
      });
      expect(
        (await shop.http('/user/delete-account', { method: 'POST' })).status
      ).toBe(200);
      expect(
        await worker.deleteDirectMessages(jobs.at(-1)!.options.args[0])
      ).toMatchObject({ templates: 1 });
      expect(await other.get(library(neighbor))).toHaveLength(1);
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    }
  });

  it('revokes access and queues a single opaque deletion on unlink even with intake and cron off', async () => {
    const a = await inbox.workspace(),
      b = await inbox.workspace();
    const id = await a.channel('6001'),
      other = await b.channel('6001');
    expect((await a.get(list(id))).version).toBe('0');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('RUN_CRON', '');
    try {
      expect((await unlink(b, id)).ok).toBe(false);
      expect((await unlink(a, id)).status).toBe(200);
      expect((await unlink(a, id)).status).toBe(200);
    } finally {
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    }
    expect((await a.http('/direct-messages/' + list(id))).status).toBe(404);
    expect((await b.get(list(other))).version).toBe('0');
    expect(jobs).toHaveLength(1);
    const { deletionId } = jobs[0].options.args[0];
    expect(deletionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(jobs[0]).toEqual({
      name: 'directMessageDeletionWorkflow',
      options: {
        workflowId: 'direct_message_deletion_' + deletionId,
        taskQueue: 'main',
        args: [{ deletionId }],
      },
    });
  });

  it('resumes an interrupted unlink, erasing only the retired archive once', async () => {
    const a = await inbox.workspace(),
      b = await inbox.workspace();
    const id = await a.channel('6002'),
      other = await b.channel('6002');
    expect((await inbox.deliver(delivery('6002', 'stop'))).status).toBe(200);
    const [conversation] = (await a.get(list(id))).conversations;
    await inbox.db.directMessageLabel.create({
      data: {
        organizationId: a.organization.id,
        name: 'Return',
        memberships: { create: { conversationId: conversation.id } },
      },
    });
    // Credential loss and missing consent suspend access without erasing it.
    for (const status of ['unavailable', 'missing_consent', 'ready'] as const) {
      const credentialRevision = randomUUID();
      await inbox.db.integration.update({
        where: { id },
        data: {
          credentialRevision,
          refreshNeeded: status === 'unavailable',
          directMessageCapability: { update: { status, credentialRevision } },
        },
      });
      if (status !== 'ready')
        expect((await a.http('/direct-messages/' + list(id))).status).toBe(404);
    }
    expect((await a.get(list(id))).conversations).toMatchObject([
      { id: conversation.id, preview: 'stop', labels: [{ name: 'Return' }] },
    ]);
    expect((await unlink(a, id)).status).toBe(200);
    const input = jobs.at(-1)!.options.args[0];
    const activity = inbox.app.get(DirectMessageDeletionActivity);
    await inbox.db
      .$executeRaw`CREATE FUNCTION dm_delete_fault() RETURNS TRIGGER AS $$ BEGIN
      IF OLD."integrationId"=TG_ARGV[0] THEN RAISE EXCEPTION 'private failure'; END IF;
      RETURN OLD; END; $$ LANGUAGE plpgsql`;
    await inbox.db.$executeRawUnsafe(
      `CREATE TRIGGER dm_interrupt_delete BEFORE DELETE ON "DirectConversation" FOR EACH ROW EXECUTE FUNCTION dm_delete_fault('${id}')`
    );
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    try {
      await expect(activity.deleteDirectMessages(input)).rejects.toThrow(
        'Direct message deletion interrupted'
      );
    } finally {
      await inbox.db
        .$executeRaw`DROP TRIGGER dm_interrupt_delete ON "DirectConversation"`;
      await inbox.db.$executeRaw`DROP FUNCTION dm_delete_fault()`;
    }
    expect(await activity.deleteDirectMessages(input)).toMatchObject({
      conversations: 1,
      labels: 0,
      capabilities: 1,
    });
    expect(await activity.deleteDirectMessages(input)).toMatchObject({
      conversations: 0,
      labels: 0,
    });
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    expect((await b.get(list(other))).conversations).toMatchObject([
      { preview: 'stop' },
    ]);
    // Closing this workspace still finds the definition left by unlink.
    await inbox.db.userOrganization.updateMany({
      where: { organizationId: a.organization.id, userId: a.member.id },
      data: { role: 'SUPERADMIN' },
    });
    expect(
      (await a.http('/user/delete-account', { method: 'POST' })).status
    ).toBe(200);
    expect(
      await activity.deleteDirectMessages(jobs.at(-1)!.options.args[0])
    ).toMatchObject({ conversations: 0, labels: 1 });
  });

  it('isolates a reused channel ID from stale workers, webhook replays and cached history', async () => {
    const shop = await inbox.workspace();
    const id = await shop.channel('6003');
    const payload = delivery('6003', 'previous', Date.now() - 60000);
    await inbox.deliver(payload);
    const [old] = (await shop.get(list(id))).conversations;
    const history = (conversationId: string) =>
      'conversations/' + conversationId + '/messages?integrationId=' + id;
    const cursor = (await shop.get(history(old.id))).before;
    const scope = await inbox.db.directMessageCapability.findUniqueOrThrow({
      where: { integrationId: id },
    });
    await inbox.db.directMessageSync.create({
      data: {
        organizationId: shop.organization.id,
        integrationId: id,
        archiveGeneration: scope.archiveGeneration,
        status: 'running',
        folder: 'inbox',
        syncSeq: scope.syncSeq,
      },
    });
    const stale = () =>
      inbox.archive.archive(scope, {
        accountId: '6003',
        correspondentId: '6600',
        occurredAt: new Date(),
        direction: 'inbound',
        type: 'text',
        text: 'stale',
        platformMessageId: 'stale',
      });
    await Promise.all([unlink(shop, id), stale()]);
    const input = jobs.at(-1)!.options.args[0];
    // Simulate the same local ID returned by a fresh authorization.
    const { integrationId, organizationId, internalId, providerIdentifier } =
      scope;
    const freshGrant = {
      organizationId,
      internalId,
      providerIdentifier,
      probeId: randomUUID(),
      probedAt: new Date(),
      status: 'ready' as const,
      archiveGeneration: randomUUID(),
      syncSeq: 0,
      retired: false,
    };
    await inbox.db.integration.update({
      where: { id: integrationId },
      data: {
        deletedAt: null,
        directMessageCapability: {
          upsert: { create: freshGrant, update: freshGrant },
        },
      },
    });
    await stale();
    expect((await inbox.deliver(delivery('6003', 'fresh'))).status).toBe(500);
    expect((await shop.http('/direct-messages/' + list(id))).status).toBe(404);
    const worker = inbox.app.get(DirectMessageDeletionActivity);
    expect(await worker.deleteDirectMessages(input)).toMatchObject({
      syncStates: 1,
    });
    await Promise.all([stale(), inbox.deliver(payload)]);
    expect((await shop.get(list(id))).conversations).toEqual([]);
    await inbox.deliver(delivery('6003', 'fresh'));
    await worker.deleteDirectMessages(input);
    const result = await shop.get(list(id));
    expect(result.conversations).toMatchObject([
      { preview: 'fresh', unreadCount: 1, labels: [], readThroughAt: null },
    ]);
    const [fresh] = result.conversations;
    expect(
      (await shop.http('/direct-messages/' + history(old.id))).status
    ).toBe(404);
    expect(
      (
        await shop.http(
          '/direct-messages/' + history(fresh.id) + '&before=' + cursor
        )
      ).status
    ).toBe(404);
  });

  it('closes only the sole owner workspace, including its labels, while leaving a joined team intact', async () => {
    const a = await inbox.workspace(),
      b = await inbox.workspace();
    const organizationId = a.organization.id;
    const userId = a.member.id;
    await inbox.db.userOrganization.update({
      where: { userId_organizationId: { userId, organizationId } },
      data: { role: 'SUPERADMIN' },
    });
    await inbox.db.userOrganization.create({
      data: { userId, organizationId: b.organization.id, role: 'USER' },
    });
    const first = await a.channel('6004'),
      second = await a.channel('6005');
    const other = await b.channel('6004');
    await inbox.deliver(delivery('6004', 'stop'));
    await inbox.deliver(delivery('6005', 'other'));
    await inbox.db.directMessageLabel.createMany({
      data: [
        { organizationId, name: 'Return' },
        { organizationId: b.organization.id, name: 'Return' },
      ],
    });
    const start = jobs.length;
    const close = () => a.http('/user/delete-account', { method: 'POST' });
    expect((await close()).status).toBe(200);
    await close();
    expect(jobs.length - start).toBe(1);
    for (const id of [first, second])
      expect((await a.http('/direct-messages/' + list(id))).ok).toBe(false);
    const input = jobs[start].options.args[0];
    const worker = inbox.app.get(DirectMessageDeletionActivity);
    expect(await worker.deleteDirectMessages(input)).toMatchObject({
      conversations: 2,
      labels: 1,
      capabilities: 2,
    });
    expect(await worker.deleteDirectMessages(input)).toMatchObject({
      conversations: 0,
      labels: 0,
    });
    expect((await b.get(list(other))).conversations).toMatchObject([
      { preview: 'stop' },
    ]);
  });

  it('restarts an unacknowledged dispatch from durable scope without cron or intake', async () => {
    const a = await inbox.workspace();
    const id = await a.channel('6006');
    await inbox.deliver(delivery('6006', 'private'));
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '0');
    vi.stubEnv('RUN_CRON', '');
    unavailable = true;
    const start = jobs.length;
    expect((await unlink(a, id)).status).toBe(200);
    unavailable = false;
    const first = jobs[start];
    expect(first).toBeDefined();
    // The restarted API can have a different database session time zone.
    // Keep its connection separate from all other test clients.
    const url = new URL(dmDatabase!);
    url.searchParams.set('connection_limit', '1');
    const db = new PrismaClient({ datasourceUrl: url.href });
    const restarted = await Test.createTestingModule({
      providers: [
        DirectMessageDeletionRecovery,
        ...deletionProviders,
        { provide: PrismaService, useValue: db },
      ],
    }).compile();
    try {
      await db.$executeRaw`SET TIME ZONE 'America/Los_Angeles'`;
      await restarted.init();
      expect(jobs.slice(start + 1)).toContainEqual(first);
      const worker = restarted.get(DirectMessageDeletionActivity);
      expect(
        await worker.deleteDirectMessages(first.options.args[0])
      ).toMatchObject({ conversations: 1 });
    } finally {
      await restarted.close();
      await db.$disconnect();
    }
  });

  it.each(['unlink', 'close'])(
    'closes live inbox streams immediately on %s before any worker runs',
    async (trigger) => {
      const shop = await inbox.workspace();
      const id = await shop.channel(trigger === 'unlink' ? '6007' : '6008');
      if (trigger === 'close')
        await inbox.db.userOrganization.updateMany({
          where: {
            organizationId: shop.organization.id,
            userId: shop.member.id,
          },
          data: { role: 'SUPERADMIN' },
        });
      const response = await shop.http(
        '/direct-messages/events?integrationId=' + id,
        { signal: AbortSignal.timeout(3500) }
      );
      expect(response.status).toBe(200);
      const stream = response
        .body!.pipeThrough(new TextDecoderStream())
        .getReader();
      try {
        let frame = '';
        while (!frame.includes('ready')) {
          const chunk = await stream.read();
          expect(chunk.done).toBe(false);
          frame += chunk.value;
        }
        unavailable = true;
        const revoked =
          trigger === 'unlink'
            ? await unlink(shop, id)
            : await shop.http('/user/delete-account', { method: 'POST' });
        expect(revoked.status).toBe(200);
        expect((await stream.read()).done).toBe(true);
      } finally {
        await stream.cancel().catch(() => {});
      }
    }
  );

  it('removes later template batches while an earlier object is blocked', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dm-blocked-'));
    vi.stubEnv('STORAGE_PROVIDER', 'local');
    vi.stubEnv('UPLOAD_DIRECTORY', join(dir, 'uploads'));
    try {
      const shop = await inbox.workspace();
      const organizationId = shop.organization.id;
      const integrationId = await shop.channel('25982');
      const { archiveGeneration } =
        await inbox.db.directMessageCapability.findUniqueOrThrow({
          where: { integrationId },
        });
      const root = join(dir, 'uploads-dm');
      const prefix = [organizationId, integrationId, 'templates'].join('/');
      const images = Array.from({ length: 26 }, (_, index) => {
        const id =
          index.toString().padStart(8, '0') + randomUUID().slice(8) + '.png';
        return {
          id,
          storageKey: prefix + '/' + id,
          byteSize: 1,
          templateId: randomUUID(),
          cleanupAt: new Date(),
        };
      });
      await inbox.db.directMessageTemplate.createMany({
        data: images.map(({ templateId: id }) => ({
          id,
          organizationId,
          integrationId,
          archiveGeneration,
          type: 'generic',
          name: id,
          content: { title: id },
        })),
      });
      await inbox.db.directMessageTemplateImage.createMany({ data: images });
      // A directory at the first key makes only that storage removal fail.
      const blocked = join(root, images[0].storageKey);
      const last = join(root, images.at(-1)!.storageKey);
      await mkdir(blocked, { recursive: true });
      await writeFile(last, 'x');
      expect((await unlink(shop, integrationId)).status).toBe(200);
      const worker = inbox.app.get(DirectMessageDeletionActivity);
      const job = jobs.at(-1)!.options.args[0];
      await expect(worker.deleteDirectMessages(job)).rejects.toThrow();
      await expect(readFile(last)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(
        await inbox.db.directMessageTemplateImage.findMany({
          where: { storageKey: { startsWith: prefix } },
          select: { id: true },
        })
      ).toEqual([{ id: images[0].id }]);
      await rm(blocked, { recursive: true });
      expect(await worker.deleteDirectMessages(job)).toMatchObject({
        templates: 26,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each(['channel', 'workspace'])(
    'revokes template images on %s deletion and waits for storage',
    async (scope) => {
      const dir = await mkdtemp(join(tmpdir(), 'dm-unlink-'));
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      vi.stubEnv('STORAGE_PROVIDER', 'local');
      vi.stubEnv('UPLOAD_DIRECTORY', join(dir, 'uploads'));
      vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://inbox.example/api');
      try {
        const shop = await inbox.workspace();
        const integrationId = await shop.channel('25981');
        const png = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg==',
          'base64'
        );
        const body = new FormData();
        body.set(
          'template',
          JSON.stringify({
            name: 'Cover',
            type: 'generic',
            content: { title: 'Photo' },
          })
        );
        body.set(
          'image',
          new Blob([Uint8Array.from(png)], { type: 'image/png' }),
          'cover.png'
        );
        const result = await shop.http(
          '/direct-messages/templates?integrationId=' + integrationId,
          {
            method: 'POST',
            body,
          }
        );
        expect(result.status).toBe(201);
        const {
          content: { imageUrl },
        } = await result.json();
        const url = imageUrl.replace('https://inbox.example/api', inbox.base);
        const file = join(
          dir,
          'uploads-dm',
          shop.organization.id,
          integrationId,
          'templates',
          imageUrl.split('/').at(-1)
        );
        expect((await publicRequest(url)).status).toBe(200);
        expect(await readFile(file)).toEqual(png);
        const worker = inbox.app.get(DirectMessageDeletionActivity);
        const { archiveGeneration } =
          await inbox.db.directMessageCapability.findUniqueOrThrow({
            where: { integrationId },
          });
        const person = await inbox.db.directMessageDeletion.create({
          data: {
            scope: 'person',
            organizationId: shop.organization.id,
            integrationId,
            archiveGeneration,
            accountId: '25981',
            platform: 'facebook',
            correspondentId: '6600',
          },
        });
        await worker.deleteDirectMessages({ deletionId: person.id });
        expect((await publicRequest(url)).status).toBe(200);
        if (scope === 'channel') {
          expect((await unlink(shop, integrationId)).status).toBe(200);
        } else {
          await inbox.db.userOrganization.updateMany({
            where: {
              organizationId: shop.organization.id,
              userId: shop.member.id,
            },
            data: { role: 'SUPERADMIN' },
          });
          expect(
            (await shop.http('/user/delete-account', { method: 'POST' })).status
          ).toBe(200);
        }
        expect((await publicRequest(url)).status).toBe(404);
        const job = jobs.at(-1)!.options.args[0];
        vi.stubEnv('STORAGE_PROVIDER', 'unavailable');
        await expect(worker.deleteDirectMessages(job)).rejects.toThrow();
        expect(await readFile(file)).toEqual(png);
        expect((await publicRequest(url)).status).toBe(404);
        vi.stubEnv('STORAGE_PROVIDER', 'local');
        const status = await worker.deleteDirectMessages(job);
        expect(status.templates).toBe(1);
        expect((await publicRequest(url)).status).toBe(404);
        await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
      } finally {
        vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
        await rm(dir, { recursive: true, force: true });
      }
    }
  );
});
