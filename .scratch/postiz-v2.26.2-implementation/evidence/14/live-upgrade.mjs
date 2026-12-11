import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker, bundleWorkflowCode } from '@temporalio/worker';

const baseline = '0969bbe39ae9e44006f6eda49e686527a5aa81c0';
const fixture = mkdtempSync(resolve('.digest-history-'));
const evidence = dirname(fileURLToPath(import.meta.url));
const source = 'apps/orchestrator/src';
const workflow = 'workflows/digest.email.workflow.ts';

async function waitFor(handle, predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const history = await handle.fetchHistory();
    if (history.events.some(predicate)) return history;
    await delay(100);
  }
  throw new Error('Expected workflow event was not recorded');
}

let env;
try {
  for (const file of [workflow, 'signals/email.signal.ts']) {
    mkdirSync(dirname(join(fixture, file)), { recursive: true });
    writeFileSync(join(fixture, file), execFileSync('git', ['show', baseline + ':' + source + '/' + file]));
  }
  const bundle = (entry) => bundleWorkflowCode({
    workflowsPath: entry,
    workflowInterceptorModules: [join(evidence, 'short-digest-timer.cjs')],
  });
  const oldCode = await bundle(join(fixture, workflow));
  const newCode = await bundle(resolve(source, workflow));
  env = await TestWorkflowEnvironment.createLocal({
    server: {
      ip: '127.0.0.1',
      executable: { type: 'existing-path', path: process.env.TEMPORAL_CLI },
    },
  });
  console.log('baseline', baseline, 'server', env.address);
  const members = ['eligible', 'recent'];
  const asks = [];
  const deliveries = [];
  const activities = {
    getUserOrgs: () => ({ users: members.map((id) => ({
      user: { id, email: id + '@example.test', sendSuccessEmails: true },
    })) }),
    claimReviewAskEmail: (id) => {
      asks.push(id);
      return id === 'eligible' ? ' [local invitation]' : '';
    },
    sendEmailAsync: (to, subject, html, _priority, _replyTo, deliveryId) => {
      deliveries.push({ to, subject, html, deliveryId });
    },
  };
  const worker = (workflowBundle) => Worker.create({
    connection: env.nativeConnection,
    workflowBundle, activities, taskQueue: 'main',
  });
  const start = async (id) => {
    const handle = await env.client.workflow.start('digestEmailWorkflow', {
      workflowId: id, taskQueue: 'main', args: [{ organizationId: 'synthetic' }],
    });
    return { handle: env.client.workflow.getHandle(id, handle.firstExecutionRunId), runId: handle.firstExecutionRunId };
  };
  let oldHandle;
  await (await worker(oldCode)).runUntil(async () => {
    oldHandle = await start('before-upgrade');
    await waitFor(oldHandle.handle, (e) => e.workflowTaskCompletedEventAttributes);
  });
  await (await worker(newCode)).runUntil(async () => {
    const newHandle = await start('after-upgrade');
    for (const [label, { handle, runId }] of [['before', oldHandle], ['after', newHandle]]) {
      const event = { eventId: 'published-47', message: 'Published.', title: 'Sent', type: 'success' };
      await handle.signal('email', [event]);
      await handle.signal('email', [event]);
      const history = await waitFor(handle, (e) => e.workflowExecutionContinuedAsNewEventAttributes);
      const markers = history.events.flatMap((e) => {
        const payload = e.markerRecordedEventAttributes?.details?.['patch-data']?.payloads?.[0];
        return payload ? [JSON.parse(Buffer.from(payload.data).toString()).id] : [];
      });
      assert.deepEqual(asks, label === 'before' ? [] : members);
      assert.equal(markers.includes('review-ask-digest'), label === 'after');
      const messages = deliveries.splice(0);
      assert.deepEqual(messages, members.map((id) => ({
        to: id + '@example.test',
        subject: 'Sent',
        html: label === 'after' && id === 'eligible' ? 'Published. [local invitation]' : 'Published.',
        deliveryId: 'digest_' + runId + '_' + id,
      })));
      await Worker.runReplayHistory({ workflowBundle: newCode }, history);
      console.log(JSON.stringify({ label, workflowId: handle.workflowId, runId: runId, markers, deliveries: messages, replay: 'passed' }));
    }
  });
} finally {
  if (env) await env.teardown();
  rmSync(fixture, { recursive: true, force: true });
}
