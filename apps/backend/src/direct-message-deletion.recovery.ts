import { Injectable } from '@nestjs/common';
import { DirectMessageRecovery } from './direct-message.recovery';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';

// This only repairs the gap between a committed request and Temporal
// accepting the workflow. Scheduled inbox work may be entirely disabled.
@Injectable()
export class DirectMessageDeletionRecovery extends DirectMessageRecovery {
  constructor(job: DirectMessageDeletionService) {
    super('directMessageDeletionRecovery', job);
  }
}
