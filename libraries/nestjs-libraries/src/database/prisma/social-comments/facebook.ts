import { subscribeMetaComments } from './meta.subscription';
import { createHash } from 'node:crypto';
import { facebookCommentLimit } from '@gitroom/helpers/utils/social-comments';
import { assetUrl, originalUrl } from './post.media';
import {
  BadGatewayException,
  BadRequestException,
  UnprocessableEntityException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  FacebookProvider,
  META_GRAPH_API_VERSION,
} from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { z } from 'zod';
import type {
  CommentCapabilities,
  CommentPage,
  Discussion,
  SocialPost,
  SocialComment,
} from '@gitroom/helpers/utils/social-comments';
import type { CommentChannel } from './social-comment.repository';
import {
  InaccessibleObject,
  type CommentEvent,
  type SocialCommentProvider,
} from './provider';

async function get(
  channel: CommentChannel,
  token: string,
  path: string,
  params: Record<string, string>
) {
  const url = new URL(
    'https://graph.facebook.com/' + META_GRAPH_API_VERSION + '/' + path
  );
  url.search = new URLSearchParams(params).toString();
  const res = await channel.commentFetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  const value = await res.json().catch(() => null);
  if (!res.ok || !value || value.error) {
    if (
      value?.error?.code === 100 &&
      value.error.error_subcode === 33 &&
      !value.error.is_transient &&
      FacebookProvider.isMetaId(path)
    )
      throw new InaccessibleObject();
    if (value?.error?.code === 190)
      throw new ConflictException({ reason: 'expired' });
    throw new BadGatewayException();
  }
  return value;
}

// Only the user credential can enumerate the current Page tasks. A failed
// task check cannot establish permission to write, nor revoke Page reads.
async function pageTasks(channel: CommentChannel): Promise<string[]> {
  if (!channel.refreshToken) return [];
  const seen = new Set<string>();
  let after: string | undefined;
  do {
    const result = await get(channel, channel.refreshToken, 'me/accounts', {
      fields: 'id,tasks',
      limit: '100',
      ...(after && { after }),
    });
    if (!Array.isArray(result.data)) return [];
    const page = result.data.find(
      (entry: { id: string }) => String(entry.id) === channel.internalId
    );
    if (page) return Array.isArray(page.tasks) ? page.tasks : [];
    after = result.paging?.next ? result.paging.cursors?.after : undefined;
    if (!after || seen.has(after)) return [];
    seen.add(after);
  } while (after);
  return [];
}

const id = z
  .union([z.string(), z.number()])
  .refine(FacebookProvider.isMetaId)
  .transform(String);
const author = z.object({
  id: id.optional(),
  name: z.string().optional(),
  picture: z
    .object({ data: z.object({ url: z.string().optional() }).optional() })
    .nullish(),
});
const attachment = z.object({
  target: z.object({ id }).nullish().catch(undefined),
  media: z.object({ image: z.object({ src: z.string() }).nullish() }).nullish(),
});
const comment = z.object({
  photo: z.string().optional(),
  attachment: attachment.nullish(),
  id,
  message: z.string().optional(),
  created_time: z.string().optional(),
  parent: z.object({ id }).nullish(),
  from: author.nullish(),
  is_hidden: z.boolean().optional(),
  can_comment: z.boolean().optional(),
  can_reply_privately: z.boolean().optional(),
  user_likes: z.boolean().nullish().catch(undefined),
  like_count: z
    .number()
    .int()
    .nonnegative()
    .max(2147483647)
    .optional()
    .catch(undefined),
  reactions: z
    .object({
      summary: z.object({ viewer_reaction: z.string() }),
    })
    .nullish()
    .catch(undefined),
});
const paging = z
  .object({
    next: z.string().optional(),
    cursors: z.object({ after: z.string().optional() }).optional(),
  })
  .optional();
const children = z.object({ data: z.array(comment), paging });
const stream = z.object({
  data: z.array(comment.extend({ comments: children.nullish() })),
  paging,
});
function next(page: z.infer<typeof paging>, previous?: string) {
  if (!page?.next) return null;
  const cursor = page.cursors?.after;
  if (!cursor || cursor === previous) throw new BadGatewayException();
  return cursor;
}
function requested(order?: string) {
  return order && order !== 'default' ? order : undefined;
}

