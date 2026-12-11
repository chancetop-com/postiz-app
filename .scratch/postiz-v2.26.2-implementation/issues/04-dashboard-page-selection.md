# 04: Connect multiple dashboard pages within quota

**What to build:** Let a merchant select several provider pages in the dashboard, see which pages connected, and refresh the resulting channels from the same login.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Use one organization-locked quota check and write path that Connect Links can also call. Two concurrent selections competing for the last slot create at most one additional channel.
- [x] The first page uses the login row. Each additional page retains the root credential identity. Demonstrate credential refresh for multiple pages from one LinkedIn login.
- [x] Validate each selected identifier against the provider’s page identity. Reject empty batches and batches over 100, deduplicate identical selections, and report the index and reason for each failed selection while keeping successful pages.
- [x] Verify the existing soft-deleted-page behavior separately for the login row and additional pages. Reconnecting an existing page preserves its channel slot.
- [x] Cover reconnection for all seven dashboard channels, including TikTok Business, in the offline suite. For a YouTube account with no channel, the UI explains how to create a channel or switch accounts, and the stored channel count stays the same.

[Parent specification](../spec.md)


## Acceptance

The accepted combined revision is `c3bc2d921e246899f5957fc7de4d923d6ada6c52`. The following commands ran from the worktree root. The database URL pointed to a disposable PostgreSQL 17 container bound to loopback.

- `TICKET11_DATABASE_URL=<local-fixture-url> pnpm exec vitest run tests/dashboard-channel-reconnect.test.ts tests/dashboard-page-quota.test.ts tests/channel-multistep-binding.test.ts tests/channel-multistep-selection.test.tsx tests/channel-connect-callback.test.tsx tests/channel-credentials.test.ts --reporter=verbose` passed **107/107** across six suites. Seven initial authorizations and reconnections preserved the initiating organization, channel ID and slot. The TikTok Business callback forwarded its native authorization code. A Google account with zero channels saw recovery guidance and consumed zero slots. A subsequent login after creating a channel succeeded. [Combined per-case log](../evidence/04/combined-c3bc2d921.log)
- `bash tests/security/run-release.sh c3bc2d921 .scratch/postiz-v2.26.2-implementation/evidence/04/security-c3bc2d921` passed **16/16** release API/unit, **15/15** historical and **6/6** Chromium checks. [Run summary](../evidence/04/security-c3bc2d921/summary.txt)

### Earlier product revision

Product revision `d32b49b2d84afe1ae86516a364c19bf539968c5b` includes both the full-page picker and the dashboard modal. The API validates the platform's list of manageable pages, confirms the identity during lookup, and returns original selection indices and per-page results. When the login is still pending, its existing channel slot covers the first successful selection. Further selected pages use the same organization-locked writer as Connect Links.

- **Merchant interface and API.** `TICKET11_DATABASE_URL=<local-fixture-url> pnpm exec vitest run tests/dashboard-page-quota.test.ts tests/channel-multistep-binding.test.ts tests/channel-multistep-selection.test.tsx tests/channel-connect-callback.test.tsx --reporter=verbose` passed 62/62. The database fixture uses the candidate Prisma schema in an isolated PostgreSQL 17 container and serves the actual dashboard route over loopback. Two concurrent two-page requests started with two login rows and a limit of three. Three pages connected and one extra was rejected at index 1. Both deleted predecessors retained their rows and deletion times. Reconnecting the two live pages kept both IDs and slots. Refreshing one LinkedIn page rotated the credential on both sibling pages. [Per-case results](../evidence/04/selection-d32b49b2d.log)
- **Callback dependency.** The offline dashboard suite now exercises initial authorization and existing-channel reconnection for seven provider identifiers, including TikTok Business. On the pre-03 callback, ten cases stopped at the missing state-verifier variable, including the YouTube no-channel/retry case. The rendered YouTube recovery guidance already passed in the picker suite. [Pre-03 callback results](../evidence/04/callback-before-auth03.log)
- **Release suites on the product commit.** `bash tests/security/run-release.sh d32b49b2d .scratch/postiz-v2.26.2-implementation/evidence/04/security-d32b49b2d` passed 15/15 legacy and 2/2 Chromium checks. The release HTTP/unit suite passed 10/15. The staged authorization cases in rows 1, 2, 3 and 8 and the HTML attribute case in row 10 remained open on that revision. [Run summary](../evidence/04/security-d32b49b2d/summary.txt)
