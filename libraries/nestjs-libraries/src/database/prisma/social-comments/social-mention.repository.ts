import {
  denialReason,
  resetCommentAccess,
  withdrawMentions,
} from './access-denial';
import {
  tiktokMentionsEnabled,
  tiktokCommentsEnabled,
  commentIntakeEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import type { TikTokSubscription } from '@gitroom/nestjs-libraries/integrations/social/tiktok.subscription';
import { recheckInbox } from '../direct-messages/inbox.signals';
import { publishCommentChange } from './comment.events';
import { mentionReference } from './mention.reference';
import { commentCursor } from './cursor';
import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { type SocialCommentArchive, Prisma } from '@prisma/client';
import type {
  MentionFilters,
  MentionHandling,
  MentionScope,
  SocialMention,
} from '@gitroom/helpers/utils/social-mentions';
import { PrismaService } from '../prisma.service';
import {
  accessibleOrganization,
  active,
  binding,
  type CommentChannel,
} from './social-comment.repository';

export type MentionEvent = {
  accountId: string;
  postId: string;
  commentId: string;
  type: SocialMention['type'];
  author?: string;
  authorId?: string;
  text?: string;
  permalink?: string;
  media?: SocialMention['media'];
  publishedAt?: Date;
  occurredAt?: Date;
  edit?: boolean;
  withdrawn?: boolean;
  replyEligible: boolean;
  responses?: {
    id: string;
    author?: string;
    text?: string;
    publishedAt?: Date;
    hidden?: boolean;
  }[];
};

type Target = {
  type: string;
  postId: string;
  commentId: string;
  unknownVisitor?: boolean;
};

export function liveTarget(channel: CommentChannel, id: string) {
  return commentCursor<Target>(
    channel,
    channel.providerIdentifier === 'tiktok-business'
      ? 'tiktok-mention'
      : 'meta-mention'
  ).decode(id);
}
function actionKey({ type, postId, commentId }: Target) {
  return createHash('sha256')
    .update(JSON.stringify([type, postId, commentId]))
    .digest('hex');
}

function reactionKey(target: Target) {
  // A tag and caption can point at the very same media like.
  return actionKey({ ...target, type: target.commentId ? 'comment' : 'media' });
}

function visitor(row: {
  type: string;
  commentId: string;
  postId: string;
  author?: string | null;
  authorId?: string | null;
}) {
  if (row.type !== 'comment') return row.commentId ? undefined : null;
  return row.commentId &&
    row.postId !== row.commentId &&
    (row.authorId || row.author?.trim())
    ? row.commentId
    : undefined;
}

export function savedMentionsEnabled(archive: SocialCommentArchive) {
  return archive.providerIdentifier === 'tiktok-business'
    ? tiktokMentionsEnabled() &&
        !!process.env.TIKTOK_BUSINESS_CLIENT_ID &&
        archive.mentionAppId === process.env.TIKTOK_BUSINESS_CLIENT_ID
    : commentIntakeEnabled(archive.providerIdentifier);
}

function current(channel: CommentChannel, generation?: string) {
  return {
    generation,
    mentionSubscribed: true,
    mentionRevision: channel.credentialRevision,
    mentionScopes: channel.scopes,
    integration: { ...binding(channel), refreshNeeded: false },
  };
}

function complete(
  channel: CommentChannel,
  filters: MentionFilters,
  coveredPosts?: string[]
) {
  if (coveredPosts?.length) return false;
  return (
    !channel.providerIdentifier.startsWith('instagram') ||
    filters.reply === 'yes' ||
    filters.type === 'caption' ||
    filters.type === 'comment'
  );
}

function matching(
  channel: CommentChannel,
  generation: string,
  manage: boolean,
  filters: MentionFilters,
  comments: boolean,
  coveredPosts?: string[]
): Prisma.SocialMentionWhereInput {
  const q = filters.q?.trim();
  const match = {
    contains: q?.replace(/[\\_%]/g, '\\$&'),
    mode: 'insensitive',
  } as const;
  return {
    generation,
    archive: {
      ...current(channel, generation),
      ...(coveredPosts && {
        mentionCoveredPosts: { equals: coveredPosts },
        // A previously wider subscription can still serve captions.
        mentionComments: tiktokCommentsEnabled() ? comments : undefined,
        mentionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
      }),
    },
    postId: coveredPosts?.length ? { in: coveredPosts } : undefined,
    withdrawnAt: null,
    type: comments ? filters.type : 'caption',
    ...(channel.providerIdentifier === 'tiktok-business' && {
      text: { not: null },
    }),
    handled: filters.handling ? filters.handling === 'handled' : undefined,
    publishedAt: { gte: filters.from, lte: filters.to },
    ...(filters.reply &&
      (manage
        ? { replyEligible: filters.reply === 'yes' }
        : filters.reply === 'yes'
        ? { id: { in: [] } }
        : {})),
    ...(q && {
      OR: [
        { text: match },
        { author: match },
        {
          responses: { some: { OR: [{ text: match }, { author: match }] } },
        },
      ],
    }),
  };
}

@Injectable()
export class SocialMentionRepository {
  constructor(private readonly db: PrismaService) {}

  async revoke(channel: CommentChannel, error: unknown, generation?: string) {
    const denied = channel.refreshNeeded ? undefined : denialReason(error);
    const { count } = await this.db.socialCommentArchive.updateMany({
      where: {
        generation,
        integrationId: channel.id,
        integration: binding(channel),
      },
      data: {
        ...withdrawMentions(channel, denied),
        ...(denied === 'expired' && {
          credentialRevision: channel.credentialRevision,
          scopes: channel.scopes,
          actions: { denied },
          ...resetCommentAccess(),
        }),
      },
    });
    if (count) recheckInbox({ integrationId: channel.id });
  }

  // Keep the exact verified coverage on an inconclusive lookup. A successful
  // access probe can still narrow the granted scopes during the outage.
  async retainTikTokSubscription(
    channel: CommentChannel,
    generation: string,
    manage: boolean,
    comments: boolean
  ) {
    const [saved] = await this.db.socialCommentArchive.updateManyAndReturn({
      where: {
        ...current(channel, generation),
        mentionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
      },
      data: { mentionManage: manage, mentionComments: comments },
      select: { mentionCoveredPosts: true },
    });
    return saved?.mentionCoveredPosts;
  }

  async tiktokSubscription(
    channel: CommentChannel,
    generation: string,
    subscription: TikTokSubscription | false,
    manage: boolean,
    comments: boolean
  ) {
    const changes = await this.db.$transaction(async (tx) => {
      const { count } = await tx.socialCommentArchive.updateMany({
        where: { generation, integration: binding(channel) },
        data: {
          mentionRevision: channel.credentialRevision,
          mentionScopes: channel.scopes,
          mentionReactions: Prisma.DbNull,
          mentionManage: manage,
          mentionSubscribed: !!subscription && subscription.ready,
          mentionComments: comments,
          mentionAppId: subscription
            ? subscription.appId
            : process.env.TIKTOK_BUSINESS_CLIENT_ID ?? null,
          mentionCoveredPosts: subscription ? subscription.coveredPosts : [],
        },
      });
      if (!count) throw new ForbiddenException();
      if (!subscription) return [];
      const { appId, eventType, callbackUrl, coveredPosts } = subscription;
      await tx.tikTokAppSubscription.upsert({
        where: { appId_eventType: { appId, eventType } },
        create: { appId, eventType, callbackUrl, coveredPosts },
        update: { callbackUrl, coveredPosts },
      });
      return tx.socialCommentArchive.updateManyAndReturn({
        where: {
          mentionAppId: appId,
          mentionSubscribed: true,
          ...(subscription.ready && {
            NOT: { mentionCoveredPosts: { equals: coveredPosts } },
          }),
        },
        data: {
          mentionSubscribed: subscription.ready,
          mentionCoveredPosts: coveredPosts,
          mentionVersion: { increment: 1 },
        },
        select: { integrationId: true },
      });
    });
    for (const row of changes) recheckInbox(row);
  }

  async subscription(
    channel: CommentChannel,
    generation: string,
    enabled: boolean,
    manage = false,
    needsManagementConsent = false,
    reactions: Pick<MentionScope, 'like' | 'unlike'> = {}
  ) {
    const { count } = await this.db.socialCommentArchive.updateMany({
      where: { generation, integration: binding(channel) },
      data: {
        mentionManage: manage,
        mentionNeedsManagementConsent: needsManagementConsent,
        mentionReactions: reactions,
        mentionSubscribed: enabled,
        mentionRevision: channel.credentialRevision,
        mentionScopes: channel.scopes,
      },
    });
    if (!count) throw new ForbiddenException();
  }

  savedSession(channel: CommentChannel, generation?: string) {
    return this.db.socialCommentArchive.findFirst({
      where: {
        ...current(channel, generation),
        integrationId: channel.id,
        organizationId: channel.organizationId,
        providerIdentifier: channel.providerIdentifier,
        internalId: channel.internalId,
        // Only a verified subscription can satisfy a generation-bound read.
        // A completed on-demand check also stores its action grants (Meta)
        // or the app binding (TikTok). A comment-only claim has neither.
        ...(generation === undefined && {
          mentionSubscribed: undefined,
          OR: [
            { mentionSubscribed: true },
            channel.providerIdentifier === 'tiktok-business'
              ? { mentionAppId: { not: null } }
              : { mentionReactions: { not: Prisma.DbNull } },
          ],
        }),
      },
    });
  }

  targets(providerIdentifier: string, internalId: string) {
    return this.db.socialCommentArchive.findMany({
      where: {
        providerIdentifier,
        internalId,
        mentionSubscribed: true,
        integration: {
          ...active,
          providerIdentifier,
          internalId,
          refreshNeeded: false,
        },
      },
    });
  }

  private due(
    comments: boolean,
    group?: string[]
  ): Prisma.SocialCommentArchiveWhereInput | undefined {
    const providers: Prisma.SocialCommentArchiveWhereInput[] = [];
    if (
      !comments &&
      commentIntakeEnabled('facebook') &&
      (!group || group.includes('facebook'))
    )
      providers.push({ providerIdentifier: 'facebook' });
    if (
      tiktokMentionsEnabled() &&
      process.env.TIKTOK_BUSINESS_CLIENT_ID &&
      (!group || group.includes('tiktok-business')) &&
      (!comments || tiktokCommentsEnabled())
    )
      providers.push({
        providerIdentifier: 'tiktok-business',
        mentionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
      });
    // An empty nested OR can be dropped from the Prisma predicate. An
    // ineligible resource must never claim an existing subscription.
    if (!providers.length) return;
    return {
      AND: [{ OR: providers }],
      ...(comments
        ? {
            mentionComments: true,
            mentionCommentComplete: false,
            mentionCommentAttempts: { lt: 4 },
            OR: [
              { mentionCommentRetryAt: null },
              { mentionCommentRetryAt: { lte: new Date() } },
            ],
          }
        : {
            mentionComplete: false,
            mentionAttempts: { lt: 4 },
            OR: [
              { mentionRetryAt: null },
              { mentionRetryAt: { lte: new Date() } },
            ],
          }),
      mentionSubscribed: true,
      integration: { ...active, refreshNeeded: false },
    };
  }

  async pending(cursor: string | null, group?: string[]) {
    const due = [this.due(true, group), this.due(false, group)].filter(
      (filter): filter is Prisma.SocialCommentArchiveWhereInput => !!filter
    );
    if (!due.length) return [];
    return this.db.socialCommentArchive.findMany({
      where: {
        OR: due,
        integrationId: cursor ? { gt: cursor } : undefined,
      },
      select: { integrationId: true, generation: true, organizationId: true },
      orderBy: { integrationId: 'asc' },
      take: 50,
    });
  }

  async claim(generation: string) {
    const comments = this.due(true);
    if (comments) {
      const [comment] = await this.db.socialCommentArchive.updateManyAndReturn({
        where: { ...comments, generation },
        data: {
          mentionCommentLease: randomUUID(),
          mentionCommentRetryAt: new Date(Date.now() + 120000),
          mentionCommentAttempts: { increment: 1 },
        },
      });
      if (comment) return { ...comment, importComments: true };
    }
    const posts = this.due(false);
    if (!posts) return;
    const [target] = await this.db.socialCommentArchive.updateManyAndReturn({
      where: { ...posts, generation },
      data: {
        mentionLease: randomUUID(),
        mentionRetryAt: new Date(Date.now() + 120000),
        mentionAttempts: { increment: 1 },
      },
    });
    return target && { ...target, importComments: false };
  }

  release(
    target: SocialCommentArchive & { importComments: boolean },
    cursor: string | null | undefined,
    reset?: number,
    sent = true
  ) {
    // Undefined retries the same page (a coalesced wait used no attempt).
    // Only a successful page with a null cursor completes this resource.
    const { generation, mentionLease, mentionRevision, mentionScopes } = target;
    if (target.importComments) {
      return this.db.socialCommentArchive.updateMany({
        where: {
          generation,
          mentionCommentLease: target.mentionCommentLease,
          mentionRevision,
          mentionScopes,
        },
        data: {
          mentionCommentLease: null,
          ...(cursor === undefined
            ? {
                mentionCommentRetryAt: new Date(
                  reset ||
                    Date.now() +
                      60000 *
                        2 ** Math.min(2, target.mentionCommentAttempts - 1)
                ),
                ...(!sent && { mentionCommentAttempts: { decrement: 1 } }),
              }
            : {
                mentionCommentRetryAt: null,
                mentionCommentAttempts: 0,
                mentionCommentCursor: cursor === null ? null : Number(cursor),
                mentionCommentComplete: cursor === null,
              }),
        },
      });
    }
    return this.db.socialCommentArchive.updateMany({
      where: { generation, mentionLease, mentionRevision, mentionScopes },
      data: {
        mentionLease: null,
        ...(cursor === undefined
          ? {
              mentionRetryAt: new Date(
                reset ||
                  Date.now() +
                    60000 * 2 ** Math.min(2, target.mentionAttempts - 1)
              ),
              ...(!sent && { mentionAttempts: { decrement: 1 } }),
            }
          : {
              mentionRetryAt: null,
              mentionAttempts: 0,
              mentionCursor: cursor,
              mentionComplete: cursor === null,
            }),
      },
    });
  }

  async seen(target: SocialCommentArchive, event: MentionEvent) {
    const { type, postId, commentId } = event;
    const prior = await this.db.socialMention.findUnique({
      where: {
        generation_type_postId_commentId: {
          generation: target.generation,
          type,
          postId,
          commentId,
        },
      },
      select: { withdrawnAt: true, occurredAt: true, text: true },
    });
    return (
      prior &&
      (prior.withdrawnAt ||
        (!event.withdrawn &&
          target.providerIdentifier === 'tiktok-business' &&
          prior.text &&
          !event.edit &&
          !event.text) ||
        (!event.withdrawn &&
          (prior.text || target.providerIdentifier === 'tiktok-business') &&
          (!event.occurredAt ||
            (prior.occurredAt && event.occurredAt <= prior.occurredAt))))
    );
  }

  async merge(
    channel: CommentChannel,
    target: SocialCommentArchive,
    event: MentionEvent
  ) {
    if (
      target.replayCutoff &&
      (target.providerIdentifier !== 'tiktok-business' || event.occurredAt) &&
      (!event.occurredAt || event.occurredAt <= target.replayCutoff)
    )
      return;
    const { generation } = target;
    const tiktok = target.providerIdentifier === 'tiktok-business';
    if (
      tiktok &&
      ((target.mentionCoveredPosts.length &&
        !target.mentionCoveredPosts.includes(event.postId)) ||
        (event.type === 'comment' &&
          (!target.mentionComments || !tiktokCommentsEnabled())) ||
        !tiktokMentionsEnabled())
    )
      return;
    const { type, postId, commentId, occurredAt, withdrawn } = event;
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${channel.id} FOR UPDATE`;
      if (
        !(await tx.socialCommentArchive.count({
          where: {
            ...current(channel, generation),
            ...(tiktok && {
              mentionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
              mentionCoveredPosts: { equals: target.mentionCoveredPosts },
              ...(event.type === 'comment' && { mentionComments: true }),
            }),
          },
        }))
      )
        return;
      const identity = { generation, type, postId, commentId };
      const where = { generation_type_postId_commentId: identity };
      if (
        tiktok &&
        !withdrawn &&
        (await tx.socialMention.count({
          where: {
            generation,
            postId,
            type: 'caption',
            withdrawnAt: { not: null },
          },
        }))
      )
        return;
      const prior = await tx.socialMention.findUnique({ where });
      if (
        prior?.withdrawnAt ||
        (!withdrawn &&
          prior?.occurredAt &&
          occurredAt &&
          occurredAt < prior.occurredAt)
      )
        return;
      // Imported tags can add missing context, never replace newer event content.
      const supplement = prior && !occurredAt && !withdrawn;
      const data = withdrawn
        ? {
            withdrawnAt: new Date(),
            author: null,
            authorId: null,
            text: null,
            permalink: null,
            replyEligible: false,
            media: [],
          }
        : {
            author: event.author,
            authorId: event.authorId,
            text: event.text,
            permalink: event.permalink,
            media: event.media as Prisma.InputJsonValue | undefined,
            replyEligible: event.replyEligible,
            occurredAt,
          };
      const { id: mentionId } = await tx.socialMention.upsert({
        where,
        create: {
          ...identity,
          ...data,
          publishedAt: event.publishedAt ?? occurredAt ?? new Date(),
        },
        update: supplement
          ? {
              author: prior.author ?? event.author,
              authorId: prior.authorId ?? event.authorId,
              text: prior.text ?? event.text,
              ...(!prior.text &&
                event.text && {
                  publishedAt: event.publishedAt,
                  replyEligible: event.replyEligible,
                }),
              permalink: prior.permalink ?? event.permalink,
              media: prior.media ? undefined : event.media,
            }
          : data,
      });
      if (withdrawn) {
        if (tiktok) {
          await tx.socialMention.updateMany({
            where: { generation, postId },
            data,
          });
          await tx.socialMentionResponse.deleteMany({
            where: { mention: { generation, postId } },
          });
        } else
          await tx.socialMentionResponse.deleteMany({ where: { mentionId } });
      } else
        for (const item of event.responses ?? []) {
          const { id, text, author, publishedAt } = item;
          const where = { mentionId_id: { mentionId, id } };
          if (item.hidden)
            await tx.socialMentionResponse.deleteMany({
              where: { mentionId, id },
            });
          else if (text)
            await tx.socialMentionResponse.upsert({
              where,
              create: { mentionId, id, text, author, publishedAt },
              update: { text, author, publishedAt },
            });
        }
      return tx.socialCommentArchive.update({
        where: { generation },
        data: { mentionVersion: { increment: 1 } },
        select: { mentionVersion: true },
      });
    });
    if (result) publishCommentChange(channel.id, result.mentionVersion);
  }

  async isCommentTarget(channel: CommentChannel, id: string) {
    if (mentionReference(id).kind === 'live')
      return !!liveTarget(channel, id).commentId;
    return !!(await this.db.socialMention.count({
      where: {
        id,
        type: 'comment',
        archive: { integration: binding(channel) },
      },
    }));
  }

  target(channel: CommentChannel, generation: string, id: string) {
    return this.db.socialMention.findFirst({
      where: { id, archive: current(channel, generation), withdrawnAt: null },
    });
  }

  // Only signed echoes from this channel carry a platform timestamp here.
  // A stored manual receipt with identical text has no such evidence.
  async deliveredReply(
    channel: CommentChannel,
    generation: string,
    mentionId: string,
    text: string,
    startedAt: Date
  ) {
    const matches = await this.db.socialMentionResponse.findMany({
      where: {
        mentionId,
        text,
        mention: { archive: current(channel, generation), withdrawnAt: null },
        publishedAt: {
          gte: new Date(Math.floor(+startedAt / 1000) * 1000),
          lte: new Date(+startedAt + 15000),
        },
      },
      select: { id: true },
      take: 2,
    });
    if (matches.length === 1) return matches[0].id;
  }

  async recordReply(
    channel: CommentChannel,
    generation: string,
    mentionId: string,
    id: string,
    text: string
  ) {
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${channel.id} FOR UPDATE`;
      const visible = await tx.socialMention.count({
        where: {
          id: mentionId,
          archive: current(channel, generation),
          withdrawnAt: null,
        },
      });
      if (!visible) return;
      await tx.socialMentionResponse.upsert({
        where: { mentionId_id: { mentionId, id } },
        create: {
          id,
          mentionId,
          text,
          author: channel.profile,
          publishedAt: null,
        },
        update: {},
      });
      return tx.socialCommentArchive.update({
        where: { generation },
        data: { mentionVersion: { increment: 1 } },
        select: { mentionVersion: true },
      });
    });
    if (result) publishCommentChange(channel.id, result.mentionVersion);
  }

  async react(
    channel: CommentChannel,
    generation: string,
    target: Target,
    liked: boolean
  ) {
    const identity = { generation, target: reactionKey(target) };
    const result = await this.db.$transaction(async (tx) => {
      const [updated] = await tx.socialCommentArchive.updateManyAndReturn({
        where: {
          generation,
          integration: binding(channel),
          mentionManage: true,
        },
        data: { mentionVersion: { increment: 1 } },
        select: { mentionVersion: true },
      });
      if (!updated) throw new ForbiddenException();
      await tx.socialMentionAction.upsert({
        where: { generation_target: identity },
        create: { ...identity, liked },
        update: { liked },
      });
      return updated;
    });
    publishCommentChange(channel.id, result.mentionVersion);
  }

  private async reactions(
    generation: string,
    targets: Target[],
    rows: SocialMention[]
  ) {
    const keys = targets.map(reactionKey);
    const actions = await this.db.socialMentionAction.findMany({
      where: { generation, target: { in: keys }, liked: { not: null } },
    });
    const liked = new Map(actions.map((a) => [a.target, a.liked]));
    rows.forEach(
      (row, index) => (row.liked = liked.get(keys[index]) ?? undefined)
    );
  }

  async attachActions(
    channel: CommentChannel,
    generation: string,
    rows: SocialMention[]
  ) {
    const targets = rows.map((row) => liveTarget(channel, row.id));
    if (channel.providerIdentifier === 'instagram')
      await this.reactions(generation, targets, rows);
    const actions = await this.db.socialMentionAction.findMany({
      where: { generation, target: { in: targets.map(actionKey) } },
    });
    const handled = new Set(
      actions.filter((a) => a.handled).map((a) => a.target)
    );
    rows.forEach((row, index) => {
      const target = targets[index];
      row.handled = handled.has(actionKey(target));
      row.lastSeenVisitorCommentId =
        target.type === 'comment'
          ? target.unknownVisitor
            ? undefined
            : target.commentId
          : null;
    });
  }

  async order(
    channel: CommentChannel,
    generation: string,
    filters: MentionFilters
  ) {
    const tiktok = channel.providerIdentifier === 'tiktok-business';
    const allowed = await this.db.socialCommentArchive.findFirst({
      where: {
        ...current(channel, generation),
        mentionManage: true,
        managementDenied: false,
      },
    });
    if (
      !allowed ||
      !savedMentionsEnabled(allowed) ||
      (tiktok && !tiktokCommentsEnabled())
    )
      throw new ForbiddenException();
    const where = matching(
      channel,
      generation,
      true,
      filters,
      !tiktok || allowed.mentionComments,
      tiktok ? allowed.mentionCoveredPosts : undefined
    );
    const order = filters.order === 'oldest' ? 'asc' : 'desc';
    const rows = await this.db.socialMention.findMany({
      where,
      select: { id: true },
      orderBy: [{ publishedAt: order }, { id: order }],
    });
    return rows.map((row) => row.id);
  }

  async handle(
    channel: CommentChannel,
    userId: string,
    change: MentionHandling
  ) {
    const { generation, handled } = change;
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${channel.id} FOR UPDATE`;
      const allowed = await tx.socialCommentArchive.findFirst({
        where: {
          ...current(channel, generation),
          mentionSubscribed: undefined,
          integration: {
            ...binding(channel),
            refreshNeeded: false,
            organization: accessibleOrganization(userId),
          },
          mentionManage: true,
          managementDenied: false,
          ...(channel.providerIdentifier === 'tiktok-business' && {
            mentionAppId: process.env.TIKTOK_BUSINESS_CLIENT_ID,
          }),
        },
      });
      if (!allowed) throw new ForbiddenException();
      const tiktok = channel.providerIdentifier === 'tiktok-business';
      // Tags and other signed, on-demand references remain writable without
      // an intake subscription. Stored IDs and all-matching require it.
      const archived =
        'allMatching' in change ||
        change.items.some(
          ({ mentionId }) => mentionReference(mentionId).kind === 'archived'
        );
      if (
        (archived &&
          (!allowed.mentionSubscribed || !savedMentionsEnabled(allowed))) ||
        (tiktok && (!tiktokMentionsEnabled() || !tiktokCommentsEnabled()))
      )
        throw new ForbiddenException();
      const now = new Date();
      const data = {
        handled,
        handledAt: now,
        handledBy: userId,
        unhandledSince: handled ? null : now,
      };
      const report = async (count: number, skipped: number) => {
        const updated = count
          ? await tx.socialCommentArchive.update({
              where: { generation },
              data: { mentionVersion: { increment: 1 } },
              select: { mentionVersion: true },
            })
          : undefined;
        return { changed: count, skipped, version: updated?.mentionVersion };
      };
      // Select all deliberately uses current authorized matches, including
      // arrivals since selection. Manual completion instead compares each
      // captured visitor. Reopening never depends on who last wrote.
      if ('allMatching' in change) {
        const { query, excludedIds } = change;
        if (!complete(channel, query, allowed.mentionCoveredPosts))
          throw new BadRequestException();
        const where = matching(
          channel,
          generation,
          true,
          query,
          !tiktok || allowed.mentionComments,
          tiktok ? allowed.mentionCoveredPosts : undefined
        );
        const { count } = await tx.socialMention.updateMany({
          where: {
            AND: [where, { id: { notIn: excludedIds }, handled: !handled }],
          },
          data,
        });
        return report(count, 0);
      }
      const { items } = change;
      const seen = new Map<string, string | null | undefined>();
      let liveChanged = 0;
      let skipped = 0;
      for (const { mentionId, lastSeenVisitorCommentId } of items) {
        if (mentionReference(mentionId).kind === 'archived') {
          seen.set(mentionId, lastSeenVisitorCommentId);
          continue;
        }
        const target = liveTarget(channel, mentionId);
        if (allowed.mentionSubscribed && target.type !== 'tag')
          throw new BadRequestException();
        if (
          handled &&
          (target.unknownVisitor ||
            lastSeenVisitorCommentId !== (target.commentId || null))
        ) {
          skipped++;
          continue;
        }
        const identity = { generation, target: actionKey(target) };
        const where = { generation_target: identity };
        const prior = await tx.socialMentionAction.findUnique({ where });
        if ((prior?.handled ?? false) === handled) continue;
        await tx.socialMentionAction.upsert({
          where,
          create: { ...identity, ...data },
          update: data,
        });
        liveChanged++;
      }
      const rows = await tx.socialMention.findMany({
        where: {
          generation,
          withdrawnAt: null,
          id: { in: [...seen.keys()] },
          ...(allowed.mentionCoveredPosts.length && {
            postId: { in: allowed.mentionCoveredPosts },
          }),
        },
      });
      const ids = rows
        .filter(
          (row) =>
            !handled ||
            (seen.get(row.id) !== undefined &&
              seen.get(row.id) === visitor(row))
        )
        .map((row) => row.id);
      const { count } = await tx.socialMention.updateMany({
        where: {
          generation,
          id: { in: ids },
          withdrawnAt: null,
          handled: !handled,
        },
        data,
      });
      return report(count + liveChanged, skipped + seen.size - ids.length);
    });
    if (result.version) publishCommentChange(channel.id, result.version);
    return { changed: result.changed, skipped: result.skipped };
  }

  async list(
    channel: CommentChannel,
    generation: string,
    manage: boolean,
    filters: MentionFilters,
    after?: string,
    comments = true,
    coveredPosts?: string[],
    target?: string
  ) {
    const order = filters.order === 'oldest' ? 'asc' : 'desc';
    const where = matching(
      channel,
      generation,
      manage,
      filters,
      comments,
      coveredPosts
    );
    if (target) where.id = target;
    const total =
      !target && complete(channel, filters, coveredPosts)
        ? await this.db.socialMention.count({ where })
        : undefined;
    const records = await this.db.socialMention.findMany({
      where,
      include: {
        responses: { orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }] },
      },
      orderBy: [{ publishedAt: order }, { id: order }],
      take: 21,
      ...(after && { cursor: { id: after }, skip: 1 }),
    });
    const rows = records.slice(0, 20).map(
      (item): SocialMention => ({
        id: item.id,
        type: item.type as SocialMention['type'],
        reference:
          channel.providerIdentifier === 'tiktok-business'
            ? item.id
            : item.postId,
        author: item.author ?? undefined,
        text: item.text ?? undefined,
        permalink: item.permalink ?? undefined,
        publishedAt: item.publishedAt.toISOString(),
        canReply: manage && item.replyEligible,
        handled: item.handled,
        lastSeenVisitorCommentId: visitor(item),
        responses: item.responses.map((r) => ({
          id: r.id,
          text: r.text,
          author: r.author ?? undefined,
          publishedAt: r.publishedAt?.toISOString(),
        })),
        media: Array.isArray(item.media)
          ? (item.media as SocialMention['media'])
          : undefined,
      })
    );
    if (channel.providerIdentifier === 'instagram')
      await this.reactions(generation, records, rows);
    return { rows, total, cursor: records.length > 20 ? rows[19].id : null };
  }
}
