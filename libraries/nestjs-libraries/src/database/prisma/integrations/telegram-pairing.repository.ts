import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

export interface TelegramPairingUpdate {
  message?: {
    text?: string;
    chat?: { id?: number };
    message_id?: number;
  };
  channel_post?: {
    text?: string;
    chat?: { id?: number };
    message_id?: number;
  };
}

const CONNECT_COMMAND_RE = /^\/connect(?:@\w+)? (\w+)$/;

export class TelegramPairingRepository {
  parseConnectCommand(text?: string): string | null {
    const match = text?.match(CONNECT_COMMAND_RE);
    return match?.[1] || null;
  }

  remember(word: string, chatId: number) {
    return ioRedis.set(
      `telegramPair:${word}`,
      String(chatId),
      'EX',
      3600,
      'NX'
    );
  }

  rememberMessage(word: string, chatId: number, messageId: number) {
    return ioRedis.set(
      `telegramPairMessage:${word}:${chatId}`,
      String(messageId),
      'EX',
      3600,
      'NX'
    );
  }

  // Shared-queue pairing: store message_id before the NX chat claim so any
  // concurrent dialog that reads the winning chat immediately finds it.
  async rememberUpdate(update: TelegramPairingUpdate): Promise<string | null> {
    const post = update?.message || update?.channel_post;
    const word = this.parseConnectCommand(post?.text);
    const chatId = post?.chat?.id;
    if (!word || !chatId) {
      return null;
    }
    if (post.message_id != null) {
      await this.rememberMessage(word, chatId, post.message_id);
    }
    await this.remember(word, chatId);
    return word;
  }

  async consumeMessage(
    word: string,
    chatId: string | number
  ): Promise<number | undefined> {
    const key = `telegramPairMessage:${word}:${chatId}`;
    const raw = await ioRedis.get(key);
    if (!raw) return undefined;
    const deleted = await ioRedis.del(key);
    return deleted ? Number(raw) : undefined;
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
