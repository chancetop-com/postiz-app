import { PrivateReplyService } from './social-comments/private-reply.service';
import { SocialMentionRepository } from './social-comments/social-mention.repository';
import { SocialMentionService } from './social-comments/social-mention.service';
import { SocialCommentImportRepository } from './social-comments/social-comment-import.repository';
import { SocialCommentImportService } from './social-comments/social-comment-import.service';
import { CommentEvents } from './social-comments/comment.events';
import { SocialCommentRepository } from './social-comments/social-comment.repository';
import { SocialCommentService } from './social-comments/social-comment.service';
import { TemplateService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/template.service';
import { ManualReplyService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/manual.reply.service';
import { DirectMessageMediaDispatch } from './direct-messages/media.dispatch';
import { DirectMessageMediaRepository } from './direct-messages/media.repository';
import { DirectMessageDeletionService } from './direct-messages/deletion.service';
import { DirectMessageMediaService } from './direct-messages/media.service';
import { DirectMessageDeletionRepository } from './direct-messages/deletion.repository';
import { DirectMessageSyncService } from './direct-messages/sync.service';
import { DirectMessageService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/direct-message.service';
import { DirectMessageRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/direct-message.repository';
import { BrowserOccurrenceRepository } from './browser-publishing/browser-occurrence.repository';
import { BrowserPublishingService } from './browser-publishing/browser-publishing.service';
import { BrowserPublishingRepository } from './browser-publishing/browser-publishing.repository';
import { Global, Module } from '@nestjs/common';
import { PrismaRepository, PrismaService, PrismaTransaction } from './prisma.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { SubscriptionRepository } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.repository';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { StripeService } from '@gitroom/nestjs-libraries/services/stripe.service';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { PaymentProviderManager } from '@gitroom/nestjs-libraries/services/payment/payment.provider.manager';
import { RevenueCatProvider } from '@gitroom/nestjs-libraries/services/payment/providers/revenuecat.provider';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { AttributionProviderManager } from '@gitroom/nestjs-libraries/services/attribution/attribution.provider.manager';
import { LeadJourneyProvider } from '@gitroom/nestjs-libraries/services/attribution/providers/leadjourney.provider';
import { ExtractContentService } from '@gitroom/nestjs-libraries/openai/extract.content.service';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
import { DeepgramService } from '@gitroom/nestjs-libraries/deepgram/deepgram.service';
import { ClippingService } from '@gitroom/nestjs-libraries/database/prisma/clipping/clipping.service';
import { ClippingRepository } from '@gitroom/nestjs-libraries/database/prisma/clipping/clipping.repository';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { AutomationRepository } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import { AgenciesService } from '@gitroom/nestjs-libraries/database/prisma/agencies/agencies.service';
import { AgenciesRepository } from '@gitroom/nestjs-libraries/database/prisma/agencies/agencies.repository';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { PixelProviderManager } from '@gitroom/nestjs-libraries/track/pixel.provider.manager';
import { FacebookPixelProvider } from '@gitroom/nestjs-libraries/track/providers/facebook.pixel.provider';
import { XPixelProvider } from '@gitroom/nestjs-libraries/track/providers/x.pixel.provider';
import { LinkedInPixelProvider } from '@gitroom/nestjs-libraries/track/providers/linkedin.pixel.provider';
import { ShortLinkService } from '@gitroom/nestjs-libraries/short-linking/short.link.service';
import { WebhooksRepository } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.repository';
import { WebhooksService } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service';
import { SignatureRepository } from '@gitroom/nestjs-libraries/database/prisma/signatures/signature.repository';
import { SignatureService } from '@gitroom/nestjs-libraries/database/prisma/signatures/signature.service';
import { AutopostRepository } from '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.repository';
import { AutopostService } from '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.service';
import { SetsService } from '@gitroom/nestjs-libraries/database/prisma/sets/sets.service';
import { SetsRepository } from '@gitroom/nestjs-libraries/database/prisma/sets/sets.repository';
import { ThirdPartyRepository } from '@gitroom/nestjs-libraries/database/prisma/third-party/third-party.repository';
import { ThirdPartyService } from '@gitroom/nestjs-libraries/database/prisma/third-party/third-party.service';
import { VideoManager } from '@gitroom/nestjs-libraries/videos/video.manager';
import { FalService } from '@gitroom/nestjs-libraries/openai/fal.service';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { OAuthRepository } from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.repository';
import { OAuthService } from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service';
import { AnnouncementsRepository } from '@gitroom/nestjs-libraries/database/prisma/announcements/announcements.repository';
import { AnnouncementsService } from '@gitroom/nestjs-libraries/database/prisma/announcements/announcements.service';
import { ErrorsRepository } from '@gitroom/nestjs-libraries/database/prisma/errors/errors.repository';
import { ErrorsService } from '@gitroom/nestjs-libraries/database/prisma/errors/errors.service';
import { AdminStatsRepository } from '@gitroom/nestjs-libraries/database/prisma/admin-stats/admin-stats.repository';
import { AdminStatsService } from '@gitroom/nestjs-libraries/database/prisma/admin-stats/admin-stats.service';
import { MerchantCatalogRepository } from './merchant-catalog/merchant-catalog.repository';
import { MerchantCatalogService } from './merchant-catalog/merchant-catalog.service';

@Global()
@Module({
  imports: [],
  controllers: [],
  providers: [
    BrowserPublishingService,
    BrowserPublishingRepository,
    BrowserOccurrenceRepository,
    PrismaService,
    PrismaRepository,
    PrismaTransaction,
    UsersService,
    UsersRepository,
    OrganizationService,
    OrganizationRepository,
    SubscriptionService,
    SubscriptionRepository,
    NotificationService,
    NotificationsRepository,
    WebhooksRepository,
    WebhooksService,
    IntegrationService,
    IntegrationRepository,
    ConnectLinkRepository,
    PostsService,
    PostsRepository,
    StripeService,
    PaymentService,
    PaymentProviderManager,
    RevenueCatProvider,
    AttributionService,
    AttributionProviderManager,
    LeadJourneyProvider,
    SignatureRepository,
    AutopostRepository,
    AutopostService,
    SignatureService,
    MediaService,
    MediaRepository,
    AgenciesService,
    AgenciesRepository,
    IntegrationManager,
    RefreshIntegrationService,
    ExtractContentService,
    OpenaiService,
    DeepgramService,
    ClippingService,
    ClippingRepository,
    DirectMessageSyncService,
    DirectMessageService,
    TemplateService,
    ManualReplyService,
    DirectMessageRepository,
    DirectMessageMediaDispatch,
    DirectMessageMediaRepository,
    DirectMessageDeletionService,
    DirectMessageMediaService,
    DirectMessageDeletionRepository,
    CommentEvents,
    SocialCommentImportRepository,
    SocialCommentImportService,
    SocialMentionRepository,
    SocialMentionService,
    PrivateReplyService,
    SocialCommentService,
    SocialCommentRepository,
    AutomationService,
    AutomationRepository,
    FalService,
    EmailService,
    EncryptionService,
    TrackService,
    PixelProviderManager,
    FacebookPixelProvider,
    XPixelProvider,
    LinkedInPixelProvider,
    ShortLinkService,
    SetsService,
    SetsRepository,
    ThirdPartyRepository,
    ThirdPartyService,
    OAuthRepository,
    OAuthService,
    VideoManager,
    AnnouncementsRepository,
    AnnouncementsService,
    ErrorsRepository,
    ErrorsService,
    AdminStatsRepository,
    AdminStatsService,
    MerchantCatalogRepository,
    MerchantCatalogService,
  ],
  get exports() {
    return this.providers;
  },
})
export class DatabaseModule {}
