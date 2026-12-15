import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  Module,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, Provider, Role } from '@prisma/client';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { UsersController } from '@gitroom/backend/api/routes/users.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

const workflow = vi.hoisted(() => ({
  activities: {
    getUserOrgs: vi.fn(),
    claimReviewAskEmail: vi.fn(),
    sendEmailAsync: vi.fn(),
  },
  onSignal: undefined as
    | undefined
    | ((messages: Array<{ eventId?: string; type: string; title: string; message: string }>) => void),
}));

vi.mock('@temporalio/workflow', () => ({
  proxyActivities: () => workflow.activities,
  defineSignal: () => 'email',
  setHandler: (
    _name: string,
    handler: (
      messages: Array<{ eventId?: string; type: string; title: string; message: string }>
    ) => void
  ) => {
    workflow.onSignal = handler;
  },
  condition: async () => {
    const event = {
      eventId: 'publication-dedup-1',
      type: 'success',
      title: 'Publication confirmed',
      message: 'Scheduled item published.',
    };
    workflow.onSignal!([event]);
    workflow.onSignal!([event]);
  },
  sleep: async () => {},
  patched: () => true,
  workflowInfo: () => ({ runId: 'run-email-11' }),
  continueAsNew: async () => {},
}));

import { digestEmailWorkflow } from '@gitroom/orchestrator/workflows/digest.email.workflow';

