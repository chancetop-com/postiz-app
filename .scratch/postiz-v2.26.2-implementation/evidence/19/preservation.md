# Execution of the preservation contract

Counts cover each referenced suite. Select the corresponding case in the full case comparison for a title-level disposition. The contract also identifies live presentation and delivery observations.

| Merchant flow | Referenced delivery guards and actual outcomes |
| --- | --- |
| Merchant login and session recovery | tests/merchant-sso-http.test.ts (15 passed)<br>tests/session-org-flow.test.ts (15 passed)<br>tests/session-recovery.test.tsx (9 passed) |
| Standard login, invitations and password reset | tests/auth-standard-routes.test.ts (32 passed)<br>tests/password-reset-token.test.ts (52 passed) |
| Dashboard reconnection | tests/dashboard-channel-reconnect.test.ts (11 passed)<br>tests/channel-multistep-selection.test.tsx (26 passed) |
| Connect Link | tests/connect-link-page-batch.test.ts (13 passed) |
| Instagram publishing settings | tests/instagram-ai-disclosure.test.ts (15 passed)<br>tests/i18n-made-with-ai.test.ts (18 passed)<br>.scratch/postiz-v2.26.2-implementation/rehearsals/13/media.spec.ts (passed, rehearsal-13.log) |
| Azure media, narrated video and MOV | tests/azure-direct-upload.test.ts (9 passed)<br>tests/azure-narrated-slides.test.ts (3 passed)<br>tests/editor-mov-import.test.tsx (3 passed)<br>.scratch/postiz-v2.26.2-implementation/rehearsals/13/media.spec.ts (passed, rehearsal-13.log)<br>tests/azure-generated-media.test.ts (8 passed) |
| Scheduled attachment replacement | tests/replace-scheduled-attachments.test.ts (6 passed) |
| Published posts and SAU review | tests/published-post-reschedule.test.ts (4 passed)<br>tests/sau-review-and-uncertain-outcome.test.ts (2 passed)<br>tests/browser-publishing-http.test.ts (34 passed) |
| Mastodon media and thread delivery | tests/mastodon-delivery.test.ts (38 passed) |
| Temporal in-flight receipts and maintenance | tests/replay/lib/replay.mjs (16 + 5 passed, replay.log)<br>tests/inflight-workflow-receipts.test.ts (4 passed)<br>tests/recurring-maintenance-workers.test.ts (3 passed) |
| Legacy schema and Meta comment automation | tests/schema-upgrade-contract.test.ts (8 passed)<br>tests/meta-automation.test.ts (8 passed) |
| Organization analytics and optional services | tests/analytics-surface.test.tsx (3 passed)<br>tests/optional-services-core-flows.test.ts (7 passed)<br>tests/optional-services-mcp.test.ts (1 passed)<br>tests/agents-dev-settings.test.tsx (3 passed)<br>tests/billing-theme.test.tsx (2 passed) |
| LeadJourney first-payment attribution | tests/first-payment-attribution.test.ts (17 passed) |
