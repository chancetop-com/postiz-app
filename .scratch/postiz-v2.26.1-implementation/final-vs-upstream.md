# 候选版相对官方 v2.26.1 的差异报告

**最终双亲合并提交（`F'` / `2.26.1`）：** `d44e384885ad003731cd08089b62433a6b79a142`
**最终树对象（`F'^{tree}`）：** `93933f8732fff3be441773d7839167e157622167`
**第一父提交（`M` / 定制基线）：** `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3`（承自 `main` `8ee3daf4ae7fb671e371169478bb6ecde8410889`）
**第二父提交（`U` / 官方 `v2.26.1`）：** `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`
**三方内容基线（`B` / 官方 `v2.26.0`）：** `132859f32d854830ce44b509da87409c3ec10a77`

本报告基于上述固定提交的实际 `git diff` 生成。完整 1,158 条差异路径清单见 [`final-vs-upstream-paths.tsv`](final-vs-upstream-paths.tsv)（`git diff --no-renames --name-status 12e34e52bc0dde0bbdcc0f352c06ed6bee49f137 d44e384885ad003731cd08089b62433a6b79a142`），`B -> U` 158 个上游提交 / 197 个路径逐行审计见 [`upstream-197-audit.tsv`](upstream-197-audit.tsv)。

---

## 1. 度量口径与祖先验证

```bash
git show -s --format='%H %P %T' d44e384885ad003731cd08089b62433a6b79a142
# d44e384885ad003731cd08089b62433a6b79a142 b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3 12e34e52bc0dde0bbdcc0f352c06ed6bee49f137 93933f8732fff3be441773d7839167e157622167

git merge-base --is-ancestor 8ee3daf4ae7fb671e371169478bb6ecde8410889 d44e384885ad003731cd08089b62433a6b79a142
git merge-base --is-ancestor b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3 d44e384885ad003731cd08089b62433a6b79a142
git merge-base --is-ancestor 12e34e52bc0dde0bbdcc0f352c06ed6bee49f137 d44e384885ad003731cd08089b62433a6b79a142
```

| 指标 | 读数 |
| --- | ---: |
| 相对 `v2.26.1`（`U`）总差异路径 | **1,158** |
| 新增（`A`） | 939 |
| 修改（`M`） | 199 |
| 删除（`D`） | 19 |
| 类型变化（`T`：`CLAUDE.md` 符号链接 → 普通文件） | 1 |
| `B -> U` 上游增量提交数 | **158**（全部保留于第二父历史） |
| `B -> U` 上游增量路径数 | **197**（`166 M / 30 A / 1 D`） |
| `B -> U` 路径最终与 `v2.26.1` 逐字相同 | **104**（`103` U-only + `1` 冲突删除 `chart-social.tsx`） |
| `B -> U` 路径保留定制/合并差异 | **93**（`90` 双方改动 + `3` U-only 票内调整） |

按顶层类别统计 `U..F'` 1,158 条路径：

| 类别 | 路径数 | 状态分布 | 说明 |
| --- | ---: | --- | --- |
| 产品源码（`apps/`、`libraries/`、`var/`） | 252 | `190 M / 61 A / 1 D` | 见第 3 节逐域保留理由与验证票 |
| 根构建、依赖与 CI/Infra 配置 | 31 | `18 D / 8 M / 5 A` | 见第 4 节（删除 upstream CI/Jest，保留 pnpm/Vitest/ESLint 9） |
| 文档（`docs/`、`doc/`、`AGENTS.md`、`CONTEXT.md`、`CLAUDE.md`、`README.md`） | 14 | `12 A / 1 T / 1 M` | 见第 4 节 |
| 容器与 K8s 构建脚本（`k8s/`） | 20 | `20 A` | 见第 4 节 |
| 回归与结构测试套件（`tests/`） | 121 | `121 A` | 见第 4 节 |
| 实施审计与过程文件（`.scratch/`） | 720 | `720 A` | 见第 4 节（不进入运行时构建） |
| **合计** | **1,158** | **`939 A / 199 M / 19 D / 1 T`** | 与 [`final-vs-upstream-paths.tsv`](final-vs-upstream-paths.tsv) 逐行一致 |

