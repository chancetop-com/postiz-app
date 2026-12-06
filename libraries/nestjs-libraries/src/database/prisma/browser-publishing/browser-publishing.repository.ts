import { recordPublicationNotices } from './publication-notice';
import type { BrowserOccurrenceRef } from './occurrence';
import { revokedBrowserChannel, revokedReasonCode } from './occurrence';
import { randomUUID } from 'node:crypto';
import {
  BrowserProfileInput,
  browserChannelName,
} from '@gitroom/helpers/utils/browser-publishing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import {
  bindingsVersion,
  extractBindingPlatforms,
  resolveMerchantOwner,
  ssoMerchantOwnerWhere,
  ssoMerchantUserWhere,
} from './channel-access';

@Injectable()
export class BrowserPublishingRepository {
  constructor(private db: PrismaService) {}

  // Serialize operations for one tenant, including first enablement and concurrent unbinds.
  private async lockOrganization(tx: Prisma.TransactionClient, org: string) {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM "Organization" WHERE id = ${org} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Organization not found');
  }

  // Called with the same organization lock as authorize-start. Persist even a future
  // schedule whose Temporal workflow has not created its occurrence yet.
  private async failRevokedSchedules(
    tx: Prisma.TransactionClient,
    organizationId: string,
    channels: Prisma.Sql
  ) {
    const error = JSON.stringify({
      cause: { type: 'bad_body', failure: { message: revokedBrowserChannel } },
    });
    const revoked = await tx.$queryRaw<
      { workflowId: string; postId: string; dueAt: Date }[]
    >`
      WITH revoked AS (
        UPDATE "Post" p SET state='ERROR', error=${error}, "updatedAt"=now(), "browserLocked"=false,
          "browserWorkflowId"=coalesce(p."browserWorkflowId", 'post_' || p.id)
        FROM "Integration" i
        WHERE p."organizationId"=${organizationId} AND i."organizationId"=p."organizationId"
          AND p."integrationId"=i.id AND p."deletedAt" IS NULL AND p."parentPostId" IS NULL
          AND i."browserBindingId" IS NOT NULL AND (${channels})
          AND (
            (p.state='QUEUE' AND NOT p."browserLocked" AND NOT EXISTS (
              SELECT 1 FROM "BrowserPostOccurrence" r WHERE r."workflowId"=p."browserWorkflowId" AND r.status <> 'pending'))
            OR (p.state='ERROR' AND EXISTS (
              SELECT 1 FROM "BrowserPostOccurrence" r WHERE r."workflowId"=p."browserWorkflowId"
              AND r.status IN ('needs_review','unknown') AND r."startedAt" IS NULL AND r."reviewedAt" IS NULL))
          )
        RETURNING p.id, p."browserWorkflowId", coalesce(p."browserDueAt", p."publishDate") AS due
      )
      INSERT INTO "BrowserPostOccurrence" ("workflowId","postId","dueAt",status,"settledAt",reason)
      SELECT "browserWorkflowId", id, due, 'failed', now(), ${revokedReasonCode} FROM revoked
      ON CONFLICT ("workflowId") DO UPDATE SET status='failed', "settledAt"=now(), reason=EXCLUDED.reason,
        "revocationPending"="BrowserPostOccurrence".status IN ('needs_review','unknown')
      WHERE "BrowserPostOccurrence".status IN ('pending','needs_review','unknown')
        AND "BrowserPostOccurrence"."startedAt" IS NULL AND "BrowserPostOccurrence"."reviewedAt" IS NULL RETURNING "workflowId", "postId", "dueAt"`;
    if (!revoked.length) return;
    const posts = await tx.post.findMany({
      where: { id: { in: revoked.map((run) => run.postId) } },
      select: {
        id: true,
        content: true,
        integration: {
          select: { id: true, name: true, providerIdentifier: true, picture: true, type: true, browserBinding: { select: { name: true } } },
        },
      },
    });
    const byId = new Map(posts.map((post) => [post.id, post]));
    await recordPublicationNotices(
      tx,
      revoked.map((run) => {
        const post = byId.get(run.postId)!;
        return {
          ...run,
          organizationId,
          outcome: 'failed',
          reason: revokedReasonCode,
          content: post.content,
          channel: post.integration,
        };
      })
    );
  }

