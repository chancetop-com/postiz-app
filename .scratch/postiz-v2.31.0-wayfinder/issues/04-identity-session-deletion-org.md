# 裁决身份登录、会话、删号链接与组织权限

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: wayfinder-04
Blocked by: 01, 02, 03

## Question

逐项裁决身份、会话、账号删除与组织权限表面的上游安全修复、新特性及冲突（含 [建立 v2.27.0–v2.31.0 上游安全修复账本](03-security-fix-ledger.md) 中归属本票的全部安全条目；冲突基线见 [试算完整合并并盘点冲突](01-trial-merge-inventory.md) 与 [盘点冻结基线定制功能与代码落点](02-custom-feature-inventory.md)），涉及：`auth.middleware.ts`、`auth.service.ts`、`auth.controller.ts`、`users.controller/service/repository`、`organization.service/repository`、`wallet.provider.ts`、`apple/github/google/oauth.provider.tsx`、`register.tsx`、`logout.component.tsx`、`impersonate.tsx`、`proxy.ts`、`delete-account/[token]/page.tsx`、`delete-account.link.tsx`、`delete-account.component.tsx`、`libraries/helpers/src/auth/auth.service.ts`、一次性邮箱与 `+` 号注册开关等。

重点核对与定制模型的冲突：24h 免登录删号链接对「商户共享账户」的影响、tab-scoped SSO / 代入会话与双凭据拒绝规则、`SELF_REGISTRATION_ENABLED=false` 与新注册校验、`bad activation code` 4xx、钱包登录 state 与 OAuth 防双击对 iframe 渠道 relay 的影响、`impersonate` 认证方式展示等。

**HITL 规则**：使用 `grilling` + `domain-modeling`；每处行为/安全/隐性合并冲突必须以「**现在的行为 / 上游的行为 / 推荐方案与理由**」呈现由用户决定，不得静默拍板。

## Answer

本票经两轮 HITL 裁决达成一致，核心原则为：① **坚守「标签页 `sessionStorage` + 请求头代替 `cookie`」原则**，绝不因合入上游引入新 cookie 依赖；② **主动补修本仓现有代码的安全漏洞、遗留 cookie 缺口与隐藏缺陷**。全部 22 个主归路径、11 项安全账本条目（`S-27-1`、`S-28-4`、`S-28-5`、`S-30-2`、`S-30-3`、`S-30-4`、`S-31-2`、`S-31-3`、`S-31-4`、`S-F-3`、`S-F-9`）、连带文件 `apps/backend/src/cors.config.ts` 及 10 项 `v2.26.4` 基线回归保护定稿如下：

### 逐项裁决（Q1–Q9）

1. **Q1 — 历史 Cookie 兜底 CSRF、`MAIN_URL` CORS 收紧与 `connect` Cookie 边界（`S-27-1`、`S-28-4`）**：
   - 采纳 **1A**：保留只写 `sessionStorage`、不新写会话 cookie 的原则及历史旧 cookie 只读兜底（兼容 `hasLegacySession` 与既有契约测试）。在 `apps/backend/src/services/auth/auth.middleware.ts` 保留 `resolveRequestSessionAuth`（header 优先 + 跨用户双凭据 403 清旧 cookie）、`verifySessionJWT`、`sessionsValidAfter`、`refuseStaleSelection` 与首个可用 membership 兜底，新增 `if (!req.headers.auth && req.cookies?.auth && crossSiteWrite(req))` 返回 `403 { msg: 'Cross-site request refused' }`（不发 `logout` 头）——零干扰 `sessionStorage` 请求头流量，同时堵死历史旧 cookie 跨站写入。
   - 保留 `apps/backend/src/cors.config.ts` 作为单一真源（保留全部 `sessionStorage` 定制 `allowedHeaders`/`exposedHeaders` 与兼容测试的 `getCorsOptions()`），提供按请求路径的 CORS 委托给 `apps/backend/src/main.ts`（配合票 09 落地），使用 `trustedOrigins(path)`：仅 `/public/t` 放行 `MAIN_URL`，对 `FRONTEND_URL` 与 `MAIN_URL` 统一去尾部斜杠归一化，**不**把 `FRAME_ANCESTORS_EXTRA` 加入 `trustedOrigins`；`apps/backend/src/api/routes/copilot.controller.ts` 的 `copilotCors()` 移除 `MAIN_URL`。
   - **现有代码补修**：`auth.middleware.ts:76,80,148` 统一补 `req.cookies?.` 可选链；`libraries/helpers/src/auth/auth.service.ts` `verifySessionJWT` 追加 `'type' in payload` 拒签。
   - **无新 cookie 边界**：`auth.middleware.ts` **不引入**上游 `connectBrowser` 第三方 `connect` cookie，`S-28-6` 交由 [裁决渠道授权、重新授权提示、Webhook 与私信/评论兼容](05-channels-reconnect-webhooks-inbox.md) 按 `sessionStorage` + 请求头原则评估替代方案。

