import type {
  MerchantCatalogBinding as Binding,
  MerchantCatalogDetail as Detail,
} from '@gitroom/frontend/components/admin/admin-merchant-profiles.component';

export type { Detail };

export const binding = (
  id: string,
  provider: string,
  profileId: string,
  name: string,
  platforms: string[]
): Binding => ({
  id,
  provider,
  profileId,
  name,
  active: true,
  platforms,
  channels: platforms.map((platform) => ({
    id: 'channel-' + id + '-' + platform,
    name: name + ' · ' + platform,
    providerIdentifier: 'browser-' + platform,
    disabled: false,
  })),
});

export const catalog = (world: Record<string, Detail>) => ({
  merchants: Object.values(world).map((detail) => ({
    organizationId: detail.organizationId,
    merchantId: detail.merchantId,
    name: detail.name,
    configured: detail.configured,
    enabled: detail.enabled,
    bindingCount: detail.bindings.length,
  })),
});

// Server responses are independent of what the UI submitted. Persistence,
// optimistic concurrency and channel retirement are covered by the HTTP + DB suite.
export function savedMerchant(detail: Detail, bindings: Binding[]) {
  return Response.json({ ...detail, version: 'saved-version', bindings });
}
