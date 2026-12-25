# 裁决媒体存储、上传校验、视频裁剪与链接预览卡片

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: wayfinder-07
Blocked by: 01, 02, 03

## Question

逐项裁决媒体存储、上传校验、视频裁剪与链接预览卡片表面的冲突与安全加固（含 [建立 v2.27.0–v2.31.0 上游安全修复账本](03-security-fix-ledger.md) 中归属本票的全部安全条目；冲突基线见 [试算完整合并并盘点冲突](01-trial-merge-inventory.md) 与 [盘点冻结基线定制功能与代码落点](02-custom-feature-inventory.md)），涉及：`media.controller.ts`、`media.service.ts`、`media.repository.ts`、`r2.uploader.ts`、`clipping.controller/service/repository/dto/processor/tools/widgets`、`clipping.workflow.v2.ts`、`clipping.activity.ts`、`extract.content.service.ts`、`settings.controller.ts`、`auto-link-preview.*`、`link.preview.*`、`facebook/linkedin/reddit.preview.tsx`、`p/[id]/page.tsx`、`general.preview.component.tsx`、`global.settings.tsx` 等。

重点核对：`v2.27.0`/`v2.28.0` 上传校验与归属检查在 Azure 媒体直传/TIFF/媒体积分记账流程上的适配、`clipping.workflow.v2.ts` 与媒体库视频裁剪在 `STORAGE_PROVIDER="azure"` 下的行为边界（含媒体域名白名单校验）、自动链接预览卡片 SSRF 防护与开关默认值（`Organization.autoLinkPreview`）对定制公开预览页 `p/[id]`（浏览器渠道 logo、逐帖渠道渲染）的影响等。

**HITL 规则**：使用 `grilling` + `domain-modeling`；每处行为/安全/隐性合并冲突必须以「**现在的行为 / 上游的行为 / 推荐方案与理由**」呈现由用户决定，不得静默拍板。

## Answer

