# 裁决媒体存储与流

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Blocked by: 01, 02, 03

## Question

裁决媒体面安全修复与定制存储/网关行为的冲突：

- `/public/stream` 仅代理本服务器存储文件（上游为 Cloudflare 与 local 两个 `IUploadProvider.isStoredUrl` 实现），定制 Azure Blob 存储必须新增自有实现——判定标准：Azure URL（含直传、TIFF、旁白幻灯片产物、定时附件替换）被放行、任意外部 URL 被拒绝的场景各一；若判定为③档（放行口径影响商户媒体来源）携场景问用户。
- 视频流不压缩（`3266585ec`）与定制记录的视频流 headers / byte ranges（v2.26.2 已合入）叠加后的最终行为；SAU 网关与浏览器发布读取媒体的路径是否经此代理、是否受影响。
- 第三方管理器（HeyGen/ReelFarm 路径）对已存储 URL 的校验与定制 provider 的行为一致性。
- 扩展面：上游 `externally_connectable` 白名单（`platform.postiz.com` + localhost、各自 origin 只能存自有 API 地址、日刷新前复检）与 `background.ts` 改动——先核实 fork 是否分发 `apps/extension`（分发面证据写入本票），分发则整包采用上游 manifest 策略，不分发则记为不适用并在地图 fog 中关闭该项。

HITL 会话：grilling + domain-modeling；结论逐项写回 Answer，含 Azure 放行口径的最终定义（供实施直接编码）。

## Answer

逐项裁决如下（验收场景细节见 [03 安全账本](../assets/03-security-ledger.md) 对应 S 条目；溯源三分类见 Comments 第 2 条）：

- **S-M5 `/public/stream` 守卫与 Azure 放行口径（③档，用户 2026-12-14 听取影响说明后确认 A1）**：`PublicController` 按上游写法持有 `UploadFactory.createStorage()`，扩展名校验后加 `if (!storage.isStoredUrl(url)) return 400 'Invalid video URL'`。Azure 实现与上游 Cloudflare 版同构：`const base = this.publicUrl('').replace(/\/+$/, ''); return !!base && url.startsWith(base + '/')`（即本容器公开基址前缀，不要求 `AZURE_BASEPATH` 前缀、不要求键形）。判定标准：本容器 URL 放行——含直传确认产物（`confirmDirectUpload` 的 `publicUrl(key)`）、流式上传产物、`/postiz/<商户>/…` 历史无 basepath 对象、带 SAS query/fragment 的同前缀变体；任意外部 URL、他账户/他容器 URL 一律 400。影响面（确认依据）：全仓除测试外唯一生产调用方是媒体设置帧截取 `CreateThumbnail`，Azure 模式下直连为主、代理仅失败回退，故正常商户流程（媒体库上传→排期→发布）零影响；仅外部直链附件（Public API 直给外部 mp4、Azure 部署下旧 Cloudflare 桶历史幻灯片产物）在帧截取回退时由放行变 400 显示既有加载失败提示（直连播放、发布直读、SAU 直读均不受影响），以及未鉴权通用代理被关闭。TIFF 为图片不经视频流端点，其 Azure 流程不受影响。验收：账本 S-M5 场景（外部 `.mp4` 400、本容器放行）+ Azure 腿（本容器放行、他容器/他账户拒绝，外部待验）；实施时 fork 专属 `tests/security/browser.test.ts` 的外部测试域上游须改为已存储 URL 形态并补外部 URL→400 断言。
- **S-V9 视频流最终行为（fork 定制保留 + 上游新增采用）**：四处 fork 定制保留——扩展名四种（`mp4/mov/m4v/webm`）`hasExtension` 判定、上行转发请求 `Range`、416 转发 `Content-Range` 并结束、`Accept-Ranges` 仅上游有值才转发；上游 v2.26.4 新增采用——`isStoredUrl` 守卫（上行第一项）、`Content-Length` 仅无 `content-encoding` 或 identity 时转发（替换 v2.26.2 无条件转发）。合并点只有一处：fetch headers 必须合并为同一对象（`Range` 有请求头才带 + `accept-encoding: identity` 恒带），不可整段取任一侧；逐跳重定向仍每跳 SSRF 复检、不逐跳复检 `isStoredUrl`（沿用上游，守卫验入口 URL）；固定三头（`video/mp4`/`nosniff`/CSP）与 206 保留 v2.26.2 原样。SAU 不经此代理：`browserPublishContent` 以 `desktopUrl(path)` 把存储 URL 直给 SAU 桌面端，各 provider 发布亦直读附件路径，故验收只覆盖流代理本身（账本 S-V9 场景：上行含 identity、压缩应答不转发长度、Range 字节一致），不含 SAU 下载回归。
- **S-L1 第三方管理器门禁（②安全底线直接采用）**：澄清上游增量不是已存储 URL 校验，而是 `@DashboardFunction` 调用门禁——`ThirdPartyManager.isDashboardCallable(instance, functionName)`（机制本身是 v2.26.2 上游社交渠道已有的 `IntegrationManager` 同款）加 `POST /third-party/function/:id/:functionName` 分发前校验，不通过 400「Invalid function」；仅 HeyGen `generateVoice/voices/avatars` 与 ReelFarm `listMedia` 加注解，恰为 fork 前端现有调用面，前端无需改动。已存储 URL 一致性由既有路径保证：`sendData` 提交与 `import` 导入不走门禁端点，产物经 fork 既有的 `storeMedia/uploadFromUrl` 重存入自有存储，落库即本容器 URL，与上项口径一致。验收：未标注方法名（如 `checkConnection/sendData/importMedia`）经该端点 → 400，四个已标注方法 → 照常。
- **S-M1 扩展面（不适用，用户 2026-12-14 确认生产 `EXTENSION_ID` 为空）**：分发面证据见 Comments（fork 对 `apps/extension` 与 v2.26.2 零差异、构建链不含扩展、前端仅在配 ID 且装有扩展时可用）。`EXTENSION_ID` 未配时扩展渠道（唯一使用者 Skool）不可连接/刷新，其余渠道不受影响。裁决：上游 2.0.1 的 `externally_connectable` 收窄与 `background.ts` allowlist 对本部署记不适用、不验收真实扩展消息面（文件因仅上游改动将在合并时自动取上游版，无分发面即无行为）；地图 fog 中「`apps/extension` 是否随 fork 交付」项已关闭。如未来要分发扩展，须为 fork 域名另行适配白名单（origin 与其 backendUrl 成对登记），届时另行登记，不在本图范围。

