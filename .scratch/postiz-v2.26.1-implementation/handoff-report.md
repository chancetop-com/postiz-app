# Postiz v2.26.1 候选代码交付报告

**最终判定：** **`代码合并完成、本地验收通过、外部验证待补`**

> [!NOTE]
> 本次交付仅包含本地候选代码、可复现的本地回归/安全/镜像/旧库演练证据及双向差异报告；**ACR 镜像推送、Kubernetes 集群部署及生产数据库变更均不在本轮交付范围内，留待另行决定。**

---

## 1. 交付定位与祖先一致性

| 核对项 | 实际值 | 验证方式与结果 |
| --- | --- | --- |
| **交付分支** | `2.26.1` | 本地分支指向最终集成提交与文档同步提交 |
| **确切交付代码 SHA（`F'`）** | `d44e384885ad003731cd08089b62433a6b79a142` | `git diff d44e384885ad003731cd08089b62433a6b79a142 HEAD -- . ':!.scratch'` 返回空（`0` 变更） |
| **交付树对象（`F'^{tree}`）** | `93933f8732fff3be441773d7839167e157622167` | `git show -s --format='%H %P %T' d44e384885ad003731cd08089b62433a6b79a142` |
| **第一父提交（`M` / 定制基线）** | `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3` | 承自升级前定制 `main`（`8ee3daf4ae7fb671e371169478bb6ecde8410889`），`git merge-base --is-ancestor` 均返回 `0` |
| **第二父提交（`U` / 官方 `v2.26.1`）** | `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137` | `git merge-base --is-ancestor` 返回 `0`，保留全部 158 个上游提交历史 |
| **三方内容基线（`B` / 官方 `v2.26.0`）** | `132859f32d854830ce44b509da87409c3ec10a77` | `upstream-197-audit.tsv` 逐路径审计 `B -> U` 197 个路径 |
| **相对定制版差异报告** | [`final-vs-main.md`](final-vs-main.md) / [`final-vs-main-paths.tsv`](final-vs-main-paths.tsv) | `M..F'` 共 **289** 路径（`213 M / 75 A / 1 D`）；`M0..F'` 共 **326** 路径（`200 M / 125 A / 1 D`） |
| **相对官方 `v2.26.1` 差异报告** | [`final-vs-upstream.md`](final-vs-upstream.md) / [`final-vs-upstream-paths.tsv`](final-vs-upstream-paths.tsv) | `U..F'` 共 **1,158** 路径（`939 A / 199 M / 19 D / 1 T`；其中产品源码 252 条） |
| **本地候选镜像来源** | `postiz-v2261:d44e3848` | `ID=sha256:032e0f7c41cef1b862cd2e13067e8484ddb308a143c655355cf12b72cd6df794`，`sourceCommit=d44e384885ad003731cd08089b62433a6b79a142`，`worktreeState=clean` |

---

## 2. 分类验收结果汇总

### 2.1 通过（PASS）

1. **全仓静态检查、完整回归与构建（`F'` 干净检出 `d44e384885ad003731cd08089b62433a6b79a142`，`node v22.22.3` / `pnpm 10.6.1` / `PostgreSQL 17.12`）：**
   - `pnpm install --frozen-lockfile` → exit `0`（`rehearsals/18/evidence/02-pnpm-install.log`）
   - `pnpm typecheck`（frontend + backend + orchestrator）→ exit `0`（`03-typecheck.log`）
   - `pnpm lint` → exit `0`（`0` errors，`699` warnings，`04-lint.log`）
   - `pnpm run prisma-db-push` → exit `0`（`05-prisma-db-push.log`）
   - `NOT_SECURED= pnpm test` → exit `0`：**105/105 测试文件通过；1,155 用例通过、0 失败、25 跳过**（`06-test.log`）
   - `NOT_SECURED= pnpm test:replay` → exit `0`：**16/16** 升级前工作流历史回放通过（bundle `aacbd6e46f33`，`07-test-replay.log`）
   - `pnpm build`（frontend + backend + orchestrator）→ exit `0`（`08-build.log`）
   - `./k8s/tests/cache-layers.test.sh && ./k8s/tests/build-pipeline.test.sh && ./k8s/tests/runtime-contract.test.sh` → exit `0`（`09-k8s-tests.log`）
