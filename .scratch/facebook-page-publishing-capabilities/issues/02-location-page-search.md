# 02: Location search by Page name

**What to build:** From the Facebook Location selector, a publisher can switch from manual entry to search, type a place name, and pick a result. Results come through the selected Facebook channel's existing authenticated provider-function route, include only place candidates with valid location data, and show enough identifying information (name, username/link, address) to tell same-name regional Pages apart. When public Page search is unavailable, the selector explains why and manual entry stays usable.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 8, 10, 11, 12, 34, 35; User Stories 18, 19, 36, 37, 38).

**Blocked by:** 01 (Feed post Location with manual Page ID entry)

**Status:** resolved
Resolved:2026-12-09

- [x] The Location selector can switch between manual entry and search and back; it still opens in manual mode by default.
- [x] Search is a Facebook-channel provider function, not a borrowed Instagram call. It uses an appropriate server-side token source; credentials never reach the browser. Cached results are scoped to channel and query.
- [x] Location results exclude Pages without valid location data and display distinguishing information for same-name Pages.
- [x] Permission failure (missing App-level PPMA/PPCA access), request failure, and empty results are shown as distinct states. None of them claims the target Page does not exist, and none asks the user to reconnect merely to fix missing App approval.
- [x] Selecting a search result produces the same Location setting shape as manual entry.
- [x] Covered by local tests: provider-function behavior with faked Graph responses (success, place filtering, permission error, request error, empty), and form-harness tests for mode switching, distinct same-name results, channel-scoped searches, and the unavailable-search states.
- [x] Affected type checks and lint pass.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `6a9ea661`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.

Second code review (2026-12-09) fixed the Page search error classification: the non-2xx Graph body was stringified twice, so numeric permission codes (10/200) never matched and a permission failure could be reported as a request error. The request/classification logic now lives in one shared helper used by Facebook and Instagram (Facebook Login).
