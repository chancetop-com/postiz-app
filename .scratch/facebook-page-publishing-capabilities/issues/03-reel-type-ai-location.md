# 03: Reel publishing type with AI Disclosure and Location

**What to build:** A publisher can explicitly choose **Reel** as a Facebook publication type, separate from ordinary Video and Story. A Reel publishes through the dedicated Reel interface (start, upload, processing, finish) instead of the ordinary video upload. When selected, AI Disclosure and Location are sent at the documented publishing stage. Ordinary Video keeps its current route; nothing is inferred from video dimensions, duration, or selected options.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 4, 7, 22, 25, 28–32; User Stories 2, 3, 6, 9, 33, 41, 45–48, 50).

**Blocked by:** 01 (Feed post Location with manual Page ID entry)

**Status:** resolved
Resolved:2026-12-09

- [x] The Facebook type selector and settings contract distinguish ordinary Video, Reel, and Story. Existing Post and Story behavior is preserved; existing video publications are not migrated to Reels.
- [x] Choosing Reel routes to the Reel interface; ordinary Video still routes to the existing video upload. Route choice depends only on the user's selection.
- [x] Reel publishing runs start → upload → pending processing checks → finish through the existing publication lifecycle (initial submission, pending checks, finalization).
- [x] Retries never create a second Reel: the session id and upload target are persisted before
 any bytes are sent, so a repeated upload lands in the same session. A failed upload re-sends the
 bytes to that same session (the upload step is not skipped while its result is unpersisted);
 that is idempotent and creates no second Reel. The one case that cannot be avoided is a lost
 start response: no video id exists yet, Meta offers no supported query to recover the session,
 so a retry starts a new session and the old one stays unpublished.
- [x] AI Disclosure is sent only when selected; Location `place` is sent only when set; both appear only at the documented Reel publishing stage. The Graph version matches the cited contract (later superseded: the whole integration now pins v27, see 09 and the Decision 7 amendment).
- [x] The AI Disclosure control is visible and applicable for Reel.
- [x] Captions and supported titles are retained.
- [x] The non-idempotent finish call is not blindly replayed after a lost response; it reads back state where a supported query can establish the result, otherwise it uses the existing uncertain-result failure behavior.
- [x] A clear parameter rejection before public finish fails the publication; AI or Location is not silently removed to publish another way.
- [x] Covered by local lifecycle tests with stateful fake Meta responses: success, processing delay, rejection, and a lost finish response. Settings round-trip tests cover the new type through the editor and the public API.
- [x] Affected type checks and lint pass.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `3f8ba77c`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.

Second code review (2026-12-09) re-checked the merged implementation against the Meta Reels Guide and found: `GET /{video-id}/collaborators` must request `id,invite_status` (not `collaborator_id,status`, which Graph rejects), a failed read must not be mistaken for a recorded invitation, a lost Reel finish can be resolved through `GET /{video-id}?fields=status`, and the documented `title` finish parameter was being dropped. Fixed on the same branch with local tests.

Third review pass (2026-12-10): the Reel upload session is now persisted (video ID, upload
target, media URL) before the bytes are sent, so a retry re-uploads into the same session instead
of starting a second Reel; a 5xx or lost finish is resolved through
`status.publishing_phase.publish_status`, and only a definite 4xx rejection fails directly.
Facebook now uses one Graph version for every call (see 09).
