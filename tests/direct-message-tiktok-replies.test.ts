import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DirectMessageMediaService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.service';
import { createHmac, randomUUID } from 'node:crypto';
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

const started = Date.parse('2026-12-01T00:00:00Z');
const expires = Date.parse('2026-12-03T00:00:00Z');
const provider = 'tiktok-business';
const scopes = {
  read: 'message.list.read',
  accountType: 'user.account.type',
  send: 'message.list.send',
  manage: 'message.list.manage',
};
const request = globalThis.fetch;
const accepted = (message_id = randomUUID() as string) =>
  Response.json({ code: 0, data: { message: { message_id } } });

describe.runIf(!!dmDatabase)('TikTok reply allowance', () => {
  let root: string;
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg==',
    'base64'
  );
  let inbox: InboxHarness;
  let peer: InboxHarness;
  const tiktok = vi.fn<typeof fetch>();

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dm-tt-'));
    vi.stubEnv('UPLOAD_DIRECTORY', join(root, 'public'));
    inbox = await startInbox({
      providers: [EncryptionService, DirectMessageMediaService],
    });
    peer = await startInbox({ providers: [EncryptionService] });
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_ID', 'tt-app');
    vi.stubEnv('TIKTOK_BUSINESS_CLIENT_SECRET', 'tt-secret');
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(expires - 1);
    vi.stubGlobal('fetch', tiktok);
    tiktok.mockImplementation(async () => accepted());
  });
  afterEach(() => {
    vi.useRealTimers();
    tiktok.mockReset();
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await Promise.all([peer.close(), inbox.close()]);
    vi.unstubAllEnvs();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  async function openConversation(echoFirst = false) {
    const shop = await inbox.workspace();
    const account = randomUUID();
    const integrationId = await shop.channel(account, provider);
    const consent = (grants: string[]) =>
      inbox.db.directMessageCapability.update({
        where: { integrationId },
        data: { grants, tiktokEligible: true, tiktokAppId: 'tt-app' },
      });
    await consent(Object.values(scopes));

    const deliver = async (
      id: string,
      timestamp: number,
      echo = false,
      type = 'text',
      omitThread = false,
      echoText = 'Answer'
    ) => {
      const business = { id: account, role: 'business_account' };
      const buyer = { id: 'shopper', role: 'personal_account' };
      const body = JSON.stringify({
        client_key: 'tt-app',
        event: echo ? 'im_send_msg' : 'im_receive_msg',
        user_openid: account,
        content: JSON.stringify({
          from_user: echo ? business : buyer,
          to_user: echo ? buyer : business,
          conversation_id: omitThread ? undefined : 'conversation',
          message_id: id,
          timestamp,
          type,
          ...(type === 'text' && { text: { body: echo ? echoText : 'Hello' } }),
          is_mutual_follow: true,
        }),
      });
      const t = Math.floor(Date.now() / 1000);
      const sig = createHmac('sha256', 'tt-secret')
        .update(t + '.' + body)
        .digest('hex');
      const response = await shop.http('/public/automations/tiktok-business', {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'tiktok-signature': 't=' + t + ',s=' + sig,
        },
      });
      expect(response.status).toBe(200);
    };
    await deliver('question', started, echoFirst);
    const query = '?integrationId=' + integrationId;
    const [row] = (await shop.get('conversations' + query)).conversations;
    const url = 'conversations/' + row.id + '/messages' + query;
    const history = () => shop.get(url);
    const send = (key: string, text = 'Answer', app = inbox) =>
      request(app.base + '/direct-messages/' + url, {
        method: 'POST',
        headers: { ...shop.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ clientIdempotencyKey: key, text }),
      });
    const typing = (active: boolean) =>
      shop.http('/direct-messages/' + url.replace('/messages?', '/typing?'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ active }),
      });
    const retry = (
      retryMessageId: string,
      expectedAttempt: number,
      app = inbox
    ) =>
      request(app.base + '/direct-messages/' + url, {
        method: 'POST',
        headers: { ...shop.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ retryMessageId, expectedAttempt }),
      });
    const action = (path: string, body?: BodyInit) =>
      shop.http(
        '/direct-messages/' + url.replace('/messages?', '/' + path + '?'),
        {
          method: 'POST',
          body,
        }
      );
    const review = (
      messageId: string,
      echoId: string | null,
      checkedTikTok = true
    ) =>
      shop.http(
        '/direct-messages/' +
          url.replace('/messages?', '/messages/' + messageId + '/review?'),
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ expectedAttempt: 1, checkedTikTok, echoId }),
        }
      );
    const upload = (bytes: Buffer = png, type = 'image/png') => {
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(bytes)], { type }),
        'private.bin'
      );
      return action('uploads', form);
    };
    const post = (content: object, key = 'key', app = inbox) =>
      request(app.base + '/direct-messages/' + url, {
        method: 'POST',
        headers: { ...shop.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ clientIdempotencyKey: key, ...content }),
      });
    const folder = join(root, 'public-dm', shop.organization.id, row.id);
    return {
      history,
      send,
      deliver,
      account,
      consent,
      typing,
      retry,
      review,
      action,
      shop,
      url,
      integrationId,
      upload,
      folder,
      post,
    };
  }

  const imageCapability = (allowed?: boolean) =>
    Response.json({
      code: 0,
      data: {
        capability_infos: [
          { capability_type: 'FOLLOW_WELCOME', capability_result: true },
          { capability_type: 'IMAGE_SEND', capability_result: allowed },
        ],
      },
    });

  it('quotes a TikTok message by its scoped platform ID and charges one text reply only', async () => {
    const { history, post, deliver } = await openConversation();
    const { messages, remainingQuota } = await history();
    const body = { text: 'Yes', quoteMessageId: messages[0].id };
    const result = await (await post(body)).json();
    expect(result.message).toMatchObject({
      sendState: 'accepted',
      quote: { id: messages[0].id, text: 'Hello' },
    });
    expect(result.remainingQuota).toBe(remainingQuota - 1);
    expect(JSON.parse(String(tiktok.mock.calls[0][1]?.body))).toMatchObject({
      message_type: 'TEXT',
      text: { body: 'Yes' },
      referenced_message_info: { referenced_message_id: 'question' },
    });
    expect((await (await post(body)).json()).message.id).toBe(
      result.message.id
    );
    expect(tiktok).toHaveBeenCalledTimes(1);
    await deliver('unsupported-target', started + 1, false, 'sticker');
    const sticker = (await history()).messages.find(
      (item: any) => item.type === 'sticker'
    );
    expect(sticker).toBeTruthy();
    const invalid = await post(
      { ...body, quoteMessageId: sticker.id },
      'sticker-quote'
    );
    expect((await invalid.json()).reason).toBe('quote_unavailable');
    expect(tiktok).toHaveBeenCalledTimes(1);
  });

  it('probes IMAGE_SEND per conversation and shows the latest observation and date', async () => {
    const { history, action, account, send } = await openConversation();
    tiktok.mockResolvedValueOnce(imageCapability(true));
    const allowed = await action('image-capability');
    expect(allowed.status).toBe(200);
    const observation = {
      imageAllowed: true,
      imageObservedAt: new Date().toISOString(),
      conversationType: 'STRANGER',
    };
    expect(await allowed.json()).toMatchObject(observation);
    expect(await history()).toMatchObject({ capabilities: observation });
    const verify = (index: number, type: string) => {
      const [input, init] = tiktok.mock.calls[index];
      const url = new URL(String(input));
      expect(url.origin + url.pathname).toBe(
        'https://business-api.tiktok.com/open_api/v1.3/business/message/capabilities/get/'
      );
      expect(new Headers(init?.headers).get('Access-Token')).toBe(
        'synthetic-token'
      );
      expect(Object.fromEntries(url.searchParams)).toEqual({
        business_id: account,
        conversation_id: 'conversation',
        conversation_type: type,
        capability_types: '["IMAGE_SEND"]',
      });
    };
    verify(0, 'STRANGER');
    expect((await send('answered')).status).toBe(200);
    expect(await history()).toMatchObject({
      capabilities: { imageAllowed: null, conversationType: 'SINGLE' },
    });
    tiktok
      .mockResolvedValueOnce(imageCapability(false))
      .mockResolvedValueOnce(imageCapability());
    expect(await (await action('image-capability')).json()).toMatchObject({
      imageAllowed: false,
    });
    verify(2, 'SINGLE');
    expect(await (await action('image-capability')).json()).toMatchObject({
      imageAllowed: null,
    });
    expect(await history()).toMatchObject({
      capabilities: {
        imageAllowed: null,
        imageObservedAt: new Date().toISOString(),
        conversationType: 'SINGLE',
      },
    });
  });

  it('refuses denied or unknown uploads before storing bytes and validates each JPG/PNG up to 3 MiB', async () => {
    const { upload, folder, history, action } = await openConversation();
    tiktok
      .mockResolvedValueOnce(imageCapability(true))
      .mockResolvedValueOnce(imageCapability(false))
      .mockResolvedValueOnce(imageCapability());
    expect((await action('image-capability')).status).toBe(200);
    for (const reason of ['image_denied', 'image_unknown']) {
      const blocked = await upload();
      expect(blocked.status).toBe(403);
      expect(await blocked.json()).toMatchObject({
        reason,
        remainingQuota: 10,
      });
      expect(existsSync(folder)).toBe(false);
    }
    const bytes = Buffer.alloc(3 * 1024 * 1024 + 1);
    png.copy(bytes);
    for (const mime of [
      'image/jpeg',
      'image/gif',
      'video/mp4',
      'application/pdf',
      'audio/wav',
    ]) {
      expect((await upload(png, mime)).status).toBe(400);
    }
    expect((await upload(bytes)).status).toBe(400);
    expect(tiktok).toHaveBeenCalledTimes(3);
    tiktok
      .mockResolvedValueOnce(imageCapability(true))
      .mockResolvedValueOnce(imageCapability(true));
    const bytesAtLimit = bytes.subarray(0, -1);
    const draft = await (await upload(bytesAtLimit)).json();
    expect(draft).toMatchObject({
      kind: 'image',
      byteSize: 3145728,
      mimeType: 'image/png',
    });
    expect(
      readFileSync(join(folder, draft.uploadId)).equals(bytesAtLimit)
    ).toBe(true);
    expect(
      await (
        await upload(
          Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'),
          'image/jpeg'
        )
      ).json()
    ).toMatchObject({ kind: 'image', mimeType: 'image/jpeg' });
    expect(await history()).toMatchObject({
      messages: [{ text: 'Hello' }],
      remainingQuota: 10,
    });
    expect(
      tiktok.mock.calls.every(([url]) =>
        String(url).includes('/capabilities/get/')
      )
    ).toBe(true);
  });

  const uploaded = () =>
    Response.json({ code: 0, data: { media_id: 'authorized-media' } });
  it('checks again before provider upload, sends one separate image, protects the bytes and charges one success', async () => {
    vi.setSystemTime(started + 5000);
    const { account, post, upload, shop, url, send, history } =
      await openConversation();
    tiktok.mockResolvedValueOnce(imageCapability(true));
    const { uploadId } = await (await upload()).json();
    expect((await post({ uploadId, text: 'illegal' })).status).toBe(400);
    expect((await post({ mediaId: 'forged' })).status).toBe(400);
    expect((await post({ stickerId: '369239263222822' })).status).toBe(400);
    const other = await openConversation();
    expect((await other.post({ uploadId })).status).toBe(404);
    expect(tiktok).toHaveBeenCalledTimes(1);
    expect(await (await send('text')).json()).toMatchObject({
      remainingQuota: 9,
    });
    vi.setSystemTime(Date.now() + 1);
    tiktok.mockResolvedValueOnce(imageCapability(false));
    expect(await (await post({ uploadId })).json()).toMatchObject({
      reason: 'image_denied',
      remainingQuota: 9,
    });
    expect(tiktok).toHaveBeenCalledTimes(3);
    tiktok
      .mockResolvedValueOnce(imageCapability(true))
      .mockResolvedValueOnce(Response.json({ code: 40002 }));
    expect(await (await post({ uploadId })).json()).toMatchObject({
      reason: 'upload_failed',
      remainingQuota: 9,
    });
    expect((await history()).messages).toHaveLength(2);
    tiktok
      .mockResolvedValueOnce(imageCapability(true))
      .mockResolvedValueOnce(uploaded());
    const result = await (await post({ uploadId })).json();
    expect(result).toMatchObject({
      message: {
        type: 'image',
        sendState: 'accepted',
        attachments: [{ id: uploadId, state: 'stored', mimeType: 'image/png' }],
      },
      remainingQuota: 8,
    });
    expect(await (await post({ uploadId }, 'key', peer)).json()).toEqual(
      result
    );
    expect(tiktok).toHaveBeenCalledTimes(8);
    const [[check], [destination, init], [api, message]] =
      tiktok.mock.calls.slice(-3);
    expect(new URL(String(check)).searchParams.get('conversation_type')).toBe(
      'SINGLE'
    );
    expect(destination).toBe(
      'https://business-api.tiktok.com/open_api/v1.3/business/message/media/upload/'
    );
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Access-Token')).toBe(
      'synthetic-token'
    );
    const form = init?.body as FormData;
    expect(form.get('business_id')).toBe(account);
    expect(form.get('media_type')).toBe('IMAGE');
    expect(Buffer.from(await (form.get('file') as Blob).arrayBuffer())).toEqual(
      png
    );
    expect(api).toBe(
      'https://business-api.tiktok.com/open_api/v1.3/business/message/send/'
    );
    expect(JSON.parse(String(message?.body))).toEqual({
      business_id: account,
      recipient_type: 'CONVERSATION',
      recipient: 'conversation',
      message_type: 'IMAGE',
      image: { media_id: 'authorized-media' },
    });
    const download =
      '/direct-messages/' +
      url.replace(
        'messages?',
        'messages/' + result.message.id + '/attachments/' + uploadId + '?'
      );
    expect(
      Buffer.from(await (await shop.http(download)).arrayBuffer())
    ).toEqual(png);
    expect((await other.shop.http(download)).status).toBe(404);
    vi.stubEnv('DIRECT_MESSAGES_MEDIA_RETENTION_DAYS', '1');
    vi.setSystemTime(Date.now() + 86400000);
    expect((await shop.http(download)).status).toBe(404);
    expect((await history()).messages.at(-1).attachments[0].state).toBe(
      'retentionExpired'
    );
    vi.stubEnv('DIRECT_MESSAGES_MEDIA_RETENTION_DAYS', '0');
  });

  it('honors upload and send backoff, and does not spend the final place twice across tabs', async () => {
    vi.setSystemTime(started + 5000);
    const { upload, post, history, send, action } = await openConversation();
    const slowDown = () =>
      new Response('back off', {
        status: 429,
        headers: { 'Retry-After': '60' },
      });
    tiktok.mockResolvedValueOnce(imageCapability(true));
    const item = { uploadId: (await (await upload()).json()).uploadId };
    tiktok
      .mockResolvedValueOnce(imageCapability(true))
      .mockResolvedValueOnce(slowDown());
    expect((await post(item)).status).toBe(429);
    expect((await action('image-capability')).status).toBe(429);
    vi.setSystemTime(Date.now() + 60000);
    tiktok
      .mockResolvedValueOnce(imageCapability(true))
      .mockResolvedValueOnce(uploaded())
      .mockResolvedValueOnce(slowDown());
    expect(await (await post(item)).json()).toMatchObject({
      message: { sendState: 'failed', failureReason: 'throttled' },
      remainingQuota: 10,
    });
    expect((await upload()).status).toBe(429);
    expect(tiktok).toHaveBeenCalledTimes(6);
    vi.setSystemTime(Date.now() + 60000);
    for (let i = 0; i < 9; ++i)
      expect((await send('use-' + i)).status).toBe(200);
    tiktok.mockResolvedValueOnce(imageCapability(true));
    const fresh = { uploadId: (await (await upload()).json()).uploadId };
    tiktok
      .mockResolvedValueOnce(imageCapability(true))
      .mockImplementationOnce(async () => {
        await send('last', 'only text', peer);
        return uploaded();
      });
    expect(await (await post(fresh, 'image')).json()).toMatchObject({
      reason: 'quota_exhausted',
      remainingQuota: 0,
    });
    expect((await upload()).status).toBe(409);
    expect((await history()).messages).toHaveLength(12);
    expect(
      tiktok.mock.calls.filter(([u]) => String(u).endsWith('/send/'))
    ).toHaveLength(11);
  });

  const videos = (...ids: string[]) =>
    Response.json({
      code: 0,
      data: {
        videos: ids.map((item_id) => ({
          item_id,
          caption: 'Our new collection',
          thumbnail_url: 'https://example.invalid/temporary',
        })),
      },
    });

  it('pages through the selected account and shares a signed result without a second list call', async () => {
    const { post, shop, history, account, url } = await openConversation();
    const ownPostId = '7211100022233344455',
      another = '7211100022233344456';
    const list = '/direct-messages/' + url.replace('/messages?', '/own-posts?');
    const outsider = await inbox.workspace();
    expect((await outsider.http(list)).status).toBe(404);
    expect((await shop.http(list + '&cursor=bad')).status).toBe(400);
    expect((await post({ ownPostId: 'bad' })).status).toBe(400);
    expect(tiktok).not.toHaveBeenCalled();
    tiktok.mockResolvedValueOnce(
      Response.json({
        code: 0,
        data: {
          videos: [
            {
              item_id: another,
              caption: 'First page',
              create_time: '1796083200',
            },
          ],
          has_more: true,
          cursor: 1796083200000,
        },
      })
    );
    const first = await (await shop.http(list)).json();
    expect(first.cursor).toBe('1796083200000');
    expect(first.posts[0]).toMatchObject({
      id: another,
      publishedAt: new Date(1796083200000).toISOString(),
    });
    tiktok.mockResolvedValueOnce(videos(ownPostId));
    const second = await (
      await shop.http(list + '&cursor=' + first.cursor)
    ).json();
    expect(second).toEqual({
      posts: [
        {
          id: ownPostId,
          title: 'Our new collection',
          selection: expect.any(String),
        },
      ],
    });
    const postSelection = second.posts[0].selection;
    for (const [index, cursor] of [null, first.cursor].entries()) {
      const [input, init] = tiktok.mock.calls[index];
      const api = new URL(String(input));
      expect(api.origin + api.pathname).toBe(
        'https://business-api.tiktok.com/open_api/v1.3/business/video/list/'
      );
      expect(api.searchParams.get('business_id')).toBe(account);
      expect(api.searchParams.get('max_count')).toBe('20');
      expect(api.searchParams.get('cursor')).toBe(cursor);
      expect(api.searchParams.get('filters')).toBeNull();
      expect(new Headers(init?.headers).get('Access-Token')).toBe(
        'synthetic-token'
      );
    }
    for (const item of [
      { ownPostId },
      { ownPostId: another, postSelection },
      { ownPostId, postSelection: postSelection + 'x' },
    ]) {
      expect(await (await post(item)).json()).toMatchObject({
        reason: 'post_unverified',
        remainingQuota: 10,
      });
      expect((await history()).messages).toHaveLength(1);
    }
    expect(tiktok).toHaveBeenCalledTimes(2);
    const shared = await (await post({ ownPostId, postSelection })).json();
    expect(shared).toMatchObject({
      message: {
        type: 'sharedPost',
        sendState: 'accepted',
        display: { cards: [{ kind: 'post', title: 'Our new collection' }] },
      },
      remainingQuota: 9,
    });
    expect(JSON.parse(String(tiktok.mock.calls[2][1]?.body))).toEqual({
      business_id: account,
      recipient_type: 'CONVERSATION',
      recipient: 'conversation',
      message_type: 'SHARE_POST',
      share_post: { item_id: ownPostId },
    });
    expect(await (await post({ ownPostId, postSelection })).json()).toEqual(
      shared
    );
    expect((await post({ ownPostId: another })).status).toBe(409);
    expect(tiktok).toHaveBeenCalledTimes(3);
  });

  it('rejects a changed channel and a newer denial while the provider upload is in flight', async () => {
    const { action, post, shop, url, upload, history, integrationId } =
      await openConversation();
    const other = await shop.channel(randomUUID(), provider);
    await inbox.db.directMessageCapability.update({
      where: { integrationId: other },
      data: {
        grants: Object.values(scopes),
        tiktokEligible: true,
        tiktokAppId: 'tt-app',
      },
    });
    const path = '/direct-messages/' + url.replace(integrationId, other);
    expect(
      (
        await shop.http(path.replace('/messages?', '/image-capability?'), {
          method: 'POST',
        })
      ).status
    ).toBe(404);
    expect(
      (await shop.http(path.replace('/messages?', '/own-posts?'))).status
    ).toBe(404);
    expect(tiktok).not.toHaveBeenCalled();

    tiktok.mockResolvedValueOnce(imageCapability(true));
    const { uploadId } = await (await upload()).json();
    tiktok
      .mockResolvedValueOnce(imageCapability(true))
      .mockImplementationOnce(async () => {
        await action('image-capability');
        return uploaded();
      })
      .mockResolvedValueOnce(imageCapability(false));
    const response = await post({ uploadId });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ reason: 'image_denied' });
    expect(await history()).toMatchObject({
      messages: [{ text: 'Hello' }],
      remainingQuota: 10,
      capabilities: { imageAllowed: false },
    });
    expect(tiktok.mock.calls.some(([u]) => String(u).endsWith('/send/'))).toBe(
      false
    );
  });

  it('sends exactly 6,000 characters once through the bound conversation and shows the new balance', async () => {
    const { history, send, account } = await openConversation();
    const text = '🙂'.repeat(5999) + ' ';
    const before = await history();
    const tooLong = await send('long', text + ' ');
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toMatchObject({ reason: 'invalid_message' });
    expect((await history()).messages).toEqual(before.messages);
    expect(tiktok).not.toHaveBeenCalled();
    const sent = await send('first', text);
    expect(sent.status).toBe(200);
    const reply = await sent.json();
    expect(reply).toMatchObject({
      message: { origin: 'manual', sendState: 'accepted', text },
      eligibility: { allowed: true, deadline: new Date(expires).toISOString() },
      remainingQuota: 9,
    });
    expect(await (await send('first', text, peer)).json()).toMatchObject({
      message: { id: reply.message.id },
      remainingQuota: 9,
    });
    expect(await history()).toMatchObject({
      remainingQuota: 9,
      messages: [{ text: 'Hello' }, { id: reply.message.id }],
    });
    expect(tiktok).toHaveBeenCalledTimes(1);
    const [[url, init]] = tiktok.mock.calls;
    expect(url).toBe(
      'https://business-api.tiktok.com/open_api/v1.3/business/message/send/'
    );
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Access-Token')).toBe(
      'synthetic-token'
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      business_id: account,
      recipient_type: 'CONVERSATION',
      recipient: 'conversation',
      message_type: 'TEXT',
      text: { body: text },
    });
  });

  it('reserves the tenth place across instances and grants exactly three more at expiry, once only', async () => {
    const { history, send, deliver } = await openConversation();
    tiktok.mockResolvedValueOnce(accepted('first'));
    expect((await send('first')).status).toBe(200);
    await deliver('first', expires - 1, true);
    await deliver('first', expires - 1, true);
    expect(await history()).toMatchObject({ remainingQuota: 9 });
    for (let n = 2; n <= 9; n++)
      expect((await send('active' + n)).status).toBe(200);
    await deliver('question', started);
    await deliver('late', started - 1);
    expect(await history()).toMatchObject({
      remainingQuota: 1,
      eligibility: { allowed: true },
    });
    let reserved: any, competing!: Response;
    tiktok.mockImplementationOnce(async () => {
      reserved = await history();
      competing = await send('competing', 'another', peer);
      await deliver('tenth', expires - 1, true);
      return accepted('tenth');
    });
    const winner = await send('tenth');
    expect(winner.status).toBe(200);
    expect(competing.status).toBe(409);
    expect(await competing.json()).toMatchObject({
      reason: 'sending',
      remainingQuota: 0,
    });
    expect(reserved).toMatchObject({
      remainingQuota: 0,
      eligibility: { allowed: false },
    });
    await deliver('tenth', expires - 1, true);
    await deliver('tenth', expires - 1, true);
    const blocked = async (key: string, calls: number) => {
      const before = await history();
      const result = await send(key, 'still waiting', peer);
      expect(result.status).toBe(409);
      expect(await result.json()).toMatchObject({
        reason: 'quota_exhausted',
        remainingQuota: 0,
        eligibility: { allowed: false },
      });
      expect((await history()).messages).toEqual(before.messages);
      expect(tiktok).toHaveBeenCalledTimes(calls);
    };
    await blocked('eleventh', 10);
    expect((await history()).messages).toHaveLength(12);
    vi.setSystemTime(expires);
    expect(await history()).toMatchObject({
      remainingQuota: 3,
      quotaPhase: 'inactive',
      eligibility: { allowed: true, deadline: null },
    });
    for (const key of ['one', 'two'])
      expect((await send(key)).status).toBe(200);
    const beforeRace = await history();
    const race = await Promise.all([
      send('third-a'),
      send('third-b', 'From the other tab', peer),
    ]);
    expect(race.map((response) => response.status).sort()).toEqual([200, 409]);
    const loser = race.find((response) => response.status === 409)!;
    expect(await loser.json()).toMatchObject({
      reason: expect.stringMatching(/^(sending|quota_exhausted)$/),
      remainingQuota: 0,
    });
    expect((await history()).messages).toHaveLength(
      beforeRace.messages.length + 1
    );
    await blocked('fourth', 13);
    vi.setSystemTime(Date.parse('2026-12-05T00:00:00Z'));
    await blocked('again', 13);
    await deliver('new', Date.now());
    expect(await history()).toMatchObject({
      remainingQuota: 10,
      quotaPhase: 'active',
      eligibility: { allowed: true },
    });
  }, 30000);

  it('keeps late outcomes in their reserved cycle even across expiry or a new inbound', async () => {
    const { history, send, deliver } = await openConversation();
    let inactive: any, reset: any;
    tiktok.mockImplementationOnce(async () => {
      vi.setSystemTime(expires);
      inactive = await (
        await send('inactive', 'Additional reply', peer)
      ).json();
      return accepted('late-active');
    });
    const late = await (await send('active')).json();
    expect(inactive).toMatchObject({
      remainingQuota: 2,
      message: { sendState: 'accepted' },
    });
    expect(late).toMatchObject({
      remainingQuota: 2,
      message: { sendState: 'accepted' },
    });
    tiktok.mockImplementationOnce(async () => {
      vi.setSystemTime(expires + 1);
      await deliver('followup', Date.now());
      reset = await history();
      return accepted('late-inactive');
    });
    const acceptedLate = await (await send('next')).json();
    expect(reset).toMatchObject({
      remainingQuota: 10,
      eligibility: { allowed: true },
    });
    expect(acceptedLate).toMatchObject({
      remainingQuota: 10,
      message: { sendState: 'accepted' },
    });
    await deliver('late-inactive', Date.now(), true);
    await deliver('followup', Date.now());
    tiktok.mockImplementationOnce(async () => {
      vi.setSystemTime(expires + 2);
      await deliver('another', Date.now());
      return Response.json({ code: 40064, message: 'private details' });
    });
    const denied = await (await send('old-window')).json();
    expect(denied).toMatchObject({
      remainingQuota: 10,
      message: { sendState: 'failed', failureReason: 'window_rejected' },
      eligibility: { allowed: true },
    });
    expect((await history()).remainingQuota).toBe(10);
    expect(tiktok).toHaveBeenCalledTimes(4);
  });

  it('releases rejected places, honors a provider denial and reserves uncertain deliveries without retrying', async () => {
    const { history, send, deliver } = await openConversation();
    tiktok.mockResolvedValueOnce(
      Response.json({ code: 40002, message: 'private details' })
    );
    const rejected = await (await send('invalid')).json();
    expect(rejected).toMatchObject({
      message: { sendState: 'failed', failureReason: 'platform_rejected' },
      remainingQuota: 10,
      eligibility: { allowed: true },
    });
    tiktok.mockResolvedValueOnce(Response.json({ code: 40064 }));
    const closed = await (await send('closed')).json();
    expect(closed).toMatchObject({
      remainingQuota: 10,
      eligibility: { allowed: false, reason: 'window_rejected' },
    });
    const blocked = async (reason: string, count: number) => {
      const before = await history();
      const second = await send('another', 'repeat', peer);
      expect(second.status).toBe(409);
      expect(await second.json()).toMatchObject({ reason });
      expect((await history()).messages).toEqual(before.messages);
      expect(tiktok).toHaveBeenCalledTimes(count);
    };
    await blocked('window_rejected', 2);
    await deliver('new', expires - 1);
    tiktok.mockRejectedValueOnce(Error('unknown private details'));
    const uncertain = await (await send('timeout')).json();
    expect(uncertain).toMatchObject({
      remainingQuota: 9,
      message: { sendState: 'sending', failureReason: 'confirmation_pending' },
    });
    expect(await (await send('timeout')).json()).toMatchObject({
      message: { id: uncertain.message.id },
      remainingQuota: 9,
    });
    await blocked('confirmation_pending', 3);
    expect(JSON.stringify(await history())).not.toContain('private details');
  });

  it('keeps a mutual follow read-only without inbound evidence or the send grant', async () => {
    const { history, send, deliver, consent } = await openConversation(true);
    const blocked = async (reason: string, calls = 0) => {
      const before = await history();
      const denied = await send('attempt');
      expect(denied.status).toBe(reason === 'unknown_window' ? 409 : 403);
      expect(await denied.json()).toMatchObject({
        reason,
        eligibility: { allowed: false, reason },
      });
      expect((await history()).messages).toEqual(before.messages);
      expect(tiktok).toHaveBeenCalledTimes(calls);
    };
    await blocked('unknown_window');
    await deliver('first-inbound', started + 1);
    await consent([scopes.read, scopes.accountType, scopes.manage]);
    await blocked('missing_consent');
    await consent(Object.values(scopes));
    tiktok.mockResolvedValueOnce(Response.json({ code: 40001 }));
    expect(await (await send('revoked')).json()).toMatchObject({
      remainingQuota: 10,
      message: { sendState: 'failed', failureReason: 'missing_consent' },
    });
    await blocked('missing_consent', 1);
  });

  it('sends an expiring typing action without extending or spending a reply', async () => {
    const { typing, history, account, send } = await openConversation();
    await send('answer');
    const before = await history();
    tiktok.mockResolvedValueOnce(accepted(''));
    const response = await typing(true);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: true });
    expect(JSON.parse(String(tiktok.mock.calls[1][1]?.body))).toEqual({
      business_id: account,
      recipient_type: 'CONVERSATION',
      recipient: 'conversation',
      message_type: 'SENDER_ACTION',
      sender_action: 'TYPING',
    });
    await typing(false);
    expect(tiktok).toHaveBeenCalledTimes(2);
    expect(await history()).toMatchObject({
      remainingQuota: 9,
      eligibility: before.eligibility,
      messages: before.messages,
      version: before.version,
    });
    vi.setSystemTime(expires);
    expect(await history()).toMatchObject({
      remainingQuota: 3,
      quotaPhase: 'inactive',
    });
  });

  it('does not treat a read receipt or sender action as a customer message', async () => {
    const { history, send, deliver } = await openConversation();
    await send('answered');
    const before = await history();
    await deliver('typing', started + 1, false, 'sender_action');
    await deliver('read', started + 2, false, 'read_receipt');
    await deliver('delivered', started + 3, false, 'delivery_receipt');
    expect(await history()).toMatchObject({
      remainingQuota: 9,
      eligibility: before.eligibility,
      messages: before.messages,
    });
    expect(tiktok).toHaveBeenCalledTimes(1);
  });

  it('combines a receipt, echo and late TikTok response in order without attributing another echo', async () => {
    const { history, send, deliver } = await openConversation();
    tiktok.mockImplementationOnce(async () => {
      await deliver('original', expires + 2, false, 'read_receipt');
      await deliver('original', expires - 1, true);
      await deliver('original', expires + 1, false, 'delivery_receipt');
      return accepted('original');
    });
    const { message } = await (await send('answer')).json();
    expect(message.readAt).toBe(new Date(expires + 2).toISOString());
    await deliver('other', expires + 4, true);
    await deliver('original', expires + 2, false, 'read_receipt');
    expect(await history()).toMatchObject({
      messages: [
        { text: 'Hello' },
        {
          id: message.id,
          sendState: 'accepted',
          origin: 'manual',
          readAt: new Date(expires + 2).toISOString(),
          deliveredAt: new Date(expires + 1).toISOString(),
        },
        { origin: null, readAt: null, deliveredAt: null },
      ],
      remainingQuota: 9,
    });
    expect(tiktok).toHaveBeenCalledTimes(1);
  });

  it('reconciles a lost TikTok response only with a verified matching echo and charges the inactive slot once', async () => {
    vi.setSystemTime(expires);
    const { history, send, deliver, review, consent, retry } =
      await openConversation();
    tiktok.mockRejectedValueOnce(Error('lost response'));
    const { message } = await (await send('reply')).json();
    expect(message.failureReason).toBe('confirmation_pending');
    await deliver('before', expires - 1, true);
    await deliver('verified', expires + 1000, true);
    await deliver('verified', expires + 2000, false, 'read_receipt');
    const { id } = message;
    const echo = (await history()).messages.at(-1).id;
    expect((await review(id, echo)).status).toBe(409);
    vi.setSystemTime(expires + 60000);
    const pending = await history();
    expect(pending).toMatchObject({
      eligibility: { reason: 'confirmation_pending' },
      remainingQuota: 2,
      tiktokReview: {
        messageId: id,
        canCloseUnconfirmed: false,
        echoes: [{ id: echo }],
      },
    });
    expect((await review(id, null)).status).toBe(409);
    expect((await review(id, echo, false)).status).toBe(400);
    expect((await review(id, pending.messages[1].id)).status).toBe(409);
    await consent([scopes.read, scopes.accountType]);
    expect((await review(id, echo)).status).toBe(403);
    await consent(Object.values(scopes));
    expect((await send('another')).status).toBe(409);
    const race = await Promise.all([review(id, echo), review(id, echo)]);
    expect(race.map((r) => r.status)).toEqual([200, 200]);
    await deliver('verified', expires + 1000, true);
    expect(await history()).toMatchObject({
      eligibility: { allowed: true },
      remainingQuota: 2,
      messages: [
        { text: 'Hello' },
        { origin: null },
        {
          id,
          sendState: 'accepted',
          origin: 'manual',
          acceptedAt: new Date(expires + 1000).toISOString(),
          readAt: new Date(expires + 2000).toISOString(),
          reviewedAt: new Date().toISOString(),
        },
      ],
    });
    expect((await (await send('reply')).json()).message.id).toBe(id);
    expect((await retry(id, 1)).status).toBe(409);
    expect(tiktok).toHaveBeenCalledTimes(1);
    expect((await (await send('another')).json()).remainingQuota).toBe(1);
    expect(tiktok).toHaveBeenCalledTimes(2);
  });

  it.each(['reset', 'expiry'])(
    'allows explicit review of a unique prior TikTok echo after %s without spending a current slot',
    async (transition) => {
      const at = expires - 30000;
      vi.setSystemTime(at);
      const { history, send, deliver, review, retry } =
        await openConversation();
      tiktok.mockRejectedValueOnce(Error('lost response'));
      const { message } = await (await send('previous')).json();
      vi.setSystemTime(at + 1000);
      await deliver('evidence', Date.now(), true);
      const echo = (await history()).messages.at(-1).id;
      vi.setSystemTime(expires);
      if (transition === 'reset') await deliver('follow-up', Date.now());
      const available = transition === 'reset' ? 10 : 3;
      expect(await history()).toMatchObject({
        eligibility: { allowed: true },
        remainingQuota: available,
      });
      expect((await review(message.id, echo)).status).toBe(409);
      expect((await send('current', 'New answer')).status).toBe(200);
      vi.setSystemTime(at + 60000);
      expect(await history()).toMatchObject({
        eligibility: { allowed: true },
        remainingQuota: available - 1,
        tiktokReview: {
          messageId: message.id,
          echoes: [{ id: echo }],
          canCloseUnconfirmed: false,
        },
      });
      expect((await review(message.id, null)).status).toBe(409);
      expect((await review(message.id, echo)).status).toBe(200);
      expect((await review(message.id, echo)).status).toBe(200);
      await deliver('evidence', at + 1000, true);
      const result = await history();
      expect(result.remainingQuota).toBe(available - 1);
      expect(result.tiktokReview).toBeUndefined();
      expect(
        result.messages.filter((row: { text: string }) => row.text === 'Answer')
      ).toMatchObject([
        {
          id: message.id,
          sendState: 'accepted',
          acceptedAt: new Date(at + 1000).toISOString(),
        },
      ]);
      expect((await retry(message.id, 1)).status).toBe(409);
      expect((await (await send('previous')).json()).message.id).toBe(
        message.id
      );
      expect(tiktok).toHaveBeenCalledTimes(2);
    }
  );

  it.each(['earlier', 'ambiguous'])(
    'protects the current reservation when an %s echo matches repeated text across cycles',
    async (order) => {
      vi.setSystemTime(started + 1000);
      const { history, send, deliver, review } = await openConversation();
      tiktok.mockRejectedValue(Error('lost response'));
      const first = (await (await send('first')).json()).message;
      vi.setSystemTime(started + 31000);
      await deliver('reset', Date.now());
      const current = (await (await send('current')).json()).message;
      vi.setSystemTime(started + 92000);
      await deliver(
        'late',
        started + (order === 'earlier' ? 2000 : 32000),
        true
      );
      const snapshot = await history();
      const echo = snapshot.messages.find(
        (item: { direction: string; origin: string | null }) =>
          item.direction === 'outbound' && !item.origin
      ).id;
      expect((await review(current.id, echo)).status).toBe(409);
      if (order === 'earlier') {
        expect(snapshot.tiktokReview).toMatchObject({
          messageId: first.id,
          echoes: [{ id: echo }],
        });
        expect((await review(first.id, echo)).status).toBe(200);
      } else {
        expect((await review(first.id, echo)).status).toBe(409);
        expect((await history()).messages).toEqual(snapshot.messages);
      }
      expect(await history()).toMatchObject({
        eligibility: { reason: 'confirmation_pending', allowed: false },
        tiktokReview: { messageId: current.id, echoes: [] },
        remainingQuota: 9,
      });
      expect((await send('blocked')).status).toBe(409);
      expect(tiktok).toHaveBeenCalledTimes(2);
    }
  );

  it('can confirm the current slot before reviewing a verifiable earlier cycle', async () => {
    const { history, send, deliver, review } = await openConversation();
    tiktok.mockRejectedValue(Error('lost response'));
    const first = (await (await send('first')).json()).message;
    await deliver('original', expires, true);
    vi.setSystemTime(expires + 1000);
    await deliver('reset', Date.now());
    const current = (await (await send('new', 'New answer')).json()).message;
    await deliver('latest', expires + 2000, true, 'text', false, 'New answer');
    vi.setSystemTime(expires + 61000);
    const snapshot = await history();
    expect(snapshot.tiktokReview.messageId).toBe(current.id);
    const confirmed = await review(
      current.id,
      snapshot.tiktokReview.echoes[0].id
    );
    expect(confirmed.status).toBe(200);
    const previous = await history();
    expect(previous).toMatchObject({
      tiktokReview: { messageId: first.id },
      remainingQuota: 9,
      eligibility: { allowed: true },
    });
    expect(
      (await review(first.id, previous.tiktokReview.echoes[0].id)).status
    ).toBe(200);
    expect((await history()).remainingQuota).toBe(9);
    expect(tiktok).toHaveBeenCalledTimes(2);
  });

  it('retains a timed-out retry across apps until the one late TikTok result confirms the reserved slot', async () => {
    vi.setSystemTime(expires - 60000);
    const { history, send, deliver, retry, consent } = await openConversation();
    tiktok.mockResolvedValueOnce(Response.json({ code: 40002 }));
    const failed = await (await send('first')).json();
    const id = failed.message.id;
    await consent([scopes.read, scopes.accountType]);
    expect((await retry(id, 1)).status).toBe(403);
    await consent(Object.values(scopes));
    expect(tiktok).toHaveBeenCalledTimes(1);
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    tiktok.mockImplementationOnce(async () => {
      await waiting;
      return accepted('confirmed');
    });
    try {
      const race = await Promise.race([
        Promise.all([retry(id, 1), retry(id, 1, peer)]),
        new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), 11000).unref()
        ),
      ]);
      expect(race?.map((r) => r.status).sort()).toEqual([200, 409]);
      const uncertain = await history();
      expect(uncertain).toMatchObject({
        remainingQuota: 9,
        eligibility: { reason: 'confirmation_pending' },
        messages: [
          { text: 'Hello' },
          {
            id,
            sendState: 'sending',
            attempt: 2,
            failureReason: 'confirmation_pending',
          },
        ],
      });
      expect((await retry(id, 2)).status).toBe(409);
      expect((await send('competing')).status).toBe(409);
      expect(
        (await (await send('first', 'Answer', peer)).json()).message.id
      ).toBe(id);
      await deliver('confirmed', expires - 60000, true);
      expect((await history()).eligibility.reason).toBe('confirmation_pending');
    } finally {
      release();
    }
    await vi.waitFor(
      async () => {
        expect(await history()).toMatchObject({
          remainingQuota: 9,
          eligibility: { allowed: true },
          messages: [
            { text: 'Hello' },
            { id, sendState: 'accepted', attempt: 2, failureReason: null },
          ],
        });
      },
      { timeout: 4000 }
    );
    await deliver('confirmed', expires - 60000, true);
    expect((await history()).remainingQuota).toBe(9);
    expect(tiktok).toHaveBeenCalledTimes(2);
  }, 25000);

  it('reuses the original shared post on retry without another video list call', async () => {
    const { post, retry, history, shop, url } = await openConversation();
    const ownPostId = '7211100022233344455';
    tiktok
      .mockResolvedValueOnce(videos(ownPostId))
      .mockResolvedValueOnce(Response.json({ code: 40002 }));
    const list = '/direct-messages/' + url.replace('/messages?', '/own-posts?');
    const { posts } = await (await shop.http(list)).json();
    const { message } = await (
      await post({ ownPostId, postSelection: posts[0].selection })
    ).json();
    expect(message.sendState).toBe('failed');
    expect(tiktok).toHaveBeenCalledTimes(2);
    expect((await retry(message.id, 1, peer)).status).toBe(200);
    expect(await history()).toMatchObject({
      messages: [
        { text: 'Hello' },
        {
          id: message.id,
          attempt: 2,
          sendState: 'accepted',
          type: 'sharedPost',
        },
      ],
      remainingQuota: 9,
    });
    expect(tiktok).toHaveBeenCalledTimes(3);
    expect(tiktok.mock.calls[2][1]?.body).toBe(tiktok.mock.calls[1][1]?.body);
  });
  it('DM review - pending read and delivery timestamps after an echo without a conversation ID', async () => {
    const { history, send, deliver } = await openConversation();
    tiktok.mockImplementationOnce(async () => {
      await deliver('no-thread', expires + 1, false, 'delivery_receipt');
      await deliver('no-thread', expires + 2, false, 'read_receipt');
      await deliver('no-thread', expires - 1, true, 'text', true);
      return accepted('no-thread');
    });
    const outcome = await (await send('first')).json();
    const after = await history();
    expect(outcome.message).toMatchObject({
      sendState: 'accepted',
      deliveredAt: new Date(expires + 1).toISOString(),
      readAt: new Date(expires + 2).toISOString(),
    });
    expect(after.messages).toHaveLength(2);
    expect(after.messages[1].readAt).toBe(new Date(expires + 2).toISOString());
    expect(after.messages[1].deliveredAt).toBe(
      new Date(expires + 1).toISOString()
    );
  });
});
