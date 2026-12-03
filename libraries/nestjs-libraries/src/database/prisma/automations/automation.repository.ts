import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { AutomationRunStatus, Prisma } from '@prisma/client';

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

@Injectable()
export class AutomationRepository {
  constructor(
    private _automation: PrismaRepository<'automation'>,
    private _automationRun: PrismaRepository<'automationRun' | '$transaction'>,
    private _automationOptOut: PrismaRepository<'automationOptOut'>,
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
      where: { integrationId: { in: integrationIds }, eventId },
      select: {
        status: true,
        platform: true,
        integrationId: true,
        organizationId: true,
      },
    });
  }

  getRun(id: string) {
    return this._automationRun.model.automationRun.findUnique({
      where: {
        id,
      },
      include: {
        automation: true,
      },
    });
  }

  acquireLock(key: string, seconds: number) {
    return ioRedis.set(key, '1', 'EX', seconds, 'NX');
  }

  releaseLock(key: string) {
    return ioRedis.del(key);
  }

  async claimAction(id: string, action: 'reply' | 'dm') {
    const { count } = await this._automationRun.model.automationRun.updateMany({
      where: {
        id,
        status: 'QUEUED',
        dispatchingAction: null,
        automation: { activated: true, deletedAt: null },
        ...(action === 'reply' ? { replyId: null } : { messageId: null }),
      },
      data: { dispatchingAction: action },
    });
    if (count) return true;

    // A paused rule may have already sent its public reply. Close only an
    // idle run, retaining the receipts of any action that actually went out.
    const run = await this.getRun(id);
    if (run && (!run.automation.activated || run.automation.deletedAt)) {
      await this.updateRun(id, {
        status: run.replyId || run.messageId ? 'SENT' : 'SKIPPED',
        reason: 'The automation was turned off',
      });
    }
    return false;
  }

  updateRun(
    id: string,
    data: {
      status?: AutomationRunStatus;
      reason?: string | null;
      replyId?: string;
      messageId?: string;
      recipientId?: string;
      dispatchingAction?: null;
    },
    expectedAction: string | null = null
  ) {
    return this._automationRun.model.automationRun.updateMany({
      where: {
        id,
        status: 'QUEUED',
        dispatchingAction: expectedAction,
      },
      data: {
        ...data,
        ...(data.reason ? { reason: storableText(data.reason, 500) } : {}),
      },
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
      },
      take: 1000,
    });

    if (!runs.length) {
      return 0;
    }

    const { count } = await this._automationRun.model.automationRun.deleteMany({
      where: {
        id: {
          in: runs.map((p) => p.id),
        },
      },
    });
    return count;
  }

  // runs a workflow that failed or was terminated left behind
  failStuckRuns() {
    const runs = this._automationRun.model.automationRun;
    const createdAt = { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) };
    return this._automationRun.model.$transaction([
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

  optOut(platform: string, accountId: string, senderId: string) {
    return this._automationOptOut.model.automationOptOut.createMany({
      data: [{ platform, accountId, senderId }],
      skipDuplicates: true,
    });
  }

  isOptedOut(platforms: string[], accountId: string, senderIds: string[]) {
    return this._automationOptOut.model.automationOptOut.count({
      where: {
        platform: {
          in: platforms,
        },
        accountId,
        senderId: {
          in: senderIds,
        },
      },
    });
  }

  // the people (their comment ids) that got a private message of the
  // account under this id
  async senderIdsOfRecipient(
    platform: string,
    accountId: string,
    recipientId: string
  ) {
    return (
      await this._automationRun.model.automationRun.findMany({
        where: {
          platform,
          accountId,
          recipientId,
        },
        select: {
          senderId: true,
        },
        distinct: ['senderId'],
        take: 10,
      })
    ).map((p) => p.senderId);
  }

  // the ids a person had in the private messages of an account
  async recipientIds(platforms: string[], accountId: string, senderId: string) {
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
