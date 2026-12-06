import { Injectable } from '@nestjs/common';
import {
  BrowserBindingSaveRequest,
  BrowserPublishingService,
} from '../browser-publishing/browser-publishing.service';
import { MerchantCatalogRepository } from './merchant-catalog.repository';

@Injectable()
export class MerchantCatalogService {
  constructor(
    private repository: MerchantCatalogRepository,
    private publishing: BrowserPublishingService
  ) {}

  list() {
    return this.repository.list();
  }

  detail(organizationId: string) {
    return this.repository.detail(organizationId);
  }

  // Candidate windows for the picker. The Gateway list is additive: existing
  // bindings always come from the persisted catalog detail, never from here.
  async candidates(organizationId: string) {
    await this.repository.assertMerchant(organizationId);
    await this.repository.assertMerchantEnabled(organizationId);
    return this.publishing.browserWindows();
  }

  // One transaction for the whole merchant. The publishing service validates and
  // applies the payload through the same binding/channel helpers as the
  // single-profile endpoints, then this returns the exact server truth the
  // detail route returns so the admin page can replace its draft wholesale.
  async saveBindings(organizationId: string, body?: BrowserBindingSaveRequest) {
    await this.publishing.saveBindings(organizationId, body);
    return this.repository.detail(organizationId);
  }
}
