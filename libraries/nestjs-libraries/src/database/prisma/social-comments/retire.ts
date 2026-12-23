import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

export function archiveFingerprint(
  organizationId: string,
  provider: string,
  account: string
) {
  return createHash('sha256')
    .update(JSON.stringify([organizationId, provider, account]))
    .digest('hex');
}

// Under the organization lock used for credential changes and unbinding.
export async function retireComments(
  tx: Prisma.TransactionClient,
  organizationId: string,
  integrationId: string
) {
  await tx.socialCommentTemplate.deleteMany({
    where: { integrationId, integration: { organizationId } },
  });
  await tx.tikTokHighIntent.deleteMany({
    where: { integrationId, integration: { organizationId } },
  });
  await tx.socialCommentMute.deleteMany({
    where: { integrationId, integration: { organizationId } },
  });
  await tx.socialCommentBlock.deleteMany({
    where: { integrationId, integration: { organizationId } },
  });
  await tx.socialCommentWrite.deleteMany({
    where: { integrationId, integration: { organizationId } },
  });
  const archive = await tx.socialCommentArchive.findFirst({
    where: { organizationId, integrationId },
  });
  if (!archive) return;
  const fingerprint = archiveFingerprint(
    organizationId,
    archive.providerIdentifier,
    archive.internalId
  );
  const unlinkedAt = new Date();
  await tx.socialCommentCutoff.upsert({
    where: { fingerprint },
    create: { fingerprint, unlinkedAt },
    update: { unlinkedAt },
  });
  await tx.socialCommentArchive.delete({
    where: { generation: archive.generation },
  });
}
