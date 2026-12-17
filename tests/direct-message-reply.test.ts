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
import { dmDatabase, InboxHarness, startInbox } from './direct-message-harness';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

const action = Date.parse('2026-12-01T05:00:00Z');
const deadline = action + 86_400_000;
const channels = [
  ['facebook', '14001', ['pages_messaging', 'pages_manage_metadata']],
  [
    'instagram',
    '14002',
    ['instagram_manage_messages', 'pages_manage_metadata'],
  ],
  ['instagram-standalone', '14003', ['instagram_business_manage_messages']],
] as const;

describe.skipIf(!dmDatabase)('Manual replies', () => {
  let inbox: InboxHarness;
  const graph = vi.fn<typeof fetch>();
  beforeAll(async () => {
    inbox = await startInbox({ providers: [EncryptionService] });
  });
  beforeEach(() => {
    vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', undefined);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
    vi.stubGlobal('fetch', graph);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(deadline - 1);
  });
  afterEach(() => {
    vi.useRealTimers();
    graph.mockReset();
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await inbox.close();
    vi.unstubAllEnvs();
  });

  async function conversation(
    id: string,
    platform = 'facebook',
    grants: readonly string[] = channels[0][2],
    first: unknown = { message: { mid: 'question', text: 'STOP' } }
  ) {
    const shop = await inbox.workspace();
    const integrationId = await shop.channel(id, platform);
    await inbox.db.integration.update({
      where: { id: integrationId },
      data: {
        token: platform === 'instagram' ? 'page___other' : 'synthetic-token',
        directMessageCapability: { update: { grants: [...grants] } },
      },
    });
    const incoming = {
      sender: { id: '14999' },
      recipient: { id },
      timestamp: action,
    };
    const webhook = async (fields: object) => {
      const res = await inbox.deliver(
        {
          object: platform === 'facebook' ? 'page' : 'instagram',
          entry: [{ id, ...fields }],
        },
        platform,
        platform === 'instagram-standalone'
          ? 'local-instagram'
          : 'local-facebook'
      );
      expect(res.status).toBe(200);
    };
    const deliver = (...messaging: unknown[]) => webhook({ messaging });
    await deliver({ ...incoming, ...(first as object) });
    const query = '?integrationId=' + integrationId;
    const [conversationRow] = (await shop.get('conversations' + query))
      .conversations;
    const path = 'conversations/' + conversationRow.id + '/messages' + query;
    const history = () => shop.get(path);
    const request = (body: unknown, route = path) =>
      shop.http('/direct-messages/' + route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    return {
      shop,
      conversationRow,
      path,
      history,
      request,
      deliver,
      webhook,
      incoming,
      integrationId,
    };
  }

  it.each(channels)(
    'computes the exact standard deadline on %s reads',
    async (platform, id, grants) => {
      const { history } = await conversation(id, platform, grants);
      expect(await history()).toMatchObject({
        serverTime: new Date(deadline - 1).toISOString(),
        eligibility: {
          allowed: true,
          deadline: new Date(deadline).toISOString(),
        },
      });
      for (const now of [deadline, deadline + 1]) {
        vi.setSystemTime(now);
        expect(await history()).toMatchObject({
          eligibility: { allowed: false, reason: 'expired' },
        });
      }
      expect(graph).not.toHaveBeenCalled();
    }
  );

  const intent = { clientIdempotencyKey: 'request.1', text: '🦊'.repeat(2000) };
  const accepted = () =>
    Response.json({ recipient_id: '14999', message_id: 'm.reply' });

  it.each(channels)(
    'sends one human reply after STOP via %s, with no renewal or late dispatch',
    async (platform, account, grants) => {
      const id = account + '1';
      const { request, history } = await conversation(id, platform, grants);
      graph.mockResolvedValueOnce(accepted());
      const result = await request(intent);
      expect(result.status).toBe(200);
      const answer = await result.json();
      expect(answer).toMatchObject({
        message: {
          origin: 'manual',
          sendState: 'accepted',
          text: intent.text,
          acceptedAt: new Date(deadline - 1).toISOString(),
        },
        eligibility: {
          allowed: true,
          deadline: new Date(deadline).toISOString(),
        },
      });
      expect(graph).toHaveBeenCalledTimes(1);
      const [url, init] = graph.mock.calls[0];
      const host =
        platform === 'instagram-standalone'
          ? 'graph.instagram.com'
          : 'graph.facebook.com';
      expect(url).toBe(
        'https://' +
          host +
          '/v27.0/' +
          (platform === 'instagram' ? 'me' : id) +
          '/messages'
      );
      expect(init).toMatchObject({
        method: 'POST',
        headers: {
          Authorization:
            'Bearer ' + (platform === 'instagram' ? 'page' : 'synthetic-token'),
        },
      });
      expect(JSON.parse(String(init.body))).toEqual({
        recipient: { id: '14999' },
        message: {
          text: intent.text,
          ...(platform === 'facebook' && {
            metadata: expect.stringMatching(/^dm:/),
          }),
        },
        ...(platform === 'facebook' && { messaging_type: 'RESPONSE' }),
      });
      const sent = (await history()).messages;
      expect(sent).toMatchObject([
        { text: 'STOP' },
        {
          id: answer.message.id,
          origin: 'manual',
          sendState: 'accepted',
          text: intent.text,
        },
      ]);
      for (const now of [deadline, deadline + 1]) {
        vi.setSystemTime(now);
        const late = await request({
          ...intent,
          clientIdempotencyKey: 'late' + now,
        });
        expect(late.status).toBe(409);
        expect(await late.json()).toMatchObject({
          reason: 'expired',
          eligibility: { allowed: false },
        });
        expect((await history()).messages).toEqual(sent);
      }
      expect(graph).toHaveBeenCalledTimes(1);
    }
  );

  const ad = { source: 'ADS', type: 'OPEN_THREAD', ad_id: '1500' };
  const day = 86_400_000;
  const week = action + 7 * day;
  it('attributes the first ad message when recovery merges an unresolved delivery into an existing conversation', async () => {
    const { history, deliver, incoming, integrationId, conversationRow } =
      await conversation('15009');
    const scope = await inbox.db.directMessageCapability.findUniqueOrThrow({
      where: { integrationId },
    });
    const recovered = {
      accountId: '15009',
      correspondentId: incoming.sender.id,
      platformConversationId: 'fb-thread',
      direction: 'inbound' as const,
      type: 'text' as const,
      platformMessageId: 'question',
      occurredAt: new Date(action),
      text: 'STOP',
    };
    await inbox.archive.archive(scope, recovered);
    await deliver({
      ...incoming,
      timestamp: action + 1000,
      message: { mid: 'promo', text: 'Price?', referral: ad },
    });
    expect((await history()).eligibility.source).toBe('standard');
    // Graph can identify the message without returning webhook referral data.
    await inbox.archive.archive(scope, {
      ...recovered,
      occurredAt: new Date(action + 1000),
      platformMessageId: 'promo',
      text: 'Price?',
    });
    const result = await history();
    expect(result.conversation).toMatchObject({
      id: conversationRow.id,
      adReferral: true,
    });
    expect(result.messages).toMatchObject([
      { text: 'STOP' },
      { text: 'Price?', adReferral: true },
    ]);
    expect(result.eligibility).toMatchObject({
      source: 'ad',
      deadline: '2026-12-08T05:00:01.000Z',
    });
  });

  it('uses the first ad message, keeps later ordinary actions separate and never tags an ad response', async () => {
    const { deliver, incoming, history, request } = await conversation(
      '15001',
      'facebook',
      channels[0][2],
      {
        message: { mid: 'first', text: 'How much?', referral: ad },
      }
    );
    vi.setSystemTime(week - 1);
    await deliver({
      ...incoming,
      timestamp: action + 3 * day,
      message: { mid: 'second', text: 'Still available?' },
    });
    expect(await history()).toMatchObject({
      conversation: { adReferral: true },
      eligibility: {
        allowed: true,
        source: 'ad',
        deadline: '2026-12-08T05:00:00.000Z',
      },
      messages: [
        { text: 'How much?', adReferral: true },
        { text: 'Still available?' },
      ],
    });
    graph.mockResolvedValueOnce(accepted());
    expect((await request(intent)).status).toBe(200);
    expect(JSON.parse(String(graph.mock.calls[0][1]?.body))).toEqual({
      recipient: { id: '14999' },
      message: { text: intent.text, metadata: expect.stringMatching(/^dm:/) },
      messaging_type: 'RESPONSE',
    });
    const before = (await history()).messages;
    for (const now of [week, week + 1]) {
      vi.setSystemTime(now);
      const blocked = await request({
        ...intent,
        clientIdempotencyKey: 'late',
      });
      expect(await blocked.json()).toMatchObject({ reason: 'expired' });
      expect((await history()).messages).toEqual(before);
    }
    expect(graph).toHaveBeenCalledTimes(1);
    await deliver({
      ...incoming,
      timestamp: week,
      message: { mid: 'again', text: 'Another question' },
    });
    expect((await history()).eligibility).toMatchObject({
      allowed: true,
      source: 'standard',
      deadline: '2026-12-09T05:00:00.000Z',
    });
  });

  it.each(['click first', 'message first'])(
    'coalesces a separate referral and later inline proof, %s',
    async (order) => {
      const id = order === 'click first' ? '15002' : '15003';
      const shop = await inbox.workspace();
      const integrationId = await shop.channel(id, 'facebook');
      await inbox.db.directMessageCapability.update({
        where: { integrationId },
        data: { grants: [...channels[0][2]] },
      });
      const list = async () =>
        (await shop.get('conversations?integrationId=' + integrationId))
          .conversations;
      const send = async (entry: object) => {
        expect(
          (await inbox.deliver({ object: 'page', entry: [{ id, ...entry }] }))
            .status
        ).toBe(200);
      };
      const incoming = {
        sender: { id: '14999' },
        recipient: { id },
        timestamp: action,
      };
      const value = { ...incoming, timestamp: action - 5000, referral: ad };
      const click = { changes: [{ field: 'messaging_referrals', value }] };
      const first = { ...incoming, message: { mid: 'first', text: 'First' } };
      vi.setSystemTime(week - 1);
      if (order === 'click first') {
        await send(click);
        expect(await list()).toEqual([]);
      }
      await send({ messaging: [first] });
      const [row] = await list();
      const history = () =>
        shop.get(
          'conversations/' + row.id + '/messages?integrationId=' + integrationId
        );
      if (order === 'message first') {
        expect((await history()).eligibility.reason).toBe('expired');
        await send(click);
      }
      const original = await history();
      expect(original).toMatchObject({
        messages: [{ text: 'First', adReferral: true }],
        eligibility: {
          allowed: true,
          source: 'ad',
          deadline: '2026-12-08T05:00:00.000Z',
        },
      });
      await send({
        messaging: [
          value,
          { ...first, message: { ...first.message, referral: ad } },
        ],
      });
      await send(click);
      expect(await history()).toEqual(original);
      await send({
        messaging: [
          {
            ...incoming,
            timestamp: action + day,
            message: { mid: 'later', text: 'Later', referral: ad },
          },
        ],
      });
      expect(await history()).toMatchObject({
        eligibility: original.eligibility,
        messages: [{ adReferral: true }, { text: 'Later' }],
      });
      expect(graph).not.toHaveBeenCalled();
    }
  );

  const answer = {
    text: 'Your order is on its way.',
    clientIdempotencyKey: 'support1',
    inquiryAnswer: true,
  };
  const approve = async (
    integrationId: string,
    flags: Record<string, boolean | null> = {}
  ) =>
    inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: { humanAgentApproved: true, humanAgentEnabled: true, ...flags },
    });

  it.each(channels)(
    'selects Human Agent only for confirmed support on %s after the regular deadline',
    async (platform, id, grants) => {
      const { history, request, integrationId, path } = await conversation(
        id + '5',
        platform,
        grants
      );
      const before = (await history()).messages;
      vi.setSystemTime(deadline);
      vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', 'true');
      expect((await history()).capabilities.humanAgent).toBe(false);
      await approve(integrationId, { humanAgentApproved: false });
      expect((await request(answer)).status).toBe(409);
      await approve(integrationId, { humanAgentEnabled: false });
      expect((await request(answer)).status).toBe(409);
      await approve(integrationId);
      vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', undefined);
      expect((await request(answer)).status).toBe(409);
      vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', '1');
      vi.setSystemTime(deadline - 1);
      expect((await history()).eligibility).toMatchObject({
        allowed: true,
        source: 'standard',
        humanAgentDeadline: '2026-12-08T05:00:00.000Z',
      });
      vi.setSystemTime(deadline);
      expect(await history()).toMatchObject({
        capabilities: { humanAgent: true, typing: false },
        eligibility: {
          allowed: true,
          source: 'human_agent',
          deadline: '2026-12-08T05:00:00.000Z',
        },
      });
      expect(
        (
          await request(
            { active: true },
            path.replace('/messages?', '/typing?')
          )
        ).status
      ).toBe(403);
      for (const payload of [
        intent,
        { ...answer, inquiryAnswer: false },
        { ...answer, tag: 'HUMAN_AGENT' },
        { ...answer, origin: 'commentAutomation' },
      ])
        expect((await request(payload)).status).toBe(400);
      expect((await history()).messages).toEqual(before);
      expect(graph).not.toHaveBeenCalled();
      vi.setSystemTime(week - 1);
      graph.mockResolvedValueOnce(accepted());
      expect(await (await request(answer)).json()).toMatchObject({
        message: {
          origin: 'manual',
          tag: 'HUMAN_AGENT',
          sendState: 'accepted',
        },
      });
      expect(JSON.parse(String(graph.mock.calls[0][1]?.body))).toEqual({
        recipient: { id: '14999' },
        message: {
          text: answer.text,
          ...(platform === 'facebook' && {
            metadata: expect.stringMatching(/^dm:/),
          }),
        },
        tag: 'HUMAN_AGENT',
        ...(platform !== 'instagram-standalone' && {
          messaging_type: 'MESSAGE_TAG',
        }),
      });
      const sent = (await history()).messages;
      expect(sent.at(-1).tag).toBe('HUMAN_AGENT');
      for (const now of [week, week + 1]) {
        vi.setSystemTime(now);
        const late = await request({ ...answer, clientIdempotencyKey: 'late' });
        expect(await late.json()).toMatchObject({
          reason: 'expired',
          eligibility: { allowed: false },
        });
        expect((await history()).messages).toEqual(sent);
      }
      expect(graph).toHaveBeenCalledTimes(1);
    }
  );

  it('latches a Human Agent denial for this channel until explicit re-enablement, without blocking standard replies', async () => {
    vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', 'true');
    vi.setSystemTime(deadline + 1);
    const { history, request, integrationId, incoming, deliver } =
      await conversation('15004');
    const other = await conversation('15005');
    await approve(integrationId);
    await approve(other.integrationId);
    graph.mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: 10,
            message:
              'App does not have permission for HUMAN_AGENT. Private diagnostic.',
          },
        },
        { status: 403 }
      )
    );
    const alert = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = await (await request(answer)).json();
      expect(result).toMatchObject({
        message: {
          sendState: 'failed',
          tag: 'HUMAN_AGENT',
          failureReason: 'human_agent_rejected',
        },
        eligibility: { allowed: false, reason: 'human_agent_rejected' },
        capabilities: { send: true, humanAgent: false },
      });
      expect(alert).toHaveBeenCalledWith(
        'direct_messages.human_agent_rejected',
        { integrationId }
      );
      expect(JSON.stringify([result, alert.mock.calls])).not.toContain(
        'Private diagnostic'
      );
    } finally {
      alert.mockRestore();
    }
    const before = (await history()).messages;
    expect((await other.history()).eligibility.allowed).toBe(true);
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: {
        probeId: 'fresh-probe',
        probedAt: new Date(),
        grants: [...channels[0][2]],
        status: 'ready',
      },
    });
    const next = { ...answer, clientIdempotencyKey: 'support2' };
    expect(await (await request(next)).json()).toMatchObject({
      reason: 'human_agent_rejected',
    });
    await approve(integrationId);
    expect((await history()).eligibility.allowed).toBe(false);
    expect((await history()).messages).toEqual(before);
    expect(graph).toHaveBeenCalledTimes(1);
    await deliver({
      ...incoming,
      timestamp: deadline,
      message: { mid: 'new', text: 'Help' },
    });
    graph.mockResolvedValueOnce(accepted());
    expect((await request(intent)).status).toBe(200);
    expect(JSON.parse(String(graph.mock.calls[1][1]?.body))).not.toHaveProperty(
      'tag'
    );
    vi.setSystemTime(deadline + day);
    expect((await history()).eligibility.reason).toBe('human_agent_rejected');
    await approve(integrationId, { humanAgentRejectedAt: null });
    graph.mockResolvedValueOnce(Response.json({ message_id: 'new-reply' }));
    expect(await (await request(next)).json()).toMatchObject({
      message: { tag: 'HUMAN_AGENT', sendState: 'accepted' },
    });
  });

  it('falls back to standard replies with incomplete attribution and never counts a click as the ad message', async () => {
    const { history, deliver, incoming, request } = await conversation(
      '15006',
      'facebook',
      channels[0][2],
      {
        message: {
          mid: 'no-ad',
          text: 'Question',
          referral: { ...ad, ad_id: '0' },
        },
      }
    );
    await deliver(
      {
        ...incoming,
        message: {
          mid: 'no-id',
          text: 'Question',
          referral: { source: 'ADS' },
        },
      },
      {
        ...incoming,
        message: {
          mid: 'no-source',
          text: 'Question',
          referral: { ad_id: '500' },
        },
      },
      {
        ...incoming,
        message: {
          mid: 'link',
          text: 'Question',
          referral: { ...ad, source: 'SHORTLINK' },
        },
      },
      { ...incoming, timestamp: action + 1000, referral: ad },
      {
        ...incoming,
        timestamp: action + 2000,
        postback: { title: 'Menu', payload: 'unverified' },
      }
    );
    vi.setSystemTime(deadline);
    const before = await history();
    expect(before.eligibility).toMatchObject({
      source: 'standard',
      reason: 'expired',
    });
    expect(before.messages).toHaveLength(5);
    expect((await request(intent)).status).toBe(409);
    expect((await history()).messages).toEqual(before.messages);
    expect(graph).not.toHaveBeenCalled();
  });

  it('uses a verified CTA for human support, but only the following message anchors the ad window', async () => {
    vi.stubEnv('DIRECT_MESSAGES_HUMAN_AGENT_ENABLED', 'true');
    const { history, integrationId, incoming, deliver } = await conversation(
      '15007',
      'facebook',
      channels[0][2],
      {
        postback: { title: 'Get started', payload: 'CTA', referral: ad },
      }
    );
    await approve(integrationId);
    vi.setSystemTime(deadline + 1);
    expect((await history()).eligibility).toMatchObject({
      source: 'human_agent',
      allowed: true,
      deadline: '2026-12-08T05:00:00.000Z',
    });
    const question = {
      ...incoming,
      timestamp: deadline,
      message: { mid: 'first-question', text: 'Question' },
    };
    await deliver(question);
    expect((await history()).eligibility).toMatchObject({
      source: 'ad',
      deadline: '2026-12-09T05:00:00.000Z',
    });
    await deliver({
      ...question,
      timestamp: action + 2000,
      message: { mid: 'earlier', text: 'First question' },
    });
    const corrected = await history();
    expect(corrected.eligibility).toMatchObject({
      source: 'ad',
      deadline: '2026-12-08T05:00:02.000Z',
      humanAgentDeadline: '2026-12-09T05:00:00.000Z',
    });
    expect(
      corrected.messages.filter((item: any) => item.adReferral)
    ).toMatchObject([{ text: 'First question' }]);
    vi.setSystemTime(week + 2000);
    expect((await history()).eligibility).toMatchObject({
      source: 'human_agent',
      deadline: '2026-12-09T05:00:00.000Z',
    });
    expect(graph).not.toHaveBeenCalled();
  });

  const inboxRequest = globalThis.fetch;
  it.each(channels.slice(0, 2))(
    'quotes an archived message on %s and binds retries and replays to that target',
    async (platform, account, grants) => {
      const { history, request } = await conversation(
        account + '66',
        platform,
        grants
      );
      const [question] = (await history()).messages;
      expect(question.quoteTarget).toBe(true);
      const payload = {
        clientIdempotencyKey: 'quote.1',
        text: 'This one',
        quoteMessageId: question.id,
      };
      graph.mockResolvedValueOnce(
        Response.json({ error: { code: 100 } }, { status: 400 })
      );
      const first = await (await request(payload)).json();
      expect(first.message).toMatchObject({
        sendState: 'failed',
        quote: { id: question.id, type: 'text', text: 'STOP' },
      });
      graph.mockResolvedValueOnce(accepted());
      const retry = await (
        await request({ retryMessageId: first.message.id, expectedAttempt: 1 })
      ).json();
      expect(retry.message).toMatchObject({
        sendState: 'accepted',
        quote: first.message.quote,
      });
      expect((await (await request(payload)).json()).message.quote).toEqual(
        first.message.quote
      );
      const conflict = await request({
        ...payload,
        quoteMessageId: retry.message.id,
      });
      expect((await conflict.json()).reason).toBe('key_conflict');
      expect(graph).toHaveBeenCalledTimes(2);
      for (const [, init] of graph.mock.calls) {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          message: { text: 'This one' },
          reply_to: { mid: 'question' },
        });
      }
      const saved = (await history()).messages.find(
        (m: any) => m.id === retry.message.id
      );
      expect(saved.quote).toEqual(first.message.quote);
      expect(saved).not.toHaveProperty('replyToId');
    }
  );

  it('rejects foreign quote targets, bare platform IDs, mixed payloads and unsupported login modes', async () => {
    const a = await conversation('14431');
    const b = await conversation('14432');
    const ig = await conversation('14433', channels[2][0], channels[2][2]);
    const quoteMessageId = (await a.history()).messages[0].id;
    const body = {
      text: 'No',
      quoteMessageId,
      clientIdempotencyKey: 'local.1',
    };
    expect((await (await b.request(body)).json()).reason).toBe(
      'quote_unavailable'
    );
    expect(
      (await a.request({ ...body, quoteMessageId: 'question' })).status
    ).toBe(400);
    expect(
      (await a.request({ ...body, uploadId: quoteMessageId })).status
    ).toBe(400);
    const igId = (await ig.history()).messages[0].id;
    expect(
      (await (await ig.request({ ...body, quoteMessageId: igId })).json())
        .reason
    ).toBe('quote_unavailable');
    expect(graph).not.toHaveBeenCalled();
  });

  it('returns the current policy version when replaying an older accepted message', async () => {
    const { request, history } = await conversation('17035');
    graph
      .mockResolvedValueOnce(accepted())
      .mockRejectedValueOnce(Error('lost'));
    const original = await (await request(intent)).json();
    const pending = await (
      await request({
        clientIdempotencyKey: 'another',
        text: 'Next',
      })
    ).json();
    const current = await history();
    const replay = await (await request(intent)).json();
    expect(original.policyVersion).toBe(original.message.version);
    expect(pending.policyVersion).toBe(current.version);
    expect(replay).toMatchObject({
      policyVersion: current.version,
      eligibility: { allowed: false, reason: 'confirmation_pending' },
      message: {
        id: original.message.id,
        version: original.message.version,
        sendState: 'accepted',
      },
    });
    expect(replay.policyVersion).not.toBe(replay.message.version);
    expect(graph).toHaveBeenCalledTimes(2);
  });

  it('binds a workspace key to its conversation and text across instances, including an in-flight replay', async () => {
    const peer = await startInbox({ providers: [EncryptionService] });
    try {
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      const { request, history, path, shop, deliver, incoming, integrationId } =
        await conversation('14004');
      const second = async (body: unknown) =>
        inboxRequest(peer.base + '/direct-messages/' + path, {
          method: 'POST',
          headers: { ...shop.headers, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      let pending!: Promise<Response>;
      let replay!: Response;
      graph.mockImplementationOnce(async () => {
        pending = second(intent);
        replay = await pending;
        return accepted();
      });
      const sent = await request(intent);
      expect(sent.status).toBe(200);
      const result = await sent.json();
      expect(replay.status).toBe(200);
      expect(await replay.json()).toMatchObject({
        message: { id: result.message.id, sendState: 'sending' },
      });
      expect(await (await second(intent)).json()).toMatchObject({
        message: { id: result.message.id, sendState: 'accepted' },
      });
      const conflict = await request({ ...intent, text: 'different' });
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({ reason: 'key_conflict' });
      await deliver({
        ...incoming,
        sender: { id: '14998' },
        message: { mid: 'next', text: 'hello' },
      });
      const other = (
        await shop.get('conversations?integrationId=' + integrationId)
      ).conversations.find((c: any) => c.correspondentId === '14998');
      expect(
        (
          await request(
            intent,
            'conversations/' +
              other.id +
              '/messages?integrationId=' +
              integrationId
          )
        ).status
      ).toBe(409);
      expect((await history()).messages).toHaveLength(2);
      expect(graph).toHaveBeenCalledTimes(1);
    } finally {
      await peer.close();
    }
  });

  it.each(['first', 'last'])(
    'merges the platform echo arriving %s into the original visible message',
    async (order) => {
      const { history, request, deliver, incoming, shop, integrationId } =
        await conversation('14005' + (order === 'first' ? 1 : 2));
      const echo = {
        recipient: incoming.sender,
        sender: incoming.recipient,
        timestamp: deadline - 1,
        message: { mid: 'm.reply', text: 'Reply', is_echo: true },
      };
      let inFlight: any;
      graph.mockImplementationOnce(async () => {
        inFlight = (await history()).messages.at(-1);
        if (order === 'first') await deliver(echo);
        return accepted();
      });
      const response = await request({ ...intent, text: 'Reply' });
      expect(response.status).toBe(200);
      await deliver(echo, echo);
      expect(inFlight).toMatchObject({ sendState: 'sending', text: 'Reply' });
      expect(await response.json()).toMatchObject({
        message: { id: inFlight.id, sendState: 'accepted' },
      });
      expect(await history()).toMatchObject({
        messages: [
          { text: 'STOP' },
          { id: inFlight.id, origin: 'manual', sendState: 'accepted' },
        ],
        eligibility: { deadline: new Date(deadline).toISOString() },
      });
      expect(
        (await shop.get('conversations?integrationId=' + integrationId))
          .conversations
      ).toMatchObject([{ preview: 'Reply', unreadCount: 1 }]);
      expect(graph).toHaveBeenCalledTimes(1);
    }
  );

  it('keeps invalid or stale submissions outside the archive, returning the current block reason', async () => {
    const { request, history, integrationId, path } = await conversation(
      '14006'
    );
    const original = await history();
    const denied = async (body: unknown, status: number, reason: string) => {
      const response = await request(body);
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({
        reason,
        eligibility: expect.any(Object),
      });
    };
    const other = await inbox.workspace();
    await other.channel('14006');
    const outsider = await other.http('/direct-messages/' + path, {
      method: 'POST',
      body: JSON.stringify(intent),
      headers: { 'content-type': 'application/json' },
    });
    expect(outsider.status).toBe(404);
    for (const body of [
      { ...intent, text: intent.text + ' ' },
      { ...intent, text: '  ' },
      { ...intent, tag: 'HUMAN_AGENT' },
      { ...intent, recipient: 'stranger' },
      { text: 'keyless' },
    ])
      await denied(body, 400, 'invalid_message');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    await denied(intent, 403, 'read_only');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const revoke = async (grants: string[]) =>
      inbox.db.directMessageCapability.update({
        where: { integrationId },
        data: { grants },
      });
    await revoke(['pages_manage_metadata']);
    await denied(intent, 403, 'missing_consent');
    await revoke([...channels[0][2]]);
    expect((await history()).messages).toEqual(original.messages);
    const cold = await conversation('14007', 'facebook', channels[0][2], {
      postback: { title: 'Open', payload: 'ordinary' },
    });
    const blocked = await cold.request(intent);
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ reason: 'unknown_window' });
    expect((await cold.history()).messages).toHaveLength(1);
    expect(graph).not.toHaveBeenCalled();
  });

  it('reserves one dispatch at a time and holds uncertainty without retrying', async () => {
    const { request, history } = await conversation('14008');
    let busy!: Response;
    const another = { ...intent, clientIdempotencyKey: 'next' };
    graph.mockImplementationOnce(async () => {
      busy = await request(another);
      throw Error('synthetic timeout with private details');
    });
    const sent = await request(intent);
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ reason: 'sending' });
    const result = await sent.json();
    expect(result).toMatchObject({
      message: { sendState: 'sending', failureReason: 'confirmation_pending' },
      eligibility: { allowed: false, reason: 'confirmation_pending' },
    });
    expect(await (await request(intent)).json()).toMatchObject({
      message: { id: result.message.id, failureReason: 'confirmation_pending' },
    });
    expect(await (await request(another)).json()).toMatchObject({
      reason: 'confirmation_pending',
    });
    const current = await history();
    expect(current.eligibility).toMatchObject({
      allowed: false,
      reason: 'confirmation_pending',
    });
    expect(current.messages).toHaveLength(2);
    expect(JSON.stringify(current)).not.toContain('private details');
    expect(graph).toHaveBeenCalledTimes(1);
  });

  it('shows a safe provider window rejection and updates policy through changes until a new customer action', async () => {
    const {
      request,
      history,
      deliver,
      incoming,
      conversationRow,
      integrationId,
      shop,
    } = await conversation('14009');
    const old = await history();
    const changes = async () =>
      shop.get(
        'conversations/changes?' +
          new URLSearchParams({
            integrationId,
            conversationId: conversationRow.id,
            sinceVersion: old.version,
            checkpoint: old.checkpoint,
          })
      );
    graph.mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: 10,
            error_subcode: 2534022,
            message: 'private failure',
          },
        },
        { status: 400 }
      )
    );
    const result = await (await request(intent)).json();
    expect(result).toMatchObject({
      message: { sendState: 'failed', failureReason: 'window_rejected' },
      eligibility: { allowed: false, reason: 'window_rejected' },
    });
    expect(await changes()).toMatchObject({
      eligibility: { allowed: false, reason: 'window_rejected' },
      messages: [{ id: result.message.id, failureReason: 'window_rejected' }],
    });
    expect((await (await request(intent)).json()).message.id).toBe(
      result.message.id
    );
    expect(
      (await request({ ...intent, clientIdempotencyKey: 'other' })).status
    ).toBe(409);
    expect(JSON.stringify(await history())).not.toContain('private failure');
    await deliver({
      ...incoming,
      timestamp: deadline - 1,
      message: { mid: 'again', text: 'Please help' },
    });
    expect((await changes()).eligibility.allowed).toBe(true);
    expect(graph).toHaveBeenCalledTimes(1);
  });

  it('sends only short supported typing actions without a timeline entry or a window exemption', async () => {
    const { request, path, history } = await conversation('14010');
    const typing = path.replace('/messages?', '/typing?');
    const before = await history();
    expect(before.capabilities.typing).toBe(true);
    for (const active of [true, false]) {
      graph.mockResolvedValueOnce(Response.json({ recipient_id: '14999' }));
      expect((await request({ active }, typing)).status).toBe(200);
      expect(JSON.parse(String(graph.mock.calls.at(-1)?.[1]?.body))).toEqual({
        recipient: { id: '14999' },
        sender_action: active ? 'typing_on' : 'typing_off',
      });
    }
    vi.setSystemTime(deadline);
    expect((await request({ active: true }, typing)).status).toBe(409);
    expect((await history()).messages).toEqual(before.messages);
    expect((await history()).version).toBe(before.version);
    expect(graph).toHaveBeenCalledTimes(2);
  });

  it('keeps history readable and blocks sending after a provider grant rejection until the next successful probe', async () => {
    const { request, history, integrationId } = await conversation('14012');
    graph.mockResolvedValueOnce(
      Response.json(
        { error: { code: 200, message: 'private details' } },
        { status: 403 }
      )
    );
    const first = await request(intent);
    expect(await first.json()).toMatchObject({
      message: { sendState: 'failed', failureReason: 'missing_consent' },
      eligibility: { allowed: false, reason: 'missing_consent' },
    });
    const original = await history();
    expect(original.capabilities.send).toBe(false);
    const second = await request({ ...intent, clientIdempotencyKey: 'other' });
    expect(second.status).toBe(403);
    expect((await history()).messages).toEqual(original.messages);
    expect(graph).toHaveBeenCalledTimes(1);
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: { probeId: 'fresh-reply-probe' },
    });
    expect((await history()).eligibility.allowed).toBe(true);
  });

  it('keeps delivery before the response separate from an older-message read watermark', async () => {
    const {
      request,
      deliver,
      incoming,
      history,
      shop,
      conversationRow,
      integrationId,
    } = await conversation('17001');
    const delivery = {
      ...incoming,
      timestamp: deadline + 1,
      delivery: { mids: ['m.reply'], watermark: deadline },
    };
    graph.mockImplementationOnce(async () => {
      await deliver(delivery);
      return accepted();
    });
    const { message } = await (await request(intent)).json();
    expect(message).toMatchObject({
      acceptedAt: new Date(deadline - 1).toISOString(),
      deliveredAt: new Date(deadline + 1).toISOString(),
      readAt: null,
    });
    await deliver({
      ...incoming,
      timestamp: deadline + 2,
      message: { mid: 'next', text: 'Again' },
    });
    const before = await history();
    const seen = {
      ...incoming,
      timestamp: deadline + 4,
      read: { watermark: deadline },
    };
    await deliver(seen, delivery);
    const after = await history();
    expect(after.messages).toMatchObject([
      { readAt: null },
      {
        id: message.id,
        readAt: new Date(deadline + 4).toISOString(),
        deliveredAt: message.deliveredAt,
      },
      { readAt: null },
    ]);
    expect(
      await shop.get(
        'conversations/changes?' +
          new URLSearchParams({
            integrationId,
            conversationId: conversationRow.id,
            sinceVersion: before.version,
            checkpoint: before.checkpoint,
          })
      )
    ).toMatchObject({
      messages: [
        { id: message.id, readAt: new Date(deadline + 4).toISOString() },
      ],
    });
    await deliver(seen, {
      ...seen,
      timestamp: deadline + 3,
      read: { watermark: action },
    });
    expect((await history()).version).toBe(after.version);
    expect(graph).toHaveBeenCalledTimes(1);
  });

  it('keeps an empty Meta 429 retryable on the same row and honors Retry-After before the next send', async () => {
    vi.setSystemTime(action + 5000);
    const { request, history } = await conversation('17029');
    graph.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '30' } })
    );
    const { message } = await (await request(intent)).json();
    expect(message).toMatchObject({
      sendState: 'failed',
      failureReason: 'throttled',
    });
    const retry = { retryMessageId: message.id, expectedAttempt: 1 };
    vi.setSystemTime(action + 34999);
    expect((await request(retry)).status).toBe(429);
    expect(graph).toHaveBeenCalledTimes(1);
    vi.setSystemTime(action + 35000);
    graph.mockResolvedValueOnce(accepted());
    expect(await (await request(retry)).json()).toMatchObject({
      message: { id: message.id, sendState: 'accepted' },
    });
    expect((await history()).messages).toHaveLength(2);
    expect(graph).toHaveBeenCalledTimes(2);
  });

  it('retries one failed attempt in place, with fresh access and window checks even for concurrent duplicates', async () => {
    const { request, history, integrationId, path } = await conversation(
      '17002'
    );
    const rejected = () =>
      Response.json(
        { error: { code: 100, message: 'private reason' } },
        { status: 400 }
      );
    graph.mockResolvedValueOnce(rejected());
    const { message } = await (await request(intent)).json();
    expect(message).toMatchObject({
      sendState: 'failed',
      failureReason: 'platform_rejected',
      attempt: 1,
    });
    const retry = { retryMessageId: message.id, expectedAttempt: 1 };
    const original = await history();
    const other = await conversation('17003');
    expect((await other.request(retry, path)).status).toBe(404);
    expect((await other.request(retry)).status).toBe(404);
    expect((await request({ ...retry, text: 'change' })).status).toBe(400);
    expect(
      (await request({ ...retry, retryMessageId: original.messages[0].id }))
        .status
    ).toBe(404);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    expect((await request(retry)).status).toBe(403);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    const consent = (grants: string[]) =>
      inbox.db.directMessageCapability.update({
        where: { integrationId },
        data: { grants },
      });
    await consent(['pages_manage_metadata']);
    expect(await (await request(retry)).json()).toMatchObject({
      reason: 'missing_consent',
    });
    await consent([...channels[0][2]]);
    vi.setSystemTime(deadline);
    expect(await (await request(retry)).json()).toMatchObject({
      reason: 'expired',
    });
    expect((await history()).messages).toEqual(original.messages);
    expect(graph).toHaveBeenCalledTimes(1);
    vi.setSystemTime(deadline - 1);
    graph.mockResolvedValueOnce(rejected());
    const race = await Promise.all([request(retry), request(retry)]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await request(retry)).status).toBe(409);
    expect(graph).toHaveBeenCalledTimes(2);
    graph.mockResolvedValueOnce(accepted());
    const again = { ...retry, expectedAttempt: 2 };
    expect(await (await request(again)).json()).toMatchObject({
      message: {
        id: message.id,
        attempt: 3,
        sendState: 'accepted',
        failureReason: null,
      },
    });
    expect((await request({ ...retry, expectedAttempt: 3 })).status).toBe(409);
    expect((await request({ ...intent, text: 'changed' })).status).toBe(409);
    expect((await (await request(intent)).json()).message.id).toEqual(
      message.id
    );
    expect((await history()).messages).toMatchObject([
      { text: 'STOP' },
      { id: message.id, attempt: 3, sendState: 'accepted' },
    ]);
    expect(graph).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(await history())).not.toContain('private reason');
    expect(
      new Set(
        graph.mock.calls.map(
          ([, request]) => JSON.parse(String(request?.body)).message.metadata
        )
      ).size
    ).toBe(3);
    for (const [, response] of graph.mock.calls)
      expect(JSON.parse(String(response?.body)).message.text).toBe(intent.text);
  });

  it.each(['after timeout', 'before timeout'])(
    'confirms only a correlated Page echo %s',
    async (order) => {
      const { request, history, deliver, incoming } = await conversation(
        order === 'after timeout' ? '17005' : '17006'
      );
      const echo = (mid: string, metadata?: string) => ({
        sender: incoming.recipient,
        recipient: incoming.sender,
        timestamp: deadline - 1,
        message: { mid, metadata, text: 'Same', is_echo: true },
      });
      let correlation: string;
      const content = { ...intent, text: 'Same' };
      graph.mockImplementationOnce(async (_, init) => {
        correlation = JSON.parse(String(init.body)).message.metadata;
        if (order === 'before timeout')
          await deliver(echo('manual', correlation));
        throw Error('lost response');
      });
      const { message } = await (await request(content)).json();
      expect(correlation!).toMatch(/^dm:[a-f0-9-]{36}$/);
      expect(message.sendState).toBe(
        order === 'after timeout' ? 'sending' : 'accepted'
      );
      expect(JSON.stringify(message)).not.toContain(correlation!);
      await deliver(echo('external'));
      if (order === 'after timeout') {
        expect((await history()).eligibility.reason).toEqual(
          'confirmation_pending'
        );
        expect(
          (await request({ retryMessageId: message.id, expectedAttempt: 1 }))
            .status
        ).toBe(409);
      }
      await deliver(echo('manual', correlation!), echo('manual', correlation!));
      const current = await history();
      expect(current.eligibility.allowed).toBe(true);
      expect(current.messages).toHaveLength(3);
      expect(current.messages).toContainEqual(
        expect.objectContaining({
          id: message.id,
          origin: 'manual',
          sendState: 'accepted',
          failureReason: null,
        })
      );
      expect(current.messages).toContainEqual(
        expect.objectContaining({ origin: null, text: 'Same' })
      );
      expect((await (await request(content)).json()).message.id).toEqual(
        message.id
      );
      expect(graph).toHaveBeenCalledTimes(1);
    }
  );

  it.each(channels.slice(1))(
    'stores an exact %s seen event before the message without marking neighbors',
    async (platform, account, grants) => {
      const { webhook, incoming, request, history } = await conversation(
        account + '17',
        platform,
        grants
      );
      const value = {
        ...incoming,
        timestamp: deadline,
        read: { mid: 'm.reply' },
      };
      await webhook({ changes: [{ field: 'messaging_seen', value }] });
      expect((await history()).messages).toHaveLength(1);
      graph.mockResolvedValueOnce(accepted());
      await request(intent);
      graph.mockResolvedValueOnce(Response.json({ message_id: 'other' }));
      await request({ ...intent, clientIdempotencyKey: 'another' });
      const messages = (await history()).messages;
      expect(messages).toHaveLength(3);
      expect(messages.filter((m: any) => m.readAt)).toMatchObject([
        { readAt: new Date(deadline).toISOString(), deliveredAt: null },
      ]);
      expect(graph).toHaveBeenCalledTimes(2);
    }
  );

  it('never assigns a stale Page watermark to a later retry in an older bubble', async () => {
    const { request, history, incoming, deliver } = await conversation('17007');
    vi.setSystemTime(action + 1000);
    graph.mockResolvedValueOnce(
      Response.json({ error: { code: 100 } }, { status: 400 })
    );
    const { message } = await (await request(intent)).json();
    vi.setSystemTime(action + 3000);
    graph.mockResolvedValueOnce(accepted());
    const answer = await request({
      retryMessageId: message.id,
      expectedAttempt: 1,
    });
    expect(answer.status).toBe(200);
    await deliver({
      ...incoming,
      timestamp: action + 4000,
      read: { watermark: action + 2000 },
    });
    expect((await history()).messages.at(-1)).toMatchObject({
      id: message.id,
      readAt: null,
    });
    await deliver({
      ...incoming,
      timestamp: action + 5000,
      read: { watermark: action + 3000 },
    });
    expect((await history()).messages.at(-1).readAt).toBe(
      new Date(action + 5000).toISOString()
    );
    expect(graph).toHaveBeenCalledTimes(2);
  });

  it('shows an abandoned dispatch as unconfirmed using the durable reservation alone', async () => {
    const { request, history } = await conversation('17008');
    let observed: any;
    graph.mockImplementationOnce(async () => {
      // No completion or timeout has been written by the dispatching API.
      vi.setSystemTime(deadline + 30000);
      observed = await history();
      return accepted();
    });
    expect((await request(intent)).status).toBe(200);
    expect(observed).toMatchObject({
      eligibility: { allowed: false, reason: 'confirmation_pending' },
      messages: [
        { text: 'STOP' },
        { sendState: 'sending', failureReason: 'confirmation_pending' },
      ],
    });
    expect((await history()).messages.at(-1)).toMatchObject({
      sendState: 'accepted',
      failureReason: null,
    });
    expect(graph).toHaveBeenCalledTimes(1);
  });
  it.each(channels.slice(1))(
    'DM review - %s reconciles an identified Instagram echo only after manual verification',
    async (platform, id, grants) => {
      vi.setSystemTime(action + 5000);
      const { request, deliver, history, incoming, path } = await conversation(
        id,
        platform,
        grants
      );
      graph.mockRejectedValueOnce(Error('response lost'));
      const first = { clientIdempotencyKey: 'first-reply', text: 'Answer' };
      const pending = await (await request(first)).json();
      expect(pending.message.failureReason).toBe('confirmation_pending');
      const route = path.replace(
        '/messages?',
        '/messages/' + pending.message.id + '/review?'
      );
      const review = {
        checkedInstagram: true,
        expectedAttempt: 1,
        echoId: null,
      };
      expect((await request(review, route)).status).toBe(409);
      vi.setSystemTime(action + 60 * 60 * 1000);
      await deliver({
        sender: incoming.recipient,
        recipient: incoming.sender,
        timestamp: action + 5100,
        message: { mid: 'real', text: 'Answer', is_echo: true },
      });
      await deliver({
        ...incoming,
        timestamp: action + 61 * 1000,
        message: { mid: 'next-question', text: 'Hello again' },
      });
      const next = {
        clientIdempotencyKey: 'second-reply',
        text: 'Different response',
      };
      expect((await request(next)).status).toBe(409);
      const state = await history();
      expect(state.eligibility.reason).toBe('confirmation_pending');
      expect(
        state.messages.filter((m: { text: string }) => m.text === 'Answer')
      ).toHaveLength(2);
      const echo = state.messages.find(
        (m: { sendState: string }) => m.sendState === 'accepted'
      );
      expect(state.instagramReview).toMatchObject({
        messageId: pending.message.id,
        attempt: 1,
        echoes: [{ id: echo.id }],
      });
      expect(
        (await request({ ...review, checkedInstagram: false }, route)).status
      ).toBe(400);
      expect(
        (await request({ ...review, echoId: state.messages[0].id }, route))
          .status
      ).toBe(409);
      expect(
        (await request({ ...review, expectedAttempt: 2 }, route)).status
      ).toBe(409);
      const exact = { ...review, echoId: echo.id };
      const results = await Promise.all([
        request(exact, route),
        request(exact, route),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const reconciled = await history();
      expect(reconciled.eligibility.allowed).toBe(true);
      expect(
        reconciled.messages.filter((m: { text: string }) => m.text === 'Answer')
      ).toMatchObject([
        {
          id: pending.message.id,
          sendState: 'accepted',
          reviewedAt: new Date().toISOString(),
          acceptedAt: new Date(action + 5100).toISOString(),
        },
      ]);
      expect((await (await request(first)).json()).message.id).toBe(
        pending.message.id
      );
      expect(
        (
          await request({
            retryMessageId: pending.message.id,
            expectedAttempt: 1,
          })
        ).status
      ).toBe(409);
      expect(graph).toHaveBeenCalledTimes(1);
      graph.mockResolvedValueOnce(accepted());
      expect((await request(next)).status).toBe(200);
      expect(graph).toHaveBeenCalledTimes(2);
    }
  );

  it.each(channels.slice(1))(
    'closes an unverifiable %s attempt after inspection without inventing acceptance or retrying',
    async (platform, id, grants) => {
      vi.setSystemTime(action + 5000);
      const { request, deliver, history, incoming, path } = await conversation(
        id + '33',
        platform,
        grants
      );
      graph.mockRejectedValueOnce(Error('lost'));
      const first = { clientIdempotencyKey: 'uncertain', text: 'Thanks' };
      const pending = await (await request(first)).json();
      const route = path.replace(
        '/messages?',
        '/messages/' + pending.message.id + '/review?'
      );
      const review = {
        checkedInstagram: true,
        expectedAttempt: 1,
        echoId: null,
      };
      vi.setSystemTime(action + 65000);
      for (const mid of ['external', 'second-external']) {
        await deliver({
          sender: incoming.recipient,
          recipient: incoming.sender,
          timestamp: action + 5100,
          message: { mid, text: first.text, is_echo: true },
        });
      }
      const before = await history();
      expect(before.instagramReview.echoes).toEqual([]);
      const external = before.messages.find(
        (m: { sendState: string }) => m.sendState === 'accepted'
      );
      expect(
        (await request({ ...review, echoId: external.id }, route)).status
      ).toBe(409);
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
      expect((await request(review, route)).status).toBe(403);
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
      expect((await request(review, route)).status).toBe(409);
      expect(before.instagramReview.canCloseUnconfirmed).toBe(false);
      expect(
        (await request({ ...first, clientIdempotencyKey: 'fresh-key' })).status
      ).toBe(409);
      expect(graph).toHaveBeenCalledTimes(1);
      await deliver({
        ...incoming,
        timestamp: action + 63000,
        message: { mid: 'question-two', text: 'Another question' },
      });
      expect((await history()).instagramReview.canCloseUnconfirmed).toBe(true);
      const closed = await (await request(review, route)).json();
      expect(closed.message).toMatchObject({
        id: pending.message.id,
        reviewedAt: new Date().toISOString(),
        acceptedAt: null,
        sendState: null,
        failureReason: 'confirmation_closed',
      });
      expect((await request(review, route)).status).toBe(200);
      expect(
        (
          await request({
            retryMessageId: pending.message.id,
            expectedAttempt: 1,
          })
        ).status
      ).toBe(409);
      expect((await (await request(first)).json()).message).toMatchObject({
        id: pending.message.id,
        failureReason: 'confirmation_closed',
      });
      expect(graph).toHaveBeenCalledTimes(1);
      graph.mockResolvedValueOnce(accepted());
      expect(
        (await request({ clientIdempotencyKey: 'another', text: 'New answer' }))
          .status
      ).toBe(200);
      expect(graph).toHaveBeenCalledTimes(2);
      expect((await history()).messages).toHaveLength(6);
    }
  );

  it('DM review - local-only read progress after a provider send rejection', async () => {
    const {
      request,
      history,
      shop,
      conversationRow,
      integrationId,
      deliver,
      incoming,
    } = await conversation('89101');
    graph.mockResolvedValueOnce(
      Response.json(
        { error: { code: 200, message: 'missing consent' } },
        { status: 403 }
      )
    );
    const result = await (await request(intent)).json();
    expect(result.message.failureReason).toBe('missing_consent');
    await deliver({
      ...incoming,
      timestamp: deadline - 2,
      message: { mid: 'again', text: 'Next' },
    });
    const before = await history();
    expect(before.eligibility.reason).toBe('missing_consent');
    graph.mockClear();
    graph.mockResolvedValueOnce(Response.json({ success: true }));
    const status = (
      await shop.http(
        '/direct-messages/conversations/' +
          conversationRow.id +
          '/read?integrationId=' +
          integrationId,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messageId: before.messages.find(
              (m: { text: string }) => m.text === 'Next'
            ).id,
          }),
        }
      )
    ).status;
    const remaining = (await history()).conversation.unreadCount;
    expect(status).toBe(204);
    expect(remaining).toBe(0);
    expect(graph).not.toHaveBeenCalled();
  });
});
