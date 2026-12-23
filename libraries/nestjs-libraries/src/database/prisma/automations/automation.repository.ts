import type {
  CommentAction,
  CommentActionReason,
} from '@gitroom/helpers/utils/social-comments';
import {
  intentKey,
  ruleRestriction,
  type RuleTarget,
} from '../social-comments/private-reply.repository';
import { previouslyErased } from '../direct-messages/deletion.tombstones';
import {
  anonymizedComment,
  erasedCommentKey,
  facebookAlias,
  lockOptOutAccount,
  stopFingerprint,
} from '../direct-messages/deletion.comments';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import {
  type AutomationRun,
  AutomationRunStatus,
  Prisma,
} from '@prisma/client';

// What a commenter wrote, stored safely: postgres text can't hold a NUL, and
// a cut in the middle of an emoji leaves half of it, which the database
// refuses too, so a comment could fail its webhook on every delivery
export const storableText = (value: any, max: number) =>
  Array.from(
    String(value ?? '')
      .replace(/\u0000/g, '')
      .replace(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
        ''
      )
  )
    .slice(0, max)
    .join('');

export const unconfirmedAutomationDelivery =
  'Delivery could not be confirmed. Check the reply or private message on the platform before sending it again.';

// Caller holds the Page locks shared by receipt processing, STOP and erasure.
async function saveFacebookReceipts(
  tx: Prisma.TransactionClient,
  receipts: { accountId: string; senderId: string; recipientId: string }[]
) {
  if (!receipts.length) return;
  const aliases = receipts.map(({ accountId, senderId, recipientId }) =>
    facebookAlias(accountId, senderId, recipientId)
  );
  await tx.automationRecipientAlias.createMany({
    data: aliases,
    skipDuplicates: true,
  });
  // Before provenance tracking STOP wrote the PSID first, then any known
  // comment IDs. Recover only those existing keys on the receipt's Page.
  const rows = await tx.automationOptOut.findMany({
    where: {
      platform: 'facebook',
      OR: receipts.map(({ accountId, senderId, recipientId }) => ({
        accountId,
        senderId: { in: [senderId, recipientId] },
      })),
    },
    select: {
      id: true,
      accountId: true,
      senderId: true,
      sources: { select: { recipient: true } },
    },
  });
  const keys = new Map(
    rows.map((row) => [
      stopFingerprint('facebook', row.accountId, row.senderId),
      row,
    ])
  );
  const sources: Prisma.AutomationOptOutSourceCreateManyInput[] = [];
  for (const { recipient, sender } of aliases) {
    const psid = keys.get(recipient);
    // A sourced key that is only another person's comment alias is not a STOP
    // from this PSID. Never follow it into an unrelated receipt.
    if (
      !psid ||
      (psid.sources.length &&
        !psid.sources.some((source) => source.recipient === recipient))
    )
      continue;
    if (!psid.sources.length) sources.push({ recipient, optOutId: psid.id });
    const comment = keys.get(sender);
    if (comment && sender !== recipient)
      sources.push({ recipient, optOutId: comment.id });
  }
  if (sources.length)
    await tx.automationOptOutSource.createMany({
      data: sources,
      skipDuplicates: true,
    });
}

@Injectable()
export class AutomationRepository {
  constructor(
    private _automation: PrismaRepository<'automation'>,
    private _automationRun: PrismaRepository<'automationRun' | '$transaction'>,
    private _automationOptOut: PrismaRepository<
      'automationOptOut' | 'automationRecipientAlias'
    >,
    private _posts: PrismaRepository<'post'>,
    private _integrations: PrismaRepository<'integration'>
  ) {}

