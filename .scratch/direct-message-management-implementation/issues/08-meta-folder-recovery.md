# 08: Import and reconcile Meta folders

**What to build:** Merchants can use Facebook and Instagram conversations as they arrive, see which imports need attention and recover missing history without blocking login or the first inbox render.

**Blocked by:** [04 Receive Instagram messages through both logins](04-instagram-inbox-logins.md)

**Status:** resolved

- [x] Queue directMessageSyncWorkflow asynchronously after an authorized connection or reauthorization. Request recovery on entry when empty or over 24 hours stale and on explicit failed-sync retry, with a five-minute per-channel cooldown. On detail open, render locally first and request targeted recovery below 20 messages.
- [x] Show a channel spinner and synchronization message when empty, then a progress banner above usable rows. Retain rows on partial failure, show a safe retryable error and clear progress on completion. Distinguish a completed empty inbox. Omit routine manual sync.
- [x] Use the existing Temporal main queue for all DM jobs. Log operation, opaque correlation ID, counts, elapsed time and safe outcome only. Register one stable daily directMessageReconciliationWorkflow schedule under RUN_CRON with intake enabled. Recheck channel eligibility at execution, lock per channel, checkpoint each folder and page, and record versioned progress and safe job outcomes.
- [x] Scan supported Inbox, Requests and Spam mappings independently in pages of 100 IDs and update times. Fetch the latest 20 messages of changed conversations, with Graph ID batching where supported and individual fallback. Request Story context. Bound each pass to 500 summaries and 100 conversations needing details.
- [x] Resume fairly across folders, back off on throttling and replay the affected scan on expired cursors. Use a two-day overlap and stop early only for a provider and folder with demonstrated descending order. Advance the completed watermark only for successful ranges.
- [x] Reuse idempotent intake for overlapping webhooks and scans. Missing entries never delete local history. Locally exercise all three logins, interrupted scans, limits, cooldowns, invalid cursors, concurrent delivery, targeted recovery and a retained 21st message. Verify progress, failure and retry in the rendered inbox.

[Spec · Inbound delivery and reconciliation](../../direct-message-management/spec.md#inbound-delivery-and-reconciliation) · [User stories 10–11, 15, 18, 43](../../direct-message-management/spec.md#user-stories)

## Comments

- `9cf7327d9` introduced folder checkpoints and targeted recovery. `7b86c498a` made an initial dispatch failure visible. `3c2211261` retained the five-minute channel cooldown before another attempt.
- 69 integration and UI cases passed, followed by 44 UI checks after the network changes. Review tests verified no dispatch during cooldown and one successful retry afterward.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
