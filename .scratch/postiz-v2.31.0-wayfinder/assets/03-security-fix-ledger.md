# 03 安全修复账本 — v2.27.0–v2.31.0 上游安全修复与加固逐项登记

Labels: wayfinder:research-asset
Status: research-subagent-03 产出（供票 03 关闭、票 04–09 裁决与实施阶段门禁验收使用）

## 核验方法、引用纪律与口径

- **一手差异来源**：以 `git rev-list refs/tags/v2.26.4..refs/tags/v2.31.0` 的全部 **105 个提交**（61 个非合并提交 + 44 个合并提交，145 个文件，`+6567/−721`）为准，逐提交执行 `git show` 核验一手代码 diff，未仅依赖提交信息或发布说明；对全部 44 个合并提交额外执行 `git show --cc` 冲突合并核查（仅 `9440ed8ac` 有冲突解算 diff，为 #95 与 #96 的多语言 JSON 与 `i18n.lock` 键并集）。
- **引用歧义警示**：本地仓库 `refs/heads/v2.31.0` 指向冻结基线 `65881861134bee5c27fa083ca3d5f7e568f67709`，与上游标签 `refs/tags/v2.31.0`（`fac8de3eda2c79babfba1e962f0e4730479120e7`）同名。本账本全部命令与结论均使用完整引用：
  - `refs/tags/v2.26.4` → `2174aebd2a17663f7617c6e84d481e81a67130d0`（49/2/7/43/4 划分基线）
  - `refs/tags/v2.27.0` → `b512aa97dd6e8d2e1782e75b4952f4f9b775e83f`（49 提交：28 非合并 + 21 合并）
  - `refs/tags/v2.28.0` → `f9b99986555914b71627af7c08bfdbc64f3b5d18`（2 提交：1 非合并 + 1 合并）
  - `refs/tags/v2.30.0` → `9b382b32ca609d46f46e326489ec336c73aec74f`（7 提交：4 非合并 + 3 合并）
  - `refs/tags/v2.30.1` → `b7c57fd23cf52baddf21e48dc54da72682b18c6d`（43 提交：25 非合并 + 18 合并）
  - `refs/tags/v2.31.0` → `fac8de3eda2c79babfba1e962f0e4730479120e7`（4 提交：3 非合并 + 1 合并）
- **定制基线**：`refs/heads/main@65881861134bee5c27fa083ca3d5f7e568f67709`（HEAD）。每项均已直接核对 `HEAD` 源码，**不**直接套用 [v2.26.4 账本](../../postiz-v2.26.4-wayfinder/assets/03-security-ledger.md) 基于旧基线 `f937f05e7` 的历史判定。
- **HEAD 判定四档**：
  - **同**：`HEAD` 已具备与上游等价的拒绝/放行语义；
  - **重叠**：`HEAD` 与上游存在同一入口的不同/部分实现（逐项写明已覆盖部分与仍缺失部分）；
  - **分叉**：`HEAD` 机制与上游前提互斥，或同一入口行为不同且漏洞/缺口仍可达，合并须适配而非整包覆盖；
  - **缺失**：`HEAD` 无此防护或对应功能/端点尚未引入。
- **验证档位四档**：**离线**（单测/DTO/组件夹具/静态配置）、**需库**（种子 Postgres + Redis + 后端接口）、**构建/候选镜像**（锁文件构建、`k8s/tests/*`、镜像内 `node -v` 实测）、**外部待验**（真实跨站浏览器/iframe popup、RunPod/存储实桶等离线桩不可替代的腿）。
- **外部仓库只读边界**：仅对 `fbr-env-project`（非 secret 的 ConfigMap/Deployment 清单）与 `social-auto-upload` 做只读 grep 核对；未读任何 `.env`、证书、cookie 或 secret 文件。`publish-task-gateway-web-api` 代码不在当前工作区挂载路径，须在后续票核实其对 `/media/save-media` 与 `redirectUrl` 的调用。

## 汇总计数

共登记 **33 项** 原子安全条目（`S-*`）：

| 分组 | 条目数 | 同 | 重叠 | 分叉 | 缺失 | 主要归属票 |
|---|---:|---:|---:|---:|---:|---|
| `v2.27.0` 安全更新（`f8251805f`） | 7 | 0 | 1 | 1 | 5 | 04(1)、07(1)、08(5) |
| `v2.28.0` 安全更新（`7d7a83b9c`） | 6 | 0 | 1 | 1 | 4 | 04(2)、05(2)、07(2) |
| `v2.30.0` 安全更新（`6d378aec6`/`7452a852e`/`9ab9c6010`/`9b382b32c`） | 5 | 0 | 2 | 1 | 2 | 04(3)、09(2) |
| `v2.31.0` 安全更新（`417464a48`/`fac8de3ed`） | 4 | 0 | 0 | 2 | 2 | 04(3)、08(1) |
| 随功能夹带的安全加固与新风险面（`S-F-*`） | 11 | 0 | 1 | 1 | 9 | 04(2)、05(2)、06(2)、07(3)、08(2) |
| **合计** | **33** | **0** | **5** | **6** | **22** | 04(11)、05(4)、06(2)、07(6)、08(8)、09(2) |

- **HEAD 判定汇总**：同 **0**、重叠 **5**（`S-27-2`、`S-28-2`、`S-30-2`、`S-30-4`、`S-F-4`）、分叉 **6**（`S-27-1`、`S-28-5`、`S-30-1`、`S-31-2`、`S-31-3`、`S-F-5`）、缺失 **22**。
- **v2.26.4 安全基线回归面**：原 28 项中 **15 项文件被直接再改 + 1 项间接关联 `proxy.ts`（`S-H1`）**，共 **16 项** 须在合并后回归（见专节）。
- **两层门禁提醒**：本表全部 `离线` / `需库` / `构建/候选镜像` 项通过仅达「代码交付完成」；含 `外部待验` 标签的条目（`S-28-6` 商户 iframe 跨站 cookie、`S-F-5` 裁剪外部链路若启用）部署后实测通过，才可称「安全已解决」。

---

## A. `v2.27.0` 安全更新（`refs/tags/v2.27.0` ← `f8251805f`，7 项）

| ID | 条目 / 提交 | 上游精确入口（文件 / 函数） | HEAD@658818611 现状 | 定制冲突 / 交互风险 | 自拟可运行验收场景（入口·输入·预期） | 表面票 | 证据 / 协同 |
|---|---|---|---|---|---|---|---|
| `S-27-1` | Cookie 会话跨站写 CSRF 拦截<br>`v2.27.0` / `f8251805f` | `apps/backend/src/services/auth/auth.middleware.ts` 新增 `trustedOrigins()` 与 `crossSiteWrite(req)`，在 `AuthMiddleware.use()` 判 `req.cookies.auth && crossSiteWrite(req)` 时直接 `res.status(403).json({ msg: 'Cross-site request refused' })`（不触发登出）；`apps/backend/src/main.ts` CORS `origin` 复用 `trustedOrigins()` | **分叉**。`HEAD` 已将 CORS 抽至 `apps/backend/src/cors.config.ts:getCorsOptions()`；`auth.middleware.ts:102-112` 以 `req.headers.auth \|\| req.cookies?.auth` 鉴权，**无** `crossSiteWrite` 拦截。虽正常前端走 header（`sessionStorage`），但若请求仅带旧版 `auth` cookie 仍可跨站表单/无 preflight 写入 | **商户共享账户 / iframe**：① `fbr-env-project` dev 配有 `FRAME_ANCESTORS_EXTRA: "https://merchant.connexup-dev.net"`，需裁决是否仅信任 `FRONTEND_URL`（不加入 `FRAME_ANCESTORS_EXTRA`，因嵌入页本身是 Postiz 同源 `FRONTEND_URL`）；② 上游在 `NOT_SECURED=true` 下跳过该拦截；③ 须与 `S-28-4`（`MAIN_URL` 限路径）合并实现，不覆盖 `HEAD` `cors.config.ts` 的定制 header 列表 | **入口**：任意需登录写接口（如 `POST /posts/tags`）。**恶意输入**：仅带 `Cookie: auth=<有效会话JWT>`（无 `auth` header），`Origin: https://evil.example` 或 `Sec-Fetch-Site: cross-site`（无 Origin）。**预期**：**403** `{"msg":"Cross-site request refused"}` 且**不**下发 `logout` 头、DB 无新增行。**正常输入**：(a) 同源 `Origin: <FRONTEND_URL>` + cookie；(b) 无 cookie 仅 `auth: <JWT>` header。**预期**：**放行**（200/201） | 04 | 离线（`crossSiteWrite` 单测）+ 需库（真实中间件写请求） |
| `S-27-2` | R2 Multipart 上传参数强校验<br>`v2.27.0` / `f8251805f` | `libraries/nestjs-libraries/src/upload/r2.uploader.ts` 新增 `isUploadKey()`（`^[A-Za-z0-9]{20}\.[a-z0-9]+$` + 允许扩展名）、`isUploadId()`（非空串）、`isPartNumber()`（整数 `1..10000`），覆盖 `prepareUploadParts`、`listParts`、`completeMultipartUpload`、`abortMultipartUpload`、`signPart`，防缺失参数退化成裸 S3 `PUT/GET/DELETE` | **重叠**。`HEAD` `r2.uploader.ts:78-100` + `media.service.ts:478-511` 采用更强的 `verifyMultipartUploadId(org, key, uploadId)`（要求 `^r2-[0-9a-f-]{36}\.[a-z0-9]+$` + HMAC-SHA256 `timingSafeEqual`）；**缺失的一半**：`prepareUploadParts` 与 `signPart` **未**校验 `Array.isArray(parts)` 与 `isPartNumber`（整数 `1..10000`），`completeMultipartUpload` **未**显式校验 `Array.isArray(parts)` | 切勿套用上游 `^[A-Za-z0-9]{20}` 正则，否则会打断 `HEAD` 既有的 `r2-<uuid>.<ext>` 格式与幂等 `multipartMediaId`！只需补齐 `Array.isArray(parts)` 与 `isPartNumber(1..10000)` 校验。Azure 存储走独立 `/media/azure/uploads` 链路不受影响 | **入口**：`POST /media/prepare-upload-parts`、`POST /media/sign-part`、`POST /media/complete-multipart-upload`（携带合法 HMAC token）。**恶意输入**：(a) `partNumber: 0`、`10001`、`1.5`、`NaN`；(b) `parts: "not-array"` 或含非法 `number`；(c) 空 `uploadId` / `key: "../other.mp4"`。**预期**：全部 **400** 拒签，不调用 S3 SDK。**正常输入**：合法 `r2-<uuid>.mp4` + 合法签名 `uploadId` + `partNumber: 1`。**预期**：**200** 放行 | 07 | 离线（mock S3/R2 单测） |
| `S-27-3` | Keyed MCP 端点无订阅返回 `402`<br>`v2.27.0` / `f8251805f` | `libraries/nestjs-libraries/src/chat/start.mcp.ts` 新增 `noSubscription(org)`（`!!process.env.STRIPE_SECRET_KEY && !org.subscription`），在 `/mcp`（:525）、`/mcp/:id`（:569）、`['/sse/:id','/message/:id']`（:619）三处返回 `res.status(402).send('No subscription found')` | **缺失**。`HEAD` `start.mcp.ts:466,504,548` 三处均无 `noSubscription` 判断 | **商户模型**：若部署未配 `STRIPE_SECRET_KEY`（当前 `fbr-env-project` dev 未启用 Stripe），该守卫自动不触发；若未来开启 Stripe 计费，需确认无订阅商户工作区是否应被拒绝调 MCP（与 `PublicAuthMiddleware` 口径一致） | **入口**：`POST /mcp`（Bearer API key）、`POST /mcp/<apiKey>`、`GET /sse/<apiKey>`。**恶意输入**：`STRIPE_SECRET_KEY=sk_test_x` 环境下，用无 `subscription` 的组织 API key 请求。**预期**：三入口均返回 **402** `No subscription found`。**正常输入**：(a) 有 `subscription` 的组织；(b) 未设 `STRIPE_SECRET_KEY`。**预期**：**放行**进入 MCP handler | 08 | 离线（mock `STRIPE_SECRET_KEY` + handler 单测） |
| `S-27-4` | `POST /copilot/chat` 补 AI 套餐门禁<br>`v2.27.0` / `f8251805f` | `apps/backend/src/api/routes/copilot.controller.ts` `chatAgent()` 添加 `@CheckPolicies([AuthorizationActions.Create, Sections.AI])` | **缺失**。`HEAD` `copilot.controller.ts:57` 无 `@CheckPolicies`（同控制器 `/agent`、`/list`、`/:thread/list` 已有） | 与定制无冲突；无 Stripe 部署时 `PermissionsService.check()` 自动放行 `Sections.AI` | **入口**：`POST /copilot/chat`。**恶意输入**：启用 `STRIPE_PUBLISHABLE_KEY` 环境下，套餐不含 `ai` 的组织会话调用。**预期**：**402/403** `SubscriptionException`（配合 `S-27-7` 返回升级文案）。**正常输入**：含 `ai` 套餐或未启用 Stripe 部署。**预期**：进入 handler（无 `OPENAI_API_KEY` 时返回 503） | 08 | 需库（策略守卫 + 种子无 AI 组织） |
| `S-27-5` | `POST /posts/separate-posts` 补 AI 套餐门禁<br>`v2.27.0` / `f8251805f` | `apps/backend/src/api/routes/posts.controller.ts` `separatePosts()` 添加 `@CheckPolicies([AuthorizationActions.Create, Sections.AI])` | **缺失**。`HEAD` `posts.controller.ts:357` 无 `@CheckPolicies` | 无冲突；不影响 **浏览器发布渠道**（SAU）发帖链路 | **入口**：`POST /posts/separate-posts`。**恶意输入**：启用 Stripe 环境下无 `ai` 套餐组织发 `{ content: "a", len: 100 }`。**预期**：被 `PoliciesGuard` 拒绝并由 `SubscriptionExceptionFilter` 返回 `Sections.AI` 升级文案。**正常输入**：含 `ai` 套餐或无 Stripe。**预期**：**放行** | 08 | 需库 |
| `S-27-6` | `POST /posts/separate-posts` 参数 DTO 校验<br>`v2.27.0` / `f8251805f` | 新增 `libraries/nestjs-libraries/src/dtos/posts/separate.posts.dto.ts`（`content: @IsString()`、`len: @Type(() => Number) @IsInt() @Min(1)`）；`posts.controller.ts` `separatePosts` 参数类型改为 `SeparatePostsDto` | **缺失**。`HEAD` `posts.controller.ts:359` 仍为无运行时校验的内联类型 `{ content: string; len: number }` | 无冲突；注意 `main.ts` 全局 `ValidationPipe({ transform: true })` 已存在 | **入口**：`POST /posts/separate-posts`。**恶意输入**：(a) `{ content: 123, len: 10 }`；(b) `{ content: "hi", len: 0 }` 或 `len: -5` 或 `len: 1.5` 或 `len: "abc"`。**预期**：**400 Bad Request**。**正常输入**：`{ content: "hello world", len: 1 }` 或 `len: "2"`（transform 为 int）。**预期**：通过校验进入 service | 08 | 离线（DTO `validate` / `ValidationPipe` 单测） |
| `S-27-7` | `SubscriptionExceptionFilter` 补 `Sections.AI` 文案<br>`v2.27.0` / `f8251805f` | `apps/backend/src/services/auth/permissions/subscription.exception.ts` `getErrorMessage()` 新增 `case Sections.AI` 返回 `'AI is not included in your subscription. Please upgrade your subscription to use AI.'` | **缺失**。`HEAD` `subscription.exception.ts:72-77` 仅到 `Sections.AUTO_POST`，缺 `Sections.AI`（抛该异常时 `message` 为 `undefined`） | **回归保护**：`HEAD` 同文件 `:24-27` 定制返回 `canManageBillingUi`，合并时须保留！ | **入口**：`SubscriptionExceptionFilter.catch()`。**输入**：`new SubscriptionException({ section: Sections.AI, action: AuthorizationActions.Create })`。**预期**：返回 JSON `message` 精确含 `"AI is not included in your subscription..."`，且保留 `HEAD` 的 `canManageBillingUi` 字段 | 08 | 离线（Filter 单测） |

