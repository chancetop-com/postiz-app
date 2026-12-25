import {
  type SocialCommentFeatures,
  socialCommentViews,
} from './social-comments';

// Both features share the Meta verification token. It is never sent to the client.
export const metaWebhookTokenConfigured = () =>
  !!process.env.META_WEBHOOK_VERIFY_TOKEN;

const switchedOn = (setting?: string) => {
  const value = setting?.trim().toLowerCase();
  return !!value && value !== 'false' && value !== '0';
};

// Inbox access and its optional actions all require an explicit opt-in.
const optedIn = (setting?: string) =>
  ['1', 'true'].includes(setting?.trim().toLowerCase() ?? '');

export const commentAutomationsEnabled = () =>
  metaWebhookTokenConfigured() &&
  !switchedOn(process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY);

export const META_DIRECT_MESSAGE_PROVIDERS = [
  'facebook',
  'instagram',
  'instagram-standalone',
] as const;

export const TIKTOK_DIRECT_MESSAGE_PROVIDER = 'tiktok-business' as const;

export type DirectMessageProvider =
  | (typeof META_DIRECT_MESSAGE_PROVIDERS)[number]
  | typeof TIKTOK_DIRECT_MESSAGE_PROVIDER;

export const isMetaDirectMessageProvider = (
  provider: string
): provider is (typeof META_DIRECT_MESSAGE_PROVIDERS)[number] =>
  (META_DIRECT_MESSAGE_PROVIDERS as readonly string[]).includes(provider);

export const directMessagesEnabled = () =>
  switchedOn(process.env.DIRECT_MESSAGES_ENABLED);

// TikTok messaging approval is separate from Meta. The master switch opens
// the Meta providers; TikTok additionally requires its own opt-in.
export const directMessagesTikTokEnabled = () =>
  directMessagesEnabled() &&
  switchedOn(process.env.DIRECT_MESSAGES_TIKTOK_ENABLED);

export const directMessagesProviders = (): DirectMessageProvider[] =>
  directMessagesEnabled()
    ? [
        ...META_DIRECT_MESSAGE_PROVIDERS,
        ...(directMessagesTikTokEnabled()
          ? [TIKTOK_DIRECT_MESSAGE_PROVIDER]
          : []),
      ]
    : [];

export const directMessagesEnabledFor = (
  provider?: string | null
): boolean =>
  !!provider &&
  (directMessagesProviders() as readonly string[]).includes(provider);

// GET verification still requires the shared token. Existing signed POST
// deliveries can carry an opt-out for either feature.
export const metaWebhookIntakeEnabled = () =>
  metaWebhookTokenConfigured() || directMessagesEnabled();

// Compatibility name for full manual access, never a trigger for DM rules.
export const directMessagesAutomationsEnabled = () =>
  directMessagesEnabled() &&
  !switchedOn(process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY);

export const directMessagesAutomationsEnabledFor = (
  provider?: string | null
): boolean =>
  directMessagesEnabledFor(provider) &&
  !switchedOn(process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY);

export const directMessagesTemplatesEnabled = () =>
  directMessagesAutomationsEnabled() &&
  switchedOn(process.env.DIRECT_MESSAGES_TEMPLATES_ENABLED);

export const directMessagesHumanAgentEnabled = () =>
  directMessagesAutomationsEnabled() &&
  optedIn(process.env.DIRECT_MESSAGES_HUMAN_AGENT_ENABLED);

const metaCommentsEnabled = () => optedIn(process.env.META_COMMENTS_ENABLED);

export const tiktokCommentsEnabled = () =>
  optedIn(process.env.TIKTOK_COMMENTS_ENABLED);

export const tiktokMentionsEnabled = () =>
  optedIn(process.env.TIKTOK_MENTIONS_ENABLED);

export const socialCommentFeatures = (): SocialCommentFeatures => ({
  meta: metaCommentsEnabled(),
  tiktokComments: tiktokCommentsEnabled(),
  tiktokMentions: tiktokMentionsEnabled(),
});

export const socialCommentsEnabled = () =>
  metaCommentsEnabled() || tiktokCommentsEnabled() || tiktokMentionsEnabled();

export const commentIntakeEnabled = (provider: string) =>
  socialCommentViews(provider, socialCommentFeatures()).commentsEnabled;

export function socialInboxIntakeEnabled(provider: string) {
  const views = socialCommentViews(provider, socialCommentFeatures());
  return views.commentsEnabled || views.mentionsEnabled;
}

export const commentAlertsEnabled = () =>
  optedIn(process.env.COMMENT_INBOX_ALERTS_ENABLED) &&
  (metaCommentsEnabled() || tiktokCommentsEnabled());

export const instagramLikesEnabled = () =>
  metaCommentsEnabled() && optedIn(process.env.INSTAGRAM_COMMENT_LIKES_ENABLED);

export const tiktokCommentToMessageEnabled = () =>
  tiktokCommentsEnabled() &&
  directMessagesAutomationsEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER) &&
  optedIn(process.env.TIKTOK_COMMENT_TO_MESSAGE_ENABLED);

export const TIKTOK_MENTION_SCOPE = 'biz.brand.insights';
// Profile scope shared by Mentions (eligibility lookup) and DM reads. It is
// reviewed with either product, so it is not a DM-only scope.
export const TIKTOK_ACCOUNT_TYPE_SCOPE = 'user.account.type';
export const TIKTOK_COMMENT_SCOPES = {
  read: 'comment.list',
  manage: 'comment.list.manage',
} as const;
export const instagramLikeScopes = [
  'instagram_manage_engagement',
  'pages_read_user_content',
] as const;
