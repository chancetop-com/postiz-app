import { Redis } from 'ioredis';
import { POSTIZ_REDIS_PREFIX } from './redis.prefix';

// Create a mock Redis implementation for testing environments
class MockRedis {
  private data: Map<string, any> = new Map();

  private expires = new Map<string, number>();

  private expireKey(key: string) {
    if ((this.expires.get(key) ?? Infinity) <= Date.now()) {
      this.data.delete(key);
      this.expires.delete(key);
    }
  }

  async get(key: string) {
    this.expireKey(key);
    return this.data.get(key);
  }

  async set(key: string, value: any, mode?: string, ttl?: number, nx?: string) {
    this.expireKey(key);
    if (nx === 'NX' && this.data.has(key)) return null;
    this.expires.delete(key);
    if (mode === 'EX' && ttl !== undefined)
      this.expires.set(key, Date.now() + ttl * 1000);
    if (mode === 'PXAT' && ttl !== undefined) this.expires.set(key, ttl);
    this.data.set(key, value);
    return 'OK';
  }

  async replaceIfEqual(key: string, expected: string, replacement: string) {
    this.expireKey(key);
    if (this.data.get(key) !== expected) return 0;
    this.data.set(key, replacement);
    return 1;
  }

  async deleteIfEqual(key: string, expected: string) {
    this.expireKey(key);
    if (this.data.get(key) !== expected) return 0;
    this.expires.delete(key);
    this.data.delete(key);
    return 1;
  }

  async del(...keys: string[]) {
    let deleted = 0;
    for (const key of keys) {
      this.expires.delete(key);
      if (this.data.delete(key)) deleted++;
    }
    return deleted;
  }

  async rpush(key: string, value: any) {
    this.data.set(key, [...(this.data.get(key) || []), value]);
    return this.data.get(key).length;
  }

  async lrange(key: string, start: number, end: number) {
    const list = this.data.get(key) || [];
    return list.slice(start, end === -1 ? undefined : end + 1);
  }

  async expire() {
    return 1;
  }

  // Add other Redis methods as needed for your tests
}

// Use real Redis if REDIS_URL is defined, otherwise use MockRedis
type RedisClient = Redis & {
  replaceIfEqual(key: string, expected: string, replacement: string): Promise<number>;
  deleteIfEqual(key: string, expected: string): Promise<number>;
};

function createRedisClient(url: string): RedisClient {
  const client = new Redis(url, {
    maxRetriesPerRequest: null,
    connectTimeout: 10000,
  });
  // URL query options win over constructor defaults. Fix the key prefix
  // before defining Lua commands. Pub/Sub channels are named separately.
  client.options.keyPrefix = POSTIZ_REDIS_PREFIX;
  client.defineCommand('replaceIfEqual', {
    numberOfKeys: 1,
    lua: `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
          redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
          return 1`,
  });
  client.defineCommand('deleteIfEqual', {
    numberOfKeys: 1,
    lua: `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
          return redis.call('DEL', KEYS[1])`,
  });
  return client as RedisClient;
}

export const ioRedis = process.env.REDIS_URL
  ? createRedisClient(process.env.REDIS_URL)
  : (new MockRedis() as unknown as RedisClient);
