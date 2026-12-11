import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import type { Email } from '@gitroom/orchestrator/signals/email.signal';
import { digestEmailWorkflow } from '@gitroom/orchestrator/workflows/digest.email.workflow';

const workflow = vi.hoisted(() => ({
  activities: {
    getUserOrgs: vi.fn(),
    claimReviewAskEmail: vi.fn(),
    sendEmailAsync: vi.fn(),
  },
  onSignal: undefined as undefined | ((messages: Email[]) => void),
  patched: vi.fn(),
}));

vi.mock('@temporalio/workflow', () => ({
  proxyActivities: () => workflow.activities,
  defineSignal: () => 'email',
  setHandler: (_name: string, handler: (messages: Email[]) => void) => {
    workflow.onSignal = handler;
  },
  condition: async () => {
    const event: Email = {
      eventId: 'publication-47',
      type: 'success',
      title: 'Publication confirmed',
      message: 'Scheduled item published.',
    };
    workflow.onSignal!([event]);
    workflow.onSignal!([event]);
  },
  sleep: async () => {},
  patched: workflow.patched,
  workflowInfo: () => ({ runId: 'synthetic-run' }),
  continueAsNew: async () => {},
}));

function member(id: string, daysOld: number) {
  return {
    id,
    email: id + '@example.test',
    createdAt: new Date(Date.now() - daysOld * 86_400_000),
    sendSuccessEmails: true,
    reviewAskedAt: null as Date | null,
    reviewAskCount: 0,
    reviewClickedAt: null as Date | null,
    reviewBannerClosedAt: null as Date | null,
    reviewOptOutAt: null as Date | null,
  };
}

function recipients() {
  const eligible = member('eligible', 60);
  const recent = member('recent', 1);
  const accounts = [eligible, recent];
  const lookup = (id: string) => accounts.find((account) => account.id === id)!;
  const users = new UsersService(
    {
      getReviewAsk: async (id: string) => lookup(id),
      claimReviewAsk: async (
        id: string,
        previous: Date | null,
        count: number
      ) => {
        const account = lookup(id);
        if (account.reviewAskedAt !== previous) return false;
        account.reviewAskedAt = new Date();
        account.reviewAskCount = count;
        return true;
      },
      setReviewAsk: async (
        id: string,
        field: 'reviewClickedAt' | 'reviewBannerClosedAt' | 'reviewOptOutAt'
      ) => {
        lookup(id)[field] ??= new Date();
      },
    } as never,
    undefined!,
    undefined!,
    undefined!
  );
  workflow.activities.getUserOrgs.mockResolvedValue({
    users: accounts.map((user) => ({ user })),
  });
  workflow.activities.claimReviewAskEmail.mockImplementation((id: string) =>
    users.claimReviewAskEmail(id)
  );
  return { users, eligible, recent };
}

