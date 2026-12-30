import 'reflect-metadata';
import {
  ActivityFailure,
  ApplicationFailure,
  RetryState,
  TimeoutFailure,
  TimeoutType,
} from '@temporalio/common';
import { afterEach, expect, it, vi } from 'vitest';
import {
  setup,
  published,
  searchFixture,
  storePost,
} from './collaboration-fixture';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';
import {
  BadBody,
  PublishedWithError,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import {
  FacebookProvider,
  type FacebookPendingData,
} from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { postWorkflowV112 } from '@gitroom/orchestrator/workflows/post-workflows/post.workflow.v1.1.2';

const activities = vi.hoisted(() => ({
  getPost: vi.fn(),
  getPostsList: vi.fn(),
  inAppNotification: vi.fn(),
  updatePost: vi.fn(),
  changeState: vi.fn(),
  isCommentable: vi.fn(),
  sendWebhooks: vi.fn(),
  postSocialPending: vi.fn(),
  checkPostStatus: vi.fn(),
  finalizePost: vi.fn(),
  refreshTokenWithCause: vi.fn(),
  postComment: vi.fn(),
  internalPlugs: vi.fn(),
  globalPlugs: vi.fn(),
  patched: vi.fn(),
}));
vi.mock('@temporalio/workflow', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  proxyActivities: () => activities,
  patched: activities.patched,
  setHandler: () => {},
  condition: async () => false,
  sleep: async () => {},
}));
vi.mock('@gitroom/orchestrator/workflows/browser-post.workflow', () => ({
  browserPostWorkflow: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// Run the workflow and receipt activities locally. Temporal scheduling, the
// stored post and platform calls are simulated. Some cases use real providers
// with mocked HTTP to exercise their partial-publication behavior.
function publishing(
  withInvite = true,
  commentDelay?: number,
  providerIdentifier = 'instagram',
  social?: FacebookProvider | InstagramProvider,
  legacyFinalize = false
) {
  const { posts, service, db, graph } = setup({ providerIdentifier });
  const record: any = {
    ...published,
    settings: withInvite
      ? published.settings
      : '{"post_type":"post","collaborators":[]}',
    state: 'QUEUE',
    integrationId: 'channel',
    organizationId: 'workspace',
    integration: {
      id: 'channel',
      organizationId: 'workspace',
      internalId: '891',
      token: providerIdentifier === 'facebook' ? 'page' : 'page___user',
      providerIdentifier,
    },
    publishDate: new Date(Date.now() - 5000),
    group: 'post',
    publishedAt: null,
    releaseId: null,
    releaseURL: null,
    parentPostId: null,
    deletedAt: null,
    browserLocked: false,
    browserWorkflowId: null,
  };
  storePost(db, record);
  const edit = async (invited: boolean, type = 'update', id = 'channel') =>
    posts.createOrUpdatePosts(
      'workspace',
      {
        type,
        tags: [],
        date: record.publishDate.toISOString(),
        posts: [
          {
            integration: { id },
            settings: {
              __type: providerIdentifier,
              post_type: 'post',
              collaborators: invited ? [{ label: '@updated' }] : [],
            },
            value: [
              {
                id: record.id,
                content: 'Revised local caption',
                image: [{ path: '/new.mp4' }],
              },
            ],
          },
        ],
      } as any,
      'WEB',
      false
    );
  const media = { getMediaById: vi.fn() };
  const saved = new PostsService(
    posts,
    null,
    null,
    media as any,
    null,
    null,
    null,
    null,
    null
  );
  const provider = {
    editor: 'normal',
    postPending: vi.fn(),
    checkPostStatus: vi.fn(async (_token: string, pendingData: unknown) => ({
      status: 'ready',
      pendingData,
    })),
    finalizePost: vi.fn(),
  };
  const activity = new PostActivity(
    saved,
    null,
    { getSocialIntegration: () => social ?? provider } as any,
    { decryptTokens: async (value: object) => value } as any,
    null,
    null,
    null,
    null
  );
  activities.patched.mockReturnValue(true);
  activities.postSocialPending
    .mockReset()
    .mockImplementation(activity.postSocialPending.bind(activity));
  activities.checkPostStatus.mockImplementation(
    activity.checkPostStatus.bind(activity)
  );
  activities.finalizePost.mockImplementation(
    async (...args: Parameters<PostActivity['finalizePost']>) => {
      try {
        // The old worker ignores the extra argument, saves the live ID/URL
        // before throwing BadBody and leaves the post queued.
        return legacyFinalize
          ? await activity.finalizePost(args[0], args[1])
          : await activity.finalizePost(...args);
      } catch (error) {
        // Temporal wraps application errors at the activity boundary.
        throw new ActivityFailure(
          'Rejected',
          'finalizePost',
          '001',
          RetryState.NON_RETRYABLE_FAILURE,
          'test',
          error as ApplicationFailure
        );
      }
    }
  );
  activities.getPost.mockImplementation(activity.getPost.bind(activity));
  activities.getPostsList.mockImplementation(
    async (orgId: string, id: string) => {
      const root = await activity.getPostsList(orgId, id);
      return commentDelay === undefined
        ? root
        : [...root, { id: 'comment', delay: commentDelay, content: 'Note' }];
    }
  );
  activities.isCommentable.mockResolvedValue(true);
  activities.updatePost.mockImplementation(activity.updatePost.bind(activity));
  activities.changeState.mockImplementation(
    activity.changeState.bind(activity)
  );
  activities.globalPlugs.mockResolvedValue([]);
  activities.internalPlugs.mockResolvedValue([]);
  const publish = (postNow = false) =>
    postWorkflowV112({
      taskQueue: providerIdentifier,
      postId: published.id,
      organizationId: 'workspace',
      postNow,
    });
  const run = async (
    duringPublish?: () => Promise<unknown>,
    releaseId = published.releaseId,
    postNow = false
  ) => {
    provider.postPending.mockImplementationOnce(async () => {
      await duringPublish?.();
      // This helper publishes a single Instagram post or a Facebook photo.
      const release = {
        postId: releaseId,
        releaseURL:
          providerIdentifier === 'instagram'
            ? published.releaseURL
            : 'https://www.facebook.com/' + releaseId,
      };
      if (providerIdentifier === 'facebook')
        return [{ id: record.id, ...release, status: 'success' }];
      provider.finalizePost.mockResolvedValueOnce({
        status: 'completed',
        ...release,
      });
      return [
        {
          id: record.id,
          postId: '',
          releaseURL: '',
          status: 'pending',
          pendingData: {
            type: 'graph.facebook.com',
            postType: 'single',
            containers: ['123'],
          },
        },
      ];
    });
    return publish(postNow);
  };
  const sent = () => service.sent('workspace', 'channel');
  return {
    run,
    service,
    sent,
    edit,
    graph,
    posts,
    record,
    saved,
    provider,
    publish,
    media,
  };
}

it.each([true, false])(
  'uses the submitted media and invitation selection when details change during publication (invited: %s)',
  async (invited) => {
    const { run, edit, sent } = publishing(invited);
    await run(() => edit(!invited));
    const expected = invited
      ? [
          {
            postId: published.releaseId,
            caption: 'Revised local caption',
            mediaType: 'IMAGE',
            thumbnailUrl: '/holiday.jpg',
          },
        ]
      : [];
    expect((await sent()).rows).toMatchObject(expected);
    await edit(!invited);
    expect((await sent()).rows).toMatchObject(expected);
  }
);

it.each(['schedule', 'date', 'draft-queue', 'channel'])(
  'ignores an old receipt after replacement by %s, even at the same time',
  async (change) => {
    const { run, edit, sent, record, posts } = publishing();
    await run(async () => {
      if (change === 'date') {
        await posts.changeDate(
          'workspace',
          record.id,
          record.publishDate.toISOString(),
          false,
          'schedule'
        );
      } else if (change === 'draft-queue') {
        await posts.changeScheduledState(
          record.id,
          'workspace',
          'DRAFT',
          false
        );
        await posts.changeScheduledState(
          record.id,
          'workspace',
          'QUEUE',
          false
        );
      } else {
        await edit(
          false,
          'schedule',
          change === 'channel' ? 'another' : 'channel'
        );
      }
      await edit(false, 'update', record.integrationId);
    });
    expect(record.state).toBe('QUEUE');
    expect(record.releaseId).toBeNull();
    expect((await sent()).rows).toEqual([]);
    expect(activities.sendWebhooks).not.toHaveBeenCalled();
    expect(activities.inAppNotification).not.toHaveBeenCalled();
  }
);

it('keeps the original publication time through activity retries and ignores an old receipt after a repeat', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const { run, edit, sent } = publishing();
    await edit(true, 'schedule');
    await run();
    const original = await sent();
    expect(original.rows).toMatchObject([{ postId: published.releaseId }]);
    const [receipt] = activities.updatePost.mock.calls;
    vi.setSystemTime(Date.now() + 10000);
    await activities.updatePost(...receipt);
    expect(await sent()).toEqual(original);
    await run(undefined, '222', true);
    await activities.updatePost(...receipt);
    expect((await sent()).rows).toMatchObject([{ postId: '222' }]);
  } finally {
    vi.useRealTimers();
  }
});

it('publishes and notifies once when a submission succeeds after transient failures', async () => {
  const { run, record, sent } = publishing();
  activities.postSocialPending
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'));
  await run();
  expect(record.state).toBe('PUBLISHED');
  expect((await sent()).rows).toMatchObject([{ postId: published.releaseId }]);
  expect(activities.inAppNotification).toHaveBeenCalledOnce();
  expect(activities.sendWebhooks).toHaveBeenCalledOnce();
});

it('keeps an unconfirmed post out of Sent when every attempt fails', async () => {
  const { publish, record, sent } = publishing();
  activities.postSocialPending.mockRejectedValue(new Error('offline'));
  await publish();
  expect(record.state).toBe('ERROR');
  expect((await sent()).rows).toEqual([]);
  expect(activities.inAppNotification).toHaveBeenCalledOnce();
  expect(activities.inAppNotification.mock.calls[0][1]).toMatch(
    /couldn't confirm/
  );
  expect(activities.sendWebhooks).not.toHaveBeenCalled();
});

function badBody() {
  return new ActivityFailure(
    'Rejected',
    'postComment',
    '001',
    RetryState.NON_RETRYABLE_FAILURE,
    'test',
    new ApplicationFailure('1772107', 'bad_body', true)
  );
}

it('keeps a confirmed main post in the list, search and detail when a delayed comment fails', async () => {
  const { run, record, sent, edit, graph, service } = publishing(true, 10);
  activities.postComment.mockRejectedValueOnce(badBody());
  await run();
  expect(record.state).toBe('ERROR');
  expect(record.error).toContain('bad_body');
  expect((await sent()).rows).toMatchObject([{ postId: published.releaseId }]);
  await edit(false);
  const list = await sent();
  expect(list.rows).toMatchObject([
    {
      postId: published.releaseId,
      caption: 'Revised local caption',
      mediaType: 'IMAGE',
    },
  ]);
  await expect(
    service.sent('workspace', 'channel', undefined, { keywords: 'revised' })
  ).resolves.toEqual(list);
  expect(graph).not.toHaveBeenCalled();
  graph.mockResolvedValueOnce(
    Response.json({ data: [{ username: 'mira', invite_status: 'Accepted' }] })
  );
  await expect(
    service.sentDetail('workspace', 'channel', published.releaseId)
  ).resolves.toMatchObject({
    collaborators: [{ counterpartyName: 'mira', status: 'Accepted' }],
  });
});

it.each(['main post', 'delayed comment'])(
  'keeps a replacement queued if the old %s fails after rescheduling',
  async (part) => {
    const { run, edit, record, sent } = publishing(true, 10);
    const fail = async () => {
      await edit(false, 'schedule');
      throw badBody();
    };
    if (part === 'delayed comment')
      activities.postComment.mockImplementationOnce(fail);
    await run(part === 'main post' ? fail : undefined);
    expect(record.state).toBe('QUEUE');
    expect(record.releaseId).toBeNull();
    expect((await sent()).rows).toEqual([]);
  }
);

it('never lists a failed root just because its editable settings contain invitations', async () => {
  const { run, record, edit, service, sent, graph } = publishing();
  await run(async () => {
    throw badBody();
  });
  expect(record.state).toBe('ERROR');
  await edit(true);
  expect((await sent()).rows).toEqual([]);
  await expect(
    service.sentDetail('workspace', 'channel', published.releaseId)
  ).rejects.toMatchObject({ status: 404 });
  expect(graph).not.toHaveBeenCalled();
});

it.each(['time', 'channel', 'release'])(
  'excludes an errored root with a receipt for another %s',
  async (mismatch) => {
    const { run, record, service, sent, graph } = publishing(true, 0);
    activities.postComment.mockRejectedValueOnce(badBody());
    await run();
    expect((await sent()).rows).toMatchObject([
      { postId: published.releaseId },
    ]);
    if (mismatch === 'time')
      record.publishedAt = new Date(record.publishedAt.getTime() + 1);
    if (mismatch === 'release') record.releaseId = '777';
    if (mismatch === 'channel') {
      const settings = JSON.parse(record.settings);
      settings.__sentInvitation.integrationId = 'other';
      record.settings = JSON.stringify(settings);
    }
    expect((await sent()).rows).toEqual([]);
    await expect(
      service.sentDetail('workspace', 'channel', record.releaseId)
    ).rejects.toMatchObject({ status: 404 });
    expect(graph).not.toHaveBeenCalled();
  }
);

it('keeps the three-argument receipt contract on pre-patch histories', async () => {
  const { run, sent } = publishing();
  activities.patched.mockReturnValue(false);
  await run();
  expect(activities.updatePost).toHaveBeenCalledWith(
    published.id,
    published.releaseId,
    published.releaseURL
  );
  expect((await sent()).rows).toMatchObject([{ postId: published.releaseId }]);
});

it.each([
  ['instagram', true],
  ['facebook', false],
] as const)(
  'keeps the %s receipt when returning to draft and retires it on a new schedule',
  async (channel, invited) => {
    const { run, saved, sent } = publishing(invited, undefined, channel);
    await run();
    const read = async () =>
      (
        await saved.getPostsRecursively(published.id, true, 'workspace', true)
      )[0];
    const original = await read();
    expect(original).toMatchObject({
      state: 'PUBLISHED',
      releaseId: published.releaseId,
      publishedAt: expect.any(Date),
      releaseURL: expect.stringMatching(/^https:/),
    });
    const { releaseId, releaseURL, publishedAt } = original;
    await saved.changePostStatus('workspace', published.id, 'draft');
    expect(await read()).toMatchObject({
      state: 'DRAFT',
      releaseId,
      releaseURL,
      publishedAt,
    });
    expect((await sent()).rows).toEqual([]);
    await saved.changePostStatus('workspace', published.id, 'schedule');
    expect(await read()).toMatchObject({
      state: 'QUEUE',
      releaseId: null,
      releaseURL: null,
      publishedAt: null,
    });
  }
);

it('returns only editable settings when moving and loading a calendar post', async () => {
  const { saved, run, sent } = publishing();
  const date = new Date(Date.now() - 1000).toISOString();
  const queued = await saved.changeDate('workspace', published.id, date);
  await run();
  const moved = await saved.changeDate(
    'workspace',
    published.id,
    date,
    'update'
  );
  const calendar = await saved.getPostsMinified('workspace', {
    startDate: date,
    endDate: date,
    customer: '',
  });
  for (const row of [queued, moved, calendar.p[0]])
    expect(JSON.parse(row.settings)).toEqual(JSON.parse(published.settings));
  expect((await sent()).rows).toMatchObject([{ postId: published.releaseId }]);
});

it('keeps a due root eligible when its display date changes without rescheduling', async () => {
  const { run, sent, posts } = publishing();
  await run(() =>
    posts.changeDate(
      'workspace',
      published.id,
      new Date(Date.now() + 3600000).toISOString(),
      false,
      'update'
    )
  );
  expect((await sent()).rows).toMatchObject([{ postId: published.releaseId }]);
});

function facebookVideo(legacyFinalize = false) {
  const publication = publishing(
    true,
    undefined,
    'facebook',
    new FacebookProvider(),
    legacyFinalize
  );
  const { record, media } = publication;
  record.integration.internalId = 'page';
  record.settings = JSON.stringify({
    post_type: 'video',
    collaborators: [
      { id: '42', name: 'Winter' },
      { id: '43', name: 'Spring' },
    ],
    location: { id: '44' },
  });
  record.image = '[{"id":"clip","path":"https://media.test/raw.mov"}]';
  media.getMediaById.mockResolvedValue({
    status: 'ready',
    path: 'https://media.test/converted.mp4',
  });
  return publication;
}

it('keeps invitations sent on a public video when setting the Page location fails', async () => {
  const { record, publish, edit, service, sent, graph } = facebookVideo();
  graph
    .mockResolvedValueOnce(Response.json({ id: '111' }))
    .mockResolvedValueOnce(Response.json({ collaborator_id: '42' }))
    .mockResolvedValueOnce(Response.json({ collaborator_id: '43' }))
    .mockResolvedValueOnce(Response.json({ post_id: 'page_111' }))
    .mockImplementationOnce(async () => {
      await edit(false);
      return Response.json(
        { error: { code: 100, message: 'Invalid place parameter' } },
        { status: 400 }
      );
    });
  await publish();
  expect(record).toMatchObject({ state: 'ERROR', releaseId: '111' });
  expect((await sent()).rows).toMatchObject([
    {
      postId: '111',
      caption: 'Revised local caption',
      mediaType: 'VIDEO',
      videoUrl: 'https://media.test/converted.mp4',
    },
  ]);
  await edit(false);
  await expect(
    service.sentDetail('workspace', 'channel', '111')
  ).resolves.toEqual({
    queryable: false,
    collaborators: [
      { counterpartyName: 'Winter', facebookPageId: '42', status: null },
      { counterpartyName: 'Spring', facebookPageId: '43', status: null },
    ],
  });
  expect(graph).toHaveBeenCalledTimes(5);
  expect(activities.sendWebhooks).not.toHaveBeenCalled();
});

function permissionsError() {
  return Response.json(
    { error: { code: 200, message: 'Permissions error (#200)' } },
    { status: 403 }
  );
}

it.each(['success', 'partial'])(
  'filters public videos by upload time when invitations finish after midnight (%s)',
  async (outcome) => {
    const publishedAt = '2026-12-11T23:59:58.700Z';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime('2026-12-11T23:58:00.000Z');
    const { publish, graph, record, service } = facebookVideo();
    graph
      .mockImplementationOnce(async () => {
        vi.setSystemTime(publishedAt);
        return Response.json({ id: '111' });
      })
      .mockImplementationOnce(async () => {
        vi.setSystemTime('2026-12-12T00:00:20.000Z');
        return Response.json({ collaborator_id: '42' });
      })
      .mockResolvedValueOnce(
        outcome === 'success'
          ? Response.json({ collaborator_id: '43' })
          : permissionsError()
      )
      .mockResolvedValueOnce(Response.json({ post_id: 'page_111' }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    await publish();
    expect(record.state).toBe(outcome === 'success' ? 'PUBLISHED' : 'ERROR');
    const beforeMidnight = await service.sent(
      'workspace',
      'channel',
      undefined,
      {
        endDate: '2026-12-11T23:59:59.999Z',
      }
    );
    expect(beforeMidnight.rows).toMatchObject([{ postId: '111', publishedAt }]);
  }
);

it.each(['rejected', 'legacy finalize', 'refresh failed'])(
  'records only the delivered invitation if the next one fails (%s)',
  async (scenario) => {
    const { publish, record, graph, sent, service } = facebookVideo(
      scenario === 'legacy finalize'
    );
    activities.refreshTokenWithCause.mockResolvedValue(false);
    graph
      .mockResolvedValueOnce(Response.json({ id: '111' }))
      .mockResolvedValueOnce(Response.json({ collaborator_id: '42' }))
      .mockResolvedValueOnce(
        scenario === 'refresh failed'
          ? Response.json(
              {
                error: { code: 190, message: 'Error validating access token' },
              },
              { status: 400 }
            )
          : permissionsError()
      );
    await publish();
    expect(record).toMatchObject({
      state: 'ERROR',
      releaseId: '111',
      releaseURL: 'https://www.facebook.com/reel/111',
    });
    expect((await sent()).rows).toMatchObject([{ postId: '111' }]);
    await expect(
      service.sentDetail('workspace', 'channel', '111')
    ).resolves.toEqual({
      queryable: false,
      collaborators: [
        { counterpartyName: 'Winter', facebookPageId: '42', status: null },
      ],
    });
    expect(graph).toHaveBeenCalledTimes(3);
    expect(activities.inAppNotification).toHaveBeenCalledOnce();
  }
);

it('settles a legacy failure with no delivered invitation and ignores it after rescheduling', async () => {
  const { publish, saved, record, graph, sent } = facebookVideo(true);
  graph
    .mockResolvedValueOnce(Response.json({ id: '111' }))
    .mockResolvedValueOnce(permissionsError());
  await publish();
  expect(record).toMatchObject({ state: 'ERROR', releaseId: '111' });
  expect((await sent()).rows).toEqual([]);
  const [failure] = activities.changeState.mock.calls;
  await saved.changeDate(
    'workspace',
    record.id,
    record.publishDate.toISOString()
  );
  await saved.updateResolvedRelease(
    record.id,
    'workspace',
    '111',
    'https://www.facebook.com/reel/111'
  );
  await activities.changeState(...failure);
  expect(record.state).toBe('QUEUE');
  expect((await sent()).rows).toEqual([]);
});

it.each(['rejected', 'legacy finalize', 'timeout', 'unconfirmed'])(
  'lists only the last completed Story video when publishing the next video fails (%s)',
  async (scenario) => {
    const { publish, provider, record, sent, service } = publishing(
      true,
      undefined,
      'facebook',
      undefined,
      scenario === 'legacy finalize'
    );
    record.settings = JSON.stringify({
      post_type: 'story',
      collaborators: [
        { id: '42', name: 'Winter' },
        { id: '43', name: 'Spring' },
      ],
    });
    record.image = JSON.stringify([
      { path: 'https://media.test/live.mp4' },
      { path: 'https://media.test/unfinished.mp4' },
    ]);
    const pendingData = {
      postType: 'story',
      postDbId: record.id,
      publishedCount: 1,
      lastPostId: '123_111',
      collaborators: ['42', '43'],
      items: [
        { kind: 'video', mediaId: '11', invited: ['42', '43'] },
        { kind: 'video', mediaId: '12', invited: ['42'] },
      ],
    } satisfies FacebookPendingData;
    // Uploading only creates media IDs. A later finalize step reports the
    // published Story and progress on the next video.
    provider.postPending.mockResolvedValueOnce([
      {
        id: record.id,
        postId: '',
        releaseURL: '',
        status: 'pending',
        pendingData: {
          ...pendingData,
          publishedCount: 0,
          lastPostId: '',
          items: pendingData.items.map(({ kind, mediaId }) => ({
            kind,
            mediaId,
          })),
        },
      },
    ]);
    provider.finalizePost.mockResolvedValueOnce({
      status: 'pending',
      pendingData,
    });
    provider.finalizePost.mockRejectedValueOnce(
      scenario === 'timeout'
        ? new TimeoutFailure('Timed out', 'entered', TimeoutType.HEARTBEAT)
        : scenario === 'unconfirmed'
        ? new BadBody('facebook', '{}', '{}', 'Unknown result', 'unconfirmed')
        : new PublishedWithError(
            'facebook',
            record.id,
            '123_111',
            'https://www.facebook.com/stories/123_111'
          )
    );
    await publish();
    expect(record).toMatchObject({
      state: 'ERROR',
      releaseId: '123_111',
      releaseURL: 'https://www.facebook.com/stories/123_111',
    });
    expect((await sent()).rows).toMatchObject([
      {
        postId: '123_111',
        mediaType: 'STORY',
        videoUrl: 'https://media.test/live.mp4',
      },
    ]);
    await expect(
      service.sentDetail('workspace', 'channel', '123_111')
    ).resolves.toEqual({
      queryable: false,
      collaborators: [
        { counterpartyName: 'Winter', facebookPageId: '42', status: null },
        { counterpartyName: 'Spring', facebookPageId: '43', status: null },
      ],
    });
  }
);

it('shows the failed Facebook invitation on the calendar without losing the published video', async () => {
  const { publish, record, posts, graph } = publishing(
    true,
    undefined,
    'facebook',
    new FacebookProvider()
  );
  record.settings = '{"post_type":"video","collaborators":[{"id":"42"}]}';
  record.image = '[{"path":"https://media.test/video.mp4"}]';
  record.tags = [];
  graph
    .mockResolvedValueOnce(Response.json({ id: '111' }))
    .mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: 100,
            message: 'Param target_id is not a valid page ID',
            fbtrace_id: 'not-for-display',
          },
        },
        { status: 400 }
      )
    );

  await publish();
  const [card] = await posts.getPosts('workspace', {
    startDate: record.publishDate.toISOString(),
    endDate: record.publishDate.toISOString(),
  } as any);
  expect(card).toMatchObject({
    state: 'ERROR',
    releaseURL: 'https://www.facebook.com/reel/111',
    error: expect.stringMatching(
      /published the video.*collaborator Page ID \(42\)/i
    ),
  });
  expect(card.error).not.toContain('not-for-display');
  expect(graph).toHaveBeenCalledTimes(2);
});

