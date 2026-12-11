/** Replay recorded Temporal decisions through the candidate's real workflow bundle. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import pkg from '@temporalio/proto';
import { Worker } from '@temporalio/worker';
import { bundleCandidate } from './bundle.mjs';
import {
  CANDIDATE_WORKFLOWS,
  COMPILED_WORKFLOWS,
  FIXTURES_DIR,
  REPO_ROOT,
  RESULTS_DIR,
} from './paths.mjs';
import { gitState } from './revision.mjs';

const { History } = pkg.temporal.api.history.v1;
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

async function replayCase(
  bundle,
  scenarioId,
  workflowType,
  sourceBundle,
  entry
) {
  const startedAt = Date.now();
  let error = null;
  try {
    assert.ok(entry.eventCount > 0, 'Empty history');
    assert.equal(
      entry.history.events.length,
      entry.eventCount,
      'Incomplete history'
    );
    assert.equal(
      entry.history.events.at(-1).eventType,
      entry.lastEventType,
      'Missing final event'
    );
    await Worker.runReplayHistory(
      { workflowBundle: { code: bundle.code }, taskQueue: 'main' },
      History.fromObject(entry.history),
      entry.workflowId
    );
  } catch (err) {
    error = {
      name: err.name,
      message: String(err.message).split('\n').slice(0, 24).join('\n'),
    };
  }
  const result = {
    scenarioId,
    history: entry.name,
    workflowType,
    workflowId: entry.workflowId,
    runId: entry.runId,
    events: entry.eventCount,
    lastEventType: entry.lastEventType,
    sourceBundle,
    status: error ? 'FAILED' : 'replayed',
    error,
    wallClockMs: Date.now() - startedAt,
  };
  console.log(
    `${error ? 'FAIL' : 'ok  '} ${scenarioId}/${entry.name} (${workflowType}, ${
      entry.eventCount
    } events)`
  );
  if (error) console.error(`     ${error.name}: ${error.message}`);
  return result;
}

function totals(cases) {
  const failed = cases.filter((result) => result.error).length;
  return { histories: cases.length, replayed: cases.length - failed, failed };
}

export async function replay({ workflowsPath, dist = false } = {}) {
  const entry =
    workflowsPath ?? (dist ? COMPILED_WORKFLOWS : CANDIDATE_WORKFLOWS);
  const revision = gitState();
  const bundle = await bundleCandidate(entry);
  const provenance = readJson(join(FIXTURES_DIR, 'provenance.json'));
  const cases = [];
  for (const scenario of provenance.scenarios) {
    const fixture = readJson(join(FIXTURES_DIR, `${scenario.id}.json`));
    assert.equal(fixture.scenario.id, scenario.id);
    assert.equal(
      fixture.histories.length,
      scenario.histories.length,
      `Missing history for ${scenario.id}`
    );
    for (const [index, history] of fixture.histories.entries()) {
      const { history: events, ...receipt } = history;
      assert.deepEqual(
        receipt,
        scenario.histories[index],
        `History differs from provenance for ${scenario.id}`
      );
      cases.push(
        await replayCase(
          bundle,
          scenario.id,
          scenario.workflowType,
          scenario.bundle,
          history
        )
      );
    }
  }
  assert.equal(cases.length, 16, 'Expected the complete legacy replay corpus');

  const receipts = readJson(
    new URL('../receipts/histories.json', import.meta.url)
  );
  assert.deepEqual(receipts.histories.map((history) => history.name).sort(), [
    'awaiting-platform',
    'sau-handed-off',
    'sau-needs-review',
    'sau-pre-downloaded',
    'sleeping-delayed',
  ]);
  const receiptCases = [];
  for (const history of receipts.histories) {
    receiptCases.push(
      await replayCase(
        bundle,
        history.name,
        history.workflowType,
        receipts.baseline,
        history
      )
    );
  }
  const report = {
    replayedAt: new Date().toISOString(),
    candidate: {
      workflowsPath: relative(REPO_ROOT, entry),
      bundleSha256: bundle.sha256,
      revision,
    },
    fixtures: {
      generatedAt: provenance.generatedAt,
      generationRevision: provenance.candidate,
      legacyCommit: provenance.legacy.commit,
      legacyBundleSha256: provenance.bundles.base.sha256,
      patchedBundleSha256: provenance.bundles.patched.sha256,
      lockfileSha256: provenance.lockfileSha256,
    },
    totals: totals(cases),
    cases,
    receipts: {
      baseline: receipts.baseline,
      bundleSha256: receipts.bundleSha256,
      totals: totals(receiptCases),
      cases: receiptCases,
    },
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  const reportPath = join(RESULTS_DIR, 'replay-latest.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(
    `\n${report.totals.replayed}/${cases.length} historical workflows and ${report.receipts.totals.replayed}/${receiptCases.length} receipt histories replayed on ${revision.commit}`
  );
  console.log(`Report: ${reportPath}`);
  if (report.totals.failed || report.receipts.totals.failed)
    throw new Error('Temporal replay failed');
  return report;
}
