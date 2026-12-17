import {
  continueAsNew,
  proxyActivities,
  workflowInfo,
} from '@temporalio/workflow';
import type { DirectMessageMediaActivity } from '../activities/direct-message-media.activity';

const { transferDirectMessageMedia, expireDirectMessageMedia } =
  proxyActivities<DirectMessageMediaActivity>({
    taskQueue: 'main',
    startToCloseTimeout: '3 minutes',
    retry: {
      initialInterval: '5 seconds',
      maximumInterval: '5 minutes',
    },
  });

export async function directMessageMediaWorkflow(input: {
  attachmentId: string;
}) {
  return transferDirectMessageMedia(input);
}

export async function directMessageRetentionWorkflow() {
  while ((await expireDirectMessageMedia()).outcome === 'continue') {
    if (workflowInfo().continueAsNewSuggested) {
      await continueAsNew<typeof directMessageRetentionWorkflow>();
    }
  }
}
