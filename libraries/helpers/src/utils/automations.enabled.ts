import {
  type SocialCommentFeatures,
  socialCommentViews,
} from './social-comments';

// Both features share the Meta verification token. It is never sent to the client.
export const automationWebhooksEnabled = () =>
  !!process.env.AUTOMATIONS_VERIFY_TOKEN;

const switchedOn = (setting?: string) => {
  const value = setting?.trim().toLowerCase();
  return !!value && value !== 'false' && value !== '0';
};

export const commentAutomationsEnabled = () =>
  automationWebhooksEnabled() &&
  !switchedOn(process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY);

export const directMessagesEnabled = () =>
  switchedOn(process.env.DIRECT_MESSAGES_ENABLED);

// GET verification still requires the shared token. Existing signed POST
// deliveries can carry an opt-out for either feature.
export const metaWebhookIntakeEnabled = () =>
  automationWebhooksEnabled() || directMessagesEnabled();

// Compatibility name for full manual access, never a trigger for DM rules.
export const directMessagesAutomationsEnabled = () =>
  directMessagesEnabled() &&
  !switchedOn(process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY);

export const directMessagesTemplatesEnabled = () =>
  directMessagesAutomationsEnabled() &&
  switchedOn(process.env.DIRECT_MESSAGES_TEMPLATES_ENABLED);

// Inbox access and its optional actions all require an explicit opt-in.
const optedIn = (setting?: string) =>
  ['1', 'true'].includes(setting?.trim().toLowerCase() ?? '');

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
  directMessagesAutomationsEnabled() &&
  optedIn(process.env.TIKTOK_COMMENT_TO_MESSAGE_ENABLED);

export const TIKTOK_MENTION_SCOPE = 'biz.brand.insights';
export const TIKTOK_COMMENT_SCOPES = {
  read: 'comment.list',
  manage: 'comment.list.manage',
} as const;
export const instagramLikeScopes = [
  'instagram_manage_engagement',
  'pages_read_user_content',
] as const;
