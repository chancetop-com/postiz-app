# 21: Recover TikTok images and videos

**What to build:** A TikTok Business merchant can view incoming images and videos after their temporary links expire when Postiz captured the files in time.

**Blocked by:** [05 Receive TikTok Business messages](05-tiktok-business-inbox.md), [20 View private Meta attachments](20-private-meta-attachments.md)

**Status:** resolved

- [x] Recognize TikTok image and video references on signed delivery and recovery. Exchange the authorized conversation, message and media IDs for a download URL and start the protected transfer promptly within the 24-hour availability period.
- [x] Use required provider authorization only for the intended destination. Reuse bounded type-checked streaming, private storage, protected viewer and download controls. Respect throttling, resume pending transfers and renew expired URLs while the source remains recoverable.
- [x] Show a source-expired placeholder only when recovery is impossible. Preserve text, surrounding messages and unavailable private shares. Prevent transfers from restoring files after scoped deletion.
- [x] Use simulated ID exchanges, controlled time and local worker retries to verify timely capture, URL expiry and renewal, irreversible loss, duplicate delivery, interrupted transfers and revoked access. Verify both image and video playback and absence from publishing media.

[Spec · Media, Stories and reactions](../../direct-message-management/spec.md#media-stories-and-reactions) · [User stories 39–41, 43](../../direct-message-management/spec.md#user-stories)

## Comments

- `7812be2ba` added TikTok image and video capture with URL renewal. `7b86c498a` decrypted download credentials immediately before use.
- 55 tests passed and six passed again on rerun. Offline Chrome decoded images and played MP4. The final transfer regressions exercised encrypted tokens with simulated providers.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)
