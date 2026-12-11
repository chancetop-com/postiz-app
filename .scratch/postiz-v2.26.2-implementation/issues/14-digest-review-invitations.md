# 14: Deliver one digest per event with eligible review invitations

**What to build:** Let recipients receive each digest event once and see a review invitation only when their account is eligible.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Signal digest v1 with the same event twice and verify one occurrence in the recipient’s digest. With multiple recipients, verify stable, distinct per-recipient delivery identifiers.
- [x] Use the Temporal version marker when adding review invitations to digest v1. Verify an existing v1 execution continues with its historical behavior and a new eligible execution can include the invitation.
- [x] With Stripe configured locally, exercise an eligible recipient and an ineligible recipient. Verify the review fields used for eligibility and the outcome of the supported review action.
- [x] With Stripe disabled, verify that both the review invitation and the review banner stay hidden while ordinary digest delivery succeeds.
- [x] Record recipient-level outcomes using local workflow and email substitutes, including the deduplication and review eligibility cases.

The workflow records `review-ask-digest` at run start. A v1 run already open at worker replacement keeps its original format. A new run can claim an invitation through the billing-gated activity. The product commit is `ed4a893cf9fa9c38a2f4dc5c118f83203d981403`. The final local upgrade and focused suite ran on handoff merge `1792da311dc2911a2d961d318d56ee08bae5d6e8`, which includes channel ticket 03.

| Local recipient or scenario | Observed outcome |
| --- | --- |
| V1 already open on fork `0969bbe39` at worker replacement | Two identical signals produced one event in each of two emails. Both recipients kept their existing delivery IDs and plain message. The history contained only the earlier delivery-ID marker. |
| V1 started after worker replacement | Two identical signals produced one event in each email. The older account received an invitation. The recently created account received the ordinary message. Both had distinct IDs containing the run and user IDs. The history contained both markers. Replaying the two histories passed. |
| Stripe configured, eligible account | A signed review click returned the configured review URL and persisted the click. Two concurrent claims against the same PostgreSQL row produced one invitation, incremented the count to one, and filled the time of the ask. |
| Too young, recently asked, or at the annual limit | The ordinary digest still arrived. The ineligible account received no invitation. An account below the limit became eligible after the monthly interval. The count restarted after a year. |
| Banner close and signed opt-out | Closing the calendar banner persisted its close time. After a signed stop request, the public HTTP action returned `{"done":true}`, persisted the opt-out time and suppressed subsequent invitations. |
| Stripe disabled on an otherwise eligible account | The real calendar banner disappeared on revalidation, the digest contained only the event, and the request count stayed at zero. |

The live worker replacement used the fork’s baseline source, an ephemeral Temporal server bound to loopback, synthetic accounts and an in-process email recorder. A test-only Temporal interceptor shortened the one-hour collection window to one second. Both the baseline and candidate used the same timer. The public review action ran on a separate loopback Nest fixture with the production controller, users service and repository, and disposable PostgreSQL 17. The review URL returned by the endpoint was compared locally. [Worker upgrade and per-recipient replay log](../evidence/14/live-upgrade.log) · [PostgreSQL setup](../evidence/14/fixture-db.log) · [Public action responses and persisted fields](../evidence/14/review-action.log)

With a disposable Temporal server on `127.0.0.1:57414`, the focused command passed **14/14**. The suite covers the DOM, event filtering, retries, delivery IDs and both review actions. [Focused run](../evidence/14/focused.log) · [Initial invitation failure](../evidence/14/red.log) · [Initial historical-run failure](../evidence/14/red-historical.log)

```sh
BROWSER_TRACER_TEMPORAL=127.0.0.1:57414 pnpm exec vitest run --reporter=verbose tests/digest-review-invitations.test.ts tests/review-ask-banner.test.tsx tests/browser-notification-workflow.test.ts
TEMPORAL_CLI="$TMPDIR/temporal-sdk-typescript-1.15.0" node .scratch/postiz-v2.26.2-implementation/evidence/14/live-upgrade.mjs
```

The PostgreSQL rehearsal expects a fresh database named `digest14` on `127.0.0.1:55414`. With `DATABASE_URL` set to its synthetic credentials, run from the repository root.

```sh
pnpm exec prisma db push --skip-generate --schema libraries/nestjs-libraries/src/database/prisma/schema.prisma
JWT_SECRET=local-digest-fixture TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","emitDecoratorMetadata":false}' node -r ts-node/register/transpile-only -r tsconfig-paths/register .scratch/postiz-v2.26.2-implementation/evidence/14/review-action.cjs
```

The handoff merge passed **16/16 release, 15/15 legacy and 6/6 Chromium assertions**. Earlier runs on the product commit and its first merge passed 12/16 release assertions and all legacy and Chromium assertions. Ticket 03 supplied the fixes for rows 1, 2, 3 and 8. [Handoff SHA results](../evidence/security/1792da311dc2911a2d961d318d56ee08bae5d6e8/summary.txt) [Product SHA results](../evidence/security/ed4a893cf9fa9c38a2f4dc5c118f83203d981403/summary.txt) · [Earlier merge results](../evidence/security/a8b4c6fd0e962b3c670930d545993343a9becd21/summary.txt)

[Parent specification](../spec.md)
