# 07: Video Story with AI Disclosure, Location, and Collaborators

**What to build:** A publisher creating a Facebook Story with video items can apply AI Disclosure, Location, and Collaborators to those items. The video Story keeps its existing upload / pending / finish structure. AI Disclosure and Location are sent as SDK-supported parameters at the appropriate publishing stage. Collaborators are invited through the official video collaborators edge before public finish (the accepted combination). In mixed photo/video Stories, each item receives only the options that apply to its media type.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 13, 23, 25, 26, 28–32; User Stories 7, 13, 34, 41, 42, 47, 48).

**Blocked by:** 01 (Feed post Location with manual Page ID entry), 04 (Collaborators with manual Page ID entry, invited on Reels)

**Status:** resolved
Resolved:2026-12-09

- [x] For Story, the AI Disclosure, Location, and Collaborators controls are shown (or explained) consistently with their applicability. Values hidden after a type switch are retained according to existing form behavior.
- [x] Each video Story item sends AI Disclosure (when selected) and `place` (when set) at the appropriate stage of its existing finish flow.
- [x] Each video Story item invites the selected collaborators via its own video ID before public finish, with per-item and per-target progress recorded in the existing Story pending handshake.
- [x] Photo items in a mixed Story are never sent to the video collaborators edge, and photo IDs are never substituted for video IDs.
- [x] The existing Story mutation-intent/confirmation protections still hold: uncertain results stop without blind replay, and items already published are not republished.
- [x] Clear rejections before an item's public finish fail through the existing error flow without silently dropping options.
- [x] Covered by local lifecycle tests with stateful fakes: single and multi-item video Stories, mixed photo/video Stories, partial-progress resume, and rejection.
- [x] Affected type checks and lint pass.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `0116d88e`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.

Third review pass (2026-12-10): a later Story item that fails after earlier items are live now
raises the published-result error carrying the last published item's ID/URL, so the workflow
preserves it instead of losing the result. See also 09 for the single Graph version.
