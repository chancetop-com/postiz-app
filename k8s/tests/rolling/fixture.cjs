// Disposable Nest application. No database, platform or posting activity is registered.
const { Module } = require('@nestjs/common');
const { Activity, ActivityMethod } = require('nestjs-temporal-core');
const { Context } = require('@temporalio/activity');
const { resolve } = require('node:path');
const dist = resolve('apps/orchestrator/dist');
const { getTemporalModule } = require(dist +
  '/libraries/nestjs-libraries/src/temporal/temporal.module');
const { HealthController } = require(dist +
  '/apps/orchestrator/src/health.controller');

class SyntheticActivity {
  async measure(duration) {
    const { info } = Context.current();
    const record = {
      id: info.workflowExecution.workflowId,
      queue: info.taskQueue,
      pid: process.pid,
      attempt: info.attempt,
      start: Date.now(),
    };
    console.log('MEASURE ' + JSON.stringify(record));
    await Context.current().sleep(duration);
    return { ...record, end: Date.now() };
  }
}
ActivityMethod()(
  SyntheticActivity.prototype,
  'measure',
  Object.getOwnPropertyDescriptor(SyntheticActivity.prototype, 'measure')
);
Activity()(SyntheticActivity);

class AppModule {}
const workflows = process.env.PROBE_ONLY
  ? require.resolve(dist + '/apps/orchestrator/src/workflows')
  : require.resolve('./workflows.cjs');
const activities = process.env.PROBE_ONLY
  ? [
      require(dist +
        '/apps/orchestrator/src/activities/worker-queue-probe.activity')
        .WorkerQueueProbeActivity,
    ]
  : [SyntheticActivity];
Module({
  imports: [getTemporalModule(true, workflows, activities)],
  providers: activities,
  controllers: [HealthController],
})(AppModule);
module.exports = { AppModule };
