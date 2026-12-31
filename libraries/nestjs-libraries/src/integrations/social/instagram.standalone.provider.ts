import { sendMetaReaction } from './direct.reactions';
import { uploadMetaAttachment, sendMetaReply } from './meta.reply';
import type { ManualDispatch, DirectUpload, ReactionDispatch } from './social.integrations.interface';
import { metaRecovery } from './meta.recovery';
import { probeInstagramLogin } from './instagram.messaging';
import { instagramAccountId } from './instagram.account';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import {
  AuthTokenDetails,
  AutomationComment,
  AutomationEvent,
  PlatformWebhookRequest,
  PostDetails,
  PostResponse,
  ReadMarkerTarget,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import dayjs from 'dayjs';
import {
  SocialAbstract,
  ValidityMedia,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { InstagramDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/instagram.dto';
import {
  INSTAGRAM_AI_RULE,
  INSTAGRAM_MEDIA_RULE,
  INSTAGRAM_STANDALONE_LOCATION_RULE,
  InstagramProvider,
} from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import {
  FacebookProvider,
  META_GRAPH_API_VERSION,
} from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { Integration } from '@prisma/client';
import { Rules } from '@gitroom/nestjs-libraries/chat/rules.description.decorator';
import {
  AutomationAction,
  requestedScopes,
} from '@gitroom/nestjs-libraries/integrations/automation.decorator';

const instagramProvider = new InstagramProvider();

@Rules(
  `${INSTAGRAM_MEDIA_RULE} ${INSTAGRAM_AI_RULE} ${INSTAGRAM_STANDALONE_LOCATION_RULE}`
)
export class InstagramStandaloneProvider
  extends SocialAbstract
  implements SocialProvider
{
  identifier = 'instagram-standalone';
  name = 'Instagram\n(Standalone)';
  // one Instagram webhook callback per Meta app, for both logins
  webhookGroup = 'instagram';
  isBetweenSteps = false;
  refreshCron = true;
  scopes = [
    'instagram_business_basic',
    'instagram_business_content_publish',
    'instagram_business_manage_comments',
    'instagram_business_manage_insights',
  ];
  // automations: private replies to comments
  optionalScopes = ['instagram_business_manage_messages'];
  override maxConcurrentJob = 200; // Instagram standalone has stricter limits
  dto = InstagramDto;

  editor = 'normal' as const;
  maxLength() {
    return 2200;
  }

  override async checkValidity(
    [firstPost]: Array<ValidityMedia[]>,
    settings: any
  ): Promise<string | true> {
    if (!firstPost?.length) {
      return 'Should have at least one media';
    }
    if (firstPost.length > 20) {
      return 'Instagram carousel only supports up to 20 media attachments';
    }
    if (this.assetBoolean(settings?.is_trial_reel)) {
      if ((firstPost?.length ?? 0) > 1) {
        return 'Trial Reels can only have one video';
      }
      const hasVideo = firstPost?.some(
        (f) => hasExtension(f?.path, 'mp4')
      );
      if (!hasVideo) {
        return 'Trial Reels must be a video';
      }
    }
    if (firstPost?.some((f) => (f?.alt?.length ?? 0) > 1000)) {
      return 'Instagram alt text can be up to 1000 characters';
    }
    return true;
  }

  public override handleErrors(
    body: string,
    status: number
  ):
    | {
        type: 'refresh-token' | 'bad-body' | 'retry' | 'disconnect';
        value: string;
      }
    | undefined {
    return instagramProvider.handleErrors(body, status);
  }

  private async getAccount(accessToken: string) {
    const response = await fetch(
      `https://graph.instagram.com/${META_GRAPH_API_VERSION}/me?fields=id,user_id,username,name,profile_picture_url&access_token=${accessToken}`
    );
    const account = await response.json().catch(() => null);
    if (!response.ok || !account?.user_id) {
      console.error('Instagram account lookup failed', {
        status: response.status,
        code: account?.error?.code,
      });
      throw new Error('Instagram account lookup failed');
    }
    return {
      ...account,
      appScopedId: instagramAccountId(account.id),
    };
  }

  async refreshToken(refresh_token: string): Promise<AuthTokenDetails> {
    const { access_token } = await (
      await fetch(
        `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${refresh_token}`
      )
    ).json();

    const { appScopedId, user_id, name, username, profile_picture_url } =
      await this.getAccount(access_token);

    return {
      id: user_id,
      name,
      accessToken: access_token,
      refreshToken: access_token,
      expiresIn: dayjs().add(58, 'days').unix() - dayjs().unix(),
      picture: profile_picture_url || '',
      username,
      ...(appScopedId ? { appScopedId } : {}),
    };
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return {
      url:
        `https://www.instagram.com/oauth/authorize?enable_fb_login=0&client_id=${
          process.env.INSTAGRAM_APP_ID
        }&redirect_uri=${encodeURIComponent(
          `${
            process?.env.FRONTEND_URL?.indexOf('https') == -1
              ? `https://redirectmeto.com/${process?.env.FRONTEND_URL}`
              : `${process?.env.FRONTEND_URL}`
          }/integrations/social/instagram-standalone`
        )}&response_type=code&scope=${encodeURIComponent(
          requestedScopes(this).join(',')
        )}` + `&state=${state}`,
      codeVerifier: makeSecureId(10),
      state,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh: string;
  }) {
    const formData = new FormData();
    formData.append('client_id', process.env.INSTAGRAM_APP_ID!);
    formData.append('client_secret', process.env.INSTAGRAM_APP_SECRET!);
    formData.append('grant_type', 'authorization_code');
    formData.append(
      'redirect_uri',
      `${
        process?.env.FRONTEND_URL?.indexOf('https') == -1
          ? `https://redirectmeto.com/${process?.env.FRONTEND_URL}`
          : `${process?.env.FRONTEND_URL}`
      }/integrations/social/instagram-standalone`
    );
    formData.append('code', params.code);

    const getAccessToken = await (
      await fetch('https://api.instagram.com/oauth/access_token', {
        method: 'POST',
        body: formData,
      })
    ).json();

    if (!getAccessToken.access_token) {
      console.error(
        'Instagram standalone token exchange failed:',
        JSON.stringify(getAccessToken)
      );
      throw new Error(
        getAccessToken.error_message || 'Instagram token exchange failed'
      );
    }

    const { access_token, expires_in, ...all } = await (
      await fetch(
        'https://graph.instagram.com/access_token' +
          '?grant_type=ig_exchange_token' +
          `&client_id=${process.env.INSTAGRAM_APP_ID}` +
          `&client_secret=${process.env.INSTAGRAM_APP_SECRET}` +
          `&access_token=${getAccessToken.access_token}`
      )
    ).json();

    const permissions = Array.isArray(getAccessToken.permissions)
      ? getAccessToken.permissions
      : decodeURIComponent(String(getAccessToken.permissions || ''))
          .split(/[,\s]+/)
          .filter(Boolean);
    try {
      this.checkScopes(this.scopes, permissions);
    } catch (err) {
      const { access_token: shortLivedToken, ...exchange } = getAccessToken;
      let me: string | undefined;
      try {
        me = !access_token
          ? undefined
          : await (
              await fetch(
                `https://graph.instagram.com/${META_GRAPH_API_VERSION}/me?fields=user_id,username&access_token=${access_token}`
              )
            ).text();
      } catch (e) {
        me = String(e);
      }
      console.error(
        'Instagram standalone scope check failed:',
        JSON.stringify({
          ...exchange,
          longLived: { hasToken: !!access_token, expires_in, ...all },
          me,
        })
      );
      throw err;
    }

    const { appScopedId, user_id, name, username, profile_picture_url } =
      await this.getAccount(access_token);

    return {
      id: user_id,
      name,
      accessToken: access_token,
      refreshToken: access_token,
      expiresIn: dayjs().add(58, 'days').unix() - dayjs().unix(),
      picture: profile_picture_url,
      username,
      scopes: permissions,
      ...(appScopedId ? { appScopedId } : {}),
    };
  }

  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails<InstagramDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    return instagramProvider.post(
      id,
      accessToken,
      postDetails,
      integration,
      'graph.instagram.com'
    );
  }

  async postPending(
    id: string,
    accessToken: string,
    postDetails: PostDetails<InstagramDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    return instagramProvider.postPending(
      id,
      accessToken,
      postDetails,
      integration,
      'graph.instagram.com'
    );
  }

  // the graph domain travels inside pendingData, so these are pure delegations
  override async checkPostStatus(
    accessToken: string,
    pendingData: any,
    integration: Integration
  ) {
    return instagramProvider.checkPostStatus(
      accessToken,
      pendingData,
      integration
    );
  }

  override async finalizePost(
    accessToken: string,
    pendingData: any,
    integration: Integration
  ) {
    return instagramProvider.finalizePost(
      accessToken,
      pendingData,
      integration
    );
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails<InstagramDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    return instagramProvider.comment(
      id,
      postId,
      lastCommentId,
      accessToken,
      postDetails,
      integration,
      'graph.instagram.com'
    );
  }

  analyticsDays() {
    return [7, 30];
  }

  async analytics(id: string, accessToken: string, date: number, offset = 0) {
    return instagramProvider.analytics(
      id,
      accessToken,
      date,
      offset,
      'graph.instagram.com'
    );
  }

  async postAnalytics(
    integrationId: string,
    accessToken: string,
    postId: string,
    date: number,
    integration?: Integration
  ) {
    return instagramProvider.postAnalytics(
      integrationId,
      accessToken,
      postId,
      date,
      integration,
      'graph.instagram.com'
    );
  }

  async webhookVerification(request: PlatformWebhookRequest) {
    return FacebookProvider.metaWebhookVerification(
      request,
      process.env.INSTAGRAM_APP_SECRET
    );
  }

  reactToDirectMessage(item: ReactionDispatch) {
    return sendMetaReaction('instagram-standalone', META_GRAPH_API_VERSION, item);
  }

  uploadDirectMessageAttachment(item:DirectUpload){
    return uploadMetaAttachment('instagram-standalone',META_GRAPH_API_VERSION,item);
  }

  sendDirectMessage(item: ManualDispatch) {
    return sendMetaReply('instagram-standalone', META_GRAPH_API_VERSION, item);
  }

  directMessageRecovery(channel: Integration, current: () => Promise<void>) {
    return metaRecovery(
      channel,
      META_GRAPH_API_VERSION,
      this.directMessageEvents.bind(this),
      current
    );
  }

  markDirectMessageRead(target: ReadMarkerTarget) {
    return FacebookProvider.metaMarkSeen(target, true);
  }

  directMessageEvents(payload: unknown) {
    return instagramProvider.directMessageEvents(payload);
  }

  probeDirectMessages(channel: Integration, current: () => Promise<boolean>) {
    return probeInstagramLogin(channel, this.optionalScopes, current);
  }

  automationEvents(payload: any): AutomationEvent[] {
    return instagramProvider.automationEvents(payload);
  }

  async subscribeToAutomations(integration: Integration) {
    return instagramProvider.subscribeToAutomations(
      integration,
      'graph.instagram.com',
      ['comments', 'messages'],
      process.env.INSTAGRAM_APP_ID
    );
  }

  async automationCommentExists(
    integration: Integration,
    comment: AutomationComment
  ) {
    return instagramProvider.automationCommentExists(
      integration,
      comment,
      'graph.instagram.com'
    );
  }

  @AutomationAction({
    type: 'reply',
    title: 'Reply to the comment',
    description: 'A public reply under the comment',
    scopes: ['instagram_business_manage_comments'],
    maxLength: 2200,
    linksClickable: false,
  })
  async automationReply(
    integration: Integration,
    comment: AutomationComment,
    message: string
  ) {
    return instagramProvider.automationReply(
      integration,
      comment,
      message,
      'graph.instagram.com'
    );
  }

  @AutomationAction({
    type: 'dm',
    title: 'Send a DM',
    description: 'A private message to the person who commented',
    scopes: ['instagram_business_manage_messages'],
    maxLength: 1000,
    linksClickable: true,
  })
  async automationDm(
    integration: Integration,
    comment: AutomationComment,
    message: string
  ) {
    return instagramProvider.automationDm(
      integration,
      comment,
      message,
      'graph.instagram.com'
    );
  }
}
