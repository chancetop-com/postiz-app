# Postiz v2.26.4 Deployment Runbook

**Database-push verdict (Ticket 12 rehearsal-proven): `./k8s/publish-and-deploy.sh --deploy` is sufficient for deploying Postiz v2.26.4 with NO extra manual database operation or migration script.** Provided `DATABASE_URL` retains the existing PostgreSQL table-owner role, container startup (`/app/var/docker/entrypoint.sh`) automatically runs `pnpm run prisma-db-push` (`prisma db push --schema ./libraries/nestjs-libraries/src/database/prisma/schema.prisma`, Prisma `v6.5.0`, zero data-loss flags) before launching `nginx` and `pm2-runtime ecosystem.config.cjs`, adding only the two additive `User` columns (`sendInfoEmails` `NOT NULL DEFAULT true` and `sessionsValidAfter` `NULL DEFAULT NULL`) while preserving all 97 tables and existing rows. **Explicit prohibition: NEVER manually backfill `"User"."sessionsValidAfter"` (it MUST stay `NULL` for all existing rows across the shared merchant `GENERIC` SSO account, `LOCAL` accounts, OAuth accounts, and soft-deleted rows; backfilling would mass-invalidate all historical sessions across merchant tabs and mobile clients).**

---

## 1. Deployment Scope & Current Repository State

| Component | Exact Ref / Anchor | Status at Handoff |
| --- | --- | --- |
| `postiz-app` landing commit (`LANDING_SHA`) | `ec9f056b7145704c06d0dc3a9b47d515de00e58a` (local `main`, sole parent `f937f05e784846a6dda8c9a5baded21742513adc`) | Product tree `1482/1482` identical to accepted dual-parent candidate `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`; **NOT pushed to `origin`** (`origin/main` remains `f937f05e784846a6dda8c9a5baded21742513adc`). |
| `postiz-app` local candidate image | `postiz-candidate:7d6b6f94a48f` (`sha256:5e9d7839613d6173d2caa7944ea0e96e4d28b214f02eb71b5a335ca6efc9eedf`, `4.52GB`, `io.postiz.worktree=clean`) | Built and smoke-tested locally; **NOT pushed to ACR** (`fbrdevacr.azurecr.io`). |
| `fbr-env-project` infra manifest | `/Users/chancetio/Desktop/Java/fbr-env-project/azure/dev/kube/resource/app/postiz/04-postiz.yml` (`main@e0836c9f83a50d7ef2e4c4da431ae484ab590e94`) | **Configuration finalized and committed locally (`e0836c9f`); NOT pushed, and live cluster injection (`kubectl apply`) has NOT been applied — pending user apply at deployment time.** |

### Rehearsal Evidence Backing the Opening Verdict

Rehearsed in an isolated `postgres:17-alpine` container (`evidence/12/rehearsal/summary.txt`) seeded with 64 rows across 19 tables (including 6 `User` cohorts covering `GENERIC` merchant SSO, active/unactivated/deleted `LOCAL`, and `GOOGLE` OAuth) on top of the frozen baseline schema (`f937f05e7848`):
- **First `pnpm run prisma-db-push`**: Exited `0` in `130ms` (`142ms` inside `postiz-candidate:7d6b6f94a48f`), expanding total columns from `1189` to `1191` by adding strictly:
  - `"User"."sendInfoEmails"` (`boolean`, `is_nullable = NO`, `column_default = true`, no index)
  - `"User"."sessionsValidAfter"` (`timestamp(3) without time zone`, `is_nullable = YES`, `column_default = NULL`, no index)
