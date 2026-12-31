import {
  denialReason,
  resetCommentAccess,
  withdrawComments,
} from './access-denial';
import { advanceVisitor, linkDescendants } from './comment-discussion';
import {
  commentAlertsEnabled,
  commentIntakeEnabled,
  tiktokMentionsEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import {
  completeCommentAlerts,
  clearHandledAlerts,
  resetAlerts,
} from './comment-alerts';
import {
  selectHideCandidates,
  type HideScope,
  type HideTarget,
} from './bulk-hide';
import { attachRuns } from './comment-runs';
import {
  discussionPage,
  historyPage,
  blockedAuthor,
  orderedDiscussionIds,
  visibleMessage,
  visibleRoot,
  matchingDiscussions,
  postCommentCounts,
  postPage,
  type CommentMatch,
  type CommentPosition,
  type DiscussionMatch,
} from './comment-query';
import {
  withLimits,
  CommentLimited,
  CommentRequestRejected,
  identityQuotaKey,
  type IdentityCheck,
  type CommentWork,
} from './comment-limits';
import type { TikTokSubscription } from '@gitroom/nestjs-libraries/integrations/social/tiktok.subscription';
import { randomInt, randomUUID, createHash } from 'node:crypto';
import type {
  CommentCapabilities,
  HandlingChange,
  CommentQuery,
  Interaction,
  Discussion,
  SocialPost,
  SocialComment,
} from '@gitroom/helpers/utils/social-comments';
import {
  Prisma,
  type SocialCommentLookup,
  type AutomationRun,
  SocialCommentArchive,
  SocialComment as SavedComment,
  SocialCommentPost,
} from '@prisma/client';
import { publishCommentChange } from './comment.events';
import { recheckInbox } from '../direct-messages/inbox.signals';
import { archiveFingerprint } from './retire';
import type { CommentEvent } from './provider';
import {
  dueLookup,
  startReconciliation,
  firstPagePriority,
  publication,
  releaseKey,
  prioritizeDiscussion,
} from './social-comment-import.repository';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  PreconditionFailedException,
  Logger,
} from '@nestjs/common';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import {
  accessibleOrganization,
  active,
  binding,
  needsAppScopedId,
  NO_APP_SCOPED_ID,
  normalizeCommentAuthor,
  readCommentChannel,
  ownScopedId,
  type CommentChannel,
} from './comment-channel';
import { commentTemplates, type TemplateRequest } from './comment-templates';
export {
  accessibleOrganization,
  active,
  binding,
  sameCommentBinding,
  type CommentChannel,
} from './comment-channel';
export type { TemplateRequest } from './comment-templates';
import { PrismaService } from '../prisma.service';

export type CommentViewer = {
  organizationId: string;
  integrationId: string;
  userId: string;
};

function uploadOwner(
  { organizationId, userId, integrationId }: CommentViewer,
  { internalId, providerIdentifier }: CommentChannel
) {
  // Token renewal on the same account must not orphan an unsent draft.
  // Both requests independently authorize the current credentials.
  return {
    organizationId,
    userId,
    integrationId,
    internalId,
    providerIdentifier,
  };
}

function date(value?: string) {
  return value && Number.isFinite(Date.parse(value))
    ? new Date(value)
    : undefined;
}
export function savedPost(post: SocialCommentPost): SocialPost {
  return {
    id: post.platformPostId,
    source: post.source as SocialPost['source'],
    calendarPostId: post.postId ?? undefined,
    caption: post.caption ?? undefined,
    title: post.title ?? undefined,
    media: Array.isArray(post.media)
      ? (post.media as SocialPost['media'])
      : undefined,
    permalink: post.permalink ?? undefined,
    commentingEnabled: post.commentingEnabled ?? undefined,
    publishedAt: post.publishedAt?.toISOString(),
    access: post.access as SocialPost['access'],
  };
}
export function savedMessage(
  row: SavedComment & { blocked?: boolean }
): SocialComment {
  return {
    ...(row.blocked && { blocked: true }),
    ...(row.matchedKeywords.length && { matchedKeywords: row.matchedKeywords }),
    editedAt: row.editedAt?.toISOString(),
    attachments: Array.isArray(row.attachments)
      ? (row.attachments as SocialComment['attachments'])
      : undefined,
    id: row.platformCommentId,
    origin:
      row.ownership === 'channel' && row.origin === 'manual'
        ? 'manual'
        : undefined,
    text: row.text ?? undefined,
    publishedAt: row.publishedAt?.toISOString(),
    author: row.authorObservedAt
      ? {
          id: row.authorId ?? undefined,
          username: row.username ?? undefined,
          name: row.displayName ?? undefined,
          avatar: row.avatar ?? undefined,
        }
      : null,
    parentId: row.parentId ?? undefined,
    rootId: row.rootId ?? undefined,
    reaction: row.otherReaction
      ? 'other'
      : row.liked == null
      ? undefined
      : row.liked
      ? 'like'
      : 'none',
    likeCount: row.likeCount ?? undefined,
    replyCount: row.replyCount ?? undefined,
    repliesComplete: row.repliesComplete ?? undefined,
    ownership: row.ownership as SocialComment['ownership'],
    ...(row.visibility === 'friends_only' && {
      visibility: row.visibility as SocialComment['visibility'],
    }),
    hidden:
      row.visibility === 'unknown' ? undefined : row.visibility === 'hidden',
  };
}

// Resolve both message and root against the same authorized post. Orphaned
// replies wait for their root before becoming a navigation destination.
function interactionScope({ generation, coveredPosts }: SocialCommentArchive) {
  return Prisma.sql`
    FROM "SocialComment" c
    JOIN "SocialCommentPost" p ON p.id=c."socialPostId" AND p.generation=c.generation
    JOIN "SocialComment" r ON r."socialPostId"=p.id AND r.generation=c.generation
      AND r."platformCommentId"=c."rootId" AND r."parentId" IS NULL
    WHERE c.generation=${generation}
      AND c."withdrawnAt" IS NULL AND r."withdrawnAt" IS NULL AND p."withdrawnAt" IS NULL
      ${
        coveredPosts.length
          ? Prisma.sql`AND p."platformPostId" IN (${Prisma.join(coveredPosts)})`
          : Prisma.empty
      }`;
}

// Do not infer visitor absence from one (possibly truncated) reply page.
async function confirmedEmpty(
  db: Prisma.TransactionClient,
  generation: string,
  roots: SavedComment[]
) {
  const ids = new Set(
    roots
      .filter(
        (row) =>
          !row.latestVisitorCommentId &&
          row.ownership === 'channel' &&
          (row.repliesComplete ?? row.replyCount === 0)
      )
      .map((row) => row.platformCommentId)
  );
  if (ids.size) {
    const uncertain = await db.socialComment.groupBy({
      by: ['rootId'],
      where: {
        generation,
        rootId: { in: [...ids] },
        parentId: { not: null },
        withdrawnAt: null,
        ownership: { not: 'channel' },
      },
    });
    for (const row of uncertain) if (row.rootId) ids.delete(row.rootId);
  }
  return ids;
}

@Injectable()
export class SocialCommentRepository {
  constructor(
    private db: PrismaService,
    private encryption: EncryptionService
  ) {}

  async automationChannel(channel: import('@prisma/client').Integration) {
    const limited = withLimits(this.db, channel);
    // A rule can run before the first inbox visit. Keep an authorization
    // record for a write denial without superseding an active comment probe.
    const { managementDenied } = await this.claim(limited, true);
    return { ...limited, managementDenied };
  }

  async finishPrivate(
    channel: CommentChannel,
    fingerprint: string,
    outcome: { privateReceipt: string } | { privateFailure: string }
  ) {
    const result = await this.db.socialCommentWrite.updateMany({
      where: {
        integrationId: channel.id,
        fingerprint,
        confirmed: false,
        privateAttempt: { not: null },
      },
      data: { ...outcome, confirmed: 'privateReceipt' in outcome },
    });
    return !!result.count;
  }

  async runChanged(integrationId: string, internalId: string) {
    const [row] = await this.db.socialCommentArchive.updateManyAndReturn({
      where: { integrationId, internalId, read: true, subscribed: true },
      data: { version: { increment: 1 } },
      select: { version: true },
    });
    if (row) publishCommentChange(integrationId, row.version);
  }

  async removedOriginal(run: AutomationRun) {
    return this.db.socialComment.count({
      where: {
        organizationId: run.organizationId,
        integrationId: run.integrationId,
        platformCommentId: run.eventId,
        post: {
          archive: {
            internalId: run.accountId,
            providerIdentifier: run.platform,
          },
        },
        OR: [
          { withdrawnAt: { not: null } },
          { post: { withdrawnAt: { not: null } } },
        ],
      },
    });
  }

  async automaticReply(
    run: AutomationRun,
    id: string,
    text: string,
    visibility?: SocialComment['visibility']
  ) {
    const {
      integrationId,
      organizationId,
      accountId: internalId,
      platform: providerIdentifier,
      eventId,
    } = run;
    const original = await this.db.socialComment.findFirst({
      where: {
        integrationId,
        organizationId,
        platformCommentId: eventId,
        withdrawnAt: null,
        parentId: null,
        post: {
          archive: {
            internalId,
            providerIdentifier,
            read: true,
            subscribed: true,
          },
        },
      },
      select: { platformPostId: true, post: { select: { archive: true } } },
    });
    if (!original) return;
    await this.merge(
      original.post.archive,
      {
        accountId: internalId,
        action: 'add',
        post: { id: original.platformPostId },
        comment: {
          id,
          author: { id: internalId },
          text,
          visibility,
          parentId: eventId,
          rootId: eventId,
          // An ID-only send receipt says nothing about publication order.
          publishedAt: undefined,
        },
      },
      'automation'
    );
    return { archive: original.post.archive, postId: original.platformPostId };
  }

  // A failed object read identifies only the denied ID. Resolve its kind and
  // parent from this archive, never from a client-supplied post or target.
  async withdrawRestricted(archive: SocialCommentArchive, id: string) {
    const { generation, internalId } = archive;
    const comment = await this.db.socialComment.findFirst({
      where: { generation, platformCommentId: id },
      select: { platformPostId: true },
    });
    if (
      !comment &&
      !(await this.db.socialCommentPost.count({
        where: { generation, platformPostId: id },
      }))
    )
      return;
    await this.merge(
      archive,
      {
        accountId: internalId,
        action: comment ? 'delete' : 'withdraw-post',
        post: { id: comment?.platformPostId ?? id },
        comment: { id: comment ? id : '', author: null },
      },
      'lookup'
    );
  }