---

## 2. `B -> U` 上游 197 个路径审计（158 提交）

以 `v2.26.0`（`B`）为内容比较基准，`B -> U` 共有 **197** 个变更路径（完整逐行映射见 [`upstream-197-audit.tsv`](upstream-197-audit.tsv)）：

1. **双方改动且发生冲突（35 个路径）：**
   - **修改/删除冲突（1 个）：** `apps/frontend/src/components/analytics/chart-social.tsx`（上游删除，定制曾修改）→ 采取 `git rm` 与上游一致删除，并在 `analytics.chart.tsx` 固定 `useCookie('mode', 'light')`（Ticket 01 & 14）。因此该路径在 `F` 中与 `U` 相同。
   - **内容冲突（34 个）：**
     - **依赖清单与锁文件（2 个）：** `package.json`（保留定制 `@azure/storage-blob`、`prisma@6.5.0`、Vitest、`eslint@9.39.5`、`@temporalio/testing`、`@sentry/cli`，合入上游 `next@16.4.6`、`eslint-config-next@16.4.6`、`@tiptap/extension-hard-break@3.32.0`，移除 `transloadit`/`@uppy/transloadit` 与 Jest）与 `pnpm-lock.yaml`（通过 `pnpm install --lockfile-only` 干净重建单张锁图，Ticket 01）。
     - **认证与组织会话（5 个）：** `auth.controller.ts`、`auth.middleware.ts`、`auth.service.ts`、`layout.context.tsx`、`proxy.ts`（合并上游 `text/plain` 异常、Redis `providerToken`、`403 + reload` 清理，保留商户 SSO、`sessionStorage` 请求头优先、`showorg` 组织回退与标签页邀请，Tickets 02/03/04/08）。
     - **渠道与公开 Connect Link（5 个）：** `integrations.controller.ts`、`no.auth.integrations.controller.ts`、`continue.integration.tsx`、`integration.repository.ts`、`integration.service.ts`（保留仪表盘弹窗回传、Connect Link 跨组织 `stageConnectLinkPages`、名额并发锁与 `browserPlatformPicture`，合入 `fillMissingScopes`、`updateIntegration`、跨 provider 守卫，Tickets 03/05/06/13）。
     - **发帖、日历、SAU 与工作流（6 个）：** `posts.controller.ts`、`posts.repository.ts`、`posts.service.ts`、`calendar.tsx`、`manage.modal.tsx`、`high.order.provider.tsx`、`apps/orchestrator/src/workflows/index.ts`（保留 SAU `browserOccurrences`/重核锁/已发布显式重发与多行草稿，合并上游 `automationId`/`canAttach`、`curatedError`、日历错误守卫与自动化工作流导出，Tickets 06/07/09/10/12/13）。
     - **媒体、SSRF 与上传（6 个）：** `media.controller.ts`、`media.service.ts`、`new.uploader.tsx`、`uppy.upload.ts`、`bluesky.provider.ts`、`mewe.provider.ts`（保留 Azure 上传分支与媒体校验，合入上游 SSRF 防护并移除 Transloadit，Tickets 05/08/09）。
     - **AI 声明与 Mastodon（5 个）：** `instagram.provider.ts`、`instagram.standalone.provider.ts`、`tiktok.provider.ts`、`tiktok.business.provider.ts`、`mastodon.provider.ts`（Tickets 04/07/11/21：内部设置统一迁移为 `made_with_ai` 并兼容历史 `is_ai_generated`，保留 Meta/TikTok 外部发送契约、Standalone 轮播去地点及 Mastodon `v2 -> v1` 回退与缺媒体 ID 中文提示）。
     - **前端构建/UI 与 Agent（4 个）：** `next.config.js`、`impersonate.tsx`、`checkbox.tsx`、`agent.graph.service.ts`（保留 `transpilePackages`、隐藏 `<SwitchUser />` 注释、Tailwind 3 复选框样式与 `storeMedia`，合入上游 `{billingEnabled && <GrantCredits />}`，Tickets 01/08/09/13）。
