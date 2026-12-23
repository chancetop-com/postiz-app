export type SocialCommentFeatures = {
  meta: boolean;
  tiktokComments: boolean;
  tiktokMentions: boolean;
};

export function socialCommentViews(
  provider: string,
  features: SocialCommentFeatures
) {
  if (provider === 'tiktok-business')
    return {
      commentsEnabled: features.tiktokComments,
      mentionsEnabled: features.tiktokMentions,
    };
  const meta =
    features.meta &&
    ['instagram-standalone', 'instagram', 'facebook'].includes(provider);
  return { commentsEnabled: meta, mentionsEnabled: meta };
}

export const facebookCommentLimit = 8000;
export function commentImageFormats(platform: string) {
  if (platform === 'facebook') return ['image/jpeg', 'image/png'];
  if (platform === 'tiktok-business')
    return ['image/jpeg', 'image/png', 'image/webp'];
  return [];
}

export function validCommentImage(
  platform: string,
  mime: string,
  size: number,
  width: number,
  height: number
) {
  const tiktok = platform === 'tiktok-business';
  return (
    commentImageFormats(platform).includes(mime) &&
    size > 0 &&
    size <= (tiktok ? 5 : 8) * 1024 * 1024 &&
    width * height <= 40_000_000 &&
    (!tiktok ||
      (Math.min(width, height) >= 360 &&
        Math.min(width, height) <= 1080 &&
        Math.max(width, height) <= 1920))
  );
}
export const instagramCommentLimit = 2200;

export type KeywordHiding = {
  generation?: string;
  enabled: boolean;
  keywords: string[];
  canManage: boolean;
};

export function hideKeywords(value: string) {
  return [
    ...new Set(
      value
        .split(/[\r\n]+/)
        .map((phrase) => phrase.trim())
        .filter(Boolean)
    ),
  ];
}

export type CommentCapabilities = {
  read: boolean;
  manage: boolean;
  canSubscribe?: boolean;
  mode: 'on-demand' | 'archive';
  reason?: 'missing_consent' | 'expired';
  orders: string[];
  actions?: Partial<
    Record<
      | 'privateReply'
      | 'reply'
      | 'comment'
      | 'like'
      | 'unlike'
      | 'edit'
      | 'deleteOwn'
      | 'deleteVisitor'
      | 'hide'
      | 'restore'
      | 'block'
      | 'unblock',
      'allowed' | 'missing_consent' | 'role'
    >
  >;
};

export type HandlingFilter = 'all' | 'handled' | 'unhandled';

export type ReplyStatus =
  | 'answered'
  | 'unanswered'
  | 'channel'
  | 'followup'
  | 'unknown';
export const commentSorts = {
  list: ['latest', 'earliest', 'priority', 'waiting'],
  posts: ['newest', 'oldest', 'activity', 'comments'],
  detail: ['newest', 'oldest', 'likes', 'replies'],
} as const;
export type CommentSort =
  (typeof commentSorts)[keyof typeof commentSorts][number];
export const automationFilters = [
  'public_failed',
  'private_failed',
  'waiting',
  'skipped',
] as const;
export type CommentQuery = {
  mute?: 'muted' | 'unmuted' | 'all';
  visibility?: 'hidden' | 'blocked' | 'all';
  automation?: (typeof automationFilters)[number];
  q?: string;
  commenter?: string;
  postId?: string;
  origin?: 'manual' | 'automated';
  reply?: ReplyStatus | 'needs';
  from?: string;
  to?: string;
  sort?: CommentSort;
  handling?: HandlingFilter;
};

export type CommentPage<Row> = {
  total?: number;
  selectableTotal?: number;
  hasHiddenRoots?: boolean;
  filtered?: boolean;
  generation?: string;
  version?: string;
  access?: CommentCapabilities;
  rows: Row[];
  cursor: string | null;
};

export type SocialPost = {
  match?: SocialComment;
  lastActivityAt?: string;
  reference?: string;
  title?: string;
  permalink?: string;
  media?: { type: 'image' | 'video'; url?: string; thumbnail?: string }[];
  commentingEnabled?: boolean;
  muteReference?: string;
  muted?: boolean;
  source?: 'native' | 'postiz' | 'unknown';
  calendarPostId?: string;
  id: string;
  caption?: string;
  // Post-wide counts include replies, independent of the active list filter.
  totalCommentCount?: number;
  visibleCommentCount?: number;
  embeddedComments?: CommentPage<Discussion>;
  nativeOrder?: string;
  publishedAt?: string;
  access: 'owner' | 'collaborator' | 'unknown';
};

