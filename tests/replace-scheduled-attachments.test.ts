import 'reflect-metadata';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { PostAttachmentsTool } from '@gitroom/nestjs-libraries/chat/tools/post.attachments.tool';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { BrowserOccurrenceRepository } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-occurrence.repository';
import {
  PrismaRepository,
  PrismaService,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { TemporalService } from 'nestjs-temporal-core';

type Row = Record<string, any>;

function createInMemoryDb() {
  const state = {
    organizations: new Map<string, Row>(),
    integrations: new Map<string, Row>(),
    posts: new Map<string, Row>(),
    media: new Map<string, Row>(),
    browserPostOccurrences: new Map<string, Row>(),
    tags: new Map<string, Row>(),
    tagsPosts: [] as Row[],
  };

  const matchWhere = (row: Row, where: any = {}): boolean => {
    for (const [key, val] of Object.entries(where)) {
      if (val === undefined) continue;
      if (key === 'OR' && Array.isArray(val)) {
        if (!val.some((sub) => matchWhere(row, sub))) return false;
        continue;
      }
      if (key === 'AND' && Array.isArray(val)) {
        if (!val.every((sub) => matchWhere(row, sub))) return false;
        continue;
      }
      if (key === 'NOT') {
        if (matchWhere(row, val)) return false;
        continue;
      }
      if (key === 'integration') {
        const integ = state.integrations.get(row.integrationId);
        if (!integ || !matchWhere(integ, val)) return false;
        continue;
      }
      if (val && typeof val === 'object' && !(val instanceof Date)) {
        if ('startsWith' in val) {
          if (typeof row[key] !== 'string' || !row[key].startsWith(val.startsWith)) {
            return false;
          }
          continue;
        }
        if ('in' in val) {
          if (!val.in.includes(row[key])) return false;
          continue;
        }
        if ('notIn' in val) {
          if (val.notIn.includes(row[key])) return false;
          continue;
        }
        if ('not' in val) {
          if (row[key] === val.not) return false;
          continue;
        }
        if (!row[key] || typeof row[key] !== 'object' || !matchWhere(row[key], val)) {
          return false;
        }
        continue;
      }
      if (val instanceof Date) {
        if (!(row[key] instanceof Date) || row[key].getTime() !== val.getTime()) {
          return false;
        }
        continue;
      }
      if ((row[key] ?? null) !== val) return false;
    }
    return true;
  };

  const hydratePost = (row: Row | undefined, include?: any) => {
    if (!row) return null;
    const copy: Row = { ...row };
    if (include?.integration) {
      const integ = state.integrations.get(row.integrationId) || null;
      if (integ && include.integration?.include?.browserBinding) {
        copy.integration = {
          ...integ,
          browserBinding: integ.browserBinding || null,
        };
      } else {
        copy.integration = integ;
      }
    }
    if (include?.tags) {
      copy.tags = state.tagsPosts
        .filter((tp) => tp.postId === row.id)
        .map((tp) => ({ tag: state.tags.get(tp.tagId) }))
        .filter((t) => t.tag && !t.tag.deletedAt);
    }
    if (include?.childrenPost) {
      copy.childrenPost = [...state.posts.values()].filter(
        (p) => p.parentPostId === row.id && !p.deletedAt
      );
    }
    return copy;
  };

  const applyPostData = (existing: Row | null, data: any): Row => {
    const now = new Date();
    const next: Row = existing
      ? { ...existing, updatedAt: new Date(now.getTime() + 1) }
      : {
          id: data.id || `post_${state.posts.size + 1}`,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          browserLocked: false,
          browserWorkflowId: null,
          browserDueAt: null,
          browserClaimDeadlineAt: null,
          browserImmediate: false,
          browserDraftEditor: null,
          parentPostId: null,
          automationId: null,
          releaseId: null,
          releaseURL: null,
          error: null,
          state: 'QUEUE',
        };

    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      if (k === 'integration' && v?.connect?.id) {
        next.integrationId = v.connect.id;
      } else if (k === 'organization' && v?.connect?.id) {
        next.organizationId = v.connect.id;
      } else if (k === 'parentPost') {
        if (v?.connect?.id) next.parentPostId = v.connect.id;
        else if (v?.disconnect) next.parentPostId = null;
      } else if (k === 'lastMessage' || k === 'submittedForOrder') {
        // ignore relation disconnects in test harness
      } else if (k === 'tags' && v?.createMany?.data) {
        for (const item of v.createMany.data) {
          state.tagsPosts.push({ postId: next.id, tagId: item.tagId });
        }
      } else {
        next[k] = v;
      }
    }
    return next;
  };

  const model: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(model),
    $queryRaw: async (strings: TemplateStringsArray, ...values: any[]) => {
      const sql = strings.join('?');
      if (sql.includes('clock_timestamp()')) return [{ now: new Date() }];
      if (sql.includes('FROM "Organization"')) {
        const orgId = values[0];
        const org = state.organizations.get(orgId);
        return org ? [{ id: org.id }] : [];
      }
      if (sql.includes('FROM "Post" p')) {
        const orgId = values[0];
        const rows: any[] = [];
        for (const p of state.posts.values()) {
          if (p.organizationId !== orgId || p.deletedAt) continue;
          const matchesId = values.some((v) =>
            (Array.isArray(v) ? v : v?.values || [v]).includes(p.id)
          );
          const matchesGroup = values.some((v) =>
            (Array.isArray(v) ? v : v?.values || [v]).includes(p.group)
          );
          if (matchesId || matchesGroup) {
            const integ = state.integrations.get(p.integrationId);
            rows.push({
              id: p.id,
              group: p.group,
              browserLocked: Boolean(p.browserLocked),
              name: integ?.name || 'Channel',
            });
          }
        }
        return rows;
      }
      return [];
    },
    post: {
      findUnique: async ({ where, include }: any) => {
        const row = state.posts.get(where.id);
        if (!row || !matchWhere(row, where)) return null;
        return hydratePost(row, include);
      },
      findUniqueOrThrow: async ({ where, include }: any) => {
        const res = await model.post.findUnique({ where, include });
        if (!res) throw new Error('Not found');
        return res;
      },
      findFirst: async ({ where, select, include }: any) => {
        for (const row of state.posts.values()) {
          if (matchWhere(row, where)) {
            if (select) {
              const out: Row = {};
              for (const k of Object.keys(select)) out[k] = row[k];
              return out;
            }
            return hydratePost(row, include);
          }
        }
        return null;
      },
      findMany: async ({ where, include }: any) => {
        const out: Row[] = [];
        for (const row of state.posts.values()) {
          if (matchWhere(row, where)) {
            out.push(hydratePost(row, include)!);
          }
        }
        return out;
      },
      count: async ({ where }: any) => {
        let c = 0;
        for (const row of state.posts.values()) {
          if (matchWhere(row, where)) c++;
        }
        return c;
      },
      update: async ({ where, data }: any) => {
        const row = state.posts.get(where.id);
        if (!row || !matchWhere(row, where)) throw new Error('Not found');
        const next = applyPostData(row, data);
        state.posts.set(next.id, next);
        return next;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const [id, row] of state.posts.entries()) {
          if (matchWhere(row, where)) {
            state.posts.set(id, applyPostData(row, data));
            count++;
          }
        }
        return { count };
      },
      upsert: async ({ where, create, update }: any) => {
        const existing = state.posts.get(where.id);
        if (existing && matchWhere(existing, where)) {
          const next = applyPostData(existing, update);
          state.posts.set(next.id, next);
          return next;
        }
        const next = applyPostData(null, { ...create, id: where.id });
        state.posts.set(next.id, next);
        return next;
      },
    },
    media: {
      findUnique: async ({ where }: any) => {
        const row = state.media.get(where.id);
        if (!row || !matchWhere(row, where)) return null;
        return { ...row };
      },
      findFirst: async ({ where }: any) => {
        for (const row of state.media.values()) {
          if (matchWhere(row, where)) return { ...row };
        }
        return null;
      },
      findMany: async ({ where, select }: any) => {
        const out: Row[] = [];
        for (const row of state.media.values()) {
          if (matchWhere(row, where)) {
            if (select) {
              const picked: Row = {};
              for (const k of Object.keys(select)) picked[k] = row[k];
              out.push(picked);
            } else {
              out.push({ ...row });
            }
          }
        }
        return out;
      },
    },
    integration: {
      findMany: async ({ where, select }: any) => {
        const out: Row[] = [];
        for (const row of state.integrations.values()) {
          if (matchWhere(row, where)) {
            if (select) {
              const picked: Row = {};
              for (const k of Object.keys(select)) picked[k] = row[k];
              out.push(picked);
            } else {
              out.push({ ...row });
            }
          }
        }
        return out;
      },
    },
    tagsPosts: {
      deleteMany: async ({ where }: any) => {
        const targetId = where?.post?.id;
        state.tagsPosts = state.tagsPosts.filter((tp) => tp.postId !== targetId);
        return { count: 0 };
      },
    },
    tags: {
      findMany: async () => [],
    },
    comments: {
      findMany: async () => [],
      updateMany: async () => ({ count: 0 }),
    },
    browserPostOccurrence: {
      findUnique: async ({ where }: any) => {
        const row = state.browserPostOccurrences.get(where.workflowId);
        return row ? { ...row } : null;
      },
      upsert: async ({ where, create }: any) => {
        const existing = state.browserPostOccurrences.get(where.workflowId);
        if (existing) return existing;
        state.browserPostOccurrences.set(where.workflowId, {
          status: 'pending',
          reviewRequiredAt: null,
          settledAt: null,
          reason: null,
          resultDeadlineAt: null,
          ...create,
        });
        return state.browserPostOccurrences.get(where.workflowId);
      },
      update: async ({ where, data }: any) => {
        const existing = state.browserPostOccurrences.get(where.workflowId);
        if (!existing) throw new Error('Occurrence not found');
        const next = { ...existing, ...data };
        state.browserPostOccurrences.set(where.workflowId, next);
        return next;
      },
    },
  };

  return { state, model };
}

