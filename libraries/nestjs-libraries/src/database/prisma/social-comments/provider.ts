import type { TikTokSubscription } from '@gitroom/nestjs-libraries/integrations/social/tiktok.subscription';
import type {
  CommentCapabilities,
  CommentModeration,
  CommentPage,
  Discussion,
  SocialPost,
  SocialComment,
} from '@gitroom/helpers/utils/social-comments';
import type { CommentChannel } from './social-comment.repository';
import { ConflictException, ForbiddenException } from '@nestjs/common';

export function commentAccessDenied(error: unknown) {
  return (
    error instanceof ForbiddenException || error instanceof ConflictException
  );
}

// Only an object-specific denial. A transport error or an incomplete list
// cannot revoke a discussion.
export class InaccessibleObject extends Error {
  constructor(readonly objectId?: string) {
    super();
  }
}

export type CommentEvent = {
  accountId: string;
  // Instagram can report the same account under a second ID. Resolve
  // ownership against each receiving channel before updating its archive.
  postOwnerId?: string;
  post: Partial<SocialPost> & { id: string };
  comment: SocialComment;
  occurredAt?: Date;
  action:
    | 'add'
    | 'edit'
    | 'visibility'
    | 'delete'
    | 'withdraw-post'
    | 'post'
    | 'reaction';
};

// Only explicit write permission refusals may downgrade management.
export class CommentManagementDenied extends Error {}

export type CommentReceipt = {
  id: string;
  publishedAt?: string;
  attachments?: SocialComment['attachments'];
  visibility?: SocialComment['visibility'];
};

export type PublicComment = {
  key: string;
  postId: string;
  targetId?: string;
  // Internal execution guard for signed comment automation.
  requiredVisitorId?: string;
  audience?: 'friends_only';
  edit?: true;
  // A matching upload reservation can verify without the original bytes.
  verifyImage?: boolean;
  image?: { buffer: Buffer; mimetype: string };
  text: string;
};

export type CommentReaction = {
  key: string;
  postId: string;
  targetId: string;
  liked: boolean;
};

export type PreparedCommentWrite = {
  targetPublishedAt?: string;
  post: SocialPost;
  rootId?: string;
  parentId?: string;
  replyAuthors?: string[];
  dispatch: (
    recordAttachment: (fingerprint: string) => Promise<void>
  ) => Promise<CommentReceipt | undefined>;
  verify?: (
    start: Date,
    attachmentFingerprint: string | null
  ) => Promise<CommentReceipt | undefined>;
};

export interface SocialCommentProvider {
  checkBlock?(
    channel: CommentChannel,
    authorId: string
  ): Promise<{ blocked: boolean; name?: string } | undefined>;
  block?(
    channel: CommentChannel,
    authorId: string,
    blocked: boolean
  ): Promise<void>;
  prepareModeration?(
    channel: CommentChannel,
    input: Pick<CommentModeration, 'postId' | 'targetId'>
  ): Promise<{ post: SocialPost; target: SocialComment }>;
  moderate?(
    channel: CommentChannel,
    input: CommentModeration
  ): Promise<SocialComment['visibility']>;
  prepareReaction?(
    channel: CommentChannel,
    input: CommentReaction,
    access: CommentCapabilities
  ): Promise<PreparedCommentWrite>;
  prepareSwitch?(
    channel: CommentChannel,
    postId: string,
    enabled: boolean
  ): Promise<PreparedCommentWrite>;
  prepareSend?(
    channel: CommentChannel,
    input: PublicComment,
    access: CommentCapabilities
  ): Promise<PreparedCommentWrite>;

  postDetail?(channel: CommentChannel, postId: string): Promise<SocialPost>;
  commentDetails?(
    channel: CommentChannel,
    postId: string,
    ids: string[]
  ): Promise<Map<string, SocialComment>>;
  privateTarget?(
    channel: CommentChannel,
    postId: string,
    id: string
  ): Promise<SocialComment>;
  commentDetail?(
    channel: CommentChannel,
    postId: string,
    id: string
  ): Promise<SocialComment>;
  events?(payload: unknown): CommentEvent[];
  subscribe?(
    channel: CommentChannel,
    current: () => Promise<boolean>,
    mentions?: boolean
  ): Promise<boolean | TikTokSubscription>;
  capabilities(
    channel: CommentChannel,
    edge?: 'comments' | 'replies' | 'private'
  ): Promise<CommentCapabilities>;
  posts(
    channel: CommentChannel,
    cursor?: string,
    order?: string
  ): Promise<CommentPage<SocialPost>>;
  comments(
    channel: CommentChannel,
    post: SocialPost,
    cursor?: string,
    order?: string
  ): Promise<CommentPage<Discussion>>;
  // A mixed native stream can deliver a reply on a different page
  // from its parent. Workers persist a page at a time via comments().
  onDemandComments?(
    channel: CommentChannel,
    post: SocialPost,
    cursor: string | undefined,
    order: string | undefined,
    current: () => Promise<void>
  ): Promise<CommentPage<Discussion>>;
  replies(
    channel: CommentChannel,
    rootId: string,
    cursor: string,
    order?: string,
    checkedRoot?: 'archive'
  ): Promise<CommentPage<SocialComment>>;
}
