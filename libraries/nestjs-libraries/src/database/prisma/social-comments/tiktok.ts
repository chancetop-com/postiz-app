import { createHash } from 'node:crypto';
import { assetUrl, originalUrl } from './post.media';
import { z } from 'zod';
import {
  tiktokCommentLimit,
  type SocialComment,
  type SocialPost,
} from '@gitroom/helpers/utils/social-comments';
import type { CommentChannel } from './social-comment.repository';

import { verifyTikTokSubscription } from '@gitroom/nestjs-libraries/integrations/social/tiktok.subscription';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  tiktokCommentsEnabled,
  tiktokCommentToMessageEnabled,
  TIKTOK_COMMENT_SCOPES,
} from '@gitroom/helpers/utils/automations.enabled';
import {
  scopeNames,
  tiktokPrivateScopes,
} from '@gitroom/nestjs-libraries/integrations/social/tiktok.messaging';
import {
  CommentManagementDenied,
  type PublicComment,
  type CommentEvent,
  type SocialCommentProvider,
} from './provider';

const nativeOrders: Record<string, Record<string, string>> = {
  smart: { sort_order: 'smart' },
  newest: { sort_field: 'create_time', sort_order: 'desc' },
  oldest: { sort_field: 'create_time', sort_order: 'asc' },
  likes: { sort_field: 'likes', sort_order: 'desc' },
  replies: { sort_field: 'replies', sort_order: 'desc' },
};

export const tiktokNativeOrders = Object.keys(nativeOrders);

// TikTok can repeat the requested first 500 IDs when it falls back to likes.
// Keep just those 64-bit IDs, packed to fit the signed cursor. Later repeats
// are merged by platform ID by the archive and by the paginated inbox.
function continuation(cursor?: string) {
  const { after, ids }: { after?: string; ids?: string } = cursor
    ? JSON.parse(cursor)
    : {};
  const prefix = new Set<string>();
  if (ids) {
    const bytes = Buffer.from(ids, 'base64url');
    for (let i = 0; i < bytes.length; i += 8)
      prefix.add(bytes.readBigUInt64BE(i).toString());
  }
  return {
    after,
    include({ comment_id }: z.infer<typeof comment>) {
      if (prefix.has(comment_id)) return false;
      if (prefix.size < 500 && /^[1-9][0-9]{0,18}$/.test(comment_id))
        prefix.add(comment_id);
      return true;
    },
    encode(next: string | null) {
      if (!next) return null;
      const bytes = Buffer.alloc(prefix.size * 8);
      let i = 0;
      for (const id of prefix) bytes.writeBigUInt64BE(BigInt(id), 8 * i++);
      return JSON.stringify({ after: next, ids: bytes.toString('base64url') });
    },
  };
}

const api = 'https://business-api.tiktok.com/open_api/v1.3/';

async function request(
  channel: CommentChannel,
  path: string,
  init: RequestInit
) {
  const response = await channel.commentFetch(api + path, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json().catch(() => null);
  if (
    body?.code === 40001 &&
    (path.startsWith('business/comment/') ||
      path.startsWith('business/mention/'))
  ) {
    if (init.method === 'POST') throw new CommentManagementDenied();
    throw new ConflictException({ reason: 'missing_consent' });
  }
  if (body?.code === 40105) throw new ConflictException({ reason: 'expired' });
  if (
    init.method === 'POST' &&
    path.startsWith('business/comment/') &&
    response.status < 500 &&
    response.status !== 408 &&
    Number.isInteger(body?.code) &&
    body.code >= 40000 &&
    body.code < 50000
  )
    throw new BadRequestException();
  if (!response.ok || body?.code !== 0 || !body.data)
    throw new BadGatewayException();
  return body.data;
}

// A mention grants a scoped reply target, never access to unrelated
// comments. Missing or denied readback must leave delivery uncertain.
export async function verifyTikTokMentionReply(
  channel: CommentChannel,
  postId: string,
  commentId: string,
  text: string,
  startedAt: Date
) {
  const page = await tiktokGet(channel, 'comment/reply/list', {
    video_id: postId,
    comment_id: commentId,
    max_count: '30',
    sort_field: 'create_time',
    sort_order: 'desc',
  });
  const matches = commentRows(page.replies ?? page.comments).filter((row) => {
    const published = Date.parse(iso(row.create_time) ?? '');
    return (
      row.video_id === postId &&
      row.parent_comment_id === commentId &&
      row.unique_identifier === channel.internalId &&
      row.text === text &&
      row.status === 'PUBLIC' &&
      !row.image_url &&
      ![commentId, postId].includes(row.comment_id) &&
      published >= Math.floor(+startedAt / 1000) * 1000 &&
      published <= +startedAt + 15000
    );
  });
  if (matches.length === 1) return matches[0].comment_id;
}

export async function tiktokMentionReply(
  channel: CommentChannel,
  postId: string,
  commentId: string,
  text: string
) {
  if (
    !id.safeParse(commentId).success ||
    !id.safeParse(postId).success ||
    [...text].length > tiktokCommentLimit
  )
    throw new BadRequestException();
  const result = await request(channel, 'business/comment/reply/create/', {
    method: 'POST',
    headers: {
      'Access-Token': channel.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      business_id: channel.internalId,
      video_id: postId,
      comment_id: commentId,
      text,
    }),
  });
  if (
    !id.safeParse(result.comment_id).success ||
    [commentId, postId].includes(result.comment_id) ||
    (result.video_id != null && result.video_id !== postId) ||
    (result.parent_comment_id != null &&
      result.parent_comment_id !== commentId) ||
    (result.status != null && result.status !== 'PUBLIC')
  )
    throw new BadGatewayException();
  return String(result.comment_id);
}

