# 09: Recover recent TikTok conversations

**What to build:** A TikTok Business merchant can open recovered conversations during import and keep older captured exchanges even after TikTok stops listing them.

**Blocked by:** [05 Receive TikTok Business messages](05-tiktok-business-inbox.md), [08 Import and reconcile Meta folders](08-meta-folder-recovery.md)

**Status:** resolved

- [x] Use the shared connection, reauthorization, entry, detail, failed-retry and daily sync paths. Maintain one logical TikTok stream per channel with the same lock, cooldown, progress, safe errors and versioned checkpoints.
- [x] Compare available conversation summaries within the limit of up to 100 recent conversations in 90 days. Fetch the latest 20 messages with content for changed conversations. Follow the actual cursor when supplied, serialize and pace requests, back off on throttling and resume after interruption.
- [x] Merge recovery with signed deliveries through the same archive. Preserve qualifying inbound times, reply counts, read facts and newer identity snapshots. Never remove a local conversation absent from a provider response.
- [x] Prove with local simulated pages and worker restarts that duplicate or older events do not reset a cycle, the inbox stays usable on partial failure and an older conversation and its 21st message remain readable after the provider omits them.

[Spec · Inbound delivery and reconciliation](../../direct-message-management/spec.md#inbound-delivery-and-reconciliation) · [User stories 10–11, 18, 43](../../direct-message-management/spec.md#user-stories)

## Comments

- `1ab5d78e7` added resumable TikTok history reads while retaining older local conversations. Requests alternate conversation types with a provisional 100 ms interval.
- The 55-case and 40-case runs passed, covering stale credentials, overlap, interruption and retained history. [Live field and rate-limit checks](../../direct-message-management/manual-verification.md) remain separate.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
