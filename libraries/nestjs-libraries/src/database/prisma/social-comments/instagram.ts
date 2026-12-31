import { subscribeMetaComments } from './meta.subscription';
import { instagramAccountId } from '@gitroom/nestjs-libraries/integrations/social/instagram.account';
import { instagramCommentLimit } from '@gitroom/helpers/utils/social-comments';
import { assetUrl, originalUrl } from './post.media';
import {
  instagramLikeScopes,
  instagramLikesEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { z } from 'zod';
import type {
  SocialComment,
  SocialPost,
} from '@gitroom/helpers/utils/social-comments';
import {
  BadRequestException,
  UnprocessableEntityException,
  BadGatewayException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  FacebookProvider,
  META_GRAPH_API_VERSION,
} from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { commentCursor } from './cursor';
import { InaccessibleObject } from './provider';
import type { CommentEvent, SocialCommentProvider } from './provider';
import {
  NO_APP_SCOPED_ID,
  normalizeCommentAuthor,
  ownScopedId,
} from './comment-channel';
import type { CommentChannel } from './social-comment.repository';

export class InstagramAccountMismatch extends ForbiddenException {}

export class InstagramBusinessRole extends ForbiddenException {
  constructor() {
    super({ reason: 'business_role' });
  }
}

async function graph(
  channel: CommentChannel,
  path: string,
  params: Record<string, string>,
  pageIdentity = false,
  bodyFields?: Record<string, string>,
  method: 'POST' | 'DELETE' = 'POST'
) {
  const page = channel.providerIdentifier === 'instagram';
  const host = page ? 'graph.facebook.com' : 'graph.instagram.com';
  const token = page
    ? channel.token.split('___')[pageIdentity ? 0 : 1]
    : channel.token;
  if (!token) throw new ForbiddenException();
  const url = new URL(
    'https://' + host + '/' + META_GRAPH_API_VERSION + '/' + path
  );
  url.search = new URLSearchParams(params).toString();
  const response = await channel.commentFetch(url, {
    ...(bodyFields && {
      method,
      body: new URLSearchParams(bodyFields),
    }),
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.error) {
    const { code, message } = body?.error ?? {};
    if (
      code === 100 &&
      body.error.error_subcode === 33 &&
      !body.error.is_transient &&
      FacebookProvider.isMetaId(path)
    )
      throw new InaccessibleObject(path);
    if (response.status >= 500 || body?.error?.is_transient)
      throw new BadGatewayException();
    if (code === 190) throw new ConflictException({ reason: 'expired' });
    if (
      page &&
      [10, 200].includes(code) &&
      /\bads_(read|management)\b/.test(message)
    )
      throw new InstagramBusinessRole();
    if (
      [10, 200].includes(code) &&
      (page
        ? /\b(requires?|missing|not granted)\b/i.test(message) &&
          /\b(instagram_basic|instagram_manage_comments|pages_read_engagement|pages_show_list)\b/.test(
            message
          )
        : /\binstagram_business_(basic|manage_comments)\b/.test(message))
    ) {
      throw new ConflictException({ reason: 'missing_consent' });
    }
    if (
      path.endsWith('/likes') &&
      [10, 200].includes(code) &&
      instagramLikeScopes.some((scope) => message?.includes(scope))
    )
      throw new UnprocessableEntityException({ reason: 'missing_consent' });
    if (bodyFields && body?.error?.code) throw new BadRequestException();
    throw new BadGatewayException();
  }
  return body;
}

const get = graph;

const id = z.string().min(1);
const asset = z.object({
  media_type: z.string().optional(),
  media_url: z.string().nullish(),
  thumbnail_url: z.string().nullish(),
});
const media = asset.extend({
  permalink: z.string().nullish(),
  is_comment_enabled: z.boolean().nullish(),
  children: z.object({ data: z.array(asset) }).nullish(),
  id,
  caption: z.string().optional(),
  media_product_type: z.string().optional(),
  timestamp: z.string().optional(),
  owner: z.object({ id }).nullish(),
});
const mediaFields = (channel: CommentChannel) =>
  'id,caption,timestamp,owner,permalink,is_comment_enabled,media_type,media_url,thumbnail_url,children{media_type,media_url,thumbnail_url}' +
  (channel.providerIdentifier === 'instagram' ? ',media_product_type' : '');

function preview(row: z.infer<typeof media>): Partial<SocialPost> {
  const items = (row.children?.data ?? [row]).flatMap(
    (item): NonNullable<SocialPost['media']> => {
      if (item.media_type !== 'IMAGE' && item.media_type !== 'VIDEO') return [];
      return [
        {
          type: item.media_type === 'VIDEO' ? 'video' : 'image',
          url: assetUrl(item.media_url),
          thumbnail: assetUrl(item.thumbnail_url),
        },
      ];
    }
  );
  return {
    permalink: originalUrl(
      row.permalink,
      'instagram.com',
      /^\/(p|reel|tv)\/[\w-]+\/?$/
    ),
    media: items.length ? items : undefined,
    commentingEnabled: row.is_comment_enabled ?? undefined,
  };
}

// Only the IG user's top-level media directory can issue a post reference.
// Carousel children, Stories, collaborators and unknown media do not qualify.
function nativeOrder(channel: CommentChannel, post: z.infer<typeof media>) {
  if (
    channel.providerIdentifier === 'instagram' &&
    post.owner?.id === channel.internalId &&
    (post.media_product_type === 'FEED' || post.media_product_type === 'REELS')
  ) {
    return commentCursor<string>(channel, 'native-post').encode(post.id);
  }
}

const comment = z.object({
  id,
  timestamp: z.string().optional(),
  text: z.string().optional(),
  hidden: z.boolean().optional(),
  username: z.string().optional(),
  attachments: z
    .array(
      z.object({
        type: z.literal('image'),
        url: z.string().url().startsWith('https://'),
      })
    )
    .optional(),

  parent_id: id.nullish(),
  like_count: z.number().int().nonnegative().max(2147483647).optional(),
  replies_count: z.number().int().nonnegative().max(2147483647).optional(),
  from: z
    .object({
      id: id.optional(),
      username: z.string().optional(),
      name: z.string().optional(),
    })
    .nullish(),
});
const fields = 'id,text,timestamp,from,hidden';
const collaborativeFields = 'id,text,timestamp,username,hidden';
function replyPosition(
  channel: CommentChannel,
  cursor: string | null,
  collaboration?: string
) {
  // The service signs this position. Keep the original parent and media on
  // collaborator reads without retaining Graph's credential-bearing next URL.
  if (channel.providerIdentifier !== 'instagram' || !cursor) return cursor;
  return JSON.stringify({ after: cursor, collaboration });
}
const paging = z
  .object({
    next: z.string().optional(),
    cursors: z.object({ after: z.string().optional() }).optional(),
  })
  .optional();
function next(page: z.infer<typeof paging>) {
  if (!page?.next) return null;
  if (!page.cursors?.after) throw new BadGatewayException();
  return page.cursors.after;
}
const root = comment.extend({
  replies: z.object({ data: z.array(comment), paging }).optional(),
});

function message(
  row: z.infer<typeof comment>,
  account?: string
): SocialComment {
  return {
    ownership:
      account && row.from?.id
        ? row.from.id === account
          ? 'channel'
          : 'visitor'
        : undefined,
    id: row.id,
    text: row.text,
    publishedAt: row.timestamp,
    author: row.from ?? (row.username ? { username: row.username } : null),
    hidden: row.hidden,
    attachments: row.attachments?.flatMap(({ type, url }) => {
      const photo = assetUrl(url);
      return photo ? [{ type, url: photo }] : [];
    }),
    parentId: row.parent_id ?? undefined,
    rootId: row.parent_id ?? row.id,
    likeCount: row.like_count,
    replyCount: row.replies_count,
  };
}

async function list<T extends z.ZodTypeAny>(
  channel: CommentChannel,
  path: string,
  fields: string,
  limit: number,
  item: T,
  after?: string,
  params?: Record<string, string>
) {
  const value = await get(channel, path, {
    ...params,
    fields,
    limit: String(limit),
    ...(after && { after }),
  });
  const page = z.object({ data: z.array(item), paging }).safeParse(value);
  if (!page.success) throw new BadGatewayException();
  const cursor = next(page.data.paging);
  if (cursor && cursor === after) throw new BadGatewayException();
  return { rows: page.data.data, cursor };
}

export async function fetchStandaloneScopedId(
  channel: CommentChannel
): Promise<string> {
  const me = await get(channel, 'me', { fields: 'id,user_id' });
  const userId = instagramAccountId(me.user_id);
  if (!userId) throw new BadGatewayException();
  if (userId !== channel.internalId) throw new InstagramAccountMismatch();
  // An incomplete response for the same user cannot invalidate a known ID.
  return instagramAccountId(me.id) ?? channel.appScopedId ?? NO_APP_SCOPED_ID;
}

type InstagramIdentity = Pick<
  CommentChannel,
  'providerIdentifier' | 'internalId' | 'appScopedId'
>;

function isOwnInstagramId(
  candidate: string | undefined,
  channel: InstagramIdentity
) {
  const scopedId = ownScopedId(channel);
  return (
    !!candidate &&
    (candidate === channel.internalId ||
      (scopedId !== null && candidate === scopedId))
  );
}
function mediaAccess(
  channel: InstagramIdentity,
  owner: z.infer<typeof media>['owner']
): SocialPost['access'] {
  if (!owner) return 'unknown';
  return isOwnInstagramId(owner.id, channel) ? 'owner' : 'collaborator';
}
function channelMessage(
  row: z.infer<typeof comment>,
  channel: InstagramIdentity,
  withOwnership = false
) {
  const from = normalizeCommentAuthor(
    row.from,
    channel.internalId,
    ownScopedId(channel)
  );
  return message(
    from === row.from ? row : { ...row, from },
    withOwnership ? channel.internalId : undefined
  );
}

const metaId = z
  .union([z.string(), z.number()])
  .refine(FacebookProvider.isMetaId)
  .transform(String);

export function instagramEvents(payload: unknown): CommentEvent[] {
  const body = z
    .object({ object: z.literal('instagram'), entry: z.array(z.unknown()) })
    .safeParse(payload);
  if (!body.success) return [];
  const result: CommentEvent[] = [];
  for (const raw of body.data.entry) {
    const entry = z
      .object({
        id: metaId,
        time: z.number().finite().positive().max(253402300799999).optional(),
        changes: z.array(z.unknown()).optional(),
      })
      .safeParse(raw);
    if (!entry.success) continue;
    const { id: accountId, time, changes } = entry.data;
    for (const change of changes?.length ? changes : [raw]) {
      const parsed = z
        .object({
          field: z.literal('comments'),
          value: comment.extend({
            verb: z
              .enum(['add', 'edit', 'edited', 'delete', 'hide', 'unhide'])
              .optional(),
            parent_id: metaId.nullish(),
            id: metaId.optional(),
            comment_id: metaId.optional(),
            media: media.extend({ id: metaId }),
          }),
        })
        .safeParse(change);
      if (!parsed.success) continue;
      const { value } = parsed.data;
      const id = value.id ?? value.comment_id;
      if (!id) continue;
      const { media: post } = value;
      result.push({
        accountId,
        postOwnerId: post.owner?.id,
        action:
          value.verb === 'delete'
            ? 'delete'
            : value.verb === 'hide' || value.verb === 'unhide'
            ? 'visibility'
            : value.verb === 'edit' || value.verb === 'edited'
            ? 'edit'
            : 'add',
        occurredAt: time
          ? new Date(time < 1e11 ? time * 1000 : time)
          : undefined,
        post: {
          id: post.id,
          ...preview(post),
          caption: post.caption,
          publishedAt: post.timestamp,
          access: post.owner
            ? post.owner.id === accountId
              ? 'owner'
              : 'collaborator'
            : undefined,
        },
        comment: message({
          ...value,
          id,
          hidden:
            value.verb === 'hide'
              ? true
              : value.verb === 'unhide'
              ? false
              : value.hidden,
        }),
      });
    }
  }
  if (
    result.length &&
    process.env.INSTAGRAM_APP_SECRET &&
    process.env.INSTAGRAM_APP_SECRET === process.env.FACEBOOK_APP_SECRET
  )
    throw new Error('Ambiguous Instagram webhook signer');
  return result;
}

export const instagramLogin: SocialCommentProvider = {
  async prepareSwitch(channel, postId, enabled) {
    if (!FacebookProvider.isMetaId(postId)) throw new BadRequestException();
    const current = await this.postDetail!(channel, postId);
    if (current.access !== 'owner' || current.commentingEnabled === undefined)
      throw new BadRequestException();
    const matches = current.commentingEnabled === enabled;
    return {
      post: { ...current, commentingEnabled: enabled },
      async verify() {
        return matches ? { id: postId } : undefined;
      },
      async dispatch() {
        if (!matches) {
          const result = await graph(channel, postId, {}, false, {
            comment_enabled: String(enabled),
          });
          if (result.success !== true) throw new BadGatewayException();
        }
        return { id: postId };
      },
    };
  },
  async prepareModeration(channel, { postId, targetId }) {
    if (
      !FacebookProvider.isMetaId(postId) ||
      !FacebookProvider.isMetaId(targetId)
    )
      throw new BadRequestException();
    const post = await this.postDetail!(channel, postId);
    if (post.access !== 'owner') throw new BadRequestException();
    const raw = await graph(channel, targetId, {
      fields: fields + ',media,parent_id',
    });
    const row = comment.safeParse(raw);
    if (!row.success || row.data.id !== targetId || raw.media?.id !== postId)
      throw new BadRequestException();
    const target = channelMessage(row.data, channel);
    target.ownership = !target.author?.id
      ? 'unknown'
      : target.author.id === channel.internalId
      ? 'channel'
      : 'visitor';
    return { post, target };
  },
  async moderate(channel, { targetId, action }) {
    const result = await graph(
      channel,
      targetId,
      {},
      false,
      action === 'delete' ? {} : { hide: String(action === 'hide') },
      action === 'delete' ? 'DELETE' : 'POST'
    );
    if (result.success !== true) throw new BadGatewayException();
    return action === 'delete'
      ? undefined
      : action === 'hide'
      ? 'hidden'
      : 'public';
  },
  async prepareSend(channel, { postId, targetId, text }) {
    if (
      !text.trim() ||
      [...text].length > instagramCommentLimit ||
      !FacebookProvider.isMetaId(postId)
    )
      throw new BadRequestException();
    const post = await this.postDetail!(channel, postId);
    if (post.access !== 'owner' || post.commentingEnabled === false)
      throw new BadRequestException();
    if (targetId) {
      if (!FacebookProvider.isMetaId(targetId)) throw new BadRequestException();
      const target = await graph(channel, targetId, {
        fields: 'id,media,parent_id,hidden',
      });
      if (target.id !== targetId || target.media?.id !== postId)
        throw new BadRequestException();
      if (target.parent_id)
        throw new BadRequestException({ reason: 'choose_root' });
      if (target.hidden !== false)
        throw new BadRequestException({ reason: 'hidden' });
    }
    const path = targetId ? targetId + '/replies' : postId + '/comments';
    return {
      post,
      rootId: targetId,
      async verify(start) {
        // A missing row is never permission to replay a POST. Require one
        // channel match on this exact edge within the request window.
        const page = await list(
          channel,
          path,
          fields,
          targetId ? 25 : 50,
          comment
        );
        const matches = page.rows.filter((row) => {
          const at = Date.parse(row.timestamp ?? '');
          return (
            isOwnInstagramId(row.from?.id, channel) &&
            row.text === text &&
            at >= Math.floor(start.getTime() / 1000) * 1000 &&
            at <= start.getTime() + 15000
          );
        });
        if (matches.length === 1)
          return { id: matches[0].id, publishedAt: matches[0].timestamp };
      },
      dispatch: async () => {
        const result = await graph(channel, path, {}, false, { message: text });
        if (!FacebookProvider.isMetaId(result.id))
          throw new BadGatewayException();
        return { id: String(result.id) };
      },
    };
  },
  events: instagramEvents,
  async postDetail(channel, postId) {
    const post = media.safeParse(
      await get(channel, postId, { fields: mediaFields(channel) })
    );
    if (!post.success || post.data.id !== postId)
      throw new BadGatewayException();
    const row = post.data;
    return {
      id: postId,
      ...preview(row),
      nativeOrder: nativeOrder(channel, row),
      caption: row.caption,
      publishedAt: row.timestamp,
      access: mediaAccess(channel, row.owner),
    };
  },
  async privateTarget(channel, postId, id) {
    const row = await get(channel, id, {
      fields: 'id,media,timestamp,from,hidden',
    });
    if (row.id !== id || row.media?.id !== postId)
      throw new InaccessibleObject();
    const parsed = comment.parse(row);
    return channelMessage(parsed, channel);
  },
  async commentDetail(channel, postId, id) {
    const row = comment.safeParse(
      await get(channel, id, { fields: fields + ',parent_id,like_count' })
    );
    if (!row.success || row.data.id !== id) throw new BadGatewayException();
    return channelMessage(row.data, channel);
  },
  async subscribe(channel, current, mentions) {
    const page = channel.providerIdentifier === 'instagram';
    // Direct Instagram includes mentions in its comments subscription.
    const field = page && mentions ? 'mentions' : 'comments';
    const app = page
      ? process.env.FACEBOOK_APP_ID
      : process.env.INSTAGRAM_APP_ID;
    const secret = page
      ? process.env.FACEBOOK_APP_SECRET
      : process.env.INSTAGRAM_APP_SECRET;
    if (!app || !secret) return false;
    return subscribeMetaComments(channel, current, app, field);
  },
  async capabilities(channel, edge) {
    // Direct login returns the granted permissions at exchange only. The
    // comments edge enforces effective permission for the requested media.
    let grants: unknown;
    try {
      grants = JSON.parse(channel.scopes || 'null');
    } catch {
      grants = null;
    }
    if (
      channel.refreshNeeded ||
      (Array.isArray(grants) &&
        ![
          'instagram_business_basic',
          'instagram_business_manage_comments',
        ].every((grant) => grants.includes(grant)))
    ) {
      return {
        read: false,
        manage: false,
        mode: 'on-demand',
        orders: [],
        reason: channel.refreshNeeded ? 'expired' : 'missing_consent',
      };
    }
    channel.appScopedId = await fetchStandaloneScopedId(channel);
    // Older connections have no exchange snapshot. A real comments or
    // replies read doubles as the probe. For other operations check the
    // first available media without inferring denial from an empty account.
    if (!edge && !Array.isArray(grants)) {
      const directory = await list(channel, 'me/media', 'id', 1, media);
      const post = directory.rows[0];
      if (post) {
        try {
          await list(channel, post.id + '/comments', 'id', 1, comment);
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
          return {
            read: false,
            manage: false,
            reason: 'missing_consent',
            mode: 'on-demand',
            orders: [],
          };
        }
      }
    }
    return {
      read: true,
      manage: true,
      mode: 'on-demand',
      orders: [],
      ...(edge === 'private' && {
        actions: {
          privateReply:
            Array.isArray(grants) &&
            grants.includes('instagram_business_manage_messages')
              ? 'allowed'
              : 'missing_consent',
        },
      }),
    };
  },

  async posts(channel, after) {
    const { rows, cursor } = await list(
      channel,
      channel.providerIdentifier === 'instagram'
        ? channel.internalId + '/media'
        : 'me/media',
      mediaFields(channel),
      20,
      media,
      after
    );
    return {
      rows: rows.map(
        (row): SocialPost => ({
          id: row.id,
          ...preview(row),
          nativeOrder: nativeOrder(channel, row),
          caption: row.caption,
          publishedAt: row.timestamp,
          access: mediaAccess(channel, row.owner),
        })
      ),
      cursor,
    };
  },
  async comments(channel, post, after, order) {
    const collaboration =
      channel.providerIdentifier === 'instagram' &&
      post.access === 'collaborator'
        ? post.id
        : undefined;
    const edge =
      order === 'original' && post.nativeOrder
        ? 'ordered_comments'
        : 'comments';
    const selected = collaboration ? collaborativeFields : fields;
    const { rows, cursor } = await list(
      channel,
      collaboration
        ? channel.internalId + '/collaborative_media_comments'
        : post.id + '/' + edge,
      selected + ',replies.limit(25){' + selected + '}',
      50,
      root,
      after,
      collaboration ? { media_id: collaboration } : undefined
    );
    return {
      rows: rows.map((row) => ({
        id: row.id,
        post,
        root: channelMessage(row, channel, true),
        replies:
          row.replies?.data.map((item) =>
            channelMessage(item, channel, true)
          ) ?? [],
        repliesComplete: row.replies ? !row.replies.paging?.next : undefined,
        replyCursor: replyPosition(
          channel,
          next(row.replies?.paging),
          collaboration
        ),
      })),
      cursor,
    };
  },
  async replies(channel, rootId, position) {
    const { after, collaboration }: { after: string; collaboration?: string } =
      channel.providerIdentifier === 'instagram' && position
        ? JSON.parse(position)
        : { after: position };
    const { rows, cursor } = await list(
      channel,
      collaboration
        ? channel.internalId + '/collaborative_media_comments'
        : rootId + '/replies',
      collaboration ? collaborativeFields : fields,
      25,
      comment,
      after,
      collaboration
        ? { media_id: collaboration, parent_comment_id: rootId }
        : undefined
    );
    return {
      rows: rows.map((item) => channelMessage(item, channel, true)),
      cursor: replyPosition(channel, cursor, collaboration),
    };
  },
};

const pageScopes = [
  'instagram_basic',
  'instagram_manage_comments',
  'pages_read_engagement',
  'pages_show_list',
];

async function pageRole(channel: CommentChannel, pageId: string) {
  const seen = new Set<string>();
  let after: string | undefined;
  do {
    const { rows, cursor } = await list(
      channel,
      'me/accounts',
      'id,instagram_business_account,tasks',
      100,
      z.object({
        id: metaId,
        instagram_business_account: z.object({ id: metaId }).nullish(),
        tasks: z.array(z.string()).optional(),
      }),
      after
    );
    const account = rows.find((item) => item.id === pageId);
    if (account) return account;
    if (!cursor) return;
    if (seen.has(cursor)) throw new BadGatewayException();
    seen.add(cursor);
    after = cursor;
  } while (after);
}

// User Likes is an idempotent set/remove operation. The IG comment node
// has aggregate counts only, so a lost receipt cannot be reconstructed.
export async function instagramMentionReply(
  channel: CommentChannel,
  postId: string,
  commentId: string,
  text: string
) {
  if (
    !FacebookProvider.isMetaId(postId) ||
    (commentId && !FacebookProvider.isMetaId(commentId)) ||
    [...text].length > instagramCommentLimit
  )
    throw new BadRequestException();
  const result = await graph(
    channel,
    channel.internalId + '/mentions',
    {},
    false,
    {
      media_id: postId,
      ...(commentId && { comment_id: commentId }),
      message: text,
    }
  );
  if (
    !FacebookProvider.isMetaId(result.id) ||
    [postId, commentId].includes(String(result.id))
  )
    throw new BadGatewayException();
  return String(result.id);
}

export async function instagramReaction(
  channel: CommentChannel,
  target: { comment_id: string } | { media_id: string },
  liked: boolean
) {
  if (channel.providerIdentifier !== 'instagram' || !instagramLikesEnabled())
    throw new UnprocessableEntityException({ reason: 'unavailable' });
  const receipt = await graph(
    channel,
    channel.internalId + '/likes',
    target,
    false,
    {},
    liked ? 'POST' : 'DELETE'
  );
  if (receipt.success !== true) throw new BadGatewayException();
}

export const instagramPage: SocialCommentProvider = {
  ...instagramLogin,
  async prepareReaction(channel, { postId, targetId, liked }, access) {
    const permission = access.actions?.[liked ? 'like' : 'unlike'];
    if (permission !== 'allowed')
      throw new UnprocessableEntityException({
        reason: permission ?? 'unavailable',
      });
    if (!FacebookProvider.isMetaId(postId)) throw new BadRequestException();
    const post = await this.postDetail!(channel, postId);
    if (post.access !== 'owner' || !post.nativeOrder)
      throw new BadRequestException();
    const check = async (id: string) => {
      if (!FacebookProvider.isMetaId(id)) throw new BadRequestException();
      const comment = await graph(channel, id, {
        fields: 'id,media,parent_id,hidden',
      });
      if (
        comment.id !== id ||
        comment.media?.id !== postId ||
        comment.hidden !== false
      )
        throw new BadRequestException();
      return comment.parent_id;
    };
    const parent = await check(targetId);
    if (parent && (await check(parent))) throw new BadRequestException();
    return {
      post,
      async dispatch() {
        await instagramReaction(channel, { comment_id: targetId }, liked);
        return { id: targetId };
      },
    };
  },
  async capabilities(channel, edge) {
    if (channel.refreshNeeded)
      return {
        read: false,
        manage: false,
        mode: 'on-demand',
        orders: [],
        reason: 'expired',
      };
    const [pageToken, userToken] = channel.token.split('___');
    if (!pageToken || !userToken) throw new ForbiddenException();
    const page = await get(channel, 'me', { fields: 'id' }, true);
    if (!FacebookProvider.isMetaId(page.id)) throw new BadGatewayException();
    const pageId = String(page.id);
    const inspect = (token: string, type: 'PAGE' | 'USER') =>
      FacebookProvider.metaGrantedScopes(
        token,
        pageId,
        channel.internalId,
        type,
        channel.commentFetch
      ).catch((error) => {
        if (channel.checkingSubscription || error instanceof ForbiddenException)
          throw error;
        return undefined;
      });
    const [pageGrants, observed] = await Promise.all([
      inspect(pageToken, 'PAGE'),
      inspect(userToken, 'USER'),
    ]);
    if (!pageGrants || !observed) throw new BadGatewayException();
    // Legacy accounts may have no exchange snapshot. A later refresh must
    // not silently add a grant declined at the time of authorization.
    let recorded: unknown;
    try {
      recorded = JSON.parse(channel.scopes || 'null');
    } catch {
      recorded = null;
    }
    const grants = Array.isArray(recorded)
      ? observed.filter((scope) => recorded.includes(scope))
      : observed;
    if (!pageScopes.every((scope) => grants.includes(scope)))
      return {
        read: false,
        manage: false,
        reason: 'missing_consent',
        mode: 'on-demand',
        orders: [],
      };
    const account = await pageRole(channel, pageId);
    if (account?.instagram_business_account?.id !== channel.internalId)
      throw new ForbiddenException();
    // The Page tasks list does not identify which roles came from Business
    // Manager. Require an explicit provider restriction, never infer it just
    // from the presence of business_management or absence of ads permissions.
    if (
      !edge &&
      grants.includes('business_management') &&
      !grants.some(
        (scope) => scope === 'ads_read' || scope === 'ads_management'
      )
    ) {
      const posts = await list(
        channel,
        channel.internalId + '/media',
        'id,owner',
        1,
        media
      );
      const owned = posts.rows.find(
        (post) => post.owner?.id === channel.internalId
      );
      if (owned) await list(channel, owned.id + '/comments', 'id', 1, comment);
    }
    const manage =
      account.tasks?.some((task) => ['MODERATE', 'MANAGE'].includes(task)) ??
      false;
    const canSubscribe = [grants, pageGrants].every((permissions) =>
      permissions.includes('pages_manage_metadata')
    );
    const permission = !manage
      ? 'role'
      : instagramLikeScopes.every((scope) => grants.includes(scope))
      ? 'allowed'
      : 'missing_consent';
    return {
      read: true,
      manage,
      canSubscribe,
      mode: 'on-demand',
      orders: [],
      ...(edge === 'private' && {
        actions: {
          privateReply:
            canSubscribe &&
            pageGrants.includes('instagram_manage_messages') &&
            grants.includes('instagram_manage_messages')
              ? 'allowed'
              : 'missing_consent',
        },
      }),
      ...(edge !== 'private' &&
        instagramLikesEnabled() && {
          actions: { like: permission, unlike: permission },
        }),
    };
  },
};

export {
  get as instagramGet,
  preview as instagramPreview,
  media as instagramMedia,
  list as instagramList,
};