2. **Q2 — 保留上游公开删号链接能力（`S-F-3`，全量加固 + 暂不开放 UI 入口 + `sessionStorage` 改造）与现有删号代码补修**：
   - **保留公开删号能力、按本仓密码重置链接口径加固（Q2.1）**：
     - 完整保留上游公开删号链接能力（`POST /user/impersonate/send-deletion-link`、`POST /public/delete-account-link`、`POST /public/delete-account-link/delete`、`/delete-account/[token]` 页面、`delete-account.link.tsx`、`deletion-link.dto.ts`），当前仅隐藏 UI 入口暂不开放，未来需要时可直接放开。
     - **TTL 设为 20 分钟**（对齐本仓 `signPasswordResetToken` 现有标准，不采纳上游 24 小时），邮件正文写明 20 分钟有效期并对 `user.email` 做 HTML 实体转义。
     - **独立 HMAC 域分离 + 版本绑定**：新增派生密钥 `postiz:user-auth:v1:delete-account`（`HS256`、`issuer: 'postiz'`、`audience: 'delete-account'`、`purpose: 'delete-account'`），绑定 `user.sessionsValidAfter` 版本（改密、重激活或删号即作废，天然一次性消费）。
     - **限流 + 移除过期预言机**：`POST /public/delete-account-link` 与 `POST /public/delete-account-link/delete` 均挂 `ThrottlerRealIpGuard`（`30 次 / 小时 / IP`）；**移除 `ignoreExpiration: true`**，过期、伪造或对应账号已删的令牌统一返回 `{ deleted: false, valid: false }`（不再查 `isAccountDeleted` 暴露删号状态）；合法未过期令牌在确认页按上游展示 `email`/`providerName`/`hasSubscription`/`hasAdditionalMembers`。
   - **`sessionStorage` 适配与商户共享账户硬拦截（Q2.2）**：
     - `POST /user/impersonate/send-deletion-link` 严格按 `req.headers.impersonate || req.cookies?.impersonate`（header 优先）+ `getRequestUserId(req)` 鉴权，并**硬拒绝 `user.providerName === Provider.GENERIC`（商户共享账户）** 返回 `400`。
     - `apps/frontend/src/app/(app)/(preview)/delete-account/[token]/page.tsx` 不再用服务端 `cookies().get('auth')` 拍死 `logged`，仅传入 `hasLegacySession` 作为兜底，由客户端 `DeleteAccountLink` 以 `Boolean(window.sessionStorage.getItem('auth')) || hasLegacySession` 判定登录态决定按钮跳 `/` 或 `/auth/login`；删号成功（`state === 'deleted'`）时主动调用 `clearSessionAuth()` 清空当前标签页 `sessionStorage`。
     - `apps/frontend/src/proxy.ts` 放行 `/delete-account/` 白名单，并由外层 `proxy()` 继续注入 `Content-Security-Policy: frame-ancestors`（保护 `S-H1`）。
   - **UI 入口隐藏与后端复用契约（Q2.3）**：
     - 在 `ImpersonatedUser` 弹窗中**隐藏 `Send Deletion Link` 按钮入口**（与既有 `DeleteAccountComponent`、`SwitchUser` 同一「源码/路由保留并加固、UI 入口暂不开放」模式），并在 `tests/account-surfaces.test.tsx` 中守卫不渲染该入口；同时保留 `delete-account.component.tsx` 的 `useDeleteAccountConfirm`/`useConfirmDeleteAccount` 内部 hook 拆分与 `users.{repository,service}.ts` 的 `isAccountDeleted`。
     - `UsersController.deleteAccount` 与 `AuthService.deleteAccountFromLink` 复用同一计费取消+删号辅助逻辑，同时保持 `AuthService` 构造参数 `_paymentService?` 可选与 `UsersController` 既有依赖兼容（不破坏 11 处 `new AuthService(...)` 单测与 `tests/direct-message-deletion.test.ts`）。
   - **现有代码补修**：
     - 修复 `apps/frontend/src/components/settings/delete-account.component.tsx:92-97`：将遗留 `setCookie('auth', '', -10)` 替换为 `clearSessionAuth()` + `hasLegacySession ? '/auth/logout' : '/auth/login'`；
     - 修复 `apps/backend/src/api/routes/users.controller.ts:348` `req.cookies?.impersonate` 可选链；
     - 修复 `apps/backend/src/api/routes/public.controller.ts:204-216` `modifySubscription` 补齐 `'purpose' in load || 'type' in load` 拒签；
     - 保留 `libraries/helpers/src/auth/auth.service.ts` `verifyJWT(token, options?: VerifyOptions)` 签名兼容（删号链路不调用 `ignoreExpiration`）。