it.each(['current', 'rescheduled', 'replaced', 'repeat'])(
  'preserves only the matching Facebook receipt after a failed follow-up (%s)',
  async (scenario) => {
    const { publish, saved, record, sent, graph } = publishing(
      true,
      undefined,
      'facebook',
      new FacebookProvider()
    );
    record.settings = '{"post_type":"video","collaborators":[{"id":"42"}]}';
    record.image = '[{"path":"https://media.test/video.mp4"}]';
    const repeat = scenario === 'repeat';
    const succeed = async (id: string, postNow = false) => {
      graph
        .mockResolvedValueOnce(Response.json({ id }))
        .mockResolvedValueOnce(Response.json({ collaborator_id: '42' }));
      await publish(postNow);
    };
    if (repeat) await succeed('100');
    graph
      .mockResolvedValueOnce(Response.json({ id: '111' }))
      .mockImplementationOnce(async () => {
        if (scenario === 'rescheduled' || scenario === 'replaced')
          await saved.changeDate(
            'workspace',
            record.id,
            record.publishDate.toISOString()
          );
        if (scenario === 'replaced' || repeat) await succeed('222', repeat);
        return permissionsError();
      });
    await publish(repeat);
    if (scenario === 'current') {
      expect(record).toMatchObject({
        state: 'ERROR',
        releaseId: '111',
        releaseURL: 'https://www.facebook.com/reel/111',
      });
      expect((await sent()).rows).toEqual([]);
      return;
    }
    if (scenario === 'rescheduled') {
      expect(record).toMatchObject({
        state: 'QUEUE',
        releaseId: null,
        releaseURL: null,
      });
      await succeed('222');
    }
    expect(record).toMatchObject({
      state: 'PUBLISHED',
      releaseId: '222',
      releaseURL: 'https://www.facebook.com/reel/222',
    });
    expect((await sent()).rows).toMatchObject([{ postId: '222' }]);
  }
);

