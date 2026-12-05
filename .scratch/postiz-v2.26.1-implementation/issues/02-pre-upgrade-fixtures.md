# 02: 留存升级前的旧库与在途任务样本

**What to build:** 维护者可在隔离环境恢复指定 main 的代表性数据，并重现升级前一条排期及其平台状态，供候选版本做同输入比较。

**Blocked by:** None (can start immediately)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核实旧库索引和已有渠道权限在升级时如何变化](../../postiz-v2.26.1-wayfinder/issues/02-upgrade-state.md#answer) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [x] 在 `main@8ee3daf4` 记录完整 SHA、PostgreSQL 版本、代表性表行数、原列与主键摘要、现有索引及日历、媒体、通知的查询结果。使用可隔离重放的合成或脱敏数据。
- [x] 保留可区分组织的旧渠道、YouTube 待选、Meta 旧权限、Azure 成片、草稿、循环排期与通知样本。记录媒体 ID、摘要和引用关系，注明样本来源及覆盖范围。
- [x] 保存睡眠、预下载、已交接、等待平台、待复核等在途场景的历史或可复用既有 fixture，记录 workflow ID、发生次、平台受理次数和已取得的媒体或发布 ID。
- [x] 在隔离环境试恢复并核对样本清单、查询与一条任务的历史状态。记录恢复方式及证据位置，使后续镜像和回放票可使用同一批数据。

## Answer

已完成 `main@8ee3daf4ae7fb671e371169478bb6ecde8410889`（与当前基线 `2.26.1` / `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3` 的 `schema.prisma` 差异为空）的合成脱敏旧库与在途任务样本留存及隔离恢复验证，所有产物位于 `.scratch/postiz-v2.26.1-implementation/rehearsals/02/`：

- **基线与脚本：**
  - `old-schema.prisma`（SHA-256 `0c91a71beecdc78e38ed39c113ef8caa4824853fce77dcac5a1f9ea7fbd78e07`）
  - `seed-old.sql`：多组织（`11111111-...` Acme Retail 与 `22222222-...` Beta Studio）合成数据，覆盖 FB Page、IG via FB、Standalone IG（无 `scopes` 列）、YouTube 待选（`inBetweenSteps = true`）、Mastodon、X、SAU 浏览器渠道、Azure 图片与旁白成片（`cccccccc-0000-4000-8000-000000000002` / `narrated-slides.mp4`）、草稿、循环排期（`intervalInDays = 7` + 延迟评论）、带 `is_ai_generated: true` 的 IG Story、SAU 发生次（`pending` / `publishing` / `unknown` / `needs_review` / `published`）及通知/错误行。
  - `inventory.sql` & `indexes.sql`：记录 PostgreSQL 版本、各表行数、主键与整行/列摘要（凭证仅输出 MD5 摘要）、297 个现有索引（含 v2.26.1 将移除的 10 个旧索引），以及日历、媒体、通知查询结果。
  - `inflight-tasks.json`：记录 5 类在途场景（`sleeping-delayed`、`sau-pre-downloaded`、`sau-handed-off`、`awaiting-platform`、`sau-needs-review`）的 `workflowId`、`occurrence`、`platformSubmissionCount`、已取得媒体/发布 ID 及 `.scratch/postiz-stable-merge-implementation/rehearsals/14/fixtures/` 回放语料映射。
- **隔离恢复与证据（`restore-and-verify.sh`）：**
  - 在独立 Docker 容器 `postiz-t02-pg`（`postgres:17-alpine`，端口 `55432`，`PostgreSQL 17.12`）推送 `old-schema.prisma`、导入 `seed-old.sql`、生成 `pg_dump` 并恢复至全新数据库 `postiz_t02_restore`，退出时自动清理容器与卷。
  - 核对行数（`organizations=2`, `users=3`, `integrations=9`, `media=5`, `posts=14`, `browser_occurrences=5`, `notifications=4`）、10/10 预删索引齐全、以及任务 `post_aaaaaaaa-1111-4111-8111-000000000011`（`ffffffff-0000-4000-8000-000000000011` / `needs_review` / `browserLocked=true`）的历史状态、错误与通知关联。
  - 证据留存于 `.scratch/postiz-v2.26.1-implementation/rehearsals/02/evidence/`（`summary.txt`、`inventory.txt`、`indexes.txt`、`task-state-check.txt`、`pre-upgrade-dump.sql` 等）。