2. **九项官方安全修复逐项验收（在 `F'` 上重跑实测 `9/9 PASS`）：**
   - 命令：`NOT_SECURED= pnpm exec vitest run tests/security-psa-v2261.test.ts tests/security-psa-v2261-ui.test.tsx` → **2/2 文件、16/16 用例通过**（exit `0`）
   - 配套基线安全回归：`NOT_SECURED= pnpm exec vitest run tests/auth-standard-routes.test.ts tests/oauth-session-roundtrip.test.ts tests/merchant-sso-routes.test.ts tests/azure-message-media.test.ts tests/azure-channel-attachments.test.ts tests/session-org-flow.test.ts` → **6/6 文件、96/96 用例通过**（覆盖 `security-coverage.md` 全部 12 项基线用例，exit `0`）
   - 台账与原始日志：[`verification/17-security/evidence-ledger.md`](verification/17-security/evidence-ledger.md)、[`verification/17-security/raw-test-output.log`](verification/17-security/raw-test-output.log)
   - `PSA-2026-AE19ST` 覆盖边界：Dashboard（`/media/generate-image`）与 MCP（`GenerateImageTool`）共享 `MediaService.generateImage -> SubscriptionService.useCredit -> SubscriptionRepository.reserveCredit` 并通过并发竞争与退款测试；`agent.graph.service.ts` 与 `autopost.service.ts` 为独立生图路径（未调用 `useCredit`），与原清单界定一致。
3. **本地候选镜像构建与旧库启动/重启/阻断演练（`F'` 镜像 `postiz-v2261:d44e3848`）：**
   - `./k8s/build-local.sh --tag postiz-v2261:d44e3848` → exit `0`（`linux/arm64`，`773,164,165` bytes，裁剪后 `@azure/storage-blob`、`@prisma/client`、`prisma@6.5.0` 与引擎均可用）
   - `rehearsals/18/run-rehearsal.sh` → **24/24 检查项全部通过，0 失败**（`rehearsals/18/evidence/18c-summary.txt`）：
     - Ticket 02 旧库样本在 `PostgreSQL 17.12` 同步后，全部旧表行数、主键与原列摘要字节级一致；精确删除 10 个旧索引、新增 5 个旧表索引、新增 2 个可空列（`Integration.scopes`、`Post.automationId`，旧行全 `NULL`）及 3 张自动化表（`Automation`、`AutomationRun`、`AutomationOptOut`），无效索引为 `0`。
     - 验证 `RowExclusiveLock` 下的 DDL 锁等待日志与恢复、日历/媒体/通知查询、`nginx` `/api/` `200`、PM2 3/3 `online`、Temporal `main` worker poller 在线。
     - 验证重启容器后同步幂等及 `/uploads/2025/01/launch.png` SHA-256 一致；验证不可达数据库下 `[startup-sync] schema sync FAILED`（`exit=1`）阻断启动。

### 2.2 失败（FAIL）

- **0 项**（全仓业务回归、9/9 安全验收、工作流回放、镜像构建及 24/24 旧库演练均无失败；外部环境无已知失败）。

### 2.3 本地未验（Skipped locally with explicit reasons）

以下仅包含 `NOT_SECURED= pnpm test` 中因受控外部依赖条件而显式跳过的 **25** 项用例（非产品失败）：

| 测试文件 | 跳过用例数 | 跳过原因 | 补充说明 |
| --- | ---: | --- | --- |
| `tests/browser-publishing-http.test.ts` | 17 | 需 `BROWSER_TRACER_TEMPORAL` 外部 Temporal tracer 环境 | 其余同文件用例在隔离测试库通过；SAU 逻辑另由 `browser-media-schedule.test.ts` 等覆盖 |
| `tests/azure-direct-upload.test.ts` | 6 | 需实连 Azure Storage 容器与 SAS 签名 | 本地以 `azure.storage.ts` / `azure-narrated-slides.test.ts` 等受控测试替身覆盖 |
| `tests/azure-public-api-upload.test.ts` | 1 | 1 GiB 超大文件流式上传用例 | 常规公开 API 上传与组织隔离用例已通过 |
| `tests/browser-notification-workflow.test.ts` | 1 | 需 `BROWSER_TRACER_TEMPORAL` 外部 Temporal tracer 环境 | 其余通知与工作流用例通过，且 `pnpm test:replay` 16/16 通过 |

