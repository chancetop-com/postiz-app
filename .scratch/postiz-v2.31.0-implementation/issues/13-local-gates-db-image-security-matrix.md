# 13: Run local Gates 4, 6, and 3 (DB upgrade & dual-path rollback, Node 22.24.0 k8s/image smoke, and 49-row security matrix)

**What to build:** Prove locally (including disposable local Docker containers) under Node `22.24.0` that a populated pre-upgrade database containing direct-message and social-comment tables upgrades cleanly with known rollback behavior, the clean production candidate image actually runs Node `v22.24.0` with passing k8s/ACR contracts and live HTTP/CSP smoke, and all 49 must-pass security rows pass on one single final `DELIVERY_SHA` before landing.

**Blocked by:** 12: Run local Gates 1, 2, and 5 and close disposition-ledger.md on the candidate branch

**Status:** resolved

- [x] Run **Gate 4** locally on disposable PostgreSQL 17 seeded from the baseline `658818611` schema (including direct-message, social-comment/mention, `AutomationRun`, `User.sendInfoEmails`, and `User.sessionsValidAfter` tables/columns):
  - Stage 1 (Path A): empty database `prisma db push` with candidate schema.
  - Stage 2 (Path B): populated baseline upgrade asserting only `Organization.autoLinkPreview boolean NOT NULL DEFAULT false` and `Post.note text NULL` are added with zero other column/index/constraint diff, intact row values, and clean `prisma migrate diff`.
  - Stage 3: idempotent second push reporting already in sync with unchanged row/catalog hashes.
  - Stage 4: read-only role startup aborts with exit `1`, zero partial writes, and no backend launch.
  - Stage 5: entrypoint plus compiled backend startup serving HTTP `200` on `GET /api/` and `GET /api/public/v1/me`.
  - **Dual-path rollback**: push the `658818611` schema against upgraded copies containing (a) all default/`NULL` values and (b) populated `autoLinkPreview=true` and non-null `Post.note`, capturing exact exit codes, warnings, and entrypoint startup behavior to anchor `deployment.md`'s verdict.
- [x] Run **Gate 6** locally under Node `22.24.0`: pass all 5 k8s contract suites (`0` failures), pass the runtime/build-script zero-`22.23.4`-residue scan (excluding historical replay provenance, historical acceptance docs, and `.scratch/`), confirm ADR-0001 `base-tag`/`deps-hash` refresh, build a clean candidate container image, verify `node -v` inside the container prints `v22.24.0`, and pass full boot smoke (entrypoint schema sync, 3 PM2 processes online, Temporal connected, HTTP `200` on `/api/`, `/api/public/v1/me`, `/`, `/auth/login`, `/oauth/authorize` carrying `frame-ancestors` and no `X-Frame-Options`).
- [x] Finalize **Gate 3** in English `security-acceptance-matrix.md` anchored to the single final `DELIVERY_SHA`: verify all **49 must-pass rows** — all 33 new `S-*` entries (`S-27-1`–`S-27-7`, `S-28-1`–`S-28-6`, `S-30-1`–`S-30-5`, `S-31-1`–`S-31-4`, `S-F-1`–`S-F-11`) plus all 16 re-touched `v2.26.4` baseline regressions (`S-C1`, `S-C2`, `S-H1`, `S-M2`, `S-M3`, `S-M4`, `S-M5`, `S-L5`, `S-T1`, `S-T2`, `S-V1`, `S-V3`, `S-V6`, `S-V7`, `S-V8`, `S-V9`) — with `0` failed, `0` skipped, and `0` unexecuted locally (`S-28-6` locally required; `S-F-5` offline required with RunPod/Cloudflare external leg conditionally not-applicable on Azure `503`; `S-M5` local stub required with real Azure bucket leg external; `S-V6` required with test Stripe key enabled). Include the **12-row untouched baseline pointer table** (`S-C3`, `S-C4`, `S-M1`, `S-L1`, `S-L2`, `S-L3`, `S-L4`, `S-L6`, `S-V2`, `S-V4`, `S-V5`, `S-V10`) and raw evidence log pointers on every row.
- [x] If any Gate 4 or Gate 6 fix modifies product code and mints a new candidate SHA, invalidate prior SHA logs, rerun Gate 3 in full, and rerun affected suites from Gates 1, 2, and 5 so all final evidence anchors to one `DELIVERY_SHA`.

## Comments

