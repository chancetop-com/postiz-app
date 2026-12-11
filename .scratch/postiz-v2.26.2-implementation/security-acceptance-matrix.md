# Local security acceptance

## Delivery 1f22c5647

Every row below ran on `1f22c5647ccb5f69d9366bdf8aecc239bbb431b5`. The frozen installation used pnpm 10.6.1. The runner archived the committed tests with the product and their hashes matched the delivery worktree. [Command](evidence/19/security-runner.command) · [Provenance](evidence/19/security/summary.txt) · [Verified files](evidence/19/security/verified.txt)

| Row | Tested SHA | Entry point and input | Expected result | Observed result | Command and raw output |
| --- | --- | --- | --- | --- | --- |
| 1 | `1f22c5647` | Dashboard OAuth callback with a matching provider and a different provider | Complete the matching callback and reject the mismatch with 400 before provider dispatch | Both outcomes passed | [Command][d3cmd] · [Channel log][d3policy] |
| 2 | `1f22c5647` | Custom-fields save with a storage failure, a retry, and reuse after success | Retain state on failure, consume it on success and reject reuse | Retry succeeded once and reuse returned 400 | [Command][d3cmd] · [Channel log][d3policy] |
| 3 | `1f22c5647` | Reconnect to the same provider and save a conflicting provider credential | Reconnect successfully and reject the conflict with 409 before changing stored credentials | Reconnection passed and the conflict preserved the original channel | [Command][d3cmd] · [Channel log][d3policy] |
| 4 | `1f22c5647` | Chromium playback through `GET /public/stream` for MP4, MOV, M4V and WebM, plus range and inert-document requests | Fixed content type and headers, playable videos, 206/416 range results and no document execution | All four clips played to the end at 32×24. Every response used video/mp4, nosniff and CSP. Bytes 2–5 returned 206 and 2345. Out-of-bounds returned 416. Chromium identified the inert page as video. | [Command][d3cmd] · [Browser log][d3browser] |
| 5 | `1f22c5647` | Chromium POST and preflight to `/copilot/chat` with plain text and JSON | Reject plain text with 415, allow configured frontend JSON and dispatch it once | 415 and 201. The local handler received one message. | [Command][d3cmd] · [Browser log][d3browser] |
| 6 | `1f22c5647` | Create/update DTOs and a stored OAuth app with HTTP, HTTPS and FTP redirects | Accept HTTP(S) and reject FTP on each entry point | All three inputs had the expected outcome on all three entry points | [Command][d3cmd] · [Policy log][d3policy] |
| 7 | `1f22c5647` | Privileged directory API as a platform operator with USER, ADMIN and SUPERADMIN memberships | Allow only SUPERADMIN | USER and ADMIN returned 403. SUPERADMIN passed. | [Command][d3cmd] · [Policy log][d3policy] |
| 8 | `1f22c5647` | Issue provider-bound state through dashboard, public API, signed enterprise and Connect Link | Each selected provider is bound at issuance | All four entry points passed | [Command][d3cmd] · [Channel log][d3policy] |
| 9 | `1f22c5647` | Resolve ws from the root and the engine.io-client and viem override consumers | The manifest, importer, overrides and installed resolution use the fixed version | All three dependency paths resolved 8.23.2. The upstream manifest has two named overrides and one direct dependency. | [Command][d3cmd] · [Policy log][d3policy] |
| 10 | `1f22c5647` | Serialize and read a formatted post containing attribute comparison signs, an ordinary link and a mention | Escape the attribute while retaining visible comparisons, link and mention semantics | Both serialization and reader assertions passed | [Command][d3cmd] · [Policy log][d3policy] |

The release batches passed 16 policy/channel and six browser assertions. All 15 assertions covering the previous nine fixes passed, including seven backend and eight UI cases. [Previous cases](evidence/19/security/legacy.log)

[d3cmd]: evidence/19/security-runner.command
[d3policy]: evidence/19/security/v2262.log
[d3browser]: evidence/19/security/browser.log

## Delivery b51bf471c

Every row below ran on `b51bf471c640a2660c6760170c93b14a64b2e0fa`. The frozen installation used pnpm 10.6.1. The runner archived the committed tests with the product and their hashes matched the delivery worktree. [Command](evidence/19-b51bf471c/security-runner.command) · [Provenance](evidence/19-b51bf471c/security/summary.txt) · [Verified files](evidence/19-b51bf471c/security/verified.txt)

