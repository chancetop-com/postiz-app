import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import type { Subscription } from 'rxjs';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Opt in with two disposable, loopback Redis instances. DB numbers alone
// cannot isolate Pub/Sub. Never fall back to the application's REDIS_URL.
const urls = [
  process.env.POSTIZ_TEST_REDIS_URL,
  process.env.POSTIZ_TEST_REDIS_OTHER_URL,
];

async function application(url: string) {
  vi.resetModules();
  vi.stubEnv('REDIS_URL', url);
  const { ioRedis } = await import(
    '@gitroom/nestjs-libraries/redis/redis.service'
  );
  const { ConnectLinkRepository } = await import(
    '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository'
  );
  const { InboxEvents, publishInboxChange } = await import(
    '@gitroom/nestjs-libraries/database/prisma/direct-messages/inbox.events'
  );
  const { CommentEvents, publishCommentChange } = await import(
    '@gitroom/nestjs-libraries/database/prisma/social-comments/comment.events'
  );
  const { MediaRepository } = await import(
    '@gitroom/nestjs-libraries/database/prisma/media/media.repository'
  );
  const { MediaService } = await import(
    '@gitroom/nestjs-libraries/database/prisma/media/media.service'
  );
  const saved = new Set(['saved-before-maintenance']);
  const media = new MediaRepository({
    model: {
      media: {
        create: async () => {
          saved.add('Media42');
          return { id: 'Media42' };
        },
        findFirst: async ({ where }: { where: { id: string } }) =>
          saved.has(where.id) ? { id: where.id } : null,
      },
    },
  } as never);
  const { AutomationRepository } = await import(
    '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository'
  );
  return {
    locks: new AutomationRepository(null!, null!, null!, null!, null!),
    uploads: new MediaService(media, null!, null!, null!, null!),
    ioRedis,
    links: new ConnectLinkRepository(),
    inbox: new InboxEvents(),
    publishInboxChange,
    comments: new CommentEvents(),
    publishCommentChange,
  };
}

