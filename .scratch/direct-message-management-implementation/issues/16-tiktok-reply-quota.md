# 16: Send TikTok replies within quota

**What to build:** A TikTok Business merchant can send text or emoji while seeing the remaining time and replies. Concurrent tabs cannot spend the same final allowance.

**Blocked by:** [05 Receive TikTok Business messages](05-tiktok-business-inbox.md), [14 Send standard Meta replies](14-standard-meta-replies.md)

**Status:** resolved

- [x] Use the shared manual composer, authorization and idempotent send path. Count spaces and emoji toward the 6,000-character text limit. Show remaining quota and the server deadline. Unknown eligibility is read-only and mutual-follow status never implies unlimited replies.
- [x] Each distinct newer inbound message starts a fresh 48-hour cycle of ten successful replies. Discard any unused allowance. Replayed or older messages, merchant sends, typing, markers and receipts never reset it. Reject the eleventh active reply.
- [x] At the exact 48-hour boundary discard the active balance and allow at most three additional replies in total. Another 48 hours grants no further allowance. A new qualifying inbound message restores ten.
- [x] Serialize across instances, reserve an unresolved send's place, recheck the cycle before dispatch and attribute late results to their original cycle. Count successful sends once, including duplicate echoes. Failures consume no successful allowance.
- [x] Use two application instances, a simulated provider and controlled time. Race for the last place, test a reset during an unresolved send, reject sends 11 and 4 in their respective phases and verify exact boundary behavior. Blocked attempts return an explanation, unchanged history and zero upstream sends.

[Spec · Reply eligibility and sending](../../direct-message-management/spec.md#reply-eligibility-and-sending) · [User stories 25–26, 28–29, 37–38](../../direct-message-management/spec.md#user-stories)

## Comments

- `b0f09d1a7` reserved replies by cycle and phase. `5f3b9afaa` excluded receipt controls and `3b41e46ec` exercised two clients competing for the final inactive reply.
- 78 distinct tests passed, including 62 after integrating the extended Meta windows. Two instances enforced both limits, rejected reply eleven during the active phase and left quota unchanged for read markers.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
