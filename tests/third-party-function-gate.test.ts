import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThirdPartyController } from '@gitroom/backend/api/routes/third-party.controller';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { HeygenProvider } from '@gitroom/nestjs-libraries/3rdparties/heygen/heygen.provider';
import { HubspotProvider } from '@gitroom/nestjs-libraries/3rdparties/hubspot/hubspot.provider';
import { ReelFarmProvider } from '@gitroom/nestjs-libraries/3rdparties/reelfarm/reelfarm.provider';
import { ThirdPartyManager } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.manager';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { ThirdPartyRepository } from '@gitroom/nestjs-libraries/database/prisma/third-party/third-party.repository';
import { ThirdPartyService } from '@gitroom/nestjs-libraries/database/prisma/third-party/third-party.service';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';

vi.hoisted(() => {
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'ticket-09-third-party-gate-secret';
});

type StoredIntegration = {
  id: string;
  organizationId: string;
  identifier: string;
  name: string;
  internalId: string;
  apiKey: string;
  deletedAt: Date | null;
};

function stubProviderUpstreamFetch(
  upstreamCalls: Array<{ url: string; headers: Record<string, string> }>
) {
  const realFetch = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    async (input: string | URL | Request, opts?: RequestInit) => {
      const target = input instanceof Request ? input.url : input.toString();
      if (target.startsWith('https://api.heygen.com/')) {
        const headers = Object.fromEntries(new Headers(opts?.headers).entries());
        upstreamCalls.push({ url: target, headers });
        if (target.endsWith('/v2/voices')) {
          return new Response(
            JSON.stringify({
              data: {
                voices: [{ voice_id: 'v-1', name: 'Voice 1', language: 'en' }],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (target.includes('/v2/avatar_group.list')) {
          return new Response(
            JSON.stringify({ data: { avatar_group_list: [{ id: 'grp-1' }] } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (target.includes('/v2/avatar_group/grp-1/avatars')) {
          return new Response(
            JSON.stringify({
              data: {
                avatar_list: [{ avatar_id: 'av-1', avatar_name: 'Avatar 1' }],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (target.endsWith('/v1/user/me')) {
          return new Response(
            JSON.stringify({
              data: { first_name: 'Should', last_name: 'NotRun', username: 'no' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (target.endsWith('/v2/video/generate')) {
          return new Response(
            JSON.stringify({ data: { video_id: 'vid-1' } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (target.includes('/v1/video_status.get')) {
          return new Response(
            JSON.stringify({
              data: {
                status: 'completed',
                video_url: 'https://203.0.113.30/heygen-out.mp4',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
      }
      if (target.startsWith('https://reel.farm/api/v1/')) {
        const headers = Object.fromEntries(new Headers(opts?.headers).entries());
        upstreamCalls.push({ url: target, headers });
        return new Response(
          JSON.stringify({
            videos: [
              {
                id: 'rf-1',
                video_url: 'https://cdn.reel.farm/video.mp4',
                thumbnail_url: 'https://cdn.reel.farm/thumb.jpg',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return realFetch(input, opts);
    }
  );
}

describe('S-L1: ThirdPartyController /third-party/function @DashboardFunction gate', () => {
  const orgId = 'org-third-party-1';
  const rows = new Map<string, StoredIntegration>();
  const upstreamCalls: Array<{ url: string; headers: Record<string, string> }> =
    [];
  const storeMedia = vi.fn(async (org: string, url: string) => ({
    id: 'media-stored-1',
    organizationId: org,
    path: `https://storage.example.test/postiz/dev/${org}/stored.mp4`,
    source: url,
  }));
  const uploadFromUrl = vi.fn(
    async (org: string, url: string, _adjust: boolean, name?: string) => ({
      id: 'media-imported-1',
      organizationId: org,
      name: name || 'imported.mp4',
      path: `https://storage.example.test/postiz/dev/${org}/imported.mp4`,
      source: url,
    })
  );
  const generateVoiceFromText = vi.fn(
    async (text: string) => `generated-voice:${text}`
  );

  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'ticket-09-third-party-gate-secret');
    stubProviderUpstreamFetch(upstreamCalls);

    rows.set('tp-heygen', {
      id: 'tp-heygen',
      organizationId: orgId,
      identifier: 'heygen',
      name: 'HeyGen Account',
      internalId: 'heygen-1',
      apiKey: AuthService.fixedEncryption('secret-heygen-key'),
      deletedAt: null,
    });
    rows.set('tp-reelfarm', {
      id: 'tp-reelfarm',
      organizationId: orgId,
      identifier: 'reelfarm',
      name: 'ReelFarm Account',
      internalId: 'reelfarm-1',
      apiKey: AuthService.fixedEncryption('secret-reelfarm-key'),
      deletedAt: null,
    });
    rows.set('tp-hubspot', {
      id: 'tp-hubspot',
      organizationId: orgId,
      identifier: 'hubspot',
      name: 'HubSpot Account',
      internalId: 'hubspot-1',
      apiKey: AuthService.fixedEncryption('secret-hubspot-key'),
      deletedAt: null,
    });

    const prismaStub = {
      model: {
        thirdParty: {
          findFirst: async ({ where }: any) => {
            const match = rows.get(where.id);
            if (
              !match ||
              match.organizationId !== where.organizationId ||
              match.deletedAt !== null
            ) {
              return null;
            }
            return match;
          },
          findMany: async () => [...rows.values()],
        },
      },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ThirdPartyController],
      providers: [
        ThirdPartyManager,
        ThirdPartyService,
        ThirdPartyRepository,
        HeygenProvider,
        ReelFarmProvider,
        HubspotProvider,
        { provide: PrismaRepository, useValue: prismaStub },
        {
          provide: OpenaiService,
          useValue: { generateVoiceFromText },
        },
        {
          provide: MediaService,
          useValue: { storeMedia, uploadFromUrl },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use((req: any, _res: any, next: () => void) => {
      req.org = { id: orgId };
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    upstreamCalls.length = 0;
    storeMedia.mockClear();
    uploadFromUrl.mockClear();
    generateVoiceFromText.mockClear();
  });

  it('allows all 4 @DashboardFunction methods (HeyGen generateVoice/voices/avatars and ReelFarm listMedia)', async () => {
    const genVoiceRes = await fetch(
      `${baseUrl}/third-party/function/tp-heygen/generateVoice`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Hello merchant' }),
      }
    );
    expect(genVoiceRes.status).toBe(201);
    expect(await genVoiceRes.json()).toEqual({
      voice: 'generated-voice:Hello merchant',
    });

    const voicesRes = await fetch(
      `${baseUrl}/third-party/function/tp-heygen/voices`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }
    );
    expect(voicesRes.status).toBe(201);
    expect(await voicesRes.json()).toEqual([
      { voice_id: 'v-1', name: 'Voice 1', language: 'en' },
    ]);

    const avatarsRes = await fetch(
      `${baseUrl}/third-party/function/tp-heygen/avatars`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }
    );
    expect(avatarsRes.status).toBe(201);
    expect(await avatarsRes.json()).toEqual([
      { avatar_id: 'av-1', avatar_name: 'Avatar 1' },
    ]);

    const listMediaRes = await fetch(
      `${baseUrl}/third-party/function/tp-reelfarm/listMedia`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: 1 }),
      }
    );
    expect(listMediaRes.status).toBe(201);
    expect(await listMediaRes.json()).toEqual({
      results: [
        {
          id: 'rf-1',
          url: 'https://cdn.reel.farm/video.mp4',
          thumbnail: 'https://cdn.reel.farm/thumb.jpg',
          name: 'ugc',
          type: 'video',
        },
        {
          id: 'rf-1',
          url: 'https://cdn.reel.farm/video.mp4',
          thumbnail: 'https://cdn.reel.farm/thumb.jpg',
          name: 'greenscreen',
          type: 'video',
        },
      ],
      pages: 1,
    });
  });

  it('rejects unannotated methods on HeyGen, ReelFarm, and HubSpot with 400 Invalid function without invoking them', async () => {
    const cases: Array<[string, string]> = [
      ['tp-heygen', 'checkConnection'],
      ['tp-heygen', 'sendData'],
      ['tp-heygen', 'constructor'],
      ['tp-heygen', 'toString'],
      ['tp-heygen', 'nonExistentMethod'],
      ['tp-reelfarm', 'checkConnection'],
      ['tp-reelfarm', 'importMedia'],
      ['tp-reelfarm', 'sendData'],
      ['tp-hubspot', 'checkConnection'],
      ['tp-hubspot', 'sendData'],
    ];

    for (const [id, fn] of cases) {
      const res = await fetch(`${baseUrl}/third-party/function/${id}/${fn}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(res.status, `${id}:${fn}`).toBe(400);
      expect(await res.json(), `${id}:${fn}`).toEqual({
        statusCode: 400,
        message: 'Invalid function',
      });
    }

    expect(upstreamCalls).toEqual([]);
  });

  it('preserves fork submit (storeMedia) and import (uploadFromUrl) endpoints outside the function gate', async () => {
    const submitRes = await fetch(`${baseUrl}/third-party/tp-heygen/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        voice: 'This is a sufficiently long generated voice script.',
        avatar: 'av-1',
        selectedVoice: 'v-1',
        aspect_ratio: 'portrait',
        captions: 'no',
        type: 'avatar',
      }),
    });
    expect(submitRes.status).toBe(201);
    expect(storeMedia).toHaveBeenCalledWith(
      orgId,
      'https://203.0.113.30/heygen-out.mp4'
    );

    const importRes = await fetch(`${baseUrl}/third-party/tp-reelfarm/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            url: 'https://203.0.113.30/video.mp4?token=1#frag',
            name: 'Reel Clip',
          },
        ],
      }),
    });
    expect(importRes.status).toBe(201);
    expect(uploadFromUrl).toHaveBeenCalledWith(
      orgId,
      'https://203.0.113.30/video.mp4',
      false,
      'Reel Clip'
    );
  });
});

describe.skipIf(!process.env.DATABASE_URL)(
  'S-L1 (DB): ThirdPartyController function gate against seeded Postgres row',
  () => {
    const schema = 'third_party_gate_' + randomUUID().replaceAll('-', '');
    const admin = new PrismaClient();
    let created = false;
    let db: PrismaClient;
    let app: INestApplication;
    let baseUrl: string;
    let heygenRowId: string;
    let reelfarmRowId: string;
    const orgId = 'org-tp-db-' + randomUUID();
    const upstreamCalls: Array<{ url: string; headers: Record<string, string> }> =
      [];

    beforeAll(async () => {
      vi.stubEnv('JWT_SECRET', 'ticket-09-third-party-gate-secret');
      stubProviderUpstreamFetch(upstreamCalls);

      await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      created = true;
      const url = new URL(process.env.DATABASE_URL!);
      url.searchParams.set('schema', schema);
      execFileSync(
        'pnpm',
        [
          'exec',
          'prisma',
          'db',
          'push',
          '--skip-generate',
          '--schema',
          'libraries/nestjs-libraries/src/database/prisma/schema.prisma',
        ],
        {
          env: { ...process.env, DATABASE_URL: url.toString() },
          stdio: 'pipe',
        }
      );

      db = new PrismaClient({ datasourceUrl: url.toString() });
      await db.organization.create({
        data: { id: orgId, name: 'Third Party Gate Org' },
      });
      const heygenRow = await db.thirdParty.create({
        data: {
          organizationId: orgId,
          identifier: 'heygen',
          name: 'HeyGen DB',
          internalId: 'hg-db-1',
          apiKey: AuthService.fixedEncryption('db-heygen-secret'),
        },
      });
      const reelfarmRow = await db.thirdParty.create({
        data: {
          organizationId: orgId,
          identifier: 'reelfarm',
          name: 'ReelFarm DB',
          internalId: 'rf-db-1',
          apiKey: AuthService.fixedEncryption('db-reelfarm-secret'),
        },
      });
      heygenRowId = heygenRow.id;
      reelfarmRowId = reelfarmRow.id;

      const moduleRef = await Test.createTestingModule({
        controllers: [ThirdPartyController],
        providers: [
          ThirdPartyManager,
          ThirdPartyService,
          ThirdPartyRepository,
          HeygenProvider,
          ReelFarmProvider,
          HubspotProvider,
          { provide: PrismaRepository, useValue: { model: db } },
          {
            provide: OpenaiService,
            useValue: {
              generateVoiceFromText: async (text: string) => `db-voice:${text}`,
            },
          },
          {
            provide: MediaService,
            useValue: { storeMedia: vi.fn(), uploadFromUrl: vi.fn() },
          },
        ],
      }).compile();

      app = moduleRef.createNestApplication({ logger: false });
      app.use((req: any, _res: any, next: () => void) => {
        req.org = { id: orgId };
        next();
      });
      app.useGlobalPipes(new ValidationPipe({ transform: true }));
      await app.listen(0, '127.0.0.1');
      baseUrl = await app.getUrl();
    }, 30000);

    afterAll(async () => {
      await app?.close();
      await db?.$disconnect();
      if (created) {
        await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      }
      await admin.$disconnect();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    it('permits annotated functions and rejects unannotated ones for real DB integrations', async () => {
      const okVoice = await fetch(
        `${baseUrl}/third-party/function/${heygenRowId}/generateVoice`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: 'DB check' }),
        }
      );
      expect(okVoice.status).toBe(201);
      expect(await okVoice.json()).toEqual({ voice: 'db-voice:DB check' });

      const okList = await fetch(
        `${baseUrl}/third-party/function/${reelfarmRowId}/listMedia`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ page: 1 }),
        }
      );
      expect(okList.status).toBe(201);

      const hitsBefore = upstreamCalls.length;
      for (const [id, fn] of [
        [heygenRowId, 'checkConnection'],
        [heygenRowId, 'sendData'],
        [reelfarmRowId, 'importMedia'],
      ] as const) {
        const res = await fetch(`${baseUrl}/third-party/function/${id}/${fn}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
        expect(res.status, `${id}:${fn}`).toBe(400);
        expect(await res.json(), `${id}:${fn}`).toEqual({
          statusCode: 400,
          message: 'Invalid function',
        });
      }
      expect(upstreamCalls.length).toBe(hitsBefore);
    });
  }
);
