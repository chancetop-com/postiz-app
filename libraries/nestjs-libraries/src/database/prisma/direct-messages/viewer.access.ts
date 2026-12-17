import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { NotFoundException } from '@nestjs/common';
import type {
  DirectMessageCapability,
  Integration,
  Prisma,
} from '@prisma/client';
import type { DirectMessageRepository } from './direct-message.repository';

export type InboxChannel = Pick<
  Integration,
  | 'id'
  | 'organizationId'
  | 'providerIdentifier'
  | 'internalId'
  | 'rootInternalId'
  | 'browserBindingId'
  | 'disabled'
  | 'deletedAt'
  | 'inBetweenSteps'
  | 'refreshNeeded'
  | 'directMessageCleanup'
  | 'credentialRevision'
>;
export type InboxGrant = Pick<
  DirectMessageCapability,
  | 'integrationId'
  | 'organizationId'
  | 'providerIdentifier'
  | 'internalId'
  | 'credentialRevision'
  | 'probedAt'
  | 'retired'
  | 'status'
  | 'grants'
  | 'tiktokEligible'
  | 'tiktokAppId'
  | 'probeId'
  | 'sendDeniedProbeId'
>;

export interface InboxViewer {
  userId: string;
  subject: { id: string; iat?: number };
}

// The effective member and authenticating subject can differ for admins.
// Re-read both in the transaction that authorizes each protected use.
export async function requireViewer(
  repository: DirectMessageRepository,
  tx: Prisma.TransactionClient,
  organizationId: string,
  { userId, subject }: InboxViewer
) {
  if (!userId || !subject?.id) throw new NotFoundException();
  const viewer = await repository.viewer(
    tx,
    organizationId,
    userId,
    subject.id
  );
  if (!viewer || AuthService.issuedBefore(subject, viewer.sessionsValidAfter))
    throw new NotFoundException();
}