- **Zero backfill & data preservation**: Pre/post row hashes (`c4c67be4e1cef739ee2f97799fa6d7e243fc48b6426848f38358f09846970b99`) and catalog hashes (`2de5fdc0fab73edaeb1c26bf5c2960cb7dd81e2c675dc3e67091cab1ba744bcf`) across 97 tables, 310 indexes, 164 constraints, and 70 foreign keys matched byte-for-byte. All 6 seeded users had `"sendInfoEmails" = true` and `"sessionsValidAfter" = NULL`. Path A (empty DB direct push) and Path B (populated upgrade) produced `0`-byte schema/catalog diffs.
- **Second `pnpm run prisma-db-push`**: Exited `0` with `The database is already in sync with the Prisma schema.` and identical rows/catalog.
- **Insufficient-privilege safety (role prerequisite)**: When booted as a read-only PostgreSQL role (`upgrade_reader`), `var/docker/entrypoint.sh` failed at `pnpm run prisma-db-push` with `Error: ERROR: must be owner of table User`, logged `[startup-sync] schema sync FAILED with exit 1`, refused to start `backend`/`frontend`/`orchestrator`, added `0` columns, and left all 64 rows intact. Ensure `DATABASE_URL` in Kubernetes Secret `postiz-secret` uses the existing PostgreSQL table-owner role before deploying.

---

## 2. Environment Variables, Read Timing & Nginx Hardening

Upstream `v2.26.2..v2.26.4` added zero new `process.env` variables. Only one environment variable is introduced by this release (`FRAME_ANCESTORS_EXTRA`), and two variables are explicitly kept unset as decided production states.

### 2.1 New Variable: `FRAME_ANCESTORS_EXTRA`

- **Location**: `/Users/chancetio/Desktop/Java/fbr-env-project/azure/dev/kube/resource/app/postiz/04-postiz.yml`, inside `ConfigMap` `postiz-config` (`namespace: dev`).
- **Configured value**:
  ```yaml
  FRAME_ANCESTORS_EXTRA: "https://merchant.connexup-dev.net"
  ```
- **Formatting & parser rules (`buildFrameAncestorsCsp` in `apps/frontend/src/utils/frame-ancestors.ts`)**:
  - Space-separated complete origins (`http://` or `https://`, scheme + host + optional port only).
  - Tokens containing paths, trailing slashes, wildcards (`*`), `;`, `,`, or `user:pass@` are ignored by the parser (fail-closed to valid origins only).
  - When empty or unset, the directive falls back to `frame-ancestors 'self'`.
  - Multiple origins may be supplied space-separated (e.g., `"https://merchant.connexup-dev.net https://other-origin.example"`).
- **Current status**: **Committed in `fbr-env-project` (`e0836c9f83a50d7ef2e4c4da431ae484ab590e94`, NOT pushed); live cluster injection NOT yet applied.** The implementation session verified `FRAME_ANCESTORS_EXTRA` only against local Next.js and local Docker smoke runs (`evidence/04/env-timing.md`, `evidence/12/s-h1-next-start.log`, `evidence/12/docker-smoke-http.log`) and never wrote to any live cluster or `fbr-env-project` runtime environment. The operator applies `04-postiz.yml` at deployment time (Section 3).

### 2.2 Empirically Measured Variable-Read Timing (No Image Rebuild on Change)

- **Negative finding (build-time baking in `next.config.js`)**: Measured on Next.js `16.4.6` (`evidence/04/env-timing.md`), any header placed in `apps/frontend/next.config.js` `headers()` is evaluated during `next build` and baked statically into `.next/routes-manifest.json`; `next start` ignores runtime environment changes to baked headers.
- **Implemented runtime behavior**: `apps/frontend/next.config.js` emits ONLY `Document-Policy: js-profiling` on `/:path*` (all `X-Frame-Options`, static `Content-Security-Policy`, and `/modal/:style/all` `docs.postiz.com` exceptions were removed). Site-wide anti-framing CSP is emitted per HTTP request inside `apps/frontend/src/proxy.ts` (`proxy()` -> `buildFrameAncestorsCsp(process.env.FRAME_ANCESTORS_EXTRA)`), which also deletes `X-Frame-Options` on every response.
- **Measured consequence**: Building the image **once** with `FRAME_ANCESTORS_EXTRA` unset and starting that exact build with `FRAME_ANCESTORS_EXTRA="https://merchant.connexup-dev.net"` dynamically served `content-security-policy: frame-ancestors 'self' https://merchant.connexup-dev.net` across `/`, `/auth/login`, `/oauth/authorize`, `/modal/dark/all`, and `/provider/instagram` (`X-Frame-Options` absent); restarting the same build without `FRAME_ANCESTORS_EXTRA` served `frame-ancestors 'self'`.
- **Operational rule**: Changing `FRAME_ANCESTORS_EXTRA` in `ConfigMap/postiz-config` takes effect on **frontend / pod restart (`kubectl rollout restart deployment/postiz -n dev`) — NO Docker image rebuild is required.**

