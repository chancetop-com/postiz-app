import type { DirectMessageCapability } from '@prisma/client';
import type { SocialProvider } from '../../../integrations/social/social.integrations.interface';

// A refusal from the current probe supersedes the originally granted
// scopes for every send-dependent action, including read markers.
export function canSend(
  capability: DirectMessageCapability,
  provider: SocialProvider
) {
  if (!provider || capability.sendDeniedProbeId === capability.probeId)
    return false;
  const grants = capability.grants;
  if (provider.directMessagePermissions)
    return provider.directMessagePermissions(grants).send;
  return (
    Array.isArray(grants) &&
    !!provider.optionalScopes?.length &&
    provider.optionalScopes.every((scope) => grants.includes(scope))
  );
}

// Revalidate the binding and probe after a remote ownership or catalog check.
export function sameChannelBinding(
  previous: DirectMessageCapability,
  current: DirectMessageCapability
) {
  return (
    previous.organizationId === current.organizationId &&
    previous.integrationId === current.integrationId &&
    previous.archiveGeneration === current.archiveGeneration &&
    previous.internalId === current.internalId &&
    previous.providerIdentifier === current.providerIdentifier &&
    previous.credentialRevision === current.credentialRevision &&
    previous.probeId === current.probeId
  );
}
