# 22: Expire private files on schedule

**What to build:** An operator can limit private file storage while merchants keep a readable timeline and see why a particular attachment is gone.

**Blocked by:** [20 View private Meta attachments](20-private-meta-attachments.md)

**Status:** resolved

- [x] Leave automatic expiry disabled when DIRECT_MESSAGES_MEDIA_RETENTION_DAYS is unset or zero. For a positive integer calculate expiry from receipt or upload and apply the same rule to inbound files and composer uploads. Leave storage-account lifecycle settings unchanged.
- [x] Under RUN_CRON register one stable directMessageRetentionWorkflow schedule on the existing main queue for a positive retention period. Recheck settings at execution, use indexed bounded work and record safe counts, timing, correlation and outcome.
- [x] Remove expired objects, revoke preview, range and download access and show a retention-expired placeholder distinct from an irrecoverable provider source. Keep message text and chronology. A retry, stale transfer or reconciliation cannot restore an expired file.
- [x] Exercise unset, zero and positive retention with local controlled time. Test exact cutoff, duplicate schedules, interrupted deletion, repeated runs and races with channel cleanup. Check protected access after expiry and that records outside the cutoff are unchanged.

[Spec · Lifecycle, background work and deletion](../../direct-message-management/spec.md#lifecycle-background-work-and-deletion) · [User stories 40–41, 50](../../direct-message-management/spec.md#user-stories)

## Comments

- `c9d741a3a` enforced expiry at the receipt or upload cutoff, before hourly cleanup in batches of 25. `558668f95` fixed Temporal retention retries.
- 67 tests passed, followed by 28 serial checks including TikTok media. Final release coverage included expired drafts, retained uploads and interrupted cleanup. See the [retention setting](../../direct-message-management/deployment.md).

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
