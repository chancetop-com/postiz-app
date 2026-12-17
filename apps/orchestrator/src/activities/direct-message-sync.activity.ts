import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { DirectMessageSyncService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/sync.service';
import type { RecoveryJob } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/recovery.job';

@Injectable()
@Activity()
export class DirectMessageSyncActivity {
  constructor(private sync: DirectMessageSyncService) {}

  @ActivityMethod()
  reconcileDirectMessages({ cursor }: { cursor: string | null }) {
    return this.sync.reconcile(cursor);
  }

  @ActivityMethod()
  syncDirectMessages(job: RecoveryJob) {
    return this.sync.run(job);
  }
}
