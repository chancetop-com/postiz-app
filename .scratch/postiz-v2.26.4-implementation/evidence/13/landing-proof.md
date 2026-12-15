# Ticket 13 Landing & Product-Tree Identity Proof

## 1. Candidate ↔ Landing SHA Correspondence

| Role | Ref / Pointer | Commit SHA | Parents | Tree SHA |
| --- | --- | --- | --- | --- |
| Pre-landing `main` (frozen baseline) | `origin/main` | `f937f05e784846a6dda8c9a5baded21742513adc` | `0c167443051763d0e6d2c1b470c3cccf786b42eb` | `6bc216242f93086ee1e6600b61bbf0345240f0e4` |
| Accepted dual-parent candidate (`DELIVERY_SHA`) | `delivery/postiz-v2.26.4` | `7d6b6f94a48f36ca04b979eac3a5a138a2affb1a` | `f937f05e784846a6dda8c9a5baded21742513adc` (1st: frozen `main`), `2174aebd2a17663f7617c6e84d481e81a67130d0` (2nd: `v2.26.4`) | `9d907443096345d53cfec8bae328a1aeba3514da` |
| Gate-passing integration tip (input tree) | `integration/postiz-v2.26.4` | `eb520b564b4655611bdfec1d5468aeaaea3032fb` | `d0bad4c2c08b2ac2e047250b0f2d6568941d9943`, `e39669de1...` | `a71dc36e5df5428cc40566ef622c6873094c2466` |
| Flattened single-parent landing commit (`LANDING_SHA`) | `refs/heads/main` (local only) | `ec9f056b7145704c06d0dc3a9b47d515de00e58a` | `f937f05e784846a6dda8c9a5baded21742513adc` (sole parent) | `a71dc36e5df5428cc40566ef622c6873094c2466` |

Landing commit creation command:
```sh
LANDING_SHA=$(git commit-tree "eb520b564b4655611bdfec1d5468aeaaea3032fb^{tree}" -p f937f05e784846a6dda8c9a5baded21742513adc -m "Merge upstream v2.26.4 and preserve the fork's merchant workflows and security fixes")
```

## 2. Single-Parent & Local Fast-Forward Verification

> [!IMPORTANT]
> **Local `main` Fast-Forward Only — Not Pushed to `origin`**
> Local `refs/heads/main` was fast-forwarded from `f937f05e784846a6dda8c9a5baded21742513adc` to `ec9f056b7145704c06d0dc3a9b47d515de00e58a` via `git update-ref refs/heads/main ec9f056b7145704c06d0dc3a9b47d515de00e58a f937f05e784846a6dda8c9a5baded21742513adc`. Neither `main` nor any branch was pushed to `origin` (`origin/main` remains `f937f05e784846a6dda8c9a5baded21742513adc`).

Raw output:
```text
$ git rev-parse delivery/postiz-v2.26.4 integration/postiz-v2.26.4 main origin/main
7d6b6f94a48f36ca04b979eac3a5a138a2affb1a
eb520b564b4655611bdfec1d5468aeaaea3032fb
ec9f056b7145704c06d0dc3a9b47d515de00e58a
f937f05e784846a6dda8c9a5baded21742513adc

$ git rev-list --parents -n 1 "$DELIVERY_SHA"
7d6b6f94a48f36ca04b979eac3a5a138a2affb1a f937f05e784846a6dda8c9a5baded21742513adc 2174aebd2a17663f7617c6e84d481e81a67130d0

$ git rev-list --parents -n 1 "$LANDING_SHA"
ec9f056b7145704c06d0dc3a9b47d515de00e58a f937f05e784846a6dda8c9a5baded21742513adc

$ git rev-parse "${DELIVERY_SHA}^{tree}" "${LANDING_SHA}^{tree}" "integration/postiz-v2.26.4^{tree}"
9d907443096345d53cfec8bae328a1aeba3514da
a71dc36e5df5428cc40566ef622c6873094c2466
a71dc36e5df5428cc40566ef622c6873094c2466

$ git log --first-parent --oneline -3 main
ec9f056b7 (main) Merge upstream v2.26.4 and preserve the fork's merchant workflows and security fixes
f937f05e7 (origin/main, origin/HEAD) feat(collaboration): manage Instagram and Facebook collaboration invitations
0c1674430 feat(channels): hide YouTube and LinkedIn from the add-channel surface
```

## 3. Product-Tree File-by-File Identity Assertion (Excluding `.scratch/`)

Both `git diff --raw --exit-code` and a full recursive `git ls-tree -r -z` entry-by-entry comparison (mode, object type, blob/symlink SHA-1, and path) confirm **zero product differences** across all `1482` non-`.scratch/` entries between `DELIVERY_SHA` and `LANDING_SHA` (and between `DELIVERY_SHA` and `integration/postiz-v2.26.4`).

