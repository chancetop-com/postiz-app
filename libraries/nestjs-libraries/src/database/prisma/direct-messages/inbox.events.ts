import {
  Injectable,
  MessageEvent,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  EMPTY,
  Subject,
  catchError,
  concatMap,
  concatAll,
  takeWhile,
  filter,
  interval,
  map,
  merge,
  startWith,
  takeUntil,
} from 'rxjs';
import { ioRedis } from '../../../redis/redis.service';

import {
  local,
  publish,
  topic,
  type InboxSignal,
  type InboxChange,
} from './inbox.signals';
type StreamScope = {
  ids?: string[];
  multiplex: boolean;
  organizationId: string;
  userId: string;
  subjectId: string;
};
type Mark = { version: string; generation: string };

// The transaction has already committed. A dropped wake-up must never turn
// an accepted delivery into a failed webhook or stall a worker.
export function publishInboxChange({
  integrationId,
  version,
  conversationId,
  messageId,
}: InboxChange) {
  publish({ integrationId, version, conversationId, messageId });
}

@Injectable()
export class InboxEvents implements OnModuleDestroy {
  protected readonly streamTopic: string = topic;
  protected readonly fallback = local;
  private readonly changes = new Subject<InboxSignal>();
  private readonly disconnected = new Subject<void>();
  private subscriber?: ReturnType<typeof ioRedis.duplicate>;
  private subscription?: Promise<unknown>;

  private async connect() {
    if (!ioRedis.duplicate) return this.fallback;
    if (!this.subscription) {
      const redis = (this.subscriber = ioRedis.duplicate({
        maxRetriesPerRequest: 1,
        commandTimeout: 5000,
      }));
      redis.on('message', (source, body) => {
        try {
          const signal = JSON.parse(body);
          if (
            (signal?.recheck && typeof signal.recheck === 'object') ||
            (source === this.streamTopic &&
              typeof signal?.version === 'string' &&
              /^\d{1,19}$/.test(signal.version))
          )
            this.changes.next(signal);
        } catch {
          /* Ignore malformed notifications. */
        }
      });
      // A new handshake recovers PostgreSQL commits missed during downtime.
      redis.on('close', () => this.disconnected.next());
      // Comments and messages share access-change hints only.
      const topics =
        this.streamTopic === topic ? [topic] : [topic, this.streamTopic];
      this.subscription = redis.subscribe(...topics).catch((error) => {
        redis.disconnect();
        this.subscription = undefined;
        throw error;
      });
    }
    await this.subscription;
    return this.changes;
  }

  async stream(
    scope: StreamScope,
    authorize: (ids: string[] | undefined) => Promise<Map<string, Mark>>
  ) {
    const { ids, multiplex } = scope;
    const initial = await authorize(ids);
    if (!initial.size || (ids && !multiplex && initial.size !== ids.length))
      throw new NotFoundException();
    const changes = await this.connect();
    const matches = (signal: InboxSignal) => {
      if (!('recheck' in signal)) return initial.has(signal.integrationId);
      const target = signal.recheck;
      if ('integrationId' in target) return initial.has(target.integrationId);
      if ('organizationId' in target)
        return scope.organizationId === target.organizationId;
      return (
        scope.userId === target.userId || scope.subjectId === target.userId
      );
    };
    const checked = merge(
      changes.pipe(filter(matches)),
      interval(20000).pipe(map(() => 'check' as const))
    ).pipe(
      // Subscribe before resolving ready. Every concurrent commit is either
      // in the second snapshot or queued behind it.
      startWith('ready' as const),
      concatMap(async (signal) => {
        const change =
          typeof signal === 'object' && 'version' in signal
            ? signal
            : undefined;
        // Recheck only the affected channel on a message. Access changes
        // and periodic checks discover newly eligible workspace channels.
        const requested = change
          ? [change.integrationId]
          : ids && signal !== 'ready'
          ? [...initial.keys()]
          : ids;
        const marks = await authorize(requested);
        const channels =
          requested ?? new Set([...initial.keys(), ...marks.keys()]);
        const events: MessageEvent[] = [];
        for (const integrationId of channels) {
          const previous = initial.get(integrationId);
          const mark = marks.get(integrationId);
          if (change && !previous) continue;
          if (!mark || (previous && mark.generation !== previous.generation)) {
            if (!multiplex) throw new NotFoundException();
            initial.delete(integrationId);
            events.push({ type: 'revoked', data: { integrationId } });
            continue;
          }
          const channel = multiplex ? { integrationId } : {};
          if (signal === 'ready' || !previous) {
            initial.set(integrationId, mark);
            events.push({
              type: 'ready',
              id: mark.version,
              data: { ...channel, version: mark.version },
            });
          } else if (
            this.streamTopic !== topic &&
            mark.version !== previous?.version
          ) {
            initial.set(integrationId, mark);
            events.push({
              type: 'change',
              id: mark.version,
              data: { ...channel, version: mark.version },
            });
          } else if (change && this.streamTopic === topic) {
            const { version, conversationId, messageId } = change;
            if (BigInt(version) > BigInt(mark.version)) throw new Error();
            events.push({
              type: 'change',
              id: version,
              data: ids
                ? { ...channel, version, conversationId, messageId }
                : { integrationId, version },
            });
          }
        }
        // Let listeners detect a channel lost while the stream was offline.
        if (!ids && signal === 'ready')
          events.push({ type: 'synced', data: {} });
        return initial.size ? events : [...events, null];
      }),
      concatAll()
    );
    // Keepalives do not wait behind database checks or a busy inbox.
    const heartbeat = interval(20000).pipe(
      map((): MessageEvent => ({ comment: 'heartbeat' }))
    );
    return merge(checked, heartbeat).pipe(
      takeWhile((event): event is MessageEvent => event !== null),
      catchError(() => EMPTY),
      takeUntil(this.disconnected)
    );
  }

  onModuleDestroy() {
    this.disconnected.next();
    this.subscriber?.disconnect();
  }
}
