# 23: Send Meta files and stickers

**What to build:** A merchant can preview and send supported files or first-party stickers from the Facebook or Instagram composer without making customer media available to publishing.

**Blocked by:** [14 Send standard Meta replies](14-standard-meta-replies.md), [20 View private Meta attachments](20-private-meta-attachments.md)

**Status:** resolved

- [x] Use one attachment picker with previews and per-item explanations before upload. Enforce supported formats per login, up to 8 MB per image or GIF and 25 MB per video, audio item or file in both UI and service. Detect MIME mismatches and reject unsupported stickers.
- [x] Upload directly into protected DM storage with workspace, channel and conversation checks. Use supported direct provider upload or an attachment ID scoped to the sending account. Refresh an expired reusable ID only from a retained authorized file.
- [x] Recheck eligibility, ownership, grants and limits for each item before dispatch, including after slow uploads. Respect provider throttling and apply manual idempotency, failure, receipt and retry behavior independently. Keep every private upload out of the publishing media library.
- [x] Verify all three Meta logins with simulated providers, rendered previews and local storage. Cover maximum and oversized inputs, mixed selections, forged file references, revoked access, expiry mid-send and duplicate submission. Check cleanup of stored uploads and zero provider sends for blocked items.
- [x] Open the system picker from a single plus button. Explain the active login’s allowed formats and per-file limits on hover and keyboard focus before selection. Put the Facebook Like sticker in a distinct strip inside the emoji panel. Keep text emoji separate and omit unsupported stickers.

[Spec · Media, Stories and reactions](../../direct-message-management/spec.md#media-stories-and-reactions) · [User stories 26, 29, 37–40](../../direct-message-management/spec.md#user-stories)

## Comments

- `3c606661f` and `366b7d3a0` added protected uploads and sequential sends. `867c9ff12` disposed previews and surfaced changed permissions. Meta uploads obtain fresh handles from authorized private bytes. Stickers are limited to Page Like.
- 91 focused cases and 19 final UI cases passed. [Retry tests](17-send-confirmation-and-retry.md#comments) exercised retained files and renewed handles without a duplicate send.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. The tooltip and per-item validation share the supported formats and size policy. The Like sticker is a separate action inside the Facebook emoji panel. Retry still reuses the original send key.
