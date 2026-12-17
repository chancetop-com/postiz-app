# 07: Honor verified provider deletion requests

**What to build:** A correspondent or channel owner can request deletion through Meta or TikTok without a Postiz session. A verified request erases only its confirmed scope and remains traceable through a safe acknowledgment.

**Blocked by:** [04 Receive Instagram messages through both logins](04-instagram-inbox-logins.md), [05 Receive TikTok Business messages](05-tiktok-business-inbox.md), [06 Erase an unlinked channel or closed workspace](06-unlink-and-workspace-closure.md)

**Status:** resolved

- [x] Accept provider-specific data deletion and deauthorization callbacks independently of user sessions, including while DM intake is off. Reject invalid verification before recording or exposing any data. Acknowledge valid requests only after durable intake.
- [x] Resolve provider, account and scoped IDs across all matching workspaces. Do not infer identity from a name or treat an app-scoped ID as a channel recipient. Keep unmapped cases diagnosable and unresolved without broadening the deletion.
- [x] Use channel cleanup for verified channel-wide deauthorization. For person-specific requests, remove all matching conversations and dependent files, messages, reactions and memberships, remove matching opt-outs and anonymize identifying IDs and names in related comment logs. Preserve unrelated people and channel settings.
- [x] Block access during cleanup and prevent delayed events or reconciliation from recreating deleted items in the same binding. Replay and interrupted deletion converge on the same result.
- [x] Return Meta's opaque confirmation code and HTTPS status URL without private identifiers. Verify provider-specific acknowledgments, unknown mappings, repeated callbacks and privacy of status responses using local fixtures, overlapping scoped IDs and worker restarts.

[Spec · Lifecycle, background work and deletion](../../direct-message-management/spec.md#lifecycle-background-work-and-deletion) · [User stories 46–48](../../direct-message-management/spec.md#user-stories)

## Comments

- `ca083f7bb` added verified deletion callbacks and `5f13eeaa8` checked replay after erasure. `7b86c498a` retained the verified TikTok app ID on failed probes so consent loss cannot prevent deletion.
- The 39-case and 29-case runs passed. Two review regressions verified that person deletion and channel deauthorization still removed only the intended data.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
