import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import {
  SocialCommentImportService,
  type CommentImportJob,
  type SubscriptionRetry,
} from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment-import.service';

@Injectable()
@Activity()
export class SocialCommentImportActivity {
  constructor(private imports: SocialCommentImportService) {}

  @ActivityMethod()
  reconcileSocialSubscriptions(
    cursor: string | null,
    retry?: SubscriptionRetry
  ) {
    return this.imports.reconcileSubscriptions(cursor, retry);
  }

  @ActivityMethod()
  scheduleSocialComments() {
    return this.imports.schedule();
  }

  @ActivityMethod()
  pendingSocialComments(
    cursor: string | null,
    group?: string[],
    lookupsOnly = false
  ) {
    return this.imports.pending(cursor, group, lookupsOnly);
  }

  @ActivityMethod()
  importSocialComments(job: CommentImportJob) {
    return this.imports.run(job);
  }
}
