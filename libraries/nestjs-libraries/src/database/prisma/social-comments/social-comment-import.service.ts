import { SocialMentionService } from './social-mention.service';
import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { SubscriptionChannel } from './comment-channel';
import type { SocialCommentArchive } from '@prisma/client';
import {
  commentIntakeEnabled,
  socialInboxIntakeEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import {
  SocialCommentRepository,
  savedPost,
} from './social-comment.repository';
import type {
  CommentPage,
  Discussion,
  SocialComment,
  SocialPost,
} from '@gitroom/helpers/utils/social-comments';
import {
  SocialCommentImportRepository,
  type NextEdge,
  firstPagePriority,
  releaseKey,
  resourceKind,
} from './social-comment-import.repository';
import { CommentLimited, CommentRequestRejected } from './comment-limits';
import { providers, SocialCommentService } from './social-comment.service';
import { InaccessibleObject, type CommentEvent } from './provider';

export type CommentImportJob = Pick<
  SocialCommentArchive,
  'organizationId' | 'integrationId' | 'generation'
> & { mentionImport?: boolean };

export type SubscriptionRetry = SubscriptionChannel & {
  resource: 'comments' | 'mentions';
  attempts: number;
  retryAt: number;
};

function commentProviders(group?: string[]) {
  return [...providers.keys()].filter(
    (id) => commentIntakeEnabled(id) && (!group || group.includes(id))
  );
}

@Injectable()
export class SocialCommentImportService {
  constructor(
    private mentions: SocialMentionService,
    private archive: SocialCommentRepository,
    private comments: SocialCommentService,
    private imports: SocialCommentImportRepository
  ) {}

  async reconcileSubscriptions(
    cursor: string | null,
    retry?: SubscriptionRetry
  ) {
    const enabled = [...providers.keys()].filter(socialInboxIntakeEnabled);
    const retries: SubscriptionRetry[] = [];
    if (!enabled.length) return { cursor: null, retries };
    const limit = 20;
    // Retry only the original resource and credential. The workflow stores
    // these public identifiers and deadlines, never the underlying tokens.
    const batch = retry
      ? [retry]
      : await this.archive.subscriptionChannels(enabled, cursor, limit);
    for (const channel of batch) {
      for (const resource of ['comments', 'mentions'] as const) {
        if (retry && retry.resource !== resource) continue;
        const attempts = retry?.attempts ?? 0;
        try {
          await this.comments.connected(channel, { resource, attempts });
        } catch (error) {
          const limited = error instanceof CommentLimited;
          const used = attempts + (limited && !error.sent ? 0 : 1);
          if (
            used < 4 &&
            error instanceof BadGatewayException &&
            !(error instanceof CommentRequestRejected)
          ) {
            retries.push({
              ...channel,
              resource,
              attempts: used,
              retryAt: limited
                ? error.reset
                : Date.now() + 60000 * 2 ** attempts,
            });
            continue;
          }
          Logger.warn({
            operation: 'reconcileSocialSubscriptions',
            provider: channel.providerIdentifier,
            integrationId: channel.id,
            resource,
            outcome: used >= 4 ? 'exhausted' : 'failed',
          });
        }
      }
    }
    return {
      cursor: batch.length === limit ? batch[limit - 1].id : null,
      retries,
    };
  }

  schedule() {
    return this.imports.schedule(commentProviders());
  }

  async pending(cursor: string | null, group?: string[], lookupsOnly = false) {
    const enabled = commentProviders(group);
    const jobs = enabled.length
      ? await this.imports.pending(enabled, cursor, lookupsOnly)
      : [];
    if (lookupsOnly) return jobs;
    const mentions = await this.mentions.pending(cursor, group);
    return [
      ...jobs,
      ...mentions.map((job) => ({ ...job, mentionImport: true })),
    ]
      .sort((a, b) =>
        a.integrationId === b.integrationId
          ? 0
          : a.integrationId < b.integrationId
          ? -1
          : 1
      )
      .slice(0, 50);
  }

  async run(job: CommentImportJob) {
    if (job.mentionImport) return this.mentions.importPage(job.generation);
    const target = await this.imports.claim(job, commentProviders());
    if (!target) return false;
    try {
      return await this.page(target);
    } finally {
      await this.imports.release(target);
    }
  }

  private async page(target: SocialCommentArchive) {
    if (!commentIntakeEnabled(target.providerIdentifier)) return false;
    const provider = providers.get(target.providerIdentifier);
    if (!provider) return false;
    const covered = (id: string) =>
      !target.coveredPosts.length || target.coveredPosts.includes(id);
    const lookup = await this.imports.lookup(target.generation);
    if (lookup) {
      if (!(await this.archive.authorizedChannel(target))) return false;
      if (covered(lookup.postId))
        await this.comments.complete(
          target,
          lookup.postId,
          provider.commentDetails
            ? await this.imports.batch(target.generation, lookup.postId)
            : lookup.commentId
        );
      else await this.imports.discardLookups(target, lookup.postId);
      return true;
    }
    if (target.importedAt && !target.reconciliationAt) return false;
    const edge = await this.imports.next(target.generation);
    if (!edge) return false;
    const channel = await this.archive.authorizedChannel(target, {
      target,
      page: edge,
    });
    if (!channel) return false;
    const resource = resourceKind(edge.resource);
    const source = edge.runAt ? 'reconciliation' : 'import';
    const accountId = target.internalId;
    const occurredAt = new Date();
    try {
      if (
        !['recent', 'releases'].includes(resource) &&
        (await this.comments.resolveLegacyAppScopedId(channel, target)) !==
          'ready'
      )
        return false;
      let cursor: string | null = null;
      const events: CommentEvent[] = [];
      const next: NextEdge[] = [];
      let rootsComplete = false;
      const completeReplies: string[] = [];
      const saveReply = (
        postId: string,
        rootId: string,
        reply: SocialComment
      ) => {
        events.push({
          accountId,
          action: 'add',
          post: { id: postId },
          occurredAt,
          comment: { ...reply, parentId: reply.parentId ?? rootId, rootId },
        });
      };
      if (edge.postId && !covered(edge.postId)) {
        await this.archive.merge(target, [], source, undefined, (tx) =>
          this.imports.advance(tx, edge, null, [])
        );
        return true;
      }
      const embedded = new Map<string, string | null>();
      const saveComments = (
        post: SocialPost,
        page: CommentPage<Discussion>
      ) => {
        for (const row of page.rows) {
          events.push({
            accountId,
            action: 'add',
            post: { id: post.id },
            occurredAt,
            comment: { ...row.root, repliesComplete: row.repliesComplete },
          });
          for (const reply of row.replies) saveReply(post.id, row.id, reply);
          if (
            row.replyCursor !== null ||
            (target.providerIdentifier.startsWith('instagram') &&
              post.access !== 'collaborator' &&
              row.repliesComplete !== true)
          ) {
            next.push({
              resource: 'replies',
              postId: post.id,
              rootId: row.id,
              cursor: row.replyCursor,
              priority: 40,
            });
          }
        }
      };
      if (resource === 'directory') {
        const page = await provider.posts(channel, edge.cursor ?? undefined);
        cursor = page.cursor;
        const skip = await this.imports.skipEmbedded(
          target.generation,
          edge,
          page.rows.filter((post) => post.embeddedComments)
        );
        for (const { embeddedComments, ...post } of page.rows) {
          if (!covered(post.id)) continue;
          events.push({
            accountId,
            action: 'post',
            post,
            occurredAt,
            comment: { id: '', author: null },
          });
          if (
            embeddedComments &&
            !embedded.has(post.id) &&
            !skip.has(post.id)
          ) {
            if (edge.runAt)
              next.push({
                resource: 'comments',
                postId: post.id,
                rootId: '',
                cursor: null,
                priority: 35,
              });
            saveComments(post, embeddedComments);
            embedded.set(post.id, embeddedComments.cursor);
          }
        }
      } else if (resource === 'recent') {
        const page = await this.imports.recent(target, edge);
        cursor = page.cursor;
        for (const row of page.rows) {
          next.push({
            resource: 'comments',
            postId: row.platformPostId,
            rootId: '',
            cursor: null,
            priority: 35,
          });
        }
      } else if (resource === 'releases') {
        const page = await this.imports.releases(
          target,
          edge.cursor,
          edge.runAt
        );
        cursor = page.cursor;
        for (const release of page.rows) {
          if (!release.releaseId || !/^\d+(?:_\d+)?$/.test(release.releaseId))
            continue;
          const postId = releaseKey(target, release.releaseId);
          if (!covered(postId)) continue;
          if (await this.imports.post(target.generation, postId)) continue;
          next.push({
            resource: 'detail',
            postId,
            rootId: '',
            cursor: null,
            priority: edge.runAt
              ? 26
              : firstPagePriority(release.publishedAt ?? release.publishDate) +
                1,
          });
        }
      } else if (resource === 'detail') {
        // The calendar's content may differ from the platform's current
        // authorized copy. Only the provider can establish visibility.
        if (
          provider.postDetail &&
          !(await this.imports.post(target.generation, edge.postId))
        ) {
          const post = await provider.postDetail(channel, edge.postId);
          events.push({
            accountId,
            action: 'post',
            post,
            occurredAt,
            comment: { id: '', author: null },
          });
        }
      } else if (resource === 'replies') {
        const root = await this.imports.root(
          target.generation,
          edge.postId,
          edge.rootId
        );
        if (
          root &&
          !(
            target.providerIdentifier === 'tiktok-business' &&
            root.visibility === 'hidden'
          )
        ) {
          const page = await provider.replies(
            channel,
            edge.rootId,
            edge.cursor ?? '',
            undefined,
            'archive'
          );
          cursor = page.cursor;
          for (const reply of page.rows)
            saveReply(edge.postId, edge.rootId, reply);
          if (cursor === null) completeReplies.push(edge.rootId);
        }
      } else {
        const stored = await this.imports.post(target.generation, edge.postId);
        if (stored) {
          const post = savedPost(stored);
          const page = await provider.comments(
            channel,
            post,
            edge.cursor ?? undefined
          );
          cursor = page.cursor;
          saveComments(post, page);
          rootsComplete = cursor === null;
          for (const row of page.rows)
            if (row.repliesComplete) completeReplies.push(row.id);
        }
      }
      // One expanded Instagram page can contain 1,300 messages. Keep the
      // transaction and channel lock short, without splitting an embedded
      // discussion or advancing the provider cursor before its last batch.
      let start = 0;
      for (let i = 0; i < events.length; i++) {
        if (i - start < 40 || events[i].comment.parentId) continue;
        await this.archive.merge(
          target,
          events.slice(start, i),
          source,
          undefined,
          async () => false
        );
        start = i;
      }
      await this.archive.merge(
        target,
        events.slice(start),
        source,
        undefined,
        async (tx) => {
          if (edge.runAt && target.providerIdentifier.startsWith('instagram'))
            await this.imports.verifyMissingInstagram(
              tx,
              edge,
              occurredAt,
              rootsComplete,
              completeReplies
            );
          return this.imports.advance(
            tx,
            edge,
            cursor,
            next,
            undefined,
            embedded
          );
        }
      );
      return true;
    } catch (error) {
      if (error instanceof CommentRequestRejected) {
        // An invalid cursor cannot be retried. End that edge without
        // claiming success so a later check can supply a fresh first page.
        await this.archive.merge(target, [], source, undefined, (tx) =>
          this.imports.advance(tx, edge, null, [], 'request_rejected')
        );
        return true;
      }
      if (error instanceof CommentLimited) {
        await this.imports.failed(
          target,
          edge,
          'limited',
          error.reset,
          error.sent
        );
        return false;
      }
      if (error instanceof InaccessibleObject && edge.postId) {
        await this.archive.merge(
          target,
          {
            accountId,
            occurredAt,
            post: { id: edge.postId },
            action: edge.rootId ? 'delete' : 'withdraw-post',
            comment: { id: edge.rootId, author: null },
          },
          source,
          undefined,
          (tx) => this.imports.advance(tx, edge, null, [], 'inaccessible')
        );
        return true;
      }
      if (
        error instanceof ConflictException ||
        error instanceof ForbiddenException
      ) {
        await this.imports.failed(target, edge, 'access_lost');
        await this.archive.revoke(target, error);
        return false;
      }
      await this.imports.failed(
        target,
        edge,
        error instanceof BadGatewayException
          ? 'provider_unavailable'
          : 'page_failed'
      );
      return false;
    }
  }
}
