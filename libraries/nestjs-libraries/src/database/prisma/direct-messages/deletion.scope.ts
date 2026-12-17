import type { DirectMessageDeletion, Prisma } from '@prisma/client';

// File erasure and row erasure must always select the same conversations.
// Reject incomplete persisted intents before building a Prisma filter.
export function deletionConversationScope(
  request: DirectMessageDeletion
): Prisma.DirectConversationWhereInput {
  const {
    organizationId,
    integrationId,
    archiveGeneration,
    scope,
    platform,
    accountId,
    correspondentId,
  } = request;
  if (!organizationId) throw new Error('Missing workspace deletion scope');
  if (scope === 'workspace' && !integrationId && !archiveGeneration)
    return { organizationId };
  if (
    scope === 'person' &&
    integrationId &&
    !archiveGeneration &&
    platform &&
    accountId &&
    correspondentId
  )
    return { organizationId, integrationId, id: { in: [] } };
  if (!integrationId || !archiveGeneration)
    throw new Error('Missing channel deletion scope');
  const channel = { organizationId, integrationId, archiveGeneration };
  if (scope === 'channel') return channel;
  if (scope === 'person' && platform && accountId && correspondentId)
    return { ...channel, platform, accountId, correspondentId };
  throw new Error('Invalid deletion scope');
}