### 2.3 Nginx Framing Tightening

- **Container nginx (`var/docker/nginx.conf`, copied into image at `/etc/nginx/nginx.conf`)**: Removed `add_header Content-Security-Policy "frame-ancestors *;" always;` from `location /`. Next.js `proxy.ts` is now the single source of truth for site-wide framing policy.
- **Legacy local packaging copy (`/Users/chancetio/Desktop/Web/postiz-app/k8s/var/docker/nginx.conf`, gitignored)**: Removed the same `frame-ancestors *;` line on disk without tracking the gitignored file.
- **Preserved `/uploads/` rule**: Both nginx configs retain `add_header Content-Security-Policy "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'none'; script-src 'none'; frame-ancestors 'none'; sandbox" always;` on `location /uploads/`.
- **Operator note**: Ensure Azure Application Gateway (`dev-postiz-ingress-public`) or any upstream reverse proxy does not inject an overriding `X-Frame-Options` or `Content-Security-Policy: frame-ancestors *` header.

### 2.4 Explicitly UNSET Environment Variables (Intended Production States)

Do **NOT** set these variables in `postiz-config` (`04-postiz.yml`) or `postiz-secret` unless completing their prerequisite work:

| Variable | Intended State | Actual Production Behavior in v2.26.4 | Pre-Condition Before Ever Enabling |
| --- | --- | --- | --- |
| `STRIPE_PUBLISHABLE_KEY` (and `STRIPE_SECRET_KEY`, `STRIPE_SIGNING_KEY`, `STRIPE_SIGNING_KEY_CONNECT`) | **Unset / absent** | 1. **Auto Post gate (`S-V6`) is inert in production**: `PermissionsService.check()` takes the no-billing early-return branch, granting `Sections.AUTO_POST` to organizations (aligned with `PRO` fallback where `autoPost: true`).<br>2. **No-billing admin exclusion (`S-V10`) is LIVE**: ordinary `USER` members no longer receive `Sections.ADMIN` in no-billing mode, while the shared merchant account (`SUPERADMIN`) and `ADMIN` members retain full admin access. | Merchants are billed via the parent application (not Stripe). Enabling `STRIPE_PUBLISHABLE_KEY` without Stripe subscriptions causes organizations to fall back to `FREE` (`autoPost: false`). **Before ever setting `STRIPE_PUBLISHABLE_KEY`, an implementation ticket MUST map `Sections.AUTO_POST` to the parent merchant entitlement source.** |
| `EXTENSION_ID` | **Unset / absent** | 1. `S-M1` is closed **`not-applicable`** (`apps/extension` is excluded from `pnpm run build` and `k8s/Dockerfile`).<br>2. `extensionId` defaults to `''` in frontend layouts; browser extension channels (Skool) are unavailable / cannot connect or refresh, which is expected behavior. | Future extension distribution requires a separate ticket registering fork-domain allowlists in `apps/extension/manifest*.json` and `background.ts`. |

### 2.5 Existing Production ConfigMap Keys (Reference Inventory in `04-postiz.yml`)

Active keys in `ConfigMap` `postiz-config` (`namespace: dev`):
- `FRONTEND_URL: "https://postiz.connexup-dev.net"`
- `FRAME_ANCESTORS_EXTRA: "https://merchant.connexup-dev.net"` *(new)*
- `NEXT_PUBLIC_BACKEND_URL: "https://postiz.connexup-dev.net/api"`
- `BACKEND_INTERNAL_URL: "http://localhost:3000"`
- `RUN_CRON: "true"`
- `BROWSER_PUBLISHING_DISCOVERY: "true"`
- `SAU_GATEWAY_URL: http://publish-task-gateway-web-api:8081`
- `IS_GENERAL: "true"`
- `STORAGE_PROVIDER: "azure"`
- `AZURE_CONTAINER: "postiz"`
- `AZURE_BASEPATH: "dev"`
- `TEMPORAL_ADDRESS: "temporal:7233"`
- `SSO_SERVER_URL: "http://auth-service.dev.svc.cluster.local/auth/code/redeem"`