---

## B. `v2.28.0` 安全更新（`refs/tags/v2.28.0` ← `7d7a83b9c`，6 项）

| ID | 条目 / 提交 | 上游精确入口（文件 / 函数） | HEAD@658818611 现状 | 定制冲突 / 交互风险 | 自拟可运行验收场景（入口·输入·预期） | 表面票 | 证据 / 协同 |
|---|---|---|---|---|---|---|---|
| `S-28-1` | `PUT /webhooks/` 组织归属校验（防越权/绕过配额）<br>`v2.28.0` / `7d7a83b9c` | `apps/backend/src/api/routes/webhooks.controller.ts` `updateWebhook` 改调 `updateWebhook(org.id, body)`；`webhooks.service.ts` 新增 `updateWebhook()` 先调 `getWebhook(orgId, body.id)` 不存在抛 `NotFoundException('Webhook not found')`；`webhooks.repository.ts` 新增 `getWebhook(orgId, id)`（含 `deletedAt: null`） | **缺失**。`HEAD` `webhooks.controller.ts:46` 仍直调 `createWebhook(org.id, body)`（Prisma `upsert`），`webhooks.service.ts` / `webhooks.repository.ts` 均无 `updateWebhook` / `getWebhook` | 不影响 **私信会话** / **社交评论** 平台 Webhook（它们走 `/public/automations/:platform` 与 `/public/direct-messages/tiktok-business`）。顺带注：`HEAD` `webhooks.controller.ts:57` `POST /webhooks/send` 已有 `getSsrfSafeDispatcher()`，无组织归属字段（按需在票 05 确认） | **入口**：`PUT /webhooks/`。**恶意输入**：(a) 组织 A 传不存在的 `id`（绕过 `POST /webhooks/` 的 `Sections.WEBHOOKS` 配额检查新建）；(b) 组织 A 传组织 B 的 webhook `id`；(c) 传已软删 webhook `id`。**预期**：均 **404 Not Found**，DB 无写入/修改。**正常输入**：组织 A 更新自身未删除的 webhook `id`。**预期**：**200** 更新成功 | 05 | 需库（双组织 + 软删种子） |
| `S-28-2` | R2 Multipart 上传组织归属绑定<br>`v2.28.0` / `7d7a83b9c` | `apps/backend/src/api/routes/media.controller.ts` 传 `org.id` 给 `handleR2Upload`；`r2.uploader.ts` 将 `upload:${key} -> orgId` 存 Redis 24h，5 个后续端点校验 `isOwnUpload(orgId, key)` | **重叠（`HEAD` 定制更强）**。`HEAD` `r2.uploader.ts:71-106` 使用 HMAC-SHA256 `signMultipartUploadId(org, key, uploadId)` + `timingSafeEqual` 无状态绑定 `org`、`key`、`uploadId`，不受 Redis 24h TTL 过期影响 | 合并时保留 `HEAD` 的 HMAC 绑定机制，不回退到上游 Redis `upload:${key}`！`Azure` 走 `createDirectUpload`/`confirmDirectUpload` 按 `merchantId` 路径前缀隔离 | **入口**：`POST /media/prepare-upload-parts`、`list-parts`、`complete-multipart-upload`、`abort-multipart-upload`、`sign-part`。**恶意输入**：组织 A 调用 `create-multipart-upload` 得到 `{ key, uploadId }`，组织 B 持该 `{ key, uploadId }` 调用上述任一接口。**预期**：**404** `Multipart upload not found.`，S3 不执行操作。**正常输入**：组织 A 使用自己的 `{ key, uploadId }`。**预期**：**放行** | 07 | 离线（HMAC 跨组织拒签单测） |
| `S-28-3` | 删除未使用的 `POST /media/save-media`<br>`v2.28.0` / `7d7a83b9c` | `apps/backend/src/api/routes/media.controller.ts` 删除 `saveMedia` 路由（防任意同桶裸文件名绕过上传校验入库，甚至跨组织引用对象） | **缺失（端点仍敞开）**。`HEAD` `media.controller.ts:152-181` 仍保留 `POST /media/save-media`（当 `CLOUDFLARE_BUCKET_URL` 有值时即可直接写入 `Media` 行） | 只读检查确认 `social-auto-upload` 与 `fbr-env-project` 均未引用 `save-media`。与 `S-F-5`（clipping 改查库 `getMediaByPath`）叠加风险更高，须在票 07 确认前端及 `publish-task-gateway-web-api` 无调用后删除 | **入口**：`POST /media/save-media`。**恶意输入**：已登录请求 `{ name: "other-org-video.mp4" }`。**预期**：**404 Not Found**（路由已移除），DB `Media` 表无新增记录 | 07 | 离线（路由测试）；待票 07 核实 `publish-task-gateway-web-api` |
| `S-28-4` | CORS `MAIN_URL` 仅放行 `/public/t`（含 `copilotCors`）<br>`v2.28.0` / `7d7a83b9c` | `apps/backend/src/main.ts` 按请求动态调用 `trustedOrigins(req.url.split('?')[0])`；`auth.middleware.ts` 定义 `mainUrlPaths = ['/public/t']`，`crossSiteWrite` 传 `req.originalUrl.split('?')[0]`；`copilot.controller.ts:copilotCors()` 移除 `MAIN_URL` | **缺失**。`HEAD` `cors.config.ts:43` 与 `copilot.controller.ts:44` 均在**全路径**放行 `process.env.MAIN_URL` | `fbr-env-project` dev ConfigMap 当前未配 `MAIN_URL`（仅配 `FRONTEND_URL` 与 `FRAME_ANCESTORS_EXTRA`）；合并须保持 `HEAD` `cors.config.ts` 定制 `allowedHeaders`/`exposedHeaders`（`auth`/`showorg`/`impersonate`/`oauth-state-token`/`org-invite` 等）！ | **入口**：CORS `OPTIONS` 预检及写请求。**恶意输入**：配置 `MAIN_URL=https://site.example`，从 `Origin: https://site.example` 请求 `/posts`、`/copilot/chat`、`/user/self`（及带 cookie 写）。**预期**：响应不含 `Access-Control-Allow-Origin: https://site.example`（带 cookie 写配合 `S-27-1` 返回 **403**）。**正常输入**：同 `Origin` 请求 `/public/t`。**预期**：允许 CORS 并放行 | 04 | 离线（CORS 与 `copilotCors` 单测） |
| `S-28-5` | 登录 OAuth `state` 校验仅豁免 `/auth/oauth-mobile-callback`<br>`v2.28.0` / `7d7a83b9c` | `apps/backend/src/services/auth/auth.service.ts` `checkExists()`：`!redirectUri` → `!redirectUri?.endsWith('/auth/oauth-mobile-callback')` | **分叉（漏洞仍可达）**。`HEAD` `auth.service.ts:508` 已将 Web 端 `state` 校验升级为 tab-scoped `oauth-state-token` JWT，但豁免条件仍是 `if (!redirectUri)`！传任意 `redirect_uri: "https://evil.example"` 即可跳过 `state` 校验实现 Login CSRF | 票 04 须裁决是否比上游更严格——避免 `https://evil.example/auth/oauth-mobile-callback` 利用 `endsWith` 绕过（建议核对是否与 `BACKEND_URL` 同源路径，或确认移动客户端实际传递的值） | **入口**：`POST /auth/oauth/GOOGLE/exists`（JSON）。**恶意输入**：(a) `{ code: "valid", redirect_uri: "https://evil.example/cb" }`（无 `oauth-state-token`）；(b) `{ code: "valid", redirect_uri: "https://evil.example/auth/oauth-mobile-callback" }`（若采纳更严策略）。**预期**：**400 Invalid state**，不调 `provider.getToken()`。**正常输入**：Web 端带匹配 `oauth-state-token` + `state`；或移动端合法 `/auth/oauth-mobile-callback`。**预期**：**放行** | 04 | 离线（`AuthService.checkExists` 单测） |
| `S-28-6` | 渠道连接跨浏览器确认（防渠道绑定钓鱼）<br>`v2.28.0` / `7d7a83b9c` | `auth.middleware.ts` 新增 `connectBrowser(req, res)` 种 `connect` cookie（`httpOnly; sameSite=none; secure`，1h）；`integrations.controller.ts` 与 `integration.service.ts:startConnectLink` 写入 `browser:${state}`；`no.auth.integrations.controller.ts` 无匹配 cookie 且 `!body.confirmed` 时抛 `428 { confirm: { platform, workspace } }`（不消耗 state）；`connect.integration.dto.ts` 增 `confirmed?: boolean`；前端 `continue.integration.tsx` 渲染确认页 | **缺失**。`HEAD` 无 `connectBrowser` / `428` / `confirmed`；且 `HEAD` 已将授权态收口到 `connectLinks.storeChannelAuthorization` / `claimConnectAuthorization` / `callbackAuthorization` / `beginCallback` | **高冲突！** ① **商户共享账户 / iframe 弹窗**：`HEAD` `continue.integration.tsx:118` 新增 `isChannelPopup()` 弹窗模式（嵌入 `merchant.connexup-dev.net`），若跨站浏览器禁第三方 cookie 会误弹 428；② `purpose=social-comments` 重新授权流须保留；③ `browser` 须并入 `connectLinks` hash 而非裸写 Redis；④ 确认前不得调用 `beginCallback` 提前清空 `login`/`refresh`；⑤ **外部待验**真实商户 iframe + popup cookie 行为 | **入口**：`GET /integrations/social/:p` → `POST /integrations/social-connect/:p`。**恶意输入**：浏览器 A 发起连接拿到 OAuth URL 发给浏览器 B；浏览器 B 完成授权回到 `/integrations/social/:p`（无 `connect` cookie），前端首次 `confirmed: false` 提交。**预期**：**428 Precondition Required** `{ confirm: { platform, workspace } }` 且 state 未被消耗；B 点击确认后带 `confirmed: true` **200/201** 完成。**正常输入**：浏览器 A 同一浏览器完成回调（带匹配 `connect` cookie）。**预期**：无需二次确认直接完成。**注**：`NOT_SECURED=true` 时上游跳过 | 05 | 需库 + **外部待验**（商户 iframe 弹窗跨站 cookie 实测） |

