# 19: Run local code acceptance on the delivery SHA

**What to build:** Give the acceptance owner reproducible evidence that the delivered code works through the merchant UI, HTTP API and workflows on the local machine.

**Blocked by:** [18 Finalize the two-parent merge and preservation contract](18-finalize-merge-and-preservation-contract.md)

**Status:** resolved

- [x] Use the exact delivery SHA with synthetic merchants, explicit local PostgreSQL, Redis and Temporal endpoints, a local headless browser and local provider substitutes. From the repository root, run pnpm frozen installation, Prisma Client generation, `pnpm typecheck`, `pnpm lint`, `pnpm build` and `pnpm test`.
- [x] Run `pnpm test:runtime-contract` separately, verify the Azure dependencies and runtime Prisma CLI and engines, and record all 16 historical workflow replays passing from `pnpm test:replay` on this SHA.
- [x] Complete the ten-row security acceptance matrix in the implementation directory. For each row record the SHA, entry point, input, expected and actual result, command and raw-log location. Verify every referenced test exists, retain raw headless-browser logs for rows 4 and 5, and record all 15 assertions from the previous nine fixes passing.
- [x] Run the required two-organization channel and calendar scenarios, including contention, retries and empty-page pagination. Run media generation and upload, first-payment attribution, pixel startup, digest, and scheduling scenarios through their local entry points. Verify visible results, persisted ownership or credit association, and actual submission or delivery counts as applicable.
- [x] Run every new offline guard, including legacy column defaults, and exercise the preservation contract’s historical cases, including Meta comment automation. Compare individual tests against the reference at `0969bbe39` (1,163 passed, 76 skipped, 41/41 runtime checks) and identify every remaining skip and its reason.
- [x] Record a blocked code-acceptance result for any failed, skipped or unexecuted required check. Pending live-platform checks have a separate disposition in the handoff.

[Parent specification](../spec.md)

## Accepted post-review delivery

Local code acceptance passed on `1f22c5647ccb5f69d9366bdf8aecc239bbb431b5`. The complete root suite passed 1,384/1,384 across 140 files, with zero skips. All 1,380 D2 cases, all 76 older gated cases, and four new formal review cases passed. Frozen installation, Prisma, typecheck, lint, a fresh build, 43 runtime checks, 16 historical plus five receipt replays, all ten security rows, all 15 earlier protections, and the independent merchant and workflow rehearsals passed. [Accept/reject report](../evidence/19/summary.md) · [D2 comparison](../evidence/19/previous-delivery-comparison.tsv) · [Historical comparison](../evidence/19/case-comparison.tsv) · [Ten-row security matrix](../security-acceptance-matrix.md#delivery-1f22c5647)

## Prior accepted delivery `b51bf471c`

Local code acceptance passed on `b51bf471c640a2660c6760170c93b14a64b2e0fa`. The full root run passed all 1,380 tests across 140 files with zero skips. Every historical skip ran, all eleven initial fixture failures passed and all 13 preservation flows have recorded guard outcomes. Frozen install, Prisma, typecheck, lint, a fresh production build, 43 runtime checks, 16 historical and five receipt replays, all ten security rows, all 15 previous assertions, and the separate merchant, browser, media and digest rehearsals passed. [Result and scope](../evidence/19-b51bf471c/summary.md) · [Case-by-case comparison](../evidence/19-b51bf471c/case-comparison.tsv) · [Security matrix](../security-acceptance-matrix.md#delivery-b51bf471c)

## First delivery candidate

Local code acceptance is blocked on `56d991bbf27a48d92aa39aa1fd6b8222ea6f835b`. The full root suite completed all 1,380 cases with 1,369 passes, 11 failures and zero skips. The failures comprise the historical Azure avatar fixture and ten historical SAU scenarios. Frozen install, Prisma generation, typecheck, lint, production build, all 43 runtime checks, 16 historical plus five receipt replays, all ten security rows and the separate merchant rehearsals passed. The comparison reproduced the reference and accounted for all 15 renamed cases. [Local results and raw commands](../evidence/19-56d991bbf/summary.md) · [Case-by-case comparison](../evidence/19-56d991bbf/case-comparison.tsv) · [Preservation flows](../evidence/19-56d991bbf/preservation.md) · [Security matrix](../security-acceptance-matrix.md#delivery-candidate-56d991bbf)
