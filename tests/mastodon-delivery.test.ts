import 'reflect-metadata';
import { createLoopbackCertificate } from './azure-blob-tls.fixture';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import type { Integration } from '@prisma/client';
import sharp from 'sharp';
import { Agent } from 'undici';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { MastodonProvider } from '@gitroom/nestjs-libraries/integrations/social/mastodon.provider';
import { MastodonCustomProvider } from '@gitroom/nestjs-libraries/integrations/social/mastodon.custom.provider';

const timerCalls: number[] = [];
vi.mock('@gitroom/helpers/utils/timer', () => ({
  timer: async (ms: number) => {
    timerCalls.push(ms);
  },
}));

const blobPrefix = 'https://fixture.blob.core.windows.net/postiz/dev/org';
const image = {
  type: 'image' as const,
  path: blobPrefix + '/ink.png',
  alt: 'Blue ink',
};
const video = {
  type: 'video' as const,
  path: blobPrefix + '/clip.mp4',
  alt: 'Clip alt',
};

const basePost = {
  id: 'scheduled-1',
  message: 'Mastodon delivery test',
  settings: {},
  media: [video],
};

const allowedHosts = new Set([
  'fixture.blob.core.windows.net',
  'instance.example',
  'custom.example',
]);

const assets = new Map<string, Buffer>();
const requests: Request[] = [];
let assetHandler: ((request: Request) => Response | null) | null = null;
let platform: (request: Request) => Response | null;
let server: https.Server;
let agent: Agent;
let origin: string;
const realFetch = globalThis.fetch;

function loopback(url: string) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.host)) {
    throw new Error('Unexpected destination: ' + url);
  }
  return origin + '/' + parsed.host + parsed.pathname + parsed.search;
}

function makeProvider(kind: 'mastodon' | 'mastodon-custom') {
  if (kind === 'mastodon') {
    vi.stubEnv('MASTODON_URL', 'https://instance.example');
    return {
      provider: new MastodonProvider(),
      baseUrl: 'https://instance.example',
      integration: {} as Integration,
    };
  }
  return {
    provider: new MastodonCustomProvider(),
    baseUrl: 'https://custom.example',
    integration: {
      customInstanceDetails: AuthService.fixedEncryption(
        JSON.stringify({ instanceUrl: 'https://custom.example' })
      ),
    } as Integration,
  };
}

async function runEntry(
  provider: MastodonProvider,
  integration: Integration,
  entry: 'postPending' | 'post' | 'comment',
  media: Array<typeof image | typeof video>
) {
  const postDetails = [{ ...basePost, media }];
  if (entry === 'postPending') {
    return provider.postPending('me', 'token', postDetails, integration);
  }
  if (entry === 'post') {
    return provider.post('me', 'token', postDetails, integration);
  }
  return provider.comment(
    'me',
    'root-status',
    'last-reply',
    'token',
    postDetails,
    integration
  );
}