export async function tiktokGrants(channel: CommentChannel) {
  const app_id = process.env.TIKTOK_BUSINESS_CLIENT_ID;
  if (!app_id) throw new BadGatewayException();
  const info = await request(channel, 'tt_user/token_info/get/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id, access_token: channel.token }),
  });
  if (
    (info.open_id !== undefined && info.open_id !== channel.internalId) ||
    (info.app_id !== undefined && info.app_id !== app_id)
  )
    throw new ForbiddenException();
  const live = scopeNames(info.scope);
  if (!live) throw new BadGatewayException();
  const saved = scopeNames(JSON.parse(channel.scopes || 'null')) ?? [];
  const allowed = (name: string) => live.includes(name) && saved.includes(name);
  return allowed;
}

function photoHash(uri: string) {
  return createHash('sha256').update(uri).digest('hex');
}

async function upload(
  channel: CommentChannel,
  image: NonNullable<PublicComment['image']>
) {
  const body = new FormData();
  body.set('business_id', channel.internalId);
  body.set(
    'image_file',
    new Blob([new Uint8Array(image.buffer)], { type: image.mimetype }),
    'comment.' + image.mimetype.slice(6)
  );
  const data = await request(channel, 'business/comment/image/upload/', {
    method: 'POST',
    headers: { 'Access-Token': channel.token },
    body,
  }).catch((error) => {
    // Losing an upload response cannot have published the comment.
    if (error instanceof BadGatewayException) throw new BadRequestException();
    throw error;
  });
  const imageInfo = z
    .object({
      image_uri: id,
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    })
    .safeParse(data);
  if (!imageInfo.success) throw new BadRequestException();
  const { image_uri, width, height } = imageInfo.data;
  return { image_uri, image_width: width, image_height: height };
}

export async function ownedTarget(
  channel: CommentChannel,
  postId: string,
  targetId?: string,
  requiredVisitorId?: string
) {
  let targetPublishedAt: string | undefined;
  let reaction: SocialComment['reaction'];
  const { rows } = await videos(channel, undefined, postId);
  const post = rows.find((row) => row.id === postId);
  if (!post) throw new BadRequestException();
  const ancestors = new Set<string>();
  let rootId = targetId;
  let visibility: SocialComment['visibility'];
  while (rootId) {
    if (ancestors.has(rootId)) throw new BadRequestException();
    ancestors.add(rootId);
    const details = await tiktokBusiness.commentDetails!(channel, postId, [
      rootId,
    ]);
    const target = details.get(rootId);
    if (
      requiredVisitorId &&
      (target?.parentId ||
        target?.ownership !== 'visitor' ||
        target.author?.id !== requiredVisitorId)
    )
      throw new BadRequestException();
    if (target?.hidden) throw new BadRequestException({ reason: 'hidden' });
    if (target?.hidden !== false) throw new BadRequestException();
    if (target.visibility === 'friends_only') visibility = 'friends_only';
    if (rootId === targetId) {
      reaction = target.reaction;
      targetPublishedAt = target.publishedAt;
    }
    if (!target.parentId) break;
    rootId = target.parentId;
  }
  return { post, ancestors, visibility, rootId, reaction, targetPublishedAt };
}

