const { proxyActivities } = require('@temporalio/workflow');

exports.measureWorkflow = async function (taskQueue, duration) {
  return proxyActivities({
    taskQueue,
    startToCloseTimeout: '10s',
    retry: { maximumAttempts: 1 },
  }).measure(duration);
};
