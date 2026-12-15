import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, Provider } from '@prisma/client';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';

describe.skipIf(!process.env.DATABASE_URL)(
  'S-L5: UsersRepository.getUserByEmail exact literal match against Postgres',
  () => {
    const schema = 'email_lookup_' + randomUUID().replaceAll('-', '');
    const admin = new PrismaClient();
    let created = false;
    let db: PrismaClient;
    let repo: UsersRepository;

    beforeAll(async () => {
      await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      created = true;
      const url = new URL(process.env.DATABASE_URL!);
      url.searchParams.set('schema', schema);
      execFileSync(
        'pnpm',
        [
          'exec',
          'prisma',
          'db',
          'push',
          '--skip-generate',
          '--schema',
          'libraries/nestjs-libraries/src/database/prisma/schema.prisma',
        ],
        {
          env: { ...process.env, DATABASE_URL: url.toString() },
          stdio: 'pipe',
        }
      );
      db = new PrismaClient({ datasourceUrl: url.toString() });
      const repository = { model: db } as never;
      repo = new UsersRepository(repository, repository);

      const org = await db.organization.create({
        data: { id: 'org-email-test', name: 'Email Lookup Org' },
      });
      const picA = await db.media.create({
        data: {
          id: 'pic-axb',
          name: 'axb.png',
          path: '/uploads/axb.png',
          organizationId: org.id,
        },
      });
      const picB = await db.media.create({
        data: {
          id: 'pic-a_b',
          name: 'a_b.png',
          path: '/uploads/a_b.png',
          organizationId: org.id,
        },
      });

      await db.user.createMany({
        data: [
          {
            id: 'user-axb',
            email: 'axb@example.com',
            providerName: Provider.LOCAL,
            timezone: 0,
            pictureId: picA.id,
          },
          {
            id: 'user-axyzb',
            email: 'axyzb@example.com',
            providerName: Provider.LOCAL,
            timezone: 0,
          },
          {
            id: 'user-a_b-generic',
            email: 'a_b@example.com',
            providerName: Provider.GENERIC,
            timezone: 0,
          },
          {
            id: 'user-deleted',
            email: 'deleted_user@example.com',
            providerName: Provider.LOCAL,
            timezone: 0,
            deletedAt: new Date(),
          },
        ],
      });

      // Seed literal underscore and percent addresses separately afterwards to ensure ordering does not hide wildcards.
      await db.user.create({
        data: {
          id: 'user-a_b-local',
          email: 'a_b_exact@example.com',
          providerName: Provider.LOCAL,
          timezone: 0,
          pictureId: picB.id,
        },
      });
    }, 30000);

    afterAll(async () => {
      await db?.$disconnect();
      if (created) {
        await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      }
      await admin.$disconnect();
    });

    it('rejects Postgres _ and % wildcards instead of matching axb@example.com or axyzb@example.com', async () => {
      expect(await repo.getUserByEmail('a_b@example.com')).toBeNull();
      expect(await repo.getUserByEmail('a%b@example.com')).toBeNull();
      expect(await repo.getUserByEmail('%@example.com')).toBeNull();
      expect(await repo.getUserByEmail('ax%')).toBeNull();
      expect(await repo.getUserByEmail('___@example.com')).toBeNull();
    });

    it('preserves providerName=LOCAL and deletedAt=null filters', async () => {
      // GENERIC user with a_b@example.com must not match LOCAL lookup.
      expect(await repo.getUserByEmail('a_b@example.com')).toBeNull();
      // Soft-deleted LOCAL user must not match.
      expect(await repo.getUserByEmail('deleted_user@example.com')).toBeNull();
    });

    it('matches literal addresses case-insensitively with picture { id, path } intact', async () => {
      const foundAxb = await repo.getUserByEmail('AXB@EXAMPLE.COM');
      expect(foundAxb).toMatchObject({
        id: 'user-axb',
        email: 'axb@example.com',
        providerName: Provider.LOCAL,
        picture: { id: 'pic-axb', path: '/uploads/axb.png' },
      });

      const foundUnderscore = await repo.getUserByEmail('A_B_EXACT@Example.COM');
      expect(foundUnderscore).toMatchObject({
        id: 'user-a_b-local',
        email: 'a_b_exact@example.com',
        providerName: Provider.LOCAL,
        picture: { id: 'pic-a_b', path: '/uploads/a_b.png' },
      });
    });

    it('does not lose a literal percent address behind the candidate limit', async () => {
      await db.user.createMany({
        data: Array.from({ length: 60 }, (_, n) => ({
          email: 'prefix' + n + '@example.test',
          providerName: Provider.LOCAL,
          timezone: 0,
        })),
      });
      const exact = await db.user.create({
        data: {
          email: 'prefix%@example.test',
          providerName: Provider.LOCAL,
          timezone: 0,
        },
      });
      expect((await repo.getUserByEmail('PREFIX%@example.test'))?.id).toBe(exact.id);
    });

    it('matches literal % address only when that exact literal row exists', async () => {
      await db.user.create({
        data: {
          id: 'user-pct-local',
          email: 'a%b@example.com',
          providerName: Provider.LOCAL,
          timezone: 0,
        },
      });

      const foundPct = await repo.getUserByEmail('A%B@EXAMPLE.COM');
      expect(foundPct).toMatchObject({
        id: 'user-pct-local',
        email: 'a%b@example.com',
      });
    });
  }
);