2. **双方改动且自动合并（56 个路径）：**
   - 均已逐项核对并在 Ticket 01/07/08/21 完成契约调整：
     - `instagram.collaborators.tsx` & `instagram.dto.ts`（Ticket 21 统一为单一 `made_with_ai` 开关与字段，兼容历史 `is_ai_generated`）。
     - `images.slides.ts` & `upload.factory.ts`（Ticket 08 确认 `UploadFactory.processorEnabled()` 在 Azure 下禁用旁白幻灯片）。
     - `schema.prisma`（`-10 / +5` 索引、`Integration.scopes`、`Post.automationId` 与 3 张自动化表，Ticket 02 已核对）。
     - 其余 51 个路径涵盖后端路由/配置（6）、前端布局/编辑器（8）、Orchestrator/Prisma/Agent/DTO/接口（10）、11 个社交 Provider（11）及 `i18n.lock` + 15 个语言包（16）。
3. **仅上游改动（106 个路径）：**
   - **103 个**在 `F` 中与 `v2.26.1` 逐字一致（自动化后端/工作流/前端多数文件、RunPod `slideshow.processor.interface.ts`、`ssrf.safe.dispatcher.ts`、`webhook.url.validator.ts`、`leadjourney.provider.ts`、`stripe.service.ts` 等）。
   - **3 个**在后续业务票内做了定向定制调整：
     - `apps/frontend/src/components/automations/automations.tsx`（Ticket 13：弹窗重连 `openChannelOAuth()` + 普通成员隐藏 `/billing`）。
     - `apps/frontend/src/components/platform-analytics/analytics.chart.tsx`（Ticket 01/14：固定浅色主题 `useCookie('mode', 'light')`）。
     - `apps/frontend/src/components/platform-analytics/platform.analytics.tsx`（Ticket 14：`useAnalyticsProviders` 增加 `revalidateOnMount: true`）。

---

## 3. 相对 `v2.26.1` 保留的产品源码差异（252 条路径）

`U..F` 在 `apps/`、`libraries/`、`var/` 下共 **252** 个差异路径（`190 M / 61 A / 1 D`）。下表按业务域归类说明每组路径的来源、保留理由与关联验证票（完整逐路径清单见 [`final-vs-upstream-paths.tsv`](final-vs-upstream-paths.tsv)）：

