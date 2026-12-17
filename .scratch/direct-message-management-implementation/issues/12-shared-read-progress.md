# 12: Share read progress across the workspace

**What to build:** Opening a conversation in full mode advances a shared merchant read position. Other views see the updated unread count while later inbound messages remain unread.

**Blocked by:** [04 Receive Instagram messages through both logins](04-instagram-inbox-logins.md), [05 Receive TikTok Business messages](05-tiktok-business-inbox.md), [10 Keep the inbox current across reconnects](10-live-inbox-recovery.md)

**Status:** resolved

- [x] Advance monotonically only through visible inbound messages in the active conversation. Older tabs, out-of-order arrivals, replay and placeholder merging cannot move the position backwards or count the same message twice.
- [x] Send mark_seen or MARK_READ only when that provider, channel, mode and current grants permit it. Opening in receive-only mode makes no local read change and sends no marker. Markers never create timeline rows or consume reply quota.
- [x] Publish committed read changes to other authorized views. Keep unread-only results current and preserve the 99+ visual cap. Distinguish the workspace's read position from evidence that a correspondent read an outgoing reply.
- [x] Exercise two rendered views and simulated providers for all supported logins. Cover arrivals during open, lost access, a stale tab and a failed provider marker. Reject foreign conversations and message IDs without changing local state or calling the provider.

[Spec · Inbox and conversation details](../../direct-message-management/spec.md#inbox-and-conversation-details) · [User stories 12, 19–20, 37](../../direct-message-management/spec.md#user-stories)

## Comments

- `b56294878` shared monotonic read positions. `5f3b9afaa` excluded TikTok controls from quota cycles. `7b86c498a` decrypted provider credentials before sending read markers.
- 80 tests passed across seven suites with two rendered SSE views and four login paths. Later tests verified encrypted credentials and zero reply cost for markers.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