### 2.4 外部待验（External pending — Ticket 19）

所有需真实父应用、真实浏览器设备、真实第三方 OAuth/云服务及真实 Instagram 发布授权的项目均无可用外部条件，全部如实记为 **`外部待验`**（详见 [`verification/19-external-checklist.md`](verification/19-external-checklist.md)）：

- **真实父应用与浏览器：** 真实父应用商户 SSO（缺真实租户/宿主页/线上 CSP/一次性凭据接口）、Safari 跨站会话与 OAuth 弹窗（缺真实 macOS/iOS Safari 设备环境）。
- **六种渠道真实 OAuth 与重连：** YouTube、LinkedIn、TikTok、Facebook Page、Instagram（Facebook Login）、Instagram Standalone（均缺真实开发者应用凭据与测试账号）。
- **真实云服务与第三方线上接口：** 真实 Azure Blob Storage、SAU Gateway／桌面客户端、RunPod / Transloadit、Stripe / LeadJourney 线上 Webhook 与接收端。
- **Instagram Story AI 标签真实发布核查：** **`0/4` 组**（Facebook Login 图片/视频 Story、Instagram Standalone 图片/视频 Story 及其省略声明对照均缺获准使用的 Meta/IG 测试账号、测试素材与独立观看者账号）。

---

## 3. 全量 21 票一致性与验收台账（`01..21`）

