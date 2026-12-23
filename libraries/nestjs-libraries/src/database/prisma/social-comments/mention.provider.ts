import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { CommentCapabilities } from '@gitroom/helpers/utils/social-comments';
import type { MentionType } from '@gitroom/helpers/utils/social-mentions';
import {
  verifyTikTokSubscription,
  type TikTokSubscription,
} from '@gitroom/nestjs-libraries/integrations/social/tiktok.subscription';
import type { CommentChannel } from './social-comment.repository';
import type { MentionEvent } from './social-mention.repository';
import { facebookPage } from './facebook';
import {
  instagramGet,
  instagramLogin,
  instagramMentionReply,
  instagramPage,
  instagramReaction,
} from './instagram';
import {
  facebookMentions,
  mentionEvents,
  resolveFacebook,
  resolveInstagram,
} from './meta.mentions';
import {
  tiktokMentionAccess,
  tiktokMentions,
  resolveTikTokMention,
  liveTikTokMentions,
} from './tiktok.mentions';
import { tiktokMentionReply, verifyTikTokMentionReply } from './tiktok';

type MentionAccess = {
  handle?: string;
  manage: boolean;
  canSubscribe: boolean;
  needsManagementConsent: boolean;
  actions?: CommentCapabilities['actions'];
  comments?: boolean;
};

interface MentionProvider {
  access(
    channel: CommentChannel,
    restrictComments: (read: boolean) => Promise<void>
  ): Promise<MentionAccess>;
  subscribe(
    channel: CommentChannel,
    current: () => Promise<boolean>
  ): Promise<boolean | TikTokSubscription | undefined>;
  events(payload: unknown): MentionEvent[];
  supplement(
    channel: CommentChannel,
    event: MentionEvent
  ): MentionEvent | Promise<MentionEvent>;
  types(archived: boolean, comments: boolean): MentionType[];
  tags?: boolean;
  liveList?: typeof liveTikTokMentions;
  reply?: typeof instagramMentionReply;
  verifyReply?: typeof verifyTikTokMentionReply;
  react?: typeof instagramReaction;
}

const facebook: MentionProvider = {
  async access(channel) {
    const access = await facebookPage.capabilities(channel);
    if (!access.read) throw new ConflictException();
    return {
      canSubscribe: !!access.canSubscribe,
      manage: access.manage,
      needsManagementConsent: access.actions?.reply === 'missing_consent',
    };
  },
  subscribe: (channel, current) =>
    facebookPage.subscribe!(channel, current, true),
  events: facebookMentions,
  supplement: (channel, event) =>
    event.text ? event : resolveFacebook(channel, event),
  types: (archived) => (archived ? ['post', 'comment'] : ['post']),
};

const directInstagram: MentionProvider = {
  async access(channel) {
    let scopes: unknown;
    try {
      scopes = JSON.parse(channel.scopes || 'null');
    } catch {
      scopes = null;
    }
    if (
      channel.refreshNeeded ||
      (Array.isArray(scopes) && !scopes.includes('instagram_business_basic'))
    )
      throw new ConflictException();
    const me = await instagramGet(channel, 'me', {
      fields: 'user_id,username,account_type',
    });
    if (String(me.user_id) !== channel.internalId)
      throw new ForbiddenException();
    if (me.account_type === 'PERSONAL')
      throw new UnprocessableEntityException({ reason: 'ineligible' });
    const manage =
      !Array.isArray(scopes) ||
      scopes.includes('instagram_business_manage_comments');
    return {
      handle: me.username,
      canSubscribe: manage,
      manage,
      needsManagementConsent: !manage,
    };
  },
  subscribe: (channel, current) =>
    instagramLogin.subscribe!(channel, current, true),
  events: (payload) => mentionEvents(payload, true),
  supplement: (_, event) => event,
  types: (archived) => (archived ? ['caption', 'comment', 'tag'] : ['tag']),
  tags: true,
  reply: instagramMentionReply,
};

const linkedInstagram: MentionProvider = {
  ...directInstagram,
  async access(channel) {
    const access = await instagramPage.capabilities(channel, 'comments');
    if (!access.read) throw new ConflictException();
    return {
      manage: access.manage,
      canSubscribe: !!access.canSubscribe,
      actions: access.actions,
      needsManagementConsent: false,
    };
  },
  events: (payload) => mentionEvents(payload),
  supplement: (channel, event) =>
    event.text && event.author ? event : resolveInstagram(channel, event),
  react: instagramReaction,
};

const tiktok: MentionProvider = {
  async access(channel, restrictComments) {
    const { comments, manage } = await tiktokMentionAccess(
      channel,
      restrictComments
    );
    return {
      comments,
      manage,
      canSubscribe: true,
      needsManagementConsent: comments && !manage,
    };
  },
  subscribe: (channel, current) =>
    verifyTikTokSubscription(
      'BRAND_MENTION',
      current,
      channel.commentFetch
    ).catch((error) => {
      if (!channel.checkingSubscription && error instanceof BadGatewayException)
        return undefined;
      throw error;
    }),
  events: tiktokMentions,
  supplement: resolveTikTokMention,
  types: (_, comments) => (comments ? ['caption', 'comment'] : ['caption']),
  liveList: liveTikTokMentions,
  reply: tiktokMentionReply,
  verifyReply: verifyTikTokMentionReply,
};

export const mentionProviders = new Map<string, MentionProvider>([
  ['facebook', facebook],
  ['instagram', linkedInstagram],
  ['instagram-standalone', directInstagram],
  ['tiktok-business', tiktok],
]);

export function mentionProvider(identifier: string) {
  const provider = mentionProviders.get(identifier);
  if (!provider)
    throw new UnprocessableEntityException({ reason: 'ineligible' });
  return provider;
}