const postAsset = z.object({
  type: z.string().nullish(),
  title: z.string().nullish(),
  media: z
    .object({
      image: z.object({ src: z.string().nullish() }).nullish(),
      source: z.string().nullish(),
    })
    .nullish(),
});
const post = z.object({
  permalink_url: z.string().nullish(),
  attachments: z
    .object({
      data: z.array(
        postAsset.extend({
          subattachments: z.object({ data: z.array(postAsset) }).nullish(),
        })
      ),
    })
    .nullish()
    .catch(undefined),
  id,
  message: z.string().optional(),
  created_time: z.string().optional(),
  comments: stream.nullish().catch(undefined),
});
const reactionFields =
  'user_likes,like_count,reactions.limit(0).summary(viewer_reaction)';
const fields =
  'id,message,created_time,parent{id},from{id,name,picture},is_hidden,attachment,' +
  reactionFields;

function pageReaction(row: z.infer<typeof comment>): SocialComment['reaction'] {
  const reaction = row.reactions?.summary.viewer_reaction;
  if (row.user_likes === true && reaction === 'LIKE') return 'like';
  if (row.user_likes !== false || !reaction || reaction === 'LIKE') return;
  if (reaction === 'NONE') return 'none';
  if (
    [
      'LOVE',
      'WOW',
      'HAHA',
      'SAD',
      'ANGRY',
      'CARE',
      'THANKFUL',
      'PRIDE',
    ].includes(reaction)
  )
    return 'other';
}
const postFields =
  'id,message,created_time,permalink_url,attachments{title,type,media,subattachments{title,type,media}}';
function preview(row: z.infer<typeof post>): Partial<SocialPost> {
  const items = row.attachments?.data ?? [];
  const media = items
    .flatMap((item) => item.subattachments?.data ?? [item])
    .flatMap((item): NonNullable<SocialPost['media']> => {
      const thumbnail = assetUrl(item.media?.image?.src);
      if (item.type?.startsWith('video'))
        return [
          { type: 'video', url: assetUrl(item.media?.source), thumbnail },
        ];
      return thumbnail ? [{ type: 'image', url: thumbnail }] : [];
    });
  return {
    title: items[0]?.title ?? undefined,
    permalink: originalUrl(
      row.permalink_url,
      'facebook.com',
      /^\/(?:[\w.-]+\/(?:posts|videos)|reel)\/[\w-]+\/?$/
    ),
    media: media.length ? media : undefined,
  };
}

function parse<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.output<T> {
  const result = schema.safeParse(raw);
  if (!result.success) throw new BadGatewayException();
  return result.data;
}
function message(
  row: z.infer<typeof comment>,
  account: string,
  postId: string
): SocialComment {
  const parentId = row.parent?.id === postId ? undefined : row.parent?.id;
  const from = row.from;
  const picture = from?.picture?.data?.url;
  const photo = assetUrl(row.attachment?.media?.image?.src ?? row.photo);
  return {
    id: row.id,
    text: row.message,
    publishedAt: row.created_time,
    parentId,
    rootId: parentId ? undefined : row.id,
    ownership: !from?.id
      ? 'unknown'
      : from.id === account
      ? 'channel'
      : 'visitor',
    author: from
      ? {
          id: from.id,
          name: from.name,
          avatar: picture?.startsWith('https://') ? picture : undefined,
        }
      : null,
    reaction: pageReaction(row),
    likeCount: row.like_count,
    hidden: row.is_hidden,
    attachments: photo ? [{ type: 'image', url: photo }] : undefined,
  };
}

