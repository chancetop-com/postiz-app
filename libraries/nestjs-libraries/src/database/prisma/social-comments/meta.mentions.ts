import { z } from 'zod';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { instagramGet, instagramMedia, instagramPreview } from './instagram';
import type { MentionEvent } from './social-mention.repository';
import type { CommentChannel } from './social-comment.repository';
import { BadGatewayException } from '@nestjs/common';
import { InaccessibleObject } from './provider';
import {
  facebookGet,
  facebookPreview,
  facebookPost,
  facebookFields,
  facebookNext,
  facebookPaging,
} from './facebook';

const id = z
  .union([z.string(), z.number()])
  .refine(FacebookProvider.isMetaId)
  .transform(String);
const author = z.object({
  id: id.optional(),
  username: z.string().optional(),
  name: z.string().optional(),
});
const responses = z.object({
  data: z.array(
    z.object({
      id,
      from: author.nullish(),
      text: z.string().optional(),
      timestamp: z.string().optional(),
      hidden: z.boolean().optional(),
    })
  ),
});
const value = z.object({
  id: id.optional(),
  replies: responses.nullish().catch(undefined),
  media_id: id.optional(),
  comment_id: id.optional(),
  media: instagramMedia.extend({ id }).optional(),
  username: z.string().optional(),
  from: author.nullish(),
  text: z.string().optional(),
  caption: z.string().optional(),
  timestamp: z.string().optional(),
  verb: z.string().optional(),
  hidden: z.boolean().optional(),
});

export function mentionEvents(payload: unknown, direct = false) {
  const body = z
    .object({ object: z.literal('instagram'), entry: z.array(z.unknown()) })
    .safeParse(payload);
  const result: MentionEvent[] = [];
  if (!body.success) return result;
  for (const raw of body.data.entry) {
    const entry = z
      .object({
        id,
        time: z.number().positive().max(253402300799999).optional(),
        changes: z.array(z.unknown()).optional(),
      })
      .safeParse(raw);
    if (!entry.success) continue;
    const { id: accountId, time, changes } = entry.data;
    for (const item of changes ?? [raw]) {
      const parsed = z
        .object({ field: z.enum(['mentions', 'comments']), value })
        .safeParse(item);
      if (!parsed.success) continue;
      const v = parsed.data.value;
      // Owned comments have a comment node id and nested media. Only the
      // explicit mention reference shape can stand in for a mentions field.
      if (
        parsed.data.field === 'comments' &&
        (!direct || !v.media_id || v.media || v.id)
      )
        continue;
      const postId = v.media_id ?? v.media?.id;
      if (
        !postId ||
        v.comment_id === postId ||
        (v.media && v.media.id !== postId) ||
        v.from?.id === accountId
      )
        continue;
      const commentId = v.comment_id ?? '';
      const published =
        v.timestamp ?? (!commentId ? v.media?.timestamp : undefined);
      const preview = v.media ? instagramPreview(v.media) : undefined;
      result.push({
        accountId,
        postId,
        commentId,
        type: commentId ? 'comment' : 'caption',
        text: commentId ? v.text : v.caption ?? v.text ?? v.media?.caption,
        author: v.from?.username ?? v.username ?? v.from?.name,
        authorId: v.from?.id,
        responses: v.replies?.data.flatMap((item) =>
          item.from?.id === accountId
            ? [
                {
                  id: item.id,
                  author: item.from.username ?? item.from.name,
                  text: item.text,
                  hidden: item.hidden,
                  publishedAt:
                    item.timestamp &&
                    Number.isFinite(Date.parse(item.timestamp))
                      ? new Date(item.timestamp)
                      : undefined,
                },
              ]
            : []
        ),
        media: preview?.media,
        permalink: preview?.permalink,
        publishedAt:
          published && Number.isFinite(Date.parse(published))
            ? new Date(published)
            : undefined,
        occurredAt: time
          ? new Date(time < 1e11 ? time * 1000 : time)
          : undefined,
        withdrawn: v.hidden || v.verb === 'delete' || v.verb === 'remove',
        replyEligible:
          v.media?.is_comment_enabled !== false &&
          !!(v.from?.username || v.from?.id || v.username),
      });
    }
  }
  return result;
}

const mentionedMedia = instagramMedia.extend({
  id,
  username: z.string().optional(),
});
const mentionedComment = z.object({
  id,
  username: z.string().optional(),
  text: z.string().optional(),
  timestamp: z.string().optional(),
  media: mentionedMedia.nullish(),
});

