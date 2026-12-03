# 候选版相对升级前定制版的业务流程变化报告

**升级前定制基线（`M0` / `main`）：** `8ee3daf4ae7fb671e371169478bb6ecde8410889`
**第一父提交（`M` / `2.26.1` 基线）：** `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3`（在 `M0` 之上包含 `b53e19a7` 多行编辑器修复及 wayfinder/实施规格文档）
**三方内容基线（`B` / 官方 `v2.26.0`）：** `132859f32d854830ce44b509da87409c3ec10a77`
**第二父提交（`U` / 官方 `v2.26.1`）：** `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`
**最终双亲合并提交（`F'` / `2.26.1`）：** `d44e384885ad003731cd08089b62433a6b79a142`
**最终树对象（`F'^{tree}`）：** `93933f8732fff3be441773d7839167e157622167`
**候选分支：** `2.26.1`（基于 `F'`）

本报告回答「商户升级前后实际会看到/经历什么变化」。`M..F'` 共 **289** 个差异路径（`213 M / 75 A / 1 D`，见 [`final-vs-main-paths.tsv`](final-vs-main-paths.tsv)）；若从 `M0`（`8ee3daf4`）起算则共 **326** 个差异路径（`200 M / 125 A / 1 D`）。逐路径与官方 `v2.26.1` 的差异及保留理由见 [`final-vs-upstream.md`](final-vs-upstream.md)，`B -> U` 158 个上游提交 / 197 个路径审计见 [`upstream-197-audit.tsv`](upstream-197-audit.tsv)。

---

## 1. 结论

- **既有商户数据与核心定制契约完整保留：** 商户共享账户、多组织标签页 `sessionStorage` 隔离、六项仪表盘渠道、公开 Connect Link 跨组织授权、Azure Blob/SAS 媒体、SAU 桌面浏览器发布与待复核流程、Temporal `V101`/`V102`/`V112` 在途任务均继续可用，无需商户重建账户或重新绑定全部渠道。
- **合并吸收的官方 `v2.26.1` 能力与修复：**
  - 九项官方安全修复（含 `PSA-2026-X4710P` 登录/注册 `text/plain` 错误响应、`PSA-2026-6B4FK5` Redis `providerToken` OAuth 交接、SSRF 防护 `getSsrfSafeFetch`/`ssrfSafeDispatcher`、`webhook.url.validator.ts`、WordPress/Discord/Telegram/公开预览/AI 图片月度额度等）。
  - 评论自动化（默认关闭，支持仅收 Webhook 与完整启用）、平台分析图表（`PlatformAnalytics` / `AnalyticsChart` 保留定制浅色默认）、RunPod 幻灯片处理开关（Azure 下禁用 `image-text-slides`）、Mastodon `v2 -> v1` 媒体上传回退、Stripe 首次正额实付 LeadJourney 归因。
  - 数据库 schema 变更：旧表删除 10 个冗余索引、新增 5 个索引，新增 2 个可空列（`Integration.scopes`、`Post.automationId`）与 3 张表（`Automation`、`AutomationRun`、`AutomationOptOut`）。
- **本轮业务票实施的关键对齐：**
  - **Ticket 21 + 07：** 将 Instagram（Facebook Login / Standalone）与 TikTok（Legacy / Business）的内部 AI 声明设置字段统一迁移为 `made_with_ai`，兼容读取历史 `is_ai_generated` 与在途轮播 `pendingData.isAiGenerated`，并保持外部平台发送字段不变；修正 Standalone 轮播父容器省略 `location_id` 的保护。
  - **Ticket 03 / 04：** 对齐失效组织/失效代入 `403 + reload` 清理与页面恢复；修复 `ForgotReturn` 过期改密链接提交前误设成功状态的提示缺陷。
  - **Ticket 05 / 06：** 保留仪表盘六项入口与 iframe 弹窗回传、零频道 YouTube 提示与历史待选绑定、公开 Connect Link 跨组织绑定与最后名额并发锁。
  - **Ticket 08 / 09 / 10：** Azure 下禁用 `image-text-slides`、Cloudflare 无 RunPod 时编辑器拦截新导入 MOV 并提示允许格式；公共 API/MCP/SAU 替换排期附件保留循环周期与毫秒级时间并在桌面开传前重核清单；允许已确认成功且解锁的普通/SAU 已发布帖通过显式 `schedule`/`now` 再发一次。
  - **Ticket 11 / 12 / 13 / 14 / 15：** Mastodon 缺失媒体 ID 报错统一为「Mastodon 未返回附件 ID，本条内容未发布」并验证串帖回复幂等重试；完成 Temporal 历史回放与在途任务续跑；自动化重连 banner 改为弹窗回传并按角色控制计费提示；`PlatformAnalytics` 切换组织立即重新拉取渠道列表；验证 LeadJourney 首次正额实付回传。

