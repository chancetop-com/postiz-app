import {
  editablePost,
  invitationMedia,
  type PublicationAttempt,
  type SubmittedPost,
} from '../collaboration/invitation-history';
import { normalizeAiDisclosure, normalizeStoredAiDisclosure, usesCanonicalAiDisclosure } from '@gitroom/helpers/utils/ai-disclosure';
import { commentAutomationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import {
  BrowserChannelActor,
  browserTargetAllowed,
} from '../browser-publishing/channel-access';
import { isBrowserChannel } from '@gitroom/helpers/utils/browser-publishing';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { CreatePostDto } from '@gitroom/nestjs-libraries/dtos/posts/create.post.dto';
import { MediaDto } from '@gitroom/nestjs-libraries/dtos/media/media.dto';
import dayjs from 'dayjs';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import {
  Integration,
  Post,
  Media,
  From,
  CreationMethod,
  State,
} from '@prisma/client';
import { GetPostsDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.dto';
import { GetPostsListDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.list.dto';
import { SearchPostsDto } from '@gitroom/nestjs-libraries/dtos/posts/search.posts.dto';
import { groupBy, shuffle, uniqBy } from 'lodash';
import { CreateGeneratedPostsDto } from '@gitroom/nestjs-libraries/dtos/generator/create.generated.posts.dto';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { ShortLinkService } from '@gitroom/nestjs-libraries/short-linking/short.link.service';
import { CreateTagDto } from '@gitroom/nestjs-libraries/dtos/posts/create.tag.dto';
import {
  minifyPostsList,
  minifyPosts,
} from '@gitroom/helpers/utils/posts.list.minify';
import { prepareTikTokPhoto } from '@gitroom/nestjs-libraries/integrations/social/tiktok.photo';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { Readable } from 'stream';
import { resolve, sep } from 'path';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
dayjs.extend(utc);
dayjs.extend(timezone);
import * as Sentry from '@sentry/nestjs';
import { TemporalService } from 'nestjs-temporal-core';
import {
  TypedSearchAttributes,
  WorkflowExecutionAlreadyStartedError,
} from '@temporalio/common';
import {
  organizationId,
  postId as postIdSearchParam,
} from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { AnalyticsData } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { timer } from '@gitroom/helpers/utils/timer';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import {
  fetchLinkPreview,
  isHttpUrl,
  sanitizeLinkPreview,
  LinkPreview,
} from '@gitroom/nestjs-libraries/openai/extract.content.service';
import { RefreshToken } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import {
  directPostIssue,
  DirectOptions,
  tikTokAccount,
  tikTokMessages,
} from '@gitroom/helpers/utils/tiktok.direct';
import type { TiktokProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.provider';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { firstLink, stripLinks } from '@gitroom/helpers/utils/strip.links';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { postContentPlainText } from '@gitroom/helpers/utils/sanitize.post.content';
import { CreatePublicCommentDto } from '@gitroom/nestjs-libraries/dtos/comments/add.comment.dto';
import { countLength } from '@gitroom/helpers/utils/count.length';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';

type PostWithConditionals = Post & {
  integration?: Integration;
  childrenPost: Post[];
};

@Injectable()
export class PostsService {
  private storage = UploadFactory.createStorage();
  constructor(
    private _postRepository: PostsRepository,
    private _integrationManager: IntegrationManager,
    private _integrationService: IntegrationService,
    private _mediaService: MediaService,
    private _shortLinkService: ShortLinkService,
    private _openaiService: OpenaiService,
    private _temporalService: TemporalService,
    private _refreshIntegrationService: RefreshIntegrationService,
    private _automationService: AutomationService,
    private _organizationService: OrganizationService
  ) {}

  searchForMissingThreeHoursPosts() {
    return this._postRepository.searchForMissingThreeHoursPosts();
  }

  getPostState(id: string) {
    return this._postRepository.getPostState(id);
  }

  updatePost(
    id: string,
    postId: string,
    releaseURL: string,
    submitted?: SubmittedPost
  ) {
    return this._postRepository.updatePost(id, postId, releaseURL, submitted);
  }

  // true when no other post of the channel has a note yet: checked before
  // saving, so two posts noted at once both count as first rather than none
  async setNote(id: string, note: string) {
    const first = !(await this._postRepository.channelHasOtherNote(id));
    await this._postRepository.setNote(id, note);
    return first;
  }

  updateResolvedRelease(
    id: string,
    orgId: string,
    releaseId: string,
    releaseURL: string
  ) {
    return this._postRepository.updateResolvedRelease(
      id,
      orgId,
      releaseId,
      releaseURL
    );
  }

  async getMissingContent(
    orgId: string,
    postId: string,
    forceRefresh = false
  ): Promise<{ id: string; url: string }[]> {
    const post = await this._postRepository.getPostById(postId, orgId);
    if (!post || post.releaseId !== 'missing') {
      return [];
    }

    const integrationProvider = this._integrationManager.getSocialIntegration(
      post.integration.providerIdentifier
    );

    if (!integrationProvider.missing) {
      return [];
    }

    const getIntegration = post.integration!;

    // A deleted channel is neither refreshed nor called
    if (getIntegration.deletedAt) {
      return [];
    }

    if (
      (dayjs(getIntegration?.tokenExpiration).isBefore(dayjs()) &&
        !integrationProvider.noRefreshBeforeCall) ||
      forceRefresh
    ) {
      const data = await this._refreshIntegrationService.refresh(
        getIntegration
      );
      if (!data) {
        return [];
      }

      const { accessToken } = data;

      if (accessToken) {
        getIntegration.token = accessToken;

        if (integrationProvider.refreshWait) {
          await timer(10000);
        }
      } else {
        await this._integrationService.disconnectChannel(orgId, getIntegration);
        return [];
      }
    }

    try {
      return await integrationProvider.missing(
        getIntegration.internalId,
        getIntegration.token
      );
    } catch (e) {
      console.log(e);
      if (e instanceof RefreshToken) {
        return this.getMissingContent(orgId, postId, true);
      }
    }

    return [];
  }

  getPostAtPublishDeadline(postId: string, orgId: string) {
    return this._postRepository.getPost(postId, false, orgId, true, true);
  }

  async getPostById(postId: string, orgId: string) {
    return this._postRepository.getPostById(postId, orgId);
  }

  async getPostTimeline(postId: string, orgId: string) {
    return this._postRepository.getPostTimeline(postId, orgId);
  }

  async updateReleaseId(orgId: string, postId: string, releaseId: string) {
    const post = await this._postRepository.getPostById(postId, orgId);

    // the URL is a bonus: connecting must not fail when it cannot be fetched
    let releaseURL: string | undefined;
    if (post?.releaseId === 'missing') {
      try {
        releaseURL = await this._integrationManager
          .getSocialIntegration(post.integration.providerIdentifier)
          .releaseUrl?.(
            post.integration.token,
            String(releaseId),
            post.integration
          );
      } catch (e) {
        console.log(e);
      }
    }

    return this._postRepository.updateReleaseId(
      postId,
      orgId,
      releaseId,
      releaseURL
    );
  }

  async resolveRelease(
    orgId: string,
    post: {
      id: string;
      releaseId: string;
      releaseURL: string;
      settings: string;
      integration: Integration;
    }
  ) {
    const integrationProvider = this._integrationManager.getSocialIntegration(
      post.integration.providerIdentifier
    );

    const resolved = await integrationProvider.resolveReleaseId?.(
      post.integration.token,
      post.releaseId,
      post.integration,
      JSON.parse(post.settings || '{}'),
      post.releaseURL
    );
    if (
      !resolved ||
      !('postId' in resolved) ||
      resolved.postId === post.releaseId
    ) {
      return {
        releaseId: post.releaseId,
        releaseURL: post.releaseURL,
        pending: !!resolved && 'pending' in resolved,
        unavailable: !!resolved && 'unavailable' in resolved,
      };
    }

    const updated = await this._postRepository.updateResolvedRelease(
      post.id,
      orgId,
      resolved.postId,
      resolved.releaseURL,
      { releaseId: post.releaseId, releaseURL: post.releaseURL }
    );
    if (!updated.count) {
      const current = await this._postRepository.getPostById(post.id, orgId);
      // The replacement receipt may itself still be resolving.
      return {
        releaseId: current?.releaseId,
        releaseURL: current?.releaseURL,
        pending: true,
        unavailable: false,
      };
    }
    return {
      releaseId: resolved.postId,
      releaseURL: resolved.releaseURL,
      pending: false,
      unavailable: false,
    };
  }

  async getReleaseURL(
    orgId: string,
    postId: string,
    forceRefresh = false
  ): Promise<{
    releaseURL: string;
    pending?: boolean;
    unavailable?: boolean;
    reconnect?: boolean;
  }> {
    const post = await this._postRepository.getPostById(postId, orgId);
    if (!post || !post.releaseURL) {
      return { releaseURL: '' };
    }

    const integrationProvider = this._integrationManager.getSocialIntegration(
      post.integration.providerIdentifier
    );

    if (!integrationProvider?.resolveReleaseId) {
      return { releaseURL: post.releaseURL };
    }

    const getIntegration = post.integration!;

    // only refreshed once the platform rejects the token, so a post that is
    // already resolved never reaches the platform
    if (forceRefresh) {
      const data = await this._refreshIntegrationService.refresh(
        getIntegration
      );
      if (!data) {
        return { releaseURL: post.releaseURL, reconnect: true };
      }

      const { accessToken } = data;

      if (accessToken) {
        getIntegration.token = accessToken;

        if (integrationProvider.refreshWait) {
          await timer(10000);
        }
      } else {
        await this._integrationService.disconnectChannel(orgId, getIntegration);
        return { releaseURL: post.releaseURL, reconnect: true };
      }
    }

    try {
      const { releaseURL, pending, unavailable } = await this.resolveRelease(
        orgId,
        post
      );
      return { releaseURL, pending, unavailable };
    } catch (e) {
      console.log(e);
      if (e instanceof RefreshToken && !forceRefresh) {
        return this.getReleaseURL(orgId, postId, true);
      }
    }

    return { releaseURL: post.releaseURL, pending: true };
  }

  async checkPostAnalytics(
    orgId: string,
    postId: string,
    date: number,
    forceRefresh = false
  ): Promise<AnalyticsData[] | { missing: true }> {
    const post = await this._postRepository.getPostById(postId, orgId);
    if (!post || !post.releaseId) {
      return [];
    }

    if (post.releaseId === 'missing') {
      return { missing: true };
    }

    const integrationProvider = this._integrationManager.getSocialIntegration(
      post.integration.providerIdentifier
    );

    if (!integrationProvider?.postAnalytics) {
      return [];
    }

    const getIntegration = post.integration!;

    // A deleted channel is neither refreshed nor called
    if (getIntegration.deletedAt) {
      return [];
    }

    if (
      (dayjs(getIntegration?.tokenExpiration).isBefore(dayjs()) &&
        !integrationProvider.noRefreshBeforeCall) ||
      forceRefresh
    ) {
      const data = await this._refreshIntegrationService.refresh(
        getIntegration
      );
      if (!data) {
        return [];
      }

      const { accessToken } = data;

      if (accessToken) {
        getIntegration.token = accessToken;

        if (integrationProvider.refreshWait) {
          await timer(10000);
        }
      } else {
        await this._integrationService.disconnectChannel(orgId, getIntegration);
        return [];
      }
    }

    try {
      const { releaseId, pending, unavailable } = await this.resolveRelease(
        orgId,
        post
      );
      if (pending || unavailable) return [];
      const cacheKey = `post-analytics:${orgId}:${post.integrationId}:${post.id}:${releaseId}:${date}`;
      const cached = await ioRedis.get(cacheKey);
      if (cached) return JSON.parse(cached);

      const loadAnalytics = this._integrationService.withPeriodTotals(
        await integrationProvider.postAnalytics(
          getIntegration.internalId,
          getIntegration.token,
          releaseId,
          date,
          getIntegration
        )
      );
      await ioRedis.set(
        cacheKey,
        JSON.stringify(loadAnalytics),
        'EX',
        !process.env.NODE_ENV || process.env.NODE_ENV === 'development'
          ? 1
          : 3600
      );
      return loadAnalytics;
    } catch (e) {
      // Retry once with a refreshed token
      if (e instanceof RefreshToken && !forceRefresh) {
        return this.checkPostAnalytics(orgId, postId, date, true);
      }
      console.log(e);
    }

    return [];
  }

  // The channel's latest published posts of the period with each one's
  // metrics, for the analytics page. Loaded one after another, so a token
  // refresh made by the first post is reused by the next ones instead of
  // racing it; each post's metrics are cached like the statistics modal's.
  async getChannelPostsAnalytics(
    orgId: string,
    integrationId: string,
    date: number
  ) {
    const days = date > 0 ? date : 7;

    // Nothing to load for a channel that can't be called or has no post metrics
    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (
      !integration ||
      integration.deletedAt ||
      integration.disabled ||
      integration.refreshNeeded ||
      !this._integrationManager.getSocialIntegration(
        integration.providerIdentifier
      )?.postAnalytics
    ) {
      return [];
    }

    const posts = await this._postRepository.getPublishedPostsByIntegration(
      orgId,
      integrationId,
      dayjs().subtract(days, 'day').toDate(),
      10
    );

    const list = [];
    for (const post of posts) {
      const analytics = await this.checkPostAnalytics(orgId, post.id, days);

      let media: { path?: string; thumbnail?: string } | undefined;
      try {
        media = JSON.parse(post.image || '[]')?.[0];
      } catch (err) {
        media = undefined;
      }

      list.push({
        id: post.id,
        // by characters, so an emoji or a styled letter is never cut in half
        content: Array.from(
          stripHtmlValidation('normal', post.content || '', true)
        )
          .slice(0, 200)
          .join(''),
        image: media?.thumbnail || media?.path || '',
        publishDate: post.publishDate,
        releaseURL: post.releaseURL,
        analytics: Array.isArray(analytics)
          ? analytics.map((metric) => ({
              label: metric.label,
              total: metric.total ?? String(metric.data?.[0]?.total ?? ''),
              ...(metric.average ? { average: true } : {}),
              ...(metric.ratio ? { ratio: true } : {}),
            }))
          : [],
      });
    }

    return list;
  }

  async getStatistics(orgId: string, id: string) {
    const getPost = await this.getPostsRecursively(id, true, orgId, true);
    const content = getPost.map((p) => p.content);
    const shortLinksTracking = await this._shortLinkService.getStatistics(
      content
    );

    return {
      clicks: shortLinksTracking,
    };
  }

  private async postingIntegration(
    org: string,
    selection: { id: string; bindingId?: string },
    user?: BrowserChannelActor
  ) {
    if (!selection?.id || typeof selection.id !== 'string') {
      throw new BadRequestException('Integration ID is required');
    }
    const integration = await this._integrationService.getIntegrationById(
      org,
      selection.id,
      user
    );
    if (
      !integration ||
      integration.deletedAt ||
      (selection.bindingId !== undefined &&
        selection.bindingId !== integration.browserBindingId)
    ) {
      throw new BadRequestException(
        (integration?.name || selection.id) +
          ': Integration is unavailable in this organization'
      );
    }
    return integration;
  }

  async mapTypeToPost(
    body: CreatePostDto,
    organization: string,
    replaceDraft: boolean = false,
    user?: BrowserChannelActor
  ): Promise<CreatePostDto> {
    if (
      !Array.isArray(body?.posts) ||
      !body.posts.every((p) => p?.integration?.id)
    ) {
      throw new BadRequestException('All posts must have an integration id');
    }

    const channels = await Promise.all(
      body.posts.map((post) =>
        this.postingIntegration(organization, post.integration, user)
      )
    );
    const mappedValues = {
      ...body,
      type: replaceDraft ? 'schedule' : body.type,
      posts: body.posts.map((post, index) => {
        const identifier = channels[index].providerIdentifier;
        const incompleteDraft =
          body.type === 'draft' &&
          (isBrowserChannel(identifier) || identifier === 'tiktok');
        return {
          ...post,
          type: replaceDraft && !incompleteDraft ? 'schedule' : body.type,
          settings: {
            ...normalizeAiDisclosure(identifier, post.settings || {}, false),
            __type: identifier,
          },
        };
      }),
    };
    const defaultException = new ValidationPipe().createExceptionFactory();
    const validationPipe = new ValidationPipe({
      exceptionFactory: (errors) => {
        const invalid = errors
          .find((error) => error.property === 'posts')
          ?.children?.find((error) =>
            isBrowserChannel(
              channels[Number(error.property)]?.providerIdentifier
            )
          );
        if (invalid) {
          return new BadRequestException(
            channels[Number(invalid.property)].name +
              ': ' +
              this.firstValidationError([invalid])
          );
        }
        return defaultException(errors);
      },
      skipMissingProperties: false,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    });

    return await validationPipe.transform(mappedValues, {
      type: 'body',
      metatype: CreatePostDto,
    });
  }

  async getPostsRecursively(
    id: string,
    includeIntegration = false,
    orgId?: string,
    isFirst?: boolean,
    publishing = false
  ): Promise<PostWithConditionals[]> {
    const post = await this._postRepository.getPost(
      id,
      includeIntegration,
      orgId,
      isFirst,
      publishing
    );

    if (!post) {
      return [];
    }

    return [
      editablePost(post, publishing),
      ...(post?.childrenPost?.length
        ? await this.getPostsRecursively(
            post?.childrenPost?.[0]?.id,
            false,
            orgId,
            false
          )
        : []),
    ];
  }

  private normalizeListedPost<T extends Record<string, any>>(row: T): T {
    const post = editablePost(row);
    if (
      !usesCanonicalAiDisclosure(post.integration?.providerIdentifier) ||
      !post.settings
    )
      return post;
    try {
      const settings = JSON.parse(post.settings);
      const normalized = normalizeStoredAiDisclosure(
        post.integration.providerIdentifier,
        settings
      );
      return normalized === settings
        ? post
        : { ...post, settings: JSON.stringify(normalized) };
    } catch {
      return post;
    }
  }

  // the card of the public preview: read only for the link saved in the post,
  // never a url its viewer chose, and cached as every view would fetch it
  async getPreviewLinkCard(post: {
    settings: string | null;
    image: string | null;
    integration?: { providerIdentifier: string } | null;
  }) {
    const provider = this._integrationManager.getSocialIntegration(
      post.integration?.providerIdentifier || ''
    );
    let settings: Record<string, any>;
    try {
      settings = JSON.parse(post.settings || '{}') || {};
    } catch {
      return null;
    }
    let images: unknown[] = [];
    try {
      const parsedImages = JSON.parse(post.image || '[]');
      images = Array.isArray(parsedImages) ? parsedImages : [];
    } catch {
      images = [];
    }
    const url = provider?.linkPreviewUrl
      ? provider.linkPreviewUrl(settings)
      : provider?.autoLinkPreview
      ? settings?.url
      : undefined;
    if (!url || typeof url !== 'string' || !isHttpUrl(url) || images.length) {
      return null;
    }

    const cached = await ioRedis.get(`link-preview:${url}`);
    if (cached !== null) {
      try {
        return sanitizeLinkPreview(JSON.parse(cached) as LinkPreview | null);
      } catch {
        return null;
      }
    }

    const preview = sanitizeLinkPreview(await fetchLinkPreview(url));
    await ioRedis.set(
      `link-preview:${url}`,
      JSON.stringify(preview),
      'EX',
      3600
    );
    return preview;
  }

  async getPosts(orgId: string, query: GetPostsDto) {
    const posts = await this._postRepository.getPosts(orgId, query);
    return posts.map((row) => this.normalizeListedPost(row));
  }

  async getPostsPage(orgId: string, query: GetPostsDto, pageSize: number) {
    const rows = (
      await this._postRepository.getPosts(
        orgId,
        query,
        !!query.includeAttachments
      )
    ).map((row) => this.normalizeListedPost(row));
    const all = !query.includeAttachments
      ? rows
      : rows.map(({ image, ...post }: any) => {
          let attachments = [];
          try {
            attachments = JSON.parse(image || '[]');
          } catch (err) {}
          return {
            ...post,
            attachments: (Array.isArray(attachments) ? attachments : [])
              .filter((a: any) => a?.path)
              .map((a: any) => ({
                ...(a.id ? { id: a.id } : {}),
                path: a.path,
                ...(a.alt ? { alt: a.alt } : {}),
                ...(a.thumbnail ? { thumbnail: a.thumbnail } : {}),
                ...(a.thumbnailTimestamp !== undefined &&
                a.thumbnailTimestamp !== null
                  ? { thumbnailTimestamp: a.thumbnailTimestamp }
                  : {}),
              })),
          };
        });
    if (query.page === undefined) {
      return { posts: all, total: all.length, hasMore: false };
    }

    const sorted = all.sort(
      (a: any, b: any) =>
        dayjs(a.publishDate).valueOf() - dayjs(b.publishDate).valueOf() ||
        a.id.localeCompare(b.id)
    );

    return {
      posts: sorted.slice(query.page * pageSize, (query.page + 1) * pageSize),
      total: all.length,
      page: query.page,
      limit: pageSize,
      hasMore: (query.page + 1) * pageSize < all.length,
    };
  }

  async getPostsMinified(orgId: string, query: GetPostsDto) {
    const posts = await this._postRepository.getPosts(orgId, query);
    return minifyPosts({
      posts: posts.map((post) => editablePost(post)),
    });
  }

  async getPostsList(orgId: string, query: GetPostsListDto) {
    return minifyPostsList(
      await this._postRepository.getPostsList(orgId, query)
    );
  }

  searchPosts(orgId: string, query: SearchPostsDto) {
    return this._postRepository.searchPosts(orgId, query);
  }

  async updateMedia(
    id: string,
    images: string | any[] | null,
    prepareTikTokPhotos: boolean,
    organizationId: string,
    publishing = false,
    onSubmittedImage?: (image: string) => void
  ) {
    const snapshot = Array.isArray(images) ? JSON.stringify(images) : images;
    const prepare = async (raw: string | null) => {
      const selected = JSON.parse(raw || '[]') || [];
      let changed = false;
      const resolved = await Promise.all(
        selected.map(async (original: any) => {
          let attachment = original;
          if (original?.id) {
            const fresh = await this._mediaService.getMediaById(
              original.id,
              organizationId
            );
            if (
              !original.path ||
              (fresh?.status === 'ready' && fresh.path !== original.path)
            ) {
              attachment = fresh && {
                ...original,
                name: fresh.name,
                path: fresh.path,
              };
              changed = true;
            }
          }
          if (!attachment?.path || !this.isAllowedMediaPath(attachment.path))
            return null;
          const local = !/^https?:\/\//.test(attachment.path);
          const url = local
            ? process.env.FRONTEND_URL +
              '/' +
              process.env.NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY +
              attachment.path
            : attachment.path;
          const path = local
            ? process.env.UPLOAD_DIRECTORY + attachment.path
            : attachment.path;
          if (prepareTikTokPhotos && !hasExtension(path, 'mp4')) {
            const jpeg = await prepareTikTokPhoto(url, true);
            if (jpeg) {
              const copy = await this.storage.uploadStream(
                Readable.from([jpeg]),
                'image/jpeg',
                'jpg',
                organizationId
              );
              changed = true;
              const stored = {
                ...attachment,
                name: copy.originalname,
                path: copy.path,
                url: copy.path,
              };
              return { stored, media: { ...stored, type: 'image' } };
            }
          }
          return {
            stored: attachment,
            media: { ...attachment, type: 'image', url, path },
          };
        })
      );
      const complete = resolved.every(Boolean);
      if (!complete && publishing) {
        throw new BadRequestException(
          'A selected attachment is no longer available'
        );
      }
      const available = resolved.filter((item) => !!item);
      return {
        // These are storage paths. The provider's media.path can instead
        // be an absolute path inside the worker.
        available,
        // Keep an unresolved selection in the editor until its owner removes
        // or replaces it. An empty path cannot be submitted for publication.
        media: resolved.map(
          (item, index) =>
            item?.media ?? {
              id: selected[index]?.id,
              path: '',
              name: selected[index]?.name,
              alt: selected[index]?.alt,
            }
        ),
        stored:
          complete && changed
            ? JSON.stringify(available.map((item) => item.stored))
            : undefined,
      };
    };

    const deliver = (result: Awaited<ReturnType<typeof prepare>>) => {
      onSubmittedImage?.(
        JSON.stringify(result.available.map(({ stored }) => invitationMedia(stored)))
      );
      return result.media;
    };
    const prepared = await prepare(snapshot);
    if (!prepared.stored) return deliver(prepared);
    const { count } = await this._postRepository.updateImages(
      id,
      prepared.stored,
      organizationId,
      snapshot
    );
    if (count) return deliver(prepared);
    const current = await this._postRepository.getImageSnapshot(
      id,
      organizationId
    );
    if (!current) {
      if (publishing) throw new NotFoundException('Post not found');
      return [];
    }
    return deliver(
      current.image === snapshot ? prepared : await prepare(current.image)
    );
  }

  // a media path that isn't a remote url is read straight from the worker's
  // disk, so it has to resolve inside UPLOAD_DIRECTORY
  private isAllowedMediaPath(path: unknown) {
    if (typeof path !== 'string' || /^https?:\/\//.test(path)) {
      return true;
    }

    // containing "http" anywhere skips the UPLOAD_DIRECTORY prefix, and the
    // providers would then read it relative to the working directory
    if (path.indexOf('http') > -1) {
      return false;
    }

    const base = resolve(String(process.env.UPLOAD_DIRECTORY));
    const filePath = resolve(process.env.UPLOAD_DIRECTORY + path);
    return filePath.startsWith(base + sep);
  }

  async getPostGroupDebugExport(orgId: string, group: string) {
    const loadAll = await this._postRepository.getPostsByGroup(orgId, group);
    const errors = await this._postRepository.getErrorsByPostIds(
      loadAll.map((p) => p.id)
    );
    const posts = this.arrangePostsByGroup(loadAll, undefined);
    const rootPost = posts[0] as any;

    return {
      type: 'draft' as const,
      shortLink: false,
      date: rootPost.publishDate.toISOString(),
      tags:
        rootPost.tags?.map((t: any) => ({
          value: t.tag.id,
          label: t.tag.name,
        })) || [],
      posts: [
        {
          integration: { id: 'REPLACE_WITH_LOCAL_INTEGRATION_ID' },
          group: rootPost.group,
          settings: normalizeStoredAiDisclosure(
            rootPost.integration?.providerIdentifier,
            JSON.parse(rootPost.settings || '{}')
          ),
          value: posts.map((post) => ({
            content: post.content,
            image: JSON.parse(post.image || '[]'),
            delay: post.delay || 0,
          })),
        },
      ],
      _debug: {
        providerIdentifier: rootPost.integration?.providerIdentifier,
        providerName: rootPost.integration?.name,
        state: rootPost.state,
        error: rootPost.error,
        errors: errors.map((e) => ({
          message: e.message,
          platform: e.platform,
          body: e.body,
          createdAt: e.createdAt,
        })),
        originalGroup: group,
        originalPublishDate: rootPost.publishDate,
        exportedAt: new Date().toISOString(),
      },
    };
  }

  async getPostsByGroup(orgId: string, group: string) {
    const loadAll = await this._postRepository.getPostsByGroup(orgId, group);
    const posts = this.arrangePostsByGroup(loadAll, undefined);
    if (!posts.length) {
      throw new NotFoundException('Post not found');
    }

    const batch = posts[0].batchId
      ? await this._postRepository.getPostsByBatch(
          orgId,
          posts[0].batchId,
          group
        )
      : [];

    // the other channels the post was created with, the editor holds one
    // post per channel, and a channel that repeats differently is its own post
    const siblings = uniqBy(
      Object.values(groupBy(batch, (post) => post.group))
        .map((batchPosts) => this.arrangePostsByGroup(batchPosts, undefined))
        .filter(
          (batchPosts) =>
            batchPosts.length &&
            batchPosts[0].integrationId !== posts[0].integrationId &&
            batchPosts[0].intervalInDays === posts[0].intervalInDays
        ),
      (batchPosts) => batchPosts[0].integrationId
    );

    return {
      ...(await this.groupForEditor(posts)),
      siblings: await Promise.all(
        siblings.map((batchPosts) => this.groupForEditor(batchPosts))
      ),
    };
  }

  // the post as the editor loads it, its channel without the tokens
  private async groupForEditor(
    posts: PostWithConditionals[],
    prepareTikTokPhotos = false
  ) {
    return {
      group: posts?.[0]?.group,
      ...(posts[0]?.browserDraftEditor && {
        draftEditor: JSON.parse(posts[0].browserDraftEditor),
      }),
      posts: await Promise.all(
        (posts || []).map(
          async ({ integration, browserDraftEditor, ...post }) => ({
            ...post,
            ...(integration
              ? {
                  integration: {
                    id: integration.id,
                    name: integration.name,
                    picture: integration.picture,
                    providerIdentifier: integration.providerIdentifier,
                    profile: integration.profile,
                  },
                }
              : {}),
            image: await this.updateMedia(
              post.id,
              post.image,
              prepareTikTokPhotos,
              post.organizationId
            ),
          })
        )
      ),
      integrationPicture: posts[0]?.integration?.picture,
      integration: posts[0].integrationId,
      // the editor keeps the automation with the channel's settings, it is
      // taken out of them again when the post is saved
      settings: {
        ...normalizeStoredAiDisclosure(
          posts[0]?.integration?.providerIdentifier,
          JSON.parse(posts[0].settings || '{}')
        ),
        ...(posts[0].automationId
          ? { automationId: posts[0].automationId }
          : {}),
      },
    };
  }

  arrangePostsByGroup(all: any, parent?: string): PostWithConditionals[] {
    const findAll = all
      .filter((p: any) =>
        !parent ? !p.parentPostId : p.parentPostId === parent
      )
      .map(({ integration, ...all }: any) => ({
        ...editablePost(all),
        ...(!parent ? { integration } : {}),
      }));

    return [
      ...findAll,
      ...(findAll.length
        ? findAll.flatMap((p: any) => this.arrangePostsByGroup(all, p.id))
        : []),
    ];
  }

  async getPost(orgId: string, id: string, prepareTikTokPhotos = false) {
    const posts = await this.getPostsRecursively(id, true, orgId, true);
    if (!posts?.[0]) {
      throw new NotFoundException('Post not found');
    }

    return this.groupForEditor(posts, prepareTikTokPhotos);
  }

  async getOldPosts(orgId: string, date: string) {
    return this._postRepository.getOldPosts(orgId, date);
  }

  public async updateTags(orgId: string, post: Post[]): Promise<Post[]> {
    const plainText = JSON.stringify(post);
    const extract = Array.from(
      plainText.match(/\(post:[a-zA-Z0-9-_]+\)/g) || []
    );
    if (!extract.length) {
      return post;
    }

    const ids = (extract || []).map((e) =>
      e.replace('(post:', '').replace(')', '')
    );
    const urls = await this._postRepository.getPostUrls(orgId, ids);
    const replaceTags = (text: string, escape = (url: string) => url) =>
      ids.reduce((acc, value) => {
        const findUrl = urls?.find?.((u) => u.id === value)?.releaseURL || '';
        return acc.replace(new RegExp(`\\(post:${value}\\)`, 'g'), () =>
          escape(findUrl.split(',')[0])
        );
      }, text);

    // the release url is whatever the platform answered, so it only goes where
    // a tag is written, the content and the settings (escaped for their json),
    // and never into the media list, which was validated before this runs
    return post.map((p) => ({
      ...p,
      content: p.content && replaceTags(p.content),
      settings:
        p.settings &&
        replaceTags(p.settings, (url) => JSON.stringify(url).slice(1, -1)),
    }));
  }

  public async checkInternalPlug(
    integration: Integration,
    orgId: string,
    id: string,
    settings: any
  ) {
    const plugs = Object.entries(settings).filter(([key]) => {
      return key.indexOf('plug-') > -1;
    });

    if (plugs.length === 0) {
      return [];
    }

    const parsePlugs = plugs.reduce((all, [key, value]) => {
      const [_, name, identifier] = key.split('--');
      all[name] = all[name] || { name };
      all[name][identifier] = value;
      return all;
    }, {} as any);

    const list: {
      name: string;
      integrations: { id: string }[];
      delay: string;
      active: boolean;
    }[] = Object.values(parsePlugs);

    return (list || []).flatMap((trigger) => {
      return (trigger?.integrations || []).flatMap((int) => ({
        type: 'internal-plug',
        post: id,
        originalIntegration: integration.id,
        integration: int.id,
        plugName: trigger.name,
        orgId: orgId,
        delay: +trigger.delay,
        information: trigger,
      }));
    });
  }

  public async checkPlugs(
    orgId: string,
    providerName: string,
    integrationId: string
  ) {
    const loadAllPlugs = this._integrationManager.getAllPlugs();
    const getPlugs = await this._integrationService.getPlugs(
      orgId,
      integrationId
    );

    const currentPlug = loadAllPlugs.find((p) => p.identifier === providerName);

    return getPlugs
      .filter((plug) => {
        return currentPlug?.plugs?.some(
          (p: any) => p.methodName === plug.plugFunction
        );
      })
      .map((plug) => {
        const runPlug = currentPlug?.plugs?.find(
          (p: any) => p.methodName === plug.plugFunction
        )!;
        return {
          type: 'global',
          plugId: plug.id,
          delay: runPlug.runEveryMilliseconds,
          totalRuns: runPlug.totalRuns,
        };
      });
  }

  async deletePost(orgId: string, group: string) {
    const post = await this._postRepository.deletePost(orgId, group);

    if (post?.id) {
      try {
        const workflows = this._temporalService.client
          .getRawClient()
          ?.workflow.list({
            query: `postId="${post.id}" AND ExecutionStatus="Running"`,
          });

        for await (const executionInfo of workflows) {
          try {
            const workflow =
              await this._temporalService.client.getWorkflowHandle(
                executionInfo.workflowId
              );
            if (
              workflow &&
              (await workflow.describe()).status.name !== 'TERMINATED'
            ) {
              await workflow.terminate();
            }
          } catch (err) {}
        }
      } catch (err) {}

      return { id: post.id };
    }

    return { error: true };
  }

  async countPostsFromDay(orgId: string, date: Date) {
    return this._postRepository.countPostsFromDay(orgId, date);
  }

  getPostByForWebhookId(id: string, integrationId: string) {
    return this._postRepository.getPostByForWebhookId(id, integrationId);
  }

  private postWorkflowOptions(
    taskQueue: string,
    postId: string,
    orgId: string
  ) {
    return {
      workflowId: `post_${postId}`,
      taskQueue: 'main',
      args: [{ taskQueue, postId, organizationId: orgId }],
      typedSearchAttributes: new TypedSearchAttributes([
        { key: postIdSearchParam, value: postId },
        { key: organizationId, value: orgId },
      ]),
    };
  }

  async startWorkflow(
    taskQueue: string,
    postId: string,
    orgId: string,
    state: State,
    browserWorkflowId?: string | null
  ) {
    if (taskQueue === 'browser') {
      if (state !== 'DRAFT' && browserWorkflowId) {
        await this._temporalService.client
          .getRawClient()
          .workflow.start('browserPostWorkflow', {
            workflowId: browserWorkflowId,
            taskQueue: 'main',
            workflowIdConflictPolicy: 'USE_EXISTING',
            args: [{ postId, organizationId: orgId }],
            typedSearchAttributes: new TypedSearchAttributes([
              { key: postIdSearchParam, value: postId },
              { key: organizationId, value: orgId },
            ]),
          });
      }
      return;
    }
    try {
      const workflows = this._temporalService.client
        .getRawClient()
        ?.workflow.list({
          query: `postId="${postId}" AND ExecutionStatus="Running"`,
        });

      for await (const executionInfo of workflows) {
        try {
          const workflow = await this._temporalService.client.getWorkflowHandle(
            executionInfo.workflowId
          );
          if (
            workflow &&
            (await workflow.describe()).status.name !== 'TERMINATED'
          ) {
            await workflow.terminate();
          }
        } catch (err) {}
      }
    } catch (err) {}

    if (state === 'DRAFT') {
      return;
    }

    try {
      await this._temporalService.client
        .getRawClient()
        ?.workflow.start('postWorkflowV113', {
          ...this.postWorkflowOptions(taskQueue, postId, orgId),
          workflowIdConflictPolicy: 'TERMINATE_EXISTING',
        });
    } catch (err) {}
  }

  /**
   * Server-side validation that used to live on the client (`checkValidity` +
   * the manage modal loop). Runs the provider's settings DTO validation, the
   * provider `checkValidity` (media rules) and the empty-content / too-long
   * character checks. Returns one result per post so the frontend can show the
   * same toasts it did before — and so `/posts` can refuse to create invalid
   * posts.
   */
  async validatePosts(
    orgId: string,
    posts: Array<{
      integration: { id: string };
      value: Array<{
        content?: string;
        image?: Array<{ path: string; thumbnail?: string }>;
      }>;
      settings?: any;
    }>,
    user?: BrowserChannelActor
  ) {
    return Promise.all(
      (posts || []).map(async (post) => {
        const integration = await this.postingIntegration(
          orgId,
          post?.integration,
          user
        );
        const browser = isBrowserChannel(integration.providerIdentifier);
        const provider = this._integrationManager.getSocialIntegration(
          integration.providerIdentifier
        );

        let additionalSettings: any[] = [];
        try {
          additionalSettings = JSON.parse(
            integration.additionalSettings || '[]'
          );
        } catch {
          additionalSettings = [];
        }

        const settings = post.settings || {};
        const media = (post.value || []).map((p) => p.image || []);

        // Settings DTO validation — mirrors the client `form.trigger()`.
        let valid = true;
        let settingsError = '';
        if (
          browser &&
          !browserTargetAllowed(
            integration.browserBinding?.provider,
            settings.noPublish,
            process.env.BROWSER_PUBLISHING_DEV_TEST_TARGETS === 'true'
          )
        ) {
          valid = false;
          settingsError =
            'Preparation without publishing requires an authorized Chrome test account';
        }
        if (provider?.dto) {
          const dtoSettings =
            integration.providerIdentifier === 'tiktok-business'
              ? { ...settings, __type: integration.providerIdentifier }
              : settings;
          const instance = plainToInstance(provider.dto, dtoSettings, {
            enableImplicitConversion: false,
          });
          const validationErrors = await validate(instance as object, {
            skipMissingProperties: false,
          });
          settingsError = this.firstValidationError(validationErrors);
          valid = validationErrors.length === 0;
        }

        const tiktokIssue =
          integration.providerIdentifier === 'tiktok'
            ? directPostIssue(
                settings,
                hasExtension(media[0]?.[0]?.path, 'mp4')
              )
            : undefined;
        if (tiktokIssue) {
          valid = false;
          settingsError = tikTokMessages[tiktokIssue];
        }

        // Provider-specific media validation (the old client `checkValidity`).
        let errors: string | true = true;
        try {
          if (browser) {
            if (media.length !== 1) {
              errors = 'A browser post supports one video or one image post';
            } else {
              const { __type, noPublish, ...options } = settings;
              await this._postRepository.browserPublishContent(
                orgId,
                integration.providerIdentifier,
                post.value[0].content || '',
                options,
                media[0]
              );
            }
          } else {
            errors = await provider.checkValidity(
              media,
              settings,
              additionalSettings
            );
          }
        } catch (err: any) {
          errors = err?.message || 'Invalid media';
        }

        const maximumCharacters = browser
          ? 100000
          : provider.maxLength(additionalSettings, settings);

        const emptyContent = (post.value || []).some((a) => {
          const strip = stripHtmlValidation('normal', a.content || '', true);
          const length = countLength(integration.providerIdentifier, strip);
          return length === 0 && (a.image || []).length === 0;
        });

        const tooLong = (post.value || []).some((a) => {
          const strip = stripHtmlValidation('normal', a.content || '', true);
          const counted = countLength(integration.providerIdentifier, strip);
          return counted > (maximumCharacters || 1000000);
        });

        return {
          id: integration.id,
          identifier: integration.providerIdentifier,
          name: integration.name,
          valid,
          settingsError,
          ...(tiktokIssue && { tiktokIssue }),
          errors,
          emptyContent,
          tooLong,
          maximumCharacters,
        };
      })
    );
  }

  // Bind only an explicit choice. Never infer an audience when a client
  // merely moves a draft, edits its media or patches another setting.
  private prepareTikTokSettings(
    channel: Integration,
    settings: DirectOptions,
    explicitChoice: boolean
  ) {
    if (settings.disclose === false) {
      settings.brand_content_toggle = false;
      settings.brand_organic_toggle = false;
    }
    if (!settings.privacy_level) delete settings.audience_for;
    else if (explicitChoice && !settings.audience_for) settings.audience_for = tikTokAccount(channel);
  }

  // Run once per save, before any post is written. The worker repeats the
  // permission and duration checks because a scheduled post can run much later.
  private async checkTikTokPost(
    channel: Integration,
    settings: DirectOptions,
    path?: string
  ) {
    if (settings.content_posting_method === 'UPLOAD') return;
    if (!path || !this.isAllowedMediaPath(path)) {
      throw new BadRequestException(channel.name + ': TikTok requires media.');
    }
    const provider = this._integrationManager.getSocialIntegration('tiktok') as TiktokProvider;
    const account = tikTokAccount(channel);
    let token = channel.disabled || channel.refreshNeeded ? '' : channel.token;
    if (token && channel.tokenExpiration && dayjs(channel.tokenExpiration).isBefore(dayjs())) {
      const refreshed = await this._refreshIntegrationService.refresh(channel);
      token = refreshed ? refreshed.accessToken : '';
    }
    const issue = !token ? 'reconnect' : await provider.validateDirectPost(
      token,
      account,
      settings,
      /^https?:\/\//.test(path) ? path : process.env.UPLOAD_DIRECTORY + path
    );
    if (issue) {
      throw new BadRequestException({
        message: channel.name + ': ' + tikTokMessages[issue],
        tiktokIssue: issue,
        integrationId: channel.id,
      });
    }
  }

  private async checkStoredTikTokPost(
    org: string,
    post: { integrationId: string; settings: string | null; image: string | null },
    user?: BrowserChannelActor
  ) {
    const channel = await this.postingIntegration(org, { id: post.integrationId }, user);
    await this.checkTikTokPost(
      channel, JSON.parse(post.settings || '{}'), JSON.parse(post.image || '[]')[0]?.path
    );
  }

  private async validateBrowserSchedules(
    orgId: string,
    posts: Parameters<PostsService['validatePosts']>[1],
    user?: BrowserChannelActor
  ) {
    if (!posts.length) return;
    for (const result of await this.validatePosts(orgId, posts, user)) {
      if (
        !result.valid ||
        result.errors !== true ||
        result.emptyContent ||
        result.tooLong
      ) {
        const reason =
          result.settingsError ||
          (typeof result.errors === 'string'
            ? result.errors
            : 'Check the browser post content');
        throw new BadRequestException(result.name + ': ' + reason);
      }
    }
  }

  /** Returns the first class-validator message (incl. nested children), or ''. */
  private firstValidationError(errors: any[]): string {
    for (const e of errors || []) {
      if (e?.constraints) {
        return Object.values(e.constraints as Record<string, string>)[0] || '';
      }
      const child = e?.children?.length
        ? this.firstValidationError(e.children)
        : '';
      if (child) {
        return child;
      }
    }
    return '';
  }

  async createPost(
    orgId: string,
    body: CreatePostDto,
    creationMethod: CreationMethod,
    keepGroup = false,
    user?: BrowserChannelActor
  ): Promise<any[]> {
    // `user` is the acting dashboard user. Omitting it is a deliberate
    // server-internal escape hatch (workflow, automation, clipping, public API
    // and an org-scoped MCP/API-key caller): those callers already resolved the
    // organization and legitimately reach every channel in it. An HTTP request
    // path must always pass the user, so an invited member never inherits the
    // workspace merchant profile channels.
    // Preflight the entire selection even for internal callers such as MCP or clipping.
    const channels = await Promise.all(
      body.posts.map((post) =>
        this.postingIntegration(orgId, post.integration, user)
      )
    );
    if (
      (body.type === 'schedule' || body.type === 'now') &&
      channels.some((channel) => isBrowserChannel(channel.providerIdentifier))
    ) {
      await this.validateBrowserSchedules(orgId, body.posts, user);
    }
    const autoLinkPreview =
      channels.some(
        (channel) =>
          this._integrationManager.getSocialIntegration(
            channel.providerIdentifier
          )?.autoLinkPreview
      ) &&
      !!(await this._organizationService.getAutoLinkPreview(orgId))
        ?.autoLinkPreview;
    for (const [index, post] of body.posts.entries()) {
      const providerIdentifier = channels[index].providerIdentifier;
      const rawSettings = (post.settings || {}) as Record<string, any>;
      const cleanSettings = normalizeAiDisclosure(providerIdentifier, rawSettings, false);
      post.settings = {
        ...cleanSettings,
        __type: providerIdentifier,
      } as typeof post.settings;

      if (providerIdentifier === 'tiktok') {
        const settings = post.settings as DirectOptions;
        this.prepareTikTokSettings(
          channels[index],
          settings,
          creationMethod !== 'WEB'
        );
        const root = post.value?.[0];
        const previous =
          body.type === 'update' && root?.id
            ? await this._postRepository.getPostById(root.id, orgId)
            : undefined;
        if (
          body.type !== 'draft' &&
          (!previous || previous.state === 'QUEUE')
        ) {
          await this.checkTikTokPost(
            channels[index],
            settings,
            root?.image?.[0]?.path
          );
        }
      }

      // an automation of another organization or platform is never attached,
      // and one that was deleted since the editor loaded the post is removed
      if (
        !commentAutomationsEnabled() &&
        (creationMethod === 'WEB' || post.automationId)
      ) {
        delete post.automationId;
      } else if (
        post.automationId &&
        !(await this._automationService.canAttach(
          orgId,
          post.automationId,
          (post.settings as any)?.__type
        ))
      ) {
        post.automationId = '';
      }
      // the posts to update can't belong to another organization, an id that
      // doesn't exist yet is a new post (the editor makes one for every post)
      const postIds = [
        ...new Set((post.value || []).map((p) => p.id).filter(Boolean)),
      ];
      if (
        postIds.length &&
        (await this._postRepository.countPostsOfOtherOrganizations(
          orgId,
          postIds
        ))
      ) {
        throw new NotFoundException(channels[index].name + ': Post not found');
      }
      const provider = this._integrationManager.getSocialIntegration(
        (post.settings as any)?.__type
      );
      const removeLinks = !!provider?.stripLinks?.(post.settings);

      // a post without media gets its first link as the link preview card,
      // unless the settings already hold a url ("" keeps it without a card)
      if (
        autoLinkPreview &&
        provider?.autoLinkPreview &&
        post.settings &&
        (post.settings as any).url === undefined &&
        !post.value?.[0]?.image?.length
      ) {
        const link = firstLink(post.value?.[0]?.content);
        if (link) {
          (post.settings as any).url = link;
        }
      }

      const messages = (post.value || []).map((p) => p.content);
      // No point shortlinking links on platforms that strip them out anyway
      const updateContent =
        !body.shortLink || removeLinks
          ? messages
          : await this._shortLinkService.convertTextToShortLinks(
              orgId,
              messages
            );

      post.value = (post.value || []).map((p, i) => ({
        ...p,
        content: removeLinks ? stripLinks(updateContent[i]) : updateContent[i],
      }));
    }

    const saved = await this._postRepository.createOrUpdatePosts(
      orgId,
      body.type === 'now' ? { ...body, date: new Date().toISOString() } : body,
      creationMethod,
      keepGroup
    );
    const postList = [];
    for (const [index, posts] of saved.entries()) {
      const post = body.posts[index];
      if (!posts?.length) {
        continue;
      }

      // the platform sends the comments only to a subscribed channel, saving a
      // post is also the moment to renew a subscription the platform dropped
      if (post.automationId) {
        this._automationService
          .subscribeIntegration(orgId, post.integration.id)
          .catch(() => {});
      }
      const existingIds = (post.value || []).map((p) => p.id).filter(Boolean);
      await this.detachStaleAnchors(
        posts.filter((p) => existingIds.includes(p.id))
      );

      if (
        body.type !== 'update' ||
        (posts[0].browserWorkflowId && posts[0].state === 'QUEUE')
      ) {
        this.startWorkflow(
          post.settings.__type.split('-')[0].toLowerCase(),
          posts[0].id,
          orgId,
          posts[0].state,
          posts[0].browserWorkflowId
        ).catch((err) => {});
      }

      Sentry.metrics.count('post_created', 1);
      postList.push({
        postId: posts[0].id,
        integration: post.integration.id,
      });
    }

    return postList;
  }

  private mergeSettingsWithAiMigration(
    providerIdentifier: string,
    existingSettings: Record<string, any>,
    incomingSettings: Record<string, any>
  ): Record<string, any> {
    return {
      ...normalizeStoredAiDisclosure(providerIdentifier, existingSettings),
      ...normalizeAiDisclosure(providerIdentifier, incomingSettings, false),
      __type: providerIdentifier,
    };
  }

  // Update ONLY the provider settings of a not-yet-published post (scheduled or
  // draft). The passed keys are merged into the existing settings; content and
  // publish date stay as they are, so the running publish workflow is left
  // untouched. Shared by the agent/MCP tool and the public API
  // PUT /posts/:id/settings so both go through one path.
  async updatePostSettings(
    orgId: string,
    postId: string,
    settings: Record<string, any>,
    user?: BrowserChannelActor
  ) {
    return this.updateUnpublishedPost(orgId, postId, { settings }, true, user);
  }

  // Same as updatePostSettings for the media of the main post: the passed list
  // replaces the existing one, an empty list removes all of it.
  async updatePostAttachments(
    orgId: string,
    postId: string,
    attachments: MediaDto[],
    user?: BrowserChannelActor
  ) {
    return this.updateUnpublishedPost(
      orgId,
      postId,
      { image: attachments },
      true,
      user
    );
  }

  private async resolveBrowserAttachments(
    orgId: string,
    attachments: MediaDto[]
  ): Promise<MediaDto[]> {
    if (!attachments.length) {
      return [];
    }
    const ids = attachments.map((a) => a.id).filter(Boolean);
    const prefix =
      process.env.FRONTEND_URL &&
      process.env.NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY
        ? `${process.env.FRONTEND_URL.replace(
            /\/$/,
            ''
          )}/${process.env.NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY.replace(
            /^\/+|\/+$/g,
            ''
          )}`
        : null;
    const pathVariants = (p: string) =>
      prefix && p.startsWith(prefix + '/') ? [p, p.slice(prefix.length)] : [p];
    const paths = [
      ...new Set(
        attachments.flatMap((a) => (a.path ? pathVariants(a.path) : []))
      ),
    ];
    const rows = await this._mediaService.findOrgMediaByIdsOrPaths(
      orgId,
      ids,
      paths
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const byPath = new Map(rows.map((r) => [r.path, r]));
    return attachments.map((a) => {
      const match =
        (a.id ? byId.get(a.id) : undefined) ||
        (a.path
          ? pathVariants(a.path)
              .map((candidate) => byPath.get(candidate))
              .find(Boolean)
          : undefined);
      if (!match) {
        throw new BadRequestException(
          'The selected media is no longer available'
        );
      }
      return {
        ...a,
        id: match.id,
        path: match.path,
      };
    });
  }

  // Move a not-yet-published post (scheduled or draft) to a new date, like
  // dragging it on the calendar: content, settings and state stay, a scheduled
  // post restarts its workflow for the new date and a draft stays a draft.
  // The date is the local time in the timezone, UTC when none is passed.
  async updatePostDate(
    orgId: string,
    postId: string,
    date: string,
    timezone?: string,
    assertScheduleAllowed?: () => Promise<void>,
    user?: BrowserChannelActor
  ): Promise<{ postId: string; publishDate: string }> {
    const [root] = await this.getUnpublishedPost(orgId, postId);

    let newDate = dayjs.utc(date);
    if (!newDate.isValid()) {
      throw new BadRequestException('Invalid date');
    }

    if (timezone) {
      // the local time in the timezone, so it can't carry an offset of its own
      if (
        !/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(date)
      ) {
        throw new BadRequestException(
          'Pass the date as YYYY-MM-DDTHH:mm:ss without an offset (Z or +hh:mm) when you pass a timezone, it is the local time in that timezone'
        );
      }

      try {
        newDate = dayjs.tz(date, timezone);
      } catch (err) {
        throw new BadRequestException('Invalid timezone');
      }
    }

    if (!newDate.isAfter(dayjs.utc())) {
      throw new BadRequestException(
        'The new date already passed, pass a date in the future'
      );
    }

    await this.changeDate(
      orgId,
      root.id,
      newDate.toISOString(),
      'update',
      false,
      assertScheduleAllowed,
      undefined,
      user
    );

    return {
      postId: root.id,
      publishDate: newDate.utc().format('YYYY-MM-DDTHH:mm:ss'),
    };
  }

  // Ordered as post -> comments, root includes integration and tags.
  private async getUnpublishedPost(orgId: string, postId: string) {
    const ordered = await this.getPostsRecursively(postId, true, orgId, true);

    const [root] = ordered;
    if (!root) {
      throw new NotFoundException('Post not found');
    }

    if (root.parentPostId) {
      throw new BadRequestException(
        'This id belongs to a comment, pass the id of the main post'
      );
    }

    if (root.state !== 'QUEUE' && root.state !== 'DRAFT') {
      throw new BadRequestException(
        'Only scheduled posts that were not published yet (or drafts) can be updated'
      );
    }

    return ordered;
  }

  private async updateUnpublishedPost(
    orgId: string,
    postId: string,
    changes: { settings?: Record<string, any>; image?: MediaDto[] },
    retryOnConflict = true,
    user?: BrowserChannelActor
  ): Promise<{ postId: string; publishDate: string }> {
    const ordered = await this.getUnpublishedPost(orgId, postId);
    const [root] = ordered;

    const integration = (root as any).integration;
    const browser = isBrowserChannel(integration.providerIdentifier);
    if (browser) {
      await this.postingIntegration(orgId, { id: integration.id }, user);
    }
    if (
      !browser &&
      root.state === 'QUEUE' &&
      dayjs.utc(root.publishDate).isBefore(dayjs.utc())
    ) {
      throw new BadRequestException(
        'The publish time of this post already passed, it cannot be updated'
      );
    }

    // Drafts may be incomplete, but a new Page ID must arrive as a string to preserve its digits.
    const locationId = changes.settings?.location?.id;
    if (
      root.state === 'DRAFT' &&
      locationId !== undefined &&
      typeof locationId !== 'string' &&
      (integration.providerIdentifier === 'instagram' ||
        integration.providerIdentifier === 'instagram-standalone' ||
 integration.providerIdentifier === 'facebook')
    ) {
      throw new BadRequestException('location.id must be a string');
    }

    // Same for collaborator Page IDs: large numeric IDs keep every digit only as strings.
    const collaboratorIndex = Array.isArray(changes.settings?.collaborators)
      ? changes.settings.collaborators.findIndex(
        (collaborator: any) =>
          collaborator?.id !== undefined &&
          typeof collaborator.id !== 'string'
      )
      : -1;
    if (
      root.state === 'DRAFT' &&
      collaboratorIndex > -1 &&
      integration.providerIdentifier === 'facebook'
    ) {
      throw new BadRequestException(
        `collaborators.${collaboratorIndex}.id must be a string`
      );
    }

    let existingSettings: Record<string, any>;
    try {
      existingSettings = JSON.parse(root.settings || '{}');
    } catch (err) {
      existingSettings = {};
    }

    // Merge: only the passed keys change, everything else stays.
    const mergedSettings = this.mergeSettingsWithAiMigration(
      integration.providerIdentifier,
      existingSettings,
      changes.settings || {}
    );

    const tikTokChannel =
      integration.providerIdentifier === 'tiktok'
        ? await this.postingIntegration(orgId, { id: integration.id }, user)
        : undefined;
    if (tikTokChannel) {
      // An old editor enabled comments by default. A privacy-only PATCH
      // cannot establish consent for any of those legacy interactions.
      if (existingSettings.audience_for !== tikTokAccount(tikTokChannel)) {
        delete mergedSettings.audience_for;
        for (const field of ['comment', 'duet', 'stitch'] as const) {
          mergedSettings[field] = changes.settings?.[field] ?? false;
        }
      }
      this.prepareTikTokSettings(
        tikTokChannel,
        mergedSettings,
        !!changes.settings?.privacy_level
      );
    }

    const resolvedImage =
      browser && changes.image
        ? await this.resolveBrowserAttachments(orgId, changes.image)
        : changes.image;

    // Keep the existing content/ids so the posts are updated in place (the
    // workflow identity is preserved) - only the passed changes differ.
    const value = ordered.map((p) => {
      let image = [];
      try {
        image = JSON.parse(p.image || '[]');
      } catch (err) {}
      return {
        id: p.id,
        content: p.content,
        delay: p.delay || 0,
        image: p.id === root.id && resolvedImage ? resolvedImage : image,
      };
    });

    // Same server-side validation as the dashboard / public create route.
    const [validation] = await this.validatePosts(
      orgId,
      [
        {
          integration: { id: integration.id },
          settings: mergedSettings,
          value: value.map((p) => ({ content: p.content, image: p.image })),
        },
      ],
      user
    );

    if (
      validation.emptyContent &&
      !(
        root.state === 'DRAFT' &&
        isBrowserChannel(integration.providerIdentifier)
      )
    ) {
      throw new BadRequestException(
        `${validation.name}: Your post should have at least one character or one image.`
      );
    }

    if (root.state !== 'DRAFT') {
      if (!validation.valid) {
        throw new BadRequestException(
          `${validation.name}: ${
            validation.settingsError || 'Please fix your settings'
          }`
        );
      }

      if (validation.errors !== true) {
        throw new BadRequestException(
          `${validation.name}: ${validation.errors}`
        );
      }

      if (validation.tooLong) {
        throw new BadRequestException(
          `${validation.name}: The maximum characters is ${validation.maximumCharacters}`
        );
      }
    }

    if (root.state !== 'DRAFT' && tikTokChannel) {
      await this.checkTikTokPost(
        tikTokChannel,
        mergedSettings,
        value[0]?.image?.[0]?.path
      );
    }
    const updated = await this._postRepository.updateUnpublishedPost(
      orgId,
      root,
      mergedSettings,
      resolvedImage
    );
    if (!updated) {
      if (retryOnConflict) {
        return this.updateUnpublishedPost(orgId, postId, changes, false, user);
      }
      throw new ConflictException('Post changed while updating');
    }
    return { postId: root.id, publishDate: root.publishDate.toISOString() };
  }

  async separatePosts(content: string, len: number) {
    return this._openaiService.separatePosts(content, len);
  }

  async changeState(
    id: string,
    state: State,
    err?: any,
    body?: any,
    expected?: PublicationAttempt
  ) {
    return this._postRepository.changeState(id, state, err, body, expected);
  }

  async changePostStatus(
    orgId: string,
    id: string,
    status: 'draft' | 'schedule',
    user?: BrowserChannelActor
  ) {
    const getPostById = await this._postRepository.getPostById(id, orgId);
    if (!getPostById) {
      throw new BadRequestException('Post not found');
    }

    const browser = isBrowserChannel(getPostById.integration.providerIdentifier);
    if (browser) {
      await this.postingIntegration(
        orgId,
        { id: getPostById.integrationId },
        user
      );
    }

    if (
      status === 'schedule' &&
      getPostById.integration.providerIdentifier === 'tiktok'
    ) {
      await this.checkStoredTikTokPost(orgId, getPostById, user);
    }
    if (status === 'schedule' && browser) {
      const rows = await this.getPostsRecursively(id, false, orgId, true);
      await this.validateBrowserSchedules(
        orgId,
        [
          {
            integration: { id: getPostById.integrationId },
            settings: JSON.parse(getPostById.settings || '{}'),
            value: rows.map((row) => ({
              content: row.content,
              image: JSON.parse(row.image || '[]'),
            })),
          },
        ],
        user
      );
    }
    const state: State = status === 'draft' ? 'DRAFT' : 'QUEUE';
    const scheduled = await this._postRepository.changeScheduledState(
      id,
      orgId,
      state,
      isBrowserChannel(getPostById.integration.providerIdentifier)
    );

    try {
      await this.startWorkflow(
        getPostById.integration.providerIdentifier.split('-')[0].toLowerCase(),
        getPostById.id,
        orgId,
        state,
        scheduled.browserWorkflowId
      );
    } catch (err) {}

    return { id, state };
  }

  async changeDate(
    orgId: string,
    id: string,
    date: string,
    action: 'schedule' | 'update' = 'schedule',
    republish = false,
    assertScheduleAllowed?: () => Promise<void>,
    workflowId?: string,
    user?: BrowserChannelActor
  ) {
    const getPostById = await this._postRepository.getPostById(id, orgId);
    if (!getPostById) {
      throw new NotFoundException('Post not found');
    }

    const browser = isBrowserChannel(
      getPostById.integration.providerIdentifier
    );
    const isPublishedCalendarUpdate =
      action === 'update' &&
      (getPostById.state === 'PUBLISHED' ||
        Boolean(workflowId && workflowId !== getPostById.browserWorkflowId));
    if (
      getPostById.integration.providerIdentifier === 'tiktok' &&
      getPostById.state !== 'DRAFT' &&
      (action === 'schedule' || getPostById.state === 'QUEUE')
    ) {
      await this.checkStoredTikTokPost(orgId, getPostById, user);
    }
    if (browser && !isPublishedCalendarUpdate) {
      await this.postingIntegration(
        orgId,
        { id: getPostById.integrationId },
        user
      );
    }
    const assertBrowserPostingAllowed = async () => {
      if (browser) {
        await this.postingIntegration(
          orgId,
          { id: getPostById.integrationId },
          user
        );
      }
      await assertScheduleAllowed?.();
    };
    // schedule: Set status to QUEUE and change date (reschedule the post)
    // update: Just change the date without changing the status
    const { post: newDate, startWorkflow } =
      await this._postRepository.changeDate(
        orgId,
        id,
        date,
        getPostById.state === 'DRAFT',
        action,
        republish,
        assertBrowserPostingAllowed,
        workflowId
      );

    if (startWorkflow) {
      const taskQueue = getPostById.integration.providerIdentifier
        .split('-')[0]
        .toLowerCase();
      if (!browser && action === 'update') {
        // Only the initial timer consumes this signal. A provider activity
        // already in progress keeps its run and writes its own receipt.
        try {
          await this._temporalService.client
            .getRawClient()
            .workflow.signalWithStart('postWorkflowV113', {
              ...this.postWorkflowOptions(taskQueue, id, orgId),
              signal: 'postScheduleChanged',
              signalArgs: [],
              workflowIdConflictPolicy: 'USE_EXISTING',
              workflowIdReusePolicy: 'ALLOW_DUPLICATE_FAILED_ONLY',
            });
        } catch (error) {
          if (!(error instanceof WorkflowExecutionAlreadyStartedError))
            throw error;
        }
      } else {
        try {
          await this.startWorkflow(
            taskQueue,
            id,
            orgId,
            newDate.state,
            newDate.browserWorkflowId
          );
        } catch (err) {}
      }
    }

    return editablePost(newDate);
  }

  async generatePostsDraft(orgId: string, body: CreateGeneratedPostsDto) {
    const getAllIntegrations = (
      await this._integrationService.getIntegrationsList(orgId)
    ).filter((f) => !f.disabled && f.providerIdentifier !== 'reddit');

    // const posts = chunk(body.posts, getAllIntegrations.length);
    const allDates = dayjs()
      .isoWeek(body.week)
      .year(body.year)
      .startOf('isoWeek');

    const dates = [...new Array(7)].map((_, i) => {
      return allDates.add(i, 'day').format('YYYY-MM-DD');
    });

    const findTime = (): string => {
      const totalMinutes = Math.floor(Math.random() * 144) * 10;

      // Convert total minutes to hours and minutes
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;

      // Format hours and minutes to always be two digits
      const formattedHours = hours.toString().padStart(2, '0');
      const formattedMinutes = minutes.toString().padStart(2, '0');
      const randomDate =
        shuffle(dates)[0] + 'T' + `${formattedHours}:${formattedMinutes}:00`;

      if (dayjs(randomDate).isBefore(dayjs())) {
        return findTime();
      }

      return randomDate;
    };

    for (const integration of getAllIntegrations) {
      for (const toPost of body.posts) {
        const group = makeId(10);
        const randomDate = findTime();

        await this.createPost(
          orgId,
          {
            type: 'draft',
            date: randomDate,
            order: '',
            shortLink: false,
            tags: [],
            posts: [
              {
                group,
                integration: {
                  id: integration.id,
                },
                settings: {
                  __type: integration.providerIdentifier as any,
                  title: '',
                  tags: [],
                  subreddit: [],
                },
                value: [
                  ...toPost.list.map((l) => ({
                    id: '',
                    content: l.post,
                    delay: 0,
                    image: [],
                  })),
                  {
                    id: '',
                    delay: 0,
                    content: `Check out the full story here:\n${
                      body.postId || body.url
                    }`,
                    image: [],
                  },
                ],
              },
            ],
          },
          'WEB'
        );
      }
    }
  }

  findAllExistingCategories() {
    return this._postRepository.findAllExistingCategories();
  }

  findAllExistingTopicsOfCategory(category: string) {
    return this._postRepository.findAllExistingTopicsOfCategory(category);
  }

  findPopularPosts(category: string, topic?: string) {
    return this._postRepository.findPopularPosts(category, topic);
  }

  async findFreeDateTime(orgId: string, integrationId?: string) {
    const findTimes = await this._integrationService.findFreeDateTime(
      orgId,
      integrationId
    );
    return this.findFreeDateTimeRecursive(
      orgId,
      findTimes.length ? findTimes : [120, 400, 700],
      dayjs.utc().startOf('day'),
      0
    );
  }

  async createPopularPosts(post: {
    category: string;
    topic: string;
    content: string;
    hook: string;
  }) {
    return this._postRepository.createPopularPosts(post);
  }

  private async findFreeDateTimeRecursive(
    orgId: string,
    times: number[],
    date: dayjs.Dayjs,
    daysChecked: number
  ): Promise<string> {
    // stop searching after a year so an empty times list can never recurse forever
    if (daysChecked > 365) {
      return date
        .clone()
        .add(times[0] || 0, 'minutes')
        .format('YYYY-MM-DDTHH:mm:00');
    }

    const list = await this._postRepository.getPostsCountsByDates(
      orgId,
      times,
      date
    );

    if (!list.length) {
      return this.findFreeDateTimeRecursive(
        orgId,
        times,
        date.add(1, 'day'),
        daysChecked + 1
      );
    }

    const num = list.reduce<null | number>((prev, curr) => {
      if (prev === null || prev > curr) {
        return curr;
      }
      return prev;
    }, null) as number;

    return date.clone().add(num, 'minutes').format('YYYY-MM-DDTHH:mm:00');
  }

  async getComments(previewId: string) {
    const posts = await this.getPostsRecursively(previewId, false);
    const comments = await this._postRepository.getCommentsForPosts(
      posts.map((p) => p.id)
    );

    return comments.map((comment) => ({
      id: comment.id,
      postId: comment.postId,
      parentId: comment.parentId,
      content: comment.content,
      anchorStart: comment.anchorStart,
      anchorEnd: comment.anchorEnd,
      anchorQuote: comment.anchorQuote,
      resolvedAt: comment.resolvedAt,
      createdAt: comment.createdAt,
      name: comment.userId
        ? [comment.user?.name, comment.user?.lastName]
            .filter(Boolean)
            .join(' ')
            .trim() || null
        : comment.displayName,
    }));
  }

  async createPublicComment(
    previewId: string,
    body: CreatePublicCommentDto,
    userId: string | null,
    ip: string,
    orgId?: string
  ) {
    const posts = await this.getPostsRecursively(previewId, false, orgId);
    if (!posts.length) {
      throw new NotFoundException('Post not found');
    }

    let post = body.postId ? posts.find((p) => p.id === body.postId) : posts[0];
    if (!post) {
      throw new BadRequestException('Post does not belong to this preview');
    }

    if (!userId) {
      if (!body.displayName?.trim()) {
        throw new BadRequestException('Name is required');
      }
      await this.verifyRecaptcha(body.recaptchaToken, ip);
    }

    const hasStart = typeof body.anchorStart === 'number';
    const hasEnd = typeof body.anchorEnd === 'number';
    if (hasStart !== hasEnd) {
      throw new BadRequestException('Both anchor offsets are required');
    }

    if (body.parentId) {
      const parent = await this._postRepository.getCommentById(body.parentId);
      if (!parent || !posts.some((p) => p.id === parent.postId)) {
        throw new BadRequestException('Parent comment not found');
      }
      if (parent.parentId) {
        throw new BadRequestException(
          'Replies can only be added to a root comment'
        );
      }
      if (hasStart || body.anchorQuote) {
        throw new BadRequestException('Replies cannot be anchored');
      }
      post = posts.find((p) => p.id === parent.postId)!;
    }

    if (hasStart) {
      const plainText = postContentPlainText(post.content);
      if (
        body.anchorStart! < 0 ||
        body.anchorStart! >= body.anchorEnd! ||
        body.anchorEnd! > plainText.length
      ) {
        throw new BadRequestException('Anchor is out of range');
      }
      if (
        body.anchorQuote !== plainText.slice(body.anchorStart!, body.anchorEnd!)
      ) {
        throw new BadRequestException('Anchor does not match the post text');
      }
    }

    return this._postRepository.createComment(
      post.organizationId,
      userId,
      post.id,
      body.content,
      {
        displayName: userId ? undefined : body.displayName!.trim(),
        parentId: body.parentId,
        anchorStart: hasStart ? body.anchorStart : undefined,
        anchorEnd: hasStart ? body.anchorEnd : undefined,
        anchorQuote: hasStart ? body.anchorQuote : undefined,
      }
    );
  }

  private async verifyRecaptcha(token: string | undefined, ip: string) {
    if (!process.env.RECAPTCHA_SECRET_KEY) {
      return;
    }

    if (!token) {
      throw new BadRequestException('Captcha verification failed');
    }

    const result = await (
      await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret: process.env.RECAPTCHA_SECRET_KEY,
          response: token,
          remoteip: ip,
        }),
      })
    ).json();

    if (!result?.success) {
      throw new BadRequestException('Captcha verification failed');
    }
  }

  async resolveComment(orgId: string, commentId: string, resolved: boolean) {
    const comment = await this._postRepository.getCommentById(commentId);
    if (!comment || comment.post.organizationId !== orgId) {
      throw new NotFoundException('Comment not found');
    }
    if (comment.parentId) {
      throw new BadRequestException('Only root comments can be resolved');
    }

    return this._postRepository.setCommentResolved(
      commentId,
      resolved ? new Date() : null
    );
  }

  // A comment anchored to a span of text keeps its quote but loses the
  // highlight once the span no longer reads the same on the new content.
  async detachStaleAnchors(posts: { id: string; content: string }[]) {
    for (const post of posts) {
      const anchored = await this._postRepository.getAnchoredCommentsForPost(
        post.id
      );
      if (!anchored.length) {
        continue;
      }

      const plainText = postContentPlainText(post.content);
      const stale = anchored
        .filter(
          (c) => c.anchorQuote !== plainText.slice(c.anchorStart!, c.anchorEnd!)
        )
        .map((c) => c.id);

      if (stale.length) {
        await this._postRepository.detachAnchorsForPost(post.id, stale);
      }
    }
  }

  getTags(orgId: string) {
    return this._postRepository.getTags(orgId);
  }

  createTag(orgId: string, body: CreateTagDto) {
    return this._postRepository.createTag(orgId, body);
  }

  editTag(id: string, orgId: string, body: CreateTagDto) {
    return this._postRepository.editTag(id, orgId, body);
  }

  deleteTag(id: string, orgId: string) {
    return this._postRepository.deleteTag(id, orgId);
  }
}
