# Intermediate security verification

Integration included the product changes through `4b554fd23cb90972c4b37f20e0a73e19e801c43d` when this ledger was assembled. The 43 revisions below include the initial upstream merge, feature branches and cumulative integration merges. The rows follow Git ancestry. Each linked run summary identifies the exact product SHA, harness revision, dependency directory and command exit codes. The same directory contains the raw `v2262.log`, `browser.log`, `legacy.log` and fixture hashes.

The release column counts non-browser v2.26.2 assertions. The Chromium column counts v2.26.2 browser cases. The legacy column counts the prior fifteen regressions. The initial harness contained 15 non-browser and two browser checks. Ticket 06 expanded those suites to 16 and six. The ten acceptance matrix rows group these individual cases. A nonzero command can include successful cases and a failing assertion or teardown.

| Product SHA | Release | Chromium | Legacy | Command result | Evidence |
| --- | --- | --- | --- | --- | --- |
| `1e0c846049485e3c6afd982e7c6e1ab8878d183f` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [Run](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/summary.txt) |
| `1e0c846049485e3c6afd982e7c6e1ab8878d183f` | 10/15 | 0/2 | 14/15 | nonzero (v2262, browser, legacy) | [attempt1](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/initial-fixture-runs/attempt1/summary.txt) |
| `1e0c846049485e3c6afd982e7c6e1ab8878d183f` | 10/15 | 0/2 | 15/15 | nonzero (v2262, browser) | [attempt2](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/initial-fixture-runs/attempt2/summary.txt) |
| `1e0c846049485e3c6afd982e7c6e1ab8878d183f` | 10/15 | 0/2 | 15/15 | nonzero (v2262, browser) | [attempt3](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/initial-fixture-runs/attempt3/summary.txt) |
| `1e0c846049485e3c6afd982e7c6e1ab8878d183f` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [attempt4](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/initial-fixture-runs/attempt4/summary.txt) |
| `1e0c846049485e3c6afd982e7c6e1ab8878d183f` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [before-fixture-formatting](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/initial-fixture-runs/before-fixture-formatting/summary.txt) |
| `1e0c846049485e3c6afd982e7c6e1ab8878d183f` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [before-registry-fixture](evidence/security/1e0c846049485e3c6afd982e7c6e1ab8878d183f/initial-fixture-runs/before-registry-fixture/summary.txt) |
| `1f4ca0279a4d258a74b424c6ecd0c8f96640a566` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [Run](evidence/security/1f4ca0279a4d258a74b424c6ecd0c8f96640a566/summary.txt) |
| `d32b49b2d84afe1ae86516a364c19bf539968c5b` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [Run](evidence/04/security-d32b49b2d/summary.txt) |
| `b9d5fbfb6f9d521879755132745804b47c9ac7fc` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [Run](evidence/security/b9d5fbfb6f9d521879755132745804b47c9ac7fc/summary.txt) |
| `52bb0233ea977e4c236cbf10d2f0c01b5068e1f1` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [Run](evidence/security/52bb0233ea977e4c236cbf10d2f0c01b5068e1f1/summary.txt) |
| `baeae57b3c3cd08f78b05af8b10872cdf8ac925f` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f/summary.txt) |
| `85aa9ba1b1ca025a060f893c06c1a0c162cb7333` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/85aa9ba1b1ca025a060f893c06c1a0c162cb7333/summary.txt) |
| `7018b91da4e6d06244b1abbdbbc1ce67126aaf4e` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [Run](evidence/security/7018b91da4e6d06244b1abbdbbc1ce67126aaf4e/summary.txt) |
| `b6415ae4fb86b22b728377994fa925ac0cc780ed` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/b6415ae4fb86b22b728377994fa925ac0cc780ed/summary.txt) |
| `3a5864295e56552145ffdf52445eb4c12a915e2a` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/3a5864295e56552145ffdf52445eb4c12a915e2a/summary.txt) |
| `46c7a16956841d6638676daa9019489170540db7` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/46c7a16956841d6638676daa9019489170540db7/summary.txt) |
| `ebfb97c1d13bf10890d6082dad33b3371de8e059` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/ebfb97c1d13bf10890d6082dad33b3371de8e059/summary.txt) |
| `911ce792f4cb024f52265bceb6ed93b170c3f3e1` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [Run](evidence/security/911ce792f4cb024f52265bceb6ed93b170c3f3e1/summary.txt) |
| `9d979d47f233d6f0619ccad607023109adc3984c` | 10/15 | 2/2 | 15/15 | nonzero (v2262) | [Run](evidence/security/9d979d47f233d6f0619ccad607023109adc3984c/summary.txt) |
| `05113b8fbc226b586f7db595ce294a331f300a82` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/05113b8fbc226b586f7db595ce294a331f300a82/summary.txt) |
| `b774b79d643f409e81feb98c95f09f401551a585` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/b774b79d643f409e81feb98c95f09f401551a585/summary.txt) |
| `e8f5abf46aebddcfc17dc60cbfdc110dbfb9f144` | 12/16 | 6/6 | 14/15 | nonzero (v2262, legacy) | [Run](evidence/security/e8f5abf46aebddcfc17dc60cbfdc110dbfb9f144/summary.txt) |
| `e8f5abf46aebddcfc17dc60cbfdc110dbfb9f144` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Repeat](evidence/security/e8f5abf46aebddcfc17dc60cbfdc110dbfb9f144/retry/summary.txt) |
| `b8f35d2ddbaaa0e940a49ea061004396788ee7c9` | 11/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/b8f35d2ddbaaa0e940a49ea061004396788ee7c9/summary.txt) |
| `b8f35d2ddbaaa0e940a49ea061004396788ee7c9` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Repeat](evidence/security/b8f35d2ddbaaa0e940a49ea061004396788ee7c9/retry/summary.txt) |
| `2f1c0d0dce4c90b4c1fb64f27c5dcde0e1f5172c` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/2f1c0d0dce4c90b4c1fb64f27c5dcde0e1f5172c/summary.txt) |
| `c3bc2d921e246899f5957fc7de4d923d6ada6c52` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/04/security-c3bc2d921/summary.txt) |
| `b0f4f7c56ceefc88e436e8d0ebc134188853a3d3` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/b0f4f7c56ceefc88e436e8d0ebc134188853a3d3/summary.txt) |
| `855ce3dd959afe344965d0c8477c305b3d6ba1f0` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/855ce3dd959afe344965d0c8477c305b3d6ba1f0/summary.txt) |
| `d4bb4f0c9c30a421a49582018887229c82246557` | 12/16 | 6/6 | 15/15 | nonzero (v2262, browser) | [Run](evidence/security/d4bb4f0c9c30a421a49582018887229c82246557/summary.txt) · [browser retry 6/6](evidence/security/d4bb4f0c9c30a421a49582018887229c82246557/browser-retry.log) |
| `7877aa3f3fb54aa25746e0c0dc5c2e1ef13fb90d` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/7877aa3f3fb54aa25746e0c0dc5c2e1ef13fb90d/summary.txt) |
| `8fb281e37a6481525c68b85651301d625431fb1e` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/8fb281e37a6481525c68b85651301d625431fb1e/summary.txt) |
| `ed4a893cf9fa9c38a2f4dc5c118f83203d981403` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/ed4a893cf9fa9c38a2f4dc5c118f83203d981403/summary.txt) |
| `a8b4c6fd0e962b3c670930d545993343a9becd21` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/a8b4c6fd0e962b3c670930d545993343a9becd21/summary.txt) |
| `1792da311dc2911a2d961d318d56ee08bae5d6e8` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/1792da311dc2911a2d961d318d56ee08bae5d6e8/summary.txt) |
| `0403180a1e650bac8e1c78b783d39647586758a7` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/0403180a1e650bac8e1c78b783d39647586758a7/summary.txt) |
| `e505d5ee474b0b55e5106b0df27f9f092d5806c6` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/e505d5ee474b0b55e5106b0df27f9f092d5806c6/summary.txt) |
| `567050be062af2dd9a1d6f758aa5451c45f109f4` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/567050be062af2dd9a1d6f758aa5451c45f109f4/summary.txt) |
| `a3398cb8894059c7f11e5406b8bd877aeddb1f76` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/a3398cb8894059c7f11e5406b8bd877aeddb1f76/summary.txt) |
| `bd0a1a0bd60b346a8a1e12a14ce086f1cfbd8a00` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/bd0a1a0bd60b346a8a1e12a14ce086f1cfbd8a00/summary.txt) |
| `5fc8eefac03ed5590501febfcd171fcfa7fc8d73` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/5fc8eefac03ed5590501febfcd171fcfa7fc8d73/summary.txt) |
| `8b4279077608117b98cd7c4ab85dccf116752913` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/8b4279077608117b98cd7c4ab85dccf116752913/summary.txt) |
| `0cd2035f60a429235b73e1878e60ff1b42d897a6` | 12/16 | 6/6 | 15/15 | nonzero (v2262) | [Run](evidence/security/0cd2035f60a429235b73e1878e60ff1b42d897a6/summary.txt) |
| `46dcbb53180a0581a8693e3b49052b904392e010` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/46dcbb53180a0581a8693e3b49052b904392e010/summary.txt) |
| `a62e8006047f61db6842644bba754b483e7591ed` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/a62e8006047f61db6842644bba754b483e7591ed/summary.txt) |
| `ca926d49eca9ad45fb4d818ef676c3d704579c6b` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/ca926d49eca9ad45fb4d818ef676c3d704579c6b/summary.txt) |
| `373a59c7b45799b81718f7d32b9bc2832d3ed426` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/373a59c7b45799b81718f7d32b9bc2832d3ed426/summary.txt) |
| `a5ae89c2854e41ef3b562f3119fce759398041b6` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/a5ae89c2854e41ef3b562f3119fce759398041b6/summary.txt) |
| `06ee5f6eec563ecf4553325ad454116655eae0a0` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/06ee5f6eec563ecf4553325ad454116655eae0a0/summary.txt) |
| `b1b37e82ab6a0ecda20e9a4d5f2d83528baa85b8` | 16/16 | 6/6 | 15/15 | pass | [Run](evidence/security/b1b37e82ab6a0ecda20e9a4d5f2d83528baa85b8/summary.txt) |