describe('Replace scheduled attachments (Public API, MCP & SAU)', () => {
  const db = createInMemoryDb();
  const workflowStarts = vi.fn();
  let app: INestApplication;
  let url: string;
  let postsService: PostsService;
  let postAttachmentsTool: PostAttachmentsTool;
  let browserOccurrenceRepo: BrowserOccurrenceRepository;

  const orgA = 'org-a';
  const orgB = 'org-b';

  beforeAll(async () => {
    // Model the December 2026 pre-upgrade calendar with its future scheduled rows.
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    vi.stubEnv('FRONTEND_URL', 'http://localhost:4200');
    vi.stubEnv('NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY', 'uploads');
    vi.stubEnv('STORAGE_PROVIDER', 'local');
    vi.stubEnv('UPLOAD_DIRECTORY', '/tmp');

    const module = await Test.createTestingModule({
      controllers: [PublicIntegrationsController],
      providers: [
        PostsService,
        PostsRepository,
        MediaService,
        MediaRepository,
        PostAttachmentsTool,
        BrowserOccurrenceRepository,
        IntegrationManager,
        { provide: PrismaService, useValue: db.model },
        { provide: PrismaRepository, useValue: { model: db.model } },
        {
          provide: EncryptionService,
          useValue: { decryptFields: async (x: any) => x },
        },
        {
          provide: AutomationService,
          useValue: { canAttach: async () => true, subscribeIntegration: async () => {} },
        },
        {
          provide: IntegrationService,
          useValue: {
            getIntegrationById: async (orgId: string, id: string) => {
              const integ = db.state.integrations.get(id);
              return integ && integ.organizationId === orgId && !integ.deletedAt
                ? integ
                : null;
            },
          },
        },
        {
          provide: TemporalService,
          useValue: {
            client: {
              getRawClient: () => ({
                workflow: {
                  list: async function* () {},
                  start: workflowStarts,
                },
              }),
            },
          },
        },
      ],
    })
      .useMocker(() => ({}))
      .compile();

    postsService = module.get(PostsService);
    postAttachmentsTool = module.get(PostAttachmentsTool);
    browserOccurrenceRepo = module.get(BrowserOccurrenceRepository);

    app = module.createNestApplication({ logger: false });
    app.use((req: any, _res: any, next: any) => {
      req.org = { id: (req.headers['x-org-id'] as string) || orgA };
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    db.state.organizations.clear();
    db.state.integrations.clear();
    db.state.posts.clear();
    db.state.media.clear();
    db.state.browserPostOccurrences.clear();
    db.state.tags.clear();
    db.state.tagsPosts = [];
    workflowStarts.mockClear();

    db.state.organizations.set(orgA, { id: orgA, name: 'Org A' });
    db.state.organizations.set(orgB, { id: orgB, name: 'Org B' });
  });

  const putAttachments = (
    postId: string,
    attachments: any[],
    orgId = orgA
  ) =>
    fetch(`${url}/public/v1/posts/${postId}/attachments`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'x-org-id': orgId,
      },
      body: JSON.stringify({ attachments }),
    });

  const runMcpAttachments = (
    postId: string,
    attachments: any[],
    orgId = orgA
  ) => {
    const tool = postAttachmentsTool.run();
    const requestContext = new Map<string, string>([
      ['organization', JSON.stringify({ id: orgId })],
    ]);
    return tool.execute!(
      { id: postId, attachments },
      { requestContext } as any
    );
  };

  it('replaces attachments on a recurring QUEUE post via Public API & MCP while preserving intervalInDays, ms publishDate, batch, comments, automationId, and sibling overrides', async () => {
    const exactDate = new Date('2026-12-20T14:30:45.678Z');
    db.state.integrations.set('int-x', {
      id: 'int-x',
      organizationId: orgA,
      name: 'X Account',
      providerIdentifier: 'x',
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      inBetweenSteps: false,
      additionalSettings: '[]',
    });
    db.state.integrations.set('int-ig', {
      id: 'int-ig',
      organizationId: orgA,
      name: 'IG Account',
      providerIdentifier: 'instagram',
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      inBetweenSteps: false,
      additionalSettings: '[]',
    });

    const oldImg = { id: 'm-old', path: 'https://cdn.test/old.jpg' };
    const newImg = { id: 'm-new', path: 'https://cdn.test/new.jpg' };
    const mcpImg = 'https://cdn.test/mcp-new.jpg';
    const commentImg = { id: 'm-c', path: 'https://cdn.test/comment.jpg' };

    db.state.posts.set('root-1', {
      id: 'root-1',
      organizationId: orgA,
      integrationId: 'int-x',
      group: 'grp-1',
      batchId: 'batch-1',
      state: 'QUEUE',
      publishDate: exactDate,
      intervalInDays: 7,
      automationId: 'auto-1',
      content: 'Main recurring post',
      delay: 0,
      image: JSON.stringify([oldImg]),
      settings: JSON.stringify({ __type: 'x', who_can_reply_post: 'everyone' }),
      parentPostId: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.state.posts.set('comment-1', {
      id: 'comment-1',
      organizationId: orgA,
      integrationId: 'int-x',
      group: 'grp-1',
      batchId: 'batch-1',
      state: 'QUEUE',
      publishDate: exactDate,
      intervalInDays: 7,
      automationId: null,
      content: 'Follow-up comment',
      delay: 60,
      image: JSON.stringify([commentImg]),
      settings: JSON.stringify({ __type: 'x', who_can_reply_post: 'everyone' }),
      parentPostId: 'root-1',
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.state.posts.set('sibling-1', {
      id: 'sibling-1',
      organizationId: orgA,
      integrationId: 'int-ig',
      group: 'grp-2',
      batchId: 'batch-1',
      state: 'QUEUE',
      publishDate: exactDate,
      intervalInDays: 7,
      automationId: null,
      content: 'IG override content',
      delay: 0,
      image: JSON.stringify([{ id: 'm-ig', path: 'https://cdn.test/ig.jpg' }]),
      settings: JSON.stringify({ __type: 'instagram', post_type: 'post' }),
      parentPostId: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const validate = postsService.validatePosts.bind(postsService);
    vi.spyOn(postsService, 'validatePosts').mockImplementationOnce(
      async (...args) => {
        const result = await validate(...args);
        const current = db.state.posts.get('root-1')!;
        db.state.posts.set('root-1', {
          ...current,
          content: 'Concurrently saved new caption',
          updatedAt: new Date(current.updatedAt.getTime() + 500),
        });
        return result;
      }
    );
    const apiRes = await putAttachments('root-1', [newImg]);
    expect(apiRes.status).toBe(200);
    const apiBody = await apiRes.json();
    expect(apiBody.postId).toBe('root-1');
    expect(apiBody.publishDate).toBe(exactDate.toISOString());

    const afterApi = db.state.posts.get('root-1')!;
    expect(afterApi.content).toBe('Concurrently saved new caption');
    expect(afterApi.intervalInDays).toBe(7);
    expect(afterApi.publishDate.getTime()).toBe(exactDate.getTime());
    expect(afterApi.batchId).toBe('batch-1');
    expect(afterApi.automationId).toBe('auto-1');
    expect(JSON.parse(afterApi.image)).toEqual([newImg]);
    expect(JSON.parse(db.state.posts.get('comment-1')!.image)).toEqual([commentImg]);
    expect(JSON.parse(db.state.posts.get('sibling-1')!.image)).toEqual([
      { id: 'm-ig', path: 'https://cdn.test/ig.jpg' },
    ]);
    expect(workflowStarts).not.toHaveBeenCalled();

    // Scheduling a draft through the status route moves only the root to QUEUE.
    db.state.posts.get('comment-1')!.state = 'DRAFT';
    await postsService.updatePostSettings(orgA, 'root-1', {
      who_can_reply_post: 'mentionedUsers',
    });
    expect(
      JSON.parse(db.state.posts.get('comment-1')!.settings).who_can_reply_post
    ).toBe('mentionedUsers');
    expect(JSON.parse(db.state.posts.get('sibling-1')!.settings).__type).toBe(
      'instagram'
    );
    // Now replace via MCP postAttachmentsTool
    const mcpRes: any = await runMcpAttachments('root-1', [
      { path: mcpImg, alt: 'MCP alt' },
    ]);
    expect(mcpRes.output.postId).toBe('root-1');
    expect(mcpRes.output.publishDate).toBe(exactDate.toISOString());

    const afterMcp = db.state.posts.get('root-1')!;
    expect(afterMcp.intervalInDays).toBe(7);
    expect(afterMcp.publishDate.getTime()).toBe(exactDate.getTime());
    expect(afterMcp.batchId).toBe('batch-1');
    expect(afterMcp.automationId).toBe('auto-1');
    expect(JSON.parse(afterMcp.image)).toEqual([
      expect.objectContaining({ path: mcpImg, alt: 'MCP alt' }),
    ]);
  });

  it('allows clearing attachments ([]) when channel permits text-only, and rejects [] when channel requires media', async () => {
    const future = new Date('2026-12-25T10:00:00.000Z');
    db.state.integrations.set('int-x', {
      id: 'int-x',
      organizationId: orgA,
      name: 'X',
      providerIdentifier: 'x',
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      inBetweenSteps: false,
      additionalSettings: '[]',
    });
    db.state.integrations.set('int-ig', {
      id: 'int-ig',
      organizationId: orgA,
      name: 'IG',
      providerIdentifier: 'instagram',
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      inBetweenSteps: false,
      additionalSettings: '[]',
    });
    db.state.posts.set('x-post', {
      id: 'x-post',
      organizationId: orgA,
      integrationId: 'int-x',
      group: 'gx',
      state: 'QUEUE',
      publishDate: future,
      content: 'Hello world',
      image: JSON.stringify([{ id: 'm1', path: 'https://cdn.test/1.jpg' }]),
      settings: JSON.stringify({ __type: 'x', who_can_reply_post: 'everyone' }),
      parentPostId: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.state.posts.set('ig-post', {
      id: 'ig-post',
      organizationId: orgA,
      integrationId: 'int-ig',
      group: 'gig',
      state: 'QUEUE',
      publishDate: future,
      content: 'IG caption',
      image: JSON.stringify([{ id: 'm2', path: 'https://cdn.test/2.jpg' }]),
      settings: JSON.stringify({ __type: 'instagram', post_type: 'post' }),
      parentPostId: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const clearX = await putAttachments('x-post', []);
    expect(clearX.status).toBe(200);
    expect(JSON.parse(db.state.posts.get('x-post')!.image)).toEqual([]);

    const clearIgApi = await putAttachments('ig-post', []);
    expect(clearIgApi.status).toBe(400);
    expect(JSON.parse(db.state.posts.get('ig-post')!.image)).toHaveLength(1);

    const clearIgMcp: any = await runMcpAttachments('ig-post', []);
    expect(clearIgMcp.output.errors).toBeTruthy();
  });

  it('rejects cross-org posts, comment IDs, completed posts, and expired QUEUE posts', async () => {
    const future = new Date('2026-12-25T10:00:00.000Z');
    const past = new Date('2025-01-01T10:00:00.000Z');
    db.state.integrations.set('int-x', {
      id: 'int-x',
      organizationId: orgA,
      name: 'X',
      providerIdentifier: 'x',
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      inBetweenSteps: false,
      additionalSettings: '[]',
    });

    const base = {
      organizationId: orgA,
      integrationId: 'int-x',
      content: 'Body',
      image: '[]',
      settings: JSON.stringify({ __type: 'x', who_can_reply_post: 'everyone' }),
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    db.state.posts.set('p-other-org', {
      ...base,
      id: 'p-other-org',
      group: 'g1',
      state: 'QUEUE',
      publishDate: future,
      parentPostId: null,
    });
    db.state.posts.set('p-comment', {
      ...base,
      id: 'p-comment',
      group: 'g2',
      state: 'QUEUE',
      publishDate: future,
      parentPostId: 'p-other-org',
    });
    db.state.posts.set('p-published', {
      ...base,
      id: 'p-published',
      group: 'g3',
      state: 'PUBLISHED',
      publishDate: future,
      parentPostId: null,
    });
    db.state.posts.set('p-expired', {
      ...base,
      id: 'p-expired',
      group: 'g4',
      state: 'QUEUE',
      publishDate: past,
      parentPostId: null,
    });

    const img = { id: 'm1', path: 'https://cdn.test/1.jpg' };

    // Cross-org
    expect((await putAttachments('p-other-org', [img], orgB)).status).toBe(404);
    expect((await runMcpAttachments('p-other-org', [img.path], orgB) as any).output.errors).toContain('Post not found');

    // Comment ID
    expect((await putAttachments('p-comment', [img])).status).toBe(400);
    expect((await runMcpAttachments('p-comment', [img.path]) as any).output.errors).toContain('comment');

    // Completed post
    expect((await putAttachments('p-published', [img])).status).toBe(400);
    expect((await runMcpAttachments('p-published', [img.path]) as any).output.errors).toContain('not published');

    // Expired QUEUE post
    expect((await putAttachments('p-expired', [img])).status).toBe(400);
    expect((await runMcpAttachments('p-expired', [img.path]) as any).output.errors).toContain('already passed');
  });

  it('scopes PostsService.updateMedia DB lookup to current organizationId and undeleted records while preserving allowed external URLs', async () => {
    db.state.integrations.set('int-x', {
      id: 'int-x',
      organizationId: orgA,
      name: 'X',
      providerIdentifier: 'x',
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      inBetweenSteps: false,
      additionalSettings: '[]',
    });
    db.state.posts.set('p-media', {
      id: 'p-media',
      organizationId: orgA,
      integrationId: 'int-x',
      group: 'gm',
      state: 'QUEUE',
      publishDate: new Date('2026-12-25T10:00:00.000Z'),
      content: 'Body',
      image: '[]',
      settings: JSON.stringify({ __type: 'x', who_can_reply_post: 'everyone' }),
      parentPostId: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    db.state.media.set('org-a-ready', {
      id: 'org-a-ready',
      organizationId: orgA,
      name: 'norm.mp4',
      path: 'https://orga.test/normalized.mp4',
      status: 'ready',
      type: 'video',
      fileSize: 100,
      deletedAt: null,
      updatedAt: new Date(),
    });
    db.state.media.set('org-a-deleted', {
      id: 'org-a-deleted',
      organizationId: orgA,
      name: 'del.jpg',
      path: 'https://orga.test/deleted.jpg',
      status: 'ready',
      type: 'image',
      fileSize: 100,
      deletedAt: new Date(),
      updatedAt: new Date(),
    });
    db.state.media.set('org-b-secret', {
      id: 'org-b-secret',
      organizationId: orgB,
      name: 'secret.jpg',
      path: 'https://orgb.test/secret.jpg',
      status: 'ready',
      type: 'image',
      fileSize: 100,
      deletedAt: null,
      updatedAt: new Date(),
    });

    const result = await postsService.updateMedia(
      'p-media',
      [
        { id: 'org-a-ready', path: 'https://orga.test/raw.mov' },
        { id: 'org-a-deleted' },
        { id: 'org-b-secret' },
        { id: 'org-b-secret', path: 'https://external.example.com/keep.jpg' },
        { id: 'ext-1', path: 'https://external.example.com/allowed.jpg' },
      ],
      false,
      orgA
    );

    expect(result).toHaveLength(5);
    expect(result[1]).toMatchObject({id:'org-a-deleted', path:''});
    expect(result[2]).toMatchObject({id:'org-b-secret', path:''});
    expect(result[0]).toMatchObject({
      id: 'org-a-ready',
      path: 'https://orga.test/normalized.mp4',
    });
    expect(result[3]).toMatchObject({
      id: 'org-b-secret',
      path: 'https://external.example.com/keep.jpg',
    });
    expect(result[4]).toMatchObject({
      id: 'ext-1',
      path: 'https://external.example.com/allowed.jpg',
    });
  });

  it('SAU: resolves verifiable org media, writes attachments inside lock transaction, triggers 412 re-prepare on pre-downloaded change, verifies UI reopen & desktop handoff, and rejects edits after upload lock', async () => {
    const dueAt = new Date('2025-01-01T10:00:00.000Z'); // past/due so upload window is open
    const workflowId = 'post_browser_1';

    db.state.integrations.set('int-sau-tt', {
      id: 'int-sau-tt',
      organizationId: orgA,
      name: 'SAU TikTok',
      providerIdentifier: 'browser-tiktok',
      browserBindingId: 'bind-1',
      browserBinding: {
        id: 'bind-1',
        active: true,
        provider: 'bitbrowser',
        profileId: 'prof-1',
        merchant: { enabled: true },
      },
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      inBetweenSteps: false,
      additionalSettings: '[]',
    });

    db.state.media.set('med-vid-1', {
      id: 'med-vid-1',
      organizationId: orgA,
      name: 'v1.mp4',
      path: 'https://cdn.test/orga/v1.mp4',
      type: 'video',
      fileSize: 1000,
      status: 'ready',
      thumbnail: null,
      deletedAt: null,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    db.state.media.set('med-cov-1', {
      id: 'med-cov-1',
      organizationId: orgA,
      name: 'c1.jpg',
      path: 'https://cdn.test/orga/c1.jpg',
      type: 'image',
      fileSize: 200,
      status: 'ready',
      thumbnail: null,
      deletedAt: null,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    db.state.media.set('med-vid-2', {
      id: 'med-vid-2',
      organizationId: orgA,
      name: 'v2.mp4',
      path: 'https://cdn.test/orga/v2.mp4',
      type: 'video',
      fileSize: 2000,
      status: 'ready',
      thumbnail: null,
      deletedAt: null,
      updatedAt: new Date('2026-12-02T00:00:00.000Z'),
    });
    db.state.media.set('med-cov-2', {
      id: 'med-cov-2',
      organizationId: orgA,
      name: 'c2.jpg',
      path: 'https://cdn.test/orga/c2.jpg',
      type: 'image',
      fileSize: 300,
      status: 'ready',
      thumbnail: null,
      deletedAt: null,
      updatedAt: new Date('2026-12-02T00:00:00.000Z'),
    });
    db.state.media.set('med-orgb-vid', {
      id: 'med-orgb-vid',
      organizationId: orgB,
      name: 'foreign.mp4',
      path: 'https://cdn.test/orgb/foreign.mp4',
      type: 'video',
      fileSize: 500,
      status: 'ready',
      thumbnail: null,
      deletedAt: null,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    db.state.posts.set('sau-post-1', {
      id: 'sau-post-1',
      organizationId: orgA,
      integrationId: 'int-sau-tt',
      group: 'grp-sau',
      batchId: 'batch-sau',
      state: 'QUEUE',
      publishDate: dueAt,
      intervalInDays: 14,
      automationId: 'auto-sau',
      content: 'SAU video caption',
      delay: 0,
      image: JSON.stringify([
        {
          id: 'med-vid-1',
          path: 'https://cdn.test/orga/v1.mp4',
          thumbnail: 'https://cdn.test/orga/c1.jpg',
        },
      ]),
      settings: JSON.stringify({ __type: 'browser-tiktok', privacy: 'public' }),
      parentPostId: null,
      deletedAt: null,
      browserLocked: false,
      browserWorkflowId: workflowId,
      browserDueAt: dueAt,
      browserClaimDeadlineAt: new Date(Date.now() + 3600_000),
      browserImmediate: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await browserOccurrenceRepo.schedule({
      organizationId: orgA,
      postId: 'sau-post-1',
      workflowId,
    });

    // 1. Desktop pre-downloads initial media
    const preDownloaded = await browserOccurrenceRepo.task(
      { organizationId: orgA, postId: 'sau-post-1', workflowId },
      false,
      true
    );
    expect(preDownloaded.media.map((m) => [m.id, m.role])).toEqual([
      ['med-vid-1', 'video'],
      ['med-cov-1', 'cover'],
    ]);
    expect(db.state.posts.get('sau-post-1')!.browserLocked).toBe(false);

    // 2. Rejects unresolvable / cross-org media
    const badMcp: any = await runMcpAttachments('sau-post-1', [
      { path: 'https://cdn.test/orgb/foreign.mp4' },
    ]);
    expect(badMcp.output.errors).toBeTruthy();
    expect(db.state.posts.get('sau-post-1')!.browserWorkflowId).toBe(workflowId);

    // 3. Replace attachments after pre-download via MCP (with dummy id -> resolves to med-vid-2)
    const okMcp: any = await runMcpAttachments('sau-post-1', [
      {
        path: 'https://cdn.test/orga/v2.mp4',
        thumbnail: 'https://cdn.test/orga/c2.jpg',
      },
    ]);
    expect(okMcp.output.postId).toBe('sau-post-1');
    expect(db.state.posts.get('sau-post-1')!.browserWorkflowId).toBe(workflowId);
    expect(db.state.posts.get('sau-post-1')!.intervalInDays).toBe(14);
    expect(workflowStarts).not.toHaveBeenCalled();

    // 4. Verify UI reopen returns the new resolved attachments
    const reopened = await postsService.getPost(orgA, 'sau-post-1');
    expect(reopened.posts[0].image).toEqual([
      expect.objectContaining({
        id: 'med-vid-2',
        path: 'https://cdn.test/orga/v2.mp4',
        thumbnail: 'https://cdn.test/orga/c2.jpg',
      }),
    ]);

    // 5. Desktop attempts to start upload with stale pre-downloaded manifest -> 412 with updated task!
    let refreshedTask: any;
    try {
      await browserOccurrenceRepo.task(
        {
          organizationId: orgA,
          postId: 'sau-post-1',
          workflowId,
          preparedMedia: preDownloaded.media,
        },
        true,
        false
      );
      expect.fail('Expected 412 re-prepare');
    } catch (err: any) {
      expect(err.getStatus()).toBe(412);
      refreshedTask = err.getResponse().task;
    }
    expect(db.state.posts.get('sau-post-1')!.browserLocked).toBe(false);
    expect(refreshedTask.workflowId).toBe(workflowId);
    expect(refreshedTask.media.map((m: any) => [m.id, m.role])).toEqual([
      ['med-vid-2', 'video'],
      ['med-cov-2', 'cover'],
    ]);

    // 6. Desktop re-downloads refreshedTask.media and starts upload -> acquires lock & emits new attachments
    const startedTask = await browserOccurrenceRepo.task(
      {
        organizationId: orgA,
        postId: 'sau-post-1',
        workflowId,
        preparedMedia: refreshedTask.media,
      },
      true,
      false
    );
    expect(startedTask.workflowId).toBe(workflowId);
    expect(startedTask.media).toEqual(refreshedTask.media);
    expect(db.state.posts.get('sau-post-1')!.browserLocked).toBe(true);
    expect(db.state.browserPostOccurrences.get(workflowId)!.status).toBe(
      'publishing'
    );

    // 7. Once upload lock is acquired, attachment replacement is rejected
    const lockedApi = await putAttachments('sau-post-1', [
      { id: 'med-vid-1', path: 'https://cdn.test/orga/v1.mp4' },
    ]);
    expect(lockedApi.status).toBe(409);

    const lockedMcp: any = await runMcpAttachments('sau-post-1', [
      { path: 'https://cdn.test/orga/v1.mp4' },
    ]);
    expect(lockedMcp.output.errors).toContain('Publishing has started');
  });

  it('SAU: preserves ordered images and detects order change on pre-download re-validation', async () => {
    const dueAt = new Date('2025-01-01T10:00:00.000Z');
    const workflowId = 'post_browser_ig_1';

    db.state.integrations.set('int-sau-ig', {
      id: 'int-sau-ig',
      organizationId: orgA,
      name: 'SAU IG',
      providerIdentifier: 'browser-instagram',
      browserBindingId: 'bind-ig',
      browserBinding: {
        id: 'bind-ig',
        active: true,
        provider: 'bitbrowser',
        profileId: 'prof-ig',
        merchant: { enabled: true },
      },
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      inBetweenSteps: false,
      additionalSettings: '[]',
    });

    db.state.media.set('img-1', {
      id: 'img-1',
      organizationId: orgA,
      name: '1.jpg',
      path: 'https://cdn.test/orga/1.jpg',
      type: 'image',
      fileSize: 100,
      status: 'ready',
      thumbnail: null,
      deletedAt: null,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    db.state.media.set('img-2', {
      id: 'img-2',
      organizationId: orgA,
      name: '2.jpg',
      path: 'https://cdn.test/orga/2.jpg',
      type: 'image',
      fileSize: 100,
      status: 'ready',
      thumbnail: null,
      deletedAt: null,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    db.state.posts.set('sau-ig-1', {
      id: 'sau-ig-1',
      organizationId: orgA,
      integrationId: 'int-sau-ig',
      group: 'grp-sau-ig',
      state: 'QUEUE',
      publishDate: dueAt,
      content: 'IG carousel',
      delay: 0,
      image: JSON.stringify([
        { id: 'img-1', path: 'https://cdn.test/orga/1.jpg' },
        { id: 'img-2', path: 'https://cdn.test/orga/2.jpg' },
      ]),
      settings: JSON.stringify({ __type: 'browser-instagram', title: 'IG Title' }),
      parentPostId: null,
      deletedAt: null,
      browserLocked: false,
      browserWorkflowId: workflowId,
      browserDueAt: dueAt,
      browserClaimDeadlineAt: new Date(Date.now() + 3600_000),
      browserImmediate: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await browserOccurrenceRepo.schedule({
      organizationId: orgA,
      postId: 'sau-ig-1',
      workflowId,
    });

    const pre = await browserOccurrenceRepo.task(
      { organizationId: orgA, postId: 'sau-ig-1', workflowId },
      false,
      true
    );
    expect(pre.media.map((m) => m.id)).toEqual(['img-1', 'img-2']);

    // Reverse order via Public API
    const apiRes = await putAttachments('sau-ig-1', [
      { id: 'dummy-2', path: 'https://cdn.test/orga/2.jpg' },
      { id: 'dummy-1', path: 'https://cdn.test/orga/1.jpg' },
    ]);
    expect(apiRes.status).toBe(200);

    try {
      await browserOccurrenceRepo.task(
        {
          organizationId: orgA,
          postId: 'sau-ig-1',
          workflowId,
          preparedMedia: pre.media,
        },
        true,
        false
      );
      expect.fail('Expected 412 on reordered media');
    } catch (err: any) {
      expect(err.getStatus()).toBe(412);
      expect(err.getResponse().task.media.map((m: any) => m.id)).toEqual([
        'img-2',
        'img-1',
      ]);
    }
  });
});
