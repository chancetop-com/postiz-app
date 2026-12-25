# 裁决 Copilot / MCP 工具、计费界面与本地化文档

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: wayfinder-08
Blocked by: 01, 02, 03

## Question

逐项裁决 Copilot / MCP 工具与 Widgets、计费界面、以及本地化/文档机械合并项（含 [建立 v2.27.0–v2.31.0 上游安全修复账本](03-security-fix-ledger.md) 中归属本票的全部安全条目；冲突基线见 [试算完整合并并盘点冲突](01-trial-merge-inventory.md) 与 [盘点冻结基线定制功能与代码落点](02-custom-feature-inventory.md)），涉及：`copilot.controller.ts`、`array.items.limit.ts`、`start.mcp.ts`、`load.tools.service.ts`、`chat/tools/*`、`chat/ui/*`、`chatgpt-app-submission.json`、`billing/*.tsx`、`billing.subscribe.dto.ts`、`payment.provider.interface.ts`、`stripe.service.ts`、`subscription.exception.ts`、`initialize.sentry.next.basic.ts`、`strip.links.ts`、`calendar.context.tsx`、`menu.tsx`、`user.context.tsx`，以及 16 个 `locales/*/translation.json`、`i18n.lock`、`CLAUDE.md` 软链（及 GAdvisory 说明并入 `AGENTS.md`）。

重点核对：`v2.31.0` Copilot 请求体数组上限、MCP 新增 `post.date.tool.ts` / `posts.list.tool.ts` / analytics & posts widgets 与组织隔离/SAU 锁/可选 MCP 非阻断启动的兼容、Billing/Paywall 提示与 Dub 结账上报时机（对照生产未配 Stripe 现状）。纯机械项（16 个 locale 键并集、`i18n.lock`、`CLAUDE.md` 软链保留与文档合并）汇总列表供用户一次确认；所有行为/安全/隐性合并冲突必须按「**现在的行为 / 上游的行为 / 推荐方案与理由**」逐项呈现由用户决定。

## Answer

经 HITL 裁决（Q1–Q10 全部「按推荐」）。覆盖主归本票 **48 个路径**（19 内容冲突 `i18n.lock`/`start.mcp.ts`/2 个工具 + 15 locales、1 类型/软链冲突 `CLAUDE.md`、9 自动合并异于双亲、19 仅上游），安全条目 `S-27-3`、`S-27-4`、`S-27-5`、`S-27-6`、`S-27-7`、`S-31-1`、`S-F-8`（注册与提示词面，数据契约归票 06）、`S-F-11`，以及定制待裁决项 `C14`（Copilot/MCP 工具面收口）；交叉项 `copilotCors` 移除 `MAIN_URL` 已由票 04 定稿不重开、`S-F-7` 门禁链归票 06、`firstLink`/链接预览归票 07、`reconnectSuggested`/`missingFeatures` 真源归票 05、`main.ts` CORS 委托归票 04/09。

### 逐项裁决（Q1–Q10）

1. **Q1 — Copilot 请求体数组上限（`S-31-1`，`main.ts` 落点）**
   - 接纳上游新增 `libraries/helpers/src/utils/array.items.limit.ts`：`MAX_REQUEST_ARRAY_ITEMS = 10_000`、迭代式 `hasMoreArrayItemsThan`（不限深度防栈溢出、仅数数组项、字符串附件不计数）。
   - `apps/backend/src/main.ts` 在既有 `json({ limit: '50mb' })` 包裹之后、raw-body 解析与全局过滤器之前注册 `app.use('/copilot/{*splat}', ...)`，超限返回 **413** `{ message: 'Too many items in the request' }`，且必须排在解析之后（否则 `req.body` 未解析会绕过）。仅限 `/copilot` 路径，不影响定制 raw-body 双路径（`/public/automations`、`/public/direct-messages/tiktok-business`）。`main.ts` 主审归票 09，413 守卫位置由本票定死；CORS 按请求 `trustedOrigins()` 委托沿票 04/09 定稿落地，不得在此改动定制非阻断 `startMcp().catch`、`configureTrustedProxies`、`getCorsOptions()` 与浏览器发布回调启动。

