# 18: Show rich message and profile context

**What to build:** A merchant can understand what the correspondent replied to even when a Story, shared post or profile is no longer available.

**Blocked by:** [04 Receive Instagram messages through both logins](04-instagram-inbox-logins.md), [05 Receive TikTok Business messages](05-tiktok-business-inbox.md)

**Status:** resolved

- [x] Copy text without quoted context. Navigate to the local original across history pages. Stop scrolling on manual takeover or request failure.
- [x] Preview Story images and videos in the shared viewer without a download action. Preserve valid web actions separately from reply labels and never follow postback payloads.
- [x] Open the entire linked share card and explicit HTTP(S) URLs in a new tab. Leave unavailable cards inert.
- [x] Offer native text replies to eligible messages on Facebook Pages, Instagram via Facebook and TikTok Business. Validate the target in the current conversation, preserve it on retry and let the sender cancel the quote without losing typed text.
- [x] Show normalized quote context, Meta shares and Reels, cards, stickers, TikTok shares and QA cards, and provider-supplied marketing and automation markers including AUTO_REPLY. Preserve a useful placeholder for unsupported, deleted or private content. Deduplicate legacy sticker and image pairs.
- [x] For both Instagram logins prioritize reply_to.story over ordinary quote context in intake and recovery. Store only the Story ID and URL, render directly while available and show an expired or unavailable card afterwards. Never archive or proxy-cache Story media. Do not assume Facebook supplies equivalent fields.
- [x] Keep an Instagram Story response associated with the correspondent's IGSID so an ordinary eligible reply can continue after Story expiry. Never address the Story itself. Download shared content only when a protected local file exists.
- [x] Apply the same normalized display contract to messages from webhooks and recovered history.
- [x] Use returned name, username, scoped ID and initials with available mutual-follow status. Link only the @handle in the drawer to the Facebook, Instagram or TikTok profile in a new tab for a valid returned username. Keep names and scoped IDs as text. Require approved Business Asset User Profile Access and opt-in for a permitted picture. Omit locale, timezone and gender.
- [x] Run local webhook, archive and rendered tests for both Instagram logins, denied profile access, missing quotes, expired Stories, sticker duplication and unavailable shares. Verify no Story object enters storage and no unapproved profile request is issued.
- [x] Show known ad referral context in the drawer header independently of the current reply window. Do not expose ad IDs.

[Spec · Media, Stories and reactions](../../direct-message-management/spec.md#media-stories-and-reactions) · [User stories 22–24, 32, 41, 49](../../direct-message-management/spec.md#user-stories)

## Comments

- `58a20346a` normalized rich content and gated profile reads. `11765ee45` covered Story recovery through both Instagram logins. `7b86c498a` also removed existing previews when a later delivery identified a Story.
- 99 tests passed after search integration, followed by 59 after read progress. Two late-Story regressions verified object removal after an interrupted cleanup and an in-flight transfer.

[Local acceptance](../rehearsals/26/README.md#post-review-rehearsal) · [Review findings](../review/report.md) · [Resolution](../review/resolution.md)

- Prototype follow-up. The archive exposes a boolean ad source to the header independently of the reply deadline. The ad identifier stays on the server.
