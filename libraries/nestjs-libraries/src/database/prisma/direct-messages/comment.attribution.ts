import { privateReceipt } from '../social-comments/private-reply.repository';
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
    messageId === 'sent' // Legacy sentinel when there was no receipt ID.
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
  if (!run) {
    // Only a Page echo carrying the server's random metadata can resolve
    // a lost response. Never attribute an echo by its text or arrival time.
    if (scope.providerIdentifier === 'facebook' && event.dispatchKey) {
      await tx.socialCommentWrite.updateMany({
        where: {
          integrationId: scope.integrationId,
          fingerprint: event.dispatchKey,
          privateAttempt: { not: null },
          confirmed: false,
          privateFailure: null,
        },
        data: {
          confirmed: true,
          privateReceipt: privateReceipt(messageId, event.correspondentId),
        },
      });
    }
    const manual = await tx.socialCommentWrite.findFirst({
      where: {
        integrationId: scope.integrationId,
        confirmed: true,
        privateReceipt: {
          in: [
            privateReceipt(messageId, event.correspondentId),
            privateReceipt(messageId),
          ],
        },
      },
      select: { fingerprint: true },
    });
    if (manual)
      return {
        origin: 'manual' as const,
        dispatchKey: manual.fingerprint,
        sendState: 'accepted' as const,
        acceptedAt: event.occurredAt,
      };
    return;
  }
  return {
    origin: 'commentAutomation' as const,
    ruleName: run.messageRuleName ?? run.automation.name,
    sendState: 'accepted' as const,
    acceptedAt: event.occurredAt,
  };
}
