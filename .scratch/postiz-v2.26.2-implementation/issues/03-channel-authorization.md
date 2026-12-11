# 03: Bind channel authorization to the selected provider

**What to build:** Let a merchant complete the channel authorization they started, retry a failed save, and reconnect an existing channel without transferring it to a different provider.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Exercise dashboard, public API, enterprise and Connect Link issuance. Each new authorization binds its chosen provider, and a valid same-provider callback completes through each applicable entry point, including the encrypted Connect Link flow.
- [x] An invalid or expired state and a callback for a different bound provider return HTTP 400. A valid pre-upgrade state missing only the provider marker is accepted within its agreed one-hour lifetime and rejected after expiry.
- [x] An unsuccessful custom-fields save leaves the same state available for a retry. A successful save consumes it, and a later attempt cannot save a second time.
- [x] A conflicting credential-based save for the same channel identity in the same organization returns HTTP 409 across providers. Verify the original owner, channel identity and credentials in storage, then demonstrate a successful same-provider reconnection.

[Parent specification](../spec.md)

## Local verification

Product commit `ebfb97c1d13bf10890d6082dad33b3371de8e059` on `impl/v2262-03` includes integration commit `3a5864295e56552145ffdf52445eb4c12a915e2a`. The worktree started at `905f896fd98a581c775f97d96e98c4eb5e11103a`. The local acceptance used synthetic provider responses, a loopback Nest HTTP server, a dedicated PostgreSQL 17 database on port 55433, Redis 7 on port 56383, and a synthetic local AES key.

| Matrix row | Observed behavior |
| --- | --- |
| 1 | A same-provider dashboard callback completed. An unknown state and a callback for another provider returned HTTP 400. The intended provider could still use the latter receipt. A historical receipt with one hour remaining succeeded, while a receipt arriving at the end of its original Redis lifetime expired. A Connect Link expiring during consent also returned a callback error with status 400. |
| 2 | A storage failure retained the verifier, reconnect context and original expiry. Raising the synthetic quota after a rejected HTTP save let the same state complete once with 201. Submitting it again returned 400. Two simultaneous submissions of one form produced one successful save. |
| 3 | A conflicting credential provider received HTTP 409. Comparing the complete PostgreSQL record before and after confirmed identical ownership, identity and encrypted credentials. The original provider then reconnected on the same row and its newly stored token decrypted correctly. Concurrent registrations of one new identity produced one 201, one 409 and one row matching the winner. |
| 8 | Dashboard, public API, signed enterprise and Connect Link issuance bound the selected provider. All four issuance paths produced a successful HTTP callback. Both current and pre-upgrade Connect Links reached encrypted page selection and saved the selected page under the issuing organization. An interrupted ordinary issue left no usable verifier. |

Run from the repository root with the task's synthetic database initialized from the candidate schema. The shared dependency directory was a read-only input to the security runner. The authorization suite used a worktree-local Vite cache.

```sh
TICKET03_DATABASE_URL='postgresql://postiz:synthetic-local@127.0.0.1:55433/postiz_v2262_auth03' REDIS_URL='redis://127.0.0.1:56383' pnpm exec vitest run tests/channel-authorization-storage.test.ts tests/channel-authorization-upgrade.test.ts tests/security/channel-authorization.test.ts tests/channel-public-connect-link.test.ts tests/dashboard-channel-reconnect.test.ts --maxWorkers=1 --reporter=verbose

revision=ebfb97c1d13bf10890d6082dad33b3371de8e059
bash tests/security/run-release.sh "$revision" ".scratch/postiz-v2.26.2-implementation/evidence/security/$revision" /private/tmp/postiz-wf01/node_modules
```

[HTTP, PostgreSQL and Redis results](../evidence/03/product-authorization.log) · [Initial normal callback failure](../evidence/03/red-callback.log) · [Duplicate form regression](../evidence/03/red-duplicate.log) · [Interrupted issuance regression](../evidence/03/red-issuance.log) · [Release security summary](../evidence/security/ebfb97c1d13bf10890d6082dad33b3371de8e059/summary.txt)

The five authorization suites passed 50 of 50 tests. The release runner passed all 16 policy checks, six Chromium checks, and 15 legacy cases. The interim backend typecheck reported three diagnostics assigned to tickets 04, 07 and 12. The release-wide build remains part of ticket 19. [Backend typecheck](../evidence/03/product-backend-typecheck.log) · [Release policy output](../evidence/security/ebfb97c1d13bf10890d6082dad33b3371de8e059/v2262.log) · [Chromium](../evidence/security/ebfb97c1d13bf10890d6082dad33b3371de8e059/browser.log) · [Legacy cases](../evidence/security/ebfb97c1d13bf10890d6082dad33b3371de8e059/legacy.log)

After merging ticket 07 from the integration branch, commit `2f1c0d0dce4c90b4c1fb64f27c5dcde0e1f5172c` also passed all 16 release policy cases, six Chromium cases and 15 previous security cases. [Integrated run](../evidence/security/2f1c0d0dce4c90b4c1fb64f27c5dcde0e1f5172c/summary.txt)
