import {
  commentAlertsEnabled,
  commentIntakeEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import type { PrismaService } from '../prisma.service';
import { Prisma, type SocialCommentArchive } from '@prisma/client';
import { mutedPost, visibleMessage, visibleRoot } from './comment-query';

const scope = {
  integrationId: Prisma.sql`a."integrationId"`,
  internalId: Prisma.sql`a."internalId"`,
  providerIdentifier: Prisma.sql`a."providerIdentifier"`,
};

const discussion = Prisma.sql`
  FROM "SocialComment" c
  JOIN "SocialCommentPost" p ON c."socialPostId"=p.id
  JOIN "SocialCommentArchive" a ON p.generation=a.generation
  JOIN "SocialComment" r ON r."socialPostId"=p.id AND r."parentId" IS NULL
    AND c."rootId"=r."platformCommentId"`;

const eligible = Prisma.sql`
  p.access='owner' AND p."withdrawnAt" IS NULL AND NOT ${mutedPost(scope)}
  AND (cardinality(a."coveredPosts")=0 OR p."platformPostId"=ANY(a."coveredPosts"))
  AND c.ownership='visitor' AND c."withdrawnAt" IS NULL AND ${visibleMessage(
    scope,
    undefined
  )}
  AND r."withdrawnAt" IS NULL AND NOT r.handled AND ${visibleRoot(
    scope,
    undefined
  )}
  AND c."keywordState" NOT IN ('pending','dispatching')
  AND r."keywordState" NOT IN ('pending','dispatching')`;

// A lookup can resolve an arrival only when the signed add created the
// pending marker. It cannot create a marker or count an arrival twice.
export async function completeCommentAlerts(
  tx: Prisma.TransactionClient,
  archive: Pick<SocialCommentArchive, 'generation'>,
  postId: string,
  commentId: string
) {
  await tx.$executeRaw`
    WITH arrivals AS (
      SELECT c.id ${discussion}
      WHERE a.generation=${archive.generation} AND p."platformPostId"=${postId}
        AND c."newAlertPending" AND ${eligible}
        ${
          commentId
            ? Prisma.sql`AND (c."platformCommentId"=${commentId} OR c."rootId"=${commentId})`
            : Prisma.empty
        }
    )
    UPDATE "SocialComment" m SET "newAlertPending"=false, "newAlertAt"=${new Date()}
    FROM arrivals WHERE arrivals.id=m.id`;
}

function authorized(providers: string[]) {
  return Prisma.sql`${discussion}
    JOIN "Integration" i ON a."integrationId"=i.id AND a."organizationId"=i."organizationId"
      AND a."providerIdentifier"=i."providerIdentifier" AND a."internalId"=i."internalId"
      AND a."credentialRevision" IS NOT DISTINCT FROM i."credentialRevision"
      AND a.scopes IS NOT DISTINCT FROM i.scopes
    JOIN "Organization" o ON i."organizationId"=o.id AND o."deletedAt" IS NULL
    WHERE a.read AND a.subscribed AND a."providerIdentifier" IN (${Prisma.join(
      providers
    )})
      AND (a."providerIdentifier"<>'tiktok-business' OR a."subscriptionAppId"=${
        process.env.TIKTOK_BUSINESS_CLIENT_ID ?? null
      })
      AND i."browserBindingId" IS NULL AND i.type='social' AND NOT i.disabled
      AND NOT i."inBetweenSteps" AND i."deletedAt" IS NULL AND NOT i."refreshNeeded"
      AND ${eligible}`;
}

// The dispatcher only visits channels with an overdue, visible visitor.
// Serialize with handling and moderation, then repeat eligibility in the
// transaction that elects the day's summary and freezes its membership.
export async function scheduleCommentAlerts(
  db: PrismaService,
  providers: string[],
  day: string,
  now: Date
) {
  if (!commentAlertsEnabled() || !providers.length) return false;
  const due = Prisma.sql`${authorized(providers)}
    AND (a."backlogDay" IS NULL OR a."backlogDay"<${day})
    AND r."unhandledSince" IS NOT NULL
    AND greatest(r."unhandledSince",r."alertRestoredAt",c."alertRestoredAt")<=${new Date(
      +now - 86400000
    )}`;
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Integration" WHERE id IN (
        SELECT DISTINCT i.id ${due} ORDER BY i.id LIMIT 50
      ) ORDER BY id FOR UPDATE`;
    if (!locked.length) return false;
    await tx.$executeRaw`
      WITH visitors AS (
        SELECT c.id, a.generation ${due}
        AND i.id IN (${Prisma.join(locked.map(({ id }) => id))})
      ), summaries AS (
        UPDATE "SocialCommentArchive" SET "backlogDay"=${day}, "backlogAlertAt"=${now}
        WHERE generation IN (SELECT generation FROM visitors)
          AND ("backlogDay" IS NULL OR "backlogDay"<${day})
        RETURNING generation
      )
      UPDATE "SocialComment" c SET "backlogAlertAt"=${now}
        FROM visitors v JOIN summaries s ON s.generation=v.generation WHERE c.id=v.id`;
    return locked.length === 50;
  });
}

type Alert = {
  generation: string;
  channel: string;
  name: string;
  kind: 'new' | 'backlog';
  count: number;
  createdAt: Date;
};

export async function commentAlerts(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  organizationId: string,
  userId: string
) {
  if (!commentAlertsEnabled()) return [];
  const providers = [
    'facebook',
    'instagram',
    'instagram-standalone',
    'tiktok-business',
  ].filter(commentIntakeEnabled);
  if (!providers.length) return [];
  const alerts = await db.$queryRaw<Alert[]>`
    WITH visible AS (
      SELECT a.generation, i.id AS channel, i.name, r.id,
        c."newAlertAt", c."backlogAlertAt", a."backlogAlertAt" AS summary
      ${authorized(providers)}
      AND o.id=${organizationId}
      AND EXISTS (
        SELECT 1 FROM "UserOrganization" m JOIN "User" u ON m."userId"=u.id
        WHERE m."organizationId"=o.id AND NOT m.disabled
          AND u.id=${userId} AND u.activated AND u."deletedAt" IS NULL
      )
      AND (c."newAlertAt" IS NOT NULL OR c."backlogAlertAt"=a."backlogAlertAt")
    )
    SELECT generation, channel, name, 'new' AS kind,
      count(*)::int AS count, max("newAlertAt") AS "createdAt"
    FROM visible WHERE "newAlertAt" IS NOT NULL GROUP BY generation, channel, name
    UNION ALL
    SELECT generation, channel, name, 'backlog' AS kind,
      count(DISTINCT id)::int AS count, summary AS "createdAt"
    FROM visible WHERE "backlogAlertAt"=summary GROUP BY generation, channel, name, summary`;
  return alerts.map(({ createdAt, ...commentAlert }) => ({
    createdAt,
    commentAlert,
  }));
}

// Runs under the integration lock for both single and bulk completion.
// Dropping the marks also disambiguates transitions in the same millisecond.
export async function clearHandledAlerts(
  tx: Prisma.TransactionClient,
  generation: string
) {
  await tx.$executeRaw`
    UPDATE "SocialComment" c
    SET "newAlertAt"=NULL, "newAlertPending"=false, "backlogAlertAt"=NULL
    FROM "SocialComment" r
    WHERE r.generation=${generation} AND r.handled
      AND c."socialPostId"=r."socialPostId" AND c."rootId"=r."platformCommentId"
      AND (c."newAlertPending" OR c."newAlertAt" IS NOT NULL OR c."backlogAlertAt" IS NOT NULL)`;
}

// A restored message may become backlog work later, never a new arrival.
export function resetAlerts(restored: boolean) {
  return {
    newAlertAt: null,
    newAlertPending: false,
    backlogAlertAt: null,
    alertRestoredAt: restored ? new Date() : undefined,
  };
}
