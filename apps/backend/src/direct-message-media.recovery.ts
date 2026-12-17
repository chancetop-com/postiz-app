import { Injectable } from '@nestjs/common';
import { DirectMessageRecovery } from './direct-message.recovery';
import { DirectMessageMediaDispatch } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.dispatch';

@Injectable()
export class DirectMessageMediaRecovery extends DirectMessageRecovery {
  constructor(job: DirectMessageMediaDispatch) {
    super('directMessageMediaRecovery', job);
  }
}
