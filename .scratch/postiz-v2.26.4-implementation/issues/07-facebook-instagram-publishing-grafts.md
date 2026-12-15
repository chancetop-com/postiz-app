# 07: Graft Facebook AI-disclosure waiting and Instagram retry/probe onto fork publishing

**What to build:** Facebook ordinary-video AI disclosure via the upstream wait-and-edit path inside the fork's pending-finalize structure — readiness polling, then the AI edit through the linked Page post, serialized with collaborators and content-location steps, completing without the label (warning only) whenever waiting or editing fails, and never resending the video. Instagram's transient-error handling adopted with fork recovery semantics: bounded identical-parameter container retries, no publish resend, and probe outcomes that skip published items or complete through the fork's unconfirmed warning instead of a fabricated receipt.

**Blocked by:** 01 (Stage the dual-parent merge candidate).

**Status:** resolved

- [x] Offline stub sequence proves: create without the AI parameter, pending wait bounded at seven minutes, edit of the linked Page post, then collaborators/location in order
- [x] Wait timeout, processing error, and edit failure each complete the post without the label and never fail or resend it; collaborator/location failures keep published-with-error semantics
- [x] In-flight legacy pending records without the new fields are treated as no-AI; Reel and Story AI paths are byte-for-byte the fork's existing behavior
- [x] Container creation retries only the transient failure (at most three, five seconds apart) with identical parameters each attempt; the publish call is never resent by the transport
- [x] Probe branches behave as decided (multi-item skip, single/carousel unconfirmed warning, unpublished rethrows the original error); the new pending shape is recorded for the replay gate in ticket 12

## Comments

Completed Facebook ordinary-video AI disclosure wait-and-edit graft and Instagram 2207032 retry/probe graft on `ticket/07-fb-ig-publishing`:

- **Row 7 (`facebook.provider.tsx`)**: Verified against `4a398a461..2174aebd2`; upstream had zero non-conflicting hunks beyond moving `label_made_with_ai` out of the video conditional. Fork already exposes the persistent `facebook_made_with_ai` checkbox across text/photo/video/Reel/Story alongside `post_type`, `LocationSelector`/`FacebookManualLocation`, and `FacebookCollaborators`; retained fork UI cleanly (`Status: resolved`).
- **Row 14 (`facebook.dto.ts`) & Row 15 (`facebook.provider.ts`)**: Removed create-time `is_ai_generated` from `/videos` creation (both `post_type='video'` and `.mp4` Feed posts). Added `madeWithAi?: boolean`, `started?: number`, `aiApplied?: boolean` to `FacebookVideoPendingData`; `checkPostStatus` (`checkAiVideoStatus`) polls `fields=status` up to `AI_VIDEO_WAIT` (7 minutes), and `finalizeVideo` runs `markVideoAsAiGenerated` (`fields=post_id` lookup + Page-post `is_ai_generated` edit) serially before fork collaborator invitations and Page-post `place` update. AI wait timeouts, `video_status === 'error'`, missing `post_id`, or AI edit failures emit `console.warn` only and complete without failing or resending; collaborator/location errors retain `PublishedWithError`; legacy `pendingData` without `madeWithAi`/`started` (and partial records missing `started`) bypass AI waiting/editing cleanly; Reel and Story paths are unchanged. Documented exact shape and state transitions in `.scratch/postiz-v2.26.4-implementation/evidence/07/fb-pending-shape.md` for Ticket 12.
- **Row 16 (`instagram.provider.ts`)**: Adopted upstream `bfad81eb8` session-invalidated error wording in `handleErrors` and `fa8c47c88` 3-attempt (5s backoff) container-creation retry restricted to transient `Failed to create media` with byte-identical parameters (`InstagramProvider` and `InstagramStandaloneProvider`). Kept `2207032` mapped to `'bad-body'` so `media_publish` is never transport-resent, and grafted `igPublishedFailedMediaCreate` onto fork recovery (`lastMediaId = ''; continue` in Story loop; `publishedWithoutMediaId()` unconfirmed outcome on single/carousel or trailing Story; rethrow original `BadBody` when unpublished/probe errors), preserving `2207051` and anti-republish checks.
