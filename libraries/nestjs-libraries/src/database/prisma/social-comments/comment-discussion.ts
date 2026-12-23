import type { Prisma, SocialComment } from '@prisma/client';

type Visitor = Pick<
  SocialComment,
  'socialPostId' | 'platformCommentId' | 'rootId' | 'publishedAt' | 'receivedAt'
>;

// Called while the same channel lock protects handling writes. A signed live
// arrival can race a completion. Recovered history additionally needs proof
// that it was published after the last completion.
export async function advanceVisitor(
  tx: Prisma.TransactionClient,
  visitor: Visitor,
  blockedAuthors: string[],
  receivedAt: Date,
  recovered = false
) {
  const { rootId, socialPostId, platformCommentId, publishedAt } = visitor;
  // A delayed delivery without publication evidence cannot displace a newer
  // visitor. The detail lookup retries this transition with the original time.
  if (!rootId || !publishedAt) return;
  const root = await tx.socialComment.findFirst({
    where: {
      socialPostId,
      platformCommentId: rootId,
      parentId: null,
      withdrawnAt: null,
      visibility: { not: 'hidden' },
    },
    select: {
      id: true,
      authorId: true,
      handled: true,
      handlingChangedAt: true,
      latestVisitorCommentId: true,
    },
  });
  if (
    !root ||
    (root.authorId && blockedAuthors.includes(root.authorId)) ||
    root.latestVisitorCommentId === platformCommentId
  )
    return;
  if (
    recovered &&
    root.handled &&
    (!root.handlingChangedAt || root.handlingChangedAt >= publishedAt)
  )
    return;
  if (root.latestVisitorCommentId) {
    const latest = await tx.socialComment.findFirst({
      where: { socialPostId, platformCommentId: root.latestVisitorCommentId },
      select: { publishedAt: true, receivedAt: true },
    });
    if (
      latest &&
      (latest.publishedAt &&
      latest.publishedAt.getTime() !== publishedAt.getTime()
        ? latest.publishedAt > publishedAt
        : latest.receivedAt > visitor.receivedAt)
    )
      return;
  }
  await tx.socialComment.update({
    where: { id: root.id },
    data: {
      latestVisitorCommentId: platformCommentId,
      ...(root.handled && {
        handled: false,
        handlingChangedBy: null,
        handlingChangedAt: receivedAt,
        unhandledSince: receivedAt,
      }),
    },
  });
}

// Stream deliveries carry a direct parent, which may itself be a reply.
// Repair unresolved descendants (including formerly inferred roots) as soon
// as a parent supplies the real root. Never cross a post or a tombstone.
export async function linkDescendants(
  tx: Prisma.TransactionClient,
  socialPostId: string,
  parentId: string,
  rootId: string,
  blockedAuthors: string[],
  receivedAt: Date,
  ownedPost: boolean
) {
  // Keep the newest candidate of each kind. A recovered visitor must pass
  // the handling-time check and cannot suppress a pending live delivery.
  const linked = await tx.$queryRaw<
    (Visitor & { source: string; pending: boolean })[]
  >`
    WITH RECURSIVE descendants AS (
      SELECT c."platformCommentId" FROM "SocialComment" c
      WHERE c."socialPostId"=${socialPostId} AND c."parentId"=${parentId}
        AND c."withdrawnAt" IS NULL
      UNION
      SELECT c."platformCommentId" FROM "SocialComment" c
      JOIN descendants d ON c."parentId"=d."platformCommentId"
      WHERE c."socialPostId"=${socialPostId} AND c."withdrawnAt" IS NULL
    ), linked AS (
      UPDATE "SocialComment" SET "rootId"=${rootId}
      WHERE "socialPostId"=${socialPostId} AND "rootId" IS DISTINCT FROM ${rootId}
        AND "platformCommentId" IN (SELECT * FROM descendants)
      RETURNING "socialPostId","platformCommentId","rootId","publishedAt",
        "receivedAt","authorId",source,ownership,visibility,"keywordState","newAlertPending"
    )
    SELECT DISTINCT ON (source='reconciliation') *,
      bool_or("newAlertPending") OVER () AS pending FROM linked
    WHERE (source IN ('webhook', 'lookup') OR (${ownedPost} AND source='reconciliation'))
      AND ownership='visitor' AND "publishedAt" IS NOT NULL
      AND visibility<>'hidden' AND "keywordState" NOT IN ('pending','dispatching','hidden')
      AND ("authorId" IS NULL OR "authorId" <> ALL(${blockedAuthors}::text[]))
    ORDER BY (source='reconciliation') DESC, "publishedAt" DESC, "receivedAt" DESC`;
  for (const visitor of linked)
    await advanceVisitor(
      tx,
      visitor,
      blockedAuthors,
      receivedAt,
      visitor.source === 'reconciliation'
    );
  return !!linked[0]?.pending;
}