---

## C. `v2.30.0` 安全更新（`refs/tags/v2.30.0`，含 `6d378aec6`/`7452a852e`/`9ab9c6010`/`9b382b32c`，5 项）

| ID | 条目 / 提交 | 上游精确入口（文件 / 函数） | HEAD@658818611 现状 | 定制冲突 / 交互风险 | 自拟可运行验收场景（入口·输入·预期） | 表面票 | 证据 / 协同 |
|---|---|---|---|---|---|---|---|
| `S-30-1` | Node.js 安全版本升级至 `22.24.0`（2026-12-09）<br>`v2.30.0` / `9b382b32c` | `package.json:engines.node`（`22.23.4 → 22.24.0`）；`Dockerfile.dev:1`（`node:22.23.4-bookworm-slim → node:22.24.0-bookworm-slim`） | **分叉**。`HEAD` 共 **9 处** 锁在 `22.23.4`（详见下节清单），特别是定制生产镜像 `k8s/Dockerfile:3` `ARG NODE_VERSION=22.23.4` 与 `package.json:297` `volta.node`（上游无 `volta` 段）及 `k8s/tests/*` | **关键阻断项**：只合并上游 `package.json`/`Dockerfile.dev` 会导致 `k8s/Dockerfile` 生产候选镜像仍跑 `22.23.4`，且 `k8s/tests/build-pipeline.test.sh` / `acr-task.test.rb` 断言不匹配！Temporal 回放夹具 `tests/replay/fixtures/provenance.json:30` 记录 `v22.23.4`，升级后须在 `22.24.0` 重跑评估 | **入口**：本地/CI + 候选镜像。**检查**：① `grep -n "22\.23\.4"` 在运行配置与构建脚本零残留；② `node -v` 输出 `v22.24.0`；③ `k8s/tests/*` 全绿（含 `cache-layers.test.sh`、`build-pipeline.test.sh`、`acr-task.test.rb`、`runtime-contract.test.sh`）；④ 候选镜像 `docker run --rm <img:tag> node -v` 输出 `v22.24.0` | 09 | **构建/候选镜像**（`fbr-env-project` ACR task 若传 `nodeVersion` 须确认跟随 `package.json`） |
| `S-30-2` | `POST /auth/activate` 坏激活码返回拒绝而非 `500`<br>`v2.30.0` / `9ab9c6010` | `apps/backend/src/services/auth/auth.service.ts` `activate()`：用 `try/catch` 包裹 `AuthChecker.verifyJWT(code)` 异常返回 `false`，并校验 `user && typeof user === 'object' && typeof user.id === 'string' && typeof user.email === 'string' && !user.activated`，以及 `!getUserAgain \|\| getUserAgain.activated` | **重叠（半修半缺）**。`HEAD` `auth.service.ts:431-438` 已补 `!getUserAgain \|\| getUserAgain.activated`，但**无** `try/catch` 与载荷字段类型校验——传入垃圾/过期/伪造 `code` 仍抛出 `JsonWebTokenError` 触发 **500**！ | 保留 `HEAD` 的邀请归属与 `activationInvitation` 逻辑，仅补外层 `try/catch` 与载荷形状守卫（并可进一步拒绝带 `purpose`/`expires`/`timeLimit` 的非激活令牌） | **入口**：`POST /auth/activate`。**恶意输入**：(a) `{ code: "not-a-jwt" }`；(b) 过期/篡改签名 JWT；(c) 合法签名但 `id` 为对象或缺失 `email` 的 JWT；(d) 已删除用户的旧激活码。**预期**：全部 **200** `{"can":false}`（不出现 500 堆栈）。**正常输入**：未激活用户的有效激活码。**预期**：**200** `{"can":true}` 并下发 `auth` header | 04 | 离线（`AuthService.activate` 单测） |
| `S-30-3` | 可选阻止一次性邮箱域名注册（`DISALLOW_DISPOSABLE_EMAILS`）<br>`v2.30.0` / `6d378aec6` + `7452a852e` | `apps/backend/src/services/auth/auth.service.ts` 新增 `isDisposableEmail(email)`（调用 `isDisposableEmailDomain(domain) \|\| !!isFakeDomain(domain)`，含子域匹配），在 `routeAuth()` 的 `CreateOrgUserDto` 分支与 `loginOrRegisterProvider()` 的新用户注册分支校验 `process.env.DISALLOW_DISPOSABLE_EMAILS === 'true'`（老用户登录放行）；`.env.example` 补注释 | **缺失**。`HEAD` `auth.service.ts` 无 `isDisposableEmail` 与 `DISALLOW_DISPOSABLE_EMAILS` | 默认关闭；`HEAD` 已有 `SELF_REGISTRATION_ENABLED` / `DISABLE_REGISTRATION` 门禁。`ssoLogin` 合成 `${merchantId}@sso.merchant` 不经 `loginOrRegisterProvider` 不受影响；**边界缺陷**：上游 `email.split('@').pop()` 若社交/钱包登录返回空邮箱或非 `@` 字符串（如 `wallet_<pk>`），需判空且确认包函数对异常域名不抛错 | **入口**：`POST /auth/register` 与社交新用户注册。**恶意输入**：`DISALLOW_DISPOSABLE_EMAILS=true` 下使用 `test@mailinator.com`、`test@sub.mailinator.com` 注册。**预期**：**400** `This email domain is not allowed`（DB 无新增用户）。**正常输入**：(a) 同域名**已存在**老用户登录；(b) `DISALLOW_DISPOSABLE_EMAILS` 未设/非 `'true'`；(c) 正常企业邮箱注册。**预期**：**放行** | 04 | 离线（`AuthService` 单测）；若生产开启再协同 `fbr-env-project` ConfigMap |
| `S-30-4` | `DISALLOW_PLUS` 开关文档化与真值陷阱核查<br>`v2.30.0` / `6d378aec6` | `.env.example` 补写 `#DISALLOW_PLUS=true` 注释（注：判定代码在 `v2.26.4` 已存在于 `auth.service.ts`） | **重叠**。`HEAD` `auth.service.ts:70` 已有 `if (process.env.DISALLOW_PLUS && body.email.includes('+'))`——**隐患**：① 设 `DISALLOW_PLUS=false` 字符串仍被当 truthy 拒绝！② 对 `LoginUserDto` 登录同样生效（可锁死既有 `+` 号老用户），与 `.env.example` 声称「Refuse email sign-ups」不符 | 票 04 裁决是否顺手收紧为 `process.env.DISALLOW_PLUS === 'true'` 且仅拦 `CreateOrgUserDto` 注册 | **入口**：`POST /auth/register`、`POST /auth/login`。**测试输入**：(a) `DISALLOW_PLUS=false` + `a+1@example.com`；(b) `DISALLOW_PLUS=true` + 已存在 `a+1@example.com` 登录。**预期（按裁决）**：记录现状真值陷阱；若收紧为 `=== 'true'` 且仅限注册，则 (a)(b) 放行、仅新注册 `true` 时拒 | 04 | 离线（单测） |
| `S-30-5` | 一次性邮箱名单 npm 依赖与锁文件同步<br>`v2.30.0` / `7452a852e` | `package.json` + `pnpm-lock.yaml` 新增 `disposable-email-domains-js@^2.9.0` 与 `fakefilter@^1.1.1759`（移除 `6d378aec6` 临时内置 `disposable.email.domains.ts`） | **缺失**。`HEAD` `package.json` / `pnpm-lock.yaml` 均无此两包 | **构建缓存影响**：修改 `pnpm-lock.yaml` 会变更 `k8s/Dockerfile` 的 `deps-hash` 缓存层标签；需确保两包无 postinstall 恶意脚本且可在离线/ACR 构建链路 `pnpm install --frozen-lockfile` 通过 | **入口**：`pnpm install --frozen-lockfile` + Node 脚本导入两包。**输入**：`isDisposableEmailDomain('mailinator.com')`、`isFakeDomain('sub.guerrillamail.com')`、`isDisposableEmailDomain('company.com')`。**预期**：frozen install exit 0，前两者返回 true、后者返回 false | 09 | **构建/候选镜像** |

---

## D. `v2.31.0` 安全更新（`refs/tags/v2.31.0` 含 `417464a48`、`fac8de3ed`，4 项）

