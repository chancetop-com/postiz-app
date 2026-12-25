import { beforeEach, describe, expect, it, vi } from 'vitest';

const redis = vi.hoisted(() => {
  const store = new Map<string, string>();
  const ops: string[] = [];
  return {
    store,
    ops,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, ...args: any[]) => {
      ops.push(`set:${key}`);
      const hasNx = args.includes('NX');
      if (hasNx && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => {
      ops.push(`del:${key}`);
      return store.delete(key) ? 1 : 0;
    }),
    replaceIfEqual: vi.fn(
      async (key: string, expected: string, replacement: string) => {
        if (store.get(key) !== expected) return 0;
        store.set(key, replacement);
        return 1;
      }
    ),
  };
});

const botMock = vi.hoisted(() => ({
  getUpdates: vi.fn(),
  getMe: vi.fn(async () => ({ id: 99, username: 'PostizTestBot' })),
  getChatMember: vi.fn(async () => ({
    status: 'administrator',
    can_delete_messages: true,
  })),
  deleteMessage: vi.fn(async () => true),
  sendMessage: vi.fn(async () => ({ message_id: 777 })),
}));

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: redis,
}));

vi.mock('node-telegram-bot-api', () => ({
  default: class MockTelegramBot {
    getUpdates = botMock.getUpdates;
    getMe = botMock.getMe;
    getChatMember = botMock.getChatMember;
    deleteMessage = botMock.deleteMessage;
    sendMessage = botMock.sendMessage;
  },
}));

import { TelegramPairingRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/telegram-pairing.repository';
import { TelegramProvider } from '@gitroom/nestjs-libraries/integrations/social/telegram.provider';

beforeEach(() => {
  redis.store.clear();
  redis.ops.length = 0;
  vi.clearAllMocks();
});

describe('S-F-6 TelegramPairingRepository shared-queue NX pairing and callbackState binding', () => {
  it('matches /connect <word> and /connect@<bot> <word> and ignores non-matching commands', () => {
    const repo = new TelegramPairingRepository();
    expect(repo.parseConnectCommand('/connect abc123')).toBe('abc123');
    expect(repo.parseConnectCommand('/connect@My_PostizBot token_9')).toBe(
      'token_9'
    );
    expect(repo.parseConnectCommand('/connect')).toBeNull();
    expect(repo.parseConnectCommand('/connect a b')).toBeNull();
    expect(repo.parseConnectCommand('/connect@bad-bot a')).toBeNull();
    expect(repo.parseConnectCommand('hello /connect abc')).toBeNull();
  });

  it('stores message_id before NX pairing claim so the first chat wins and concurrent dialogs cannot hijack', async () => {
    const repo = new TelegramPairingRepository();

    const first = await repo.rememberUpdate({
      message: {
        text: '/connect@PostizBot word1',
        chat: { id: 1001 },
        message_id: 55,
      },
    });
    const second = await repo.rememberUpdate({
      channel_post: {
        text: '/connect word1',
        chat: { id: 2002 },
        message_id: 88,
      },
    });

    expect(first).toBe('word1');
    expect(second).toBe('word1');
    expect(redis.ops.indexOf('set:telegramPairMessage:word1:1001')).toBeLessThan(
      redis.ops.indexOf('set:telegramPair:word1')
    );
    expect(await repo.pending('word1')).toBe('1001');
    expect(await repo.consumeMessage('word1', 1001)).toBe(55);
    // Deleted after consumption so a second concurrent consumer gets nothing
    expect(await repo.consumeMessage('word1', 1001)).toBeUndefined();
    expect(redis.store.has('telegramPairMessage:word1:1001')).toBe(false);
  });

  it('preserves one-time callbackState-bound claim and idempotent retry for the same state', async () => {
    const repo = new TelegramPairingRepository();
    await repo.remember('word2', 3003);

    expect(await repo.pending('word2', 'state-a')).toBe('3003');
    expect(await repo.claim('word2', '3003', 'state-a')).toBe(true);
    // Same state can retry after a failed DB write
    expect(await repo.pending('word2', 'state-a')).toBe('3003');
    expect(await repo.claim('word2', '3003', 'state-a')).toBe(true);
    // Different state or unbound callback cannot reuse the pairing
    expect(await repo.pending('word2', 'state-b')).toBeNull();
    expect(await repo.pending('word2')).toBeNull();
    expect(await repo.claim('word2', '3003', 'state-b')).toBe(false);
  });

  it('pairs via TelegramProvider.getBotId, deletes matched connect message, and scrubs non-matching words from logs', async () => {
    vi.useFakeTimers();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const provider = new TelegramProvider();
      botMock.getUpdates.mockResolvedValueOnce([
        {
          update_id: 1,
          message: {
            text: '/connect@PostizTestBot secretword',
            chat: { id: 1001 },
            message_id: 10,
          },
        },
        {
          update_id: 2,
          channel_post: {
            text: '/connect secretword',
            chat: { id: 2002 },
            message_id: 20,
          },
        },
      ]);

      const res = await provider.getBotId({ word: 'secretword' });
      expect(res).toEqual({ chatId: 1001 });
      expect(redis.store.get('telegramPair:secretword')).toBe('1001');
      expect(redis.store.has('telegramPairMessage:secretword:1001')).toBe(false);
      expect(botMock.deleteMessage).toHaveBeenCalledWith(1001, 10);

      botMock.getUpdates.mockResolvedValueOnce([
        {
          update_id: 3,
          message: {
            text: '/connect OTHER_MERCHANT_SECRET',
            chat: { id: 3003 },
            message_id: 30,
          },
        },
      ]);
      const miss = await provider.getBotId({ word: 'unmatchedword' });
      expect(miss).toEqual({ lastChatId: 4 });
      expect(logSpy.mock.calls.flat().join(' ')).not.toContain(
        'OTHER_MERCHANT_SECRET'
      );
      expect(redis.store.get('telegramPair:OTHER_MERCHANT_SECRET')).toBe('3003');
    } finally {
      logSpy.mockRestore();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
