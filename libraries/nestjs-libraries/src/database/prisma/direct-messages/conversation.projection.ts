import type { DirectConversation } from '@prisma/client';
import type { DirectMessageEvent } from '../../../integrations/social/social.integrations.interface';

export function later(at: Date, id: string, otherAt?: Date, otherId?: string) {
  return !otherAt || at > otherAt || (+at === +otherAt && id > (otherId ?? ''));
}

export function observedIdentity(
  current: DirectConversation | undefined,
  event: DirectMessageEvent
) {
  const at = event.observedAt ?? event.occurredAt;
  return {
    ...(!current?.tiktokSingle && event.tiktokSingle && { tiktokSingle: true }),
    ...(typeof event.mutualFollow === 'boolean' &&
      (!current?.mutualFollowObservedAt ||
        at > current.mutualFollowObservedAt) && {
        mutualFollow: event.mutualFollow,
        mutualFollowObservedAt: at,
      }),
    ...(event.name &&
      (!current?.nameObservedAt || at > current.nameObservedAt) && {
        name: event.name,
        nameObservedAt: at,
      }),
    ...(event.username &&
      (!current?.usernameObservedAt || at > current.usernameObservedAt) && {
        username: event.username,
        usernameObservedAt: at,
      }),
  };
}

export function previewText(text?: string | null) {
  return text ? Array.from(text).slice(0, 180).join('') : null;
}

export function projection(
  current: DirectConversation | undefined,
  event: DirectMessageEvent,
  id: string,
  platform: string
) {
  const { occurredAt } = event;
  const inbound = event.direction === 'inbound';
  const message = inbound && event.type !== 'postback';
  const action: DirectConversation['latestAction'] = message
    ? 'message'
    : inbound
    ? event.postbackAction
    : undefined;
  const unread =
    inbound &&
    later(occurredAt, id, current?.readThroughAt, current?.readThroughId);
  const latest = later(
    occurredAt,
    id,
    current?.lastActivityAt,
    current?.lastMessageId
  );
  return {
    ...(platform === 'tiktok-business' &&
      inbound &&
      (!current?.cycleAnchor || occurredAt > current.cycleAnchor) && {
        cycleAnchor: occurredAt,
        activeSends: 0,
        inactiveSends: 0,
      }),
    unreadCount: (current?.unreadCount ?? 0) + Number(unread),
    lastActivityAt: latest ? occurredAt : current.lastActivityAt,
    lastMessageId: latest ? id : current.lastMessageId,
    preview: latest ? previewText(event.text) : current.preview,
    ...(message &&
      (!current?.firstInboundAt || occurredAt < current.firstInboundAt) && {
        firstInboundAt: occurredAt,
      }),
    ...(action &&
      (!current?.latestActionAt || occurredAt > current.latestActionAt) && {
        latestActionAt: occurredAt,
        latestAction: action,
      }),
  };
}

const newer = (at: Date | null, than: Date | null) =>
  at && (!than || at > than);
const earlier = (a: Date | null, b: Date | null) =>
  !a ? b : !b ? a : a < b ? a : b;

export function mergedFacts(
  bound: DirectConversation,
  pending: DirectConversation
) {
  // Activity and the shared read cursor advance independently, each by
  // (time, message ID). A late history import must never rewind either.
  const latest = later(
    pending.lastActivityAt,
    pending.lastMessageId,
    bound.lastActivityAt,
    bound.lastMessageId
  )
    ? pending
    : bound;
  const read =
    pending.readThroughAt &&
    later(
      pending.readThroughAt,
      pending.readThroughId,
      bound.readThroughAt,
      bound.readThroughId
    )
      ? pending
      : bound;
  const action = newer(pending.latestActionAt, bound.latestActionAt)
    ? pending
    : bound;
  return {
    tiktokSingle: bound.tiktokSingle || pending.tiktokSingle,
    readThroughAt: read.readThroughAt,
    readThroughId: read.readThroughId,
    firstInboundAt: earlier(bound.firstInboundAt, pending.firstInboundAt),
    windowRejectedThrough: newer(
      pending.windowRejectedThrough,
      bound.windowRejectedThrough
    )
      ? pending.windowRejectedThrough
      : bound.windowRejectedThrough,
    latestActionAt: action.latestActionAt,
    latestAction: action.latestAction,
    lastActivityAt: latest.lastActivityAt,
    preview: latest.preview,
    lastMessageId: latest.lastMessageId,
    // Sparse profile observations are ordered per field. The reply
    // counters instead travel together with the newest inbound cycle.
    ...(newer(pending.nameObservedAt, bound.nameObservedAt) && {
      name: pending.name,
      nameObservedAt: pending.nameObservedAt,
    }),
    ...(newer(pending.pictureObservedAt, bound.pictureObservedAt) && {
      picture: pending.picture,
      pictureObservedAt: pending.pictureObservedAt,
    }),
    ...(newer(pending.usernameObservedAt, bound.usernameObservedAt) && {
      username: pending.username,
      usernameObservedAt: pending.usernameObservedAt,
    }),
    ...(newer(pending.folderObservedAt, bound.folderObservedAt) && {
      folder: pending.folder,
      folderObservedAt: pending.folderObservedAt,
    }),
    ...(newer(pending.cycleAnchor, bound.cycleAnchor) && {
      cycleAnchor: pending.cycleAnchor,
      activeSends: pending.activeSends,
      inactiveSends: pending.inactiveSends,
    }),
    ...(newer(pending.mutualFollowObservedAt, bound.mutualFollowObservedAt) && {
      mutualFollow: pending.mutualFollow,
      mutualFollowObservedAt: pending.mutualFollowObservedAt,
    }),
    ...(newer(pending.imageObservedAt, bound.imageObservedAt) && {
      imageAllowed: pending.imageAllowed,
      imageObservedAt: pending.imageObservedAt,
    }),
    ...(newer(pending.entryAt, bound.entryAt) && {
      entryAt: pending.entryAt,
      entrySource: pending.entrySource,
    }),
    ...(newer(pending.firstAdMessageAt, bound.firstAdMessageAt) && {
      firstAdMessageAt: pending.firstAdMessageAt,
      referralAt: pending.referralAt,
      referralType: pending.referralType,
      referralReference: pending.referralReference,
    }),
  };
}
