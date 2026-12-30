import { hostname } from 'node:os';
import { Injectable } from '@nestjs/common';
import { activityInfo } from '@temporalio/activity';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';

@Injectable()
@Activity()
export class WorkerQueueProbeActivity {
  @ActivityMethod()
  async checkWorkerQueue() {
    const { taskQueue, workflowExecution, attempt } = activityInfo();
    return {
      queue: taskQueue,
      worker: hostname(),
      workflowId: workflowExecution.workflowId,
      attempt,
    };
  }
}