export const tiktokBusiness: SocialCommentProvider = {
  events,
  async prepareModeration(channel, { postId, targetId }) {
    const post = (await videos(channel, undefined, postId)).rows.find(
      (p) => p.id === postId
    );
    if (!post) throw new BadRequestException();
    const target = (
      await this.commentDetails!(channel, postId, [targetId])
    ).get(targetId);
    if (!target) throw new BadRequestException();
    let root = target;
    const checked = new Set([target.id]);
    while (root.parentId) {
      if (checked.has(root.parentId)) throw new BadRequestException();
      const parent = (
        await this.commentDetails!(channel, postId, [root.parentId])
      ).get(root.parentId);
      if (parent?.hidden !== false) throw new BadRequestException();
      root = parent;
      checked.add(root.id);
    }
    return { post, target: { ...target, rootId: root.id } };
  },
  async moderate(channel, { postId, targetId, action }) {
    await request(
      channel,
      action === 'delete'
        ? 'business/comment/delete/'
        : 'business/comment/hide/',
      {
        method: 'POST',
        headers: {
          'Access-Token': channel.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          business_id: channel.internalId,
          video_id: postId,
          comment_id: targetId,
          ...(action !== 'delete' && {
            action: action === 'hide' ? 'HIDE' : 'UNHIDE',
          }),
        }),
      }
    );
    if (action === 'delete') return;
    if (action === 'hide') return 'hidden';
    const details = await this.commentDetails!(channel, postId, [
      targetId,
    ]).catch(() => undefined);
    const current = details?.get(targetId);
    if (current?.hidden !== false) throw new BadGatewayException();
    return current.visibility;
  },
  async prepareSend(
    channel,
    { postId, targetId, text, image, verifyImage, audience, requiredVisitorId }
  ) {
    const hasImage = !!image || verifyImage;
    if ((!hasImage && !text.trim()) || [...text].length > tiktokCommentLimit)
      throw new BadRequestException();
    const { post, ancestors, visibility, rootId, targetPublishedAt } =
      await ownedTarget(channel, postId, targetId, requiredVisitorId);
    if (audience && audience !== visibility)
      throw new BadRequestException({ reason: 'audience_changed' });
    return {
      post,
      rootId,
      targetPublishedAt,
      async verify(start, attachmentFingerprint) {
        // Never replay the upload or POST. Only an unambiguous, recent echo
        // from this channel on this exact video and parent can confirm it.
        const page = await tiktokGet(
          channel,
          rootId ? 'comment/reply/list' : 'comment/list',
          {
            video_id: postId,
            ...(rootId ? { comment_id: rootId } : { status: 'ALL' }),
            max_count: '30',
            sort_field: 'create_time',
            sort_order: 'desc',
          }
        );
        const matches = commentRows(page.replies ?? page.comments).filter(
          (item) => {
            const at = Date.parse(iso(item.create_time) ?? '');
            if (hasImage) {
              // TikTok can return an opaque URL. Without the upload identifier
              // in the image path, leave delivery unconfirmed.
              const url = assetUrl(item.image_url);
              const name =
                url && new URL(url).pathname.split('/').pop()?.split(/[~.]/)[0];
              if (!name || photoHash(name) !== attachmentFingerprint)
                return false;
            } else if (item.image_url) return false;
            return (
              (!item.video_id || item.video_id === postId) &&
              (item.parent_comment_id ?? undefined) === targetId &&
              item.unique_identifier === channel.internalId &&
              (item.text ?? '') === (text.trim() ? text : '') &&
              at >= Math.floor(start.getTime() / 1000) * 1000 &&
              at <= start.getTime() + 15000
            );
          }
        );
        if (matches.length !== 1) return;
        const row = message(matches[0], channel, rootId);
        return {
          id: row.id,
          publishedAt: row.publishedAt,
          visibility: row.hidden ? 'hidden' : visibility ?? row.visibility,
          attachments: row.attachments,
        };
      },
      async dispatch(recordAttachment) {
        const uploaded = image && (await upload(channel, image));
        if (uploaded) await recordAttachment(photoHash(uploaded.image_uri));
        const path = targetId
          ? 'business/comment/reply/create/'
          : 'business/comment/create/';
        const result = await request(channel, path, {
          method: 'POST',
          headers: {
            'Access-Token': channel.token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            business_id: channel.internalId,
            video_id: postId,
            comment_id: targetId,
            text: text.trim() ? text : undefined,
            ...uploaded,
          }),
        });
        if (
          !id.safeParse(result.comment_id).success ||
          ancestors.has(result.comment_id) ||
          (result.video_id != null && result.video_id !== postId) ||
          (result.parent_comment_id != null &&
            result.parent_comment_id !== targetId)
        )
          throw new BadGatewayException();
        let url = image && assetUrl(result.image_url);
        if (image && !url) {
          // A successful POST may lack the image URL. Never release the
          // reservation on a subsequent read failure.
          const details = await tiktokBusiness.commentDetails!(
            channel,
            postId,
            [result.comment_id]
          ).catch(() => undefined);
          const row = details?.get(result.comment_id);
          if (!row || row.parentId !== targetId || row.ownership !== 'channel')
            throw new BadGatewayException();
          url = assetUrl(row.attachments?.[0]?.url);
          if (!url) throw new BadGatewayException();
        }
        return {
          id: result.comment_id,
          visibility,
          attachments: url ? [{ type: 'image', url }] : undefined,
        };
      },
    };
  },
  async prepareReaction(channel, { postId, targetId, liked }) {
    const { post, reaction } = await ownedTarget(channel, postId, targetId);
    const desired = liked ? 'like' : 'none';
    const receipt = { id: targetId };
    return {
      post,
      async verify() {
        return reaction === desired ? receipt : undefined;
      },
      async dispatch() {
        if (reaction === desired) return receipt;
        await request(channel, 'business/comment/like/', {
          method: 'POST',
          headers: {
            'Access-Token': channel.token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            business_id: channel.internalId,
            video_id: postId,
            comment_id: targetId,
            action: liked ? 'LIKE' : 'UNLIKE',
          }),
        });
        const rows = await tiktokBusiness.commentDetails!(channel, postId, [
          targetId,
        ]).catch(() => undefined);
        return rows?.get(targetId)?.reaction === desired ? receipt : undefined;
      },
    };
  },
  async commentDetails(channel, postId, ids) {
    const data = await tiktokGet(channel, 'comment/list', {
      video_id: postId,
      comment_ids: JSON.stringify(ids),
      max_count: '30',
      status: 'ALL',
    });
    return new Map(
      commentRows(data.comments)
        .filter((row) => !row.video_id || row.video_id === postId)
        .map((row) => [row.comment_id, message(row, channel)])
    );
  },
  async postDetail(channel, postId) {
    const { rows } = await videos(channel, undefined, postId);
    const target = rows.find((row) => row.id === postId);
    if (!target) throw new BadGatewayException();
    return target;
  },
  subscribe(channel, current) {
    return verifyTikTokSubscription('COMMENT', current, channel.commentFetch);
  },
  async privateTarget(channel, postId, id) {
    const target = (await this.commentDetails!(channel, postId, [id])).get(id);
    if (
      !target ||
      target.parentId ||
      target.ownership !== 'visitor' ||
      target.hidden !== false
    )
      throw new BadRequestException();
    return target;
  },
  async capabilities(channel, edge) {
    if (!tiktokCommentsEnabled()) throw new ForbiddenException();
    if (channel.refreshNeeded)
      return {
        read: false,
        manage: false,
        reason: 'expired',
        mode: 'on-demand',
        orders: [],
      };
    const allowed = await tiktokGrants(channel);
    const read = allowed(TIKTOK_COMMENT_SCOPES.read);
    const manage = read && allowed(TIKTOK_COMMENT_SCOPES.manage);
    return {
      read,
      manage,
      mode: 'on-demand',
      orders: read ? tiktokNativeOrders : [],
      ...(edge === 'private' &&
        tiktokCommentToMessageEnabled() && {
          actions: {
            privateReply:
              read && tiktokPrivateScopes.every(allowed)
                ? ('allowed' as const)
                : ('missing_consent' as const),
          },
        }),
      reason: manage ? undefined : 'missing_consent',
    };
  },
  async posts(channel, cursor) {
    return videos(channel, cursor);
  },
  async comments(channel, post, cursor, order = 'smart') {
    const page = continuation(cursor);
    const data = await tiktokGet(channel, 'comment/list', {
      video_id: post.id,
      max_count: '30',
      status: 'ALL',
      include_replies: 'true',
      ...nativeOrders[order],
      ...(page.after && { cursor: page.after }),
    });
    const rows = commentRows(data.comments)
      .filter(page.include)
      .map((item) => {
        const root = message(item, channel);
        const embedded =
          item.reply_list ?? (Array.isArray(item.replies) ? item.replies : []);
        const replies = root.hidden
          ? []
          : commentRows(embedded)
              .slice(0, 3)
              .map((reply) => message(reply, channel, root.id));
        const repliesComplete =
          root.replyCount !== undefined && replies.length === root.replyCount;
        return {
          id: root.id,
          root,
          post,
          replies,
          repliesComplete,
          replyCursor:
            repliesComplete || root.hidden
              ? null
              : JSON.stringify({
                  video: post.id,
                  embedded: replies.map((r) => r.id),
                }),
        };
      });
    return { rows, cursor: page.encode(next(data, page.after)) };
  },
  async replies(channel, rootId, cursor, _order, checkedRoot) {
    const { video, embedded, after } = JSON.parse(cursor);
    // The worker checks the archived root under its current lease. Native
    // cursors can outlive a visibility change and need fresh evidence.
    if (!checkedRoot) {
      const root = (await this.commentDetails!(channel, video, [rootId])).get(
        rootId
      );
      if (root?.hidden !== false || root.parentId)
        return { rows: [], cursor: null };
    }
    const data = await tiktokGet(channel, 'comment/reply/list', {
      video_id: video,
      comment_id: rootId,
      max_count: '30',
      ...(after && { cursor: after }),
    });
    const rows = commentRows(data.replies ?? data.comments)
      .filter((r) => !embedded.includes(r.comment_id))
      .map((r) => message(r, channel, rootId));
    const following = next(data, after);
    return {
      rows,
      cursor:
        following && JSON.stringify({ video, embedded, after: following }),
    };
  },
};

