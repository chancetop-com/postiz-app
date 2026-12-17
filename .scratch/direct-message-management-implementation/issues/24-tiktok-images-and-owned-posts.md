# 24: Send TikTok images and owned posts

**What to build:** A TikTok Business merchant can send a permitted image or share a post from the selected account and see the effect of every successful item on the remaining reply allowance.

**Blocked by:** [16 Send TikTok replies within quota](16-tiktok-reply-quota.md), [20 View private Meta attachments](20-private-meta-attachments.md)

**Status:** resolved

- [x] On opening an eligible conversation and again before uploading, check IMAGE_SEND for the current business ID, conversation ID and STRANGER or SINGLE conversation type. Record the observation and time for display. Explain and block unknown or denied capability before any upload. Revalidate when the target or capability changes. If a concurrent probe supersedes this one (HTTP 409 with `image_unknown`), accept a newer observation for the same scope. Keep uploads disabled on a conflict alone, HTTP 403 or HTTP 429.
- [x] Allow only JPG or PNG up to 3 MB. Inspect type and size in both UI and service. Use private DM storage and obtain the authorized provider media ID before sending. Hide unsupported video, audio, file, GIF, sticker and reaction actions and reject forged requests.
- [x] Send text and images as distinct items. Validate each selected item against the current window and remaining allowance, reserve concurrent sends and count each success once. A failed upload costs no reply. A retry cannot repeat an already accepted item.
- [x] Use a separate picker with scroll pagination on the selected TikTok Business account’s video list. Reuse the existing list states, omit search and date filters, and keep selection across pages. Bind the selected post to the account and conversation from the list response. Reject tampering locally and use only SHARE_POST for sending or retrying.
- [x] Exercise local allowed, denied and unknown capability responses, both conversation types, size boundaries, MIME mismatch, a changed channel, mixed items with one place left and forged post IDs. Assert upload and send observations, protected storage and final quota.
- [x] Show JPG and PNG with the 3 MB limit on the plus control before selection, with automatic access checks on drawer open and before upload. Show progress or a blocking reason on the plus control without a separate permission button.

[Spec · Media, Stories and reactions](../../direct-message-management/spec.md#media-stories-and-reactions) · [User stories 28–31, 38, 40](../../direct-message-management/spec.md#user-stories)

## Comments

- `261a552dd` gated image uploads on the current conversation. `6a01692d2` and `7642011ea` verified post ownership and separated sharing from image selection. `587eef92b` rechecked ownership on retry.
- 119 tests passed in 11 suites, covering both conversation types, file limits, missing permission and quota competition. [Live capability checks](../../direct-message-management/manual-verification.md) remain separate.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. The picker explains the JPG and PNG limit using the same size policy as upload validation. The existing pre-upload capability check is unchanged.