2. **Q2 — AI 套餐门禁三件套（`S-27-4`、`S-27-5`、`S-27-6`、`S-27-7`）**
   - `POST /copilot/chat` 补 `@CheckPolicies([AuthorizationActions.Create, Sections.AI])`，保留定制 `agent()` 的 `GetUserFromRequest`/`RequestContext.user` 透传、双处 503「AI not configured」与既有 `/agent`、`/list`、`/:thread/list` 守卫；`copilotCors()` 移除 `MAIN_URL` 沿票 04 Q1 定稿。
   - `POST /posts/separate-posts` 补同款 AI 守卫并改用 `SeparatePostsDto`（`content @IsString()`、`len @Type(() => Number) @IsInt() @Min(1)`，依赖既有全局 `ValidationPipe({ transform: true })`）；与票 06 Q9 预定一致，不影响浏览器发布渠道（SAU）发帖链路。
   - `SubscriptionExceptionFilter.getErrorMessage()` 补 `Sections.AI` 分支（文案 `AI is not included in your subscription. Please upgrade your subscription to use AI.`），保留同文件 `canManageBillingUi` 定制返回与 `Sections.AUTO_POST` 分支。
   - 未配 `STRIPE_PUBLISHABLE_KEY` 时 `PermissionsService.check` 自动放行，当前部署零行为变化；启用 Stripe 后无 AI 套餐组织在三入口被拒并见升级文案。

3. **Q3 — Keyed MCP 无订阅 402（`S-27-3`）**
   - 按上游原范围接纳：`noSubscription(org) = !!process.env.STRIPE_SECRET_KEY && !org.subscription`，仅在 `/mcp`、`/mcp/:id`、`['/sse/:id', '/message/:id']` 三处 keyed 端点返回 **402** `No subscription found`；不扩 OAuth 资源端点（`/mcp-oauth*`）、不扩 `psh_` 自托管 relay。
   - 插入点对齐定制形态：`/mcp` 用 `resolved.organization`（`resolveMcpAuth` 返回值）、`/mcp/:id` 与 SSE 用 `req.auth`（定制已存 org 对象）；保留 `resolveMcpAuth` 的 OAuth `pos_` actor 解析与 API key 无 actor 口径，402 检查不改鉴权顺序（先验 token、后验订阅）。
   - 当前部署未配 `STRIPE_SECRET_KEY` 时守卫自动失效；未来开启 Stripe，须知无订阅组织经 API key 调 MCP 将被拒（与 `PublicAuthMiddleware` 同口径），实施交接须登记此运维后果。

4. **Q4 — `start.mcp.ts` Widgets 注册、CSP 与显示模式（`S-F-11` 上半）**
   - 接纳上游注册 `ANALYTICS_WIDGET_URI`（`analytics.widget.ts`）与 `POSTS_WIDGET_URI`（`posts.widget.ts`）两个 MCP Apps widget；`frontendOrigin` 进 CSP：analytics 仅 `[frontendOrigin]`，posts 为 `[frontendOrigin, storageOrigin（与前端域不同时）, 'https://imagedelivery.net']`；`imagedelivery.net` 保留，因定制 `IntegrationService` 已以此域作频道图片源，白名单有实据。Azure 模式下 `storageOrigin` 自动取 Azure blob 域名。
   - 接纳 `preferredDisplayMode: 'fullscreen'`（upload/analytics/posts/clipping）与 `withOpenAiMeta` 双注册：`resources` 以普通资源再注册、`_meta.ui` + `_meta["openai/ui"]`（ChatGPT 依此决定全屏），`appResources` 保留供 MCP Apps 扩展通告，Claude OAuth 服务器只留 `appResources`。三台 MCPServer（主、ChatGPT OAuth、Claude OAuth）配置同步。
   - 保留定制 `resolveMcpAuth`/`actorFromActiveMembership` 与各端点 `runWithContext({ auth, actor, relay })` 透传链不动；`frontendOrigin = new URL(process.env.FRONTEND_URL!)` 实施时加 try/catch 守卫回退（避免 env 缺失拖垮整个 MCP 启动，HTTP 主干已由定制非阻断 catch 保护），此为本票对上游写法的唯一实施修正。

