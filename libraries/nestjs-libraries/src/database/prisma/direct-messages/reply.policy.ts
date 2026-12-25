import { canSend } from './send.permission';
import {
  directMessagesAutomationsEnabled,
  isMetaDirectMessageProvider,
  TIKTOK_DIRECT_MESSAGE_PROVIDER,
} from '@gitroom/helpers/utils/automations.enabled';
import { tiktokReplyPolicy } from './tiktok.reply.policy';
import {
  pendingDispatches,
  reservationReason,
} from './manual.reply.repository';
import { getReplyReviewOptions } from './reply.review.repository';
import type {
  Prisma,
  DirectConversation,
  DirectMessageCapability,
} from '@prisma/client';
import type { SocialProvider } from '../../../integrations/social/social.integrations.interface';

export async function replyPolicy(
  tx: Prisma.TransactionClient,
  conversation: DirectConversation,
  capability: DirectMessageCapability,
  provider: SocialProvider
) {
  // A replay can return an older message with the current policy. A write
  // can also advance this conversation after reading the channel version.
  const policyVersion = String(
    conversation.syncSeq > capability.syncSeq
      ? conversation.syncSeq
      : capability.syncSeq
  );
  if (conversation.platform === TIKTOK_DIRECT_MESSAGE_PROVIDER)
    return {
      policyVersion,
      ...(await tiktokReplyPolicy(tx, conversation, capability, provider)),
    };
  const attempts = await pendingDispatches(tx, conversation.id);
  const [attempt] = attempts;
  const reservation = reservationReason(attempt);
  const serverTime = new Date();
  const { latestAction, latestActionAt, platform } = conversation;
  const meta = isMetaDirectMessageProvider(platform);
  const access = !directMessagesAutomationsEnabled()
    ? 'read_only'
    : !meta
    ? 'unavailable'
    : !canSend(capability, provider)
    ? 'missing_consent'
    : null;
  // A verified ad can extend the ordinary deadline, never shorten it.
  // Human Agent only fills an approved gap after both untagged windows.
  const standard =
    meta && latestAction && latestActionAt && latestActionAt <= serverTime
      ? new Date(+latestActionAt + 24 * 60 * 60 * 1000)
      : null;
  const ad =
    standard &&
    conversation.referralType === 'ADS' &&
    conversation.referralReference &&
    conversation.firstAdMessageAt &&
    conversation.referralAt &&
    conversation.firstAdMessageAt >= conversation.referralAt &&
    conversation.firstAdMessageAt <= latestActionAt
      ? new Date(+conversation.firstAdMessageAt + 7 * 86_400_000)
      : null;
  const regular = ad && ad > standard ? ad : standard;
  const humanAgent =
    !access &&
    !capability.humanAgentRejectedAt &&
    capability.humanAgentApproved &&
    capability.humanAgentEnabled &&
    ['true', '1'].includes(
      process.env.DIRECT_MESSAGES_HUMAN_AGENT_ENABLED?.trim().toLowerCase()
    );
  const support =
    humanAgent && regular ? new Date(+latestActionAt + 7 * 86_400_000) : null;
  const humanAgentDeadline = support && support > regular ? support : null;
  const useSupport = humanAgentDeadline && serverTime >= regular;
  const deadline = useSupport ? humanAgentDeadline : regular;
  const source = !deadline
    ? null
    : useSupport
    ? 'human_agent'
    : deadline === ad
    ? 'ad'
    : 'standard';
  // Access and pending sends take precedence over time estimates.
  // A platform refusal blocks even an apparently open window until a
  // newer qualifying action. Human Agent denial leaves standard sends intact.
  const reason =
    access ??
    reservation ??
    (!deadline
      ? 'unknown_window'
      : serverTime >= deadline &&
        capability.humanAgentRejectedAt &&
        +serverTime < +latestActionAt + 7 * 86_400_000
      ? 'human_agent_rejected'
      : serverTime >= deadline
      ? 'expired'
      : conversation.windowRejectedThrough &&
        latestActionAt <= conversation.windowRejectedThrough
      ? 'window_rejected'
      : null);
  return {
    policyVersion,
    serverTime,
    ...(!access &&
      attempt &&
      platform !== 'facebook' && {
        instagramReview: await getReplyReviewOptions(
          tx,
          conversation,
          attempts,
          attempt,
          serverTime
        ),
      }),
    capabilities: {
      status: capability.status,
      probedAt: capability.probedAt,
      accountFields: capability.accountFields,
      send: !access,
      reactions: !reason && !useSupport && !!provider.reactToDirectMessage,
      humanAgent,
      typing: !reason && !useSupport && !!provider.setDirectMessageTyping,
    },
    eligibility: {
      allowed: !reason,
      reason,
      deadline,
      source,
      humanAgentDeadline,
    },
    remainingQuota: null,
  };
}