function pageOf(
  post: SocialPost,
  page: z.infer<typeof stream>,
  account: string,
  previous?: string
) {
  const cursors = new Map<string, string>();
  const entries: SocialComment[] = [];
  for (const entry of page.data) {
    entries.push(message(entry, account, post.id));
    const cursor = next(entry.comments?.paging);
    if (cursor) cursors.set(entry.id, cursor);
    for (const child of entry.comments?.data ?? [])
      entries.push(
        message(
          { ...child, parent: child.parent ?? { id: entry.id } },
          account,
          post.id
        )
      );
  }
  return discussions(
    post,
    entries,
    cursors,
    next(page.paging, previous),
    !!previous
  );
}
function discussions(
  post: SocialPost,
  entries: SocialComment[],
  cursors: Map<string, string>,
  cursor: string | null,
  partial = false
): CommentPage<Discussion> {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const rows = new Map<string, Discussion>();
  for (const root of byId.values()) {
    if (!root.parentId)
      rows.set(root.id, {
        id: root.id,
        post,
        root,
        replies: [],
        replyCursor: cursors.get(root.id) ?? null,
      });
  }
  for (const child of byId.values()) {
    if (!child.parentId) continue;
    const seen = new Set<string>();
    let parent = byId.get(child.parentId);
    while (parent?.parentId && !seen.has(parent.id)) {
      seen.add(parent.id);
      parent = byId.get(parent.parentId);
    }
    const row = parent && rows.get(parent.id);
    if (row) row.replies.push({ ...child, rootId: row.id });
    else
      rows.set(child.id, {
        id: child.id,
        post,
        root: child,
        replies: [],
        replyCursor: null,
      });
  }
  if (
    !partial &&
    !cursor &&
    !cursors.size &&
    [...rows.values()].every((row) => !row.root.parentId)
  ) {
    for (const row of rows.values()) row.repliesComplete = true;
    post.totalCommentCount = byId.size;
    post.visibleCommentCount = [...rows.values()].reduce(
      (count, row) =>
        row.root.hidden
          ? count
          : count + 1 + row.replies.filter((reply) => !reply.hidden).length,
      0
    );
  }
  return { rows: [...rows.values()], cursor };
}

const timestamp = z.union([
  z.string(),
  z
    .number()
    .positive()
    .max(253402300799999)
    .transform((time) =>
      new Date(time < 1e11 ? time * 1000 : time).toISOString()
    ),
]);
const change = z.object({
  field: z.literal('feed'),
  value: z.object({
    item: z.literal('comment'),
    verb: z.enum(['add', 'edit', 'edited', 'hide', 'unhide', 'delete']),
    post_id: id,
    comment_id: id,
    parent_id: id.nullish(),
    post: z
      .object({
        id: id.optional(),
        from: author.nullish(),
        message: z.string().optional(),
        created_time: timestamp.optional(),
      })
      .nullish(),
    message: z.string().optional(),
    created_time: timestamp.optional(),
    from: author.nullish(),
    is_hidden: z.boolean().optional(),
    photo: z.string().optional(),
    attachment: attachment.nullish(),
  }),
});
function events(payload: unknown): CommentEvent[] {
  const parsed = z
    .object({ object: z.literal('page'), entry: z.array(z.unknown()) })
    .safeParse(payload);
  if (!parsed.success) return [];
  const result: CommentEvent[] = [];
  for (const item of parsed.data.entry) {
    const entry = z
      .object({ id, time: timestamp.optional(), changes: z.array(z.unknown()) })
      .safeParse(item);
    if (!entry.success) continue;
    const { id: accountId, time, changes } = entry.data;
    for (const raw of changes) {
      const parsed = change.safeParse(raw);
      if (!parsed.success) continue;
      const { value } = parsed.data;
      const {
        post,
        post_id: postId,
        comment_id: id,
        parent_id: parent,
      } = value;
      if (
        (post?.id && post.id !== postId) ||
        (post?.from?.id && post.from.id !== accountId)
      )
        continue;
      const action =
        value.verb === 'edit' || value.verb === 'edited'
          ? 'edit'
          : value.verb === 'hide' || value.verb === 'unhide'
          ? 'visibility'
          : value.verb;
      const item = message(
        { ...value, id, parent: parent ? { id: parent } : undefined },
        accountId,
        postId
      );
      if (action !== 'add') item.publishedAt = undefined;
      if (action === 'visibility') {
        item.hidden = value.verb === 'hide';
        item.text = undefined;
      }
      result.push({
        accountId,
        action,
        occurredAt:
          time && Number.isFinite(Date.parse(time))
            ? new Date(time)
            : undefined,
        post: {
          id: postId,
          caption: post?.message,
          publishedAt: post?.created_time,
          access: post?.from?.id === accountId ? 'owner' : undefined,
        },
        comment: item,
      });
    }
  }
  return result;
}