经两轮 HITL裁决（10问全部由用户逐问确认，Q1–Q10按推荐），沿用 [裁决身份登录、会话、删号链接与组织权限](04-identity-session-deletion-org.md#answer)两条铁律：①坚守「标签页 `sessionStorage` +请求头代替 `cookie`」，不因合入上游引入新 cookie依赖；②主动补修本仓现有安全缺陷。覆盖主归25个路径（8内容冲突 +5自动合并异于双亲 +12仅上游）与6项安全条目（`S-27-2`、`S-28-2`、`S-28-3`、`S-F-1`、`S-F-2`、`S-F-5`），另含4项现有缺陷补修。

###逐项裁决（Q1–Q10）

1. **Q1 — R2 Multipart强校验与组织归属（`S-27-2` + `S-28-2`）：保留 HEAD的 HMAC机制，只补参数校验**
 -保留 HEAD `r2.uploader.ts:79-99`的 HMAC-SHA256 `multipartSignature(org,key,uploadId)` + `timingSafeEqual`（key须 `^r2-[0-9a-f-]{36}\.[a-z0-9]+$`）、服务层中介（`media.service.ts:478-511 r2UploadOperation`、`completeR2Upload`幂等 `multipartMediaId`/`P2002`竞态兜底/`recoverUploadCompletion`）与先原子写 `processing`行再分发处理的时序；**不**改用上游 `handleR2Upload` controller直调与 Redis `upload:${key}->orgId`24h归属行，**不**套用上游 `^[A-Za-z0-9]{20}` key正则。
 -仅嫁接上游的参数校验到 HEAD链路：`prepareUploadParts`、`signPart`增 `Array.isArray(parts)`、`isPartNumber`（整数 `1..10000`，含 `Number(part.number)`整数化）与 parts元素校验；`completeMultipartUpload`增 `Array.isArray(parts)`。错误形态维持 Nest异常（400/404 JSON），供前端 `uploadJson`解析。

2. **Q2 —删除 `POST /media/save-media`（`S-28-3`）**
 -删除该路由（`media.controller.ts:152-181`）。**调用方已双向核实为零**：本仓（apps/libraries/tests）grep无命中；`social-auto-upload`的 gateway/cli/cli-service全仓 grep `save-media`/`save_media`/`saveMedia`0命中，Gateway唯一出站端点为 `POST /internal/browser-publishing/authorize-start`（`gateway/sau_gateway/app.py:266-275`），不触碰 `/media/*`。证据记入票10，不再列外部待验。

3. **Q3 — Azure直传 / TIFF /媒体积分零改动**
 - `media.controller.ts`、`media.service.ts`以 HEAD为骨架，只合入三点：删 save-media（Q2）、不采用上游 `handleR2Upload` controller直调、补 `getMediaByPath`（上游 `media.repository.ts` +18行 / `media.service.ts` +4行透传，Q4裁剪的硬前提，HEAD缺失）。Azure（`/azure/uploads`、SAS2h、confirm后 `linkCreditsToMedia`）、TIFF预览、生成媒体积分幂等与路由顺序（具体路由须先于 `@Post('/:endpoint')`通配）零改动；用既有 `tests/azure-direct-upload.test.ts`、`azure-tiff.fixture.ts`、`generated-media-credits.test.ts`、`designer-azure-credits.test.ts`守卫。

4. **Q4 —裁剪来源：YouTube →媒体库、v1/v2并存（`S-F-5`主体，商户可见行为变更）**
 -采用上游方向（与上游一致）：删 YouTube/Oxylabs来源（`isYoutubeUrl`移除），新发起只对媒体库 `.mp4`/`.mov`视频裁剪（`getMediaByPath(org, url)`查库），走 `clippingWorkflowV2`（`via:'direct'`签名 URL，analyse→transcribe→pick→render→drafts）；落库改存 `media.path` + `title`/`thumbnail`（`clipping.repository.ts`入参变更）；`clipping.processor.interface.ts`上游瘦身（`via:'direct'`）整取；MCP工具描述改「media library only」归票08落地。**v1 `clippingWorkflow`保留只读存量收尾与回放、不接新任务**。
 -已向用户讲清并获接受：商户不能再贴 YouTube链接直接裁剪，须先上传视频进媒体库再用库内 URL发起（上游错误常量 `Only videos from your media library can be clipped...`）。

5. **Q5 — Azure环境裁剪维持503**
 -两侧 `clippingEnabled()`逐字相同（`STORAGE_PROVIDER==='cloudflare'` + RunPod×3 + Deepgram + OpenAI，入口另查 `signDownloadUrl/signUploadUrl`存在）；`AzureBlobStorage`两者均无签名方法（接口可选成员），Azure下无论新旧都503。本票**不**给 Azure实现预签名、维持503（非合并回归）；Azure key带 `merchantId/`前缀与上游扁平 key假设不兼容，如需启用另行立项。dev配 azure的事实由 [裁决数据库升级、Node22.24.0依赖与构建运行环境](09-database-node2224-runtime.md)只读核对。

6. **Q6 —链接预览抓取与 SSRF（`S-F-1`抓取面）**
 -整取上游抓取链：`GET /posts/link-preview`（`ThrottlerRealIpGuard`300/h/IP）+ `link.preview.dto.ts`（http/https协议校验）+ `extract.content.service.ts:fetchLinkPreview`（`getSsrfSafeDispatcher()`、10s超时、仅 text/html、`</head>`或1MB截断、`TextDecoder` charset容错、`og:image`仅 http(s)）+ `linkedin.dto.ts` `url @IsUrl(require_protocol: true)`。
 - **补修**：① `fetchLinkPreview`返回的 `response.url`非 http(s)判 null（不流入卡片 `url`）；② `getPreviewLinkCard`同口径协议守卫；③ LinkedIn `buildArticle`的缩略图下载走 HEAD已有 SSRF-safe的 `readOrFetch`（`getSsrfSafeAxios()`）并在实施阶段留证；④ `DISABLE_SSRF_PROTECTION`默认关口径不变（票09确认 env不误设）。

7. **Q7 —组织自动链接预览开关（`S-F-1`设置面）**
 - `Organization.autoLinkPreview Boolean @default(false)`列入 `schema.prisma`（列本体归票09，默认 `false`不触发存量回溯抓取）；整取 `settings.controller.ts`的 `GET/POST /settings/auto-link-preview`（读无策略、写 `Sections.ADMIN`，读写不对称维持上游）、`organization.{repository,service}`列读写与 `auto-link-preview.component.tsx` / `auto-link-preview.dto.ts` UI与 DTO。`global.settings.tsx`只加 AutoLinkPreview一行，**保持票04已裁定的删号入口隐藏状态**；`organization.{repository,service}`须保留 HEAD的 `revokeOAuthAuthorizations`（S-V1）与 `canSeeApiKey`（S-M2）。

8. **Q8 —卡片渲染与保存回填（`S-F-2`）**
 -分享页 `p/[id]/page.tsx`保留 HEAD逐帖 `p.integration?.`渲染 + `loadPublicPreview`容错，仅叠 index0链接卡片层；卡片 `href`/`img`加 http(s)协议守卫（非 http(s)不渲染卡）；标题保留 JSX转义，**不**引入 `dangerouslySetInnerHTML`。`public.controller.ts:getPreview`保留 `browserPlatformPicture`回落行后再挂 `linkPreview`（`streamFile`不动，归票04）。
 -后端 `posts.service.ts:getPreviewLinkCard`照上游（只读已存 `settings.url`或 `provider.linkPreviewUrl`，Redis `link-preview:${url}`缓存含 null1h）；编辑器 `link.preview.card.tsx`整取（href已被 `/^https?:\/\/\S+$/i`门控）；FB有 url时隐藏背景与定制 `formatPreviewText`双保留；保存回填维持上游四条件（org开关真 + provider `autoLinkPreview`旗标 + `settings.url===undefined` +无图 → `firstLink`）与「空串=明确无卡」；读路径开关关时手动 url仍出卡的不对称维持上游。

9. **Q9 —隐藏语义自动合并与跨票边界**
 -不按「自动合并即正确」放行：实施时对 `workflows/index.ts`（clipping.v2导出与定制32导出集合断言）、`posts.controller.ts`（构造第四参 `ExtractContentService` + link-preview路由不被 `/:id`遮蔽 +测试夹具）、FB provider（`autoLinkPreview=true`类属性落点3311行大文件）、LinkedIn provider（`buildArticle`进 Temporal pendingData新可选字段形状 + `prepareMediaBuffer`语义差异）、Reddit provider（`linkPreviewUrl`只读）逐文件 hunk级人工对账 +编译/单测。
 -本票定死 `buildArticle`的 SSRF与「抓取失败降级为无缩略图卡片」语义；`prepareMediaBuffer`格式取舍（无条件缩图/webp→jpeg vs HEAD拒绝非 jpeg/png/gif +像素上限）交票06复核；clipping队列/回放边界（v1在途、v2首次真实 worker）归票10。

10. **Q10 —媒体库裁剪对象键校验（随 Q4选 A生效，经复核修正：不恢复 `isStoredUrl`）**
 -上游 `b7c57fd23`刻意**移除** `isStoredUrl`是有意修 bug：`Media.path`存上传时的完整公网 URL，老文件保留旧桶域名；`isStoredUrl`只比当前 `_uploadUrl`/公共地址前缀（`cloudflare.storage.ts:227-230`、`azure.storage.ts:288-291`），加回会误拒全部旧域名上的合法库内视频。**故不恢复 `isStoredUrl`、不加未明确的域名前缀校验**；权威放行条件保持上游的 DB记录（`getMediaByPath`：`organizationId` + `path` + `deletedAt: null`）。
 -仅补**对象键校验**：`clipping.service.ts:signSource(url)`（`url.split('/').pop()`）的末段必须是合法裸键——不含 `/`、`..`、非法字符，并符合我方 key形态（如 `r2-<uuid>.<ext>` /上传生成名 / `clip-*`中间名）；不满足则400 `Only videos from your media library can be clipped...`。理由：若库内有历史外部 URL形态 `Media`行（旧 `save-media`、导入/造数）且末段恰与我方桶对象撞名（R2扁平命名），会对我方桶对象签发下载签名；在 Q2删除 `save-media`堵掉任意名入库来源后，再对末段键做形态约束，实现成本低且不误拒旧域名合法视频。

###路径归属核对（供实施阶段与票10对账）

- **主归25路径全部落定**：UU8 = `media.controller.ts`（Q2/Q3）、`media.repository.ts`（Q3/Q4）、`media.service.ts`（Q3/Q4）、`r2.uploader.ts`（Q1）、`facebook.preview.tsx`、`facebook.provider.tsx`、`linkedin.preview.tsx`（编辑器卡与 `formatPreviewText`，Q8）、`global.settings.tsx`（Q7）；自动合并异于双亲5 = `p/[id]/page.tsx`、`general.preview.component.tsx`（Q8）、`organization.repository.ts`、`organization.service.ts`（Q7）、`facebook.dto.ts`（Q7/Q8）；仅上游12 = `settings.controller.ts`（Q7）、`link.preview.card.tsx`、`auto-link-preview.component.tsx`、`link.preview.dto.ts`、`auto-link-preview.dto.ts`、`extract.content.service.ts`（Q6/Q8）、`clipping.activity.ts`、`clipping.workflow.v2.ts`、`clipping.repository.ts`、`clipping.service.ts`、`clipping.dto.ts`、`clipping.processor.interface.ts`（Q4/Q5/Q10）。
- **次归 /07切片**：`posts.controller.ts`（link-preview端点，主06）、`posts.service.ts`（`getPreviewLinkCard`、保存回填，主06）、`schema.prisma`（`autoLinkPreview`列，主09）、`public.controller.ts`（`getPreview`链接预览切片，主04，04已交接）、`reddit.provider.ts`（`linkPreviewUrl`，主06）、`linkedin.provider.ts`（`buildArticle`，主06）、`facebook.provider.ts`（`autoLinkPreview=true`，主06）、`workflows/index.ts`（clipping.v2导出，主06）、`.env.example`（clipping注释，主09）、`social.integrations.interface.ts`（`autoLinkPreview?`/`linkPreviewUrl?`，主06）。
- **安全门禁衔接票10**：`S-27-2`（离线，mock S3）、`S-28-2`（离线，HMAC跨组织拒签单测）、`S-28-3`（离线路由测试 +调用方已核实证据）、`S-F-1`（离线，本地 HTTP桩 + DTO + Throttle单测）、`S-F-2`（离线，组件夹具 + `getPreviewLinkCard`单测）、`S-F-5`（离线单测；**外部待验**：若启用裁剪，RunPod `ALLOWED_SOURCE_HOSTS`与实桶验签）。

###无法离线验证 /留待实施或外仓核实（供票10汇总）

- RunPod `postiz-uploader`实桶（`via:'direct'`签名 URL、`ALLOWED_SOURCE_HOSTS`、Deepgram/OpenAI/RunPod密钥）；
-真实 R2/Azure桶全链路冒烟（离线单测不替代实桶）；
-真实外站抓取（redirect链、私网跳转拦截、charset、大 HTML、`og:image`协议过滤）；
-真实渠道发布（LinkedIn API202611 `content.article`无缩略图降级、FB链接卡、Reddit无协议 URL投递）；
- Temporal：`clippingWorkflowV2`首次真实 worker启动/轮询/RunPod1h TTL、v1在途历史回放、LI `pendingData.article`新字段在途回放兼容（归票10）；
-生产库 `autoLinkPreview`列实际存在/默认值与 Redis `link-preview:*`跨实例一致性；
-分享页视觉回归（多帖、混合集成含浏览器发布渠道，`p/[id]`逐帖头 + index0卡片并存）。
