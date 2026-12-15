import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { Integration } from '@prisma/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { bundleWorkflowCode, Worker } from '@temporalio/worker';
import proto from '@temporalio/proto';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TEMPORAL_CLI =
  process.env.TEMPORAL_CLI ||
  '/private/tmp/oacp-501/91022dac/run-CVvyIc/temporal-sdk-typescript-1.15.0';

it(
  'replays postWorkflowV112 across new FacebookVideoPendingData (AI+collaborators+place) and legacy fieldless pendingData (no-AI)',
  async () => {
    const provider = new FacebookProvider();
    const graphCalls: Array<{ url: string; method: string; body: any }> = [];
    let newStatusPoll = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        const url = new URL(req.url);
        const body =
          req.method === 'POST' && req.body
            ? await req.clone().json().catch(() => null)
            : null;
        graphCalls.push({ url: url.toString(), method: req.method, body });

        // New video flow
        if (url.pathname === '/v27.0/page-new/videos' && req.method === 'POST') {
          expect(body).not.toHaveProperty('is_ai_generated');
          return Response.json({ id: 'vid-new-1' });
        }
        if (
          url.pathname === '/v27.0/vid-new-1' &&
          url.searchParams.get('fields') === 'status'
        ) {
          newStatusPoll++;
          return Response.json({
            status: { video_status: newStatusPoll === 1 ? 'processing' : 'ready' },
          });
        }
        if (
          url.pathname === '/v27.0/vid-new-1' &&
          url.searchParams.get('fields') === 'post_id'
        ) {
          return Response.json({ post_id: '888001' });
        }
        if (url.pathname === '/v27.0/page-new_888001' && req.method === 'POST') {
          return Response.json({ success: true });
        }
        if (url.pathname === '/v27.0/888001' && req.method === 'POST') {
          return Response.json({ success: true });
        }
        if (
          url.pathname === '/v27.0/vid-new-1/collaborators' &&
          req.method === 'POST'
        ) {
          return Response.json({ success: true });
        }

        // Legacy fieldless video flow (must NOT poll status or send is_ai_generated)
        if (
          url.pathname === '/v27.0/vid-legacy-1' &&
          url.searchParams.get('fields') === 'post_id'
        ) {
          return Response.json({ post_id: '888002' });
        }
        if (
          url.pathname === '/v27.0/888002' &&
          req.method === 'POST'
        ) {
          expect(body).not.toHaveProperty('is_ai_generated');
          expect(body).toMatchObject({ place: '999002' });
          return Response.json({ success: true });
        }

        throw new Error(`Unexpected Graph API call: ${req.method} ${req.url}`);
      })
    );

    const orgId = randomUUID();
    const newPostId = 'post-fb-new-' + randomUUID();
    const legacyPostId = 'post-fb-legacy-' + randomUUID();
    const partialPostId = 'post-fb-partial-' + randomUUID();

    const makeFbIntegration = (id: string, internalId: string): Integration =>
      ({
        id,
        organizationId: orgId,
        internalId,
        name: 'FB Page ' + internalId,
        providerIdentifier: 'facebook',
        type: 'social',
        token: 'fb-page-token',
        disabled: false,
        refreshNeeded: false,
      }) as Integration;

    const intNew = makeFbIntegration('int-new', 'page-new');
    const intLegacy = makeFbIntegration('int-legacy', 'page-legacy');
    const intPartial = makeFbIntegration('int-partial', 'page-partial');

    const postsById: Record<string, any> = {
      [newPostId]: {
        id: newPostId,
        organizationId: orgId,
        integrationId: intNew.id,
        integration: intNew,
        content: 'New ordinary video with AI, collaborator, and location',
        state: 'QUEUE',
        publishDate: new Date(Date.now() - 1000).toISOString(),
        intervalInDays: null,
        image: '[{"id":"m1","path":"https://media.test/new.mp4"}]',
        settings: JSON.stringify({
          post_type: 'video',
          made_with_ai: true,
          collaborators: [{ id: 'collab-1', name: 'Collaborator 1' }],
          location: { id: '999001', name: 'NYC' },
        }),
      },
      [legacyPostId]: {
        id: legacyPostId,
        organizationId: orgId,
        integrationId: intLegacy.id,
        integration: intLegacy,
        content: 'Legacy in-flight ordinary video without AI fields',
        state: 'QUEUE',
        publishDate: new Date(Date.now() - 1000).toISOString(),
        intervalInDays: null,
        image: '[{"id":"m2","path":"https://media.test/legacy.mp4"}]',
        settings: JSON.stringify({
          post_type: 'video',
          location: { id: '999002', name: 'LA' },
        }),
      },
      [partialPostId]: {
        id: partialPostId,
        organizationId: orgId,
        integrationId: intPartial.id,
        integration: intPartial,
        content: 'Partial pendingData with madeWithAi=true but missing started',
        state: 'QUEUE',
        publishDate: new Date(Date.now() - 1000).toISOString(),
        intervalInDays: null,
        image: '[{"id":"m3","path":"https://media.test/partial.mp4"}]',
        settings: JSON.stringify({ post_type: 'video' }),
      },
    };

    const recordedUpdates: Array<{
      postId: string;
      releaseId: string;
      releaseURL: string;
      attempt?: any;
    }> = [];
    const seenPendingShapes: Array<{ postId: string; pendingData: any }> = [];

    const bundle = await bundleWorkflowCode({
      workflowsPath: resolve('apps/orchestrator/src/workflows/index.ts'),
    });

    const env = await TestWorkflowEnvironment.createLocal({
      server: { executable: { type: 'existing-path', path: TEMPORAL_CLI } },
    });

    try {
      const worker = await Worker.create({
        connection: env.nativeConnection,
        taskQueue: 'fb-pending-replay',
        workflowBundle: { code: bundle.code },
        activities: {
          getPost: async (_org: string, id: string) => postsById[id],
          getPostsList: async (_org: string, id: string) => [postsById[id]],
          getIntegrationById: async (_org: string, id: string) =>
            [intNew, intLegacy, intPartial].find((i) => i.id === id) ?? null,
          isCommentable: async () => false,
          postSocialPending: async (integration: Integration, posts: any[]) => {
            const first = posts[0];
            if (first.id === legacyPostId) {
              // Simulate legacy pre-v2.26.4 pendingData shape (no madeWithAi, no started, no aiApplied)
              const legacyPending = {
                postType: 'video',
                videoId: 'vid-legacy-1',
                releaseURL: 'https://www.facebook.com/reel/vid-legacy-1',
                postDbId: legacyPostId,
                place: '999002',
              };
              seenPendingShapes.push({ postId: legacyPostId, pendingData: legacyPending });
              return [{ id: legacyPostId, status: 'pending', pendingData: legacyPending }];
            }
            if (first.id === partialPostId) {
              // Simulate partial pendingData shape (madeWithAi=true, started omitted)
              const partialPending = {
                postType: 'video',
                videoId: 'vid-partial-1',
                releaseURL: 'https://www.facebook.com/reel/vid-partial-1',
                postDbId: partialPostId,
                madeWithAi: true,
              };
              seenPendingShapes.push({ postId: partialPostId, pendingData: partialPending });
              return [{ id: partialPostId, status: 'pending', pendingData: partialPending }];
            }
            const [res] = await provider.postPending(
              integration.internalId,
              integration.token,
              [
                {
                  id: first.id,
                  message: first.content,
                  settings: JSON.parse(first.settings),
                  media: JSON.parse(first.image).map((m: any) => ({
                    type: 'video',
                    path: m.path,
                  })),
                },
              ],
              integration
            );
            seenPendingShapes.push({ postId: newPostId, pendingData: res.pendingData });
            return [res];
          },
          checkPostStatus: async (integration: Integration, pendingData: any) => {
            seenPendingShapes.push({
              postId: pendingData.postDbId,
              pendingData,
            });
            return provider.checkPostStatus(
              integration.token,
              pendingData,
              integration
            );
          },
          finalizePost: async (integration: Integration, pendingData: any) => {
            seenPendingShapes.push({
              postId: pendingData.postDbId,
              pendingData,
            });
            return provider.finalizePost(
              integration.token,
              pendingData,
              integration
            );
          },
          updatePost: async (
            postId: string,
            releaseId: string,
            releaseURL: string,
            attempt?: any
          ) => {
            recordedUpdates.push({ postId, releaseId, releaseURL, attempt });
          },
          changeState: async () => true,
          inAppNotification: async () => {},
          sendWebhooks: async () => {},
          internalPlugs: async () => [],
          globalPlugs: async () => [],
        },
      });

      await worker.runUntil(async () => {
        const [hNew, hLegacy, hPartial] = await Promise.all([
          env.client.workflow.start('postWorkflowV112', {
            workflowId: 'fb_new_' + newPostId,
            taskQueue: 'fb-pending-replay',
            args: [
              {
                taskQueue: 'fb-pending-replay',
                organizationId: orgId,
                postId: newPostId,
                postNow: true,
              },
            ],
          }),
          env.client.workflow.start('postWorkflowV112', {
            workflowId: 'fb_legacy_' + legacyPostId,
            taskQueue: 'fb-pending-replay',
            args: [
              {
                taskQueue: 'fb-pending-replay',
                organizationId: orgId,
                postId: legacyPostId,
                postNow: true,
              },
            ],
          }),
          env.client.workflow.start('postWorkflowV112', {
            workflowId: 'fb_partial_' + partialPostId,
            taskQueue: 'fb-pending-replay',
            args: [
              {
                taskQueue: 'fb-pending-replay',
                organizationId: orgId,
                postId: partialPostId,
                postNow: true,
              },
            ],
          }),
        ]);

        await Promise.all([hNew.result(), hLegacy.result(), hPartial.result()]);

        // Replay all 3 real histories through Worker.runReplayHistory against DELIVERY_SHA bundle
        for (const handle of [hNew, hLegacy, hPartial]) {
          const history = await handle.fetchHistory();
          expect(history.events?.at(-1)?.eventType).toBe(
            proto.temporal.api.enums.v1.EventType
              .EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED
          );
          await Worker.runReplayHistory(
            { workflowBundle: { code: bundle.code }, taskQueue: 'fb-pending-replay' },
            history,
            handle.workflowId
          );
        }
      });
    } finally {
      await env.teardown();
    }

    // Verify new FacebookVideoPendingData lifecycle
    const newShapes = seenPendingShapes
      .filter((s) => s.postId === newPostId)
      .map((s) => s.pendingData);
    expect(newShapes[0]).toMatchObject({
      postType: 'video',
      videoId: 'vid-new-1',
      postDbId: newPostId,
      madeWithAi: true,
      place: '999001',
      collaborators: ['collab-1'],
    });
    expect(typeof newShapes[0].started).toBe('number');
    expect(newShapes.some((s) => s.aiApplied === true)).toBe(true);
    expect(newShapes.some((s) => Array.isArray(s.invited) && s.invited.includes('collab-1'))).toBe(true);
    expect(newShapes.some((s) => s.placeApplied === true)).toBe(true);

    // Verify Graph call order per workflow (concurrent workflows may interleave across videos)
    const callKey = (c: { url: string }) => {
      const u = new URL(c.url);
      return u.pathname + (u.searchParams.get('fields') ? '?fields=' + u.searchParams.get('fields') : '');
    };
    const newCalls = graphCalls.filter((c) => {
      const k = callKey(c);
      return k.includes('new') || k.endsWith('/888001');
    });
    const legacyCalls = graphCalls.filter((c) => {
      const k = callKey(c);
      return k.includes('legacy') || k.endsWith('/888002');
    });
    const partialCalls = graphCalls.filter((c) => {
      const k = callKey(c);
      return k.includes('partial');
    });

    expect(newCalls.map(callKey)).toEqual([
      '/v27.0/page-new/videos?fields=id,permalink_url',
      '/v27.0/vid-new-1?fields=status',
      '/v27.0/vid-new-1?fields=status',
      '/v27.0/vid-new-1?fields=post_id',
      '/v27.0/page-new_888001',
      '/v27.0/vid-new-1/collaborators',
      '/v27.0/vid-new-1?fields=post_id',
      '/v27.0/888001',
    ]);
    expect(newCalls[4].body).toEqual({ is_ai_generated: true });
    expect(newCalls[7].body).toEqual({ place: '999001' });

    expect(legacyCalls.map(callKey)).toEqual([
      '/v27.0/vid-legacy-1?fields=post_id',
      '/v27.0/888002',
    ]);
    expect(partialCalls).toEqual([]);

    // Verify legacy fieldless and partial pendingData were treated as no-AI and completed cleanly
    expect(recordedUpdates).toHaveLength(3);
    const newUpdate = recordedUpdates.find((u) => u.postId === newPostId);
    expect(newUpdate).toMatchObject({
      releaseId: 'vid-new-1',
      releaseURL: 'https://www.facebook.com/reel/vid-new-1',
    });
    expect(typeof newUpdate?.attempt?.facebookPublishedAt).toBe('string');
    expect(recordedUpdates.find((u) => u.postId === legacyPostId)).toMatchObject({
      releaseId: 'vid-legacy-1',
      releaseURL: 'https://www.facebook.com/reel/vid-legacy-1',
    });
    expect(recordedUpdates.find((u) => u.postId === partialPostId)).toMatchObject({
      releaseId: 'vid-partial-1',
      releaseURL: 'https://www.facebook.com/reel/vid-partial-1',
    });
  },
  180_000
);
