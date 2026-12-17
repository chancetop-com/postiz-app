export function supportsInvitations(provider: unknown) {
  return provider === 'instagram' || provider === 'facebook';
}

export type CollaborationPage<Row> = {
  rows: Row[];
  cursor: string | null;
  hasMore: boolean;
};

export type CollaborationDecision = { postId: string; accept: boolean };

type InvitationPreview = {
  thumbnailUrl: string | null;
  imageUrl?: string;
  videoUrl?: string;
};

export type AcceptedInvitation = InvitationPreview & {
  postId: string;
  counterpartyName: string;
  caption: string;
  mediaType: string;
  publishedAt: string;
  permalink: string | null;
};

export function newestAcceptedFirst(
  a: AcceptedInvitation,
  b: AcceptedInvitation
) {
  return b.publishedAt.localeCompare(a.publishedAt);
}

export type PendingInvitation = {
  postId: string;
  counterpartyName: string;
  caption: string;
  mediaUrl: string | null;
};

export type SentInvitation = InvitationPreview & {
  postId: string;
  caption: string;
  publishedAt: string;
  mediaType: 'IMAGE' | 'REEL' | 'CAROUSEL_ALBUM' | 'MEDIA' | 'VIDEO' | 'STORY';
  additionalMediaUrls?: string[];
  permalink: string | null;
};

export type InvitationStatus = 'Pending' | 'Accepted' | 'Declined' | null;

export type SentInvitationDetail = {
  queryable: boolean;
  collaborators: {
    counterpartyName: string;
    facebookPageId?: string;
    status: InvitationStatus;
  }[];
};
