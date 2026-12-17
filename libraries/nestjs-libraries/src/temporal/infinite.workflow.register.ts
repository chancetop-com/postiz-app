import { scheduledRetentionCutoff } from '../database/prisma/direct-messages/media.retention';
import {
  Global,
  Injectable,
  Logger,
  Module,
  OnModuleInit,
} from '@nestjs/common';
import { directMessagesEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { TemporalService } from 'nestjs-temporal-core';

@Injectable()
export class InfiniteWorkflowRegister implements OnModuleInit {
  constructor(private _temporalService: TemporalService) {}

  async onModuleInit(): Promise<void> {
    if (!!process.env.RUN_CRON) {
      if (scheduledRetentionCutoff()) {
        try {
          await this._temporalService.client
            .getRawClient()
            .workflow.start('directMessageRetentionWorkflow', {
              workflowId: 'direct-message-retention',
              taskQueue: 'main',
              cronSchedule: '0 * * * *',
            });
        } catch (error) {
          // A running cron owns this ID across replicas and restarts.
          if (
            !(error instanceof Error) ||
            error.name !== 'WorkflowExecutionAlreadyStartedError'
          ) {
            Logger.warn({
              operation: 'directMessageRetentionSchedule',
              outcome: 'failed',
            });
          }
        }
      }
      if (
        directMessagesEnabled() &&
        !['false', '0'].includes(process.env.RUN_CRON)
      ) {
        try {
          // The fixed workflow ID keeps the daily cron unique across API replicas.
          await this._temporalService.client
            .getRawClient()
            .workflow.start('directMessageReconciliationWorkflow', {
              workflowId: 'direct-message-reconciliation',
              taskQueue: 'main',
              cronSchedule: '0 3 * * *',
            });
        } catch {
          // Another instance can already own the schedule.
        }
      }
      try {
        await this._temporalService.client
          ?.getRawClient()
          ?.workflow?.start('missingPostWorkflow', {
            workflowId: 'missing-post-workflow',
            taskQueue: 'main',
          });
      } catch (err) {}

      try {
        await this._temporalService.client
          ?.getRawClient()
          ?.workflow?.start('automationCleanupWorkflow', {
            workflowId: 'automation-cleanup-workflow',
            taskQueue: 'main',
          });
      } catch (err) {}
    }
  }
}

@Global()
@Module({
  imports: [],
  controllers: [],
  providers: [InfiniteWorkflowRegister],
  get exports() {
    return this.providers;
  },
})
export class InfiniteWorkflowRegisterModule {}
