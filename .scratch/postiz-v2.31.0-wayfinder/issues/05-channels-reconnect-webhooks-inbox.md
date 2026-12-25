# 裁决渠道授权、重新授权提示、Webhook 与私信/评论兼容

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: wayfinder-05
Blocked by: 01, 02, 03

## Question

逐项裁决渠道授权、重新授权提示、Webhook、自动化及与私信/评论管理交叉表面的冲突（含 [建立 v2.27.0–v2.31.0 上游安全修复账本](03-security-fix-ledger.md) 中归属本票的全部安全条目；冲突基线见 [试算完整合并并盘点冲突](01-trial-merge-inventory.md) 与 [盘点冻结基线定制功能与代码落点](02-custom-feature-inventory.md)），涉及：`integrations.controller.ts`、`no.auth.integrations.controller.ts`、`public.integrations.controller.ts`、`public.controller.ts`、`webhooks.controller/service/repository`、`integration.service.ts`、`integration.missing.scopes.ts`、`connect.integration.dto.ts`、`continue.integration.tsx`、`reconnect.suggested.tsx`、`connect.link.tsx`、`automations.tsx`、`platform.analytics.tsx`、`launches.component.tsx`、`calendar.tsx` 等。

重点核对：`v2.28.0` webhook / 渠道连接归属与绑定校验、Connect Link 失败回跳 URL 校验、上游 `reconnectSuggested` 与定制「重新授权」及私信/评论 scope 探测语义、`continue.integration.tsx` 居中回执与部分失败重试 UI、`automations.tsx` 大幅改动与「评论触发自动化 / 私信自动化」的关系、仅开放 5 个可添加渠道入口与多页选择/组织额度锁的兼容等。

**HITL 规则**：使用 `grilling` + `domain-modeling`；每处行为/安全/隐性合并冲突必须以「**现在的行为 / 上游的行为 / 推荐方案与理由**」呈现由用户决定，不得静默拍板。

## Answer

