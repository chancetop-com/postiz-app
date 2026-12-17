# 26: Verify the complete release locally

**What to build:** Operators have reproducible local evidence that all four messaging journeys work together, existing publishing and comment behavior remain intact, and the candidate can start, upgrade and roll back safely.

**Blocked by:** [07 Honor verified provider deletion requests](07-provider-deletion-requests.md), [09 Recover recent TikTok conversations](09-tiktok-recent-history.md), [11 Find and label conversations](11-search-and-conversation-labels.md), [12 Share read progress across the workspace](12-shared-read-progress.md), [15 Apply Meta ad and Human Agent windows](15-meta-extended-windows.md), [17 Resolve uncertain sends and retry failures](17-send-confirmation-and-retry.md), [18 Show rich message and profile context](18-rich-message-context.md), [19 Show and manage reactions](19-message-reactions.md), [21 Recover TikTok images and videos](21-tiktok-media-recovery.md), [22 Expire private files on schedule](22-attachment-retention.md), [23 Send Meta files and stickers](23-meta-file-and-sticker-replies.md), [24 Send TikTok images and owned posts](24-tiktok-images-and-owned-posts.md), [25 Manage and send Meta message templates](25-meta-message-templates.md)

**Status:** resolved

- [x] Keep all execution local. Use synthetic merchant data, controlled time, disposable PostgreSQL and Redis, real local HTTP and SSE, local worker entry points and simulated platform and media boundaries. Exclude live credentials, real accounts, provider approval, external delivery and deployment from the verdict.
- [x] Keep fbr-env-project untouched during this rehearsal. Do not run kubectl apply, invoke a rollout, modify any cluster or use live secrets. Only the owner performs the first apply.
- [x] Exercise every local acceptance scenario in the spec across Facebook Pages, both Instagram logins and TikTok Business. Include comment and DM mode combinations, STOP versus manual replies, consent changes, Story replies, templates, read receipts, media expiry, interrupted cleanup and rebind.
- [x] Use two workspaces, two API instances and competing tabs to test ownership, commit ordering, lost notifications, deep-page filter exits, quota races, uncertain sends and deletion during recovery. Check rendered desktop and mobile behavior, keyboard focus, anchored scrolling and error states.
- [x] Run focused Vitest cases followed by pnpm test, pnpm run typecheck, pnpm run lint and pnpm run test:runtime-contract from the repository root. Record the candidate, commands, outcomes, baseline failures and explicit skips. Do not report skipped checks as passing.
- [x] Rehearse normal startup schema synchronization against empty and populated disposable databases. Compare additive tables, indexes, constraints and unchanged existing data. Repeat for idempotence, insufficient privileges, interrupted recovery and old code against the expanded schema. Never reset shared data, accept data loss or bypass a failed sync.
- [x] On a local candidate build verify restart versus rebuild settings, duplicate-safe worker registrations, stream flushing and rollback in order from Human Agent to sending to intake. Confirm deletion still runs when intake is disabled. Capture observed diagnostics, the schema conclusion, outstanding failures and rollback limits for the runbook.
- [x] Report a local verdict with evidence for every scenario and remaining gaps. Keep unknown platform behavior in the separate manual verification record. Never treat platform review or a live demonstration as a prerequisite for local acceptance.
- [x] Exercise the real viewer in a browser using local media. Check off-center zoom, wheel and two-touch gestures, bounded pan, backdrop behavior, navigation reset and native video playback. Check audio progress, the channel gear and drawer behavior.

[Spec · Testing Decisions](../../direct-message-management/spec.md#testing-decisions) · [User stories 1–52](../../direct-message-management/spec.md#user-stories)

## Comments

- `5d86a2c54` recorded the initial rehearsal, including the scroll fix in `c0cec8895` and Temporal retry fix in `558668f95`. `b535fd51b` recorded the final run on `3c2211261`.
- 349 focused checks passed. The root run passed 1,642 and skipped 411, all covered by separate passing opt-in runs. All three typechecks, 42 runtime contracts, production build, Chrome, nginx, database upgrade and off-mode deletion passed. Lint reported 694 warnings. Keep the expanded schema during rollback.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. All 395 focused cases passed with disposable local services and simulated providers. The [full feature review](../review/resolution.md#prototype-follow-up) closed both standards issues, five design suggestions and four behavioral findings. See [prototype follow-up](../rehearsals/26/README.md#prototype-follow-up) for the gesture regression and desktop and narrow viewport checks.
