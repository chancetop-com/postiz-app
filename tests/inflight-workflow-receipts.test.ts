import 'reflect-metadata';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { bundleWorkflowCode, Worker } from '@temporalio/worker';
import { ApplicationFailure } from '@temporalio/common';

describe('postWorkflowV112 API publish outcomes', () => {
  let testEnv: TestWorkflowEnvironment;
  let workflowBundle: Awaited<ReturnType<typeof bundleWorkflowCode>>;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createLocal();
    workflowBundle = await bundleWorkflowCode({
      workflowsPath: resolve('apps/orchestrator/src/workflows/index.ts'),
    });
  }, 60_000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each([
    'explicit-success',
    'explicit-failure',
    'unknown-outcome',
    'writeback-failed-after-accept',
  ] as const)(
    'handles normal API outcome: %s without duplicate platform submissions',
    async (mode) => {
      let platformSubmissions = 0;
      const stateChanges: Array<{ id: string; state: string; err: unknown }> = [];
      const notifications: Array<{
        title: string;
        msg: string;
        sendEmail: boolean;
        digest: boolean;
        type?: string;
      }> = [];
      const updates: Array<{ id: string; postId: string; url: string }> = [];

      const activities = {
        getPost: async (_orgId: string, id: string) => ({
          id,
          state: 'QUEUE',
          publishDate: new Date(Date.now() - 1000).toISOString(),
          intervalInDays: null,
        }),
        getPostsList: async () => [
          {
            id: `post-${mode}`,
            integrationId: 'int-1',
            organizationId: 'org-1',
            publishDate: new Date().toISOString(),
            delay: 0,
            settings: '{}',
            integration: {
              id: 'int-1',
              providerIdentifier: 'x',
              name: 'X Merchant',
              organizationId: 'org-1',
              internalId: 'x-1',
              token: 'enc:v1:token',
            },
          },
        ],
        getIntegrationById: async () => ({
          id: 'int-1',
          providerIdentifier: 'x',
          name: 'X Merchant',
          organizationId: 'org-1',
          internalId: 'x-1',
          token: 'enc:v1:token',
        }),
        postSocialPending: async () => {
          platformSubmissions++;
          if (mode === 'explicit-failure') {
            throw ApplicationFailure.nonRetryable(
              'Invalid media',
              'bad_body',
              '{}'
            );
          }
          if (mode === 'unknown-outcome') {
            throw ApplicationFailure.nonRetryable(
              'Post outcome unconfirmed',
              'bad_body',
              { outcome: 'unconfirmed' }
            );
          }
          return [
            {
              id: `post-${mode}`,
              postId: 'rel-1',
              releaseURL: 'https://x.com/i/status/1',
              status: 'success',
            },
          ];
        },
        updatePost: async (id: string, postId: string, url: string) => {
          if (mode === 'writeback-failed-after-accept') {
            throw ApplicationFailure.nonRetryable(
              'DB connection lost during writeback',
              'writeback_error'
            );
          }
          updates.push({ id, postId, url });
        },
        changeState: async (id: string, state: string, err: unknown) => {
          stateChanges.push({ id, state, err });
        },
        inAppNotification: async (
          _org: string,
          title: string,
          msg: string,
          sendEmail: boolean,
          digest: boolean,
          type?: string
        ) => {
          notifications.push({ title, msg, sendEmail, digest, type });
        },
        sendWebhooks: async () => {},
        internalPlugs: async () => [],
        globalPlugs: async () => [],
      };

      const tq = `tq-outcome-${mode}-${Date.now()}`;
      const worker = await Worker.create({
        connection: testEnv.nativeConnection,
        taskQueue: tq,
        workflowBundle,
        activities,
      });

      await worker.runUntil(async () => {
        const handle = await testEnv.client.workflow.start('postWorkflowV112', {
          workflowId: `post_outcome_${mode}_${Date.now()}`,
          taskQueue: tq,
          args: [
            {
              taskQueue: tq,
              postId: `post-${mode}`,
              organizationId: 'org-1',
              postNow: true,
            },
          ],
        });
        await handle.result();
      });

      expect(platformSubmissions).toBe(1);
      if (mode === 'explicit-success') {
        expect(updates).toHaveLength(1);
        expect(stateChanges).toHaveLength(0);
        expect(notifications[0]?.title).toContain('published');
      } else {
        expect(updates).toHaveLength(0);
        expect(stateChanges).toHaveLength(1);
        expect(stateChanges[0].state).toBe('ERROR');
        expect(notifications.some((n) => n.type === 'fail')).toBe(true);
        if (mode === 'unknown-outcome') {
          expect(notifications[0]?.title).toContain("couldn't confirm");
          expect(notifications[0]?.msg).toMatch(
            /check your X Merchant account before posting again/i
          );
          expect(notifications[0]).toMatchObject({
            sendEmail: true,
            digest: false,
            type: 'fail',
          });
        }
      }
    },
    30_000
  );
});
