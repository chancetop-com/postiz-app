# Postiz v2.26.4 Merge, Acceptance & Deployment Handoff

> [!IMPORTANT]
> **Delivery Status: Code Delivery Complete (`代码交付完成`) — NOT Yet `"Security Resolved"`**
> - **Local gate layer (`本地门禁层`)**: **PASSED** in full on `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a` and landed as a single-parent commit on local `main` at `LANDING_SHA=ec9f056b7145704c06d0dc3a9b47d515de00e58a`. **Code delivery is complete.**
> - **External claim boundary**: Do **NOT** claim **"security resolved"** (**`「2.26.3/2.26.4 安全更新已解决」`**) until all **8** post-deploy external checks in [`external-verification.md`](external-verification.md) (including security external legs `#7` `S-M5` Azure real-bucket and `#8` `S-H1` deployed `merchant.connexup-dev.net` parent iframe embed) are executed and closed as **Pass** by the user after deployment.

---

## 1. Revisions, Tree Identity & Environment Repository Status

| Artifact / Repo | Branch / Ref | Commit SHA | Parents | Tree SHA / Digest | Remote / Live Status |
| --- | --- | --- | --- | --- | --- |
| Frozen merchant baseline (`rollback point`) | `origin/main` | `f937f05e784846a6dda8c9a5baded21742513adc` | `0c167443051763d0e6d2c1b470c3cccf786b42eb` | `6bc216242f93086ee1e6600b61bbf0345240f0e4` | Pushed baseline on `origin/main` |
| Upstream release (`v2.26.4`) | tag `v2.26.4` | `2174aebd2a17663f7617c6e84d481e81a67130d0` | *(includes `v2.26.3@1a439bd27ade076914ca946944323e0f612c3ae8`)* | — | Upstream reference (merge base `v2.26.2@4a398a461488914be4322df19af1d489c8c40d9f`) |
| **Accepted candidate (`DELIVERY_SHA`)** | `delivery/postiz-v2.26.4` | **`7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`** | `f937f05e784846a6dda8c9a5baded21742513adc` (1st) + `2174aebd2a17663f7617c6e84d481e81a67130d0` (2nd) | `9d907443096345d53cfec8bae328a1aeba3514da` | Local only — **NOT pushed** |
| **Flattened landing (`LANDING_SHA`)** | `refs/heads/main` | **`ec9f056b7145704c06d0dc3a9b47d515de00e58a`** | `f937f05e784846a6dda8c9a5baded21742513adc` (sole parent) | `a71dc36e5df5428cc40566ef622c6873094c2466` *(from `eb520b564^{tree}`)* | Local `main` fast-forwarded — **NOT pushed** (`origin/main` still `f937f05e7`) |
| Candidate Docker image | local Docker daemon | `postiz-candidate:7d6b6f94a48f` | built from `7d6b6f94a48f` clean snapshot | `sha256:5e9d7839613d6173d2caa7944ea0e96e4d28b214f02eb71b5a335ca6efc9eedf` (`4.52GB`) | Local only — **NOT pushed to ACR** |
| Infra repo (`fbr-env-project`) | `main` (`azure/dev/kube/resource/app/postiz/04-postiz.yml`) | `e0836c9f83a50d7ef2e4c4da431ae484ab590e94` | — | sets `FRAME_ANCESTORS_EXTRA: "https://merchant.connexup-dev.net"` in `ConfigMap/postiz-config` (`ns: dev`) | **Committed locally, NOT pushed, NOT applied to live cluster** |

### Candidate ↔ Landing Product-Tree Identity (`evidence/13/landing-proof.md`)

- **Non-`.scratch/` product tree**: `1482/1482` paths (`47/47` top-level entries) are **byte-for-byte identical** in mode, object type, SHA-1, and path between `DELIVERY_SHA` (`7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`) and `LANDING_SHA` (`ec9f056b7145704c06d0dc3a9b47d515de00e58a`) (`git diff --raw --exit-code 7d6b6f94a48f36ca04b979eac3a5a138a2affb1a ec9f056b7145704c06d0dc3a9b47d515de00e58a -- ':(exclude).scratch'` exited `0`).
- **Excluded `.scratch/` diff (`7d6b6f94a48`..`ec9f056b714`)**: **111** paths strictly within `.scratch/postiz-v2.26.4-implementation/` (**109 Added**, **2 Modified**: `disposition-ledger.md` and `issues/12-final-candidate-local-acceptance-gates.md`, carrying Ticket 12 local gate evidence/rehearsal fixtures/matrix; later Ticket 13/14 closing docs on `integration`/`ticket/14-closing-docs` are likewise strictly under `.scratch/`).

