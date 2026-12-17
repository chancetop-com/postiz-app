# 06: Erase an unlinked channel or closed workspace

**What to build:** Unlinking a channel immediately ends access to its private archive. Closing the merchant workspace removes its entire DM archive. A later connection starts clean even if Postiz reuses the same channel ID.

**Blocked by:** [03 Read the first Facebook Page conversation](03-first-page-conversation.md)

**Status:** resolved

- [x] Capture the verified scope and durable cleanup intent before ownership is lost. Invalidate reads, writes, downloads, workers and cached cursors immediately. Distinguish unlinking from reauthorization, lost credentials and a missing messaging grant.
- [x] Run directMessageDeletionWorkflow on demand through the existing Temporal main queue. Keep deletion and retries available with intake, sending and RUN_CRON off. Log only the operation, opaque correlation ID, counts, elapsed time and safe outcome.
- [x] Apply one repeatable deletion operation. Erase stored objects first, then scoped archive rows and links, then handle residual references. For unlink, remove channel messages, conversations, reactions, files, memberships, templates, capabilities and sync state. Keep workspace label definitions, shared opt-outs, comment history and Messenger entry settings.
- [x] Revoke public template image URLs on unlink and workspace closure before dispatch. Wait for reserved transfers and remove stored images before completing the job. Retain the deletion request on storage failure. Continue removing other files and retry only the remaining objects. Preserve channel templates when erasing an individual correspondent.
- [x] On workspace closure remove all DM data, configuration and label definitions for that workspace. Preserve the established shared opt-out policy and every unrelated workspace.
- [x] Reject stale generation writes from events, workers or cached requests. Rebinding permits only fresh authorized recovery within provider limits. The old generation cannot restore local history, labels, read positions or templates.
- [x] Run local worker and HTTP tests twice per trigger, interrupt cleanup and resume, race stale work against unlink and rebind, and compare surviving data across workspaces. Extend the same cleanup operation and tests in each ticket that adds stored data.

[Spec · Lifecycle, background work and deletion](../../direct-message-management/spec.md#lifecycle-background-work-and-deletion) · [User stories 6, 46, 48](../../direct-message-management/spec.md#user-stories)

## Comments

- `160a26c3c` and `172251171` retired archive bindings and closed revoked streams. `5463c17bb` fixed initial dispatch across time zones and `558668f95` corrected Temporal retries.
- 112 tests passed in nine suites. The post-review worker removed 62 conversations and the private video after duplicate deauthorization callbacks with both intake and cron off.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
