import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Client, Connection } from '@temporalio/client';
import {
  bundleWorkflowCode,
  NativeConnection,
  Worker,
} from '@temporalio/worker';
import { afterEach, expect, it, vi } from 'vitest';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

afterEach(() => vi.unstubAllEnvs());

it.each(['fail', 'info'] as const)(
  'uses failure preferences and plain subjects for a %s browser failure',
  async (type) => {
    vi.stubEnv('EMAIL_FROM_NAME', 'Test');
    vi.stubEnv('EMAIL_FROM_ADDRESS', 'from@example.test');
    const title = "We couldn't publish your post on A & B";
    vi.stubEnv('EMAIL_PROVIDER', '');
    const provider = {
      name: 'local',
      validateEnvKeys: [],
      sendEmail: vi.fn().mockResolvedValue(undefined),
    };
    const mail = new EmailService(undefined);
    mail.emailService = provider;
    const sendEmailsToOrg = vi.fn(async (_org, subject, message) => {
      await mail.sendEmailSync('test@example.org', subject, message);
    });
    await PostActivity.prototype.sendBrowserPublicationEmail.call(
      { _notificationService: { sendEmailsToOrg } },
      'org',
      'occurrence',
      { subject: title, message: title, type }
    );
    expect(sendEmailsToOrg).toHaveBeenCalledWith(
      'org',
      title,
      expect.stringContaining('A &amp; B'),
      'fail',
      'result_occurrence'
    );
    expect(provider.sendEmail.mock.calls[0][1]).toBe(title);
    expect(provider.sendEmail.mock.calls[0][2]).toContain('A &amp; B</h1>');
  }
);

it.skipIf(!process.env.BROWSER_TRACER_TEMPORAL)(
  'signals both a new and an existing digest once per publication across worker replay',
  async () => {
    const address = process.env.BROWSER_TRACER_TEMPORAL!;
    const connection = await Connection.connect({ address });
    const native = await NativeConnection.connect({ address });
    const namespace = 'browser-notice-' + randomUUID();
    const org = randomUUID();
    try {
      await connection.workflowService.registerNamespace({
        namespace,
        workflowExecutionRetentionPeriod: { seconds: 86400 },
      });
      await connection.operatorService.addSearchAttributes({
        namespace,
        searchAttributes: { organizationId: 1 },
      });
      const client = new Client({ connection, namespace });
      const workflowBundle = await bundleWorkflowCode({
        workflowsPath: resolve('apps/orchestrator/src/workflows/index.ts'),
      });
      const worker = await Worker.create({
        connection: native,
        namespace,
        taskQueue: 'main',
        workflowBundle,
      });
      await worker.runUntil(async () => {
        for (const id of ['first', 'second']) {
          const handle = await client.workflow.start(
            'browserPublicationNotificationWorkflow',
            {
              workflowId: id,
              taskQueue: 'main',
              args: [
                org,
                id,
                { type: 'success', subject: 'A & B', message: 'A & B' },
              ],
            }
          );
          await handle.result();
          const history = await handle.fetchHistory();
          expect(
            history.events?.filter(
              (e) => e.externalWorkflowExecutionSignaledEventAttributes
            )
          ).toHaveLength(1);
          await Worker.runReplayHistory({ workflowBundle }, history);
        }
        const digest = client.workflow.getHandle(
          'digest_email_workflow_' + org
        );
        const history = await digest.fetchHistory();
        const signals = history.events?.flatMap(
          (e) => e.workflowExecutionSignaledEventAttributes || []
        );
        expect(signals).toHaveLength(2);
        expect(
          signals?.map(
            (signal) =>
              JSON.parse(
                Buffer.from(signal.input!.payloads![0].data!).toString()
              )[0]
          )
        ).toEqual(
          ['first', 'second'].map((eventId) => ({
            eventId,
            type: 'success',
            title: 'A & B',
            message: 'A &amp; B',
          }))
        );
        await digest.terminate();
      });
    } finally {
      await native.close();
      await connection.close();
    }
  },
  90000
);

it('reuses a recipient delivery ID on retry and gives the next digest its own ID', async () => {
  const sendEmailAsync = vi.fn();
  const run = { runId: 'batch-a' };
  vi.doMock('@temporalio/workflow', () => ({
    proxyActivities: () => ({
      getUserOrgs: async () => ({
        users: [
          {
            user: {
              id: 'member',
              email: 'member@example.test',
              sendSuccessEmails: true,
            },
          },
        ],
      }),
      sendEmailAsync,
      claimReviewAskEmail: async () => '',
    }),
    defineSignal: () => 'email',
    setHandler: () => {},
    condition: async () => {},
    sleep: async () => {},
    patched: () => true,
    workflowInfo: () => run,
    continueAsNew: async () => {},
  }));
  try {
    const { digestEmailWorkflow } = await import(
      '@gitroom/orchestrator/workflows/digest.email.workflow'
    );
    for (const batch of ['batch-a', 'batch-a', 'batch-b']) {
      run.runId = batch;
      await digestEmailWorkflow({
        organizationId: 'org',
        queue: [{ type: 'success', title: 'Success', message: 'Published' }],
      });
    }
    expect(sendEmailAsync.mock.calls.map((args) => args[5])).toEqual([
      'digest_batch-a_member',
      'digest_batch-a_member',
      'digest_batch-b_member',
    ]);
  } finally {
    vi.doUnmock('@temporalio/workflow');
  }
});

it('retries a signal after a closed or full digest run explicitly rejects it', async () => {
  const { ApplicationFailure } = await import('@temporalio/common');
  const signal = vi
    .fn()
    .mockRejectedValueOnce(
      ApplicationFailure.create({ type: 'ExternalWorkflowExecutionNotFound' })
    )
    .mockRejectedValueOnce(
      ApplicationFailure.create({ type: 'SignalCountLimitExceeded' })
    )
    .mockResolvedValue(undefined);
  const sleep = vi.fn();
  vi.doMock('@temporalio/workflow', () => ({
    patched: () => true,
    startChild: async () => {},
    getExternalWorkflowHandle: () => ({ signal }),
    proxyActivities: () => ({}),
    defineSignal: () => 'email',
    sleep,
  }));
  try {
    const { browserPublicationNotificationWorkflow } = await import(
      '@gitroom/orchestrator/workflows/browser-publication-notification.workflow'
    );
    await browserPublicationNotificationWorkflow('org', 'occurrence', {
      type: 'success',
      subject: 'Posted',
      message: 'Posted',
    });
    expect(sleep.mock.calls).toEqual([['1 second'], ['10 minutes']]);
    expect(signal).toHaveBeenCalledTimes(3);
    expect(signal.mock.calls[2]).toEqual(signal.mock.calls[0]);
  } finally {
    vi.doUnmock('@temporalio/workflow');
  }
});
