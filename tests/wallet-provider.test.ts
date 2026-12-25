import { beforeEach, describe, expect, it, vi } from 'vitest';
import bs58 from 'bs58';
import nacl from 'tweetnacl';

const redis = vi.hoisted(() => {
  const store = new Map<string, { value: string; ex?: string; ttl?: number }>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key)?.value ?? null),
    set: vi.fn(
      async (key: string, value: string, ex?: string, ttl?: number) => {
        store.set(key, { value, ex, ttl });
        return 'OK';
      }
    ),
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
    deleteIfEqual: vi.fn(async (key: string, expected: string) => {
      if (store.get(key)?.value !== expected) return 0;
      store.delete(key);
      return 1;
    }),
  };
});

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: redis,
}));

import { WalletProvider } from '@gitroom/backend/services/auth/providers/wallet.provider';

const encodePayload = (payload: Record<string, unknown>) =>
  Buffer.from(JSON.stringify(payload)).toString('base64');

const signChallenge = (secretKey: Uint8Array, challenge: string) =>
  Buffer.from(
    nacl.sign.detached(new TextEncoder().encode(challenge), secretKey)
  ).toString('hex');

beforeEach(() => {
  redis.store.clear();
  redis.get.mockClear();
  redis.set.mockClear();
  redis.del.mockClear();
  redis.deleteIfEqual.mockClear();
});

describe('S-31-2 WalletProvider challenge binding, replay protection, and pubkey validation', () => {
  it('binds the wallet challenge to params.state with a 600s TTL and refuses missing state', async () => {
    const provider = new WalletProvider();
    const keypair = nacl.sign.keyPair();
    const publicKey = bs58.encode(keypair.publicKey);

    await expect(
      provider.generateLink({ publicKey, state: 'login-state-123' })
    ).resolves.toBe('login-state-123');
    expect(redis.set).toHaveBeenCalledWith(
      `wallet:${publicKey}`,
      'login-state-123',
      'EX',
      600
    );

    redis.set.mockClear();
    await expect(
      provider.generateLink({ publicKey, state: '' })
    ).resolves.toBeUndefined();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('verifies a signed challenge once and deletes the Redis key on success', async () => {
    const provider = new WalletProvider();
    const keypair = nacl.sign.keyPair();
    const publicKey = bs58.encode(keypair.publicKey);
    const challenge = 'login-nonce-abc';
    await provider.generateLink({ publicKey, state: challenge });

    const code = encodePayload({
      publicKey,
      challenge,
      signature: signChallenge(keypair.secretKey, challenge),
    });

    await expect(provider.getToken(code)).resolves.toBe(publicKey);
    expect(redis.deleteIfEqual).toHaveBeenCalledWith(
      `wallet:${publicKey}`,
      challenge
    );
    // Replay must fail because the Redis challenge was consumed.
    await expect(provider.getToken(code)).resolves.toBe('');
  });

  it('allows only one winner under concurrent verification of the same signed challenge', async () => {
    const provider = new WalletProvider();
    const keypair = nacl.sign.keyPair();
    const publicKey = bs58.encode(keypair.publicKey);
    const challenge = 'login-nonce-race';
    await provider.generateLink({ publicKey, state: challenge });

    const code = encodePayload({
      publicKey,
      challenge,
      signature: signChallenge(keypair.secretKey, challenge),
    });

    const results = await Promise.all([
      provider.getToken(code),
      provider.getToken(code),
    ]);
    expect(results.filter((r) => r === publicKey)).toHaveLength(1);
    expect(results.filter((r) => r === '')).toHaveLength(1);
  });

  it('returns empty string instead of throwing on malformed base64, JSON, hex, or signature length', async () => {
    const provider = new WalletProvider();
    const keypair = nacl.sign.keyPair();
    const publicKey = bs58.encode(keypair.publicKey);
    const challenge = 'login-nonce-malformed';
    await provider.generateLink({ publicKey, state: challenge });

    for (const malformed of [
      'not-valid-base64-json',
      encodePayload({ publicKey, challenge, signature: 'abc' }), // odd hex
      encodePayload({ publicKey, challenge, signature: 'zz'.repeat(64) }), // non-hex
      encodePayload({ publicKey, challenge, signature: '00'.repeat(16) }), // wrong length
      encodePayload({ publicKey: 123, challenge, signature: '00'.repeat(64) }),
    ]) {
      await expect(provider.getToken(malformed)).resolves.toBe('');
    }
    expect(redis.store.get(`wallet:${publicKey}`)?.value).toBe(challenge);
  });

  it('rejects a wrong signature or wrong challenge without consuming the valid challenge', async () => {
    const provider = new WalletProvider();
    const keypair = nacl.sign.keyPair();
    const other = nacl.sign.keyPair();
    const publicKey = bs58.encode(keypair.publicKey);
    const challenge = 'login-nonce-keep';
    await provider.generateLink({ publicKey, state: challenge });

    const wrongSig = encodePayload({
      publicKey,
      challenge,
      signature: signChallenge(other.secretKey, challenge),
    });
    await expect(provider.getToken(wrongSig)).resolves.toBe('');
    expect(redis.store.get(`wallet:${publicKey}`)?.value).toBe(challenge);

    const wrongChallenge = encodePayload({
      publicKey,
      challenge: 'other-nonce',
      signature: signChallenge(keypair.secretKey, 'other-nonce'),
    });
    await expect(provider.getToken(wrongChallenge)).resolves.toBe('');
    expect(redis.store.get(`wallet:${publicKey}`)?.value).toBe(challenge);
  });

  it('returns empty string for non-32-byte Base58 public keys in getToken and getUser', async () => {
    const provider = new WalletProvider();
    const shortKey = bs58.encode(new Uint8Array(16).fill(1));
    await provider.generateLink({ publicKey: shortKey, state: 's1' });
    const badCode = encodePayload({
      publicKey: shortKey,
      challenge: 's1',
      signature: '00'.repeat(64),
    });

    await expect(provider.getToken(badCode)).resolves.toBe('');
    await expect(provider.getUser(shortKey)).resolves.toEqual({
      id: '',
      email: '',
    });

    const validKey = bs58.encode(nacl.sign.keyPair().publicKey);
    await expect(provider.getUser(validKey)).resolves.toEqual({
      id: `wallet_${validKey}`,
      email: `wallet_${validKey}`,
    });
  });
});
