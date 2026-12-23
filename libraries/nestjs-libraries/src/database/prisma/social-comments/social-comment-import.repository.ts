import {
  commentIntakeEnabled,
  tiktokCommentsEnabled,
  tiktokMentionsEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { scheduleCommentAlerts } from './comment-alerts';
import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type {
  Prisma,
  SocialCommentArchive,
  SocialCommentCheckpoint,
} from '@prisma/client';
import { officialChannel } from '../browser-publishing/channel-access';
import { PrismaService } from '../prisma.service';
import type { CommentImportJob } from './social-comment-import.service';

export type NextEdge = Pick<
  SocialCommentCheckpoint,
  'resource' | 'postId' | 'rootId' | 'priority' | 'cursor'
>;

// A subscription may cover just mentions. Resume each exhausted stream
// independently, retaining its opaque cursor and any longer provider cooldown.
async function resumeMentionReads(
  tx: Prisma.TransactionClient,
  { generation, providerIdentifier }: SocialCommentArchive
) {
  const tiktok = providerIdentifier === 'tiktok-business';
  if (
    tiktok
      ? !tiktokMentionsEnabled()
      : !commentIntakeEnabled(providerIdentifier)
  )
    return;
  const attempts = { gte: 4 };
  await tx.socialCommentArchive.updateMany({
    where: {
      generation,
      mentionAttempts: attempts,
      mentionComplete: false,
      OR: [{ mentionLease: null }, { mentionRetryAt: { lte: new Date() } }],
    },
    data: { mentionAttempts: 0, mentionLease: null },
  });
  if (!tiktok || !tiktokCommentsEnabled()) return;
  await tx.socialCommentArchive.updateMany({
    where: {
      generation,
      mentionCommentAttempts: attempts,
      mentionCommentComplete: false,
      OR: [
        { mentionCommentLease: null },
        { mentionCommentRetryAt: { lte: new Date() } },
      ],
    },
    data: { mentionCommentAttempts: 0, mentionCommentLease: null },
  });
}

// Invoke only when starting an independently eligible run under the
// archive lock. Redispatch, worker startup and token refresh do not qualify.
// Cursors, failure history and the provider's earliest retry time survive.
async function resumeExhaustedReads(
  tx: Prisma.TransactionClient,
  archive: SocialCommentArchive
) {
  const { generation } = archive;
  await resumeMentionReads(tx, archive);
  const exhausted = { generation, attempts: { gte: 4 } };
  await tx.socialCommentCheckpoint.updateMany({
    where: {
      ...exhausted,
      complete: false,
      archive: {
        OR: [{ importLease: null }, { importLeaseUntil: { lt: new Date() } }],
      },
    },
    data: { attempts: 0 },
  });
  await tx.socialCommentLookup.updateMany({
    where: {
      ...exhausted,
      OR: [{ lease: null }, { leaseUntil: { lt: new Date() } }],
    },
    data: { attempts: 0 },
  });
}

export async function startReconciliation(
  tx: Prisma.TransactionClient,
  archive: SocialCommentArchive,
  now: Date,
  routine = false
) {
  const { generation } = archive;
  await resumeExhaustedReads(tx, archive);
  if (archive.reconciliationAt && !routine) return;
  // Another day's unfinished cursor must not stand in for today's first
  // page. Give overlapping daily checks their own positions, while keeping
  // the usual reusable checkpoints for non-overlapping runs.
  const prefix = archive.reconciliationAt
    ? 'check:' + now.getTime() + ':'
    : 'check:';
  await tx.socialCommentArchive.update({
    where: { generation },
    data: { reconciliationAt: now },
  });
  await enqueue(
    tx,
    generation,
    now,
    [
      {
        resource: 'directory',
        priority: 20,
        postId: '',
        rootId: '',
        cursor: null,
      },
      {
        resource: 'releases',
        priority: 25,
        postId: '',
        rootId: '',
        cursor: null,
      },
    ],
    prefix
  );
}

// Keep the initial import's opaque cursors independent of incremental
// reads, even when both workers need the very same directory or thread.
function checkpointPrefix(resource: string) {
  return resource.match(/^check:(?:[0-9]+:)?/)?.[0] ?? '';
}

export function resourceKind(resource: string) {
  return resource.slice(checkpointPrefix(resource).length);
}

// Keep one position per edge. A new run may reactivate a completed edge
// but a duplicate in this run must not rewind an advanced page.
async function enqueue(
  tx: Prisma.TransactionClient,
  generation: string,
  runAt: Date | null,
  edges: NextEdge[],
  prefix: string
) {
  if (!edges.length) return;
  edges = edges.map((edge) => ({
    ...edge,
    resource: prefix + edge.resource,
  }));
  await tx.socialCommentCheckpoint.createMany({
    data: edges.map((edge) => ({ generation, runAt, ...edge })),
    skipDuplicates: true,
  });
  if (!runAt) return;
  for (const { resource, postId, rootId, cursor, priority } of edges) {
    await tx.socialCommentCheckpoint.updateMany({
      where: {
        generation,
        resource,
        postId,
        rootId,
        complete: true,
        OR: [{ runAt: null }, { runAt: { not: runAt } }],
      },
      data: { runAt, complete: false, cursor, priority, attempts: 0 },
    });
  }
}

function recentWindow(at: Date) {
  return { gte: new Date(at.getTime() - 30 * 86400000), lte: at };
}

export function releaseKey(
  archive: Pick<SocialCommentArchive, 'providerIdentifier' | 'internalId'>,
  releaseId: string
) {
  return archive.providerIdentifier === 'facebook' && !releaseId.includes('_')
    ? archive.internalId + '_' + releaseId
    : releaseId;
}

export function publication({
  organizationId,
  integrationId,
}: Pick<SocialCommentArchive, 'organizationId' | 'integrationId'>) {
  return {
    organizationId,
    integrationId,
    state: 'PUBLISHED' as const,
    parentPostId: null,
    deletedAt: null,
  };
}

export function firstPagePriority(date: Date | null) {
  return date && +date >= Date.now() - 30 * 86400000 ? 10 : 60;
}

// Hints apply to outstanding work only. They never create a read receipt,
// move a cursor, or re-scan a completed chain.
export async function prioritizeDiscussion(
  client: Pick<Prisma.TransactionClient, 'socialCommentCheckpoint'>,
  generation: string,
  postId: string,
  rootId: string | null,
  reason: 'viewed' | 'active'
) {
  const priority = reason === 'viewed' ? 30 : 35;
  await client.socialCommentCheckpoint.updateMany({
    where: {
      generation,
      postId,
      complete: false,
      priority: { gt: priority },
      OR: [
        { resource: 'comments' },
        ...(rootId ? [{ resource: 'replies', rootId }] : []),
      ],
    },
    data: { priority },
  });
}

function dueRead() {
  return {
    attempts: { lt: 4 },
    AND: [{ OR: [{ retryAt: null }, { retryAt: { lte: new Date() } }] }],
  };
}

export function dueLookup() {
  return {
    attempts: { lt: 4 },
    AND: [
      { OR: [{ lease: null }, { leaseUntil: { lt: new Date() } }] },
      {
        OR: [
          { failureReason: null },
          { failureReason: { not: 'request_rejected' } },
        ],
      },
      ...dueRead().AND,
    ],
  };
}

function pendingWork() {
  return {
    AND: [
      { OR: [{ importLease: null }, { importLeaseUntil: { lt: new Date() } }] },
      {
        OR: [
          {
            AND: [
              {
                OR: [{ importedAt: null }, { reconciliationAt: { not: null } }],
              },
            ],
            checkpoints: { none: { complete: false, attempts: { gte: 4 } } },
            OR: [
              { checkpoints: { none: { resource: 'directory' } } },
              { checkpoints: { some: { complete: false, ...dueRead() } } },
            ],
          },
          { lookups: { some: dueLookup() } },
        ],
      },
    ],
  };
}

@Injectable()
export class SocialCommentImportRepository {
  constructor(private db: PrismaService) {}

  async schedule(providers: string[]) {
    if (!providers.length && !tiktokMentionsEnabled()) return false;
    const now = new Date();
    const local = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    });
    const { year, month, day, hour, minute } = Object.fromEntries(
      local.formatToParts(now).map(({ type, value }) => [type, value])
    );
    const date = [year, month, day].join('-');
    if (await scheduleCommentAlerts(this.db, providers, date, now)) return true;
    if (+hour >= 6) return false;
    const mentionProviders = [
      ...(providers.includes('facebook') ? ['facebook'] : []),
      ...(tiktokMentionsEnabled() ? ['tiktok-business'] : []),
    ];
    const due = {
      AND: [
        {
          OR: [
            {
              read: true,
              subscribed: true,
              providerIdentifier: { in: providers },
            },
            {
              mentionSubscribed: true,
              providerIdentifier: { in: mentionProviders },
              OR: [
                { mentionAttempts: { gte: 4 } },
                ...(providers.includes('tiktok-business') &&
                tiktokMentionsEnabled()
                  ? [
                      {
                        providerIdentifier: 'tiktok-business',
                        mentionCommentAttempts: { gte: 4 },
                      },
                    ]
                  : []),
              ],
            },
          ],
        },
      ],
      integration: {
        ...officialChannel,
        type: 'social',
        disabled: false,
        inBetweenSteps: false,
        deletedAt: null,
        organization: { deletedAt: null },
        refreshNeeded: false,
      },
      routineMinute: { lte: +hour * 60 + +minute },
      OR: [{ routineDay: null }, { routineDay: { lt: date } }],
    };
    const candidates = await this.db.socialCommentArchive.findMany({
      where: due,
      select: { generation: true },
      take: 50,
      orderBy: { integrationId: 'asc' },
    });
    for (const { generation } of candidates) {
      await this.db.$transaction(async (tx) => {
        // The conditional update locks this archive and elects one dispatch
        // even during the repeated hour or simultaneous worker restarts.
        const [archive] = await tx.socialCommentArchive.updateManyAndReturn({
          where: { generation, ...due },
          data: { routineDay: date },
        });
        if (!archive) return;
        if (
          archive.read &&
          archive.subscribed &&
          providers.includes(archive.providerIdentifier)
        )
          await startReconciliation(tx, archive, now, true);
        else await resumeMentionReads(tx, archive);
      });
    }
    return candidates.length === 50;
  }

  pending(providers: string[], cursor: string | null, lookupsOnly: boolean) {
    return this.db.socialCommentArchive.findMany({
      where: {
        providerIdentifier: { in: providers },
        read: true,
        subscribed: true,
        ...pendingWork(),
        ...(lookupsOnly && { lookups: { some: dueLookup() } }),
        integrationId: cursor ? { gt: cursor } : undefined,
        integration: {
          ...officialChannel,
          type: 'social',
          disabled: false,
          inBetweenSteps: false,
          deletedAt: null,
          organization: { deletedAt: null },
          refreshNeeded: false,
        },
      },
      orderBy: { integrationId: 'asc' },
      take: 50,
      select: { organizationId: true, integrationId: true, generation: true },
    });
  }

  async claim(job: CommentImportJob, providers: string[]) {
    if (!providers.length) return;
    const [target] = await this.db.socialCommentArchive.updateManyAndReturn({
      where: {
        providerIdentifier: { in: providers },
        generation: job.generation,
        integrationId: job.integrationId,
        organizationId: job.organizationId,
        read: true,
        subscribed: true,
        ...pendingWork(),
      },
      data: {
        importLease: randomUUID(),
        importLeaseUntil: new Date(Date.now() + 120000),
      },
    });
    return target;
  }

  async release({ generation, importLease }: SocialCommentArchive) {
    await this.db.socialCommentArchive.updateMany({
      where: { generation, importLease },
      data: { importLease: null, importLeaseUntil: null },
    });
  }

  discardLookups(
    { generation, importLease, coveredPosts }: SocialCommentArchive,
    postId: string
  ) {
    return this.db.socialCommentLookup.deleteMany({
      where: {
        generation,
        postId,
        archive: { importLease, coveredPosts: { equals: coveredPosts } },
      },
    });
  }

  lookup(generation: string) {
    return this.db.socialCommentLookup.findFirst({
      where: { generation, ...dueLookup() },
      orderBy: { occurredAt: 'asc' },
    });
  }

  async batch(generation: string, postId: string) {
    const jobs = await this.db.socialCommentLookup.findMany({
      where: { generation, postId, commentId: { not: '' }, ...dueLookup() },
      select: { commentId: true },
      orderBy: [{ occurredAt: 'asc' }, { commentId: 'asc' }],
      take: 30,
    });
    return jobs.map((job) => job.commentId);
  }

  async next(generation: string) {
    await this.db.socialCommentCheckpoint.createMany({
      data: [
        { generation, resource: 'directory', priority: 20 },
        { generation, resource: 'releases', priority: 25 },
      ],
      skipDuplicates: true,
    });
    return this.db.socialCommentCheckpoint.findFirst({
      where: {
        generation,
        complete: false,
        ...dueRead(),
      },
      orderBy: [
        { runAt: { sort: 'desc', nulls: 'last' } },
        { priority: 'asc' },
        { createdAt: 'asc' },
        { postId: 'asc' },
        { rootId: 'asc' },
      ],
    });
  }

  // Also include previously discovered posts omitted from today's directory.
  // Check original publication, never last activity or comment totals.
  async recent(target: SocialCommentArchive, edge: SocialCommentCheckpoint) {
    const rows = await this.db.socialCommentPost.findMany({
      where: {
        generation: target.generation,
        withdrawnAt: null,
        access: 'owner',
        publishedAt: recentWindow(edge.runAt!),
        ...(target.coveredPosts.length && {
          platformPostId: { in: target.coveredPosts },
        }),
        ...(edge.cursor && { id: { gt: edge.cursor } }),
      },
      select: { id: true, platformPostId: true },
      orderBy: { id: 'asc' },
      take: 51,
    });
    return {
      rows: rows.slice(0, 50),
      cursor: rows.length > 50 ? rows[49].id : null,
    };
  }

  async releases(
    target: SocialCommentArchive,
    cursor: string | null,
    runAt: Date | null
  ) {
    const rows = await this.db.post.findMany({
      where: {
        ...publication(target),
        releaseId: { not: null },
        ...(runAt && {
          OR: [
            { publishedAt: recentWindow(runAt) },
            {
              publishedAt: null,
              publishDate: recentWindow(runAt),
            },
          ],
        }),
        ...(cursor && { id: { gt: cursor } }),
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        releaseId: true,
        publishedAt: true,
        publishDate: true,
      },
      take: 21,
    });
    return {
      rows: rows.slice(0, 20),
      cursor: rows.length > 20 ? rows[19].id : null,
    };
  }

  async skipEmbedded(
    generation: string,
    { runAt, resource }: SocialCommentCheckpoint,
    posts: { id: string; publishedAt?: string }[]
  ) {
    const postIds = posts.map((post) => post.id);
    if (!postIds.length) return new Set<string>();
    const checkpoints = await this.db.socialCommentCheckpoint.findMany({
      where: {
        generation,
        resource: checkpointPrefix(resource) + 'comments',
        postId: { in: postIds },
        runAt,
        OR: [{ complete: true }, { cursor: { not: null } }],
      },
      select: { postId: true },
    });
    const skip = new Set(checkpoints.map((row) => row.postId));
    if (runAt) {
      const saved = await this.db.socialCommentPost.findMany({
        where: { generation, platformPostId: { in: postIds } },
        select: { platformPostId: true, publishedAt: true, withdrawnAt: true },
      });
      const { gte, lte } = recentWindow(runAt);
      for (const post of posts) {
        const prior = saved.find((row) => row.platformPostId === post.id);
        const published =
          prior?.publishedAt ?? new Date(post.publishedAt ?? '');
        if (prior?.withdrawnAt || !(published >= gte && published <= lte))
          skip.add(post.id);
      }
    }
    return skip;
  }

  post(generation: string, platformPostId: string) {
    return this.db.socialCommentPost.findFirst({
      where: { generation, platformPostId, withdrawnAt: null },
    });
  }

  root(generation: string, platformPostId: string, platformCommentId: string) {
    return this.db.socialComment.findFirst({
      where: {
        generation,
        platformPostId,
        platformCommentId,
        withdrawnAt: null,
        parentId: null,
      },
    });
  }

  async failed(
    target: SocialCommentArchive,
    edge: SocialCommentCheckpoint,
    reason: string,
    reset?: number,
    sent = true
  ) {
    const { generation, resource, postId, rootId, cursor } = edge;
    const { count } = await this.db.socialCommentCheckpoint.updateMany({
      where: {
        generation,
        resource,
        postId,
        rootId,
        cursor,
        complete: false,
        archive: {
          importLease: target.importLease,
          credentialRevision: target.credentialRevision,
          read: true,
          subscribed: true,
        },
      },
      data: {
        ...(sent && {
          failureReason: reason,
          lastFailureAt: new Date(),
        }),
        retryAt: new Date(
          reset || Date.now() + 60000 * 2 ** Math.min(2, edge.attempts)
        ),
      },
    });
    if (sent && count && edge.attempts >= 3)
      Logger.warn(
        {
          message: 'Comment sync exhausted its attempts',
          generation,
          resource,
          reason,
        },
        'SocialCommentImport'
      );
  }

  // A successfully merged page advances receivedAt for every observed ID.
  // Only compare an edge after its final page. A gap is a reason to verify
  // the object, never a tombstone. The regular lookup queue deduplicates
  // those checks and enforces the same quotas, retries and generation.
  async verifyMissingInstagram(
    tx: Prisma.TransactionClient,
    { generation, postId, runAt }: SocialCommentCheckpoint,
    occurredAt: Date,
    rootsComplete: boolean,
    completeReplies: string[]
  ) {
    if (!runAt || (!rootsComplete && !completeReplies.length)) return;
    await tx.$executeRaw`
      INSERT INTO "SocialCommentLookup"
        (generation, "postId", "commentId", "occurredAt", reconciliation)
      SELECT c.generation, c."platformPostId", c."platformCommentId", ${occurredAt}, TRUE
      FROM "SocialComment" c
      JOIN "SocialCommentPost" p ON p.id = c."socialPostId"
      WHERE c.generation=${generation} AND c."platformPostId"=${postId}
        AND p.access='owner' AND p."withdrawnAt" IS NULL
        AND c."withdrawnAt" IS NULL AND c."receivedAt" < ${runAt}
        AND ((${rootsComplete} AND c."parentId" IS NULL)
          OR c."parentId" = ANY(${completeReplies}::text[]))
      ON CONFLICT DO NOTHING`;
  }

  async advance(
    tx: Prisma.TransactionClient,
    {
      generation,
      resource,
      postId,
      rootId,
      priority,
      runAt,
    }: SocialCommentCheckpoint,
    cursor: string | null,
    next: NextEdge[],
    failureReason?: string,
    embedded?: ReadonlyMap<string, string | null>
  ) {
    const prefix = checkpointPrefix(resource);
    await enqueue(tx, generation, runAt, next, prefix);
    // Advance an embedded stream only after its last batch commits. A
    // repeated directory post must not rewind an independent continuation.
    if (embedded)
      for (const [postId, after] of embedded) {
        await tx.socialCommentCheckpoint.updateMany({
          where: {
            generation,
            resource: checkpointPrefix(resource) + 'comments',
            postId,
            rootId: '',
            complete: false,
            cursor: null,
            runAt,
          },
          data: {
            cursor: after,
            complete: after === null,
            lastSuccessAt: new Date(),
            attempts: 0,
            retryAt: null,
            priority: 50,
          },
        });
      }
    await tx.socialCommentCheckpoint.update({
      where: {
        generation_resource_postId_rootId: {
          generation,
          resource,
          postId,
          rootId,
        },
      },
      data: {
        cursor,
        complete: cursor === null,
        retryAt: null,
        ...(failureReason
          ? {
              failureReason,
              lastFailureAt: new Date(),
            }
          : { lastSuccessAt: new Date(), attempts: 0 }),
        priority:
          resourceKind(resource) === 'comments'
            ? priority === 35 || priority === 30
              ? priority
              : 50
            : priority,
      },
    });
    // A delayed directory continuation or a release detail can discover
    // another post. Wait for all discovery positions before paging the
    // saved publication window, including when a retry outlives the process.
    const discovery = ['directory', 'releases', 'detail'].map(
      (name) => prefix + name
    );
    if (
      runAt &&
      !cursor &&
      discovery.includes(resource) &&
      !(await tx.socialCommentCheckpoint.count({
        where: { generation, complete: false, resource: { in: discovery } },
      }))
    ) {
      await enqueue(
        tx,
        generation,
        runAt,
        [
          {
            resource: 'recent',
            priority: 30,
            postId: '',
            rootId: '',
            cursor: null,
          },
        ],
        prefix
      );
    }
    if (
      runAt &&
      prefix !== 'check:' &&
      !(await tx.socialCommentCheckpoint.count({
        where: { generation, runAt, complete: false },
      }))
    ) {
      await tx.socialCommentCheckpoint.deleteMany({
        where: { generation, runAt, complete: true },
      });
    }
    if (
      !(await tx.socialCommentCheckpoint.count({
        where: {
          generation,
          runAt: runAt ? { not: null } : null,
          complete: false,
        },
      }))
    ) {
      await tx.socialCommentArchive.update({
        where: { generation },
        data: runAt ? { reconciliationAt: null } : { importedAt: new Date() },
      });
    }
    if (
      failureReason ||
      resourceKind(resource) !== 'replies' ||
      cursor !== null
    )
      return false;
    const result = await tx.socialComment.updateMany({
      where: {
        generation,
        platformPostId: postId,
        platformCommentId: rootId,
        withdrawnAt: null,
      },
      data: { repliesComplete: true },
    });
    return !!result.count;
  }
}