---

## 3. Exact Deployment Order

Execute these steps from the operator workstation with Azure/ACR/kubectl access:

### Step 1: Pre-Flight Git & Cluster Checks

1. Verify `postiz-app` is on a clean checkout of `LANDING_SHA=ec9f056b7145704c06d0dc3a9b47d515de00e58a` (`main`) or `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a` (`delivery/postiz-v2.26.4` — identical `1482/1482` product tree; note `k8s/build-postiz.sh` requires a clean git tree unless `--allow-dirty` is passed, which skips `:latest`):
   ```bash
   cd /Users/chancetio/Desktop/Web/postiz-app
   git rev-parse HEAD main
   git status --short
   ```
   *(Expected: `ec9f056b7145704c06d0dc3a9b47d515de00e58a` and empty status output.)*
   *(Note on branch layout: `main@ec9f056b7145` is the clean deployment checkout whose `1482/1482` non-`.scratch/` product tree equals `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a`, whereas the four post-landing operator documents — `deployment.md`, `external-verification.md`, `handoff.md`, and `evidence/13/landing-proof.md` — reside strictly under `.scratch/postiz-v2.26.4-implementation/` on branch `integration/postiz-v2.26.4`. Checking out `main` during Step 1 will therefore not include those 4 closing files in the working tree, which is expected; consult them on `integration/postiz-v2.26.4` during rollout.)*
2. Verify `fbr-env-project` is at `e0836c9f83a50d7ef2e4c4da431ae484ab590e94` and inspect the target ConfigMap diff before applying:
   ```bash
   git -C /Users/chancetio/Desktop/Java/fbr-env-project show e0836c9f83a50d7ef2e4c4da431ae484ab590e94 -- azure/dev/kube/resource/app/postiz/04-postiz.yml
   ```
3. Record the currently deployed image tag/digest on `dev/postiz` (this is your rollback target alongside `f937f05e784846a6dda8c9a5baded21742513adc`):
   ```bash
   kubectl get deployment postiz -n dev -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
   ```
4. **Confirm PostgreSQL readiness & role**: Do **NOT** backfill `sessionsValidAfter` or pre-alter tables manually. Confirm the database user in `postiz-secret` owns the existing tables (same role used in prior deployments).

### Step 2: Apply `ConfigMap` `postiz-config` First (Inject `FRAME_ANCESTORS_EXTRA`)

Apply `04-postiz.yml` **before** rolling out the new image so the new pod boots directly with `FRAME_ANCESTORS_EXTRA` in its environment (remembering `04-postiz.yml` also declares `Deployment`, `Service`, `Ingress`, `NetworkPolicy` with `image: fbrdevacr.azurecr.io/app/postiz:latest`):

```bash
kubectl apply -f /Users/chancetio/Desktop/Java/fbr-env-project/azure/dev/kube/resource/app/postiz/04-postiz.yml
kubectl get configmap postiz-config -n dev -o jsonpath='{.data.FRAME_ANCESTORS_EXTRA}{"\n"}'
```
Expected output:
```text
https://merchant.connexup-dev.net
```
*(If the `04-postiz.yml` apply restarts the pod immediately while `:latest` still points to the old image, the old image safely ignores `FRAME_ANCESTORS_EXTRA`; proceed directly to Step 3.)*

### Step 3: Build, Publish to ACR, and Deploy via Standard Script