| Row | Tested SHA | Entry point and input | Expected result | Observed result | Command and raw output |
| --- | --- | --- | --- | --- | --- |
| 1 | `b51bf471c` | Dashboard OAuth callback with a matching provider and a different provider | Complete the matching callback and reject the mismatch with 400 before provider dispatch | Both outcomes passed | [Command][d2cmd] · [Channel log][d2policy] |
| 2 | `b51bf471c` | Custom-fields save with a storage failure, a retry, and reuse after success | Retain state on failure, consume it on success and reject reuse | Retry succeeded once and reuse returned 400 | [Command][d2cmd] · [Channel log][d2policy] |
| 3 | `b51bf471c` | Reconnect to the same provider and save a conflicting provider credential | Reconnect successfully and reject the conflict with 409 before changing stored credentials | Reconnection passed and the conflict preserved the original channel | [Command][d2cmd] · [Channel log][d2policy] |
| 4 | `b51bf471c` | Chromium playback through `GET /public/stream` for MP4, MOV, M4V and WebM, plus range and inert-document requests | Fixed content type and headers, playable videos, 206/416 range results and no document execution | All four clips played to the end at 32×24. Every response used video/mp4, nosniff and CSP. Bytes 2–5 returned 206 and 2345. Out-of-bounds returned 416. Chromium identified the inert page as video. | [Command][d2cmd] · [Browser log][d2browser] |
| 5 | `b51bf471c` | Chromium POST and preflight to `/copilot/chat` with plain text and JSON | Reject plain text with 415, allow configured frontend JSON and dispatch it once | 415 and 201. The local handler received one message. | [Command][d2cmd] · [Browser log][d2browser] |
| 6 | `b51bf471c` | Create/update DTOs and a stored OAuth app with HTTP, HTTPS and FTP redirects | Accept HTTP(S) and reject FTP on each entry point | All three inputs had the expected outcome on all three entry points | [Command][d2cmd] · [Policy log][d2policy] |
| 7 | `b51bf471c` | Privileged directory API as a platform operator with USER, ADMIN and SUPERADMIN memberships | Allow only SUPERADMIN | USER and ADMIN returned 403. SUPERADMIN passed. | [Command][d2cmd] · [Policy log][d2policy] |
| 8 | `b51bf471c` | Issue provider-bound state through dashboard, public API, signed enterprise and Connect Link | Each selected provider is bound at issuance | All four entry points passed | [Command][d2cmd] · [Channel log][d2policy] |
| 9 | `b51bf471c` | Resolve ws from the root and the engine.io-client and viem override consumers | The manifest, importer, overrides and installed resolution use the fixed version | All three dependency paths resolved 8.23.2. The upstream manifest has two named overrides and one direct dependency. | [Command][d2cmd] · [Policy log][d2policy] |
| 10 | `b51bf471c` | Serialize and read a formatted post containing attribute comparison signs, an ordinary link and a mention | Escape the attribute while retaining visible comparisons, link and mention semantics | Both serialization and reader assertions passed | [Command][d2cmd] · [Policy log][d2policy] |

The release batches passed 16 policy/channel and six browser assertions. All 15 assertions covering the previous nine fixes passed, including seven backend and eight UI cases. [Previous cases](evidence/19-b51bf471c/security/legacy.log)

[d2cmd]: evidence/19-b51bf471c/security-runner.command
[d2policy]: evidence/19-b51bf471c/security/v2262.log
[d2browser]: evidence/19-b51bf471c/security/browser.log

## Delivery candidate 56d991bbf

Every row below ran on `56d991bbf27a48d92aa39aa1fd6b8222ea6f835b`. The frozen installation used pnpm 10.6.1. The runner archived the committed tests with the product and their hashes matched the delivery worktree. [Command](evidence/19-56d991bbf/security-runner.command) · [Provenance](evidence/19-56d991bbf/security/summary.txt) · [Verified files](evidence/19-56d991bbf/security/verified.txt)

