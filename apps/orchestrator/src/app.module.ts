import { SocialCommentImportActivity } from './activities/social-comment-import.activity';
import { DirectMessageDeletionActivity } from './activities/direct-message-deletion.activity';
import { DirectMessageMediaActivity } from './activities/direct-message-media.activity';
import { DirectMessageSyncActivity } from './activities/direct-message-sync.activity';
import { Module } from '@nestjs/common';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';
import { getTemporalModule } from '@gitroom/nestjs-libraries/temporal/temporal.module';
import { DatabaseModule } from '@gitroom/nestjs-libraries/database/prisma/database.module';
import { AutopostActivity } from '@gitroom/orchestrator/activities/autopost.activity';
import { EmailActivity } from '@gitroom/orchestrator/activities/email.activity';
import { IntegrationsActivity } from '@gitroom/orchestrator/activities/integrations.activity';
import { VideoActivity } from '@gitroom/orchestrator/activities/video.activity';
import { MediaActivity } from '@gitroom/orchestrator/activities/media.activity';
import { ClippingActivity } from '@gitroom/orchestrator/activities/clipping.activity';
import { AutomationActivity } from '@gitroom/orchestrator/activities/automation.activity';
import { VideoModule } from '@gitroom/nestjs-libraries/videos/video.module';
import { HealthController } from '@gitroom/orchestrator/health.controller';

import { PaymentActivity } from './activities/payment.activity';
import { WorkerQueueProbeActivity } from './activities/worker-queue-probe.activity';

const activities = [
  WorkerQueueProbeActivity,
  SocialCommentImportActivity,
  DirectMessageSyncActivity,
  PaymentActivity,
  PostActivity,
  AutopostActivity,
  EmailActivity,
  IntegrationsActivity,
  VideoActivity,
  MediaActivity,
  ClippingActivity,
  AutomationActivity,
  DirectMessageDeletionActivity,
  DirectMessageMediaActivity,
];
@Module({
  imports: [
    DatabaseModule,
    VideoModule,
    getTemporalModule(true, require.resolve('./workflows'), activities),
  ],
  controllers: [HealthController],
  providers: [...activities],
  get exports() {
    return [...this.providers, ...this.imports];
  },
})
export class AppModule {}