---

## 2. Standalone Operator Documents

- **Deployment Runbook**: [`deployment.md`](deployment.md) — opens with the Ticket 12 rehearsal-proven `db push` verdict (`./k8s/publish-and-deploy.sh --deploy` is sufficient with no extra DB step), states the table-owner role prerequisite and explicit no-backfill rule for `User.sessionsValidAfter`, documents `FRAME_ANCESTORS_EXTRA` (committed in `fbr-env-project@e0836c9f`, NOT pushed/applied) and its measured runtime/request read timing (`apps/frontend/src/proxy.ts` — restart only, no rebuild), nginx tightening, intentionally unset `STRIPE_PUBLISHABLE_KEY` and `EXTENSION_ID`, rollout order, post-deploy verification commands, failure localization order, and the three rollback cases.
- **External Verification Checklist**: [`external-verification.md`](external-verification.md) — lists the **8** post-deploy verification items owned by the user/operator (Facebook ordinary-video AI label, Facebook Reel AI label tracked separately, Instagram 2207032 recovery, X article links & inline images, Telegram direct bot link + QR pairing, LinkedIn plain-text comments, `S-M5` Azure real-bucket leg, and `S-H1` deployed `merchant.connexup-dev.net` iframe/OAuth rendering) under the non-blocking delivery / `"security resolved"` claim gate.

---

## 3. Local Acceptance Gates Summary (Anchored to `DELIVERY_SHA=7d6b6f94a48f`)

The original five gates used the product tree of `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`. The replay and upgrade logs show the identical tree at `d0bad4c2c08b`. The original root suite skipped 17 SAU cases. These historical results precede the review fixes. The original toolchain was (Node `v22.22.3` / container `22.23.4`, `pnpm@10.6.1`, Postgres `17.12`, Redis `7`, Chrome `158.0.8127.108`, Temporal `127.0.0.1:57224`):

