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

describe('postWorkflowV113 grafted additions and V112 custom guarantees', () => {
  let testEnv: TestWorkflowEnvironment;
  let workflowBundle: Awaited<ReturnType<typeof bundleWorkflowCode>>;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createLocal();
    await testEnv.connection.operatorService.addSearchAttributes({
      namespace: 'default',
      searchAttributes: { postId: 1, organizationId: 1 },
    });
    workflowBundle = await bundleWorkflowCode({ workflowsPath });
  }, 60_000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const basePost = (overrides: Record<string, any> = {}) => ({
    id: 'post-root',
    integrationId: 'int-1',
    organizationId: 'org-1',
    publishDate: new Date(Date.now() - 1000).toISOString(),
    delay: 0,
    settings: '{}',
    image: '[]',
    releaseId: null,
    publishedAt: null,
    intervalInDays: null,
    integration: {
      id: 'int-1',
      providerIdentifier: 'reddit',
      name: 'Reddit Channel',
      organizationId: 'org-1',
      internalId: 'rd-1',
      token: 'enc:v1:token',
    },
    ...overrides,
  });

  it.each([true, false])(
    'saves Post.note on direct success, skips comments when postId is empty, sends fallback webhook ID, and emails only first channel note (%s)',
    async (isFirstNote) => {
      const setPostNote = vi.fn().mockResolvedValue(isFirstNote);
      const inAppNotification = vi.fn().mockResolvedValue(undefined);
      const postComment = vi.fn().mockResolvedValue([]);
      const sendWebhooks = vi.fn().mockResolvedValue(undefined);
      const updatePost = vi.fn().mockResolvedValue(undefined);
      const noteText =
        'Reddit did not return a single post ID for this media post.';

      const tq = `tq-v113-note-${isFirstNote}-${Date.now()}`;
      const worker = await Worker.create({
        connection: testEnv.nativeConnection,
        taskQueue: tq,
        workflowBundle,
        activities: {
          getPost: async (_orgId: string, id: string) => ({
            id,
            state: 'QUEUE',
            publishDate: new Date(Date.now() - 1000).toISOString(),
            intervalInDays: null,
          }),
          getPostsList: async () => [
            basePost(),
            basePost({ id: 'post-comment-1', parentPostId: 'post-root' }),
          ],
          isCommentable: async () => true,
          postSocialPending: async () => [
            {
              id: 'post-root',
              postId: '',
              releaseURL: 'https://www.reddit.com/r/test',
              status: 'success',
              note: noteText,
            },
          ],
          postComment,
          updatePost,
          setPostNote,
          inAppNotification,
          sendWebhooks,
          internalPlugs: async () => [],
          globalPlugs: async () => [],
        },
      });

      await worker.runUntil(async () => {
        const handle = await testEnv.client.workflow.start('postWorkflowV113', {
          workflowId: `post_v113_note_${isFirstNote}_${Date.now()}`,
          taskQueue: tq,
          args: [
            {
              taskQueue: tq,
              postId: 'post-root',
              organizationId: 'org-1',
              postNow: true,
            },
          ],
        });
        await handle.result();
      });

      expect(updatePost).toHaveBeenCalledWith(
        'post-root',
        '',
        'https://www.reddit.com/r/test'
      );
      expect(setPostNote).toHaveBeenCalledWith('post-root', noteText);
      expect(inAppNotification).toHaveBeenCalledWith(
        'org-1',
        'A note about your post on Reddit',
        noteText,
        isFirstNote,
        false,
        'info'
      );
      expect(postComment).not.toHaveBeenCalled();
      expect(sendWebhooks).toHaveBeenCalledWith('post-root', 'org-1', 'int-1');
    },
    30_000
  );

  it('propagates note from resolvePending completed status', async () => {
    const setPostNote = vi.fn().mockResolvedValue(true);
    const inAppNotification = vi.fn().mockResolvedValue(undefined);
    const sendWebhooks = vi.fn().mockResolvedValue(undefined);
    const noteText = 'Published with pending note';
    const tq = `tq-v113-pending-note-${Date.now()}`;

    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: tq,
      workflowBundle,
      activities: {
        getPost: async (_orgId: string, id: string) => ({
          id,
          state: 'QUEUE',
          publishDate: new Date(Date.now() - 1000).toISOString(),
          intervalInDays: null,
        }),
        getPostsList: async () => [basePost()],
        postSocialPending: async () => [
          {
            id: 'post-root',
            postId: '',
            releaseURL: '',
            status: 'pending',
            pendingData: { token: 'opaque' },
          },
        ],
        checkPostStatus: async () => ({
          status: 'completed',
          postId: 'rd-rel-1',
          releaseURL: 'https://www.reddit.com/r/test/comments/1',
          note: noteText,
        }),
        updatePost: async () => {},
        setPostNote,
        inAppNotification,
        sendWebhooks,
        internalPlugs: async () => [],
        globalPlugs: async () => [],
      },
    });

    await worker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('postWorkflowV113', {
        workflowId: `post_v113_pending_note_${Date.now()}`,
        taskQueue: tq,
        args: [
          {
            taskQueue: tq,
            postId: 'post-root',
            organizationId: 'org-1',
            postNow: true,
          },
        ],
      });
      await handle.result();
    });

    expect(setPostNote).toHaveBeenCalledWith('post-root', noteText);
    expect(sendWebhooks).toHaveBeenCalledWith('rd-rel-1', 'org-1', 'int-1');
  }, 30_000);

  it('spawns repeat-post child as postWorkflowV113', async () => {
    const tq = `tq-v113-repeat-${Date.now()}`;
    let calls = 0;
    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: tq,
      workflowBundle,
      activities: {
        getPost: async (_orgId: string, id: string) => ({
          id,
          state: 'QUEUE',
          publishDate: new Date(Date.now() - 1000).toISOString(),
          intervalInDays: 1 / 86400,
        }),
        getPostsList: async () => [basePost({ intervalInDays: 1 / 86400 })],
        postSocialPending: async () => {
          calls++;
          if (calls > 1) {
            throw ApplicationFailure.nonRetryable('stop-repeat', 'bad_body');
          }
          return [
            {
              id: 'post-root',
              postId: 'rel-1',
              releaseURL: 'https://www.reddit.com/r/test/1',
              status: 'success',
            },
          ];
        },
        updatePost: async () => {},
        changeState: async () => {},
        inAppNotification: async () => {},
        sendWebhooks: async () => {},
        internalPlugs: async () => [],
        globalPlugs: async () => [],
      },
    });

    await worker.runUntil(async () => {
      const wfId = `post_v113_repeat_${Date.now()}`;
      const handle = await testEnv.client.workflow.start('postWorkflowV113', {
        workflowId: wfId,
        taskQueue: tq,
        args: [
          {
            taskQueue: tq,
            postId: 'post-root',
            organizationId: 'org-1',
            postNow: true,
          },
        ],
      });
      await handle.result();
      const history = await handle.fetchHistory();
      const childEvent = history.events?.find(
        (e) => e.startChildWorkflowExecutionInitiatedEventAttributes
      );
      expect(
        childEvent?.startChildWorkflowExecutionInitiatedEventAttributes
          ?.workflowType?.name
      ).toBe('postWorkflowV113');
    });
  }, 30_000);

  it('retains custom V112 grafts: browser handoff, collaborator receipts, FB video pending shapes, and anti-republish', async () => {
    // 1. Browser channel handoff
    const browserSchedule = vi.fn().mockResolvedValue(false);
    const browserTq = `tq-v113-browser-${Date.now()}`;
    const browserWorker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: browserTq,
      workflowBundle,
      activities: {
        browserSchedule,
      },
    });
    await browserWorker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('postWorkflowV113', {
        workflowId: `post_v113_browser_${Date.now()}`,
        taskQueue: browserTq,
        args: [
          {
            taskQueue: 'browser',
            postId: 'browser-post-1',
            organizationId: 'org-1',
          },
        ],
      });
      await handle.result();
    });
    expect(browserSchedule).toHaveBeenCalledTimes(1);

    // 2. FB video AI pending + collaborator receipt + failure after upload
    const changeState = vi.fn().mockResolvedValue(undefined);
    const inAppNotification = vi.fn().mockResolvedValue(undefined);
    const postSocialPending = vi.fn().mockResolvedValue([
      {
        id: 'fb-post-1',
        postId: '',
        releaseURL: '',
        status: 'pending',
        submittedImage: '[{"path":"https://cdn.example/v.mp4"}]',
        pendingData: {
          postType: 'video',
          postDbId: 'fb-post-1',
          videoId: 'fb-vid-99',
          releaseURL: 'https://www.facebook.com/reel/fb-vid-99',
          invited: ['123456'],
          madeWithAi: true,
          place: { id: 'loc-1' },
        },
      },
    ]);
    const finalizePost = vi
      .fn()
      .mockRejectedValue(
        ApplicationFailure.nonRetryable(
          'AI label failed',
          'bad_body',
          { outcome: 'unconfirmed' }
        )
      );
    const fbTq = `tq-v113-fb-${Date.now()}`;
    const fbWorker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: fbTq,
      workflowBundle,
      activities: {
        getPost: async (_orgId: string, id: string) => ({
          id,
          state: 'QUEUE',
          publishDate: new Date(Date.now() - 1000).toISOString(),
          intervalInDays: null,
        }),
        getPostsList: async () => [
          {
            ...basePost({
              id: 'fb-post-1',
              settings: JSON.stringify({
                __type: 'facebook',
                made_with_ai: true,
                collaborators: [{ id: '123456', name: 'Partner' }],
              }),
              invitationAttempt: 'att-1',
              integration: {
                id: 'int-fb',
                providerIdentifier: 'facebook',
                name: 'FB Page',
                organizationId: 'org-1',
                internalId: 'page-1',
                token: 'enc:v1:token',
              },
            }),
          },
        ],
        postSocialPending,
        checkPostStatus: async (_integration: unknown, pendingData: any) => ({
          status: 'ready',
          pendingData,
        }),
        finalizePost,
        changeState,
        inAppNotification,
        sendWebhooks: async () => {},
        internalPlugs: async () => [],
        globalPlugs: async () => [],
      },
    });
    await fbWorker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('postWorkflowV113', {
        workflowId: `post_v113_fb_${Date.now()}`,
        taskQueue: fbTq,
        args: [
          {
            taskQueue: fbTq,
            postId: 'fb-post-1',
            organizationId: 'org-1',
            postNow: true,
          },
        ],
      });
      await handle.result();
    });
    expect(postSocialPending).toHaveBeenCalledTimes(1);
    expect(postSocialPending.mock.calls[0][2]).toBe(true);
    expect(finalizePost).toHaveBeenCalledTimes(1);
    expect(finalizePost.mock.calls[0][2]).toBe(true);
    expect(changeState).toHaveBeenCalledWith(
      'fb-post-1',
      'ERROR',
      expect.anything(),
      expect.any(Array),
      expect.objectContaining({
        invitationAttempt: 'att-1',
        facebookVideo: expect.objectContaining({
          releaseId: 'fb-vid-99',
          releaseURL: 'https://www.facebook.com/reel/fb-vid-99',
          invited: ['123456'],
        }),
      })
    );
    expect(inAppNotification).toHaveBeenCalledWith(
      'org-1',
      expect.stringContaining("couldn't confirm"),
      expect.any(String),
      true,
      false,
      'fail'
    );
  }, 30_000);

  it('honors postScheduleChanged signal during waitForPublishDate', async () => {
    let getPostCalls = 0;
    const schedPost = vi.fn().mockResolvedValue([
      {
        id: 'sched-1',
        postId: 'rel-sched-1',
        releaseURL: 'https://example.com/sched-1',
        status: 'success',
      },
    ]);
    const schedTq = `tq-v113-sched-${Date.now()}`;
    const schedWorker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: schedTq,
      workflowBundle,
      activities: {
        getPost: async (_orgId: string, id: string) => {
          getPostCalls++;
          return {
            id,
            state: 'QUEUE',
            publishDate:
              getPostCalls === 1
                ? new Date(Date.now() + 60_000).toISOString()
                : new Date(Date.now() - 500).toISOString(),
            intervalInDays: null,
          };
        },
        getPostsList: async () => [basePost({ id: 'sched-1' })],
        postSocialPending: schedPost,
        updatePost: async () => {},
        inAppNotification: async () => {},
        sendWebhooks: async () => {},
        internalPlugs: async () => [],
        globalPlugs: async () => [],
      },
    });
    await schedWorker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('postWorkflowV113', {
        workflowId: `post_v113_sched_${Date.now()}`,
        taskQueue: schedTq,
        args: [
          {
            taskQueue: schedTq,
            postId: 'sched-1',
            organizationId: 'org-1',
          },
        ],
      });
      await new Promise((r) => setTimeout(r, 150));
      await handle.signal('postScheduleChanged');
      await handle.result();
    });
    expect(getPostCalls).toBeGreaterThanOrEqual(2);
    expect(schedPost).toHaveBeenCalledTimes(1);
  }, 30_000);
});
