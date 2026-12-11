# Delivery receipt

| Item | Verified value |
| --- | --- |
| Delivery branch | `delivery/postiz-v2.26.2` |
| Delivery commit used by tickets 19 and 20 | `56d991bbf27a48d92aa39aa1fd6b8222ea6f835b` |
| First parent | `0969bbe39ae9e44006f6eda49e686527a5aa81c0` |
| Second parent | `4a398a461488914be4322df19af1d489c8c40d9f` |
| Audited staging branch and commit | `impl/v2262-18` at `1fc8ec5a62587e07d769e5104dd111c9ba0f46e7` |
| Shared delivery and staging tree | `4c3bee5a22137db34db8262c09023263e69ed55a` |
| Integration ledger included in staging | `ca80f47ff72de4ad28e13894c69d95b9466b4649` |

The commit has exactly two parents in the listed order. Both are ancestors. Comparing the delivery tree with the staging tree returned zero differences, including documentation and evidence. The Actions directory has zero tracked files. Regenerating each parent's path comparison against the actual delivery object reproduced both audited TSV files byte for byte. The standalone contract contains 13 rows and 101 verified source or test line references. Tickets 01–17 all have resolved status and checked local issue criteria.

Ticket 19 runs local code acceptance and the exact-SHA security suites at this commit. Ticket 20 runs the populated database upgrade at this commit using its first parent's schema. A release-affecting change requires a new two-parent delivery commit and fresh acceptance evidence. Evidence-only work can follow separately. [Content audit](merge-audit.md) · [Security matrix](../../security-acceptance-matrix.md)
