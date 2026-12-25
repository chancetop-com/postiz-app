import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { WebhooksRepository } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.repository';
import {
  UpdateDto,
  WebhooksDto,
} from '@gitroom/nestjs-libraries/dtos/webhooks/webhooks.dto';

@Injectable()
export class WebhooksService {
  constructor(private _webhooksRepository: WebhooksRepository) {}

  getTotal(orgId: string) {
    return this._webhooksRepository.getTotal(orgId);
  }

  getWebhooks(orgId: string) {
    return this._webhooksRepository.getWebhooks(orgId);
  }

  private async normalizeOwnedIntegrations(
    orgId: string,
    integrations: { id: string }[] | undefined
  ) {
    if (!Array.isArray(integrations)) {
      throw new BadRequestException('Invalid integrations list');
    }
    const uniqueIds = Array.from(
      new Set(integrations.map((item) => item?.id))
    );
    if (uniqueIds.some((id) => typeof id !== 'string' || !id)) {
      throw new BadRequestException('Invalid integration ID');
    }
    if (!uniqueIds.length) {
      return [];
    }
    const owned = await this._webhooksRepository.getOwnedIntegrationIds(
      orgId,
      uniqueIds
    );
    if (owned.length !== uniqueIds.length) {
      throw new BadRequestException(
        'One or more selected channels were not found in this organization'
      );
    }
    return uniqueIds.map((id) => ({ id }));
  }

  async createWebhook(orgId: string, body: WebhooksDto) {
    const integrations = await this.normalizeOwnedIntegrations(
      orgId,
      body.integrations
    );
    return this._webhooksRepository.createWebhook(orgId, {
      ...body,
      integrations,
    });
  }

  // the plan limit is checked when a webhook is created, so an update only
  // changes a webhook the organization already has
  async updateWebhook(orgId: string, body: UpdateDto) {
    const webhook = await this._webhooksRepository.getWebhook(orgId, body.id);
    if (!webhook) {
      throw new NotFoundException('Webhook not found');
    }

    const integrations = await this.normalizeOwnedIntegrations(
      orgId,
      body.integrations
    );
    return this._webhooksRepository.updateWebhook(orgId, {
      ...body,
      integrations,
    });
  }

  deleteWebhook(orgId: string, id: string) {
    return this._webhooksRepository.deleteWebhook(orgId, id);
  }
}