  pendingDeliveries(organizationId?: string, workflowId?: string) {
    return this.db.browserPublicationDelivery.findMany({
      where: { organizationId, workflowId },
      orderBy: { workflowId: 'asc' },
      take: 100,
    });
  }

  acknowledgeDelivery(workflowId: string) {
    return this.db.browserPublicationDelivery.deleteMany({ where: { workflowId } });
  }

  // A reviewed claim no longer has a polling workflow. Keep its callback
  // until Gateway acknowledges it, including across an orchestrator restart.
  pendingRevocations(organizationId?: string) {
    return this.db.$queryRaw<BrowserOccurrenceRef[]>`
      SELECT r."workflowId", r."postId", p."organizationId" FROM "BrowserPostOccurrence" r
      JOIN "Post" p ON p.id=r."postId" WHERE r."revocationPending"
      ${
        organizationId
          ? Prisma.sql`AND p."organizationId"=${organizationId}`
          : Prisma.empty
      }
      ORDER BY r."workflowId" LIMIT 100`;
  }

  acknowledgeRevocation(workflowId: string) {
    return this.db
      .$executeRaw`UPDATE "BrowserPostOccurrence" SET "revocationPending"=false
      WHERE "workflowId"=${workflowId} AND "revocationPending"`;
  }

  private async loadMerchantOwner(
    tx: Prisma.TransactionClient,
    organizationId: string,
    notFoundMessage: string
  ) {
    const organization = await tx.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: {
        users: {
          where: ssoMerchantOwnerWhere,
          select: {
            role: true,
            user: {
              select: {
                email: true,
                providerName: true,
                providerId: true,
              },
            },
          },
        },
        browserPublishing: {
          select: { merchantId: true, enabled: true },
        },
      },
    });
    if (!organization) throw new NotFoundException(notFoundMessage);
    const owner = resolveMerchantOwner(organization);
    if (owner.kind === 'ambiguous') {
      throw new ConflictException(
        'Organization has ambiguous merchant ownership'
      );
    }
    if (owner.kind !== 'resolved') {
      throw new NotFoundException(notFoundMessage);
    }
    return {
      organization,
      merchantId: owner.merchantId,
      merchant: organization.browserPublishing,
    };
  }

  setEnabled(organizationId: string, merchantId: string, enabled: boolean) {
    return this.db.$transaction(async (tx) => {
      await this.lockOrganization(tx, organizationId);
      const { organization, merchantId: ownerMerchantId } =
        await this.loadMerchantOwner(
          tx,
          organizationId,
          'SSO merchant not found in this organization'
        );
      if (ownerMerchantId !== merchantId) {
        if (organization.browserPublishing) {
          const conflictingMember = await tx.userOrganization.findFirst({
            where: {
              organizationId,
              disabled: false,
              user: { ...ssoMerchantUserWhere, providerId: merchantId },
            },
            select: { id: true },
          });
          if (conflictingMember) {
            throw new ConflictException(
              'Organization already belongs to another merchant'
            );
          }
        }
        throw new NotFoundException(
          'SSO merchant not found in this organization'
        );
      }
      const merchant = await tx.browserPublishingMerchant.upsert({
        where: { organizationId },
        create: { organizationId, merchantId, enabled },
        update: { enabled },
      });
      if (!enabled)
        await this.failRevokedSchedules(tx, organizationId, Prisma.sql`true`);
      return merchant;
    });
  }

  // Shared by the single-profile bind and the whole-merchant save so channel ID
  // stability cannot drift: a platform present before and after keeps its row.
  private async applyBinding(
    tx: Prisma.TransactionClient,
    organizationId: string,
    input: BrowserProfileInput
  ) {
    const { provider, profileId, name } = input;
    const binding = await tx.browserProfileBinding.upsert({
      where: {
        organizationId_provider_profileId: {
          organizationId,
          provider,
          profileId,
        },
      },
      create: { organizationId, provider, profileId, name },
      update: { name, active: true },
    });
    const existing = await tx.integration.findMany({
      where: { browserBindingId: binding.id, deletedAt: null },
      select: { id: true, providerIdentifier: true },
    });
    const channels = [];
    for (const platform of input.platforms) {
      const identifier = 'browser-' + platform;
      const data = { name: browserChannelName(name, platform) };
      const channel = existing.find(
        (row) => row.providerIdentifier === identifier
      );
      const select = {
        id: true,
        name: true,
        providerIdentifier: true,
      } as const;
      channels.push(
        channel
          ? await tx.integration.update({
              where: { id: channel.id },
              data,
              select,
            })
          : await tx.integration.create({
              data: {
                ...data,
                organizationId,
                browserBindingId: binding.id,
                providerIdentifier: identifier,
                internalId: 'browser:' + randomUUID(),
                type: 'social',
                token: '',
              },
              select,
            })
      );
    }
    // Retire removed accounts. A later binding gets fresh channel IDs, so old schedules stay retired.
    const retired = await tx.integration.updateMany({
      where: {
        browserBindingId: binding.id,
        deletedAt: null,
        id: { notIn: channels.map((row) => row.id) },
      },
      data: { deletedAt: new Date(), disabled: true },
    });
    if (retired.count)
      await this.failRevokedSchedules(
        tx,
        organizationId,
        Prisma.sql`i."browserBindingId"=${binding.id} AND i."deletedAt" IS NOT NULL`
      );
    return { ...binding, channels };
  }

  // Unbind semantics: the row survives as inactive so the same window can be
  // re-bound later, and every live channel plus its queued posts is revoked.
  private async retireBinding(
    tx: Prisma.TransactionClient,
    organizationId: string,
    id: string
  ) {
    await tx.integration.updateMany({
      where: { browserBindingId: id, deletedAt: null },
      data: { deletedAt: new Date(), disabled: true },
    });
    const inactive = await tx.browserProfileBinding.update({
      where: { id },
      data: { active: false },
      select: { id: true, active: true },
    });
    await this.failRevokedSchedules(
      tx,
      organizationId,
      Prisma.sql`i."browserBindingId"=${id}`
    );
    return inactive;
  }

  private bindingKey(provider: string, profileId: string) {
    return provider + ':' + profileId;
  }

  bind(organizationId: string, input: BrowserProfileInput) {
    return this.db.$transaction(async (tx) => {
      await this.lockOrganization(tx, organizationId);
      const merchant = await tx.browserPublishingMerchant.findUnique({
        where: { organizationId },
      });
      if (!merchant?.enabled)
        throw new ForbiddenException(
          'Browser publishing is disabled for this organization'
        );
      return this.applyBinding(tx, organizationId, input);
    });
  }

  // Whole-merchant save: one transaction. The diff is computed once from the
  // state at the start, so a remove-then-re-add inside a single save cannot
  // mint a new channel ID. The payload is the complete desired active set;
  // removedBindingIds declares which removals the operator confirmed.
  saveBindings(
    organizationId: string,
    input: {
      bindings: BrowserProfileInput[];
      removedBindingIds: string[];
      expectedVersion?: string;
      allowDevTargets: boolean;
    }
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockOrganization(tx, organizationId);
      const { merchant } = await this.loadMerchantOwner(
        tx,
        organizationId,
        'Merchant not found'
      );
      const current = await tx.browserProfileBinding.findMany({
        where: { organizationId, active: true },
        select: {
          id: true,
          provider: true,
          profileId: true,
          name: true,
          active: true,
          channels: {
            where: { deletedAt: null },
            select: { id: true, providerIdentifier: true },
          },
        },
      });
      const currentWithPlatforms = current.map((binding) => ({
        ...binding,
        platforms: extractBindingPlatforms(binding.channels),
      }));
      const currentVersion = bindingsVersion(currentWithPlatforms);
      const currentByKey = new Map(
        currentWithPlatforms.map((binding) => [
          this.bindingKey(binding.provider, binding.profileId),
          binding,
        ])
      );
      const currentById = new Map(
        currentWithPlatforms.map((binding) => [binding.id, binding])
      );
      const desiredKeys = new Set(
        input.bindings.map((binding) =>
          this.bindingKey(binding.provider, binding.profileId)
        )
      );

      if (input.removedBindingIds.length) {
        const removedRows = await tx.browserProfileBinding.findMany({
          where: {
            organizationId,
            id: { in: input.removedBindingIds },
          },
          select: { id: true, provider: true, profileId: true },
        });
        const removedById = new Map(removedRows.map((row) => [row.id, row]));
        for (const id of input.removedBindingIds) {
          const row = removedById.get(id);
          if (!row)
            throw new NotFoundException('Browser profile binding not found');
          if (desiredKeys.has(this.bindingKey(row.provider, row.profileId)))
            throw new BadRequestException(
              'A binding cannot be saved and removed in the same request'
            );
        }
      }

      const alreadyMatchesDesiredState =
        currentWithPlatforms.length === input.bindings.length &&
        input.bindings.every((next) => {
          const existing = currentByKey.get(
            this.bindingKey(next.provider, next.profileId)
          );
          if (!existing || existing.name.trim() !== next.name.trim()) {
            return false;
          }
          const nextPlatforms = [...next.platforms].sort();
          return (
            existing.platforms.length === nextPlatforms.length &&
            existing.platforms.every(
              (platform, index) => platform === nextPlatforms[index]
            )
          );
        });
      if (alreadyMatchesDesiredState) return;

      if (!input.allowDevTargets) {
        for (const next of input.bindings) {
          if (next.provider !== 'local-chrome') continue;
          const existing = currentByKey.get(
            this.bindingKey(next.provider, next.profileId)
          );
          const existingPlatforms = new Set(existing?.platforms ?? []);
          if (
            !existing ||
            next.platforms.some((platform) => !existingPlatforms.has(platform))
          ) {
            throw new BadRequestException(
              'Specify provider, profileId, name and the supported platforms signed into the profile'
            );
          }
        }
      }

      if (
        input.expectedVersion !== undefined &&
        input.expectedVersion !== currentVersion
      ) {
        throw new ConflictException(
          'Merchant profile bindings changed; reload and review before saving'
        );
      }

      // Removal-only saves stay allowed while disabled: ticket05 requires a
      // disabled merchant to still be able to revoke, so only additive changes
      // are refused here.
      if (!merchant?.enabled) {
        const additive = input.bindings.some((next) => {
          const existing = currentByKey.get(
            this.bindingKey(next.provider, next.profileId)
          );
          if (!existing) return true;
          if (existing.name.trim() !== next.name.trim()) return true;
          const live = new Set(existing.platforms);
          return next.platforms.some((platform) => !live.has(platform));
        });
        if (additive)
          throw new ForbiddenException(
            'Browser publishing is disabled for this organization'
          );
      }

      const removedSet = new Set(input.removedBindingIds);
      for (const binding of currentWithPlatforms) {
        if (
          !desiredKeys.has(
            this.bindingKey(binding.provider, binding.profileId)
          ) &&
          !removedSet.has(binding.id)
        ) {
          throw new ConflictException(
            'Merchant profile bindings changed; confirm all removed bindings before saving'
          );
        }
      }
      for (const id of input.removedBindingIds) {
        if (!currentById.has(id)) {
          throw new ConflictException(
            'Merchant profile bindings changed; reload and review before saving'
          );
        }
      }

      for (const binding of input.bindings)
        await this.applyBinding(tx, organizationId, binding);
      for (const binding of currentWithPlatforms)
        if (
          !desiredKeys.has(this.bindingKey(binding.provider, binding.profileId))
        )
          await this.retireBinding(tx, organizationId, binding.id);
    });
  }

  unbind(organizationId: string, id: string) {
    return this.db.$transaction(async (tx) => {
      await this.lockOrganization(tx, organizationId);
      const binding = await tx.browserProfileBinding.findFirst({
        where: { id, organizationId },
      });
      if (!binding)
        throw new NotFoundException('Browser profile binding not found');
      return this.retireBinding(tx, organizationId, id);
    });
  }
}
