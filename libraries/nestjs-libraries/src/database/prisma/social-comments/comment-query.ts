import { BadRequestException } from '@nestjs/common';
import { Prisma, type SocialCommentArchive } from '@prisma/client';
import { z } from 'zod';
import {
  commentSorts,
  automationFilters,
  type CommentQuery,
  type ReplyStatus,
  type Discussion,
} from '@gitroom/helpers/utils/social-comments';

export const commentFilters = z.object({
  mute: z.enum(['muted', 'unmuted', 'all']).optional(),
  visibility: z.enum(['hidden', 'blocked', 'all']).optional(),
  automation: z.enum(automationFilters).optional(),
  q: z.string().trim().max(1024).optional(),
  commenter: z.string().min(1).max(512).optional(),
  postId: z.string().min(1).max(512).optional(),
  handling: z.enum(['all', 'handled', 'unhandled']).optional(),
  origin: z.enum(['manual', 'automated']).optional(),
  reply: z
    .enum(['answered', 'unanswered', 'channel', 'followup', 'unknown', 'needs'])
    .optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  sort: z
    .enum([...commentSorts.list, ...commentSorts.posts, ...commentSorts.detail])
    .optional(),
});

export function commentQuery(
  raw: unknown,
  view: 'posts' | 'list' | 'detail'
): CommentQuery {
  const result = commentFilters.safeParse(raw);
  if (!result.success) throw new BadRequestException();
  const { from, to, sort } = result.data;
  if (
    (sort && !commentSorts[view].some((value) => value === sort)) ||
    (from && to && Date.parse(from) > Date.parse(to))
  )
    throw new BadRequestException();
  const { q, handling, ...other } = result.data;
  return {
    ...other,
    ...(q && { q }),
    ...(handling && handling !== 'all' && { handling }),
  };
}

export type CommentPosition = { id: string; sortKey: number[] };
export type CommentMatch = CommentPosition & {
  muted: boolean;
  matchId: string | null;
  lastActivityAt: Date | null;
  total: number;
};
export type DiscussionMatch = CommentMatch & {
  blocked: boolean;
  selectableTotal: number;
  replyStatus: ReplyStatus;
  waitingSince: Date | null;
  needsReply: boolean;
};

// A cross-channel bell query uses references to its joined archive row.
type VisibilityScope = {
  integrationId: string | Prisma.Sql;
  internalId: string | Prisma.Sql;
  providerIdentifier: string | Prisma.Sql;
};

export function blockedAuthor(archive: VisibilityScope, alias: 'c' | 'r') {
  if (
    typeof archive.providerIdentifier === 'string' &&
    archive.providerIdentifier !== 'facebook'
  )
    return Prisma.sql`false`;
  const id =
    alias === 'r' ? Prisma.sql`r."authorId"` : Prisma.sql`c."authorId"`;
  return Prisma.sql`EXISTS (SELECT 1 FROM "SocialCommentBlock" b
    WHERE ${archive.providerIdentifier}='facebook' AND b."integrationId"=${archive.integrationId} AND b."internalId"=${archive.internalId} AND b."authorId"=${id})`;
}

export function visibleMessage(
  archive: VisibilityScope,
  visibility: CommentQuery['visibility']
) {
  if (visibility === 'blocked') return blockedAuthor(archive, 'c');
  return visibility === 'all'
    ? Prisma.sql`true`
    : visibility === 'hidden'
    ? Prisma.sql`c.visibility='hidden'`
    : Prisma.sql`(c.visibility<>'hidden' AND NOT ${blockedAuthor(
        archive,
        'c'
      )})`;
}

export function visibleRoot(
  archive: VisibilityScope,
  visibility: CommentQuery['visibility']
) {
  return !visibility
    ? Prisma.sql`(r.visibility<>'hidden' AND NOT ${blockedAuthor(
        archive,
        'r'
      )})`
    : archive.providerIdentifier === 'tiktok-business'
    ? Prisma.sql`(r.visibility<>'hidden' OR c."parentId" IS NULL)`
    : Prisma.sql`true`;
}