- **候选提交锚点（唯一未变更）**：`DELIVERY_SHA=568a64294f7650c9792c323a90844a7734936260`（tree `182a09c0340fb18965b261242520634b5214c78f`，parents `65881861134bee5c27fa083ca3d5f7e568f67709` + `fac8de3eda2c79babfba1e962f0e4730479120e7`）；零产品代码修改（`git diff --raw --exit-code 568a64294f7650c9792c323a90844a7734936260 HEAD -- ':(exclude).scratch'` 退出 `0`）。
- **工具链**：Node `v22.24.0`、`pnpm 10.6.1`；本地一次性 PostgreSQL `17.12`、Redis `7`、Elasticsearch `7.17.27`、Temporal `1.28.1` 均已验证完毕并立即销毁，未触及任何预存容器。
- **Gate 4（`rehearsals/13/` · `evidence/13/rehearsal/summary.txt`）— PASS**：
  - 73 行合成基线数据覆盖 27 张表（含 `DirectConversation`/`DirectMessage`/`SocialCommentArchive`/`SocialCommentCheckpoint`/`SocialCommentPost`/`SocialComment`/`SocialMention`/`SocialMentionResponse`/`AutomationRun` 及 6 个 `User` 队列）。
  - Stage 1（Path A）空库 `prisma db push` exit `0`；Stage 2（Path B）存量升级 exit `0`、`prisma migrate diff --exit-code` exit `0`（`No difference detected.`）、`tests/schema-upgrade-contract.test.ts` `18/18`；仅新增 2 列（`Organization.autoLinkPreview boolean NOT NULL DEFAULT false`、`Post.note text NULL`），列数 `1653 → 1655`，表/索引/约束/外键 `136/411/232/99` 无变更，Path A 与 Path B 差异 `0 bytes`，行/目录 SHA-256 前后一致。
  - Stage 3 幂等二次 push 输出 `The database is already in sync with the Prisma schema.` 且哈希零变化。
  - Stage 4 只读角色 `upgrade_reader` 启动 exit `1`、`schema sync FAILED`、无后端拉起、0 写入。
  - Stage 5 `entrypoint.sh` + 编译后后端返回 `200`（`GET /` `App is running!`、`GET /public/v1/me` Acme Retail 与 Beta Studio）。
  - **双路径回滚**：(a) 全默认/`NULL` 副本与 (b) `autoLinkPreview=true` + 非空 `Post.note` 副本执行 `658818611` schema `db push`（无 `--accept-data-loss`）均 **exit `1` 拒绝**（因 `Organization.autoLinkPreview` 含 2 个非空值；路径 (b) 另含 `Post.note` 1 个非空值），`columns_diff_bytes=0` 数据未丢，旧 `entrypoint.sh` **均 exit `1` 拒绝启动后端**（`started=false`）——为 `deployment.md` 锚定回滚禁止默认重启并禁用 `--accept-data-loss` 的实证结论。
- **Gate 6（`evidence/13/k8s/*` · `evidence/13/docker-*`）— PASS**：
  - 5 套 k8s 契约全绿：`runtime-contract` `42/42`、`cache-layers` `61/61`、`build-pipeline` `213/213`、`docker-context` pass、`acr-task` pass。
  - `22.23.4` 零残留扫描 `0` 命中（排除历史回放 provenance、历史验收文档及 `.scratch/`）。
  - ADR-0001 缓存键已刷新：`base-tag=node22.24.0-pnpm10.6.1-7807d50e91d2`、`deps-hash=3a4ea4e943ae772b`（对比 `v2.26.4`：`node22.23.4-pnpm10.6.1-aa2212d1bf7b` / `eb19e8695f22339a`）。
  - 干净独立候选镜像 `postiz-candidate:568a64294f76`（`sha256:c367501bd32ef9cbb9180de70492908c3dc4158e822691b2a2383c373827e547`）容器内 `node -v` 实测 **`v22.24.0`**。
  - 完整启动冒烟（基于 `pre.dump` 恢复的 `smoke13` + Redis + ES + Temporal）：`entrypoint.sh` 完成升级同步，3/3 PM2 进程（`backend`/`frontend`/`orchestrator`）`online`，Temporal client & worker 连接成功，`GET /api/`、`GET /api/public/v1/me`（Acme Retail/Beta Studio）均 `200`，`/`、`/auth/login`、`/oauth/authorize`、`/delete-account/test-token` 均 `200` 且返回 `Content-Security-Policy: frame-ancestors 'self' https://merchant.connexup-dev.net`、无 `X-Frame-Options`。
- **Gate 3（`security-acceptance-matrix.md`）— PASS（本地门禁层 `49/49`）**：
  - 33 项新增 `S-*` + 16 项再触及 `v2.26.4` 回归 = **`49/49` 本地通过**（`0` 失败、`0` 跳过、`0` 未执行），另附 **12 项未触及基线指针表**。
  - 本票新增实跑 DB/HTTP/配置证据（`evidence/13/security/`）：`session-revocation-db` `7/7`、`oauth-org-permissions` `6/6`、`users-email-lookup` `5/5`、`public-scheduling-db` `1/1`、`merchant-oauth-delegation` `3/3`、`third-party-function-gate` `4/4`、`connect-link-page-batch` `13/13`、`s-v8-compose.log`、`s-30-5-disposable-imports.log`。
  - 复用 `evidence/12/` 同 SHA 离线/浏览器证据（含 `tests/security/run-release.sh`：`v2262=0` `16/16`、`legacy=0` `16/16`、`browser=0` `6/6` 与 `s-h1-next-start.log`）。
  - 外部腿（不阻塞代码交付，仅门禁“安全已解决”声明）已交叉登记于矩阵第 6 节，待 Ticket 14 写入 `external-verification.md`。