describe('Ticket 11: channel-status email switch (HTTP DTO, NotificationService, SAU & digest invariants)', () => {
  const userState = {
    id: 'user-1',
    email: 'merchant@example.test',
    sendSuccessEmails: true,
    sendFailureEmails: true,
    sendStreakEmails: true,
    sendInfoEmails: true,
  };
  const secondMember = {
    id: 'user-2',
    email: 'teammate@example.test',
    sendSuccessEmails: true,
    sendFailureEmails: true,
    sendStreakEmails: true,
    sendInfoEmails: true,
  };

  const createdNotifications: Array<{
    organizationId: string;
    content: string;
    link?: string;
  }> = [];
  const startedEmails: Array<{
    workflowId: string;
    to: string;
    subject: string;
    html: string;
    deliveryId?: string;
  }> = [];

  let app: INestApplication;
  let baseUrl = '';
  let notificationService: NotificationService;
  let usersRepo: UsersRepository;
  let orgRepo: OrganizationRepository;

  beforeAll(async () => {
    const fakePrisma = {
      model: {
        user: {
          findUnique: async ({ where, select }: any) => {
            if (where.id !== userState.id) return null;
            const out: Record<string, any> = {};
            for (const key of Object.keys(select || {})) {
              if (select[key]) out[key] = (userState as any)[key];
            }
            return out;
          },
          update: async ({ where, data }: any) => {
            if (where.id !== userState.id) throw new Error('User not found');
            Object.assign(userState, data);
            return { id: userState.id };
          },
        },
        organization: {
          findUnique: async ({ where, select }: any) => {
            if (where.id !== 'org-1') return null;
            const userSelect = select.users.select.user.select;
            const project = (member: typeof userState) => {
              const obj: Record<string, any> = {};
              for (const key of Object.keys(userSelect)) {
                if (userSelect[key]) obj[key] = (member as any)[key];
              }
              return { user: obj };
            };
            return {
              users: [project(userState), project(secondMember)],
            };
          },
        },
        notifications: {
          create: async ({ data }: any) => {
            createdNotifications.push(data);
            return data;
          },
        },
      },
    } as any;

    usersRepo = new UsersRepository(fakePrisma, fakePrisma);
    orgRepo = new OrganizationRepository(fakePrisma, fakePrisma, fakePrisma, fakePrisma);
    const notifRepo = new NotificationsRepository(fakePrisma, fakePrisma);

    const temporalStub = {
      client: {
        getRawClient: () => ({
          workflow: {
            start: async (_name: string, opts: any) => {
              const payload = opts.args[0];
              startedEmails.push({
                workflowId: opts.workflowId,
                to: payload.to,
                subject: payload.subject,
                html: payload.html,
                deliveryId: opts.workflowIdReusePolicy ? opts.workflowId : undefined,
              });
            },
          },
        }),
      },
    } as any;

    const emailService = new EmailService(temporalStub);
    notificationService = new NotificationService(
      notifRepo,
      emailService,
      orgRepo,
      temporalStub
    );
    const usersService = new UsersService(
      usersRepo,
      orgRepo,
      {} as any,
      notificationService
    );

    @Module({
      controllers: [UsersController],
      providers: [
        { provide: UsersService, useValue: usersService },
        { provide: SubscriptionService, useValue: {} },
        { provide: PaymentService, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: OrganizationService, useValue: {} },
        { provide: TrackService, useValue: {} },
      ],
    })
    class TestUsersModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [TestUsersModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    app.use((req: any, _res: any, next: any) => {
      req.user = { id: userState.id };
      req.org = { id: 'org-1' };
      next();
    });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  beforeEach(() => {
    userState.sendSuccessEmails = true;
    userState.sendFailureEmails = true;
    userState.sendStreakEmails = true;
    userState.sendInfoEmails = true;
    secondMember.sendSuccessEmails = true;
    secondMember.sendFailureEmails = true;
    secondMember.sendStreakEmails = true;
    secondMember.sendInfoEmails = true;
    createdNotifications.length = 0;
    startedEmails.length = 0;
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /user/email-notifications defaults sendInfoEmails=true and DTO rejects missing or non-boolean sendInfoEmails', async () => {
    const initialRes = await fetch(`${baseUrl}/user/email-notifications`);
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toEqual({
      sendSuccessEmails: true,
      sendFailureEmails: true,
      sendStreakEmails: true,
      sendInfoEmails: true,
    });

    const missingFieldRes = await fetch(`${baseUrl}/user/email-notifications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
      }),
    });
    expect(missingFieldRes.status).toBe(400);

    const nonBooleanRes = await fetch(`${baseUrl}/user/email-notifications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
        sendInfoEmails: 'false',
      }),
    });
    expect(nonBooleanRes.status).toBe(400);

    const updateRes = await fetch(`${baseUrl}/user/email-notifications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
        sendInfoEmails: false,
      }),
    });
    expect(updateRes.status).toBe(201);

    const afterRes = await fetch(`${baseUrl}/user/email-notifications`);
    expect(afterRes.status).toBe(200);
    expect(await afterRes.json()).toEqual({
      sendSuccessEmails: true,
      sendFailureEmails: true,
      sendStreakEmails: true,
      sendInfoEmails: false,
    });
  });

  it('suppresses only info-class emails when sendInfoEmails=false while preserving in-app notifications, fail/success mail, and SAU fail-normalized mail', async () => {
    // 1. Default on: both members receive info email and 1 in-app notification is created
    await notificationService.inAppNotification(
      'org-1',
      'Reconnect Instagram',
      'Please reconnect Instagram channel',
      true,
      false,
      'info',
      '/launches'
    );
    expect(createdNotifications).toHaveLength(1);
    expect(createdNotifications[0]).toEqual({
      organizationId: 'org-1',
      content: 'Please reconnect Instagram channel',
      link: '/launches',
    });
    expect(startedEmails.map((e) => e.to)).toEqual([
      'merchant@example.test',
      'teammate@example.test',
    ]);

    startedEmails.length = 0;
    createdNotifications.length = 0;

    // 2. Turn off sendInfoEmails for user-1 via HTTP endpoint
    const offRes = await fetch(`${baseUrl}/user/email-notifications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
        sendInfoEmails: false,
      }),
    });
    expect(offRes.status).toBe(201);

    // Info notification still writes in-app notification BEFORE email filter,
    // skips user-1, and still emails user-2 whose sendInfoEmails=true.
    await notificationService.inAppNotification(
      'org-1',
      'Channel disabled',
      'Channel X is disabled',
      true,
      false,
      'info',
      '/launches'
    );
    expect(createdNotifications).toHaveLength(1);
    expect(startedEmails.map((e) => e.to)).toEqual(['teammate@example.test']);

    // If every org user turns off sendInfoEmails, in-app notification still persists with 0 info emails
    secondMember.sendInfoEmails = false;
    startedEmails.length = 0;
    createdNotifications.length = 0;
    await notificationService.inAppNotification(
      'org-1',
      'Channel needs reconnect',
      'Reconnect X channel',
      true,
      false,
      'info',
      '/launches'
    );
    expect(createdNotifications).toHaveLength(1);
    expect(startedEmails).toHaveLength(0);

    // 3. Failure-class and success-class mail remain unaffected by sendInfoEmails=false
    await notificationService.sendEmailsToOrg(
      'org-1',
      'Post failed',
      'Failed to publish post',
      'fail'
    );
    expect(startedEmails.map((e) => e.to)).toEqual([
      'merchant@example.test',
      'teammate@example.test',
    ]);

    startedEmails.length = 0;
    await notificationService.sendEmailsToOrg(
      'org-1',
      'Post succeeded',
      'Published post',
      'success'
    );
    expect(startedEmails.map((e) => e.to)).toEqual([
      'merchant@example.test',
      'teammate@example.test',
    ]);

    // 4. SAU browser review/revocation notices (normalized to 'fail') still send when sendInfoEmails=false
    startedEmails.length = 0;
    await PostActivity.prototype.sendBrowserPublicationEmail.call(
      { _notificationService: notificationService },
      'org-1',
      'wf-sau-1',
      {
        subject: 'Browser binding revoked',
        message: 'Re-bind profile',
        type: 'info',
      }
    );
    expect(startedEmails.map((e) => [e.to, e.workflowId])).toEqual([
      ['merchant@example.test', 'browser_review_result_wf-sau-1_user-1'],
      ['teammate@example.test', 'browser_review_result_wf-sau-1_user-2'],
    ]);

    // Turning off sendFailureEmails suppresses the normalized SAU failure email
    userState.sendFailureEmails = false;
    startedEmails.length = 0;
    await PostActivity.prototype.sendBrowserPublicationEmail.call(
      { _notificationService: notificationService },
      'org-1',
      'wf-sau-2',
      {
        subject: 'Browser review needed',
        message: 'Check account',
        type: 'fail',
      }
    );
    expect(startedEmails.map((e) => e.to)).toEqual(['teammate@example.test']);
  });

  it('preserves digest deduplication and per-recipient delivery IDs when sendInfoEmails=false', async () => {
    workflow.activities.getUserOrgs.mockResolvedValue({
      users: [
        {
          user: {
            id: 'user-1',
            email: 'merchant@example.test',
            sendSuccessEmails: true,
            sendFailureEmails: true,
            sendInfoEmails: false,
          },
        },
        {
          user: {
            id: 'user-2',
            email: 'teammate@example.test',
            sendSuccessEmails: true,
            sendFailureEmails: true,
            sendInfoEmails: true,
          },
        },
      ],
    });
    workflow.activities.claimReviewAskEmail.mockResolvedValue('');

    await digestEmailWorkflow({ organizationId: 'org-1' });

    const calls = workflow.activities.sendEmailAsync.mock.calls;
    expect(calls.map(([to, subject, body, , , id]) => [to, subject, body, id])).toEqual([
      [
        'merchant@example.test',
        'Publication confirmed',
        'Scheduled item published.',
        'digest_run-email-11_user-1',
      ],
      [
        'teammate@example.test',
        'Publication confirmed',
        'Scheduled item published.',
        'digest_run-email-11_user-2',
      ],
    ]);
  });
});