3. **Q3 — 代入视图展示认证方式（`providerName`）与 `/user/self` 新增 `orgName`（`S-F-9`）**：
   - `GET /user/self` 新增 `orgName: organization.name`（`apps/frontend/src/components/layout/user.context.tsx` 同步加 `orgName: string`），严格保留 `canSeeApiKey`、`canSeeBillingAccount` 并补修 `users.controller.ts:100` `req.cookies?.impersonate` 可选链。
   - `apps/frontend/src/components/layout/impersonate.tsx` 下拉列表追加 `/ <providerName>`（`LOCAL → PASSWORD`，其余含 `GENERIC` 按原枚举展示）；顶栏升级为可点击的只读 `ImpersonatedUser` 详情弹窗（全程保持 `sessionStorage` 代入机制、保留 `<ViewMerchants />`、隐藏 `<SwitchUser />`、**隐藏 `Send Deletion Link` 按钮**）；同步更新 `tests/account-surfaces.test.tsx` 断言（`Currently Impersonating` → `Impersonating:`）并保留/新增 UI 不渲染 `Send Deletion Link` 入口的守卫断言。

4. **Q4 — Postiz 登录 OAuth `state` 移动端豁免收紧（`S-28-5`）**：
   - 保持零 cookie 的 `sessionStorage['oauth_state:<PROVIDER>']` + `oauth-state-token` 校验；`apps/backend/src/services/auth/auth.service.ts:checkExists()` 将豁免条件收紧为 `redirectUri` 精确匹配 `${BACKEND_URL}/auth/oauth-mobile-callback`（归一化尾部斜杠，`BACKEND_URL` 未设时不豁免），比上游 `endsWith` 更严，彻底堵死任意 `redirect_uri` 与伪造域名后缀绕过；保留无 `NOT_SECURED` 跳过与 `BadRequestException('Invalid state')`（400）；同步更新 `tests/auth-standard-routes.test.ts:345` 与 `tests/session-oauth-state.test.ts:159` 两处旧 `postiz://callback` 夹具并增补负向用例。

5. **Q5 — 钱包登录 `state` 绑定、一次性消费、公钥校验与空 `user.id` 拒签（`S-31-2`、`S-31-4`）**：
   - 成套采纳 `apps/backend/src/services/auth/providers/wallet.provider.ts` 重构（以 `params.state` 作挑战、Redis TTL 600s 对齐 `oauth-state-token` 10 分钟寿命、验签后立即 `ioRedis.del` 一次性消费并返回 `publicKey`、`getUser` 校验 `bs58.decodeUnsafe(publicKey)?.length === 32`）及 `auth.service.ts` 两处 `!!token` 与 `!user || !user.id` 拒签 400；全程对接 `sessionStorage` `oauth-state-token`（零 cookie）。
   - 前端 `apps/frontend/src/components/auth/providers/wallet.provider.tsx` 保留读取 `oauth-state` 响应头并以 `encodeURIComponent(state || challenge)` 拼参，清理第 47–50 行未使用的 Farcaster 死代码并为 `InnerWallet` 补防重入 `connecting` ref。

6. **Q6 — Postiz 登录 OAuth 防双击竞态与错误提示（`S-31-3`）**：
   - 坚持零 `oauth_state` cookie：`apps/backend/src/api/routes/auth.controller.ts:oauthLink` 保持每次服务端新签 `state` + `oauth-state-token` 响应头（不读写任何 cookie、不复用客户端回传 `state`、不影响 iframe 渠道 OAuth relay）。
   - 4 个前端登录按钮（`apple`/`github`/`google`/`oauth.provider.tsx`）合入 `loading = useRef(false)`；`apps/frontend/src/components/auth/register.tsx` 保留全部定制逻辑（`exchanging` ref、`SELF_REGISTRATION_ENABLED=false`、`org-invite`、403、`role="alert"`、`Sign in again`）并将通用失败提示接入 `sign_in_failed_try_again` 译文键；顺带修正 `apps/backend/src/services/auth/providers/farcaster.provider.ts:14` 过时的 `oauth_state cookie` 注释。

