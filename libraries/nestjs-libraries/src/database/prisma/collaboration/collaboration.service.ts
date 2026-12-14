import {
  CollaborationObjectUnavailable,
  InstagramQuotaError,
} from '@gitroom/nestjs-libraries/integrations/social/meta.collaboration';
import type { Integration } from '@prisma/client';
import {
  Disconnect,
  RefreshToken,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { PostsRepository } from '../posts/posts.repository';
import {
  type SentInvitationFilters,
  type CollaborationPlatform,
  sentInvitation,
  sentCursor,
  readSentCursor,
  readSentFilters,
  foldCaption,
  liveCollaborators,
  unqueryableCollaborators,
} from './sent-invitations';
import type {
  CollaborationDecision,
  CollaborationPage,
  SentInvitation,
  SentInvitationDetail,
} from '@gitroom/helpers/utils/collaboration';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';

@Injectable()
export class CollaborationService {
  constructor(
    private readonly integrations: IntegrationService,
    private readonly providers: IntegrationManager,
    private readonly posts: PostsRepository
  ) {}

  private async instagram(orgId: string, id: string) {
    const { channel, provider } = await this.channel(orgId, id);
    if (!(provider instanceof InstagramProvider)) throw new NotFoundException();
    this.requireConnected(channel);
    return { channel, provider };
  }

  private async channel(orgId: string, id: string) {
    const channel = await this.integrations.getIntegrationById(orgId, id);
    const provider = this.providers.getSocialIntegration(
      channel?.providerIdentifier
    );
    if (
      !(
        provider instanceof InstagramProvider ||
        provider instanceof FacebookProvider
      ) ||
      channel.type !== 'social' ||
      channel.deletedAt ||
      channel.browserBindingId ||
      channel.disabled ||
      !channel.token ||
      !channel.internalId ||
      this.integrations.needsPageSelection(channel, provider)
    )
      throw new NotFoundException();
    return { channel, provider };
  }

  private requireConnected(channel: Integration) {
    if (channel.refreshNeeded) throw new ConflictException('Reconnect channel');
  }

  private async fromMeta<T>(
    channel: Integration,
    operation: Promise<T>,
    language = 'en'
  ): Promise<T> {
    try {
      return await operation;
    } catch (error) {
      if (error instanceof CollaborationObjectUnavailable)
        throw new NotFoundException();
      if (error instanceof InstagramQuotaError) {
        throw new HttpException(
          'Instagram quota exceeded',
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
      if (error instanceof RefreshToken || error instanceof Disconnect) {
        // Both Meta providers require interactive reconnect (their refreshToken
        // methods return no credentials). Never replay a decision.
        await this.integrations.requireReconnect(channel, language);
        throw new ConflictException('Reconnect channel');
      }
      throw new BadGatewayException();
    }
  }

  async accepted(
    orgId: string,
    id: string,
    cursor?: string,
    language?: string
  ) {
    const { channel, provider } = await this.instagram(orgId, id);
    return this.fromMeta(
      channel,
      provider.acceptedInvitations(channel, cursor),
      language
    );
  }

  async pending(orgId: string, id: string, cursor?: string, language?: string) {
    const { channel, provider } = await this.instagram(orgId, id);
    return this.fromMeta(
      channel,
      provider.pendingInvitations(channel, cursor),
      language
    );
  }

  async respond(
    orgId: string,
    id: string,
    decision: CollaborationDecision,
    language?: string
  ) {
    if (
      typeof decision?.postId !== 'string' ||
      !/^\d+$/.test(decision.postId) ||
      typeof decision.accept !== 'boolean' ||
      Object.keys(decision).length !== 2
    )
      throw new BadRequestException();
    const { channel, provider } = await this.instagram(orgId, id);
    return this.fromMeta(
      channel,
      provider.respondToInvitation(channel, decision.postId, decision.accept),
      language
    );
  }

  // A repeated platform ID can have newer, stale local candidates. Browse
  // and detail both walk past them before presenting or looking up a release.
  private async *eligiblePosts(
    orgId: string,
    id: string,
    platform: CollaborationPlatform,
    { after, ...filters }: Parameters<PostsRepository['sentInvitationPosts']>[3]
  ) {
    let batch = 100;
    for (;;) {
      const posts = await this.posts.sentInvitationPosts(orgId, id, batch, {
        after,
        ...filters,
      });
      for (const post of posts) {
        const row = sentInvitation(post, platform);
        if (
          row &&
          (!filters.keywords ||
            foldCaption(row.caption).includes(filters.keywords))
        )
          yield { post, row };
      }
      if (posts.length < batch) return;
      after = posts[posts.length - 1];
      // A sparse search can have many encoded references. Bound round trips.
      batch = 1000;
    }
  }

  async sent(
    orgId: string,
    id: string,
    cursor?: string,
    filters: SentInvitationFilters = {}
  ): Promise<CollaborationPage<SentInvitation>> {
    const { channel, provider } = await this.channel(orgId, id);
    this.requireConnected(channel);
    const posts = this.eligiblePosts(orgId, id, provider.identifier, {
      ...readSentFilters(filters),
      after: cursor ? readSentCursor(cursor) : undefined,
    });
    const limit = 20;
    const rows: SentInvitation[] = [];
    let next: string | null = null;
    for await (const { post, row } of posts) {
      if (rows.length === limit) return { rows, hasMore: true, cursor: next };
      rows.push(row);
      if (rows.length === limit) next = sentCursor(post);
    }
    return { rows, hasMore: false, cursor: null };
  }

  async sentDetail(
    orgId: string,
    id: string,
    postId: string,
    language?: string
  ): Promise<SentInvitationDetail> {
    const { channel, provider } = await this.channel(orgId, id);
    this.requireConnected(channel);
    if (typeof postId !== 'string' || !/^\d+(_\d+)?$/.test(postId))
      throw new BadRequestException();
    const posts = this.eligiblePosts(orgId, id, provider.identifier, {
      postId,
    });
    for await (const { post, row } of posts) {
      if (provider.identifier === 'facebook' && row.mediaType !== 'REEL')
        return unqueryableCollaborators(post);
      const data = await this.fromMeta(
        channel,
        provider.sentCollaborators(channel, post.releaseId),
        language
      );
      return liveCollaborators(data, post, provider.identifier);
    }
    throw new NotFoundException();
  }
}