Run from `/Users/chancetio/Desktop/Web/postiz-app` (clean `main@ec9f056b7145`):
```bash
cd /Users/chancetio/Desktop/Web/postiz-app
./k8s/publish-and-deploy.sh --deploy
```
*(Optional alternative if promoting the already locally built candidate image `postiz-candidate:7d6b6f94a48f` without rebuilding in ACR: verify `BUILD_PROVENANCE.json` matches `7d6b6f94a48f` clean and run `./k8s/publish-and-deploy.sh --local postiz-candidate:7d6b6f94a48f --deploy`.)*

**What happens during `--deploy`:**
1. `build-postiz.sh` exports the clean Git snapshot, submits one `az acr run` task (`k8s/build-app.yaml` + `k8s/Dockerfile`), pushes `fbrdevacr.azurecr.io/app/postiz:<12-char-sha>` and `:latest`.
2. `deploy-postiz.sh` runs `kubectl set image deployment/postiz postiz=fbrdevacr.azurecr.io/app/postiz:<tag> -n dev` and waits on `kubectl rollout status deployment/postiz -n dev --timeout=300s`.
3. Under `strategy.type: Recreate`, Kubernetes terminates the old pod, waits in `initContainers` for `postiz-postgres:5432`, `postiz-redis:6379`, and `temporal:7233`, and starts `var/docker/entrypoint.sh`:
   - `entrypoint.sh` executes `pnpm run prisma-db-push` (adding `User.sendInfoEmails` and `User.sessionsValidAfter`), prints `[startup-sync] database schema is in sync; starting: sh -c nginx && pm2-runtime ecosystem.config.cjs`, refreshes GTM/pixel assets if configured, and launches `nginx` (`:5000` / `:5001`) + PM2 (`backend :3000`, `frontend :4200`, `orchestrator :3002`).
   - Kubernetes `readinessProbe` (`GET /api` on port `5000`, `initialDelaySeconds: 30`) passes and rollout completes.
4. *(If `ConfigMap` `postiz-config` was applied AFTER Step 3 instead of Step 2, you MUST restart the pod so `proxy.ts` reads the injected env var:)*
   ```bash
   kubectl rollout restart deployment/postiz -n dev
   kubectl rollout status deployment/postiz -n dev --timeout=300s
   ```
5. Push git commits (`postiz-app` `main` and `fbr-env-project` `main`) per your normal team review/remote push procedure once deployment checks pass.

---

## 4. Post-Deploy Verification Commands & Expected Results

Run every check below after rollout finishes:

### 4.1 Rollout, Startup Sync & Process Health

```bash
kubectl rollout status deployment/postiz -n dev --timeout=300s
kubectl logs deployment/postiz -n dev --tail=200
```
**Expected observations:**
- `deployment "postiz" successfully rolled out`
- Logs contain:
  - `[startup-sync] cwd=/app command=pnpm run prisma-db-push`
  - `🚀  Your database is now in sync with your Prisma schema.` (or `The database is already in sync with the Prisma schema.` on restart)
  - `[startup-sync] database schema is in sync; starting: sh -c nginx && pm2-runtime ecosystem.config.cjs`
  - `App [backend:0] online`, `App [frontend:1] online`, `App [orchestrator:2] online`
  - `Successfully connected to temporal:7233` and `Worker state changed ... state: 'RUNNING'`

Verify backend root health through ingress:
```bash
curl -sS -i https://postiz.connexup-dev.net/api/
```
**Expected output:** `HTTP/2 200` (or `HTTP/1.1 200 OK`) with body `App is running!`.

### 4.2 Framing Headers (`Content-Security-Policy` & Absence of `X-Frame-Options`)

Check all frontend route classes, including `/`, `/auth/login`, `/oauth/authorize`, `/modal/dark/all`, and `/provider/instagram`:
```bash
for path in "/" "/auth/login" "/oauth/authorize" "/modal/dark/all" "/provider/instagram"; do
  echo "=== $path ==="
  curl -sSI "https://postiz.connexup-dev.net${path}" | grep -iE '^(http/|content-security-policy:|x-frame-options:|location:)'
done
```
**Expected output for EVERY path above:**
- `content-security-policy: frame-ancestors 'self' https://merchant.connexup-dev.net`
- **`X-Frame-Options` MUST be completely absent** from every response.
- `/modal/dark/all` MUST NOT emit `docs.postiz.com` or any relaxed framing exception.
- `/uploads/<any-path>` (if tested) retains `content-security-policy: ... frame-ancestors 'none'; sandbox` and never emits `frame-ancestors *`.

