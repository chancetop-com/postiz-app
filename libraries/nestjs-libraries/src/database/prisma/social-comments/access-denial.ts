import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CommentCapabilities } from '@gitroom/helpers/utils/social-comments';
import type { CommentChannel } from './comment-channel';

type Reason = NonNullable<CommentCapabilities['reason']>;
type Binding = Pick<
  CommentChannel,
  'credentialRevision' | 'scopes' | 'providerIdentifier'
>;

// Only a verified denial replaces the grants JSON. A placeholder archive,
// incomplete check or legacy null binding has no such evidence.
export function savedDenial(value: Prisma.JsonValue): Reason | undefined {
  if (value && typeof value === 'object' && 'denied' in value) {
    if (value.denied === 'expired' || value.denied === 'missing_consent')
      return value.denied;
  }
}

export function denialReason(error: unknown): Reason | undefined {
  if (
    !(error instanceof ConflictException || error instanceof ForbiddenException)
  )
    return;
  const body = error.getResponse();
  if (
    typeof body === 'object' &&
    'reason' in body &&
    (body.reason === 'expired' || body.reason === 'missing_consent')
  )
    return body.reason;
  // A bare 403 can mean a different Page, without any scope evidence.
  if (error instanceof ConflictException) return 'missing_consent';
}

export function withdrawMentions(channel: Binding, denied?: Reason) {
  return {
    mentionRevision: channel.credentialRevision,
    mentionScopes: channel.scopes,
    mentionManage: false,
    mentionComments: false,
    mentionReactions: denied ? { denied } : Prisma.DbNull,
    mentionAppId:
      denied && channel.providerIdentifier === 'tiktok-business'
        ? process.env.TIKTOK_BUSINESS_CLIENT_ID ?? null
        : null,
    mentionSubscribed: false,
    mentionLease: null,
    mentionCommentLease: null,
    mentionAttempts: 0,
    mentionCommentAttempts: 0,
  };
}

export function resetCommentAccess() {
  return {
    read: false,
    manage: false,
    subscribed: false,
    recoveryPending: true,
    importLease: null,
    importLeaseUntil: null,
    probeId: randomUUID(),
  };
}

export function withdrawComments(channel: Binding, denied?: Reason) {
  return {
    actions: denied ? { denied } : Prisma.DbNull,
    // TikTok comment.list also covers comment mentions. Losing that grant
    // leaves the independent brand subscription and caption cursor intact.
    ...(denied === 'expired'
      ? withdrawMentions(channel, denied)
      : channel.providerIdentifier === 'tiktok-business' &&
        denied && {
          mentionComments: false,
          mentionManage: false,
          mentionCommentLease: null,
          mentionVersion: { increment: 1 },
        }),
  };
}
