# 13: Land the accepted candidate on main as a flattened commit with tree-identity proof

**What to build:** The single-parent landing commit generated from the final accepted candidate's product tree, keeping `main` single-line exactly as the previous round landed, with the candidate-to-landing SHA correspondence recorded for the handoff. Evidence-asset differences between branches are listed separately and excluded from the product-tree identity assertion.

**Blocked by:** 12 (final candidate local acceptance gates).

**Status:** resolved

- [x] Landing commit has exactly one parent and its product tree is asserted file-by-file identical to the final candidate's product tree, with the assertion output retained
- [x] Non-product (evidence asset) differences are enumerated separately and do not enter the identity claim
- [x] The candidate SHA ↔ landing SHA mapping is recorded in the implementation artifacts for the handoff

## Comments

- **2026-12-15 (`ec9f056b7145` landed locally on `main`)**:
  - Verified baseline `main` (`f937f05e784846a6dda8c9a5baded21742513adc`), `delivery/postiz-v2.26.4` (`DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`, parents `f937f05e7` + `2174aebd2`, tree `9d907443096345d53cfec8bae328a1aeba3514da`), and `integration/postiz-v2.26.4` (`eb520b564b4655611bdfec1d5468aeaaea3032fb`, tree `a71dc36e5df5428cc40566ef622c6873094c2466`) had zero product differences (`git diff --exit-code ... -- ':(exclude).scratch'` exited `0`).
  - Created flattened single-parent landing commit `LANDING_SHA=ec9f056b7145704c06d0dc3a9b47d515de00e58a` from `eb520b564b4655611bdfec1d5468aeaaea3032fb^{tree}` with sole parent `f937f05e784846a6dda8c9a5baded21742513adc` (`git rev-list --parents -n 1` returns strictly `ec9f056b7145704c06d0dc3a9b47d515de00e58a f937f05e784846a6dda8c9a5baded21742513adc`).
  - Asserted product-tree identity via `git diff --raw --exit-code 7d6b6f94a48f36ca04b979eac3a5a138a2affb1a ec9f056b7145704c06d0dc3a9b47d515de00e58a -- ':(exclude).scratch'` (exit `0`, zero diffs) and entry-by-entry `git ls-tree -r -z` comparison across all `1482/1482` non-`.scratch/` paths (`0` mismatches in mode, type, SHA-1, or path).
  - Enumerated `.scratch/` differences separately via `git diff --name-status` (**111** paths: `109 A`, `2 M` in `.scratch/postiz-v2.26.4-implementation/`, strictly Ticket 12 local acceptance evidence/ledger/ticket updates).
  - Fast-forwarded local `refs/heads/main` to `ec9f056b7145704c06d0dc3a9b47d515de00e58a` via `git update-ref` (single-line history verified with `git log --first-parent --oneline -3 main`; **NOT pushed** — `origin/main` remains `f937f05e784846a6dda8c9a5baded21742513adc`).
  - Recorded full proof and correspondence in [evidence/13/landing-proof.md](../evidence/13/landing-proof.md).
