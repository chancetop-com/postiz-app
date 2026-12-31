import { createHash } from 'node:crypto';
import type {
  SocialComment,
  SocialCommentArchive,
  Prisma,
} from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import {
  commentFilters,
  commentQuery,
  matchingDiscussions,
  messageMatch,
  blockedAuthor,
} from './comment-query';
import type {
  DiscussionScope,
  HandlingItem,
} from '@gitroom/helpers/utils/social-comments';
import type { CommentChannel } from './social-comment.repository';
import { commentCursor } from './cursor';

const id = z.string().min(1).max(512);
const scope = z
  .object({
    generation: id,
    allMatching: z.literal(true).optional(),
    key: z.string().uuid(),
    query: commentFilters.strict(),
  })
  .strict();
const item = z
  .object({
    discussionId: id,
    lastSeenVisitorCommentId: id.nullable().optional(),
  })
  .strict();

export type HideScope = DiscussionScope & {
  generation: string;
  key: string;
  allMatching?: true;
};
export type HideTarget = {
  discussionId: string;
  lastSeenVisitorCommentId: string;
  postId: string;
  targetId: string;
  revision: string;
};

export function previewRequest(body: unknown) {
  const base = scope.extend({ items: z.array(item).min(1) });
  const input = z
    .union([
      base.extend({ view: z.literal('list') }),
      base.extend({ view: z.literal('detail'), post: id }),
    ])
    .safeParse(body);
  if (!input.success) throw new BadRequestException();
  const { items, ...raw } = input.data;
  if (new Set(items.map((i) => i.discussionId)).size !== items.length)
    throw new BadRequestException();
  return {
    items: items as HandlingItem[],
    scope: { ...raw, query: commentQuery(raw.query, raw.view) } as HideScope,
  };
}

export function hideReferences(
  channel: CommentChannel,
  userId: string,
  scope: HideScope
) {
  return commentCursor<HideTarget>(
    channel,
    JSON.stringify(['bulk-hide', userId, scope])
  );
}

export function confirmationRequest(body: unknown) {
  const base = scope.extend({
    references: z.array(z.string().min(1).max(8192)).min(1),
  });
  const input = z
    .union([
      base.extend({ view: z.literal('list') }),
      base.extend({ view: z.literal('detail'), post: id }),
    ])
    .safeParse(body);
  if (!input.success) throw new BadRequestException();
  const { references, ...raw } = input.data;
  return {
    references,
    scope: { ...raw, query: commentQuery(raw.query, raw.view) } as HideScope,
  };
}

// Compare the reviewed content, not unrelated reaction or handling changes.
export function hideRevision(row: SocialComment) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        row.id,
        row.authorId,
        row.displayName,
        row.username,
        row.text,
        row.attachments,
        row.editedAt,
        row.visibility,
      ])
    )
    .digest('hex');
}

// Run both preview and claim under the same viewer and archive authorization.
// The claim compares the signed revision again before reserving a write.
export async function selectHideCandidates(
  tx: Prisma.TransactionClient,
  archive: SocialCommentArchive,
  userId: string,
  scope: HideScope,
  ids: string[],
  scopedId: string | null,
  claim?: { item: HideTarget; key: string }
) {
  const { integrationId } = archive;
  if (
    scope.query.visibility === 'blocked' ||
    scope.query.visibility === 'hidden'
  )
    return [];

  const { query, view, post } = scope;
  if (scope.allMatching && !claim) {
    const [{ total }] = await tx.$queryRaw<{ total: number }[]>`
        ${matchingDiscussions(archive, query, view, post)}
        SELECT COUNT(*)::int AS total FROM matches
      `;
    if (archive.coveredPosts.length || total > 20 || ids.length > 20)
      throw new BadRequestException();
  }
  // Select the latest matching message before testing eligibility. An
  // undated match makes the ordering ambiguous if there are alternatives.
  const rows = await tx.$queryRaw<
    (SocialComment & { visitorId: string | null })[]
  >`
      ${matchingDiscussions(archive, query, view, post, ids)}
      SELECT target.*, r."latestVisitorCommentId" AS "visitorId"
      FROM matches m
      JOIN posts p ON p.id=m."socialPostId" AND p.access='owner'
      JOIN "SocialComment" r ON r."socialPostId"=p.id AND r."platformCommentId"=m.id
      CROSS JOIN LATERAL (
        SELECT c.*, count(*) OVER () AS candidates, ${blockedAuthor(
          archive,
          'c'
        )} AS blocked FROM "SocialComment" c
        WHERE c.generation=${archive.generation} AND c."socialPostId"=p.id
          AND c."rootId"=m.id AND c."withdrawnAt" IS NULL AND ${messageMatch(
            query
          )}
        ORDER BY c."publishedAt" DESC NULLS FIRST,c."platformCommentId" DESC LIMIT 1
      ) target
      WHERE (target."publishedAt" IS NOT NULL OR target.candidates=1)
        AND NOT target.blocked AND target.ownership='visitor'
        AND target."authorId" IS DISTINCT FROM ${archive.internalId}
        AND target."authorId" IS DISTINCT FROM ${scopedId ?? archive.internalId}
        AND target.visibility IN ('public','friends_only')
        AND NOT EXISTS (
          SELECT 1 FROM "SocialCommentWrite" w
          WHERE w."integrationId"=${integrationId} AND w.fingerprint='bulk-hide:'||target.id AND NOT w.confirmed
        )
        AND target."keywordState" NOT IN ('pending','dispatching')
    `;
  if (!claim) return rows;
  const { item, key } = claim;
  const row = rows[0];
  if (
    !row ||
    row.visitorId !== item.lastSeenVisitorCommentId ||
    row.platformPostId !== item.postId ||
    row.platformCommentId !== item.targetId ||
    hideRevision(row) !== item.revision
  )
    return [];
  const { count } = await tx.socialCommentWrite.createMany({
    data: [{ integrationId, userId, key, fingerprint: 'bulk-hide:' + row.id }],
    skipDuplicates: true,
  });
  return count ? rows : [];
}
