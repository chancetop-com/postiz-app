# 05: Collaborator search by Page name

**What to build:** From the Collaborators selector, a publisher can switch to search, find another person's Facebook Page by name, and add it. Unlike Location search, collaborator results are not filtered by physical address, so brand and creator Pages appear. Unavailable search is handled the same way as Location search, and manual entry stays usable.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 8, 10–12, 34, 35; User Stories 18, 19, 30, 38).

**Blocked by:** 02 (Location search by Page name), 04 (Collaborators with manual Page ID entry, invited on Reels)

**Status:** resolved
Resolved:2026-12-09

- [x] The Collaborators selector can switch between manual entry and search and back; it still opens in manual mode by default.
- [x] Collaborator search uses the Facebook channel provider-function route and does not apply the location address filter.
- [x] Results show enough identifying information to tell same-name Pages apart. Choosing a result adds a deduplicated selection with the same shape as manual entry.
- [x] Permission failure, request failure, and empty results show distinct states consistent with Location search, and manual entry remains available.
- [x] Covered by local tests: provider-function behavior (no address filtering, permission/request errors) and form-harness tests for search mode, deduplication against existing selections, and unavailable-search states.
- [x] Affected type checks and lint pass.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `2dd0f6db`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.

Second code review (2026-12-09) fixed the Page search error classification: the non-2xx Graph body was stringified twice, so numeric permission codes (10/200) never matched and a permission failure could be reported as a request error. The request/classification logic now lives in one shared helper used by Facebook and Instagram (Facebook Login).
