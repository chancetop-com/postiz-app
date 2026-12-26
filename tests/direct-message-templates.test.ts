import { azureInbox } from './direct-message-azure';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DirectMessageTemplateImageController } from '@gitroom/backend/api/routes/direct-message-template-image.controller';
import { DirectMessageMediaDispatch } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.dispatch';
import * as storage from '@gitroom/nestjs-libraries/upload/direct-message.storage';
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

const publicRequest = globalThis.fetch;
const action = Date.parse('2026-12-01T00:00:00Z');
const deadline = action + 86_400_000;
const button = {
  name: 'Returns',
  type: 'button',
  content: {
    text: 'How can we help?',
    buttons: [
      {
        type: 'web_url',
        title: 'Our policy',
        url: 'https://shop.example/returns',
      },
      { type: 'postback', title: 'Help', payload: 'NEED_HELP' },
    ],
  },
};

describe.skipIf(!dmDatabase)('Channel message templates', () => {
  let inbox: InboxHarness;
  const graph = vi.fn<typeof fetch>();
  beforeAll(async () => {
    inbox = await startInbox({
      providers: [EncryptionService],
      controllers: [DirectMessageTemplateImageController],
    });
  });
  beforeEach(() => {
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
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
  async function library(
    account: string,
    platform = 'facebook',
    shop = undefined as
      | Awaited<ReturnType<InboxHarness['workspace']>>
      | undefined
  ) {
    const owner = shop ?? (await inbox.workspace());
    const integrationId = await owner.channel(account, platform);
    const query = '?integrationId=' + integrationId;
    const request = (
      method: string,
      body?: unknown,
      id?: string,
      route = 'templates'
    ) =>
      owner.http('/direct-messages/' + route + (id ? '/' + id : '') + query, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const list = () => owner.get('templates' + query);
    return { request, list, integrationId, owner };
  }

  it('binds template images to the channel, revokes links and cleans up replaced or deleted files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dm-template-images-'));
    vi.stubEnv('STORAGE_PROVIDER', 'local');
    vi.stubEnv('UPLOAD_DIRECTORY', join(dir, 'uploads'));
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://inbox.example/api');
    const { owner, request, integrationId } = await library('25981');
    const other = await library('25982', 'facebook', owner);
    const template = {
      name: 'Cover',
      type: 'generic',
      content: { title: 'Photo' },
    };
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg==',
      'base64'
    );
    const upload = (id?: string, bytes = png) => {
      const body = new FormData();
      body.set('template', JSON.stringify(template));
      body.set(
        'image',
        new Blob([Uint8Array.from(bytes)], { type: 'image/png' }),
        'cover.png'
      );
      return owner.http(
        '/direct-messages/templates' +
          (id ? '/' + id : '') +
          '?integrationId=' +
          integrationId,
        { method: id ? 'PUT' : 'POST', body }
      );
    };
    const read = (url: string) =>
      publicRequest(url.replace('https://inbox.example/api', inbox.base));
    const file = (url: string) =>
      join(
        dir,
        'uploads-dm',
        owner.organization.id,
        integrationId,
        'templates',
        url.split('/').at(-1)!
      );
    try {
      expect((await upload(undefined, Buffer.from('fake'))).status).toBe(400);
      const created = await upload();
      expect(created.status).toBe(201);
      const { id, content } = await created.json();
      expect(content.imageUrl).toMatch(
        /^https:\/\/inbox.example\/api\/public\/direct-messages\/template-images\/[a-f0-9-]{36}\.png$/
      );
      expect(await readFile(file(content.imageUrl))).toEqual(png);
      const preview = await read(content.imageUrl);
      expect(preview.headers.get('content-type')).toContain('image/png');
      expect(Buffer.from(await preview.arrayBuffer())).toEqual(png);
      expect((await other.request('DELETE', undefined, id)).status).toBe(404);
      expect(
        (await other.request('POST', { ...template, content })).status
      ).toBe(400);
      expect(
        (await request('PUT', { ...template, content, name: 'Renamed' }, id))
          .status
      ).toBe(200);
      expect((await read(content.imageUrl)).status).toBe(200);
      const next = await (await upload(id)).json();
      expect(next.content.imageUrl).not.toBe(content.imageUrl);
      await expect(readFile(file(content.imageUrl))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect((await read(content.imageUrl)).status).toBe(404);
      expect(
        (
          await request(
            'PUT',
            {
              ...template,
              content: { ...template.content, subtitle: 'Now text only' },
            },
            id
          )
        ).status
      ).toBe(200);
      await expect(readFile(file(next.content.imageUrl))).rejects.toMatchObject(
        { code: 'ENOENT' }
      );
      const last = await (await upload(id)).json();
      expect((await request('DELETE', undefined, id)).status).toBe(204);
      await expect(readFile(file(last.content.imageUrl))).rejects.toMatchObject(
        { code: 'ENOENT' }
      );
      expect((await read(last.content.imageUrl)).status).toBe(404);

      const retry = await (await upload()).json();
      const original = storage.templateImageStore;
      const unavailable = vi
        .spyOn(storage, 'templateImageStore')
        .mockImplementationOnce((key) => ({
          ...original(key),
          remove: async () => {
            throw Error('storage unavailable');
          },
        }));
      expect((await request('DELETE', undefined, retry.id)).status).toBe(204);
      unavailable.mockRestore();
      expect((await read(retry.content.imageUrl)).status).toBe(404);
      expect(await readFile(file(retry.content.imageUrl))).toEqual(png);
      await inbox.app.get(DirectMessageMediaDispatch).recover();
      await expect(
        readFile(file(retry.content.imageUrl))
      ).rejects.toMatchObject({ code: 'ENOENT' });
      expect(() =>
        storage.templateImageStore('shop/chat/attachment')
      ).toThrow();
      expect(() =>
        storage.privateMediaStore('shop/channel/templates/file.png')
      ).toThrow();
    } finally {
      vi.restoreAllMocks();
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('moves failed removals behind the next batch of detached images', async () => {
    const dispatch = inbox.app.get(DirectMessageMediaDispatch);
    const images = Array.from({ length: 26 }, (_, i) => ({
      id: 'detached' + i,
      storageKey: 'batch/' + i,
      byteSize: 1,
      cleanupAt: new Date(i),
    }));
    await inbox.db.directMessageTemplateImage.createMany({ data: images });
    const remove = vi.fn().mockRejectedValue(Error('unavailable'));
    const store = vi
      .spyOn(storage, 'templateImageStore')
      .mockImplementation(() => ({
        read: vi.fn(),
        write: vi.fn(),
        remove,
      }));
    try {
      await dispatch.removeTemplateImages();
      expect(remove).toHaveBeenCalledTimes(25);
      remove.mockResolvedValue(undefined);
      await dispatch.removeTemplateImages();
      expect(store).toHaveBeenLastCalledWith('batch/25');
      expect(
        await inbox.db.directMessageTemplateImage.count({
          where: { storageKey: { startsWith: 'batch/' } },
        })
      ).toBe(25);
    } finally {
      store.mockRestore();
      await inbox.db.directMessageTemplateImage.deleteMany({
        where: { id: { in: images.map((image) => image.id) } },
      });
    }
  });

  it('serves and deletes the template image under the Azure dm channel path', async () => {
    const { owner, integrationId, request } = await library('25983');
    vi.stubEnv('NEXT_PUBLIC_BACKEND_URL', 'https://inbox.example/api');
    const azure = azureInbox('/dev/shop/');
    try {
      const body = new FormData();
      body.set(
        'template',
        JSON.stringify({
          name: 'Azure cover',
          type: 'generic',
          content: { title: 'Photo' },
        })
      );
      body.set(
        'image',
        new Blob(
          [
            Uint8Array.from(
              Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLWyQAAAABJRU5ErkJggg==',
                'base64'
              )
            ),
          ],
          { type: 'image/png' }
        ),
        'cover.png'
      );
      const response = await owner.http(
        '/direct-messages/templates?integrationId=' + integrationId,
        { method: 'POST', body }
      );
      expect(response.status).toBe(201);
      const { id, content } = await response.json();
      const filename = content.imageUrl.split('/').at(-1);
      expect(azure.paths).toEqual([
        '/postiz/dev/shop/dm/' +
          owner.organization.id +
          '/' +
          integrationId +
          '/templates/' +
          filename,
      ]);
      expect(content.imageUrl).not.toContain('blob.core.windows.net');
      const url = content.imageUrl.replace(
        'https://inbox.example/api',
        inbox.base
      );
      const preview = await publicRequest(url);
      expect(preview.status).toBe(200);
      expect(await preview.arrayBuffer()).toEqual(
        await (body.get('image') as Blob).arrayBuffer()
      );
      expect((await request('DELETE', undefined, id)).status).toBe(204);
      expect(azure.deleted).toEqual(azure.paths);
      expect((await publicRequest(url)).status).toBe(404);
    } finally {
      azure.restore();
    }
  });

  it('manages a named Button in one library and preserves it on reauthorization', async () => {
    const { owner, integrationId, request, list } = await library('25001');
    const created = await request('POST', button);
    expect(created.status).toBe(201);
    const saved = await created.json();
    expect(saved).toMatchObject({
      ...button,
      id: expect.any(String),
      revision: expect.any(String),
    });
    await inbox.db.directMessageCapability.update({
      where: { integrationId },
      data: { probeId: 'fresh' },
    });
    expect(await list()).toEqual([saved]);
    const adjacent = await library('25002', 'facebook', owner);
    expect(await adjacent.list()).toEqual([]);
    const outsider = await inbox.workspace();
    expect(
      (
        await outsider.http(
          '/direct-messages/templates?integrationId=' + integrationId
        )
      ).status
    ).toBe(404);
    for (const method of ['PUT', 'DELETE']) {
      expect((await adjacent.request(method, button, saved.id)).status).toBe(
        404
      );
    }
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
    expect((await request('PUT', button, saved.id)).status).toBe(403);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    expect(await list()).toEqual([saved]);
    const edited = { ...button, name: 'Delivery' };
    const update = await request('PUT', edited, saved.id);
    expect(update.status).toBe(200);
    expect(await list()).toMatchObject([
      {
        ...edited,
        id: saved.id,
        revision: expect.not.stringMatching(saved.revision),
      },
    ]);
    expect((await request('DELETE', undefined, saved.id)).status).toBe(204);
    expect(await list()).toEqual([]);
    expect(graph).not.toHaveBeenCalled();
  });

  const generic = {
    name: 'Size guide',
    type: 'generic',
    content: {
      title: '🦊'.repeat(80),
      subtitle: 'a'.repeat(80),
      imageUrl: 'https://shop.example/fit.jpg',
      buttons: button.content.buttons,
    },
  };
  it('accepts supported cards at exact limits and rejects unsafe, mixed and overlong content', async () => {
    const { request, list } = await library('25003');
    const max = {
      ...button,
      content: {
        text: '🦊'.repeat(640),
        buttons: [...button.content.buttons, button.content.buttons[0]],
      },
    };
    for (const valid of [max, generic]) {
      expect((await request('POST', valid)).status).toBe(201);
    }
    for (const bad of [
      { ...button, name: ' ' },
      { ...button, content: { ...max.content, text: max.content.text + '1' } },
      ...[
        [],
        [...max.content.buttons, max.content.buttons[0]],
        [{ type: 'postback', title: 'Help', payload: '' }],
        [{ type: 'web_url', title: 'Open', url: 'javascript:bad()' }],
        [{ type: 'web_url', title: ' ', url: 'https://shop.example' }],
        [
          {
            type: 'postback',
            title: 'Help',
            payload: 'test',
            url: 'https://shop.example',
          },
        ],
      ].map((buttons) => ({ ...button, content: { text: 'x', buttons } })),
      {
        ...button,
        content: { ...button.content, imageUrl: generic.content.imageUrl },
      },
      ...[
        { title: generic.content.title + '!' },
        { subtitle: generic.content.subtitle + '!' },
        { buttons: Array(4).fill(max.content.buttons[0]) },
        { imageUrl: 'file:///image.jpg' },
        { imageUrl: 'https://secret@example.test/icon.jpg' },
        { imageUrl: 'https://shop.example/asset?access_token=hidden' },
      ].map((change) => ({
        ...generic,
        content: { ...generic.content, ...change },
      })),
      { ...generic, content: { title: 'Only a title' } },
      { ...generic, type: 'utility' },
    ])
      expect((await request('POST', bad)).status).toBe(400);
    expect(await list()).toHaveLength(2);
    const revoked = await library('25004');
    await inbox.db.directMessageCapability.update({
      where: { integrationId: revoked.integrationId },
      data: { grants: [] },
    });
    expect((await revoked.request('POST', generic)).status).toBe(403);
    expect(graph).not.toHaveBeenCalled();
  });

  const product = {
    name: 'Featured',
    type: 'product',
    content: { productIds: ['710', '711'] },
  };
  function catalogs(first = '42', second = '42') {
    graph
      .mockResolvedValueOnce(Response.json({ data: [{ id: '42' }] }))
      .mockResolvedValueOnce(
        Response.json({
          '710': { id: '710', product_catalog: { id: first } },
          '711': { id: '711', product_catalog: { id: second } },
        })
      );
  }
  it('checks every product against the sending Page catalog on save, failing closed on unknown or foreign ownership', async () => {
    const { request, list } = await library('25005');
    catalogs();
    const res = await request('POST', product);
    expect(res.status).toBe(201);
    const saved = await res.json();
    expect(saved).toMatchObject(product);
    const calls = graph.mock.calls.map(([url]) => new URL(String(url)));
    expect(calls.map((c) => c.pathname)).toEqual([
      '/v27.0/25005/product_catalogs',
      '/v27.0/',
    ]);
    expect(calls[1].searchParams.get('ids')).toBe('710,711');
    expect(calls[1].searchParams.get('fields')).toBe('id,product_catalog{id}');
    for (const [, init] of graph.mock.calls)
      expect(init).toMatchObject({
        headers: { Authorization: 'Bearer synthetic-token' },
        redirect: 'error',
      });
    catalogs('42', '88');
    expect(
      (await request('PUT', { ...product, name: 'Mine?' }, saved.id)).status
    ).toBe(400);
    graph.mockResolvedValueOnce(
      Response.json({ error: { code: 200 } }, { status: 403 })
    );
    expect((await request('POST', product)).status).toBe(400);
    expect(await list()).toEqual([saved]);
    graph.mockReset();
    for (const productIds of [
      [],
      ['710', '710'],
      ['7/path'],
      Array.from({ length: 11 }, (_, i) => String(i + 1)),
    ]) {
      expect(
        (await request('POST', { ...product, content: { productIds } })).status
      ).toBe(400);
    }
    for (const login of ['instagram', 'instagram-standalone']) {
      const ig = await library('25006', login);
      await inbox.db.directMessageCapability.update({
        where: { integrationId: ig.integrationId },
        data: {
          grants:
            login === 'instagram'
              ? ['instagram_manage_messages', 'pages_manage_metadata']
              : ['instagram_business_manage_messages'],
        },
      });
      expect((await ig.request('POST', button)).status).toBe(201);
      expect((await ig.request('POST', product)).status).toBe(400);
    }
    expect(graph).not.toHaveBeenCalled();
  });

  async function open(account: string, login = 'facebook') {
    const lib = await library(account, login);
    const { owner, integrationId, request } = lib;
    if (login !== 'facebook') {
      vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
      await inbox.db.integration.update({
        where: { id: integrationId },
        data: {
          token: login === 'instagram' ? 'page___ig' : 'ig',
          directMessageCapability: {
            update: {
              grants:
                login === 'instagram'
                  ? ['instagram_manage_messages', 'pages_manage_metadata']
                  : ['instagram_business_manage_messages'],
            },
          },
        },
      });
    }
    async function deliver(item: object) {
      const payload = {
        object: login === 'facebook' ? 'page' : 'instagram',
        entry: [
          {
            id: account,
            messaging: [
              {
                sender: { id: '25100' },
                recipient: { id: account },
                timestamp: action,
                ...item,
              },
            ],
          },
        ],
      };
      expect(
        (
          await inbox.deliver(
            payload,
            login,
            login === 'instagram-standalone'
              ? 'local-instagram'
              : 'local-facebook'
          )
        ).status
      ).toBe(200);
    }
    await deliver({ message: { mid: 'hello', text: 'Hi' } });
    const query = '?integrationId=' + integrationId;
    const [conversation] = (await owner.get('conversations' + query))
      .conversations;
    const route = 'conversations/' + conversation.id + '/messages';
    const send = (template: unknown, clientIdempotencyKey = 'send') =>
      request('POST', { clientIdempotencyKey, template }, undefined, route);
    const messages = async () => (await owner.get(route + query)).messages;
    const create = async (body: unknown) => {
      const { id, revision } = await (await request('POST', body)).json();
      return { id, revision };
    };
    return { ...lib, deliver, send, messages, create, route };
  }
  const accepted = () =>
    Response.json({ recipient_id: '25100', message_id: 'm.card' });
  it('sends one exact saved Button and preserves its copy and key across editing, deletion and postback delivery', async () => {
    const { deliver, create, send, messages, request } = await open('25007');
    const ref = await create(button);
    graph.mockResolvedValueOnce(accepted());
    const response = await send(ref);
    expect(response.status).toBe(200);
    const { message } = await response.json();
    expect(message).toMatchObject({
      origin: 'manual',
      type: 'template',
      sendState: 'accepted',
      display: {
        cards: [
          {
            kind: 'card',
            title: button.content.text,
            buttons: [
              { title: 'Our policy', url: 'https://shop.example/returns' },
              'Help',
            ],
          },
        ],
      },
    });
    expect(JSON.stringify(message)).not.toContain('NEED_HELP');
    expect(JSON.parse(String(graph.mock.calls[0][1].body))).toEqual({
      recipient: { id: '25100' },
      messaging_type: 'RESPONSE',
      message: {
        metadata: expect.stringMatching(/^dm:/),
        attachment: {
          type: 'template',
          payload: { template_type: 'button', ...button.content },
        },
      },
    });
    const update = await request('PUT', generic, ref.id);
    const { id, revision } = await update.json();
    expect((await send({ id, revision })).status).toBe(409);
    expect((await send(ref, 'stale')).status).toBe(409);
    expect((await request('DELETE', undefined, id)).status).toBe(204);
    expect((await send({ id, revision }, 'deleted')).status).toBe(409);
    expect((await (await send(ref)).json()).message).toEqual(message);
    expect(await messages()).toMatchObject([{ text: 'Hi' }, message]);
    const postback = {
      timestamp: deadline,
      postback: { mid: 'click', title: 'Help', payload: 'NEED_HELP' },
    };
    await deliver(postback);
    await deliver(postback);
    expect(await messages()).toMatchObject([
      { text: 'Hi' },
      message,
      { type: 'postback', text: 'Help', postbackPayload: 'NEED_HELP' },
    ]);
    expect(graph).toHaveBeenCalledTimes(1);
  });

  it.each(['instagram', 'instagram-standalone'])(
    'sends a saved Generic over %s after rejecting a foreign or forged draft',
    async (login) => {
      const { send, create, messages } = await open(
        '2500' + (login === 'instagram' ? 8 : 9),
        login
      );
      const foreign = await library('25010');
      const { id, revision } = await (
        await foreign.request('POST', button)
      ).json();
      expect((await send({ id, revision })).status).toBe(409);
      const ref = await create(generic);
      expect((await send({ ...ref, ...generic })).status).toBe(400);
      expect(await messages()).toHaveLength(1);
      expect(graph).not.toHaveBeenCalled();
      graph.mockResolvedValueOnce(accepted());
      const response = await send(ref);
      expect(response.status).toBe(200);
      const [url, init] = graph.mock.calls[0];
      expect(url).toBe(
        login === 'instagram'
          ? 'https://graph.facebook.com/v27.0/me/messages'
          : 'https://graph.instagram.com/v27.0/25009/messages'
      );
      const { title, subtitle, imageUrl, buttons } = generic.content;
      expect(JSON.parse(String(init.body))).toEqual({
        recipient: { id: '25100' },
        message: {
          attachment: {
            type: 'template',
            payload: {
              template_type: 'generic',
              elements: [{ title, subtitle, image_url: imageUrl, buttons }],
            },
          },
        },
      });
      expect((await messages()).at(-1).display.cards).toEqual([
        {
          kind: 'card',
          title,
          subtitle,
          imageUrl,
          buttons: [
            { title: 'Our policy', url: 'https://shop.example/returns' },
            'Help',
          ],
        },
      ]);
    }
  );

  it('revalidates ownership and eligibility immediately before sending a Product, outside the channel lock', async () => {
    const { send, create, request, messages } = await open('25011');
    catalogs();
    const ref = await create(product);
    graph.mockReset();
    catalogs('99');
    const denied = await send(ref);
    expect(denied.status).toBe(409);
    expect(await denied.json()).toMatchObject({ reason: 'product_unverified' });
    expect(await messages()).toHaveLength(1);

    catalogs();
    graph.mockResolvedValueOnce(accepted());
    const result = await send(ref);
    expect(result.status).toBe(200);
    expect(JSON.parse(String(graph.mock.calls.at(-1)[1].body)).message).toEqual(
      {
        metadata: expect.stringMatching(/^dm:/),
        attachment: {
          type: 'template',
          payload: {
            template_type: 'product',
            elements: [{ id: '710' }, { id: '711' }],
          },
        },
      }
    );
    const sent = await messages();
    expect(sent.at(-1).display.cards).toEqual([
      { kind: 'product', title: '710' },
      { kind: 'product', title: '711' },
    ]);
    graph.mockReset();

    const items = () =>
      Response.json({
        '710': { id: '710', product_catalog: { id: '42' } },
        '711': { id: '711', product_catalog: { id: '42' } },
      });
    graph
      .mockResolvedValueOnce(Response.json({ data: [{ id: '42' }] }))
      .mockImplementationOnce(async () => {
        await request('PUT', button, ref.id);
        return items();
      });
    expect(await (await send(ref, 'racing')).json()).toMatchObject({
      reason: 'template_changed',
    });

    catalogs();
    const again = await create(product);
    graph
      .mockResolvedValueOnce(Response.json({ data: [{ id: '42' }] }))
      .mockImplementationOnce(async () => {
        vi.setSystemTime(deadline);
        return items();
      });
    expect(await (await send(again, 'late')).json()).toMatchObject({
      reason: 'expired',
    });
    expect((await request('PUT', button, again.id)).status).toBe(200);
    expect(await messages()).toEqual(sent);
    expect(
      graph.mock.calls.every(
        ([, init]) => !init?.method || init.method === 'GET'
      )
    ).toBe(true);
  });

  it('blocks an edit when the merchant loses workspace access during a catalog lookup', async () => {
    const { owner, request, list } = await library('25012');
    const saved = await (await request('POST', button)).json();
    const change = (disabled: boolean) =>
      inbox.db.userOrganization.updateMany({
        where: {
          organizationId: owner.organization.id,
          userId: owner.member.id,
        },
        data: { disabled },
      });
    graph
      .mockResolvedValueOnce(Response.json({ data: [{ id: '42' }] }))
      .mockImplementationOnce(async () => {
        await change(true);
        return Response.json({
          '710': { id: '710', product_catalog: { id: '42' } },
          '711': { id: '711', product_catalog: { id: '42' } },
        });
      });
    const outcome = await request('PUT', product, saved.id);
    await change(false);
    expect(outcome.status).toBe(404);
    expect(await list()).toEqual([saved]);
  });

  it('retries the original Product after deletion only if the Page still owns every product', async () => {
    const { send, create, route, request, messages } = await open('17004');
    catalogs();
    const ref = await create(product);
    catalogs();
    graph.mockResolvedValueOnce(
      Response.json({ error: { code: 100 } }, { status: 400 })
    );
    const { message } = await (await send(ref)).json();
    const original = graph.mock.calls.at(-1)[1].body;
    expect(message.sendState).toBe('failed');
    expect((await request('DELETE', undefined, ref.id)).ok).toBe(true);
    const retry = () =>
      request(
        'POST',
        { retryMessageId: message.id, expectedAttempt: 1 },
        undefined,
        route
      );
    graph.mockReset();
    catalogs('99');
    expect(await (await retry()).json()).toMatchObject({
      reason: 'product_unverified',
    });
    expect(graph).toHaveBeenCalledTimes(2);
    catalogs();
    graph.mockResolvedValueOnce(accepted());
    expect((await retry()).ok).toBe(true);
    expect(
      JSON.parse(String(graph.mock.calls.at(-1)[1].body)).message.attachment
    ).toEqual(JSON.parse(String(original)).message.attachment);
    expect(await messages()).toMatchObject([
      { text: 'Hi' },
      { id: message.id, sendState: 'accepted', attempt: 2 },
    ]);
    expect(graph).toHaveBeenCalledTimes(5);
  });
});
