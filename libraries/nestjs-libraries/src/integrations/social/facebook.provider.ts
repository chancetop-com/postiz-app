import { ForbiddenException, Logger } from '@nestjs/common';
import { parseMetaError } from './meta.publishing.error';
import { pageOwnsProducts } from './meta.template';
import { uploadMetaAttachment, sendMetaReply } from './meta.reply';
import type {
  DirectTyping,
  ManualDispatch,
  DirectUpload,
  ReactionDispatch,
} from './social.integrations.interface';
import {
  metaFallbackSummary,
  metaImageUrl,
  metaMessageContent,
  referralSource,
} from './direct-message-content';
import { metaChange } from './meta.changes';
import { metaReceipts } from './meta.receipts';
import {
  AnalyticsBreakdown,
  AnalyticsData,
  AuthTokenDetails,
  DirectMessageObservation,
  ReadMarkerTarget,
  InboxEvent,
  AutomationComment,
  AutomationEvent,
  PlatformWebhookRequest,
  PendingCheckResponse,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { metaReaction, sendMetaReaction } from './direct.reactions';
import { metaRecovery } from './meta.recovery';
import { fetchCollaboration } from './meta.collaboration';
import {
  adReference,
  messagingItems,
  metaPostback,
  quickReplyPayload,
} from './meta.postback';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import dayjs from 'dayjs';
import {
  BadBody,
  type ProviderError,
  Disconnect,
  RefreshToken,
  PublishedWithError,
  SocialAbstract,
  ValidityMedia,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import {
  FacebookDto,
  FACEBOOK_PRESET_MAX_CHARS,
} from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/facebook.dto';
import { DribbbleDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/dribbble.dto';
import { Integration } from '@prisma/client';
import {
  isFacebookUsername,
  isInstagramUsername,
} from '@gitroom/helpers/utils/profile.username';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { timer } from '@gitroom/helpers/utils/timer';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import {
  AutomationAction,
  requestedScopes,
} from '@gitroom/nestjs-libraries/integrations/automation.decorator';
import {
  metaWebhookTokenConfigured,
  commentIntakeEnabled,
  directMessagesAutomationsEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { Rules } from '@gitroom/nestjs-libraries/chat/rules.description.decorator';
import { DashboardFunction } from '@gitroom/nestjs-libraries/integrations/dashboard.function.decorator';
import { Tool } from '@gitroom/nestjs-libraries/integrations/tool.decorator';
import {
  hasValidLocation,
  searchPublicPages,
  PAGE_SEARCH_LIMIT,
  PageSearchOutcome,
  toPageCandidate,
} from '@gitroom/nestjs-libraries/integrations/social/page.search';

// The one Graph version every Meta call uses (Facebook, Instagram, and the
// Conversions API). v25 and v27 expose the same objects and edges we rely on;
// v27 adds the PagePost AI-disclosure edit, and the v26 protocol changes
// already apply to v25, so there is no second contract to keep.
export const META_GRAPH_API_VERSION = 'v27.0';

const facebookPageErrors = {
  INVALID_COLLABORATOR_ID: (id?: string) =>
    'Invalid Facebook collaborator Page ID' +
    (id ? ' (' + id + ')' : '') +
    ". Use the collaborator's numeric Facebook Page ID (not a personal profile ID or a 615... Page URL ID).",
  INVALID_LOCATION_ID: (id?: string) =>
    'Invalid Facebook Location ID' +
    (id ? ' (' + id + ')' : '') +
    '. Choose a Facebook Page ID that has a physical address set (not a personal profile ID or a 615... Page URL ID).',
};

type FacebookErrorCode =
  | keyof typeof facebookPageErrors
  | 'INVALID_PARAMETER'
  | 'INVALID_PRESET'
  | 'COLLABORATOR_QUOTA_EXCEEDED'
  | 'MISSING_PERMISSION'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE';

function withPageContext(
  err: BadBody,
  field: keyof typeof facebookPageErrors,
  id: string
) {
  if (err.code === field) return err.withMessage(facebookPageErrors[field](id));
  // A lone #100 on a dedicated write identifies the failed operation, but
  // cannot prove that the ID itself was invalid.
  if (err.code !== 'INVALID_PARAMETER') return err;
  return err.withMessage(
    field === 'INVALID_COLLABORATOR_ID'
      ? 'Facebook could not invite Page ' +
          id +
          '. Check the Page ID and whether the Page can receive invitations.'
      : 'Facebook could not set Location ID ' +
          id +
          ". Check the Page ID and the Page's physical address."
  );
}

const validSubscriptionField = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_]{1,100}$/.test(value);

// Graph's reaction keys, in the order and with the names Facebook shows them
const reactionNames = {
  like: 'Like',
  love: 'Love',
  haha: 'Haha',
  wow: 'Wow',
  sorry: 'Sad',
  anger: 'Angry',
};

// Graph's post_clicks_by_type keys, in a fixed order
const clickNames = {
  'link clicks': 'Link clicks',
  'photo view': 'Photo views',
  'video play': 'Video plays',
  'other clicks': 'Other clicks',
};

const REELS_UPLOAD_PHASE_START = 'start';
const REELS_UPLOAD_PHASE_FINISH = 'finish';
const REELS_VIDEO_STATE_PUBLISHED = 'PUBLISHED';

type FacebookStoryItem = {
  kind: 'video' | 'photo';
  mediaId: string;
  // Collaborator Page IDs already invited through this item's own video ID.
  // Photo items never carry this progress.
  invited?: string[];
};

type FacebookStoryPendingData = {
  postType: 'story';
  items: FacebookStoryItem[];
  publishedCount: number;
  lastPostId: string;
  postDbId?: string;
  madeWithAi?: boolean;
  // Place Page ID sent with a video Story finish (photos carry their own place
  // on the unpublished Photo upload).
  place?: string;
  // Collaborator Page IDs for video items; the per-item `invited` progress
  // records which targets were already invited. Photo items are never sent to
  // the video collaborators edge.
  collaborators?: string[];
  attempting?: number | null;
  confirmed?: boolean;
};

type FacebookReelPendingData = {
  postType: 'reel';
  videoId: string;
  // The upload session target and the media it serves. Persisted with the
  // session id, so a retry re-uploads into the same session instead of
  // starting a new one. Both are absent on pending data written before the
  // upload step was split out; such a row has already sent its bytes.
  uploadUrl?: string;
  mediaUrl?: string;
  // false means the bytes are still to be sent. Absent means the row
  // predates this step and its upload already ran.
  uploaded?: boolean;
  description: string;
  title?: string;
  madeWithAi?: boolean;
  place?: string;
  // Collaborator Page IDs and the targets already invited. Persisted with the
  // pending upload so a resumed post never re-invites a recorded Page.
  collaborators?: string[];
  invited?: string[];
  attempting?: number | null;
  confirmed?: boolean;
};

type FacebookVideoPendingData = {
  postType: 'video';
  // Persisted as soon as /videos returns it. Every later step (AI disclosure,
  // invitations, the associated Page post location) reuses this id and never
  // uploads again.
  videoId: string;
  releaseURL: string;
  // The post row the activity attaches a PublishedWithError result to.
  postDbId: string;
  // AI disclosure wait/edit state. Absent on legacy in-flight records (which
  // are treated as no-AI) and when made_with_ai was false.
  madeWithAi?: boolean;
  started?: number;
  // Persisted name for backwards compatibility. True means this step is
  // finished, including a timeout or edit failure. It cannot confirm display.
  aiApplied?: boolean;
  place?: string;
  placeApplied?: boolean;
  // Collaborator Page IDs and the targets already invited, persisted with
  // the pending upload so a resumed post never re-invites a recorded Page.
  collaborators?: string[];
  invited?: string[];
};

export type FacebookPendingData =
  | FacebookStoryPendingData
  | FacebookReelPendingData
  | FacebookVideoPendingData;

// Deadline for a Graph edit of an already-published Page post (AI disclosure,
// place). These run after the post is live, so a stalled call must not hold
// the activity open.
const META_POST_UPDATE_TIMEOUT = 30_000;
// Below the 8 minutes the blocking post() of the old workflows waits
const AI_VIDEO_WAIT = 7 * 60 * 1000;

@Rules(
  [
    "Facebook posts can be text only, or include photos or a video. If it's a story, it must have at least one attachment (photo or video), and each media is published as a separate story. A Reel is a video published through the Reel interface and the user must choose Reel explicitly - never infer it from the file. Video posts and Reels can carry an optional title (Stories cannot).",
    'If the content of the post (text or pictures) was made with AI, ask the user if they want to mark it as AI, and set made_with_ai to true only when they say yes.',
    'made_with_ai applies to text, link and photo posts, to ordinary video posts (applied to the associated Page post once the video finishes processing), to Reels (where Facebook takes the disclosure at Reel publish time), and to Stories: photo Stories are labeled on the published Story and video Stories take the disclosure on the video Story finish. Never tell the user that a post without an AI label will be marked as AI.',
    'Collaborators can be selected for a Reel, an ordinary video or a video Story; each selected Page is invited through the video collaborators edge. Location applies to Feed posts, ordinary videos, Reels, photo Stories and video Stories.',
  ].join(' ')
)
export class FacebookProvider extends SocialAbstract implements SocialProvider {
  readonly identifier = 'facebook';
  name = 'Facebook Page';
  isBetweenSteps = true;
  multiAdd = true;
  pageRequiredToPost = true;
  noRefreshBeforeCall = true;
  // Page insights keep two years and allow 90 days per since/until request
  analyticsPreviousPeriod = true;
  scopes = [
    'pages_show_list',
    'business_management',
    'pages_manage_posts',
    'pages_manage_engagement',
    'pages_read_engagement',
    'read_insights',
  ];
  // automations: page webhooks and private replies to comments
  optionalScopes = ['pages_manage_metadata', 'pages_messaging'];
  get commentScopes() {
    return commentIntakeEnabled(this.identifier)
      ? ['pages_read_user_content', 'pages_manage_metadata']
      : [];
  }
  override maxConcurrentJob = 500; // Facebook has reasonable rate limits
  editor = 'normal' as const;
  autoLinkPreview = true;
  maxLength() {
    return 63206;
  }
  dto = FacebookDto;

  override async checkValidity(
    [firstPost]: Array<ValidityMedia[]>,
    settings: any
  ): Promise<string | true> {
    if (settings?.post_type === 'story') {
      if (!firstPost?.length) {
        return 'Story should have at least one media';
      }
    }
    // A Reel is a single video; use the same media-kind signal the Story
    // path uses so one photo cannot be sent to the Reel upload interface.
    if (
      settings?.post_type === 'reel' &&
      (firstPost?.length !== 1 || !hasExtension(firstPost?.[0]?.path, 'mp4'))
    ) {
      return 'Reel should have one video';
    }
    // Ordinary Video publishes through /videos; without a video file it
    // would silently fall through to the Feed/picture path instead.
    if (
      settings?.post_type === 'video' &&
      !hasExtension(firstPost?.[0]?.path, 'mp4')
    ) {
      return 'Video should have one video';
    }
    return true;
  }

  override handleErrors(
    body: string,
    status: number,
    url?: string
  ): ProviderError | undefined {
    const { providerCode, providerSubcode, singleField, text } =
      parseMetaError(body);
    const failure = (
      code: FacebookErrorCode,
      value: string,
      type: 'bad-body' | 'retry' = 'bad-body'
    ): ProviderError => ({ type, code, value, providerCode, providerSubcode });

    if (status >= 500) {
      // Keep the transport's existing retry policy for HTTP 500. In
      // particular a failed write with retry:false is still unconfirmed.
      return failure(
        'SERVICE_UNAVAILABLE',
        'Facebook is temporarily unavailable, please try again later',
        status === 500 ? 'retry' : 'bad-body'
      );
    }

    // Access token validation errors - require re-authentication
    if (body.indexOf('Error validating access token') > -1) {
      return {
        type: 'refresh-token' as const,
        value: 'Please re-authenticate your Facebook account',
      };
    }

    if (body.indexOf('REVOKED_ACCESS_TOKEN') > -1) {
      return {
        type: 'refresh-token' as const,
        value: 'Access token has been revoked, please re-authenticate',
      };
    }

    // The token is valid but belongs to the user, not to the page - the page
    // was never granted to the app, so only reconnecting can fix it
    if (
      body.indexOf(
        'Unpublished posts must be posted to a page as the page itself'
      ) > -1
    ) {
      return {
        type: 'refresh-token' as const,
        value:
          'Postiz is not authorized to publish as this page, please reconnect the channel',
      };
    }

    if (
      providerCode === 200 ||
      providerCode === 10 ||
      text.includes('(#200)') ||
      text.includes('(#100) No permission to publish the video')
    ) {
      return failure(
        'MISSING_PERMISSION',
        'Facebook rejected the post due to missing permissions. Make sure your Facebook account has full content access to the Page, then reconnect the channel.'
      );
    }
    if (/collaborator/i.test(text) && /(limit|quota|too many)/i.test(text)) {
      return failure(
        'COLLABORATOR_QUOTA_EXCEEDED',
        'Facebook limits each Page to ten collaborator invitations in a rolling twenty-four-hour window, please try again later'
      );
    }
    if (status === 429 || [4, 17, 32, 613].includes(providerCode ?? 0)) {
      return failure(
        'RATE_LIMITED',
        'Facebook request limit reached, please try again later'
      );
    }

    if (body.indexOf('1366046') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Photos should be smaller than 4 MB and saved as JPG, PNG',
      };
    }

    // code 368 "Temporarily blocked for policies violations" (subcode
    // 1390008): Meta documents it as temporary, "wait and retry the operation"
    if (body.indexOf('1390008') > -1) {
      return {
        type: 'retry' as const,
        value: 'You are posting too fast, please slow down',
      };
    }

    // Content policy violations
    if (body.indexOf('1346003') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Content flagged as abusive by Facebook',
      };
    }

    if (body.indexOf('1404006') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          "We couldn't post your comment, A security check in facebook required to proceed.",
      };
    }

    if (body.indexOf('2069019') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid file',
      };
    }

    if (body.indexOf('1404102') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Content violates Facebook Community Standards',
      };
    }

    // Permission errors
    if (body.indexOf('1404078') > -1) {
      return {
        type: 'refresh-token' as const,
        value: 'Page publishing authorization required, please re-authenticate',
      };
    }

    if (body.indexOf('1366051') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'These photos were already posted.',
      };
    }

    if (body.indexOf('1609008') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Cannot post Facebook.com links',
      };
    }

    // Parameter validation errors
    if (body.indexOf('2061006') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid URL format in post content',
      };
    }

    if (body.indexOf('1349125') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid content format',
      };
    }

    if (body.indexOf('1404112') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'For security reasons, your account has limited access to the site for a few days',
      };
    }

    if (body.indexOf('Name parameter too long') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Post content is too long',
      };
    }

    // Service errors - checking specific subcodes first
    if (body.indexOf('1363047') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Facebook service temporarily unavailable',
      };
    }

    if (body.indexOf('1609010') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Facebook service temporarily unavailable',
      };
    }

    if (body.indexOf('4854002') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'Confirm your identity before you can publish as this Page. Open the Facebook app on your phone and follow the instructions',
      };
    }
    if (providerSubcode === 459) {
      return {
        type: 'bad-body' as const,
        value:
          'Facebook is asking you to resolve a security check. Log in at facebook.com, complete it, then try again',
      };
    }
    if (providerSubcode === 492) {
      return {
        type: 'bad-body' as const,
        value:
          'Your Facebook user no longer has a role on this Page. Ask a Page admin to grant you a role, then reconnect the channel',
      };
    }
    if (body.indexOf('must be granted before impersonating') > -1) {
      return {
        type: 'refresh-token' as const,
        value:
          'Facebook Page permissions are missing, please reconnect the channel and allow all permissions',
      };
    }
    if (providerSubcode === 33 && text.includes('does not exist')) {
      return {
        type: 'bad-body' as const,
        value:
          'The Facebook Page or post this was targeting no longer exists, please reconnect the channel and schedule again',
      };
    }
    if (body.indexOf('Sorry, something went wrong') > -1) {
      return {
        type: 'retry' as const,
        value: 'Facebook is temporarily unavailable, please try again later',
      };
    }
    if (
      providerCode === 190 ||
      providerCode === 102 ||
      providerSubcode === 490
    ) {
      return {
        type: 'refresh-token' as const,
        value: 'Access token expired, please re-authenticate',
      };
    }

    if (
      (status === 400 || status === 422) &&
      (providerCode === 100 || providerCode === undefined)
    ) {
      const field = singleField({
        target_id:
          /param\s+target_id\b/i.test(text) ||
          (!!url &&
            /\/collaborators\/?$/.test(url) &&
            /(?:not\s+a\s+valid|invalid)\s+page\s+id/i.test(text)),
        place: /param\s+place\b|invalid\s+place\b|valid\s+place\b/i.test(text),
        text_format_preset_id: /text_format_preset_id/i.test(text),
      });
      if (field === 'target_id') {
        return failure(
          'INVALID_COLLABORATOR_ID',
          facebookPageErrors.INVALID_COLLABORATOR_ID()
        );
      }
      if (field === 'place') {
        return failure(
          'INVALID_LOCATION_ID',
          facebookPageErrors.INVALID_LOCATION_ID()
        );
      }
      if (field === 'text_format_preset_id') {
        return failure(
          'INVALID_PRESET',
          'Facebook rejected the selected background.'
        );
      }
      if (providerCode === 100) {
        return failure(
          'INVALID_PARAMETER',
          'Facebook rejected an invalid parameter. Check your post settings.'
        );
      }
    }

    if (status === 401) {
      return {
        type: 'bad-body' as const,
        value:
          'An unknown error occurred, please try again later or contact support',
      };
    }

    return undefined;
  }

  async refreshToken(refresh_token: string): Promise<AuthTokenDetails> {
    return {
      refreshToken: '',
      expiresIn: 0,
      accessToken: '',
      id: '',
      name: '',
      picture: '',
      username: '',
    };
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return {
      url:
        `https://www.facebook.com/${META_GRAPH_API_VERSION}/dialog/oauth` +
        `?client_id=${process.env.FACEBOOK_APP_ID}` +
        `&redirect_uri=${encodeURIComponent(
          `${process.env.FRONTEND_URL}/integrations/social/facebook`
        )}` +
        `&state=${state}` +
        `&scope=${requestedScopes(this).join(',')}` +
        // a permission declined once is only asked again with rerequest, a
        // reconnect must be able to grant the optional ones
        `&auth_type=rerequest`,
      codeVerifier: makeSecureId(10),
      state,
    };
  }

  async reConnect(
    id: string,
    requiredId: string,
    accessToken: string
  ): Promise<Omit<AuthTokenDetails, 'refreshToken' | 'expiresIn'>> {
    const information = await this.fetchPageInformation(accessToken, {
      page: requiredId,
    });

    return {
      id: information.id,
      name: information.name,
      accessToken: information.access_token,
      picture: information.picture,
      username: information.username,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh?: string;
  }) {
    const getAccessToken = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token` +
          `?client_id=${process.env.FACEBOOK_APP_ID}` +
          `&redirect_uri=${encodeURIComponent(
            `${process.env.FRONTEND_URL}/integrations/social/facebook${
              params.refresh ? `?refresh=${params.refresh}` : ''
            }`
          )}` +
          `&client_secret=${process.env.FACEBOOK_APP_SECRET}` +
          `&code=${params.code}`
      )
    ).json();

    const { access_token } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token` +
          '?grant_type=fb_exchange_token' +
          `&client_id=${process.env.FACEBOOK_APP_ID}` +
          `&client_secret=${process.env.FACEBOOK_APP_SECRET}` +
          `&fb_exchange_token=${getAccessToken.access_token}&fields=access_token,expires_in`
      )
    ).json();

    const { data } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/permissions?access_token=${access_token}`
      )
    ).json();

    const permissions = data
      .filter((d: any) => d.status === 'granted')
      .map((p: any) => p.permission);
    this.checkScopes(this.scopes, permissions);

    const { id, name, picture } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me?fields=id,name,picture&access_token=${access_token}`
      )
    ).json();

    return {
      id,
      name,
      accessToken: access_token,
      refreshToken: access_token,
      expiresIn: dayjs().add(59, 'days').unix() - dayjs().unix(),
      picture: picture?.data?.url || '',
      username: '',
      scopes: permissions,
    };
  }

  @DashboardFunction()
  async pages(accessToken: string) {
    const seenIds = new Set<string>();
    const allPages: any[] = [];

    const fetchPaginated = async (startUrl: string) => {
      let nextUrl: string | undefined = startUrl;
      while (nextUrl) {
        const response = await (await fetch(nextUrl)).json();
        if (response.data) {
          for (const page of response.data) {
            if (!seenIds.has(page.id)) {
              seenIds.add(page.id);
              allPages.push(page);
            }
          }
        }
        nextUrl = response.paging?.next;
      }
    };

    // Fetch pages the user explicitly shared during the OAuth dialog
    await fetchPaginated(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?fields=id,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
    );

    // Also fetch pages via Business Manager API to discover pages
    // not selected during the OAuth page selection step
    try {
      let bizUrl:
        | string
        | undefined = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/businesses?access_token=${accessToken}`;

      while (bizUrl) {
        const bizResponse = await (await fetch(bizUrl)).json();
        if (bizResponse.data) {
          for (const business of bizResponse.data) {
            try {
              await fetchPaginated(
                `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${business.id}/owned_pages?fields=id,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
              );
            } catch {
              // Continue with other businesses
            }

            try {
              await fetchPaginated(
                `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${business.id}/client_pages?fields=id,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
              );
            } catch {
              // Continue with other businesses
            }
          }
        }
        bizUrl = bizResponse.paging?.next;
      }
    } catch {
      // Business Manager API not available for all users
    }

    // Pages listed without an access_token were never granted to the app in
    // the Facebook dialog, so no page token can be issued for them
    return allPages.map((p: any) => ({
      ...p,
      disabledReason: !p.access_token ? 'not_granted' : undefined,
    }));
  }

  // https://developers.facebook.com/documentation/pages-api/search-pages
  // Search runs as the logged-in user, not as the Page: the `token` argument
  // is the Page token, while the long-lived login user token is stored on the
  // integration (`refreshToken`). A Page token cannot search public Pages at
  // all, so there is deliberately no fallback to `token`: sending one would
  // fail with a permission error and be misreported as "the app is not
  // approved", which is a different problem. A connection without a user
  // token reports that search is unavailable, and manual entry is used.
  // Only public Pages are searched, so the
  // request needs the App-level PPMA/PPCA feature regardless of Page rights.
  // Credentials stay server-side; only the mapped place candidates are
  // returned. The result is a structured object because the integrations
  // controller turns thrown non-auth errors into `false`, which would erase
  // the difference between "no permission", "request failed" and "no match".
  @Tool({
    description:
      'Search Facebook Pages by name. Location search keeps Pages with location data; collaborator search requests all matching Pages.',
    dataSchema: [
      {
        key: 'q',
        type: 'string',
        description: 'Search query for a Page name',
      },
      {
        key: 'includeWithoutLocation',
        type: 'boolean',
        description:
          'Set true for collaborator search: keep Pages without a physical address. Omit for Location search.',
      },
    ],
  })
  async searchPages(
    _token: string,
    data: { q: string; includeWithoutLocation?: boolean },
    _id?: string,
    integration?: Integration
  ): Promise<PageSearchOutcome> {
    const query = data?.q?.trim();
    if (!query) {
      return { status: 'ok', data: [] };
    }

    // Collaborator search must not apply the Location selector's physical
    // address filter: brand and creator Pages usually have no address.
    const includeWithoutLocation = data?.includeWithoutLocation === true;

    // Only the login user token can search public Pages. Without it the
    // connection has no search capability at all, so report a request
    // failure instead of issuing a request that can only be rejected.
    const searchToken = integration?.refreshToken;
    if (!searchToken) {
      return { status: 'error', data: [] };
    }

    const { outcome, pages } = await searchPublicPages({
      token: searchToken,
      query,
      fields: 'id,username,name,location,link',
      version: META_GRAPH_API_VERSION,
      identifier: this.identifier,
      fetchPage: (requestUrl, init) =>
        this.fetch(requestUrl, init, this.identifier),
      handleErrors: (body, status) => this.handleErrors(body, status),
    });

    if (outcome.status !== 'ok') {
      return outcome;
    }

    return {
      status: 'ok',
      data: pages
        .filter(
          (page: any) =>
            page?.name &&
            (includeWithoutLocation || hasValidLocation(page.location))
        )
        .slice(0, PAGE_SEARCH_LIMIT)
        .map(toPageCandidate),
    };
  }

  async fetchPageInformation(accessToken: string, data: { page: string }) {
    const pageId = data.page;
    const fields = 'id,username,name,access_token,picture.type(large)';
    let foundWithoutToken = false;

    const searchPaginated = async (startUrl: string) => {
      let url: string | undefined = startUrl;
      while (url) {
        const response = await (await fetch(url)).json();
        if (response.data) {
          const page = response.data.find(
            (p: any) => String(p.id) === String(pageId)
          );
          // A page listed through a business the user has no role on comes
          // back without a page token, keep looking for a listing that has one
          if (page && !page.access_token) {
            foundWithoutToken = true;
          } else if (page) {
            return {
              id: page.id,
              name: page.name,
              access_token: page.access_token,
              picture: page.picture?.data?.url || '',
              username: page.username,
            };
          }
        }
        url = response.paging?.next;
      }
      return null;
    };

    // 1. Check /me/accounts
    const fromAccounts = await searchPaginated(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?fields=${fields}&limit=100&access_token=${accessToken}`
    );
    if (fromAccounts) return fromAccounts;

    // 2. Check Business Manager owned_pages and client_pages
    try {
      let bizUrl:
        | string
        | undefined = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/businesses?access_token=${accessToken}`;

      while (bizUrl) {
        const bizResponse = await (await fetch(bizUrl)).json();
        if (bizResponse.data) {
          for (const business of bizResponse.data) {
            try {
              const fromOwned = await searchPaginated(
                `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${business.id}/owned_pages?fields=${fields}&limit=100&access_token=${accessToken}`
              );
              if (fromOwned) return fromOwned;
            } catch {
              // Continue with other businesses
            }

            try {
              const fromClient = await searchPaginated(
                `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${business.id}/client_pages?fields=${fields}&limit=100&access_token=${accessToken}`
              );
              if (fromClient) return fromClient;
            } catch {
              // Continue with other businesses
            }
          }
        }
        bizUrl = bizResponse.paging?.next;
      }
    } catch {
      // Business Manager API not available for all users
    }

    if (foundWithoutToken) {
      throw new Error(
        'Your Facebook user has no permission to manage this page. Ask a page admin for full content access, then reconnect the channel'
      );
    }

    throw new Error('Page not found in your accounts');
  }

  // Single, read-only status check of a story video - the polling loop that
  // used to live inside post() is now driven by the post workflow.
  private async fbVideoStatus(
    videoId: string,
    accessToken: string,
    version = META_GRAPH_API_VERSION
  ) {
    const { status } = await (
      await this.fetch(
        `https://graph.facebook.com/${version}/${videoId}?fields=status&access_token=${accessToken}`,
        undefined,
        '',
        0,
        true
      )
    ).json();

    const videoStatus = status?.video_status || 'in_progress';

    if (videoStatus === 'error') {
      throw new BadBody(
        this.identifier,
        JSON.stringify({ status }),
        '{}',
        'Video processing failed'
      );
    }

    return videoStatus === 'upload_complete' || videoStatus === 'ready';
  }

  // Starts a Reel upload session. The session id and upload target are
  // persisted immediately, so the media upload and every later step run from
  // pending data and a retry re-uploads into the same session instead of
  // creating a second Reel. A lost start response is the one case that cannot
  // be recovered: no video id exists yet and Meta has no query for it.
  private async postReel(
    id: string,
    accessToken: string,
    firstPost: PostDetails<FacebookDto>
  ): Promise<PostResponse[]> {
    const media = firstPost?.media?.[0];

    if (!media?.path) {
      throw new BadBody(
        this.identifier,
        '{}',
        '{}',
        'Reel should have one video'
      );
    }

    const { video_id, upload_url } = await (
      await this.fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}/video_reels?upload_phase=${REELS_UPLOAD_PHASE_START}&access_token=${accessToken}`,
        {
          method: 'POST',
        },
        'start reel upload'
      )
    ).json();

    return [
      {
        id: firstPost.id,
        postId: '',
        releaseURL: '',
        status: 'pending',
        pendingData: {
          postType: 'reel',
          videoId: video_id,
          uploadUrl: upload_url,
          mediaUrl: media.path,
          uploaded: false,
          // The Reel finish takes the caption as description; the optional
          // title is a documented finish parameter and travels with it.
          description: firstPost.message,
          ...(firstPost?.settings?.title
            ? { title: firstPost.settings.title }
            : {}),
          ...(this.assetBoolean(firstPost?.settings?.made_with_ai)
            ? { madeWithAi: true }
            : {}),
          ...(firstPost?.settings?.location?.id
            ? { place: firstPost.settings.location.id }
            : {}),
          ...(this.collaboratorIds(firstPost).length
            ? { collaborators: this.collaboratorIds(firstPost) }
            : {}),
        } satisfies FacebookReelPendingData,
      },
    ];
  }

  // GET /{video-id}?fields=status is the documented read that reports
  // status.publishing_phase.publish_status. It only answers whether a
  // possibly-lost finish published the Reel; 'published' is a definite
  // result, anything else (draft, scheduled, error, missing) is not.
  private async reelPublishStatus(accessToken: string, videoId: string) {
    try {
      const { status } = await (
        await this.fetch(
          `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${videoId}?fields=status&access_token=${accessToken}`,
          { method: 'GET', retry: false },
          'read reel publish status'
        )
      ).json();
      return String(
        status?.publishing_phase?.publish_status ?? ''
      ).toLowerCase();
    } catch (err) {
      if (err instanceof RefreshToken || err instanceof Disconnect) {
        throw err;
      }
      // The read itself failed: keep the uncertain-result failure.
      return '';
    }
  }

  // Reel processing and finalization. The finish call is the public publish
  // (non-idempotent) and runs through the same arm -> confirm -> publish
  // handshake as Stories, so a lost response is never retried blindly.
  private async checkReelStatus(
    accessToken: string,
    pendingData: FacebookReelPendingData
  ): Promise<PendingCheckResponse> {
    // The media upload is a resumable step of its own: until it runs the
    // video has no bytes, so there is nothing to poll yet.
    if (pendingData.uploaded === false) {
      return { status: 'ready', pendingData };
    }

    // The confirmed finish may already have published. The Reel's status is
    // the supported read that establishes the result: `published` means the
    // lost finish actually went through, so report it as completed instead of
    // publishing again. Anything else keeps the uncertain-result failure.
    if (pendingData.attempting != null && pendingData.confirmed) {
      if (
        (await this.reelPublishStatus(accessToken, pendingData.videoId)) ===
        'published'
      ) {
        return {
          status: 'completed',
          postId: pendingData.videoId,
          releaseURL: `https://www.facebook.com/reel/${pendingData.videoId}`,
        };
      }
      throw new BadBody(
        this.identifier,
        '{}',
        '{}',
        'Facebook may have already published the Reel, please check your page before posting again to avoid duplicates'
      );
    }

    if (
      !(await this.fbVideoStatus(
        pendingData.videoId,
        accessToken,
        META_GRAPH_API_VERSION
      ))
    ) {
      return { status: 'pending', pendingData };
    }

    if (pendingData.attempting != null && !pendingData.confirmed) {
      return {
        status: 'ready',
        pendingData: { ...pendingData, confirmed: true },
      };
    }

    return { status: 'ready', pendingData };
  }

  // Collaborator Page IDs are numeric strings; dedupe here as well so a
  // malformed client cannot invite the same Page twice.
  private collaboratorIds(firstPost: PostDetails<FacebookDto>) {
    return Array.from(
      new Set(
        (firstPost?.settings?.collaborators ?? [])
          .map((collaborator) => collaborator?.id)
          .filter(Boolean)
      )
    );
  }

  async sentCollaborators(channel: Integration, videoId: string) {
    const result = await fetchCollaboration(
      this,
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${videoId}/collaborators?fields=id,name,invite_status`,
      channel.token
    );
    // The Reels guide also shows a single top-level invitation. Only
    // normalize an explicit status, never turn malformed data into [].
    if (
      result.data === undefined &&
      ['Pending', 'Accepted', 'Declined'].includes(result.invite_status)
    )
      return [result];
    return result.data;
  }

  // GET /{video-id}/collaborators is the supported read that proves whether a
  // possibly-lost invitation was recorded. It returns `id` and `invite_status`
  // (Pending, Accepted, Declined); all three mean the invitation exists and
  // acceptance is never awaited. A failed read cannot establish the state, so
  // it reports `unknown` instead of being mistaken for a recorded invite.
  private async readCollaboratorState(
    accessToken: string,
    videoId: string,
    targetId: string,
    version = META_GRAPH_API_VERSION
  ): Promise<'present' | 'absent' | 'unknown'> {
    try {
      const { data } = await (
        await this.fetch(
          `https://graph.facebook.com/${version}/${videoId}/collaborators?fields=id,invite_status&access_token=${accessToken}`,
          { method: 'GET', retry: false },
          'read video collaborators'
        )
      ).json();

      const present = (Array.isArray(data) ? data : []).some((entry: any) => {
        const id =
          entry?.collaborator_id ??
          entry?.id ??
          entry?.target_id ??
          entry?.page_id;
        return String(id) === targetId;
      });

      return present ? 'present' : 'absent';
    } catch (err) {
      if (err instanceof RefreshToken || err instanceof Disconnect) {
        throw err;
      }
      return 'unknown';
    }
  }

  // One invitation per selected Page, before the Reel is published. A clear
  // rejection fails the publication; a lost response is read back first so an
  // invitation that reached Meta is never sent again.
  private async inviteCollaborator(
    accessToken: string,
    videoId: string,
    targetId: string,
    version = META_GRAPH_API_VERSION
  ) {
    try {
      await this.fetch(
        `https://graph.facebook.com/${version}/${videoId}/collaborators?target_id=${encodeURIComponent(
          targetId
        )}&access_token=${accessToken}`,
        { method: 'POST', retry: false },
        'invite video collaborator'
      );
    } catch (err) {
      if (err instanceof BadBody && err.outcome === 'rejected') {
        throw withPageContext(err, 'INVALID_COLLABORATOR_ID', targetId);
      }
      if (err instanceof RefreshToken || err instanceof Disconnect) {
        throw err;
      }
      const state = await this.readCollaboratorState(
        accessToken,
        videoId,
        targetId,
        version
      );
      if (state === 'present') {
        return;
      }
      if (state === 'absent') {
        // The read proves the invitation was not recorded, so the original
        // rejection/transport error is the accurate result.
        throw err;
      }
      throw new BadBody(
        this.identifier,
        JSON.stringify({ targetId }),
        '{}',
        `Facebook may have received the collaborator invitation for Page ${targetId}, but Postiz could not confirm the collaborator invitation state. Check the Page before trying again to avoid a duplicate invitation`,
        undefined,
        { code: 'INVITATION_UNCONFIRMED' }
      );
    }
  }

  // One step of the shared invitation loop used by Reels, ordinary videos and
  // video Story items: find the next target not yet recorded as invited, then
  // invite it and report the target that was processed. The caller persists
  // the returned target in its own pending shape.
  //
  // A target in `invited` has a recorded success and is never sent again. The
  // collaborator read is not a precondition here: it only runs inside
  // inviteCollaborator after the request itself failed, so an unavailable read
  // can never block an invitation that was not sent yet.
  private async inviteNextCollaborator(
    accessToken: string,
    videoId: string,
    version: string,
    collaborators: string[] | undefined,
    invited: string[] | undefined
  ): Promise<string | null> {
    const nextCollaborator = (collaborators ?? []).find(
      (target) => !(invited ?? []).includes(target)
    );
    if (!nextCollaborator) {
      return null;
    }

    await this.inviteCollaborator(
      accessToken,
      videoId,
      nextCollaborator,
      version
    );

    return nextCollaborator;
  }

  // Sends the video bytes into the persisted upload session. Repeating
  // the upload targets the same session, so a lost response never
  // creates a second Reel.
  private async uploadReelMedia(
    accessToken: string,
    pendingData: FacebookReelPendingData
  ) {
    if (!pendingData.uploadUrl || !pendingData.mediaUrl) {
      // Only reachable if a caller forces the upload step on pending data
      // that never recorded a session, so there is no target to send to.
      throw new BadBody(
        this.identifier,
        JSON.stringify({ videoId: pendingData.videoId }),
        '{}',
        'The Reel upload session is missing its upload target; start the Reel again'
      );
    }

    await this.fetch(
      pendingData.uploadUrl,
      {
        method: 'POST',
        headers: {
          Authorization: `OAuth ${accessToken}`,
          file_url: pendingData.mediaUrl,
        },
      },
      'upload reel'
    );
  }

  private async finalizeReel(
    accessToken: string,
    pendingData: FacebookReelPendingData,
    integration: Integration
  ): Promise<PendingCheckResponse> {
    if (pendingData.uploaded === false) {
      await this.uploadReelMedia(accessToken, pendingData);
      return {
        status: 'pending',
        pendingData: { ...pendingData, uploaded: true },
      };
    }

    // Invitations run one target at a time, before the Reel is published. Each
    // successful (or read-back confirmed) invitation returns pending with the
    // updated progress, so the workflow persists it before the next target.
    const nextCollaborator = await this.inviteNextCollaborator(
      accessToken,
      pendingData.videoId,
      META_GRAPH_API_VERSION,
      pendingData.collaborators,
      pendingData.invited
    );
    if (nextCollaborator) {
      return {
        status: 'pending',
        pendingData: {
          ...pendingData,
          invited: [...(pendingData.invited ?? []), nextCollaborator],
        },
      };
    }

    // Arm the one-time publish; checkPostStatus witnesses it before the
    // irreversible finish call runs.
    if (pendingData.attempting == null || !pendingData.confirmed) {
      return {
        status: 'pending',
        pendingData: {
          ...pendingData,
          attempting: 0,
          confirmed: false,
        },
      };
    }

    const query = new URLSearchParams({
      upload_phase: REELS_UPLOAD_PHASE_FINISH,
      video_id: pendingData.videoId,
      video_state: REELS_VIDEO_STATE_PUBLISHED,
      description: pendingData.description,
    });
    if (pendingData.title) {
      query.set('title', pendingData.title);
    }
    if (pendingData.madeWithAi) {
      query.set('is_ai_generated', 'true');
    }
    if (pendingData.place) {
      query.set('place', pendingData.place);
    }

    // The finish publishes the Reel: never let the transport retry it after a
    // lost response, and never drop the selected AI / location parameters to
    // publish another way - a rejection fails the post through the normal
    // error flow.
    try {
      await this.fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${
          integration.internalId
        }/video_reels?${query.toString()}&access_token=${accessToken}`,
        {
          method: 'POST',
          retry: false,
        },
        'finish reel upload'
      );
    } catch (err) {
      if (err instanceof RefreshToken || err instanceof Disconnect) {
        throw err;
      }
      // A definite rejection is a 4xx answer with the Graph error body;
      // anything else (a 5xx or a lost response) may have published the
      // Reel. The status read is the supported query that establishes the
      // result, so a live Reel completes instead of failing.
      if (err instanceof BadBody && err.outcome === 'rejected') {
        throw err;
      }
      if (
        (await this.reelPublishStatus(accessToken, pendingData.videoId)) ===
        'published'
      ) {
        return {
          status: 'completed',
          postId: pendingData.videoId,
          releaseURL: `https://www.facebook.com/reel/${pendingData.videoId}`,
        };
      }
      throw err;
    }

    return {
      status: 'completed',
      postId: pendingData.videoId,
      releaseURL: `https://www.facebook.com/reel/${pendingData.videoId}`,
    };
  }

  private finishVideoAiStep(pendingData: FacebookVideoPendingData) {
    return { ...pendingData, aiApplied: true };
  }

  private shouldApplyVideoAi(pendingData: FacebookVideoPendingData) {
    return (
      Boolean(pendingData.madeWithAi) &&
      typeof pendingData.started === 'number' &&
      !pendingData.aiApplied
    );
  }

  private hasPendingVideoFollowUps(pendingData: FacebookVideoPendingData) {
    const hasRemainingCollaborators = (pendingData.collaborators ?? []).some(
      (target) => !(pendingData.invited ?? []).includes(target)
    );
    const hasRemainingPlace =
      Boolean(pendingData.place) && !pendingData.placeApplied;
    return hasRemainingCollaborators || hasRemainingPlace;
  }

  // The video is live (or about to be) at this point, so this never fails or
  // leaves the post unconfirmed: without a verdict in time it completes
  // without the label (or proceeds to any remaining follow-up steps).
  private async checkAiVideoStatus(
    accessToken: string,
    pendingData: FacebookVideoPendingData
  ): Promise<PendingCheckResponse> {
    const releaseURL =
      pendingData.releaseURL ||
      'https://www.facebook.com/reel/' + pendingData.videoId;
    const finishWithoutAi = (message: string): PendingCheckResponse => {
      console.warn('Facebook did not add the AI generated label to the post', {
        postId: pendingData.videoId,
        message,
      });
      if (this.hasPendingVideoFollowUps(pendingData)) {
        return {
          status: 'ready',
          pendingData: this.finishVideoAiStep(pendingData),
        };
      }
      return {
        status: 'completed',
        postId: pendingData.videoId,
        releaseURL,
      };
    };

    try {
      const { status } = await (
        await this.fetch(
          `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${pendingData.videoId}?fields=status&access_token=${accessToken}`,
          {
            signal: AbortSignal.timeout(META_POST_UPDATE_TIMEOUT),
          },
          '',
          0,
          true
        )
      ).json();

      if (status?.video_status === 'ready') {
        return { status: 'ready', pendingData };
      }

      if (status?.video_status === 'error') {
        return finishWithoutAi('Video processing failed');
      }
    } catch (err) {
      // a failed check is tried again on the next one
    }

    if (Date.now() - (pendingData.started ?? 0) > AI_VIDEO_WAIT) {
      return finishWithoutAi('The video was not ready in time');
    }

    return { status: 'pending', pendingData };
  }

  // Facebook only shows the label on a video when the edit goes to its Page
  // post, an edit of the video id is accepted and does nothing. The edit is
  // refused until the video finished processing.
  private async markVideoAsAiGenerated(
    id: string,
    videoId: string,
    accessToken: string
  ) {
    try {
      const { post_id } = await (
        await this.fetch(
          `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${videoId}?fields=post_id&access_token=${accessToken}`,
          {
            signal: AbortSignal.timeout(META_POST_UPDATE_TIMEOUT),
          },
          'read video post id'
        )
      ).json();

      const validId =
        typeof post_id === 'string' || typeof post_id === 'number';
      if (!validId || String(post_id).trim() === '') {
        throw new Error('Facebook returned no post id for the video');
      }

      const postIdStr = String(post_id);
      const pagePostId =
        id && !postIdStr.startsWith(`${id}_`)
          ? `${id}_${postIdStr}`
          : postIdStr;
      await this.setAiDisclosure(pagePostId, accessToken);
    } catch (err) {
      console.warn('Facebook did not add the AI generated label to the post', {
        postId: videoId,
        facebook: (err as any)?.details?.[0]?.json,
        message: (err as any)?.message,
      });
    }
  }

  // Ordinary videos create through /videos and are public at that point.
  // AI disclosure (once processing finishes), collaborator invitations and the
  // associated Page post location run from the persisted id one at a time, and
  // any follow-up failure preserves the created video instead of re-uploading it.
  private async finalizeVideo(
    accessToken: string,
    pendingData: FacebookVideoPendingData,
    integration?: Integration
  ): Promise<PendingCheckResponse> {
    const releaseURL =
      pendingData.releaseURL ||
      'https://www.facebook.com/reel/' + pendingData.videoId;

    if (this.shouldApplyVideoAi(pendingData)) {
      await this.markVideoAsAiGenerated(
        integration?.internalId || '',
        pendingData.videoId,
        accessToken
      );

      if (this.hasPendingVideoFollowUps(pendingData)) {
        return {
          status: 'pending',
          pendingData: this.finishVideoAiStep(pendingData),
        };
      }

      return {
        status: 'completed',
        postId: pendingData.videoId,
        releaseURL,
      };
    }

    try {
      const nextCollaborator = await this.inviteNextCollaborator(
        accessToken,
        pendingData.videoId,
        META_GRAPH_API_VERSION,
        pendingData.collaborators,
        pendingData.invited
      );
      if (nextCollaborator) {
        return {
          status: 'pending',
          pendingData: {
            ...pendingData,
            invited: [...(pendingData.invited ?? []), nextCollaborator],
          },
        };
      }

      if (pendingData.place && !pendingData.placeApplied) {
        const postId = await this.readVideoPostId(
          accessToken,
          pendingData.videoId
        );
        await this.updatePagePostPlace(postId, pendingData.place, accessToken);
        return {
          status: 'pending',
          pendingData: { ...pendingData, placeApplied: true },
        };
      }
    } catch (err) {
      if (err instanceof RefreshToken || err instanceof Disconnect) {
        throw err;
      }
      throw new PublishedWithError(
        this.identifier,
        pendingData.postDbId,
        pendingData.videoId,
        releaseURL,
        'Facebook published the video but a follow-up step failed',
        err
      );
    }

    return {
      status: 'completed',
      postId: pendingData.videoId,
      releaseURL,
    };
  }

  // The video's supported post_id is the PagePost that owns it. Without one
  // the selected place cannot be applied; never fabricate a compound id and
  // never use location_source_id as a place alias.
  private async readVideoPostId(accessToken: string, videoId: string) {
    const { post_id } = await (
      await this.fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${videoId}?fields=post_id&access_token=${accessToken}`,
        { method: 'GET', retry: false },
        'read video post id'
      )
    ).json();

    const validId = typeof post_id === 'string' || typeof post_id === 'number';
    if (!validId || String(post_id).trim() === '') {
      throw new BadBody(
        this.identifier,
        JSON.stringify({ videoId }),
        '{}',
        'Facebook did not return a post_id for the associated Page post. The selected location could not be applied.',
        undefined,
        { code: 'MISSING_POST_ID' }
      );
    }

    return String(post_id);
  }

  // Every option that edits an already-published Page post (place, AI
  // disclosure) goes through this one call: a JSON POST to the post id with a
  // deadline, because the post is already live and a stalled call must not
  // hold the activity open.
  private async updatePublishedPost(
    postId: string,
    version: string,
    payload: Record<string, unknown>,
    message: string,
    accessToken: string
  ) {
    await this.fetch(
      `https://graph.facebook.com/${version}/${postId}?access_token=${accessToken}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(META_POST_UPDATE_TIMEOUT),
      },
      message
    );
  }

  private async updatePagePostPlace(
    postId: string,
    place: string,
    accessToken: string
  ) {
    try {
      await this.updatePublishedPost(
        postId,
        META_GRAPH_API_VERSION,
        { place },
        'update page post place',
        accessToken
      );
    } catch (err) {
      if (err instanceof BadBody) {
        throw withPageContext(err, 'INVALID_LOCATION_ID', place);
      }
      throw err;
    }
  }

  async postPending(
    id: string,
    accessToken: string,
    postDetails: PostDetails<FacebookDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;
    const isStory = firstPost?.settings?.post_type === 'story';

    if (firstPost?.settings?.post_type === 'reel') {
      return this.postReel(id, accessToken, firstPost);
    }

    if (isStory) {
      // Only upload the media here - uploads are invisible until the
      // publish calls, which run one at a time in finalizePost so a failure
      // can never re-publish the stories that already went out.
      const items = [];
      for (const media of firstPost?.media || []) {
        if (hasExtension(media.path, 'mp4')) {
          const { video_id, upload_url } = await (
            await this.fetch(
              `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}/video_stories?upload_phase=start&access_token=${accessToken}`,
              {
                method: 'POST',
              },
              'start video story upload'
            )
          ).json();

          await this.fetch(
            upload_url,
            {
              method: 'POST',
              headers: {
                Authorization: `OAuth ${accessToken}`,
                file_url: media.path,
              },
            },
            'upload video story'
          );

          items.push({ kind: 'video', mediaId: video_id });
        } else {
          const { id: photoId } = await (
            await this.fetch(
              `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}/photos?access_token=${accessToken}`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  url: media.path,
                  published: false,
                  ...(firstPost?.settings?.location?.id
                    ? { place: firstPost.settings.location.id }
                    : {}),
                }),
              },
              'upload photo story'
            )
          ).json();

          items.push({ kind: 'photo', mediaId: photoId });
        }
      }

      return [
        {
          id: firstPost.id,
          postId: '',
          releaseURL: '',
          status: 'pending',
          pendingData: {
            postType: 'story',
            items,
            publishedCount: 0,
            lastPostId: '',
            postDbId: firstPost.id,
            madeWithAi: this.assetBoolean(firstPost?.settings?.made_with_ai),
            ...(firstPost?.settings?.location?.id
              ? { place: firstPost.settings.location.id }
              : {}),
            // A photo-only Story keeps no collaborator list: photo items are
            // never invited, so a stale hidden selection is not carried into
            // the Story handshake.
            ...(items.some((item) => item.kind === 'video') &&
            this.collaboratorIds(firstPost).length
              ? { collaborators: this.collaboratorIds(firstPost) }
              : {}),
          },
        },
      ];
    }

    return this.postNonStory(id, accessToken, postDetails);
  }

  override async checkPostStatus(
    accessToken: string,
    pendingData: FacebookPendingData,
    integration: Integration
  ): Promise<PendingCheckResponse> {
    if (pendingData.postType === 'reel') {
      return this.checkReelStatus(accessToken, pendingData);
    }

    // Wait for video processing only when the AI edit still needs to run;
    // legacy records without madeWithAi/started and posts without AI go
    // directly to the remaining follow-up steps.
    if (pendingData.postType === 'video') {
      if (this.shouldApplyVideoAi(pendingData)) {
        return this.checkAiVideoStatus(accessToken, pendingData);
      }
      return { status: 'ready', pendingData };
    }

    // A confirmed publish attempt died without reporting its result: Facebook
    // has no API to ask whether a story was published, so never publish that
    // item again - stop with an explicit warning instead.
    if (pendingData.attempting != null && pendingData.confirmed) {
      throw new BadBody(
        this.identifier,
        '{}',
        '{}',
        'Facebook may have already published part of the story, please check your page before posting again to avoid duplicates'
      );
    }

    // wait for every not-yet-published video to finish processing, photos are
    // ready as soon as they are uploaded
    for (const item of pendingData.items.slice(pendingData.publishedCount)) {
      if (item.kind !== 'video') {
        continue;
      }

      if (!(await this.fbVideoStatus(item.mediaId, accessToken))) {
        return { status: 'pending', pendingData };
      }
    }

    // witness the armed publish so finalizePost knows the attempt is uniquely
    // accounted for before it mutates anything
    if (pendingData.attempting != null && !pendingData.confirmed) {
      return {
        status: 'ready',
        pendingData: { ...pendingData, confirmed: true },
      };
    }

    return { status: 'ready', pendingData };
  }

  override async finalizePost(
    accessToken: string,
    pendingData: FacebookPendingData,
    integration: Integration
  ): Promise<PendingCheckResponse> {
    if (pendingData.postType === 'reel') {
      return this.finalizeReel(accessToken, pendingData, integration);
    }
    if (pendingData.postType === 'video') {
      return this.finalizeVideo(accessToken, pendingData, integration);
    }

    // Publish exactly one story per call, with an arm -> confirm -> publish
    // handshake: the publish only runs after checkPostStatus witnessed the
    // intent, so a run that dies mid-publish is detectable and the item is
    // never published twice. Everything that can fail after earlier items are
    // live runs inside one guard, so their ids/URLs are preserved.
    const item = pendingData.items[pendingData.publishedCount];
    let storyPostId = '';

    try {
      // Invite the current video item's selected collaborators through its own
      // video ID, one target per call, before the item's public finish. A target
      // with a recorded success is never sent again, and a lost response is read
      // back before the failure is reported. Photo items never reach this edge,
      // and a photo ID is never used as a video ID.
      if (item.kind === 'video') {
        const nextCollaborator = await this.inviteNextCollaborator(
          accessToken,
          item.mediaId,
          META_GRAPH_API_VERSION,
          pendingData.collaborators,
          item.invited
        );
        if (nextCollaborator) {
          return {
            status: 'pending',
            pendingData: {
              ...pendingData,
              items: pendingData.items.map((entry, index) =>
                index === pendingData.publishedCount
                  ? {
                      ...entry,
                      invited: [...(entry.invited ?? []), nextCollaborator],
                    }
                  : entry
              ),
            },
          };
        }
      }

      if (pendingData.attempting == null || !pendingData.confirmed) {
        return {
          status: 'pending',
          pendingData: {
            ...pendingData,
            attempting: pendingData.publishedCount,
            confirmed: false,
          },
        };
      }

      // The video Story finish carries the AI disclosure and place when selected.
      // A rejection is never hidden by dropping an option to publish another way,
      // and the non-idempotent finish is never retried by the transport.
      const finishURL =
        item.kind === 'video'
          ? (() => {
              const query = new URLSearchParams({
                upload_phase: 'finish',
                video_id: item.mediaId,
              });
              if (pendingData.madeWithAi) {
                query.set('is_ai_generated', 'true');
              }
              if (pendingData.place) {
                query.set('place', pendingData.place);
              }
              return `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${
                integration.internalId
              }/video_stories?${query.toString()}&access_token=${accessToken}`;
            })()
          : `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${integration.internalId}/photo_stories?photo_id=${item.mediaId}&access_token=${accessToken}`;

      const storyFinish = await (
        await this.fetch(
          finishURL,
          {
            method: 'POST',
            retry: false,
          },
          item.kind === 'video'
            ? 'finish video story upload'
            : 'publish photo story'
        )
      ).json();
      if (
        typeof storyFinish?.post_id !== 'string' ||
        storyFinish.post_id.trim() === ''
      ) {
        throw new BadBody(
          this.identifier,
          JSON.stringify(storyFinish),
          '{}',
          'Facebook published the story item without returning its post id'
        );
      }
      storyPostId = storyFinish.post_id;
    } catch (err) {
      if (
        err instanceof RefreshToken ||
        err instanceof Disconnect ||
        err instanceof PublishedWithError
      ) {
        throw err;
      }
      // Earlier Story items are already live. Preserve the last published
      // item's id and URL instead of losing them to a plain rejection.
      if (pendingData.publishedCount > 0 && pendingData.postDbId) {
        throw new PublishedWithError(
          this.identifier,
          pendingData.postDbId,
          pendingData.lastPostId,
          `https://www.facebook.com/stories/${pendingData.lastPostId}`,
          `Facebook published ${pendingData.publishedCount} of ${pendingData.items.length} story items but the next item failed`,
          err
        );
      }
      throw err;
    }

    const publishedCount = pendingData.publishedCount + 1;
    const releaseURL = `https://www.facebook.com/stories/${storyPostId}`;

    // The Story is live at this point: keep its id/URL instead of letting a
    // failed follow-up make the publisher story again. The AI disclosure uses
    // the Story post id, never the uploaded photo id. Photo items never use the
    // video Story or collaborator edges.
    if (item.kind === 'photo' && pendingData.madeWithAi) {
      try {
        await this.setAiDisclosure(storyPostId, accessToken);
      } catch (err) {
        // Old pending data (from before this version) has no post db id, so the
        // published Story cannot be attached to the post; the confirmation
        // guard still stops a republish.
        if (!pendingData.postDbId) {
          throw err;
        }

        throw new PublishedWithError(
          this.identifier,
          pendingData.postDbId,
          storyPostId,
          releaseURL,
          'Facebook published the story but did not add the AI generated label',
          err
        );
      }
    }

    if (publishedCount < pendingData.items.length) {
      return {
        status: 'pending',
        pendingData: {
          ...pendingData,
          publishedCount,
          lastPostId: storyPostId,
          attempting: null,
          confirmed: false,
        },
      };
    }

    return {
      status: 'completed',
      postId: storyPostId,
      releaseURL,
    };
  }

  // Old blocking behavior, kept for workflow versions before v1.0.6 that don't
  // know how to resolve a `pending` response.
  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails<FacebookDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;
    const [response] = await this.postPending(
      id,
      accessToken,
      postDetails,
      integration
    );

    if (response.status !== 'pending') {
      return [response];
    }

    let pendingData = response.pendingData;
    const started = Date.now();

    // eslint-disable-next-line no-constant-condition
    while (true) {
      // Cap below the 10-minute activity timeout of the old workflows using
      // this method: failing here (non-retryable) is safe, timing the
      // activity out is not - a retried activity would publish again.
      if (Date.now() - started > 8 * 60 * 1000) {
        throw new BadBody(
          this.identifier,
          '{}',
          '{}',
          'Video processing timed out'
        );
      }

      const check = await this.checkPostStatus(
        accessToken,
        pendingData,
        integration
      );

      if (check.status === 'pending') {
        pendingData = check.pendingData;
        await timer(10000);
        continue;
      }

      const result =
        check.status === 'ready'
          ? await this.finalizePost(accessToken, check.pendingData, integration)
          : check;

      if (result.status === 'completed') {
        return [
          {
            id: firstPost.id,
            postId: result.postId,
            releaseURL: result.releaseURL,
            status: 'success',
          },
        ];
      }

      pendingData = result.pendingData;
    }
  }

  // The AI self-disclosure is an edit of an already-published Page post.
  // Shared by the Feed flow (best effort) and photo Stories (the caller
  // decides how a failure is reported).
  private async setAiDisclosure(postId: string, accessToken: string) {
    await this.updatePublishedPost(
      postId,
      META_GRAPH_API_VERSION,
      { is_ai_generated: true },
      'mark as AI generated',
      accessToken
    );
  }

  // The feed publish call has no AI parameter: Facebook only takes the AI
  // self-disclosure as an edit of the published post. The post is live at this
  // point, so never fail (and risk re-publishing) it over the label - a call
  // that stalls would do the same through the activity timeout, hence the
  // deadline.
  private async markAsAiGenerated(postId: string, accessToken: string) {
    try {
      await this.setAiDisclosure(postId, accessToken);
    } catch (err) {
      console.warn('Facebook did not add the AI generated label to the post', {
        postId,
        facebook: (err as any)?.details?.[0]?.json,
        message: (err as any)?.message,
      });
    }
  }

  private async postNonStory(
    id: string,
    accessToken: string,
    postDetails: PostDetails<FacebookDto>[]
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;

    let finalId = '';
    let finalUrl = '';
    const madeWithAi = this.assetBoolean(firstPost?.settings?.made_with_ai);
    // Only the Video type shows the Collaborators control. A plain Post (or a
    // legacy post with no type at all) may still carry a stored selection, so
    // gate positively instead of excluding only 'post'.
    const videoCollaborators =
      firstPost?.settings?.post_type === 'video'
        ? this.collaboratorIds(firstPost)
        : [];
    const videoPlace = firstPost?.settings?.location?.id;
    if (hasExtension(firstPost?.media?.[0]?.path, 'mp4')) {
      const {
        id: videoId,
        permalink_url,
        ...all
      } = await (
        await this.fetch(
          `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}/videos?access_token=${accessToken}&fields=id,permalink_url`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              file_url: firstPost?.media?.[0]?.path!,
              description: firstPost.message,
              ...(firstPost?.settings?.title
                ? { title: firstPost.settings.title }
                : {}),
              published: true,
            }),
          },
          'upload mp4'
        )
      ).json();

      const releaseURL = 'https://www.facebook.com/reel/' + videoId;
      // The video is already public. Every later step (AI disclosure edit,
      // invitations, the associated Page post location) runs from pending data
      // so a failure can never re-upload it.
      if (videoCollaborators.length || videoPlace || madeWithAi) {
        return [
          {
            id: firstPost.id,
            postId: '',
            releaseURL: '',
            status: 'pending',
            pendingData: {
              postType: 'video',
              videoId,
              releaseURL,
              postDbId: firstPost.id,
              ...(madeWithAi ? { madeWithAi: true, started: Date.now() } : {}),
              ...(videoPlace ? { place: videoPlace } : {}),
              ...(videoCollaborators.length
                ? { collaborators: videoCollaborators }
                : {}),
            } satisfies FacebookVideoPendingData,
          },
        ];
      }
      finalUrl = releaseURL;
      finalId = videoId;
    } else {
      const uploadPhotos = !firstPost?.media?.length
        ? []
        : await Promise.all(
            firstPost.media.map(async (media) => {
              const { id: photoId } = await (
                await this.fetch(
                  `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}/photos?access_token=${accessToken}`,
                  {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                      url: media.path,
                      published: false,
                    }),
                  },
                  'upload images slides'
                )
              ).json();

              return { media_fbid: photoId };
            })
          );

      // Background presets are only valid on text-only posts (no media) and
      // Facebook caps them at ~130 chars, so we only attach the preset when it
      // can apply.
      const presetId =
        !uploadPhotos?.length &&
        firstPost?.settings?.text_format_preset_id &&
        (firstPost.message?.length || 0) <= FACEBOOK_PRESET_MAX_CHARS
          ? firstPost.settings.text_format_preset_id
          : undefined;

      const publishFeed = async (withPreset: boolean) =>
        (
          await this.fetch(
            `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}/feed?access_token=${accessToken}&fields=id,permalink_url`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                ...(uploadPhotos?.length
                  ? { attached_media: uploadPhotos }
                  : {}),
                ...(firstPost?.settings?.url
                  ? { link: firstPost.settings.url }
                  : {}),
                ...(firstPost?.settings?.location?.id
                  ? { place: firstPost.settings.location.id }
                  : {}),
                ...(withPreset && presetId
                  ? { text_format_preset_id: presetId }
                  : {}),
                message: firstPost.message,
                published: true,
              }),
            },
            'finalize upload'
          )
        ).json();

      // Facebook exposes no official preset list and adds/retires backgrounds
      // over time, so a stale text_format_preset_id can make FB reject the whole
      // post. Observed Graph API responses for a bad preset:
      //   - malformed id  -> HTTP 400, code 100, message names
      //                      "text_format_preset_id" explicitly
      //   - retired numeric id -> HTTP 500, code 1, generic "unknown error"
      // Only retry the observed preset failures. A generic parameter
      // error could be a different option, including the selected place.
      const isPresetRejection = (err: unknown) =>
        err instanceof BadBody &&
        (err.code === 'INVALID_PRESET' ||
          (err.httpStatus === 500 && err.info.providerCode === 1));

      let feedResult: any;
      try {
        feedResult = await publishFeed(!!presetId);
      } catch (err) {
        if (!presetId || !isPresetRejection(err)) {
          throw err;
        }
        // Surface the (recovered) rejection in the logs, since the fallback
        // below makes the activity succeed and Facebook's error would otherwise
        // be swallowed silently.
        console.warn(
          'Facebook rejected text_format_preset_id — dropping the background and publishing as plain text',
          {
            preset: presetId,
            facebook: (err as any)?.details?.[0]?.json,
            message: (err as any)?.message,
          }
        );
        feedResult = await publishFeed(false);
      }

      const { id: postId, permalink_url, ...all } = feedResult;

      finalUrl = permalink_url;
      finalId = postId;

      if (this.assetBoolean(firstPost?.settings?.made_with_ai)) {
        await this.markAsAiGenerated(postId, accessToken);
      }
    }

    return [
      {
        id: firstPost.id,
        postId: finalId,
        releaseURL: finalUrl,
        status: 'success',
      },
    ];
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails<FacebookDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [commentPost] = postDetails;
    const replyToId = lastCommentId || postId;

    const data = await (
      await this.fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${replyToId}/comments?access_token=${accessToken}&fields=id,permalink_url`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...(commentPost.media?.length
              ? { attachment_url: commentPost.media[0].path }
              : {}),
            message: commentPost.message,
          }),
        },
        'add comment'
      )
    ).json();

    return [
      {
        id: commentPost.id,
        postId: data.id,
        releaseURL: data.permalink_url,
        status: 'success',
      },
    ];
  }

  analyticsDays() {
    return [7, 30, 90];
  }

  async analytics(
    id: string,
    accessToken: string,
    date: number,
    offset = 0
  ): Promise<AnalyticsData[]> {
    // offset moves the window back, its length stays `date` days
    // an earlier window ends the day before the current one starts
    const end = dayjs().subtract(offset, 'day');
    const until = end.endOf('day').unix();
    const since = end
      .subtract(date - 1, 'day')
      .startOf('day')
      .unix();

    // Reach/impression metrics (page_impressions_unique, page_posts_impressions_unique,
    // page_video_views) were deprecated by Meta on 2026-06-15 and now return an
    // "invalid metric" error. They are replaced by the Media Views metrics, which
    // require Graph API v23.0+:
    //   - page_total_media_view_unique: total unique views on the page's media (reach)
    //   - page_media_view: total media views, broken down between paid and organic
    const { data, error } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}/insights?metric=page_total_media_view_unique,page_media_view,page_post_engagements,page_daily_follows&access_token=${accessToken}&period=day&since=${since}&until=${until}`
      )
    ).json();

    // Throw so checkAnalytics doesn't cache the empty result for an hour.
    if (error) {
      console.warn('Facebook page insights returned an error:', { id, error });
      throw new Error(error.message);
    }

    // page_media_view returns paid/organic breakdowns as an object; sum them to
    // keep the single-total UI working.
    const sumValue = (value: any): number => {
      if (value && typeof value === 'object') {
        return Object.values(value as Record<string, number>).reduce(
          (sum: number, v: number) => sum + (Number(v) || 0),
          0
        );
      }
      return Number(value) || 0;
    };

    return (
      data?.map((d: any) => ({
        label:
          d.name === 'page_total_media_view_unique'
            ? 'Page Impressions'
            : d.name === 'page_post_engagements'
            ? 'Posts Engagement'
            : d.name === 'page_daily_follows'
            ? 'Page followers'
            : 'Media views',
        percentageChange: 5,
        // daily unique viewers double count when days are added
        aggregation:
          d.name === 'page_total_media_view_unique' ? 'average' : 'sum',
        data: d?.values?.map((v: any) => ({
          total: sumValue(v.value),
          date: dayjs(v.end_time).format('YYYY-MM-DD'),
        })),
      })) || []
    );
  }

  async postAnalytics(
    integrationId: string,
    accessToken: string,
    postId: string,
    date: number
  ): Promise<AnalyticsData[]> {
    const today = dayjs().format('YYYY-MM-DD');

    // The stored id (releaseId) shape depends on the post type set in post():
    //   - feed post  -> `{pageid}_{postid}` (contains `_`), has an `insights` edge
    //   - reel/video -> bare numeric video id, NO `insights` edge (only `video_insights`)
    //   - story      -> bare story id, no usable insights via this path
    // There is no separate stored type, so id shape is the discriminator. Calling
    // `/{videoId}/insights` on a video/story node returns
    // `(#100) Tried accessing nonexisting field (insights)`, which is what surfaced
    // in prod as "Error fetching Facebook post analytics: ApplicationFailure". Route
    // bare ids to the video-only edge instead.
    if (!postId.includes('_')) {
      return this.videoPostAnalytics(accessToken, postId, today);
    }

    try {
      // Fetch post insights from Facebook Graph API.
      // post_impressions_unique was deprecated by Meta on 2026-06-15; it is replaced
      // by post_total_media_view_unique (unique media views = reach), available on
      // Graph API v23.0+. Engagement metrics below are unaffected.
      const { data } = await (
        await fetch(
          `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${postId}/insights?metric=post_total_media_view_unique,post_reactions_by_type_total,post_clicks,post_clicks_by_type&access_token=${accessToken}`
        )
      ).json();

      if (!data || data.length === 0) {
        return [];
      }

      const result: AnalyticsData[] = [];

      for (const metric of data) {
        const value = metric.values?.[0]?.value;
        if (value === undefined) continue;

        let label = '';
        let total = '';
        let breakdowns: AnalyticsBreakdown[] = [];

        switch (metric.name) {
          case 'post_total_media_view_unique':
            label = 'Impressions';
            total = String(value);
            break;
          case 'post_clicks':
            label = 'Clicks';
            total = String(value);
            break;
          case 'post_clicks_by_type':
            // This returns an object with click types
            if (typeof value === 'object') {
              const totalClicks = Object.values(
                value as Record<string, number>
              ).reduce((sum: number, v: number) => sum + v, 0);
              label = 'Clicks by Type';
              total = String(totalClicks);
              breakdowns = this.toBreakdown('Click type', value, clickNames);
            }
            break;
          case 'post_reactions_by_type_total':
            // This returns an object with reaction types
            if (typeof value === 'object') {
              const totalReactions = Object.values(
                value as Record<string, number>
              ).reduce((sum: number, v: number) => sum + v, 0);
              label = 'Reactions';
              total = String(totalReactions);
              breakdowns = this.toBreakdown('Reaction', value, reactionNames);
            }
            break;
        }

        if (label) {
          result.push({
            label,
            percentageChange: 0,
            ...(breakdowns.length ? { breakdowns } : {}),
            data: [{ total, date: today }],
          });
        }
      }

      return result;
    } catch (err) {
      console.error('Error fetching Facebook post analytics:', err);
      return [];
    }
  }

  // Video/reel posts store a bare video id whose node has no `insights` edge; their
  // analytics live on the `/{videoId}/video_insights` edge instead. Story posts also
  // store a bare id but have no usable insights here — the video_insights call comes
  // back with an `error` (or empty data), which we swallow to an empty result so a
  // single story/video can't break the statistics page.
  private async videoPostAnalytics(
    accessToken: string,
    videoId: string,
    today: string
  ): Promise<AnalyticsData[]> {
    try {
      // Metric names verified against the Graph API v23.0 video_insights docs:
      //   - total_video_views: 3s+ (or full, if shorter) plays
      //   - total_video_reactions_by_type_total: reactions object, keyed by type
      // total_video_impressions is no longer accepted (Graph answers
      // "The value must be a valid insights metric", which fails the whole
      // request), so it is not requested.
      // Reels never return the total_video_* metrics (the edge answers with an
      // empty data array), only the reels ones, so both sets are requested at
      // once and Graph simply omits the metrics that don't apply:
      //   - fb_reels_total_plays: plays including replays
      //   - post_video_likes_by_reaction_type: reactions object, keyed by type
      //   - post_video_social_actions: comments/shares object, keyed by type
      // Use plain fetch (not this.fetch) so a `(#100) nonexisting field` / story
      // response doesn't throw an ApplicationFailure — we want a quiet `[]` instead.
      const { data, error } = await (
        await fetch(
          `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${videoId}/video_insights?metric=total_video_views,total_video_reactions_by_type_total,fb_reels_total_plays,post_video_likes_by_reaction_type,post_video_social_actions&access_token=${accessToken}`
        )
      ).json();

      // Stories (and videos without this edge) come back with an error / no data —
      // return an empty result quietly rather than logging a scary error. But a
      // `nonexisting field (video_insights)` is the only "expected" error here; any
      // other error (bad metric name, token, permissions) means the fix is silently
      // returning empty when it shouldn't be, so surface it as a warning (not a throw,
      // not a scary error) so it's diagnosable without breaking the statistics page.
      if (error || !data || data.length === 0) {
        if (error && !/nonexisting field/i.test(error.message || '')) {
          console.warn('Facebook video_insights returned an error:', {
            videoId,
            error,
          });
        }
        return [];
      }

      const result: AnalyticsData[] = [];

      for (const metric of data) {
        const value = metric.values?.[0]?.value;
        if (value === undefined) continue;

        let label = '';
        let total = '';
        let breakdowns: AnalyticsBreakdown[] = [];

        switch (metric.name) {
          case 'total_video_views':
            label = 'Views';
            total = String(value);
            break;
          case 'fb_reels_total_plays':
            label = 'Plays';
            total = String(value);
            break;
          case 'total_video_reactions_by_type_total':
          case 'post_video_likes_by_reaction_type':
            // This returns an object with reaction types
            if (typeof value === 'object') {
              const totalReactions = Object.values(
                value as Record<string, number>
              ).reduce((sum: number, v: number) => sum + v, 0);
              label = 'Reactions';
              total = String(totalReactions);
              breakdowns = this.toBreakdown('Reaction', value, reactionNames);
            }
            break;
          case 'post_video_social_actions':
            // This returns an object with action types (comments, shares)
            if (typeof value === 'object') {
              const totalActions = Object.values(
                value as Record<string, number>
              ).reduce((sum: number, v: number) => sum + v, 0);
              label = 'Engagement';
              total = String(totalActions);
              breakdowns = this.toBreakdown('Action', value);
            }
            break;
        }

        if (label) {
          result.push({
            label,
            percentageChange: 0,
            ...(breakdowns.length ? { breakdowns } : {}),
            data: [{ total, date: today }],
          });
        }
      }

      return result;
    } catch (err) {
      console.error('Error fetching Facebook video post analytics:', err);
      return [];
    }
  }

  // Meta automation helpers, shared with the Instagram providers

  // The permissions a Meta token (a page's or a user's) has now, read with the
  // app's own token. Undefined when Meta can't tell (an expired token) or the
  // token is another app's.
  static async metaGrantedScopes(
    token: string,
    pageId?: string,
    instagramId?: string,
    expectedType?: 'PAGE' | 'USER',
    request: (input: string, init: RequestInit) => Promise<Response> = fetch
  ): Promise<string[] | undefined> {
    if (
      !token ||
      !process.env.FACEBOOK_APP_ID ||
      !process.env.FACEBOOK_APP_SECRET
    ) {
      return undefined;
    }

    const response = await request(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/debug_token` +
        `?input_token=${encodeURIComponent(token)}` +
        `&access_token=${encodeURIComponent(
          `${process.env.FACEBOOK_APP_ID}|${process.env.FACEBOOK_APP_SECRET}`
        )}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!response.ok) return;
    const { data } = await response.json().catch(() => ({}));

    // Typed comment probes must distinguish a confirmed invalid binding
    // from an inconclusive lookup, which can retain read-only history.
    if (
      expectedType &&
      (data?.is_valid === false ||
        (data?.type && data.type !== expectedType) ||
        (data?.app_id && String(data.app_id) !== process.env.FACEBOOK_APP_ID) ||
        (pageId && data?.profile_id && String(data.profile_id) !== pageId))
    )
      throw new ForbiddenException();

    if (
      data?.is_valid !== true ||
      (expectedType && data.type !== expectedType) ||
      String(data?.app_id) !== process.env.FACEBOOK_APP_ID ||
      !Array.isArray(data?.scopes) ||
      !data.scopes.every(validSubscriptionField)
    )
      return;
    if (!pageId) return data.scopes;
    if (data.profile_id && String(data.profile_id) !== pageId) return;
    const granular = data.granular_scopes ?? [];
    if (!Array.isArray(granular)) return;
    return data.scopes.filter((scope: string) => {
      const target =
        instagramId && scope.startsWith('instagram_') ? instagramId : pageId;
      const restricted = granular.filter(
        (entry) => entry?.scope === scope && entry.target_ids !== undefined
      );
      return (
        !restricted.length ||
        restricted.some(
          (entry) =>
            Array.isArray(entry.target_ids) &&
            entry.target_ids.map(String).includes(target)
        )
      );
    });
  }

  // Meta webhooks (Facebook Pages and both Instagram flavors): GET is the
  // subscription handshake, POST is signed with the app secret over the raw body
  static async metaWebhookVerification(
    request: PlatformWebhookRequest,
    secret?: string
  ): Promise<string | boolean> {
    if (request.method === 'GET') {
      return request.query['hub.mode'] === 'subscribe' &&
        metaWebhookTokenConfigured() &&
        request.query['hub.verify_token'] ===
          process.env.META_WEBHOOK_VERIFY_TOKEN
        ? String(request.query['hub.challenge'] || '')
        : false;
    }

    const signature = String(request.headers['x-hub-signature-256'] || '');
    if (!signature || !request.rawBody || !secret) {
      return false;
    }

    const expected = Buffer.from(
      'sha256=' +
        createHmac('sha256', secret).update(request.rawBody).digest('hex')
    );
    const received = Buffer.from(signature);
    return (
      received.length === expected.length && timingSafeEqual(received, expected)
    );
  }

  // Meta ids are numbers, page posts and comments join two with "_". Anything
  // else in a webhook is never put in a Graph API url.
  static isMetaId(value: any) {
    return (
      (typeof value === 'string' || Number.isSafeInteger(value)) &&
      /^\d{1,40}(_\d{1,40}){0,2}$/.test(String(value ?? ''))
    );
  }

  // The direct messages of a Meta webhook delivery, the same shape on
  // Messenger and Instagram. Echoes are the messages the account sent itself.
  static metaMessageEvents(
    payload: any,
    object?: 'page' | 'instagram'
  ): AutomationEvent[] {
    if (object && payload?.object !== undefined && payload.object !== object)
      return [];
    return (Array.isArray(payload?.entry) ? payload.entry : []).flatMap(
      (entry: any) =>
        (Array.isArray(entry?.messaging) ? entry.messaging : [])
          .filter(
            (messaging: any) =>
              typeof messaging?.message?.text === 'string' &&
              FacebookProvider.isMetaId(entry?.id) &&
              // Preserve legacy comment deliveries without an object or
              // recipient. A named object must identify its receiving account.
              ((payload.object === undefined &&
                messaging.recipient === undefined) ||
                (FacebookProvider.isMetaId(messaging.recipient?.id) &&
                  String(messaging.recipient.id) === String(entry?.id))) &&
              !messaging.postback &&
              (messaging.message.is_echo === undefined ||
                messaging.message.is_echo === false) &&
              FacebookProvider.isMetaId(messaging?.sender?.id) &&
              String(messaging.sender.id) !== String(entry.id)
          )
          .map(
            (messaging: any): AutomationEvent => ({
              type: 'message',
              accountId: String(entry.id),
              senderId: String(messaging.sender.id),
              ...(Number.isSafeInteger(messaging.timestamp) &&
                messaging.timestamp > 0 &&
                messaging.timestamp <= 253402300799999 && {
                  occurredAt: new Date(messaging.timestamp),
                }),
              ...(typeof messaging.message.mid === 'string' && {
                platformMessageId: messaging.message.mid,
              }),
              text: String(messaging.message.text),
            })
          )
    );
  }

  // Both messaging and comment subscriptions replace this app's entire
  // field set. Extend verified fields for Pages and Instagram Login alike.
  static async metaSubscribe(
    fetcher: (
      url: string,
      options: RequestInit,
      identifier: string
    ) => Promise<Response>,
    host: string,
    token: string,
    appId: string | undefined,
    fields: string[],
    install = true
  ) {
    const post = (all: string[]) =>
      fetcher(
        `https://${host}/${META_GRAPH_API_VERSION}/me/subscribed_apps?subscribed_fields=${all.join(
          ','
        )}&access_token=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(60000),
        },
        'subscribe automations'
      );

    // The Facebook and the Instagram channel of a page can subscribe at the
    // same moment and each post what it read: the fields are read again after
    // the post and the missing ones added, both end with all of them. A failed
    // read throws, posting only the new fields would remove the other ones.
    const desired = new Set(fields);
    for (let attempt = 0; ; attempt++) {
      const { data, paging } = await (
        await fetcher(
          `https://${host}/${META_GRAPH_API_VERSION}/me/subscribed_apps?fields=id,subscribed_fields&access_token=${encodeURIComponent(
            token
          )}`,
          { signal: AbortSignal.timeout(60000) },
          'subscribed automations'
        )
      ).json();
      if (!appId || !Array.isArray(data))
        throw Error('Invalid subscription list');
      const standalone = host === 'graph.instagram.com';
      const matched = data.find((item) => String(item?.id) === appId);
      // Instagram Login returns this app's single subscription under an
      // Instagram-scoped app id rather than INSTAGRAM_APP_ID.
      const app =
        matched ??
        (standalone && !paging?.next && data.length === 1
          ? data[0]
          : undefined);
      if (
        !app &&
        (paging?.next ||
          (standalone && data.length > 1) ||
          data.some((item) => !item?.id))
      ) {
        throw Error('Incomplete subscription list');
      }
      const current: string[] = app ? app.subscribed_fields : [];
      if (!Array.isArray(current) || !current.every(validSubscriptionField)) {
        throw Error('Invalid subscribed fields');
      }
      if (
        !install ||
        [...desired].every((field) => current.includes(field)) ||
        attempt === 3
      ) {
        return current;
      }
      current.forEach((field) => desired.add(field));
      // Optional extensions must not take an otherwise usable inbox offline.
      // Keep every previously installed field, including unrelated products.
      const extensions = [
        'message_edit',
        'message_edits',
        'response_feedback',
      ].filter((field) => desired.has(field) && !current.includes(field));
      for (;;) {
        const result = await post([...desired]);
        if (result.ok) break;
        // Only a definite field/permission rejection warrants a smaller
        // write. A timeout or expired grant is not a rejected field.
        const { error } = await result.json().catch(() => ({}));
        if (
          !extensions.length ||
          ![400, 403].includes(result.status) ||
          error?.is_transient ||
          ![10, 100, 200].includes(error?.code)
        )
          throw Error('Subscription rejected');
        // The error may list every valid field before naming the invalid one.
        // Prefer an explicit rejection. Otherwise try edits without feedback.
        const named =
          typeof error.message === 'string' &&
          error.message
            .match(
              /(?:got|invalid|unsupported)\s+['"]?(message_edits?|response_feedback)\b/i
            )?.[1]
            ?.toLowerCase();
        const rejected = extensions.includes(named)
          ? named
          : extensions[extensions.length - 1];
        extensions.splice(extensions.indexOf(rejected), 1);
        desired.delete(rejected);
        if ([...desired].every((field) => current.includes(field)))
          return current;
      }
      await timer(500 + Math.floor(Math.random() * 1000));
    }
  }

  // The comment a webhook named, read back with the channel's own token. Only
  // a clear answer stops the automation: the platform doesn't know the
  // comment, or it is another person's, on another post. The private
  // deadline applies independently and cannot suppress a public reply.
  static async metaCommentExists(
    url: string,
    comment: { senderId: string; postId: string },
    fields: { from: string; post?: string; time: string }
  ) {
    // Preserve the existing public reply fallback. An unconfirmed comment
    // time cannot authorize a seven-day private reply.
    const unconfirmed = { privateReplyUntil: null };
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(30000),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        // (#100) the object does not exist, was deleted or can't be read
        return json?.error?.code === 100 ? false : unconfirmed;
      }

      const from = json?.[fields.from]?.id;
      if (from && String(from) !== String(comment.senderId)) {
        return false;
      }

      const post = fields.post ? json?.[fields.post]?.id : undefined;
      if (post && String(post) !== String(comment.postId)) {
        return false;
      }

      if (
        !from ||
        (fields.post && !post) ||
        json?.can_reply_privately === false
      )
        return unconfirmed;
      const time = json?.[fields.time];
      const created = typeof time === 'string' ? Date.parse(time) : NaN;
      if (!Number.isFinite(created) || created > Date.now()) return unconfirmed;
      const privateReplyUntil = created + 7 * 24 * 3600000;
      return { privateReplyUntil };
    } catch (err) {
      return unconfirmed;
    }
  }

  async webhookVerification(request: PlatformWebhookRequest) {
    return FacebookProvider.metaWebhookVerification(
      request,
      process.env.FACEBOOK_APP_SECRET
    );
  }

  // App subscriptions belong to the dashboard. Only inspect active fields.
  static async appSubscriptionFields(
    object: 'page' | 'instagram',
    request: (input: string, init: RequestInit) => Promise<Response> = fetch
  ) {
    const id = process.env.FACEBOOK_APP_ID;
    const secret = process.env.FACEBOOK_APP_SECRET;
    if (!id || !secret) return;
    const response = await request(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}/subscriptions?access_token=${encodeURIComponent(
        `${id}|${secret}`
      )}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!response.ok) return;
    const { data } = await response.json();
    if (!Array.isArray(data)) return;
    const subscription = data.find(
      (item) => item?.object === object && item?.active === true
    );
    if (!subscription) return [];
    if (!Array.isArray(subscription.fields)) return;
    return subscription.fields
      .map((field: any) => (typeof field === 'string' ? field : field?.name))
      .filter(validSubscriptionField) as string[];
  }

  async probeDirectMessages(
    channel: Integration,
    current: () => Promise<boolean>
  ): Promise<DirectMessageObservation> {
    const observed = await FacebookProvider.metaGrantedScopes(
      channel.token,
      channel.internalId
    );
    if (!observed) return { status: 'unavailable' };
    // A refresh may revoke a grant but cannot substitute for a new login.
    const consent = JSON.parse(channel.scopes || 'null');
    if (!Array.isArray(consent)) return { status: 'unverified' };
    const grants = observed.filter((scope) => consent.includes(scope));
    if (!this.optionalScopes.every((scope) => grants.includes(scope))) {
      return { status: 'missing_consent', grants };
    }
    const observation: DirectMessageObservation = {
      status: 'unavailable',
      grants,
    };
    const required = ['messages', 'messaging_postbacks'];
    try {
      const app = await FacebookProvider.appSubscriptionFields('page');
      observation.appFields = app;
      if (!app || !required.every((field) => app.includes(field)))
        return observation;
      const supported = [
        ...required,
        'messaging_referrals',
        'message_echoes',
        'message_reactions',
        'message_reads',
        'message_deliveries',
        'message_edits',
        'response_feedback',
      ].filter((field) => app.includes(field));
      const account = await FacebookProvider.metaSubscribe(
        async (url, options) => {
          if (!(await current())) throw Error('Page authorization changed');
          const response = await fetch(url, {
            ...options,
            signal: AbortSignal.timeout(5000),
          });
          if (!response.ok && options.method !== 'POST')
            throw Error('Page subscription unavailable');
          return response;
        },
        'graph.facebook.com',
        channel.token,
        process.env.FACEBOOK_APP_ID,
        supported,
        directMessagesAutomationsEnabled()
      );
      observation.accountFields = account;
      if (account && required.every((field) => account.includes(field)))
        observation.status = 'ready';
    } catch {
      // No provider error details (which may contain credentials) leave this boundary.
    }
    return observation;
  }

  markDirectMessageRead = FacebookProvider.metaMarkSeen;

  static async metaMarkSeen(
    { token, correspondentId, accountId }: ReadMarkerTarget,
    standalone = false
  ) {
    if (!token) return;
    const host = standalone ? 'graph.instagram.com' : 'graph.facebook.com';
    // A Page token addresses its Page via /me, even for a linked IG account.
    const owner = standalone ? encodeURIComponent(accountId) : 'me';
    const response = await fetch(
      `https://${host}/${META_GRAPH_API_VERSION}/${owner}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recipient: { id: correspondentId },
          sender_action: 'mark_seen',
        }),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      }
    );
    await response.body?.cancel();
  }

  async grantedScopes(integration: Integration) {
    return FacebookProvider.metaGrantedScopes(integration.token);
  }

  async setDirectMessageTyping({
    accountId,
    token,
    recipientId,
    active,
  }: DirectTyping) {
    const response = await fetch(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${encodeURIComponent(
        accountId
      )}/messages`,
      {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recipient: { id: recipientId },
          sender_action: active ? 'typing_on' : 'typing_off',
        }),
        signal: AbortSignal.timeout(2500),
      }
    );
    return response.ok;
  }

  ownsTemplateProducts(accountId: string, token: string, ids: string[]) {
    return pageOwnsProducts(META_GRAPH_API_VERSION, accountId, token, ids);
  }

  reactToDirectMessage(item: ReactionDispatch) {
    return sendMetaReaction('facebook', META_GRAPH_API_VERSION, item);
  }

  uploadDirectMessageAttachment(item: DirectUpload) {
    return uploadMetaAttachment('facebook', META_GRAPH_API_VERSION, item);
  }

  sendDirectMessage(item: ManualDispatch) {
    return sendMetaReply('facebook', META_GRAPH_API_VERSION, item);
  }

  directMessageRecovery(channel: Integration, current: () => Promise<void>) {
    return metaRecovery(
      channel,
      META_GRAPH_API_VERSION,
      this.directMessageEvents.bind(this),
      current
    );
  }

  directMessageEvents(payload: unknown) {
    return FacebookProvider.metaDirectMessageEvents(payload, 'page');
  }

  static async messagingProfile(psid: string, pageToken: string) {
    if (!/^\d{1,40}$/.test(psid) || !pageToken) return;
    const response = await fetch(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${psid}?fields=name,profile_pic`,
      {
        headers: { Authorization: 'Bearer ' + pageToken },
        redirect: 'error',
        signal: AbortSignal.timeout(1500),
      }
    );
    if (!response.ok) return;
    const profile = await response.json();
    if (!profile || String(profile.id) !== psid) return;
    const picture = metaImageUrl(profile.profile_pic);
    const name =
      typeof profile.name === 'string'
        ? profile.name
            .replace(/\u0000/g, '')
            .trim()
            .slice(0, 255)
            .toWellFormed()
        : undefined;
    if (picture || name) return { picture, name };
  }

  static metaDirectMessageEvents(
    payload: any,
    object: 'page' | 'instagram'
  ): InboxEvent[] {
    if (payload?.object !== object || !Array.isArray(payload.entry)) return [];
    const events: InboxEvent[] = [];
    const stickers = new Set<string>();
    const previews = new Map<number, string>();
    for (const entry of payload.entry) {
      if (!FacebookProvider.isMetaId(entry?.id)) continue;
      const accountId = String(entry.id);
      for (const item of messagingItems(entry)) {
        const message = item?.message;
        if (
          !FacebookProvider.isMetaId(item?.sender?.id) ||
          !FacebookProvider.isMetaId(item?.recipient?.id) ||
          (message?.is_echo !== undefined &&
            typeof message.is_echo !== 'boolean') ||
          !Number.isSafeInteger(item.timestamp) ||
          item.timestamp <= 0 ||
          item.timestamp > 253402300799999
        )
          continue;
        if (
          item.message_edit ||
          item.response_feedback ||
          message?.is_deleted === true
        ) {
          const update = metaChange(item, accountId, object);
          if (update) events.push(update);
          else
            Logger.warn({
              operation: 'directMessageChange',
              object,
              reason: 'invalid_change',
            });
          continue;
        }
        if (item.reaction) {
          const reaction = metaReaction(item, accountId);
          if (reaction) events.push(reaction);
          continue;
        }
        if (item.postback) {
          const click = metaPostback(item, accountId, object);
          if (click) events.push(click);
          continue;
        }
        if (!message && (item.read || item.delivery)) {
          if (
            String(item.sender.id) !== accountId &&
            String(item.recipient.id) === accountId
          )
            events.push(...metaReceipts(item, accountId));
          continue;
        }
        if (!message && item.referral) {
          const adId = adReference(item.referral);
          const entrySource = referralSource(item.referral);
          const correspondentId = String(item.sender.id);
          if (
            (adId || (entrySource && entrySource !== 'ad')) &&
            item.referral.type === 'OPEN_THREAD' &&
            correspondentId !== accountId &&
            String(item.recipient.id) === accountId
          )
            events.push({
              accountId,
              correspondentId,
              adId,
              ...(!adId && { entrySource }),
              direction: 'inbound',
              type: 'unsupported',
              occurredAt: new Date(item.timestamp),
            });
          continue;
        }
        const content = metaMessageContent(message, object);
        if (!content) continue;
        const direction = message.is_echo ? 'outbound' : 'inbound';
        const correspondentId = String(
          message.is_echo ? item.recipient.id : item.sender.id
        );
        if (
          correspondentId === accountId ||
          String(message.is_echo ? item.sender.id : item.recipient.id) !==
            accountId
        )
          continue;
        const mid = message.mid;
        if (
          mid != null &&
          (typeof mid !== 'string' ||
            !mid ||
            mid.length > 512 ||
            mid.includes('\0'))
        )
          continue;
        if (direction === 'inbound') {
          const fallback = metaFallbackSummary(message, object, content);
          if (fallback) Logger.log(fallback);
        }
        const postbackPayload = quickReplyPayload(message);
        const eventKey = mid
          ? undefined
          : createHash('sha256')
              .update(
                JSON.stringify([
                  accountId,
                  correspondentId,
                  direction,
                  item.timestamp,
                  content.type,
                  content.text,
                  ...[
                    content.storyId,
                    content.replyToId,
                    content.stickerId,
                    content.display,
                    content.attachments,
                  ].filter(Boolean),
                  ...(postbackPayload ? [postbackPayload] : []),
                ])
              )
              .digest('hex');
        const person = message.is_echo ? item.recipient : item.sender;
        const username = person.username;
        const name =
          typeof person.name === 'string'
            ? person.name
                .replace(/\u0000/g, '')
                .trim()
                .slice(0, 255)
                .toWellFormed()
            : undefined;
        // The legacy preview can precede its sticker with a different mid.
        // Match only validated, media-only siblings in this delivery.
        if (!content.text && message.attachments?.length === 1) {
          const media = message.attachments[0];
          const url = metaImageUrl(media?.payload?.url);
          if (url) {
            const key = JSON.stringify([
              accountId,
              correspondentId,
              direction,
              item.timestamp,
              url,
            ]);
            if (media.type === 'sticker') stickers.add(key);
            else if (media.type === 'image') previews.set(events.length, key);
          }
        }
        events.push({
          accountId,
          correspondentId,
          ...(name && { name }),
          ...((object === 'instagram'
            ? isInstagramUsername(username)
            : isFacebookUsername(username)) && { username }),
          direction,
          ...content,
          ...((item.fieldMessage ||
            content.display?.cards?.some(
              (card) => card.kind === 'appointment'
            )) && { skipProfile: true }),
          adId:
            direction === 'inbound' && content.type !== 'unsupported'
              ? adReference(message.referral)
              : undefined,
          occurredAt: new Date(item.timestamp),
          platformMessageId: mid ?? undefined,
          ...(object === 'page' &&
            message.is_echo &&
            typeof message.metadata === 'string' &&
            /^dm:[a-f0-9-]{36}$/.test(message.metadata) && {
              dispatchKey: message.metadata,
            }),
          eventKey,
          postbackPayload,
        });
      }
    }
    return events.filter((_, index) => !stickers.has(previews.get(index)));
  }

  automationEvents(payload: any): AutomationEvent[] {
    const comments = (
      Array.isArray(payload?.entry) ? payload.entry : []
    ).flatMap((entry: any) =>
      (Array.isArray(entry?.changes) ? entry.changes : [])
        .filter((change: any) => {
          const value = change?.value;
          return (
            change?.field === 'feed' &&
            value?.item === 'comment' &&
            value?.verb === 'add' &&
            FacebookProvider.isMetaId(entry?.id) &&
            FacebookProvider.isMetaId(value?.comment_id) &&
            FacebookProvider.isMetaId(value?.post_id) &&
            // top level comments only, the parent of a reply is a comment
            (!value?.parent_id || value.parent_id === value.post_id) &&
            // the person is needed to answer them once
            FacebookProvider.isMetaId(value?.from?.id) &&
            // a comment the page hid
            !value?.is_hidden &&
            // never the page itself, its own replies would trigger it again
            String(value?.from?.id || '') !== String(entry.id)
          );
        })
        .map((change: any): AutomationEvent => {
          const value = change.value;
          const postId = String(value.post_id);
          return {
            type: 'comment',
            accountId: String(entry.id),
            // posts are stored as {page}_{post}, videos with the bare id
            postIds: [postId, postId.split('_').pop()!],
            commentId: String(value.comment_id),
            senderId: String(value.from.id),
            senderName:
              typeof value.from?.name === 'string'
                ? value.from.name
                : undefined,
            text: typeof value.message === 'string' ? value.message : '',
          };
        })
    );

    return [
      ...comments,
      ...FacebookProvider.metaMessageEvents(payload, 'page'),
    ];
  }

  async subscribeToAutomations(integration: Integration) {
    const subscribe = (fields: string[]) =>
      FacebookProvider.metaSubscribe(
        this.fetch.bind(this),
        'graph.facebook.com',
        integration.token,
        process.env.FACEBOOK_APP_ID,
        fields
      );

    // messages needs pages_messaging: only when the platform refused the
    // subscription itself, the comments are subscribed without them
    await subscribe(['feed', 'messages']).catch((err) =>
      err?.details?.[0]?.identifier === 'subscribe automations'
        ? subscribe(['feed'])
        : Promise.reject(err)
    );
  }

  async automationCommentExists(
    integration: Integration,
    comment: AutomationComment
  ) {
    return FacebookProvider.metaCommentExists(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${encodeURIComponent(
        comment.id
      )}?fields=from,created_time,can_reply_privately&access_token=${
        integration.token
      }`,
      comment,
      { from: 'from', time: 'created_time' }
    );
  }

  @AutomationAction({
    type: 'reply',
    title: 'Reply to the comment',
    description: 'A public reply under the comment',
    scopes: ['pages_manage_engagement', 'pages_manage_metadata'],
    maxLength: 8000,
    linksClickable: true,
  })
  async automationReply(
    integration: Integration,
    comment: AutomationComment,
    message: string
  ) {
    const { id } = await (
      await this.fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${encodeURIComponent(
          comment.id
        )}/comments?access_token=${integration.token}`,
        {
          method: 'POST',
          retry: false,
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ message }),
          signal: AbortSignal.timeout(60000),
        },
        'automation reply'
      )
    ).json();

    return { id };
  }

  @AutomationAction({
    type: 'dm',
    title: 'Send a private message',
    description: 'A Messenger message to the person who commented',
    scopes: ['pages_messaging', 'pages_manage_metadata'],
    maxLength: 2000,
    linksClickable: true,
  })
  async automationDm(
    integration: Integration,
    comment: AutomationComment,
    message: string
  ) {
    // a private reply: one per comment, within 7 days of it
    const { message_id, recipient_id } = await (
      await this.fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/messages?access_token=${integration.token}`,
        {
          method: 'POST',
          retry: false,
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            recipient: { comment_id: comment.id },
            message: { text: message },
          }),
          signal: AbortSignal.timeout(60000),
        },
        'automation dm'
      )
    ).json();

    return { id: message_id, recipientId: recipient_id };
  }
}