| ID | 条目 / 提交 | 上游精确入口（文件 / 函数） | HEAD@658818611 现状 | 定制冲突 / 交互风险 | 自拟可运行验收场景（入口·输入·预期） | 表面票 | 证据 / 协同 |
|---|---|---|---|---|---|---|---|
| `S-31-1` | Copilot 请求体数组项总数上限（防 DoS / 栈溢出）<br>`v2.31.0` / `417464a48` | 新增 `libraries/helpers/src/utils/array.items.limit.ts`（`MAX_REQUEST_ARRAY_ITEMS = 10_000`，迭代式 `hasMoreArrayItemsThan` 防深嵌套栈溢出）；`apps/backend/src/main.ts` 在 `json({ limit: '50mb' })` 之后注册 `app.use('/copilot/{*splat}', ...)` 超限返回 `413 { message: 'Too many items in the request' }` | **缺失**。`HEAD` `main.ts:52-61` 仅拦截非 JSON `415` 与 `json({ limit: '50mb' })`，无数组元素计数限制 | 必须排在 `json({ limit: '50mb' })` **之后**（否则 `req.body` 未解析），且限定 `/copilot/{*splat}` 不影响 `/public/automations`（**社交评论**）与 `/public/direct-messages/tiktok-business`（**私信会话**）raw body 中间件 | **入口**：`POST /copilot/agent`、`POST /copilot/chat`。**恶意输入**：(a) 顶层/嵌套数组累计 10,001 项的 JSON；(b) 嵌套 5,000 层对象/数组（测迭代不爆栈）。**预期**：**413** `{"message":"Too many items in the request"}`（无 RangeError/栈溢出，且不进 CopilotRuntime）。**正常输入**：数组合计 10,000 项及大字符串附件。**预期**：放行通过该中间件 | 08 | 离线（`hasMoreArrayItemsThan` 单测 + Express 中间件 413 测试） |
| `S-31-2` | 钱包登录 `state` 绑定、一次性消费与公钥长度校验<br>`v2.31.0` / `fac8de3ed` | `apps/backend/src/api/routes/auth.controller.ts` `oauthLink` 对 `WALLET` 禁止复用旧 `state`（由服务端新签）；`apps/backend/src/services/auth/providers/wallet.provider.ts`：`generateLink` 存 `wallet:${publicKey} = params.state`（TTL 600s）、`getToken` 验签后 `ioRedis.del('wallet:'+publicKey)` 防重放、`getUser` 校验 `bs58.decodeUnsafe(publicKey)?.length === 32`；前端 `wallet.provider.tsx` 跳转拼 `&state=${challenge}` | **分叉**。`HEAD` 前端 `wallet.provider.tsx:151` 已拼 `&state=${encodeURIComponent(state)}`（取 tab header `oauth-state`）；但后端 `wallet.provider.ts:31-88` 仍生成独立 `challenge`（TTL 60s）、**未**绑 `state`、**未** `ioRedis.del`（60s 内可重放）、**未**校验 32 字节公钥长度 | **重要适配**：`HEAD` 以 `oauth-state` + `oauth-state-token`（`sessionStorage`）取代 cookie，故 `WalletProvider.generateLink` 必须绑定 `HEAD` 的 `state`（且仍禁止调用方指定 `state`），并补 `ioRedis.del` 与 `bs58.decodeUnsafe` 校验。另注：`HEAD` `wallet.provider.tsx:48` Farcaster 跳转仍缺 `&state=` | **入口**：`GET /auth/oauth/WALLET?publicKey=<pk>` → `POST /auth/oauth/WALLET/exists`。**恶意输入**：(a) 用同一合法签名在 60s 内二次提交（重放）；(b) 传非 32 字节/非法 base58 公钥；(c) `state` 与签名载荷不匹配或复用旧 cookie/header `state`。**预期**：均拒绝（不发 JWT、Redis 键已删除）。**正常输入**：首次用新 `state` 签名并带对应 `oauth-state-token`。**预期**：**200** 放行一次 | 04 | 离线（`WalletProvider` mock Redis 单测） |
| `S-31-3` | OAuth 登录防双击竞态与失败友好提示<br>`v2.31.0` / `fac8de3ed` | `auth.controller.ts` `oauthLink` 非 `WALLET` 时复用既有 `login-*` `oauth_state` cookie；`auth.service.ts` `checkExists` 无效 `state` 改抛 `HttpException(..., 400)`；前端 `apple/github/google/oauth.provider.tsx` 加 `loading = useRef(false)` 防双击；`register.tsx` 捕获非 ok 展示 `sign_in_failed_try_again`（`initialize.sentry.next.basic.ts` 仅前端噪声过滤，不计安全项） | **分叉**。`HEAD` `register.tsx:55-90` 已有 `exchanging` ref 防重复兑换与错误态 UI；`auth.service.ts:523` 已抛 `BadRequestException('Invalid state')` (400)；**缺失**：4 个前端 provider 均无 `loading` ref；`auth.controller.ts:212` 无 `state` 复用（因 `HEAD` 用 `sessionStorage` 非 cookie，须票 04 裁决是否从请求头读取复用或仅靠前端 `loading` ref 防止） | 若后端改为从请求头读取并复用 caller 传入的 `state`，须严防 `WALLET` 与攻击者预置 `state`（登录 CSRF / session fixation）！仅前端 `loading` ref 无此风险 | **入口**：前端 Google/GitHub/Apple/Generic OAuth 登录按钮 + `POST /auth/oauth/:provider/exists`。**输入**：(a) 连续双击登录按钮；(b) 携带不匹配 `state` 回调 `/auth?provider=GOOGLE&code=x&state=bad`。**预期**：(a) 仅发起一次 `/auth/oauth/:provider` 请求；(b) 后端返回 **400**，前端停止 loading 并渲染可重试提示 | 04 | 离线（provider 组件单测 + `AuthService` 400 断言） |
| `S-31-4` | `loginOrRegisterProvider` / `checkExists` 拒绝空 `token` 或空 `user.id`<br>`v2.31.0` / `fac8de3ed` | `apps/backend/src/services/auth/auth.service.ts`：`loginOrRegisterProvider`（:203）改为 `if (!providerUser \|\| !providerUser.id)`；`checkExists`（:568-570）改为 `const user = !!token && (await providerInstance.getUser(token)); if (!user \|\| !user.id) throw 400` | **缺失**。`HEAD` `auth.service.ts:261` 仍为 `if (!providerUser)`，`:536-537` 仍为 `const user = await providerInstance.getUser(token); if (!user)`。因 `WalletProvider.getUser()` 失败时返回真值对象 `{ id: '', email: '' }`，缺失 `!user.id` 存在空 ID 账号碰撞/绕过风险！ | 无定制冲突，直接并入 `HEAD` | **入口**：`AuthService.checkExists()` 与 `loginOrRegisterProvider()`。**恶意输入**：mock provider 的 `getToken()` 返回 `''`，或 `getUser()` 返回 `{ id: '', email: '' }`。**预期**：抛出 `HttpException(..., 400)` / Error，**绝不**查询或创建 `providerId: ''` 用户 | 04 | 离线（`AuthService` 单测） |

---

## E. 随功能夹带的安全加固与新引入风险面（`S-F-*`，11 项）

