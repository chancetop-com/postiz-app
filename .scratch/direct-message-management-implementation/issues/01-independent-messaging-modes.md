# 01: Separate Direct Messages from comment automation

**What to build:** A merchant can enter Direct Messages from the signed-in workspace when intake is enabled. Operators can stage access without changing which comment rules run or disrupting scheduled publishing.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] With DIRECT_MESSAGES_ENABLED absent, empty, false or 0, hide navigation, deny direct entry and API access, and stop DM streams, capture and new sync work. Verified deletion and the existing comment path remain available.
- [x] With intake enabled, a nonempty DIRECT_MESSAGES_WEBHOOKS_ONLY value other than false or 0 makes the inbox visibly read-only. Allow verified intake and authorized reads. Request no extra DM grants and deny merchant mutations, sends, typing, reactions and read receipts on the server.
- [x] Full mode permits individual capability checks. Expose directMessages for access and directMessagesAutomations for full mode through the existing variables mechanism. Neither flag creates welcome messages, keyword rules or other DM automation.
- [x] Use commentAutomationsEnabled and commentAutomations for existing comment controls. Use only COMMENT_AUTOMATIONS_WEBHOOKS_ONLY for comment receive-only mode. Keep META_WEBHOOK_VERIFY_TOKEN shared. Verify DM-only setup with comment execution disabled.
- [x] Render a localized Direct Messages entry, heading and no-channel guidance in the authenticated site layout. Respect workspace selection and existing access policies. Guard hooks as well as routes and APIs. Exclude prototype data and controls.
- [x] Exercise the mode matrix with local HTTP and rendered tests. Prove publishing, comment plans, limits and execution still work when allowed, and genuine inbound STOP still suppresses automated private replies when either intake path is active.

[Spec · Feature modes and permissions](../../direct-message-management/spec.md#feature-modes-and-permissions) · [User stories 1, 7–8, 44, 49](../../direct-message-management/spec.md#user-stories)

## Comments

- `966eb78a1` separated intake, manual sending and comment automation. The legacy fallback documented in `7b86c498a` has since been removed.
- 48 focused tests passed across HTTP, OAuth, workers and rendered navigation. The release rehearsal also verified signed intake with sending off and denied access with intake off.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
