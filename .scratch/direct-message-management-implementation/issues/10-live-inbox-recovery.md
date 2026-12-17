# 10: Keep the inbox current across reconnects

**What to build:** An open inbox reflects committed changes from other instances and catches up after interruption. Merchants can keep reading older rows or messages without jumps, duplicates or periodic polling.

**Blocked by:** [03 Read the first Facebook Page conversation](03-first-page-conversation.md)

**Status:** resolved

- [x] Derive authorized channels from the authenticated workspace. Send ready watermarks followed by `synced`, changes containing only channel ID and committed version, and 20-second heartbeat comments. Recheck permissions on access changes, before delivery and every 20 seconds. Do not limit streams per login or maintain Redis leases for browser connections. Flush through compression and proxy layers. Use NestJS and RxJS with one Redis pub/sub subscription per API instance and local fan-out.
- [x] Use PostgreSQL as the recovery source. Serialize sequence allocation through commit for each channel. Publish only after commit. Keep 64-bit versions lossless across storage, event IDs and client cursors. Return paged changes, removal IDs, updated details and versioned sync state through a stable upper bound.
- [x] Open a native fetch stream with eventsource-parser alongside the baseline request. Use SharedWorker to combine subscriptions for the same login, workspace and effective identity. Keep the workspace stream open on channel switches, dispatch locally by channel, merge only identical pending change reads and fall back to per-tab streams when sharing is unavailable. Buffer signals until the baseline is installed. Compare ready with the applied watermark, coalesce bursts and drain every page. Advance only through applied results and drain again on newer signals.
- [x] If a channel attaches after `synced` and is absent from the current set, recheck access using its last applied changes cursor. Clear a denied view, including a 404 after restoring an installed list before the first ready event. Keep a newly authorized listener attached for its ready event. If neither ready nor revoked arrives within 20 seconds, retry that listener even if the worker responds to pings. Leave other channels connected.
- [x] Cancel active reads and scheduled drains on `pagehide`. Ignore stale completions, retry interrupted pages on a persisted `pageshow` and resume changes from the last applied version. Ordinary tab hiding keeps the connection open.
- [x] Scope cursors by workspace, channel and query. Reset and reload invalidated, deleted or excessive gaps. Abort on switch, sign-out, navigation or lost access and ignore stale responses.
- [x] Use the latest applied watermark as `Last-Event-ID` for individual streams. Recover shared streams from each tab’s applied cursor after the channel handshake. Use full jitter for each exponential retry. Draw a fresh uniform delay from zero to the current maximum of 1, 2, 4, 8, 16 or 30 seconds in order, capped at 30 seconds. Reset only once the active stream is ready and all outstanding changes have been applied.
- [x] On the browser’s `online` event during backoff, cancel the timer and retry once immediately from the applied cursor. If this fails, use the next jittered backoff delay. Ignore repeated events while connecting or connected. Never restart a stopped or aborted stream. Stop on HTTP 401 or 403 from the stream or changes endpoint.
- [x] Keep hidden tabs connected, recheck on visibility return and reconnect immediately if disconnected. Merge by ID and newest version, refresh changed older messages and anchor the first visible row and offset. Continue from the oldest loaded activity and ID while the bottom sentinel is visible.
- [x] Use local fixtures for versioned sync progress and filter removals. A stale browser cursor cannot grant access. Verify that losing authorization stops delivery immediately.
- [x] Follow new messages only at the bottom. Otherwise show a clickable count that returns to the latest message. Load earlier messages automatically with the list spinner and keep history scroll anchored.
- [x] Connect to one local API instance and write through another with real PostgreSQL and Redis. Cover competing commits, handshake races, more than 50 changes, a deep reorder, sync-only updates, dropped and repeated signals, reset and sign-out. Assert convergence without exposing message or profile data in notifications.
- [x] In rendered tests, vary the random draws and advance controlled time through the cap and reset. Verify that a failed later page and a late read during the next handshake preserve backoff. Fire repeated `online` events during backoff, connection setup and an open stream. Verify one immediate request with the latest applied ID, no stale timer, the next jittered wait after failure and no retry after unmount, sign-out or HTTP 401/403.

[Spec · HTTP and real-time updates](../../direct-message-management/spec.md#http-and-real-time-updates) · [User stories 11–12, 16, 18–19, 42](../../direct-message-management/spec.md#user-stories)

## Comments

- `a9459a9b2` added committed changes and SSE recovery. `4602f2434` guarded backoff reset against stale streams. `32c669da8` added one immediate online retry. `7b86c498a` moved paged JSON reads into a separate SWR hook.
- 45 initial tests passed. The 34-case jitter and 42-case online runs passed. The final rehearsal verified applied cursors, repeated online events, the 30-second cap, 401/403 termination and an nginx heartbeat after 20 seconds.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