| ID | 条目 / 提交 | 上游精确入口（文件 / 函数） | HEAD@658818611 现状 | 定制冲突 / 新发现残余风险 | 自拟可运行验收场景（入口·输入·预期） | 表面票 | 证据 / 协同 |
|---|---|---|---|---|---|---|---|
| `S-F-1` | 链接预览 SSRF / 协议 / 体量 / 频率加固 + LinkedIn URL<br>`v2.30.1` / `b475b8c1e`、`4fcbf49f2`、`5bcb34443` | `apps/backend/src/api/routes/posts.controller.ts` 新增 `GET /posts/link-preview`（`ThrottlerRealIpGuard` 300/h）；`libraries/nestjs-libraries/src/dtos/posts/link.preview.dto.ts`（`http`/`https`）；`extract.content.service.ts:fetchLinkPreview()`（`getSsrfSafeDispatcher()`、10s 超时、仅 `text/html`、`</head>` 或 1MB 截断、`TextDecoder` charset 容错、`og:image` 仅 `http(s):`）；`linkedin.dto.ts` `url` 强校验 `require_protocol: true` + `linkedin.provider.ts:buildArticle` 兜底；`settings.controller.ts` `POST /settings/auto-link-preview` 带 `Sections.ADMIN` | **缺失**。`HEAD` 无 `/posts/link-preview`、无 `fetchLinkPreview`、无 `LinkedinDto.url`、无 `autoLinkPreview`（仅旧 `extractContent` 已挂 `getSsrfSafeDispatcher()`） | **自审残余风险**：① `fetchLinkPreview` 未对 `302` 重定向目标逐跳调 `isSafePublicHttpsUrl`（若 `DISABLE_SSRF_PROTECTION=true` 或跳向非 `http(s):` 会失守），且返回 `response.url` 未校验 `http(s):` 协议即流入分享页 `href`（见 `S-F-2`）；② `buildArticle` 调用 `prepareMediaBuffer(preview.image)` → `readOrFetch(mediaUrl)`，实施时须实证 `readOrFetch` 也走 `ssrfSafeDispatcher`；③ `autoLinkPreview` 开启后，`firstLink()` 会将正文首条链接自动写入 `settings.url` 隐式触发后台抓取；④ `ThrottlerRealIpGuard` 依赖 `HEAD` `configureTrustedProxies` | **入口**：`GET /posts/link-preview?url=...`、`POST /posts`（LinkedIn）。**恶意输入**：(a) `http://127.0.0.1:5432`、`http://169.254.169.254/latest/meta-data`、`file:///etc/passwd`、`javascript:alert(1)`；(b) 302 跳 `10.0.0.1` 或返回 `og:image="data:image/svg+xml,..."` / `"file:///etc/passwd"`；(c) 10MB HTML 无 `</head>`；(d) 第 301 次/小时请求；(e) LinkedIn `url: "example.com"`。**预期**：(a)(e) **400**；(b) 返回 `{}` 或 `image: ""`；(c) ≤1MB 截断；(d) **429**。**正常输入**：公网 `https://example.com` HTML 含 `og:title`/`og:image`。**预期**：**200** 返回卡片字段 | 07 | 离线（本地 HTTP 桩 + DTO + Throttle 单测） |
| `S-F-2` | 分享页 `/p/[id]` 与编辑器链接预览卡片渲染与缓存<br>`v2.30.1` / `ecdd4b374`、`c74b5c08d` | `apps/backend/src/api/routes/public.controller.ts:getPreview()`；`posts.service.ts:getPreviewLinkCard()`（仅读已存 `settings.url` 或 `provider.linkPreviewUrl(settings)`，Redis 键 `link-preview:${url}` 1h）；`apps/frontend/src/app/(app)/(preview)/p/[id]/page.tsx`；`link.preview.card.tsx`（编辑器校验 `/^https?:\/\/\S+$/i`） | **缺失**。`HEAD` 无 `getPreviewLinkCard` 与分享页卡片 | **自审残余风险**：① `p/[id]/page.tsx` 直接渲染 `<a href={p.linkPreview.url}>`（`c74b5c08d` 改自 `settings.url`），未在前端再校验 `http(s):`；② Reddit `RedditSettingsDtoInner.url` 仍允许无 scheme `www.example.com` 及 `(post:...`，须确认 `fetchLinkPreview` 失败安全返回 `null` 并缓存防回源风暴；③ JSX 文本渲染自动转义无 `dangerouslySetInnerHTML`，**不可**改为 `innerHTML` | **入口**：`GET /public/posts/:id` 与 `/p/[id]` SSR。**恶意输入**：(a) 库内预置 `og:title="<script>alert(1)</script>"` 与 `p.linkPreview.url="javascript:alert(1)"`；(b) 无预览卡片字段时连续访问 5 次。**预期**：(a) 标题转义为纯文本，若合入前端协议守卫则拒绝 `javascript:` `href`；(b) 缓存命中仅 1 次抓取 | 07 | 离线（组件夹具 + `getPreviewLinkCard` 单测） |
| `S-F-3` | 管理员发送 **24 小时免登录删号链接**<br>`v2.27.0` `04215eb2f` → `v2.30.1` `9efaf51e7` → `v2.31.0` `8586d815c` | `users.controller.ts` `POST /user/impersonate/send-deletion-link`；`public.controller.ts` `POST /public/delete-account-link` 与 `POST /public/delete-account-link/delete`；`auth.service.ts` `sendDeletionLink()` / `getDeletionLink()` / `deleteAccountFromLink()` / `cancelBillingAndDeleteAccount()`；`auth.middleware.ts` 拒 `payload.type === 'delete-account'`；`proxy.ts` 放行 `/delete-account/`；`delete-account.link.tsx` | **缺失**。`HEAD` 仅保留已登录用户自身的 `POST /user/delete-account`（禁止 impersonate 时删除） | **极高风险（须票 04 重点裁决！）**：① **未域分离**：用 `JWT_SECRET` 签名而非类似 `HEAD` `signPasswordResetToken()` 的 HMAC 域分离密钥；② **免登录 + 24h + 无一次性吊销 + 无限流**：`9efaf51e7` 移除了登录与同账号校验，`8586d815c` 延至 24h，任何拿到邮件链接者即可注销并取消订阅；③ **PII 暴露与删号预言机**：`POST /public/delete-account-link` 免登录返回 `email`/`providerName`/`hasSubscription`/`hasAdditionalMembers`，且 `ignoreExpiration: true` 使过期链接仍可探测账号是否已删除；④ **商户共享账户灾难半径**：对带真实邮箱的共享账户误发并被点击，会删毁整个商户工作区、渠道、**私信会话**与**社交评论**；⑤ 邮件 HTML 直接插值 `${user.email}`；⑥ 与 `HEAD` `proxy.ts` `buildFrameAncestorsCsp` 同文件冲突，与 `auth.middleware.ts` header 优先分叉（须改用 `resolveRequestSessionAuth`） | **入口**：`POST /user/impersonate/send-deletion-link`、`POST /public/delete-account-link`、`POST /public/delete-account-link/delete`、任意鉴权接口。**恶意输入**：(a) 非 superadmin 或非 impersonate 调发链；(b) 把删号 JWT 当 `auth` header 请求 `/user/self`；(c) 把会话/重置 JWT 投递到 `/public/delete-account-link/delete`；(d) 过期链接/已删账号链接重复请求；(e) 共享账户发链测试（依裁决应禁用或强二次校验）。**预期**：(a)(c)(e) 拒绝（400/403）；(b) **403**；(d) 返回无效/不泄 PII（依裁决若保留须域分离 + 限流 + 短 TTL）。**正常输入**：受控测试单用户有效链接确认删除。**预期**：取消订阅并软删、再点返回已删 | 04 | 需库（双用户 + impersonate + 伪造/跨用途 token） |
| `S-F-4` | 渠道连接失败跳回 `redirectUrl`（防开放重定向）<br>`v2.30.1` / `d4f06d744` | `no.auth.integrations.controller.ts`（捕获 `NotEnoughScopes` 附 `returnURL`、`!body.code` 提前拦取消授权）；`integration.missing.scopes.ts` 透传 `returnURL`；`continue.integration.tsx` `failedReturnURL` + `<Redirect url={errorReturnURL} />` + X `denied` 映射 | **重叠**。`HEAD` `no.auth.integrations.controller.ts:55-76` 已对 `link` 分支回传 `returnURL: link.redirectUrl` 且 `continue.integration.tsx:243` 已跳回（兼容 `isChannelPopup()`）；**缺失/漏洞**：仪表盘 `GET /integrations/social/:integration?redirectUrl=...`（`integrations.controller.ts:271,325`）**未**调 `connectLinkRedirectHost()` 校验协议与 `#`，一旦 `d4f06d744` 回传给 `router.push(errorReturnURL)` 即形成 **Open Redirect / `javascript:` 执行风险**！且缺非 `link` 分支 `!body.code` 提前拦截与 X `denied` 映射 | 须在 `integrations.controller.ts` 对 `redirectUrl` 强制调用 `connectLinkRedirectHost()`（或同源/白名单校验），且 `continue.integration.tsx` 的 `failedReturnURL` 须确认 `isChannelPopup()` 优先于重定向！票 05 顺带核对 `publish-task-gateway-web-api` / 商户前端传的 `redirectUrl` 格式 | **入口**：`GET /integrations/social/x?redirectUrl=...`、`POST /integrations/social-connect/x`。**恶意输入**：(a) `redirectUrl=javascript:alert(1)` 或 `https://evil.example#frag`；(b) 无 `code` 的取消回调。**预期**：(a) **400** 拒存（不进入 `Redirect`）；(b) 返回 409/400 `Authentication failed`。**正常输入**：合法 `https://app.example/cb?foo=1` 的 `connectLink` 失败回调。**预期**：带 `?foo=1&failed=<provider>&msg=...` 跳回 | 05 | 离线（`connectLinkRedirectHost` + 控制器 + 组件单测） |
| `S-F-5` | 视频裁剪仅限媒体库（域名检查放宽风险）<br>`v2.30.1` / `528a24a7c` + `b7c57fd23` | `clipping.service.ts`：`528a24a7c` 删 YouTube/Oxylabs 改 `this.storage.isStoredUrl(url) && /\.(mp4\|mov)$/i`；`b7c57fd23` **移除** `isStoredUrl`，改为 `getMediaByPath(org, url)` 查库放行旧公网域名；新增 `clipping.workflow.v2.ts` 与 `media.repository.ts:getMediaByPath` | **分叉**。`HEAD` `clipping.service.ts:144-156` 仍为 `isYoutubeUrl(url)`；**关键阻断**：`HEAD` `AzureBlobStorage` **没有** `signDownloadUrl` 与 `signUploadUrl`，若 `STORAGE_PROVIDER=azure`（`fbr-env-project` dev 现况）则裁剪入口直接 503 | **自审残余风险**：`b7c57fd23` 去掉 `isStoredUrl` 后，若 DB `Media` 行存有任意外部 URL（如历史数据或配合 `S-28-3` `save-media`），`signSource(url)` 执行 `url.split('/').pop()!` 直接对末段签发我方存储桶下载签名！合并须至少限制 `media.path` 属于允许的历史存储域名列表或校验对象键正则，并与票 07 裁决是否对 Azure 实现预签名或维持 503 | **入口**：`ClippingService.start()` / `submitAnalyse()`（及 MCP `clippingTool`）。**恶意输入**：(a) 外部 `https://youtube.com/watch?v=1` 或 `https://evil.example/a.mp4`；(b) 他组织的合法媒体库 `.mp4` URL；(c) 本组织 `Media` 行被写入外部域名但末段撞名（`https://evil.example/<other-org-file>.mp4`）；(d) `.png` / `status='processing'` 视频。**预期**：全部 **400** 拒绝。**正常输入**：本组织我方域名已完成 `.mp4`/`.mov`（在 Cloudflare R2 模式下）。**预期**：发起 `clippingWorkflowV2` | 07 | 离线（单测）+ **外部待验**（若启用裁剪，须配 RunPod `ALLOWED_SOURCE_HOSTS` 并实桶验签） |
| `S-F-6` | Telegram 共享队列 `/connect`（含 `@bot`）Redis `NX` 配对保护<br>`v2.27.0` `378355595` + `v2.30.1` `6a49a3ce6` | `libraries/nestjs-libraries/src/integrations/social/telegram.provider.ts`：正则 `/^\/connect(?:@\w+)? (\w+)$/`，`ioRedis.set('telegramPair:'+word, chatId, 'EX', 3600, 'NX')` 锁定首个发言群，配对后 `del` 消息键 | **缺失**。`HEAD` `telegram.provider.ts:129-135` 仍精确匹配 `/connect ${query.word}`，无 Redis 共享轮询缓存 | `NX` 防后发恶意群抢覆，但仍依赖 `query.word` 足够随机不可枚举及后续 `botIsAdmin` 校验；无 fork 冲突，须核实 `word` 由 `makeSecureId` 生成 | **入口**：`TelegramProvider` 连接轮询。**恶意输入**：(a) A 群先发 `/connect <word>` 后，B 群再发 `/connect <word>` 试图劫持；(b) `/connect@otherbot <word> extra`。**预期**：(a) `telegramPair:<word>` 保持 A 群不变；(b) 正则不匹配。**正常输入**：弹窗 2 读取消息并写入 Redis，弹窗 1 正常配对且消费后删除 `telegramPairMessage` | 05 | 离线（mock bot + Redis 并发单测） |
| `S-F-7` | 公共 API / MCP 修改未发布帖日期（组织归属与策略门禁）<br>`v2.30.1` / `0c53b6c8e` + `045701b3b` | `public.integrations.controller.ts` `PUT /public/v1/posts/:id/date`、`post.date.tool.ts` `postDateTool`、`update.post.date.dto.ts`（`@IsDateString`、`@IsTimeZone`）；`posts.service.ts` 抽 `getUnpublishedPost(orgId, postId)` + `updatePostDate()` | **缺失**。`HEAD` 无该公共 API / MCP 工具；但 `HEAD` `posts.service.ts:changeDate` **有自定义 `assertScheduleAllowed`（`CheckBrowserSchedulePolicy` 浏览器发布渠道门禁）** | **重要 fork 冲突！** 若 `updatePostDate` 照抄上游直接调 `this.changeDate(orgId, root.id, ..., 'update')` 不传 `assertScheduleAllowed` / `user`，可能绕过 fork 对**浏览器发布渠道**（SAU）的排程授权门禁或签名不匹配！须票 06 裁决 | **入口**：`PUT /public/v1/posts/:id/date` 与 MCP `postDateTool`。**恶意输入**：(a) 组织 A 改组织 B 帖子日期；(b) 改已发布/过期/评论子帖日期；(c) 过去日期；(d) 传 `timezone` 但 `date` 带 `Z`/`+08:00` 或非法 IANA 时区；(e) 无权限操作浏览器发布渠道。**预期**：(a)(b) 404/400；(c)(d) 400；(e) 依票 06 裁决拒绝。**正常输入**：未来 UTC 或无偏移本地时间 + 合法 IANA 时区改本组织未发布主帖。**预期**：**200** 返回新 UTC 时间 | 06 | 需库（双组织 + 浏览器渠道种子） |
| `S-F-8` | 公共 API / MCP 帖子列表分页与 `includeAttachments` 投影<br>`v2.30.1` / `f4d5e62eb` + `359747a6d` | `public.integrations.controller.ts` `GET /public/v1/posts`（每页 100）；`posts.list.tool.ts`（每页 50）；`posts.service.ts:getPostsPage()`；`get.posts.dto.ts` 新增 `page`（`@Min(0) @Transform(parseInt)`）与 `includeAttachments` | **缺失**。`HEAD` `public.integrations.controller.ts:141-147` 仍直调 `getPosts` 无分页无 `includeAttachments` | **自审残余风险**：① 不传 `page` 时仍无上限返回；② `page` 缺 `@IsInt()` / 上界且 `parseInt('1abc', 10) === 1`；③ 内存中全量查出再 `.slice()`（未下推 DB 分页，超宽时间窗仍可消耗大量内存）；④ `includeAttachments` 做 `try/catch JSON.parse` 与白名单投影（仅 `id/path/alt/thumbnail/thumbnailTimestamp`），不泄额外字段 | **入口**：`GET /public/v1/posts`。**恶意输入**：(a) `page=-1`、`page=abc`、`page=1.5`；(b) `includeAttachments=true` 时库内 `image` 为坏 JSON 或含额外私密键 `{ path, secret: "x" }`。**预期**：(a) `-1`/`abc` 返回 **400**（若补 `@IsInt()` 则 `1.5`/`1abc` 亦 400）；(b) 不崩溃且返回附件不含 `secret` 键。**正常输入**：`page=0` 返回 ≤100 条并带 `total`/`hasMore` | 08 | 离线（DTO + `getPostsPage` 单测） |
| `S-F-9` | 模拟登录展示认证方式与 `/user/self` 增 `orgName`<br>`v2.27.0` / `f9aa228d0` | `apps/backend/src/api/routes/users.controller.ts:getSelf` 增 `orgName: organization.name`；`impersonate.tsx` 展示 `providerName`（`LOCAL → PASSWORD`） | **缺失**。`HEAD` `users.controller.ts:100` 无 `orgName` | `GET /user/impersonate` 已有 `!user.isSuperAdmin` 拦截且 `users.repository.ts:getImpersonateUser` 仅 select 必要字段不泄密码/token。须在 **商户共享账户** 模型下核实 `GENERIC`（SSO）显示口径与保留 `canSeeApiKey` | **入口**：`GET /user/impersonate?name=...`、`GET /user/self`。**恶意输入**：普通 USER 或普通 ADMIN 调 `GET /user/impersonate`。**预期**：**400 Unauthorized**。**正常输入**：superadmin 调查，返回不含 `password` 且显示 `providerName`；`/user/self` 含 `orgName` 且保留 `canSeeApiKey` 限制 | 04 | 需库 |
| `S-F-10` | Provider 失败日志脱敏与流序列化防护<br>`v2.27.0` `b8ab3face`、`fa03251eb`、`d1a6f8a78`、`a95b6b17d`、`fb70122ac` + `v2.30.1` `b85f0dcfd`、`e9cf4e6a4` | `youtube.provider.ts`（`typeof data?.pipe === 'function'` 避免序列化流）、`social.abstract.ts`（`stripQuery(url)` 去 query 再传 `handleErrors`）、`reddit.provider.ts`（剥离 `<script>/<style>` 与 HTML 截断 2000 字符）、`instagram.provider.ts`（`a95b6b17d` 与 `e9cf4e6a4`） | **缺失** | **自审凭据泄漏隐患！** `a95b6b17d`（`igLogRecentMediaMatch`）与 `e9cf4e6a4`（`mention`）均把 `&access_token=${accessToken}` 拼在请求 URL 中，同时在 `catch (e)` 里直接 `console.error(..., e)` / `console.log(err)`！若异常对象带 URL 或 headers，会明文落盘平台 token！实施时应脱敏（仅记 `err?.message` 并剔除 `access_token`） | **入口**：mock `YoutubeProvider` 流错误、`SocialAbstract.fetch` 带 `?access_token=SECRET` 的失败 URL、`InstagramProvider.mention` 网络抛错、`RedditProvider.handleErrors` 大段 HTML。**预期**：日志不含 `SECRET` / `access_token` 值、不倾倒 stream 内部对象、Reddit 日志剥标签并 ≤2000 字符 | 06 | 离线（provider 单测 + spy `console.error/log`） |
| `S-F-11` | MCP Apps Widget 沙箱防护与 Dub ID 正则清洗<br>`v2.27.0` `09f90097c`/`70915972b`/`0197185d8`/`43a71f182` + `v2.30.1` `4268591df` | `start.mcp.ts`（CSP `resourceDomains`）、`analytics.widget.ts` / `posts.widget.ts`（`JSON.stringify().replace(/</g,'\\u003c')`、`web()` 仅允 `^https?://`、`DOMParser` 仅读 `body.textContent`、CSS 变量正则）；`billing.subscribe.dto.ts` `dub` 正则 `/^[\w-]{1,100}$/` | **缺失** | `start.mcp.ts` 在 `0197185d8` 中向 `resourceDomains` 新增了 `https://imagedelivery.net`（若自托管不用可由票 08 裁决移除）；`Azure` 模式下 `storageOrigin` 自动取 Azure blob 域名；widget 内 `postMessage(..., '*')` 仅向宿主发 JSON-RPC（MCP 沙箱标准），`styles.css.fonts` 仅信任宿主样式；`icon.src` 拼接 `post.platform` 来源于受控枚举 | **入口**：`BillingSubscribeDto` 校验 + widget JS 逻辑夹具。**恶意输入**：(a) `dub: "abc;drop"`, `dub: "a".repeat(101)`；(b) widget 输入 `previewUrl: "javascript:alert(1)"`、`content: "<img src=x onerror=alert(1)>"`、`frontendUrl: "</script><script>x"`。**预期**：(a) `dub` 被清洗为 `undefined`；(b) `web()` 返回 `null`、HTML 仅提取纯文本、`</script>` 被 `\u003c` 转义 | 08 | 离线（DTO + widget HTML 夹具单测） |

