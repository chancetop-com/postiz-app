# 04: Collaborators with manual Page ID entry, invited on Reels

**What to build:** A publisher can add other people's Facebook Pages as **Collaborators** on a Reel. The Facebook settings gain a Collaborators selector in manual mode: numeric Page ID plus an optional display name, multiple selections, deduplicated, with add/remove/cancel. A Page ID guide based on the verified Meta Ad Library flow helps users find IDs. During Reel publishing, each selected Page is invited through the official video collaborators edge before public finish. Publishing proceeds once each invitation request is accepted; it never waits for the target Page to respond.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 5, 6, 9, 14–17, 22, 25, 27–32; User Stories 10, 12, 14–17, 20–30, 46–48).

**Blocked by:** 03 (Reel publishing type with AI Disclosure and Location)

**Status:** resolved
Resolved:2026-12-09

- [x] The Facebook settings show a Collaborators selector that defaults to manual entry. It accepts numeric string Page IDs with optional display names, rejects non-numeric input locally, prevents duplicate IDs, supports add/remove/cancel without losing saved selections, and displays the ID when no name is given.
- [x] Collaborator entry has no physical-address requirement and no Instagram-style three-collaborator cap.
- [x] Manual entry never triggers a third-party Page metadata request.
- [x] The selector includes a Page ID guide using the verified Ad Library flow (All / All ads, search by Page name, check username/region, copy the numeric `view_all_page_id`). It uses the Coca-Cola United States example (`CocaColaUnitedStates`, Ad Library ID `820882001277849`), distinguishes the Page ID from an ad card's Library ID, and states that finding a Page does not confirm invitation eligibility. It does not invent a New Pages Experience delegate-ID conversion.
- [x] The Collaborators setting is an optional, deduplicated list of Page ID strings with display-only names, and round-trips through the editor, drafts, scheduling, and the public post API with consistent validation.
- [x] Reel publishing sends one invitation per selected Page to the video's collaborators edge, using the correct video ID and target Page ID string, before public finish.
- [x] Invitation progress is recorded per target in pending data. A target already recorded as invited is not invited again. A lost invitation response is not blindly replayed: state is read back where a supported query exists, otherwise the existing uncertain-result failure applies.
- [x] Publishing does not wait for acceptance, poll acceptance, or expose any Pending/Accepted/Declined UI.
- [x] A clear invitation rejection before public finish fails the publication through the existing error flow. Quota, permission, invalid-ID, and network errors are not all reclassified as "unsupported".
- [x] Covered by local tests: form-harness tests for the selector behavior; lifecycle tests with stateful fakes for multi-target invitations, resume after partial progress, lost response, and rejection; public API round-trip tests.
- [x] Affected type checks and lint pass.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `64e9c39e`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.

Second code review (2026-12-09) re-checked the merged implementation against the Meta Reels Guide and found: `GET /{video-id}/collaborators` must request `id,invite_status` (not `collaborator_id,status`, which Graph rejects), a failed read must not be mistaken for a recorded invitation, a lost Reel finish can be resolved through `GET /{video-id}?fields=status`, and the documented `title` finish parameter was being dropped. Fixed on the same branch with local tests.

Third review pass (2026-12-10): the Reel upload session is now persisted (video ID, upload
target, media URL) before the bytes are sent, so a retry re-uploads into the same session instead
of starting a second Reel; a 5xx or lost finish is resolved through
`status.publishing_phase.publish_status`, and only a definite 4xx rejection fails directly.
Facebook now uses one Graph version for every call (see 09).
