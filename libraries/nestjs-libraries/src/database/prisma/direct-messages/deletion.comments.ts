import type { DirectMessageDeletion, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

// Keep only a deduplication key for comments. The original provider event
// ID must no longer qualify as a target for a public reply or private send.
export const erasedCommentKey = (integrationId: string, eventId: string) =>
  'erased:' +
  createHash('sha256')
    .update(JSON.stringify([integrationId, eventId]))
    .digest('hex');

// STOP is shared across workspaces and can exist without an active
// Integration. Serialize it with erasure even after unlink. No org locks
// may be acquired inside the account lock (deletion takes those first).
export async function lockOptOutAccount(
  tx: Prisma.TransactionClient,
  platform: string,
  accountId: string
) {
  const account = JSON.stringify([platform, accountId]);
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${account}, 18))`;
}

export function stopFingerprint(
  platform: string,
  accountId: string,
  recipientId: string,
  messageId?: string
) {
  return createHash('sha256')
    .update(JSON.stringify([platform, accountId, recipientId, messageId]))
    .digest('hex');
}

export function facebookAlias(
  accountId: string,
  senderId: string,
  recipientId: string
) {
  return {
    sender: stopFingerprint('facebook', accountId, senderId),
    recipient: stopFingerprint('facebook', accountId, recipientId),
  };
}

export function anonymizedComment(run: {
  id: string;
  integrationId: string;
  eventId: string;
}) {
  return {
    senderId: 'erased:' + run.id,
    senderName: null,
    recipientId: null,
    eventId: erasedCommentKey(run.integrationId, run.eventId),
    text: '',
    reason: null,
    messageId: null,
    replyId: null,
    dispatchingAction: null,
  };
}

export async function eraseCommentReferences(
  tx: Prisma.TransactionClient,
  request: DirectMessageDeletion
) {
  const { platform, accountId, correspondentId } = request;
  if (!platform || !accountId || !correspondentId)
    throw Error('Missing person scope');
  const account = { platform, accountId };
  await lockOptOutAccount(tx, platform, accountId);
  const recipient = stopFingerprint(platform, accountId, correspondentId);
  if (platform !== 'tiktok-business')
    await tx.automationStopFingerprint.upsert({
      where: { fingerprint: recipient },
      create: { fingerprint: recipient, recordedAt: new Date() },
      update: { recordedAt: new Date() },
    });
  const sources = await tx.automationOptOutSource.findMany({
    where: { recipient, optOut: account },
    select: { optOut: { select: { senderId: true } } },
  });
  // Facebook comment and message IDs can differ. Only a private receipt
  // links an alias to the recipient. A conflicting receipt always wins.
  const aliases = await tx.automationRun.findMany({
    where: { ...account, recipientId: correspondentId },
    select: { senderId: true },
    distinct: ['senderId'],
  });
  const linkedIds = [
    ...aliases.map((row) => row.senderId),
    ...sources
      .map(({ optOut }) => optOut.senderId)
      .filter((alias) => alias !== correspondentId),
  ];
  if (platform === 'facebook') {
    const known = new Set(
      linkedIds.map((id) => stopFingerprint(platform, accountId, id))
    );
    const expired = new Set(
      (
        await tx.automationRecipientAlias.findMany({
          where: { recipient },
          select: { sender: true },
        })
      )
        .map(({ sender }) => sender)
        .filter((sender) => !known.has(sender))
    );
    // A later public comment can outlive the private receipt. Compare only
    // this Page's remaining unbound comments against its verified hashes.
    let after: string | undefined;
    while (expired.size) {
      const candidates = await tx.automationRun.findMany({
        where: {
          ...account,
          recipientId: null,
          ...(after && { senderId: { gt: after } }),
        },
        orderBy: { senderId: 'asc' },
        take: 500,
        select: { senderId: true },
      });
      for (const { senderId } of candidates)
        if (expired.delete(stopFingerprint(platform, accountId, senderId)))
          linkedIds.push(senderId);
      if (candidates.length < 500) break;
      after = candidates.at(-1)!.senderId;
    }
    await tx.automationRecipientAlias.deleteMany({ where: { recipient } });
  }
  // STOP stores both the private recipient and their verified comment
  // aliases. A Facebook run without a receipt needs the comment alias.
  const optOutIds = [correspondentId, ...linkedIds];
  const senderId = { in: platform === 'facebook' ? linkedIds : optOutIds };
  const runs = await tx.automationRun.findMany({
    where: {
      ...account,
      OR: [{ recipientId: correspondentId }, { recipientId: null, senderId }],
    },
    select: { id: true, eventId: true, integrationId: true, status: true },
    orderBy: { id: 'asc' },
  });
  // For records from before provenance tracking, keep the existing
  // same-login recipient/receipt rule. Never infer a cross-login alias.
  await tx.automationOptOutSource.deleteMany({ where: { recipient } });
  const deleted = await tx.automationOptOut.deleteMany({
    where: { ...account, senderId: { in: optOutIds }, sources: { none: {} } },
  });
  let commentRuns = 0;
  for (const run of runs) {
    const result = await tx.automationRun.updateMany({
      where: { id: run.id, eventId: run.eventId },
      data: {
        ...anonymizedComment(run),
        ...(run.status === 'QUEUED' && { status: 'SKIPPED' }),
      },
    });
    commentRuns += result.count;
  }
  return { optOuts: deleted.count, commentRuns };
}