---

## 2. 按商户业务流程的变化与验证证据

| # | 商户流程 | 升级前（`M`） | 候选版（`F`） | 历史数据影响 | 验证票与测试证据 |
| --- | --- | --- | --- | --- | --- |
| 1 | 商户登录、失效组织与代入恢复 | 父应用 SSO 复用共享账户；`sessionStorage` 存 `auth`/`showorg`/`impersonate`；无 `403 + reload` 自动清页逻辑 | `AuthMiddleware` + `refuseStaleSelection` 在 `showorg`/代入失效时返回 `403` + `reload` 头；`custom.fetch.func.ts` 与 `layout.context.tsx` 清理失效 `sessionStorage` 与旧 Cookie 后刷新，保留另一标签页状态 | 既有共享账户、有效组织与另一标签页会话不受影响；不以旧 Cookie 覆盖显式 `showorg` | **Ticket 03**：`tests/merchant-sso-routes.test.ts`、`tests/merchant-sso-entry.test.tsx`、`tests/merchant-sso-http.test.ts`、`tests/impersonation-precedence.test.ts`（`pnpm typecheck` exit 0） |
| 2 | 普通登录、组织邀请与旧改密链接 | 标准登录/OAuth/邀请/20 分钟改密可用；`ForgotReturn` 在 `!reset` 前误设 `setState(true)` | 吸收登录/注册 `text/plain` 异常响应与 Redis `providerToken` OAuth 交接；`ForgotReturn` 仅在成功重置后显示成功状态；关闭公开自注册 | 有效期内旧改密链接、既有账户与有效组织邀请继续可用 | **Ticket 04**：`tests/auth-standard-routes.test.ts`、`tests/session-org-invite.test.tsx`、`tests/password-reset-token.test.ts` |
| 3 | 仪表盘渠道绑定、重连与 YouTube 旧记录 | 六项仪表盘渠道 + iframe `/channel-relay` 弹窗；重连保留原 ID；YouTube 零频道与历史待选绑定逻辑 | 保留六项入口、弹窗回传与重连归属；YouTube 零频道提示建频道/换账号且不占名额；日历移除「继续选择」，未禁用旧绑定可在发帖时选择 | 既有渠道 ID、排期与历史 YouTube 待选绑定保留，不自动删除或改写 | **Ticket 05**：`tests/channel-popup-contract.test.tsx`、`tests/channel-reconnect-refresh.test.ts`、`tests/youtube-empty-and-pending.test.ts` |
| 4 | 公开 Connect Link 跨组织绑定 | 已支持公开 Connect Link 基础流程 | 完善 `stageConnectLinkPages`、`NoAuthIntegrationsController` 与 `IntegrationRepository.createOrUpdateIntegration`，以 `SELECT ... FOR UPDATE` 串行化最后名额，匿名或已登录 Org B 的收件人均归属签发组织 A | 既有渠道与已签发未过期链接按原组织归属处理 | **Ticket 06**：`tests/channel-public-connect-link.test.ts` |
| 5 | Instagram `made_with_ai` 统一、Story 与轮播恢复 | 内部设置字段使用 `is_ai_generated` | 编辑器、DTO、OpenAPI、MCP 与持久化统一迁移为 `made_with_ai`；读取/局部更新/发布兼容 `made_with_ai ?? is_ai_generated`；重存写回 `made_with_ai` 并删旧键；Meta Graph 仍发 `is_ai_generated=true`；Standalone 轮播父容器强制省略 `location_id` | 升级前含 `is_ai_generated` 的草稿、Story 及在途轮播 `pendingData.isAiGenerated` 兼容续跑并按原意发送 | **Ticket 21 & 07**：`tests/instagram-ai-disclosure.test.ts`、`tests/instagram-ai-settings.test.tsx`、`tests/instagram-location.test.ts`、`tests/publish-options-public-api.test.ts`、`tests/tiktok-ai-disclosure.test.ts` |
| 6 | Azure 旧媒体、旁白成片与 MOV 导入 | Azure 读写旧 Blob；Transloadit 处理媒体；`image-text-slides` 静态可用 | 移除 Transloadit，改用 `UploadFactory.processorEnabled()`；Azure 配置下隐藏并拒绝新 `image-text-slides`；Cloudflare 无 RunPod 时拦截新导入 MOV 并提示允许格式，有 RunPod 时可转码 | Azure 旧媒体 Blob 与已生成旁白成片继续可读、可发布；旧渲染任务按盘点结果处理 | **Ticket 08**：`tests/azure-narrated-slides.test.ts`、`tests/editor-mov-import.test.tsx`、`tests/media-editor.test.tsx`、`tests/azure-media-and-mov` 相关套件 |
| 7 | 公共 API / MCP / SAU 替换排期附件 | 替换附件可能丢失循环周期或毫秒精度；SAU 换图缺桌面开传前重核边界 | `PostsService.updateUnpublishedPost` 保留 `intervalInDays` 与毫秒级发布时间；`MediaRepository.getMediaById(id, orgId)` 严格组织隔离；`updateBrowserSettings` 在 `lockEditable` 内更新，SAU 桌面 `task` 检测变化返回 `412` 重核，加锁后拒绝修改 | 既有草稿、循环帖、评论、自动化关联与预下载 SAU 任务原 `browserWorkflowId` 保留 | **Ticket 09**：`tests/replace-scheduled-attachments.test.ts`、`tests/browser-media-schedule.test.ts` |
| 8 | 已发布帖再次排期与 SAU 待复核 | 已发布 SAU 帖在 `schedule`/`now` 下可能被 `republish` 逻辑阻断 | 解锁且已确认成功的普通/SAU 已发布帖可通过显式 `schedule`/`now` 复用原 ID 重发（清除上次 `releaseId`/`releaseURL`），默认 `action='update'` 仅改详情；上传中与 `needs_review` 持锁不重发 | 升级前已发布普通/SAU 帖可显式重发；在途或待复核帖保持锁定 | **Ticket 10**：`tests/published-post-reschedule.test.ts`、`tests/sau-review-and-uncertain-outcome.test.ts` |
| 9 | Mastodon 媒体回退与回复去重 | v2 上传失败回退范围较窄；缺媒体 ID 错误文案不同 | 除 `429` 外任何非 `200/201/202` 状态均重读源文件回退 v1；缺媒体 ID 报错「Mastodon 未返回附件 ID，本条内容未发布」并停止当前条；串帖回复 HTTP 重试复用非空幂等键、上级 ID 与附件 ID | 既有 Mastodon 与自建实例凭证及待发串帖正常延续 | **Ticket 11**：`tests/mastodon-delivery.test.ts`（54 项）、`tests/azure-channel-attachments.test.ts` |
| 10 | Temporal 旧工作流恢复与渠道回执 | V101/V102/V112 工作流与 SAU 发生次 | 保留全部旧工作流队列与载荷契约；补齐 TikTok Business `SEND_TO_USER_INBOX`、YouTube `processingStatus` 与 `postWorkflowV112` 终态写回/SAU 发生次关联 | 升级前休眠、预下载、已交接、等待平台、待复核 5 类在途任务全部按原 `workflowId` 续跑 | **Ticket 12**：`NOT_SECURED= pnpm test:replay`（16/16）、`tests/inflight-workflow-receipts.test.ts`、`tests/azure-youtube-reddit-pinterest.test.ts`、`tests/tiktok-azure-publish.test.ts` |
| 11 | 旧库 Schema 与 Meta 评论自动化 | 无自动化表与 `Integration.scopes`/`Post.automationId`；`Automations` 页无弹窗重连与成员计费区分 | 默认关闭评论自动化；`fillMissingScopes` 仅在完整启用后列表读取时异步探测（24h 去重），重连写回不被慢速探测覆盖；重连走 `openChannelOAuth()`；普通成员隐藏 `/billing` 按钮；Webhook 仅收模式下仍保存 `STOP` 退订 | 旧表删 10 索引、建 5 索引；旧行 `scopes`/`automationId` 起始为 `null`，不改写历史数据 | **Ticket 02 & 13**：`rehearsals/02/restore-and-verify.sh`（Postgres 17.12）、`tests/meta-automation.test.ts` |
| 12 | 组织分析与缺少可选服务时的排期 | 仅旧 `chart-social.tsx`；无新版平台分析切换刷新 | 删除 `chart-social.tsx`，在 `analytics.chart.tsx` 固定 `useCookie('mode', 'light')`；`PlatformAnalytics` 增加 `revalidateOnMount: true` 修复组织切换后渠道列表不刷新；未配 AI/短链/邮件/计费时核心上传与排期照常 | 既有渠道分析数据按当前组织实时读取 | **Ticket 01 & 14**：`tests/surface-theme.test.tsx`、`tests/optional-services-core-flows.test.ts`、`tests/analytics-org-switching.test.ts`、`tests/analytics-surface.test.tsx` |
| 13 | LeadJourney 订阅首次实付归因 | 无自动首次实付归因 | 已配 `LEADJOURNEY_POSTBACK_URL` 与密钥时，普通账户与商户共享账户首次正额实付发送 `WonClient`（邮箱 + 金额，省略币种）；`$0` 试用、已有正额付款后的续费及未配接收端时跳过 | 升级前注册并处于 `$0` 试用的订阅，升级后转首次正额付费时正常触发归因 | **Ticket 15**：`tests/first-payment-attribution.test.ts`（5/5） |