describe.runIf(urls.some(Boolean))('Postiz on separate Redis instances', () => {
  const clients: Awaited<ReturnType<typeof application>>[] = [];
  const stores: Redis[] = [];

  beforeAll(async () => {
    vi.stubEnv('STORAGE_PROVIDER', 'local');
    for (const url of urls) {
      if (!url || !/^redis:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/0$/.test(url))
        throw Error('Set both disposable Redis URLs on 127.0.0.1, DB 0');
    }
    for (const url of urls as string[])
      stores.push(new Redis(url, { retryStrategy: () => null }));
    const ids = await Promise.all(
      stores.map(
        async (store) => /^run_id:(\w+)/m.exec(await store.info('server'))?.[1]
      )
    );
    if (!ids.every(Boolean) || ids[0] === ids[1])
      throw Error('The Redis servers must be separate instances');
    clients.push(await application(urls[0]!));
    // A URL option must not silently select a different namespace.
    clients.push(await application(urls[1]! + '?keyPrefix=legacy:'));
  }, 30000);

  afterAll(() => {
    for (const { ioRedis, inbox, comments } of clients) {
      comments.onModuleDestroy();
      inbox.onModuleDestroy();
      ioRedis.disconnect();
    }
    for (const store of stores) store.disconnect();
    vi.unstubAllEnvs();
  });

  it('reopens only an unfinished DEV upload after the legacy ticket becomes invisible', async () => {
    const store = stores[0];
    const { uploads } = clients[0];
    const org = 'UploadOrg';
    const sessionId = randomUUID();
    const ticket = randomUUID();
    const oldTicket = 'uploadTicket:' + ticket;
    const oldSession = 'uploadSession:' + sessionId;
    const oldMedia = 'uploadSessionMedia:' + sessionId;
    const original = JSON.stringify({ org, sessionId });
    await store.set(oldSession, org, 'EX', 60);
    await store.set(oldTicket, original, 'PX', 1200);
    await store.rpush(oldMedia, 'saved-before-maintenance');
    const expiry = await store.pexpiretime(oldTicket);

    expect(await uploads.getUploadTicket(ticket)).toBeNull();
    await expect(
      uploads.getUploadSession(org, sessionId)
    ).rejects.toMatchObject({
      status: 404,
    });
    // Check the durable record first. The saved file needs no second transfer.
    expect(
      await uploads.getMediaStatus(org, 'saved-before-maintenance')
    ).toEqual({
      id: 'saved-before-maintenance',
    });
    await expect(uploads.getMediaStatus(org, 'missing')).rejects.toMatchObject({
      status: 404,
    });
    const retry = await uploads.createUploadSession(org);
    const retryTicket = await uploads.createUploadTicket(org, retry);
    expect(await uploads.getUploadTicket(retryTicket)).toEqual({
      org,
      sessionId: retry,
    });
    await uploads.saveUploadSessionFile(
      org,
      retry,
      'missing.png',
      'missing.png'
    );
    expect(await uploads.getUploadSession(org, retry)).toEqual([
      { id: 'Media42' },
    ]);
    expect(await store.exists('uploadTicket:' + retryTicket)).toBe(0);
    expect(await store.get('postiz:uploadSession:' + retry)).toBe(org);
    expect(await store.get(oldTicket)).toBe(original);
    expect(await store.pexpiretime(oldTicket)).toBe(expiry);
    await vi.waitFor(
      async () => expect(await store.exists(oldTicket)).toBe(0),
      {
        timeout: 3000,
      }
    );
    expect(await store.get(oldSession)).toBe(org);
    expect(await store.lrange(oldMedia, 0, -1)).toEqual([
      'saved-before-maintenance',
    ]);
    expect(await store.ttl(oldMedia)).toBe(-1);
  });

  it('restarts DEV authorization instead of reviving lost callback state', async () => {
    const store = stores[0];
    const { links } = clients[0];
    const old = randomUUID();
    const oldKey = 'login:' + old;
    await store.set(oldKey, 'before', 'EX', 60);
    const expiry = await store.pexpiretime(oldKey);
    const authorized: string[] = [];
    await expect(
      links.saveWithCustomFieldsState(
        { state: old, verifier: 'before' },
        async () => authorized.push('old')
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(authorized).toEqual([]);
    const fresh = randomUUID();
    await links.storeChannelAuthorization(fresh, 'org', 'channel', 'after');
    await links.saveWithCustomFieldsState(
      { state: fresh, verifier: 'after' },
      async () => authorized.push('fresh')
    );
    expect(authorized).toEqual(['fresh']);
    expect(await store.get(oldKey)).toBe('before');
    expect(await store.pexpiretime(oldKey)).toBe(expiry);
    expect(await store.exists('login:' + fresh)).toBe(0);
  });

  it('reserves and consumes only its own authorization, keeping the original expiration', async () => {
    const state = 'MixedCase-' + randomUUID();
    const key = 'postiz:login:' + state;
    const unrelated = [
      'login:' + state,
      'postiz:' + key,
      'other:login:' + state,
    ];
    for (const [index, store] of stores.entries()) {
      const { links } = clients[index];
      for (const name of unrelated) await store.set(name, 'untouched');
      await links.storeChannelAuthorization(
        state,
        'workspace',
        'channel',
        'v' + index
      );
      expect(await store.get(key)).toBe('v' + index);
      const expiry = await store.pexpiretime(key);
      expect(expiry - Date.now()).toBeGreaterThan(3590000);
      expect(expiry - Date.now()).toBeLessThanOrEqual(3601000);
      await expect(
        links.saveWithCustomFieldsState(
          { state, verifier: 'v' + index },
          async () => {
            throw Error('retry');
          }
        )
      ).rejects.toThrow('retry');
      expect(await store.pexpiretime(key)).toBe(expiry);
    }
    for (const [index, store] of stores.entries()) {
      const { links } = clients[index];
      expect(await links.readCallbackField(state, 'login')).toBe('v' + index);
      await links.saveWithCustomFieldsState(
        { state, verifier: 'v' + index },
        async () => true
      );
      await links.clearCallbackFields(state, 'organization', 'provider');
      expect(
        await store.exists(
          key,
          'postiz:organization:' + state,
          'postiz:provider:' + state
        )
      ).toBe(0);
      expect(await store.mget(...unrelated)).toEqual([
        'untouched',
        'untouched',
        'untouched',
      ]);
      await store.del(...unrelated);
    }
  });

  it('scopes upload sessions, tickets and media lists with their separate lifetimes', async () => {
    for (const [index, store] of stores.entries()) {
      const { uploads } = clients[index];
      const sessionId = await uploads.createUploadSession('UploadOrg');
      const ticket = await uploads.createUploadTicket('UploadOrg', sessionId);
      const sessionKey = 'postiz:uploadSession:' + sessionId;
      const ticketKey = 'postiz:uploadTicket:' + ticket;
      const mediaKey = 'postiz:uploadSessionMedia:' + sessionId;
      const unrelated = 'uploadSessionMedia:' + sessionId;
      await store.rpush(unrelated, 'other');
      await uploads.saveUploadSessionFile(
        'UploadOrg',
        sessionId,
        'image.png',
        'image.png'
      );
      expect(await uploads.getUploadSession('UploadOrg', sessionId)).toEqual([
        { id: 'Media42' },
      ]);
      expect(await uploads.getUploadTicket(ticket)).toEqual({
        org: 'UploadOrg',
        sessionId,
      });
      expect(await store.lrange(mediaKey, 0, -1)).toEqual(['Media42']);
      for (const [key, ttl] of [
        [sessionKey, 3600],
        [ticketKey, 600],
        [mediaKey, 3600],
      ] as const) {
        const remaining = await store.ttl(key);
        expect(remaining).toBeGreaterThan(ttl - 5);
        expect(remaining).toBeLessThanOrEqual(ttl);
        expect(await stores[1 - index].exists(key)).toBe(0);
      }
      await store.pexpire(sessionKey, 1);
      await vi.waitFor(async () =>
        expect(await uploads.getUploadTicket(ticket)).toBeNull()
      );
      expect(await store.lrange(unrelated, 0, -1)).toEqual(['other']);
      expect(await store.ttl(unrelated)).toBe(-1);
      await store.del(ticketKey, mediaKey, unrelated);
    }
  });

  it('acquires, expires and releases automation locks independently', async () => {
    const suffix = 'automation_subscribe:' + randomUUID() + ':Instagram';
    const key = 'postiz:' + suffix;
    for (const [index, store] of stores.entries()) {
      const { locks } = clients[index];
      await store.set(suffix, 'existing');
      expect(await locks.acquireLock(suffix, 30)).toBe('OK');
      expect(await locks.acquireLock(suffix, 30)).toBeNull();
      expect(await store.ttl(key)).toBeGreaterThan(25);
      await store.pexpire(key, 1);
      await vi.waitFor(async () =>
        expect(await locks.acquireLock(suffix, 30)).toBe('OK')
      );
      expect(await locks.releaseLock(suffix)).toBe(1);
      expect(await store.exists(key)).toBe(0);
      expect(await store.get(suffix)).toBe('existing');
      expect(await store.ttl(suffix)).toBe(-1);
      await store.del(suffix);
    }
  });

  it('scopes the throttler Lua keys without changing hash tags or millisecond TTLs', async () => {
    const id = 'Rate-' + randomUUID();
    const tag = '{' + id + ':default}';
    for (const [index, store] of stores.entries()) {
      const throttle = new ThrottlerStorageRedisService(clients[index].ioRedis);
      await store.set(tag + ':hits', 40);
      const record = () => throttle.increment(id, 15000, 1, 30000, 'default');
      expect((await record()).isBlocked).toBe(false);
      expect((await record()).isBlocked).toBe(true);
      const hits = 'postiz:' + tag + ':hits';
      const blocked = 'postiz:' + tag + ':blocked';
      expect(await store.mget(hits, blocked, tag + ':hits')).toEqual([
        '2',
        '1',
        '40',
      ]);
      expect(await store.pttl(hits)).toBeGreaterThan(12000);
      expect(await store.pttl(hits)).toBeLessThanOrEqual(15000);
      expect(await store.pttl(blocked)).toBeGreaterThan(27000);
      expect(await store.pttl(blocked)).toBeLessThanOrEqual(30000);
      await store.del(hits, blocked, tag + ':hits');
    }
  });

  it('delivers message and comment signals only to the intended subscriber and instance', async () => {
    const integrationId = randomUUID();
    const channel = 'postiz:direct-messages:changes';
    const commentChannel = 'postiz:social-comments:changes';
    const barrier = 'postiz:test:' + randomUUID();
    const events: string[][] = [[], []];
    const comments: string[][] = [[], []];
    const inboxVersions = ['1', '1'];
    const commentVersions = ['1', '1'];
    const messages: string[][] = [[], []];
    const listeners = stores.map((store) =>
      store.duplicate({ lazyConnect: true })
    );
    const subscriptions: Subscription[] = [];
    try {
      // No subscriber during the DEV maintenance gap. The first snapshot on
      // reconnect must reflect committed changes even without a new event.
      inboxVersions[0] = '7';
      commentVersions[0] = '8';
      expect(await stores[0].publish('direct-messages:changes', 'missed')).toBe(
        0
      );
      expect(await stores[0].publish('social-comments:changes', 'missed')).toBe(
        0
      );
      for (const [index, listener] of listeners.entries()) {
        // Finish the Redis readiness handshake before entering subscriber mode.
        await listener.connect();
        listener.on('message', (topic, body) => {
          messages[index].push(
            topic === barrier ? barrier : topic + '/' + JSON.parse(body).version
          );
        });
        await listener.subscribe(
          channel,
          'direct-messages:changes',
          'postiz:' + channel,
          commentChannel,
          'social-comments:changes',
          'postiz:' + commentChannel,
          barrier
        );
        const scope = {
          ids: [integrationId],
          multiplex: false,
          organizationId: 'org',
          userId: 'user',
          subjectId: 'user',
        };
        const subscribe = async (
          source: (typeof clients)[number]['inbox' | 'comments'],
          versions: string[],
          received: string[]
        ) => {
          const stream = await source.stream(
            scope,
            async () =>
              new Map([
                [integrationId, { version: versions[index], generation: 'a' }],
              ])
          );
          subscriptions.push(
            stream.subscribe((event) =>
              received.push(event.type + '/' + event.id)
            )
          );
        };
        await subscribe(clients[index].inbox, inboxVersions, events[index]);
        await subscribe(
          clients[index].comments,
          commentVersions,
          comments[index]
        );
      }
      await vi.waitFor(() =>
        expect(events).toEqual([['ready/7'], ['ready/1']])
      );
      await vi.waitFor(() =>
        expect(comments).toEqual([['ready/8'], ['ready/1']])
      );
      for (const [index, client] of clients.entries()) {
        inboxVersions[index] = String(10 + index);
        client.publishInboxChange({
          integrationId,
          version: inboxVersions[index],
        });
      }
      await vi.waitFor(() =>
        expect(events).toEqual([
          ['ready/7', 'change/10'],
          ['ready/1', 'change/11'],
        ])
      );
      expect(comments).toEqual([['ready/8'], ['ready/1']]);
      for (const [index, client] of clients.entries()) {
        commentVersions[index] = String(20 + index);
        client.publishCommentChange(
          integrationId,
          BigInt(commentVersions[index])
        );
        // Same publisher connection orders the marker after both events.
        await client.ioRedis.publish(barrier, 'done');
      }
      await vi.waitFor(() =>
        expect(messages).toEqual([
          [channel + '/10', commentChannel + '/20', barrier],
          [channel + '/11', commentChannel + '/21', barrier],
        ])
      );
      await vi.waitFor(() =>
        expect(comments).toEqual([
          ['ready/8', 'change/20'],
          ['ready/1', 'change/21'],
        ])
      );
      expect(events.map((received) => received.length)).toEqual([2, 2]);
    } finally {
      for (const sub of subscriptions) sub.unsubscribe();
      for (const listener of listeners) listener.disconnect();
    }
  });
});