Also confirm env injection inside the running pod:
```bash
kubectl exec deployment/postiz -n dev -- printenv FRAME_ANCESTORS_EXTRA
```
**Expected output:** `https://merchant.connexup-dev.net`

### 4.3 Database Schema Columns & Existing Row Values (`psql` Read-Only Queries)

Run via an interactive `psql` shell or `kubectl exec` against `postiz-postgres` (read-only `SELECT`s only — **do not run `UPDATE` or `ALTER`**):

```sql
-- 1. Verify exact column definitions on "User"
SELECT column_name, data_type, is_nullable, column_default, datetime_precision
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'User'
  AND column_name IN ('sendInfoEmails', 'sessionsValidAfter')
ORDER BY column_name;

-- 2. Verify zero new indexes/unique constraints added on those columns
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'User'
  AND (indexdef ILIKE '%sendInfoEmails%' OR indexdef ILIKE '%sessionsValidAfter%');

-- 3. Verify no-backfill invariant and sendInfoEmails default on all existing rows
SELECT
  COUNT(*) AS total_users,
  COUNT("sessionsValidAfter") AS non_null_sessions_valid_after,
  COUNT(*) FILTER (WHERE "sendInfoEmails" IS DISTINCT FROM true) AS non_true_send_info_emails
FROM "User";
```

**Expected results:**
1. Query 1 returns exactly 2 rows:
   - `sendInfoEmails` | `boolean` | `NO` | `true` | `NULL`
   - `sessionsValidAfter` | `timestamp without time zone` | `YES` | `NULL` | `3`
2. Query 2 returns **`0 rows`**.
3. Query 3 returns `non_null_sessions_valid_after = 0` (every pre-existing row is `NULL`) and `non_true_send_info_emails = 0` (every pre-existing row is `true`).

### 4.4 Merchant SSO Login & Parent-Application Embed Smoke

