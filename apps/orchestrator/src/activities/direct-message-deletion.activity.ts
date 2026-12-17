import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';

@Injectable()
@Activity()
export class DirectMessageDeletionActivity {
  constructor(private deletions: DirectMessageDeletionService) {}

  @ActivityMethod()
  deleteDirectMessages({ deletionId }: { deletionId: string }) {
    return this.deletions.erase(deletionId);
  }
}
