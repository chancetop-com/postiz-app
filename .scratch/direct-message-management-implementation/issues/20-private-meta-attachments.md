# 20: View private Meta attachments

**What to build:** A merchant can inspect and download captured Meta attachments inside the conversation. A temporary provider failure leaves the message readable and private files never appear in publishing media.

**Blocked by:** [04 Receive Instagram messages through both logins](04-instagram-inbox-logins.md), [06 Erase an unlinked channel or closed workspace](06-unlink-and-workspace-closure.md)

**Status:** resolved

- [x] Archive media-only and mixed deliveries with one attachment per message and ordinal. Capture the short-lived reference, detected type, bytes, private storage key, acquisition time and state. Schedule transfer promptly after durable intake and recover pending work after interruption.
- [x] Run resumable directMessageMediaWorkflow on the existing Temporal main queue. Fetch temporary Meta content with bounded streaming, actual type inspection and existing safe media-fetch rules. Send authorization only to the intended provider. Retry recoverable failures and renew links when possible. Mark source expiry only when irrecoverable.
- [x] Keep objects in a private namespace scoped to workspace and conversation. Authorize previews, range reads and downloads against the active channel and parent message. Keep credentials and temporary URLs out of jobs, logs and client errors. Exclude Instagram Story media.
- [x] Provide a full-screen conversation viewer for images and videos with position, previous and next controls, keyboard controls, image zoom and pan, video playback, download and dismissal. Escape closes the topmost viewer first. Play audio inline with progress and duration. Offer file and shared-content downloads only for authorized files.
- [x] Index pending transfer and retention work. Revoking a channel must stop file access immediately, including while a transfer is in flight.
- [x] Delete objects before archive rows for every applicable cleanup scope. A late transfer cannot revive a deleted binding. Distinguish pending, retryable, stored and source-expired states without erasing text.
- [x] Use local media responses, worker interruptions and rendered tests to cover duplicate delivery, byte limits, MIME mismatch, expired and renewed sources, protected ranges, cross-workspace denial and interrupted file-first cleanup. Confirm absence from the publishing library.
- [x] Use the approved `react-zoom-pan-pinch` component for 1–4× image zoom. Check off-center double-click, wheel and pinch at the gesture focus, bounded drag, keyboard and button zoom, percentage reset and reset on switching items.
- [x] Open each photo or video directly in the viewer. Dismiss on an empty-space click even when zoomed. Do not dismiss after a drag or pinch, or when interacting with the media. Escape dismisses the viewer before its drawer.
- [x] Reserve the complete inline audio player height during loading. Loading the file and metadata must leave neighboring history at the same position.
- [x] Attempt video autoplay and retain the native controls, including any browser-provided speed and picture-in-picture actions. Keep manual play available. Use a single native inline audio player for playback, progress, timing and seeking. Omit the extra waveform, time display and download button.

[Spec · Media, Stories and reactions](../../direct-message-management/spec.md#media-stories-and-reactions) · [User stories 39–41, 46–48](../../direct-message-management/spec.md#user-stories)

## Comments

- `fc2f9f18f` added protected transfer and viewing. `04edc13a1` corrected retry deadlines across time zones. `7b86c498a` handled encrypted renewal credentials and late identification of Story media.
- 55 tests passed for capture, ranges, rendering and scoped deletion. The final browser played the protected video and the off-mode deletion rehearsal verified removal. See [private storage requirements](../../direct-message-management/deployment.md).

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. The approved image library is now a runtime dependency. The browser regression measures the photo itself through wheel, double-click, pan, navigation and pinch. Native video controls remain as agreed. Inline audio uses local peaks, with native playback and a seek bar for long clips or unavailable decoding.
