import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { WebhooksDto } from '@gitroom/nestjs-libraries/dtos/webhooks/webhooks.dto';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class WebhooksRepository {
  constructor(
    private _webhooks: PrismaRepository<'webhooks'>,
    private _integrations: PrismaRepository<'integration'>
  ) {}

  getTotal(orgId: string) {
    return this._webhooks.model.webhooks.count({
      where: {
        organizationId: orgId,
        deletedAt: null,
      },
    });
  }

  getWebhooks(orgId: string) {
    return this._webhooks.model.webhooks.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
      },
      include: {
        integrations: {
          select: {
            integration: {
              select: {
                id: true,
                picture: true,
                name: true,
              },
            },
          },
        },
      },
    });
  }

  getWebhook(orgId: string, id: string) {
    return this._webhooks.model.webhooks.findFirst({
      where: {
        id,
        organizationId: orgId,
        deletedAt: null,
      },
      select: {
        id: true,
      },
    });
  }

  getOwnedIntegrationIds(orgId: string, ids: string[]) {
    return this._integrations.model.integration.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        id: { in: ids },
      },
      select: {
        id: true,
      },
    });
  }

  deleteWebhook(orgId: string, id: string) {
    return this._webhooks.model.webhooks.update({
      where: {
        id,
        organizationId: orgId,
      },
      data: {
        deletedAt: new Date(),
      },
    });
  }

  async createWebhook(orgId: string, body: WebhooksDto) {
    // Always mint a fresh UUID server-side so POST cannot overwrite an existing webhook
    const id = uuidv4();
    await this._webhooks.model.webhooks.create({
      data: {
        id,
        organizationId: orgId,
        url: body.url,
        name: body.name,
        integrations: {
          create: body.integrations.map((integration) => ({
            integrationId: integration.id,
          })),
        },
      },
    });

    return { id };
  }

  async updateWebhook(orgId: string, body: WebhooksDto) {
    await this._webhooks.model.webhooks.update({
      where: {
        id: body.id,
        organizationId: orgId,
        deletedAt: null,
      },
      data: {
        url: body.url,
        name: body.name,
        integrations: {
          deleteMany: {},
          create: body.integrations.map((integration) => ({
            integrationId: integration.id,
          })),
        },
      },
    });

    return { id: body.id };
  }
}
