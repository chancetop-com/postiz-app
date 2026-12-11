import type { PrismaClient } from '@prisma/client';
import {
  PrismaRepository,
  type PrismaService,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { SubscriptionRepository } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.repository';

export function databaseCreditService(db: PrismaClient) {
  const models = new PrismaRepository(db as PrismaService);
  return new SubscriptionService(
    new SubscriptionRepository(
      models,
      models,
      models,
      models,
      models,
      models,
      models,
      new PrismaTransaction(db as PrismaService)
    ),
    undefined!,
    undefined!
  );
}

export async function chargesOnSavedMedia(db: PrismaClient, mediaId: string) {
  const rows = await db.$queryRaw`
    SELECT c.id, c.type, c.credits, c.source, c."organizationId", c."mediaId",
           m."organizationId" AS "mediaOwner", m.path
      FROM "Credits" c JOIN "Media" m ON m.id = c."mediaId"
     WHERE m.id = ${mediaId}`;
  console.info('Stored media and charge', JSON.stringify(rows));
  return rows;
}
