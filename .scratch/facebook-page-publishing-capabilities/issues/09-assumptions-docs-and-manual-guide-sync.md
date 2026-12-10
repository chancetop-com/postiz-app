# 09: Document implementation assumptions and sync the manual test guide

**What to build:** Maintainers can see, in developer-facing documentation, which Facebook capabilities rest on documented contracts and which rest on accepted combinations or assumptions. The project owner gets an optional real-platform manual test guide that matches the shipped UI and behavior. Neither document is a code-acceptance gate.

Parent spec: [spec.md](../spec.md) (Implementation Decisions 26, 37; User Stories 49, 51–53; Testing Decisions 20, 21).

**Blocked by:** 01, 02, 03, 04, 05, 06, 07, 08

**Status:** resolved
Resolved:2026-12-09

- [x] Developer-facing documentation lists each content type × capability with its basis: documented contract, official SDK write parameter, or accepted combination/assumption (ordinary Video collaborators, ordinary Video location via `post_id`, video Story collaborators, photo Story AI and location). It states what has not been verified on real Meta.
- [x] Known factual limits are recorded: PPMA/PPCA approval status for search, the New Pages Experience delegate-ID mapping, and the per-Page invitation quota.
- [x] The optional manual test guide is updated to match the final type names, selector behavior, and publishing flows. It still states that executing it is optional and independent of code acceptance.
- [x] Local test evidence and real-platform observations are kept clearly separate. No document claims that fake-platform tests proved real Meta behavior.
- [x] No real Meta tests, posts, or invitations are executed as part of this ticket.

## Comments

Implemented on `feature/facebook-page-publishing-capabilities`, merged as `052a0185`. Code review (standards + spec) ran on the integration branch; findings fixed in `b9580e2b` and `d4280566`. Acceptance is by local simulated tests and static checks only - no real Meta publishing or invitations were executed. See `docs/facebook-page-publishing-capabilities.md` and the optional `manual-platform-verification.md` guide.
Third review pass (2026-12-10): the per-flow Graph aliases were removed. Every Meta call now uses
`META_GRAPH_API_VERSION = v27.0` (Facebook, Instagram, Instagram Standalone, Conversions API);
the per-endpoint evidence is in `graph-api-25-to-27-impact.md`. `docs/facebook-page-publishing-capabilities.md`
was corrected where it claimed the video Story finish was always v27 while the code kept v25.
The project owner explicitly approved the resulting deviation from spec Decision 7 (Instagram and
the Conversions API inherit the bump); the spec carries the amendment. One live behaviour is
documented as-is rather than changed: a 5xx on a video Story finish fails the post through the
normal error flow, while only a lost response keeps the uncertain-result path.
