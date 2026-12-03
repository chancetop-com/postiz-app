# 18: 最终候选完整回归、镜像与旧库演练

**What to build:** 维护者能从同一干净交付修订完成本地回归，并用同一候选镜像验证旧库启动、媒体保留与服务重启。

**Blocked by:** [16 生成最终双亲合并提交与双向差异报告](16-final-merge-and-diffs.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核实旧库索引和已有渠道权限在升级时如何变化](../../postiz-v2.26.1-wayfinder/issues/02-upgrade-state.md#answer) · [验证能同时保留定制与官方版本历史的合并方法](../../postiz-v2.26.1-wayfinder/issues/03-merge-basis.md#answer) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [x] 从最终 SHA 的干净检出在根目录运行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm lint`、连接隔离 PostgreSQL 的 `pnpm test`、`pnpm test:replay` 和 `pnpm build`。记录工具版本、命令、退出码、通过/失败/跳过数及原因。
- [x] 按当前构建约定从仓库根快照构建本地镜像。记录源码 SHA、架构、image ID、构建来源，核对裁剪后 Azure SDK、Prisma CLI、Client 与引擎可用。
- [x] 用这份镜像启动由指定 main 留存的代表性旧库，核对同步前后表行数、主键与原列摘要、索引有效性、DDL 锁与写入等待、日历、媒体和通知查询。解释旧表删 10 建 5 个索引、两个可空字段和三张自动化表与实际结果的对应关系。
- [x] 同一镜像重启后旧媒体可读取且引用有效。确认同步成功后 nginx、前端、API、orchestrator、HTTP 就绪和 worker 消费均可用，在隔离的同步失败场景中应用停止启动。留存日志与镜像标识。

## Answer

已在最终交付代码 SHA **`d44e384885ad003731cd08089b62433a6b79a142`** 的干净检出完成全量本地回归、候选镜像构建及旧库升级/重启/失败阻断演练（所有原始日志与产物留存于 `.scratch/postiz-v2.26.1-implementation/rehearsals/18/evidence/`）。

### 1. 干净检出本地回归（Phase 18a，`wt-18-clean` @ `d44e384885ad003731cd08089b62433a6b79a142`）

- 工具版本：`node v22.22.3`、`pnpm 10.6.1`、隔离 `PostgreSQL 17.12`（`postiz-t18-pg`）
- `pnpm install --frozen-lockfile`：exit `0`（`02-pnpm-install.log`）
- `pnpm typecheck`（frontend + backend + orchestrator）：exit `0`（`03-typecheck.log`）
- `pnpm lint`：exit `0`，`0` errors，`699` warnings（`04-lint.log`）
- `pnpm run prisma-db-push`：exit `0`（`05-prisma-db-push.log`）
- `NOT_SECURED= DATABASE_URL=... TEST_DATABASE_URL=... BROWSER_CHANNEL_TEST_DATABASE_URL=... pnpm test`：exit `0` — **105/105 测试文件通过；1155 通过、0 失败、25 跳过**（跳过原因：`browser-publishing-http.test.ts` 17 项需 `BROWSER_TRACER_TEMPORAL`、`azure-direct-upload.test.ts` 6 项需实连 Azure、`azure-public-api-upload.test.ts` 1 项 1 GiB 大文件用例、`browser-notification-workflow.test.ts` 1 项需 `BROWSER_TRACER_TEMPORAL`）（`06-test.log`）
- `NOT_SECURED= pnpm test:replay`：exit `0`，`16/16` 升级前工作流历史回放通过（bundle `aacbd6e46f33`）（`07-test-replay.log`）
- `pnpm build`（frontend + backend + orchestrator）：exit `0`（`08-build.log`）
- `./k8s/tests/cache-layers.test.sh && ./k8s/tests/build-pipeline.test.sh && ./k8s/tests/runtime-contract.test.sh`：exit `0`（`09-k8s-tests.log`）

### 2. 本地候选镜像（Phase 18b，`wt-18-docker` @ `d44e384885ad003731cd08089b62433a6b79a142`）

- 命令：`./k8s/build-local.sh --tag postiz-v2261:d44e384885ad`（`10-build-local.log`，`BUILD_PROVENANCE.json`）
- 镜像标识：`postiz-v2261:d44e384885ad`、`ID=sha256:032e0f7c41cef1b862cd2e13067e8484ddb308a143c655355cf12b72cd6df794`、`linux/arm64`、`773,164,165` bytes、`sourceCommit=d44e384885ad003731cd08089b62433a6b79a142`、`worktreeState=clean`
- 裁剪后运行时校验：`@azure/storage-blob`（`BlobServiceClient`）、`@prisma/client`（`PrismaClient`）、`prisma@6.5.0`、`libquery_engine-linux-arm64-openssl-3.0.x.so.node` 与 `schema-engine-linux-arm64-openssl-3.0.x`（`173f8d54f8d52e692c7e27e72a88314ec7aeff60`）均可用。

### 3. 旧库升级、重启与失败阻断演练（Phase 18c，`rehearsals/18/run-rehearsal.sh`）

- **24/24 检查项全部通过，0 失败**（`evidence/18c-summary.txt`）：
  - 以 Ticket 02 的 `old-schema.prisma` + `seed-old.sql` 初始化隔离 `PostgreSQL 17.12`，同步前 10 个待删旧索引全部存在。
  - 启动 `postiz-v2261:d44e384885ad` 真实入口（`pnpm run prisma-db-push` -> `nginx` `:5000` + `pm2-runtime`）：在 `Post` 表持有 `RowExclusiveLock` 时日志记录 DDL 锁等待（`still waiting`），随后同步完成。
  - 同步后：全部旧表行数、主键集合及原列摘要（`18c-orig-digests.diff`）字节级一致；旧表精确移除 10 个旧索引（`18c-dropped-indexes.txt`），新增 5 个旧表索引（`Integration_internalId_idx`、`Media_organizationId_createdAt_deletedAt_status_idx`、`Post_organizationId_intervalInDays_idx`、`Post_organizationId_publishDate_state_deletedAt_idx`、`Post_releaseId_idx`），新增 2 个可空字段（`Integration.scopes`、`Post.automationId`，旧行全为 `NULL`）及 3 张自动化表（`Automation`、`AutomationRun`、`AutomationOptOut`），全库无效/未就绪索引数为 `0`。
  - 日历、媒体、通知查询正常（`org-a posts=12 media=3 notifs=2`）；`nginx` `/api/` 返回 `200`；PM2 `backend`/`frontend`/`orchestrator` 3/3 `online`；Temporal `main` 任务队列存在活跃 worker poller。
  - 重启容器后：二次启动同步幂等；`/api/` 返回 `200`；`/uploads/2025/01/launch.png` 在重启前后均返回一致 SHA-256（`6b4ac38d...`）。
  - 隔离失败场景（不可达数据库）：`[startup-sync] schema sync FAILED` 非零退出（`exit=1`），未启动 `nginx` 或 `PM2`。
  - 所有临时演练容器、网络与卷已清理，仅保留候选镜像 `postiz-v2261:d44e384885ad`。
