# 06: Ordinary Video with AI Disclosure, Collaborators, and Location

**What to build:** A publisher choosing ordinary Video can apply AI Disclosure, Collaborators, and Location. AI Disclosure is sent on the video creation request using the official newer-SDK parameter, with the version scoped to this flow. Collaborators are invited through the official video collaborators edge once the video ID exists; this follows the user-accepted assumption that ordinary videos support it. Location is applied by reading the video's `post_id` and updating `place` on that associated Page post. Once the video exists, later step failures keep its ID and URL and never trigger a re-upload.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 4, 7, 20, 21, 25, 26, 28–32; User Stories 5, 9, 11, 32, 45–48, 50).

**Blocked by:** 01 (Feed post Location with manual Page ID entry), 04 (Collaborators with manual Page ID entry, invited on Reels)

**Status:** resolved
Resolved:2026-12-09

- [x] Ordinary Video still routes to the video upload interface. When AI Disclosure is selected, the creation request includes the AI parameter using the Graph version that matches the cited SDK contract. Other providers were not upgraded as part of this ticket; the later v27 decision does upgrade Instagram and the Conversions API (see 09 and the Decision 7 amendment).
- [x] The AI Disclosure control applies to ordinary Video, and its label no longer says it is only for text and photo posts.
- [x] After the video ID is obtained, it is retained along with the release URL before any later step can fail.
- [x] Each selected collaborator is invited once via the collaborators edge with the correct video ID, with per-target progress and the same no-blind-replay rules as Reels.
- [x] Location reads the video's `post_id` and updates `place` on that Page post. A missing or ambiguous `post_id` is an existing-style publishing error. No compound ID is fabricated, and `location_source_id` is not used as a place alias.
- [x] Failures after the video exists use the existing published-result error pattern: the created ID/URL is preserved, and the original upload is never repeated to retry an invitation or location update.
- [x] Description and supported title are retained.
- [x] Covered by local lifecycle tests with stateful fakes: AI on the creation request, invitation sequencing and resume, `post_id` lookup then place update, missing `post_id`, and follow-up failure after creation without re-upload.
- [x] Affected type checks and lint pass.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `321a0ade`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.

Third review pass (2026-12-10): collaborators are only sent for an explicit Video type, so a
legacy post with no type cannot send a stored selection; documented capabilities continue to
live on one Graph version (09).
