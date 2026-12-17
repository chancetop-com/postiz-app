import type { Prisma } from '@prisma/client';
import type { ArchiveScope } from './direct-message.repository';
import type { DirectMessageEvent } from '../../../integrations/social/social.integrations.interface';

export async function commentAttribution(
  tx: Prisma.TransactionClient,
  scope: ArchiveScope,
  event: DirectMessageEvent
) {
  const messageId = event.platformMessageId;
  if (
    event.direction !== 'outbound' ||
    !messageId ||
    messageId === 'sent' || // Legacy sentinel when there was no receipt ID.
    scope.providerIdentifier === 'tiktok-business'
  )
    return;
  const run = await tx.automationRun.findFirst({
    where: {
      integrationId: scope.integrationId,
      organizationId: scope.organizationId,
      accountId: scope.internalId,
      platform: scope.providerIdentifier,
      messageId,
      OR: [{ recipientId: null }, { recipientId: event.correspondentId }],
      automation: { organizationId: scope.organizationId },
    },
    select: { messageRuleName: true, automation: { select: { name: true } } },
  });
  if (!run) return;
  return {
    origin: 'commentAutomation' as const,
    ruleName: run.messageRuleName ?? run.automation.name,
    sendState: 'accepted' as const,
    acceptedAt: event.occurredAt,
  };
}