| Row | Entry point and input | Expected result | Observed result | Command and raw output |
| --- | --- | --- | --- | --- |
| 1 | Dashboard OAuth callback with a matching provider and a different provider | Complete the matching callback and reject the mismatch with 400 before provider dispatch | Both outcomes passed | [Command][d1cmd] · [Channel log][d1policy] |
| 2 | Custom-fields save with a storage failure, a retry, and reuse after success | Retain state on failure, consume it on success and reject reuse | Retry succeeded once and reuse returned 400 | [Command][d1cmd] · [Channel log][d1policy] |
| 3 | Reconnect to the same provider and save a conflicting provider credential | Reconnect successfully and reject the conflict with 409 before changing stored credentials | Reconnection passed and the conflict preserved the original channel | [Command][d1cmd] · [Channel log][d1policy] |
| 4 | Chromium playback through `GET /public/stream` for MP4, MOV, M4V and WebM, plus range and inert-document requests | Fixed content type and headers, playable videos, 206/416 range results and no document execution | All four clips played to the end at 32×24. Every response used video/mp4, nosniff and CSP. Bytes 2–5 returned 206 and 2345. Out-of-bounds returned 416. Chromium identified the inert page as video. | [Command][d1cmd] · [Browser log][d1browser] |
| 5 | Chromium POST and preflight to `/copilot/chat` with plain text and JSON | Reject plain text with 415, allow configured frontend JSON and dispatch it once | 415 and 201. The local handler received one message. | [Command][d1cmd] · [Browser log][d1browser] |
| 6 | Create/update DTOs and a stored OAuth app with HTTP, HTTPS and FTP redirects | Accept HTTP(S) and reject FTP on each entry point | All three inputs had the expected outcome on all three entry points | [Command][d1cmd] · [Policy log][d1policy] |
| 7 | Privileged directory API as a platform operator with USER, ADMIN and SUPERADMIN memberships | Allow only SUPERADMIN | USER and ADMIN returned 403. SUPERADMIN passed. | [Command][d1cmd] · [Policy log][d1policy] |
| 8 | Issue provider-bound state through dashboard, public API, signed enterprise and Connect Link | Each selected provider is bound at issuance | All four entry points passed | [Command][d1cmd] · [Channel log][d1policy] |
| 9 | Resolve ws from the root and the engine.io-client and viem override consumers | The manifest, importer, overrides and installed resolution use the fixed version | All three dependency paths resolved 8.23.2. The upstream manifest has two named overrides and one direct dependency. | [Command][d1cmd] · [Policy log][d1policy] |
| 10 | Serialize and read a formatted post containing attribute comparison signs, an ordinary link and a mention | Escape the attribute while retaining visible comparisons, link and mention semantics | Both serialization and reader assertions passed | [Command][d1cmd] · [Policy log][d1policy] |

The release batches passed 16 policy/channel and six browser assertions. All 15 assertions covering the previous nine fixes passed, including seven backend and eight UI cases. [Previous cases](evidence/19-56d991bbf/security/legacy.log)

[d1cmd]: evidence/19-56d991bbf/security-runner.command
[d1policy]: evidence/19-56d991bbf/security/v2262.log
[d1browser]: evidence/19-56d991bbf/security/browser.log

The first product candidate `1e0c846049485e3c6afd982e7c6e1ab8878d183f` passed five of ten release rows and all 15 previous regression cases. Rows 1, 2, 3, 8 and 10 block acceptance on this SHA. Ticket 19 must record the same observations on the delivery SHA.

## Running both batches

Run from the repository root with a local pnpm installation, the repo's hoisted dependencies and a generated Prisma Client. The optional third argument points at an existing local `node_modules` directory. The browser uses installed Google Chrome on macOS or Playwright's installed Chromium on other systems. Set `CHROME_PATH` to choose another local Chromium binary. Allow ephemeral loopback ports for Nest and the browser fixture.

```sh
revision=$(git rev-parse HEAD)
evidence=".scratch/postiz-v2.26.2-implementation/evidence/security/$revision"
bash tests/security/run-release.sh "$revision" "$evidence" "$PWD/node_modules"
```

The runner extracts the Git tree into a temporary directory. When the revision predates ticket 02 the runner copies only acceptance tests and their fixture into that tree and records their hashes. Later revisions use their own committed tests. Vite caches are local to the snapshot. The two HTTP servers bind to loopback. The media source, DNS answer, OAuth providers, agent dispatch, persistence and third-party deliveries use synthetic fixtures. The runner starts each pnpm invocation with a clean environment.

Each log directory contains `summary.txt`, `test-files.sha256`, `v2262.log`, `browser.log` and `legacy.log`. The process exits nonzero if any batch fails. Commit evidence separately after every product-code commit. Use a fresh subdirectory for a retry. Review the per-case logs for skipped tests or setup failures before accepting a revision.

## Initial candidate observations

