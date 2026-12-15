# Preservation Contract Execution (`7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`)

Executed against `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a` (`integration/postiz-v2.26.4@d0bad4c2c08b2ac2e047250b0f2d6568941d9943`). All 13 merchant preservation flows passed (`0` failures; `17` skipped assertions in `tests/browser-publishing-http.test.ts` require live external `BROWSER_TRACER_SAU`).

| # | Merchant Flow | Referenced Delivery Guards & Observed Outcomes |
| ---: | --- | --- |
| 1 | **Merchant login and session recovery** | `tests/merchant-sso-http.test.ts` (15 passed)<br>`tests/session-org-flow.test.ts` (15 passed)<br>`tests/session-recovery.test.tsx` (9 passed) |
| 2 | **Standard login, invitations and password reset** | `tests/auth-standard-routes.test.ts` (32 passed)<br>`tests/password-reset-token.test.ts` (55 passed) |
| 3 | **Add-channel surface and channel reconnection** | `tests/channel-add-entries.test.tsx` (5 passed)<br>`tests/channel-add-flow.test.tsx` (6 passed)<br>`tests/dashboard-channel-reconnect.test.ts` (11 passed)<br>`tests/dashboard-channel-ui.test.tsx` (1 passed)<br>`tests/channel-multistep-selection.test.tsx` (26 passed) |
| 4 | **Connect Link** | `tests/connect-link-page-batch.test.ts` (13 passed) |
| 5 | **Instagram publishing settings** | `tests/instagram-ai-disclosure.test.ts` (15 passed)<br>`tests/i18n-made-with-ai.test.ts` (18 passed)<br>`.scratch/postiz-v2.26.2-implementation/rehearsals/13/media.spec.ts` (2 passed, 0 failed — [rehearsal-13.log](rehearsal-13.log)) |
| 6 | **Azure media, narrated video and MOV** | `tests/azure-direct-upload.test.ts` (9 passed)<br>`tests/azure-narrated-slides.test.ts` (3 passed)<br>`tests/editor-mov-import.test.tsx` (3 passed)<br>`.scratch/postiz-v2.26.2-implementation/rehearsals/13/media.spec.ts` (2 passed, 0 failed — [rehearsal-13.log](rehearsal-13.log))<br>`tests/azure-generated-media.test.ts` (8 passed) |
| 7 | **Scheduled attachment replacement** | `tests/replace-scheduled-attachments.test.ts` (6 passed) |
| 8 | **Published posts and SAU review** | `tests/published-post-reschedule.test.ts` (4 passed)<br>`tests/sau-review-and-uncertain-outcome.test.ts` (2 passed)<br>`tests/browser-publishing-http.test.ts` (17 passed, 17 skipped) |
| 9 | **Mastodon media and thread delivery** | `tests/mastodon-delivery.test.ts` (38 passed) |
| 10 | **Temporal in-flight receipts and maintenance** | `tests/replay/lib/replay.mjs` (16/16 + 5/5 passed — [replay.log](replay.log), [replay-dist.log](replay-dist.log))<br>`tests/inflight-workflow-receipts.test.ts` (4 passed)<br>`tests/recurring-maintenance-workers.test.ts` (3 passed) |
| 11 | **Legacy schema and Meta comment automation** | `tests/schema-upgrade-contract.test.ts` (18 passed)<br>`tests/meta-automation.test.ts` (8 passed) |
| 12 | **Organization analytics and optional services** | `tests/analytics-surface.test.tsx` (3 passed)<br>`tests/optional-services-core-flows.test.ts` (7 passed)<br>`tests/optional-services-mcp.test.ts` (1 passed)<br>`tests/agents-dev-settings.test.tsx` (3 passed)<br>`tests/billing-theme.test.tsx` (2 passed) |
| 13 | **LeadJourney first-payment attribution** | `tests/first-payment-attribution.test.ts` (17 passed) |
