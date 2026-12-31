import { retireComments } from '../social-comments/retire';
import { eraseCommentReferences, stopFingerprint } from './deletion.comments';
import { rememberErasure } from './deletion.tombstones';
import type { PrivacySubject } from '../../../integrations/social/privacy.callback';
import { deletionConversationScope } from './deletion.scope';
import { createHash, randomUUID } from 'node:crypto';
import { isMetaDirectMessageProvider } from '@gitroom/helpers/utils/automations.enabled';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { Prisma } from '@prisma/client';

// A Page can change owners before its old archive has finished draining.
// Channel intents keep a one-way owner reference only until erasure.
function channelOwnerKey(
  integrationId: string,
  provider: string,
  ownerId: string
) {
  return createHash('sha256')
    .update(JSON.stringify([integrationId, provider, ownerId]))
    .digest('hex');
}

// Legacy jobs predate the owner reference. Capture it while the old login
// is still known, before Page selection can replace it under the same ID.
export async function identifyPendingPageCleanup(
  tx: Prisma.TransactionClient,
  current: {
    id: string;
    providerIdentifier: string;
    rootInternalId: string | null;
    directMessageCleanup: boolean;
  } | null,
  nextOwner?: string
) {
  if (
    !current?.directMessageCleanup ||
    !current.rootInternalId ||
    !nextOwner ||
    nextOwner === current.rootInternalId ||
    !['facebook', 'instagram'].includes(current.providerIdentifier)
  )
    return;
  await tx.directMessageDeletion.updateMany({
    where: { integrationId: current.id, scope: 'channel', accountId: null },
    data: {
      accountId: channelOwnerKey(
        current.id,
        current.providerIdentifier,
        current.rootInternalId
      ),
    },
  });
}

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
    select: {
      archiveGeneration: true,
      retired: true,
      syncSeq: true,
      providerIdentifier: true,
      internalId: true,
      integration: { select: { rootInternalId: true } },
    },
  });
  if (!capability || capability.retired) return;
  const provider = capability.providerIdentifier;
  const ownerId =
    provider === 'instagram-standalone'
      ? capability.internalId
      : capability.integration.rootInternalId;
  const { id } = await tx.directMessageDeletion.create({
    data: {
      ...channel,
      scope: 'channel',
      receiptId,
      accountId:
        isMetaDirectMessageProvider(provider) && ownerId
          ? channelOwnerKey(integrationId, provider, ownerId)
          : null,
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

// The organization lock serializes this with unlink, retirement and erase.
// An unlink or deauthorization has no public status URL, so its existing
// job can carry the new receipt. Never take a job from another status URL.
async function trackChannelCleanup(
  tx: Prisma.TransactionClient,
  organizationId: string,
  binding: {
    id: string;
    providerIdentifier: string;
    directMessageCapability: {
      retired: boolean;
      archiveGeneration: string;
    } | null;
  },
  ownerId: string,
  receiptId: string
) {
  const {
    id: integrationId,
    providerIdentifier,
    directMessageCapability: capability,
  } = binding;
  const accountId = channelOwnerKey(integrationId, providerIdentifier, ownerId);
  const channel = { organizationId, integrationId, scope: 'channel' as const };
  const pending = await tx.directMessageDeletion.findMany({
    where: {
      ...channel,
      // Older jobs have no owner reference. Only follow the exact retired
      // generation still attached to this binding.
      OR: [
        { accountId },
        ...(capability?.retired
          ? [
              {
                accountId: null,
                archiveGeneration: capability.archiveGeneration,
              },
            ]
          : []),
      ],
    },
    distinct: ['archiveGeneration'],
    select: {
      id: true,
      archiveGeneration: true,
      receipt: { select: { action: true } },
    },
  });
  for (const job of pending) {
    if (job.receipt?.action === 'data-deletion') {
      // A second receipt for the same generation waits for the same worker.
      // No dispatch lease. The original erase consumes both atomically.
      await tx.directMessageDeletion.create({
        data: {
          ...channel,
          accountId,
          archiveGeneration: job.archiveGeneration,
          receiptId,
          retryAt: null,
        },
      });
    } else {
      await tx.directMessageDeletion.update({
        where: { id: job.id },
        data: { receiptId, accountId },
      });
    }
  }
  return pending.length > 0;
}

type CallbackReceipt = {
  fingerprint: string;
  platform: string;
  action: string;
};

async function claimReceipt(
  tx: Prisma.TransactionClient,
  data: CallbackReceipt,
  previous: string[]
) {
  const receipts = tx.directMessagePrivacyReceipt;
  if (previous.length) {
    const matches = await receipts.findMany({
      where: { fingerprint: { in: [data.fingerprint, ...previous] } },
      select: { id: true, fingerprint: true, resolved: true },
      orderBy: { id: 'asc' },
    });
    const prior =
      matches.find((row) => row.fingerprint === data.fingerprint) ?? matches[0];
    if (prior) {
      if (
        prior.fingerprint === data.fingerprint ||
        prior.resolved ||
        data.action !== 'data-deletion'
      )
        return { id: prior.id, claimed: false };
      // An old, unmapped owner request may be resolved once on a verified
      // retry. Compare and replace the old key in the cleanup transaction.
      const { count } = await receipts.updateMany({
        where: { id: prior.id, fingerprint: prior.fingerprint },
        data,
      });
      return {
        id: prior.id,
        claimed: count === 1,
        aliases: matches
          .filter((row) => row.id !== prior.id && !row.resolved)
          .map((row) => row.id),
      };
    }
  }
  // A concurrent delivery waits for the winning insert to commit. Scope is
  // captured exactly once, so a replay cannot target a new binding.
  const { count } = await receipts.createMany({ data, skipDuplicates: true });
  const { id } = await receipts.findUniqueOrThrow({
    where: { fingerprint: data.fingerprint },
    select: { id: true },
  });
  return { id, claimed: count === 1 };
}

export type FileCursors = Partial<
  Record<'template' | 'draft' | 'attachment', string>
>;

@Injectable()
export class DirectMessageDeletionRepository {
  constructor(private db: PrismaService) {}

  recordCallback(
    data: CallbackReceipt,
    subject?: PrivacySubject,
    previous: string[] = []
  ) {
    return this.db.$transaction(
      async (tx) => {
        const {
          id,
          claimed,
          aliases = [],
        } = await claimReceipt(tx, data, previous);
        const jobs: NonNullable<Awaited<ReturnType<typeof retireChannel>>>[] =
          [];
        const revoked: string[] = [];
        if (!claimed || !subject) return { id, jobs, revoked };
        const { issuedAt } = subject;
        const cutoff = new Date((issuedAt + 1) * 1000);
        const ownerDeletion =
          'ownerId' in subject && data.action === 'data-deletion';
        let matchedHistory = false;
        const where: Prisma.IntegrationWhereInput = {
          browserBindingId: null,
          deletedAt: ownerDeletion ? undefined : null,
          createdAt: { lt: cutoff },
          ...('accountId' in subject
            ? {
                providerIdentifier: subject.platform,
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
              deletedAt: true,
              refreshNeeded: true,
              directMessageUnlinkedAt: true,
              directMessageCleanup: true,
              directMessageCapability: true,
              socialCommentArchive: { select: { replayCutoff: true } },
            },
          });
          for (const channel of channels) {
            const capability = channel.directMessageCapability;
            // A delayed callback may acknowledge an older cleanup, but must
            // never retire a channel reconnected after the signed event.
            // Meta only signs whole seconds. In the ambiguous second of a
            // new login, protect the fresh grant even if the callback is late.
            const reconnected =
              channel.directMessageUnlinkedAt &&
              channel.directMessageUnlinkedAt.getTime() >=
                (data.platform === 'tiktok-business'
                  ? cutoff.getTime()
                  : issuedAt * 1000);
            if (ownerDeletion) {
              if (
                channel.directMessageCleanup &&
                (await trackChannelCleanup(
                  tx,
                  organizationId,
                  channel,
                  subject.ownerId,
                  id
                ))
              )
                matchedHistory = true;
              // Unlink and verified revocation retire the archives under this
              // same lock. A retired capability remains until its worker commits.
              if (
                reconnected ||
                channel.deletedAt ||
                (channel.refreshNeeded &&
                  channel.directMessageUnlinkedAt &&
                  !channel.socialCommentArchive &&
                  (!capability || capability.retired))
              ) {
                matchedHistory = true;
                continue;
              }
            }
            if (reconnected) continue;
            const validCapability =
              capability &&
              !capability.retired &&
              capability.organizationId === organizationId &&
              (data.platform !== 'tiktok-business' ||
                capability.tiktokAppId ===
                  process.env.TIKTOK_BUSINESS_CLIENT_ID) &&
              capability.internalId === channel.internalId &&
              capability.providerIdentifier === channel.providerIdentifier;
            // Account revocation applies even when messaging was never enabled.
            // A messaging-scoped correspondent ID is not a public author ID.
            if ('ownerId' in subject) {
              const replayCutoff = channel.socialCommentArchive?.replayCutoff;
              // Comments can be probed later than messages. Guard only that
              // archive with its own cutoff, independently of the DM grant.
              if (!replayCutoff || replayCutoff < cutoff)
                await retireComments(tx, organizationId, channel.id);
              else if (!validCapability) continue;
              if (validCapability) {
                const job = await retireChannel(
                  tx,
                  organizationId,
                  channel.id,
                  id
                );
                if (job) jobs.push(job);
              }
              // Invalidate old probes and token refreshes once per binding.
              revoked.push(channel.id);
              await tx.integration.update({
                where: { id: channel.id },
                data: {
                  refreshNeeded: true,
                  credentialRevision: randomUUID(),
                  // A comments-only revocation also needs a rebind boundary.
                  ...(!validCapability &&
                    isMetaDirectMessageProvider(channel.providerIdentifier) && {
                      directMessageUnlinkedAt: new Date(),
                    }),
                },
                select: { id: true },
              });
              continue;
            }
            if (validCapability) {
              const { integrationId, archiveGeneration } = capability;
              const { accountId, correspondentId } = subject;
              const { id: deletionId } = await tx.directMessageDeletion.create({
                data: {
                  scope: 'person',
                  receiptId: id,
                  organizationId,
                  integrationId,
                  archiveGeneration,
                  platform: subject.platform,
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
            }
          }
        }
        if (
          !jobs.length &&
          'accountId' in subject &&
          subject.platform !== 'tiktok-business'
        ) {
          // STOP and comment runs can outlive the archive and even an unlink.
          // Do not select any conversations or change a fresh binding here.
          const { platform, accountId, correspondentId } = subject;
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
        if (jobs.length || revoked.length || matchedHistory) {
          // Both old Facebook Login URLs could issue a distinct code for the
          // same signed deletion. Keep both pages tied to this single cleanup.
          if (aliases.length) {
            const pending = await tx.directMessageDeletion.findMany({
              where: { receiptId: id, scope: 'channel' },
              select: {
                organizationId: true,
                integrationId: true,
                archiveGeneration: true,
                accountId: true,
              },
            });
            if (pending.length)
              await tx.directMessageDeletion.createMany({
                data: aliases.flatMap((receiptId) =>
                  pending.map((row) => ({
                    ...row,
                    scope: 'channel' as const,
                    receiptId,
                    retryAt: null,
                  }))
                ),
              });
          }
          await tx.directMessagePrivacyReceipt.updateMany({
            where: { id: { in: [id, ...aliases] } },
            data: { resolved: true },
          });
        }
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
        // All receipts for a channel generation share a single cleanup.
        const intents =
          request.scope === 'channel'
            ? {
                organizationId,
                integrationId,
                archiveGeneration,
                scope: request.scope,
              }
            : where;
        if (
          !(await tx.directMessageDeletion.deleteMany({ where: intents })).count
        )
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
          await tx.directPendingMessageChange.deleteMany({ where });
          await tx.directPendingEntry.deleteMany({ where });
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
