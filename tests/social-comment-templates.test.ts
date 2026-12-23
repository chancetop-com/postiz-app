import 'reflect-metadata';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { dmDatabase, type InboxHarness } from './direct-message-harness';
import { graph, instagram, startComments } from './social-comment-harness';

const greeting = { title: 'Welcome', body: 'Hi {Nickname}!' };
describe.runIf(!!dmDatabase)('Public quick replies', () => {
  let inbox: InboxHarness;
  let next = Date.now();
  beforeAll(async () => {
    inbox = await startComments();
    vi.stubEnv('META_COMMENTS_ENABLED', '1');
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await inbox?.close();
    vi.unstubAllEnvs();
  });

  async function open() {
    const account = String(next++);
    const shop = await instagram(inbox, account);
    const path = shop.path + 'templates';
    graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: account };
    });
    const request = (
      method: string,
      data?: object,
      url = path,
      headers = shop.headers
    ) =>
      shop.http(url, {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(data),
      });
    return { shop, path, request, account };
  }

  it('shares a public reply with another responder in this channel only', async () => {
    const { shop, path, request } = await open();
    const teammate = await inbox.workspace();
    const membership = await inbox.db.userOrganization.create({
      data: {
        userId: teammate.member.id,
        organizationId: shop.organization.id,
      },
    });
    const saved = await request('POST', greeting);
    expect(saved.status).toBe(201);
    const item = await saved.json();
    expect(item).toEqual({ ...greeting, id: expect.any(String) });
    const colleague = { ...shop.headers, auth: teammate.headers.auth };
    expect(
      await (await shop.http(path, { headers: colleague })).json()
    ).toEqual([item]);
    const selected = path + '/' + item.id;
    expect(
      await (await shop.http(selected, { headers: colleague })).json()
    ).toEqual(item);
    expect(
      (
        await request(
          'PUT',
          { ...greeting, title: 'Updated' },
          selected,
          colleague
        )
      ).status
    ).toBe(200);
    expect(await (await shop.http(path)).json()).toEqual([
      { ...item, title: 'Updated' },
    ]);
    await inbox.db.userOrganization.update({
      where: { id: membership.id },
      data: { disabled: true },
    });
    expect((await shop.http(selected, { headers: colleague })).ok).toBe(false);
    expect((await teammate.http(path)).status).toBe(403);
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
    await inbox.db.directMessageCapability.update({
      where: { integrationId: shop.id },
      data: { grants: ['instagram_business_manage_messages'] },
    });
    expect(await shop.get('templates?integrationId=' + shop.id)).toEqual([]);

    const neighbor = String(next++);
    const otherId = await shop.channel(neighbor, 'instagram-standalone');
    await inbox.db.integration.update({
      where: { id: otherId },
      data: {
        scopes: JSON.stringify([
          'instagram_business_basic',
          'instagram_business_manage_comments',
        ]),
      },
    });
    graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: neighbor };
    });
    expect(
      await (
        await shop.http('/social-comments/' + otherId + '/templates')
      ).json()
    ).toEqual([]);
    const foreign = '/social-comments/' + otherId + '/templates/' + item.id;
    expect((await shop.http(foreign)).status).toBe(404);
    expect((await request('PUT', greeting, foreign)).status).toBe(404);
    expect((await request('DELETE', undefined, foreign)).status).toBe(404);
  });

  it('lets a responder revise a saved reply and refreshes the chosen text before insertion', async () => {
    const { shop, path, request } = await open();
    const { id } = await (await request('POST', greeting)).json();
    const item = path + '/' + id;
    const update = { title: 'Delivery', body: 'Next week' };
    expect((await request('PUT', update, item)).status).toBe(200);
    expect(await (await shop.http(item)).json()).toEqual({ ...update, id });
    expect((await request('DELETE', undefined, item)).status).toBe(204);
    expect((await shop.http(item)).status).toBe(404);
    expect((await request('PUT', greeting, item)).status).toBe(404);
    expect(await (await shop.http(path)).json()).toEqual([]);
  });

  it('requires a title and body without stripping draft spacing', async () => {
    const { shop, path, request } = await open();
    const content = { title: 'Welcome', body: '  Hi! ' };
    const { id } = await (await request('POST', content)).json();
    for (const input of [
      { title: ' ', body: 'Text' },
      { title: 'Title', body: '\n' },
    ]) {
      expect((await request('POST', input)).status).toBe(400);
      expect((await request('PUT', input, path + '/' + id)).status).toBe(400);
    }
    expect(await (await shop.http(path)).json()).toEqual([{ ...content, id }]);
  });

  it('forgets public templates when an on-demand channel is unlinked and then connected again', async () => {
    const { shop, path, request, account } = await open();
    expect((await request('POST', greeting)).status).toBe(201);
    expect(
      (await request('DELETE', { id: shop.id }, '/integrations')).status
    ).toBe(200);
    expect((await shop.http(path)).status).toBe(403);
    const connection = await inbox.app
      .get(IntegrationService)
      .createOrUpdateIntegration(
        undefined,
        false,
        shop.organization.id,
        'Shop',
        undefined,
        'social',
        account,
        'instagram-standalone',
        'synthetic-token'
      );
    expect(connection?.id).toBe(shop.id);
    graph(({ pathname }) => {
      if (pathname.endsWith('/me')) return { user_id: account };
      if (pathname.endsWith('/media')) return { data: [] };
    });
    expect(await (await shop.http(path)).json()).toEqual([]);
  });
});
