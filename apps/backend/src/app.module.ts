import { DirectMessageMediaRecovery } from './direct-message-media.recovery';
import { DirectMessageDeletionRecovery } from './direct-message-deletion.recovery';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { DatabaseModule } from '@gitroom/nestjs-libraries/database/prisma/database.module';
import { ApiModule } from '@gitroom/backend/api/api.module';
import { APP_GUARD } from '@nestjs/core';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { PostDateTool } from '@gitroom/nestjs-libraries/chat/tools/post.date.tool';
import { PublicApiModule } from '@gitroom/backend/public-api/public.api.module';
import { ThrottlerBehindProxyGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { ThrottlerModule } from '@nestjs/throttler';
import { AgentModule } from '@gitroom/nestjs-libraries/agent/agent.module';
import { ThirdPartyModule } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.module';
import { VideoModule } from '@gitroom/nestjs-libraries/videos/video.module';
import { SentryModule } from '@sentry/nestjs/setup';
import { FILTER } from '@gitroom/nestjs-libraries/sentry/sentry.exception';
import { ChatModule } from '@gitroom/nestjs-libraries/chat/chat.module';
import { getTemporalModule } from '@gitroom/nestjs-libraries/temporal/temporal.module';
import { TemporalRegisterMissingSearchAttributesModule } from '@gitroom/nestjs-libraries/temporal/temporal.register';
import { InfiniteWorkflowRegisterModule } from '@gitroom/nestjs-libraries/temporal/infinite.workflow.register';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

@Global()
@Module({
  imports: [
    SentryModule.forRoot(),
    DatabaseModule,
    ApiModule,
    PublicApiModule,
    AgentModule,
    ThirdPartyModule,
    VideoModule,
    ChatModule,
    getTemporalModule(false),
    TemporalRegisterMissingSearchAttributesModule,
    InfiniteWorkflowRegisterModule,
    ThrottlerModule.forRoot({
      throttlers: [
        {
          ttl: 3600000,
          limit: process.env.API_LIMIT ? Number(process.env.API_LIMIT) : 90,
        },
      ],
      storage: new ThrottlerStorageRedisService(ioRedis),
    }),
  ],
  controllers: [],
  providers: [
    DirectMessageDeletionRecovery,
    DirectMessageMediaRecovery,
    FILTER,
    {
      provide: APP_GUARD,
      useClass: ThrottlerBehindProxyGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PoliciesGuard,
    },
  ],
  exports: [
    DatabaseModule,
    ApiModule,
    PublicApiModule,
    AgentModule,
    ThrottlerModule,
    ChatModule,
  ],
})
export class AppModule implements OnModuleInit {
  constructor(
    private _postDateTool: PostDateTool,
    private _permissionsService: PermissionsService
  ) {}

  onModuleInit() {
    // Enforce the same POSTS_PER_MONTH policy as PUT /public/v1/posts/:id/date
    // without importing apps/backend inside libraries/nestjs-libraries.
    this._postDateTool.setScheduleCheck(async (organization) => {
      const createdAt = organization.createdAt
        ? new Date(organization.createdAt)
        : new Date();
      const ability = await this._permissionsService.check(
        organization.id,
        createdAt,
        'USER',
        [[AuthorizationActions.Create, Sections.POSTS_PER_MONTH]]
      );
      if (
        !ability.can(AuthorizationActions.Create, Sections.POSTS_PER_MONTH)
      ) {
        throw new SubscriptionException({
          section: Sections.POSTS_PER_MONTH,
          action: AuthorizationActions.Create,
        });
      }
    });
  }
}
