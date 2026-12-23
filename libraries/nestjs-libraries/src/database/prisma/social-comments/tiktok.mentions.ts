import {
  PreconditionFailedException,
  BadGatewayException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  MentionFilters,
  SocialMention,
} from '@gitroom/helpers/utils/social-mentions';
import type { MentionEvent } from './social-mention.repository';
import { commentCursor } from './cursor';
import { assetUrl, originalUrl } from './post.media';
import { z } from 'zod';
import {
  TIKTOK_COMMENT_SCOPES,
  tiktokMentionsEnabled,
  TIKTOK_MENTION_SCOPE,
} from '@gitroom/helpers/utils/automations.enabled';
import { TIKTOK_MESSAGING_SCOPES } from '@gitroom/nestjs-libraries/integrations/social/tiktok.messaging';
import type { CommentChannel } from './social-comment.repository';
import { tiktokGet, tiktokGrants } from './tiktok';

export async function tiktokMentionAccess(
  channel: CommentChannel,
  restrictComments: (read: boolean) => Promise<void>
) {
  if (!tiktokMentionsEnabled())
    throw new PreconditionFailedException({ reason: 'disabled' });
  if (channel.refreshNeeded) throw new ConflictException({ reason: 'expired' });
  const allowed = await tiktokGrants(channel);
  const comments = allowed(TIKTOK_COMMENT_SCOPES.read);
  const manage = comments && allowed(TIKTOK_COMMENT_SCOPES.manage);
  // This token check is authoritative even if the independent profile
  // or brand subscription lookup subsequently fails.
  if (!manage) await restrictComments(comments);
  if (!allowed(TIKTOK_MESSAGING_SCOPES.accountType))
    throw new ConflictException({ reason: 'missing_consent' });
  const profile = await tiktokGet(channel, 'get', {
    fields: JSON.stringify(['has_advanced_access', 'is_business_account']),
  });
  if (
    profile.has_advanced_access === false &&
    profile.is_business_account === false
  )
    throw new UnprocessableEntityException({ reason: 'ineligible' });
  if (
    profile.has_advanced_access !== true &&
    profile.is_business_account !== true
  )
    throw new BadGatewayException();
  if (!allowed(TIKTOK_MENTION_SCOPE))
    throw new ConflictException({ reason: 'missing_consent' });
  return { comments, manage };
}

type Source = 'comment' | 'caption';
const id = z.string().regex(/^[1-9]\d{0,29}$/);
const timestamp = z.coerce.number().int().positive().max(253402300799);
const text = z.string().nullish();
const item = z.object({
  item_id: id,
  video_link: text,
  thumbnail_url: text,
  caption: text,
  creator_handle_name: text,
  create_time: timestamp.nullish(),
  video_create_time: timestamp.nullish(),
  comment_id: id.nullish(),
  commenter_display_name: text,
  commenter_handle_name: text,
  comment_text: text,
  comment_create_time: timestamp.nullish(),
});
function context(postId: string, link?: string | null, cover?: string | null) {
  const original = originalUrl(
    link,
    'tiktok.com',
    /^\/@[\w.]*\/(video|photo)\/\d+\/?$/
  );
  const thumbnail = assetUrl(cover);
  return {
    permalink: original?.replace(/\/$/, '').endsWith('/' + postId)
      ? original
      : undefined,
    media: thumbnail ? [{ type: 'video' as const, thumbnail }] : undefined,
  };
}
function inWindow(seconds: number) {
  return (
    seconds * 1000 >= Date.now() - 90 * 86400000 && seconds * 1000 <= Date.now()
  );
}
function normalize(
  accountId: string,
  type: Source,
  value: unknown
): MentionEvent | undefined {
  const result = item.safeParse(value);
  if (!result.success) return;
  const row = result.data;
  const comment = type === 'comment';
  // The comment endpoint enforces number_of_days on the original public
  // post. Its comment_create_time is the mention date, never the cutoff.
  const original = comment ? row.video_create_time : row.create_time;
  if (original && !inWindow(original)) return;
  const published = comment ? row.comment_create_time : row.create_time;
  const body = comment ? row.comment_text : row.caption;
  if (
    !published ||
    !body ||
    (comment && (!row.comment_id || row.comment_id === row.item_id))
  )
    return;
  return {
    type,
    accountId,
    postId: row.item_id,
    commentId: comment ? row.comment_id! : '',
    publishedAt: new Date(published * 1000),
    text: body,
    replyEligible: comment,
    author:
      (comment
        ? row.commenter_display_name ?? row.commenter_handle_name
        : row.creator_handle_name) ?? undefined,
    ...context(row.item_id, row.video_link, row.thumbnail_url),
  };
}