All rows below ran on `1e0c846049485e3c6afd982e7c6e1ab8878d183f`. The runner used Node v22.22.3, pnpm 9.15.0 and the shared resolved dependencies from `/private/tmp/postiz-wf01/node_modules`. The evidence records the test inputs' hashes. [Run summary](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/summary.txt) · [Hashes](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/test-files.sha256)

| Row | Local entry point, input and required observation | Initial candidate result | Raw output |
| --- | --- | --- | --- |
| 1 | Dashboard issues an authorization for a synthetic provider. Its callback should complete. A mismatched provider should return 400 before dispatch. | **Failed.** The supported callback throws `storedVerifier is not defined` before saving. | [Channel tests](../../tests/security/channel-authorization.test.ts) · [Log][policylog] |
| 2 | A custom-fields save encounters a simulated storage failure. The same state should complete a retry. A subsequent receipt should return 400 without contacting the provider. | **Failed.** The first call throws the missing-verifier error before the storage fixture. Retry and consumption remain unproven. | [Channel tests](../../tests/security/channel-authorization.test.ts) · [Log][policylog] |
| 3 | Reconnect a synthetic channel to its own provider, then present an ownership conflict against the in-memory database. Expect 409 before a credential write and identical stored fields. | **Failed.** The first supported connection throws the missing-verifier error. The ownership check is unproven. | [Channel tests](../../tests/security/channel-authorization.test.ts) · [Log][policylog] |
| 4 | Chromium requests MP4, MOV, M4V and WebM URLs through `GET /public/stream`, and requests a valid and an unsatisfiable byte range. A synthetic source supplies inert document content for an additional navigation. | **Passed.** All four extension cases returned 200, fixed `video/mp4`, `nosniff`, and CSP `default-src 'none'; sandbox`. Chromium received bytes 2–5 with 206 and length 10 with 416. The document marker was absent and Chromium reported a video document. These fixtures cover transport and browser interpretation. | [Browser tests](../../tests/security/browser.test.ts) · [Log][browserlog] |
| 5 | Chromium sends plain text to `POST /copilot/chat` and sends JSON from the configured frontend origin to the same route. The startup middleware should reject the former and let the latter reach a local agent handler after preflight. | **Passed.** The browser observed 415 and 201 respectively. Nest received POST, OPTIONS, POST. The fixture received one parsed JSON message. | [Browser tests](../../tests/security/browser.test.ts) · [Log][browserlog] |
| 6 | Validate create and update DTOs and a stored static OAuth app at the authorization service. HTTP and HTTPS should pass. The inert FTP redirect should fail validation and return 400 for the stored app. | **Passed** for all three inputs at all three interfaces. | [Policy tests](../../tests/security/policies.test.ts) · [Log][policylog] |
| 7 | Request the privileged organization API as a platform super administrator with USER, ADMIN and SUPERADMIN memberships in turn. The repository filter is evaluated against each fixture. | **Passed.** USER and ADMIN received 403. SUPERADMIN passed the real guard. | [Policy tests](../../tests/security/policies.test.ts) · [Log][policylog] |
| 8 | Issue through dashboard, public API, signed enterprise request and Connect Link. Each returned authorization should carry a state bound to the selected provider. | **Failed.** Dashboard, public API and enterprise passed. Connect Link issued a state without the provider marker. | [Channel tests](../../tests/security/channel-authorization.test.ts) · [Log][policylog] |
| 9 | Check the root ws requirement, importer and runtime resolution. Check each overridden consumer's package selector, lockfile override and actual ws resolution. | **Passed** at 8.23.2 for root, engine.io-client and viem. The upstream patch changes these three dependency paths, comprising a direct requirement and two named overrides. The specification's count of three overrides differs from the upstream manifest. | [Policy tests](../../tests/security/policies.test.ts) · [Log][policylog] |
| 10 | Serialize a formatted post with a mention and an ordinary link title containing encoded comparison signs. The attribute should preserve the entities and formatting and mention handling should remain available. | **Failed.** Formatted HTML returned the literal title `Q < R > S`. | [Policy tests](../../tests/security/policies.test.ts) · [Log][policylog] |

[policylog]: evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/v2262.log
[browserlog]: evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/browser.log

### Previous nine protections

