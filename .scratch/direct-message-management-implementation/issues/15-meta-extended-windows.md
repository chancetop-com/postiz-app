# 15: Apply Meta ad and Human Agent windows

**What to build:** A merchant can see when a verified ad referral extends the reply window and when an approved Human Agent support reply remains available. The server chooses the permitted route.

**Blocked by:** [14 Send standard Meta replies](14-standard-meta-replies.md)

**Status:** resolved

- [x] Recheck pending ad referrals when a placeholder merges into a known conversation. Require one unambiguous conversation and use the original inbound time even when backfill omits the referral.
- [x] Coalesce inline and separate referral deliveries into one source. Require positive ad attribution and the first message following that ad. Anchor any extension of up to seven days to that message. A click alone grants nothing and later actions can only renew their own ordinary window.
- [x] After regular eligibility ends, allow only an inquiry-related, non-promotional human answer within seven days of the last qualifying inbound message or qualifying action in the conversation. Require full mode, DIRECT_MESSAGES_HUMAN_AGENT_ENABLED, channel approval and enablement, and current grants. Default the feature off.
- [x] Apply HUMAN_AGENT on the server only for the eligible manual route. Reject automated use and client overrides. On feature rejection disable that channel capability, alert the operator safely and require explicit re-enablement. Refresh and reauthorization alone cannot clear the rejection.
- [x] Show the effective deadline, source and reason in the drawer. Use controlled time for tests before, at and after both 24-hour and seven-day boundaries. Cover missing evidence, later messages, duplicate referrals, valid support replies, forged tags, denial and recovery. Inspect simulated requests and prove blocked attempts leave no message.

[Spec · Reply eligibility and sending](../../direct-message-management/spec.md#reply-eligibility-and-sending) · [User stories 23, 25–27, 49](../../direct-message-management/spec.md#user-stories)

## Comments

- `2b05440d3` anchored the ad extension to the first qualifying message. Human Agent defaults off and requires explicit support confirmation. `20bee864f` verified consent renewal and comment isolation.
- 133 distinct cases passed. The built application also rejected a two-day-old support reply after Human Agent was disabled. See the [operator settings](../../direct-message-management/deployment.md).

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
