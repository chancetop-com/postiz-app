import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  type BrowserPlatform,
  browserPlatform,
} from '@gitroom/helpers/utils/browser-publishing';

export const SSO_MERCHANT_EMAIL_SUFFIX = '@sso.merchant';

// Who is using the channels. An SSO merchant account carries the parent
// application's merchant id on `providerId` and the `<merchantId>@sso.merchant`
// email marker; a workspace member (a local account, an ordinary generic OAuth
// login, or another merchant's SSO account invited into this workspace) has no
// merchant profile here.
export type BrowserChannelActor =
  | {
      providerName?: string | null;
      providerId?: string | null;
      email?: string | null;
    }
  | null
  | undefined;

export const actorFromActiveMembership = (
  user:
    | {
        activated?: boolean | null;
        deletedAt?: Date | null;
        providerName?: string | null;
        providerId?: string | null;
        email?: string | null;
      }
    | null
    | undefined,
  membership: unknown
): BrowserChannelActor =>
  membership && user?.activated && !user.deletedAt
    ? {
        providerName: user.providerName,
        providerId: user.providerId,
        email: user.email,
      }
    : null;

export const isSsoMerchantAccount = (
  actor: BrowserChannelActor
): actor is {
  providerName: 'GENERIC';
  providerId: string;
  email: string;
} =>
  actor?.providerName === 'GENERIC' &&
  typeof actor.providerId === 'string' &&
  actor.providerId.length > 0 &&
  typeof actor.email === 'string' &&
  actor.email.endsWith(SSO_MERCHANT_EMAIL_SUFFIX);

export const ssoMerchantUserWhere: Prisma.UserWhereInput = {
  providerName: 'GENERIC',
  providerId: { not: null },
  email: { endsWith: SSO_MERCHANT_EMAIL_SUFFIX },
  activated: true,
  deletedAt: null,
};

export const ssoMerchantOwnerWhere: Prisma.UserOrganizationWhereInput = {
  disabled: false,
  role: 'SUPERADMIN',
  user: ssoMerchantUserWhere,
};

export type MerchantOwnerResolution =
  | { kind: 'resolved'; merchantId: string }
  | { kind: 'ambiguous' }
  | { kind: 'not_merchant' };

export const resolveMerchantOwner = (organization: {
  browserPublishing: { merchantId: string } | null;
  users: Array<{
    role?: string;
    user: {
      email?: string | null;
      providerName?: string | null;
      providerId?: string | null;
    };
  }>;
}): MerchantOwnerResolution => {
  const ssoOwners = [
    ...new Set(
      organization.users
        .filter(
          (member) =>
            (!member.role || member.role === 'SUPERADMIN') &&
            isSsoMerchantAccount(member.user)
        )
        .map((member) => member.user.providerId!)
    ),
  ];

  if (organization.browserPublishing) {
    return ssoOwners.includes(organization.browserPublishing.merchantId)
      ? {
          kind: 'resolved',
          merchantId: organization.browserPublishing.merchantId,
        }
      : { kind: 'not_merchant' };
  }

  if (ssoOwners.length === 0) return { kind: 'not_merchant' };
  if (ssoOwners.length > 1) return { kind: 'ambiguous' };
  return { kind: 'resolved', merchantId: ssoOwners[0] };
};

export const extractBindingPlatforms = (
  channels: Array<{ providerIdentifier: string }>
): BrowserPlatform[] =>
  [
    ...new Set(
      channels
        .map((channel) => browserPlatform(channel.providerIdentifier))
        .filter((platform): platform is BrowserPlatform => !!platform)
    ),
  ].sort();

export const bindingsVersion = (
  bindings: Array<{
    id: string;
    provider: string;
    profileId: string;
    name: string;
    active?: boolean;
    platforms: string[];
  }>
): string => {
  const normalized = bindings
    .filter((binding) => binding.active !== false)
    .map((binding) => ({
      id: binding.id,
      provider: binding.provider,
      profileId: binding.profileId,
      name: binding.name,
      platforms: [...new Set(binding.platforms)].sort(),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return createHash('sha256')
    .update(JSON.stringify(normalized))
    .digest('hex')
    .slice(0, 16);
};

// The composite foreign key requires the binding and the integration to belong to the same organization.
export const availableBrowserChannel: Prisma.IntegrationWhereInput = {
  browserBinding: { active: true, merchant: { enabled: true } },
  disabled: false,
  deletedAt: null,
};

// A channel backed by an official API account: no merchant profile involved.
export const officialChannel: Prisma.IntegrationWhereInput = {
  browserBindingId: null,
  NOT: { providerIdentifier: { startsWith: 'browser-' } },
};

export const postableChannel: Prisma.IntegrationWhereInput = {
  OR: [officialChannel, availableBrowserChannel],
};

// The browser channels this actor may use. A merchant only reaches its own
// merchant id, so two merchants that were granted the same physical window
// still only see their own channels. `undefined` means a server-internal
// caller (workflow, automation, public API) that already resolved the
// organization; `null` never matches an HTTP request.
export const merchantBrowserChannel = (
  actor: BrowserChannelActor
): Prisma.IntegrationWhereInput | null => {
  if (actor === undefined) {
    return availableBrowserChannel;
  }
  if (!isSsoMerchantAccount(actor)) {
    return null;
  }
  return {
    browserBinding: {
      active: true,
      merchant: { enabled: true, merchantId: actor.providerId },
    },
    disabled: false,
    deletedAt: null,
  };
};

// What a channel lookup may return for this actor: official channels always,
// merchant browser channels only for the merchant account itself.
export const postableChannelFor = (
  actor: BrowserChannelActor
): Prisma.IntegrationWhereInput => {
  const browser = merchantBrowserChannel(actor);
  return { OR: browser ? [officialChannel, browser] : [officialChannel] };
};

export function browserTargetAllowed(
  provider: string | undefined,
  noPublish: unknown,
  developmentEnabled: boolean
) {
  if (noPublish !== undefined && typeof noPublish !== 'boolean') return false;
  return provider === 'local-chrome' ? developmentEnabled : noPublish !== true;
}
