import { expect, it, vi } from 'vitest';
import {
  MessageMediaCache,
  maxCachedImageBytes,
} from '@gitroom/frontend/components/direct-messages/message.media.cache';

it('shares pending reads but drops cached bytes with their open history', async () => {
  const cache = new MessageMediaCache();
  const blob = new Blob(['png']);
  const load = vi.fn(async () => blob);
  const [a, b] = await Promise.all([
    cache.image('id', load),
    cache.image('id', load),
  ]);
  expect(a.blob).toBe(b.blob);
  expect(load).toHaveBeenCalledTimes(1);
  expect((await cache.image('id', load)).cached).toBe(true);
  cache.removeImage('id');
  expect((await cache.image('id', load)).cached).toBe(false);
  cache.clear();
  expect((await cache.image('id', load)).cached).toBe(false);
  expect((await new MessageMediaCache().image('id', load)).cached).toBe(false);
  expect(load).toHaveBeenCalledTimes(4);
});

it('aborts in-flight bytes on expiry and never caches a late reply', async () => {
  const cache = new MessageMediaCache();
  let pending!: AbortSignal;
  let resolve!: (blob: Blob) => void;
  const read = cache.image('expired', (signal) => {
    pending = signal;
    return new Promise<Blob>((done) => {
      resolve = done;
    });
  });
  cache.removeImage('expired');
  expect(pending.aborted).toBe(true);
  resolve(new Blob(['expired']));
  await expect(read).rejects.toThrow();
  const fresh = new Blob(['fresh']);
  expect((await cache.image('expired', async () => fresh)).blob).toBe(fresh);
});

it.each([
  [100, 1],
  [10, maxCachedImageBytes],
])(
  'evicts the least recently viewed item at the count or byte budget (%s files, %s bytes)',
  async (count, bytes) => {
    const cache = new MessageMediaCache();
    const blob = new Blob([new Uint8Array(bytes)]);
    const load = async () => blob;
    for (let i = 0; i < count; i++) await cache.image(String(i), load);
    expect((await cache.image('0', load)).cached).toBe(true);
    await cache.image('new', load);
    expect((await cache.image('0', load)).cached).toBe(true);
    expect((await cache.image('1', load)).cached).toBe(false);
  }
);

it('does not retain oversized originals or more than two nearby offscreen video frames', async () => {
  const cache = new MessageMediaCache();
  const large = new Blob([new Uint8Array(maxCachedImageBytes + 1)]);
  await cache.image('large', async () => large);
  expect((await cache.image('large', async () => large)).cached).toBe(false);
  const release = vi.fn();
  const visible = cache.retainFrame('a', () => release('a'));
  cache.retainFrame('b', () => release('b'));
  visible();
  cache.retainFrame('c', () => release('c'));
  cache.retainFrame('d', () => release('d'));
  expect(release.mock.calls).toEqual([['b']]);
});
