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
        '"sendInfoEmails" BOOLEAN NOT NULL DEFAULT true',
        '"reviewAskCount" INTEGER NOT NULL DEFAULT 0',
        '"reviewAskedAt" TIMESTAMP(3)',
        '"reviewClickedAt" TIMESTAMP(3)',
        '"reviewOptOutAt" TIMESTAMP(3)',
        '"reviewBannerClosedAt" TIMESTAMP(3)',
        '"sessionsValidAfter" TIMESTAMP(3)',
      ],
    ],
    [
      'Media',
      ['"status" TEXT NOT NULL DEFAULT \'ready\'', '"processingError" TEXT'],
    ],
    ['Integration', ['"browserBindingId" TEXT', '"credentialRevision" TEXT', '"scopes" TEXT']],
    ['Subscription', ['"provider" TEXT NOT NULL DEFAULT \'stripe\'']],
    [
      'Post',
      [
        '"browserDraftEditor" TEXT',
        '"browserWorkflowId" TEXT',
        '"browserDueAt" TIMESTAMP(3)',
        '"browserClaimDeadlineAt" TIMESTAMP(3)',
        '"browserImmediate" BOOLEAN NOT NULL DEFAULT false',
        '"browserLocked" BOOLEAN NOT NULL DEFAULT false',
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
    [
      'BrowserPublishingMerchant',
      ['"organizationId" TEXT NOT NULL', '"merchantId" TEXT NOT NULL', '"enabled" BOOLEAN NOT NULL DEFAULT false'],
    ],
    [
      'BrowserProfileBinding',
      [
        '"organizationId" TEXT NOT NULL',
        '"provider" TEXT NOT NULL',
        '"profileId" TEXT NOT NULL',
        '"active" BOOLEAN NOT NULL DEFAULT true',
      ],
    ],
    [
      'AcceptedOrganizationInvite',
      ['"userId" TEXT NOT NULL', '"inviteId" TEXT NOT NULL', '"organizationId" TEXT'],
    ],
    [
      'FirstPaymentConversion',
      [
        '"subscriptionId" TEXT NOT NULL',
        '"destination" TEXT NOT NULL',
        '"leaseUntil" TIMESTAMP(3)',
        '"completedAt" TIMESTAMP(3)',
      ],
    ],
    [
      'BrowserPublicationDelivery',
      ['"workflowId" TEXT NOT NULL', '"organizationId" TEXT NOT NULL', '"payload" JSONB NOT NULL'],
    ],
    [
      'BrowserPostOccurrence',
      [
        '"workflowId" TEXT NOT NULL',
        '"status" TEXT NOT NULL DEFAULT \'pending\'',
        '"revocationPending" BOOLEAN NOT NULL DEFAULT false',
      ],
    ],
    [
      'Automation',
      ['"channels" TEXT[] DEFAULT ARRAY[]::TEXT[]', '"activated" BOOLEAN NOT NULL DEFAULT true'],
    ],
    [
      'AutomationRun',
      ['"quotaReservedAt" TIMESTAMP(3)', '"dispatchingAction" TEXT'],
    ],
    [
      'AutomationOptOut',
      ['"platform" TEXT NOT NULL', '"accountId" TEXT NOT NULL', '"senderId" TEXT NOT NULL'],
    ],
  ] as const)(
    'keeps %s rows compatible with their historical values',
    (model, expected) => {
      const table = ddl.match(
        new RegExp(`CREATE TABLE "${model}" \\(([\\s\\S]*?)\\n\\);`)
      );
      expect(table, model).toBeTruthy();
      const columns = table![1]
        .split('\n')
        .map((line) => line.trim().replace(/,$/, '').replace(/\s+/g, ' '));
      for (const declaration of expected) {
        expect(columns).toContain(declaration);
      }
    }
  );

  it('adds no indexes or unique constraints on sendInfoEmails or sessionsValidAfter while preserving User indexes', () => {
    // Index names and creation order may change without changing the keys.
    const userIndexes = Array.from(
      ddl.matchAll(/CREATE\s+(UNIQUE\s+)?INDEX\s+"[^"]+"\s+ON\s+"User"\s*\(([^)]+)\)/gi),
      ([, unique, columns]) => ({
        unique: Boolean(unique),
        columns: Array.from(columns.matchAll(/"([^"]+)"/g), ([, name]) => name),
      })
    );
    expect(userIndexes).toEqual(expect.arrayContaining([
      { unique: true, columns: ['email', 'providerName'] },
      { unique: false, columns: ['providerId', 'providerName'] },
      ...['lastReadNotifications', 'inviteId', 'account', 'lastOnline', 'pictureId', 'deletedAt']
        .map((name) => ({ unique: false, columns: [name] })),
    ]));
    for (const index of userIndexes) {
      expect(index.columns).not.toContain('sendInfoEmails');
      expect(index.columns).not.toContain('sessionsValidAfter');
    }

    const userTable = ddl.match(/CREATE TABLE "User" \(([\s\S]*?)\n\);/);
    expect(userTable).toBeTruthy();
    expect(userTable![1]).not.toMatch(
      /\bUNIQUE\b.*("sendInfoEmails"|"sessionsValidAfter")/
    );
  });
});
