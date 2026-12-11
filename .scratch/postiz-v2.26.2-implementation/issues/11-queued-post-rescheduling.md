# 11: Reschedule queued posts without duplicate submission

**What to build:** Let an editor change a queued post’s schedule while preserving in-flight submissions, review locks and published receipts.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] With a real local Temporal workflow and a provider substitute, reschedule an ordinary queued post whose original publish time is still ahead. Observe zero submissions at the old time and exactly one at the new time.
- [x] Once the original time is due, a default edit persists the new date without restarting the workflow. Observe an in-flight submission complete once. Reject a queued move into the past and return HTTP 404 for an unknown post.
- [x] Verify browser workflow ID rotation on an allowed reschedule. For a browser or SAU upload in progress or awaiting review, the edit remains locked and the provider receives no extra submission.
- [x] A default edit of a published post keeps its receipt. Demonstrate the existing explicit republish action separately and verify recurring-post interval and timestamp precision.
- [x] Verify the stored confirmation time for ordinary publishing and for a successful, non-repeating browser or SAU result. Pending, review-only and repeating browser outcomes must not be recorded as a final non-repeating publication.

## Local acceptance

The product revision is `e505d5ee474b0b55e5106b0df27f9f092d5806c6`. The date editor checks the original date under the database row lock. A future default edit signals the existing Temporal workflow to reread its committed date. Only the initial scheduling timer reacts. An edit after the original deadline leaves the provider activity running, including when a second edit sees the future date saved by the first. Explicit scheduling retains the existing republish behavior.

| Local entry point | Observed outcome |
| --- | --- |
| PUT date on a future ordinary queue | V112 received zero submissions at the original 12:07:08.463 UTC deadline. Its edited deadline was 12:07:11.963 and the provider recorded one submission at 12:07:12.027. An active historical V102 also submitted once at 12:07:27.025 after its new 12:07:27.007 deadline. [Workflow log](../evidence/11/workflows.log) |
| Two edits while the provider holds the request | Both updates returned 200 and retained the same run ID. Releasing the provider produced one receipt across both edited dates. V112 stored 12:07:12.260 UTC as its confirmation, after the provider was released. Moving a queue into the past returned 400 and kept the original time. An unknown post returned 404. [Workflow log](../evidence/11/workflows.log) · [HTTP guards](../evidence/11/guards.log) |
| Edit and explicitly republish | A default edit preserved PUBLISHED, the URL, receipt ID and confirmation. Explicit scheduling cleared the old receipt and confirmation, invoked the provider a second time and stored receipt-2. The seven-day recurrence and .123 millisecond precision survived an edit. [Workflow log](../evidence/11/workflows.log) · [HTTP guards](../evidence/11/guards.log) |
| Browser scheduling and review | The default date edit assigned a new workflow ID and retained the requested .750 timestamp. The old upload grant returned 409. Date edits during a real SAU desktop upload and while awaiting review each returned 409, retained the same workflow ID and left the paired CLI at one call. The fixture schedules as the merchant owner. Its separate ordinary-member and foreign-member access checks still run. [Workflow log](../evidence/11/workflows.log) |
| Browser publication confirmation | A non-repeating SAU success after a lost acknowledgement stored the same instant as the settled occurrence, 12:07:47.192 UTC. Pending, review-only, prepared, failed, timed-out and successful recurring outcomes kept a null final confirmation. A successful manual review of a non-repeating occurrence set the confirmation. Historical drags preserved settled receipts separately from the recurring queue. [Workflow log](../evidence/11/workflows.log) · [Historical drag](../evidence/11/historical-drag.log) |

The local runs passed six selected HTTP/workflow cases, all 26 cases from the six guard suites, the historical SAU drag, and 16/16 historical workflows plus 5/5 fork receipt histories. The two targeted Vitest invocations filtered out 28 unrelated browser cases and 12 unrelated continuity cases. [Regression cases](../evidence/11/guards.log) · [Replay](../evidence/11/replay.log)

## Reproduction

The receipt tracer used PostgreSQL 17, a Temporal CLI 1.10.2 development server, and synthetic merchants and credentials. The SAU Gateway and desktop used checkout `c198e0246ea8cc2f3938609ebffad8fc76c76a6a` with the bundled paired CLI substitute. The local SAU checkout and cached interpreters were inputs. The machine supplied Gateway packages in its Python 3.13 virtual environment and python-dotenv in its root virtual environment. A scratch virtual environment exposed the Gateway site-packages via a .pth file and linked the pure Python dotenv package. Use a Python interpreter with both sets of dependencies for the tracer. [Tracer environment and services](../../../docs/browser-publishing.md#local-tracer)

From the Postiz checkout, prepare a disposable PostgreSQL server with databases `postiz_v2262_11` and `postiz_v2262_11_gateway`. Apply the candidate Prisma schema to the first database. The Gateway migrates its own database. Start an isolated Temporal development server at the address below. The suite registers a fresh namespace with its two text search attributes. This machine used the following environment and commands.

```sh
export DATABASE_URL='postgresql://postiz:synthetic-local@127.0.0.1:55411/postiz_v2262_11'
export BROWSER_CHANNEL_TEST_DATABASE_URL="$DATABASE_URL"
export BROWSER_TRACER_TEMPORAL='127.0.0.1:57211'
export BROWSER_TRACER_SAU='/Users/chancetio/Desktop/Web/social-media-auto-upload/social-auto-upload'
export BROWSER_TRACER_PYTHON='/private/tmp/postiz-v2262-11-py/bin/python'
export BROWSER_TRACER_GATEWAY_DB='postgresql://postiz:synthetic-local@127.0.0.1:55411/postiz_v2262_11_gateway'
export BROWSER_TRACER_GATEWAY_PORT=58111
export BROWSER_TRACER_GATEWAY_INTERNAL_PORT=58112
pnpm exec prisma db push --schema libraries/nestjs-libraries/src/database/prisma/schema.prisma --skip-generate
pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/browser-publishing-http.test.ts -t 'publishes once at the new time|reconciles (before-report|lost-ack) on the original|records terminal notices once|keeps a prepared occurrence editable'
pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/selected-channel-posts.test.ts tests/replace-scheduled-attachments.test.ts tests/browser-media-schedule.test.ts tests/published-post-reschedule.test.ts tests/temporal-fault-recovery.test.ts tests/inflight-workflow-receipts.test.ts
pnpm exec vitest run --reporter=verbose tests/custom-upgrade-continuity.test.ts -t 'keeps each SAU calendar date'
pnpm test:replay
```

The SHA-pinned security runner passed 6/6 Chromium cases, 15/15 previous protections and 12/16 other release cases. It exited 1 on authorization rows 1, 2, 3 and 8, which require ticket 03. The first three encountered the candidate's missing verifier. Connect Link lacked the provider marker. The runner recorded Node v22.22.3, pnpm 9.15.0 and the resolved ticket 06 dependencies. [Run summary](../evidence/security/e505d5ee474b0b55e5106b0df27f9f092d5806c6/summary.txt) · [Release results](../evidence/security/e505d5ee474b0b55e5106b0df27f9f092d5806c6/v2262.log) · [Browser](../evidence/security/e505d5ee474b0b55e5106b0df27f9f092d5806c6/browser.log) · [Legacy](../evidence/security/e505d5ee474b0b55e5106b0df27f9f092d5806c6/legacy.log)

[Parent specification](../spec.md)