> 注：`v2.30.1` `4fcbf49f2` 以外，其余非安全提交如 `1be28e4cf`（IG 音量 1..100）、`fe070b0af`（X OAuth 2.0 开关 `X_OAUTH_VERSION`，含 PKCE，需注意默认仍为 OAuth 1.0a 且密钥走既有加密存储）、`7678c64e9`（IG `paid_partnership` 布尔参数）均已在下方 105 提交台账中核验登记，无新增独立安全漏洞项。

---

## Node `22.24.0` 全仓版本锁点核对清单（对应 `S-30-1`）

| 路径 | 当前 `HEAD@658818611` 值 | `refs/tags/v2.31.0` 值 | 处置建议 |
|---|---|---|---|
| `package.json:10`（`engines.node`） | `"22.23.4"` | `"22.24.0"` | 随上游升至 `22.24.0` |
| `package.json:297`（`volta.node`） | `"22.23.4"` | （无 `volta` 段） | **fork 独有**，同步升至 `22.24.0` |
| `Dockerfile.dev:1` | `node:22.23.4-bookworm-slim` | `node:22.24.0-bookworm-slim` | 随上游升至 `22.24.0` |
| `k8s/Dockerfile:3`（`ARG NODE_VERSION`） | `22.23.4` | （无此文件） | **fork 生产镜像**，必升 `22.24.0` |
| `k8s/tests/acr-task.test.rb:20,36` | `'22.23.4'` | （无此文件） | 同步升 `22.24.0` |
| `k8s/tests/build-pipeline.test.sh:97` | `"22.23.4"` | （无此文件） | 同步升 `22.24.0` |
| `k8s/tests/cache-layers.test.sh:66,68,181` | 夹具将 `22.23.4` 替换为 `22.24.0`（`:181` 为旧 override 串） | （无此文件） | 同步调整替换目标（如 `22.24.0 -> 22.24.1`） |
| `k8s/tests/lib/fixture.sh:68` | `"node": "22.23.4"` | （无此文件） | 同步升 `22.24.0` |
| `tests/replay/fixtures/provenance.json:30` | `"node": "v22.23.4"` | （无此文件） | 在 Node `22.24.0` 重跑 Temporal 回放后再更新或保留历史说明 |
| `docs/social-comment-deployment-and-recovery.md:9` | `Node 22.23.4` | （无此文件） | 实施阶段同步文档 |
| `docs/social-comment-acceptance.md:29` | 历史记录 `Node 22.22.3, below the 22.23.4 image pin` | （无此文件） | 历史事实，按需补充新版本说明 |
| `.scratch/local-ui-mock/README.md:31` | `Node.js 22.23.4` | （无此文件） | 可选同步 |

---

## `v2.26.4` 安全基线回归检查表（对照 `postiz-v2.26.4-wayfinder/assets/03-security-ledger.md` 全部 28 项）

本节核实 `v2.26.4` 的 28 项安全基线在 `HEAD@658818611` 的**真实已落地状态**，并标出哪些文件被 `refs/tags/v2.26.4..refs/tags/v2.31.0` **再次修改**（存在合并回归风险）。

### A. 被 `v2.26.4..v2.31.0` 再次触及的基线项（15 项直接 + 1 项间接 = 16 项，合并必测回归）

| v2.26.4 ID | 主题 | `HEAD@658818611` 真实状态 | 再改文件 ← 上游提交 SHA | 回归风险与必须保留的 `HEAD` 机制 |
|---|---|---|---|---|
| `S-C1` | `?loggedAuth=` 仅限 `/provider/` | **已落地**（`custom.fetch.func.ts:31-32` 已门控 `pathname?.startsWith('/provider/')`） | `apps/frontend/src/proxy.ts` ← `04215eb2f` | 中。`proxy.ts` 勿被上游删掉 `buildFrameAncestorsCsp`（关联 `S-H1`） |
| `S-C2` | cookie/header 鉴权优先级与 `/user/switch` | **已定制落地**（`auth.middleware.ts:33-68` `resolveRequestSessionAuth` header 优先 + 跨用户冲突 403；`users.controller.ts:211` `getRequestUserId` 同序） | `auth.middleware.ts` ← `04215eb2f, f8251805f, 7d7a83b9c`；`users.controller.ts` ← `f9aa228d0, 04215eb2f, 9efaf51e7` | **极高**。绝不可被上游 `req.cookies.auth \|\| req.headers.auth` 覆盖（会破坏 tab 会话与商户共享账户） |
| `S-H1` | OAuth 同意页与全站防框 CSP | **已定制落地**（迁至 `proxy.ts:143` + `frame-ancestors.ts:buildFrameAncestorsCsp(FRAME_ANCESTORS_EXTRA)`） | `apps/frontend/src/proxy.ts` ← `04215eb2f`（**间接关联**） | **高**。`proxy.ts` 对 `/delete-account/` 的提前 return 仍在外层 `proxy()` 统一设置 `Content-Security-Policy`；勿改回 `next.config.js` 硬编码 `SAMEORIGIN` 破坏 `merchant.connexup-dev.net` 嵌入 |
| `S-M2` | `canSeeApiKey` 隔离超级管理员 org API key | **已落地**（`organization.service.ts:98` + `users.controller.ts:125`） | `organization.service.ts` ← `5bcb34443`；`users.controller.ts` ← `f9aa228d0, 04215eb2f, 9efaf51e7` | 中。合并 `orgName` 时保留 `canSeeApiKey` 调用 |
| `S-M3` | 会话 JWT 365d + `sessionsValidAfter` 吊销线 | **已落地**（`auth.service.ts:signJwt` 含 `expiresIn:'365d'` 与 `jti`；`auth.middleware.ts:132` 调 `issuedBefore`；`users.repository.ts:181,246,250`） | `helpers/auth/auth.service.ts` ← `04215eb2f`；`backend/auth/auth.service.ts` ← 8 提交；`auth.middleware.ts` ← 3 提交；`users.repository.ts` ← `04215eb2f`；`schema.prisma` ← `a46b97807, 5bcb34443` | **极高**。须保留 `jti`、`sessionsValidAfter`、`issuedBefore`；`schema.prisma` 勿丢列 |
| `S-M4` | 重置链接 20m 一次性 | **已加强落地**（`signPasswordResetToken` HMAC 域分离 + `resetVersion` 精准版本吊销，已无旧格式回退） | `backend/auth/auth.service.ts` ← 8 提交 | **极高**。绝不可退回上游 `JWT_SECRET` + `type: 'forgot'` |
| `S-M5` | `/public/stream` 仅代理本服务器存储（含 Azure） | **已落地**（`public.controller.ts:249` `this._mediaService.isStoredUrl(url)`；`azure.storage.ts:288` 已实现） | `public.controller.ts` ← `04215eb2f, ecdd4b374, 9efaf51e7` | 中。新增 `delete-account-link` 与 `getPreview` 时保留 `streamFile` 的 `isStoredUrl` 校验 |
| `S-L5` | `getUserByEmail` 防 Postgres ILIKE 通配符 | **已加强落地**（`users.repository.ts:124-145` 转义 `[\\%_]` + `take:50` + 精确比对） | `users.repository.ts` ← `04215eb2f` | 低。保留 `HEAD` 的转义逻辑（比上游更强） |
| `S-T1` | `forgotReturn` 拒绝非重置 token | **已加强落地**（同 `S-M4` 域分离密钥） | `backend/auth/auth.service.ts` ← 8 提交 | **极高**。同 `S-M4` |
| `S-T2` | 会话中间件拒重置/激活/非会话 token | **已落地**（`verifySessionJWT` 拒 `expires`/`timeLimit`/`purpose`/`activated !== true`） | `auth.middleware.ts` ← 3 提交 | **极高**。须保留 `verifySessionJWT`（且新 `delete-account` token 须走域分离或显式拒签） |
| `S-V1` | 成员移除/重加吊销 OAuth 授权 | **已落地**（`organization.repository.ts:510,791,805`） | `organization.repository.ts` ← `5bcb34443` | 中。合并 `autoLinkPreview` 时保留 `revokeOAuthAuthorizations` |
| `S-V3` | Chatbase SSO `paymentId` 仅管理员可见 | **已落地**（`users.controller.ts:2,66` `canSeeBillingAccount`） | `users.controller.ts` ← `f9aa228d0, 04215eb2f, 9efaf51e7` | 中。保留 `canSeeBillingAccount` |
| `S-V6` | AutoPost 套餐门禁 | **已落地**（`autopost.controller.ts:41,51,79` + `Sections.AUTO_POST` + `subscription.exception.ts:72`） | `subscription.exception.ts` ← `f8251805f` | 中。补 `Sections.AI` 时保留 `Sections.AUTO_POST` 与 `canManageBillingUi` |
| `S-V7` | 评论组织隔离 | **已落地**（`posts.controller.ts:95` + `posts.service.ts:2150` 传 `org.id`） | `posts.controller.ts` ← `f8251805f, b475b8c1e, 4fcbf49f2`；`posts.service.ts` ← 8 提交 | 中。保留 `org.id` 透传 |
| `S-V8` | compose 端口绑 `127.0.0.1` | **已落地**（`docker-compose.yaml` spotlight/temporal/ui 与 `docker-compose.dev.yaml` 全服务均绑 `127.0.0.1`） | `docker-compose.yaml` ← `fe070b0af` | 低。仅增 `X_OAUTH_*` env，勿动 `ports:` |
| `S-V9` | `/public/stream` 禁压缩 + 条件 `Content-Length` | **已落地**（`public.controller.ts:265-330` 含 `accept-encoding: identity`、手动重定向逐跳校验、CSP `sandbox`） | `public.controller.ts` ← `04215eb2f, ecdd4b374, 9efaf51e7` | 中。合并 `public.controller.ts` 时保留整段 `streamFile` |

