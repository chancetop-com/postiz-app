// Shared by the composer, save-time validation and the publishing worker.
export const tikTokAudiences = [
  'PUBLIC_TO_EVERYONE',
  'MUTUAL_FOLLOW_FRIENDS',
  'FOLLOWER_OF_CREATOR',
  'SELF_ONLY',
] as const;
export type TikTokAudience = (typeof tikTokAudiences)[number];

export type TikTokCreator = {
  creator_nickname: string;
  creator_username: string;
  privacy_level_options: TikTokAudience[];
  comment_disabled: boolean;
  duet_disabled: boolean;
  stitch_disabled: boolean;
  max_video_post_duration_sec: number;
};

export type TikTokCreatorResult =
  | { creator: TikTokCreator }
  | { error: 'reconnect' | 'limited' | 'unavailable' };

export const tikTokMessages = {
  privacy: 'Choose who can see this post.',
  audience: 'This audience is no longer available. Choose another audience.',
  account: 'The connected TikTok account changed. Review the post again.',
  disclosure:
    'You need to indicate if your content promotes yourself, a third party, or both.',
  branded:
    'Branded content cannot be private. Choose public or mutual friends.',
  interaction:
    'Your TikTok interaction permissions changed. Review the post again.',
  duration:
    'Could not verify the video duration. Check the video and try again.',
  tooLong: 'This video exceeds the duration limit for this TikTok account.',
  reconnect: 'Reauthorize TikTok to grant publishing access.',
  limited: 'This TikTok account cannot post right now. Please try again later.',
  unavailable: 'Could not load TikTok permissions. Please try again.',
} as const;
export type TikTokIssue = keyof typeof tikTokMessages;

export function allowsBrandedContent(audience: string) {
  return (
    audience === 'PUBLIC_TO_EVERYONE' || audience === 'MUTUAL_FOLLOW_FRIENDS'
  );
}

export function tikTokAccount(channel: {
  internalId?: string | null;
  id: string;
}) {
  return channel.internalId || channel.id;
}

export function tikTokInteractions(video: boolean, creator?: TikTokCreator) {
  return (['comment', 'duet', 'stitch'] as const).map((field) => ({
    field,
    visible: video || field === 'comment',
    disabled: !creator || creator[`${field}_disabled`],
  }));
}

export type DirectOptions = {
  content_posting_method?: 'DIRECT_POST' | 'UPLOAD';
  privacy_level?: TikTokAudience | '';
  audience_for?: string;
  comment?: boolean;
  duet?: boolean;
  stitch?: boolean;
  disclose?: boolean;
  brand_organic_toggle?: boolean;
  brand_content_toggle?: boolean;
};

export function directPostIssue(
  settings: DirectOptions,
  video: boolean,
  creator?: TikTokCreator
): TikTokIssue | undefined {
  if (settings.content_posting_method === 'UPLOAD') return;
  const {
    privacy_level,
    disclose,
    brand_content_toggle,
    brand_organic_toggle,
  } = settings;
  if (disclose && !brand_content_toggle && !brand_organic_toggle)
    return 'disclosure';
  if (!privacy_level) return 'privacy';
  if (
    !(creator?.privacy_level_options ?? tikTokAudiences).some(
      (p) => p === privacy_level
    )
  ) {
    return 'audience';
  }
  if (
    disclose !== false &&
    brand_content_toggle &&
    !allowsBrandedContent(privacy_level)
  ) {
    return 'branded';
  }
  if (
    creator &&
    tikTokInteractions(video, creator).some(
      ({ field, visible, disabled }) => visible && disabled && settings[field]
    )
  )
    return 'interaction';
}
