import { Subject } from 'rxjs';
import { ioRedis } from '../../../redis/redis.service';

export const topic = 'direct-messages:changes';
export type InboxChange = {
  integrationId: string;
  version: string;
  conversationId?: string;
  messageId?: string;
};
type Recheck =
  | { userId: string }
  | { organizationId: string }
  | { integrationId: string };
export type InboxSignal = InboxChange | { recheck: Recheck };
export const local = new Subject<InboxSignal>();

export function publish(signal: InboxSignal) {
  if (!ioRedis.publish) local.next(signal);
  else if (ioRedis.status === 'ready')
    void ioRedis.publish(topic, JSON.stringify(signal)).catch(() => {});
}

// Only a hint to re-read permissions. Never forward it as a client event.
export function recheckInbox(recheck: Recheck) {
  publish({ recheck });
}
