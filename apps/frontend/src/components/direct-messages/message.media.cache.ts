import { LRUCache } from 'lru-cache';

const MiB = 1024 * 1024;
export const maxCachedImageBytes = 2 * MiB;

type LoadImage = (signal: AbortSignal) => Promise<Blob>;

// One instance per open history. In-flight image fetches are shared by
// thumbnails and the viewer. Each consumer owns its own revocable URL.
export class MessageMediaCache {
  private images = new LRUCache<string, Blob, LoadImage>({
    max: 100,
    maxSize: 20 * MiB,
    maxEntrySize: maxCachedImageBytes,
    sizeCalculation: (blob) => Math.max(1, blob.size),
    fetchMethod: (_id, _previous, { signal, context }) => context(signal),
  });

  async image(id: string, load: LoadImage) {
    const cached = this.images.get(id);
    if (cached) return { blob: cached, cached: true };
    const blob = await this.images.fetch(id, { context: load });
    if (!blob) throw Error('Attachment unavailable');
    return { blob, cached: false };
  }

  removeImage(id: string) {
    this.images.delete(id);
  }

  clear() {
    this.frames.clear();
    this.images.clear();
  }

  // Preserve at most two offscreen players. Visible videos never compete
  // for these slots and distant rows still release their frame immediately.
  private frames = new Map<string, () => void>();

  retainFrame(id: string, release: () => void) {
    this.frames.set(id, release);
    if (this.frames.size > 2) {
      const first = this.frames.entries().next().value!;
      this.frames.delete(first[0]);
      first[1]();
    }
    return () => {
      this.frames.delete(id);
    };
  }
}