7. **Q7 — `POST /auth/activate` 坏激活码防 500 与载荷回签补修（`S-30-2`）**：
   - `auth.service.ts:activate()` 合入 `try/catch` + 字段类型校验返回 `200 { can: false }`，同时拒绝含 `purpose`/`timeLimit`/`expires`/`type` 的跨用途 JWT、校验 `getUserAgain.id === user.id`，并改为基于数据库查询结果 `getUserAgain`（置 `activated: true`）签发新会话 JWT；完整保留 `auth`/`showorg` 响应头（写 `sessionStorage`）与 `activationInvitation`/`acceptInvite` 逻辑。

8. **Q8 — 一次性邮箱拦截（`DISALLOW_DISPOSABLE_EMAILS`）与 `DISALLOW_PLUS` 现有缺陷补修（`S-30-3`、`S-30-4`）**：
   - 修复现有 `auth.service.ts:70` `DISALLOW_PLUS` 为 `process.env.DISALLOW_PLUS === 'true'` 且仅在 `CreateOrgUserDto` 新注册分支生效（修复 `DISALLOW_PLUS=false` 误判 truthy 与误拦既有 `+` 号老用户登录）；
   - 合入 `DISALLOW_DISPOSABLE_EMAILS === 'true'`（默认关闭，排在 `requireRegistrationEnabled` 之后，`isDisposableEmail` 遇到不含 `@` 的字符串如 `wallet_<pk>` 直接返回 `false`；配套 npm 依赖与 `.env.example` 交 [裁决数据库升级、Node 22.24.0 依赖与构建运行环境](09-database-node2224-runtime.md)）。

9. **Q9 — `LogoutComponent` 保持 `sessionStorage` 登出与跨票交接**：
   - `apps/frontend/src/components/layout/logout.component.tsx` 严格保留 `clearSessionAuth()` + `hasLegacySession` `sessionStorage` 登出实现，仅同步展示 props 为 `isShort?: boolean`（与 [裁决 Copilot / MCP 工具、计费界面与本地化文档](08-copilot-mcp-billing-locales.md) 的 `first.billing.component.tsx` 同步）。
   - 确认 `libraries/nestjs-libraries/src/database/prisma/organizations/organization.{repository,service}.ts` 在本票权限面零冲突，正式交由 [裁决媒体存储、上传校验、视频裁剪与链接预览卡片](07-media-uploads-clipping-link-previews.md) 主审 `autoLinkPreview`，并登记 `S-M2`（`canSeeApiKey`）与 `S-V1`（`revokeOAuthAuthorizations`）回归保护。

### 路径归属核对与回归清单（供实施阶段与票 10 对账）

- **22 个主归路径全部落定**：`auth.controller.ts`（Q5/Q6）、`public.controller.ts`（Q2；`getPreview` 链接预览交票 07，`streamFile` 保 `S-M5`/`S-V9`）、`auth.middleware.ts`（Q1/Q2；`connectBrowser` 交票 05 改无 cookie 评估）、`auth.service.ts`（Q2/Q4/Q5/Q7/Q8；保 `S-M3`/`S-M4`/`S-T1`/`ssoLogin`/`SELF_REGISTRATION_ENABLED`）、`wallet.provider.tsx`（Q5）、`register.tsx`（Q6）、`logout.component.tsx`（Q9）、`users.controller.ts`（Q2/Q3；保 `S-M2`/`S-V3`）、`impersonate.tsx`（Q2/Q3）、`proxy.ts`（Q2；保 `S-C1`/`S-H1`）、`libraries/helpers/src/auth/auth.service.ts`（Q1/Q2）、`users.repository.ts`（Q2；保 `S-L5`/`S-M3`/`S-M4`）、`users.service.ts`（Q2；保 `DirectMessageDeletionService`/`recheckInbox`）、`wallet.provider.ts`（Q5）、`delete-account/[token]/page.tsx`（Q2）、`apple/github/google/oauth.provider.tsx`（Q6）、`delete-account.component.tsx`（Q2）、`delete-account.link.tsx`（Q2）、`deletion-link.dto.ts`（Q2）。
- **连带定制文件**：`apps/backend/src/cors.config.ts`（Q1 定稿，与票 09 `main.ts` 联合落地）、`apps/frontend/src/components/layout/user.context.tsx`（Q3）、`apps/backend/src/services/auth/providers/farcaster.provider.ts`（Q6 注释同步）。
- **安全门禁衔接票 10**：11 项新账本条目（`S-27-1`、`S-28-4`、`S-28-5`、`S-30-2`、`S-30-3`、`S-30-4`、`S-31-2`、`S-31-3`、`S-31-4`、`S-F-3` 加固口径、`S-F-9`）与 10 项 `v2.26.4` 回归项（`S-C1`/`S-C2`/`S-H1`/`S-M2`/`S-M3`/`S-M4`/`S-L5`/`S-T1`/`S-T2`/`S-V3`）全部具备可离线或需库实测验收口径，无新增外部待验项。
