import { readFileSync } from 'node:fs';

export const creator = {
  creator_nickname: 'Test creator',
  creator_username: 'tester',
  privacy_level_options: [
    'PUBLIC_TO_EVERYONE',
    'MUTUAL_FOLLOW_FRIENDS',
    'SELF_ONLY',
  ],
  comment_disabled: false,
  duet_disabled: false,
  stitch_disabled: false,
  max_video_post_duration_sec: 60,
};
export const videoBytes = new Uint8Array(
  readFileSync('tests/fixtures/one-frame.mp4')
);

export function tikTokRead(url: string, init?: RequestInit) {
  if (url.endsWith('/creator_info/query/')) {
    return Response.json({ data: creator, error: { code: 'ok' } });
  }
  if (!url.endsWith('.mp4')) return;
  if (init?.method === 'HEAD') {
    return new Response(null, {
      headers: { 'content-length': String(videoBytes.length) },
    });
  }
  if (
    new Headers(init?.headers).get('range') ===
    'bytes=0-' + (videoBytes.length - 1)
  ) {
    return new Response(videoBytes, { status: 206 });
  }
}
