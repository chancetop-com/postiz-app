import {
  getExternalWorkflowHandle,
  patched,
  proxyActivities,
  startChild,
  sleep,
} from '@temporalio/workflow';
import {
  ApplicationFailure,
  defineSearchAttributeKey,
  WorkflowExecutionAlreadyStartedError,
} from '@temporalio/common';
import escape from 'lodash/escape';
import { emailSignal } from '../signals/email.signal';
import type { PostActivity } from '../activities/post.activity';
import type { BrowserPublicationNotice } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/publication-notice';

const { sendBrowserPublicationEmail } = proxyActivities<PostActivity>({
  taskQueue: 'main',
  startToCloseTimeout: '2 minutes',
});

const { sendWebhooks } = proxyActivities<PostActivity>({
  taskQueue: 'main',
  startToCloseTimeout: '5 minutes',
  retry: { maximumAttempts: 1 },
});

// The signal is a durable command in the publication workflow history. Replaying
// that workflow after a worker crash cannot enqueue an already delivered email.
async function signalSuccessDigest(
  orgId: string,
  eventId: string,
  notice: BrowserPublicationNotice
) {
  const digestId = 'digest_email_workflow_' + orgId;
  for (;;) {
    try {
      await startChild('digestEmailWorkflow', {
        workflowId: digestId,
        taskQueue: 'main',
        parentClosePolicy: 'ABANDON',
        args: [{ organizationId: orgId }],
        typedSearchAttributes: [
          {
            key: defineSearchAttributeKey('organizationId', 'TEXT'),
            value: orgId,
          },
        ],
      });
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error;
    }
    try {
      await getExternalWorkflowHandle(digestId).signal(emailSignal, [
        {
          eventId,
          title: notice.subject,
          message: escape(notice.message),
          type: 'success',
        },
      ]);
      return;
    } catch (error) {
      if (!(error instanceof ApplicationFailure)) throw error;
      if (error.type === 'ExternalWorkflowExecutionNotFound') {
        // The previous digest closed between start and signal.
        await sleep('1 second');
      } else if (error.type === 'SignalCountLimitExceeded') {
        // This run is full. The hourly digest continues as new after delivery.
        await sleep('10 minutes');
      } else {
        throw error;
      }
    }
  }
}

export async function browserPublicationNotificationWorkflow(
  organizationId: string,
  workflowId: string,
  notice: BrowserPublicationNotice
) {
  const { webhookPost, ...email } = notice;
  await Promise.all([
    email.type === 'success' &&
    patched('browser-success-digest-workflow-signal')
      ? signalSuccessDigest(organizationId, workflowId, email)
      : sendBrowserPublicationEmail(organizationId, workflowId, email),
    webhookPost &&
      sendWebhooks(
        webhookPost.id,
        organizationId,
        webhookPost.integration.id,
        webhookPost
      ).catch(() => undefined),
  ]);
}