export function privateReplyDeadline(platform: string, publishedAt?: string) {
  const days = platform === 'tiktok-business' ? 2 : 7;
  return Date.parse(publishedAt ?? '') + days * 86400000;
}

export const commentActionReasons = [
  'intent',
  'blocked',
  'used',
  'rejected',
  'unconfirmed',
  'interrupted',
  'permission',
  'stopped',
  'expired',
  'disabled',
  'deleted',
  'quota',
] as const;
export type CommentActionReason = (typeof commentActionReasons)[number];
export type CommentAction =
  | { status: 'waiting'; enqueuedAt: string }
  | {
      status: 'sent' | 'failed' | 'skipped' | 'unknown';
      at?: string;
      reason?: CommentActionReason;
    };
export type SocialComment = {
  matchedKeywords?: string[];
  privateReply?: { target: string };
  origin?: 'manual' | 'automated';
  run?: {
    rule: string;
    conversation?: { integrationId: string; id: string };
    public?: CommentAction;
    private?: CommentAction;
  };
  editedAt?: string;
  id: string;
  text?: string;
  publishedAt?: string;
  author: {
    id?: string;
    username?: string;
    name?: string;
    avatar?: string;
  } | null;
  attachments?: { type: 'image'; url: string }[];
  ownership?: 'visitor' | 'channel' | 'unknown';
  parentId?: string;
  rootId?: string;
  reaction?: 'like' | 'none' | 'other';
  likeCount?: number;
  replyCount?: number;
  repliesComplete?: boolean;
  blocked?: boolean;
  hidden?: boolean;
  visibility?: 'public' | 'friends_only' | 'hidden';
};

export type DiscussionHandling = {
  generation: string;
  canManage: boolean;
  handled: boolean;
  changedBy: string | null;
  changedAt: string | null;
  unhandledSince: string | null;
  // Omitted evidence is unknown. Null requires confirmed absence.
  lastSeenVisitorCommentId?: string | null;
};

export type HandlingItem = {
  discussionId: string;
  lastSeenVisitorCommentId?: string | null;
};

export type DiscussionScope = {
  query: CommentQuery;
} & ({ view: 'list'; post?: never } | { view: 'detail'; post: string });

export type HandlingChange = {
  generation: string;
  handled: boolean;
} & (
  | HandlingItem
  | { items: HandlingItem[] }
  | (DiscussionScope & {
      allMatching: true;
      excludedIds: string[];
    })
);

export type Discussion = {
  replyStatus?: ReplyStatus;
  waitingSince?: string;
  needsReply?: boolean;
  match?: SocialComment;
  lastActivityAt?: string;
  visibleReplyCount?: number;
  handling?: DiscussionHandling;
  id: string;
  post: SocialPost;
  root: SocialComment;
  replies: SocialComment[];
  repliesComplete?: boolean;
  replyCursor: string | null;
};

export type CommentTarget = { id: string; postId: string; rootId: string };
export type Interaction = CommentTarget & {
  post: string;
  text?: string;
  publishedAt?: string;
};
export const tiktokCommentLimit = 1200;

export type CommentModeration = {
  key: string;
  postId: string;
  rootId: string;
  targetId: string;
  action: 'hide' | 'restore' | 'delete';
};

export function mayModerate(
  platform: string,
  access: CommentCapabilities | undefined,
  post: SocialPost,
  item: SocialComment,
  action: CommentModeration['action'],
  accountId: string | undefined
) {
  if (!access?.manage || post.access !== 'owner') return false;
  const own = item.ownership === 'channel';
  if (!own && item.ownership !== 'visitor') return false;
  if (
    action === 'hide' &&
    (own || (!!accountId && item.author?.id === accountId))
  )
    return false;
  if (platform === 'tiktok-business')
    return own ? action === 'delete' : action !== 'delete';
  if (platform === 'facebook') {
    const grant =
      action === 'delete' ? (own ? 'deleteOwn' : 'deleteVisitor') : action;
    return access.actions?.[grant] === 'allowed';
  }
  return (
    item.ownership === 'visitor' ||
    (action === 'delete' && item.ownership === 'channel')
  );
}
