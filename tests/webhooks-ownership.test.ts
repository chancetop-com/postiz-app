import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WebhookController } from '@gitroom/backend/api/routes/webhooks.controller';
import { WebhooksService } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service';
import { WebhooksRepository } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.repository';

interface WebhookRow {
  id: string;
  organizationId: string;
  name: string;
  url: string;
  deletedAt: Date | null;
  integrations: { integrationId: string }[];
}

interface ChannelRow {
  id: string;
  organizationId: string;
  deletedAt: Date | null;
  name: string;
  picture: string | null;
}

const makeHarness = () => {
  const webhooks: WebhookRow[] = [];
  const channels: ChannelRow[] = [
    {
      id: 'ch-a-1',
      organizationId: 'org-a',
      deletedAt: null,
      name: 'Org A One',
      picture: 'https://cdn.example/a1.png',
    },
    {
      id: 'ch-a-deleted',
      organizationId: 'org-a',
      deletedAt: new Date(),
      name: 'Org A Deleted',
      picture: null,
    },
    {
      id: 'ch-b-1',
      organizationId: 'org-b',
      deletedAt: null,
      name: 'Org B Secret Channel',
      picture: 'https://cdn.example/b1.png',
    },
  ];

  const model = {
    integration: {
      findMany: vi.fn(async ({ where }: any) =>
        channels
          .filter(
            (c) =>
              c.organizationId === where.organizationId &&
              c.deletedAt === null &&
              where.id.in.includes(c.id)
          )
          .map((c) => ({ id: c.id }))
      ),
    },
    webhooks: {
      count: vi.fn(
        async ({ where }: any) =>
          webhooks.filter(
            (w) =>
              w.organizationId === where.organizationId && w.deletedAt === null
          ).length
      ),
      findMany: vi.fn(async ({ where }: any) =>
        webhooks
          .filter(
            (w) =>
              w.organizationId === where.organizationId && w.deletedAt === null
          )
          .map((w) => ({
            ...w,
            integrations: w.integrations.map((link) => ({
              integration: channels.find((c) => c.id === link.integrationId),
            })),
          }))
      ),
      findFirst: vi.fn(async ({ where }: any) => {
        const hit = webhooks.find(
          (w) =>
            w.id === where.id &&
            w.organizationId === where.organizationId &&
            w.deletedAt === null
        );
        return hit ? { id: hit.id } : null;
      }),
      create: vi.fn(async ({ data }: any) => {
        const row: WebhookRow = {
          id: data.id,
          organizationId: data.organizationId,
          name: data.name,
          url: data.url,
          deletedAt: null,
          integrations: data.integrations?.create || [],
        };
        webhooks.push(row);
        return { id: row.id };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const hit = webhooks.find(
          (w) =>
            w.id === where.id &&
            w.organizationId === where.organizationId &&
            (where.deletedAt === undefined || w.deletedAt === where.deletedAt)
        );
        if (!hit) {
          throw new Error('Record not found');
        }
        if (data.url !== undefined) hit.url = data.url;
        if (data.name !== undefined) hit.name = data.name;
        if (data.deletedAt !== undefined) hit.deletedAt = data.deletedAt;
        if (data.integrations) {
          hit.integrations = data.integrations.create || [];
        }
        return { id: hit.id };
      }),
      upsert: vi.fn(async () => {
        throw new Error('POST /webhooks/ must not upsert by client body.id');
      }),
    },
  };

  const repo = new WebhooksRepository({ model } as any, { model } as any);
  const service = new WebhooksService(repo);
  const controller = new WebhookController(service);
  return { controller, service, repo, webhooks, model };
};

describe('S-28-1 webhook ownership, cross-tenant channel IDOR, and POST UUID generation', () => {
  it('returns 404 on PUT /webhooks/ for missing, foreign-org, or soft-deleted webhooks', async () => {
    const h = makeHarness();
    const { id: orgBId } = await h.controller.createAWebhook(
      { id: 'org-b' } as any,
      {
        id: '',
        name: 'Org B hook',
        url: 'https://hooks.example/b',
        integrations: [{ id: 'ch-b-1' }],
      }
    );
    const { id: deletedId } = await h.controller.createAWebhook(
      { id: 'org-a' } as any,
      {
        id: '',
        name: 'Deleted hook',
        url: 'https://hooks.example/d',
        integrations: [{ id: 'ch-a-1' }],
      }
    );
    await h.controller.deleteWebhook({ id: 'org-a' } as any, deletedId);

    for (const targetId of ['nonexistent-id', orgBId, deletedId]) {
      await expect(
        h.controller.updateWebhook({ id: 'org-a' } as any, {
          id: targetId,
          name: 'Tampered',
          url: 'https://hooks.example/evil',
          integrations: [{ id: 'ch-a-1' }],
        })
      ).rejects.toThrow(NotFoundException);
    }
  });

  it('ignores client-supplied body.id on POST /webhooks/ and always assigns a fresh server UUID', async () => {
    const h = makeHarness();
    const created = await h.controller.createAWebhook({ id: 'org-a' } as any, {
      id: 'existing-hook',
      name: 'Original',
      url: 'https://hooks.example/orig',
      integrations: [{ id: 'ch-a-1' }],
    });
    const second = await h.controller.createAWebhook({ id: 'org-a' } as any, {
      id: created.id,
      name: 'Attempted overwrite',
      url: 'https://hooks.example/overwrite',
      integrations: [{ id: 'ch-a-1' }],
    });

    expect(second.id).not.toBe(created.id);
    expect(second.id).not.toBe('existing-hook');
    expect(second.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(h.webhooks).toHaveLength(2);
    expect(h.webhooks[0].name).toBe('Original');
    expect(h.webhooks[1].name).toBe('Attempted overwrite');
  });

  it('rejects foreign-org or soft-deleted integration IDs on both POST and PUT and deduplicates valid ones', async () => {
    const h = makeHarness();
    const { id: existingId } = await h.controller.createAWebhook(
      { id: 'org-a' } as any,
      {
        id: '',
        name: 'Valid',
        url: 'https://hooks.example/a',
        integrations: [{ id: 'ch-a-1' }, { id: 'ch-a-1' }],
      }
    );
    expect(h.webhooks[0].integrations).toEqual([{ integrationId: 'ch-a-1' }]);

    for (const badId of ['ch-b-1', 'ch-a-deleted', 'unknown-ch']) {
      await expect(
        h.controller.createAWebhook({ id: 'org-a' } as any, {
          id: '',
          name: 'Bad create',
          url: 'https://hooks.example/bad',
          integrations: [{ id: 'ch-a-1' }, { id: badId }],
        })
      ).rejects.toThrow(BadRequestException);

      await expect(
        h.controller.updateWebhook({ id: 'org-a' } as any, {
          id: existingId,
          name: 'Bad update',
          url: 'https://hooks.example/bad',
          integrations: [{ id: badId }],
        })
      ).rejects.toThrow(BadRequestException);
    }

    // Valid PUT succeeds and deduplicates
    await expect(
      h.controller.updateWebhook({ id: 'org-a' } as any, {
        id: existingId,
        name: 'Updated',
        url: 'https://hooks.example/updated',
        integrations: [{ id: 'ch-a-1' }, { id: 'ch-a-1' }],
      })
    ).resolves.toEqual({ id: existingId });
    expect(h.webhooks[0].name).toBe('Updated');
    expect(h.webhooks[0].integrations).toEqual([{ integrationId: 'ch-a-1' }]);
  });
});
