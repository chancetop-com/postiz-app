const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:net');
const { createInterface } = require('node:readline');
const { setTimeout: wait } = require('node:timers/promises');
const { Client, Connection } = require('@temporalio/client');
const { launch } = require('./startup.cjs');

const address = process.env.ROLLING_TEMPORAL;
assert.match(
  address ?? '',
  /^127\.0\.0\.1:\d+$/,
  'provide a dedicated disposable loopback Temporal dev server'
);
const namespace = 'rolling-check';

test('the health endpoint queries the configured Temporal namespace', async (t) => {
  const { Module } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const {
    HealthController,
  } = require('../../../apps/orchestrator/dist/apps/orchestrator/src/health.controller');
  class HealthApp {}
  Module({ controllers: [HealthController] })(HealthApp);
  const app = await NestFactory.create(HealthApp, { logger: false });
  await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const url = (await app.getUrl()) + '/health/status';
  process.env.TEMPORAL_ADDRESS = address;
  process.env.TEMPORAL_NAMESPACE = 'absent-' + randomUUID();
  assert.equal((await fetch(url)).status, 500);
  process.env.TEMPORAL_NAMESPACE = namespace;
  assert.equal((await fetch(url)).status, 200);
});

async function start(t, settings = {}) {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  const { child, exited } = launch(t, {
    TEMPORAL_ADDRESS: address,
    TEMPORAL_NAMESPACE: namespace,
    ORCHESTRATOR_PORT: String(port),
    ...settings,
  });
  const started = [];
  const output = createInterface({ input: child.stdout });
  output.on('line', (line) => {
    if (line.startsWith('MEASURE ')) started.push(JSON.parse(line.slice(8)));
  });
  // Each kubelet probe opens a fresh connection. A reused socket can still
  // carry a final response while the server closes the listening socket.
  const health = () =>
    fetch('http://127.0.0.1:' + port + '/health/status', {
      headers: { connection: 'close' },
    })
      .then((r) => r.status)
      .catch(() => 0);
  for (let i = 0; i < 300; i++) {
    if (child.exitCode != null || child.signalCode)
      assert.fail('orchestrator exited at startup');
    if ((await health()) === 200)
      return { started, exited, health, stop: () => child.kill('SIGTERM') };
    await wait(100);
  }
  assert.fail('orchestrator failed to start');
}

async function workflowClient(t) {
  const connection = await Connection.connect({ address });
  t.after(() => connection.close());
  return new Client({ connection, namespace }).workflow;
}

async function connect(t) {
  const workflow = await workflowClient(t);
  return (queue, ms = 650) =>
    workflow.start('measureWorkflow', {
      taskQueue: 'main',
      args: [queue, ms],
      workflowId: 'probe-' + randomUUID(),
      workflowExecutionTimeout: '30s',
    });
}

test('in-flight work finishes before orchestrator exit on container termination', async (t) => {
  const measure = await connect(t);
  const workers = await Promise.all([start(t), start(t)]);
  const task = await measure('reddit', 2500);
  for (let i = 0; i < 500 && !workers.some((w) => w.started.length); i++)
    await wait(20);
  const first = workers.find((w) => w.started.length);
  assert.ok(first, 'no worker took the in-flight activity');
  assert.equal(first.started[0]?.id, task.workflowId);
  first.stop();
  for (let i = 0; i < 50 && (await first.health()); i++) await wait(20);
  assert.equal(await first.health(), 0);
  const during = await Promise.all(
    Array.from({ length: 12 }, () => measure('x', 100))
  );
  assert.deepEqual(await first.exited, [0, null]);
  const done = await task.result();
  assert.equal(done.attempt, 1);
  assert.equal(done.id, task.workflowId);
  const continued = await Promise.all(during.map((h) => h.result()));
  assert.ok(
    continued.some((r) => r.start < done.end),
    'survivor worked during drain'
  );
  assert.ok(continued.every((r) => r.pid !== done.pid));
  assert.equal(first.started.length, 1);
  const after = await (await measure('reddit')).result();
  assert.equal(after.pid, continued[0].pid);
  assert.equal(after.attempt, 1);
  console.log(
    'Retired and surviving process',
    done.pid,
    after.pid,
    'drained ms',
    done.end - done.start
  );
});