5. **Q5 — `chat/tools` UU 两文件嫁接（`integration.schedule.post.ts`、`post.analytics.tool.ts`）**
   - `integration.schedule.post.ts`：保留定制 `actorFrom(context)` 透传 `getIntegrationById(..., actor)` 与 `createPost(..., 'MCP', false, actor)` 的浏览器渠道门禁链（票 05/06）；嫁接上游 `_meta.ui.resourceUri = POSTS_WIDGET_URI` 与输出增补 `integrationName`/`platform`/`integrationPicture`/`publishDate`（`dayjs.utc` 格式 `YYYY-MM-DDTHH:mm:ss`）/`type`/`content`/`attachments`，`previewUrl` 保持不变。
   - `post.analytics.tool.ts`：保留定制共享 `analytics.output.ts`（`analyticsOutputSchema` + `serializeAnalyticsMetric`，两 analytics 工具共用）不回退内联 schema；嫁接上游 `_meta.ui.resourceUri = ANALYTICS_WIDGET_URI` 与并行 `getPostById(inputData.id, organizationId)`（签名经核定制同序）增 `post { publishDate, content, platform, integrationName, previewUrl }`；给共享 schema 的 output 对象增 optional `post` 字段（仅 post 工具填充，integration 工具不填、optional 兼容）。
   - `integration.analytics.tool.ts`（自动合并）：保留共享 schema/序列化重构，仅加 `_meta.ui.resourceUri = ANALYTICS_WIDGET_URI`。

6. **Q6 — MCP 新工具注册、提示词与频道列表增量（`C14` 收口；`S-F-8` 工具面）**
   - `tool.list.ts` 注册 `PostDateTool`（新工具 `post.date.tool.ts`）；`load.tools.service.ts` 系统提示补 `postDateTool` 一行与 `postsListTool` 分页（`total`/`hasMore`/`page+1`、窄窗口优先、汇总代替全量翻页）及 `includeAttachments: true` 复用附件指引，保留定制 `getPostgresStore()` 记忆存储；`posts.list.tool.ts` 分页 50/页与附件投影、`postDateTool` 改期语义按票 06 Q2/Q3/Q4 定稿（经 `CheckBrowserSchedulePolicy('date')` 全门禁、`_meta.ui.resourceUri = POSTS_WIDGET_URI` 由本票落地）。
   - `integration.list.tool.ts`（自动合并）：输出 schema 与结果增 `reconnectSuggested` 布尔及提示，字段真源沿票 05（`missingFeatures`/`reconnectSuggested` 统一称「重新授权」），保留定制 OAuth org 作用域与 `customer` 结构。
   - `integration.connect.tool.ts`（仅上游）：提示词同步票 05 `S-F-4` 定稿（成功回跳带 `added=`、失败带 `failed=<provider>&msg=`、弹窗优先保留 `7a9086891` 多页原地重试）。
   - 至此 `C14` 工具面收口：`copilot.controller.ts`、`start.mcp.ts`、`load.tools.service.ts` 与 `chat/tools/*` 逐项落定；`agent.chat.tsx`/`mastra.service.ts` 的 HTML 转义等定制（D13）不在 145 清单、本次不动。

7. **Q7 — Widgets 沙箱加固、widget 微调与 ChatGPT 提交清单（`S-F-11` 下半）**
   - 接纳上游两 widget（`analytics.widget.ts` 493 行、`posts.widget.ts` 760 行）的安全写法：前端 URL 注入 `JSON.stringify(...).replace(/</g, '\\u003c')`、`web()` 仅放行 `^https?://`、`DOMParser` 仅读 `body.textContent`、CSS 变量正则受控、`postMessage('*')` 仅发 JSON-RPC。`postMessage('*')` 为 MCP 宿主沙箱标准通信，widget 内不持有 `sessionStorage`/cookie，与票 04 零 cookie 原则不冲突；不得改 `innerHTML` 渲染帖子/指标文本。
   - 接纳 `upload.widget.ts`/`clipping.widget.ts` 微调：padding 从 `body` 移到 `#app`（24px，修 ChatGPT 按 body 定框裁切）、clipping widget 去掉 transcribing 步跳过逻辑。
   - 接纳 `chatgpt-app-submission.json` 更新：增 `postDateTool` 标注/理由与改期测试用例、clipping 描述改「媒体库视频」口径（与票 07 `S-F-5` 裁决对齐；clipping 工具/widget 文案的最终口径服从票 07，若 07 改判须回写 `clipping.tool.ts`/`clipping.widget.ts`/本清单三处文案）。
   - `clipping.tool.ts` 的「仅媒体库视频、URL 为 mediaListTool/upload 返回路径」描述与 `clipping.status.tool.ts` 的措辞微调随上游接纳（服务层边界归票 07）。

