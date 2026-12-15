# 01: Stage the dual-parent merge candidate and open the per-path disposition ledger

**What to build:** A compiling two-parent merge candidate on the implementation branch — first parent the frozen merchant baseline, second parent upstream v2.26.4, tree produced by three-way projection against the v2.26.2 merge base — with every conflict temporarily resolved by the simplest side-preserving choice and no conflict markers left. Every path changed on both sides (32 content conflicts, 1 symlink-versus-file conflict, 25 auto-merges differing from both parents) is entered in a disposition ledger that later tickets close row by row; upstream-only paths are adopted and the fork dependency files are verified untouched by upstream. The merchant branch itself is not modified.

**Blocked by:** None (can start immediately).

**Status:** resolved

- [x] Candidate parents are exactly the frozen merchant baseline (first) and upstream v2.26.4 (second); tree derives from the v2.26.2-baseline projection method, not the receded natural ancestor
- [x] No unresolved conflict markers or unmerged entries remain; the tree builds, with any failure recorded as a known-failure list rather than hidden
- [x] Disposition ledger contains all 58 both-sides-changed paths with their temporary resolution recorded and surface ownership assigned
- [x] Upstream-only paths adopted; lockfile, workspace, and root manifest verified unchanged upstream and taken from the fork side
- [x] The trial inventory counts (32 / 1 / 25) are reproduced on the staged candidate, confirming the staging matches the trial

## Comments

- Reproduced the three-way projection (`B=4a398a461488914be4322df19af1d489c8c40d9f`, `M=f937f05e784846a6dda8c9a5baded21742513adc`, `U=2174aebd2a17663f7617c6e84d481e81a67130d0`) in an isolated temp clone (deleted after staging) and created `stage/postiz-v2.26.4` at `71d445748b71bd23e52c7fcd6c08c98f713f4294` with exact parent order `(M, U)`.
- Verified exact counts: 58 both-sides paths (32 content conflicts, 1 distinct-types `CLAUDE.md -> AGENTS.md` symlink with shadow file deleted, 25 `ort` auto-merged differing from both parents), 33 upstream-only paths adopted, and `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json` unchanged between `B` and `U` (taken from `M`).
- Merged `stage/postiz-v2.26.4` into `ticket/01-merge-candidate` cleanly (59 changed files relative to `99c887fa0`).
- Measured `df -k /` around `CI=true pnpm install --frozen-lockfile --offline`: 34,592,572 -> 34,342,128 1K-blocks available (`250,444` KiB = `244.57` MiB / `0.2388` GiB delta).
- Recorded the 5 raw pre-stub cross-file compile failures and the 5 minimal `// TEMPORARY (Ticket 01)` compile stubs applied on `ticket/01-merge-candidate` in [evidence/01/known-failures.md](../evidence/01/known-failures.md); after stubs, `pnpm run prisma-generate`, `pnpm run typecheck`, and `pnpm run build` all exited 0.
- Opened [disposition-ledger.md](../disposition-ledger.md) covering all 58 both-sides paths at `Status: temporary` with surface ownership assigned across tickets `02`–`11`.
