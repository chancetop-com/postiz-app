import type { Prisma } from '@prisma/client';
import type { DirectMessageEvent } from '../../../integrations/social/social.integrations.interface';
import type { ArchiveScope } from './direct-message.repository';

// Called under the archive lock. A late referral can enrich an existing
// message and an earlier backfilled message can shorten a tentative window.
export async function attributeAd(
  tx: Prisma.TransactionClient,
  {
    integrationId,
    organizationId,
    archiveGeneration,
  }: Pick<
    ArchiveScope,
    'integrationId' | 'organizationId' | 'archiveGeneration'
  >,
  {
    correspondentId,
    adId,
    occurredAt,
  }: Pick<DirectMessageEvent, 'correspondentId' | 'adId' | 'occurredAt'>,
  nextVersion: () => Promise<bigint>
) {
  const person = { integrationId, archiveGeneration, correspondentId };
  const where = { ...person, organizationId };
  if (adId) {
    await tx.directAdReferral.createMany({
      data: [{ ...where, adId, occurredAt }],
      skipDuplicates: true,
    });
    await tx.directAdReferral.updateMany({
      where: { ...where, adId, occurredAt: { gt: occurredAt } },
      data: { occurredAt },
    });
  }
  const candidates = await tx.directAdReferral.findMany({
    where: {
      ...where,
      occurredAt: { lte: occurredAt },
      OR: [
        { firstMessageId: null },
        { firstMessage: { occurredAt: { gt: occurredAt } } },
        ...(adId ? [{ adId }] : []),
      ],
    },
    orderBy: { occurredAt: 'asc' },
  });
  if (!candidates.length) return;
  const conversations = await tx.directConversation.findMany({
    where,
    select: { id: true },
    take: 2,
  });
  // An unbound click cannot choose between distinct conversations.
  if (conversations.length !== 1) return;
  const conversationId = conversations[0].id;
  const changed = new Set<string>();
  for (const referral of candidates) {
    const first = await tx.directMessage.findFirst({
      where: {
        integrationId,
        organizationId,
        conversationId,
        direction: 'inbound',
        type: { notIn: ['postback', 'unsupported'] },
        occurredAt: { gte: referral.occurredAt },
      },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (!first || first.id === referral.firstMessageId) continue;
    await tx.directAdReferral.updateMany({
      where: { ...where, adId: referral.adId },
      data: { firstMessageId: first.id },
    });
    if (referral.firstMessageId) changed.add(referral.firstMessageId);
    changed.add(first.id);
  }
  if (!changed.size) return;
  const latest = await tx.directAdReferral.findFirstOrThrow({
    where: { ...where, firstMessage: { conversationId } },
    orderBy: [
      { firstMessage: { occurredAt: 'desc' } },
      { occurredAt: 'desc' },
      { adId: 'asc' },
    ],
    include: { firstMessage: { select: { occurredAt: true } } },
  });
  const syncSeq = await nextVersion();
  await tx.directConversation.update({
    where: { id: conversationId },
    data: {
      referralType: 'ADS',
      referralReference: latest.adId,
      referralAt: latest.occurredAt,
      firstAdMessageAt: latest.firstMessage!.occurredAt,
      syncSeq,
    },
  });
  await tx.directMessage.updateMany({
    where: { conversationId, id: { in: [...changed] } },
    data: { syncSeq },
  });
  return {
    attachments: [] as { id: string }[],
    integrationId,
    conversationId,
    messageId: [...changed][0],
    version: String(syncSeq),
  };
}