export async function tiktokGet(
  channel: CommentChannel,
  path: string,
  params: Record<string, string>
) {
  const query = new URLSearchParams({
    business_id: channel.internalId,
    ...params,
  });
  return request(channel, 'business/' + path + '/?' + query, {
    headers: { 'Access-Token': channel.token },
  });
}
function next(
  data: { has_more?: boolean; cursor?: unknown },
  previous?: string
) {
  if (!data.has_more) return null;
  const cursor = data.cursor;
  if (
    (typeof cursor !== 'string' && !Number.isSafeInteger(cursor)) ||
    !String(cursor) ||
    String(cursor) === previous
  )
    throw new BadGatewayException();
  return String(cursor);
}
const id = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[^\x00\uD800-\uDFFF]+$/u);
const timestamp = z.coerce.number().int().positive().max(253402300799999);
function iso(time?: number) {
  if (time)
    return new Date(time < 100000000000 ? time * 1000 : time).toISOString();
}
const video = z.object({
  item_id: id,
  thumbnail_url: z.string().nullish(),
  share_url: z.string().nullish(),
  caption: z.string().nullish(),
  create_time: timestamp.optional(),
});
function preview(item: z.infer<typeof video>): Partial<SocialPost> {
  const thumbnail = assetUrl(item.thumbnail_url);
  const original = originalUrl(
    item.share_url,
    'tiktok.com',
    /^\/@[\w.]+\/(video|photo)\/\d+\/?$/
  );
  const permalink = original?.replace(/\/$/, '').endsWith('/' + item.item_id)
    ? original
    : undefined;
  return {
    permalink,
    media: thumbnail
      ? [
          {
            type: permalink?.includes('/photo/') ? 'image' : 'video',
            thumbnail,
          },
        ]
      : undefined,
  };
}
async function videos(
  channel: CommentChannel,
  cursor?: string,
  postId?: string
) {
  const data = await tiktokGet(channel, 'video/list', {
    fields: JSON.stringify([
      'item_id',
      'caption',
      'create_time',
      'thumbnail_url',
      'share_url',
    ]),
    max_count: '20',
    ...(cursor && { cursor }),
    ...(postId && { filters: JSON.stringify({ video_ids: [postId] }) }),
  });
  const parsed = z.array(video).safeParse(data.videos);
  if (!parsed.success) throw new BadGatewayException();
  const rows = parsed.data.map(
    (item): SocialPost => ({
      id: item.item_id,
      caption: item.caption ?? undefined,
      ...preview(item),
      publishedAt: iso(item.create_time),
      access: 'owner',
    })
  );
  return { rows, cursor: next(data, cursor) };
}
const count = z.number().int().min(0).max(2147483647).optional();
const comment = z.object({
  comment_id: id,
  video_id: id.optional(),
  parent_comment_id: id.nullish(),
  unique_identifier: id.nullish(),
  username: z.string().nullish(),
  display_name: z.string().nullish(),
  profile_image: z.string().nullish().catch(undefined),
  text: z.string().nullish(),
  status: z.string().nullish(),
  create_time: timestamp.optional(),
  liked: z.boolean().nullish().catch(undefined),
  like_count: count,
  reply_count: count,
  likes: count,
  image_url: z.string().nullish(),
  replies: z.union([count, z.array(z.unknown())]).nullish(),
  reply_list: z.unknown(),
});
function commentRows(data: unknown) {
  const result = z.array(comment).safeParse(data);
  if (!result.success) throw new BadGatewayException();
  return result.data;
}
function message(
  item: z.infer<typeof comment>,
  channel: Pick<CommentChannel, 'internalId'>,
  rootId?: string
): SocialComment {
  const photo = assetUrl(item.image_url);
  const avatar = assetUrl(item.profile_image);
  const authorId = item.unique_identifier ?? undefined;
  const parentId = item.parent_comment_id || rootId;
  const status = item.status?.toLowerCase();
  const visibility =
    status === 'friends_only' || status === 'public' || status === 'hidden'
      ? status
      : undefined;
  return {
    id: item.comment_id,
    text: item.text ?? undefined,
    publishedAt: iso(item.create_time),
    author:
      authorId || item.username || item.display_name || avatar
        ? {
            id: authorId,
            username: item.username ?? undefined,
            name: item.display_name ?? undefined,
            avatar,
          }
        : null,
    ownership: authorId
      ? authorId === channel.internalId
        ? 'channel'
        : 'visitor'
      : 'unknown',
    rootId: rootId ?? (parentId ? undefined : item.comment_id),
    parentId,
    visibility,
    hidden: visibility === undefined ? undefined : visibility === 'hidden',
    replyCount:
      item.reply_count ??
      (typeof item.replies === 'number' ? item.replies : undefined),
    reaction: item.liked == null ? undefined : item.liked ? 'like' : 'none',
    likeCount: item.like_count ?? item.likes,
    attachments: photo ? [{ type: 'image', url: photo }] : undefined,
  };
}

