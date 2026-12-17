# 11: Find and label conversations

**What to build:** A merchant can find a conversation beyond the loaded pages and organize it with shared workspace labels. Changes made in another tab update the current filtered view.

**Blocked by:** [10 Keep the inbox current across reconnects](10-live-inbox-recovery.md)

**Status:** resolved

- [x] Search the selected channel's archived name, username and message text on the server. Combine a keyword with one conversation label and supported Meta folders. Use the shared segmented control for All, Inbox, Requests and Spam. Hide it on TikTok. Show assigned labels below each name and keep the per-conversation unread badge. Keep **Unread only** on every supported channel. Combine it with search, labels and supported folders. Clearing the filters also resets this switch. Keep the conversation open when its row becomes read.
- [x] Reset pagination on every filter change and clear filters on channel switch. Distinguish no matches from an empty inbox and offer a clear-filters action. Keep total counts, window badges, window filters and global unread badges out of the list.
- [x] Create, rename and delete labels unique by workspace. Open a separate dialog from the drawer header to manage labels and membership without resizing the conversation. Keep one link per conversation and label. Removing a membership preserves its definition. Deleting a definition removes its links. Never change platform contacts.
- [x] Version every affected conversation on label edits and remove rows that exit a live query, including deep pages. Preserve memberships on placeholder merge, erase scoped links on deletion and remove definitions only on explicit deletion or workspace closure.
- [x] Use local HTTP, stream and rendered tests for concurrent edits, combined filters, search beyond page one, live filter exits and clearing an empty search. Reject foreign label IDs, channel IDs and cursors, and deny edits in receive-only mode.

[Spec · Inbox and conversation details](../../direct-message-management/spec.md#inbox-and-conversation-details) · [User stories 9, 13–16, 21](../../direct-message-management/spec.md#user-stories)

## Comments

- `e3b5182d6` and `26bdc3de6` added server-side search and live workspace labels. `4a734eaad` discarded stale pagination after deletion of the selected label.
- 76 tests passed in seven suites, covering concurrent edits, deep filter exits, SSE and rendering. Desktop and touch checks found a match beyond the first 50 rows.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
