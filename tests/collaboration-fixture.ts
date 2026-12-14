import { createRequire } from 'node:module';
import { vi, onTestFinished } from 'vitest';
import { CollaborationService } from '@gitroom/nestjs-libraries/database/prisma/collaboration/collaboration.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';

export function setup(channel = {}) {
  const query = vi.fn();
  const db = { model: { post: {}, $queryRaw: query } } as any;
  const graph = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', graph);
  const integrations = new IntegrationManager();
  const account = { refreshNeeded: false, ...channel };
  // The repository notifies only the request that first flags a credential.
  const refreshNeeded = vi.fn(async () => {
    if (account.refreshNeeded) return false;
    account.refreshNeeded = true;
    return true;
  });
  const notify = vi.fn();
  const channels = {
    refreshNeeded,
    async getIntegrationById(orgId: string, id: string) {
      if (orgId !== 'workspace' || id !== 'channel') return null;
      return {
        id,
        organizationId: orgId,
        internalId: '891',
        providerIdentifier: 'instagram',
        type: 'social',
        token: 'page___user',
        ...account,
      };
    },
  };
  const posts = new PostsRepository(db, db, db, db, db, db, {
    decryptFields: async (value: object) => value,
  } as any);
  const service = new CollaborationService(
    new IntegrationService(
      channels as any,
      null,
      integrations,
      { inAppNotification: notify } as any,
      null,
      null,
      null,
      null
    ),
    integrations,
    posts
  );
  return { service, graph, refreshNeeded, notify, db, posts, query };
}

export const published = {
  id: 'local',
  releaseId: '748123456789012345',
  publishedAt: new Date('2026-12-11T15:45:12.345Z'),
  releaseURL: 'https://www.instagram.com/p/holiday/',
  image: JSON.stringify([{ path: '/holiday.jpg' }]),
  settings: JSON.stringify({
    post_type: 'post',
    collaborators: [{ label: '@mira' }],
  }),
  content: '<p>Winter &amp; friends</p>',
};

// One editable post on an available API channel. Respect the scalar filters
// used for saves and receipts. Row locks and concurrent transactions need Postgres.
export function storePost(
  db: ReturnType<typeof setup>['db'],
  record: typeof published & Record<string, any>
) {
  const matches = (where: Record<string, unknown>) =>
    Object.entries(where).every(
      ([key, value]) =>
        key === 'integration' || value === undefined || record[key] === value
    );
  const read = ({ where }: any) => (matches(where) ? { ...record } : null);
  const requirePost = (args: any) => {
    const post = read(args);
    if (!post) throw new Error('No matching post');
    return post;
  };
  const write = ({ where, data }: any) => {
    requirePost({ where });
    for (const [key, value] of Object.entries(data)) {
      if (
        value !== undefined &&
        !['integration', 'organization', 'parentPost'].includes(key)
      )
        record[key] = value;
    }
    if (data.integration?.connect) {
      record.integrationId = data.integration.connect.id;
      record.integration = { ...record.integration, id: record.integrationId };
    }
    return { ...record };
  };
  Object.assign(db.model, {
    $transaction: async (fn: any) => fn(db.model),
    $queryRaw: async (sql: any) =>
      sql.sql
        ? searchFixture([record])(sql)
        : sql[0]?.includes('clock_timestamp')
        ? [{ now: new Date() }]
        : [],
    tagsPosts: { deleteMany: vi.fn() },
    errors: { create: vi.fn() },
  });
  Object.assign(db.model.post, {
    findMany: async () => [{ ...record, browserOccurrences: [] }],
    findUnique: async (args: any) => read(args),
    findUniqueOrThrow: async (args: any) => requirePost(args),
    findFirst: async (args: any) =>
      args.where.batchId
        ? record.batchId
          ? { batchId: record.batchId }
          : null
        : read(args),
    update: async (args: any) => write(args),
    updateMany: async (args: any) => {
      if (!matches(args.where)) return { count: 0 };
      write(args);
      return { count: 1 };
    },
    upsert: async ({ where, update }: any) => write({ where, data: update }),
  });
}

// Exercise the parameterized candidate query against an in-memory test double.
// SQLite uses LIKE for ASCII case-insensitive matching and REGEXP for ~.
export function searchFixture(
  rows: (typeof published & {
    title?: string;
    organizationId?: string;
    integrationId?: string;
    state?: string;
    deletedAt?: Date;
    parentPostId?: string;
  })[]
) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  db.function('regexp', (pattern: string, value: string) =>
    Number(new RegExp(pattern).test(value))
  );
  db.exec(`CREATE TABLE Post (
    id TEXT PRIMARY KEY, content TEXT, title TEXT, image TEXT, settings TEXT, publishedAt TEXT,
    releaseId TEXT, releaseURL TEXT, organizationId TEXT DEFAULT 'workspace',
    integrationId TEXT DEFAULT 'channel', state TEXT DEFAULT 'PUBLISHED',
    deletedAt TEXT, parentPostId TEXT
  )`);
  const insert = db.prepare(
    'INSERT INTO Post VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'
  );
  for (const row of rows) {
    insert.run(
      row.id,
      row.content,
      row.title ?? null,
      row.image,
      row.settings,
      row.publishedAt?.toISOString() ?? null,
      row.releaseId,
      row.releaseURL,
      row.organizationId ?? 'workspace',
      row.integrationId ?? 'channel',
      row.state ?? 'PUBLISHED',
      row.deletedAt?.toISOString() ?? null,
      row.parentPostId ?? null
    );
  }
  return async ({ sql, values }: { sql: string; values: unknown[] }) => {
    const search = db.prepare(
      sql.replace(/ ILIKE /g, ' LIKE ').replace(/ ~ /g, ' REGEXP ')
    );
    return search
      .all(...values.map((v) => (v instanceof Date ? v.toISOString() : v)))
      .map((row: any) => ({ ...row, publishedAt: new Date(row.publishedAt) }));
  };
}
