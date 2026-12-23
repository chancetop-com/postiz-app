import type { Prisma } from '@prisma/client';
import type { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import type { PrismaService } from '../prisma.service';
import { officialChannel } from '../browser-publishing/channel-access';
import { withLimits } from './comment-limits';

export async function readCommentChannel(
  db: PrismaService,
  encryption: EncryptionService,
  where: Prisma.IntegrationWhereInput,
  work?: Parameters<typeof withLimits>[2]
) {
  const row = await db.integration.findFirst({
    where: { ...active, ...where },
    select: {
      id: true,
      organizationId: true,
      internalId: true,
      providerIdentifier: true,
      profile: true,
      token: true,
      refreshToken: true,
      scopes: true,
      refreshNeeded: true,
      credentialRevision: true,
    },
  });
  if (!row) return;
  return withLimits(
    db,
    await encryption.decryptFields(row, ['token', 'refreshToken']),
    work
  );
}

export type CommentChannel = NonNullable<
  Awaited<ReturnType<typeof readCommentChannel>>
>;

export type SubscriptionChannel = Pick<
  CommentChannel,
  'id' | 'providerIdentifier' | 'credentialRevision'
>;

export function accessibleOrganization(userId: string) {
  return {
    deletedAt: null,
    users: {
      some: {
        userId,
        disabled: false,
        user: { activated: true, deletedAt: null },
      },
    },
  };
}

export function sameCommentBinding(
  current: CommentChannel,
  channel: CommentChannel
) {
  return (
    current.id === channel.id &&
    current.organizationId === channel.organizationId &&
    current.internalId === channel.internalId &&
    current.providerIdentifier === channel.providerIdentifier &&
    current.credentialRevision === channel.credentialRevision &&
    current.scopes === channel.scopes &&
    current.token === channel.token
  );
}

export const active = {
  ...officialChannel,
  type: 'social',
  disabled: false,
  inBetweenSteps: false,
  deletedAt: null,
  organization: { deletedAt: null },
} as const;
export function binding(channel: CommentChannel) {
  const {
    id,
    organizationId,
    internalId,
    providerIdentifier,
    credentialRevision,
    scopes,
    refreshNeeded,
  } = channel;
  return {
    ...active,
    id,
    organizationId,
    internalId,
    providerIdentifier,
    credentialRevision,
    scopes,
    refreshNeeded,
  };
}
