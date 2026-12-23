import { retireComments } from '../social-comments/retire';
import { eraseCommentReferences, stopFingerprint } from './deletion.comments';
import { rememberErasure } from './deletion.tombstones';
import type { PrivacySubject } from '../../../integrations/social/privacy.callback';
import { deletionConversationScope } from './deletion.scope';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { Prisma } from '@prisma/client';

// Call under the same organization lock as credential writes and unlink.
export async function retireChannel(
  tx: Prisma.TransactionClient,
  organizationId: string,
  integrationId: string,
  receiptId?: string
) {
  const channel = { organizationId, integrationId };
  const capability = await tx.directMessageCapability.findFirst({
    where: channel,
    select: { archiveGeneration: true, retired: true, syncSeq: true },
  });
  if (!capability || capability.retired) return;
  const { id } = await tx.directMessageDeletion.create({
    data: {
      ...channel,
      scope: 'channel',
      receiptId,
      archiveGeneration: capability.archiveGeneration,
    },
  });
  // Revoke all probes and archive access now. Even a same-ID rebind
  // requires a new grant check and starts with a new generation.
  await tx.directMessageCapability.update({
    where: { integrationId },
    data: { retired: true, status: 'unavailable' },
  });
  await tx.integration.update({
    where: { id: integrationId, organizationId },
    data: { directMessageCleanup: true, directMessageUnlinkedAt: new Date() },
    select: { id: true },
  });
  return { id, channels: [{ integrationId, syncSeq: capability.syncSeq }] };
}

export type FileCursors = Partial<
  Record<'template' | 'draft' | 'attachment', string>
>;

@Injectable()
export class DirectMessageDeletionRepository {
  constructor(private db: PrismaService) {}