export async function resolveInstagram(
  channel: CommentChannel,
  event: MentionEvent
): Promise<MentionEvent> {
  const { commentId, postId } = event;
  const mediaFields =
    'id,username,caption,timestamp,media_type,media_url,permalink';
  const fields = commentId
    ? 'mentioned_comment.comment_id(' +
      commentId +
      '){id,text,username,timestamp,media{' +
      mediaFields +
      '}}'
    : 'mentioned_media.media_id(' + postId + '){' + mediaFields + '}';
  const result = await instagramGet(channel, channel.internalId, { fields });
  if (String(result.id) !== channel.internalId) throw new BadGatewayException();
  const raw = commentId ? result.mentioned_comment : result.mentioned_media;
  if (raw === null) throw new InaccessibleObject();
  const parsed = (commentId ? mentionedComment : mentionedMedia).safeParse(raw);
  if (!parsed.success || parsed.data.id !== (commentId || postId))
    throw new BadGatewayException();
  const item = parsed.data;
  const post = commentId
    ? (item as z.infer<typeof mentionedComment>).media
    : (item as z.infer<typeof mentionedMedia>);
  if (post && post.id !== postId) throw new BadGatewayException();
  const preview = post ? instagramPreview(post) : undefined;
  return {
    ...event,
    author: item.username ?? event.author,
    text: commentId
      ? (item as z.infer<typeof mentionedComment>).text
      : post?.caption,
    permalink: preview?.permalink,
    media: preview?.media,
    publishedAt:
      item.timestamp && Number.isFinite(Date.parse(item.timestamp))
        ? new Date(item.timestamp)
        : event.publishedAt,
    replyEligible:
      !!item.username &&
      post?.owner?.id !== channel.internalId &&
      post?.is_comment_enabled !== false,
  };
}

const taggedPost = facebookPost.extend({ from: author.nullish() });
const reference = taggedPost.partial().extend({
  post_id: id.optional(),
  comment_id: id.optional(),
  verb: z.string().optional(),
  is_hidden: z.boolean().optional(),
});
function facebookEvent(
  accountId: string,
  postId: string,
  commentId: string,
  item: z.infer<typeof reference>,
  occurredAt?: Date
): MentionEvent {
  const preview = facebookPreview({ ...item, id: postId });
  return {
    accountId,
    postId,
    commentId,
    type: commentId ? 'comment' : 'post',
    author: item.from?.name,
    authorId: item.from?.id,
    text: item.message,
    permalink: preview.permalink,
    media: preview.media,
    publishedAt:
      item.created_time && Number.isFinite(Date.parse(item.created_time))
        ? new Date(item.created_time)
        : undefined,
    occurredAt,
    replyEligible: false,
    withdrawn:
      item.is_hidden || item.verb === 'remove' || item.verb === 'delete',
  };
}
export function facebookMentions(payload: unknown) {
  const body = z
    .object({ object: z.literal('page'), entry: z.array(z.unknown()) })
    .safeParse(payload);
  const rows: MentionEvent[] = [];
  if (!body.success) return rows;
  for (const item of body.data.entry) {
    const entry = z
      .object({
        id,
        time: z.number().positive().max(253402300799999).optional(),
        changes: z.array(z.unknown()),
      })
      .safeParse(item);
    if (!entry.success) continue;
    const { id: accountId, time, changes } = entry.data;
    for (const raw of changes) {
      const parsed = z
        .object({ field: z.literal('mention'), value: reference })
        .safeParse(raw);
      if (!parsed.success) continue;
      const v = parsed.data.value;
      const postId = v.post_id ?? v.id;
      if (!postId || v.comment_id === postId || v.from?.id === accountId)
        continue;
      rows.push(
        facebookEvent(
          accountId,
          postId,
          v.comment_id ?? '',
          v,
          time ? new Date(time < 1e11 ? time * 1000 : time) : undefined
        )
      );
    }
  }
  return rows;
}
const taggedFields = facebookFields + ',from{id,name}';
export async function facebookTagged(channel: CommentChannel, after?: string) {
  const raw = await facebookGet(
    channel,
    channel.token,
    channel.internalId + '/tagged',
    {
      fields: taggedFields,
      limit: '20',
      ...(after && { after }),
    }
  );
  const result = z
    .object({ data: z.array(taggedPost), paging: facebookPaging })
    .safeParse(raw);
  if (!result.success) throw new BadGatewayException();
  const rows = result.data.data
    .filter((item) => item.from?.id !== channel.internalId)
    .map((item) => facebookEvent(channel.internalId, item.id, '', item));
  return { rows, cursor: facebookNext(result.data.paging, after) };
}
export async function resolveFacebook(
  channel: CommentChannel,
  event: MentionEvent
) {
  const target = event.commentId || event.postId;
  const raw = await facebookGet(channel, channel.token, target, {
    fields: event.commentId
      ? 'id,message,created_time,from{id,name},permalink_url,is_hidden'
      : taggedFields,
  });
  const item = reference.safeParse(raw);
  if (!item.success || item.data.id !== target) throw new BadGatewayException();
  if (item.data.from?.id === event.accountId) throw new InaccessibleObject();
  return facebookEvent(
    event.accountId,
    event.postId,
    event.commentId,
    item.data,
    event.occurredAt
  );
}