## Comments

- 2026-12-14 认领本票（前置 01/02/03 均已 resolved；05、06 已被并发会话认领，本票为 frontier 首张未认领票）。已核 HEAD 与上游 v2.26.4 事实，①②档为拟定案、③档与部署事实待用户第 1 轮 grilling 裁决：
  - **流代理现状对账**：HEAD `streamFile`（`public.controller.ts:227-318`）相对 v2.26.2 基线有四处定制——扩展名 `mp4/mov/m4v/webm`（`hasExtension` 取 pathname 文件名、忽略 query、大小写不敏感）、上行转发请求 `Range`、416 时转发 `Content-Range` 并结束、`Accept-Ranges` 仅上游有值才转发；上游 2.26.3/4 增量在同函数加 `isStoredUrl` 守卫（400）、上行恒带 `accept-encoding: identity`、`Content-Length` 仅无编码或 identity 时转发（S-M5/S-V9）。全仓除测试外唯一生产调用方是媒体设置帧截取 `CreateThumbnail`（`media.settings.component.tsx:120`）：Azure 时直连 `media.path`、加载失败才回退代理，非 Azure 且非本地/blob/同源路径时直接用代理。SAU/浏览器发布不经此代理——`browserPublishContent` 用 `desktopUrl(path)` 把存储 URL 直给 SAU 桌面端（`browser-publish-content.ts:196-203`），各发布 provider 亦直读附件路径，故 S-M5 守卫不影响发送，只影响代理播放/帧截取回退。
  - **Azure URL 形态**：`publicUrl(key)` = 容器公开基址 + 键（`azure.storage.ts:202-206`，SAS 端点亦剥 query 返回永久 URL）；直传确认、流式上传、定时附件替换解析到的媒体库路径均为该形态（`postiz/dev/<merchantId>/<uuid 或直传哈希>.mp4`，账本/测试口径）；旁白幻灯片在 Azure 下新生成本就被拒（处理器仅 Cloudflare+RunPod），其既有 MP4 若生成于 Cloudflare 期为该桶根级键 URL；TIFF 为图片不经视频流端点。
  - **第三方**：上游增量实为 S-L1 的 `@DashboardFunction` 门禁（HeyGen `generateVoice/voices/avatars` + ReelFarm `listMedia` 标注，其余经 `/third-party/function` 调用 400），与 HEAD 社交渠道侧同机制（`IntegrationManager.isDashboardCallable` 已在）；fork 前端经该端点调用的方法恰为上述四个，`sendData`/`import` 走独立端点且把外部产物经 `storeMedia/uploadFromUrl` 重存自有存储，不涉及已存储 URL 复检。
  - **扩展**：仓库证据为未定制未分发形态——HEAD `manifest.json` 仍上游 2.0.0 且白名单仅 `*.postiz.com`+localhost（fork 域名 `connexup-dev.net` 从不在内）、Dockerfile/compose/CI 均不构建 `apps/extension`、`EXTENSION_ID` 示例为空、fork 对 `apps/extension` 无自 v2.26.2 后的提交；前端仅在 `EXTENSION_ID` 配置且装有扩展时才走扩展渠道（Skool 等）。分发面事实与生产 `EXTENSION_ID`/SAU 之外的部署口径待用户确认（若现分发原版构建，上游白名单收窄原样采用对其无影响——fork 域名本就不在名单内）。
