# 02: Make both security suites runnable locally

**What to build:** Give maintainers repeatable local checks for the ten v2.26.2 protections and the fifteen assertions behind the previous nine fixes, starting with the first product-code commit.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Map checks to numbered matrix rows 1–5 for callback provider validation, single-use custom-fields state, channel ownership, streaming headers and byte ranges, and Copilot JSON handling.
- [x] Map rows 6–10 to OAuth redirect schemes, the required super administrator role, provider binding at all four issuance paths, fixed ws dependency resolution, and post attribute escaping. Exercise the protection and a supported normal path for every row.
- [x] Run the browser assertions for rows 4 and 5 in a real local headless browser and retain raw output. Use synthetic accounts and local service endpoints throughout.
- [x] Adapt legacy fixtures and response expectations while preserving all fifteen prior security assertions. Distinguish a test setup failure from a failed product assertion.
- [x] Provide commands and raw-log locations for both batches. Run both after every product-code commit, record its SHA and observed results, and identify unresolved rows explicitly. Rows 1, 2, 3 and 8 had gaps in the trial tree. Establish the security acceptance matrix in the implementation directory for the final evidence run.

The fixture check also ran Meta automation (8/8) and dashboard reconnection (1/10). The nine dashboard failures reached the candidate’s missing verifier.

The candidate passed both Chromium cases and all 15 previous cases. Five release rows remain open on that SHA. Product-ticket owners retain the two batch results after each new product-code commit. Ticket 19 records the delivery result. [Matrix, commands and retained raw logs](../security-acceptance-matrix.md)

[Parent specification](../spec.md)
