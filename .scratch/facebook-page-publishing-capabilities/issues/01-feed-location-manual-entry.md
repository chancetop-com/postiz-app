# 01: Feed post Location with manual Page ID entry

**What to build:** A publisher can attach a **Location** to a Facebook Page text, link, single-photo, or multi-photo Feed post. The Facebook settings gain a Location selector that mirrors Instagram's manual mode: it opens in manual entry, accepts a numeric Page ID plus an optional display name, and saves one location selection. The selection survives drafts, scheduling, and the public post API, and the Feed publication sends it as the documented `place` write parameter. This slice establishes the Facebook Location settings contract that later content types reuse.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 5, 6, 8, 9, 18, 19, 35, 36; User Stories 22, 23, 31, 36, 37, 39, 40, 43, 44).

**Blocked by:** None (can start immediately)

**Status:** resolved
Resolved:2026-12-09

- [x] The Facebook settings show a Location selector that defaults to manual entry every time it opens, including after a completed or cancelled entry.
- [x] Manual entry accepts a numeric string Page ID with an optional display name; non-numeric input is rejected locally; an unnamed selection displays its ID; cancel leaves the saved selection intact; the saved selection can be removed.
- [x] Manual entry never triggers a third-party Page metadata request.
- [x] The Location setting is optional, stored as one Page ID string plus display-only name/address, and round-trips unchanged through the editor, draft save/edit, scheduling, and the public post API. Large numeric IDs stay strings; numeric JSON IDs are rejected consistently with existing DTO conventions.
- [x] Text, link, single-photo, and multi-photo Feed publications include `place` with the selected Page ID when set and omit it otherwise. Display name, address, and UI state are never sent to Meta.
- [x] Existing Feed AI Disclosure (publish, then bounded best-effort AI update) and background-preset fallback behave as before; the background drop-and-republish fallback is not applied to Location.
- [x] A clear Location rejection before publication fails the post through the existing error flow; the location is not silently dropped to republish.
- [x] Covered by local tests at the existing seams: the Facebook publication lifecycle with the fake-platform adapter, the public post HTTP harness, and the provider-settings form harness. No real Meta calls.
- [x] Affected type checks and lint pass.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `2be55230`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.