- 2026-12-14 溯源对账（用户要求按「上游 v2.26.2 原样 / fork 定制 / 上游 v2.26.4 新增」三分类重问，以下结论已写入第 1 轮答复的推荐依据）：流函数四处与 v2.26.2 不同者全为 fork 定制（提交 `8ee3daf4a`，含扩展名四种、转发 `Range`、416 转发、`Accept-Ranges` 条件转发，并有 fork 专属 `tests/security/browser.test.ts` 覆盖，v2.26.2/v2.26.4 均无此测试文件）；`Content-Length` 无条件转发是 v2.26.2 上游原样保留到 HEAD；`isStoredUrl` 守卫、两实现、`accept-encoding: identity`、`Content-Length` 条件转发均为上游 v2.26.4 新增；Azure 存储整文件及工厂注册、接口 `merchantId` 参数为 fork 新增（v2.26.2/v2.26.4 均无 `azure.storage.ts`），Cloudflare/local 两实现与 v2.26.2 逐字相同；`CreateThumbnail` 调用方在 v2.26.2 是无条件走代理，fork 改为 Azure/本地/同源直连+失败回退代理（上游 2.26.4 未改该文件）；SAU 的 `browserPublishContent/desktopUrl` 为 fork 整套新增、上游两版不存在。第三方：HeyGen/ReelFarm provider 与 `ThirdPartyManager` 与 v2.26.2 逐字相同（上游原样），门禁机制本身（`isDashboardCallable`+`@DashboardFunction` 装饰器）亦是 v2.26.2 上游已有的社交渠道机制，2.26.4 只是把它扩到第三方端点；fork 对 `third-party.controller.ts` 的改动仅是把存储落盘改走 `storeMedia/uploadFromUrl`（保 merchantId 与流式），与门禁正交。扩展：`apps/extension` 在 v2.26.2..HEAD 零差异（fork 从未定制），2.0.1 收窄全为上游新增。
- 2026-12-14 第 1 轮答复（溯源后重问）：Q2 流叠加、Q3 第三方门禁均按推荐确认；Q1 用户要求先说明按 A1 的影响再定；Q4 用户问 `EXTENSION_ID` 未配的含义，答复口径：该变量是前端传给 `chrome.runtime.sendMessage` 的扩展 ID（三个 layout 以 `process.env.EXTENSION_ID || ''` 注入 `VariableContext`），未配时 `useExtensionConnect` 直接弹 ExtensionNotFound、删渠道清 token 与连接后存 refresh token 两处均短路跳过，唯一走扩展的渠道是 Skool（`isChromeExtension = true` 仅此一家），即扩展渠道在该部署不可连接/不可刷新，其余 OAuth 渠道与后端 `extension-refresh` 端点本身不受影响；生产值是否为空待用户确认后关 fog 项。
- 2026-12-14 第 2 轮答复（用户确认「均按推荐」）：Q1 在听取 A1 影响说明后确认采用本容器公开基址前缀口径；Q4 确认生产 `EXTENSION_ID` 为空，扩展面记不适用并关地图 fog 项。本票关闭。