  recordCallback(
    data: { fingerprint: string; platform: string; action: string },
    subject?: PrivacySubject
  ) {
    return this.db.$transaction(
      async (tx) => {
        // A concurrent delivery waits for the winning insert to commit. Scope
        // is captured exactly once, so a replay cannot target a new binding.
        const { count } = await tx.directMessagePrivacyReceipt.createMany({
          data,
          skipDuplicates: true,
        });
        const { id } = await tx.directMessagePrivacyReceipt.findUniqueOrThrow({
          where: { fingerprint: data.fingerprint },
          select: { id: true },
        });
        const jobs: NonNullable<Awaited<ReturnType<typeof retireChannel>>>[] =
          [];
        const revoked: string[] = [];
        if (!count || !subject) return { id, jobs, revoked };
        const { issuedAt } = subject;
        const cutoff = new Date((issuedAt + 1) * 1000);
        const where: Prisma.IntegrationWhereInput = {
          browserBindingId: null,
          deletedAt: null,
          createdAt: { lt: cutoff },
          OR: [
            { directMessageUnlinkedAt: null },
            { directMessageUnlinkedAt: { lt: cutoff } },
          ],
          ...('accountId' in subject
            ? {
                providerIdentifier: data.platform,
                internalId: subject.accountId,
              }
            : data.platform === 'instagram-standalone' ||
              data.platform === 'tiktok-business'
            ? { providerIdentifier: data.platform, internalId: subject.ownerId }
            : // Facebook Login's /me ID is stored separately from the selected
              // Page or linked IG account. It is never a message recipient.
              {
                providerIdentifier: { in: ['facebook', 'instagram'] },
                rootInternalId: subject.ownerId,
                internalId: { not: subject.ownerId },
              }),
        };
        const owners = await tx.integration.findMany({
          where,
          select: { organizationId: true },
          distinct: ['organizationId'],
          orderBy: { organizationId: 'asc' },
        });
        for (const { organizationId } of owners) {
          await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
          const channels = await tx.integration.findMany({
            where: { ...where, organizationId },
            select: {
              id: true,
              providerIdentifier: true,
              internalId: true,
              directMessageCapability: true,
              socialCommentArchive: { select: { replayCutoff: true } },
            },
          });
          for (const channel of channels) {
            const capability = channel.directMessageCapability;
            // Account revocation applies even when messaging was never enabled.
            // A messaging-scoped correspondent ID is not a public author ID.
            if (
              'ownerId' in subject &&
              (!channel.socialCommentArchive?.replayCutoff ||
                channel.socialCommentArchive.replayCutoff < cutoff)
            ) {
              await retireComments(tx, organizationId, channel.id);
              revoked.push(channel.id);
              await tx.integration.update({
                where: { id: channel.id },
                data: { refreshNeeded: true, credentialRevision: randomUUID() },
                select: { id: true },
              });
            }
            if (
              !capability ||
              capability.retired ||
              capability.organizationId !== organizationId ||
              (data.platform === 'tiktok-business' &&
                capability.tiktokAppId !==
                  process.env.TIKTOK_BUSINESS_CLIENT_ID) ||
              capability.internalId !== channel.internalId ||
              capability.providerIdentifier !== channel.providerIdentifier
            )
              continue;
            if ('accountId' in subject) {
              const { integrationId, archiveGeneration } = capability;
              const { accountId, correspondentId } = subject;
              const { id: deletionId } = await tx.directMessageDeletion.create({
                data: {
                  scope: 'person',
                  receiptId: id,
                  organizationId,
                  integrationId,
                  archiveGeneration,
                  platform: data.platform,
                  accountId,
                  correspondentId,
                },
              });
              const syncSeq = capability.syncSeq + 1n;
              await tx.directMessageCapability.update({
                where: { integrationId, archiveGeneration },
                data: { syncSeq, minimumChangeCursor: syncSeq },
              });
              await tx.integration.update({
                where: { id: integrationId },
                data: { directMessageCleanup: true },
                select: { id: true },
              });
              jobs.push({
                id: deletionId,
                channels: [{ integrationId, syncSeq }],
              });
              continue;
            }
            const job = await retireChannel(tx, organizationId, channel.id, id);
            if (job) {
              // Do not allow an old grant probe or token refresh to re-open it.
              await tx.integration.update({
                where: { id: channel.id },
                data: { refreshNeeded: true, credentialRevision: randomUUID() },
                select: { id: true },
              });
              jobs.push(job);
            }
          }
        }
        if (
          !jobs.length &&
          'accountId' in subject &&
          data.platform !== 'tiktok-business'
        ) {
          // STOP and comment runs can outlive the archive and even an unlink.
          // Do not select any conversations or change a fresh binding here.
          const { accountId, correspondentId } = subject;
          const platform = data.platform;
          const run = await tx.automationRun.findFirst({
            where: { platform, accountId, recipientId: correspondentId },
            select: { organizationId: true, integrationId: true },
          });
          const optOut =
            !run &&
            (await tx.automationOptOut.findFirst({
              where: { platform, accountId, senderId: correspondentId },
              select: { id: true },
            }));
          const alias =
            !run &&
            !optOut &&
            platform === 'facebook' &&
            (await tx.automationRecipientAlias.findFirst({
              where: {
                recipient: stopFingerprint(
                  platform,
                  accountId,
                  correspondentId
                ),
              },
              select: { recipient: true },
            }));
          const former =
            (optOut || alias) &&
            (await tx.integration.findFirst({
              where: {
                providerIdentifier: platform,
                internalId: accountId,
                browserBindingId: null,
              },
              select: { id: true, organizationId: true },
            }));
          const binding =
            run ||
            (former && {
              organizationId: former.organizationId,
              integrationId: former.id,
            });
          if (binding) {
            const request = await tx.directMessageDeletion.create({
              data: {
                ...binding,
                scope: 'person',
                receiptId: id,
                platform,
                accountId,
                correspondentId,
              },
              select: { id: true },
            });
            jobs.push({ ...request, channels: [] });
          }
        }
        if (jobs.length || revoked.length)
          await tx.directMessagePrivacyReceipt.update({
            where: { id },
            data: { resolved: true },
          });
        return { id, jobs, revoked };
      },
      { timeout: 60000 }
    );
  }