it('shows the video actually submitted to Instagram after conversion and a subsequent edit', async () => {
  const { publish, record, media, edit, sent, graph } = publishing(
    true,
    undefined,
    'instagram',
    new InstagramProvider()
  );
  record.image = '[{"id":"clip","path":"https://media.test/raw.mov"}]';
  const converted = 'https://media.test/normalized.mp4';
  media.getMediaById.mockResolvedValue({ status: 'ready', path: converted });
  graph
    .mockImplementationOnce(async () => {
      await edit(false);
      return Response.json({ id: '123' });
    })
    .mockResolvedValueOnce(Response.json({ status_code: 'FINISHED' }))
    .mockResolvedValueOnce(Response.json({ id: '222' }))
    .mockResolvedValueOnce(
      Response.json({ permalink: 'https://www.instagram.com/reel/222/' })
    );
  await publish();
  const upload = new URL(String(graph.mock.calls[0][0]));
  expect(upload.searchParams.get('video_url')).toBe(converted);
  expect((await sent()).rows).toMatchObject([
    {
      postId: '222',
      caption: 'Revised local caption',
      mediaType: 'REEL',
      videoUrl: converted,
    },
  ]);
});

it('rejects the previous publication even if attachments on the new schedule were subsequently edited', async () => {
  const { run, record, posts, saved, sent } = publishing();
  await run(async () => {
    await posts.changeDate(
      'workspace',
      record.id,
      new Date(Date.now() + 3600000).toISOString(),
      false,
      'schedule'
    );
    const [editable] = await saved.getPostsRecursively(
      record.id,
      true,
      'workspace',
      true
    );
    await posts.updateUnpublishedPost(
      'workspace',
      editable,
      { ...JSON.parse(editable.settings), __type: 'instagram' },
      [{ path: '/new.jpg' }]
    );
  });
  expect(JSON.parse(record.image)).toEqual([{ path: '/new.jpg' }]);
  expect(record.state).toBe('QUEUE');
  expect((await sent()).rows).toEqual([]);
});