| 业务域 | 来源 | 典型路径（节选） | 保留理由 | 验证票与测试 |
| --- | --- | --- | --- | --- |
| **商户 SSO、标签页会话与邀请/改密** | `M+U` | `auth.controller.ts`、`auth.middleware.ts`、`auth.service.ts`、`sso.service.ts`、`cors.config.ts`、`main.ts`、`users.controller.ts`、`custom.fetch.func.ts`、`custom.fetch.tsx`、`libraries/helpers/src/auth/*`、`forgot-return.tsx`、`login.tsx`、`register.tsx`、`layout.context.tsx`、`impersonate.tsx`、`logout.component.tsx`、`proxy.ts`、`app/(app)/sso/*`、`app/(app)/auth/sso/*` | 商户 iframe SSO 复用共享账户；`sessionStorage` 隔离标签页 `auth`/`showorg`/`impersonate`；`403 + reload` 恢复失效组织与代入；关闭公开自注册；保留旧改密链接与 `ForgotReturn` 错误提示；保留 CORS 头与 ALB 超时 | **Tickets 03, 04**：`merchant-sso-*.test.*`、`impersonation-precedence.test.ts`、`auth-standard-routes.test.ts`、`session-org-invite.test.tsx`、`password-reset-token.test.ts` |
| **仪表盘六项渠道、公开 Connect Link 与 YouTube** | `M+U` | `integrations.controller.ts`、`no.auth.integrations.controller.ts`、`public.integrations.controller.ts`、`integration.repository.ts`、`integration.service.ts`、`integration.manager.ts`、`refresh.integration.service.ts`、`refresh.credential.ts`、`allowed.channels.ts`、`channel.popup.ts`、`channel-relay/page.tsx`、`add.provider.component.tsx`、`connect.link.tsx`、`continue.integration.tsx`、`launches.component.tsx`、`integrations/connect/layout.tsx`、`integrations/social/[provider]/page.tsx` | 六项仪表盘白名单；iframe `/channel-relay` 弹窗回传；公开 Connect Link 浅色主题与跨组织并发名额锁；YouTube 零频道与历史待选绑定兼容；并行刷新赢家复用 | **Tickets 05, 06**：`channel-popup-contract.test.tsx`、`channel-reconnect-refresh.test.ts`、`youtube-empty-and-pending.test.ts`、`channel-public-connect-link.test.ts` |
| **Instagram / TikTok AI 声明与社交渠道发布** | `M+U` | `instagram.provider.ts`、`instagram.standalone.provider.ts`、`ai-disclosure.helper.ts`、`tiktok.provider.ts`、`tiktok.business.provider.ts`、`tiktok.photo.ts`、`mastodon.provider.ts`、`mastodon.custom.provider.ts`、`instagram.dto.ts`、`tiktok.dto.ts`、`instagram.collaborators.tsx`、`tiktok.provider.tsx`、`all.providers.settings.ts`、`rednote.png`、`xiaohongshu.png`、其余各 social provider 适配 | 内部 `made_with_ai` 统一与历史 `is_ai_generated` 兼容；Meta/TikTok 外部平台发送契约；Standalone 轮播去地点；Mastodon `v2 -> v1` 回退、中文缺媒体 ID 提示与串帖幂等重试；小红书静态资源 | **Tickets 07, 11, 21**：`instagram-ai-disclosure.test.ts`、`instagram-ai-settings.test.tsx`、`instagram-location.test.ts`、`tiktok-ai-disclosure.test.ts`、`mastodon-delivery.test.ts` |
| **SAU 桌面浏览器发布、附件替换与已发布重发** | `M+U` | `browser-publishing.controller.ts`、`browser-review.controller.ts`、`browser-upload.controller.ts`、`browser-publishing-callback.ts`、`posts.controller.ts`、`posts.repository.ts`、`posts.service.ts`、`public.post.schemas.ts`、`browser-review.tsx`、`manage.modal.tsx`、`high.order.provider.tsx`、`calendar.tsx`、`calendar.context.tsx`、`post.workflow.v1.1.2.ts`、`workflows/index.ts`、`temporal.module.ts`、`worker.queues.ts`、`integrations.activity.ts`、`post.activity.ts` | SAU 浏览器发帖、待复核与桌面回执；`PUT /public/v1/posts/:id/attachments` 与 MCP 替换附件保留循环周期及开传前 `412` 重核；解锁已发布普通/SAU 帖显式再排期；Temporal `V101`/`V102`/`V112` 在途任务兼容 | **Tickets 09, 10, 12**：`replace-scheduled-attachments.test.ts`、`published-post-reschedule.test.ts`、`sau-review-and-uncertain-outcome.test.ts`、`inflight-workflow-receipts.test.ts`、`pnpm test:replay` |
| **Azure 媒体存储、旁白禁用与 MOV 导入** | `M+U` | `azure.storage.ts`、`azure.upload.ts`、`upload.factory.ts`、`upload.completion.ts`、`use.media.upload.ts`、`uppy.upload.ts`、`new.uploader.tsx`、`media.controller.ts`、`media.service.ts`、`media.repository.ts`、`images.slides.ts`、`video.interface.ts`、`video.manager.ts`、`media-settings.component.tsx`、`new.uploader.tsx`、`multer.stream.engine.ts`、`r2.uploader.ts` | Azure Blob/SAS 存储与旧成片读取；Azure 下隐藏并拒绝 `image-text-slides`；Cloudflare 无 RunPod 时编辑器拦截 MOV 导入；移除 Transloadit | **Ticket 08**：`azure-narrated-slides.test.ts`、`editor-mov-import.test.tsx`、`media-editor.test.tsx` |
| **品牌、浅色默认、自动化弹窗、分析与可选服务** | `M+U` | `logo-postiz.png`、`app/(app)/layout.tsx`、`app/(app)/(preview)/p/[id]/page.tsx`、`automations.tsx`、`analytics.chart.tsx`、`platform.analytics.tsx`、`chart-social.tsx`（`D`）、`top.menu.tsx`、`mode.component.tsx`、`global.settings.tsx`、`copilot.controller.ts`、`empty.provider.ts`、`short-linking/providers/empty.ts`、`checkbox.tsx`、`i18n.lock` + `translation.json`、`var/docker/*` | 定制 Logo 与浅色默认；删除旧 `chart-social.tsx` 并在 `analytics.chart.tsx` 固定浅色；`PlatformAnalytics` 切换组织刷新；自动化弹窗重连与成员计费隐藏；无可选服务降级；Docker/nginx/PM2/entrypoint 运行时 | **Tickets 01, 13, 14**：`surface-theme.test.tsx`、`meta-automation.test.ts`、`optional-services-core-flows.test.ts`、`analytics-org-switching.test.ts`、`analytics-surface.test.tsx` |