beforeEach(() => {
  vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_fixture');
  vi.stubEnv('FRONTEND_URL', 'http://127.0.0.1:40814');
  vi.stubEnv('JWT_SECRET', 'local-digest-fixture');
  workflow.patched.mockReturnValue(true);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

it('delivers one occurrence per recipient and includes a signed review action only for the eligible account', async () => {
  const { users, eligible, recent } = recipients();
  await digestEmailWorkflow({ organizationId: 'synthetic-org' });
  const deliveries = workflow.activities.sendEmailAsync.mock.calls;
  expect(
    deliveries.map(([email, subject, , , , id]) => [email, subject, id])
  ).toEqual([
    [
      'eligible@example.test',
      'Publication confirmed',
      'digest_synthetic-run_eligible',
    ],
    [
      'recent@example.test',
      'Publication confirmed',
      'digest_synthetic-run_recent',
    ],
  ]);
  const [eligibleHtml, recentHtml] = deliveries.map(
    (delivery) => delivery[2] as string
  );
  expect(eligibleHtml.split('Scheduled item published.')).toHaveLength(2);
  expect(recentHtml).toBe('Scheduled item published.');
  expect(eligibleHtml).toContain('Review us on Trustpilot');
  expect(eligible.reviewAskCount).toBe(1);
  expect(eligible.reviewAskedAt).toBeInstanceOf(Date);
  expect(recent.reviewAskCount).toBe(0);
  const href = eligibleHtml.match(
    /href="([^"]+\/review-ask\/review\?[^"]+)"/
  )![1];
  const link = new URL(href);
  expect(link.origin).toBe('http://127.0.0.1:40814');
  expect(await users.getReviewAsk(eligible.id)).toMatchObject({ show: true });
  expect(
    await users.reviewAskLinkOpened('review', {
      user: link.searchParams.get('user')!,
      sig: link.searchParams.get('sig')!,
    })
  ).toEqual({ url: 'https://www.trustpilot.com/evaluate/postiz.com' });
  expect(eligible.reviewClickedAt).toBeInstanceOf(Date);
  expect(await users.getReviewAsk(eligible.id)).toEqual({ show: false });
});

it('continues an unmarked v1 run with its historical messages and delivery IDs', async () => {
  const { eligible } = recipients();
  workflow.patched.mockImplementation(
    (marker) => marker === 'digest-recipient-delivery-id'
  );
  await digestEmailWorkflow({ organizationId: 'synthetic-org' });
  expect(workflow.activities.claimReviewAskEmail).not.toHaveBeenCalled();
  expect(eligible.reviewAskCount).toBe(0);
  expect(
    workflow.activities.sendEmailAsync.mock.calls.map((delivery) => [
      delivery[2],
      delivery[5],
    ])
  ).toEqual([
    ['Scheduled item published.', 'digest_synthetic-run_eligible'],
    ['Scheduled item published.', 'digest_synthetic-run_recent'],
  ]);
});

it('keeps an otherwise eligible recipient’s banner and invitation hidden when Stripe is disabled', async () => {
  vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');
  const { users, eligible } = recipients();
  await digestEmailWorkflow({ organizationId: 'synthetic-org' });
  expect(
    workflow.activities.sendEmailAsync.mock.calls.map((delivery) => delivery[2])
  ).toEqual(['Scheduled item published.', 'Scheduled item published.']);
  expect(await users.getReviewAsk(eligible.id)).toEqual({ show: false });
  expect(eligible.reviewAskCount).toBe(0);
  expect(eligible.reviewAskedAt).toBeNull();
});

it('honors a recipient’s email opt-out independently of closing their calendar banner', async () => {
  const { users, eligible } = recipients();
  await users.setReviewAsk(eligible.id, { action: 'close' });
  expect(eligible.reviewBannerClosedAt).toBeInstanceOf(Date);
  expect(await users.getReviewAsk(eligible.id)).toEqual({ show: false });
  await digestEmailWorkflow({ organizationId: 'synthetic-org' });
  const html: string = workflow.activities.sendEmailAsync.mock.calls[0][2];
  const link = new URL(
    html.match(/href="([^"]+\/review-ask\/stop\?[^"]+)"/)![1]
  );
  expect(
    await users.reviewAskLinkOpened('stop', {
      user: link.searchParams.get('user')!,
      sig: link.searchParams.get('sig')!,
    })
  ).toEqual({ done: true });
  expect(eligible.reviewOptOutAt).toBeInstanceOf(Date);
  eligible.reviewAskedAt = new Date('2020-01-01');
  expect(await users.claimReviewAskEmail(eligible.id)).toBe('');
});

it.each([
  { daysSinceAsk: 15, count: 1, due: false },
  { daysSinceAsk: 40, count: 2, due: true },
  { daysSinceAsk: 40, count: 3, due: false },
  { daysSinceAsk: 400, count: 3, due: true },
])(
  'respects the email review schedule at $daysSinceAsk days after ask $count',
  async ({ daysSinceAsk, count, due }) => {
    const { eligible } = recipients();
    eligible.createdAt = new Date('2020-01-01');
    eligible.reviewAskedAt = new Date(Date.now() - daysSinceAsk * 86_400_000);
    eligible.reviewAskCount = count;
    await digestEmailWorkflow({ organizationId: 'synthetic-org' });
    const html: string = workflow.activities.sendEmailAsync.mock.calls[0][2];
    expect(html.includes('Review us on Trustpilot')).toBe(due);
  }
);


it.runIf(process.env.DATABASE_URL)(
  'omits a digest invitation when the recipient opts out during a claim',
  async () => {
    const db = new PrismaClient();
    const id = randomUUID();
    let signalRead!: () => void;
    let resume!: () => void;
    const read = new Promise<void>((resolve) => {
      signalRead = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const digestConnection = db.$extends({
      query: {
        user: {
          async findUnique({ args, query }) {
            const snapshot = await query(args);
            signalRead();
            await gate;
            return snapshot;
          },
        },
      },
    });
    try {
      await db.user.create({
        data: {
          id,
          email: id + '@example.test',
          providerName: 'LOCAL',
          timezone: 0,
          createdAt: new Date('2020-01-01'),
        },
      });
      const repository = new UsersRepository(
        new PrismaRepository(digestConnection as never),
        undefined!
      );
      const users = new UsersService(
        repository,
        undefined!,
        undefined!,
        undefined!
      );
      const invitation = users.claimReviewAskEmail(id);
      await read;
      await repository.setReviewAsk(id, 'reviewOptOutAt');
      resume();
      expect(await invitation).toBe('');
      expect(await db.user.findUniqueOrThrow({ where: { id } })).toMatchObject({
        reviewAskCount: 0,
        reviewAskedAt: null,
        reviewOptOutAt: expect.any(Date),
      });
    } finally {
      resume();
      await db.user.deleteMany({ where: { id } });
      await db.$disconnect();
    }
  }
);
