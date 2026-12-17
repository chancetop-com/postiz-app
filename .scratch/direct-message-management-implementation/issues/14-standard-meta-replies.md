# 14: Send standard Meta replies

**What to build:** A merchant can send text or emoji to an existing Facebook or Instagram correspondent within the ordinary reply window. The drawer explains when a reply is unavailable and a repeated click cannot send twice.

**Blocked by:** [13 Show comment replies and Messenger button clicks](13-comment-replies-and-postbacks.md)

**Status:** resolved

- [x] Show the server deadline and countdown in the drawer header. Expire the window exactly 24 hours after the latest qualifying correspondent action, even while idle. Merchant sends, receipts, unqualified clicks and echoes never renew it. Explain unknown facts, missing consent, pending review and expiry.
- [x] Offer a growing single-line composer, emoji control and Send. Validate up to 2,000 characters on the client and server. Permit short typing signals only where supported and authorized. Typing creates no timeline item and costs no quota.
- [x] Resolve the recipient from the stored conversation. Recheck authenticated workspace, active channel, full mode, current grants, payload, capability and window before creating a manual message and again before dispatch. Reject invalid attempts with current policy and a reason, unchanged history and zero upstream sends. Prevent cold outreach.
- [x] Send one item synchronously and serialize competing sends per conversation across instances. Enforce unique platform IDs per channel and manual keys per workspace with database constraints. Bind a client idempotency key to one workspace, conversation and payload. Replay the existing outcome, reject conflicting reuse and preserve pending, sending, accepted or failed state on one canonical message.
- [x] Persist platform identity and acceptance evidence and merge either echo order without duplicates. Hold uncertain outcomes for confirmation and never repeat them automatically. Return updated eligibility and show platform denials. A valid human reply remains possible after STOP.
- [x] Exercise all three Meta journeys locally at either side of and exactly at expiry. Race identical requests, revoke a grant while the drawer is open and try another workspace's conversation. Verify the precise simulated send or no send and visible composer feedback.

[Spec · Reply eligibility and sending](../../direct-message-management/spec.md#reply-eligibility-and-sending) · [User stories 25–26, 29, 37–38, 44](../../direct-message-management/spec.md#user-stories)

## Comments

- `2d951652d` serialized authorized sends and `86409a597` added the timed composer. `0d2911aaf` retained provider denials until grant review. `7b86c498a` exposed reconnect when reading remains possible.
- 146 distinct cases passed, including all three Meta logins, STOP followed by a manual send, competing requests, revoked grants and both echo orders. [Confirmation and retry](17-send-confirmation-and-retry.md#comments) cover delayed responses.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