  receipt(id: string) {
    return this.db.directMessagePrivacyReceipt.findUnique({
      where: { id },
      select: { resolved: true, pending: { take: 1, select: { id: true } } },
    });
  }

  // Unacknowledged dispatches are leased across API instances. The request
  // stays durable even if its dispatcher crashes between claim and start.
  claimDispatches() {
    return this.db.$queryRaw<{ id: string }[]>`
      UPDATE "DirectMessageDeletion" SET "retryAt" = NOW() + INTERVAL '1 minute'
      WHERE id IN (
        SELECT id FROM "DirectMessageDeletion"
        WHERE "retryAt" <= NOW() ORDER BY "retryAt", id
        LIMIT 25 FOR UPDATE SKIP LOCKED
      ) RETURNING id`;
  }

  acknowledge(deletionId: string) {
    return this.db.directMessageDeletion.updateMany({
      where: { id: deletionId },
      data: { retryAt: null },
    });
  }

  // Active uploads and failed removals have no template FK. The key still
  // belongs to the blocked namespace. Check that the deletion is still pending
  // in this query so a late activity cannot pick up a new binding's uploads.
  private templateFiles(deletionId: string, after?: string) {
    return this.db.$queryRaw<
      { id: string; storageKey: string; transferUntil: Date | null }[]
    >`
      SELECT i.id, i."storageKey",
             CASE WHEN i."templateId" IS NULL THEN i."cleanupAt" END AS "transferUntil"
      FROM "DirectMessageDeletion" d
      JOIN "DirectMessageTemplateImage" i ON starts_with(i."storageKey",
        d."organizationId" || '/' || CASE WHEN d.scope = 'workspace' THEN ''
          ELSE d."integrationId" || '/templates/' END)
      LEFT JOIN "DirectMessageTemplate" t ON t.id = i."templateId"
      WHERE d.id = ${deletionId} AND d.scope IN ('channel', 'workspace')
        AND (i."templateId" IS NULL OR (t."organizationId" = d."organizationId"
          AND (d.scope = 'workspace' OR (t."integrationId" = d."integrationId"
            AND t."archiveGeneration" = d."archiveGeneration"))))
        ${after ? Prisma.sql`AND i.id > ${after}` : Prisma.empty}
      ORDER BY i.id LIMIT 25`;
  }

  async files(deletionId: string, after: FileCursors) {
    const request = await this.db.directMessageDeletion.findUnique({
      where: { id: deletionId },
    });
    if (!request) return;
    const conversation = deletionConversationScope(request);
    if (
      request.scope === 'workspace' &&
      !(await this.db.organization.findFirst({
        where: { id: request.organizationId, deletedAt: { not: null } },
        select: { id: true },
      }))
    )
      throw Error('Invalid workspace deletion scope');
    if (request.scope !== 'person') {
      const files = await this.templateFiles(deletionId, after.template);
      if (files.length) return { kind: 'template' as const, files };
    }
    const drafts = await this.db.directMessageDraft.findMany({
      where: { conversation, id: { gt: after.draft } },
      orderBy: { id: 'asc' },
      take: 25,
      select: { id: true, storageKey: true, transferUntil: true },
    });
    if (drafts.length) return { kind: 'draft' as const, files: drafts };
    const files = await this.db.directMessageAttachment.findMany({
      where: {
        message: { conversation },
        storageKey: { not: null },
        id: { gt: after.attachment },
      },
      orderBy: { id: 'asc' },
      take: 25,
      select: { id: true, storageKey: true, transferUntil: true },
    });
    if (files.length) return { kind: 'attachment' as const, files };
  }

  cleared(ids: string[], kind: keyof FileCursors) {
    if (kind === 'template')
      return this.db.directMessageTemplateImage.deleteMany({
        where: { id: { in: ids } },
      });
    if (kind === 'draft')
      return this.db.directMessageDraft.deleteMany({
        where: { id: { in: ids } },
      });
    return this.db.directMessageAttachment.updateMany({
      where: { id: { in: ids } },
      data: { storageKey: null },
    });
  }

