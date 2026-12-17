import { createHmac } from 'node:crypto';
import { TemporalService } from 'nestjs-temporal-core';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  dmDatabase,
  InboxHarness,
  inboxWindow,
  startInbox,
} from './direct-message-harness';

type Shop = Awaited<ReturnType<InboxHarness['workspace']>>;

function mark(
  shop: Shop,
  channel: string,
  conversation: string,
  messageId: unknown
) {
  return shop.http(
    '/direct-messages/conversations/' +
      conversation +
      '/read?integrationId=' +
      channel,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
    }
  );
}

describe.runIf(!!dmDatabase)('Shared merchant read progress', () => {
  let inbox: InboxHarness;
  let shop: Shop;
  const provider = vi.fn(async (_input: string, _init: RequestInit) =>
    Response.json({ success: true })
  );

  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    // Opening the live list also requests a sync. Accept the job without
    // running it here so an unrelated dispatch failure cannot advance the
    // inbox watermark during the read-only assertions.
    inbox = await startInbox({
      providers: [
        {
          provide: TemporalService,
          useValue: {
            client: {
              getRawClient: () => ({ workflow: { start: async () => {} } }),
            },
          },
        },
      ],
    });
  });
  beforeEach(async () => {
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    shop = await inbox.workspace();
    vi.stubGlobal('fetch', provider);
  });
  afterEach(() => {
    provider.mockReset();
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  async function receive(
    account: string,
    mid: string,
    timestamp: number,
    echo = false
  ) {
    const person = { id: '1212' };
    const page = { id: account };
    const item = {
      sender: echo ? page : person,
      recipient: echo ? person : page,
      timestamp,
      message: { mid, text: mid, is_echo: echo },
    };
    expect(
      (
        await inbox.deliver({
          object: 'page',
          entry: [{ id: account, messaging: [item] }],
        })
      ).ok
    ).toBe(true);
  }

  it('advances only to the displayed inbound, keeps arrivals unread, and ignores stale tabs, replays and late older events', async () => {
    const account = '12001';
    const channel = await shop.channel(account);
    await receive(account, 'first', 1700000000000);
    await receive(account, 'second', 1700000000000);
    const {
      conversations: [row],
    } = await shop.get('conversations?integrationId=' + channel);
    const history = () =>
      shop.get(
        'conversations/' + row.id + '/messages?integrationId=' + channel
      );
    const [first, second] = (await history()).messages;
    await receive(account, 'later', 1700000001000);
    expect((await mark(shop, channel, row.id, first.id)).ok).toBe(true);
    expect((await history()).conversation).toMatchObject({
      readThroughId: first.id,
      unreadCount: 2,
    });
    await receive(account, 'older', 1690000000000);
    await receive(account, 'second', 1700000000000);
    expect((await mark(shop, channel, row.id, second.id)).ok).toBe(true);
    const advanced = await history();
    expect(advanced.conversation).toMatchObject({
      readThroughId: second.id,
      unreadCount: 1,
    });
    expect(advanced.messages).toHaveLength(4);
    expect((await mark(shop, channel, row.id, first.id)).ok).toBe(true);
    expect(await history()).toMatchObject({
      version: advanced.version,
      conversation: advanced.conversation,
    });
    expect(provider).not.toHaveBeenCalled();
  });

  it('marks a Facebook page seen once across concurrent opens, retaining local progress even on remote failure without forging a read receipt', async () => {
    const channel = await shop.channel('12002');
    await receive('12002', 'order', 1700000000000);
    await receive('12002', 'answer', 1700000000001, true);
    const path = 'conversations?integrationId=' + channel;
    const {
      conversations: [row],
    } = await shop.get(path);
    const history = () =>
      shop.get(
        'conversations/' + row.id + '/messages?integrationId=' + channel
      );
    const before = await history();
    const id = before.messages[0].id;
    provider.mockRejectedValueOnce(new Error('Graph unavailable'));
    const tabs = await Promise.all([
      mark(shop, channel, row.id, id),
      mark(shop, channel, row.id, id),
    ]);
    expect(tabs.map((tab) => tab.status)).toEqual([204, 204]);
    expect((await history()).messages).toEqual(before.messages);
    expect((await shop.get(path + '&unreadOnly=true')).conversations).toEqual(
      []
    );
    expect(provider).toHaveBeenCalledTimes(1);
    const [[url, request]] = provider.mock.calls;
    expect(url).toMatch(
      /^https:\/\/graph\.facebook\.com\/v[0-9.]+\/me\/messages$/
    );
    expect(request.method).toBe('POST');
    expect(new Headers(request.headers).get('Authorization')).toBe(
      'Bearer synthetic-token'
    );
    expect(JSON.parse(String(request.body))).toEqual({
      recipient: { id: '1212' },
      sender_action: 'mark_seen',
    });
  });

  it('updates a second live unread-only view after a committed read without a reload', async () => {
    const channel = await shop.channel('12003');
    await receive('12003', 'Need help', 1700000000000);
    const {
      conversations: [row],
    } = await shop.get('conversations?integrationId=' + channel);
    const {
      messages: [inbound],
    } = await shop.get(
      'conversations/' + row.id + '/messages?integrationId=' + channel
    );
    await liveViews(channel, async ({ reader, other }) => {
      expect(await reader.findByText('Need help')).toBeTruthy();
      expect(await other.findByText('Need help')).toBeTruthy();
      expect((await mark(shop, channel, row.id, inbound.id)).status).toBe(204);
      await vi.waitFor(() => {
        expect(other.queryByRole('listitem')).toBeNull();
        expect(reader.getByRole('button', { name: /Need help/ })).toBeTruthy();
        expect(
          reader.queryByText('1', { ignore: '[aria-hidden=true]' })
        ).toBeNull();
      });
    });
  });

  type View = ReturnType<typeof import('@testing-library/react/pure').within>;
  async function liveViews(
    channel: string,
    run: (views: {
      reader: View;
      other: View;
      show: (text: string) => void;
      reads: string[];
    }) => Promise<void>,
    full = true
  ) {
    const window = await inboxWindow(inbox.base);
    const reads: string[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url.includes('/read?')) reads.push(url);
      return url.startsWith('/direct-messages/')
        ? shop.http(url, init)
        : provider(url, init);
    });
    // jsdom has no layout. Drive the browser's visibility reports by the
    // actual rendered content, including items outside the visible area.
    let visible = '';
    const observers = new Set<() => void>();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        elements = new Set<Element>();
        constructor(private report: (entries: unknown[]) => void) {}
        notify = () =>
          this.report(
            Array.from(this.elements, (target) => {
              const isIntersecting =
                !!visible && target.textContent?.includes(visible);
              return {
                target,
                isIntersecting,
                intersectionRatio: isIntersecting ? 1 : 0,
              };
            })
          );
        observe(target: Element) {
          this.elements.add(target);
          observers.add(this.notify);
          queueMicrotask(this.notify);
        }
        disconnect() {
          this.elements.clear();
          observers.delete(this.notify);
        }
      }
    );
    function show(text: string) {
      visible = text;
      observers.forEach((notify) => notify());
    }
    const { render, within, cleanup, fireEvent } = await import(
      '@testing-library/react/pure'
    );
    const { createElement } = await import('react');
    const { Conversations } = await import(
      '@gitroom/frontend/components/direct-messages/conversations'
    );
    const { VariableContextComponent } = await import(
      '@gitroom/react/helpers/variable.context'
    );
    const view = (filters = '') => {
      const result = render(
        createElement(
          VariableContextComponent,
          { directMessages: true, directMessagesAutomations: full } as never,
          createElement(Conversations, { integrationId: channel, filters })
        )
      );
      return within(result.container);
    };
    try {
      const reader = view();
      const other = view();
      fireEvent.click(other.getByRole('switch', { name: 'Unread only' }));
      await run({ reader, other, show, reads });
    } finally {
      cleanup();
      await new Promise<void>((done) => setImmediate(done));
      window.close();
    }
  }

  it('reads a visible inbound on open and leaves an offscreen or hidden-tab arrival unread until visible', async () => {
    const channel = await shop.channel('12004');
    await receive('12004', 'First question', 1700000000000);
    await liveViews(channel, async ({ reader, other, show }) => {
      show('First question');
      expect(await other.findByText('First question')).toBeTruthy();
      (await reader.findByRole('button', { name: /First question/ })).click();
      await reader.findByRole('log');
      await vi.waitFor(() => {
        expect(other.queryByRole('listitem')).toBeNull();
        expect(provider).toHaveBeenCalledTimes(1);
      });
      await receive('12004', 'Another question', 1700000002000);
      await other.findByText('Another question');
      await vi.waitFor(() =>
        expect(reader.getByRole('log').textContent).toContain(
          'Another question'
        )
      );
      const visibility = vi
        .spyOn(document, 'visibilityState', 'get')
        .mockReturnValue('hidden');
      document.dispatchEvent(new window.Event('visibilitychange'));
      show('Another question');
      await receive('12004', 'Reply', 1700000003000, true);
      await other.findByText('Reply');
      expect(provider).toHaveBeenCalledTimes(1);
      visibility.mockRestore();
      document.dispatchEvent(new window.Event('visibilitychange'));
      await vi.waitFor(() => {
        expect(other.queryByRole('listitem')).toBeNull();
        expect(provider).toHaveBeenCalledTimes(2);
      });
    });
  });

  it.each([
    [
      'instagram',
      '12005',
      ['pages_manage_metadata', 'instagram_manage_messages'],
      'page___user',
      'page',
      'graph.facebook.com',
      'me',
    ],
    [
      'instagram-standalone',
      '12006',
      ['instagram_business_manage_messages'],
      'standalone___token',
      'standalone___token',
      'graph.instagram.com',
      '12006',
    ],
  ] as const)(
    'acknowledges the scoped correspondent through %s with its own login and updates the other view',
    async (login, account, grants, token, access, host, owner) => {
      vi.stubEnv('INSTAGRAM_APP_SECRET', 'read-test-ig');
      const channel = await shop.channel(account, login);
      await inbox.db.integration.update({
        where: { id: channel },
        data: {
          token,
          directMessageCapability: { update: { grants: [...grants] } },
        },
      });
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: account,
            messaging: [
              {
                sender: { id: '8112' },
                recipient: { id: account },
                timestamp: 1700000000000,
                message: { mid: 'order-ig', text: 'Instagram order' },
              },
            ],
          },
        ],
      };
      const secret = login === 'instagram' ? 'local-facebook' : 'read-test-ig';
      expect((await inbox.deliver(payload, login, secret)).status).toBe(200);
      await liveViews(channel, async ({ reader, other, show }) => {
        await other.findByText('Instagram order');
        show('Instagram order');
        (
          await reader.findByRole('button', { name: /Instagram order/ })
        ).click();
        await reader.findByRole('log');
        await vi.waitFor(() => {
          expect(other.queryByRole('listitem')).toBeNull();
          expect(provider).toHaveBeenCalledTimes(1);
        });
        const [[url, request]] = provider.mock.calls;
        expect(new URL(url).hostname).toBe(host);
        expect(new URL(url).pathname.endsWith('/' + owner + '/messages')).toBe(
          true
        );
        expect(new Headers(request.headers).get('Authorization')).toBe(
          'Bearer ' + access
        );
        expect(JSON.parse(String(request.body))).toEqual({
          recipient: { id: '8112' },
          sender_action: 'mark_seen',
        });
      });
    }
  );

  it('marks the TikTok conversation through the send grant and keeps local reads working after losing only that grant', async () => {
    const account = '12007';
    const login = 'tiktok-business';
    const scopes = {
      read: 'message.list.read',
      accountType: 'user.account.type',
      send: 'message.list.send',
      manage: 'message.list.manage',
    };
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'tt-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'test-tt');
    // Opening the conversation can also probe IMAGE_SEND before marking it read.
    const sends = vi.fn(async (_url: string, _request: RequestInit) =>
      Response.json({ code: 0 })
    );
    provider.mockImplementation(async (url, init) => {
      if (
        url.startsWith(
          'https://business-api.tiktok.com/open_api/v1.3/business/message/capabilities/get/?'
        ) &&
        (init.method ?? 'GET') === 'GET'
      )
        return Response.json({ code: 0, data: { capability_infos: [] } });
      return sends(url, init);
    });
    const channel = await shop.channel(account, login);
    const grants = [scopes.read, scopes.accountType];
    async function consent(permission: string) {
      await inbox.db.directMessageCapability.update({
        where: { integrationId: channel },
        data: {
          grants: [...grants, permission],
          tiktokEligible: true,
          tiktokAppId: 'tt-app',
        },
      });
    }
    async function deliverTT(id: string, timestamp: number) {
      const body = JSON.stringify({
        client_key: 'tt-app',
        event: 'im_receive_msg',
        user_openid: account,
        content: JSON.stringify({
          from_user: { id: 'customer', role: 'personal_account' },
          to_user: { id: account, role: 'business_account' },
          conversation_id: 'thread-12007',
          message_id: id,
          timestamp,
          type: 'text',
          text: { body: id },
        }),
      });
      const t = Math.floor(Date.now() / 1000);
      const signature = createHmac('sha256', 'test-tt')
        .update(t + '.' + body)
        .digest('hex');
      const result = await shop.http('/public/automations/tiktok-business', {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'tiktok-signature': 't=' + t + ',s=' + signature,
        },
      });
      expect(result.ok).toBe(true);
    }
    await consent(scopes.send);
    const received = Date.now() - 1000;
    await deliverTT('TikTok question', received);
    const {
      conversations: [conversationRow],
    } = await shop.get('conversations?integrationId=' + channel);
    const historyPath =
      'conversations/' +
      conversationRow.id +
      '/messages?integrationId=' +
      channel;
    const before = await shop.get(historyPath);
    expect(before.remainingQuota).toBe(10);
    await liveViews(channel, async ({ reader, other, show }) => {
      show('TikTok question');
      await other.findByText('TikTok question');
      (await reader.findByRole('button', { name: /TikTok question/ })).click();
      await reader.findByRole('log');
      await vi.waitFor(() => {
        expect(other.queryByRole('listitem')).toBeNull();
        expect(sends).toHaveBeenCalledTimes(1);
      });
      const [[url, request]] = sends.mock.calls;
      expect(request.method).toBe('POST');
      expect(url).toBe(
        'https://business-api.tiktok.com/open_api/v1.3/business/message/send/'
      );
      expect(new Headers(request.headers).get('Access-Token')).toBe(
        'synthetic-token'
      );
      expect(JSON.parse(String(request.body))).toEqual({
        business_id: account,
        recipient_type: 'CONVERSATION',
        recipient: 'thread-12007',
        message_type: 'SENDER_ACTION',
        sender_action: 'MARK_READ',
      });
      const marked = await shop.get(historyPath);
      expect(marked.remainingQuota).toEqual(before.remainingQuota);
      expect(marked.messages).toEqual(before.messages);
      await consent(scopes.manage);
      await deliverTT('New arrival', received + 100);
      await other.findByText('New arrival');
      show('New arrival');
      await vi.waitFor(() => expect(other.queryByRole('listitem')).toBeNull());
      const history = await shop.get(historyPath);
      expect(history.messages.map((m: { text: string }) => m.text)).toEqual([
        'TikTok question',
        'New arrival',
      ]);
      expect(sends).toHaveBeenCalledTimes(1);
    });
  });

  it('rejects foreign conversations, invalid IDs and outbound receipts before writing or sending a marker', async () => {
    const stranger = await inbox.workspace();
    const channel = await shop.channel('12008');
    const alternate = await shop.channel('12009');
    await receive('12008', 'Conversation', 1700000000000);
    await receive('12008', 'Outgoing', 1700000000001, true);
    await receive('12009', 'Other', 1700000000000);
    const list = (id: string) => shop.get('conversations?integrationId=' + id);
    const before = await list(channel);
    const second = await list(alternate);
    const id = before.conversations[0].id;
    const otherId = second.conversations[0].id;
    const {
      messages: [inbound, outbound],
    } = await shop.get(
      'conversations/' + id + '/messages?integrationId=' + channel
    );
    const {
      messages: [other],
    } = await shop.get(
      'conversations/' + otherId + '/messages?integrationId=' + alternate
    );
    expect((await mark(stranger, channel, id, inbound.id)).status).toBe(404);
    expect((await mark(shop, channel, otherId, other.id)).status).toBe(404);
    for (const forged of [
      other.id,
      outbound.id,
      undefined,
      { equals: inbound.id },
      inbound.id + '\0',
    ]) {
      expect((await mark(shop, channel, id, forged)).status).toBe(404);
    }
    expect(await list(channel)).toEqual(before);
    expect(await list(alternate)).toEqual(second);
    expect(provider).not.toHaveBeenCalled();
  });

  it('keeps the conversation open when reading it removes the last unread row', async () => {
    const channel = await shop.channel('12010');
    await receive('12010', 'Return request', 1700000000000);
    await liveViews(channel, async ({ reader, other, show }) => {
      show('Return request');
      await reader.findByText('Return request');
      (await other.findByRole('button', { name: /Return request/ })).click();
      await vi.waitFor(() => {
        expect(other.queryByRole('listitem')).toBeNull();
        expect(other.getByRole('log').textContent).toContain('Return request');
      });
      const {
        conversations: [row],
      } = await shop.get('conversations?integrationId=' + channel);
      const label = await shop.http(
        '/direct-messages/labels?integrationId=' + channel,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId: row.id, name: 'Returns' }),
        }
      );
      expect(label.ok).toBe(true);
      await vi.waitFor(() => {
        expect(other.getByRole('dialog').textContent).toContain('Returns');
        expect(other.queryByRole('listitem')).toBeNull();
      });
      await receive('12010', 'Delivery question', 1700000000001);
      await vi.waitFor(() => {
        expect(other.getByRole('listitem').textContent).toContain(
          'Delivery question'
        );
        expect(other.getByRole('log').textContent).toContain(
          'Delivery question'
        );
      });
    });
  });

  it('leaves reads untouched in receive-only mode, even if a stale client submits the read directly', async () => {
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    const channel = await shop.channel('12011');
    await receive('12011', 'View only', 1700000000000);
    const list = () => shop.get('conversations?integrationId=' + channel);
    const before = await list();
    const row = before.conversations[0];
    const {
      messages: [item],
    } = await shop.get(
      'conversations/' + row.id + '/messages?integrationId=' + channel
    );
    await liveViews(
      channel,
      async ({ reader, other, show, reads }) => {
        show('View only');
        await other.findByText('View only');
        (await reader.findByRole('button', { name: /View only/ })).click();
        await reader.findByRole('log');
        expect((await mark(shop, channel, row.id, item.id)).status).toBe(403);
        expect(reads).toEqual([]);
        expect(await list()).toEqual(before);
        expect(provider).not.toHaveBeenCalled();
      },
      false
    );
  });

  it('drops a stale drawer when channel access is lost before the inbound becomes visible', async () => {
    const channel = await shop.channel('12012');
    await receive('12012', 'Visible later', 1700000000000);
    const list = () => shop.get('conversations?integrationId=' + channel);
    const before = await list();
    const setDisabled = (disabled: boolean) =>
      inbox.db.integration.update({
        where: { id: channel },
        data: { disabled },
      });
    await liveViews(channel, async ({ reader, show }) => {
      (await reader.findByRole('button', { name: /Visible later/ })).click();
      await reader.findByRole('log');
      await setDisabled(true);
      show('Visible later');
      await reader.findByText('Messaging is temporarily unavailable.');
      expect(reader.queryByRole('log')).toBeNull();
      await setDisabled(false);
      expect(await list()).toEqual(before);
      expect(provider).not.toHaveBeenCalled();
    });
  });
});