// Match against this post's stream. A comment ID alone does not establish
// that it belongs to the supplied post, especially for nested replies.
async function pageTarget(
  channel: CommentChannel,
  postId: string,
  targetId: string,
  moderation = false,
  privateReply = false
) {
  if (!FacebookProvider.isMetaId(targetId)) throw new BadRequestException();
  const rows = new Map<string, z.infer<typeof comment>>();
  const seen = new Set<string>();
  let after: string | null = null;
  do {
    const page = parse(
      stream,
      await get(channel, channel.token, postId + '/comments', {
        fields:
          fields + (privateReply ? ',can_reply_privately' : ',can_comment'),
        filter: 'stream',
        limit: '25',
        ...(after && { after }),
      })
    );
    for (const row of page.data) rows.set(row.id, row);
    const target = rows.get(targetId);
    if (target) {
      let root: typeof target | undefined = target;
      const path = new Set<string>();
      const authors: string[] = [];
      while (root) {
        if (path.has(root.id) || (!moderation && root.is_hidden))
          throw new BadRequestException();
        path.add(root.id);
        if (root.from?.id) authors.push(root.from.id);
        if (!root.parent || root.parent.id === postId)
          return { target, rootId: root.id, authors };
        root = rows.get(root.parent.id);
      }
    }
    after = next(page.paging, after ?? undefined);
    if (after && seen.has(after)) throw new BadGatewayException();
    if (after) seen.add(after);
  } while (after);
  throw new BadRequestException();
}

async function submit(
  channel: CommentChannel,
  path: string,
  body: FormData | URLSearchParams,
  method: 'POST' | 'DELETE' = 'POST'
) {
  const response = await channel.commentFetch(
    'https://graph.facebook.com/' + META_GRAPH_API_VERSION + '/' + path,
    {
      method,
      body,
      headers: { Authorization: 'Bearer ' + channel.token },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    }
  );
  const value = await response.json().catch(() => null);
  if (!response.ok || !value || value.error) {
    if (response.status < 500 && value?.error && !value.error.is_transient) {
      if (value.error.code === 190)
        throw new ConflictException({ reason: 'expired' });
      throw new BadRequestException();
    }
    throw new BadGatewayException();
  }
  return value;
}

function photoHash(id: string) {
  return createHash('sha256').update(id).digest('hex');
}

const read = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_read_user_content',
];
export const facebookCommentOrders = [
  'default',
  'chronological',
  'reverse_chronological',
];

