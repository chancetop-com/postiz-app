# Prior delivery receipt for b51bf471c

For the b51bf471c run, tickets 19 and 20 used `b51bf471c640a2660c6760170c93b14a64b2e0fa` on `delivery/postiz-v2.26.2`. The local implementation branch `integration/postiz-v2.26.2` was installed at the same commit before this receipt was added.

| Item | Verified value |
| --- | --- |
| Fork parent, first | `0969bbe39ae9e44006f6eda49e686527a5aa81c0` |
| Upstream v2.26.2 parent, second | `4a398a461488914be4322df19af1d489c8c40d9f` |
| Audited staging commit on `stage/postiz-v2.26.2-r2` | `0e78f5d9de1790909af45f554db6bf34b78ba2d1` |
| Identical delivery and staging tree | `1e4cecaf985c460a05ec1ee225d9f89760c80d4d` |
| Fixture correction used to build the revision | `14228a9466408647d823331a676c6d7a1aadd5bd` |

Both parents are ancestors in the required order. The merge has exactly two parents. Comparing the complete staging and delivery trees returned zero differences. The delivery has zero tracked files under `.github/workflows`. Both parent path lists reproduced byte for byte, and all 131 upstream-path and 94 fork-only ledger entries matched their delivery objects. Tickets 01–18 have resolved status and checked criteria. The 13-row preservation contract contains 103 verified source or guard line references. [Content audit](merge-audit-b51bf471c.md) · [Preservation contract](../../../../docs/preservation-contract.md)

Compared with the first delivery, the only changed paths outside the implementation evidence and issue directory are the preservation contract and the two tests below. Their delivery blobs match the tested fixture correction. The original application code, schema, dependencies, configuration and replay inputs are byte-identical.

| Revised guard | Verified behavior |
| --- | --- |
| [Azure avatar during channel login and page selection](../../../../tests/azure-generated-media.test.ts#L267) | The YouTube fixture returns the access token for page selection. Both avatar objects serve the expected PNG bytes under the connected organization. |
| [Discovery visibility](../../../../tests/browser-publishing-http.test.ts#L558) and [publishing through Temporal](../../../../tests/browser-publishing-http.test.ts#L2154) | The assertions distinguish browser channels from all ordinary channels. The owner exercises authorized publishing and still receives HTTP 409 when attempting to reschedule during upload. |

The first delivery remains at `archive/postiz-v2.26.2-d1-delivery` (`56d991bbf`). Its integration receipt at `0c311c23c`, failed local acceptance at `677ee39fd` and successful populated upgrade run at `38a7985e3` each have a separate archive branch under `archive/postiz-v2.26.2-d1-*`. The archived gate and upgrade evidence directory trees match the original objects byte for byte. [First delivery receipt](delivery-receipt-56d991bbf.md) · [First gate and 11 failed cases](../19-56d991bbf/summary.md) · [First populated upgrade](../20/56d991bbf/result.txt) · [Fixture retests](../19-fixture-repairs/README.md)

The release security results and the populated database result for this revision belong to the separate exact-SHA acceptance runs. [Ticket 19](../../issues/19-delivery-sha-local-acceptance.md) · [Ticket 20](../../issues/20-populated-database-upgrade.md)
