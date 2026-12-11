# Reviewed v2.26.2 delivery

Tickets 19 and 20 use the immutable two-parent commit **`1f22c5647ccb5f69d9366bdf8aecc239bbb431b5`** on `delivery/postiz-v2.26.2`. The local implementation branch `integration/postiz-v2.26.2` was installed at that commit before the acceptance receipts were added.

| Git object | Verified value |
| --- | --- |
| First parent, fork main | `0969bbe39ae9e44006f6eda49e686527a5aa81c0` |
| Second parent, upstream v2.26.2 | `4a398a461488914be4322df19af1d489c8c40d9f` |
| Audited staging commit, `stage/postiz-v2.26.2-r3` | `cd020f6a1ee89ef6085e502de3cbab06a6acbf87` |
| Identical staging and delivery tree | `94361b7b62c32a5279000cffa39b8ed38b8f6864` |
| Final reviewed product and regression fixtures | `3aa4e3fd168452b400ef3874ff98ea846856571d` |
| Immutable review records | `6c524edbd9277795ad50d3983611ae83555cd3b7` |

Git confirmed both parents in this order, both ancestry relationships and equality of the complete staging and delivery trees. The parent path lists reproduced byte for byte. All 131 upstream-path and 96 fork-only ledger rows matched their recorded objects. The release contains zero tracked Actions workflows. All 13 preservation flows and all 103 source and guard links were checked against the reviewed commit. [Full content audit](merge-audit.md) · [First-parent paths](first-parent-files.tsv) · [Second-parent paths](second-parent-files.tsv) · [Preservation contract](../../../../docs/preservation-contract.md)

The product side of the release equals the reviewed product and tests outside `.scratch/`. There are six specification and six repository-standard or maintainability dispositions. Both review commits passed the 16 policy/channel, six browser and 15 legacy security assertions. The final delivery gates use this record’s two-parent SHA. [Specification findings](../../review/spec.md) · [Standards findings](../../review/standards.md) · [Focused commands and logs](../review/commands.md) · [Both exact-SHA security runs](../../intermediate-security-ledger.md#final-review-commits) · [Final local acceptance](../../issues/19-delivery-sha-local-acceptance.md) · [Final populated upgrade](../../issues/20-populated-database-upgrade.md)

## Independent closure checks

- The specification reviewer rechecked all six original findings on `3aa4e3fd1` against the revised code, regression guards and both generated replay reports’ removal and ignore rules. The reviewer confirmed closure of all six and checked the recorded outcomes of 136 focused tests, two workflow timing cases and 21 historical replays. [Specification report](../../review/spec.md)
- The standards reviewer rechecked both repository-rule findings and all four maintainability findings on `6c524edbd`. The application and library code matches `3aa4e3fd1`. This independent check was read-only and confirmed all six findings closed. [Standards report](../../review/standards.md)

## Previous candidates

| Product | Preserved release and evidence |
| --- | --- |
| `b51bf471c640a2660c6760170c93b14a64b2e0fa` | The `archive/postiz-v2.26.2-b51bf471c-` refs preserve the delivery, receipt (`8240d835c`), acceptance (`d1484b7fa`), upgrade (`e018f46f5`), and handoff/integration (`9092d90cc`). [Delivery receipt](delivery-receipt-b51bf471c.md) · [Gate run](../19-b51bf471c/summary.md) · [Upgrade](../20/b51bf471c/result.txt) · [Chinese handoff](../21/b51bf471c/handoff.md) |
| `56d991bbf27a48d92aa39aa1fd6b8222ea6f835b` | All original `archive/postiz-v2.26.2-d1-*` refs are preserved. [Delivery receipt](delivery-receipt-56d991bbf.md) · [Gate run](../19-56d991bbf/summary.md) · [Upgrade](../20/56d991bbf/result.txt) |

Both previous local acceptance runs retain their raw console output, command receipts, suite data and case comparisons. The second gate tree equals the reviewed branch’s archived gate tree. Its database rehearsal matches the original archive byte for byte. Both historical replay receipts retain their SHA, command and original console log. The generated JSON output is ignored. [First replay](../19-56d991bbf/replay.log) · [Second replay](../19-b51bf471c/replay.log)
