// Read only ISO BMFF box headers and the movie timebase. In particular the
// video payload (mdat) may precede moov and be several GB long.
export async function tikTokVideoSeconds(
  size: number,
  range: (first: number, last: number) => Promise<Buffer>
): Promise<number | undefined> {
  if (!Number.isSafeInteger(size) || size <= 0) return;
  let start = 0;
  let end = size;
  let movie = false;
  let offset = 0;
  let bytes: Buffer = Buffer.alloc(0);
  // Bound work even on malformed files with chains of tiny boxes.
  for (let i = 0; i < 64 && start + 8 <= end; i++) {
    if (start + Math.min(48, end - start) > offset + bytes.length) {
      offset = start;
      const last = Math.min(end, start + 8192) - 1;
      bytes = await range(start, last);
      if (bytes.length !== last - start + 1) return;
    }
    const pos = start - offset;
    const type = bytes.toString('ascii', pos + 4, pos + 8);
    const length = bytes.readUInt32BE(pos);
    const header = length === 1 ? 16 : 8;
    if (start + header > end) return;
    const boxSize =
      length === 1
        ? Number(bytes.readBigUInt64BE(pos + 8))
        : length || end - start;
    if (boxSize < header || boxSize > end - start) return;
    if (!movie && type === 'moov') {
      movie = true;
      end = start + boxSize;
      start += header;
    } else if (movie && type === 'mvhd') {
      const body = pos + header;
      const version = bytes[body];
      if (version > 1 || boxSize < header + (version ? 32 : 20)) return;
      const timescale = bytes.readUInt32BE(body + (version ? 20 : 12));
      const ticks = version
        ? Number(bytes.readBigUInt64BE(body + 24))
        : bytes.readUInt32BE(body + 16);
      if (!timescale || !Number.isSafeInteger(ticks) || !ticks) return;
      return ticks / timescale;
    } else {
      start += boxSize;
    }
  }
}
