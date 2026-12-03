import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

export class TelegramPairingRepository {
  remember(word: string, chatId: number) {
    return ioRedis.set(
      `telegramPair:${word}`,
      String(chatId),
      'EX',
      3600,
      'NX'
    );
  }

  async pending(word: string, state?: string) {
    const value = await ioRedis.get(`telegramPair:${word}`);
    if (!value || value === 'consumed') return null;
    if (value.startsWith('[')) {
      const [owner, chatId] = JSON.parse(value);
      return state && owner === state ? String(chatId) : null;
    }
    return value;
  }

  async claim(word: string, chatId: string, state?: string) {
    const key = `telegramPair:${word}`;
    // A dashboard callback may retry its own verified chat after a failed
    // channel write. Other callbacks cannot reuse the pairing.
    const value = state ? JSON.stringify([state, chatId]) : 'consumed';
    return (
      !!(await ioRedis.replaceIfEqual(key, chatId, value)) ||
      (!!state && (await ioRedis.get(key)) === value)
    );
  }
}