| 票据 | 状态 | 环境与输入 | 期望与实际结果 | 证据位置 |
| --- | --- | --- | --- | --- |
| **01** 集成基线 | `resolved` | `M0`+`U` 三方合并；`pnpm install --lockfile-only` | 干净依赖图、`pnpm typecheck`/`lint`/`test`/`build` 可运行 | [`issues/01-merge-and-run.md`](issues/01-merge-and-run.md) |
| **02** 旧库与在途样本 | `resolved` | `PostgreSQL 17.12` + `old-schema.prisma` + `seed-old.sql` | 留存 `orgs=2, users=3, integrations=9, media=5, posts=14` 与 5 类在途任务 | [`issues/02-pre-upgrade-fixtures.md`](issues/02-pre-upgrade-fixtures.md) |
| **03** 商户 SSO 与恢复 | `resolved` | Node + jsdom；`/auth/sso`、`AuthMiddleware`、`custom.fetch` | 共享账户、`sessionStorage` 标签隔离、`403+reload` 恢复；10 文件/100 用例通过 | [`issues/03-merchant-session-recovery.md`](issues/03-merchant-session-recovery.md) |
| **04** 普通登录/邀请/改密 | `resolved` | Node + jsdom；`AuthController`、`ForgotReturn` | `text/plain` 异常、Redis OAuth 交接、改密链接与自注册关闭；6 文件/125 用例通过 | [`issues/04-login-invite-reset.md`](issues/04-login-invite-reset.md) |
| **05** 渠道弹窗与 YouTube | `resolved` | Node + jsdom；`/channel-relay`、YouTube 零频道/待选旧行 | 六项白名单、弹窗回传、零频道 409 不占名额、重连保留原 ID | [`issues/05-dashboard-channel-reconnect.md`](issues/05-dashboard-channel-reconnect.md) |
| **06** 公开 Connect Link | `resolved` | Node + PG 并发锁；`NoAuthIntegrationsController` | 跨组织归属签发方 `orgA`、`SELECT ... FOR UPDATE` 串行化最后名额 | [`issues/06-public-connect-organization.md`](issues/06-public-connect-organization.md) |
| **07** IG AI 与轮播恢复 | `resolved` | Node + jsdom；IG/Standalone/Story/轮播 | 兼容旧 `is_ai_generated` 与 `pendingData.isAiGenerated`、Standalone 去 `location_id` | [`issues/07-instagram-ai-and-carousel.md`](issues/07-instagram-ai-and-carousel.md) |
| **08** Azure 与 MOV 导入 | `resolved` | Node + jsdom；`UploadFactory`、媒体编辑器 | 移除 Transloadit、Azure 禁用旁白成片、无 RunPod 拦截新 MOV | [`issues/08-azure-media-and-mov.md`](issues/08-azure-media-and-mov.md) |
| **09** 替换排期附件 | `resolved` | Node + Vitest；Public API / MCP / SAU | 保留循环周期与毫秒精度、严格组织隔离、SAU 开传 `412` 重核与加锁拒绝 | [`issues/09-replace-scheduled-attachments.md`](issues/09-replace-scheduled-attachments.md) |
| **10** 已发布重发与复核 | `resolved` | Node + Vitest；`PostsService`、`browser-review` | 解锁成功普通/SAU 帖显式 `schedule`/`now` 重发；`needs_review`/上传中持锁 | [`issues/10-republish-and-review.md`](issues/10-republish-and-review.md) |
| **11** Mastodon 投递 | `resolved` | Node + Vitest；`MastodonProvider` | 非 429 失败重读回退 v1、缺媒体 ID 中文报错、串帖幂等键复用（54 用例通过） | [`issues/11-mastodon-delivery.md`](issues/11-mastodon-delivery.md) |
| **12** 工作流恢复与回执 | `resolved` | Temporal replay + Node；`V101`/`V102`/`V112` | 16/16 历史回放通过；TikTok/YouTube/SAU 终态写回与发生次归并 | [`issues/12-inflight-workflow-receipts.md`](issues/12-inflight-workflow-receipts.md) |
| **13** Meta 权限与自动化 | `resolved` | Node + jsdom；`Automations`、`IntegrationService` | 默认关闭、24h 异步探测不覆写重连、弹窗重连与成员计费隐藏 | [`issues/13-meta-automation.md`](issues/13-meta-automation.md) |
| **14** 组织分析与可选服务 | `resolved` | Node + jsdom；`PlatformAnalytics`、缺失可选服务 | 切换组织立即重拉渠道、固定浅色默认、缺 AI/短链/邮件/计费核心排期正常 | [`issues/14-organization-analytics.md`](issues/14-organization-analytics.md) |
| **15** 首次实付归因 | `resolved` | Node + 本地 `127.0.0.1` 接收端；`POST /stripe` | 首次正额实付发送 `WonClient`；`$0` 试用、续费与未配置跳过（5/5 通过） | [`issues/15-first-payment-attribution.md`](issues/15-first-payment-attribution.md) |
| **16** 双亲提交与差异报告 | `resolved` | `git diff` 审计；`M`、`U`、`B` -> `F'` | 校验双亲祖先，生成 `final-vs-main`（289）、`final-vs-upstream`（1,158）与 197 审计 | [`issues/16-final-merge-and-diffs.md`](issues/16-final-merge-and-diffs.md) |
| **17** 九项安全验收 | `resolved` | `F'` 上重跑 `security-psa-v2261*` + 6 基线套件 | **9/9 PASS**（16/16 PSA + 96/96 基线），记录 `AE19ST` 边界 | [`issues/17-final-security-verification.md`](issues/17-final-security-verification.md) |
| **18** 回归/镜像与旧库演练 | `resolved` | `F'` 干净检出 + `postiz-v2261:d44e3848` + `PG 17.12` | 全量测试 105 文件/1,155 通过、replay 16/16、镜像与 24/24 旧库演练通过 | [`issues/18-final-image-and-old-db.md`](issues/18-final-image-and-old-db.md) |
| **19** 外部实测盘点 | `resolved` | `F'` 外部清单盘点 | 无外部失败；真实父应用/Safari/6 渠道/云服务/`0/4` IG Story 如实记 `外部待验` | [`issues/19-external-verification.md`](issues/19-external-verification.md) |
| **20** 候选交付汇总 | `resolved` | 汇总 `01..21` 证据与 `F'` 一致性 | 给出最终判定：**`代码合并完成、本地验收通过、外部验证待补`** | [`issues/20-candidate-handoff.md`](issues/20-candidate-handoff.md) |
| **21** 统一 `made_with_ai` | `resolved` | Node + jsdom；IG/TikTok DTO/UI/OpenAPI/MCP | 内部设置统一迁移 `made_with_ai`，兼容读旧 `is_ai_generated` 并保持外发契约 | [`issues/21-unify-made-with-ai.md`](issues/21-unify-made-with-ai.md) |