  runs(channel: CommentChannel, comments: SocialComment[]) {
    return attachRuns(this.db, channel, comments);
  }

  private async locked<T>(
    organizationId: string,
    integrationId: string,
    work: (
      tx: Prisma.TransactionClient,
      appScopedId: string | null
    ) => Promise<T>
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR SHARE`;
      const [row] = await tx.$queryRaw<{ appScopedId: string | null }[]>`
        SELECT "appScopedId" FROM "Integration"
        WHERE id = ${integrationId} AND "organizationId" = ${organizationId} FOR UPDATE`;
      return work(tx, row?.appScopedId ?? null);
    });
  }

  reserveUpload(
    viewer: CommentViewer,
    channel: CommentChannel,
    file: { mimeType: string; byteSize: number; digest: string }
  ) {
    return this.db.socialCommentUpload.create({
      data: {
        ...uploadOwner(viewer, channel),
        ...file,
        // Same retry window as an unsent message attachment.
        expiresAt: new Date(Date.now() + 86400000),
      },
    });
  }

  upload(viewer: CommentViewer, channel: CommentChannel, id: string) {
    return this.db.socialCommentUpload.findFirst({
      where: {
        id,
        ...uploadOwner(viewer, channel),
        expiresAt: { gt: new Date() },
      },
    });
  }

  expireUpload(id: string) {
    return this.db.socialCommentUpload.updateMany({
      where: { id },
      data: { expiresAt: new Date() },
    });
  }

  async reserveWrite(
    viewer: CommentViewer,
    channel: CommentChannel,
    key: string,
    input: unknown,
    replayOnly = false
  ) {
    const { organizationId, integrationId, userId } = viewer;
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([channel.providerIdentifier, channel.internalId, input])
      )
      .digest('hex');
    return this.locked(organizationId, integrationId, async (tx) => {
      if (!(await tx.integration.count({ where: binding(channel) })))
        throw new ForbiddenException();
      const existing = await tx.socialCommentWrite.findUnique({
        where: { integrationId_key: { integrationId, key } },
      });
      if (existing) {
        if (existing.userId !== userId || existing.fingerprint !== fingerprint)
          throw new BadRequestException();
        return existing;
      }
      if (replayOnly) return;
      await tx.socialCommentWrite.create({
        data: { integrationId, userId, key, fingerprint },
      });
    });
  }

  mutedPosts(channel: CommentChannel, posts: SocialPost[]) {
    return this.db.socialCommentMute.findMany({
      where: {
        integrationId: channel.id,
        internalId: channel.internalId,
        providerIdentifier: channel.providerIdentifier,
        postId: { in: posts.map((post) => post.id) },
      },
      select: { postId: true },
    });
  }

  async mute(
    viewer: CommentViewer,
    channel: CommentChannel,
    generation: string | undefined,
    postId: string,
    muted: boolean
  ) {
    const { integrationId, userId, organizationId } = viewer;
    const { internalId, providerIdentifier } = channel;
    await this.locked(organizationId, integrationId, async (tx) => {
      const scope = { integrationId, internalId, providerIdentifier };
      const integration = {
        ...binding(channel),
        refreshNeeded: false,
        organization: accessibleOrganization(userId),
      };
      // A native reference proves ownership at issuance. Both paths still
      // require management on the current authorization at submission.
      const archive = await tx.socialCommentArchive.findFirst({
        where: {
          ...scope,
          organizationId,
          integration,
          credentialRevision: channel.credentialRevision,
          scopes: channel.scopes,
          read: true,
          manage: true,
          managementDenied: false,
          ...(generation && {
            generation,
            subscribed: true,
            posts: {
              some: {
                platformPostId: postId,
                withdrawnAt: null,
                access: 'owner',
              },
            },
          }),
        },
        select: { coveredPosts: true },
      });
      if (
        !archive ||
        (generation &&
          archive.coveredPosts.length &&
          !archive.coveredPosts.includes(postId))
      )
        throw new ForbiddenException();
      if (muted)
        await tx.socialCommentMute.upsert({
          where: { integrationId_postId: { integrationId, postId } },
          create: { ...scope, postId },
          update: scope,
        });
      else if (
        !(
          await tx.socialCommentMute.deleteMany({ where: { ...scope, postId } })
        ).count
      )
        return;
      await tx.socialComment.updateMany({
        where: {
          integrationId,
          platformPostId: postId,
          post: { archive: scope },
        },
        data: resetAlerts(!muted),
      });
    });
    await this.runChanged(integrationId, internalId);
    return { muted };
  }

  blockedUsers(channel: CommentChannel) {
    return this.db.socialCommentBlock.findMany({
      where: { integrationId: channel.id, internalId: channel.internalId },
      select: { authorId: true, name: true },
      orderBy: [{ name: 'asc' }, { authorId: 'asc' }],
    });
  }

  async confirmBlock(
    channel: CommentChannel,
    key: string,
    authorId: string,
    blocked: boolean,
    name?: string
  ) {
    const { id: integrationId, organizationId, internalId } = channel;
    await this.locked(organizationId, integrationId, async (tx) => {
      if (!(await tx.integration.count({ where: binding(channel) })))
        throw new ForbiddenException();
      const scope = { integrationId, authorId, internalId };
      if (blocked) {
        await tx.socialCommentBlock.upsert({
          where: { integrationId_authorId: { integrationId, authorId } },
          create: { ...scope, name },
          update: { internalId, name },
        });
      }
      if (
        blocked ||
        (await tx.socialCommentBlock.deleteMany({ where: scope })).count
      ) {
        await tx.$executeRaw`
          UPDATE "SocialComment" c
          SET "newAlertAt"=NULL, "newAlertPending"=false, "backlogAlertAt"=NULL,
              "alertRestoredAt"=${blocked ? null : new Date()}
          WHERE c."integrationId"=${integrationId} AND (c."authorId"=${authorId}
            OR c."rootId" IN (
              SELECT r."platformCommentId" FROM "SocialComment" r
              WHERE r."integrationId"=${integrationId} AND r."authorId"=${authorId} AND r."parentId" IS NULL
            ))`;
      }
      await tx.socialCommentWrite.update({
        where: { integrationId_key: { integrationId, key } },
        data: { confirmed: true },
      });
    });
    await this.runChanged(integrationId, internalId);
  }

  templates(
    { organizationId, userId, integrationId }: CommentViewer,
    channel: CommentChannel,
    request: TemplateRequest
  ) {
    return this.locked(organizationId, integrationId, async (tx) => {
      const allowed = await tx.integration.count({
        where: {
          ...binding(channel),
          organization: accessibleOrganization(userId),
        },
      });
      if (!allowed) throw new ForbiddenException();
      return commentTemplates(tx, channel, userId, request);
    });
  }

  async recordAttachment(
    { integrationId, userId }: CommentViewer,
    channel: CommentChannel,
    key: string,
    attachmentFingerprint: string
  ) {
    const { count } = await this.db.socialCommentWrite.updateMany({
      where: {
        integrationId,
        userId,
        key,
        confirmed: false,
        integration: binding(channel),
      },
      data: { attachmentFingerprint },
    });
    if (!count) throw new ForbiddenException();
  }

  async releaseWrite({ integrationId, userId }: CommentViewer, key: string) {
    await this.db.socialCommentWrite.deleteMany({
      where: { integrationId, userId, key, confirmed: false },
    });
  }

  async deletionRecorded(
    archive: SocialCommentArchive,
    platformPostId: string,
    platformCommentId: string
  ) {
    if (
      archive.coveredPosts.length &&
      !archive.coveredPosts.includes(platformPostId)
    )
      return false;
    return !!(await this.db.socialComment.count({
      where: {
        generation: archive.generation,
        platformPostId,
        platformCommentId,
        withdrawnAt: { not: null },
        source: 'webhook',
      },
    }));
  }

  async confirmWrite({ integrationId, userId }: CommentViewer, key: string) {
    await this.db.socialCommentWrite.updateMany({
      where: { integrationId, userId, key },
      data: { confirmed: true },
    });
  }

  claim(channel: CommentChannel, preserveProbe = false) {
    const {
      id: integrationId,
      organizationId,
      internalId,
      providerIdentifier,
    } = channel;
    return this.locked(organizationId, integrationId, async (tx) => {
      if (
        !(await tx.integration.findFirst({
          where: binding(channel),
          select: { id: true },
        }))
      )
        throw new ForbiddenException();
      const probeId = randomUUID();
      const cutoff = await tx.socialCommentCutoff.findUnique({
        where: {
          fingerprint: archiveFingerprint(
            organizationId,
            providerIdentifier,
            internalId
          ),
        },
      });
      return tx.socialCommentArchive.upsert({
        where: { integrationId },
        create: {
          integrationId,
          organizationId,
          internalId,
          providerIdentifier,
          probeId,
          routineMinute: randomInt(360),
          replayCutoff: cutoff ? new Date() : null,
        },
        update: preserveProbe ? {} : { probeId },
      });
    });
  }

  async pending(channel: CommentChannel, probeId: string) {
    return !!(await this.db.socialCommentArchive.count({
      where: { probeId, integration: binding(channel) },
    }));
  }

  async denyManagement(channel: CommentChannel) {
    const [row] = await this.locked(channel.organizationId, channel.id, (tx) =>
      tx.socialCommentArchive.updateManyAndReturn({
        where: { integrationId: channel.id, integration: binding(channel) },
        data: {
          managementDenied: true,
          manage: false,
          version: { increment: 1 },
        },
        select: { version: true },
      })
    );
    if (row) publishCommentChange(channel.id, row.version);
  }

  async finish(
    channel: CommentChannel,
    probeId: string,
    access: CommentCapabilities,
    subscription?: TikTokSubscription
  ) {
    const { credentialRevision, scopes } = channel;
    const changed: { integrationId: string; version: bigint }[] = [];
    const saved = await this.locked(
      channel.organizationId,
      channel.id,
      async (tx) => {
        const where = { probeId, integration: binding(channel) };
        if (!(await tx.socialCommentArchive.count({ where }))) return;
        if (subscription) {
          const { appId, eventType, callbackUrl, coveredPosts } = subscription;
          await tx.tikTokAppSubscription.upsert({
            where: { appId_eventType: { appId, eventType } },
            create: { appId, eventType, callbackUrl, coveredPosts },
            update: { callbackUrl, coveredPosts },
          });
          // A configuration change applies to all subscribed accounts, but can
          // never grant a different account access to the archive.
          changed.push(
            ...(await tx.socialCommentArchive.updateManyAndReturn({
              where: {
                providerIdentifier: 'tiktok-business',
                subscriptionAppId: appId,
                subscribed: true,
                ...(subscription.ready && {
                  NOT: { coveredPosts: { equals: coveredPosts } },
                }),
              },
              data: {
                coveredPosts,
                subscribed: subscription.ready,
                version: { increment: 1 },
              },
              select: { integrationId: true, version: true },
            }))
          );
        }
        const prior = await tx.socialCommentArchive.findFirst({ where });
        if (!prior) return;
        const recovered =
          prior.recoveryPending && access.read && access.mode === 'archive';
        if (recovered) await startReconciliation(tx, prior, new Date());
        return tx.socialCommentArchive.update({
          where: { generation: prior.generation },
          data: {
            credentialRevision,
            scopes,
            read: access.read,
            recoveryPending: recovered
              ? false
              : prior.recoveryPending || (!access.read && prior.subscribed),
            manage: access.manage && !prior.managementDenied,
            ...(access.read
              ? { actions: access.actions ?? Prisma.DbNull }
              : withdrawComments(
                  channel,
                  channel.refreshNeeded ? undefined : access.reason
                )),
            ...(channel.providerIdentifier === 'tiktok-business' &&
              access.read &&
              access.reason === 'missing_consent' && { mentionManage: false }),
            managementConsentMissing:
              access.read && access.reason === 'missing_consent',
            subscribed: access.mode === 'archive',
            subscriptionAppId: subscription?.appId,
            coveredPosts: subscription?.coveredPosts,
            ...((!access.read || access.mode !== 'archive') && {
              importLease: null,
              importLeaseUntil: null,
            }),
          },
        });
      }
    );
    for (const row of changed)
      publishCommentChange(row.integrationId, row.version);
    if (saved && (!access.read || access.mode !== 'archive'))
      recheckInbox({ integrationId: channel.id });
    return saved;
  }

  targets(providerIdentifier: string, internalId: string) {
    return this.db.socialCommentArchive.findMany({
      where: {
        providerIdentifier,
        internalId,
        ...(providerIdentifier === 'tiktok-business' && {
          subscriptionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
        }),
        read: true,
        subscribed: true,
        integration: {
          ...active,
          providerIdentifier,
          internalId,
          refreshNeeded: false,
        },
      },
    });
  }

  async live(viewer: CommentViewer, subjectId: string, mentions = false) {
    const channel = await this.channel(
      viewer,
      mentions ? 'mentions' : 'comments'
    );
    const subject = await this.db.user.findFirst({
      where: {
        id: subjectId,
        activated: true,
        deletedAt: null,
        ...(subjectId !== viewer.userId && { isSuperAdmin: true }),
      },
      select: { sessionsValidAfter: true },
    });
    if (!subject) return;
    const mark = await this.db.socialCommentArchive.findFirst({
      where: {
        integrationId: viewer.integrationId,
        organizationId: viewer.organizationId,
        internalId: channel.internalId,
        providerIdentifier: channel.providerIdentifier,
        ...(mentions
          ? {
              mentionSubscribed: true,
              mentionRevision: channel.credentialRevision,
              mentionScopes: channel.scopes,
            }
          : {
              read: true,
              subscribed: true,
              credentialRevision: channel.credentialRevision,
              scopes: channel.scopes,
            }),
        integration: { ...binding(channel), refreshNeeded: false },
      },
      select: {
        generation: true,
        version: true,
        mentionVersion: true,
        providerIdentifier: true,
      },
    });
    if (mark) return { ...subject, ...mark };
  }

  private async commentCounts(
    posts: SocialCommentPost[],
    archive: SocialCommentArchive
  ) {
    const ids = [...new Set(posts.map((post) => post.id))];
    const counts = new Map(
      ids.map((id) => [id, { totalCommentCount: 0, visibleCommentCount: 0 }])
    );
    if (!ids.length) return counts;
    const rows = await this.db.$queryRaw<
      { id: string; totalCommentCount: number; visibleCommentCount: number }[]
    >(
      postCommentCounts(
        archive,
        Prisma.sql`c."socialPostId" IN (${Prisma.join(ids)})`
      )
    );
    for (const { id, ...count } of rows) counts.set(id, count);
    return counts;
  }

  private async publications(
    tx: Pick<Prisma.TransactionClient, 'post'>,
    archive: Pick<
      SocialCommentArchive,
      'providerIdentifier' | 'internalId' | 'organizationId' | 'integrationId'
    >,
    ids: string[]
  ) {
    const { providerIdentifier, internalId } = archive;
    const releaseIds = new Set<string>();
    for (const postId of ids) {
      releaseIds.add(postId);
      if (
        providerIdentifier === 'facebook' &&
        postId.startsWith(internalId + '_')
      )
        releaseIds.add(postId.slice(internalId.length + 1));
    }
    const publications = await tx.post.findMany({
      where: { ...publication(archive), releaseId: { in: [...releaseIds] } },
      select: { id: true, releaseId: true },
      orderBy: { publishedAt: 'asc' },
    });
    return new Map(
      publications.map((row) => [releaseKey(archive, row.releaseId!), row.id])
    );
  }

  // A platform event can precede the publishing receipt. Resolve links for
  // this page together, without asking the platform or touching the calendar.
  private async linkReceipts(
    archive: SocialCommentArchive,
    posts: SocialCommentPost[]
  ) {
    const missing = posts.filter((row) => !row.postId);
    if (!missing.length) return;
    const links = await this.publications(
      this.db,
      archive,
      missing.map((row) => row.platformPostId)
    );
    for (const row of missing) {
      const postId = links.get(row.platformPostId);
      if (!postId) continue;
      const saved = await this.db.socialCommentPost.updateMany({
        where: {
          generation: archive.generation,
          id: row.id,
          postId: null,
          withdrawnAt: null,
        },
        data: { postId, source: 'postiz' },
      });
      if (
        saved.count ||
        missing.some((other) => other.id === row.id && other.postId === postId)
      ) {
        row.postId = postId;
        row.source = 'postiz';
      }
    }
  }

  async labelPublications(channel: CommentChannel, posts: SocialPost[]) {
    const releases = await this.publications(
      this.db,
      { ...channel, integrationId: channel.id },
      posts.map((row) => row.id)
    );
    for (const post of posts) {
      post.calendarPostId = releases.get(post.id);
      post.source = post.calendarPostId ? 'postiz' : 'native';
    }
  }

  private async excerpts(
    archive: SocialCommentArchive,
    page: CommentMatch[],
    visibility: CommentQuery['visibility']
  ) {
    const ids = page.flatMap((row) => (row.matchId ? [row.matchId] : []));
    const rows = ids.length
      ? await this.db.$queryRaw<SavedComment[]>`
        SELECT c.*, ${blockedAuthor(
          archive,
          'c'
        )} AS blocked FROM "SocialComment" c
        WHERE c.generation=${archive.generation} AND c.id IN (${Prisma.join(
          ids
        )})
          AND c."withdrawnAt" IS NULL AND ${visibleMessage(
            archive,
            visibility
          )}`
      : [];
    return new Map(rows.map((row) => [row.id, savedMessage(row)]));
  }

  async posts(
    archive: SocialCommentArchive,
    after?: CommentPosition,
    query: CommentQuery = {}
  ) {
    const { generation, coveredPosts } = archive;
    const page = await this.db.$queryRaw<
      (CommentMatch & { visible: number })[]
    >(postPage(archive, query, after));
    const total = coveredPosts.length ? undefined : page[0]?.total ?? 0;
    const posts = await this.db.socialCommentPost.findMany({
      where: {
        generation,
        platformPostId: { in: page.map((row) => row.id) },
        withdrawnAt: null,
      },
    });
    await this.linkReceipts(archive, posts);
    const [excerpts, counts] = await Promise.all([
      this.excerpts(archive, page, query.visibility),
      this.commentCounts(posts, archive),
    ]);
    return {
      total,
      positions: page,
      rows: page.flatMap((item) => {
        const post = posts.find((row) => row.platformPostId === item.id);
        return post
          ? [
              {
                ...savedPost(post),
                ...(item.muted && { muted: true }),
                match: item.matchId ? excerpts.get(item.matchId) : undefined,
                lastActivityAt: item.lastActivityAt?.toISOString(),
                ...counts.get(post.id),
              },
            ]
          : [];
      }),
    };
  }

  subscriptionChannels(enabled: string[], cursor: string | null, take: number) {
    return this.db.integration.findMany({
      where: {
        ...active,
        refreshNeeded: false,
        providerIdentifier: { in: enabled },
        ...(cursor && { id: { gt: cursor } }),
      },
      select: { id: true, providerIdentifier: true, credentialRevision: true },
      orderBy: { id: 'asc' },
      take,
    });
  }

  // A TikTok mention check can withdraw shared scopes, but it cannot grant
  // owned comments or replace the independent COMMENT subscription check.
  async restrictTikTokComments(
    channel: CommentChannel,
    archive: SocialCommentArchive,
    read: boolean
  ) {
    if (read && !archive.manage && !archive.mentionManage) return;
    const { count } = await this.db.socialCommentArchive.updateMany({
      where: { generation: archive.generation, integration: binding(channel) },
      data: read
        ? {
            manage: false,
            managementConsentMissing: true,
            mentionManage: false,
            probeId: randomUUID(),
          }
        : {
            credentialRevision: channel.credentialRevision,
            scopes: channel.scopes,
            ...withdrawComments(channel, 'missing_consent'),
            ...resetCommentAccess(),
          },
    });
    if (!count) throw new ForbiddenException();
    recheckInbox({ integrationId: channel.id });
  }

  async revoke(target: SocialCommentArchive | CommentChannel, error: unknown) {
    const { credentialRevision, scopes } = target;
    const archived = 'generation' in target;
    const integrationId = archived ? target.integrationId : target.id;
    const { count } = await this.db.socialCommentArchive.updateMany({
      where: {
        integrationId,
        credentialRevision,
        scopes,
        ...(archived
          ? {
              generation: target.generation,
              integration: {
                ...active,
                internalId: target.internalId,
                providerIdentifier: target.providerIdentifier,
                organizationId: target.organizationId,
                credentialRevision,
                scopes,
                refreshNeeded: false,
              },
            }
          : { integration: binding(target) }),
      },
      data: {
        ...withdrawComments(target, denialReason(error)),
        ...resetCommentAccess(),
      },
    });
    if (count) recheckInbox({ integrationId });
  }

  async authorizedChannel(
    archive: SocialCommentArchive,
    work?: CommentWork | { identity: IdentityCheck }
  ) {
    const {
      generation,
      organizationId,
      integrationId: id,
      internalId,
      providerIdentifier,
      credentialRevision,
      scopes,
    } = archive;
    if (
      providerIdentifier === 'tiktok-business' &&
      (!archive.subscriptionAppId ||
        archive.subscriptionAppId !== process.env.TIKTOK_BUSINESS_CLIENT_ID)
    )
      return;
    return readCommentChannel(
      this.db,
      this.encryption,
      {
        id,
        organizationId,
        internalId,
        providerIdentifier,
        credentialRevision,
        scopes,
        refreshNeeded: false,
        socialCommentArchive: {
          ...(providerIdentifier === 'tiktok-business' && {
            subscriptionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
            coveredPosts: { equals: archive.coveredPosts },
          }),
          generation,
          read: true,
          subscribed: true,
          credentialRevision,
          scopes,
        },
      },
      work
    );
  }

  async lookups(
    generation: string,
    postId: string,
    commentId: string | string[]
  ) {
    const lease = randomUUID();
    const { count } = await this.db.socialCommentLookup.updateMany({
      where: {
        generation,
        postId,
        commentId: { in: ['', ...[commentId].flat()] },
        ...dueLookup(),
      },
      data: { lease, leaseUntil: new Date(Date.now() + 60000) },
    });
    if (!count) return [];
    return this.db.socialCommentLookup.findMany({
      where: { generation, postId, lease },
    });
  }
  async release(lookup: SocialCommentLookup, error?: unknown) {
    const { generation, postId, commentId, lease } = lookup;
    const limited = error instanceof CommentLimited;
    const reason =
      error instanceof CommentRequestRejected
        ? 'request_rejected'
        : limited
        ? 'limited'
        : 'provider_unavailable';
    const { count } = await this.db.socialCommentLookup.updateMany({
      where: { generation, postId, commentId, lease },
      data: {
        lease: null,
        retryAt: limited ? new Date(error.reset) : null,
        ...((!limited || error.sent) && {
          lastFailureAt: new Date(),
          failureReason: reason,
        }),
      },
    });
    if (count && lookup.attempts >= 3 && (!limited || error.sent))
      Logger.warn(
        {
          message: 'Comment lookup exhausted its attempts',
          generation,
          reason,
        },
        'SocialCommentImport'
      );
  }

  async merge(
    archive: SocialCommentArchive,
    input: CommentEvent | CommentEvent[],
    source:
      | 'webhook'
      | 'lookup'
      | 'import'
      | 'reconciliation'
      | 'write'
      | 'automation',
    lookup?: SocialCommentLookup,
    checkpoint?: (tx: Prisma.TransactionClient) => Promise<boolean>,
    childLookups?: string[]
  ) {
    const {
      integrationId,
      organizationId,
      generation,
      providerIdentifier,
      internalId,
      credentialRevision,
      scopes,
    } = archive;
    const events = Array.isArray(input) ? input : [input];
    if (
      archive.coveredPosts.length &&
      events.some((event) => !archive.coveredPosts.includes(event.post.id))
    )
      return;
    const version = await this.locked(
      organizationId,
      integrationId,
      async (tx, appScopedId) => {
        if (
          !(await tx.socialCommentArchive.count({
            where: {
              generation,
              ...(checkpoint && { importLease: archive.importLease }),
              read: true,
              subscribed: true,
              ...(providerIdentifier === 'tiktok-business' && {
                subscriptionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
                coveredPosts: { equals: archive.coveredPosts },
              }),
              credentialRevision,
              scopes,
              integration: {
                ...active,
                organizationId,
                internalId,
                providerIdentifier,
                refreshNeeded: false,
                credentialRevision,
                scopes,
              },
            },
          }))
        )
          return;
        // A complete legacy delivery may never queue a detail read. Leave
        // the transaction before probing, without consuming the delivery.
        if (
          source === 'webhook' &&
          needsAppScopedId({ providerIdentifier, appScopedId }) &&
          events.some(
            ({ postOwnerId, comment }) => postOwnerId || comment.author?.id
          )
        )
          return 'needs_identity' as const;
        if (lookup) {
          const { postId, commentId, lease } = lookup;
          if (
            !(
              await tx.socialCommentLookup.deleteMany({
                where: { generation, postId, commentId, lease },
              })
            ).count
          )
            return;
        }
        const links = await this.publications(
          tx,
          archive,
          events.map((event) => event.post.id)
        );
        const blockedAuthors =
          providerIdentifier === 'facebook'
            ? (
                await tx.socialCommentBlock.findMany({
                  where: { integrationId, internalId },
                  select: { authorId: true },
                })
              ).map((row) => row.authorId)
            : [];
        const visibleAuthor = blockedAuthors.length
          ? {
              OR: [{ authorId: null }, { authorId: { notIn: blockedAuthors } }],
            }
          : {};
        const importedRoots = new Set<string>();
        const scopedId = ownScopedId({ providerIdentifier, appScopedId });
        const apply = async (event: CommentEvent) => {
          const receivedAt = new Date();
          if (source === 'webhook') {
            if (
              archive.replayCutoff &&
              (!event.occurredAt || event.occurredAt <= archive.replayCutoff)
            )
              return;
            // Preserve the delivery key across upgrades and identity backfills.
            const { postOwnerId, ...delivery } = event;
            const fingerprint = createHash('sha256')
              .update(JSON.stringify(delivery))
              .digest('hex');
            const created = await tx.socialCommentDelivery.createMany({
              data: [{ generation, fingerprint, receivedAt }],
              skipDuplicates: true,
            });
            if (!created.count) return;
            if (scopedId && postOwnerId === scopedId)
              event = { ...event, post: { ...event.post, access: 'owner' } };
            const author = normalizeCommentAuthor(
              event.comment.author,
              internalId,
              scopedId
            );
            if (author !== event.comment.author)
              event = { ...event, comment: { ...event.comment, author } };
          }
          const { post, comment } = event;
          const occurredAt = event.occurredAt ?? receivedAt;
          const platformPostId = post.id;
          const publishedAt = date(comment.publishedAt);
          const platformCommentId = comment.id;
          const where = {
            integrationId_platformCommentId: {
              integrationId,
              platformCommentId,
            },
          };
          // A reaction cannot create a message, change authorship, move a
          // discussion or advance its visitor or delivery timestamps.
          if (event.action === 'reaction') {
            return !!(
              await tx.socialComment.updateMany({
                where: {
                  generation,
                  platformPostId,
                  platformCommentId,
                  withdrawnAt: null,
                  post: { withdrawnAt: null },
                },
                data: {
                  liked: comment.reaction === 'like',
                  otherReaction: false,
                  reactionObservedAt: receivedAt,
                },
              })
            ).count;
          }
          const previous = platformCommentId
            ? await tx.socialComment.findUnique({ where })
            : null;
          // A provider echo can predate the ID-only receipt. Fill only the
          // immutable publication time, leaving newer edits and visibility alone.
          if (
            previous &&
            source === 'webhook' &&
            event.action === 'add' &&
            previous.ownership === 'channel' &&
            previous.platformPostId === platformPostId &&
            !previous.withdrawnAt &&
            previous.occurredAt > occurredAt &&
            !previous.publishedAt &&
            publishedAt &&
            comment.author?.id === internalId
          ) {
            await tx.socialComment.update({ where, data: { publishedAt } });
            await tx.socialCommentLookup.deleteMany({
              where: {
                generation,
                postId: platformPostId,
                commentId: platformCommentId,
                occurredAt: previous.occurredAt,
              },
            });
            return true;
          }
          if (
            previous &&
            (previous.withdrawnAt ||
              // A replayed add is not an explicit restore, even if the
              // delivery includes a fresher like count or a new timestamp.
              (source === 'webhook' &&
                event.action === 'add' &&
                previous.keywordState === 'hidden') ||
              previous.occurredAt > occurredAt ||
              // Event timestamps may be rounded to seconds. Do not let a
              // snapshot requested before a live edit replace that edit.
              ((source === 'import' || source === 'reconciliation') &&
                previous.receivedAt >= occurredAt &&
                previous.source !== 'import' &&
                previous.source !== 'reconciliation') ||
              previous.platformPostId !== platformPostId)
          )
            return;
          const priorPost = await tx.socialCommentPost.findUnique({
            where: {
              integrationId_platformPostId: { integrationId, platformPostId },
            },
          });
          if (priorPost?.withdrawnAt) return;
          if (
            event.action === 'withdraw-post' &&
            priorPost &&
            priorPost.observedAt > occurredAt
          )
            return;
          const link = links.get(platformPostId);
          const info = {
            postId: link,
            source: link
              ? 'postiz'
              : !priorPost?.postId && event.action === 'post'
              ? 'native'
              : undefined,
            // TikTok coalesces post lookups for a whole webhook batch. A
            // later reply can advance observedAt before the first lookup
            // supplies the verified owner of this otherwise unknown video.
            ...(priorPost &&
            priorPost.observedAt > occurredAt &&
            !(
              providerIdentifier === 'tiktok-business' &&
              source === 'lookup' &&
              !platformCommentId &&
              priorPost.access === 'unknown'
            )
              ? {}
              : {
                  caption: post.caption,
                  access: post.access,
                  title: post.title,
                  permalink: post.permalink,
                  media: post.media,
                  commentingEnabled: post.commentingEnabled,
                }),
            observedAt:
              priorPost && priorPost.observedAt > occurredAt
                ? priorPost.observedAt
                : occurredAt,
            publishedAt: priorPost?.publishedAt ?? date(post.publishedAt),
            lastCommentAt:
              priorPost?.lastCommentAt &&
              (!publishedAt || priorPost.lastCommentAt > publishedAt)
                ? priorPost.lastCommentAt
                : publishedAt,
          };
          const saved = await tx.socialCommentPost.upsert({
            where: {
              integrationId_platformPostId: { integrationId, platformPostId },
            },
            create: {
              ...info,
              integrationId,
              organizationId,
              providerIdentifier,
              platformPostId,
              generation,
            },
            update: info,
          });
          if (event.action === 'withdraw-post') {
            await tx.socialCommentPost.update({
              where: { id: saved.id },
              data: {
                withdrawnAt: receivedAt,
                caption: null,
                title: null,
                permalink: null,
                media: Prisma.DbNull,
                postId: null,
                lastCommentAt: null,
              },
            });
            await tx.socialComment.deleteMany({
              where: { socialPostId: saved.id },
            });
            await tx.socialCommentLookup.deleteMany({
              where: { generation, postId: platformPostId },
            });
            return true;
          }
          if (!priorPost && archive.importedAt === null) {
            await tx.socialCommentCheckpoint.createMany({
              data: [
                {
                  generation,
                  resource: 'comments',
                  postId: platformPostId,
                  priority: firstPagePriority(saved.publishedAt),
                },
              ],
              skipDuplicates: true,
            });
          }
          if (!platformCommentId) {
            if (source === 'lookup' && commentAlertsEnabled())
              await completeCommentAlerts(tx, archive, platformPostId, '');
            return true;
          }
          if (
            comment.parentId &&
            (await tx.socialComment.count({
              where: {
                generation,
                platformCommentId: comment.rootId ?? comment.parentId,
                withdrawnAt: { not: null },
              },
            }))
          )
            return;
          const author = comment.author;
          // Only an authoritative read can detach a child from a withdrawn parent.
          const promoted =
            previous?.parentId &&
            comment.rootId === platformCommentId &&
            !comment.parentId &&
            source === 'lookup' &&
            (await tx.socialComment.count({
              where: {
                generation,
                platformCommentId: previous.parentId,
                withdrawnAt: { not: null },
              },
            }));
          const parentId = promoted
            ? null
            : previous?.parentId ?? comment.parentId;
          let rootId = promoted
            ? platformCommentId
            : previous?.rootId ??
              comment.rootId ??
              (parentId ? undefined : platformCommentId);
          if (parentId && event.action !== 'delete') {
            const parent = await tx.socialComment.findFirst({
              where: { socialPostId: saved.id, platformCommentId: parentId },
              select: { rootId: true, withdrawnAt: true },
            });
            if (parent?.withdrawnAt) return;
            rootId = parent?.rootId ?? comment.rootId ?? rootId;
            if (!parent && (source === 'webhook' || source === 'lookup')) {
              // Even a complete child needs its missing ancestor. The durable
              // lookup shares its lease, cooldown and attempt budget with
              // ordinary detail reads, including on posts older than 30 days.
              await tx.socialCommentLookup.createMany({
                data: [
                  {
                    generation,
                    postId: platformPostId,
                    commentId: parentId,
                    occurredAt,
                  },
                ],
                skipDuplicates: true,
              });
            }
          }
          const text = comment.text?.toLowerCase();
          const keywordConflict =
            previous?.keywordState === 'pending' &&
            !!(
              (previous.authorId &&
                author?.id &&
                previous.authorId !== author.id) ||
              (comment.parentId && previous.parentId !== comment.parentId)
            );
          // Keep the message for recovery. It cannot become new work while
          // its author or the discussion root is blocked.
          const blocked = !!author?.id && blockedAuthors.includes(author.id);
          const keywordCandidate =
            !blocked &&
            source === 'webhook' &&
            event.action === 'add' &&
            !previous &&
            archive.keywordHiding &&
            archive.manage &&
            author?.id !== internalId &&
            !comment.hidden &&
            ((!text && !comment.attachments?.length) ||
              (!!author?.id &&
                archive.hideKeywords.some((phrase) =>
                  text?.includes(phrase.toLowerCase())
                )));
          // A detail read or repeated delivery can fill in missing evidence.
          // Keep the original source so a partial read cannot lose a live
          // follow-up, or turn an imported reply into one.
          const supplement =
            event.action === 'add' &&
            (source === 'lookup' || source === 'webhook') &&
            previous &&
            (previous.ownership === 'unknown' || !previous.publishedAt);
          const fields = {
            ...(keywordConflict && { keywordState: 'skipped' }),
            ...(source === 'write' &&
              comment.matchedKeywords && {
                keywordState: 'hidden',
                matchedKeywords: comment.matchedKeywords,
              }),
            attachments: comment.attachments,
            editedAt: event.action === 'edit' ? occurredAt : undefined,
            text:
              event.action === 'edit' && comment.text === undefined
                ? null
                : comment.text,
            publishedAt: previous?.publishedAt ?? publishedAt,
            source: supplement ? previous.source : source,
            occurredAt,
            receivedAt,
            parentId,
            rootId,
            replyCount: comment.replyCount,
            likeCount: comment.likeCount,
            ...(comment.reaction &&
              (!previous?.reactionObservedAt ||
                previous.reactionObservedAt <= occurredAt) && {
                liked: comment.reaction === 'like',
                otherReaction: comment.reaction === 'other',
                reactionObservedAt: occurredAt,
              }),
            repliesComplete: comment.repliesComplete,
            authorId: author?.id,
            username: author?.username,
            displayName: author?.name,
            avatar: author?.avatar,
            authorObservedAt: author ? receivedAt : undefined,
            origin:
              source === 'write' && event.action === 'add'
                ? 'manual'
                : undefined,
            ownership: author?.id
              ? author.id === internalId
                ? 'channel'
                : 'visitor'
              : undefined,
            visibility:
              comment.visibility ??
              (comment.hidden === undefined
                ? undefined
                : comment.hidden
                ? 'hidden'
                : 'public'),
          };
          if (
            (source === 'import' || source === 'reconciliation') &&
            !previous &&
            !parentId &&
            event.action === 'add'
          )
            importedRoots.add(platformCommentId);
          let linkedAlerts = false;
          if (
            (providerIdentifier === 'facebook' ||
              providerIdentifier === 'tiktok-business') &&
            rootId &&
            event.action !== 'delete'
          ) {
            linkedAlerts = await linkDescendants(
              tx,
              saved.id,
              platformCommentId,
              rootId,
              blockedAuthors,
              receivedAt,
              saved.access === 'owner'
            );
          }
          // A reply may arrive before its root. Seed a newly created discussion
          // from the newest such visitor, preserving the platform's hierarchy.
          const earlyChildWhere = {
            generation,
            socialPostId: saved.id,
            rootId: platformCommentId,
            parentId: { not: null },
          };
          if (
            !parentId &&
            previous?.repliesComplete &&
            fields.repliesComplete === undefined &&
            comment.replyCount &&
            (await tx.socialComment.count({
              where: { ...earlyChildWhere, withdrawnAt: null },
            })) < comment.replyCount
          )
            fields.repliesComplete = false;
          const early =
            !parentId && !previous && event.action !== 'delete'
              ? await tx.socialComment.findFirst({
                  where: {
                    ...earlyChildWhere,
                    withdrawnAt: null,
                    visibility: { not: 'hidden' },
                    keywordState: { notIn: ['pending', 'dispatching'] },
                    ownership: 'visitor',
                    ...visibleAuthor,
                  },
                  orderBy: [{ publishedAt: 'desc' }, { receivedAt: 'desc' }],
                  select: { platformCommentId: true },
                })
              : null;
          const realTimeNewRoot =
            (source === 'webhook' || source === 'write') &&
            event.action === 'add' &&
            !parentId &&
            !previous &&
            fields.repliesComplete === undefined &&
            (comment.replyCount === undefined || comment.replyCount === 0);
          const hasEarlyChild = realTimeNewRoot
            ? Boolean(early) ||
              !!(await tx.socialComment.findFirst({
                where: earlyChildWhere,
                select: { id: true },
              }))
            : false;
          const initialRepliesComplete =
            fields.repliesComplete ??
            (realTimeNewRoot ? !hasEarlyChild : undefined);
          const arrival =
            commentAlertsEnabled() &&
            source === 'webhook' &&
            event.action === 'add' &&
            !previous &&
            !blocked &&
            !comment.hidden &&
            saved.access !== 'collaborator' &&
            fields.ownership !== 'channel' &&
            // A withheld identity alone is not a reason to start a new read.
            (fields.ownership === 'visitor' ||
              !publishedAt ||
              (!comment.text && !comment.attachments) ||
              keywordCandidate);
          const message = await tx.socialComment.upsert({
            where,
            create: {
              ...fields,
              repliesComplete: initialRepliesComplete,
              newAlertPending: arrival,
              keywordState: keywordCandidate ? 'pending' : undefined,
              unhandledSince: !parentId ? receivedAt : undefined,
              latestVisitorCommentId:
                early?.platformCommentId ??
                (!parentId &&
                fields.ownership === 'visitor' &&
                !blocked &&
                !keywordCandidate &&
                !comment.hidden
                  ? platformCommentId
                  : undefined),
              organizationId,
              integrationId,
              generation,
              socialPostId: saved.id,
              platformPostId,
              platformCommentId,
            },
            update: {
              ...fields,
              latestVisitorCommentId:
                (keywordConflict || source === 'lookup') &&
                !parentId &&
                fields.ownership === 'visitor' &&
                !blocked &&
                (keywordConflict ||
                  (previous?.ownership === 'unknown' &&
                    previous.keywordState === 'none')) &&
                previous &&
                !previous.latestVisitorCommentId &&
                previous.visibility !== 'hidden' &&
                !comment.hidden
                  ? platformCommentId
                  : undefined,
            },
          });
          if (
            (previous?.visibility === 'hidden') !==
              (message.visibility === 'hidden') ||
            event.action === 'delete'
          ) {
            await tx.socialComment.updateMany({
              where: {
                socialPostId: saved.id,
                OR: [{ platformCommentId }, { rootId: platformCommentId }],
              },
              data: resetAlerts(
                message.visibility !== 'hidden' && event.action !== 'delete'
              ),
            });
          }
          // A later authoritative hide can settle an ambiguous batch response.
          if (event.action === 'visibility' && comment.hidden === true) {
            await tx.socialCommentWrite.updateMany({
              where: {
                integrationId,
                fingerprint: 'bulk-hide:' + message.id,
                confirmed: false,
              },
              data: { confirmed: true },
            });
          }
          if (event.action === 'delete') {
            // A root withdrawal removes the thread from every query. Do not
            // assume the platform also deleted the individual replies.
            if (source === 'write') {
              const children = await tx.socialComment.findMany({
                where: {
                  socialPostId: saved.id,
                  parentId: platformCommentId,
                  withdrawnAt: null,
                },
                select: { platformCommentId: true },
              });
              if (children.length) {
                await tx.socialCommentLookup.createMany({
                  data: children.map(({ platformCommentId: commentId }) => ({
                    generation,
                    postId: platformPostId,
                    commentId,
                    occurredAt,
                  })),
                  skipDuplicates: true,
                });
                childLookups?.push(...children.map((c) => c.platformCommentId));
              }
            }
            await tx.socialComment.updateMany({
              where: { socialPostId: saved.id, platformCommentId },
              data: {
                withdrawnAt: receivedAt,
                text: null,
                attachments: Prisma.DbNull,
                authorId: null,
                username: null,
                displayName: null,
                avatar: null,
                authorObservedAt: null,
                replyCount: null,
                likeCount: null,
                liked: null,
                otherReaction: null,
                reactionObservedAt: null,
                keywordState: 'none',
                matchedKeywords: [],
              },
            });
            await tx.socialCommentLookup.deleteMany({
              where: {
                generation,
                postId: platformPostId,
                commentId: platformCommentId,
              },
            });
            return true;
          }
          if (
            source === 'reconciliation' &&
            event.action === 'add' &&
            (!previous ||
              (previous.source === 'reconciliation' &&
                previous.visibility !== 'hidden' &&
                (previous.ownership === 'unknown' || !previous.publishedAt))) &&
            saved.access === 'owner' &&
            message.ownership !== 'channel' &&
            message.visibility !== 'hidden' &&
            !(message.authorId && blockedAuthors.includes(message.authorId)) &&
            parentId
          ) {
            // Recheck the most recent completion under the same channel lock.
            // Only the platform's original publication can beat that decision.
            const eligibleRoot = {
              generation,
              socialPostId: saved.id,
              platformCommentId: rootId,
              parentId: null,
              withdrawnAt: null,
              visibility: { not: 'hidden' },
              ...visibleAuthor,
            };
            if (message.ownership === 'visitor' && message.publishedAt) {
              await advanceVisitor(
                tx,
                message,
                blockedAuthors,
                receivedAt,
                true
              );
            } else if (
              !previous &&
              (!rootId ||
                (await tx.socialComment.count({ where: eligibleRoot })))
            ) {
              // Read missing evidence once even if the stream has not yet
              // reached the parent. Linking still checks the actual root
              // and handling time before advancing a recovered visitor.
              await tx.socialCommentLookup.createMany({
                data: [
                  {
                    generation,
                    postId: platformPostId,
                    commentId: platformCommentId,
                    occurredAt,
                    reconciliation: true,
                  },
                ],
                skipDuplicates: true,
              });
            }
          }
          // Same transaction and channel lock as completion. A new question
          // either invalidates that write or starts a fresh unhandled interval.
          if (
            event.action === 'add' &&
            (keywordConflict ||
              (message.keywordState === 'none' &&
                ((source === 'webhook' && !previous) ||
                  (supplement &&
                    previous.source === 'webhook' &&
                    !previous.editedAt &&
                    previous.visibility !== 'hidden')))) &&
            message.ownership === 'visitor' &&
            message.visibility !== 'hidden' &&
            !(message.authorId && blockedAuthors.includes(message.authorId)) &&
            parentId &&
            rootId
          ) {
            await advanceVisitor(tx, message, blockedAuthors, receivedAt);
          }
          if (
            (source === 'write' || source === 'automation') &&
            event.action === 'add' &&
            !message.publishedAt
          ) {
            await tx.socialCommentLookup.createMany({
              data: [
                {
                  generation,
                  postId: platformPostId,
                  commentId: platformCommentId,
                  occurredAt,
                },
              ],
              skipDuplicates: true,
            });
          }
          if (source === 'webhook') {
            if (!archive.importedAt)
              await prioritizeDiscussion(
                tx,
                generation,
                platformPostId,
                message.rootId,
                'active'
              );
            const queue = async (commentId: string) => {
              const key = { generation, postId: platformPostId, commentId };
              await tx.socialCommentLookup.upsert({
                where: { generation_postId_commentId: key },
                create: { ...key, occurredAt },
                update: commentId
                  ? { occurredAt, lease: null, reconciliation: false }
                  : {},
              });
            };
            if (
              (arrival ||
                keywordCandidate ||
                (!saved.publishedAt && !saved.caption)) &&
              saved.access === 'unknown'
            )
              await queue('');
            if (
              (keywordCandidate && message.visibility === 'unknown') ||
              (event.action === 'edit' && comment.text === undefined) ||
              (event.action === 'add' &&
                (!message.publishedAt ||
                  (!message.text && !message.attachments)))
            )
              await queue(platformCommentId);
            else if (event.action === 'add' && message.publishedAt)
              // The echo or a parent arriving in the same batch may have
              // supplied the missing detail before the queued read started.
              await tx.socialCommentLookup.deleteMany({
                where: {
                  generation,
                  postId: platformPostId,
                  commentId: platformCommentId,
                  ...(previous && { occurredAt: { lte: occurredAt } }),
                },
              });
          }
          // Resolving an intermediate parent can make signed descendants
          // eligible under a different root. Only pending arrivals can count.
          if (
            commentAlertsEnabled() &&
            (arrival ||
              source === 'lookup' ||
              (source === 'webhook' && linkedAlerts))
          )
            await completeCommentAlerts(
              tx,
              archive,
              platformPostId,
              linkedAlerts && rootId ? rootId : platformCommentId
            );
          return true;
        };
        let changed = false;
        for (const event of events) {
          if (await apply(event)) changed = true;
        }
        // Establish the initial visitor from the entire first batch. A later
        // history page must never change an existing handling decision.
        for (const rootId of importedRoots) {
          if (
            !events.some(
              ({ comment }) => comment.parentId && comment.rootId === rootId
            )
          )
            continue;
          const latest = await tx.socialComment.findFirst({
            where: {
              generation,
              rootId,
              ownership: 'visitor',
              ...visibleAuthor,
              keywordState: { notIn: ['pending', 'dispatching'] },
              withdrawnAt: null,
              visibility: { not: 'hidden' },
            },
            orderBy: [
              { publishedAt: { sort: 'desc', nulls: 'last' } },
              { receivedAt: 'desc' },
            ],
            select: { platformCommentId: true },
          });
          if (latest)
            await tx.socialComment.updateMany({
              where: {
                generation,
                platformCommentId: rootId,
                withdrawnAt: null,
              },
              data: { latestVisitorCommentId: latest.platformCommentId },
            });
        }
        if (checkpoint && (await checkpoint(tx))) changed = true;
        if (!changed) return;
        return (
          await tx.socialCommentArchive.update({
            where: { generation },
            data: { version: { increment: 1 } },
            select: { version: true },
          })
        ).version;
      }
    );
    if (typeof version === 'bigint')
      publishCommentChange(integrationId, version);
    return version;
  }

  async pendingKeywords(
    archive: SocialCommentArchive,
    postId: string,
    ids: string[]
  ) {
    const rows = await this.db.socialComment.findMany({
      where: {
        generation: archive.generation,
        platformPostId: postId,
        ...(ids.includes('') ? {} : { platformCommentId: { in: ids } }),
        keywordState: 'pending',
        withdrawnAt: null,
      },
      include: { post: true },
    });
    if (!rows.length) return [];
    const waiting = await this.db.socialCommentLookup.findMany({
      where: {
        generation: archive.generation,
        postId,
        commentId: { in: ['', ...rows.map((row) => row.platformCommentId)] },
        OR: [{ lease: { not: null } }, { attempts: { lt: 4 } }],
      },
      select: { commentId: true },
    });
    return rows.filter(
      (row) =>
        !waiting.some(
          (job) => !job.commentId || job.commentId === row.platformCommentId
        )
    );
  }

  async claimKeywordHide(
    archive: SocialCommentArchive,
    channel: CommentChannel,
    row: SavedComment
  ) {
    return this.locked(
      channel.organizationId,
      channel.id,
      async (tx, appScopedId) => {
        // A concurrent check can resolve a historical visitor while the
        // moderation probe is in flight. Check the locked binding at dispatch.
        const scopedId = ownScopedId({
          providerIdentifier: channel.providerIdentifier,
          appScopedId,
        });
        if (scopedId && row.authorId === scopedId) return false;
        const claimed = await tx.socialComment.updateMany({
          where: {
            id: row.id,
            generation: archive.generation,
            platformPostId: row.platformPostId,
            platformCommentId: row.platformCommentId,
            rootId: row.rootId,
            keywordState: 'pending',
            ownership: 'visitor',
            authorId: row.authorId,
            text: row.text,
            withdrawnAt: null,
            visibility: { in: ['public', 'friends_only'] },
            post: {
              withdrawnAt: null,
              access: 'owner',
              archive: {
                read: true,
                subscribed: true,
                manage: true,
                managementDenied: false,
                keywordHiding: true,
                hideKeywords: { equals: archive.hideKeywords },
                scopes: channel.scopes,
                credentialRevision: channel.credentialRevision,
                integration: {
                  ...binding(channel),
                  ...(channel.providerIdentifier === 'facebook' &&
                    row.authorId && {
                      socialCommentBlocks: {
                        none: {
                          internalId: channel.internalId,
                          authorId: row.authorId,
                        },
                      },
                    }),
                },
              },
            },
          },
          data: { keywordState: 'dispatching' },
        });
        return !!claimed.count;
      }
    );
  }

  // The delivery already owns this transition. Release it exactly once if
  // access, the rule or the provider prevented a confirmed hide.
  async releaseKeywordHide(
    row: SavedComment,
    dispatched: boolean,
    uncertain: boolean
  ) {
    const { organizationId, integrationId, generation } = row;
    const version = await this.locked(
      organizationId,
      integrationId,
      async (tx) => {
        const [message] = await tx.socialComment.updateManyAndReturn({
          where: {
            id: row.id,
            generation,
            withdrawnAt: null,
            keywordState: dispatched ? 'dispatching' : 'pending',
          },
          data: {
            keywordState: uncertain
              ? 'uncertain'
              : dispatched
              ? 'failed'
              : 'skipped',
          },
        });
        if (
          !message ||
          !message.rootId ||
          message.visibility === 'hidden' ||
          message.ownership !== 'visitor'
        )
          return;
        const blocks = await tx.socialCommentBlock.findMany({
          where: {
            integrationId,
            integration: {
              socialCommentArchive: {
                generation,
                providerIdentifier: 'facebook',
              },
            },
          },
          select: { authorId: true },
        });
        const blockedAuthors = blocks.map(({ authorId }) => authorId);
        if (message.authorId && blockedAuthors.includes(message.authorId))
          return;
        // A failed hide releases the original visitor in publication order,
        // including when newer messages arrived during the moderation write.
        await advanceVisitor(tx, message, blockedAuthors, new Date());
        if (commentAlertsEnabled())
          await completeCommentAlerts(
            tx,
            message,
            message.platformPostId,
            message.platformCommentId
          );
        return (
          await tx.socialCommentArchive.update({
            where: { generation },
            data: { version: { increment: 1 } },
            select: { version: true },
          })
        ).version;
      }
    );
    if (version) publishCommentChange(integrationId, version);
  }

  async saveKeywordHiding(
    { organizationId, integrationId, userId }: CommentViewer,
    channel: CommentChannel,
    generation: string,
    enabled: boolean,
    keywords: string[]
  ) {
    await this.locked(organizationId, integrationId, async (tx) => {
      const saved = await tx.socialCommentArchive.updateMany({
        where: {
          generation,
          integrationId,
          internalId: channel.internalId,
          providerIdentifier: channel.providerIdentifier,
          credentialRevision: channel.credentialRevision,
          scopes: channel.scopes,
          read: true,
          subscribed: true,
          manage: true,
          managementDenied: false,
          ...(channel.providerIdentifier === 'facebook' && {
            actions: { path: ['hide'], equals: 'allowed' },
          }),
          integration: {
            ...binding(channel),
            refreshNeeded: false,
            organization: accessibleOrganization(userId),
          },
        },
        data: { keywordHiding: enabled, hideKeywords: keywords },
      });
      if (!saved.count) throw new ForbiddenException();
    });
  }

  currentArchive(channel: CommentChannel, generation?: string) {
    return this.currentAccess(channel, { generation, subscribed: true });
  }

  currentAccess(
    channel: CommentChannel,
    archive?: { generation?: string; subscribed: true }
  ) {
    return this.db.socialCommentArchive.findFirst({
      where: {
        ...archive,
        organizationId: channel.organizationId,
        integrationId: channel.id,
        providerIdentifier: channel.providerIdentifier,
        internalId: channel.internalId,
        credentialRevision: channel.credentialRevision,
        scopes: channel.scopes,
        read: archive ? true : undefined,
        integration: { ...binding(channel), refreshNeeded: false },
      },
    });
  }

  async savedArchive(channel: CommentChannel, generation: string) {
    const archive = await this.currentArchive(channel, generation);
    if (!archive) throw new ForbiddenException();
    return archive;
  }

  private manageableArchive(
    tx: Prisma.TransactionClient,
    { organizationId, integrationId, userId }: CommentViewer,
    channel: CommentChannel,
    generation: string
  ) {
    return tx.socialCommentArchive.findFirst({
      where: {
        generation,
        integrationId,
        organizationId,
        providerIdentifier: channel.providerIdentifier,
        internalId: channel.internalId,
        credentialRevision: channel.credentialRevision,
        scopes: channel.scopes,
        read: true,
        subscribed: true,
        manage: true,
        managementDenied: false,
        ...(channel.providerIdentifier === 'tiktok-business' && {
          subscriptionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
        }),
        integration: {
          ...binding(channel),
          refreshNeeded: false,
          organization: accessibleOrganization(userId),
        },
      },
    });
  }

  async rejectHide({ integrationId, userId }: CommentViewer, key: string) {
    // Retain a terminal receipt for this request key. A moderator may
    // explicitly start a new review following a definitive rejection.
    await this.db.socialCommentWrite.updateMany({
      where: { integrationId, userId, key, confirmed: false },
      data: { fingerprint: 'bulk-hide-rejected' },
    });
  }

  async hideCandidates(
    viewer: CommentViewer,
    channel: CommentChannel,
    scope: HideScope,
    ids: string[],
    claim?: { item: HideTarget; key: string }
  ) {
    const { organizationId, integrationId, userId } = viewer;
    return this.locked(
      organizationId,
      integrationId,
      async (tx, appScopedId) => {
        const archive = await this.manageableArchive(
          tx,
          viewer,
          channel,
          scope.generation
        );
        if (
          !archive ||
          (archive.providerIdentifier === 'facebook' &&
            (archive.actions as CommentCapabilities['actions'])?.hide !==
              'allowed')
        ) {
          if (claim) return [];
          throw new ForbiddenException();
        }
        const scopedId = ownScopedId({
          providerIdentifier: archive.providerIdentifier,
          appScopedId,
        });
        return selectHideCandidates(
          tx,
          archive,
          userId,
          scope,
          ids,
          scopedId,
          claim
        );
      }
    );
  }

  async handle(
    { organizationId, integrationId, userId }: CommentViewer,
    channel: CommentChannel,
    change: HandlingChange
  ) {
    const { generation, handled } = change;
    const { changed, skipped, version } = await this.locked(
      organizationId,
      integrationId,
      async (tx) => {
        const allowed = await this.manageableArchive(
          tx,
          { organizationId, integrationId, userId },
          channel,
          generation
        );
        if (!allowed) throw new ForbiddenException();
        const record = async (count: number, skipped: number) => {
          if (count && handled) await clearHandledAlerts(tx, generation);
          const archive = count
            ? await tx.socialCommentArchive.update({
                where: { generation },
                data: { version: { increment: 1 } },
                select: { version: true },
              })
            : undefined;
          return {
            changed: count,
            skipped,
            version: archive?.version,
          };
        };
        if ('allMatching' in change) {
          if (allowed.coveredPosts.length) throw new ForbiddenException();
          const { query, view, post, excludedIds } = change;
          const now = new Date();
          const count = await tx.$executeRaw`
            ${matchingDiscussions(allowed, query, view, post)}
            UPDATE "SocialComment" AS c
            SET handled = ${handled}, "handlingChangedBy" = ${userId},
              "handlingChangedAt" = ${now}, "unhandledSince" = ${
            handled ? null : now
          }
            FROM matches m JOIN "SocialCommentPost" p ON p.id = m."socialPostId"
            WHERE c.generation = ${generation} AND c."organizationId" = ${organizationId}
              AND c."integrationId" = ${integrationId} AND c."platformCommentId" = m.id
              AND c."socialPostId" = p.id AND p.access = 'owner'
              AND c.handled <> ${handled}
              ${
                excludedIds.length
                  ? Prisma.sql`AND m.id NOT IN (${Prisma.join(excludedIds)})`
                  : Prisma.empty
              }
          `;
          return record(count, 0);
        }
        const items = 'items' in change ? change.items : [change];
        const seen = new Map(
          items.map((item) => [
            item.discussionId,
            item.lastSeenVisitorCommentId,
          ])
        );
        const where = {
          generation,
          integrationId,
          organizationId,
          ...(allowed.coveredPosts.length && {
            platformPostId: { in: allowed.coveredPosts },
          }),
          platformCommentId: { in: [...seen.keys()] },
          parentId: null,
          withdrawnAt: null,
          post: { withdrawnAt: null, access: 'owner' },
        };
        const roots = await tx.socialComment.findMany({ where });
        if (!roots.length && 'discussionId' in change)
          throw new ForbiddenException();
        const pending = roots.filter((root) => root.handled !== handled);
        const empty = handled
          ? await confirmedEmpty(tx, generation, pending)
          : undefined;
        const eligible = pending.flatMap(({ platformCommentId }) => {
          const expected = seen.get(platformCommentId);
          if (
            handled &&
            (expected === undefined ||
              (expected === null && !empty?.has(platformCommentId)))
          )
            return [];
          return [
            {
              platformCommentId,
              latestVisitorCommentId: handled ? expected : undefined,
            },
          ];
        });
        const candidates = seen.size - roots.length + pending.length;
        if (!eligible.length) return record(0, candidates);
        const now = new Date();
        const { count } = await tx.socialComment.updateMany({
          where: { ...where, handled: !handled, OR: eligible },
          data: {
            handled,
            handlingChangedBy: userId,
            handlingChangedAt: now,
            unhandledSince: handled ? null : now,
          },
        });
        return record(count, candidates - count);
      }
    );
    if (version) publishCommentChange(integrationId, version);
    return { changed, skipped };
  }

  async target(archive: SocialCommentArchive, id: string, quote = false) {
    const [result] = await this.db.$queryRaw<
      (SavedComment & { filtered: boolean })[]
    >`
      SELECT c.*,
        NOT (${visibleMessage(archive, undefined)} AND ${visibleRoot(
      archive,
      undefined
    )}) AS filtered
      ${interactionScope(archive)}
        AND c."platformCommentId"=${id}`;
    if (!result || result.filtered) return { rows: [], filtered: !!result };
    return {
      rows: [
        {
          id,
          postId: result.platformPostId,
          rootId: result.rootId,
          ...(quote && { quote: savedMessage(result) }),
        },
      ],
      filtered: false,
    };
  }

  async history(
    archive: SocialCommentArchive,
    commenter: string,
    after?: CommentPosition,
    visibility?: CommentQuery['visibility']
  ) {
    const rows = await this.db.$queryRaw<
      (Omit<Interaction, 'publishedAt'> &
        CommentPosition & { publishedAt: Date | null })[]
    >`
      WITH results AS (
        SELECT c."platformCommentId" AS id, c."rootId", c."platformPostId" AS "postId",
          COALESCE(NULLIF(p.title,''), NULLIF(p.caption,''), p."platformPostId") AS post,
          c.text, c."publishedAt"
        ${interactionScope(archive)}
          AND c."authorId"=${commenter} AND c.ownership='visitor'
          AND ${visibleMessage(archive, visibility)} AND ${visibleRoot(
      archive,
      visibility
    )}
      )
      ${historyPage(after)}`;
    return {
      positions: rows,
      rows: rows.map(({ id, rootId, postId, post, text, publishedAt }) => ({
        id,
        rootId,
        postId,
        post,
        text: text ?? undefined,
        publishedAt: publishedAt?.toISOString(),
      })),
    };
  }

  async hasHiddenRoots(generation: string, platformPostId: string) {
    const root = await this.db.socialComment.findFirst({
      where: {
        generation,
        platformPostId,
        parentId: null,
        withdrawnAt: null,
        visibility: 'hidden',
        post: { withdrawnAt: null },
      },
      select: { id: true },
    });
    return !!root;
  }

  async discussionOrder(
    archive: SocialCommentArchive,
    query: CommentQuery,
    post?: string
  ) {
    const rows = await this.db.$queryRaw<{ id: string }[]>(
      orderedDiscussionIds(archive, query, post)
    );
    return rows.map(({ id }) => id);
  }

  async discussions(
    archive: SocialCommentArchive,
    after?: CommentPosition,
    query: CommentQuery = {},
    postId?: string
  ): Promise<{
    rows: Discussion[];
    positions: CommentPosition[];
    total?: number;
    selectableTotal?: number;
  }> {
    const { generation, manage, coveredPosts } = archive;
    if (postId && coveredPosts.length && !coveredPosts.includes(postId))
      throw new ForbiddenException();
    if (postId && !archive.importedAt)
      await prioritizeDiscussion(this.db, generation, postId, null, 'viewed');
    const page = await this.db.$queryRaw<DiscussionMatch[]>(
      discussionPage(archive, query, after, postId)
    );
    const total = coveredPosts.length ? undefined : page[0]?.total ?? 0;
    if (!page.length) return { rows: [], total, positions: [] };
    const roots = await this.db.socialComment.findMany({
      where: {
        generation,
        platformCommentId: { in: page.map((row) => row.id) },
        withdrawnAt: null,
        post: { withdrawnAt: null },
      },
      include: { post: true },
    });
    const rows = page.flatMap((item) =>
      roots.filter((row) => row.platformCommentId === item.id)
    );
    if (!rows.length) return { rows: [], total, positions: [] };
    const excerpts = await this.excerpts(archive, page, query.visibility);
    await this.linkReceipts(
      archive,
      rows.map((row) => row.post)
    );
    const empty = await confirmedEmpty(this.db, generation, rows);
    const counts = await this.commentCounts(
      rows.map((row) => row.post),
      archive
    );
    // Bound reply fanout per root, without loading a busy post's history
    // or sending one database request per discussion.
    const replies = await this.db.$queryRaw<
      (SavedComment & { total: number })[]
    >`
      SELECT * FROM (
        SELECT c.*, ${blockedAuthor(
          archive,
          'c'
        )} AS blocked, (COUNT(*) OVER (PARTITION BY c."rootId"))::int AS total, ROW_NUMBER() OVER (
          PARTITION BY c."rootId" ORDER BY
          ${
            postId
              ? Prisma.sql`(c."parentId" = c."rootId") DESC,`
              : Prisma.empty
          }
          c."publishedAt",c."platformCommentId"
        ) AS position FROM "SocialComment" c
        WHERE c.generation = ${generation} AND c."withdrawnAt" IS NULL
          AND c."parentId" IS NOT NULL
          AND ${visibleMessage(archive, query.visibility)}
          AND c."rootId" IN (${Prisma.join(
            rows.map((row) => row.platformCommentId)
          )})
       ) entries WHERE position <= ${postId ? 2 : 21} ORDER BY position`;
    return {
      total,
      positions: page,
      selectableTotal:
        total === undefined ? undefined : page[0].selectableTotal,
      rows: rows.map((row) => {
        const result = page.find((item) => item.id === row.platformCommentId)!;

        return {
          lastActivityAt: result.lastActivityAt?.toISOString(),
          replyStatus: result.replyStatus,
          needsReply: result.needsReply,
          waitingSince: result.needsReply
            ? result.waitingSince?.toISOString()
            : undefined,
          match: result.matchId ? excerpts.get(result.matchId) : undefined,
          id: row.platformCommentId,
          root: savedMessage({ ...row, blocked: result.blocked }),
          handling: {
            generation,
            canManage: manage && row.post.access === 'owner',
            handled: row.handled,
            changedBy: row.handlingChangedBy,
            changedAt: row.handlingChangedAt?.toISOString() ?? null,
            unhandledSince: row.unhandledSince?.toISOString() ?? null,
            lastSeenVisitorCommentId:
              row.latestVisitorCommentId ??
              (empty.has(row.platformCommentId) ? null : undefined),
          },
          post: {
            ...savedPost(row.post),
            ...(result.muted && { muted: true }),
            ...counts.get(row.socialPostId),
          },
          visibleReplyCount:
            postId && row.repliesComplete
              ? replies.find((reply) => reply.rootId === row.platformCommentId)
                  ?.total ?? 0
              : undefined,
          replies:
            row.post.providerIdentifier === 'tiktok-business' &&
            row.visibility === 'hidden'
              ? []
              : replies
                  .filter(
                    (reply) =>
                      reply.rootId === row.platformCommentId &&
                      reply.socialPostId === row.socialPostId
                  )
                  .map(savedMessage),
          repliesComplete: row.repliesComplete ?? undefined,
          replyCursor: null,
        };
      }),
    };
  }

  async replies(
    archive: SocialCommentArchive,
    rootId: string,
    after: string,
    preview?: string,
    visibility?: CommentQuery['visibility']
  ) {
    const { generation, integrationId, importedAt, coveredPosts } = archive;
    const blocks =
      archive.providerIdentifier === 'facebook'
        ? (
            await this.db.socialCommentBlock.findMany({
              where: { integrationId, internalId: archive.internalId },
              select: { authorId: true },
            })
          ).map((row) => row.authorId)
        : [];
    const allowed = {
      OR: [{ authorId: null }, { authorId: { notIn: blocks } }],
    };
    const root = await this.db.socialComment.findFirst({
      where: {
        generation,
        ...(!visibility && allowed),
        ...(coveredPosts.length && { platformPostId: { in: coveredPosts } }),
        platformCommentId: rootId,
        visibility: visibility ? undefined : { not: 'hidden' },
        NOT: {
          post: { providerIdentifier: 'tiktok-business' },
          visibility: 'hidden',
        },
        parentId: null,
        withdrawnAt: null,
        post: { withdrawnAt: null },
      },
      select: { socialPostId: true, platformPostId: true },
    });
    if (!root) throw new ForbiddenException();
    if (!importedAt)
      await prioritizeDiscussion(
        this.db,
        generation,
        root.platformPostId,
        rootId,
        'viewed'
      );
    const replies = await this.db.socialComment.findMany({
      where: {
        generation,
        socialPostId: root.socialPostId,
        withdrawnAt: null,
        rootId,
        ...(!visibility && { ...allowed, visibility: { not: 'hidden' } }),
        ...(visibility === 'hidden' && { visibility: 'hidden' }),
        ...(visibility === 'blocked' && { authorId: { in: blocks } }),
        ...(preview && {
          platformCommentId: { not: preview },
        }),
        parentId: { not: null },
      },
      take: preview ? 11 : 21,
      ...(after && {
        skip: 1,
        cursor: {
          integrationId_platformCommentId: {
            integrationId,
            platformCommentId: after,
          },
        },
      }),
      orderBy: [{ publishedAt: 'asc' }, { platformCommentId: 'asc' }],
    });
    return replies.map((row) =>
      savedMessage({
        ...row,
        blocked: !!row.authorId && blocks.includes(row.authorId),
      })
    );
  }

  async identityRetryAt(check: IdentityCheck) {
    const quota = await this.db.socialCommentQuota.findUnique({
      where: { key: identityQuotaKey(check) },
      select: { retryAt: true },
    });
    return quota?.retryAt?.getTime();
  }

  async saveAppScopedId(
    channel: CommentChannel,
    appScopedId: string,
    check?: IdentityCheck
  ) {
    if (channel.providerIdentifier !== 'instagram-standalone') return null;
    const where = binding(channel);
    const { count } = await this.db.integration.updateMany({
      where: {
        ...where,
        ...(appScopedId === NO_APP_SCOPED_ID && { appScopedId: null }),
      },
      data: { appScopedId },
    });
    if (count) {
      if (check)
        await this.db.socialCommentQuota.deleteMany({
          where: { key: identityQuotaKey(check) },
        });
      return appScopedId;
    }
    // A concurrent probe may have already saved the ID. Only reuse it if
    // the original binding is still active.
    const winner = await this.db.integration.findFirst({
      where,
      select: { appScopedId: true },
    });
    return winner?.appScopedId ?? null;
  }

  async connection(
    id: string,
    credentialRevision: string | null,
    work?:
      | { previousMentionAttempts: number }
      | { subscriptionAttempts: number }
  ) {
    return readCommentChannel(
      this.db,
      this.encryption,
      { id, credentialRevision },
      work
    );
  }

  // Check the requested inbox before opening either a live or saved view.
  // TikTok caption mentions can be enabled independently of comments.
  async channel(
    { organizationId, integrationId, userId }: CommentViewer,
    resource: 'comments' | 'mentions' = 'comments'
  ) {
    if (!organizationId || !integrationId || !userId)
      throw new ForbiddenException();
    const channel = await readCommentChannel(this.db, this.encryption, {
      id: integrationId,
      organizationId,
      organization: accessibleOrganization(userId),
    });
    if (!channel) throw new ForbiddenException();
    if (
      resource === 'mentions' &&
      channel.providerIdentifier === 'tiktok-business'
    ) {
      if (!tiktokMentionsEnabled())
        throw new PreconditionFailedException({ reason: 'disabled' });
    } else if (!commentIntakeEnabled(channel.providerIdentifier)) {
      throw new ForbiddenException();
    }
    return channel;
  }
}
