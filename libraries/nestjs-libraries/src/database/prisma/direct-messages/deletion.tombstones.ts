import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { DirectMessageEvent } from '../../../integrations/social/social.integrations.interface';

type Binding = {
  organizationId: string;
  integrationId: string;
  archiveGeneration: string;
};

function fingerprint({ archiveGeneration }: Binding, kind: string, id: string) {
  return createHash('sha256')
    .update(JSON.stringify([archiveGeneration, kind, id]))
    .digest('hex');
}

function messageKeys(
  binding: Binding,
  message: { platformMessageId?: string | null; eventKey?: string | null }
) {
  const keys: string[] = [];
  if (message.platformMessageId)
    keys.push(fingerprint(binding, 'mid', message.platformMessageId));
  if (message.eventKey)
    keys.push(fingerprint(binding, 'event', message.eventKey));
  return keys;
}

export async function rememberErasure(
  tx: Prisma.TransactionClient,
  binding: Binding,
  correspondentId: string,
  conversation: Prisma.DirectConversationWhereInput
) {
  const person = fingerprint(binding, 'person', correspondentId);
  await tx.directMessageTombstone.upsert({
    where: { fingerprint: person },
    create: { ...binding, fingerprint: person },
    update: { erasedAt: new Date() },
  });
  // Bound memory even for a long-lived archive. A provider can resend a
  // known message with a different timestamp during reconciliation.
  let after: string | undefined;
  while (true) {
    const rows = await tx.directMessage.findMany({
      where: {
        integrationId: binding.integrationId,
        conversation,
        ...(after && { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: 500,
      select: { id: true, platformMessageId: true, eventKey: true },
    });
    const data = rows.flatMap((row) =>
      messageKeys(binding, row).map((key) => ({ ...binding, fingerprint: key }))
    );
    if (data.length)
      await tx.directMessageTombstone.createMany({
        data,
        skipDuplicates: true,
      });
    if (rows.length < 500) break;
    after = rows.at(-1)!.id;
  }
}

export function previouslyErased(
  tx: Prisma.TransactionClient,
  binding: Binding,
  event: Pick<
    DirectMessageEvent,
    'correspondentId' | 'occurredAt' | 'platformMessageId' | 'eventKey'
  >
) {
  return tx.directMessageTombstone.findFirst({
    where: {
      integrationId: binding.integrationId,
      archiveGeneration: binding.archiveGeneration,
      OR: [
        {
          fingerprint: fingerprint(binding, 'person', event.correspondentId),
          erasedAt: { gte: event.occurredAt },
        },
        { fingerprint: { in: messageKeys(binding, event) } },
      ],
    },
    select: { erasedAt: true },
  });
}
