import {
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
// Schedule the next attempt after completion so slow sweeps never
// overlap. Each instance owns a timer and can shut down independently.
export abstract class DirectMessageRecovery
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private timer?: NodeJS.Timeout;
  private stopped = false;

  protected constructor(
    private readonly operation: string,
    private readonly job: { recover(): Promise<unknown> }
  ) {}

  onApplicationBootstrap() {
    return this.recover();
  }

  private async recover() {
    try {
      await this.job.recover();
    } catch {
      Logger.warn({
        operation: this.operation,
        outcome: 'retry',
      });
    }
    if (!this.stopped) {
      this.timer = setTimeout(() => this.recover(), 30000);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
  }
}
