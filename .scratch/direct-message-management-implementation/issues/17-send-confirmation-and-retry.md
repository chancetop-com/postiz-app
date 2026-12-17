# 17: Resolve uncertain sends and retry failures

**What to build:** A merchant can tell whether a reply is sending, accepted, read, failed or awaiting confirmation. Retrying a definite failure reuses that reply without duplicating a message or consuming extra quota.

**Blocked by:** [16 Send TikTok replies within quota](16-tiktok-reply-quota.md)

**Status:** resolved

- [x] Persist acceptance, delivery and read times separately. Show an acceptance check on platform confirmation and a read indication only with evidence. Merge receipts and echoes into the original message regardless of arrival order, including a receipt that precedes the send response. Leave unknown external echoes unattributed.
- [x] Treat an explicit Meta HTTP 429 as a definite failure even if the body is empty. Block text, templates and media during the provider cooldown, then allow retry on the original row.
- [x] Show a safe, actionable failure for definite rejection. Retry a failed manual send by its original ID only after repeating ownership, mode, grants, payload, eligibility and quota checks. Keep comment-triggered failures and accepted sends ineligible for manual retry.
- [x] After an ambiguous timeout show confirmation pending and retain any reserved place. Reconcile with provider evidence before another send is allowed. A lost response, replay, late acceptance or echo arriving first cannot issue a second send or double-count quota.
- [x] Refresh affected older messages in open views and propagate policy changes after provider denials. Reuse the original intent only for the same conversation and payload. Cross-workspace IDs and conflicting keys must have no side effects.
- [x] Exercise both provider families through local HTTP and simulated responses for simultaneous retries, timeout, reconciliation, late acceptance, receipt reordering, stale permission and a window closing before retry. Assert one canonical row and the exact upstream send count.

[Spec · Reply eligibility and sending](../../direct-message-management/spec.md#reply-eligibility-and-sending) · [User stories 37–38, 42–43](../../direct-message-management/spec.md#user-stories)

## Comments

- `6f69eb1f9`, `2bad11748` and `d8bf67c98` linked receipts and retries to the original reply. `587eef92b` rechecked TikTok post ownership and used the actual attempt time for cumulative receipts.
- 168 distinct tests passed. A send still awaiting evidence after 7.5 seconds kept its reservation. Replay and late confirmation did not trigger a second dispatch.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