The seven backend cases and eight UI cases passed. They cover WordPress type validation and publishing, plain-text authentication errors, OAuth handoff references and merchant SSO, Telegram pairing, Discord ownership, workspace tags, concurrent image credits and refunds, public preview sanitization and seven editor previews. The updated credit fixture supplies all eight repository dependencies and expects the saved credit ID. Script elements used in preview checks contain inert JSON. [Backend cases](../../tests/security-psa-v2261.test.ts) · [UI cases](../../tests/security-psa-v2261-ui.test.tsx) · [Legacy raw log](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/legacy.log)

Earlier fixture runs encountered a blocked loopback bind, a recursive Nest listener override and a synthetic DNS lookup failure. The recorded run completed both Chromium cases after correcting the fixture and allowing loopback. The five open rows above are product findings on the staged candidate.

## Product revision history

The complete intermediate ledger covers all 43 measured revisions through ticket 05, including fixture setup failures and retries. [Intermediate security verification](intermediate-security-ledger.md)

| Product SHA | Non-browser release checks | Chromium | Previous cases | Evidence |
| --- | --- | --- | --- | --- |
| `1e0c846049485e3c6afd982e7c6e1ab8878d183f` | 10/15 | 2/2 | 15/15 | [Run](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/summary.txt) |
| `7018b91da4e6d06244b1abbdbbc1ce67126aaf4e` | 10/15 | 2/2 | 15/15 | [Run](evidence/security/7018b91da4e6d06244b1abbdbbc1ce67126aaf4e/summary.txt) |
| `b6415ae4fb86b22b728377994fa925ac0cc780ed` | 12/16 | 6/6 | 15/15 | [Run](evidence/security/b6415ae4fb86b22b728377994fa925ac0cc780ed/summary.txt) |
| `ebfb97c1d13bf10890d6082dad33b3371de8e059` | 16/16 | 6/6 | 15/15 | [Run](evidence/security/ebfb97c1d13bf10890d6082dad33b3371de8e059/summary.txt) · [Rows 1, 2, 3 and 8 with PostgreSQL and Redis](issues/03-channel-authorization.md#local-verification) |
| `b0f4f7c56ceefc88e436e8d0ebc134188853a3d3` | 12/16 | 6/6 | 15/15 | [Run](evidence/security/b0f4f7c56ceefc88e436e8d0ebc134188853a3d3/summary.txt) |
| `855ce3dd959afe344965d0c8477c305b3d6ba1f0` | 12/16 | 6/6 | 15/15 | [Run](evidence/security/855ce3dd959afe344965d0c8477c305b3d6ba1f0/summary.txt) |
| `d4bb4f0c9c30a421a49582018887229c82246557` | 12/16 | 6/6 on retry | 15/15 | [Run](evidence/security/d4bb4f0c9c30a421a49582018887229c82246557/summary.txt) · [Browser retry](evidence/security/d4bb4f0c9c30a421a49582018887229c82246557/browser-retry.log) |
| `2f1c0d0dce4c90b4c1fb64f27c5dcde0e1f5172c` | 16/16 | 6/6 | 15/15 | [Integrated authorization and merchant-session run](evidence/security/2f1c0d0dce4c90b4c1fb64f27c5dcde0e1f5172c/summary.txt) |
| `ca926d49eca9ad45fb4d818ef676c3d704579c6b` | 16/16 | 6/6 | 15/15 | [Scheduled media and publishing settings](evidence/security/ca926d49eca9ad45fb4d818ef676c3d704579c6b/summary.txt) |
| `373a59c7b45799b81718f7d32b9bc2832d3ed426` | 16/16 | 6/6 | 15/15 | [Team access and invitations](evidence/security/373a59c7b45799b81718f7d32b9bc2832d3ed426/summary.txt) |
| `a5ae89c2854e41ef3b562f3119fce759398041b6` | 16/16 | 6/6 | 15/15 | [Team access integration run](evidence/security/a5ae89c2854e41ef3b562f3119fce759398041b6/summary.txt) |
| `06ee5f6eec563ecf4553325ad454116655eae0a0` | 16/16 | 6/6 | 15/15 | [Integrated scheduled publishing run](evidence/security/06ee5f6eec563ecf4553325ad454116655eae0a0/summary.txt) |
| `b1b37e82ab6a0ecda20e9a4d5f2d83528baa85b8` | 16/16 | 6/6 | 15/15 | [Issuer-owned Connect Links run](evidence/security/b1b37e82ab6a0ecda20e9a4d5f2d83528baa85b8/summary.txt) · [Recipient, quota and throttle cases](issues/05-issuer-owned-connect-links.md#local-verification) |
