# 08: Photo Story with Location and AI Disclosure

**What to build:** A publisher creating a Facebook Story with photo items can apply Location and AI Disclosure to them. Location is sent with the `place` write parameter on the unpublished Photo upload that feeds the photo Story. AI Disclosure uses the Story post ID returned by photo Story publishing together with the Page post AI write contract. Both are accepted combinations of official write interfaces and are not claimed as verified on real Meta.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 13, 24–26, 28–32; User Stories 8, 9, 35, 42, 47, 48).

**Blocked by:** 01 (Feed post Location with manual Page ID entry)

**Status:** resolved
Resolved:2026-12-09

- [x] For Story, the AI Disclosure control is available for photo items, and Location applies to photo items.
- [x] When Location is set, the unpublished Photo upload includes `place`. No unsupported direct Photo-node update is used.
- [x] When AI Disclosure is selected, the Story post ID returned by photo Story publishing receives the Page post AI update. The uploaded photo ID is never used in place of the Story post ID.
- [x] Photo items never call the video collaborators edge.
- [x] If the AI update fails after the Story is published, the published result is preserved through the existing published-result error pattern and the Story is not republished.
- [x] Existing Story pending/confirmation protections are preserved for photo items.
- [x] Covered by local lifecycle tests with stateful fakes: place on the Photo upload, the AI update targeting the Story post ID, and a post-publication AI failure without republish.
- [x] Affected type checks and lint pass.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `1d51d2f0`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.

Third review pass (2026-12-10): a later Story item that fails after earlier items are live now
raises the published-result error carrying the last published item's ID/URL, so the workflow
preserves it instead of losing the result. See also 09 for the single Graph version.