  async erase(deletionId: string) {
    return this.db.$transaction(
      async (tx) => {
        const empty = {
          conversations: 0,
          reactions: 0,
          optOuts: 0,
          commentRuns: 0,
          labels: 0,
          capabilities: 0,
          syncStates: 0,
          templates: 0,
        };
        const where = { id: deletionId };
        const request = await tx.directMessageDeletion.findUnique({ where });
        if (!request) return empty;
        const { organizationId, integrationId, archiveGeneration } = request;
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
        // Consume the intent in the same transaction. A failed delete rolls
        // it back too. Duplicate activities never touch a new generation.
        if (!(await tx.directMessageDeletion.deleteMany({ where })).count)
          return empty;
        const workspace = request.scope === 'workspace';
        const person = request.scope === 'person';
        if (workspace) {
          const closed = await tx.organization.findFirst({
            where: { id: organizationId, deletedAt: { not: null } },
            select: { id: true },
          });
          if (!closed || integrationId || archiveGeneration)
            throw new Error('Invalid workspace deletion scope');
        } else if (!integrationId || (!person && !archiveGeneration)) {
          throw new Error('Incomplete channel deletion scope');
        }
        const scope = workspace
          ? { organizationId }
          : { organizationId, integrationId, archiveGeneration };
        const conversation = deletionConversationScope(request);
        if (person) {
          const binding = { organizationId, integrationId, archiveGeneration };
          if (
            archiveGeneration &&
            (await tx.directMessageCapability.count({
              where: { ...binding, retired: false },
            }))
          )
            await rememberErasure(
              tx,
              binding,
              request.correspondentId!,
              conversation
            );
        } else {
          await tx.directMessageTombstone.deleteMany({ where: scope });
        }
        const reactions = await tx.directMessageReaction.deleteMany({
          where: { message: { conversation } },
        });
        // A click, receipt or reaction can predate its message and conversation.
        if (!person || archiveGeneration) {
          const where = {
            ...scope,
            ...(person && { correspondentId: request.correspondentId! }),
          };
          await tx.directAdReferral.deleteMany({ where });
          await tx.directMessageReceipt.deleteMany({ where });
          const pending = await tx.directPendingReaction.deleteMany({ where });
          reactions.count += pending.count;
        }
        // Message rows and label links follow their conversation by cascade.
        const conversations = await tx.directConversation.deleteMany({
          where: conversation,
        });
        const templates = person
          ? { count: 0 }
          : await tx.directMessageTemplate.deleteMany({ where: scope });
        const sync = person
          ? { count: 0 }
          : await tx.directMessageSync.deleteMany({ where: scope });
        const capabilities = person
          ? { count: 0 }
          : await tx.directMessageCapability.deleteMany({
              where: scope,
            });
        const labels = workspace
          ? await tx.directMessageLabel.deleteMany({
              where: { organizationId },
            })
          : { count: 0 };
        if (workspace) {
          await tx.integration.updateMany({
            where: { organizationId },
            data: {
              directMessageCleanup: false,
              directMessageUnlinkedAt: null,
            },
          });
          await tx.directMessageDeletion.deleteMany({
            where: { organizationId, scope: 'channel' },
          });
        } else if (
          archiveGeneration &&
          !(await tx.directMessageDeletion.count({
            where: {
              organizationId,
              integrationId,
              archiveGeneration: { not: null },
            },
          }))
        ) {
          await tx.integration.updateMany({
            where: { id: integrationId, organizationId },
            data: { directMessageCleanup: false },
          });
        }
        return {
          ...(person
            ? await eraseCommentReferences(tx, request)
            : { optOuts: 0, commentRuns: 0 }),
          conversations: conversations.count,
          reactions: reactions.count,
          labels: labels.count,
          capabilities: capabilities.count,
          syncStates: sync.count,
          templates: templates.count,
        };
      },
      { timeout: 60000 }
    );
  }
}