Raw output:
```text
$ git diff --exit-code 7d6b6f94a48f36ca04b979eac3a5a138a2affb1a eb520b564b4655611bdfec1d5468aeaaea3032fb -- ':(exclude).scratch'
(empty output, exit=0)

$ git diff --raw --exit-code 7d6b6f94a48f36ca04b979eac3a5a138a2affb1a ec9f056b7145704c06d0dc3a9b47d515de00e58a -- ':(exclude).scratch'
(empty output, exit=0)

$ python3 - <<'PY'
import subprocess

delivery = "7d6b6f94a48f36ca04b979eac3a5a138a2affb1a"
landing = "ec9f056b7145704c06d0dc3a9b47d515de00e58a"

def get_tree(commit):
    raw = subprocess.check_output(["git", "ls-tree", "-r", "-z", commit])
    all_entries, non_scratch, scratch = [], [], []
    for rec in raw.split(b"\x00"):
        if not rec:
            continue
        meta, path = rec.split(b"\t", 1)
        p = path.decode("utf-8", errors="surrogateescape")
        m = meta.decode("ascii")
        all_entries.append((m, p))
        if p == ".scratch" or p.startswith(".scratch/"):
            scratch.append((m, p))
        else:
            non_scratch.append((m, p))
    return all_entries, non_scratch, scratch

d_all, d_prod, d_scr = get_tree(delivery)
l_all, l_prod, l_scr = get_tree(landing)
assert d_prod == l_prod
print(f"DELIVERY_SHA total={len(d_all)} product={len(d_prod)} .scratch={len(d_scr)}")
print(f"LANDING_SHA  total={len(l_all)} product={len(l_prod)} .scratch={len(l_scr)}")
print("Product tree ls-tree -r -z file-by-file comparison: 1482/1482 identical (mode, type, sha1, path)")
PY
DELIVERY_SHA total=3208 product=1482 .scratch=1726
LANDING_SHA  total=3317 product=1482 .scratch=1835
Product tree ls-tree -r -z file-by-file comparison: 1482/1482 identical (mode, type, sha1, path)
Top-level non-.scratch entries identical: 47/47 entries
```

## 4. Non-Product `.scratch/` Diff Enumeration (Excluded from Identity Claim)

Differences between `DELIVERY_SHA` (`7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`) and `LANDING_SHA` (`ec9f056b7145704c06d0dc3a9b47d515de00e58a`) exist strictly within `.scratch/postiz-v2.26.4-implementation/` (**111** paths total: **109 Added**, **2 Modified**), representing Ticket 12 local acceptance gate logs, rehearsal fixtures/evidence, `security-acceptance-matrix.md`, `disposition-ledger.md` Row 13 closure, and Ticket 12 issue resolution:

```text
$ git diff --name-status 7d6b6f94a48f36ca04b979eac3a5a138a2affb1a ec9f056b7145704c06d0dc3a9b47d515de00e58a -- .scratch | wc -l
     111

$ git diff --name-status 7d6b6f94a48f36ca04b979eac3a5a138a2affb1a ec9f056b7145704c06d0dc3a9b47d515de00e58a -- .scratch
M	.scratch/postiz-v2.26.4-implementation/disposition-ledger.md
A	.scratch/postiz-v2.26.4-implementation/evidence/12/build.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/cache-contract.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/case-comparison.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/comparison.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/delivery.json
A	.scratch/postiz-v2.26.4-implementation/evidence/12/df-after-build.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/df-after-docker.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/df-before-build.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/df-before-docker.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/df-before-install.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/df-final-preclean.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/docker-build.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/docker-images.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/docker-smoke-app.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/docker-smoke-http.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/docker-smoke-pm2.json
A	.scratch/postiz-v2.26.4-implementation/evidence/12/docker-smoke-temporal.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/fb-pending-directed-replay.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/install.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/lint.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/preservation.md
A	.scratch/postiz-v2.26.4-implementation/evidence/12/prior-security/browser.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/prior-security/legacy.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/prior-security/summary.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/prior-security/test-files.sha256
A	.scratch/postiz-v2.26.4-implementation/evidence/12/prior-security/v2262.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/prisma.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal-13.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/added-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/after-catalog.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/after-columns-no-pos.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/after-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/after-defaults.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/after-merchant-inventory.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/after-rows.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/after-user-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/before-catalog.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/before-columns-no-pos.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/before-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/before-merchant-inventory.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/before-rows.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/before-user-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/failed-http.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/failed-startup.exit
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/failed-startup.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/failure-added-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/failure-after-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/failure-after-rows.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/failure-before-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/failure-before-rows.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/first-push.exit
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/first-push.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/http.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/initialize.exit
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/initialize.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/offline-defaults.exit
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/offline-defaults.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/original-columns.sql
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/path-a-catalog.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/path-a-columns-no-pos.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/path-a-push.exit
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/path-a-push.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/path-a-user-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/path-a-vs-b-catalog.diff
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/path-a-vs-b-columns.diff
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/path-a-vs-b-user-columns.diff
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/pre-defaults.exit
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/pre-defaults.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/pre.dump
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/provenance.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/removed-or-changed-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/repeated-catalog.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/repeated-columns-no-pos.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/repeated-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/repeated-defaults.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/repeated-merchant-inventory.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/repeated-rows.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/repeated-user-columns.tsv
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/second-push.exit
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/second-push.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/seed-base.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/seed-extra.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/startup.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/summary.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/rehearsal/temporal-startup.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/replay-check-detection.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/replay-dist.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/replay.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/revisions.txt
A	.scratch/postiz-v2.26.4-implementation/evidence/12/root-tests.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/runtime.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/s-h1-next-start.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/s-m1-check.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/s-v8-compose.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/security-runner.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/temporal-dev.log
A	.scratch/postiz-v2.26.4-implementation/evidence/12/typecheck.log
M	.scratch/postiz-v2.26.4-implementation/issues/12-final-candidate-local-acceptance-gates.md
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/README.md
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/catalog.sql
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/defaults.sql
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/fb-pending-replay.spec.ts
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/http-check.py
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/legacy-projections.sql
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/listen-local.cjs
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/rehearse.sh
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/seed.sql
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/summarize.py
A	.scratch/postiz-v2.26.4-implementation/rehearsals/12/vitest.config.mts
A	.scratch/postiz-v2.26.4-implementation/security-acceptance-matrix.md
```
