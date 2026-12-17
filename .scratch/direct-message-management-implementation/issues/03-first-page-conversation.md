# 03: Read the first Facebook Page conversation

**What to build:** A signed Facebook Page message appears once in the correct merchant workspace. The merchant can open the local conversation, scroll through history and return to the same inbox row even if the platform is unavailable.

**Blocked by:** [02 Connect an eligible Facebook Page](02-facebook-page-access.md)

**Status:** resolved

- [x] Verify the raw Meta delivery before parsing at the shared public callback. Route by provider, receiving account and eligible channel in each applicable workspace. Keep the comment path independent. Commit valid items before success, tolerate malformed siblings and safely retry partial batches.
- [x] Add the scoped conversation and message records, keys and indexes in the archive contract through additive schema sync. Exclude raw webhook bodies and credentials from the archive. Store only normalized fields, UTC occurrence and observation times and safe display facts. Keep raw payloads, credentials, private text and temporary URLs out of jobs and logs.
- [x] Create one placeholder conversation per channel and scoped correspondent before remote lookup. On resolution bind or merge it transactionally, preserving messages, read facts and memberships. Keep distinct known platform conversations separate. Deduplicate platform IDs or stable event identities within a channel.
- [x] Provide localized media previews on the list and change feed. Backfill the latest caption without replacing a newer preview or incrementing unread counts.
- [x] Project preview, last activity, first inbound, eligibility facts, identity and unread count once. Late events can fill gaps without moving newer facts backwards. Serialize per-channel version allocation through commit and return lossless decimal versions for rows, message details and the consistent baseline.
- [x] Use the existing controller, service and repository boundaries. Share archive and policy behavior with workers, keep provider-specific operations in the existing integration providers and use only official platform APIs. Reuse site components, separate SWR hooks and existing themes and translations.
- [x] Serve 50 conversations per page ordered by descending activity and stable ID. Show identity, preview, time and unread count capped at 99+. Distinguish loading, failure and empty results. Read chronological local messages with exclusive event-time and ID cursors in both directions.
- [x] Open the newest message in a full-height right drawer around 880 px wide, constrained to the viewport. Prepend older messages without moving the visible item. Match the mobile sheet’s backdrop, header and close behavior. Close with the button, backdrop or Escape, restoring focus and list position. Use the site's existing fetch and SWR patterns.
- [x] Use a consistent list baseline and return server time, observed capabilities, eligibility, quota when applicable, receipt state and attachment availability with history. Keep unimplemented or unknown capabilities blocked. Validate ownership and active channel independently of every supplied ID and cursor.
- [x] Exercise signed HTTP fixtures, disposable PostgreSQL and rendered interactions. Cover invalid signatures, replay, concurrent placeholder binding, stale events, interrupted writes and a retained 21st message. Foreign channels, conversations and cursors reveal nothing.
- [x] Animate both entry and exit from the right. Preserve modal locking through dismissal and restore focus without scrolling. Respect reduced motion and tear down immediately if access changes.

[Spec · Archive and persistence](../../direct-message-management/spec.md#archive-and-persistence) · [User stories 11–12, 16–18, 43](../../direct-message-management/spec.md#user-stories)

## Comments

- `525b73525` introduced signed Page intake, scoped deduplication and local history. `c0cec8895` anchored history to a visible message when the paging control remains on screen.
- 87 tests passed across six suites. Desktop and touch checks kept the same message in place through a history prepend and an incoming delivery.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. Both drawers now slide out while the dialog remains modal. Reduced motion and teardown bypass the wait. The local browser check verified focus restoration and background locking.
