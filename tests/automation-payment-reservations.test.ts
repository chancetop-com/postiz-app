import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { AutomationRepository } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import { SubscriptionRepository } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

describe.skipIf(!process.env.DATABASE_URL)(
  'concurrent reservations on PostgreSQL',
  () => {
    const db = new PrismaClient();
    const repository = new PrismaRepository(db as never);
    afterAll(() => db.$disconnect());

    it('reserves the last run once, releases unsent failures and counts partial deliveries', async () => {
      const organizationId = randomUUID();
      const automationId = randomUUID();
      const runs = new AutomationRepository(
        repository,
        repository,
        repository,
        repository,
        repository
      );
      await db.organization.create({
        data: { id: organizationId, name: 'Reservation test' },
      });
      try {
        await db.automation.create({
          data: {
            id: automationId,
            organizationId,
            name: 'Replies',
            activated: true,
            platform: 'facebook',
            data: '{}',
          },
        });
        const senderId = randomUUID();
        const post = {
          organizationId,
          automationId,
          integrationId: 'channel',
          accountId: 'account',
          senderId,
          platform: 'facebook',
          text: 'comment',
        };
        const limits = {
          sinceLastRun: new Date(0),
          sinceMonthlyLimit: new Date(0),
          monthlyLimit: 5,
        };
        const admissions = await Promise.all(
          ['one', 'two'].map((eventId) =>
            runs.createRun({ ...post, eventId, releaseId: eventId }, limits)
          )
        );
        expect(admissions.filter(Boolean)).toHaveLength(1);
        const admitted = admissions.find(Boolean)!;
        expect(await runs.claimAction(admitted, 'reply')).toBe(true);
        await runs.updateRun(
          admitted,
          { replyId: 'reply', dispatchingAction: null },
          'reply'
        );
        await db.automation.update({
          where: { id: automationId },
          data: { activated: false },
        });
        expect(await runs.claimAction(admitted, 'dm')).toBe(false);
        expect(await runs.getRun(admitted)).toMatchObject({
          status: 'SENT',
          replyId: 'reply',
          messageId: null,
        });
        await db.automationRun.delete({ where: { id: admitted } });
        await db.automation.update({
          where: { id: automationId },
          data: { activated: true },
        });
        const ids = [randomUUID(), randomUUID()];
        await db.automationRun.createMany({
          data: ids.map((id) => ({
            id,
            organizationId,
            automationId,
            integrationId: id,
            accountId: id,
            senderId: id,
            platform: 'facebook',
            releaseId: id,
            eventId: id,
            text: 'Hello',
          })),
        });
        const from = new Date(Date.now() - 60_000);
        const reserve = (id: string) =>
          runs.reserveRun(organizationId, id, from, 1);
        const results = await Promise.all(ids.map(reserve));
        expect(results.filter(Boolean)).toHaveLength(1);
        const winner = ids[results.indexOf(true)];
        const other = ids[results.indexOf(false)];
        expect(await reserve(winner)).toBe(true);
        expect(await runs.countSentRuns(organizationId, from)).toBe(1);
        await runs.updateRun(winner, { status: 'FAILED' });
        expect(await reserve(other)).toBe(true);
        expect((await Promise.all([runs.claimAction(other, 'reply'), runs.claimAction(other, 'reply')])).sort()).toEqual([false, true]);
        expect(await runs.claimAction(other, 'dm')).toBe(false);
        await runs.updateRun(other, { status: 'FAILED' }, 'reply');
        expect(await runs.countSentRuns(organizationId, from)).toBe(1);
        await db.automationRun.update({where: {id: other}, data:{status:'QUEUED', dispatchingAction:null}});
        await runs.updateRun(other, {
          status: 'FAILED',
          replyId: 'posted-reply',
        });
        expect(await runs.countSentRuns(organizationId, from)).toBe(1);
      } finally {
        await db.automationRun.deleteMany({ where: { organizationId } });
        await db.automation.deleteMany({ where: { organizationId } });
        await db.organization.delete({ where: { id: organizationId } });
      }
    });

    it('deduplicates each payment destination and retries only a known failure', async () => {
      const subscriptions = new SubscriptionRepository(
        repository,
        repository,
        repository,
        repository,
        repository,
        { model: db }
      );
      const subscriptionId = randomUUID();
      const claim = (destination: string) =>
        subscriptions.claimFirstPayment(subscriptionId, 'invoice', destination);
      try {
        const claims = await Promise.allSettled([
          claim('leadjourney'),
          claim('leadjourney'),
        ]);
        const granted = claims.filter(r => r.status === 'fulfilled');
        expect(granted).toHaveLength(1);
        const leadAttempt = granted[0].value!;
        const pixelAttempt = (await claim('facebook-pixel'))!;
        expect(pixelAttempt).toBeTruthy();
        await subscriptions.finishFirstPayment(
          subscriptionId,
          pixelAttempt,
          true
        );
        expect(await claim('facebook-pixel')).toBeNull();
        await expect(claim('leadjourney')).rejects.toThrow('still leased');
        await db.firstPaymentConversion.updateMany({ where: { subscriptionId, destination: 'leadjourney' },
          data: { createdAt: new Date(Date.now() - 3600000) } });
        await expect(claim('leadjourney')).rejects.toThrow('Check leadjourney');
        await subscriptions.finishFirstPayment(
          subscriptionId,
          leadAttempt,
          false
        );
        const retry = await claim('leadjourney');
        expect(retry).toBeTruthy();
        await subscriptions.finishFirstPayment(
          subscriptionId,
          leadAttempt,
          true
        );
        await subscriptions.finishFirstPayment(subscriptionId, retry!, true);
        expect(await claim('leadjourney')).toBeNull();
      } finally {
        await db.firstPaymentConversion.deleteMany({
          where: { subscriptionId },
        });
      }
    });
  }
);