function fields(type: Source, detail = false) {
  return JSON.stringify([
    'item_id',
    'video_link',
    'thumbnail_url',
    ...(type === 'comment'
      ? [
          'comment_id',
          'comment_text',
          'comment_create_time',
          detail ? 'commenter_handle_name' : 'commenter_display_name',
        ]
      : ['caption', 'create_time', 'creator_handle_name']),
  ]);
}
export async function tiktokMentionList(
  channel: CommentChannel,
  type: Source,
  cursor: number,
  maxCount: number,
  oldest = false
) {
  const comment = type === 'comment';
  const data = await tiktokGet(
    channel,
    comment ? 'mention/comment/list' : 'mention/video/list',
    {
      fields: fields(type),
      number_of_days: '90',
      sort_field: comment ? 'COMMENT_CREATE_TIME' : 'CREATE_TIME',
      sort_type: oldest ? 'ASC' : 'DESC',
      max_count: String(Math.min(maxCount, 1000 - cursor)),
      cursor: String(cursor),
    }
  );
  const items: unknown[] = comment ? data.comments : data.videos;
  if (
    !Array.isArray(items) ||
    (data.has_more &&
      (!Number.isSafeInteger(data.cursor) || data.cursor <= cursor))
  )
    throw new BadGatewayException();
  const rows = items.flatMap(
    (value) => normalize(channel.internalId, type, value) ?? []
  );
  return {
    rows,
    cursor: data.has_more && data.cursor < 1000 ? Number(data.cursor) : null,
  };
}

export function tiktokMentionReference(channel: CommentChannel) {
  return commentCursor<{
    type: string;
    postId: string;
    commentId: string;
    unknownVisitor?: boolean;
  }>(channel, 'tiktok-mention');
}
export async function liveTikTokMentions(
  channel: CommentChannel,
  comments: boolean,
  manage: boolean,
  filters: MentionFilters,
  after?: string
) {
  type Position = { cursor: number; skip: number };
  const positions: Record<Source, Position | null> = after
    ? JSON.parse(after)
    : {
        caption:
          filters.type === 'comment' || filters.reply === 'yes'
            ? null
            : { cursor: 0, skip: 0 },
        comment:
          !comments ||
          filters.type === 'caption' ||
          (filters.reply === 'yes' && !manage) ||
          (filters.reply === 'no' && manage)
            ? null
            : { cursor: 0, skip: 0 },
      };
  const sources = ['caption', 'comment'] as const;
  const pages: Partial<
    Record<Source, Awaited<ReturnType<typeof tiktokMentionList>>>
  > = {};
  const oldest = filters.order === 'oldest';
  // Compare the next item of each ordered stream before emitting a row.
  // The signed continuation records only position, never live provider data.
  const head = async (type: Source) => {
    while (positions[type]) {
      const position = positions[type]!;
      const page = (pages[type] ??= await tiktokMentionList(
        channel,
        type,
        position.cursor,
        20,
        oldest
      ));
      if (position.skip < page.rows.length) return page.rows[position.skip];
      positions[type] =
        page.cursor === null ? null : { cursor: page.cursor, skip: 0 };
      delete pages[type];
    }
  };
  const rows: SocialMention[] = [];
  const targets = tiktokMentionReference(channel);
  const seen = new Set<string>();
  while (rows.length < 20) {
    const [caption, comment] = await Promise.all(sources.map(head));
    if (!caption && !comment) break;
    const type =
      !comment ||
      (caption &&
        (oldest ? 1 : -1) * (+caption.publishedAt! - +comment.publishedAt!) <=
          0)
        ? 'caption'
        : 'comment';
    const row = (type === 'caption' ? caption : comment)!;
    const position = positions[type]!;
    const page = pages[type]!;
    if (++position.skip >= page.rows.length) {
      positions[type] =
        page.cursor === null ? null : { cursor: page.cursor, skip: 0 };
      delete pages[type];
    }
    const id = targets.encode({
      type,
      postId: row.postId,
      commentId: row.commentId,
      ...(type === 'comment' &&
        !row.author?.trim() && { unknownVisitor: true }),
    });
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({
      id,
      reference: id,
      type,
      author: row.author,
      text: row.text,
      permalink: row.permalink,
      media: row.media,
      publishedAt: row.publishedAt?.toISOString(),
      canReply: manage && row.replyEligible,
    });
  }
  const cursor = sources.some((type) => positions[type])
    ? JSON.stringify(positions)
    : null;
  return { rows, cursor };
}

