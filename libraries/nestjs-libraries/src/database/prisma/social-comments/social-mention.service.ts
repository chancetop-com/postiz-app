import {
  mentionId as mentionIdentifier,
  mentionReference,
} from './mention.reference';
import { savedDenial } from './access-denial';
import { mentionProvider, mentionProviders } from './mention.provider';
import { tiktokMentionList, resolveTikTokMention } from './tiktok.mentions';
import { commentCursor } from './cursor';
import type { SocialCommentArchive } from '@prisma/client';
import { CommentLimited } from './comment-limits';
import {
  BadRequestException,
  UnprocessableEntityException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  commentIntakeEnabled,
  instagramLikesEnabled,
  tiktokMentionsEnabled,
  tiktokCommentsEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import {
  SocialCommentRepository,
  sameCommentBinding,
  type CommentViewer,
  type CommentChannel,
} from './social-comment.repository';
import { instagramList, instagramMedia, instagramPreview } from './instagram';
import { z } from 'zod';
import type {
  MentionFilters,
  MentionScope,
  MentionWrite,
  MentionHandling,
  SocialMention,
} from '@gitroom/helpers/utils/social-mentions';
import {
  liveTarget,
  savedMentionsEnabled,
  SocialMentionRepository,
} from './social-mention.repository';
import { CommentManagementDenied, InaccessibleObject } from './provider';
import { facebookTagged, resolveInstagram } from './meta.mentions';

// A failed probe has already withdrawn its grant. Only a new conflict from
// a live directory read or write needs to be persisted by the caller.
class SavedAccessDenied extends ConflictException {}

const mentionQuery = z
  .object({
    target: mentionIdentifier.optional(),
    cursor: z.string().min(1).optional(),
    generation: z.string().optional(),
    q: z.string().trim().max(256).optional(),
    source: z.literal('directory').optional(),
    type: z.enum(['tag', 'caption', 'post', 'comment']).optional(),
    handling: z.enum(['handled', 'unhandled']).optional(),
    reply: z.enum(['yes', 'no']).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    order: z.enum(['oldest', 'newest']).optional(),
  })
  .strict();

// Store verified scopes independently of the deployment switches. Apply the
// current switch and any confirmed write denial to both fresh and saved views.
function tiktokCommentAccess(read: boolean, write: boolean, denied: boolean) {
  const comments = tiktokCommentsEnabled() && read;
  const manage = comments && write && !denied;
  return { comments, manage, needsManagementConsent: comments && !manage };
}

// A mention subscription is independent of the comment webhook. Use the
// already loaded binding for the menu hint. Saving still checks fresh access.
function hasCommentSubscription(
  channel: CommentChannel,
  archive: SocialCommentArchive
) {
  return (
    commentIntakeEnabled(channel.providerIdentifier) &&
    archive.read &&
    archive.subscribed &&
    archive.credentialRevision === channel.credentialRevision &&
    archive.scopes === channel.scopes &&
    (channel.providerIdentifier !== 'tiktok-business' ||
      (!!archive.subscriptionAppId &&
        archive.subscriptionAppId === process.env.TIKTOK_BUSINESS_CLIENT_ID))
  );
}

function filterDirectory(rows: SocialMention[], filters: MentionFilters) {
  const q = filters.q?.toLowerCase();
  return rows.filter(
    (item) =>
      (!filters.reply || item.canReply === (filters.reply === 'yes')) &&
      (!filters.handling ||
        !!item.handled === (filters.handling === 'handled')) &&
      (!filters.type || item.type === filters.type) &&
      (!filters.from ||
        Date.parse(item.publishedAt ?? '') >= Date.parse(filters.from)) &&
      (!filters.to ||
        Date.parse(item.publishedAt ?? '') <= Date.parse(filters.to)) &&
      (!q ||
        [item.author, item.text].some((text) =>
          text?.toLowerCase().includes(q)
        ))
  );
}

@Injectable()
export class SocialMentionService {
  constructor(
    private readonly comments: SocialCommentRepository,
    private readonly mentions: SocialMentionRepository
  ) {}

  async connected(channel: CommentChannel) {
    try {
      return await this.probe(channel);
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof UnprocessableEntityException
      )
        await this.mentions.revoke(channel, error);
      if (error instanceof ConflictException)
        throw new SavedAccessDenied(error.getResponse());
      throw error;
    }
  }

  private async probe(channel: CommentChannel) {
    const archive = await this.comments.claim(channel, true);
    const provider = mentionProvider(channel.providerIdentifier);
    const {
      handle,
      canSubscribe,
      manage,
      needsManagementConsent,
      comments,
      actions,
    } = await provider.access(channel, (read) =>
      this.comments.restrictTikTokComments(channel, archive, read)
    );
    const enabled =
      comments !== undefined
        ? tiktokMentionsEnabled()
        : commentIntakeEnabled(channel.providerIdentifier);
    const result =
      enabled &&
      canSubscribe &&
      (await provider.subscribe(
        channel,
        async () =>
          !!(await this.comments.connection(
            channel.id,
            channel.credentialRevision
          ))
      ));
    const subscription = typeof result === 'object' ? result : false;
    const retained =
      result === undefined && comments !== undefined
        ? await this.mentions.retainTikTokSubscription(
            channel,
            archive.generation,
            manage,
            comments
          )
        : undefined;
    const subscribed =
      retained !== undefined ||
      (subscription ? subscription.ready : result === true);
    // TikTok distinguishes authorized video coverage, caption and comment
    // access. A working brand subscription alone cannot grant comment reads.
    if (comments !== undefined && !retained)
      await this.mentions.tiktokSubscription(
        channel,
        archive.generation,
        subscription,
        manage,
        comments
      );
    else if (comments === undefined)
      await this.mentions.subscription(
        channel,
        archive.generation,
        subscribed,
        manage,
        needsManagementConsent,
        actions
      );
    return {
      handle: handle ?? channel.profile,
      actionGeneration: archive.generation,
      commentSubscribed:
        comments !== false && hasCommentSubscription(channel, archive),
      ...(comments === undefined
        ? { comments: false, manage, needsManagementConsent }
        : tiktokCommentAccess(comments, manage, archive.managementDenied)),
      like: actions?.like,
      unlike: actions?.unlike,
      coveredPosts:
        comments === undefined
          ? undefined
          : retained ?? (subscription ? subscription.coveredPosts : []),
      version: subscribed ? String(archive.mentionVersion) : undefined,
      generation: subscribed ? archive.generation : undefined,
    };
  }

  pending(cursor: string | null, group?: string[]) {
    return this.mentions.pending(cursor, group);
  }

  async importPage(generation: string) {
    const target = await this.mentions.claim(generation);
    if (!target) return false;
    const channel = await this.comments.connection(
      target.integrationId,
      target.mentionRevision,
      {
        previousMentionAttempts:
          (target.importComments
            ? target.mentionCommentAttempts
            : target.mentionAttempts) - 1,
      }
    );
    if (
      !channel ||
      channel.scopes !== target.mentionScopes ||
      channel.refreshNeeded ||
      channel.internalId !== target.internalId ||
      channel.providerIdentifier !== target.providerIdentifier
    )
      return false;
    try {
      if (channel.providerIdentifier === 'tiktok-business') {
        const page = await tiktokMentionList(
          channel,
          target.importComments ? 'comment' : 'caption',
          target.importComments
            ? target.mentionCommentCursor ?? 0
            : Number(target.mentionCursor),
          100
        );
        for (const row of page.rows)
          await this.mentions.merge(channel, target, row);
        await this.mentions.release(
          target,
          page.cursor === null ? null : String(page.cursor)
        );
        return true;
      }
      const { rows, cursor } = await facebookTagged(
        channel,
        target.mentionCursor ?? undefined
      );
      for (const row of rows) await this.mentions.merge(channel, target, row);
      await this.mentions.release(target, cursor);
      return true;
    } catch (error) {
      if (error instanceof ConflictException)
        await this.mentions.revoke(channel, error, generation);
      const attempts = target.importComments
        ? target.mentionCommentAttempts
        : target.mentionAttempts;
      if (attempts >= 4 && (!(error instanceof CommentLimited) || error.sent))
        Logger.warn(
          {
            message: 'Mention import exhausted its attempts',
            generation,
            resource: target.importComments ? 'comment' : 'post',
          },
          'SocialMentionImport'
        );
      await this.mentions.release(
        target,
        undefined,
        error instanceof CommentLimited ? error.reset : undefined,
        !(error instanceof CommentLimited) || error.sent
      );
      return false;
    }
  }

  async receive(provider: string, payload: unknown) {
    const tiktok = provider === 'tiktok-business';
    if (tiktok ? !tiktokMentionsEnabled() : !commentIntakeEnabled(provider))
      return;
    const adapter = mentionProviders.get(provider);
    if (!adapter) return;
    for (const event of adapter.events(payload)) {
      for (const target of await this.mentions.targets(
        provider,
        event.accountId
      )) {
        if (
          tiktok &&
          ((event.type === 'comment' &&
            (!target.mentionComments || !tiktokCommentsEnabled())) ||
            (target.replayCutoff &&
              (!event.occurredAt || event.occurredAt <= target.replayCutoff)) ||
            target.mentionAppId !== process.env.TIKTOK_BUSINESS_CLIENT_ID ||
            (target.mentionCoveredPosts.length &&
              !target.mentionCoveredPosts.includes(event.postId)))
        )
          continue;
        const channel = await this.comments.connection(
          target.integrationId,
          target.mentionRevision
        );
        if (
          !channel ||
          channel.scopes !== target.mentionScopes ||
          channel.refreshNeeded
        )
          continue;
        if (await this.mentions.seen(target, event)) continue;
        try {
          const row = event.withdrawn
            ? event
            : await adapter.supplement(channel, event);
          await this.mentions.merge(channel, target, row);
        } catch (error) {
          if (error instanceof InaccessibleObject)
            await this.mentions.merge(channel, target, {
              ...event,
              withdrawn: true,
            });
          else if (error instanceof ConflictException)
            await this.mentions.revoke(channel, error, target.generation);
          else throw error;
        }
      }
    }
  }

  private async ensureCurrent(viewer: CommentViewer, channel: CommentChannel) {
    const current = await this.comments.channel(viewer, 'mentions');
    if (!sameCommentBinding(current, channel) || current.refreshNeeded)
      throw new ForbiddenException();
  }

  private async findTag(channel: CommentChannel, mentionId: string) {
    const target = liveTarget(channel, mentionId);
    const visited = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.tags(channel, cursor);
      const row = page.rows.find((row) => row.id === mentionId);
      if (row) return { row, target: { ...target, replyEligible: false } };
      if (!page.cursor || visited.has(page.cursor)) return;
      cursor = page.cursor;
      visited.add(cursor);
    } while (cursor);
  }

  private async openReference(
    channel: CommentChannel,
    id: string,
    comments: boolean,
    manage: boolean,
    covered?: string[]
  ): Promise<SocialMention[]> {
    try {
      if (channel.providerIdentifier !== 'tiktok-business') {
        const result = await this.findTag(channel, id);
        return result ? [result.row] : [];
      }
      const { postId, commentId } = liveTarget(channel, id);
      if (
        (commentId && !comments) ||
        (covered?.length && !covered.includes(postId))
      )
        return [];
      const item = await resolveTikTokMention(channel, {
        accountId: channel.internalId,
        postId,
        commentId,
        type: commentId ? 'comment' : 'caption',
        replyEligible: false,
      });
      if (!item.text) return [];
      return [
        {
          id,
          reference: id,
          type: item.type,
          author: item.author,
          text: item.text,
          permalink: item.permalink,
          media: item.media,
          publishedAt: item.publishedAt?.toISOString(),
          canReply: manage && item.replyEligible,
        },
      ];
    } catch (error) {
      if (
        error instanceof InaccessibleObject ||
        error instanceof BadRequestException
      )
        return [];
      throw error;
    }
  }

  private async handleAccessError(
    channel: CommentChannel,
    error: unknown
  ): Promise<never> {
    if (
      error instanceof ConflictException &&
      !(error instanceof SavedAccessDenied)
    )
      await this.mentions.revoke(channel, error);
    throw error;
  }

  async send(viewer: CommentViewer, body: unknown) {
    const channel = await this.comments.channel(viewer, 'mentions');
    return this.sendForChannel(channel, viewer, body).catch((error) =>
      this.handleAccessError(channel, error)
    );
  }

  private async sendForChannel(
    channel: CommentChannel,
    viewer: CommentViewer,
    body: unknown
  ) {
    const action = z
      .object({
        key: z.string().uuid(),
        mentionId: mentionIdentifier,
      })
      .strict();
    const parsed = z
      .union([
        action.extend({ text: z.string().refine((value) => !!value.trim()) }),
        action.extend({ liked: z.boolean() }),
      ])
      .safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { key, mentionId } = parsed.data;
    if (
      'liked' in parsed.data &&
      (channel.providerIdentifier !== 'instagram' || !instagramLikesEnabled())
    )
      throw new ForbiddenException({ reason: 'unavailable' });
    if (
      channel.providerIdentifier === 'tiktok-business' &&
      !tiktokCommentsEnabled()
    )
      throw new ForbiddenException();
    const access = await this.connected(channel);
    if (!access.manage) throw new UnprocessableEntityException();
    const { generation, actionGeneration } = access;
    const provider = channel.providerIdentifier;
    const live = mentionReference(mentionId).kind === 'live';
    const tiktok = provider === 'tiktok-business';
    const adapter = mentionProvider(provider);
    if (!adapter.reply) throw new BadRequestException();
    const input = parsed.data as MentionWrite;
    if ('liked' in input) {
      const grant = input.liked ? access.like : access.unlike;
      if (!adapter.react || grant !== 'allowed')
        throw new UnprocessableEntityException({
          reason: grant ?? 'unavailable',
        });
    }
    const target = live
      ? tiktok
        ? { ...liveTarget(channel, mentionId), replyEligible: true }
        : (await this.findTag(channel, mentionId))?.target
      : generation &&
        (await this.mentions.target(channel, generation, mentionId));
    if (
      !target ||
      target.postId === target.commentId ||
      (target.type === 'comment') !== !!target.commentId
    )
      throw new BadRequestException();
    const { postId, commentId } = target;
    if (
      'text' in input &&
      (!target.replyEligible || !['caption', 'comment'].includes(target.type))
    )
      throw new BadRequestException();
    if (tiktok) {
      if (
        !access.comments ||
        !commentId ||
        target.type !== 'comment' ||
        (access.coveredPosts?.length && !access.coveredPosts.includes(postId))
      )
        throw new BadRequestException();
      const detail = await resolveTikTokMention(channel, {
        type: 'comment',
        postId,
        commentId,
        accountId: channel.internalId,
        replyEligible: false,
      });
      if (!detail.replyEligible) throw new BadRequestException();
    }
    if (provider === 'instagram' && !live) {
      const resolved = await resolveInstagram(channel, {
        accountId: channel.internalId,
        postId,
        commentId,
        type: commentId ? 'comment' : 'caption',
        replyEligible: false,
      }).catch(async (error) => {
        if (!(error instanceof InaccessibleObject)) throw error;
        const archives = await this.mentions.targets(
          provider,
          channel.internalId
        );
        const archive = archives.find((row) => row.generation === generation);
        if (archive)
          await this.mentions.merge(channel, archive, {
            accountId: channel.internalId,
            postId,
            commentId,
            type: commentId ? 'comment' : 'caption',
            replyEligible: false,
            occurredAt: new Date(),
            withdrawn: true,
          });
        throw new BadRequestException();
      });
      if ('text' in input && !resolved.replyEligible)
        throw new BadRequestException();
    }
    await this.ensureCurrent(viewer, channel);
    const previous = await this.comments.reserveWrite(
      viewer,
      channel,
      key,
      input
    );
    // A lost response keeps the reservation. Never dispatch the same key
    // again, even when the provider has yet to return matching evidence.
    if (previous?.confirmed) return { status: 'confirmed' };
    if (previous) {
      if (!('text' in input)) return { status: 'uncertain' };
      const id = adapter.verifyReply
        ? await adapter
            .verifyReply(
              channel,
              postId,
              commentId,
              input.text,
              previous.startedAt
            )
            .catch(() => undefined)
        : !live && generation
        ? await this.mentions.deliveredReply(
            channel,
            generation,
            mentionId,
            input.text,
            previous.startedAt
          )
        : undefined;
      if (!id) return { status: 'uncertain' };
      await this.ensureCurrent(viewer, channel);
      if (tiktok && !live && generation)
        await this.mentions.recordReply(
          channel,
          generation,
          mentionId,
          id,
          input.text
        );
      await this.comments.confirmWrite(viewer, key);
      return { status: 'confirmed', id };
    }
    let id: string | undefined;
    try {
      if ('liked' in input)
        await adapter.react!(
          channel,
          commentId ? { comment_id: commentId } : { media_id: postId },
          input.liked
        );
      else id = await adapter.reply(channel, postId, commentId, input.text);
    } catch (error) {
      // Only a known rejection permits a deliberate retry. Transport and
      // malformed-receipt failures may have followed a successful POST.
      if (error instanceof CommentManagementDenied) {
        await this.comments.denyManagement(channel);
        await this.comments.releaseWrite(viewer, key);
        throw new UnprocessableEntityException({ reason: 'missing_consent' });
      }
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof UnprocessableEntityException ||
        error instanceof CommentLimited
      ) {
        await this.comments.releaseWrite(viewer, key);
        throw error;
      }
      return { status: 'uncertain' };
    }
    await this.ensureCurrent(viewer, channel);
    if ('liked' in input)
      await this.mentions.react(channel, actionGeneration, target, input.liked);
    else if (!live && generation && id)
      await this.mentions.recordReply(
        channel,
        generation,
        mentionId,
        id,
        input.text
      );
    await this.comments.confirmWrite(viewer, key);
    return { status: 'confirmed', id };
  }

  async order(viewer: CommentViewer, query: unknown) {
    const channel = await this.comments.channel(viewer, 'mentions');
    const parsed = mentionQuery
      .omit({ target: true, source: true, cursor: true })
      .extend({ generation: z.string().uuid() })
      .safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    const { generation, ...filters } = parsed.data;
    const ids = await this.mentions.order(channel, generation, filters);
    await this.ensureCurrent(viewer, channel);
    return ids;
  }

  async handle(viewer: CommentViewer, body: unknown) {
    const channel = await this.comments.channel(viewer, 'mentions');
    const item = z
      .object({
        mentionId: mentionIdentifier,
        lastSeenVisitorCommentId: z.string().min(1).nullable().optional(),
      })
      .strict();
    const change = z
      .object({ generation: z.string().uuid(), handled: z.boolean() })
      .strict();
    const parsed = z
      .union([
        change.extend({ items: z.array(item).min(1) }),
        change.extend({
          view: z.literal('mentions'),
          query: mentionQuery.omit({
            target: true,
            cursor: true,
            source: true,
            generation: true,
          }),
          allMatching: z.literal(true),
          excludedIds: z.array(z.string().uuid()),
        }),
      ])
      .safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const request = parsed.data as MentionHandling;
    const ids =
      'items' in request
        ? request.items.map((i) => i.mentionId)
        : request.excludedIds;
    if (new Set(ids).size !== ids.length) throw new BadRequestException();
    if ('query' in parsed.data) {
      const { from, to } = parsed.data.query;
      if (from && to && Date.parse(from) > Date.parse(to))
        throw new BadRequestException();
    }
    return this.mentions.handle(channel, viewer.userId, request);
  }

  // Loading a directory may need platform data, but must not reinstall
  // webhooks. Reuse access only while the entire account binding matches.
  private async savedAccess(channel: CommentChannel, generation?: string) {
    const archive = await this.mentions.savedSession(channel, generation);
    if (!archive || !savedMentionsEnabled(archive)) {
      if (generation !== undefined) throw new ForbiddenException();
      return this.connected(channel);
    }
    const reason = savedDenial(archive.mentionReactions);
    if (reason) throw new SavedAccessDenied({ reason });
    const tiktok = channel.providerIdentifier === 'tiktok-business';
    // Mentions can be opened before Comments and probe their own permissions.
    const actions =
      channel.providerIdentifier === 'instagram' && instagramLikesEnabled()
        ? (archive.mentionReactions as Pick<
            MentionScope,
            'like' | 'unlike'
          > | null)
        : undefined;
    return {
      handle: channel.profile,
      generation: archive.mentionSubscribed ? archive.generation : undefined,
      actionGeneration: archive.generation,
      commentSubscribed: hasCommentSubscription(channel, archive),
      version: archive.mentionSubscribed
        ? String(archive.mentionVersion)
        : undefined,
      ...(tiktok
        ? tiktokCommentAccess(
            archive.mentionComments,
            archive.mentionManage,
            archive.managementDenied
          )
        : {
            comments: false,
            manage: archive.mentionManage,
            needsManagementConsent:
              !archive.mentionManage && archive.mentionNeedsManagementConsent,
          }),
      coveredPosts: tiktok ? archive.mentionCoveredPosts : undefined,
      like: actions?.like,
      unlike: actions?.unlike,
    };
  }

  async list(viewer: CommentViewer, query: unknown) {
    const channel = await this.comments.channel(viewer, 'mentions');
    return this.listForChannel(channel, viewer, query).catch((error) =>
      this.handleAccessError(channel, error)
    );
  }

  private async listForChannel(
    channel: CommentChannel,
    viewer: CommentViewer,
    query: unknown
  ) {
    const parsed = mentionQuery.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    const {
      generation: expected,
      target,
      cursor,
      source,
      ...filters
    } = parsed.data;
    const tiktok = channel.providerIdentifier === 'tiktok-business';
    if (
      tiktok &&
      !tiktokCommentsEnabled() &&
      (filters.type === 'comment' ||
        (target && (await this.mentions.isCommentTarget(channel, target))))
    )
      throw new NotFoundException();
    const {
      handle,
      generation,
      actionGeneration,
      commentSubscribed,
      manage,
      version,
      comments,
      coveredPosts,
      like,
      unlike,
      needsManagementConsent,
    } = await this.savedAccess(channel, expected);
    if (expected && expected !== generation) throw new ForbiddenException();
    if (
      filters.from &&
      filters.to &&
      Date.parse(filters.from) > Date.parse(filters.to)
    )
      throw new BadRequestException();
    const adapter = mentionProvider(channel.providerIdentifier);
    const types = adapter.types(!!generation, comments);
    if (filters.type && !types.includes(filters.type))
      throw new BadRequestException();
    if (target && (cursor || source || Object.keys(filters).length))
      throw new BadRequestException();
    const directory = !target && !!generation && !!adapter.tags;
    if (source && !directory) throw new BadRequestException();
    const positions = commentCursor<string>(
      channel,
      JSON.stringify([
        'mentions',
        generation,
        source,
        filters,
        manage,
        comments,
        coveredPosts,
      ])
    );
    const after = cursor ? positions.decode(cursor) : undefined;
    // A signed directory reference can coexist with a subscribed channel.
    // Never look up a live item in the archive or treat a lost UUID as a URL.
    const liveLink = target && mentionReference(target).kind === 'live';
    const local = generation && !source && !liveLink;
    const page = local
      ? await this.mentions.list(
          channel,
          generation,
          manage,
          filters,
          after,
          !tiktok || comments,
          coveredPosts,
          target
        )
      : target
      ? {
          rows: liveLink
            ? await this.openReference(
                channel,
                target,
                comments,
                manage,
                coveredPosts
              )
            : [],
          cursor: null,
        }
      : adapter.liveList
      ? await adapter.liveList(channel, comments, manage, filters, after)
      : await this.tags(channel, after);
    if (!local)
      await this.mentions.attachActions(channel, actionGeneration, page.rows);
    const rows = local
      ? page.rows
      : filterDirectory(
          [...new Map(page.rows.map((row) => [row.id, row])).values()],
          filters
        );
    await this.ensureCurrent(viewer, channel);
    return {
      types,
      handle,
      generation,
      version,
      directory,
      manage,
      actionGeneration,
      commentSubscribed,
      like,
      unlike,
      needsManagementConsent,
      total: 'total' in page ? page.total : undefined,
      needsCommentConsent: tiktok && tiktokCommentsEnabled() && !comments,
      rows,
      cursor: page.cursor ? positions.encode(page.cursor) : null,
    };
  }

  private async tags(channel: CommentChannel, after?: string) {
    if (channel.providerIdentifier === 'facebook') {
      const { rows, cursor } = await facebookTagged(channel, after);
      return {
        cursor,
        rows: rows.map(
          (item): SocialMention => ({
            id: commentCursor(channel, 'meta-mention').encode({
              type: 'post',
              postId: item.postId,
              commentId: '',
            }),
            type: 'post',
            reference: item.postId,
            author: item.author,
            text: item.text,
            publishedAt: item.publishedAt?.toISOString(),
            media: item.media,
            permalink: item.permalink,
            canReply: false,
          })
        ),
      };
    }
    const { rows, cursor } = await instagramList(
      channel,
      channel.internalId + '/tags',
      'id,username,caption,timestamp,permalink,media_type,media_url,thumbnail_url',
      20,
      instagramMedia.extend({ username: z.string().optional() }),
      after
    );
    return {
      cursor,
      rows: rows.map(
        (item): SocialMention => ({
          id: commentCursor(channel, 'meta-mention').encode({
            type: 'tag',
            postId: item.id,
            commentId: '',
          }),
          reference: item.id,
          type: 'tag',
          canReply: false,
          author: item.username,
          text: item.caption,
          publishedAt: item.timestamp,
          ...instagramPreview(item),
        })
      ),
    };
  }
}