export const facebookPage: SocialCommentProvider = {
  events,
  async checkBlock(channel, authorId) {
    const result = parse(
      z.object({
        data: z.array(z.object({ id, name: z.string().optional() })),
        paging,
      }),
      await get(channel, channel.token, channel.internalId + '/blocked', {
        uid: authorId,
        fields: 'id,name',
      })
    );
    const user = result.data.find((row) => row.id === authorId);
    if (user) return { blocked: true, name: user.name };
    if (!result.data.length && !result.paging?.next) return { blocked: false };
  },
  async block(channel, authorId, blocked) {
    const result = await submit(
      channel,
      channel.internalId + '/blocked',
      new URLSearchParams({
        uid: blocked ? JSON.stringify([authorId]) : authorId,
      }),
      blocked ? 'POST' : 'DELETE'
    );
    if (result !== true && result.success !== true && result[authorId] !== true)
      throw new BadGatewayException();
  },
  async prepareModeration(channel, { postId, targetId }) {
    if (!FacebookProvider.isMetaId(postId)) throw new BadRequestException();
    const post = await this.postDetail!(channel, postId);
    if (post.access !== 'owner') throw new BadRequestException();
    const { target, rootId } = await pageTarget(
      channel,
      postId,
      targetId,
      true
    );
    return {
      post,
      target: { ...message(target, channel.internalId, postId), rootId },
    };
  },
  async moderate(channel, { targetId, action }) {
    const result = await submit(
      channel,
      targetId,
      action === 'delete'
        ? new URLSearchParams()
        : new URLSearchParams({ is_hidden: String(action === 'hide') }),
      action === 'delete' ? 'DELETE' : 'POST'
    );
    if (result.success !== true && result !== true)
      throw new BadGatewayException();
    return action === 'delete'
      ? undefined
      : action === 'hide'
      ? 'hidden'
      : 'public';
  },
  async prepareSend(
    channel,
    { postId, targetId, text, image, verifyImage, edit },
    access
  ) {
    const hasImage = !!image || verifyImage;
    const permission =
      access.actions?.[edit ? 'edit' : targetId ? 'reply' : 'comment'];
    if (permission !== 'allowed')
      throw new UnprocessableEntityException({ reason: permission });
    if (
      !FacebookProvider.isMetaId(postId) ||
      [...text].length > facebookCommentLimit
    )
      throw new BadRequestException();
    const post = await this.postDetail!(channel, postId);
    if (post.access !== 'owner') throw new BadRequestException();
    const row = targetId
      ? await pageTarget(channel, postId, targetId)
      : undefined;
    if (edit) {
      if (!row || row.target.from?.id !== channel.internalId)
        throw new BadRequestException();
      const current = message(row.target, channel.internalId, postId);
      const receipt = {
        id: current.id,
        publishedAt: current.publishedAt,
        attachments: current.attachments,
      };
      return {
        post,
        rootId: row.rootId,
        parentId: current.parentId,
        async verify() {
          return current.text === text ? receipt : undefined;
        },
        async dispatch() {
          if (current.text !== text) {
            const result = await submit(
              channel,
              current.id,
              new URLSearchParams({ message: text })
            );
            if (result !== true && result.success !== true)
              throw new BadGatewayException();
          }
          return receipt;
        },
      };
    }
    if (row?.target.can_comment === false) throw new BadRequestException();
    const path = (targetId ?? postId) + '/comments';
    return {
      post,
      rootId: row?.rootId,
      replyAuthors: row?.authors,
      // The Page can post identical captions in quick succession. For photos,
      // require evidence of the exact uploaded object before releasing a draft.
      async verify(start, attachmentFingerprint) {
        const page = parse(
          children,
          await get(channel, channel.token, path, {
            fields,
            limit: '25',
            order: 'reverse_chronological',
          })
        );
        const matches = page.data.filter((item) => {
          const time = Date.parse(item.created_time ?? '');
          const photo = item.attachment?.target?.id;
          return (
            item.from?.id === channel.internalId &&
            (!item.parent || item.parent.id === (targetId ?? postId)) &&
            (item.message ?? '') === (text.trim() ? text : '') &&
            time >= Math.floor(+start / 1000) * 1000 &&
            time <= +start + 60000 &&
            (hasImage
              ? !!photo && photoHash(photo) === attachmentFingerprint
              : !item.attachment && !item.photo)
          );
        });
        if (matches.length !== 1) return;
        const { id, publishedAt, attachments } = message(
          matches[0],
          channel.internalId,
          postId
        );
        if (hasImage && !attachments?.length) return;
        return { id, publishedAt, attachments };
      },
      async dispatch(recordAttachment) {
        const body = new URLSearchParams();
        if (text.trim()) body.set('message', text);
        let url;
        if (image) {
          const photo = new FormData();
          photo.set('published', 'false');
          photo.set('fields', 'id,images');
          photo.set(
            'source',
            new Blob([new Uint8Array(image.buffer)], { type: image.mimetype }),
            image.mimetype === 'image/png' ? 'reply.png' : 'reply.jpg'
          );
          const uploaded = await submit(channel, 'me/photos', photo).catch(
            (error) => {
              // The public comment request has not been made yet.
              if (error instanceof BadGatewayException)
                throw new BadRequestException();
              throw error;
            }
          );
          if (!FacebookProvider.isMetaId(uploaded.id))
            throw new BadRequestException();
          await recordAttachment(photoHash(String(uploaded.id)));
          body.set('attachment_id', String(uploaded.id));
          url = assetUrl(uploaded.images?.[0]?.source);
        }
        const sent = await submit(channel, path, body);
        if (!FacebookProvider.isMetaId(sent.id))
          throw new BadGatewayException();
        const id = String(sent.id);
        if (image && !url) {
          const detail = await facebookPage.commentDetail!(
            channel,
            postId,
            id
          ).catch(() => undefined);
          url = detail?.attachments?.[0]?.url;
          if (!url) throw new BadGatewayException();
        }
        return {
          id,
          attachments: url ? [{ type: 'image' as const, url }] : undefined,
        };
      },
    };
  },
  async prepareReaction(channel, { postId, targetId, liked }, access) {
    const permission = access.actions?.[liked ? 'like' : 'unlike'];
    if (permission !== 'allowed')
      throw new UnprocessableEntityException({ reason: permission });
    if (!FacebookProvider.isMetaId(postId)) throw new BadRequestException();
    const post = await this.postDetail!(channel, postId);
    if (post.access !== 'owner') throw new BadRequestException();
    const { target } = await pageTarget(channel, postId, targetId);
    const desired = liked ? 'like' : 'none';
    const receipt = { id: targetId };
    const read = async () => {
      const row = parse(
        comment,
        await get(channel, channel.token, targetId, {
          fields: 'id,' + reactionFields,
        })
      );
      if (row.id !== targetId) throw new BadGatewayException();
      return pageReaction(row);
    };
    const current = pageReaction(target) ?? (await read());
    return {
      post,
      async verify() {
        return current === desired ? receipt : undefined;
      },
      async dispatch() {
        if (!current)
          throw new BadRequestException({ reason: 'reaction_unknown' });
        if (current === 'other')
          throw new BadRequestException({ reason: 'other_reaction' });
        if (current === desired) return receipt;
        await submit(
          channel,
          targetId + '/likes',
          new URLSearchParams(),
          liked ? 'POST' : 'DELETE'
        );
        // A successful Graph response can leave the reaction unchanged.
        // Never release a submitted key on failure of the follow-up read.
        return (await read().catch(() => undefined)) === desired
          ? receipt
          : undefined;
      },
    };
  },
  async capabilities(channel, edge): Promise<CommentCapabilities> {
    const denied = {
      read: false,
      manage: false,
      mode: 'on-demand',
      orders: [],
    } as const;
    if (channel.refreshNeeded)
      return { ...denied, orders: [], reason: 'expired' };
    const me = await get(channel, channel.token, 'me', { fields: 'id' });
    if (!FacebookProvider.isMetaId(me.id)) throw new BadGatewayException();
    if (String(me.id) !== channel.internalId) throw new ForbiddenException();
    const observed = await FacebookProvider.metaGrantedScopes(
      channel.token,
      channel.internalId,
      undefined,
      'PAGE',
      channel.commentFetch
    ).catch((error) => {
      if (
        channel.checkingSubscription ||
        error instanceof ForbiddenException ||
        error instanceof ConflictException
      )
        throw error;
      throw new BadGatewayException();
    });
    if (!observed) throw new BadGatewayException();
    let saved: unknown;
    try {
      saved = JSON.parse(channel.scopes || 'null');
    } catch {
      saved = null;
    }
    const grants = observed.filter(
      (g) => !Array.isArray(saved) || saved.includes(g)
    );
    if (!read.every((g) => grants.includes(g)))
      return { ...denied, orders: [], reason: 'missing_consent' };
    const write = grants.includes('pages_manage_engagement');
    const tasks = write
      ? await pageTasks(channel).catch((error) => {
          if (channel.checkingSubscription) throw error;
          return [] as string[];
        })
      : [];
    const action = (task: string) =>
      !write ? 'missing_consent' : tasks.includes(task) ? 'allowed' : 'role';
    const create = action('CREATE_CONTENT');
    const moderate = action('MODERATE');
    const block = action('MANAGE');
    return {
      canSubscribe: grants.includes('pages_manage_metadata'),
      read: true,
      manage:
        create === 'allowed' || moderate === 'allowed' || block === 'allowed',
      mode: 'on-demand',
      orders: facebookCommentOrders,
      actions: {
        ...(edge === 'private' && {
          privateReply: ['pages_messaging', 'pages_manage_metadata'].every(
            (g) => grants.includes(g)
          )
            ? 'allowed'
            : 'missing_consent',
        }),
        comment: create,
        reply: create,
        edit: create,
        deleteOwn: create,
        like: create,
        unlike: moderate,
        deleteVisitor: moderate,
        hide: moderate,
        restore: moderate,
        block,
        unblock: block,
      },
    };
  },

  async subscribe(channel, current, mentions) {
    const field = mentions ? 'mention' : 'feed';
    if (!process.env.FACEBOOK_APP_ID) return false;
    return subscribeMetaComments(
      channel,
      current,
      process.env.FACEBOOK_APP_ID,
      field
    );
  },
  async postDetail(channel, postId) {
    const detail = parse(
      post.extend({ from: author.nullish() }),
      await get(channel, channel.token, postId, {
        fields: postFields + ',from{id}',
      })
    );
    if (detail.id !== postId && channel.internalId + '_' + detail.id !== postId)
      throw new BadGatewayException();
    if (detail.from?.id && detail.from.id !== channel.internalId)
      throw new InaccessibleObject();
    return {
      id: postId,
      ...preview(detail),
      caption: detail.message,
      publishedAt: detail.created_time,
      access: detail.from?.id ? 'owner' : 'unknown',
    };
  },
  async privateTarget(channel, postId, id) {
    const { target } = await pageTarget(channel, postId, id, false, true);
    if (target.can_reply_privately === false) throw new InaccessibleObject();
    return message(target, channel.internalId, postId);
  },
  async commentDetail(channel, postId, id) {
    const detail = parse(
      comment,
      await get(channel, channel.token, id, { fields })
    );
    if (detail.id !== id) throw new BadGatewayException();
    return message(detail, channel.internalId, postId);
  },
  async posts(channel, after, order) {
    const sort = requested(order);
    const value = await get(channel, channel.token, 'me/published_posts', {
      fields:
        postFields +
        ',comments.filter(stream).limit(25).summary(true)' +
        (sort ? '.order(' + sort + ')' : '') +
        '{' +
        fields +
        '}',
      limit: '20',
      ...(after && { after }),
    });
    const page = parse(z.object({ data: z.array(post), paging }), value);
    const rows = page.data.map((row) => {
      const info: SocialPost = {
        id: row.id,
        ...preview(row),
        caption: row.message,
        publishedAt: row.created_time,
        access: 'owner',
      };
      if (!row.comments) return info;
      const embeddedComments = pageOf(info, row.comments, channel.internalId);
      return { ...info, embeddedComments };
    });
    return { rows, cursor: next(page.paging, after) };
  },
  async comments(channel, post, after, order) {
    if (!after && post.embeddedComments) return post.embeddedComments;
    const sort = requested(order);
    const page = parse(
      stream,
      await get(channel, channel.token, post.id + '/comments', {
        fields,
        limit: '25',
        filter: 'stream',
        summary: 'true',
        ...(after && { after }),
        ...(sort && { order: sort }),
      })
    );
    const { embeddedComments, ...info } = post;
    return pageOf(info, page, channel.internalId, after);
  },
  async onDemandComments(channel, post, after, order, current) {
    const entries: SocialComment[] = [];
    const cursors = new Map<string, string>();
    const seen = new Set<string>();
    for (;;) {
      const page = await facebookPage.comments(channel, post, after, order);
      for (const row of page.rows) {
        entries.push(row.root, ...row.replies);
        if (row.replyCursor) cursors.set(row.id, row.replyCursor);
      }
      if (!page.cursor) break;
      if (seen.has(page.cursor)) throw new BadGatewayException();
      seen.add(page.cursor);
      after = page.cursor;
      await current();
    }
    const { embeddedComments, ...info } = post;
    const page = discussions(info, entries, cursors, null);
    page.rows = page.rows.filter((row) => !row.root.parentId);
    return page;
  },
  async replies(channel, rootId, after, order) {
    const sort = requested(order);
    const page = parse(
      children,
      await get(channel, channel.token, rootId + '/comments', {
        fields,
        limit: '25',
        after,
        ...(sort && { order: sort }),
      })
    );
    return {
      rows: page.data.map((row) => ({
        ...message(row, channel.internalId, ''),
        parentId: row.parent?.id ?? rootId,
        rootId,
      })),
      cursor: next(page.paging, after),
    };
  },
};

export {
  get as facebookGet,
  preview as facebookPreview,
  post as facebookPost,
  postFields as facebookFields,
  next as facebookNext,
  paging as facebookPaging,
};