| Gate | Scope & Executed Checks | Exact Observed Result | Evidence Pointers |
| --- | --- | --- | --- |
| **Gate 1 — Baseline, Build, Full Tests & Preservation** | Frozen install (`--frozen-lockfile --offline`), `prisma-generate` (`v6.5.0`), 3-app `typecheck`, root `lint`, `NODE_OPTIONS=--max-old-space-size=4096 pnpm run build`, `test:runtime-contract`, `cache-layers.test.sh`, `tests/security/run-release.sh` (`v2262`, `legacy`, `browser`), `.scratch/postiz-v2.26.2-implementation/rehearsals/13/media.spec.ts`, full `pnpm test --maxWorkers=1`, and 13 preservation flows | **PASSED**: typecheck `0` errors; lint `0` errors (`696` warnings); build exit `0`; runtime-contract `43/43`; cache-layers `61/61`; `run-release.sh`: `v2262=16/16`, `legacy=16/16`, `browser=6/6` (Chrome `158.0.8127.108`), `rehearsal-13=2/2`; full `pnpm test`: **165/165 files, 1698 passed \| 17 skipped (1715 total)** (`0` failures; all `17` skips in `tests/browser-publishing-http.test.ts` due to unset external `BROWSER_TRACER_SAU`; vs v2.26.2 `1384/140`: `1359` pass, `17` SAU skip, `339` new pass, `8` renamed/replaced assertions); **13/13** merchant preservation flows passed | [install.log](evidence/12/install.log) · [prisma.log](evidence/12/prisma.log) · [typecheck.log](evidence/12/typecheck.log) · [lint.log](evidence/12/lint.log) · [build.log](evidence/12/build.log) · [runtime.log](evidence/12/runtime.log) · [cache-contract.log](evidence/12/cache-contract.log) · [root-tests.log](evidence/12/root-tests.log) · [comparison.txt](evidence/12/comparison.txt) · [case-comparison.tsv](evidence/12/case-comparison.tsv) · [preservation.md](evidence/12/preservation.md) · [prior-security/summary.txt](evidence/12/prior-security/summary.txt) · [rehearsal-13.log](evidence/12/rehearsal-13.log) |
| **Gate 2 — 28-Row Security Matrix** | All 28 `S-*` items (`S-C1..S-V10`) on `7d6b6f94a48f`, incl. post-build `next start` `S-H1`, Stripe-enabled `S-V6`, and `docker compose config` `S-V8` (`127.0.0.1` port bindings) | **Local Gate Layer PASSED**: **`27/27`** applicable local items passed + **`S-M1` closed `not-applicable`** = **`28/28`** locally closed (`0` failures, `0` required skips; `S-V8`: 3/3 internal `docker-compose.yaml` + 6/6 `docker-compose.dev.yaml` ports bind `127.0.0.1`). External legs `#7` (`S-M5` real Azure bucket) & `#8` (`S-H1` live parent iframe) queued in `external-verification.md` | [security-acceptance-matrix.md](security-acceptance-matrix.md) · [s-h1-next-start.log](evidence/12/s-h1-next-start.log) · [s-m1-check.log](evidence/12/s-m1-check.log) · [s-v8-compose.log](evidence/12/s-v8-compose.log) · [delivery.json](evidence/12/delivery.json) |
| **Gate 3 — Populated-DB Upgrade Rehearsal** | `rehearsals/12/rehearse.sh` (`prepare`, `upgrade`, `verify`, `failure`, `startup`) on baseline `f937f05e7` schema + 64 seeded rows across 19 tables (6 `User` cohorts) | **PASSED**: `1189` -> `1191` cols (`User.sendInfoEmails` `NOT NULL DEFAULT true`, `User.sessionsValidAfter` `NULL DEFAULT NULL` across all 6 cohorts, zero backfill); 0 new indexes/constraints across 97 tables / 310 indexes / 164 constraints / 70 FKs; Path A vs Path B diffs `0` bytes; 2nd `prisma-db-push` `already in sync`; read-only `upgrade_reader` exited `1` (`must be owner of table User`) without starting backend or writing columns; `startup` returned `200` on `GET /` and `GET /public/v1/me` (Acme Retail & Beta Studio) | [evidence/12/rehearsal/summary.txt](evidence/12/rehearsal/summary.txt) · [rehearsals/12/README.md](rehearsals/12/README.md) · [first-push.log](evidence/12/rehearsal/first-push.log) · [second-push.log](evidence/12/rehearsal/second-push.log) · [failed-startup.log](evidence/12/rehearsal/failed-startup.log) · [after-defaults.log](evidence/12/rehearsal/after-defaults.log) · [http.log](evidence/12/rehearsal/http.log) |
| **Gate 4 — Temporal History Replay & FB Pending** | `pnpm test:replay`, `node tests/replay/run.mjs replay --dist`, `check-detection`, and directed `rehearsals/12/fb-pending-replay.spec.ts` (scoped to posts-contract compatibility & provider pending-data shapes) | **PASSED**: `16/16` historical workflows + `5/5` supplementary receipts passed (source & `--dist`); `DeterminismViolationError` detection verified; directed `fb-pending-replay.spec.ts` `1/1` passed (new `FacebookVideoPendingData` AI/collaborators/place progression + legacy fieldless/partial `pendingData` treated as no-AI). Generated `tests/replay/results/replay-latest.json` remains uncommitted | [replay.log](evidence/12/replay.log) · [replay-dist.log](evidence/12/replay-dist.log) · [replay-check-detection.log](evidence/12/replay-check-detection.log) · [fb-pending-directed-replay.log](evidence/12/fb-pending-directed-replay.log) |
| **Gate 5 — Candidate Image & Startup Smoke** | Clean detached build (`postiz-candidate:7d6b6f94a48f`) + boot via `var/docker/entrypoint.sh` against restored `pre.dump`, Redis 7, Elasticsearch 7.17.27, Temporal `1.28.1` (`127.0.0.1:55024`) | **PASSED**: Entrypoint synced schema (`142ms`), backend & orchestrator connected to Temporal, all 3 PM2 apps stayed `online` (`0` restarts), `GET /api/` `200 App is running!`, `GET /api/public/v1/me` `200` (Acme Retail & Beta Studio), `/`, `/auth/login`, `/oauth/authorize` `200` with `frame-ancestors 'self' https://merchant.connexup-dev.net` and no `X-Frame-Options` | [docker-build.log](evidence/12/docker-build.log) · [docker-images.txt](evidence/12/docker-images.txt) · [docker-smoke-http.log](evidence/12/docker-smoke-http.log) · [docker-smoke-pm2.json](evidence/12/docker-smoke-pm2.json) · [docker-smoke-app.log](evidence/12/docker-smoke-app.log) |