### B. 未被 `v2.26.4..v2.31.0` 触及的基线项（12 项，无直接合并冲突）

`S-C3`（`agent.chat.tsx:183` 已转义）、`S-C4`（`permissions.guard.ts:28` `startsWith('/auth/')`）、`S-M1`（`extension/manifest.json` 已 2.0.1 且收敛 `externally_connectable`）、`S-L1`（`third-party.controller.ts:116` `isDashboardCallable`）、`S-L2`（`oauth.controller.ts:70` 仅回 `path`）、`S-L3`（`oauth.service.ts:114` `checkPicture`）、`S-L4`（`oauth.repository.ts:289` `select` 收窄）、`S-L6`（`create.org.user.dto.ts` `o.provider === 'LOCAL' \|\| !o.providerToken`）、`S-V2`（`oauth.service.ts:588,765,851` `findActiveAuthorization` + `public.auth.middleware.ts:20,84` 真实 role）、`S-V4`（`oauth.service.ts:599-603` `canSeeBilling`）、`S-V5`（`billing.controller.ts:155` sync 无守卫、`:198` GET / 有 ADMIN 守卫）、`S-V10`（`permissions.service.ts:67` 无 billing 仍拦非管理员 ADMIN section）。

---

## 外部仓库只读契约核查

- **`fbr-env-project`**（仅查非 secret 的 `azure/dev/kube/resource/app/postiz/04-postiz.yml` 等清单；`azure/uat/`、`azure/datauat/` 下未见 `postiz` 目录）：
  - 当前 `dev` ConfigMap：`FRONTEND_URL="https://postiz.connexup-dev.net"`、`FRAME_ANCESTORS_EXTRA="https://merchant.connexup-dev.net"`、`STORAGE_PROVIDER="azure"`、`AZURE_CONTAINER="postiz"`。
  - **未配置**（若开启需另提 ConfigMap 变更）：`MAIN_URL`、`CANVA_APP_ORIGIN`、`NOT_SECURED`、`DISABLE_REGISTRATION`、`DISALLOW_PLUS`、`DISALLOW_DISPOSABLE_EMAILS`、`X_OAUTH_VERSION`、`RUNPOD_*`、`STRIPE_*`。
  - 因 `STORAGE_PROVIDER="azure"`：`S-F-5`（clipping 需要 `signDownloadUrl`/`signUploadUrl`）当前不可用于 Azure；`S-F-11`（MCP widget CSP `storageOrigin`）会自动指向 Azure blob origin。
  - **Node `22.24.0`**：须确认 `k8s/Dockerfile`（`ARG NODE_VERSION=22.23.4`）与 ACR 构建任务随 `package.json` 同步切到 `22.24.0`（对应票 09）。
- **`social-auto-upload`**：只读 `git grep` 未命中 `save-media`、`multipart`、`delete-account`、`social-connect`、`/api/posts`，与 `S-28-3`/`S-28-6`/`S-F-3` 无直接耦合；浏览器发布渠道排程门禁（`CheckBrowserSchedulePolicy`）与 `S-F-7` 交叉。
- **`publish-task-gateway-web-api`**：代码不在当前挂载工作区；票 05/07 实施前须人工/跨仓确认其不调用 `POST /media/save-media`（`S-28-3`）、不传非法 `redirectUrl`（`S-F-4`）、不依赖无 `STRIPE` 以外的 `PUT /webhooks/` 新建行为（`S-28-1`）。

---

## 全部 105 个提交审计台账（`refs/tags/v2.26.4..refs/tags/v2.31.0`）

共 **105** 个提交：**61** 个非合并提交 + **44** 个合并提交（合并提交除 `9440ed8ac` 外均无额外冲突解算 diff）。

### `v2.27.0`（49 提交：28 非合并 + 21 合并）

| # | 类型 | SHA | 日期 | 提交摘要 | 安全分类 / 关联 ID |
|---:|---|---|---|---|---|
| 001 | COMMIT | `d1a6f8a78` | 2026-12-11 | chore(reddit): log Reddit's status and response text when a request fails | 夹带加固（日志截断剥 HTML）→ `S-F-10` |
| 002 | MERGE | `9ee374326` | 2026-12-11 | Merge PR #82 `chore/reddit-failed-request-logs` | 无额外 diff |
| 003 | COMMIT | `09f90097c` | 2026-12-11 | feat(mcp): analytics and posts widgets, display mode for ChatGPT and Claude | 夹带加固（widget CSP/XSS 防护）→ `S-F-11` |
| 004 | COMMIT | `972d25891` | 2026-12-11 | fix(mcp): show analytics inline, more padding in the widgets | 非安全（UI 样式/布局） |
| 005 | COMMIT | `70915972b` | 2026-12-11 | feat(mcp): post view in the analytics widget, widgets open full screen | 夹带加固（`web()`/`DOMParser`/CSP）→ `S-F-11` |
| 006 | COMMIT | `0197185d8` | 2026-12-11 | feat(mcp): redesigned posts widget with channel avatars | 夹带加固（CSS 变量正则/`imagedelivery.net` CSP）→ `S-F-11` |
| 007 | COMMIT | `43a71f182` | 2026-12-11 | fix(mcp): posts widget reads created posts from the tool result | 夹带（widget 配套）→ `S-F-11` |
| 008 | COMMIT | `6c453a2dc` | 2026-12-11 | fix(billing): tell customers with an unpaid invoice that cancelling ends access immediately | 非安全（计费提示） |
| 009 | MERGE | `89929df52` | 2026-12-11 | Merge PR #84 `fix/cancel-unpaid-invoice-message` | 无额外 diff |
| 010 | COMMIT | `fe070b0af` | 2026-12-09 | feat(x): OAuth 2.0 sign-in behind X_OAUTH_VERSION | 非安全（功能开关默认关；触 `docker-compose.yaml`，入 `S-V8` 回归） |
| 011 | MERGE | `46e9fdd30` | 2026-12-11 | Merge PR #83 `feat/x-oauth2` | 无额外 diff |
| 012 | COMMIT | `9e77f1266` | 2026-12-11 | fix(calendar): keep post status badges under the sticky day headers | 非安全（CSS z-index） |
| 013 | COMMIT | `f30805822` | 2026-12-12 | docs: rewrite GAdvisory guidance in CLAUDE.md | 非安全（文档；注意 `HEAD` `CLAUDE.md` 为软链） |
| 014 | MERGE | `9ad496e47` | 2026-12-12 | Merge PR #88 `docs/claude-md-gadvisory` | 无额外 diff |
| 015 | COMMIT | `378355595` | 2026-12-12 | fix(telegram): accept /connect@<bot> <code> in the connect dialog | 夹带加固（精确匹配 code）→ `S-F-6` |
| 016 | MERGE | `cf563b961` | 2026-12-13 | Merge PR #87 `fix/telegram-connect-bot-suffix` | 无额外 diff |
| 017 | COMMIT | `108c98b69` | 2026-12-13 | fix(reddit): retry the media upload lease when Reddit blocks it, send it form-urlencoded | 非安全（上传重试/编码） |
| 018 | MERGE | `331979934` | 2026-12-13 | Merge PR #93 `fix/reddit-media-upload-block` | 无额外 diff |
| 019 | COMMIT | `7678c64e9` | 2026-12-14 | feat(instagram): add Paid partnership label option | 非安全（布尔参数 `paid_partnership`） |
| 020 | MERGE | `b21ff032e` | 2026-12-14 | Merge PR #94 `feat/instagram-paid-partnership` | 无额外 diff |
| 021 | COMMIT | `de17c6248` | 2026-12-14 | feat(integrations): suggest a reconnect for features a channel was connected without | 非安全（重新授权提示基建） |
| 022 | COMMIT | `ff98d98ef` | 2026-12-14 | feat(integrations): report reconnectSuggested on the public API and MCP channel lists | 非安全（布尔状态透出） |
| 023 | COMMIT | `0304b4481` | 2026-12-14 | feat(integrations): calendar suggests every missing feature, same page rule as the channel list | 非安全（UI 规则对齐） |
| 024 | COMMIT | `f9aa228d0` | 2026-12-14 | feat(impersonate): show auth method in user lookup and impersonated user details | 夹带信息面 → `S-F-9`（触 `users.controller.ts`） |
| 025 | MERGE | `4c13c522a` | 2026-12-14 | Merge PR #96 `feat/impersonate-auth-method` | 无额外 diff |
| 026 | MERGE | `9440ed8ac` | 2026-12-14 | Merge `origin/main` into `feat/reconnect-suggested-infra` | 唯一冲突合并（仅多语言 JSON + `i18n.lock` 键并集） |
| 027 | MERGE | `0f90c85b6` | 2026-12-15 | Merge PR #95 `feat/reconnect-suggested-infra` | 无额外 diff |
| 028 | COMMIT | `6ce915195` | 2026-12-14 | feat(billing): explain unused-credit handling when switching yearly to monthly | 非安全（文案） |
| 029 | MERGE | `7da4cffeb` | 2026-12-15 | Merge PR #97 `feat/yearly-to-monthly-credit-notice` | 无额外 diff |
| 030 | COMMIT | `b8ab3face` | 2026-11-15 | fix(youtube): log the raw error when setting the thumbnail fails | 夹带日志风险面 → `S-F-10` |
| 031 | COMMIT | `fa03251eb` | 2026-11-15 | fix(youtube): do not serialize a stream body in the thumbnail error log | 夹带加固（避免流序列化日志炸弹）→ `S-F-10` |
| 032 | MERGE | `e29062a05` | 2026-12-04 | Merge branch `main` into `fix/youtube-thumbnail-error-log` | 无额外 diff |
| 033 | MERGE | `10385bad2` | 2026-12-15 | Merge PR #15 `fix/youtube-thumbnail-error-log` | 无额外 diff |
| 034 | COMMIT | `de19a2838` | 2026-12-14 | fix(integrations): name the expected account when a reconnect returns another one | 非安全（已核实 `migrateIntegration` 限 `org` 内查） |
| 035 | MERGE | `8b2ada402` | 2026-12-15 | Merge PR #98 `fix/reconnect-wrong-account-message` | 无额外 diff |
| 036 | COMMIT | `fb70122ac` | 2026-12-15 | fix(youtube): clear connect errors for accounts without a channel or suspended | 夹带错误处理（无敏感字段透出）→ `S-F-10` |
| 037 | MERGE | `73a621ee6` | 2026-12-15 | Merge PR #100 `fix/youtube-connect-error-messages` | 无额外 diff |
| 038 | COMMIT | `d67137b64` | 2026-12-14 | fix(x): retry media uploads on transient 5xx responses | 非安全（重试逻辑） |
| 039 | MERGE | `c15b4c05d` | 2026-12-15 | Merge PR #99 `fix/x-media-upload-5xx-retry` | 无额外 diff |
| 040 | COMMIT | `c65cc5881` | 2026-12-16 | fix(tiktok-business): ask for user.insights and suggest a reconnect from the analytics page | 非安全（scope 与重连提示） |
| 041 | MERGE | `69dcd61d7` | 2026-12-16 | Merge PR #103 `fix/tiktok-business-insights-feature` | 无额外 diff |
| 042 | COMMIT | `04215eb2f` | 2026-12-15 | feat(account): admins send a deletion link the user confirms | 夹带高危安全面 → `S-F-3` |
| 043 | MERGE | `1a298a3f0` | 2026-12-16 | Merge PR #102 `feat/account-deletion-link` | 无额外 diff |
| 044 | COMMIT | `a46b97807` | 2026-12-16 | feat(reddit): history scope for image and video post links, and a note when Reddit gives none | 非安全（新工作流 `postWorkflowV113` + `Post.note`；触 `posts.service.ts`/`schema.prisma`） |
| 045 | MERGE | `f5cfba60e` | 2026-12-17 | Merge PR #104 `feat/reddit-media-post-links` | 无额外 diff |
| 046 | COMMIT | `a95b6b17d` | 2026-12-17 | fix(instagram): log whether a post blocked at media_publish is live, by caption | 夹带日志风险面（`access_token` URL 异常打印）→ `S-F-10` |
| 047 | MERGE | `5c3250f70` | 2026-12-17 | Merge PR #105 `fix/instagram-blocked-recent-media-log` | 无额外 diff |
| 048 | COMMIT | `f8251805f` | 2026-12-17 | fix(backend): stricter request, upload and plan checks | **安全修复** → `S-27-1`..`S-27-7` |
| 049 | MERGE | `b512aa97d` | 2026-12-17 | Merge PR #106 `fix/request-and-plan-checks`（`refs/tags/v2.27.0`） | 无额外 diff |