it('finds the listed release beyond a full batch of stale receipts with the same platform id', async () => {
  const { run, record } = publishing(true, 0);
  activities.postComment.mockRejectedValueOnce(badBody());
  await run();
  const { service, query, graph } = setup();
  query.mockImplementation(
    searchFixture([
      { ...published, state: 'PUBLISHED', publishedAt: record.publishedAt },
      ...Array.from({ length: 105 }, (_, index) => ({
        ...record,
        id: 'stale-' + index,
        publishedAt: new Date(record.publishedAt.getTime() + 1000),
      })),
    ])
  );
  const list = await service.sent('workspace', 'channel');
  expect(list.rows).toMatchObject([{ postId: published.releaseId }]);
  await expect(
    service.sent('workspace', 'channel', undefined, { keywords: 'winter' })
  ).resolves.toEqual(list);
  expect(graph).not.toHaveBeenCalled();
  graph.mockResolvedValueOnce(
    Response.json({ data: [{ username: 'mira', invite_status: 'Accepted' }] })
  );
  await expect(
    service.sentDetail('workspace', 'channel', published.releaseId)
  ).resolves.toMatchObject({
    collaborators: [{ counterpartyName: 'mira', status: 'Accepted' }],
  });
  expect(graph).toHaveBeenCalledOnce();
});