8. **Q8 — 计费面：Dub 归因时机、`dub` 清洗、`unpaid`（`S-F-11` 计费半）**
   - `stripe.service.ts`（自动合并）：接纳两处 checkout 去掉 `customers.update` metadata 与即时上报，改 `client_reference_id: 'dub_id_' + body.dub`（结账完成/试用开始才记 lead）；`getRenewalDate` 增 `unpaid = status==='past_due' || latest_invoice.status ∈ {open, uncollectible}`，`payment.provider.interface.ts` 基类同步增 `unpaid: false`。保留定制 A20 LeadJourney 首付归因全链：构造注入 `TemporalService`、`paymentSucceeded` 启动 `firstPaymentAttributionWorkflow`（`USE_EXISTING`/`REJECT_DUPLICATE`、`WorkflowExecutionAlreadyStartedError` 吞噬）、移除旧 `trackConversion` 后台直调的定制形态；上游 hunk（checkout/renewal）与定制 hunk（paymentSucceeded/注入）不重叠，实施时须逐行断言队列逻辑不丢。
   - `billing.subscribe.dto.ts`（仅上游）：`dub` 加 `@Transform` 限定 `/^[\w-]{1,100}$/`，不合规清洗为 `undefined`（不阻断结账，防 `client_reference_id` 注入与 Stripe 200 字符上限溢出）。
   - `main.billing.component.tsx`（仅上游，定制无改动整取）：`useRenewal` 类型增 `unpaid`；未付清时取消确认改紧迫文案且确认后 `window.location.reload()`；年转月未用余额转账户信用说明置顶（不退款、退款须先联系支持）；团队成员下线文案改 i18n 键 `billing_team_members_lose_access`；`messages.join(', ')` 改 `' '` 的拼接修正随上游。
   - `first.billing.component.tsx`（自动合并）：上游 FREE 态 `<LogoutComponent isShort={true} />` 与票 04 定稿（`LogoutComponent` 保 `sessionStorage` + `isShort`）一致；定制 `automations→commentAutomations` 变量改名（E11）保留，两 hunk 不重叠。

9. **Q9 — 前端小项打包（`calendar.context.tsx`、`menu.tsx`、`user.context.tsx`、Sentry、`strip.links.ts`）**
   - `calendar.context.tsx`（自动合并）：`Integrations` 接口增 `missingFeatures?: ReconnectFeature[]`，与票 05 字段真源对齐，保留定制 `refreshNeeded`。
   - `menu.tsx`（仅上游）：右键菜单增 ↻「Reconnect for the latest updates」项，仅 `suggestedFeatures('calendar', findIntegration)` 非空时显示，复用票 05 新组件 `reconnect.suggested.tsx` 的 `useReconnectSuggested('calendar')`，属 05 重新授权体系的跟随项。
   - `user.context.tsx`（仅上游）：`UserContext` 增必填 `orgName: string`，与票 04 `/user/self` 返回 `orgName` 对齐（次归 04）。
   - `initialize.sentry.next.basic.ts`（自动合并）：`ignoreErrors` 增 Solana mobile wallet 与注入脚本 `M_ID` 两正则，保留定制 `releaseVersion` 参数与版本注入，合并后断言两边都在。
   - `strip.links.ts`（仅上游）：新增 `firstLink()`（仅 schemeUrl 首链接 + `&amp;` 还原），供票 07 链接预览取首链；`x.provider.ts` 的 `stripLinks` 文章豁免定制不变（归票 06）。

