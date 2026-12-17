import { proxyActivities } from '@temporalio/workflow';
import type { DirectMessageDeletionActivity } from '../activities/direct-message-deletion.activity';

const { deleteDirectMessages } = proxyActivities<DirectMessageDeletionActivity>(
  {
    taskQueue: 'main',
    startToCloseTimeout: '10 minutes',
    retry: {
      initialInterval: '5 seconds',
      maximumInterval: '5 minutes',
    },
  }
);

export async function directMessageDeletionWorkflow(input: {
  deletionId: string;
}) {
  return deleteDirectMessages(input);
}