1. Open `https://merchant.connexup-dev.net` in a clean browser session and log in as a test merchant.
2. Open the embedded Postiz iframe view inside `merchant.connexup-dev.net` (triggering `/sso` -> `POST /api/auth/sso`).
3. Verify:
   - The shared merchant account opens in its existing organization with existing channels and posts intact.
   - Browser DevTools Console shows zero CSP `frame-ancestors` errors.
   - Navigating tabs and opening Settings -> Email Notifications shows the new **Channel Status Emails** toggle enabled (`true`) by default.
   - *(Full OAuth consent `/oauth/authorize` embed + cross-site refusal check is tracked in `external-verification.md` Item #8.)*

### 4.5 Historical API-Key Interface Smoke

Using an existing organization's public API key (`Authorization: <ORG_API_KEY>`):
```bash
curl -sS -i -H "Authorization: <ORG_API_KEY>" https://postiz.connexup-dev.net/api/public/v1/me
```
**Expected output:** `HTTP/2 200` (or `HTTP/1.1 200 OK`) with JSON:
```json
{"organization":{"id":"<org-uuid>","name":"<org-name>"},"user":null}
```
*(Notice external requests go through `/api/public/v1/me` because `var/docker/nginx.conf` proxies `/api/` -> `localhost:3000/`.)*

---

## 5. Failure Localization Order & Stop Conditions

When any post-deploy check fails, diagnose strictly in this order:

1. **Step 1 — Check environment injection & pod restart**:
   - Run `kubectl get cm postiz-config -n dev -o jsonpath='{.data.FRAME_ANCESTORS_EXTRA}'` and `kubectl exec deployment/postiz -n dev -- printenv FRAME_ANCESTORS_EXTRA`.
   - Check pod start time vs ConfigMap update time. If `FRAME_ANCESTORS_EXTRA` is missing/stale inside the pod, apply `04-postiz.yml` and run `kubectl rollout restart deployment/postiz -n dev`.
2. **Step 2 — Check HTTP response headers at pod vs ingress**:
   - Inside pod (`kubectl exec deployment/postiz -n dev -- curl -sSI http://127.0.0.1:4200/` and `http://127.0.0.1:5000/`), compare `Content-Security-Policy` and `X-Frame-Options` against external `https://postiz.connexup-dev.net/`.
   - If `127.0.0.1:4200` is correct (`frame-ancestors 'self' https://merchant.connexup-dev.net`, no `X-Frame-Options`) while `127.0.0.1:5000` or external URL differs, check container `nginx` config (`/etc/nginx/nginx.conf`) or Azure Application Gateway ingress rewrite policies.
3. **Step 3 — Check database sync, columns, row values & PostgreSQL role**:
   - Inspect `kubectl logs deployment/postiz -n dev` for `[startup-sync]` errors (`must be owner of table`, `schema sync FAILED`).
   - Run the Section 4.3 `psql` queries to verify both columns, zero indexes, and `non_null_sessions_valid_after = 0`.

### Explicit Stop Conditions

- **STOP immediately** if `[startup-sync]` fails or reports potential data loss — **NEVER** add `--force-reset` or `--accept-data-loss`, and **NEVER** drop tables or columns to force a start.
- **STOP immediately** if Query 3 in Section 4.3 shows unexpected non-NULL `sessionsValidAfter` on existing accounts before any user changed a password — inspect database logs and assess session impact before continuing traffic.
- **STOP immediately** if `/api/public/v1/me` returns `401`/`500` for valid historical API keys or clean single-tab merchant SSO returns `403`/`500` — collect pod logs (`kubectl logs`) and proceed to Rollback (Section 6).

---

## 6. Three Rollback Cases

- **Code rollback anchor (`origin/main`)**: `f937f05e784846a6dda8c9a5baded21742513adc` (prior ACR image `<registry>/app/postiz:<pre-upgrade-tag>` or previous ReplicaSet revision).
- **Candidate / Landing deployed anchor**: `DELIVERY_SHA=7d6b6f94a48f36ca04b979eac3a5a138a2affb1a` / `LANDING_SHA=ec9f056b7145704c06d0dc3a9b47d515de00e58a`.

### Case 1: Rollback BEFORE the Two `User` Columns Are Pushed

*(Applies when ACR pull fails, `initContainers` block, or `prisma-db-push` aborts with exit `1` before altering `"User"`, e.g., insufficient DB role permissions — rehearsal `failure` mode confirmed zero columns added and 100% row preservation.)*

1. Execute a pure code/image rollback:
   ```bash
   kubectl rollout undo deployment/postiz -n dev
   kubectl rollout status deployment/postiz -n dev --timeout=300s
   ```
   *(Or `./k8s/deploy-postiz.sh --image fbrdevacr.azurecr.io/app/postiz:<pre-upgrade-tag> --namespace dev`.)*
2. No database rollback is required (`"User"` was not altered).
3. Optionally revert `FRAME_ANCESTORS_EXTRA` in `04-postiz.yml` (the `f937f05e7848` image ignores it).

### Case 2: Rollback AFTER the Two `User` Columns Are Pushed

*(Applies once `sendInfoEmails` and `sessionsValidAfter` exist on `"User"` in PostgreSQL.)*

- **Data & schema invariant (MANDATORY)**:
  - **Do NOT drop `"sendInfoEmails"` or `"sessionsValidAfter"`** (never execute `ALTER TABLE "User" DROP COLUMN ...` or `prisma db push --accept-data-loss`).
  - Old `f937f05e7848` application code ignores both columns cleanly (`SELECT` queries omit unmapped columns; `INSERT`s receive `"sendInfoEmails" DEFAULT true` and `"sessionsValidAfter" NULL`).
  - While `f937f05e7848` is running, revocation-line enforcement is inert (`sessionsValidAfter` is not checked), and **any `sessionsValidAfter` timestamps already written by `LOCAL` password changes/activations remain preserved in the database** so they resume enforcement upon re-upgrading.
- **Important startup-sync behavior on `f937f05e7848` (empirically verified with Prisma `6.5.0`)**:
  - `f937f05e7848`'s `k8s/Dockerfile` also uses `ENTRYPOINT ["/app/var/docker/entrypoint.sh"]`, which runs `pnpm run prisma-db-push` (without `--accept-data-loss`) against `f937f05e7848`'s `schema.prisma` (which does not list the two new columns).
  - Running a plain `kubectl rollout undo deployment/postiz -n dev` against the already-upgraded database causes `prisma db push` to warn `You are about to drop the column 'sendInfoEmails' on the 'User' table, which still contains N non-null values` (and `sessionsValidAfter` if any non-null rows exist) and exit `1`, **refusing to start the rolled-back `f937f05e7848` pod** (without dropping data).
- **Safe execution paths (choose A when possible; B if immediate `f937f05e7848` code restoration is mandatory):**
  1. **Option A — Fix forward from `ec9f056b7145` (Preferred per Wayfinder 10)**: Keep the database at the `v2.26.4` schema (already in sync) and deploy a forward fix commit on top of `LANDING_SHA=ec9f056b7145704c06d0dc3a9b47d515de00e58a` so `entrypoint.sh` succeeds normally.
  2. **Option B — Restore `f937f05e7848` runtime without dropping columns**:
     - *Either* publish a rollback patch image from `f937f05e7848` keeping only the two additive `User` fields (`sendInfoEmails Boolean @default(true)` and `sessionsValidAfter DateTime?`) in `schema.prisma` so `entrypoint.sh`'s `prisma-db-push` sees `already in sync`,
     - *Or* roll back to the `f937f05e7848` image while temporarily patching `deployment/postiz`'s container `command` to execute the post-sync startup tail of `f937f05e7848:var/docker/entrypoint.sh` directly (skipping `pnpm run prisma-db-push` only; verified from `f937f05e7848:var/docker/entrypoint.sh` lines 40–47 and `f937f05e7848:k8s/Dockerfile` lines 190–191):
       ```bash
       kubectl patch deployment postiz -n dev --type='json' -p='[
         {"op":"replace","path":"/spec/template/spec/containers/0/image","value":"fbrdevacr.azurecr.io/app/postiz:<pre-upgrade-tag>"},
         {"op":"add","path":"/spec/template/spec/containers/0/command","value":["sh","-c","set -eu; cd /app; if [ -n \"${NEXT_PUBLIC_GTM_ID:-}\" ] || [ -f apps/frontend/public/g.js ]; then node apps/frontend/scripts/fetch-gtm.mjs --runtime; fi; node apps/frontend/scripts/fetch-pixels.mjs --runtime; nginx; exec pm2-runtime ecosystem.config.cjs"]}
       ]'
       kubectl rollout status deployment/postiz -n dev --timeout=300s
       ```
       *(Remember to remove the temporary `command` override via `kubectl patch deployment postiz -n dev --type='json' -p='[{"op":"remove","path":"/spec/template/spec/containers/0/command"}]'` when rolling forward again so `ENTRYPOINT ["/app/var/docker/entrypoint.sh"]` resumes.)*

### Case 3: Rollback After a Failed Post-Deploy Verification

1. Do **NOT** immediately wipe or alter the database. Run the Section 5 localization order first:
   - Step 1: ConfigMap / env injection & pod restart (fixes missing `FRAME_ANCESTORS_EXTRA` with zero rollback needed).
   - Step 2: Pod vs ingress header check (identifies nginx / Application Gateway header interference).
   - Step 3: DB schema/row & role checks.
2. If the failure is an unrecoverable application regression after rollout:
   - Follow **Case 2** above (columns have already been pushed; retain both columns and written `sessionsValidAfter` values; never drop columns; prefer Option A fix-forward, or Option B if immediate `f937f05e7848` code rollback is required).
   - Verify health (`GET /api/` `200`, merchant SSO login, `/api/public/v1/me` `200`).
   - Record the affected deployment window (start UTC timestamp, rollback UTC timestamp, and any affected verification items) in [`external-verification.md`](external-verification.md) before re-attempting rollout.
