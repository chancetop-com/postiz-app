# 17: Replay the 16 historical workflows from the test suite

**What to build:** Give maintainers a repeatable way to check that workflows already running before the upgrade can resume with their original receipts.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Move the existing replay harness and all 16 historical fixtures into the maintained replay test directory specified in the parent spec. The repository-root `pnpm test:replay` command finds them independently of scratch artifacts.
- [x] Replay the sleeping, pre-downloaded, handed-off, platform-pending and review-pending cases represented in the fixtures. Verify all 16 histories replay successfully and preserve their expected workflow decisions.
- [x] Record the tested commit SHA and the 16/16 outcome. The command can be run again on the delivery SHA for final acceptance.
- [x] Keep generated replay results out of version control. A run from a clean checkout can produce fresh results using the checked-in harness and fixtures.

[Parent specification](../spec.md)

## Acceptance evidence

On clean commit `1f4ca0279a4d258a74b424c6ecd0c8f96640a566`, after merging integration commit `905f896fd98a581c775f97d96e98c4eb5e11103a`, `pnpm test:replay` exited 0. The SDK replayed **16/16 original histories and 5/5 supplemental fork receipt histories**. The candidate bundle SHA-256 was `4094d03d5ef96eb893c283df6db2da664223f4da114ebd9f8884503bd42b95f6`. The run used Node 22.23.4 and Temporal SDK 1.15.0. Each run writes the current Git SHA, working-tree status, bundle digest and case outcomes to the ignored `tests/replay/results/replay-latest.json`.

All 15 original scenario files and their provenance manifest match the original Git blobs byte for byte. The V102 repeat scenario contains both parent and child histories. The five receipt histories come from a separate run of the fork's v2.26.1 workflow sources at `0969bbe39ae9e44006f6eda49e686527a5aa81c0` using the original synthetic occurrence IDs and a local Temporal server. They cover the V112 sleeping timer (11 events), completed browser preparation (25), desktop handoff and pending poll (31), a platform poll using the accepted media ID (29), and a continued browser poll for an occurrence awaiting manual review (19). Each replays against the candidate offline. [Scenario details and commands](../../../tests/replay/README.md)

A source export without `.scratch/` also passed both groups. Omitting `v101-scheduled-sleep-success.json` from that export made the command exit 1. `node tests/replay/run.mjs check-detection` confirmed `DeterminismViolationError` on a deliberately divergent V102 definition. Both development and release context checks passed via `bash k8s/tests/docker-context.test.sh`.
