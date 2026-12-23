import type { SocialPost } from './social-comments';

export type MentionType = 'post' | 'tag' | 'caption' | 'comment';
export type SocialMention = {
  id: string;
  type: MentionType;
  reference: string;
  author?: string;
  text?: string;
  publishedAt?: string;
  permalink?: string;
  media?: SocialPost['media'];
  canReply: boolean;
  handled?: boolean;
  liked?: boolean;
  lastSeenVisitorCommentId?: string | null;
  responses?: MentionResponse[];
};

export type MentionFilters = {
  q?: string;
  type?: MentionType;
  reply?: 'yes' | 'no';
  handling?: 'handled' | 'unhandled';
  order?: 'oldest' | 'newest';
  from?: string;
  to?: string;
};

export type MentionWrite = { key: string; mentionId: string } & (
  | { text: string }
  | { liked: boolean }
);
export type MentionItem = {
  mentionId: string;
  lastSeenVisitorCommentId?: string | null;
};
export type MentionHandling = { generation: string; handled: boolean } & (
  | { items: MentionItem[] }
  | {
      view: 'mentions';
      query: MentionFilters;
      allMatching: true;
      excludedIds: string[];
    }
);

export type MentionResponse = {
  id: string;
  author?: string;
  text: string;
  publishedAt?: string;
};

export type MentionScope = {
  commentSubscribed?: boolean;
  types: MentionType[];
  directory: boolean;
  manage?: boolean;
  like?: 'allowed' | 'missing_consent' | 'role';
  unlike?: 'allowed' | 'missing_consent' | 'role';
  actionGeneration?: string;
  needsCommentConsent?: boolean;
  needsManagementConsent?: boolean;
  handle?: string;
};