describe.skipIf(!process.env.DATABASE_URL)(
  'Ticket 11: Postgres 17 sendInfoEmails default & persistence',
  () => {
    const schema = 'email_switch_test_' + randomUUID().replaceAll('-', '');
    const adminDb = new PrismaClient();
    let createdSchema = false;
    let db: PrismaClient;

    beforeAll(async () => {
      await adminDb.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      createdSchema = true;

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
    });

    afterAll(async () => {
      await db?.$disconnect();
      if (createdSchema) {
        await adminDb.$executeRawUnsafe(
          `DROP SCHEMA IF EXISTS "${schema}" CASCADE`
        );
      }
      await adminDb.$disconnect();
    });

    it('defaults sendInfoEmails=true on new User rows, persists updates, and filters info mail in NotificationService', async () => {
      const userId = randomUUID();
      const orgId = randomUUID();

      await db.user.create({
        data: {
          id: userId,
          email: `info-${userId}@example.test`,
          providerName: Provider.LOCAL,
          timezone: 0,
        },
      });
      await db.organization.create({
        data: {
          id: orgId,
          name: 'Info Test Org',
          apiKey: 'key-' + userId,
          users: {
            create: {
              userId,
              role: Role.SUPERADMIN,
            },
          },
        },
      });

      const repoWrapper = { model: db } as never;
      const usersRepo = new UsersRepository(repoWrapper, repoWrapper);
      const orgRepo = new OrganizationRepository(
        repoWrapper,
        repoWrapper,
        repoWrapper,
        repoWrapper
      );
      const notifRepo = new NotificationsRepository(repoWrapper, repoWrapper);

      expect(await usersRepo.getEmailNotifications(userId)).toEqual({
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
        sendInfoEmails: true,
      });

      const orgUsersBefore = await orgRepo.getAllUsersOrgs(orgId);
      expect(orgUsersBefore?.users[0]?.user.sendInfoEmails).toBe(true);

      await usersRepo.updateEmailNotifications(userId, {
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
        sendInfoEmails: false,
      });

      expect(await usersRepo.getEmailNotifications(userId)).toEqual({
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
        sendInfoEmails: false,
      });

      const orgUsersAfter = await orgRepo.getAllUsersOrgs(orgId);
      expect(orgUsersAfter?.users[0]?.user.sendInfoEmails).toBe(false);

      const sent: Array<{ to: string; subject: string }> = [];
      const notifService = new NotificationService(
        notifRepo,
        {
          sendEmail: vi.fn(async (to: string, subject: string) => {
            sent.push({ to, subject });
          }),
          trySendEmail: vi.fn(),
          hasProvider: () => true,
        } as never,
        orgRepo,
        { client: { getRawClient: () => null } } as never
      );

      await notifService.inAppNotification(
        orgId,
        'Reconnect channel',
        'Channel needs reconnect',
        true,
        false,
        'info',
        '/launches'
      );

      // In-app notification row created in DB while info email is suppressed
      const rows = await db.notifications.findMany({
        where: { organizationId: orgId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.content).toBe('Channel needs reconnect');
      expect(sent).toHaveLength(0);

      // Fail-class email still delivers
      await notifService.sendEmailsToOrg(
        orgId,
        'Post failed',
        'Failure detail',
        'fail'
      );
      expect(sent).toEqual([
        { to: `info-${userId}@example.test`, subject: 'Post failed' },
      ]);
    });
  }
);
