import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { DirectMessageMediaService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.service';

@Injectable()
@Activity()
export class DirectMessageMediaActivity {
  constructor(private media: DirectMessageMediaService) {}

  @ActivityMethod()
  expireDirectMessageMedia() {
    return this.media.expire();
  }

  @ActivityMethod()
  transferDirectMessageMedia({ attachmentId }: { attachmentId: string }) {
    return this.media.transfer(attachmentId);
  }
}
