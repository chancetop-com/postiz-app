import { TemplateService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/template.service';
import { ManualReplyService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/manual.reply.service';
import { DirectMessageMediaDispatch } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.dispatch';
import { DirectMessageMediaRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.repository';
import { createParser, EventSourceMessage } from 'eventsource-parser';
import { InboxEvents } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/inbox.events';
import compression from 'compression';
import 'reflect-metadata';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { DirectMessagesController } from '@gitroom/backend/api/routes/direct-messages.controller';
import { DirectMessageService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/direct-message.service';
import { DirectMessageRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/direct-message.repository';

import { createHmac, randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { vi } from 'vitest';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { registerWebhookRawBody } from '@gitroom/backend/webhook-raw-body';
import { protectDirectMessages } from '@gitroom/backend/services/auth/direct-messages.access';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { AutomationRepository } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';

const request = globalThis.fetch;
export const dmDatabase = process.env.DIRECT_MESSAGES_TEST_DATABASE_URL;

// Keep Prisma in Node while the inbox, its observers and DOM events share
// the same browser realm. A Node CustomEvent cannot be dispatched on JSDOM.
export async function inboxWindow(url: string) {
  const { JSDOM } = await import('jsdom');
  const { window } = new JSDOM('', { url, pretendToBeVisual: true });
  vi.stubGlobal('window', window);
  vi.stubGlobal('getComputedStyle', window.getComputedStyle.bind(window));
  for (const key of [
    'document',
    'HTMLElement',
    'SVGElement',
    'CustomEvent',
    'MutationObserver',
  ] as const)
    vi.stubGlobal(key, window[key]);
  return window;
}

export function signedMetaRequest(
  fields: object,
  secret = 'local-facebook',
  padded = false
): RequestInit {
  const payload = Buffer.from(
    JSON.stringify({
      algorithm: 'HMAC-SHA256',
      issued_at: Math.floor(Date.now() / 1000),
      ...fields,
    })
  ).toString('base64url');
  const encoded = padded
    ? payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')
    : payload;
  const mac = createHmac('sha256', secret).update(encoded).digest('base64url');
  return {
    method: 'POST',
    body: new URLSearchParams({
      signed_request: mac + (padded ? '=.' : '.') + encoded,
    }),
  };
}

export async function startInbox(extra: ModuleMetadata = {}) {
  for (const url of [dmDatabase, process.env.REDIS_URL]) {
    if (
      !url ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
    )
      throw Error('Expected isolated local PostgreSQL and Redis');
  }
  vi.stubEnv('JWT_SECRET', 'local-inbox');
  vi.stubEnv('FACEBOOK_APP_SECRET', 'local-facebook');
  vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
  vi.stubEnv('DIRECT_MESSAGES_TIKTOK_ENABLED', '1');
  vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '1');
  const db = new PrismaClient({ datasourceUrl: dmDatabase });
  @Module({
    imports: extra.imports,
    controllers: [
      PublicController,
      DirectMessagesController,
      ...(extra.controllers ?? []),
    ],
    providers: [
      InboxEvents,
      EncryptionService,
      { provide: PrismaService, useValue: db },
      PrismaRepository,
      PrismaTransaction,
      DirectMessageMediaDispatch,
      DirectMessageMediaRepository,
      DirectMessageService,
      TemplateService,
      ManualReplyService,
      DirectMessageRepository,
      AutomationRepository,
      AutomationService,
      IntegrationRepository,
      IntegrationService,
      IntegrationManager,
      ...(extra.providers ?? []),
    ],
  })
  class InboxModule {
    configure(consumer: MiddlewareConsumer) {
      protectDirectMessages(consumer);
    }
  }
  const inboxModule = await Test.createTestingModule({ imports: [InboxModule] })
    .useMocker(() => ({}))
    .overrideGuard(ThrottlerRealIpGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const auth = new AuthMiddleware(
    {
      getOrgsByUserId: (userId: string) =>
        db.organization.findMany({
          where: { users: { some: { userId } } },
          include: { users: { where: { userId } } },
        }),
    } as never,
    {
      getUserById: (id: string) => db.user.findUnique({ where: { id } }),
    } as never
  );
  const app = inboxModule.createNestApplication({ logger: false });
  app.use(compression());
  registerWebhookRawBody(app);
  app.use((req, res, next) => {
    if (req.path.startsWith('/public/')) return next();
    req.cookies = {};
    return auth.use(req, res, next);
  });
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();

  async function workspace() {
    const organization = await db.organization.create({
      data: { name: 'Shop', apiKey: randomUUID() },
    });
    const member = await db.user.create({
      data: {
        email: randomUUID() + '@example.test',
        providerName: 'LOCAL',
        activated: true,
        timezone: 0,
        organizations: { create: { organizationId: organization.id } },
      },
    });
    const headers = {
      auth: AuthService.signJWT(member),
      showorg: organization.id,
    };
    const http = (path: string, init?: RequestInit) =>
      request(base + path, {
        ...init,
        headers: { ...headers, ...init?.headers },
      });
    const get = async (path: string) => {
      const response = await http('/direct-messages/' + path);
      if (!response.ok) throw Error('Read rejected (' + response.status + ')');
      return response.json();
    };
    async function channel(
      internalId: string,
      providerIdentifier = 'facebook'
    ) {
      const organizationId = organization.id;
      const id = randomUUID();
      await db.integration.create({
        data: {
          id,
          organizationId,
          internalId,
          providerIdentifier,
          token: await app.get(EncryptionService).encrypt('synthetic-token'),
          type: 'social',
          name: 'Shop',
          directMessageCapability: {
            create: {
              organizationId,
              providerIdentifier,
              internalId,
              status: 'ready',
              probeId: randomUUID(),
              probedAt: new Date(),
              grants: ['pages_messaging', 'pages_manage_metadata'],
              accountFields: ['messages', 'messaging_postbacks'],
            },
          },
        },
      });
      return id;
    }
    return { organization, member, headers, http, get, channel };
  }
  function deliver(
    payload: unknown,
    login = 'facebook',
    secret = 'local-facebook'
  ) {
    const body =
      typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    return request(base + '/public/webhooks/' + login, {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256':
          'sha256=' + createHmac('sha256', secret).update(body).digest('hex'),
      },
    });
  }
  const close = async () => {
    await app.close();
    await db.$disconnect();
  };
  return {
    app,
    base,
    db,
    workspace,
    deliver,
    close,
    archive: app.get(DirectMessageService),
  };
}

export type InboxHarness = Awaited<ReturnType<typeof startInbox>>;

export function events(response: Response) {
  const frames: EventSourceMessage[] = [];
  const parser = createParser({
    onEvent(event) {
      frames.push(event);
    },
  });
  const reader = response
    .body!.pipeThrough(new TextDecoderStream())
    .getReader();
  return async () => {
    while (!frames.length) {
      const chunk = await reader.read();
      if (chunk.done) return;
      parser.feed(chunk.value);
    }
    const { id, event, data } = frames.shift()!;
    return { id, event, data: JSON.parse(data) };
  };
}
