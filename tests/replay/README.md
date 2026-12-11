# Historical Temporal workflow replay

From the repository root, run:

```bash
pnpm test:replay
```

The Temporal SDK bundles the current orchestrator workflow entry point and checks each recorded command sequence with `Worker.runReplayHistory`. A successful run reports **16/16 historical workflows** and **5/5 fork receipt histories**. It runs locally using the installed dependencies and the checked-in histories. `tests/replay/results/replay-latest.json` records the current Git SHA, working-tree status, candidate bundle digest, source provenance, workflow IDs, run IDs and individual outcomes. Git ignores this output directory.

## Fork receipt histories

`receipts/histories.json` contains five synthetic executions of fork baseline `0969bbe39ae9e44006f6eda49e686527a5aa81c0`. The local recording server ran that workflow code with stubbed activities and the scenario identifiers from the v2.26.1 in-flight manifest. Future deadlines were shifted for recording. The browser workflow carries its occurrence reference across activity boundaries. Desktop media downloads, platform writes and review rows live outside Temporal and are represented by the activity responses.

| Receipt | Recorded workflow decision |
| --- | --- |
| `sleeping-delayed` | V112 reads the queued post and starts its publish timer. |
| `sau-pre-downloaded` | The browser workflow completes preparation of the original occurrence and sleeps until upload. |
| `sau-handed-off` | The browser workflow hands off the occurrence once, polls its pending status and starts a durable timer. |
| `awaiting-platform` | V112 receives pending media ID `masto-media-9001`, supplies that ID to its status check and waits for another poll. |
| `sau-needs-review` | A continued browser poll receives the terminal activity response for the occurrence already in review, asks for the next occurrence and closes. |

## Original histories

The 15 scenario files in `fixtures/` contain 16 histories, including a repeat parent and child. `legacy/base/` contains workflow sources extracted from `6fdf7cb53543fa28a470ad63e7619e8b98bcee43`. `legacy/patched/` adds the documented patch gates. `fixtures/provenance.json` identifies the source commits, bundle hashes, tooling and history inventory used for recording.

| scenario | source bundle | workflow type | events | proves |
| --- | --- | --- | ---: | --- |
| `v101-scheduled-sleep-success` | old (C) | `postWorkflowV101` | 52 | V101 resolves; schedule timer; `postSocial` → `updatePost` → notification → webhooks |
| `v102-delayed-comment` | old (C) | `postWorkflowV102` | 75 | V102 schedule timer; comment-delay timer; `postComment` payload |
| `v102-repeat-child` (parent) | old (C) | `postWorkflowV102` | 62 | repeat interval timer; `StartChildWorkflowExecutionInitiated` for a **V102** child |
| `v102-repeat-child` (repeat-child) | old (C) | `postWorkflowV102` | 47 | an old repeat child is itself a V102 execution and replays as V102 |
| `v102-refresh-token` | old (C) | `postWorkflowV102` | 64 | `refresh_token` activity failure → `refreshTokenWithCause` → retry |
| `v102-bad-body` | old (C) | `postWorkflowV102` | 34 | `bad_body` → `changeState(ERROR)` + user notification |
| `v102-inflight-sleep` | old (C) | `postWorkflowV102` | 11 | **open** history: publish timer started, publish activities not yet recorded |
| `refresh-token-loop` | old (C) | `refreshTokenWorkflow` | 34 | token-expiry sleep, `refreshToken`, exit on `refreshNeeded` |
| `legacy-email-signal-drain` | old (C) | `sendEmailWorkflow` | 39 | `sendEmail` signal contract + 700 ms throttle on the old singleton |
| `legacy-email-continue-as-new` | old (C) | `sendEmailWorkflow` | 335 | old backlog continues-as-new after 30 emails |
| `autopost-pre-patch` | old (C) | `autoPostWorkflow` | 44 | history **before** the patch marker: `patched('autopost-continue-as-new')` must resolve `false` |
| `autopost-post-patch-continue-as-new` | old + patch gates | `autoPostWorkflow` | 271 | marker present; continue-as-new after 24 live loops |
| `missing-pre-patch` | old (C) | `missingPostWorkflow` | 44 | hourly sweep history **before** the patch marker |
| `missing-post-patch-continue-as-new` | old + patch gates | `missingPostWorkflow` | 271 | marker present; continue-as-new after 24 sweeps |
| `streak-pre-patch` | old (C) | `streakWorkflow` | 39 | 22 h reminder + 2 h end; both `patched()` calls resolve `false` |
| `streak-post-patch-v2-handoff` | old + patch gates | `streakWorkflow` | 37 | `reminder` / `streak-last-post` markers; continue-as-new to `streakWorkflowV2` |

## Other commands

```bash
# Built orchestrator workflow entry point, after a local orchestrator build
pnpm test:replay --dist

# Verify the SDK rejects a deliberately divergent workflow
node tests/replay/run.mjs check-detection

# Re-record legacy fixtures from the archived workflow code on a time-skipping test server
node tests/replay/run.mjs generate

# Re-record the five fork receipts on an ephemeral local server from a baseline checkout
node tests/replay/receipts/capture.mjs /path/to/pre-upgrade-checkout
```

Fixture regeneration requires a local Temporal test server or CLI, depending on the command. Set `TEMPORAL_CLI` to an existing CLI executable for the fork receipt capture. The capture verifies the checkout's workflow and library sources against the pinned commit, reads synthetic inputs from its Git history and checks the sequence of scheduled activities before saving. Regular replay uses neither server.