  getAutomations(orgId: string) {
    return this._automation.model.automation.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  getAutomation(orgId: string, id: string) {
    return this._automation.model.automation.findFirst({
      where: {
        id,
        organizationId: orgId,
        deletedAt: null,
      },
    });
  }

  async createOrUpdateAutomation(
    orgId: string,
    values: {
      name: string;
      platform: string;
      data: string;
      channels: string[];
    },
    id?: string,
    // only for a new automation, an edit keeps its status
    activated = true
  ) {
    if (id) {
      const { count } = await this._automation.model.automation.updateMany({
        where: {
          id,
          organizationId: orgId,
          deletedAt: null,
        },
        data: values,
      });
      return count ? { id } : null;
    }

    return this._automation.model.automation.create({
      select: {
        id: true,
      },
      data: {
        ...values,
        activated,
        organizationId: orgId,
      },
    });
  }

  async changeActivation(orgId: string, id: string, status: boolean) {
    const { count } = await this._automation.model.automation.updateMany({
      where: {
        id,
        organizationId: orgId,
        deletedAt: null,
      },
      data: {
        activated: status,
      },
    });
    return count;
  }

  async deleteAutomation(orgId: string, id: string) {
    const { count } = await this._automation.model.automation.updateMany({
      where: {
        id,
        organizationId: orgId,
        deletedAt: null,
      },
      data: {
        deletedAt: new Date(),
      },
    });
    return count;
  }

  // the number of people each automation reached, by status
  runStats(orgId: string, from: Date) {
    return this._automationRun.model.automationRun.groupBy({
      by: ['automationId', 'status'],
      where: {
        organizationId: orgId,
        createdAt: {
          gte: from,
        },
      },
      _count: {
        _all: true,
      },
    });
  }

  countAutomations(orgId: string) {
    return this._automation.model.automation.count({
      where: {
        organizationId: orgId,
        deletedAt: null,
      },
    });
  }

  private quotaUsage(
    orgId: string,
    from: Date
  ): Prisma.AutomationRunWhereInput {
    const used = [
      { status: 'SENT' as const },
      { dispatchingAction: { not: null } },
      { replyId: { not: null } },
      { messageId: { not: null } },
    ];
    return {
      organizationId: orgId,
      OR: [
        { quotaReservedAt: { gte: from }, OR: [{ status: 'QUEUED' }, ...used] },
        // Runs created before reservations were introduced.
        { quotaReservedAt: null, createdAt: { gte: from }, OR: used },
      ],
    };
  }

  countSentRuns(orgId: string, from: Date) {
    return this._automationRun.model.automationRun.count({
      where: this.quotaUsage(orgId, from),
    });
  }

  reserveRun(orgId: string, runId: string, from: Date, limit: number) {
    return this._automationRun.model.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`;
      const run = await tx.automationRun.findFirst({
        where: { id: runId, organizationId: orgId, status: 'QUEUED' },
        select: { quotaReservedAt: true },
      });
      if (!run) return false;
      if (run.quotaReservedAt && run.quotaReservedAt >= from) return true;
      if (
        (await tx.automationRun.count({
          where: this.quotaUsage(orgId, from),
        })) >= limit
      )
        return false;
      await tx.automationRun.update({
        where: { id: runId },
        data: { quotaReservedAt: new Date() },
      });
      return true;
    });
  }

  // the channel's queue lives in the database, the workflow takes the
  // oldest waiting run one at a time
  async nextRun(integrationId: string) {
    return (
      await this._automationRun.model.automationRun.findFirst({
        where: {
          integrationId,
          status: 'QUEUED',
        },
        select: {
          id: true,
        },
        orderBy: {
          createdAt: 'asc',
        },
      })
    )?.id;
  }

  // the channels a webhook delivery belongs to, an account can be connected
  // to more than one organization
  getIntegrationsByInternalId(platforms: string[], internalId: string) {
    return this._integrations.model.integration.findMany({
      where: {
        providerIdentifier: {
          in: platforms,
        },
        internalId,
        deletedAt: null,
        disabled: false,
        // a stale connection (another organization's, left without a token)
        // must not take the comments of the account from a working one
        refreshNeeded: false,
        inBetweenSteps: false,
      },
      select: {
        id: true,
        name: true,
        organizationId: true,
        providerIdentifier: true,
      },
      // an account connected in more than one organization: the oldest
      // connection always comes first
      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  getIntegrationIdsByPlatform(orgId: string, platform: string) {
    return this._integrations.model.integration.findMany({
      where: {
        organizationId: orgId,
        providerIdentifier: platform,
        deletedAt: null,
        disabled: false,
        inBetweenSteps: false,
      },
      select: {
        id: true,
      },
    });
  }

  // the organizations and platforms with an active automation, a page at a
  // time, for the daily re-subscription of their channels (one page an
  // activity, so a long day never runs twice at once)
  getActiveAutomationPlatforms(cursor?: string) {
    return this._automation.model.automation.findMany({
      where: {
        activated: true,
        deletedAt: null,
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      select: {
        id: true,
        organizationId: true,
        platform: true,
      },
      orderBy: {
        id: 'asc',
      },
      take: 500,
    });
  }

  hasActiveAutomations(orgId: string, platform: string) {
    return this._automation.model.automation.count({
      where: {
        organizationId: orgId,
        platform,
        activated: true,
        deletedAt: null,
      },
    });
  }

  // whether any of these organizations has a live automation on one of the
  // platforms, for the webhook intake
  countLiveAutomations(orgIds: string[], platforms: string[]) {
    return this._automation.model.automation.count({
      where: {
        organizationId: {
          in: orgIds,
        },
        platform: {
          in: platforms,
        },
        activated: true,
        deletedAt: null,
      },
    });
  }

  // the published post a comment belongs to, only the first post of a thread
  // carries the automation
  getPostByReleaseIds(integrationIds: string[], releaseIds: string[]) {
    return this._posts.model.post.findFirst({
      where: {
        integrationId: {
          in: integrationIds,
        },
        releaseId: {
          in: releaseIds,
        },
        parentPostId: null,
        deletedAt: null,
      },
      select: {
        id: true,
        organizationId: true,
        integrationId: true,
        automationId: true,
        releaseId: true,
      },
    });
  }

  getActiveAutomation(orgId: string, id: string, platform: string) {
    return this._automation.model.automation.findFirst({
      where: {
        id,
        organizationId: orgId,
        platform,
        activated: true,
        deletedAt: null,
      },
      select: {
        id: true,
        organizationId: true,
        name: true,
        data: true,
      },
    });
  }

  // the automations that run on every post of one of these channels
  getChannelAutomations(integrationIds: string[], platforms: string[]) {
    return this._automation.model.automation.findMany({
      where: {
        channels: {
          hasSome: integrationIds,
        },
        platform: {
          in: platforms,
        },
        activated: true,
        deletedAt: null,
      },
      select: {
        id: true,
        organizationId: true,
        platform: true,
        channels: true,
        name: true,
        data: true,
      },
      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  // the ones of these channels the organization has on the platform
  async existingIntegrationIds(orgId: string, platform: string, ids: string[]) {
    return (
      await this._integrations.model.integration.findMany({
        where: {
          id: {
            in: ids,
          },
          organizationId: orgId,
          providerIdentifier: platform,
          deletedAt: null,
        },
        select: {
          id: true,
        },
      })
    ).map((p) => p.id);
  }

  recordIntent(
    integrationId: string,
    accountId: string,
    eventId: string,
    notifiedAt: Date
  ) {
    return this._automationRun.model.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${integrationId} FOR UPDATE`;
      const channel = await tx.integration.findFirst({
        where: {
          id: integrationId,
          providerIdentifier: 'tiktok-business',
          internalId: accountId,
          deletedAt: null,
          disabled: false,
          refreshNeeded: false,
          inBetweenSteps: false,
          directMessageCleanup: false,
          browserBindingId: null,
        },
        select: { directMessageUnlinkedAt: true },
      });
      if (
        !channel ||
        (channel.directMessageUnlinkedAt &&
          notifiedAt <= channel.directMessageUnlinkedAt)
      )
        return;
      const saved = await tx.tikTokHighIntent.createMany({
        data: [{ integrationId, key: intentKey(accountId, eventId) }],
        skipDuplicates: true,
      });
      const where = {
        integrationId,
        platform: 'tiktok-business',
        accountId,
        eventId,
        messageId: null,
      };
      // Resume only the action that was missing this signal. A duplicate
      // callback can also recover a failed workflow wake after commit.
      await tx.automationRun.updateMany({
        where: {
          ...where,
          status: { in: ['SKIPPED', 'SENT'] },
          dispatchingAction: null,
          messageState: 'skipped',
          messageReason: 'intent',
        },
        data: {
          status: 'QUEUED',
          messageState: 'waiting',
          messageReason: null,
          messageDecidedAt: null,
          reason: null,
        },
      });
      const pending = await tx.automationRun.count({
        where: { ...where, status: 'QUEUED', messageState: 'waiting' },
      });
      return { changed: saved.count, pending };
    });
  }

  // Serialize the no-signal decision with recordIntent. If the signal
  // crossed a worker's earlier check, leave the run in the active queue.
  deferIntent({
    id,
    integrationId,
    accountId,
    eventId,
  }: Pick<AutomationRun, 'id' | 'integrationId' | 'accountId' | 'eventId'>) {
    return this._automationRun.model.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${integrationId} FOR UPDATE`;
      if (
        await tx.tikTokHighIntent.count({
          where: { integrationId, key: intentKey(accountId, eventId) },
        })
      )
        return;
      const where = {
        id,
        integrationId,
        accountId,
        eventId,
        platform: 'tiktok-business',
        status: 'QUEUED' as const,
        dispatchingAction: null,
        messageId: null,
        messageState: 'waiting',
      };
      const current = await tx.automationRun.findFirst({
        where,
        select: { replyId: true },
      });
      if (!current) return;
      await tx.automationRun.updateMany({
        where,
        data: {
          status: current.replyId ? 'SENT' : 'SKIPPED',
          messageState: 'skipped',
          messageReason: 'intent',
          messageDecidedAt: new Date(),
          reason: 'No high-intent signal',
        },
      });
    });
  }

  // Returns the id of the new run, or null when the comment was already
  // processed (a redelivery) or the person already got this automation
  async createRun(
    data: {
      organizationId: string;
      automationId: string;
      integrationId: string;
      platform: string;
      accountId: string;
      postId?: string;
      releaseId: string;
      eventId: string;
      senderId: string;
      senderName?: string;
      ruleName?: string;
      replyState?: CommentAction['status'];
      messageState?: CommentAction['status'];
      text: string;
    },
    limits: {
      sinceLastRun: Date;
      sinceMonthlyLimit: Date;
      monthlyLimit: number;
    }
  ) {
    const { organizationId, senderId, automationId } = data;
    return this._automationRun.model.$transaction(async (tx) => {
      // Serialize this person's admissions across rules in this organization.
      // A crash rolls back both the admission and the insert.
      const key = JSON.stringify([organizationId, senderId]);
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const recent = await tx.automationRun.count({
        where: {
          organizationId,
          senderId,
          automationId,
          createdAt: { gte: limits.sinceLastRun },
        },
      });
      if (recent) return null;
      const monthly = await tx.automationRun.count({
        where: {
          organizationId,
          senderId,
          createdAt: { gte: limits.sinceMonthlyLimit },
        },
      });
      if (monthly >= limits.monthlyLimit) return null;

      const id = uuidv4();
      const { count } = await tx.automationRun.createMany({
        data: [
          {
            ...data,
            id,
            text: storableText(data.text, 1000),
            senderName: data.senderName
              ? storableText(data.senderName, 200)
              : undefined,
          },
        ],
        skipDuplicates: true,
      });

      return count ? id : null;
    });
  }

  runForEvent(integrationIds: string[], eventId: string) {
    return this._automationRun.model.automationRun.findFirst({
      where: {
        integrationId: { in: integrationIds },
        eventId: {
          in: [
            eventId,
            ...integrationIds.map((id) => erasedCommentKey(id, eventId)),
          ],
        },
      },
      select: {
        status: true,
        platform: true,
        integrationId: true,
        organizationId: true,
      },
    });
  }

  async getRun(id: string) {
    const run = await this._automationRun.model.automationRun.findUnique({
      where: {
        id,
      },
      include: {
        automation: true,
      },
    });
    if (!run) return null;
    const privateRestriction =
      run.status === 'QUEUED' && run.messageState === 'waiting'
        ? await this._automationRun.model.$transaction((tx) =>
            ruleRestriction(tx, run)
          )
        : undefined;
    return { ...run, privateRestriction };
  }

  acquireLock(key: string, seconds: number) {
    return ioRedis.set(key, '1', 'EX', seconds, 'NX');
  }

  releaseLock(key: string) {
    return ioRedis.del(key);
  }

  async claimAction(
    id: string,
    action: 'reply' | 'dm',
    privateTarget?: RuleTarget & {
      credentialRevision: string | null;
    }
  ) {
    const claim = (tx: Pick<Prisma.TransactionClient, 'automationRun'>) =>
      tx.automationRun.updateMany({
        where: {
          id,
          status: 'QUEUED',
          dispatchingAction: null,
          automation: { activated: true, deletedAt: null },
          ...(action === 'reply' ? { replyId: null } : { messageId: null }),
        },
        data: { dispatchingAction: action },
      });
    const result = privateTarget
      ? await this._automationRun.model.$transaction(async (tx) => {
          const {
            integrationId,
            accountId,
            organizationId,
            platform,
            credentialRevision,
          } = privateTarget;
          // Same lock used by the inbox when a member reserves a private
          // reply. Commit the dispatch marker before releasing the lock.
          await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${integrationId} AND "organizationId" = ${organizationId} FOR UPDATE`;
          const current = await tx.integration.findFirst({
            where: {
              id: integrationId,
              organizationId,
              providerIdentifier: platform,
              internalId: accountId,
              disabled: false,
              inBetweenSteps: false,
              deletedAt: null,
              refreshNeeded: false,
              credentialRevision,
            },
            select: { id: true },
          });
          if (!current) return 'permission' as const;
          const restriction = await ruleRestriction(tx, privateTarget);
          if (restriction) return restriction;
          return claim(tx);
        })
      : await claim(this._automationRun.model);
    if (typeof result === 'string') return result;
    if (result.count) return true;

    // A paused rule may have already sent its public reply. Close only an
    // idle run, retaining the receipts of any action that actually went out.
    const run = await this.getRun(id);
    if (run && (!run.automation.activated || run.automation.deletedAt)) {
      await this.updateRun(id, {
        status: run.replyId || run.messageId ? 'SENT' : 'SKIPPED',
        ...(!run.replyId &&
          run.replyState === 'waiting' && {
            replyState: 'skipped',
            replyReason: 'disabled',
            replyDecidedAt: new Date(),
          }),
        ...(!run.messageId &&
          run.messageState === 'waiting' && {
            messageState: 'skipped',
            messageReason: 'disabled',
            messageDecidedAt: new Date(),
          }),
        reason: 'The automation was turned off',
      });
    }
    return false;
  }

  updateRun(
    id: string,
    data: {
      status?: AutomationRunStatus;
      replyState?: CommentAction['status'];
      replyReason?: CommentActionReason;
      replyDecidedAt?: Date;
      messageState?: CommentAction['status'];
      messageReason?: CommentActionReason;
      messageDecidedAt?: Date;
      reason?: string | null;
      replyId?: string;
      messageId?: string;
      messageRuleName?: string;
      recipientId?: string;
      dispatchingAction?: null;
    },
    expectedAction: string | null = null
  ) {
    const update = {
      where: {
        id,
        status: 'QUEUED' as const,
        dispatchingAction: expectedAction,
      },
      data: {
        ...data,
        ...(data.reason ? { reason: storableText(data.reason, 500) } : {}),
      },
    };
    if (expectedAction !== 'dm' || !data.recipientId)
      return this._automationRun.model.automationRun.updateMany(update);
    const recipientId = data.recipientId;
    return this._automationRun.model.$transaction(async (tx) => {
      const run = await tx.automationRun.findFirst({
        where: { id, platform: 'facebook' },
        select: {
          id: true,
          accountId: true,
          senderId: true,
          eventId: true,
          integrationId: true,
          createdAt: true,
        },
      });
      if (!run) return tx.automationRun.updateMany(update);
      await lockOptOutAccount(tx, 'facebook', run.accountId);
      const alias = facebookAlias(run.accountId, run.senderId, recipientId);
      // A first receipt may be the only evidence linking an in-flight
      // comment to a person whose deletion already completed.
      const erased = await tx.automationStopFingerprint.findUnique({
        where: { fingerprint: alias.recipient },
      });
      if (erased && run.createdAt <= erased.recordedAt) {
        const saved = await tx.automationRun.updateMany({
          where: update.where,
          data: { ...anonymizedComment(run), status: 'SKIPPED' },
        });
        return { ...saved, erased: true };
      }
      const saved = await tx.automationRun.updateMany(update);
      if (saved.count)
        await saveFacebookReceipts(tx, [{ ...run, recipientId }]);
      return saved;
    });
  }

  isPostActive(postId: string) {
    return this._posts.model.post.count({
      where: {
        id: postId,
        deletedAt: null,
      },
    });
  }

  getPostRuns(orgId: string, postId: string) {
    return this._automationRun.model.automationRun.findMany({
      where: {
        organizationId: orgId,
        postId,
      },
      select: {
        id: true,
        senderName: true,
        text: true,
        status: true,
        reason: true,
        replyId: true,
        messageId: true,
        createdAt: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
      take: 50,
    });
  }

  countPostRuns(orgId: string, postId: string) {
    return this._automationRun.model.automationRun.groupBy({
      by: ['status'],
      where: {
        organizationId: orgId,
        postId,
      },
      _count: {
        _all: true,
      },
    });
  }

  // keeps the run log (and the stats) for 90 days, a page at a time so a
  // big table is never locked for long
  async deleteOldRuns() {
    const runs = await this._automationRun.model.automationRun.findMany({
      where: {
        createdAt: {
          lt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000),
        },
      },
      select: {
        id: true,
        accountId: true,
        platform: true,
        recipientId: true,
      },
      take: 1000,
    });

    if (!runs.length) {
      return 0;
    }

    const where = { id: { in: runs.map((run) => run.id) } };
    // Include receipts from before durable aliases. Acquire account locks
    // in a stable order, then reread so erasure always wins over stale logs.
    const receipts = runs.filter(
      (run) => run.platform === 'facebook' && run.recipientId
    );
    return this._automationRun.model.$transaction(
      async (tx) => {
        if (receipts.length) {
          const accounts = new Set(receipts.map((run) => run.accountId));
          for (const accountId of [...accounts].sort())
            await lockOptOutAccount(tx, 'facebook', accountId);
          const current = await tx.automationRun.findMany({
            where: {
              id: { in: receipts.map((run) => run.id) },
              recipientId: { not: null },
            },
            select: { accountId: true, senderId: true, recipientId: true },
          });
          await saveFacebookReceipts(
            tx,
            current.map((run) => ({ ...run, recipientId: run.recipientId! }))
          );
        }
        return (await tx.automationRun.deleteMany({ where })).count;
      },
      { timeout: 60000 }
    );
  }

  // runs a workflow that failed or was terminated left behind
  failStuckRuns() {
    const runs = this._automationRun.model.automationRun;
    const createdAt = { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) };
    const pending = { createdAt, status: 'QUEUED' as const };
    const at = new Date();
    return this._automationRun.model.$transaction([
      runs.updateMany({
        where: { ...pending, replyState: 'waiting', dispatchingAction: null },
        data: {
          replyState: 'failed',
          replyReason: 'interrupted',
          replyDecidedAt: at,
        },
      }),
      runs.updateMany({
        where: { ...pending, messageState: 'waiting', dispatchingAction: null },
        data: {
          messageState: 'failed',
          messageReason: 'interrupted',
          messageDecidedAt: at,
        },
      }),
      runs.updateMany({
        where: {
          ...pending,
          replyState: 'waiting',
          dispatchingAction: 'reply',
        },
        data: {
          replyState: 'unknown',
          replyReason: 'unconfirmed',
          replyDecidedAt: at,
        },
      }),
      runs.updateMany({
        where: {
          ...pending,
          messageState: 'waiting',
          dispatchingAction: 'reply',
        },
        data: {
          messageState: 'skipped',
          messageReason: 'interrupted',
          messageDecidedAt: at,
        },
      }),
      runs.updateMany({
        where: { ...pending, messageState: 'waiting', dispatchingAction: 'dm' },
        data: {
          messageState: 'unknown',
          messageReason: 'unconfirmed',
          messageDecidedAt: at,
        },
      }),
      runs.updateMany({
        where: {
          status: 'QUEUED',
          createdAt,
          dispatchingAction: { not: null },
        },
        data: { status: 'FAILED', reason: unconfirmedAutomationDelivery },
      }),
      runs.updateMany({
        where: {
          status: 'QUEUED',
          createdAt,
          dispatchingAction: null,
        },
        data: {
          status: 'FAILED',
          reason: 'The automation could not run, please try again later',
        },
      }),
    ]);
  }

  optOut(
    platform: string,
    accountId: string,
    senderId: string,
    event: { senderId: string; occurredAt?: Date; platformMessageId?: string }
  ) {
    return this._automationRun.model.$transaction(async (tx) => {
      await lockOptOutAccount(tx, platform, accountId);
      const recipient = stopFingerprint(platform, accountId, senderId);
      const cutoff = await tx.automationStopFingerprint.findUnique({
        where: { fingerprint: recipient },
      });
      if (
        cutoff &&
        (!event.occurredAt || event.occurredAt <= cutoff.recordedAt)
      )
        return;
      // Keep only a one-way scoped key. A replay with a changed timestamp
      // cannot restore an erased opt-out, including after channel removal.
      if (event.platformMessageId) {
        const fingerprint = stopFingerprint(
          platform,
          accountId,
          senderId,
          event.platformMessageId
        );
        const { count } = await tx.automationStopFingerprint.createMany({
          data: [{ fingerprint }],
          skipDuplicates: true,
        });
        if (!count) return;
      }
      // Include existing archive tombstones from before STOP provenance.
      const bindings = await tx.directMessageCapability.findMany({
        where: { providerIdentifier: platform, internalId: accountId },
        select: {
          organizationId: true,
          integrationId: true,
          archiveGeneration: true,
        },
      });
      for (const binding of bindings) {
        if (
          await previouslyErased(tx, binding, {
            correspondentId: senderId,
            platformMessageId: event.platformMessageId,
            occurredAt: event.occurredAt ?? new Date(0),
          })
        )
          return;
      }
      const account = { platform, accountId };
      const aliases = await tx.automationRun.findMany({
        where: { ...account, recipientId: senderId },
        select: { senderId: true },
        distinct: ['senderId'],
      });
      const ids = [senderId, ...aliases.map((row) => row.senderId)];
      await tx.automationOptOut.createMany({
        data: ids.map((id) => ({ ...account, senderId: id })),
        skipDuplicates: true,
      });
      const rows = await tx.automationOptOut.findMany({
        where: { ...account, senderId: { in: ids } },
        select: { id: true },
      });
      await tx.automationOptOutSource.createMany({
        data: rows.map(({ id }) => ({ recipient, optOutId: id })),
        skipDuplicates: true,
      });
    });
  }

  async isOptedOut(
    platforms: string[],
    accountId: string,
    commentSenderId: string
  ) {
    const recipientIds = await this.recipientIds(
      platforms,
      accountId,
      commentSenderId
    );
    // Never follow a private ID as another person's comment sender.
    const aliases = platforms.includes('facebook')
      ? await this._automationOptOut.model.automationRecipientAlias.findMany({
          where: {
            sender: stopFingerprint('facebook', accountId, commentSenderId),
          },
          select: { recipient: true },
        })
      : [];
    return this._automationOptOut.model.automationOptOut.count({
      where: {
        platform: {
          in: platforms,
        },
        accountId,
        OR: [
          { senderId: { in: [commentSenderId, ...recipientIds] } },
          {
            sources: {
              some: {
                recipient: { in: aliases.map(({ recipient }) => recipient) },
              },
            },
          },
        ],
      },
    });
  }

  // the ids a person had in the private messages of an account
  private async recipientIds(
    platforms: string[],
    accountId: string,
    senderId: string
  ) {
    return (
      await this._automationRun.model.automationRun.findMany({
        where: {
          platform: {
            in: platforms,
          },
          accountId,
          senderId,
          recipientId: {
            not: null,
          },
        },
        select: {
          recipientId: true,
        },
        distinct: ['recipientId'],
        take: 10,
      })
    ).map((p) => p.recipientId!);
  }
}