### `v2.28.0`（2 提交：1 非合并 + 1 合并）

| # | 类型 | SHA | 日期 | 提交摘要 | 安全分类 / 关联 ID |
|---:|---|---|---|---|---|
| 050 | COMMIT | `7d7a83b9c` | 2026-12-17 | fix(backend): ownership and binding checks on webhooks, uploads and channel connect | **安全修复** → `S-28-1`..`S-28-6` |
| 051 | MERGE | `f9b999865` | 2026-12-17 | Merge PR #107 `fix/ownership-and-binding-checks`（`refs/tags/v2.28.0`） | 无额外 diff |

### `v2.30.0`（7 提交：4 非合并 + 3 合并）

| # | 类型 | SHA | 日期 | 提交摘要 | 安全分类 / 关联 ID |
|---:|---|---|---|---|---|
| 052 | COMMIT | `6d378aec6` | 2026-12-17 | feat(auth): optional block for sign-ups from disposable email domains | **安全加固** → `S-30-3`、`S-30-4` |
| 053 | MERGE | `ad0f8bf30` | 2026-12-17 | Merge PR #109 `feat/disallow-disposable-emails` | 无额外 diff |
| 054 | COMMIT | `7452a852e` | 2026-12-17 | feat(auth): take the disposable email lists from maintained packages | **安全加固 / 依赖** → `S-30-3`、`S-30-5` |
| 055 | MERGE | `72275330d` | 2026-12-17 | Merge PR #110 `feat/disposable-emails-packages` | 无额外 diff |
| 056 | COMMIT | `9ab9c6010` | 2026-12-17 | fix(auth): a bad activation code is refused, not a 500 | **安全修复** → `S-30-2` |
| 057 | MERGE | `2a513570c` | 2026-12-17 | Merge PR #111 `fix/activate-bad-token-500` | 无额外 diff |
| 058 | COMMIT | `9b382b32c` | 2026-12-18 | chore: Node 22.24.0 (security release of 2026-12-09)（`refs/tags/v2.30.0`） | **安全更新** → `S-30-1` |

### `v2.30.1`（43 提交：25 非合并 + 18 合并）

| # | 类型 | SHA | 日期 | 提交摘要 | 安全分类 / 关联 ID |
|---:|---|---|---|---|---|
| 059 | COMMIT | `d4f06d744` | 2026-12-18 | fix(integrations): send a failed connect back to the link's redirect URL with the reason | 夹带安全风险面（开放重定向校验缺口）→ `S-F-4` |
| 060 | MERGE | `58db79a33` | 2026-12-18 | Merge PR #117 `fix/connect-failure-redirect-v2` | 无额外 diff |
| 061 | COMMIT | `b475b8c1e` | 2026-12-18 | feat(previews): link preview cards for Facebook and LinkedIn | 夹带 SSRF/抓取面 → `S-F-1` |
| 062 | COMMIT | `4fcbf49f2` | 2026-12-18 | fix(previews): harden link preview fetch and LinkedIn url handling | 夹带加固（protocol/1MB/`</head>`/300h）→ `S-F-1` |
| 063 | COMMIT | `0a0385383` | 2026-12-18 | fix(facebook): hide the preview background when a link preview URL is set | 非安全（UI 显示） |
| 064 | MERGE | `59acae5a2` | 2026-12-18 | Merge PR #118 `feat/link-preview-cards` | 无额外 diff |
| 065 | COMMIT | `e9cf4e6a4` | 2026-12-18 | feat(instagram): @ mention lookup for Facebook Login channels | 夹带日志风险面（`access_token` URL + `console.log(err)`）→ `S-F-10` |
| 066 | COMMIT | `e6fab2e9c` | 2026-12-18 | feat(instagram): state where the mention lookup works in its tool description | 非安全（文档/工具描述） |
| 067 | MERGE | `ed3eeb6df` | 2026-12-18 | Merge PR #119 `feat/instagram-mention-lookup` | 无额外 diff |
| 068 | COMMIT | `5bcb34443` | 2026-12-19 | feat(previews): automatic link preview cards from the first link in a post | 夹带自动抓取面（含 `Sections.ADMIN` 设置接口）→ `S-F-1` |
| 069 | COMMIT | `1748a75aa` | 2026-12-19 | docs(previews): url schema descriptions cover automatic link preview cards | 非安全（DTO 文档） |
| 070 | MERGE | `5ea1efb1c` | 2026-12-21 | Merge PR #120 `feat/auto-link-preview-cards` | 无额外 diff |
| 071 | COMMIT | `1be28e4cf` | 2026-12-20 | fix(instagram): reject audio volume 0 and map Meta subcode 2207099 | 非安全（参数边界 `@Min(1)` + 错误映射） |
| 072 | MERGE | `3ef501655` | 2026-12-21 | Merge PR #122 `fix/ig-audio-volume-zero` | 无额外 diff |
| 073 | COMMIT | `fda81fb0e` | 2026-12-21 | fix(billing): show a text Logout button on the paywall | 非安全（UI） |
| 074 | MERGE | `ea37838c3` | 2026-12-21 | Merge PR #123 `fix/paywall-logout-text` | 无额外 diff |
| 075 | COMMIT | `0af2f4b05` | 2026-12-21 | fix(billing): show the paywall Logout label without translation | 非安全（UI 文案） |
| 076 | MERGE | `6d0ffd75f` | 2026-12-21 | Merge PR #126 `fix/paywall-logout-no-translation` | 无额外 diff |
| 077 | COMMIT | `0c53b6c8e` | 2026-12-21 | feat(posts): move an unpublished post to a new date from the API and MCP | 夹带权限/策略交互面 → `S-F-7` |
| 078 | COMMIT | `045701b3b` | 2026-12-21 | feat(posts): optional timezone when moving a post to a new date | 夹带参数校验面（`@IsTimeZone` / 无偏移正则）→ `S-F-7` |
| 079 | MERGE | `12baaddb1` | 2026-12-21 | Merge PR #124 `feat/post-date-api-mcp` | 无额外 diff |
| 080 | COMMIT | `4268591df` | 2026-12-21 | fix(billing): send Dub the click on checkout completion, not when checkout opens | 夹带参数正则清洗（`dub`）→ `S-F-11` |
| 081 | MERGE | `e3369d935` | 2026-12-21 | Merge PR #125 `fix/dub-lead-on-trial-start` | 无额外 diff |
| 082 | COMMIT | `5d4418235` | 2026-12-21 | fix(tiktok-business): send a random track with photo drafts | 非安全（草稿音乐） |
| 083 | MERGE | `98d02c140` | 2026-12-21 | Merge PR #127 `fix/tiktok-business-draft-music` | 无额外 diff |
| 084 | COMMIT | `f4d5e62eb` | 2026-12-21 | feat(posts): page the posts list on the public API and agent tool | 夹带分页/内存 DoS 边界 → `S-F-8` |
| 085 | MERGE | `88553bf54` | 2026-12-22 | Merge PR #128 `feat/posts-list-paging` | 无额外 diff |
| 086 | COMMIT | `9efaf51e7` | 2026-12-22 | feat(account): the deletion link works without signing in | 夹带极高危安全面 → `S-F-3` |
| 087 | MERGE | `fd79f5ed2` | 2026-12-22 | Merge PR #132 `feat/public-deletion-link` | 无额外 diff |
| 088 | COMMIT | `6a49a3ce6` | 2026-12-21 | fix(telegram): connect when another dialog read the /connect message | 夹带加固（Redis `NX` 抢占保护）→ `S-F-6` |
| 089 | MERGE | `e2533ca2d` | 2026-12-22 | Merge PR #129 `fix/telegram-connect-shared-queue` | 无额外 diff |
| 090 | COMMIT | `ecdd4b374` | 2026-12-22 | feat(preview): show the link preview card on the share page | 夹带公开预览缓存与渲染面 → `S-F-2` |
| 091 | MERGE | `7df8c9bc4` | 2026-12-22 | Merge PR #130 `feat/share-preview-link-card` | 无额外 diff |
| 092 | COMMIT | `359747a6d` | 2026-12-22 | feat(posts): opt-in attachments on the posts list | 夹带字段投影面 → `S-F-8` |
| 093 | MERGE | `7b6de2d24` | 2026-12-22 | Merge PR #131 `feat/posts-list-attachments` | 无额外 diff |
| 094 | COMMIT | `7c9e85e95` | 2026-12-22 | fix(linkedin-page): query ugcPost statistics with the ugcPosts parameter | 非安全（分析查询参数） |
| 095 | MERGE | `f86b81a65` | 2026-12-22 | Merge PR #133 `fix/linkedin-page-ugcpost-analytics` | 无额外 diff |
| 096 | COMMIT | `b85f0dcfd` | 2026-12-14 | fix(reddit): reject media on Post and Link subreddits, log the failed request URL | 夹带加固（`stripQuery(url)` 日志脱敏）→ `S-F-10` |
| 097 | MERGE | `4649fe63f` | 2026-12-22 | Merge PR #134 `fix/reddit-media-on-text-posts` | 无额外 diff |
| 098 | COMMIT | `c74b5c08d` | 2026-12-22 | feat(reddit): link preview card for Link posts in the editor and share page | 夹带公开预览 `href` 变更面 → `S-F-2` |
| 099 | MERGE | `737a62de9` | 2026-12-22 | Merge PR #135 `feat/reddit-link-preview-card` | 无额外 diff |
| 100 | COMMIT | `528a24a7c` | 2026-12-22 | feat(clipping): clip videos from the media library | 夹带存储来源收紧（`isStoredUrl` + 删 YouTube/Oxylabs）→ `S-F-5` |
| 101 | COMMIT | `b7c57fd23` | 2026-12-22 | fix(clipping): accept library videos on every public media domain（`refs/tags/v2.30.1`） | 夹带放宽（撤 `isStoredUrl` 改查库）→ `S-F-5` |

### `v2.31.0`（4 提交：3 非合并 + 1 合并）

| # | 类型 | SHA | 日期 | 提交摘要 | 安全分类 / 关联 ID |
|---:|---|---|---|---|---|
| 102 | COMMIT | `8586d815c` | 2026-12-22 | feat(account): the deletion link is valid for 24 hours | 夹带极高危安全面（窗口 30m→24h）→ `S-F-3` |
| 103 | MERGE | `b5f3b028d` | 2026-12-22 | Merge PR #136 `claude/modest-mendel-yhwerl` | 无额外 diff |
| 104 | COMMIT | `417464a48` | 2026-12-23 | fix(backend): limit the items in copilot request bodies (#137) | **安全修复** → `S-31-1` |
| 105 | COMMIT | `fac8de3ed` | 2026-12-23 | fix(auth): send the state on wallet sign-in and stop double clicks failing OAuth logins (#138)（`refs/tags/v2.31.0`） | **安全修复** → `S-31-2`、`S-31-3`、`S-31-4` |