10. **Q10 — 纯机械项（locales / `i18n.lock` / `CLAUDE.md`）**
    - 15 个 UU locale 与 1 个自动合并 `ka_ge`：取双边键并集。上游每文件 +41/-1（约 40 新键：`link_preview_url`、billing 三键、`connect_confirm_*`、`paid_partnership`、`reconnect_*`、`impersonating/impersonated_user/send_deletion_link*`/`deletion_link_*`、`auto_link_preview*`、`sign_in_failed_try_again` 等 + 一行逗号调整，无删键）；定制大增（284–694 行）全保留；`ka_ge` 合并结果须断言双边键都在（其上游增量仅 +2/-1，为唯一自动合并异于双亲的 locale）。
    - `i18n.lock` UU：按 lingo lock 机制对并集后目录重算校验和（不手抄合并），实施阶段跑 `tests/i18n-locales-union.test.ts` 把关全语言键齐备与无歧义。
    - `CLAUDE.md`：保留定制 `120000` 软链 → `AGENTS.md`，删 AU/DU 影子路径；把上游普通文件重写的 GAdvisory 4 条原文（报告/建议一致性、scanner findings 私有分流 `preview/import/promote_scanner_*`、顾问结构惯例、禁公开讨论 embargoed 报告）替换 `AGENTS.md` 现有旧 2 条，`AGENTS.md` 其余定制内容不动。

### 路径归属核对（供实施阶段与票 10 对账）

- **主归 48 路径全部落定**：UU 19（`i18n.lock`、`chat/start.mcp.ts`、`chat/tools/integration.schedule.post.ts`、`chat/tools/post.analytics.tool.ts`、15 locales）、类型冲突 1（`CLAUDE.md`）、自动合并 9（`copilot.controller.ts`、`first.billing.component.tsx`、`calendar.context.tsx`、`chat/load.tools.service.ts`、`chat/tools/integration.analytics.tool.ts`、`chat/tools/integration.list.tool.ts`、`stripe.service.ts`、`initialize.sentry.next.basic.ts`、`locales/ka_ge/translation.json`）、仅上游 19（`subscription.exception.ts`、`main.billing.component.tsx`、`menu/menu.tsx`、`user.context.tsx`、`chatgpt-app-submission.json`、`array.items.limit.ts`、`strip.links.ts`、`clipping.status.tool.ts`、`clipping.tool.ts`、`integration.connect.tool.ts`、`post.date.tool.ts`、`posts.list.tool.ts`、`tool.list.ts`、`ui/analytics.widget.ts`、`ui/clipping.widget.ts`、`ui/posts.widget.ts`、`ui/upload.widget.ts`、`billing.subscribe.dto.ts`、`payment.provider.interface.ts`）。
- **交叉路径**：`main.ts`（413 守卫归本票定落点、CORS 委托归票 04/09、主审归票 09）、`logout.component.tsx`（票 04 定稿）、`posts.controller.ts` 的 `separate-posts` AI 守卫（票 06 Q9 执行、本票 Q2 定稿）、`posts.list.tool.ts` 数据契约（票 06 Q4）、`clipping.tool/widget` 文案（服从票 07）、`strip.links.ts`（票 07）、`reconnect.suggested.tsx`/`calendar.context`（票 05）。
- **安全门禁衔接票 10**：`S-31-1`（离线：计数单测 + 413 中间件测试，含 5000 层嵌套不爆栈）、`S-27-3`（离线：mock `STRIPE_SECRET_KEY` 三端点 402）、`S-27-4/5/7`（需库：策略守卫 + AI 文案与 `canManageBillingUi` 共存）、`S-27-6`（离线 DTO）、`S-F-11`（离线：DTO 清洗 + widget HTML 夹具、Dub 时机属计费回归）、`C14` 回归（`optional-services-copilot`、`session-copilot-headers`、`agents-dev-settings` 三测须全绿）；`S-F-8` 验收归票 06/10，本票只交工具注册面。