beforeAll(async () => {
  const { key, cert } = createLoopbackCertificate();
  agent = new Agent({ connect: { ca: cert } });
  server = https.createServer({ cert, key }, async (req, res) => {
    const bytes = await buffer(req);
    const url = 'https:/' + req.url;
    const request = new Request(url, {
      method: req.method,
      headers: Object.entries(req.headers).flatMap(([k, v]) =>
        v === undefined ? [] : [[k, String(v)]]
      ),
      body: bytes.length ? bytes : undefined,
    });
    requests.push(request);

    let result: Response | null = null;
    if (url.startsWith(blobPrefix)) {
      if (assetHandler) {
        result = assetHandler(request);
      } else {
        const asset = assets.get(url);
        result = asset
          ? new Response(req.method === 'HEAD' ? null : asset, {
              headers: { 'content-length': String(asset.length) },
            })
          : Response.json({ error: 'Not found' }, { status: 404 });
      }
    } else {
      result = platform(request);
    }

    if (result === null) {
      res.destroy();
      return;
    }
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'https://127.0.0.1:' + (server.address() as AddressInfo).port;

  assets.set(
    image.path,
    await sharp({
      create: { width: 400, height: 300, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer()
  );
  assets.set(
    video.path,
    readFileSync(new URL('./fixtures/blue-frame.mp4', import.meta.url))
  );
});

beforeEach(() => {
  requests.length = 0;
  timerCalls.length = 0;
  assetHandler = null;
  platform = () =>
    Response.json({ message: 'Unexpected request' }, { status: 400 });
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    realFetch(loopback(String(url)), {
      ...init,
      dispatcher: agent,
    } as RequestInit)
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await agent?.close();
  if (server?.listening) {
    server.close();
    await once(server, 'close');
  }
});

async function expectFormMedia(
  req: Request,
  source: string,
  expectedAlt?: string
) {
  const form = await req.formData();
  const file = form.get('file') as File;
  expect(file?.name).toBe(new URL(source).pathname.split('/').at(-1));
  expect(Buffer.from(await file.arrayBuffer())).toEqual(assets.get(source));
  if (expectedAlt !== undefined) {
    expect(form.get('description')).toBe(expectedAlt);
  }
}

describe.each(['mastodon', 'mastodon-custom'] as const)(
  'Mastodon delivery (%s)',
  (kind) => {
    describe('v2 upload acceptance, 429 retry, and v1 fallback', () => {
      it.each([200, 201, 202] as const)(
        'accepts HTTP %i from /api/v2/media across postPending, post, and comment without calling v1',
        async (status) => {
          for (const entry of ['postPending', 'post', 'comment'] as const) {
            requests.length = 0;
            const { provider, baseUrl, integration } = makeProvider(kind);
            platform = (req) => {
              if (req.url === `${baseUrl}/api/v2/media`) {
                return Response.json({ id: 'media-v2' }, { status });
              }
              if (req.url === `${baseUrl}/api/v1/media/media-v2`) {
                return Response.json({ id: 'media-v2' }, { status: 200 });
              }
              if (req.url === `${baseUrl}/api/v1/statuses`) {
                return Response.json({ id: 'status-1' });
              }
              return Response.json({ error: 'unexpected' }, { status: 400 });
            };

            const [res] = await runEntry(provider, integration, entry, [video]);
            expect(res.status).toBe(entry === 'postPending' ? 'pending' : 'completed');
            expect(requests.filter((r) => r.url === `${baseUrl}/api/v1/media`)).toHaveLength(0);
            const v2Reqs = requests.filter((r) => r.url === `${baseUrl}/api/v2/media`);
            expect(v2Reqs).toHaveLength(1);
            await expectFormMedia(v2Reqs[0], video.path, video.alt);
            vi.unstubAllEnvs();
          }
        }
      );

      it.each([404, 422] as const)(
        'on v2 HTTP %i, re-reads source and falls back to v1 preserving bytes, filename, and alt text',
        async (failStatus) => {
          for (const entry of ['postPending', 'post', 'comment'] as const) {
            requests.length = 0;
            const { provider, baseUrl, integration } = makeProvider(kind);
            platform = (req) => {
              if (req.url === `${baseUrl}/api/v2/media`) {
                return Response.json({ error: `v2 failure ${failStatus}` }, { status: failStatus });
              }
              if (req.url === `${baseUrl}/api/v1/media`) {
                return Response.json({ id: 'media-v1' }, { status: 200 });
              }
              if (req.url === `${baseUrl}/api/v1/media/media-v1`) {
                return Response.json({ id: 'media-v1' }, { status: 200 });
              }
              if (req.url === `${baseUrl}/api/v1/statuses`) {
                return Response.json({ id: 'status-v1' });
              }
              return Response.json({ error: 'unexpected' }, { status: 400 });
            };

            const [res] = await runEntry(provider, integration, entry, [video]);
            expect(res.status).toBe(entry === 'postPending' ? 'pending' : 'completed');

            const sourceGets = requests.filter((r) => r.url === video.path && r.method === 'GET');
            expect(sourceGets).toHaveLength(2);

            const v2Reqs = requests.filter((r) => r.url === `${baseUrl}/api/v2/media`);
            const v1Reqs = requests.filter((r) => r.url === `${baseUrl}/api/v1/media`);
            expect(v2Reqs).toHaveLength(1);
            expect(v1Reqs).toHaveLength(1);
            await expectFormMedia(v2Reqs[0], video.path, video.alt);
            await expectFormMedia(v1Reqs[0], video.path, video.alt);
            vi.unstubAllEnvs();
          }
        }
      );

      it('retries v2 on 429 on 5s schedule (up to 4 total attempts) and succeeds if retry returns 202', async () => {
        const { provider, baseUrl, integration } = makeProvider(kind);
        let v2Calls = 0;
        platform = (req) => {
          if (req.url === `${baseUrl}/api/v2/media`) {
            v2Calls += 1;
            return v2Calls === 1
              ? Response.json({ error: 'rate limit' }, { status: 429 })
              : Response.json({ id: 'media-after-429' }, { status: 202 });
          }
          return Response.json({ error: 'unexpected' }, { status: 400 });
        };

        const [res] = await runEntry(provider, integration, 'postPending', [video]);
        expect(res.pendingData.mediaIds).toEqual(['media-after-429']);
        expect(timerCalls).toEqual([5000]);
        expect(requests.filter((r) => r.url === `${baseUrl}/api/v1/media`)).toHaveLength(0);
        expect(requests.filter((r) => r.url === video.path)).toHaveLength(2);
      });

      it('stops after 4 v2 attempts when 429 persists', async () => {
        const { provider, baseUrl, integration } = makeProvider(kind);
        platform = (req) => {
          if (req.url === `${baseUrl}/api/v2/media`) {
            return Response.json({ error: 'v2 failure 429' }, { status: 429 });
          }
          return Response.json({ error: 'unexpected' }, { status: 400 });
        };

        await expect(
          runEntry(provider, integration, 'postPending', [video])
        ).rejects.toMatchObject({
          type: 'bad_body',
          message: 'Unknown Error',
        });
        expect(timerCalls).toEqual([5000, 5000, 5000]);
        expect(requests.filter((r) => r.url === `${baseUrl}/api/v2/media`)).toHaveLength(4);
        expect(requests.filter((r) => r.url === `${baseUrl}/api/v1/media`)).toHaveLength(0);
      });

      it('classifies v1 final failures: 422 -> BadBody with v1 detail, 401 -> RefreshToken', async () => {
        const { provider, baseUrl, integration } = makeProvider(kind);
        platform = (req) => {
          if (req.url === `${baseUrl}/api/v2/media`) {
            return Response.json({ error: 'v2 failure 422' }, { status: 422 });
          }
          if (req.url === `${baseUrl}/api/v1/media`) {
            return Response.json({ error: 'v1 failure 422' }, { status: 422 });
          }
          return Response.json({ error: 'unexpected' }, { status: 400 });
        };

        await expect(
          runEntry(provider, integration, 'postPending', [video])
        ).rejects.toMatchObject({
          type: 'bad_body',
          message: 'Unknown Error',
          details: [expect.objectContaining({ json: '{"error":"v1 failure 422"}' })],
        });

        requests.length = 0;
        platform = (req) => {
          if (req.url === `${baseUrl}/api/v2/media`) {
            return Response.json({ error: 'v2 failure 422' }, { status: 422 });
          }
          if (req.url === `${baseUrl}/api/v1/media`) {
            return Response.json({ error: 'v1 failure 401' }, { status: 401 });
          }
          return Response.json({ error: 'unexpected' }, { status: 400 });
        };

        await expect(
          runEntry(provider, integration, 'postPending', [video])
        ).rejects.toMatchObject({
          type: 'refresh_token',
          details: [expect.objectContaining({ json: '{"error":"v1 failure 401"}' })],
        });
      });
    });

    describe('source-read failures, transport failures, and legacy media ID polling', () => {
      it('propagates initial source-read failure without calling v2 or v1', async () => {
        const { provider, baseUrl, integration } = makeProvider(kind);
        assetHandler = () => Response.json({ error: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });

        await expect(
          runEntry(provider, integration, 'postPending', [video])
        ).rejects.toThrow('Failed to fetch media: Forbidden');

        expect(requests.some((r) => r.url.startsWith(baseUrl))).toBe(false);
      });

      it('propagates source-read failure on v1 re-read without calling v1', async () => {
        const { provider, baseUrl, integration } = makeProvider(kind);
        let sourceReads = 0;
        assetHandler = () => {
          sourceReads += 1;
          if (sourceReads === 1) {
            const buf = assets.get(video.path)!;
            return new Response(buf, { headers: { 'content-length': String(buf.length) } });
          }
          return Response.json({ error: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
        };
        platform = (req) => {
          if (req.url === `${baseUrl}/api/v2/media`) {
            return Response.json({ error: 'v2 failure 422' }, { status: 422 });
          }
          return Response.json({ error: 'unexpected' }, { status: 400 });
        };

        await expect(
          runEntry(provider, integration, 'postPending', [video])
        ).rejects.toThrow('Failed to fetch media: Forbidden');

        expect(requests.filter((r) => r.url === `${baseUrl}/api/v2/media`)).toHaveLength(1);
        expect(requests.filter((r) => r.url === `${baseUrl}/api/v1/media`)).toHaveLength(0);
      });

      it('propagates transport failure (no HTTP response) on v2 without calling v1', async () => {
        const { provider, baseUrl, integration } = makeProvider(kind);
        platform = () => null;

        await expect(
          runEntry(provider, integration, 'postPending', [video])
        ).rejects.toThrow();

        expect(requests.filter((r) => r.url === `${baseUrl}/api/v2/media`)).toHaveLength(1);
        expect(requests.filter((r) => r.url === `${baseUrl}/api/v1/media`)).toHaveLength(0);
      });

      it('legacy tasks with existing mediaId only poll that ID (zero source reads or uploads)', async () => {
        const { provider, baseUrl, integration } = makeProvider(kind);
        let pollStep = 0;
        platform = (req) => {
          if (req.url === `${baseUrl}/api/v1/media/persisted-814`) {
            pollStep += 1;
            return Response.json(
              { id: 'persisted-814' },
              { status: pollStep === 1 ? 206 : 200 }
            );
          }
          return Response.json({ error: 'unexpected' }, { status: 400 });
        };

        const pendingData = {
          url: baseUrl,
          message: 'Legacy scheduled post',
          mediaIds: ['persisted-814'],
          idempotencyKey: 'legacy-key-1',
        };

        const firstCheck = await provider.checkPostStatus('token', pendingData, integration);
        expect(firstCheck.status).toBe('pending');
        const secondCheck = await provider.checkPostStatus('token', pendingData, integration);
        expect(secondCheck.status).toBe('ready');

        expect(requests.some((r) => r.url.startsWith(blobPrefix))).toBe(false);
        expect(requests.some((r) => r.url.endsWith('/api/v2/media'))).toBe(false);
        expect(requests.some((r) => r.url.endsWith('/api/v1/media'))).toBe(false);
      });
    });

    describe('thread reply idempotency on HTTP retry', () => {
      it('reuses the same non-empty Idempotency-Key, in_reply_to_id, and media_ids on 500 -> 200 retry so only 1 reply is saved', async () => {
        const { provider, baseUrl, integration } = makeProvider(kind);
        const savedRepliesByKey = new Map<string, { status: string; inReplyToId: string; mediaIds: string[] }>();
        const observedKeys: Array<string | null> = [];
        let statusAttempts = 0;

        platform = (req) => {
          if (req.url === `${baseUrl}/api/v2/media`) {
            return Response.json({ id: 'reply-media-1' }, { status: 202 });
          }
          if (req.url === `${baseUrl}/api/v1/media/reply-media-1`) {
            return Response.json({ id: 'reply-media-1' }, { status: 200 });
          }
          if (req.url === `${baseUrl}/api/v1/statuses`) {
            statusAttempts += 1;
            const key = req.headers.get('idempotency-key');
            observedKeys.push(key);
            if (key && !savedRepliesByKey.has(key)) {
              savedRepliesByKey.set(key, {
                status: 'saved',
                inReplyToId: 'last-reply',
                mediaIds: ['reply-media-1'],
              });
            }
            if (statusAttempts === 1) {
              return Response.json({ error: 'transient failure after save' }, { status: 500 });
            }
            return Response.json({ id: 'reply-status-1' }, { status: 200 });
          }
          return Response.json({ error: 'unexpected' }, { status: 400 });
        };

        const [reply] = await runEntry(provider, integration, 'comment', [video]);
        expect(reply).toMatchObject({
          status: 'completed',
          postId: 'reply-status-1',
        });

        expect(requests.filter((r) => r.url === `${baseUrl}/api/v2/media`)).toHaveLength(1);
        const statusReqs = requests.filter((r) => r.url === `${baseUrl}/api/v1/statuses`);
        expect(statusReqs).toHaveLength(2);
        expect(observedKeys[0]).toBeTruthy();
        expect(observedKeys[0]).toBe(observedKeys[1]);
        expect(savedRepliesByKey.size).toBe(1);

        for (const req of statusReqs) {
          const form = await req.formData();
          expect(form.get('in_reply_to_id')).toBe('last-reply');
          expect(form.getAll('media_ids[]')).toEqual(['reply-media-1']);
        }
      });
    });

    describe('missing media ID handling', () => {
      it.each(['postPending', 'post', 'comment'] as const)(
        '%s aborts with exact message when single attachment returns 202 {}',
        async (entry) => {
          const { provider, baseUrl, integration } = makeProvider(kind);
          platform = (req) => {
            if (req.url === `${baseUrl}/api/v2/media`) {
              return Response.json({}, { status: 202 });
            }
            return Response.json({ id: 'unexpected' });
          };

          await expect(
            runEntry(provider, integration, entry, [video])
          ).rejects.toMatchObject({
            type: 'bad_body',
            message: 'Mastodon 未返回附件 ID，本条内容未发布',
          });

          expect(
            requests.some((r) => r.url.includes('/api/v1/media/undefined'))
          ).toBe(false);
          expect(
            requests.some((r) => r.url.endsWith('/api/v1/statuses'))
          ).toBe(false);
        }
      );

      it.each(['postPending', 'post', 'comment'] as const)(
        '%s aborts entire post/reply with 0 status creates when 1 of 2 attachments lacks an ID',
        async (entry) => {
          const { provider, baseUrl, integration } = makeProvider(kind);
          let uploadCount = 0;
          platform = (req) => {
            if (req.url === `${baseUrl}/api/v2/media`) {
              uploadCount += 1;
              return uploadCount === 1
                ? Response.json({ id: 'media-ok-1' }, { status: 202 })
                : Response.json({}, { status: 202 });
            }
            return Response.json({ id: 'unexpected' });
          };

          await expect(
            runEntry(provider, integration, entry, [image, video])
          ).rejects.toMatchObject({
            type: 'bad_body',
            message: 'Mastodon 未返回附件 ID，本条内容未发布',
          });

          expect(
            requests.some((r) => r.url.includes('/api/v1/media/undefined'))
          ).toBe(false);
          expect(
            requests.some((r) => r.url.endsWith('/api/v1/statuses'))
          ).toBe(false);
        }
      );
    });
  }
);
