import type { DirectMessageService } from '../direct-messages/direct-message.service';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {
  commentUploadStore,
  readPrivateUpload,
  writePrivateUpload,
} from '../../../upload/direct-message.storage';
import {
  mayModerate,
  hideKeywords,
  type KeywordHiding,
  validCommentImage,
} from '@gitroom/helpers/utils/social-comments';
import {
  type CommentPosition,
  commentFilters,
  commentQuery,
  nativeActivity,
} from './comment-query';
import { SocialMentionService } from './social-mention.service';
import { CommentLimited, CommentRequestRejected } from './comment-limits';
import type { TikTokSubscription } from '@gitroom/nestjs-libraries/integrations/social/tiktok.subscription';
import { z } from 'zod';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import {
  commentIntakeEnabled,
  instagramLikesEnabled,
  socialInboxIntakeEnabled,
  tiktokMentionsEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import {
  hideRevision,
  confirmationRequest,
  hideReferences,
  previewRequest,
  type HideScope,
} from './bulk-hide';
import { commentCursor } from './cursor';
import type {
  CommentCapabilities,
  CommentModeration,
  CommentQuery,
  SocialComment,
  HandlingChange,
  HandlingItem,
  Discussion,
  SocialPost,
} from '@gitroom/helpers/utils/social-comments';
import {
  BadGatewayException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  SocialCommentRepository,
  sameCommentBinding,
  savedMessage,
  savedPost,
  type TemplateRequest,
  type CommentViewer,
  type CommentChannel,
} from './social-comment.repository';
import { denialReason, savedDenial } from './access-denial';
import { facebookPage, facebookCommentOrders } from './facebook';
import {
  fetchStandaloneScopedId,
  InstagramAccountMismatch,
  instagramLogin,
  instagramPage,
} from './instagram';
import { tiktokBusiness, tiktokNativeOrders } from './tiktok';
import {
  needsAppScopedId,
  ownScopedId,
  type SubscriptionChannel,
} from './comment-channel';
import type { SocialCommentArchive } from '@prisma/client';
import {
  commentAccessDenied,
  CommentManagementDenied,
  InaccessibleObject,
  type PublicComment,
  type CommentReaction,
  type SocialCommentProvider,
} from './provider';

function positionEncoder(
  positions: CommentPosition[],
  encode: (position: CommentPosition) => string
) {
  return (id: string) => {
    const { sortKey } = positions.find((row) => row.id === id)!;
    return encode({ id, sortKey });
  };
}

type DirectoryPosition = {
  directory?: string;
  postId?: string;
  after?: string;
  nextId?: string;
};
type ReplyPosition = {
  visibility?: CommentQuery['visibility'];
  rootId: string;
  after: string;
  preview?: string;
  nativePostId?: string;
};

export const providers = new Map<string, SocialCommentProvider>([
  ['facebook', facebookPage],
  ['instagram-standalone', instagramLogin],
  ['tiktok-business', tiktokBusiness],
  ['instagram', instagramPage],
]);

export async function probeProviderCapabilities(
  repository: Pick<SocialCommentRepository, 'saveAppScopedId'>,
  provider: SocialCommentProvider,
  channel: CommentChannel,
  edge?: 'comments' | 'replies' | 'private'
) {
  const previous = channel.appScopedId;
  const persist = async () => {
    if (channel.appScopedId === null || channel.appScopedId === previous)
      return;
    const saved = await repository.saveAppScopedId(
      channel,
      channel.appScopedId
    );
    if (saved === null) throw new ForbiddenException();
    channel.appScopedId = saved;
  };
  let access: CommentCapabilities;
  try {
    access = await provider.capabilities(channel, edge);
  } catch (error) {
    // /me can succeed before a later access check fails. Keep the original
    // platform error so the caller can still revoke a confirmed denial.
    await persist().catch(() => {});
    throw error;
  }
  await persist();
  return access;
}

function lostReadAccess(error: unknown) {
  return (
    error instanceof ConflictException ||
    error instanceof InstagramAccountMismatch
  );
}

function matchesVisibility(
  item: SocialComment,
  visibility: CommentQuery['visibility']
) {
  return (
    visibility === 'all' ||
    (visibility === 'blocked'
      ? !!item.blocked
      : visibility === 'hidden'
      ? !!item.hidden
      : !item.hidden && !item.blocked)
  );
}

function markBlocks(items: SocialComment[], blocked: Set<string>) {
  for (const item of items)
    if (item.author?.id && blocked.has(item.author.id)) item.blocked = true;
}

function nativeVisibility(rows: Discussion[], blocked: Set<string>) {
  let total = 0;
  let visible = 0;
  for (const row of rows) {
    total += 1 + row.replies.length;
    if (blocked.size) markBlocks([row.root, ...row.replies], blocked);
    if (matchesVisibility(row.root, undefined))
      visible +=
        1 +
        row.replies.filter((item) => matchesVisibility(item, undefined)).length;
  }
  for (const row of rows)
    if (row.post.totalCommentCount !== undefined)
      row.post.visibleCommentCount = visible;
  return { totalCommentCount: total, visibleCommentCount: visible };
}

function previewReplies(row: Discussion) {
  row.replies = row.replies.sort((a, b) => {
    const direct =
      Number(!!a.parentId && a.parentId !== row.id) -
      Number(!!b.parentId && b.parentId !== row.id);
    return (
      direct ||
      Date.parse(a.publishedAt ?? '') - Date.parse(b.publishedAt ?? '') ||
      0
    );
  });
  if (row.repliesComplete && !row.replyCursor)
    row.visibleReplyCount = row.replies.length;
}

async function validatePhoto(
  platform: string,
  image: NonNullable<PublicComment['image']>
) {
  if (!image.buffer.length) throw new BadRequestException();
  const picture = sharp(image.buffer, {
    limitInputPixels: 40_000_000,
    failOn: 'warning',
  });
  const meta = await picture.metadata().catch(() => undefined);
  if (
    !meta ||
    !validCommentImage(
      platform,
      image.mimetype,
      image.buffer.length,
      meta.width,
      meta.height
    ) ||
    image.mimetype !== 'image/' + meta.format ||
    (meta.pages ?? 1) !== 1
  )
    throw new BadRequestException();
  await picture
    .resize(1, 1)
    .toBuffer()
    .catch(() => {
      throw new BadRequestException();
    });
}

type CommentRequest = CommentViewer & { reaction?: boolean };

type DiscussionViewer = CommentViewer & {
  commentLinks?: (
    accountId: string,
    provider: string,
    messageIds: string[]
  ) => ReturnType<DirectMessageService['commentLinks']>;
};

@Injectable()
export class SocialCommentService {
  constructor(
    private repository: SocialCommentRepository,
    private mentions: SocialMentionService
  ) {}

  // Do not hold a database transaction across network I/O. A revoked
  // membership or replaced binding invalidates any outstanding result.
  private async ensureCurrent(viewer: CommentViewer, channel: CommentChannel) {
    const current = await this.repository.channel(viewer);
    if (
      !sameCommentBinding(current, channel) ||
      current.refreshNeeded !== channel.refreshNeeded
    )
      throw new ForbiddenException();
  }

  private async resolve(viewer: CommentRequest, edge?: 'comments' | 'replies') {
    const channel = await this.repository.channel(viewer);
    const provider = providers.get(channel.providerIdentifier);
    if (!provider) throw new ForbiddenException();
    if (
      viewer.reaction &&
      (!provider.prepareReaction ||
        (channel.providerIdentifier === 'instagram' &&
          !instagramLikesEnabled()))
    )
      throw new ForbiddenException({ reason: 'unavailable' });
    const result = await this.probe(channel, provider, edge);
    if (result.appScopedId !== undefined)
      channel.appScopedId = result.appScopedId;
    await this.ensureCurrent(viewer, channel);
    if (
      result.archive &&
      !(await this.repository.authorizedChannel(result.archive))
    )
      throw new ForbiddenException();
    return { channel, provider, ...result };
  }

  private readonly probing = new Map<
    string,
    Promise<{
      access: CommentCapabilities;
      archive?: SocialCommentArchive;
      appScopedId?: string | null;
    }>
  >();

  private readonly resolvingScopedId = new Map<
    string,
    Promise<string | null>
  >();

  private async backfillAppScopedId(
    channel: CommentChannel,
    target?: SocialCommentArchive
  ) {
    // Never charge the identity check to a leased page or detail lookup.
    const source = target
      ? await this.repository.authorizedChannel(target, { identity: target })
      : channel;
    if (!source || !sameCommentBinding(source, channel)) return null;
    if (!needsAppScopedId(source)) return source.appScopedId;
    let scopedId: string;
    try {
      scopedId = await fetchStandaloneScopedId(source);
    } catch (error) {
      // The page or detail request has not been sent. Preserve its attempt
      // count and failure history, and defer it until the identity retry.
      if (target && error instanceof BadGatewayException) {
        const reset =
          error instanceof CommentLimited
            ? error.reset
            : await this.repository.identityRetryAt(target);
        if (reset) throw new CommentLimited(reset, false);
      }
      throw error;
    }
    return this.repository.saveAppScopedId(source, scopedId, target);
  }

  async resolveLegacyAppScopedId(
    channel: CommentChannel,
    target?: SocialCommentArchive
  ): Promise<'ready' | 'stale'> {
    if (!needsAppScopedId(channel)) return 'ready';
    // Join before reading the binding. Otherwise a second read can return
    // its old NULL snapshot just after the first request has left the map.
    const key = JSON.stringify([
      channel.id,
      channel.internalId,
      channel.credentialRevision,
      channel.scopes,
    ]);
    let work = this.resolvingScopedId.get(key);
    if (!work) {
      work = this.backfillAppScopedId(channel, target).finally(() =>
        this.resolvingScopedId.delete(key)
      );
      this.resolvingScopedId.set(key, work);
    }
    const scopedId = await work;
    if (scopedId === null) return 'stale';
    if (target) {
      const current = await this.repository.authorizedChannel(target);
      if (!current || !sameCommentBinding(current, channel)) return 'stale';
    }
    channel.appScopedId = scopedId;
    return 'ready';
  }

  private async probe(
    channel: CommentChannel,
    provider: SocialCommentProvider,
    edge?: 'comments' | 'replies'
  ) {
    if (!provider.subscribe)
      return {
        access: await probeProviderCapabilities(
          this.repository,
          provider,
          channel,
          edge
        ),
        archive: undefined,
        appScopedId: channel.appScopedId,
      };
    const key = JSON.stringify([
      channel.id,
      channel.credentialRevision,
      channel.scopes,
      channel.refreshNeeded,
      channel.checkingSubscription,
    ]);
    let work = this.probing.get(key);
    if (!work) {
      work = this.verify(channel, provider).finally(() =>
        this.probing.delete(key)
      );
      this.probing.set(key, work);
    }
    return work;
  }

  private async verify(
    channel: CommentChannel,
    provider: SocialCommentProvider
  ) {
    const archive = await this.repository.claim(channel);
    const current = () => this.repository.pending(channel, archive.probeId);
    let access: CommentCapabilities;
    let subscription: TikTokSubscription | undefined;
    try {
      access = await probeProviderCapabilities(
        this.repository,
        provider,
        channel
      );
      if (access.read && access.canSubscribe !== false) {
        const subscribed = await provider.subscribe!(channel, current).catch(
          async (error) => {
            if (commentAccessDenied(error)) throw error;
            if (channel.checkingSubscription) {
              if (
                channel.providerIdentifier === 'tiktok-business' &&
                access.reason === 'missing_consent'
              )
                await this.repository.restrictTikTokComments(
                  channel,
                  archive,
                  true
                );
              throw error;
            }
            return !!(await this.repository.authorizedChannel(archive));
          }
        );
        if (typeof subscribed === 'object') subscription = subscribed;
        if (subscription?.ready ?? subscribed)
          access = { ...access, mode: 'archive', orders: [] };
      }
    } catch (error) {
      if (commentAccessDenied(error)) {
        await this.repository.finish(channel, archive.probeId, {
          reason: denialReason(error),
          read: false,
          manage: false,
          mode: 'on-demand',
          orders: [],
        });
        throw error;
      }
      if (
        channel.checkingSubscription ||
        !(error instanceof BadGatewayException) ||
        !(await this.repository.authorizedChannel(archive))
      )
        throw error;
      // A transient failure is never evidence of fresh write authority.
      access = { read: true, manage: false, mode: 'archive', orders: [] };
    }
    const saved = await this.repository.finish(
      channel,
      archive.probeId,
      access,
      subscription
    );
    if (!saved) throw new ForbiddenException();
    if (access.read && saved.managementDenied)
      access = { ...access, manage: false, reason: 'missing_consent' };
    return {
      access,
      archive: access.mode === 'archive' ? saved : undefined,
      appScopedId: channel.appScopedId,
    };
  }

  async connected(
    saved: SubscriptionChannel,
    scheduled?: { resource: 'comments' | 'mentions'; attempts: number }
  ) {
    if (!socialInboxIntakeEnabled(saved.providerIdentifier)) return;
    const provider = providers.get(saved.providerIdentifier);
    if (!provider?.subscribe) return;
    const channel = await this.repository.connection(
      saved.id,
      saved.credentialRevision,
      scheduled && { subscriptionAttempts: scheduled.attempts }
    );
    if (channel && channel.providerIdentifier === saved.providerIdentifier) {
      if (scheduled && channel.refreshNeeded) return;
      // Both subscriptions merge fields into the same asset. Complete one
      // read-back before starting the other, even when the first fails.
      try {
        if (
          scheduled?.resource !== 'mentions' &&
          commentIntakeEnabled(channel.providerIdentifier)
        )
          await this.probe(channel, provider);
      } finally {
        if (
          scheduled?.resource !== 'comments' &&
          (channel.providerIdentifier !== 'tiktok-business' ||
            tiktokMentionsEnabled())
        )
          await this.mentions.connected(channel);
      }
    }
  }

  automationChannel(channel: import('@prisma/client').Integration) {
    return this.repository.automationChannel(channel);
  }

  async runChanged(integrationId: string, accountId: string) {
    await this.repository.runChanged(integrationId, accountId);
  }

  removedOriginal(run: import('@prisma/client').AutomationRun) {
    return this.repository.removedOriginal(run);
  }

  denyAutomationManagement(channel: CommentChannel) {
    return this.repository.denyManagement(channel);
  }

  async automaticReply(
    run: import('@prisma/client').AutomationRun,
    id: string,
    text: string,
    visibility?: import('./provider').CommentReceipt['visibility']
  ) {
    const saved = await this.repository.automaticReply(
      run,
      id,
      text,
      visibility
    );
    if (saved && run.platform.startsWith('instagram'))
      await this.complete(saved.archive, saved.postId, id);
  }

  async receive(providerId: string, payload: unknown) {
    const provider = providers.get(providerId);
    let failed: unknown;
    try {
      await this.mentions.receive(providerId, payload);
    } catch (error) {
      failed = error;
    }
    if (!commentIntakeEnabled(providerId)) {
      if (failed) throw failed;
      return;
    }
    const batches = new Map<
      string,
      { target: SocialCommentArchive; postId: string; ids: Set<string> }
    >();
    for (const event of provider?.events?.(payload) ?? []) {
      const targets = await this.repository.targets(
        providerId,
        event.accountId
      );
      for (const target of targets) {
        try {
          if (
            target.coveredPosts.length &&
            !target.coveredPosts.includes(event.post.id)
          )
            continue;
          const merged = await this.repository.merge(target, event, 'webhook');
          if (merged === 'needs_identity') {
            const channel = await this.repository.authorizedChannel(target);
            if (!channel) continue;
            const state = await this.platformRead(
              channel,
              this.resolveLegacyAppScopedId(channel, target)
            );
            if (state !== 'ready') continue;
            await this.repository.merge(target, event, 'webhook');
          }
          if (!provider?.commentDetails)
            await this.complete(target, event.post.id, event.comment.id);
          else {
            const key = JSON.stringify([target.generation, event.post.id]);
            const batch = batches.get(key) ?? {
              target,
              postId: event.post.id,
              ids: new Set<string>(),
            };
            batch.ids.add(event.comment.id);
            batches.set(key, batch);
          }
        } catch (error) {
          failed = error;
        }
      }
    }
    for (const { target, postId, ids } of batches.values()) {
      try {
        await this.complete(target, postId, [...ids]);
      } catch (error) {
        failed = error;
      }
    }
    if (failed) throw failed;
  }
  async complete(
    target: SocialCommentArchive,
    postId: string,
    commentId: string | string[]
  ) {
    const provider = providers.get(target.providerIdentifier);
    if (!provider) return;
    const jobs = await this.repository.lookups(
      target.generation,
      postId,
      commentId
    );
    if (provider.commentDetails) {
      const comments = jobs.filter((job) => job.commentId);
      while (comments.length) {
        const batch = comments.splice(0, 30);
        try {
          const channel = await this.repository.authorizedChannel(
            target,
            batch
          );
          if (!channel) return;
          const details = await provider.commentDetails(
            channel,
            postId,
            batch.map((job) => job.commentId)
          );
          for (const job of batch) {
            const comment = details.get(job.commentId);
            // Settle the lease on a partial list without synthesizing an
            // unseen parent or treating the omission as a deletion.
            await this.repository.merge(
              target,
              comment
                ? {
                    accountId: target.internalId,
                    action: 'add',
                    occurredAt: job.occurredAt,
                    post: { id: postId },
                    comment,
                  }
                : [],
              job.reconciliation ? 'reconciliation' : 'lookup',
              job
            );
          }
        } catch (error) {
          if (error instanceof ConflictException)
            await this.repository.revoke(target, error);
          await Promise.all(
            batch.map((job) => this.repository.release(job, error))
          );
          if (
            error instanceof CommentLimited ||
            error instanceof CommentRequestRejected
          )
            continue;
          await Promise.all(jobs.map((job) => this.repository.release(job)));
          throw error;
        }
      }
    }
    const results = await Promise.allSettled(
      jobs
        .filter((job) => !provider.commentDetails || !job.commentId)
        .map(async (job) => {
          try {
            const channel = await this.repository.authorizedChannel(target, [
              job,
            ]);
            if (!channel) return;
            if (
              (await this.resolveLegacyAppScopedId(channel, target)) !== 'ready'
            )
              return;
            const post =
              !job.commentId && provider.postDetail
                ? await provider.postDetail(channel, postId)
                : { id: postId };
            const comment =
              job.commentId && provider.commentDetail
                ? await provider.commentDetail(channel, postId, job.commentId)
                : { id: job.commentId, author: null };
            await this.repository.merge(
              target,
              {
                accountId: target.internalId,
                action: 'add',
                occurredAt: job.occurredAt,
                post,
                comment,
              },
              job.reconciliation ? 'reconciliation' : 'lookup',
              job
            );
          } catch (error) {
            if (error instanceof InaccessibleObject) {
              await this.repository.merge(
                target,
                {
                  accountId: target.internalId,
                  action: job.commentId ? 'delete' : 'withdraw-post',
                  occurredAt: job.occurredAt,
                  post: { id: postId },
                  comment: { id: job.commentId, author: null },
                },
                job.reconciliation ? 'reconciliation' : 'lookup',
                job
              );
              return;
            }
            if (lostReadAccess(error)) {
              await this.repository.revoke(target, error);
              return;
            }
            await this.repository.release(job, error);
            if (
              error instanceof CommentLimited ||
              error instanceof CommentRequestRejected
            )
              return;
            throw error;
          }
        })
    );
    if (target.keywordHiding || jobs.length)
      await this.hideMatches(
        target,
        provider,
        postId,
        jobs.some((job) => !job.commentId) ? [''] : [commentId].flat()
      );
    if (results.some((result) => result.status === 'rejected'))
      throw new Error('Comment lookup unavailable');
  }

  private async hideMatches(
    archive: SocialCommentArchive,
    provider: SocialCommentProvider,
    postId: string,
    ids: string[]
  ) {
    if (!provider.moderate) return;
    const candidates = await this.repository.pendingKeywords(
      archive,
      postId,
      ids
    );
    for (const row of candidates) {
      const item = savedMessage(row);
      const rootId = item.rootId;
      const matchedKeywords = archive.hideKeywords.filter((phrase) =>
        item.text?.toLowerCase().includes(phrase.toLowerCase())
      );
      const channel = await this.repository.authorizedChannel(archive);
      let dispatched = false;
      let uncertain = false;
      let confirmed = false;
      try {
        if (
          !channel ||
          !archive.keywordHiding ||
          !matchedKeywords.length ||
          !rootId ||
          !item.author?.id ||
          item.hidden !== false ||
          row.editedAt
        )
          continue;
        const access = await probeProviderCapabilities(
          this.repository,
          provider,
          channel
        );
        if (
          item.author.id === ownScopedId(channel) ||
          !mayModerate(
            channel.providerIdentifier,
            access,
            savedPost(row.post),
            item,
            'hide',
            channel.internalId
          )
        )
          continue;
        dispatched = await this.repository.claimKeywordHide(
          archive,
          channel,
          row
        );
        if (!dispatched) continue;
        const visibility = await provider.moderate(channel, {
          postId,
          rootId,
          targetId: item.id,
          key: row.id,
          action: 'hide',
        });
        confirmed = visibility === 'hidden';
      } catch (error) {
        if (error instanceof CommentManagementDenied && channel)
          await this.repository.denyManagement(channel);
        else if (lostReadAccess(error))
          await this.repository.revoke(archive, error);
        else if (error instanceof BadGatewayException) uncertain = dispatched;
        else if (
          !(
            error instanceof BadRequestException ||
            error instanceof CommentLimited ||
            error instanceof ForbiddenException ||
            error instanceof UnprocessableEntityException ||
            error instanceof InaccessibleObject
          )
        )
          throw error;
      } finally {
        if (!confirmed)
          await this.repository.releaseKeywordHide(row, dispatched, uncertain);
      }
      if (confirmed)
        await this.repository.merge(
          archive,
          {
            accountId: archive.internalId,
            action: 'visibility',
            post: { id: postId },
            comment: {
              id: item.id,
              author: null,
              rootId,
              visibility: 'hidden',
              hidden: true,
              matchedKeywords,
            },
          },
          'write'
        );
    }
  }

  async watermarks(
    viewer: CommentViewer,
    subject: { id: string; iat?: number; conflictId: string | null },
    mentions = false
  ) {
    const marks = new Map<string, { version: string; generation: string }>();
    if (!subject?.id || subject.conflictId) return marks;
    const mark = await this.repository
      .live(viewer, subject.id, mentions)
      .catch(() => undefined);
    if (mark && !AuthService.issuedBefore(subject, mark.sessionsValidAfter))
      marks.set(viewer.integrationId, {
        version: String(mentions ? mark.mentionVersion : mark.version),
        generation: mark.generation,
      });
    return marks;
  }

  // All comment writes pass through this check. A provider-specific refusal
  // must not disconnect the account or stop comment delivery.
  async write<T>(
    viewer: CommentRequest,
    action: (
      provider: SocialCommentProvider,
      channel: CommentChannel,
      access: CommentCapabilities,
      archive?: SocialCommentArchive
    ) => Promise<T>
  ): Promise<T> {
    const { channel, provider, access, archive } = await this.authorized(
      viewer
    );
    const denied = () =>
      new UnprocessableEntityException({
        reason:
          channel.providerIdentifier === 'instagram' ||
          access.actions?.reply === 'role'
            ? 'role'
            : 'missing_consent',
        manage: false,
      });
    if (!access.manage) throw denied();
    try {
      const value = await action(provider, channel, access, archive);
      await this.ensureCurrent(viewer, channel);
      return value;
    } catch (error) {
      if (error instanceof ConflictException)
        await this.repository.revoke(archive ?? channel, error);
      if (error instanceof InaccessibleObject) {
        if (archive && error.objectId)
          await this.repository.withdrawRestricted(archive, error.objectId);
        throw new BadRequestException();
      }
      if (!(error instanceof CommentManagementDenied)) throw error;
      await this.repository.denyManagement(channel);
      throw denied();
    }
  }

  async mute(viewer: CommentViewer, body: unknown) {
    const base = z.object({
      postId: z.string().min(1).max(512),
      muted: z.boolean(),
    });
    const parsed = z
      .union([
        base.extend({ generation: z.string().min(1) }).strict(),
        base.extend({ reference: z.string().min(1) }).strict(),
      ])
      .safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { postId, muted } = parsed.data;
    if ('generation' in parsed.data) {
      const { generation } = parsed.data;
      const { channel, access } = await this.savedSession(viewer, generation);
      if (!access.manage) throw new ForbiddenException();
      return this.repository.mute(viewer, channel, generation, postId, muted);
    }
    const channel = await this.repository.channel(viewer);
    if (!('reference' in parsed.data)) throw new BadRequestException();
    const proof = this.muteReferences(viewer, channel).decode(
      parsed.data.reference
    );
    if (proof.postId !== postId || Date.now() > proof.until)
      throw new ForbiddenException();
    return this.repository.mute(viewer, channel, undefined, postId, muted);
  }

  async blockedUsers(viewer: CommentViewer) {
    const { channel, provider, access } = await this.authorized(viewer);
    if (!provider.block) throw new BadRequestException();
    const rows = await this.repository.blockedUsers(channel);
    await this.ensureCurrent(viewer, channel);
    return {
      rows,
      canUnblock: access.manage && access.actions?.unblock === 'allowed',
    };
  }

  async block(viewer: CommentViewer, body: unknown) {
    const id = z.string().min(1).max(512);
    const base = z.object({
      key: z.string().uuid(),
      authorId: z
        .string()
        .regex(/^[0-9]+$/)
        .max(64),
    });
    const input = z
      .discriminatedUnion('blocked', [
        base
          .extend({ blocked: z.literal(true), postId: id, targetId: id })
          .strict(),
        base.extend({ blocked: z.literal(false) }).strict(),
      ])
      .safeParse(body);
    if (!input.success) throw new BadRequestException();
    const data = input.data;
    const { blocked, authorId, key } = data;
    return this.write(viewer, async (provider, channel, access) => {
      if (blocked && authorId === channel.internalId)
        throw new BadRequestException();
      if (!provider.block || !provider.prepareModeration)
        throw new BadRequestException();
      if (access.actions?.[blocked ? 'block' : 'unblock'] !== 'allowed')
        throw new UnprocessableEntityException({ reason: 'role' });
      const existing = await this.repository.reserveWrite(
        viewer,
        channel,
        key,
        data
      );
      if (existing?.confirmed) return { status: 'confirmed' };
      if (existing) {
        const observed = await provider.checkBlock?.(channel, authorId);
        if (observed?.blocked !== blocked) return { status: 'uncertain' };
        await this.repository.confirmBlock(
          channel,
          key,
          authorId,
          blocked,
          observed.name
        );
        return { status: 'confirmed' };
      }
      let dispatched = false;
      try {
        let name: string | undefined;
        if (data.blocked) {
          const { target } = await provider.prepareModeration(channel, {
            targetId: data.targetId,
            postId: data.postId,
          });
          if (target.ownership !== 'visitor' || target.author?.id !== authorId)
            throw new BadRequestException();
          name = target.author.name;
        } else if (
          !(await this.repository.blockedUsers(channel)).some(
            (row) => row.authorId === authorId
          )
        )
          throw new BadRequestException();
        await this.ensureCurrent(viewer, channel);
        dispatched = true;
        await provider.block(channel, authorId, blocked);
        await this.repository.confirmBlock(
          channel,
          key,
          authorId,
          blocked,
          name
        );
        return { status: 'confirmed' };
      } catch (error) {
        if (
          !dispatched ||
          error instanceof BadRequestException ||
          error instanceof ConflictException ||
          error instanceof CommentLimited
        ) {
          await this.repository.releaseWrite(viewer, key);
          throw error;
        }
        if (error instanceof BadGatewayException)
          return { status: 'uncertain' };
        throw error;
      }
    });
  }

  async keywordHiding(viewer: CommentViewer): Promise<KeywordHiding> {
    const { archive, access, channel } = await this.authorized(viewer);
    return {
      generation: archive?.generation,
      enabled: !!archive?.keywordHiding,
      keywords: archive?.hideKeywords ?? [],
      canManage:
        !!archive?.manage &&
        access.manage &&
        (channel.providerIdentifier !== 'facebook' ||
          access.actions?.hide === 'allowed'),
    };
  }

  async saveKeywordHiding(
    viewer: CommentViewer,
    body: unknown
  ): Promise<KeywordHiding> {
    const parsed = z
      .object({
        generation: z.string().min(1),
        enabled: z.boolean(),
        keywords: z.string().transform(hideKeywords),
      })
      .strict()
      .safeParse(body);
    if (
      !parsed.success ||
      (parsed.data.enabled && !parsed.data.keywords.length)
    )
      throw new BadRequestException();
    const { generation, enabled, keywords } = parsed.data;
    return this.write(viewer, async (_, channel, access, archive) => {
      if (
        archive?.generation !== generation ||
        (channel.providerIdentifier === 'facebook' &&
          access.actions?.hide !== 'allowed')
      )
        throw new ForbiddenException();
      await this.repository.saveKeywordHiding(
        viewer,
        channel,
        generation,
        enabled,
        keywords
      );
      return { generation, enabled, keywords, canManage: true };
    });
  }

  async moderate(viewer: CommentViewer, body: unknown) {
    const id = z.string().min(1).max(512);
    const parsed = z
      .object({
        key: z.string().uuid(),
        postId: id,
        rootId: id,
        targetId: id,
        action: z.enum(['hide', 'restore', 'delete']),
      })
      .strict()
      .safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const input = parsed.data as CommentModeration;
    const { key, rootId, action } = input;
    return this.write(viewer, async (provider, channel, access, archive) => {
      if (!provider.prepareModeration || !provider.moderate)
        throw new BadRequestException();
      const previous = await this.repository.reserveWrite(
        viewer,
        channel,
        key,
        input
      );
      if (previous?.confirmed) return { status: 'confirmed' };
      if (
        previous &&
        action === 'delete' &&
        archive &&
        (await this.repository.deletionRecorded(
          archive,
          input.postId,
          input.targetId
        ))
      ) {
        await this.repository.confirmWrite(viewer, key);
        return { status: 'confirmed' };
      }
      let dispatched = false;
      try {
        const { post, target } = await provider.prepareModeration(
          channel,
          input
        );
        if (target.rootId !== rootId) throw new BadRequestException();
        if (
          !mayModerate(
            channel.providerIdentifier,
            access,
            post,
            target,
            action,
            channel.internalId
          )
        )
          throw new UnprocessableEntityException({ reason: 'role' });
        await this.ensureCurrent(viewer, channel);
        const hidden = action === 'hide';
        let visibility: SocialComment['visibility'];
        if (action !== 'delete' && target.hidden === hidden)
          visibility = target.visibility ?? (hidden ? 'hidden' : 'public');
        else {
          if (previous) return { status: 'uncertain' };
          dispatched = true;
          visibility = await provider.moderate(channel, input);
        }
        await this.ensureCurrent(viewer, channel);
        if (archive) {
          const children: string[] = [];
          await this.repository.merge(
            archive,
            {
              accountId: channel.internalId,
              action: action === 'delete' ? 'delete' : 'visibility',
              post,
              comment: {
                ...target,
                hidden: visibility === 'hidden',
                visibility,
              },
            },
            'write',
            undefined,
            undefined,
            children
          );
          // A failed child lookup stays queued. It cannot undo a confirmed deletion.
          if (children.length)
            await this.complete(archive, post.id, children.slice(0, 10)).catch(
              () => {}
            );
          if (
            action === 'restore' &&
            channel.providerIdentifier === 'tiktok-business' &&
            rootId === target.id &&
            target.replyCount !== 0 &&
            (!archive.coveredPosts.length ||
              archive.coveredPosts.includes(post.id))
          ) {
            // Hidden TikTok roots cannot supply a reply page. After a verified
            // restore, load readable history without qualifying new arrivals.
            let cursor: string | null = JSON.stringify({
              video: post.id,
              embedded: [],
            });
            const visited = new Set<string>();
            while (cursor && !visited.has(cursor)) {
              visited.add(cursor);
              await this.ensureCurrent(viewer, channel);
              const occurredAt = new Date();
              const page = await provider
                .replies(channel, rootId, cursor)
                .catch(() => undefined);
              if (!page) break;
              cursor = page.cursor;
              await this.repository.merge(
                archive,
                page.rows.map((comment) => ({
                  post: { id: post.id },
                  accountId: channel.internalId,
                  action: 'add',
                  occurredAt,
                  comment,
                })),
                'import'
              );
            }
          }
        }
        await this.repository.confirmWrite(viewer, key);
        return { status: 'confirmed' };
      } catch (error) {
        if (
          !previous &&
          (!dispatched ||
            error instanceof BadRequestException ||
            error instanceof CommentManagementDenied ||
            error instanceof ConflictException ||
            error instanceof CommentLimited)
        ) {
          await this.repository.releaseWrite(viewer, key);
          throw error;
        }
        if (
          error instanceof BadGatewayException ||
          (previous &&
            (error instanceof InaccessibleObject ||
              error instanceof BadRequestException))
        )
          return { status: 'uncertain' };
        throw error;
      }
    });
  }

  async upload(viewer: CommentViewer, image?: PublicComment['image']) {
    if (!image) throw new BadRequestException();
    return this.write(viewer, async (_, channel) => {
      await validatePhoto(channel.providerIdentifier, image);
      const draft = await this.repository.reserveUpload(viewer, channel, {
        mimeType: image.mimetype,
        byteSize: image.buffer.length,
        digest: createHash('sha256').update(image.buffer).digest('hex'),
      });
      try {
        await writePrivateUpload(commentUploadStore(draft), image.buffer);
      } catch {
        await this.repository.expireUpload(draft.id);
        throw new ServiceUnavailableException({ reason: 'upload_failed' });
      }
      return {
        uploadId: draft.id,
        kind: 'image',
        mimeType: draft.mimeType,
        byteSize: draft.byteSize,
      };
    });
  }

  async send(
    viewer: CommentViewer,
    body: unknown,
    image?: PublicComment['image']
  ) {
    const action = z
      .object({ key: z.string().uuid(), postId: z.string().min(1) })
      .strict();
    const parsed = z
      .union([
        action.extend({
          targetId: z.string().min(1).optional(),
          audience: z.literal('friends_only').optional(),
          uploadId: z.string().uuid().optional(),
          text: z.string(),
        }),
        action.extend({
          targetId: z.string().min(1),
          text: z.string().min(1),
          edit: z.literal(true),
        }),
        action.extend({ commentingEnabled: z.boolean() }),
        action.extend({ targetId: z.string().min(1), liked: z.boolean() }),
      ])
      .safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const request = { ...viewer, reaction: 'liked' in parsed.data };
    return this.write(request, async (provider, channel, access, archive) => {
      const input = parsed.data as
        | PublicComment
        | CommentReaction
        | { key: string; postId: string; commentingEnabled: boolean };
      const setting = 'commentingEnabled' in input;
      const reaction = 'liked' in input;
      if (
        !setting &&
        !reaction &&
        input.audience &&
        (!input.targetId || channel.providerIdentifier !== 'tiktok-business')
      )
        throw new BadRequestException();
      if (
        !setting &&
        !reaction &&
        input.edit &&
        (image || channel.providerIdentifier !== 'facebook')
      )
        throw new BadRequestException();
      const uploadId =
        'uploadId' in parsed.data ? parsed.data.uploadId : undefined;
      let replay: Awaited<ReturnType<SocialCommentRepository['reserveWrite']>>;
      if (uploadId) {
        if (image) throw new BadRequestException();
        const draft = await this.repository.upload(viewer, channel, uploadId);
        const bytes =
          draft &&
          (await readPrivateUpload(
            commentUploadStore(draft),
            draft.byteSize
          ).catch(() => undefined));
        if (
          draft &&
          bytes &&
          createHash('sha256').update(bytes).digest('hex') === draft.digest
        ) {
          image = { buffer: bytes, mimetype: draft.mimeType };
        } else {
          // Expiry or cleanup may race a receipt check. Only a matching
          // reservation can proceed without bytes, and only to verification.
          replay = await this.repository.reserveWrite(
            viewer,
            channel,
            input.key,
            parsed.data,
            true
          );
          if (!replay) {
            if (draft && !bytes)
              throw new ServiceUnavailableException({
                reason: 'upload_failed',
              });
            throw new BadRequestException({ reason: 'upload_unavailable' });
          }
          if (replay.confirmed) return { status: 'confirmed' };
          if (!replay.attachmentFingerprint) return { status: 'uncertain' };
        }
      }
      if (image) {
        if (setting || reaction) throw new BadRequestException();
        if (!uploadId) await validatePhoto(channel.providerIdentifier, image);
      } else if (!replay && !setting && !reaction && !input.text.trim())
        throw new BadRequestException();
      const operation = reaction
        ? await provider.prepareReaction?.(channel, input, access)
        : setting
        ? await provider.prepareSwitch?.(
            channel,
            input.postId,
            input.commentingEnabled
          )
        : await provider.prepareSend?.(
            channel,
            { ...input, image, verifyImage: !!replay },
            access
          );
      if (!operation) throw new BadRequestException();
      if (
        operation.replyAuthors?.length &&
        (await this.repository.blockedUsers(channel)).some(({ authorId }) =>
          operation.replyAuthors!.includes(authorId)
        )
      )
        throw new UnprocessableEntityException({ reason: 'blocked' });
      const { post, dispatch, rootId, verify } = operation;
      await this.ensureCurrent(viewer, channel);
      const { key } = parsed.data;
      const previous =
        replay ??
        (await this.repository.reserveWrite(
          viewer,
          channel,
          key,
          image && !uploadId
            ? {
                ...parsed.data,
                image: createHash('sha256').update(image.buffer).digest('hex'),
              }
            : parsed.data
        ));
      if (previous?.confirmed) return { status: 'confirmed' };
      let result;
      try {
        result = previous
          ? await verify?.(previous.startedAt, previous.attachmentFingerprint)
          : await dispatch(async (fingerprint) => {
              await this.ensureCurrent(viewer, channel);
              await this.repository.recordAttachment(
                viewer,
                channel,
                key,
                fingerprint
              );
            });
      } catch (error) {
        if (
          !previous &&
          (error instanceof BadRequestException ||
            error instanceof UnprocessableEntityException ||
            error instanceof CommentManagementDenied ||
            error instanceof ConflictException ||
            error instanceof ForbiddenException ||
            error instanceof CommentLimited)
        ) {
          await this.repository.releaseWrite(viewer, key);
          throw error;
        }
        if (!(error instanceof BadGatewayException)) throw error;
      }
      if (!result) return { status: 'uncertain' };
      await this.ensureCurrent(viewer, channel);
      if (archive)
        await this.repository.merge(
          archive,
          {
            accountId: channel.internalId,
            action: reaction
              ? 'reaction'
              : setting
              ? 'post'
              : input.edit
              ? 'edit'
              : 'add',
            post,
            comment: reaction
              ? {
                  id: input.targetId,
                  author: null,
                  reaction: input.liked ? 'like' : 'none',
                }
              : setting
              ? { id: '', author: null }
              : {
                  id: result.id,
                  parentId: input.edit ? operation.parentId : input.targetId,
                  rootId,
                  text: input.text,
                  attachments: result.attachments,
                  visibility: result.visibility,
                  author: { id: channel.internalId },
                  publishedAt: result.publishedAt,
                },
          },
          'write'
        );
      await this.repository.confirmWrite(viewer, key);
      if (uploadId) await this.repository.expireUpload(uploadId);
      if (
        archive &&
        !setting &&
        !reaction &&
        !result.publishedAt &&
        channel.providerIdentifier.startsWith('instagram')
      )
        await this.complete(archive, post.id, result.id).catch(() => {
          // The receipt is final. The saved lookup retries independently.
        });
      return { status: 'confirmed', id: setting ? undefined : result.id };
    });
  }

  templates(viewer: CommentViewer, id?: string) {
    return this.templateAccess(
      viewer,
      id ? { type: 'get', id } : { type: 'list' }
    );
  }

  saveTemplate(viewer: CommentViewer, input: unknown, id?: string) {
    const required = z.string().regex(/\S/);
    const parsed = z
      .object({ title: required, body: required })
      .strict()
      .safeParse(input);
    if (!parsed.success) throw new BadRequestException();
    const { title, body } = parsed.data;
    return this.templateAccess(viewer, {
      type: 'save',
      data: { title, body },
      id,
    });
  }

  deleteTemplate(viewer: CommentViewer, id: string) {
    return this.templateAccess(viewer, { type: 'remove', id });
  }

  private templateAccess(viewer: CommentViewer, request: TemplateRequest) {
    return this.write(viewer, (_, channel, access) => {
      const reply = access.actions?.reply;
      if (reply && reply !== 'allowed')
        throw new UnprocessableEntityException({ reason: reply });
      return this.repository.templates(viewer, channel, request);
    });
  }

  async capabilities(viewer: CommentViewer) {
    return (await this.resolve(viewer)).access;
  }
  async authorized(viewer: CommentRequest, edge?: 'comments' | 'replies') {
    const session = await this.resolve(viewer, edge);
    if (!session.access.read) throw new ConflictException(session.access);
    return session;
  }
  private async savedPage<T extends { id: string }>(
    viewer: CommentViewer,
    channel: CommentChannel,
    archive: SocialCommentArchive,
    rows: T[],
    encode: (after: string) => string,
    limit = 20
  ) {
    await this.ensureCurrent(viewer, channel);
    if (!(await this.repository.authorizedChannel(archive)))
      throw new ForbiddenException();
    return {
      rows: rows.slice(0, limit),
      cursor: rows.length > limit ? encode(rows[limit - 1].id) : null,
      version: String(archive.version),
      generation: archive.generation,
    };
  }

  private async blockedIds(channel: CommentChannel) {
    return new Set(
      channel.providerIdentifier === 'facebook'
        ? (await this.repository.blockedUsers(channel)).map(
            (user) => user.authorId
          )
        : []
    );
  }

  // On demand, prove ownership and management from the authorized directory
  // without copying post content or probing the provider again on mute.
  private muteReferences(viewer: CommentViewer, channel: CommentChannel) {
    return commentCursor<{ postId: string; until: number }>(
      channel,
      JSON.stringify(['mute', viewer.userId, channel.scopes])
    );
  }

  private async nativeMutes(
    viewer: CommentViewer,
    channel: CommentChannel,
    access: CommentCapabilities,
    posts: SocialPost[],
    filter: CommentQuery['mute'] = 'all'
  ) {
    const muted = new Set(
      (await this.repository.mutedPosts(channel, posts)).map(
        (item) => item.postId
      )
    );
    const refs = this.muteReferences(viewer, channel);
    return posts.filter((post) => {
      if (muted.has(post.id)) post.muted = true;
      if (access.manage && post.access === 'owner')
        post.muteReference = refs.encode({
          postId: post.id,
          until: Date.now() + 15 * 60 * 1000,
        });
      return filter === 'all' || !!post.muted === (filter === 'muted');
    });
  }

  private async directory(channel: CommentChannel, posts: SocialPost[]) {
    const references = commentCursor<SocialPost>(channel, 'post');
    await this.repository.labelPublications(channel, posts);
    for (const post of posts) {
      const { id, access, nativeOrder } = post;
      post.reference = references.encode({ id, access, nativeOrder });
    }
  }

  // A platform can revoke an on-demand grant between scheduled checks.
  // Object visibility and temporary failures say nothing about that grant.
  private async platformRead<T>(channel: CommentChannel, result: Promise<T>) {
    try {
      return await result;
    } catch (error) {
      if (lostReadAccess(error)) await this.repository.revoke(channel, error);
      throw error;
    }
  }

  async posts(
    viewer: CommentViewer,
    cursor?: string,
    generation?: string,
    raw: unknown = {}
  ) {
    const query = commentQuery(raw, 'posts');
    const { channel, provider, archive, access } =
      generation === undefined
        ? await this.inboxSession(viewer)
        : await this.savedSession(viewer, generation);
    if (
      archive &&
      (!archive.coveredPosts.length ||
        Object.keys(query).some((key) => key !== 'mute'))
    ) {
      const pages = commentCursor<CommentPosition>(
        channel,
        JSON.stringify(['posts-v2', archive.generation, query])
      );
      const { rows, total, positions } = await this.repository.posts(
        archive,
        cursor === undefined ? undefined : pages.decode(cursor),
        query
      );
      return {
        total,
        ...(await this.savedPage(
          viewer,
          channel,
          archive,
          rows,
          positionEncoder(positions, pages.encode)
        )),
        access,
      };
    }
    const { visibility, mute, ...remaining } = query;
    if (Object.keys(remaining).length) throw new BadRequestException();
    const pages = commentCursor<string>(
      channel,
      JSON.stringify(['posts', visibility, mute])
    );
    const page = await this.platformRead(
      channel,
      provider.posts(
        channel,
        cursor === undefined ? undefined : pages.decode(cursor)
      )
    );
    page.rows = await this.nativeMutes(
      viewer,
      channel,
      access,
      page.rows,
      mute
    );
    await this.directory(channel, page.rows);
    await this.ensureCurrent(viewer, channel);
    const blocked = await this.blockedIds(channel);
    for (const post of page.rows)
      if (
        post.embeddedComments &&
        blocked.size &&
        post.visibleCommentCount !== undefined
      )
        post.visibleCommentCount = nativeVisibility(
          post.embeddedComments.rows,
          blocked
        ).visibleCommentCount;
    if (visibility === 'hidden' || visibility === 'blocked') {
      const matching: SocialPost[] = [];
      for (const post of page.rows) {
        let after: string | undefined;
        const seen = new Set<string>();
        do {
          const comments = await this.platformRead(
            channel,
            provider.onDemandComments
              ? provider.onDemandComments(channel, post, after, undefined, () =>
                  this.ensureCurrent(viewer, channel)
                )
              : provider.comments(channel, post, after)
          );
          await this.ensureCurrent(viewer, channel);
          const counts = nativeVisibility(comments.rows, blocked);
          const complete =
            !after &&
            !comments.cursor &&
            comments.rows.every(
              (row) => row.repliesComplete && !row.replyCursor
            );
          let matched = false;
          for (const row of comments.rows) {
            if (
              await this.visibleDiscussion(
                viewer,
                channel,
                provider,
                row,
                visibility
              )
            ) {
              post.match ??= row.match;
              matched = true;
              break;
            }
          }
          // The matching subset cannot establish post-wide counts.
          if (matched) {
            matching.push(complete ? { ...post, ...counts } : post);
            break;
          }
          after = comments.cursor ?? undefined;
          if (after && seen.has(after)) throw new BadGatewayException();
          if (after) seen.add(after);
        } while (after);
      }
      page.rows = matching;
    }
    // A restricted COMMENT subscription has no notifications for the
    // remainder of the directory. Each uncovered video stays on demand.
    if (archive) {
      if (!(await this.repository.authorizedChannel(archive)))
        throw new ForbiddenException();
      const references = commentCursor<string>(channel, 'native-post');
      for (const post of page.rows) {
        delete post.reference;
        if (!archive.coveredPosts.includes(post.id))
          post.nativeOrder = references.encode(post.id);
      }
    }
    return {
      access,
      generation: archive?.generation,
      version: archive ? String(archive.version) : undefined,
      rows: page.rows.map(({ embeddedComments, ...post }) => post),
      cursor: page.cursor && pages.encode(page.cursor),
    };
  }

  async previewHide(viewer: CommentViewer, body: unknown) {
    const { items, scope } = previewRequest(body);
    return { targets: await this.hideProposals(viewer, scope, items) };
  }

  private async hideProposals(
    viewer: CommentViewer,
    scope: HideScope,
    items: HandlingItem[]
  ) {
    const { channel, access, provider } = await this.savedSession(
      viewer,
      scope.generation
    );
    if (
      !access.manage ||
      !provider.moderate ||
      (channel.providerIdentifier === 'facebook' &&
        access.actions?.hide !== 'allowed')
    )
      throw new ForbiddenException();
    const references = hideReferences(channel, viewer.userId, scope);
    const rows = await this.repository.hideCandidates(
      viewer,
      channel,
      scope,
      items.map((i) => i.discussionId)
    );
    const candidates = new Map(rows.map((row) => [row.rootId, row]));
    const targets = items.flatMap(
      ({ discussionId, lastSeenVisitorCommentId }) => {
        const row = candidates.get(discussionId);
        if (
          !row ||
          !lastSeenVisitorCommentId ||
          row.visitorId !== lastSeenVisitorCommentId
        )
          return [];
        const { id: targetId, text, author, attachments } = savedMessage(row);
        if (!author?.id || (!text?.trim() && !attachments?.length)) return [];
        const reference = references.encode({
          discussionId,
          lastSeenVisitorCommentId,
          targetId,
          postId: row.platformPostId,
          revision: hideRevision(row),
        });
        return [{ discussionId, targetId, text, author, reference }];
      }
    );
    return targets;
  }

  async bulkHide(viewer: CommentViewer, body: unknown) {
    const { scope, references } = confirmationRequest(body);
    const saved = await this.savedSession(viewer, scope.generation);
    const signed = hideReferences(saved.channel, viewer.userId, scope);
    const items = references.map(signed.decode);
    if (new Set(items.map((i) => i.discussionId)).size !== items.length)
      throw new BadRequestException();
    return this.write(viewer, async (provider, channel, access, archive) => {
      if (
        !archive ||
        archive.generation !== scope.generation ||
        !provider.moderate ||
        (channel.providerIdentifier === 'facebook' &&
          access.actions?.hide !== 'allowed')
      )
        throw new ForbiddenException();
      const proposals = await this.hideProposals(viewer, scope, items);
      const eligible = new Set(proposals.map((p) => p.reference));
      const result = { hidden: 0, skipped: 0, failed: 0 };
      for (const [index, item] of items.entries()) {
        if (!eligible.has(references[index])) {
          result.skipped++;
          continue;
        }
        const { discussionId: rootId, targetId, postId } = item;
        const key = createHash('sha256')
          .update(JSON.stringify(['bulk-hide', scope.key, targetId]))
          .digest('hex');
        const input = {
          rootId,
          targetId,
          postId,
          key,
          action: 'hide',
        } as const;
        const claimed = await this.repository.hideCandidates(
          viewer,
          channel,
          scope,
          [rootId],
          { item, key }
        );
        if (!claimed.length) {
          result.skipped++;
          continue;
        }
        let status;
        try {
          status = await provider.moderate(channel, input);
        } catch (error) {
          if (error instanceof CommentManagementDenied)
            await this.repository.denyManagement(channel);
          else if (error instanceof ConflictException)
            await this.repository.revoke(archive, error);
          else if (
            !(
              error instanceof BadGatewayException ||
              error instanceof BadRequestException ||
              error instanceof ForbiddenException ||
              error instanceof UnprocessableEntityException ||
              error instanceof InaccessibleObject
            )
          )
            throw error;
          // A gateway failure may follow a successful hide. Retain that
          // reservation until verification. Rate limits explicitly reject
          // the request, so a new review may safely try again.
          if (
            !(error instanceof BadGatewayException) ||
            error instanceof CommentLimited
          )
            await this.repository.rejectHide(viewer, key);
        }
        if (status !== 'hidden') {
          result.failed++;
          continue;
        }
        await this.repository.merge(
          archive,
          {
            accountId: channel.internalId,
            action: 'visibility',
            post: { id: postId },
            comment: {
              id: targetId,
              author: null,
              rootId,
              visibility: 'hidden',
              hidden: true,
            },
          },
          'write'
        );
        await this.repository.confirmWrite(viewer, key);
        result.hidden++;
      }
      return result;
    });
  }

  async handle(viewer: CommentViewer, body: unknown) {
    const item = z
      .object({
        discussionId: z.string().min(1),
        lastSeenVisitorCommentId: z.string().min(1).nullable().optional(),
      })
      .strict();
    const target = {
      generation: z.string().min(1),
      handled: z.boolean(),
    };
    const matching = z
      .object({
        ...target,
        allMatching: z.literal(true),
        excludedIds: z
          .array(z.string().min(1))
          .refine((ids) => new Set(ids).size === ids.length),
        query: commentFilters.strict(),
      })
      .strict();
    const input = z
      .union([
        matching.extend({ view: z.literal('list') }),
        matching.extend({ view: z.literal('detail'), post: z.string().min(1) }),
        item.extend(target),
        z
          .object({
            ...target,
            items: z
              .array(item)
              .min(1)
              .refine(
                (items) =>
                  new Set(items.map((item) => item.discussionId)).size ===
                  items.length
              ),
          })
          .strict(),
      ])
      .safeParse(body);
    if (
      !input.success ||
      ('discussionId' in input.data &&
        input.data.handled &&
        input.data.lastSeenVisitorCommentId === undefined)
    )
      throw new BadRequestException();
    const channel = await this.repository.channel(viewer);
    return this.repository.handle(
      viewer,
      channel,
      ('allMatching' in input.data
        ? {
            ...input.data,
            query: commentQuery(input.data.query, input.data.view),
          }
        : input.data) as HandlingChange
    );
  }

  // Revalidating a known archive after a local transition must not probe
  // the provider. A changed binding invalidates the entire view.
  private async savedSession(viewer: CommentViewer, generation: string) {
    if (typeof generation !== 'string') throw new BadRequestException();
    const channel = await this.repository.channel(viewer);
    const provider = providers.get(channel.providerIdentifier);
    if (!provider) throw new ForbiddenException();
    const archive = await this.repository.savedArchive(channel, generation);
    return {
      channel,
      provider,
      archive,
      access: this.savedCapabilities(channel, archive),
    };
  }

  // First page and channel switches have no generation yet. Use the last
  // verified binding, including a confirmed on-demand account. A legacy or
  // newly rotated credential needs one initial verification.
  private async inboxSession(
    viewer: CommentViewer,
    edge?: 'comments' | 'replies'
  ) {
    const channel = await this.repository.channel(viewer);
    const provider = providers.get(channel.providerIdentifier);
    if (!provider) throw new ForbiddenException();
    const saved = await this.repository.currentAccess(channel);
    if (saved && !saved.read) {
      const reason = savedDenial(saved.actions);
      if (reason)
        throw new ConflictException({ read: false, manage: false, reason });
    }
    if (
      !saved?.read ||
      (channel.providerIdentifier === 'tiktok-business' &&
        saved.subscribed &&
        (!saved.subscriptionAppId ||
          saved.subscriptionAppId !== process.env.TIKTOK_BUSINESS_CLIENT_ID))
    )
      return this.authorized(viewer, edge);
    if (!saved.subscribed && needsAppScopedId(channel)) {
      const state = await this.platformRead(
        channel,
        this.resolveLegacyAppScopedId(channel)
      );
      if (state !== 'ready') throw new ForbiddenException();
      await this.ensureCurrent(viewer, channel);
    }
    return {
      channel,
      provider,
      archive: saved.subscribed ? saved : undefined,
      access: this.savedCapabilities(channel, saved),
    };
  }

  private savedCapabilities(
    channel: CommentChannel,
    archive: SocialCommentArchive
  ) {
    const access: CommentCapabilities = {
      read: true,
      manage: archive.manage,
      actions: (archive.actions ?? undefined) as CommentCapabilities['actions'],
      mode: archive.subscribed ? 'archive' : 'on-demand',
      orders: archive.subscribed
        ? []
        : channel.providerIdentifier === 'facebook'
        ? facebookCommentOrders
        : channel.providerIdentifier === 'tiktok-business'
        ? tiktokNativeOrders
        : [],
      ...(!archive.manage &&
        (archive.managementDenied || archive.managementConsentMissing) &&
        channel.providerIdentifier === 'tiktok-business' && {
          reason: 'missing_consent' as const,
        }),
    };
    if (
      channel.providerIdentifier === 'instagram' &&
      !instagramLikesEnabled() &&
      access.actions
    ) {
      delete access.actions.like;
      delete access.actions.unlike;
    }
    return access;
  }

  // On demand, a hidden reply may follow an entirely visible first page.
  private async visibleDiscussion(
    viewer: CommentViewer,
    channel: CommentChannel,
    provider: SocialCommentProvider,
    row: Discussion,
    visibility: CommentQuery['visibility'],
    order?: string
  ) {
    const rootMatches = matchesVisibility(row.root, visibility);
    if (!visibility && !rootMatches) return false;
    row.replies = row.replies.filter((item) =>
      matchesVisibility(item, visibility)
    );
    if (visibility === 'hidden' || visibility === 'blocked') {
      const seen = new Set<string>();
      while (!rootMatches && !row.replies.length && row.replyCursor) {
        if (seen.has(row.replyCursor)) throw new BadGatewayException();
        seen.add(row.replyCursor);
        const next = await this.platformRead(
          channel,
          provider.replies(channel, row.id, row.replyCursor, order)
        );
        await this.ensureCurrent(viewer, channel);
        markBlocks(next.rows, await this.blockedIds(channel));
        row.replies = next.rows.filter((item) =>
          matchesVisibility(item, visibility)
        );
        row.replyCursor = next.cursor;
      }
      row.match = row.replies.at(-1) ?? (rootMatches ? row.root : undefined);
      if (!row.match) return false;
    }
    return true;
  }

  private async withRuns(
    viewer: DiscussionViewer,
    channel: CommentChannel,
    rows: Discussion[]
  ) {
    const receipts = await this.repository.runs(
      channel,
      rows.flatMap((row) => [
        row.root,
        ...row.replies,
        ...(row.match?.parentId ? [row.match] : []),
      ])
    );
    if (receipts.size && viewer.commentLinks) {
      const links = await viewer.commentLinks(
        channel.internalId,
        channel.providerIdentifier,
        [...receipts.keys()]
      );
      for (const link of links) {
        const receipt = receipts.get(link.platformMessageId!);
        if (
          receipt?.original.run &&
          (!receipt.recipient ||
            receipt.recipient === link.conversation.correspondentId)
        )
          receipt.original.run.conversation = {
            integrationId: channel.id,
            id: link.conversationId,
          };
      }
    }
    return rows;
  }

  async target(viewer: CommentViewer, raw: unknown) {
    const parsed = z
      .object({
        generation: z.string().min(1),
        target: z.string().min(1).max(512),
        quote: z.literal('1').optional(),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) throw new BadRequestException();
    const { generation, target, quote } = parsed.data;
    const { channel, archive } = await this.savedSession(viewer, generation);
    const result = await this.repository.target(archive, target, !!quote);
    await this.ensureCurrent(viewer, channel);
    if (!(await this.repository.authorizedChannel(archive)))
      throw new ForbiddenException();
    return { ...result, cursor: null, generation };
  }

  async history(viewer: CommentViewer, raw: unknown) {
    const parsed = z
      .object({
        generation: z.string().min(1),
        commenter: z.string().trim().min(1).max(512),
        visibility: z.enum(['hidden', 'blocked', 'all']).optional(),
        cursor: z.string().optional(),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) throw new BadRequestException();
    const { generation, commenter, cursor, visibility } = parsed.data;
    const { channel, archive } = await this.savedSession(viewer, generation);
    const pages = commentCursor<CommentPosition>(
      channel,
      JSON.stringify(['history-v2', generation, commenter, visibility])
    );
    const { rows, positions } = await this.repository.history(
      archive,
      commenter,
      cursor === undefined ? undefined : pages.decode(cursor),
      visibility
    );
    return this.savedPage(
      viewer,
      channel,
      archive,
      rows,
      positionEncoder(positions, pages.encode)
    );
  }

  // Snapshot just the ordered identities. Paging the full discussions here
  // would race live reordering and hydrate every message in a busy queue.
  async discussionOrder(
    viewer: CommentViewer,
    generation: string,
    raw: unknown,
    post?: string
  ) {
    if (post !== undefined && (typeof post !== 'string' || !post))
      throw new BadRequestException();
    const query = commentQuery(raw, post ? 'detail' : 'list');
    const { channel, archive } = await this.savedSession(viewer, generation);
    if (!archive.manage) throw new ForbiddenException();
    const ids = await this.repository.discussionOrder(archive, query, post);
    await this.ensureCurrent(viewer, channel);
    if (!(await this.repository.authorizedChannel(archive)))
      throw new ForbiddenException();
    return ids;
  }

  async discussions(
    viewer: DiscussionViewer,
    cursor?: string,
    raw: unknown = {},
    generation?: string,
    order?: string,
    post?: string
  ) {
    if (post !== undefined && (typeof post !== 'string' || !post))
      throw new BadRequestException();
    const query = commentQuery(raw, post ? 'detail' : 'list');
    const { channel, provider, archive, access } =
      generation === undefined
        ? await this.inboxSession(viewer, 'comments')
        : await this.savedSession(viewer, generation);
    if (order !== undefined && !access.orders.includes(order))
      throw new BadRequestException();
    const ordering = order ?? access.orders[0] ?? '';
    if (archive) {
      const pages = commentCursor<CommentPosition>(
        channel,
        JSON.stringify(['discussions-v2', archive.generation, query, post])
      );
      const replies = commentCursor<ReplyPosition>(
        channel,
        'replies:' + archive.generation
      );
      const { rows, total, selectableTotal, positions } =
        await this.repository.discussions(
          archive,
          cursor === undefined ? undefined : pages.decode(cursor),
          query,
          post
        );
      await this.withRuns(viewer, channel, rows);
      for (const row of rows) {
        if (post && row.replies.length > 1) {
          row.replyCursor = replies.encode({
            rootId: row.id,
            visibility: query.visibility,
            after: '',
            preview: row.replies[0].id,
          });
          row.replies = row.replies.slice(0, 1);
        } else if (row.replies.length > 20) {
          row.replyCursor = replies.encode({
            rootId: row.id,
            visibility: query.visibility,
            after: row.replies[19].id,
          });
          row.replies = row.replies.slice(0, 20);
        }
      }
      return {
        total,
        selectableTotal,
        hasHiddenRoots:
          post && !rows.length
            ? await this.repository.hasHiddenRoots(archive.generation, post)
            : undefined,
        ...(await this.savedPage(
          viewer,
          channel,
          archive,
          rows,
          positionEncoder(positions, pages.encode)
        )),
        access,
      };
    }
    const { visibility, mute, ...remainingQuery } = query;
    if (Object.keys(remainingQuery).length) throw new BadRequestException();
    const target = post
      ? commentCursor<SocialPost>(channel, 'post').decode(post)
      : undefined;
    const pages = commentCursor<DirectoryPosition>(
      channel,
      'discussions:' +
        ordering +
        ':' +
        (target?.id ?? '') +
        ':' +
        (visibility ?? '') +
        ':' +
        (mute ?? '')
    );
    const replies = commentCursor<ReplyPosition>(
      channel,
      'replies:' + ordering
    );
    const position = cursor === undefined ? {} : pages.decode(cursor);
    const { directory, postId, after } = position;
    const posts = target
      ? { rows: [target], cursor: null }
      : await this.platformRead(
          channel,
          provider.posts(channel, directory, order)
        );
    posts.rows = await this.nativeMutes(
      viewer,
      channel,
      access,
      posts.rows,
      mute
    );
    if (!target) await this.directory(channel, posts.rows);
    await this.ensureCurrent(viewer, channel);
    const start = postId
      ? posts.rows.findIndex((post) => post.id === postId)
      : 0;
    if (start < 0) throw new ForbiddenException();
    const rows = new Map<string, Discussion>();
    const blocked = await this.blockedIds(channel);
    let hasHiddenRoots: boolean | undefined;
    for (const post of posts.rows.slice(start)) {
      const resume = post.id === postId ? after : undefined;
      const page = await this.platformRead(
        channel,
        provider.onDemandComments
          ? provider.onDemandComments(channel, post, resume, order, () =>
              this.ensureCurrent(viewer, channel)
            )
          : provider.comments(channel, post, resume, order)
      );
      await this.ensureCurrent(viewer, channel);
      nativeVisibility(page.rows, blocked);
      // A native page can straddle more than one local page. Resume at the
      // first unseen ID rather than assuming an offset survives new arrivals.
      const offset =
        post.id === postId && position.nextId
          ? page.rows.findIndex((row) => row.id === position.nextId)
          : 0;
      if (offset < 0) throw new ForbiddenException();
      for (const row of page.rows.slice(offset)) {
        if (post.muteReference) row.post.muteReference = post.muteReference;
        if (post.muted) row.post.muted = true;
        if (rows.has(row.id)) continue;
        if (row.root.hidden) hasHiddenRoots = true;
        if (
          !(await this.visibleDiscussion(
            viewer,
            channel,
            provider,
            row,
            visibility,
            order
          ))
        )
          continue;
        if (target) previewReplies(row);
        if (rows.size === 20)
          return {
            access,
            rows: await this.withRuns(viewer, channel, [...rows.values()]),
            cursor: pages.encode({
              directory,
              postId: post.id,
              after: post.id === postId ? after : undefined,
              nextId: row.id,
            }),
          };
        nativeActivity(row, channel.internalId);
        rows.set(row.id, {
          ...row,
          replyCursor:
            row.replyCursor &&
            replies.encode({
              rootId: row.id,
              after: row.replyCursor,
              visibility,
            }),
        });
      }
      if (page.cursor)
        return {
          access,
          hasHiddenRoots,
          rows: await this.withRuns(viewer, channel, [...rows.values()]),
          cursor: pages.encode({
            directory,
            postId: post.id,
            after: page.cursor,
          }),
        };
    }
    return {
      access,
      hasHiddenRoots,
      rows: await this.withRuns(viewer, channel, [...rows.values()]),
      cursor: posts.cursor && pages.encode({ directory: posts.cursor }),
    };
  }

  async nativePost(
    viewer: DiscussionViewer,
    reference: string,
    order: string,
    cursor?: string,
    raw: unknown = {}
  ) {
    const { visibility } = commentQuery(raw, 'detail');
    const { channel, provider, archive } = await this.inboxSession(
      viewer,
      'comments'
    );
    const id = commentCursor<string>(channel, 'native-post').decode(reference);
    const uncovered =
      channel.providerIdentifier === 'tiktok-business' &&
      !!archive?.coveredPosts.length &&
      !archive.coveredPosts.includes(id);
    if (
      !provider.postDetail ||
      !(uncovered
        ? tiktokNativeOrders.includes(order)
        : !archive &&
          channel.providerIdentifier === 'instagram' &&
          ['newest', 'original'].includes(order))
    )
      throw new BadRequestException();
    const pages = commentCursor<DirectoryPosition>(
      channel,
      'native-post:' + id + ':' + order + ':' + (visibility ?? '')
    );
    const position = cursor === undefined ? {} : pages.decode(cursor);
    const post = await this.platformRead(
      channel,
      provider.postDetail(channel, id)
    ).catch((error) => {
      if (error instanceof InaccessibleObject) throw new ForbiddenException();
      throw error;
    });
    if (
      uncovered
        ? post.id !== id || post.access !== 'owner'
        : post.nativeOrder !== reference
    )
      throw new ForbiddenException();
    await this.ensureCurrent(viewer, channel);
    const page = await this.platformRead(
      channel,
      provider.comments(channel, post, position.after, order)
    );
    await this.ensureCurrent(viewer, channel);
    const offset = position.nextId
      ? page.rows.findIndex((row) => row.id === position.nextId)
      : 0;
    if (offset < 0) throw new BadRequestException();
    const rows: Discussion[] = [];
    for (const row of page.rows.slice(offset, offset + 20)) {
      if (
        await this.visibleDiscussion(
          viewer,
          channel,
          provider,
          row,
          visibility,
          order
        )
      )
        rows.push(row);
    }
    if (archive && !(await this.repository.authorizedChannel(archive)))
      throw new ForbiddenException();
    const replies = commentCursor<ReplyPosition>(
      channel,
      'replies:' + (archive?.generation ?? '')
    );
    for (const row of rows) {
      previewReplies(row);
      nativeActivity(row, channel.internalId);
      if (row.replyCursor)
        row.replyCursor = replies.encode({
          rootId: row.id,
          after: row.replyCursor,
          nativePostId: uncovered ? id : undefined,
          visibility,
        });
    }
    const remaining = page.rows[offset + 20];
    return {
      rows: await this.withRuns(viewer, channel, rows),
      hasHiddenRoots: page.rows.some((row) => row.root.hidden),
      cursor: remaining
        ? pages.encode({ after: position.after, nextId: remaining.id })
        : page.cursor && pages.encode({ after: page.cursor }),
    };
  }

  async replies(
    viewer: CommentViewer,
    cursor: string,
    generation?: string,
    order?: string
  ) {
    const { channel, provider, archive, access } =
      generation === undefined
        ? await this.inboxSession(viewer, 'replies')
        : await this.savedSession(viewer, generation);
    if (order !== undefined && !access.orders.includes(order))
      throw new BadRequestException();
    const ordering = order ?? access.orders[0] ?? '';
    if (archive) {
      const pages = commentCursor<ReplyPosition>(
        channel,
        'replies:' + archive.generation
      );
      const { rootId, after, nativePostId, preview, visibility } =
        pages.decode(cursor);
      if (nativePostId) {
        if (
          generation !== undefined ||
          !archive.coveredPosts.length ||
          archive.coveredPosts.includes(nativePostId)
        )
          throw new BadRequestException();
        const page = await this.platformRead(
          channel,
          provider.replies(channel, rootId, after)
        );
        await this.repository.runs(channel, page.rows);
        await this.ensureCurrent(viewer, channel);
        if (!(await this.repository.authorizedChannel(archive)))
          throw new ForbiddenException();
        return {
          rows: page.rows.filter((item) => matchesVisibility(item, visibility)),
          cursor:
            page.cursor &&
            pages.encode({
              rootId,
              after: page.cursor,
              nativePostId,
              visibility,
            }),
        };
      }
      const rows = await this.repository.replies(
        archive,
        rootId,
        after,
        preview,
        visibility
      );
      await this.repository.runs(channel, rows);
      return this.savedPage(
        viewer,
        channel,
        archive,
        rows,
        (value) => pages.encode({ rootId, after: value, preview, visibility }),
        preview ? 10 : 20
      );
    }
    const pages = commentCursor<ReplyPosition>(channel, 'replies:' + ordering);
    const { rootId, after, visibility } = pages.decode(cursor);
    const blocked = await this.blockedIds(channel);
    const page = await this.platformRead(
      channel,
      provider.replies(channel, rootId, after, order)
    );
    markBlocks(page.rows, blocked);
    await this.repository.runs(channel, page.rows);
    await this.ensureCurrent(viewer, channel);
    return {
      rows: page.rows.filter((item) => matchesVisibility(item, visibility)),
      cursor:
        page.cursor && pages.encode({ rootId, after: page.cursor, visibility }),
    };
  }
}
