import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { recheckInbox } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/inbox.signals';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import {
  dmDatabase,
  events,
  InboxHarness,
  startInbox,
} from './direct-message-harness';

const delivery = (id: string, ...ids: string[]) => ({
  object: 'page',
  entry: [
    {
      id,
      messaging: ids.map((mid, index) => ({
        sender: { id: mid },
        recipient: { id },
        timestamp: 1700000000000 + index,
        message: { mid, text: 'Private ' + mid },
      })),
    },
  ],
});

describe.runIf(!!dmDatabase)('Live inbox across API instances', () => {
  let reader: InboxHarness, writer: InboxHarness;
  beforeAll(async () => {
    reader = await startInbox();
    writer = await startInbox();
  });
  afterAll(async () => {
    await Promise.all([reader?.close(), writer?.close()]);
    vi.unstubAllEnvs();
  });
  it('sends only committed IDs across instances, preserving a 64-bit watermark and denying stale sessions', async () => {
    const shop = await reader.workspace();
    const integrationId = await shop.channel('10001');
    const stream = '/direct-messages/events?integrationId=' + integrationId;
    await reader.db.directMessageCapability.update({
      where: { integrationId },
      data: { syncSeq: 9007199254740992n },
    });
    const controller = new AbortController();
    try {
      const response = await shop.http(stream, {
        signal: controller.signal,
        headers: { 'Last-Event-ID': '9007199254740999' },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain(
        'text/event-stream'
      );
      expect(response.headers.get('x-accel-buffering')).toBe('no');
      expect(response.headers.get('content-encoding')).toBeNull();
      const next = events(response);
      expect(await next()).toEqual({
        event: 'ready',
        id: '9007199254740992',
        data: { version: '9007199254740992' },
      });
      expect((await writer.deliver(delivery('10001', '997'))).status).toBe(200);
      const change = await next();
      const [row] = (
        await shop.get('conversations?integrationId=' + integrationId)
      ).conversations;
      const [detail] = (
        await shop.get(
          'conversations/' + row.id + '/messages?integrationId=' + integrationId
        )
      ).messages;
      expect(change).toEqual({
        event: 'change',
        id: '9007199254740993',
        data: {
          version: '9007199254740993',
          conversationId: row.id,
          messageId: detail.id,
        },
      });
      await writer.db.user.update({
        where: { id: shop.member.id },
        data: { sessionsValidAfter: new Date(Date.now() + 60000) },
      });
      await writer.deliver(delivery('10001', '998'));
      expect(await next()).toBeUndefined();
    } finally {
      controller.abort();
    }
  });

  it('allows simultaneous streams beyond six across instances and still rejects foreign channels', async () => {
    const shop = await reader.workspace();
    const other = await reader.workspace();
    const integrationId = await shop.channel('10002');
    const path = '/direct-messages/events?integrationId=' + integrationId;
    const abort = new AbortController();
    try {
      expect((await other.http(path, { signal: abort.signal })).status).toBe(
        404
      );
      const connections = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          fetch((i === 7 ? writer : reader).base + path, {
            headers: shop.headers,
            signal: abort.signal,
          })
        )
      );
      expect(connections.every((response) => response.ok)).toBe(true);
      const streams = connections.map(events);
      for (const next of streams) expect((await next())?.event).toBe('ready');
      await writer.deliver(delivery('10002', '700'));
      for (const next of streams) expect((await next())?.event).toBe('change');
    } finally {
      abort.abort();
    }
  });

  it('groups channels and revokes just the affected subscription', async () => {
    const shop = await reader.workspace();
    const other = await reader.workspace();
    const a = await shop.channel('10061');
    const b = await shop.channel('10062');
    const foreign = await other.channel('10063');
    const path = '/direct-messages/events?integrationId=';
    const abort = new AbortController();
    const signal = abort.signal;
    try {
      const next = events(
        await shop.http(path + [a, b, a, foreign].join('&integrationId='), {
          signal,
        })
      );
      for (const integrationId of [a, b])
        expect(await next()).toMatchObject({
          event: 'ready',
          data: { integrationId, version: '0' },
        });
      expect(await next()).toMatchObject({
        event: 'revoked',
        data: { integrationId: foreign },
      });
      await writer.deliver(delivery('10062', '707'));
      expect(await next()).toMatchObject({
        event: 'change',
        data: { integrationId: b, version: '1' },
      });
      await writer.app
        .get(IntegrationService)
        .disableChannel(shop.organization.id, a);
      expect(await next()).toMatchObject({
        event: 'revoked',
        data: { integrationId: a },
      });
      await writer.deliver(delivery('10062', '708'));
      expect(await next()).toMatchObject({
        event: 'change',
        data: { integrationId: b, version: '2' },
      });
      await writer.db.userOrganization.updateMany({
        where: { userId: shop.member.id },
        data: { disabled: true },
      });
      recheckInbox({ userId: shop.member.id });
      expect(await next()).toMatchObject({
        event: 'revoked',
        data: { integrationId: b },
      });
      expect(await next()).toBeUndefined();
    } finally {
      abort.abort();
    }
  });

  it('discovers authorized workspace channels, changes access live and emits only channel watermarks', async () => {
    const shop = await reader.workspace();
    const other = await reader.workspace();
    const a = await shop.channel('10081');
    const b = await shop.channel('10082');
    await other.channel('10083');
    const integrations = writer.app.get(IntegrationService);
    await integrations.disableChannel(shop.organization.id, b);
    const abort = new AbortController();
    try {
      const next = events(
        await shop.http('/direct-messages/events', { signal: abort.signal })
      );
      expect(await next()).toMatchObject({
        event: 'ready',
        data: { integrationId: a, version: '0' },
      });
      expect((await next())?.event).toBe('synced');
      await writer.deliver(delivery('10083', '711'));
      await writer.deliver(delivery('10081', '712'));
      expect(await next()).toEqual({
        event: 'change',
        id: '1',
        data: { integrationId: a, version: '1' },
      });
      await integrations.enableChannel(shop.organization.id, 10, b);
      expect(await next()).toMatchObject({
        event: 'ready',
        data: { integrationId: b },
      });
      await integrations.disableChannel(shop.organization.id, a);
      expect(await next()).toMatchObject({
        event: 'revoked',
        data: { integrationId: a },
      });
      await writer.deliver(delivery('10082', '713'));
      expect((await next())?.data).toEqual({ integrationId: b, version: '1' });
      await writer.db.userOrganization.updateMany({
        where: { userId: shop.member.id },
        data: { disabled: true },
      });
      recheckInbox({ userId: shop.member.id });
      expect(await next()).toMatchObject({
        event: 'revoked',
        data: { integrationId: b },
      });
      expect(await next()).toBeUndefined();
    } finally {
      abort.abort();
    }
  });

  it('subscribes to more than 64 distinct channels and delivers changes from the last one', async () => {
    const shop = await reader.workspace();
    const pages = Array.from({ length: 65 }, (_, i) => String(12000 + i));
    const ids = await Promise.all(pages.map((page) => shop.channel(page)));
    const path = '/direct-messages/events';
    const abort = new AbortController();
    try {
      const response = await shop.http(path, { signal: abort.signal });
      expect(response.status).toBe(200);
      const next = events(response);
      const seen = new Set<string>();
      for (let i = 0; i < ids.length; i++) {
        const frame = await next();
        expect(frame?.event).toBe('ready');
        seen.add(frame?.data.integrationId);
      }
      expect(seen).toEqual(new Set(ids));
      expect((await next())?.event).toBe('synced');
      await writer.deliver(delivery(pages[pages.length - 1], '709'));
      expect(await next()).toMatchObject({
        event: 'change',
        data: { integrationId: ids[ids.length - 1], version: '1' },
      });
    } finally {
      abort.abort();
    }
  });

  it('rejects invalid groups and closes all channels if the session is invalidated while idle', async () => {
    const shop = await reader.workspace();
    const ids = [await shop.channel('10071'), await shop.channel('10072')];
    const path = '/direct-messages/events?integrationId=';
    const abort = new AbortController();
    try {
      expect((await shop.http(path + ids[0] + '&integrationId=')).status).toBe(
        400
      );
      const next = events(
        await shop.http(path + ids.join('&integrationId='), {
          signal: abort.signal,
        })
      );
      for (const id of ids) expect((await next())?.data.integrationId).toBe(id);
      await writer.db.user.update({
        where: { id: shop.member.id },
        data: { sessionsValidAfter: new Date(Date.now() + 60000) },
      });
      recheckInbox({ userId: shop.member.id });
      for (const id of ids)
        expect(await next()).toMatchObject({
          event: 'revoked',
          data: { integrationId: id },
        });
      expect(await next()).toBeUndefined();
    } finally {
      abort.abort();
    }
  });

  it('requires both an active member and a current impersonating administrator on the same snapshot', async () => {
    const shop = await reader.workspace();
    const { member: admin } = await reader.workspace();
    const id = await shop.channel('10081');
    const check = () =>
      reader.archive.watermarks(shop.organization.id, [id], shop.member.id, {
        id: admin.id,
        iat: Math.floor(Date.now() / 1000),
      });
    expect((await check()).size).toBe(0);
    await writer.db.user.update({
      where: { id: admin.id },
      data: { isSuperAdmin: true },
    });
    expect((await check()).get(id)?.version).toBe('0');
    await writer.db.user.update({
      where: { id: shop.member.id },
      data: { activated: false },
    });
    expect((await check()).size).toBe(0);
    await writer.db.user.update({
      where: { id: shop.member.id },
      data: { activated: true },
    });
    await writer.db.integration.update({
      where: { id },
      data: { credentialRevision: 'replacement' },
    });
    expect((await check()).size).toBe(0);
    await writer.db.directMessageCapability.update({
      where: { integrationId: id },
      data: { credentialRevision: 'replacement' },
    });
    expect((await check()).size).toBe(1);
    await writer.db.user.update({
      where: { id: admin.id },
      data: { isSuperAdmin: false },
    });
    expect((await check()).size).toBe(0);
  });

  it('recovers more than 50 competing commits through a fixed upper bound and refetches older detail changes', async () => {
    const shop = await reader.workspace();
    const integrationId = await shop.channel('10003');
    const base = 'conversations?integrationId=' + integrationId;
    const changes = (sinceVersion: string) =>
      'conversations/changes?integrationId=' +
      integrationId +
      '&sinceVersion=' +
      sinceVersion;
    const start = await shop.get(base);
    const ids = Array.from({ length: 51 }, (_, i) => String(2000 + i));
    const commits = await Promise.all([
      writer.deliver(delivery('10003', ...ids.slice(0, 25))),
      reader.deliver(delivery('10003', ...ids.slice(25))),
    ]);
    expect(commits.map((r) => r.status)).toEqual([200, 200]);
    const first = await shop.get(changes(start.version));
    expect(first.conversations).toHaveLength(50);
    expect(first.version).toBe('51');
    expect(first.cursor).toBeTruthy();
    await writer.deliver(delivery('10003', '5555'));
    const last = await shop.get(
      changes(start.version) + '&cursor=' + first.cursor
    );
    expect(last).toMatchObject({
      version: '51',
      cursor: null,
      headVersion: '52',
    });
    expect(
      [...first.conversations, ...last.conversations].map((row) => row.version)
    ).toEqual(Array.from({ length: 51 }, (_, i) => String(i + 1)));
    const next = await shop.get(changes(last.version));
    expect(next.conversations).toMatchObject([{ correspondentId: '5555' }]);
    const conversationId = first.conversations[0].id;
    const history = await shop.get(
      'conversations/' +
        conversationId +
        '/messages?integrationId=' +
        integrationId
    );
    const readAt = new Date('2026-12-01T01:00:00Z');
    await writer.db.$transaction([
      writer.db.directMessageCapability.update({
        where: { integrationId },
        data: { syncSeq: 53n },
      }),
      writer.db.directMessage.update({
        where: { id: history.messages[0].id },
        data: { syncSeq: 53n, readAt },
      }),
    ]);
    const receipts = await shop.get(
      changes(history.version) + '&conversationId=' + conversationId
    );
    expect(receipts.messages).toMatchObject([
      {
        id: history.messages[0].id,
        readAt: readAt.toISOString(),
        version: '53',
      },
    ]);
    await expect(
      shop.get(changes(history.version) + '&conversationId=other')
    ).rejects.toThrow('404');
  }, 30000);

  it('returns filter exits and sync-only progress, resetting stale cross-view, deleted and excessive gaps', async () => {
    const shop = await reader.workspace();
    const integrationId = await shop.channel('10004');
    const filter = '&unreadOnly=true';
    const base = 'conversations?integrationId=' + integrationId;
    const changes = 'conversations/changes?integrationId=' + integrationId;
    await writer.deliver(delivery('10004', '9000'));
    const first = await shop.get(base + filter);
    const row = first.conversations[0];
    const resume =
      changes +
      '&sinceVersion=' +
      first.version +
      '&checkpoint=' +
      first.checkpoint;
    const nextScope = await writer.db.directMessageCapability.update({
      where: { integrationId },
      data: { syncSeq: 2n },
    });
    await writer.db.directConversation.update({
      where: { id: row.id },
      data: { unreadCount: 0, syncSeq: 2n },
    });
    expect(await shop.get(resume + filter)).toMatchObject({
      version: '2',
      conversations: [],
      removedIds: [row.id],
    });
    expect(await shop.get(resume)).toMatchObject({ reset: true });
    await writer.db.directMessageSync.create({
      data: {
        organizationId: shop.organization.id,
        archiveGeneration: nextScope.archiveGeneration,
        integrationId,
        folder: 'inbox',
        status: 'running',
        syncSeq: 3n,
      },
    });
    await writer.db.directMessageCapability.update({
      where: { integrationId },
      data: { syncSeq: 3n },
    });
    const sync = [{ folder: 'inbox', version: '3', status: 'running' }];
    expect(await shop.get(changes + '&sinceVersion=2')).toMatchObject({
      version: '3',
      conversations: [],
      sync,
    });
    expect(await shop.get(base)).toMatchObject({ version: '3', sync });
    await writer.db.directMessageCapability.update({
      where: { integrationId },
      data: { minimumChangeCursor: 3n },
    });
    expect(await shop.get(resume + filter)).toMatchObject({ reset: true });
    await writer.db.directMessageCapability.update({
      where: { integrationId },
      data: { syncSeq: 20000n },
    });
    for (const stale of ['3', '0', '20001', 'bogus', '-1'])
      expect(await shop.get(changes + '&sinceVersion=' + stale)).toMatchObject({
        reset: true,
      });
    await writer.db.integration.update({
      where: { id: integrationId },
      data: { disabled: true },
    });
    await expect(shop.get(resume + filter)).rejects.toThrow('404');
  });

  it('covers the handshake race, flushes a heartbeat comment after 20 seconds and rechecks channel access', async () => {
    const shop = await reader.workspace();
    const integrationId = await shop.channel('10005');
    const path = '/direct-messages/events?integrationId=' + integrationId;
    const baseline = await shop.get(
      'conversations?integrationId=' + integrationId
    );
    const abort = new AbortController();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const [response] = await Promise.all([
        shop.http(path, { signal: abort.signal }),
        writer.deliver(delivery('10005', '7777')),
      ]);
      const streamReader = response
        .body!.pipeThrough(new TextDecoderStream())
        .getReader();
      let buffered = '';
      async function until(value: string) {
        while (!buffered.includes(value)) {
          const chunk = await streamReader.read();
          if (chunk.done) throw Error('Stream closed prematurely');
          buffered += chunk.value;
        }
      }
      await until('id: 1\n');
      expect(buffered).toContain('event: ready');
      expect(buffered).not.toContain('7777');
      const changes = await shop.get(
        'conversations/changes?integrationId=' +
          integrationId +
          '&sinceVersion=' +
          baseline.version +
          '&checkpoint=' +
          baseline.checkpoint
      );
      expect(changes.conversations).toMatchObject([
        { correspondentId: '7777' },
      ]);
      await vi.advanceTimersByTimeAsync(20000);
      await until(': heartbeat\n\n');
      await writer.db.integration.update({
        where: { id: integrationId },
        data: { disabled: true },
      });
      await vi.advanceTimersByTimeAsync(20000);
      // The heartbeat no longer waits on the authorization query.
      const last = await streamReader.read();
      if (!last.done) {
        expect(last.value).toBe(': heartbeat\n\n');
        expect((await streamReader.read()).done).toBe(true);
      }
    } finally {
      abort.abort();
      vi.useRealTimers();
    }
  });
});
