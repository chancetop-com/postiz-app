import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { ValidationPipe } from '@nestjs/common';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { GetPostsDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.dto';
import { UpdatePostDateDto } from '@gitroom/nestjs-libraries/dtos/posts/update.post.date.dto';

describe('PostActivity V113 routing and Post.note lifecycle', () => {
  it('routes non-browser missing posts to postWorkflowV113, keeps browserPostWorkflow, syncs pending ops, and delegates setPostNote', async () => {
    const signalWithStart = vi.fn().mockResolvedValue({});
    const syncPendingOperations = vi.fn().mockResolvedValue(undefined);
    const setNote = vi.fn().mockResolvedValue(true);
    const activity = new PostActivity(
      {
        searchForMissingThreeHoursPosts: async () => [
          {
            id: 'ordinary-1',
            organizationId: 'org-1',
            browserWorkflowId: null,
            integration: { providerIdentifier: 'x' },
          },
          {
            id: 'browser-1',
            organizationId: 'org-1',
            browserWorkflowId: 'bwf-1',
            integration: { providerIdentifier: 'browser-tiktok' },
          },
        ],
        getPostState: async (id: string) => ({
          state: 'QUEUE',
          browserWorkflowId: id === 'browser-1' ? 'bwf-1' : null,
        }),
        setNote,
      } as never,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      {
        client: { getRawClient: () => ({ workflow: { signalWithStart } }) },
      } as never,
      undefined!,
      { syncPendingOperations } as never
    );

    await activity.searchForMissingThreeHoursPosts();
    expect(syncPendingOperations).toHaveBeenCalledTimes(1);
    expect(signalWithStart).toHaveBeenCalledWith(
      'postWorkflowV113',
      expect.objectContaining({
        workflowId: 'post_ordinary-1',
        workflowIdConflictPolicy: 'USE_EXISTING',
      })
    );
    expect(signalWithStart).toHaveBeenCalledWith(
      'browserPostWorkflow',
      expect.objectContaining({
        workflowId: 'bwf-1',
        workflowIdConflictPolicy: 'USE_EXISTING',
      })
    );
    expect(await (activity as any).setPostNote('post-1', 'Heads up')).toBe(
      true
    );
    expect(setNote).toHaveBeenCalledWith('post-1', 'Heads up');
  });

  it('PostsService.setNote checks channelHasOtherNote before saving', async () => {
    const order: string[] = [];
    const repoMock = {
      channelHasOtherNote: vi.fn(async () => {
        order.push('check');
        return false;
      }),
      setNote: vi.fn(async () => {
        order.push('save');
        return { id: 'post-1' };
      }),
    };
    const svc = new PostsService(
      repoMock as never,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!
    );
    expect(await (svc as any).setNote('post-1', 'first')).toBe(true);
    expect(order).toEqual(['check', 'save']);
    repoMock.channelHasOtherNote.mockResolvedValueOnce(true);
    expect(await (svc as any).setNote('post-2', 'second')).toBe(false);
  });

  it('PostsService.startWorkflow and changeDate route ordinary workflows to postWorkflowV113 with USE_EXISTING', async () => {
    const start = vi.fn().mockResolvedValue({});
    const signalWithStart = vi.fn().mockResolvedValue({});
    const svc = new PostsService(
      {
        getPostById: vi.fn().mockResolvedValue({
          id: 'p-1',
          state: 'QUEUE',
          integrationId: 'int-1',
          integration: { providerIdentifier: 'x' },
        }),
        changeDate: vi.fn().mockResolvedValue({
          post: { id: 'p-1', state: 'QUEUE', browserWorkflowId: null },
          startWorkflow: true,
        }),
      } as never,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      {
        client: {
          getRawClient: () => ({
            workflow: {
              list: () => (async function* () {})(),
              start,
              signalWithStart,
            },
          }),
        },
      } as never,
      undefined!,
      undefined!
    );

    await svc.startWorkflow('x', 'p-1', 'org-1', 'QUEUE');
    expect(start).toHaveBeenCalledWith(
      'postWorkflowV113',
      expect.objectContaining({
        workflowId: 'post_p-1',
        workflowIdConflictPolicy: 'TERMINATE_EXISTING',
      })
    );

    await svc.changeDate(
      'org-1',
      'p-1',
      new Date(Date.now() + 86_400_000).toISOString(),
      'update'
    );
    expect(signalWithStart).toHaveBeenCalledWith(
      'postWorkflowV113',
      expect.objectContaining({
        workflowId: 'post_p-1',
        signal: 'postScheduleChanged',
        workflowIdConflictPolicy: 'USE_EXISTING',
      })
    );
  });

  it('PostsRepository clears Post.note strictly on receipt-clearing paths and leaves BrowserPostOccurrence.note untouched', async () => {
    const writes: Array<{ op: string; data: any }> = [];
    const findManySelects: any[] = [];
    const fakeTx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      post: {
        findUnique: vi.fn(async ({ where }: any) => ({
          id: where.id,
          organizationId: 'org-1',
          integrationId: 'int-1',
          group: 'grp-1',
          state: 'PUBLISHED',
          publishDate: new Date(Date.now() + 86_400_000),
          settings: '{}',
          releaseId: 'rel-1',
          releaseURL: 'https://example.test/1',
          publishedAt: new Date('2026-12-01T00:00:00Z'),
          note: 'old note',
          browserWorkflowId: null,
          browserImmediate: false,
          integration: { providerIdentifier: 'reddit' },
        })),
        findUniqueOrThrow: vi.fn(async ({ where }: any) => ({
          id: where.id,
          organizationId: 'org-1',
          integrationId: 'int-1',
          state: 'PUBLISHED',
          publishDate: new Date(Date.now() + 86_400_000),
          settings: '{}',
          note: 'old note',
          integration: { providerIdentifier: 'reddit' },
        })),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn(async (args: any) => {
          findManySelects.push(args.select);
          return [];
        }),
        update: vi.fn(async (args: any) => {
          writes.push({ op: 'update', data: args.data });
          return { id: args.where.id, ...args.data };
        }),
        upsert: vi.fn(async (args: any) => {
          writes.push({ op: 'upsert', data: args.update });
          return { id: 'p-1', ...args.update };
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      tagsPosts: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      tags: { findMany: vi.fn().mockResolvedValue([]) },
      integration: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const db = {
      model: {
        $transaction: (fn: any) => fn(fakeTx),
        post: fakeTx.post,
      },
    };
    const repo = new PostsRepository(
      db as never,
      db as never,
      db as never,
      db as never,
      db as never,
      db as never,
      db as never
    );

    const futureIso = new Date(Date.now() + 172_800_000).toISOString();
    await repo.changeDate('org-1', 'p-1', futureIso, false, 'update');
    expect(writes.at(-1)?.data).not.toHaveProperty('note');

    await repo.changeDate('org-1', 'p-1', futureIso, false, 'schedule');
    expect(writes.at(-1)?.data).toMatchObject({ note: null });

    await repo.changeScheduledState('p-1', 'org-1', 'DRAFT', false);
    expect(writes.at(-1)?.data).not.toHaveProperty('note');

    await repo.changeScheduledState('p-1', 'org-1', 'QUEUE', false);
    expect(writes.at(-1)?.data).toMatchObject({ note: null });

    for (const [type, shouldClear] of [
      ['update', false],
      ['draft', false],
      ['schedule', true],
      ['now', true],
    ] as const) {
      await repo.createOrUpdatePosts(
        'org-1',
        {
          type,
          date: futureIso,
          order: '',
          shortLink: false,
          tags: [],
          posts: [
            {
              group: 'grp-1',
              integration: { id: 'int-1' },
              settings: { __type: 'reddit' } as any,
              value: [{ id: 'p-1', content: type, delay: 0, image: [] }],
            },
          ],
        },
        'WEB',
        true
      );
      if (shouldClear) {
        expect(writes.at(-1)?.data).toMatchObject({ note: null });
      } else {
        expect(writes.at(-1)?.data).not.toHaveProperty('note');
      }
    }

    await repo.getPosts('org-1', {
      startDate: '2026-12-01T00:00:00.000Z',
      endDate: '2026-12-31T00:00:00.000Z',
      customer: '',
    });
    expect(findManySelects.at(-1)).toMatchObject({ note: true });
    expect(findManySelects.at(-1)).not.toHaveProperty('image');
    expect(findManySelects.at(-1).browserOccurrences.select).not.toHaveProperty(
      'note'
    );

    await (repo as any).getPosts(
      'org-1',
      {
        startDate: '2026-12-01T00:00:00.000Z',
        endDate: '2026-12-31T00:00:00.000Z',
        customer: '',
      },
      true
    );
    expect(findManySelects.at(-1)).toMatchObject({ note: true, image: true });

    await repo.getPostByForWebhookId('p-1', 'int-1');
    expect(findManySelects.at(-1)).toMatchObject({ note: true });
  });
});

describe('S-F-8: GetPostsDto and PostsService.getPostsPage', () => {
  const pipe = new ValidationPipe({ transform: true });
  const baseQuery = {
    startDate: '2026-12-01T00:00:00.000Z',
    endDate: '2026-12-31T00:00:00.000Z',
  };

  it('validates page as a non-negative integer and parses includeAttachments strictly', async () => {
    const omitted = await pipe.transform(baseQuery, {
      type: 'query',
      metatype: GetPostsDto,
    });
    expect(omitted.page).toBeUndefined();
    expect(omitted.includeAttachments).toBeUndefined();

    const valid = await pipe.transform(
      { ...baseQuery, page: '2', includeAttachments: 'true' },
      { type: 'query', metatype: GetPostsDto }
    );
    expect(valid.page).toBe(2);
    expect(valid.includeAttachments).toBe(true);

    const validZero = await pipe.transform(
      { ...baseQuery, page: '0', includeAttachments: 'false' },
      { type: 'query', metatype: GetPostsDto }
    );
    expect(validZero.page).toBe(0);
    expect(validZero.includeAttachments).toBe(false);

    for (const badPage of ['-1', '1.5', '1abc', 'abc', '', 1.5, -2]) {
      await expect(
        pipe.transform(
          { ...baseQuery, page: badPage },
          { type: 'query', metatype: GetPostsDto }
        )
      ).rejects.toThrow();
    }

    await expect(
      pipe.transform(
        { ...baseQuery, includeAttachments: 'yes' },
        { type: 'query', metatype: GetPostsDto }
      )
    ).rejects.toThrow();
  });

  it('pages deterministically, strips raw image, whitelists attachments, survives malformed JSON, and strips internal settings keys', async () => {
    const rows = [
      {
        id: 'p-b',
        publishDate: new Date('2026-12-05T10:00:00.000Z'),
        note: 'note b',
        settings: JSON.stringify({
          __sentInvitation: { secret: 'hide-me' },
          __invitationAttempt: 'att-1',
          title: 'ok',
        }),
        image: JSON.stringify([
          {
            id: 'm-1',
            path: 'https://cdn.example/a.png',
            alt: 'alt text',
            thumbnail: 'https://cdn.example/t.png',
            thumbnailTimestamp: 0,
            internalBucketKey: 'MUST_NOT_LEAK',
          },
          { alt: 'no path skipped' },
        ]),
        integration: { providerIdentifier: 'reddit' },
      },
      {
        id: 'p-a',
        publishDate: new Date('2026-12-05T10:00:00.000Z'),
        note: null,
        settings: '{}',
        image: '{malformed-json',
        integration: { providerIdentifier: 'x' },
      },
      {
        id: 'p-c',
        publishDate: new Date('2026-12-06T10:00:00.000Z'),
        note: null,
        settings: '{}',
        image: JSON.stringify({ notAnArray: true }),
        integration: { providerIdentifier: 'x' },
      },
    ];
    const getPosts = vi.fn().mockResolvedValue(rows);
    const svc = new PostsService(
      { getPosts } as never,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!
    );

    // Dashboard default remains includeAttachments = false
    await svc.getPosts('org-1', baseQuery as any);
    expect(getPosts).toHaveBeenLastCalledWith('org-1', baseQuery);

    // Omitted page returns full list with hasMore: false and projects whitelisted attachments
    const full = await (svc as any).getPostsPage(
      'org-1',
      { ...baseQuery, includeAttachments: true },
      2
    );
    expect(getPosts).toHaveBeenLastCalledWith(
      'org-1',
      { ...baseQuery, includeAttachments: true },
      true
    );
    expect(full.total).toBe(3);
    expect(full.hasMore).toBe(false);
    expect(full.posts[0]).not.toHaveProperty('image');
    expect(full.posts[0].note).toBe('note b');
    expect(JSON.parse(full.posts[0].settings)).toEqual({ title: 'ok' });
    expect(full.posts[0].attachments).toEqual([
      {
        id: 'm-1',
        path: 'https://cdn.example/a.png',
        alt: 'alt text',
        thumbnail: 'https://cdn.example/t.png',
        thumbnailTimestamp: 0,
      },
    ]);
    expect(full.posts[1].attachments).toEqual([]);
    expect(full.posts[2].attachments).toEqual([]);

    // Paged call sorts by publishDate then id and slices pageSize
    const page0 = await (svc as any).getPostsPage(
      'org-1',
      { ...baseQuery, page: 0, includeAttachments: false },
      2
    );
    expect(page0.posts.map((p: any) => p.id)).toEqual(['p-a', 'p-b']);
    expect(page0).toMatchObject({ total: 3, page: 0, limit: 2, hasMore: true });

    const page1 = await (svc as any).getPostsPage(
      'org-1',
      { ...baseQuery, page: 1, includeAttachments: false },
      2
    );
    expect(page1.posts.map((p: any) => p.id)).toEqual(['p-c']);
    expect(page1).toMatchObject({ total: 3, page: 1, limit: 2, hasMore: false });
  });
});

describe('S-F-7: UpdatePostDateDto, PostsService.updatePostDate, PublicIntegrationsController, and S-V7', () => {
  const pipe = new ValidationPipe({ transform: true });

  it('validates UpdatePostDateDto and enforces timezone/future rules while forwarding assertScheduleAllowed and actor to changeDate', async () => {
    const valid = await pipe.transform(
      { date: '2027-06-15T10:00:00', timezone: 'America/New_York' },
      { type: 'body', metatype: UpdatePostDateDto }
    );
    expect(valid.date).toBe('2027-06-15T10:00:00');
    expect(valid.timezone).toBe('America/New_York');

    await expect(
      pipe.transform(
        { date: '2027-06-15T10:00:00', timezone: 'Mars/Phobos' },
        { type: 'body', metatype: UpdatePostDateDto }
      )
    ).rejects.toThrow();

    const changeDate = vi.fn().mockResolvedValue({});
    const rootPost = {
      id: 'post-root',
      parentPostId: null,
      state: 'QUEUE',
      organizationId: 'org-1',
      integrationId: 'int-browser',
      integration: { providerIdentifier: 'browser-tiktok', id: 'int-browser' },
    };
    const svc = new PostsService(
      {} as never,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!,
      undefined!
    );
    vi.spyOn(svc, 'getPostsRecursively').mockResolvedValue([rootPost] as any);
    vi.spyOn(svc, 'changeDate').mockImplementation(changeDate);

    // Offset forbidden when timezone is passed
    await expect(
      (svc as any).updatePostDate(
        'org-1',
        'post-root',
        '2027-06-15T10:00:00Z',
        'America/New_York'
      )
    ).rejects.toThrow(/without an offset/);

    // Past date rejected
    await expect(
      (svc as any).updatePostDate('org-1', 'post-root', '2020-01-01T00:00:00Z')
    ).rejects.toThrow(/already passed/);

    // Valid local time in America/New_York (EDT = UTC-4 in June) forwards assertScheduleAllowed & user
    const assertScheduleAllowed = vi.fn().mockResolvedValue(undefined);
    const actor = { id: 'oauth-user', role: 'USER' } as any;
    const res = await (svc as any).updatePostDate(
      'org-1',
      'post-root',
      '2027-06-15T10:00:00',
      'America/New_York',
      assertScheduleAllowed,
      actor
    );
    expect(res).toEqual({
      postId: 'post-root',
      publishDate: '2027-06-15T14:00:00',
    });
    expect(changeDate).toHaveBeenCalledWith(
      'org-1',
      'post-root',
      '2027-06-15T14:00:00.000Z',
      'update',
      false,
      assertScheduleAllowed,
      undefined,
      actor
    );
  });
});
