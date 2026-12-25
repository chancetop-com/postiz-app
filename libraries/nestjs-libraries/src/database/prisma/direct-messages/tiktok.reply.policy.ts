import { canSend } from './send.permission';
import type {
  DirectConversation,
  DirectMessageCapability,
  DirectReplyPhase,
  Prisma,
} from '@prisma/client';
import {
  directMessagesAutomationsEnabledFor,
  TIKTOK_DIRECT_MESSAGE_PROVIDER,
} from '@gitroom/helpers/utils/automations.enabled';
import type { SocialProvider } from '../../../integrations/social/social.integrations.interface';

import {
  pendingDispatches,
  reservationReason,
} from './manual.reply.repository';
import { getReplyReviewOptions } from './reply.review.repository';

export async function tiktokReplyPolicy(
  tx: Prisma.TransactionClient,
  conversation: DirectConversation,
  capability: DirectMessageCapability,
  provider: SocialProvider
) {
  const serverTime = new Date();
  const conversationType = conversation.tiktokSingle
    ? ('SINGLE' as const)
    : ('STRANGER' as const);
  const observed =
    conversation.imageScope === capability.probeId + ':' + conversationType;
  const { cycleAnchor, platformConversationId } = conversation;
  const access = !directMessagesAutomationsEnabledFor(
    TIKTOK_DIRECT_MESSAGE_PROVIDER
  )
    ? 'read_only'
    : !canSend(capability, provider)
    ? 'missing_consent'
    : null;
  const expires =
    cycleAnchor && cycleAnchor <= serverTime && platformConversationId
      ? new Date(+cycleAnchor + 48 * 60 * 60 * 1000)
      : null;
  const quotaPhase: DirectReplyPhase | null = !expires
    ? null
    : serverTime < expires
    ? 'active'
    : 'inactive';
  const deadline = quotaPhase === 'active' ? expires : null;
  // Like Meta, serialize each dispatch across instances. Only a pending
  // dispatch for this exact cycle and phase holds one of its slots.
  const attempts = await pendingDispatches(tx, conversation.id);
  const current = attempts.find(
    (attempt) =>
      quotaPhase &&
      attempt.replyPhase === quotaPhase &&
      attempt.replyCycleAnchor?.getTime() === cycleAnchor?.getTime()
  );
  const reservation = reservationReason(current);
  const inactiveQuota = Math.max(0, 3 - conversation.inactiveSends);
  const remainingQuota = !quotaPhase
    ? null
    : Math.max(
        0,
        (quotaPhase === 'active'
          ? 10 - conversation.activeSends
          : inactiveQuota) - Number(!!reservation)
      );
  const reason =
    access ??
    reservation ??
    (!quotaPhase
      ? 'unknown_window'
      : conversation.windowRejectedThrough &&
        cycleAnchor <= conversation.windowRejectedThrough
      ? 'window_rejected'
      : !remainingQuota
      ? 'quota_exhausted'
      : null);
  // An earlier cycle may still have a verifiable echo. Its attempt no
  // longer reserves a slot or affects the current send decision.
  const review =
    !access && attempts.length
      ? await getReplyReviewOptions(
          tx,
          conversation,
          attempts,
          current,
          serverTime
        )
      : undefined;
  return {
    serverTime,
    ...(review && { tiktokReview: review }),
    capabilities: {
      status: capability.status,
      probedAt: capability.probedAt,
      conversationType,
      imageAllowed: observed ? conversation.imageAllowed : null,
      imageObservedAt: observed ? conversation.imageObservedAt : null,
      accountFields: capability.accountFields,
      send: !access,
      reactions: false,
      typing: !reason && !!provider.setDirectMessageTyping,
    },
    eligibility: { allowed: !reason, reason, deadline, source: null },
    remainingQuota,
    quotaPhase,
    ...(deadline && { inactiveQuota }),
  };
}