const envelope = z.object({
  client_key: z.string(),
  event: z.literal('brand.mention.event'),
  content: z.string(),
  create_time: timestamp,
});
const content = z.object({
  open_id_of_mentioned_user: z.string().min(1),
  type_of_event: z.enum(['CREATE', 'EDIT', 'PRIVACY_CHANGE']),
  mention_type: z.enum(['VIDEO MENTION', 'VIDEO_MENTION', 'COMMENT']),
  comment_id: text,
  unique_identifier: text,
  video_id: id,
  video_create_time: timestamp,
  video_caption: text,
  share_url: text,
});
export function tiktokMentions(payload: unknown) {
  const rows: MentionEvent[] = [];
  for (const entry of Array.isArray(payload) ? payload : [payload]) {
    const event = envelope.safeParse(entry);
    if (
      !event.success ||
      event.data.client_key !== process.env.TIKTOK_BUSINESS_CLIENT_ID
    )
      continue;
    let raw: unknown;
    try {
      raw = JSON.parse(event.data.content);
    } catch {
      continue;
    }
    const parsed = content.safeParse(raw);
    if (!parsed.success) continue;
    const data = parsed.data;
    if (data.type_of_event === 'PRIVACY_CHANGE') {
      // A privacy notice is not proof of continuing public access. Suppress
      // both reference types even after the discovery window has expired.
      rows.push({
        type: 'caption',
        postId: data.video_id,
        commentId: '',
        accountId: data.open_id_of_mentioned_user,
        occurredAt: new Date(event.data.create_time * 1000),
        replyEligible: false,
        withdrawn: true,
      });
      continue;
    }
    if (!inWindow(data.video_create_time)) continue;
    const comment = data.mention_type === 'COMMENT';
    if (comment && !id.safeParse(data.comment_id).success) continue;
    // user_openid may identify the author. Only the explicitly mentioned
    // business can receive this notification.
    rows.push({
      edit: data.type_of_event === 'EDIT',
      accountId: data.open_id_of_mentioned_user,
      postId: data.video_id,
      type: comment ? 'comment' : 'caption',
      commentId: comment ? data.comment_id! : '',
      replyEligible: false,
      authorId: comment ? data.unique_identifier ?? undefined : undefined,
      text: comment ? undefined : data.video_caption ?? undefined,
      occurredAt: new Date(event.data.create_time * 1000),
      publishedAt: comment
        ? undefined
        : new Date(data.video_create_time * 1000),
      ...context(data.video_id, data.share_url),
    });
  }
  return rows;
}

export async function resolveTikTokMention(
  channel: CommentChannel,
  event: MentionEvent
): Promise<MentionEvent> {
  if (event.text) return event;
  const { postId, commentId } = event;
  const type = commentId ? 'comment' : 'caption';
  const data = await tiktokGet(
    channel,
    commentId ? 'mention/comment/get' : 'mention/video/get',
    {
      item_id: postId,
      ...(commentId && { comment_id: commentId }),
      fields: fields(type, true),
    }
  );
  const detail = commentId ? data.comment : data.video;
  for (const value of Array.isArray(detail) ? detail : [detail]) {
    const row = normalize(event.accountId, type, value);
    if (row?.postId === postId && row.commentId === commentId)
      return { ...event, ...row, permalink: row.permalink ?? event.permalink };
  }
  // Preserve just the unresolved identity and event clock to suppress
  // repeat lookups. A later authorized list can still supply the excerpt.
  return { ...event, authorId: undefined, permalink: undefined };
}
