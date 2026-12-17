# 19: Show and manage reactions

**What to build:** A merchant can acknowledge a supported Meta message and remove that reaction by choosing it again. Incoming TikTok reactions are visible on their messages.

**Blocked by:** [05 Receive TikTok Business messages](05-tiktok-business-inbox.md), [14 Send standard Meta replies](14-standard-meta-replies.md)

**Status:** resolved

- [x] Store the target, actor side, emoji or AI emoji reference, operation and platform time. Apply only the newest operation for each target, actor side and reference, retaining removals against stale replay. Keep reactions out of the standalone timeline.
- [x] Offer add and remove actions only for supported Meta targets. Verify ownership of both conversation and target message, current capability, mode, grants and applicable reply policy before calling the provider. Hide outgoing TikTok controls and reject forged attempts.
- [x] Update the target bubble, including older visible messages, without manufacturing a message, advancing a reply window or consuming quota. Remove reactions with the target during scoped deletion.
- [x] Exercise simulated Meta actions and signed incoming events for repeated add, toggle, out-of-order removal, TikTok inbound-only behavior and denied access. Verify the rendered target, absence of extra rows and zero provider calls for blocked actions.
- [x] Reveal the picker trigger on message hover or keyboard focus. Keep it usable on touch and while open. Preserve existing reaction badges and Escape behavior.

[Spec · Media, Stories and reactions](../../direct-message-management/spec.md#media-stories-and-reactions) · [User stories 23, 36](../../direct-message-management/spec.md#user-stories)

## Comments

- `b7bc4e236` and `6f5542797` tied reactions to message bubbles. `7b86c498a` preserved pending adds and removals that arrive before their target, scoped to the current binding.
- 124 tests passed in ten suites. Three additional review cases covered early evidence, replay and deletion. Outgoing TikTok reactions remain disabled.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. Only the picker trigger changes visibility. Desktop hover and keyboard focus reveal it. Coarse pointers retain the touch target. Existing reaction badges stay visible.