const envelope = z.object({
  client_key: id,
  user_openid: id,
  event: z.literal('comment.update'),
  content: z.string(),
});
const delivery = comment.extend({
  comment_type: z.enum(['comment', 'reply']),
  comment_action: z.enum([
    'insert',
    'delete',
    'set_to_hidden',
    'set_to_friends_only',
    'set_to_public',
  ]),
  video_id: id,
  timestamp: timestamp.optional(),
});
function events(payload: unknown) {
  const events: CommentEvent[] = [];
  for (const entry of Array.isArray(payload) ? payload : [payload]) {
    const event = envelope.safeParse(entry);
    if (
      !event.success ||
      event.data.client_key !== process.env.TIKTOK_BUSINESS_CLIENT_ID
    )
      continue;
    let content: unknown;
    try {
      content = JSON.parse(event.data.content);
    } catch {
      continue;
    }
    const parsed = delivery.safeParse(content);
    if (!parsed.success) continue;
    const item = parsed.data;
    const parent = item.parent_comment_id;
    if (
      item.comment_type === 'reply'
        ? !parent || parent === item.comment_id
        : !!parent
    )
      continue;
    const accountId = event.data.user_openid;
    const action = item.comment_action;
    const occurred = iso(item.timestamp);
    const comment = message(
      {
        ...item,
        create_time:
          action === 'insert' ? item.create_time ?? item.timestamp : undefined,
        text: action === 'insert' ? item.text : undefined,
        status: action.startsWith('set_to_') ? action.slice(7) : item.status,
      },
      { internalId: accountId }
    );
    events.push({
      accountId,
      post: { id: item.video_id },
      comment,
      action:
        action === 'insert'
          ? 'add'
          : action === 'delete'
          ? 'delete'
          : 'visibility',
      occurredAt: occurred ? new Date(occurred) : undefined,
    });
  }
  return events;
}
