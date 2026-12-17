# 13: Show comment replies and Messenger button clicks

**What to build:** A merchant can see what a comment-triggered private reply already said and which button the correspondent actually selected. Only qualifying inbound actions can open an ordinary reply window.

**Blocked by:** [04 Receive Instagram messages through both logins](04-instagram-inbox-logins.md)

**Status:** resolved

- [x] Match an existing comment-triggered private reply to its run by platform message ID and retain the rule-name snapshot. Preserve the one-time private reply per eligible comment within seven days and existing public comment actions. A private reply alone starts no ordinary exchange.
- [x] Show a delivered Get Started or template postback once with the button text and a separately stored payload. Preserve quick-reply text and payload. Use scoped provider event identity or a deterministic fingerprint of normalized facts when no message ID exists. Identical visible text alone is insufficient.
- [x] Record verified qualifying actions and their occurrence times. A qualifying Get Started can open the window. An arbitrary postback, viewing a greeting, opening the chat or following an ordinary URL cannot grant a window or trigger an automatic answer. Leave all Messenger chat entry settings untouched.
- [x] Treat only genuine inbound trimmed, case-insensitive exact STOP as an opt-out when either intake path is active. Preserve the mapping between comment sender and private recipient and the existing shared opt-out structure. Suppress automated private sends while leaving otherwise eligible human replies available.
- [x] Replay signed local fixtures for both callback paths, button redelivery, distinct clicks with the same text, comment echoes, STOP and near matches. Verify the timeline, opt-out effects, correct window facts and absence of automatic DM responses.

[Spec · Manual templates and Messenger interactions](../../direct-message-management/spec.md#manual-templates-and-messenger-interactions) · [User stories 23–25, 35, 44–45](../../direct-message-management/spec.md#user-stories)

## Comments

- `3d743b5d9` and `13d92b36c` linked comment replies to their rules and recorded qualifying Messenger actions. Only a genuine inbound STOP suppresses automated private replies.
- 100 distinct tests passed across signed callbacks, comment jobs and the rendered timeline. [Manual send tests](14-standard-meta-replies.md#comments) confirmed that an otherwise eligible human can still reply.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
