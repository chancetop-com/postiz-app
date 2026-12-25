import 'reflect-metadata';
import { resolve } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { bundleWorkflowCode, Worker } from '@temporalio/worker';
import { ApplicationFailure } from '@temporalio/common';

const workflowsPath = resolve('apps/orchestrator/src/workflows/index.ts');

describe('clippingWorkflow (v1 read-only) and clippingWorkflowV2 determinism and polling', () => {
  let testEnv: TestWorkflowEnvironment;
  let workflowBundle: Awaited<ReturnType<typeof bundleWorkflowCode>>;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
    await testEnv.connection.operatorService.addSearchAttributes({
      namespace: 'default',
      searchAttributes: { organizationId: 1 },
    });
    workflowBundle = await bundleWorkflowCode({ workflowsPath });
  }, 60_000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs clippingWorkflowV2 polling, retry, and replay deterministically without v1 activities', async () => {
    const calls: string[] = [];
    let analyseChecks = 0;
    let renderSubmits = 0;
    let renderChecks = 0;

    const activities = {
      submitClippingAnalyse: async () => {
        calls.push('submitClippingAnalyse');
        return 'analyse-job';
      },
      checkClippingAnalyse: async () => {
        calls.push('checkClippingAnalyse');
        analyseChecks++;
        if (analyseChecks === 1) return { state: 'pending' };
        if (analyseChecks === 2) return { state: 'retry' };
        return { state: 'done' };
      },
      transcribeClipping: async () => {
        calls.push('transcribeClipping');
      },
      pickClippingClips: async () => {
        calls.push('pickClippingClips');
        return ['clip-1'];
      },
      submitClippingRender: async () => {
        calls.push('submitClippingRender');
        renderSubmits++;
        return `render-job-${renderSubmits}`;
      },
      checkClippingRender: async () => {
        calls.push('checkClippingRender');
        renderChecks++;
        if (renderChecks === 1) return { state: 'pending' };
        if (renderChecks === 2) return { state: 'retry' };
        return { state: 'done' };
      },
      createClippingDrafts: async () => {
        calls.push('createClippingDrafts');
      },
      finishClipping: async () => {
        calls.push('finishClipping');
        return { status: 'completed' };
      },
      failClipping: async () => {
        calls.push('failClipping');
      },
      submitClipFetch: async () => {
        calls.push('submitClipFetch');
        throw new Error('should not be called by v2');
      },
      checkClipFetch: async () => {
        calls.push('checkClipFetch');
        throw new Error('should not be called by v2');
      },
      captionClip: async () => {
        calls.push('captionClip');
        throw new Error('should not be called by v2');
      },
      submitClipRender: async () => {
        calls.push('submitClipRender');
        throw new Error('should not be called by v2');
      },
      checkClipRender: async () => {
        calls.push('checkClipRender');
        throw new Error('should not be called by v2');
      },
    };

    const tq = 'main';
    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: tq,
      workflowBundle,
      activities,
    });

    const history = await worker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('clippingWorkflowV2', {
        workflowId: `clipping_v2_happy_${Date.now()}`,
        taskQueue: tq,
        args: [{ clippingId: 'clip-job-v2' }],
      });
      await expect(handle.result()).resolves.toEqual({ status: 'completed' });
      return handle.fetchHistory();
    });

    expect(calls).toEqual([
      'submitClippingAnalyse',
      'checkClippingAnalyse',
      'checkClippingAnalyse',
      'submitClippingAnalyse',
      'checkClippingAnalyse',
      'transcribeClipping',
      'pickClippingClips',
      'submitClippingRender',
      'checkClippingRender',
      'checkClippingRender',
      'submitClippingRender',
      'checkClippingRender',
      'createClippingDrafts',
      'finishClipping',
    ]);

    await expect(
      Worker.runReplayHistory({ workflowBundle }, history)
    ).resolves.toBeUndefined();
  }, 60_000);

  it('fails clippingWorkflowV2 on analyse failure and keeps drafts/finish on render exhaustion', async () => {
    const failClipping = vi.fn().mockResolvedValue({ status: 'failed' });
    const transcribeClipping = vi.fn();
    const createClippingDrafts = vi.fn();
    const finishClipping = vi.fn().mockResolvedValue({ status: 'completed' });

    const tqFail = 'main';
    const workerFail = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: tqFail,
      workflowBundle,
      activities: {
        submitClippingAnalyse: async () => 'a-1',
        checkClippingAnalyse: async () => ({ state: 'failed' }),
        transcribeClipping,
        pickClippingClips: async () => [],
        submitClippingRender: async () => 'r-1',
        checkClippingRender: async () => ({ state: 'failed' }),
        createClippingDrafts,
        finishClipping,
        failClipping,
      },
    });

    await workerFail.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('clippingWorkflowV2', {
        workflowId: `clipping_v2_analyse_fail_${Date.now()}`,
        taskQueue: tqFail,
        args: [{ clippingId: 'clip-job-fail' }],
      });
      await handle.result();
    });

    expect(failClipping).toHaveBeenCalledWith({
      clippingId: 'clip-job-fail',
      error: 'The video could not be analysed',
      customer: true,
    });
    expect(transcribeClipping).not.toHaveBeenCalled();
    expect(createClippingDrafts).not.toHaveBeenCalled();
    expect(finishClipping).not.toHaveBeenCalled();

    let renderCalls = 0;
    const tqRenderFail = 'main';
    const workerRenderFail = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: tqRenderFail,
      workflowBundle,
      activities: {
        submitClippingAnalyse: async () => 'a-2',
        checkClippingAnalyse: async () => ({ state: 'done' }),
        transcribeClipping: async () => undefined,
        pickClippingClips: async () => ['c-1'],
        submitClippingRender: async () => {
          renderCalls++;
          return `r-${renderCalls}`;
        },
        checkClippingRender: async () => ({ state: 'retry' }),
        createClippingDrafts,
        finishClipping,
        failClipping,
      },
    });

    await workerRenderFail.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('clippingWorkflowV2', {
        workflowId: `clipping_v2_render_exhaust_${Date.now()}`,
        taskQueue: tqRenderFail,
        args: [{ clippingId: 'clip-job-rfail' }],
      });
      await handle.result();
    });

    expect(renderCalls).toBe(3);
    expect(createClippingDrafts).toHaveBeenCalledWith({
      clippingId: 'clip-job-rfail',
    });
    expect(finishClipping).toHaveBeenCalledWith({
      clippingId: 'clip-job-rfail',
    });
  }, 60_000);

  it('drains and replays read-only v1 clippingWorkflow cleanly when submitClipFetch stops', async () => {
    const ONLY_LIBRARY_VIDEOS =
      'Only videos from your media library can be clipped, upload the video first and use the url of the uploaded file';
    const failClip = vi.fn().mockResolvedValue(undefined);
    const transcribeClipping = vi.fn().mockResolvedValue(undefined);
    const createClippingDrafts = vi.fn().mockResolvedValue(undefined);
    const finishClipping = vi.fn().mockResolvedValue({ status: 'completed' });

    const tq = 'main';
    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: tq,
      workflowBundle,
      activities: {
        submitClippingAnalyse: async () => 'v1-analyse',
        checkClippingAnalyse: async () => ({ state: 'done', transcribe: true }),
        transcribeClipping,
        pickClippingClips: async () => ['v1-clip-1'],
        submitClipFetch: async () => {
          throw ApplicationFailure.nonRetryable(
            ONLY_LIBRARY_VIDEOS,
            'clipping_stop'
          );
        },
        checkClipFetch: async () => ({ state: 'failed' }),
        captionClip: async () => undefined,
        submitClipRender: async () => 'v1-render',
        checkClipRender: async () => ({ state: 'failed' }),
        failClip,
        createClippingDrafts,
        finishClipping,
        failClipping: async () => undefined,
      },
    });

    const history = await worker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('clippingWorkflow', {
        workflowId: `clipping_v1_drain_${Date.now()}`,
        taskQueue: tq,
        args: [{ clippingId: 'clip-v1-job' }],
      });
      await expect(handle.result()).resolves.toEqual({ status: 'completed' });
      return handle.fetchHistory();
    });

    expect(transcribeClipping).toHaveBeenCalledWith({
      clippingId: 'clip-v1-job',
    });
    expect(failClip).toHaveBeenCalledWith({
      clipId: 'v1-clip-1',
      error: ONLY_LIBRARY_VIDEOS,
      customer: true,
    });
    expect(createClippingDrafts).toHaveBeenCalledWith({
      clippingId: 'clip-v1-job',
    });
    expect(finishClipping).toHaveBeenCalledWith({
      clippingId: 'clip-v1-job',
    });

    await expect(
      Worker.runReplayHistory({ workflowBundle }, history)
    ).resolves.toBeUndefined();
  }, 60_000);
});
