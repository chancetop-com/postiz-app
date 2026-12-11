import {
  condition,
  patched,
  workflowInfo,
  continueAsNew,
  proxyActivities,
  setHandler,
  sleep,
} from '@temporalio/workflow';
import { Email, emailSignal } from '../signals/email.signal';
import { EmailActivity } from '@gitroom/orchestrator/activities/email.activity';

const { getUserOrgs, sendEmailAsync, claimReviewAskEmail } =
  proxyActivities<EmailActivity>({
    startToCloseTimeout: '10 minute',
    taskQueue: 'main',
    cancellationType: 'ABANDON',
    retry: {
      maximumAttempts: 3,
      backoffCoefficient: 1,
      initialInterval: '2 minutes',
    },
  });

export async function digestEmailWorkflow({
  organizationId,
  queue = [],
}: {
  organizationId: string;
  queue?: Email[];
}) {
  // Decide at run start so a digest already collecting events keeps its original format.
  const includeReviewAsk = patched('review-ask-digest');
  setHandler(emailSignal, (data) => {
    for (const email of data) {
      if (
        !email.eventId ||
        !queue.some((item) => item.eventId === email.eventId)
      )
        queue.push(email);
    }
  });

  while (true) {
    await condition(() => queue.length > 0);
    await sleep(3600000);

    // Take a snapshot batch and immediately clear queue.
    const batch = queue.splice(0, queue.length);
    queue = [];

    const org = await getUserOrgs(organizationId);

    for (const user of org.users) {
      const allowFailure = user.user.sendFailureEmails ? 'fail' : null;
      const allowSuccess = user.user.sendSuccessEmails ? 'success' : null;

      const toSend = batch.filter(
        (email) =>
          email.type === allowFailure ||
          email.type === allowSuccess ||
          email.type === 'info'
      );

      if (toSend.length === 0) continue;

      const reviewAsk = includeReviewAsk
        ? await claimReviewAskEmail(user.user.id)
        : '';
      await sendEmailAsync(
        user.user.email,
        toSend.length === 1
          ? toSend[0].title
          : `[Postiz] Your latest notifications`,
        toSend.map((p) => p.message).join('<br/>') + reviewAsk,
        'bottom',
        undefined,
        patched('digest-recipient-delivery-id')
          ? `digest_${workflowInfo().runId}_${user.user.id}`
          : undefined
      );
    }

    return await continueAsNew({
      organizationId,
      queue,
    });
  }
}