async function batch(
  measure,
  workers,
  queue,
  { count, expectedPeaks, durationMs = 650 }
) {
  const tasks = await Promise.all(
    Array.from({ length: count }, () => measure(queue, durationMs))
  );
  const rows = await Promise.all(tasks.map((h) => h.result()));
  const ids = new Set(tasks.map((h) => h.workflowId));
  assert.equal(ids.size, count);
  for (const row of rows) {
    assert.ok(ids.has(row.id));
    assert.equal(row.queue, queue);
    assert.equal(row.attempt, 1);
  }
  const starts = workers.flatMap((w) => w.started.filter((r) => ids.has(r.id)));
  assert.deepEqual(starts.map((r) => r.id).sort(), [...ids].sort());
  assert.deepEqual(rows.map((r) => r.id).sort(), [...ids].sort());
  // Intervals are half-open. Both processes use the same host clock.
  function peak(intervals) {
    return Math.max(
      0,
      ...intervals.map(
        ({ start }) =>
          intervals.filter((r) => r.start <= start && start < r.end).length
      )
    );
  }
  const perProcess = workers.map((w) =>
    peak(rows.filter((r) => w.started.some((e) => e.pid === r.pid)))
  );
  const combined = peak(rows);
  console.log('peaks', queue, { count, perProcess, combined });
  assert.deepEqual(perProcess, expectedPeaks);
  assert.equal(
    combined,
    expectedPeaks.reduce((sum, n) => sum + n)
  );
}

test('default runtime limits for one Worker and two overlapping Workers', async (t) => {
  const measure = await connect(t);
  const first = await start(t);
  await batch(measure, [first], 'reddit', { count: 2, expectedPeaks: [1] });
  await batch(measure, [first], 'x', {
    count: 12,
    expectedPeaks: [10],
    durationMs: 1200,
  });
  const both = [first, await start(t)];
  for (let i = 0; i < 3; i++)
    await batch(measure, both, 'reddit', { count: 2, expectedPeaks: [1, 1] });
  await batch(measure, both, 'x', {
    count: 24,
    expectedPeaks: [10, 10],
    durationMs: 1200,
  });
});

test('runtime divisor applies per Worker, floors and keeps a slot for small queues', async (t) => {
  const measure = await connect(t);
  const both = await Promise.all(
    ['2', '3'].map((divider) =>
      start(t, { WORKER_CONCURRENCY_DIVIDER: divider })
    )
  );
  await batch(measure, both, 'x', {
    count: 12,
    expectedPeaks: [5, 3],
    durationMs: 1200,
  });
  await batch(measure, both, 'reddit', { count: 4, expectedPeaks: [1, 1] });
});

test('only the second Worker excludes Reddit while both still consume X', async (t) => {
  const measure = await connect(t);
  const both = await Promise.all([
    start(t),
    start(t, { EXCLUDE_QUEUE: 'reddit' }),
  ]);
  await batch(measure, both, 'reddit', { count: 3, expectedPeaks: [1, 0] });
  await batch(measure, both, 'x', {
    count: 24,
    expectedPeaks: [10, 10],
    durationMs: 1200,
  });
});

test('recover an abandoned queue with the same non-posting workflow', async (t) => {
  const workflow = await workflowClient(t);
  const excluded = await start(t, { EXCLUDE_QUEUE: 'reddit', PROBE_ONLY: '1' });
  const handle = await workflow.start('workerQueueProbeWorkflow', {
    taskQueue: 'main',
    args: ['reddit'],
    workflowId: 'probe-' + randomUUID(),
    workflowExecutionTimeout: '60s',
  });
  try {
    let pending;
    for (let i = 0; i < 60 && !pending; i++) {
      pending = (await handle.describe()).raw.pendingActivities?.[0];
      if (!pending) await wait(100);
    }
    assert.equal(pending?.activityType?.name, 'checkWorkerQueue');
    assert.equal(
      await excluded.health(),
      200,
      'HTTP can be healthy while the queue stalls'
    );
    await start(t, { PROBE_ONLY: '1' });
    const result = await handle.result();
    assert.equal(result.queue, 'reddit');
    assert.equal(result.workflowId, handle.workflowId);
    assert.equal(result.attempt, 1);
    assert.ok(result.worker);
    const { events } = await handle.fetchHistory();
    const tasks = events.filter((e) => e.activityTaskScheduledEventAttributes);
    assert.equal(tasks.length, 1);
    assert.equal(
      tasks[0].activityTaskScheduledEventAttributes.retryPolicy.maximumAttempts,
      1
    );
  } finally {
    if ((await handle.describe()).status.name === 'RUNNING')
      await handle.terminate();
  }
});
