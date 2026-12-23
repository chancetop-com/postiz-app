import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';
import { ioRedis } from '../../../redis/redis.service';
import { InboxEvents } from '../direct-messages/inbox.events';
import type { InboxSignal } from '../direct-messages/inbox.signals';

const changes = new Subject<InboxSignal>();
const topic = 'social-comments:changes';

@Injectable()
export class CommentEvents extends InboxEvents {
  protected readonly streamTopic = topic;
  protected readonly fallback = changes;
}

export function publishCommentChange(integrationId: string, version: bigint) {
  const signal = { integrationId, version: String(version) };
  if (!ioRedis.publish) changes.next(signal);
  else if (ioRedis.status === 'ready')
    void ioRedis.publish(topic, JSON.stringify(signal)).catch(() => {});
}