---

## 4. Disposition Ledger, Unresolved Conflicts & Database Conclusion

- **Per-path disposition ledger**: [`disposition-ledger.md`](disposition-ledger.md) records **`58/58` both-sides intersection paths `resolved`** (`32` content conflicts, `1` distinct-types symlink `CLAUDE.md -> AGENTS.md`, `25` `ort` auto-merged paths differing from both parents), plus `33` upstream-only `onlyU` paths adopted cleanly.
- **Known unresolved product conflicts**: **0**. Every conflict identified in the 58-path intersection and 28-item security ledger was decided by spec/wayfinder resolution and closed on `DELIVERY_SHA=7d6b6f94a48f`.
- **Database upgrade conclusion**: Standard `./k8s/publish-and-deploy.sh --deploy` is sufficient with **no extra manual DB operation** (requires existing PostgreSQL table-owner role in `DATABASE_URL`; container startup `var/docker/entrypoint.sh` executes `pnpm run prisma-db-push`; **`User.sessionsValidAfter` MUST remain `NULL` on existing rows and MUST NOT be backfilled**).
- **Explicitly unset configuration note**: `STRIPE_PUBLISHABLE_KEY` remains unset in production (`S-V6` Auto Post gate is inert while `S-V10` no-billing admin exclusion is live; a prior mapping ticket to merchant entitlements is required before ever enabling Stripe), and `EXTENSION_ID` remains unset (`S-M1` `not-applicable`).

---

## 5. External Verification Pointers

- **Current round (`v2.26.4`) — 8 post-deploy items**: See [`external-verification.md`](external-verification.md) (Items `#1`–`#8`, user-owned post-deployment; non-blocking for code delivery, mandatory before claiming `"security resolved"`).
- **Prior round (`v2.26.2`) — unchanged status**: The external verification items recorded in [`../postiz-v2.26.2-implementation/handoff.md`](../postiz-v2.26.2-implementation/handoff.md#待外部验收) (live Meta authorization/reconnect, standard-post & Story AI/Location/Collaborators, and Meta/X/LinkedIn Pixel + LeadJourney first-payment attribution) remain at their **existing status — neither reopened nor closed by this round**.

---

## 6. Rollback Point & Three Recovery Cases (Summary)

Full step-by-step commands live in [`deployment.md`](deployment.md#6-three-rollback-cases).

- **Rollback point (code)**: `f937f05e784846a6dda8c9a5baded21742513adc` (prior `origin/main` build).
- **Deployed candidate / landing**: `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a` / `LANDING_SHA=ec9f056b7145704c06d0dc3a9b47d515de00e58a`.

1. **Case 1 — Before the two `User` columns are pushed**: Pure image/code rollback (`kubectl rollout undo deployment/postiz -n dev`); no database action required.
2. **Case 2 — After the two `User` columns are pushed**: **NEVER drop `"sendInfoEmails"` or `"sessionsValidAfter"`** (never run `prisma db push --accept-data-loss`). Old `f937f05e7848` code ignores both columns cleanly, revocation enforcement is inert, and written `sessionsValidAfter` values remain preserved. *Operational note*: because `f937f05e7848`'s container entrypoint also runs `pnpm run prisma-db-push` (which aborts with `exit 1` when extra non-null `sendInfoEmails` values exist in PostgreSQL), prefer fixing forward from `ec9f056b7145`, or if immediate return to `f937f05e7848` runtime is required, deploy with the temporary container `command` override (skipping `prisma-db-push` only) documented in [`deployment.md`](deployment.md#case-2-rollback-after-the-two-user-columns-are-pushed).
3. **Case 3 — Post-deploy verification failure**: Localize in order (`env` injection/restart -> pod vs ingress headers -> DB columns/role). If unrecoverable, execute Case 2 recovery and record the affected UTC window in [`external-verification.md`](external-verification.md).
