import { Injectable, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { browserPlatform } from '@gitroom/helpers/utils/browser-publishing';
import {
  bindingsVersion,
  extractBindingPlatforms,
  resolveMerchantOwner,
  ssoMerchantOwnerWhere,
} from '../browser-publishing/channel-access';
import { PrismaService } from '../prisma.service';

export interface MerchantCatalogItem {
  organizationId: string;
  merchantId: string;
  name: string;
  // Whether the workspace already has a BrowserPublishingMerchant configuration.
  configured: boolean;
  // null means not enabled yet / no configuration.
  enabled: boolean | null;
  bindingCount: number;
}

export interface MerchantCatalogChannel {
  id: string;
  name: string;
  providerIdentifier: string;
  disabled: boolean;
}

export interface MerchantCatalogBinding {
  id: string;
  provider: string;
  profileId: string;
  name: string;
  active: boolean;
  platforms: string[];
  channels: MerchantCatalogChannel[];
}

export interface MerchantCatalogDetail {
  organizationId: string;
  merchantId: string;
  name: string;
  configured: boolean;
  enabled: boolean | null;
  version: string;
  bindings: MerchantCatalogBinding[];
}

@Injectable()
export class MerchantCatalogRepository {
  constructor(private db: PrismaService) {}

  private resolveOwnerOrThrow(
    organization: {
      browserPublishing: { merchantId: string } | null;
      users: Array<{
        role?: string;
        user: {
          email?: string | null;
          providerName?: string | null;
          providerId?: string | null;
        };
      }>;
    } | null
  ): string {
    if (!organization) throw new NotFoundException('Merchant not found');
    const owner = resolveMerchantOwner(organization);
    if (owner.kind === 'ambiguous') {
      throw new ConflictException(
        'Organization has ambiguous merchant ownership'
      );
    }
    if (owner.kind !== 'resolved') {
      throw new NotFoundException('Merchant not found');
    }
    return owner.merchantId;
  }

  async list(): Promise<{ merchants: MerchantCatalogItem[] }> {
    const organizations = await this.db.organization.findMany({
      where: {
        deletedAt: null,
        users: { some: ssoMerchantOwnerWhere },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        users: {
          where: ssoMerchantOwnerWhere,
          select: {
            role: true,
            user: {
              select: {
                email: true,
                providerName: true,
                providerId: true,
              },
            },
          },
        },
        browserPublishing: {
          select: {
            merchantId: true,
            enabled: true,
            bindings: { where: { active: true }, select: { id: true } },
          },
        },
      },
    });

    const merchants = organizations.flatMap((organization) => {
      const owner = resolveMerchantOwner(organization);
      if (owner.kind !== 'resolved') return [];
      return [
        {
          organizationId: organization.id,
          merchantId: owner.merchantId,
          name: organization.name,
          configured: !!organization.browserPublishing,
          enabled: organization.browserPublishing?.enabled ?? null,
          bindingCount: organization.browserPublishing?.bindings.length ?? 0,
        },
      ];
    });

    return { merchants };
  }

  // The candidate picker is only meaningful for a merchant workspace, so reuse
  // the catalog's definition of one before asking the Gateway.
  async assertMerchant(organizationId: string): Promise<void> {
    const organization = await this.db.organization.findFirst({
      where: {
        id: organizationId,
        deletedAt: null,
      },
      select: {
        users: {
          where: ssoMerchantOwnerWhere,
          select: {
            role: true,
            user: {
              select: {
                email: true,
                providerName: true,
                providerId: true,
              },
            },
          },
        },
        browserPublishing: {
          select: {
            merchantId: true,
          },
        },
      },
    });
    this.resolveOwnerOrThrow(organization);
  }

  // Candidate windows are only offered once the operator enabled browser
  // publishing: the "add binding" button lives behind the enable button, so the
  // API refuses with the same code the binding endpoints use.
  async assertMerchantEnabled(organizationId: string): Promise<void> {
    const merchant = await this.db.browserPublishingMerchant.findUnique({
      where: { organizationId },
      select: { enabled: true },
    });
    if (!merchant?.enabled)
      throw new ForbiddenException(
        'Browser publishing is disabled for this organization'
      );
  }

  async detail(organizationId: string): Promise<MerchantCatalogDetail> {
    const organization = await this.db.organization.findFirst({
      where: {
        id: organizationId,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        users: {
          where: ssoMerchantOwnerWhere,
          select: {
            role: true,
            user: {
              select: {
                email: true,
                providerName: true,
                providerId: true,
              },
            },
          },
        },
        browserPublishing: {
          select: {
            merchantId: true,
            enabled: true,
            bindings: {
              where: { active: true },
              orderBy: { name: 'asc' },
              select: {
                id: true,
                provider: true,
                profileId: true,
                name: true,
                active: true,
                channels: {
                  where: { deletedAt: null },
                  orderBy: { providerIdentifier: 'asc' },
                  select: {
                    id: true,
                    name: true,
                    providerIdentifier: true,
                    disabled: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    const merchantId = this.resolveOwnerOrThrow(organization);
    const bindings = (organization!.browserPublishing?.bindings ?? []).map(
      (binding) => {
        const platforms = extractBindingPlatforms(binding.channels);
        return {
          id: binding.id,
          provider: binding.provider,
          profileId: binding.profileId,
          name: binding.name,
          active: binding.active,
          platforms,
          channels: binding.channels,
        };
      }
    );

    return {
      organizationId: organization!.id,
      merchantId,
      name: organization!.name,
      configured: !!organization!.browserPublishing,
      enabled: organization!.browserPublishing?.enabled ?? null,
      version: bindingsVersion(bindings),
      bindings,
    };
  }
}
