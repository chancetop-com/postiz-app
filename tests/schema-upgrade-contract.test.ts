import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const schema = fileURLToPath(
  new URL(
    '../libraries/nestjs-libraries/src/database/prisma/schema.prisma',
    import.meta.url
  )
);

describe('PostgreSQL defaults for pre-upgrade rows', () => {
  let ddl: string;

  beforeAll(() => {
    ddl = execFileSync(
      process.execPath,
      [
        require.resolve('prisma/build/index.js'),
        'migrate',
        'diff',
        '--from-empty',
        '--to-schema-datamodel',
        schema,
        '--script',
      ],
      { encoding: 'utf8' }
    );
  });

  it.each([
    ['Organization', ['"deletedAt" TIMESTAMP(3)']],
    [
      'User',
      [
        '"deletedAt" TIMESTAMP(3)',
        '"timezoneName" TEXT',
        '"reviewAskCount" INTEGER NOT NULL DEFAULT 0',
        '"reviewAskedAt" TIMESTAMP(3)',
        '"reviewClickedAt" TIMESTAMP(3)',
        '"reviewOptOutAt" TIMESTAMP(3)',
        '"reviewBannerClosedAt" TIMESTAMP(3)',
      ],
    ],
    [
      'Media',
      ['"status" TEXT NOT NULL DEFAULT \'ready\'', '"processingError" TEXT'],
    ],
    ['Integration', ['"scopes" TEXT']],
    ['Subscription', ['"provider" TEXT NOT NULL DEFAULT \'stripe\'']],
    [
      'Post',
      [
        '"creationMethod" "CreationMethod" NOT NULL DEFAULT \'UNKNOWN\'',
        '"batchId" TEXT',
        '"automationId" TEXT',
        '"publishedAt" TIMESTAMP(3)',
      ],
    ],
    [
      'OAuthApp',
      [
        '"dynamic" BOOLEAN NOT NULL DEFAULT false',
        '"organizationId" TEXT',
        '"clientSecret" TEXT',
      ],
    ],
    ['Credits', ['"mediaId" TEXT', '"source" TEXT']],
  ] as const)(
    'keeps %s rows compatible with their historical values',
    (model, expected) => {
      const table = ddl.match(
        new RegExp(`CREATE TABLE "${model}" \\(([\\s\\S]*?)\\n\\);`)
      );
      expect(table, model).toBeTruthy();
      const columns = table![1]
        .split('\n')
        .map((line) => line.trim().replace(/,$/, ''));
      for (const declaration of expected) {
        expect(columns).toContain(declaration);
      }
    }
  );
});