export function mutedPost(archive: VisibilityScope) {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "SocialCommentMute" mute
    WHERE mute."integrationId"=${archive.integrationId} AND mute."internalId"=${archive.internalId}
      AND mute."providerIdentifier"=${archive.providerIdentifier} AND mute."postId"=p."platformPostId"
  )`;
}

export function messageMatch({ q, commenter }: CommentQuery) {
  const search = q
    ? Prisma.sql`(
    strpos(lower(c.text),lower(${q}))>0 OR
    strpos(lower(c."displayName"),lower(${q}))>0 OR
    strpos(lower('@'||ltrim(c.username,'@')),lower(${q}))>0
 )`
    : Prisma.sql`TRUE`;
  return Prisma.sql`${search} ${
    commenter ? Prisma.sql`AND c."authorId"=${commenter}` : Prisma.empty
  }`;
}

// One visible scope for counts, activity and matching. Apply the discussion
// conditions *after* computing the per-discussion totals for the whole card.
export function matchingDiscussions(
  archive: SocialCommentArchive,
  query: CommentQuery,
  view: 'posts' | 'list' | 'detail',
  postId?: string,
  discussionIds?: string[]
) {
  const { generation, coveredPosts } = archive;
  const { q, commenter, handling, mute = 'all' } = query;
  const qualified = messageMatch(query);
  const automated =
    query.origin === 'automated'
      ? Prisma.sql`OR EXISTS (
   SELECT 1 FROM "AutomationRun" a WHERE a."integrationId"=${archive.integrationId}
     AND a."organizationId"=${archive.organizationId} AND a."accountId"=${archive.internalId}
     AND a.platform=${archive.providerIdentifier} AND a."replyId"=c."platformCommentId" AND a."replyId"<>'sent'
 )`
      : Prisma.empty;
  const outcome =
    query.automation &&
    {
      public_failed: Prisma.sql`a."replyState"='failed' AND a."replyId" IS NULL`,
      private_failed: Prisma.sql`a."messageState"='failed' AND a."messageId" IS NULL`,
      skipped: Prisma.sql`a."replyState"='skipped' OR a."messageState"='skipped'`,
      waiting: Prisma.sql`a.status='QUEUED' AND (a."replyState"='waiting' OR a."messageState"='waiting')`,
    }[query.automation];
  const searchPost = q && view !== 'list' && !commenter;
  return Prisma.sql`
 WITH posts AS (
   SELECT p.id,p.access,p."platformPostId",p."publishedAt",${mutedPost(
     archive
   )} AS muted,
     (${
       archive.manage &&
       (archive.providerIdentifier !== 'facebook' ||
         (archive.actions as { reply?: string } | null)?.reply === 'allowed')
     } AND p.access='owner' AND p."commentingEnabled" IS DISTINCT FROM FALSE) AS replyable,
     ${
       searchPost
         ? Prisma.sql`(strpos(lower(p.caption),lower(${q}))>0 OR strpos(lower(p.title),lower(${q}))>0)`
         : Prisma.sql`false`
     } AS caption
   FROM "SocialCommentPost" p
   WHERE p.generation=${generation} AND p."withdrawnAt" IS NULL
     ${
       mute === 'all'
         ? Prisma.empty
         : Prisma.sql`AND ${mutedPost(archive)}=${mute === 'muted'}`
     }
      ${postId ? Prisma.sql`AND p."platformPostId"=${postId}` : Prisma.empty}
      ${
        query.postId
          ? Prisma.sql`AND p."platformPostId"=${query.postId}`
          : Prisma.empty
      }
      ${
        coveredPosts.length
          ? Prisma.sql`AND p."platformPostId" IN (${Prisma.join(coveredPosts)})`
          : Prisma.empty
      }
 ), messages AS (
    SELECT c.*, ${blockedAuthor(
      archive,
      'c'
    )} AS blocked, max(c."publishedAt") FILTER (WHERE c.ownership='channel' AND c.visibility<>'hidden')
      OVER (PARTITION BY c."socialPostId",c."rootId") AS answered
    FROM "SocialComment" c JOIN posts p ON c."socialPostId"=p.id
    WHERE c.generation=${generation}
      ${
        discussionIds
          ? Prisma.sql`AND c."rootId" IN (${Prisma.join(discussionIds)})`
          : Prisma.empty
      }
      AND c."withdrawnAt" IS NULL AND ${visibleMessage(
        archive,
        query.visibility
      )}
 ), activity AS (
    SELECT r."platformCommentId" AS id,r."socialPostId", r."publishedAt",r."likeCount",r.handled,p.caption,
      ${
        query.origin
          ? Prisma.sql`bool_or(c."parentId" IS NOT NULL AND c.ownership='channel' AND c.visibility<>'hidden'
         AND (c.origin=${query.origin} ${automated})) AS attributed,`
          : Prisma.empty
      }
      ${blockedAuthor(archive, 'r')} AS blocked,
      p.replyable AND NOT ${blockedAuthor(archive, 'r')} AND ${
    query.visibility !== 'hidden' && query.visibility !== 'blocked'
  } AND r.visibility<>'hidden' AND NOT r.handled AS eligible,
      COALESCE(r."repliesComplete",r."replyCount"=0,false)
        AND NOT bool_or(c.visibility<>'hidden' AND (c.ownership='unknown' OR c."publishedAt" IS NULL)) AS known,
      min(c."publishedAt") FILTER (WHERE c.ownership='visitor' AND NOT c.blocked AND c.visibility<>'hidden') AS first_visitor,
      max(c."publishedAt") FILTER (WHERE c.ownership='visitor' AND NOT c.blocked AND c.visibility<>'hidden') AS last_visitor,
      r.ownership='channel' AND bool_and(c.ownership='channel') AS channel_only,
      max(c.answered) AS answered,
      min(c."publishedAt") FILTER (WHERE c.ownership='visitor' AND NOT c.blocked AND c.visibility<>'hidden' AND
        (c.answered IS NULL OR c."publishedAt">c.answered)) AS "waitingSince",
      COUNT(*)::int AS visible,
      MAX(c."publishedAt") AS "lastActivityAt",
      ${
        q || commenter || query.visibility
          ? Prisma.sql`(array_agg(c.id ORDER BY c."publishedAt" DESC NULLS LAST,c."platformCommentId" DESC)
       FILTER (WHERE ${qualified}))[1]`
          : Prisma.sql`NULL::text`
      } AS "matchId"
    FROM "SocialComment" r
    JOIN posts p ON p.id=r."socialPostId"
    JOIN messages c ON c."socialPostId"=p.id AND c."rootId"=r."platformCommentId"
    WHERE r.generation=${generation}
      AND r."parentId" IS NULL AND r."withdrawnAt" IS NULL
      AND ${visibleRoot(archive, query.visibility)}
    GROUP BY r.id,p.caption,p.replyable
 ), classified AS (
   SELECT *,CASE
     WHEN NOT known OR visible=0 OR answered=last_visitor THEN 'unknown'
     WHEN channel_only THEN 'channel'
     WHEN first_visitor IS NULL THEN 'unknown'
     WHEN answered IS NULL OR answered<first_visitor THEN 'unanswered'
     WHEN answered>last_visitor THEN 'answered'
     WHEN answered>first_visitor THEN 'followup'
     ELSE 'unknown'
   END AS "replyStatus" FROM activity
 ), queue AS (
   SELECT *,eligible AND "replyStatus" IN ('followup','unanswered') AS "needsReply" FROM classified
 ), matches AS (
    SELECT * FROM queue
    WHERE TRUE
    ${
      query.from
        ? Prisma.sql`AND "lastActivityAt">=${new Date(query.from)}`
        : Prisma.empty
    }
    ${
      query.to
        ? Prisma.sql`AND "lastActivityAt"<=${new Date(query.to)}`
        : Prisma.empty
    }
    ${query.origin ? Prisma.sql`AND attributed` : Prisma.empty}
    ${
      outcome
        ? Prisma.sql`AND EXISTS (
       SELECT 1 FROM "AutomationRun" a WHERE a."integrationId"=${archive.integrationId}
         AND a."organizationId"=${archive.organizationId} AND a."accountId"=${archive.internalId}
         AND a.platform=${archive.providerIdentifier} AND a."eventId"=queue.id AND (${outcome})
     )`
        : Prisma.empty
    }
    ${
      query.reply === 'needs'
        ? Prisma.sql`AND "needsReply"`
        : query.reply
        ? Prisma.sql`AND "replyStatus"=${query.reply}`
        : Prisma.empty
    }
    ${
      q || commenter
        ? Prisma.sql`AND ("matchId" IS NOT NULL OR caption)`
        : Prisma.empty
    }
    ${
      handling
        ? Prisma.sql`AND handled=${handling === 'handled'}`
        : Prisma.empty
    }
 )`;
}

// Every sort uses descending tuples. Negate ascending dates and place
// missing values below all PostgreSQL timestamps. The signed page boundary
// survives removals, filter changes to a row and reordering of the anchor.
function time(column: Prisma.Sql, ascending = false) {
  const epoch = Prisma.sql`EXTRACT(EPOCH FROM ${column})`;
  return Prisma.sql`COALESCE(${
    ascending ? Prisma.sql`-${epoch}` : epoch
  }, -1e20)`;
}

function page(order: Prisma.Sql, after?: CommentPosition) {
  return Prisma.sql`,ranked AS (
    SELECT *,COUNT(*) OVER()::int AS total, ARRAY[${order}]::float8[] AS "sortKey"
    FROM results
 )
 SELECT * FROM ranked
 ${
   after
     ? Prisma.sql`WHERE ("sortKey", id) < (ARRAY[${Prisma.join(
         after.sortKey
       )}]::float8[], ${after.id})`
     : Prisma.empty
 }
 ORDER BY "sortKey" DESC, id DESC LIMIT 21`;
}

export function historyPage(after?: CommentPosition) {
  return page(time(Prisma.sql`"publishedAt"`), after);
}

function discussionOrder(query: CommentQuery, postId?: string) {
  const latest = time(Prisma.sql`"lastActivityAt"`);
  const newest = time(Prisma.sql`"publishedAt"`);
  const orders = {
    latest,
    newest,
    oldest: time(Prisma.sql`"publishedAt"`, true),
    earliest: time(Prisma.sql`"lastActivityAt"`, true),
    priority: Prisma.sql`"needsReply"::int,${latest}`,
    waiting: Prisma.sql`"needsReply"::int,${time(
      Prisma.sql`CASE WHEN "needsReply" THEN "waitingSince" END`,
      true
    )},${latest}`,
    likes: Prisma.sql`COALESCE("likeCount",-1),${newest}`,
    replies: Prisma.sql`visible,${newest}`,
  };
  return orders[
    (query.sort as keyof typeof orders) ?? (postId ? 'newest' : 'latest')
  ];
}

export function orderedDiscussionIds(
  archive: SocialCommentArchive,
  query: CommentQuery,
  postId?: string
) {
  return Prisma.sql`${matchingDiscussions(
    archive,
    query,
    postId ? 'detail' : 'list',
    postId
  )} SELECT id FROM matches ORDER BY ARRAY[${discussionOrder(
    query,
    postId
  )}]::float8[] DESC, id DESC`;
}

export function discussionPage(
  archive: SocialCommentArchive,
  query: CommentQuery,
  after?: CommentPosition,
  postId?: string
) {
  const order = discussionOrder(query, postId);
  return Prisma.sql`${matchingDiscussions(
    archive,
    query,
    postId ? 'detail' : 'list',
    postId
  )},
 results AS (
    SELECT m.*,p.muted, COUNT(*) FILTER (WHERE ${
      archive.manage
    } AND p.access = 'owner') OVER()::int AS "selectableTotal"
    FROM matches m JOIN posts p ON p.id = m."socialPostId"
 )
 ${page(order, after)}`;
}

// Cards and Most comments use the same whole-post counts. A recovery
// filter changes which posts match, never which messages count as visible.
export function postCommentCounts(archive: VisibilityScope, scope: Prisma.Sql) {
  return Prisma.sql`
    SELECT c."socialPostId" AS id, COUNT(*)::int AS "totalCommentCount",
      (COUNT(*) FILTER (WHERE ${visibleMessage(archive, undefined)}
        AND ${visibleRoot(archive, undefined)}))::int AS "visibleCommentCount"
    FROM "SocialComment" c JOIN "SocialComment" r
      ON r."socialPostId"=c."socialPostId"
      AND r."platformCommentId"=c."rootId" AND r."parentId" IS NULL
    WHERE ${scope} AND c."withdrawnAt" IS NULL AND r."withdrawnAt" IS NULL
    GROUP BY c."socialPostId"`;
}

export function postPage(
  archive: SocialCommentArchive,
  query: CommentQuery,
  after?: CommentPosition
) {
  const order =
    query.sort === 'comments'
      ? Prisma.sql`visible`
      : query.sort === 'activity'
      ? time(Prisma.sql`"lastActivityAt"`)
      : query.sort === 'oldest'
      ? time(Prisma.sql`"publishedAt"`, true)
      : time(Prisma.sql`"publishedAt"`);
  const filteredCount = query.sort === 'comments' && !!query.visibility;
  const requireMatch =
    query.visibility === 'hidden' ||
    query.visibility === 'blocked' ||
    query.commenter ||
    query.handling ||
    query.reply ||
    query.origin ||
    query.automation ||
    query.from ||
    query.to;
  return Prisma.sql`${matchingDiscussions(archive, query, 'posts')},
 counts AS (
   SELECT "socialPostId", SUM(visible)::int AS visible, MAX("lastActivityAt") AS "lastActivityAt"
   FROM activity GROUP BY "socialPostId"
 ), hits AS (
   SELECT DISTINCT ON (m."socialPostId") m."socialPostId",m."matchId" FROM matches m
   LEFT JOIN "SocialComment" c ON c.id=m."matchId"
   ORDER BY m."socialPostId", c."publishedAt" DESC NULLS LAST,c."platformCommentId" DESC NULLS LAST
 ), results AS (
    SELECT p."platformPostId" AS id,p.muted, p."publishedAt", h."matchId",a."lastActivityAt",
      COALESCE(${
        filteredCount
          ? Prisma.sql`v."visibleCommentCount"`
          : Prisma.sql`a.visible`
      },0) AS visible
    FROM posts p LEFT JOIN counts a ON a."socialPostId"=p.id
    ${
      filteredCount
        ? Prisma.sql`LEFT JOIN (${postCommentCounts(
            archive,
            Prisma.sql`c."socialPostId" IN (SELECT id FROM posts)`
          )}) v ON v.id=p.id`
        : Prisma.empty
    }
    LEFT JOIN hits h ON h."socialPostId"=p.id
    ${
      requireMatch
        ? Prisma.sql`WHERE h."socialPostId" IS NOT NULL`
        : query.q
        ? Prisma.sql`WHERE h."socialPostId" IS NOT NULL OR p.caption`
        : Prisma.empty
    }
 )
 ${page(order, after)}`;
}

// Native results keep provider order. A partial edge cannot establish either
// the last interaction or the absence of a public response.
export function nativeActivity(row: Discussion, account: string) {
  row.replyStatus = 'unknown';
  if (
    row.root.hidden ||
    row.root.blocked ||
    row.replyCursor ||
    !(row.repliesComplete ?? row.root.replyCount === 0)
  )
    return;
  let first = Infinity,
    last = -Infinity,
    answer = -Infinity;
  for (const item of [row.root, ...row.replies]) {
    if (item.hidden || item.blocked) continue;
    const time = Date.parse(item.publishedAt ?? '');
    if (!Number.isFinite(time)) return;
    const owner =
      item.ownership ??
      (!item.author?.id
        ? 'unknown'
        : item.author.id === account
        ? 'channel'
        : 'visitor');
    if (owner === 'unknown') return;
    if (owner === 'channel') answer = Math.max(time, answer);
    else {
      first = Math.min(first, time);
      last = Math.max(last, time);
    }
  }
  row.lastActivityAt = new Date(Math.max(last, answer)).toISOString();
  if (first === Infinity) row.replyStatus = 'channel';
  else if (answer < first) row.replyStatus = 'unanswered';
  else if (answer > last) row.replyStatus = 'answered';
  else if (answer > first && answer < last) row.replyStatus = 'followup';
}