## Interpretation

The initial revision passed five of ten release rows. Ticket 06 fixed formatted attribute escaping and exercised all four supported video formats. On intermediate branches before ticket 03, rows 1, 2, 3 and 8 still failed. Ticket 03’s product revision and the subsequent combined integrations containing its fixes have their own results above.

Six preliminary runs for the initial product SHA retain the fixture and browser setup failures observed while the local test harness was developed. The canonical initial result is linked as Run. Each preliminary run preserves its own exit codes and fixture hashes.

For `e8f5abf46`, the preview sanitization case reached its five-second test timeout during the first run. For `b8f35d2dd`, the dependency-resolution case timed out. Each complete rerun retains the four expected pre-ticket-03 failures while all legacy and Chromium cases pass. On `d4bb4f0c9`, all six Chromium assertions passed but teardown exceeded its timeout, and a separate browser rerun completed successfully. The initial attempts and the repeats are linked above.

The replay harness changes in ticket 17 updated test fixtures, the test command and the development test context. Replay harness packaging merges `1f4ca0279`, `9d979d47f` and `52bb0233e` each received a direct security run using ticket 02’s local harness. `fc3afaf8b` added the test harness to the previously measured `9d979d47f` application code. The evidence merge `6f8a62801` had the same product tree as `7877aa3f3`.

