# Postiz `refs/tags/v2.31.0` Deployment Runbook

**Database-push verdict (Gate 4 rehearsal-proven): `./k8s/publish-and-deploy.sh --deploy` is sufficient for deploying Postiz `refs/tags/v2.31.0` (`fac8de3eda2c79babfba1e962f0e4730479120e7`) with NO extra manual database DDL or migration script.** Provided mandatory pre-deploy prerequisites are met — **(1) full PostgreSQL backup/snapshot taken before rollout, (2) `DATABASE_URL` retains the existing PostgreSQL table-owner role, (3) read-only `k8s/social-comment-preflight.sql` and `prisma migrate diff` preflight run against a target database copy, and (4) zero manual backfills** — container startup (`/app/var/docker/entrypoint.sh`) executes `pnpm run prisma-db-push` (`prisma db push --schema ./libraries/nestjs-libraries/src/database/prisma/schema.prisma`, Prisma `v6.5.0`, zero data-loss flags) before launching `nginx` and `pm2-runtime ecosystem.config.cjs`, adding strictly `"Organization"."autoLinkPreview"` (`boolean NOT NULL DEFAULT false`) and `"Post"."note"` (`text NULL`) while leaving `"BrowserPostOccurrence"."note"` and all 136 tables / existing rows untouched. **Explicit prohibition: NEVER manually backfill `"Organization"."autoLinkPreview"` (must default to `false`), NEVER manually backfill `"Post"."note"` (must remain `NULL`), and NEVER drop those columns or pass `--accept-data-loss` during rollback** (Gate 4 empirically proved the default `658818611` image `entrypoint.sh` exits `1` and refuses to start on BOTH default/`NULL` and populated upgraded copies — see [Section 6, Case 2](#case-2-rollback-after-the-two-columns-are-pushed)).

> [!WARNING]
> **Ref-Ambiguity Warning**
> Always address upstream as `refs/tags/v2.31.0` or commit SHA `fac8de3eda2c79babfba1e962f0e4730479120e7` — NEVER bare `v2.31.0`. Former local branch `refs/heads/v2.31.0` pointed to frozen baseline `658818611` and was renamed to `archive/v2.31.0-frozen-baseline` (`70bc7d74d386623ea779af9944b1172d154654f6`). Never use the recessed natural common ancestor `0b554e684483932d394e703208fe21648e7acd6f`.

---

## 1. Deployment Scope & Current Repository State

| Component | Exact Ref / Anchor | Status at Handoff |
| --- | --- | --- |
| Frozen merchant baseline (rollback point) | `refs/heads/main`, `refs/remotes/origin/main` = `65881861134bee5c27fa083ca3d5f7e568f67709` | **Untouched** locally and on `origin`. |
| Upstream release target | `refs/tags/v2.31.0` (`fac8de3eda2c79babfba1e962f0e4730479120e7`, tag object `12da913ee708b418f63043d4ea5850cded767225`) | Read-only upstream reference (three-way projection base `refs/tags/v2.26.4@2174aebd2a17663f7617c6e84d481e81a67130d0`). |
| Prior Gate 1–6 candidate (`DELIVERY_SHA`, superseded by post-review hardening) | `568a64294f7650c9792c323a90844a7734936260` (parents `658818611` + `fac8de3ed`, tree `182a09c0340fb18965b261242520634b5214c78f`; temporary branches pruned post-landing) | All 6 local gates passed on this baseline; Prisma schema, Temporal workflows (`apps/orchestrator/`), `k8s/`, `var/docker/`, `docker-compose*.yaml`, and `package.json`/`pnpm-lock.yaml` remain byte-identical in `LANDING_SHA`. |
| **Flattened landing (`LANDING_SHA`)** | **`landing/postiz-v2.31.0`** = **`bd306b0c0cdbb8399e800c1b60fc5463403c42ae`** (sole parent `658818611`, tree `655c19ad697005cd42918c9425851ad28f03f63d`, `1783` non-`.scratch/` paths) | Local only — **NOT pushed**. Replaces pre-review `74db2c4bf727883095a73a85d181f620336da185` with post-review security hardening & cleanups; verified with `49/49` Gate 3 + affected suites (`491/491` tests), 3-app `typecheck`, and `lint` (`0` errors) ([landing-proof.md](evidence/14/landing-proof.md)). Local `main` remains at `658818611`. |
| Archived ambiguous branch | `archive/v2.31.0-frozen-baseline` = `70bc7d74d386623ea779af9944b1172d154654f6` | Renamed from local `refs/heads/v2.31.0` (reversible; not deleted). |
| Local candidate image | `postiz-candidate:568a64294f76` (`sha256:c367501bd32ef9cbb9180de70492908c3dc4158e822691b2a2383c373827e547`, `4.53GB`, `linux/arm64`) | Built and smoke-tested locally (`node -v` = `v22.24.0`); **NOT pushed to ACR**. |
| `fbr-env-project` infra manifest | `/Users/chancetio/Desktop/Java/fbr-env-project/azure/dev/kube/resource/app/postiz/04-postiz.yml` (`HEAD=7dbbfa5d272688a1b403e50565eb85f4a4224f84`) | **Strictly read-only during implementation.** Zero ConfigMap keys were added or changed in this round; live cluster `kubectl apply` was NOT executed. |

### Rehearsal Evidence Backing the Opening Verdict

Rehearsed in an isolated `postgres:17-alpine` (`PostgreSQL 17.12`) container ([summary.txt](evidence/13/rehearsal/summary.txt), harness in [rehearsals/13/](rehearsals/13/README.md)) seeded with **73 rows across 27 populated tables** — including `Organization`, `Post`, `User` (6 cohorts), `Integration`, `DirectConversation` (私信会话), `DirectMessage`, `SocialCommentArchive`, `SocialCommentCheckpoint`, `SocialCommentPost`, `SocialComment` (社交评论), `SocialMention` (提及), `SocialMentionResponse`, `AutomationRun`, `BrowserPostOccurrence`, `BrowserProfileBinding`, `BrowserPublicationDelivery`, `BrowserPublishingMerchant`, and `FirstPaymentConversion`:

- **Stage 1 (`Path A` empty DB push)**: Exited `0` in `613ms` ([path-a-push.log](evidence/13/rehearsal/path-a-push.log)).
- **Stage 2 (`Path B` populated upgrade)**: Exited `0` in `165ms` ([first-push.log](evidence/13/rehearsal/first-push.log)). `prisma migrate diff --exit-code` exited `0` (`No difference detected.`, [migrate-diff.log](evidence/13/rehearsal/migrate-diff.log)). Columns expanded `1653 -> 1655` by adding strictly:
  - `"Organization"."autoLinkPreview"` (`boolean`, `is_nullable = NO`, `column_default = false`, no index)
  - `"Post"."note"` (`text`, `is_nullable = YES`, `column_default = NULL`, no index)
  - Zero table/index/constraint/FK drift (`136` tables, `411` indexes, `232` constraints, `99` foreign keys); `Path A` vs `Path B` column and catalog diffs = **`0 bytes`**; pre/post original row SHA-256 (`7735717502a3891b750b93fee83083fa339b6511721fd6af3bbb354976d7f759`) and catalog SHA-256 (`9aa9ed20703a7966692ab24b3f3f75457631733231826b7ab8f470e4dae57f73`) matched identically. `"User"."sessionsValidAfter"` remained untouched across all 6 cohorts; `"BrowserPostOccurrence"."note"` remained untouched.
- **Stage 3 (idempotent second push)**: Exited `0` with `The database is already in sync with the Prisma schema.` ([second-push.log](evidence/13/rehearsal/second-push.log)); row, catalog, and default hashes unchanged.
- **Stage 4 (read-only role abort)**: Booting `var/docker/entrypoint.sh` as non-owner `upgrade_reader` exited `1` with `Error: ERROR: must be owner of table Organization`, logged `[startup-sync] schema sync FAILED with exit 1.`, refused to launch the backend, and left rows identical with `0` partial writes ([failed-startup.log](evidence/13/rehearsal/failed-startup.log)).
- **Stage 5 (entrypoint + compiled backend startup)**: Served `HTTP 200` on `GET /` (`App is running!`) and `GET /public/v1/me` (Acme Retail & Beta Studio) ([http.log](evidence/13/rehearsal/http.log), [startup.log](evidence/13/rehearsal/startup.log)).
- **Dual-path rollback (against `658818611` schema & `entrypoint.sh`)**:
  - **Default/`NULL` copy**: `prisma db push` exited **`1`** warning `You are about to drop the column 'autoLinkPreview' on the 'Organization' table, which still contains 2 non-null values.` (`columns_diff_bytes=0`, [rollback-default-push.log](evidence/13/rehearsal/rollback-default-push.log)); `658818611` `entrypoint.sh` exited **`1`** with `started=false` ([rollback-default-entrypoint.log](evidence/13/rehearsal/rollback-default-entrypoint.log)).
  - **Populated copy (`autoLinkPreview=true` + non-null `Post.note`)**: `prisma db push` exited **`1`** warning about both `autoLinkPreview` (2 non-null values) and `note` (1 non-null value) (`columns_diff_bytes=0`, [rollback-populated-push.log](evidence/13/rehearsal/rollback-populated-push.log)); `658818611` `entrypoint.sh` exited **`1`** with `started=false` ([rollback-populated-entrypoint.log](evidence/13/rehearsal/rollback-populated-entrypoint.log)).

---

## 2. Environment Variables, Read-Only `fbr-env-project` Status & Future Stripe Memo

### 2.1 Intentionally UNSET Production Environment Variables

Only `.env.example` and `docker-compose.yaml` pass-through piping were updated in this release (`#DISALLOW_PLUS=true`, `#DISALLOW_DISPOSABLE_EMAILS=true`, and empty `X_OAUTH_VERSION`/`X_CLIENT_ID`/`X_CLIENT_SECRET`). Do **NOT** configure these variables in production `ConfigMap/postiz-config` or `Secret/postiz-secret` without a separate coordinated change:

| Variable | Intended Production State | Runtime Behavior While Unset | Pre-Condition Before Ever Enabling |
| --- | --- | --- | --- |
| `DISALLOW_PLUS` | **Unset / absent** | `+`-address email registrations are permitted. If later set, evaluated strictly as `=== 'true'` on **new registration only** (`"false"` is falsy; existing `+`-address logins are never blocked). | Decide sign-up policy for `+`-address emails; confirm merchant SSO (`GENERIC`) is unaffected. |
| `DISALLOW_DISPOSABLE_EMAILS` | **Unset / absent** | Disposable email domain checks (`disposable-email-domains-js` + `fakefilter`) are off. When `=== 'true'`, rejects disposable domains/subdomains on new sign-ups only (non-`@` identifiers like `wallet_<pk>` and existing users pass). | Confirm false-positive tolerance for merchant email domains before enabling. |
| `X_OAUTH_VERSION` (and `X_CLIENT_ID`, `X_CLIENT_SECRET`) | **Unset / absent** | X integration stays on **OAuth 1.0a**. Setting `X_OAUTH_VERSION=2` enables optional OAuth 2.0 (`oauth2:` prefix). | Provision X OAuth 2.0 app credentials and plan existing-channel reauthorization (重新授权). |
| `MAIN_URL` | **Unset / absent** | Production marketing-site CORS origin is inactive (local `docker-compose.yaml` keeps `localhost:4007` only). If ever set, per-path CORS allows `MAIN_URL` **strictly on `/public/t`** (trailing-slash normalized, excluded from Copilot CORS and never expanded by `FRAME_ANCESTORS_EXTRA`). | Confirm only `/public/t` requires cross-origin calls from `MAIN_URL`. |
| `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_SIGNING_KEY`, `STRIPE_SIGNING_KEY_CONNECT` | **Unset / absent** | **All Stripe-dependent plan gates are inert**: keyed MCP endpoints (`/mcp`, `/mcp/:id`, `['/sse/:id', '/message/:id']`) and raw API-key calls to `/mcp-oauth*` skip `402` enforcement; `PermissionsService.check()` takes the no-billing branch granting `Sections.AI` and `Sections.AUTO_POST` while keeping `S-V10` no-billing `Sections.ADMIN` exclusion **live** for ordinary `USER` members. | **See Section 2.3 below** — requires prior merchant-entitlement mapping before ever enabling Stripe. |
| `EXTENSION_ID` | **Unset / absent** | Unchanged from prior round (`S-M1` closed `not-applicable`; `apps/extension` excluded from build and `k8s/Dockerfile`). | Separate ticket registering fork-domain allowlists. |

### 2.2 Read-Only `fbr-env-project` Status & Existing `postiz-config` Inventory

- `/Users/chancetio/Desktop/Java/fbr-env-project` (`HEAD=7dbbfa5d272688a1b403e50565eb85f4a4224f84`) was kept **strictly read-only**. No manifest edits, commits, pushes, or `kubectl apply` calls were performed.
- Confirmed non-secret `ConfigMap/postiz-config` (`namespace: dev`) in `azure/dev/kube/resource/app/postiz/04-postiz.yml` contains **zero** keys from Section 2.1 (`DISALLOW_PLUS`, `DISALLOW_DISPOSABLE_EMAILS`, `X_OAUTH_VERSION`, `MAIN_URL`, `STRIPE_*`, `EXTENSION_ID`) and already carries:
  - `FRONTEND_URL: "https://postiz.connexup-dev.net"`
  - `FRAME_ANCESTORS_EXTRA: "https://merchant.connexup-dev.net"` *(read per HTTP request by `apps/frontend/src/proxy.ts` — no image rebuild needed on value change)*
  - `NEXT_PUBLIC_BACKEND_URL: "https://postiz.connexup-dev.net/api"`, `BACKEND_INTERNAL_URL: "http://localhost:3000"`
  - `RUN_CRON: "true"`, `BROWSER_PUBLISHING_DISCOVERY: "true"`, `SAU_GATEWAY_URL: http://publish-task-gateway-web-api:8081`, `IS_GENERAL: "true"`
  - `DIRECT_MESSAGES_ENABLED: "true"`, `DIRECT_MESSAGES_WEBHOOKS_ONLY: "true"`, `DIRECT_MESSAGES_HUMAN_AGENT_ENABLED: "false"`, `DIRECT_MESSAGES_MEDIA_RETENTION_DAYS: "0"`
  - `META_COMMENTS_ENABLED: "false"`, `INSTAGRAM_COMMENT_LIKES_ENABLED: "false"`, `TIKTOK_COMMENTS_ENABLED: "false"`, `TIKTOK_MENTIONS_ENABLED: "false"`, `TIKTOK_COMMENT_TO_MESSAGE_ENABLED: "false"`, `COMMENT_INBOX_ALERTS_ENABLED: "false"`
  - `STORAGE_PROVIDER: "azure"`, `AZURE_CONTAINER: "postiz"`, `AZURE_BASEPATH: "dev"` *(so video clipping stays `503` — see [external-verification.md](external-verification.md#21-conditional-runpod--cloudflare-r2-clipping-leg-s-f-5))*
  - `TEMPORAL_ADDRESS: "temporal:7233"`, `SSO_SERVER_URL: "http://auth-service.dev.svc.cluster.local/auth/code/redeem"`
- **ACR `nodeVersion` caller check**: `k8s/build-app.yaml` injects `--build-arg NODE_VERSION={{.Values.nodeVersion}}` (lines 7 and 23), and no literal `nodeVersion` / `22.24.0` / `22.23.4` appears inside `fbr-env-project/azure/`. Confirm the ACR task caller passes `nodeVersion=22.24.0` **before** running the ACR build (tracked in [external-verification.md](external-verification.md#11-acr-build-task-nodeversion22240-caller-parameter-s-30-1)).

### 2.3 Operational Memo: Consequences of Enabling Stripe in the Future

Merchants are billed through the parent application, not Stripe. If any future deployment sets `STRIPE_SECRET_KEY` or `STRIPE_PUBLISHABLE_KEY`, **three live enforcement gates activate immediately**:

1. **Keyed MCP `402` enforcement (`S-27-3`, incl. post-review bypass hardening)**: `POST/GET` on `/mcp`, `/mcp/:id`, and `['/sse/:id', '/message/:id']` — as well as raw org API keys (non-`pos_`, non-`psh_`) presented as `Authorization: Bearer <apiKey>` on `/mcp-oauth*` — immediately return **`402 No subscription found`** for every organization lacking an active `Subscription` record (OAuth `pos_` access tokens and `psh_` self-hosted relay tokens remain unaffected).
2. **Live `Sections.AI` plan gates (`S-27-4`, `S-27-5`, `S-27-7`)**: `POST /copilot/chat` and `POST /posts/separate-posts` reject unentitled organizations with `SubscriptionException` (`Sections.AI`, preserving `canManageBillingUi`).
3. **Live `Sections.AUTO_POST` plan gate (`S-V6`)**: Organizations without an eligible Stripe subscription fall back to `FREE` (`autoPost: false`), blocking AutoPost create/update/activate (`active: true`; pause `active: false` stays allowed).

**Required prerequisite before ever enabling Stripe**: Ship an explicit entitlement-mapping ticket aligning parent-application merchant plans to `Subscription` records / `Sections.AI` / `Sections.AUTO_POST` / keyed MCP access, and verify billing copy (`canManageBillingUi`) for shared merchant accounts (商户共享账户).

---

## 3. Exact Rollout Order & Expected Logs

### Step 1: Pre-Deploy External Checks & Clean Source Verification

1. Complete the **4 pre-deploy external checks** in [external-verification.md](external-verification.md#1-pre-deploy-external-checks-blocking-rollout-not-blocking-local-code-delivery) (ACR `nodeVersion=22.24.0`, `publish-task-gateway-web-api` contract, TikTok Business `user.insights` approval decision, and read-only `fbr-env-project` ConfigMap confirmation).
2. Verify clean checkout of `landing/postiz-v2.31.0` (product commit **`bd306b0c0cdbb8399e800c1b60fc5463403c42ae`**, sole parent `658818611`, plus `.scratch/` closing docs commit on `HEAD` with `0` non-`.scratch/` diff) and confirm local `refs/heads/main` stays untouched at `65881861134bee5c27fa083ca3d5f7e568f67709` until your team decides to promote `landing/postiz-v2.31.0`:
   ```bash
   cd /Users/chancetio/Desktop/Web/postiz-app
   git rev-parse HEAD HEAD~1 refs/heads/main
   git diff HEAD~1 HEAD -- ':!.scratch'
   git status --short
   ```
   *(Expected: `HEAD~1` = `bd306b0c0cdbb8399e800c1b60fc5463403c42ae` with sole parent `65881861134bee5c27fa083ca3d5f7e568f67709`, `refs/heads/main` = `65881861134bee5c27fa083ca3d5f7e568f67709`, empty non-`.scratch/` diff on `HEAD~1..HEAD`, and empty `git status --short`.)*
3. Record the currently deployed image tag/digest on `dev/postiz` (your Rollback Case 1/2 image target):
   ```bash
   kubectl get deployment postiz -n dev -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
   ```

### Step 2: Mandatory Database Backup, Table-Owner Verification & Copy Preflight

1. **Take a full PostgreSQL backup/snapshot** of the target database before deploying (mandatory per Wayfinder 09/10; verify snapshot restore metadata).
2. **Run `k8s/social-comment-preflight.sql` (read-only)** against the target database (or restored copy) using the runtime `DATABASE_URL` role:
   ```bash
   psql "$DATABASE_URL_READ_CHECK" -X -v ON_ERROR_STOP=1 -f k8s/social-comment-preflight.sql
   ```
   Confirm `current_user` owns (has `owner_privileges = t` for) existing tables (`Organization`, `Post`, `AutomationRun`, `Integration`, `SocialCommentArchive`, `SocialCommentUpload`).
3. **Run `prisma migrate diff` against a restored copy** of the target database using the candidate schema (per `docs/social-comment-deployment-and-recovery.md`):
   ```bash
   npx prisma migrate diff \
     --from-url "$TARGET_COPY_DATABASE_URL" \
     --to-schema-datamodel ./libraries/nestjs-libraries/src/database/prisma/schema.prisma \
     --script
   ```
   **Expected diff**: strictly two additive `ALTER TABLE` statements adding `"Organization"."autoLinkPreview" BOOLEAN NOT NULL DEFAULT false` and `"Post"."note" TEXT` (zero drops, zero renames, zero alterations to `"BrowserPostOccurrence"."note"`, `"DirectConversation"`, `"DirectMessage"`, or `"SocialComment*"`). **Stop immediately if any unexpected diff appears.**
4. Confirm you will perform **NO manual DDL and NO manual backfills** on production.

### Step 3: Build, Publish to ACR & Deploy

Run from a clean checkout of `landing/postiz-v2.31.0` (`74db2c4bf727883095a73a85d181f620336da185`) or `delivery/postiz-v2.31.0` (`568a64294f7650c9792c323a90844a7734936260`):

```bash
cd /Users/chancetio/Desktop/Web/postiz-app
./k8s/publish-and-deploy.sh --deploy
```

*(Alternative when promoting the already locally built candidate image `postiz-candidate:568a64294f76` without running an ACR build: verify `evidence/13/docker-build-provenance.json` matches `568a64294f7650c9792c323a90844a7734936260` / `linux/arm64` — **confirm cluster node architecture matches before promoting!** — and run `./k8s/publish-and-deploy.sh --local postiz-candidate:568a64294f76 --deploy`.)*

**Expected rollout sequence & container logs**:
1. ACR task builds using Node `22.24.0` (`base-tag=node22.24.0-pnpm10.6.1-7807d50e91d2`, `deps-hash=3a4ea4e943ae772b`), pushes `fbrdevacr.azurecr.io/app/postiz:<12-char-sha>` and `:latest`.
2. `deploy-postiz.sh` updates `deployment/postiz` in namespace `dev` (`strategy.type: Recreate`), waits for `initContainers`, and executes `/app/var/docker/entrypoint.sh`:
   - `[startup-sync] cwd=/app command=pnpm run prisma-db-push`
   - `🚀  Your database is now in sync with your Prisma schema.` *(or `The database is already in sync with the Prisma schema.` on restart)*
   - `[startup-sync] database schema is in sync; starting: sh -c nginx && pm2-runtime ecosystem.config.cjs`
   - `App [backend:0] online`, `App [frontend:1] online`, `App [orchestrator:2] online`
   - `Successfully connected to temporal:7233`
   - `Worker connection established to temporal:7233`
   - `Worker state changed { sdkComponent: 'worker', taskQueue: 'main', state: 'RUNNING' }` (plus `x`, `linkedin`, `reddit`, `instagram`, `facebook`)
3. Kubernetes readiness probe (`GET /api` on `:5000`) turns green. *(Note: no `ConfigMap` change is required for this round, so no extra `kubectl rollout restart` is needed.)*

---

## 4. Post-Deploy Verification Commands & Expected Outputs

### 4.1 Rollout Status, Node Runtime Version & Process Health

```bash
kubectl rollout status deployment/postiz -n dev --timeout=300s
kubectl logs deployment/postiz -n dev --tail=250
kubectl exec deployment/postiz -n dev -- node -v
kubectl exec deployment/postiz -n dev -- pm2 jlist | node -e "const p=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(p.map(x=>({name:x.name,status:x.pm2_env.status,restarts:x.pm2_env.restart_time})))"
```

**Expected outputs**:
- `deployment "postiz" successfully rolled out`
- Logs show `[startup-sync] database schema is in sync`, all 3 PM2 apps `online`, and Temporal client/worker connected (`state: 'RUNNING'`).
- `node -v` prints strictly **`v22.24.0`**.
- PM2 shows `backend`, `frontend`, and `orchestrator` all `status: 'online'` with `restarts: 0`.

### 4.2 Backend Health, Historical API Key & Framing Headers (`frame-ancestors`)

```bash
# Backend root health
curl -sS -i https://postiz.connexup-dev.net/api/

# Historical API-key read endpoint
curl -sS -i -H "Authorization: <ORG_API_KEY>" https://postiz.connexup-dev.net/api/public/v1/me

# Framing CSP & absence of X-Frame-Options (incl. /delete-account/<token>)
for path in "/" "/auth/login" "/oauth/authorize" "/delete-account/test-token"; do
  echo "=== $path ==="
  curl -sSI "https://postiz.connexup-dev.net${path}" | grep -iE '^(http/|content-security-policy:|x-frame-options:|location:)'
done

# Confirm removed endpoint returns 404 (S-28-3)
curl -sS -o /dev/null -w "%{http_code}\n" -X POST https://postiz.connexup-dev.net/api/media/save-media
```

**Expected outputs**:
- `GET /api/` -> `200`, body `App is running!`.
- `GET /api/public/v1/me` -> `200`, JSON `{"organization":{"id":"<org-uuid>","name":"<org-name>"},"user":null}`.
- All 4 frontend routes (`/`, `/auth/login`, `/oauth/authorize`, `/delete-account/test-token`) -> `content-security-policy: frame-ancestors 'self' https://merchant.connexup-dev.net` and **`X-Frame-Options` completely absent** (on `/` a `307` redirect to `/analytics` or `200` on `/launches` is expected).
- `POST /api/media/save-media` -> `404` (or `401` if auth runs before routing; never `200`/`201`).

### 4.3 Database Columns, Indexes & Zero-Backfill Check (`psql` Read-Only)

Run strictly read-only `SELECT`s (**never** `UPDATE` or `ALTER`):

```sql
-- 1. Verify exact definitions of the two added columns
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'Organization' AND column_name = 'autoLinkPreview')
    OR (table_name = 'Post' AND column_name = 'note')
  )
ORDER BY table_name, column_name;

-- 2. Verify zero new indexes on those columns
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND (
    (tablename = 'Organization' AND indexdef ILIKE '%autoLinkPreview%')
    OR (tablename = 'Post' AND indexdef ILIKE '%note%')
  );

-- 3. Verify defaults / no-backfill invariant on existing rows
SELECT
  COUNT(*) AS total_orgs,
  COUNT(*) FILTER (WHERE "autoLinkPreview" IS DISTINCT FROM false) AS auto_link_preview_true_count
FROM "Organization";

SELECT
  COUNT(*) AS total_posts,
  COUNT("note") AS non_null_post_notes
FROM "Post";
```

**Expected results**:
1. Query 1 returns strictly 2 rows:
   - `Organization` | `autoLinkPreview` | `boolean` | `NO` | `false`
   - `Post` | `note` | `text` | `YES` | `NULL`
2. Query 2 returns **`0 rows`**.
3. Query 3 immediately after rollout returns `auto_link_preview_true_count = 0` and `non_null_post_notes = 0` (existing rows untouched; new `Post.note` values appear only after subsequent publishes).

### 4.4 Merchant SSO & Parent-Application Iframe Smoke

1. Sign in to `https://merchant.connexup-dev.net` as a test merchant and open the embedded Postiz iframe view.
2. Confirm `/sso` -> `POST /api/auth/sso` opens the existing merchant workspace (商户工作区), channels, direct-message conversations (私信会话), social comments (社交评论), and scheduled posts with zero CSP `frame-ancestors` console errors and zero new session cookies.
3. Confirm Global Settings shows the **Auto Link Preview** toggle defaulting to off (`false`) while the account-deletion entry remains hidden.
4. *(Live `/oauth/authorize` embed + optional `S-28-6` live iframe channel connect are tracked in [external-verification.md](external-verification.md).)*

---

## 5. Failure Localization Order & Stop Conditions

Diagnose failures strictly in this order:

1. **Step 1 — Runtime & Node version**: Run `kubectl exec deployment/postiz -n dev -- node -v` and inspect `kubectl describe pod -l app.kubernetes.io/name=postiz -n dev` (if not `v22.24.0`, the ACR task caller passed the wrong `nodeVersion` argument).
2. **Step 2 — Startup sync & database role/schema**: Inspect `kubectl logs deployment/postiz -n dev` for `[startup-sync]` errors (`must be owner of table Organization`, `data loss`, exit `1`). Run Section 4.3 read-only `psql` queries.
3. **Step 3 — Pod vs ingress headers & PM2/Temporal health**: Compare `curl -sSI http://127.0.0.1:4200/` and `http://127.0.0.1:5000/` inside the pod against `https://postiz.connexup-dev.net/` (isolates container `nginx` vs Azure Application Gateway). Confirm all 3 PM2 apps `online` and Temporal `RUNNING`.
4. **Step 4 — ConfigMap & unset-variable audit**: Confirm `FRAME_ANCESTORS_EXTRA` is injected and `DISALLOW_*`, `X_OAUTH_VERSION`, `MAIN_URL`, `STRIPE_*` remain unset.

### Explicit Stop Conditions

- **STOP immediately** if `[startup-sync]` exits non-zero or warns of potential data loss — **NEVER** add `--accept-data-loss` or `--force-reset`, and **NEVER** drop tables or columns to force a start.
- **STOP immediately** if `node -v` inside the running pod is NOT `v22.24.0`.
- **STOP immediately** if `prisma migrate diff` before deploy reports any change beyond `Organization.autoLinkPreview` and `Post.note`.
- **STOP immediately** if `/api/public/v1/me` fails (`401`/`500`) for a valid historical API key, or if clean merchant SSO returns `403`/`500` — collect logs and proceed to Rollback (Section 6).
- **STOP immediately** if any post-deploy `psql` query reveals unexpected changes to `DirectConversation`, `DirectMessage`, `SocialComment*`, `BrowserPostOccurrence.note`, or `User.sessionsValidAfter`.

---

## 6. Three Rollback Cases

- **Code rollback anchor**: `refs/heads/main` = **`65881861134bee5c27fa083ca3d5f7e568f67709`** (prior deployed ACR image `<registry>/app/postiz:<pre-upgrade-tag>`).
- **Candidate / Landing anchor**: `DELIVERY_SHA=568a64294f7650c9792c323a90844a7734936260` / `LANDING_SHA=74db2c4bf727883095a73a85d181f620336da185` on `refs/heads/landing/postiz-v2.31.0`.

### Case 1: Rollback BEFORE the Two Columns Are Pushed

*(Applies when ACR pull fails, `initContainers` stall, or `prisma-db-push` aborts with exit `1` before altering `"Organization"` / `"Post"`, e.g., insufficient DB role privileges — Gate 4 Stage 4 proved zero partial writes.)*

1. Execute a pure image rollback:
   ```bash
   kubectl rollout undo deployment/postiz -n dev
   kubectl rollout status deployment/postiz -n dev --timeout=300s
   ```
   *(Or `./k8s/deploy-postiz.sh --image fbrdevacr.azurecr.io/app/postiz:<pre-upgrade-tag> --namespace dev`.)*
2. No database rollback is needed (`Organization` and `Post` were untouched).

### Case 2: Rollback AFTER the Two Columns Are Pushed

> [!CAUTION]
> **Gate 4 Empirically Proven Dual-Path Rollback Refusal (`exit 1`)**
> Running `658818611`'s `prisma db push` (without `--accept-data-loss`) against upgraded databases **exited `1` on BOTH paths** with `columns_diff_bytes=0` and **refused to start `658818611`'s `entrypoint.sh` (`started=false`)**:
> - **Default/`NULL` copy** (`autoLinkPreview=false`, `Post.note=NULL`): `push_exit=1`, `entrypoint_exit=1`, `started=false` — Prisma refuses to drop `Organization.autoLinkPreview` because it holds 2 non-null (`false`) values ([rollback-default-push.log](evidence/13/rehearsal/rollback-default-push.log), [rollback-default-entrypoint.log](evidence/13/rehearsal/rollback-default-entrypoint.log)).
> - **Populated copy** (`autoLinkPreview=true`, non-null `Post.note`): `push_exit=1`, `entrypoint_exit=1`, `started=false` — Prisma refuses to drop both `Organization.autoLinkPreview` (2 non-null values) and `Post.note` (1 non-null value) ([rollback-populated-push.log](evidence/13/rehearsal/rollback-populated-push.log), [rollback-populated-entrypoint.log](evidence/13/rehearsal/rollback-populated-entrypoint.log)).
>
> **A plain `kubectl rollout undo deployment/postiz -n dev` WILL FAIL TO BOOT after the columns exist.**

- **Mandatory schema & data invariants**:
  - **NEVER drop `"Organization"."autoLinkPreview"` or `"Post"."note"`**.
  - **NEVER pass `--accept-data-loss` or `--force-reset`**.
  - Old `658818611` application code safely ignores both additive columns (`SELECT` omits unmapped fields; `INSERT` receives `autoLinkPreview DEFAULT false` and `Post.note NULL`), while existing `true` toggles and non-null `Post.note` values stay preserved for re-upgrade.
- **Safe execution paths (prefer Option A; use Option B only when immediate `658818611` runtime restoration is mandatory)**:
  1. **Option A — Fix forward from `LANDING_SHA=74db2c4bf727883095a73a85d181f620336da185` (Preferred)**: Keep the database at the `refs/tags/v2.31.0` schema (already in sync) and roll out a forward fix commit so `entrypoint.sh` succeeds normally with zero overrides. *(Alternatively, build a rollback patch image from `658818611` adding only `Organization.autoLinkPreview Boolean @default(false)` and `Post.note String?` to `schema.prisma` so `prisma-db-push` sees `already in sync`.)*
  2. **Option B — Restore `658818611` image with verified skip-push `command` override**: Verified line-by-line against `658818611:var/docker/entrypoint.sh` (lines 40–47, identical to current `entrypoint.sh`) and `658818611:k8s/Dockerfile` (lines 190–191), run only the post-sync tail (GTM/pixel fetch, `nginx`, `pm2-runtime`) without calling `pnpm run prisma-db-push`:
     ```bash
     kubectl patch deployment postiz -n dev --type='json' -p='[
       {"op":"replace","path":"/spec/template/spec/containers/0/image","value":"fbrdevacr.azurecr.io/app/postiz:<pre-upgrade-tag>"},
       {"op":"add","path":"/spec/template/spec/containers/0/command","value":["sh","-c","set -eu; cd /app; if [ -n \"${NEXT_PUBLIC_GTM_ID:-}\" ] || [ -f apps/frontend/public/g.js ]; then node apps/frontend/scripts/fetch-gtm.mjs --runtime; fi; node apps/frontend/scripts/fetch-pixels.mjs --runtime; nginx; exec pm2-runtime ecosystem.config.cjs"]}
     ]'
     kubectl rollout status deployment/postiz -n dev --timeout=300s
     ```
     **Remove the temporary `command` override** when rolling forward again so `ENTRYPOINT ["/app/var/docker/entrypoint.sh"]` resumes:
     ```bash
     kubectl patch deployment postiz -n dev --type='json' -p='[{"op":"remove","path":"/spec/template/spec/containers/0/command"}]'
     ```

### Case 3: Rollback After a Failed Post-Deploy Verification

1. Do **NOT** alter or wipe the database. Run the Section 5 localization order first (`node -v` -> startup sync/DB role -> pod vs ingress headers & PM2/Temporal -> ConfigMap).
2. If the regression is unrecoverable:
   - Execute **Case 2** above (columns are already pushed; preserve both columns and values; never drop columns; prefer Option A fix-forward, or Option B skip-push override).
   - Verify `GET /api/` `200`, `GET /api/public/v1/me` `200`, and merchant SSO login.
   - Record the affected UTC deployment window and reason in the incident log at the top of [external-verification.md](external-verification.md) before re-attempting rollout.
