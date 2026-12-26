import 'reflect-metadata';
import { All, Controller, MiddlewareConsumer, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { protectDirectMessages } from '@gitroom/backend/services/auth/direct-messages.access';

// An HTTP sink stands in for each capability-specific handler. No test handler
// can compensate for a missing mode check or a mis-scoped middleware route.
@Controller()
class ProbeController {
  @All(['direct-messages/{*path}', 'public/privacy/:platform/:action'])
  probe() {
    return { reached: true };
  }
}

@Module({ controllers: [ProbeController] })
class TestModule {
  configure(consumer: MiddlewareConsumer) {
    protectDirectMessages(consumer);
  }
}

afterEach(() => vi.unstubAllEnvs());

it('enforces the workspace inbox mode on reads, streams and writes without blocking public deletion', async () => {
  const testingModule = await Test.createTestingModule({
    imports: [TestModule],
  }).compile();
  const app = testingModule.createNestApplication();
  app.use((req: any, _res: unknown, next: () => void) => {
    if (req.headers.organization) {
      req.org = { id: 'workspace' };
      req.user = { id: 'merchant' };
    }
    next();
  });
  await app.listen(0, '127.0.0.1');
  try {
    const url = await app.getUrl();
    const request = (method: string, path: string) =>
      fetch(`${url}/direct-messages/${path}`, {
        method,
        headers: { organization: 'workspace' },
      });
    for (const enabled of [undefined, '', '0', 'FALSE']) {
      vi.stubEnv('DIRECT_MESSAGES_ENABLED', enabled);
      expect((await request('GET', 'events')).status).toBe(404);
      expect((await request('POST', 'conversations/a/messages')).status).toBe(
        404
      );
    }
    const deletion = await fetch(
      `${url}/public/privacy/facebook/data-deletion`,
      {
        method: 'POST',
      }
    );
    expect(deletion.ok).toBe(true);

    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', 'staged');
    expect((await fetch(`${url}/direct-messages/conversations`)).status).toBe(
      403
    );
    expect((await request('GET', 'conversations')).ok).toBe(true);
    expect((await request('GET', 'events')).ok).toBe(true);
    for (const action of ['messages', 'typing', 'reactions', 'read']) {
      expect((await request('POST', `conversations/a/${action}`)).status).toBe(
        403
      );
    }
    for (const method of ['PATCH', 'PUT', 'DELETE']) {
      expect((await request(method, 'labels/b')).status).toBe(403);
    }
    for (const only of [undefined, '', ' false ', '0']) {
      vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', only);
      expect((await request('POST', 'conversations/a/messages')).ok).toBe(true);
    }
  } finally {
    await app.close();
  }
});
