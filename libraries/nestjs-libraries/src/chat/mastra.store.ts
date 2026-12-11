import { PostgresStore } from '@mastra/pg';

/**
 * Agent storage is only needed by the chat/agent runtime. Building it at module
 * load made every importer fail when DATABASE_URL was unset - including suites
 * that never touch the agent. Construct it on first use instead, so an install
 * without the agent still starts and those suites can be imported.
 */
let store: PostgresStore | undefined;

export const getPostgresStore = (): PostgresStore => {
  if (store) {
    return store;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is required to use the agent storage (Mastra PostgresStore).'
    );
  }

  store = new PostgresStore({
    id: 'postiz-store',
    connectionString,
  });

  return store;
};