---

## 3. 历史数据与旧库影响摘要

- **Schema 变更（`libraries/nestjs-libraries/src/database/prisma/schema.prisma`）：**
  - 删除 10 个旧索引，新增 5 个索引。
  - `Integration` 新增可空列 `scopes`（`String?`），`Post` 新增可空列 `automationId`（`String?`）；升级后旧行均为 `NULL`，不会阻塞或重写历史记录。
  - 新增 3 张表：`Automation`、`AutomationRun`、`AutomationOptOut`。
- **历史应用数据兼容：**
  - AI 声明历史 `is_ai_generated` 与在途轮播 `pendingData.isAiGenerated` 在读取、局部更新和发布时自动兼容读取，重存后平滑迁移为 `made_with_ai`。
  - 既有 Azure Blob 媒体与旁白成片路径不变；既有多步 YouTube 待选绑定保留原 ID 与名额计数。
  - `rehearsals/02/` 已构建代表性升级前样本库（`organizations=2`, `users=3`, `integrations=9`, `media=5`, `posts=14`, `browser_occurrences=5`, `notifications=4`）供 Ticket 18 在最终候选镜像上执行旧库启动演练。

---

## 4. 待在后续交接票闭环的验证项

本报告对应代码提交 `F'`（`d44e384885ad003731cd08089b62433a6b79a142`）已集齐 Ticket 01–15 & 21 的局部回归与 `pnpm typecheck` 验证；以下整仓/环境级验收按分工在 Ticket 17–20 闭环：

1. **Ticket 17（`17-final-security-verification.md`）：** 在 `F` 上逐项运行九项官方安全修复回归并做全量门槛。
2. **Ticket 18（`18-final-image-and-old-db.md`）：** 使用干净 `F` 快照构建本地候选镜像，并用 Ticket 02 旧库样本启动验证三进程、索引同步与重启可读性。
3. **Ticket 19（`19-external-verification.md`）：** 真实父应用 SSO、Safari 跨站会话/弹窗、六种渠道真实 OAuth 授权/重连，以及 4 组真实 Instagram Story AI 声明发布对照（待外部环境与账号）。
4. **Ticket 20（`20-candidate-handoff.md`）：** 汇总上述证据并给出最终交付结论。
