# 01: Stage the v2.26.2 merge candidate

**What to build:** Give implementers a shared candidate containing the full upstream release and the fork’s merchant workflows, with enough provenance to reproduce the merge.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Record the implementation branch and the exact fork main HEAD at the start of implementation. Use that SHA as the intended first parent and upstream commit `4a398a461488914be4322df19af1d489c8c40d9f` as the intended second parent.
- [x] Project the first parent’s tree onto v2.26.1 commit `12e34e52` for the three-way content merge in an isolated checkout. Record how to reproduce the candidate and which documented decisions cover its conflicts.
- [x] Carry forward the full v2.26.2 change set and account for the fork’s removal of GitHub Actions, including the upstream tag-release workflow that applies cleanly.
- [x] Confirm the candidate exposes the five user review fields, two credit fields and one post publication timestamp alongside the fork’s custom schema. Identify affected callers in cleanly merged files as well as paths with Git conflicts.
- [x] For any previously unknown product conflict, record the same input and observed result on each version, identify the affected historical data, and bring the choice to the user in Chinese before resolving it.
- [x] Coordinate the first product-code commit with the two security suites in ticket 02. Record both suites’ results after every product-code commit throughout implementation.

[Parent specification](../spec.md)

## Comments

The first product SHA is `1e0c846049485e3c6afd982e7c6e1ab8878d183f` on `impl/v2262-01`. All 26 observed conflicts match the documented decision set. Ticket 02 ran both batches on that SHA. The first run passed 10 of 15 new non-browser assertions and 14 of 15 legacy assertions. The corrected legacy fixture then passed 15 of 15. Five new non-browser failures persisted and browser assertions had yet to run. Ticket 02 is recording later reruns. [Reproduction, conflict ownership, caller audit and raw results](../evidence/01/staging.md)