---

## 4. 非产品路径差异（906 条路径）

| 类别 | 数量 | 状态 | 内容与保留理由 |
| --- | ---: | --- | --- |
| **根构建、依赖与 CI/Infra** | 31 | `18 D / 8 M / 5 A` | 保留定制工具链（`package.json`、`pnpm-lock.yaml`、`eslint.config.mjs`、`vitest.config.mts`、`.env.example`、`.gitignore`、`Dockerfile.dev`、`Dockerfile.dev.dockerignore`、`.dockerignore`、`docker/*`、`.codegraph/.gitignore`、`i18n.lock`）；删除上游 `.github/workflows/*`、`.github/Dependabot.yml`、`.coderabbit.yaml`、`Jenkins/*`、`.eslintignore`、`jest.config.ts`、`jest.preset.js`、`sonar-project.properties`（本项目使用本地/ACR 构建与 Vitest/ESLint 9）。 |
| **文档** | 14 | `12 A / 1 T / 1 M` | `AGENTS.md`、`CONTEXT.md`、`README.md`、`CLAUDE.md`（符号链接转普通文件）、`docs/`、`doc/`；不参与构建或运行时。 |
| **`k8s/` 容器构建上下文** | 20 | `20 A` | `k8s/` 下 Dockerfile、构建/部署脚本、校验测试与配置；由 Ticket 18 基于最终根源码构建本地候选镜像。 |
| **`tests/` 回归套件** | 121 | `121 A` | 覆盖商户 SSO、邀请、改密、渠道弹窗、Connect Link、AI 声明、Azure/MOV、附件替换、SAU 重发与复核、Mastodon、Temporal 回放/收据、Meta 自动化、组织分析、LeadJourney 归因与 9 项 PSA 安全验证的 Vitest 回归套件。 |
| **`.scratch/` 过程与审计** | 720 | `720 A` | 历次升级的 wayfinder、实施票、rehearsal 脚本与双向差异报告；不进入运行时。 |

---

## 5. 验证索引与后续交接

- **已完成局部回归与类型检查（`F` 树）：** Ticket 01–15 & 21 均已标注 `Status: resolved`，对应 Vitest 套件、`pnpm test:replay`（16/16）及 `pnpm typecheck` 均已通过（各票明细见 `.scratch/postiz-v2.26.1-implementation/issues/`）。
- **交接下游验证（使用同一 `F'` = `d44e384885ad003731cd08089b62433a6b79a142`）：**
  - Ticket 17：九项官方安全修复回归与全仓静态/测试门槛。
  - Ticket 18：干净 `F` 根快照本地镜像构建 + Ticket 02 旧库启动演练。
  - Ticket 19：真实父应用、Safari、渠道 OAuth 与 4 组 Instagram Story AI 声明实测（外部条件待补）。
  - Ticket 20：最终候选交付汇总。