Ticket 19 will record the final release SHA. [Security acceptance matrix](security-acceptance-matrix.md)


## Final review commits

Both review commits ran the security suites from their own Git archive. The release policy/channel batch passed 16 assertions, the Chromium batch passed six and the legacy batch passed all 15. Ticket 19 repeats the three batches on the final two-parent release SHA.

| Product SHA | Role | Raw suite receipts |
| --- | --- | --- |
| `1e107ba2d0a15d6f1c4c3be855384a6363f21169` | Final review fixes and regressions | [Summary](evidence/security/1e107ba2d0a15d6f1c4c3be855384a6363f21169/summary.txt) · [Release](evidence/security/1e107ba2d0a15d6f1c4c3be855384a6363f21169/v2262.log) · [Chromium](evidence/security/1e107ba2d0a15d6f1c4c3be855384a6363f21169/browser.log) · [Legacy](evidence/security/1e107ba2d0a15d6f1c4c3be855384a6363f21169/legacy.log) |
| `3aa4e3fd168452b400ef3874ff98ea846856571d` | Final deadline assertion and updated contract link | [Summary](evidence/security/3aa4e3fd168452b400ef3874ff98ea846856571d/summary.txt) · [Release](evidence/security/3aa4e3fd168452b400ef3874ff98ea846856571d/v2262.log) · [Chromium](evidence/security/3aa4e3fd168452b400ef3874ff98ea846856571d/browser.log) · [Legacy](evidence/security/3aa4e3fd168452b400ef3874ff98ea846856571d/legacy.log) |