经 HITL 裁决（第 1 轮初稿因未对齐票 04 结论被用户退回重问；重排后第 1 轮 Q1–Q6 用户全部「按推荐」），沿用 [裁决身份登录、会话、删号链接与组织权限](04-identity-session-deletion-org.md#answer) 两条铁律：① 坚守「标签页 `sessionStorage` + 请求头代替 `cookie`」，不引入任何新鉴权/绑定 cookie；② 主动补修本仓现有安全缺陷。覆盖主归本票 15 个路径（8 内容冲突 + 1 自动合并异于双亲 + 6 仅上游）与 4 项安全条目（`S-28-1`、`S-28-6`、`S-F-4`、`S-F-6`），另新挖出并补修 3 处本仓现有缺陷。

### 前置边界（核实无冲突，原样保留）

- `apps/backend/src/api/routes/public.controller.ts` 在 `refs/tags/v2.26.4..refs/tags/v2.31.0` 中**零改动** `/public/automations/:platform` 及**私信会话**/**社交评论**入站 Webhook；其上游增量分属票 04（删号链）与票 07（`getPreview` 链接预览卡片）。
- 仅开放 5 个可添加**渠道**入口（`apps/frontend/src/components/launches/allowed.channels.ts`、`add.provider.component.tsx`，`B2`）与多页选择批处理/组织额度锁（`page-selection.ts`，`A7`）不在上游 145 路径内，完整保留。
- 前端纯 UI 偏好 `useCookie`（`collapseMenu`/`mode`/`calendar-display`/`commentChannelsCollapsed`）不涉鉴权，保持不动。

### 逐项裁决（Q1–Q6）

1. **Q1 — `S-28-6` 渠道连接跨浏览器确认：零 cookie 方案**
   - **不采纳**上游 `connectBrowser()` 第三方 `connect` cookie（`auth.middleware.ts` 不新增，遵票 04）。改用与本仓 `oauth-state-token` 同构的请求头方案：`GET /integrations/social/:p`（仪表盘）与 `POST /integrations/public/connect/:token`（Connect Link 落地页）每次服务端新签 `makeSecureId(32)`，以响应头 `connect-browser-token` 下发，并作为 `browser` 字段并入 `ConnectLinkRepository`、与 `state` 同 TTL（绝不信任客户端预置值）。Public API `/public/v1/social/:p` 与 `enterprise.controller.ts` 照上游**不签发** `browser`，回调时强制确认。
   - `apps/backend/src/cors.config.ts` 的 `allowedHeaders` 与 `exposedHeaders` 同步加入 `connect-browser-token`（与票 04/09 的 `cors.config.ts` 单一真源一并落地）。
   - 前端：`libraries/helpers/src/utils/custom.fetch.func.ts` 收到 `connect-browser-token` 即写入当前标签页 `sessionStorage['connect_browser_token']`，调用 `POST /integrations/social-connect/:p` 时自动带同名请求头；`apps/frontend/src/components/launches/channel.popup.ts` 的 `CHANNEL_SESSION_KEYS` 加入 `connect_browser_token`，由 `/channel-relay` 经 URL `#hash` 拷入弹窗 `sessionStorage`（`openChannelOAuth(url, preservePage)` 同源空白弹窗同样拷贝）。效果：同标签页、Connect Link 落地页、Web3/CustomFields/Extension、**商户** iframe + `/channel-relay` 弹窗（禁第三方 cookie 也可）均免确认；跨浏览器、邀请链接（`invite=true`）、Public API/Enterprise 裸链、移动 WebView 跳系统浏览器则弹 428。
   - 后端顺序硬约束：`no.auth.integrations.controller.ts` **先只读校验** `browser` 与 `body.confirmed`（排在 `claimConnectAuthorization()` 与 `beginCallback()` 之前、且在 `link.redirectUrl` 错误包装 `catch` 之外），不匹配且未确认时抛 `428 { confirm: { platform, workspace } }`，不消耗 state、不吞 `{ confirm }` 载荷；通过后再消费 state。`connect.integration.dto.ts` 增 `confirmed?: boolean`（`@IsBoolean() @IsOptional()`）。
   - **取消**上游 `!process.env.NOT_SECURED` 跳过：零 cookie 方案在本地 HTTP 同样生效，`S-28-6` 由「外部待验」**降级为本地/需库可实测**（真机 iframe 冒烟仅作可选）。
   - UI：`connect.link.tsx` 保留定制浅色主题与自定义 `<Logo />`，仅增 `export const Row`；`continue.integration.tsx` 的 428 确认页套用定制 `<ConnectionScreen>`，确认后照常走 `isChannelPopup()` 通知 opener 并关闭。

2. **Q2 — `S-F-4` 失败回跳 `redirectUrl` 与 `continue.integration.tsx` 回执体验**
   - 分级校验 `redirectUrl`：公开 Connect Link（`createConnectLink`）与 `enterprise.controller.ts` 严格走 `connectLinkRedirectHost()`（无 `#` 的 `http(s):`）；仪表盘 `GET /integrations/social/:p?redirectUrl=...` 仅允许无 `#` 的 `http(s):` **或精确等于** `postiz://integrations`（兼容 `add.provider.component.tsx` 移动端 WebView，对齐票 04 `S-28-5` 精确白名单口径），拒绝 `javascript:`、`data:`、其他 scheme 与带 `#` 的 URL。
   - 后端合入 `NotEnoughScopes(message, returnURL?)` 与 `NotEnoughScopesFilter` 透传 `returnURL`；所有 OAuth 分支补 `!body.code` 提前拦截（取消/拒绝授权）；前端合入 X 取消参数 `denied`（含 OAuth 2.0 `state`/`code`）映射。
   - **现有缺陷补修**：`no.auth.integrations.controller.ts` `extensionRefreshCookies` 追加 `'purpose' in payload || 'type' in payload` 拒签（与票 04 `modifySubscription` 同口径）。
   - 回跳格式：带合法 `returnURL` 的 OAuth 失败/取消统一采用上游 `failed=<provider>&msg=<reason>`，错误屏停留 3 秒后 `<Redirect>`（与 MCP `integration.connect.tool.ts` 描述一致）；`isChannelPopup()` 弹窗模式优先通知 opener 并关闭，绝不外跳。
   - 保留定制 `7a9086891`：仪表盘无 `returnURL` 的两步多页选择，全败原地显示 `twoStepError` 可重选、部分失败居中保留 `batchReceipt` 点 Done 才离开、保留 `break-words`；仅 `publicSelection && twoStepState.returnURL` 失败或点 Back 取消时按 `failed=<provider>&msg=...` 回跳。

3. **Q3 — `reconnectSuggested` / `missingFeatures` 体系、术语与 iframe 弹窗适配**
   - 采纳基础设施：`ProviderFeature`/`ProviderFeaturePage`、`getGrantedScopes()` 新回退（扣除 `features` 声明的新增 scope）、`missingFeatures()`/`reconnectSuggested()`、`/integrations/list` 返回 `missingFeatures`、Public API 与 MCP `integration.list.tool.ts` 返回 `reconnectSuggested`、`calendar.context.tsx` `missingFeatures?`、`launches.component.tsx` 琥珀色 `↻`；自然跳过**浏览器发布渠道**与 `disabled`/`refreshNeeded`/`inBetweenSteps`，与**私信会话**/**社交评论**各自的能力探测（`reconnect.channel.tsx` 含 `purpose=social-comments`）分层并存。
   - **术语（domain-modeling）**：上游 `Reconnect suggested` 对应 `GLOSSARY.md` 的「**重新授权**」（补齐新增权限、渠道行不变、既有私信/评论数据保留），与失活修复 `refreshNeeded` 及「**解绑（渠道）**」严格区分；中文文案与文档统一称「重新授权」。术语已存在于 `GLOSSARY.md`，无需新增词条。
   - 采纳 `reconnect.suggested.tsx` 抽取与 `automations.tsx` 瘦身（上游 `-97` 行仅抽出 `ReconnectBanner`，维持 `E11` 仅**评论触发自动化**、一期不实施**私信自动化**），但 `reconnect.suggested.tsx` `useReconnect()` 改为 `openChannelOAuth(url)` + 弹窗拦截 toast（不用裸 `window.location.href`），保留 `automations.tsx` 的 `subscribeToChannelUpdates`。
   - **现有缺陷补修**：`apps/frontend/src/components/platform-analytics/render.analytics.tsx` 空态 `refreshChannel()` 的裸 `window.location.href = url` 同样改为 `openChannelOAuth(url)`（修复商户 iframe 白屏）；`platform.analytics.tsx` 补 `subscribeToChannelUpdates(() => mutate())`。
   - 保留 `1af0ed203` 共享 `<Channels />`：`platform.analytics.tsx` 不退回上游内联侧栏；在 `apps/frontend/src/components/ui/channels.tsx` 新增可选的「建议重新授权」徽标/点击回调 prop，**仅**由分析页传入 `suggestedFeatures('analytics', ch)`，私信/评论页侧栏不受影响。
   - 交接 [裁决发帖排程、Temporal v1.1.3 工作流与社交渠道 Provider](06-publishing-workflow-v113-providers.md)：哪些 Provider 声明 `features`（上游仅 Reddit `history`、TikTok Business `user.insights`），以及 TikTok Business `user.insights` 进必选 `scopes` 会触发 `HEAD` `checkScopes()` 强校验（App 未获批将阻断新连接）的取舍，由票 06 定稿。

4. **Q4 — `calendar.tsx` 角标与 `post.note` 蓝标、`findReconnectMigration` 文案**
   - `calendar.tsx` 完整保留**浏览器发布渠道**状态与交互（`publishing`/`needsReview`/`prepared`/`BrowserReviewForm`），合入 `ERROR`/`PUBLISHED` 角标 `z-[16]` 与 `post.note` 右上蓝色 `i` 徽标（悬浮显示 `post.note`，有 `suggestedFeatures('calendar', channel)` 时追加提示并可点开重新授权弹窗）；`Post.note` 与 `BrowserPostOccurrence.note` 分属不同表，写入策略归票 06/09。
   - `integration.service.ts:findReconnectMigration()` 拆分 `!existing` 与目标不匹配，采纳精准提示 ``Please connect the same account (@${existing.profile}) that needs to be refreshed``（仅当前**商户工作区**内查询）；完整保留 `purpose=social-comments` 跳过 `MIGRATE_PROVIDERS`、`A4`–`A7` 授权/多页/组织额度锁，以及连接后 `socialComments?.connected` / `checkDirectMessages` 钩子。

5. **Q5 — `S-28-1` Webhook 归属校验 + 现有跨租户缺陷补修**
   - 合入上游：`WebhooksRepository.getWebhook(orgId, id)`（`organizationId` + `deletedAt: null`）、`WebhooksService.updateWebhook()` 不存在即 `404 Webhook not found`、`PUT /webhooks/` 改调 `updateWebhook`。
   - **现有缺陷补修（跨租户 IDOR）**：创建与更新前校验 `body.integrations` 去重后的全部 `integration.id` 均属于当前 `orgId` 且未软删，否则拒绝（400/404）——堵死 `GET /webhooks/` 回显他人工作区渠道 `name`/`picture`。
   - **现有缺陷补修（`POST` 覆盖）**：`POST /webhooks/` 创建时忽略外部 `body.id`，由服务端生成 `uuidv4()`；仅 `PUT` 可更新已存在记录。
   - `POST /webhooks/send` 已有登录鉴权 + `OnlyURL` + `getSsrfSafeDispatcher()`，维持现状。外仓继续核对 `publish-task-gateway-web-api` 不依赖 `PUT /webhooks/` 隐式新建。

6. **Q6 — `S-F-6` Telegram 共享队列与 `TelegramPairingRepository` 嫁接**
   - 将上游 `/^\/connect(?:@\w+)? (\w+)$/` 正则与共享队列缓存（`telegramPair:<word>` `NX`、`telegramPairMessage:<word>:<chatId>` 存取与消费后删除）**嫁接进** `libraries/nestjs-libraries/src/database/prisma/integrations/telegram-pairing.repository.ts`，不在 `telegram.provider.ts` 裸写 `ioRedis`；完整保留 `HEAD` 一次性 `pending`/`claim`（绑定 `callbackState` 防重放）、`getBotLinks` 与脱敏 `no match` 日志（不打印他人消息原文）。
   - 与票 06 边界：本票定死 `S-F-6` 配对安全与仓储契约；`telegram.provider.ts` 其余发帖改动由票 06 核对，不得覆盖本契约。

### 路径归属核对（供实施阶段与票 10 对账）

- **主归 15 路径全部落定**：`integrations.controller.ts`（Q1/Q2/Q3）、`no.auth.integrations.controller.ts`（Q1/Q2）、`integration.service.ts`（Q1/Q3/Q4）、`automations.tsx`（Q3）、`calendar.tsx`（Q4）、`connect.link.tsx`（Q1）、`continue.integration.tsx`（Q1/Q2）、`platform.analytics.tsx`（Q3）、`launches.component.tsx`（Q3）、`webhooks.controller.ts`/`webhooks.repository.ts`/`webhooks.service.ts`（Q5）、`reconnect.suggested.tsx`（Q3）、`connect.integration.dto.ts`（Q1）、`integration.missing.scopes.ts`（Q2）。
- **连带定制文件**：`connect.link.repository.ts`、`cors.config.ts`、`custom.fetch.func.ts`、`channel.popup.ts`、`channel-relay/page.tsx`（Q1）；`enterprise.controller.ts`（Q2）；`channels.tsx`、`render.analytics.tsx`（Q3）；`telegram-pairing.repository.ts`（Q6）。
- **交叉路径**：`public.integrations.controller.ts`（`reconnectSuggested` 归本票 Q3；`getPostsPage`/`PUT /posts/:id/date` 归票 06）、`social.abstract.ts`/`social.integrations.interface.ts`/`tiktok.business.provider.ts`/`telegram.provider.ts`（接口与 `NotEnoughScopes.returnURL` 归本票，其余归票 06）、`integration.list.tool.ts`/`integration.connect.tool.ts`（描述同步本票，主审票 08）、`auth.middleware.ts`（不新增 `connectBrowser`，遵票 04）。
- **安全门禁衔接票 10**：`S-28-1`（含 IDOR/`POST` 覆盖补修，需库）、`S-28-6`（零 cookie 方案，**本地/需库可实测**，不再列外部待验）、`S-F-4`（含仪表盘/Enterprise 补洞与 `postiz://integrations` 白名单，离线）、`S-F-6`（离线，mock bot + Redis 并发）；外仓只读核对仍保留 `publish-task-gateway-web-api` 的 `redirectUrl` 格式与 `PUT /webhooks/` 依赖。
