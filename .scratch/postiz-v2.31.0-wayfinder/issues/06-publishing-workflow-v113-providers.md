# 裁决发帖排程、Temporal v1.1.3 工作流与社交渠道 Provider

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: wayfinder-06
Blocked by: 01, 02, 03

## Question

逐项裁决发帖排程、Temporal 工作流及各社交渠道 Provider 的冲突与上游新能力（含 [建立 v2.27.0–v2.31.0 上游安全修复账本](03-security-fix-ledger.md) 中归属本票的全部安全条目；冲突基线见 [试算完整合并并盘点冲突](01-trial-merge-inventory.md) 与 [盘点冻结基线定制功能与代码落点](02-custom-feature-inventory.md)），涉及：`posts.controller.ts`、`posts.service.ts`、`posts.repository.ts`、`post.workflow.v1.1.3.ts`、`post.activity.ts`、`workflows/index.ts`、`get.posts.dto.ts`、`separate.posts.dto.ts`、`update.post.date.dto.ts`、`social.abstract.ts`、`social.integrations.interface.ts`，以及 `facebook`/`instagram`/`tiktok.business`/`linkedin`/`linkedin.page`/`x`/`youtube`/`reddit`/`telegram` Provider、DTO 与设置/预览组件。

重点核对：`post.workflow.v1.1.3.ts` 与在途 `V101`/`V102`/`V112` 及浏览器发布工作流的共存与注册、Public API/MCP 改期与分页/附件列表 vs SAU 锁/排队帖重排/共同作者回执、`Post.note` 字段影响、IG 付费合作标记 / `@` 提及查询 / 音量 0 与 `2207099` / blocked media 日志 vs 定制「AI 披露 / 内容地点 / 共同作者」、TikTok Business `user.insights` 与照片草稿配乐、X OAuth 2.0（`X_OAUTH_VERSION`）开关与上传重试、Telegram 共享队列与 `/connect@<bot>`、YouTube/Reddit/LinkedIn 增量等。

**HITL 规则**：使用 `grilling` + `domain-modeling`；每处行为/安全/隐性合并冲突必须以「**现在的行为 / 上游的行为 / 推荐方案与理由**」呈现由用户决定，不得静默拍板。

## Answer

经 HITL 裁决（Q1–Q9：Q1–Q5、Q7–Q9 全部「按推荐」，Q6「按推荐但 `user.insights` 跟上游一样加入必选 `scopes`/`features`」；用户另就「为何清空 `Post.note`」追问后确认 Q1）。覆盖主归本票 **28 个路径**（10 内容冲突 + 9 自动合并异于双亲 + 9 仅上游）与安全条目 `S-F-7`、`S-F-10`，以及定制待裁决项 `D16`（`instagram.audio.tsx`）；跨票交叉项 `S-F-6`（归票 05 定稿、本票执行 Provider 侧）、`S-F-4`/`NotEnoughScopes.returnURL`（归票 05）、`autoLinkPreview` 与链接预览卡片（归票 07）按各票裁决联动。

### 逐项裁决（Q1–Q9）

1. **Q1 — Temporal 发帖工作流 `postWorkflowV113` 嫁接与 `Post.note` 策略**
   - 冻结保留既有 `postWorkflowV101`/`V102`/`V112` 与 `browserPostWorkflow` 不动（保证存量在途 Temporal 回放确定性）。
   - **基于我方定制版 `post.workflow.v1.1.2.ts` 构造 `post.workflow.v1.1.3.ts`**，在完整保留 5 项定制能力（`browser-channel-publish-v1` 转交、`waitForPublishDate`/`postScheduleChanged` 排队帖重排、`record-submitted-invitations-v1` 共同作者回执与 Facebook 视频 AI 披露后处理、`post-unconfirmed-media-id` 防重发、`post-finalize-timeout-unknown` 防重发）的前提下，嫁接上游 `v1.1.3` 的 4 处增量（`setPostNote` + 首次邮件/后续站内信通知、无 `postId` 跳过跟评、`sendWebhooks` 以 `postsResults[0].postId || postsList[0].id` 兜底、重复帖 `startChild(postWorkflowV113)`）。直接采用上游纯净 `v1.1.3` 为否决方案（会静默丢失上述定制能力）。
   - `post.activity.ts`（保留 `browser-* → browserPostWorkflow` 与 `syncPendingOperations`；`searchForMissingThreeHoursPosts` 切向 `V113`）、`posts.service.ts:startWorkflow()` 与 `changeDate()` 的 `signalWithStart`（`USE_EXISTING` 兼容在途 `V112`、新启走 `V113`）统一切向 `postWorkflowV113`；`workflows/index.ts` 同时保留上游与定制全部导出。
   - `posts.repository.ts` 接纳 `Post.note` 读写；`Post.note` 是上游「上一次发布结果附注」（Reddit 无单帖 ID 时提醒、跟评未发），与 `releaseId`/`releaseURL` 同属一次发布结果，故仅在 `changeDate(action='schedule')`、`changeScheduledState(state='QUEUE')` 及 `createOrUpdatePosts` 清空旧发布回执的重排/重进入口一并 `note: null`（普通 `action='update'` 不清；`BrowserPostOccurrence.note` 独立表不受影响）。`social.integrations.interface.ts` 保留 `prepareTikTokPhotos` 及全部定制接口，并入 `PostResponse.note`/`PendingCheckResponse.note` 与跨票类型 `ProviderFeature`/`autoLinkPreview`/`linkPreviewUrl`。

2. **Q2 — Public API 未发布帖改期 `PUT /public/v1/posts/:id/date` 与浏览器渠道/`sau` 门禁（`S-F-7`）**
   - 接纳上游入口（`UpdatePostDateDto`：`@IsDateString() date` + `@IsOptional() @IsTimeZone() timezone`；`updatePostDate()` 校验本组织未发布主帖、带 `timezone` 时禁传偏移量、新时间晚于当前 UTC），但**不照抄**上游直调 `changeDate(orgId, root.id, ..., 'update')` 的无门禁写法。
   - 控制器挂 `@CheckBrowserSchedulePolicy('date')` + `@BrowserScheduleCheck() assertScheduleAllowed` 并透传 `@GetOAuthActorFromRequest() actor`（与既有 `PUT /public/v1/posts/:id/status` 同口径）；`updatePostDate(orgId, postId, date, timezone, assertScheduleAllowed?, user?)` 扩展签名后透传 `changeDate(..., 'update', false, assertScheduleAllowed, undefined, user)`，使浏览器发布渠道的套餐配额、`lockEditable` 的 `sau` 上传中/待核对 `409` 与 `browserWorkflowId` 轮换全部经既有链路生效。MCP 改期工具走同一服务入口（见 Q4），不得另开直调路径。

3. **Q3 — 帖子列表分页 `getPostsPage` 与可选附件（`get.posts.dto.ts`、`posts.repository.ts`、`posts.service.ts`）**
   - 接纳上游：`GetPostsDto` 增 `page?`（`@IsNumber() @Min(0)` + `parseInt` 变换）与 `includeAttachments?`（`@IsBoolean()` + `'true'/'false'` 变换）；`getPosts(orgId, query, includeAttachments = false)` 恒选 `note`、仅在请求附件时选 `image`；`getPostsPage(orgId, query, pageSize)` 将 `image` JSON 映射为 `attachments[]`（`id?`/`path`/`alt`/`thumbnail`/`thumbnailTimestamp`）并剥除原始 `image`，`page` 未传时返回全量（`hasMore: false`），传入时按 `publishDate` + `id` 稳定排序切片并返回 `total`/`page`/`limit`/`hasMore`。
   - Public API `GET /posts` 改走 `getPostsPage(..., 100)`、MCP 列表走 `50`（见 Q4）；仪表盘既有 `getPosts` 调用（`includeAttachments` 缺省 `false`）行为不变，浏览器帖/日历不受影响。

4. **Q4 — MCP 改期与列表工具（`post.date.tool.ts`、`posts.list.tool.ts`；主审票 08、数据契约归本票）**
   - 接纳上游新增 `postDateTool`（未发布主帖改期、`timezone` 无偏移、未来时间校验、失败返回 `output.errors` 可重试）与 `posts.list.tool` 增量（分页 50/页、`note` 与 `integrationPicture` 字段、`includeAttachments` 时透传可复用附件路径），改期执行一律经 Q2 的 `updatePostDate` 门禁链；重复帖按同一 `id` 移动整系列、逐渠道逐帖调用的语义照上游描述。
   - `posts.list.tool` 的 widget `_meta.ui.resourceUri`（`POSTS_WIDGET_URI`）与工具注册/描述同步由票 08 落地；本票只定死其帖子数据契约（分页口径、附件复用、`note` 透传），且「每页 widget 只展示本页帖子」的提示语义保留。

5. **Q5 — Instagram：付费合作标记、`@` 提及查询、音量 0/`2207099`、blocked media 日志（`S-F-10`、`D16`）**
   - 接纳付费合作标记：`InstagramDto.paid_partnership?`、`instagram.collaborators.tsx` 仅 Facebook Login（`identifier === 'instagram'`）显示 `Paid partnership` 复选框、Provider 仅在 `graph.facebook.com` 且非轮播时发送 `is_paid_partnership=true` 并贯通 pending 核查；与定制「AI 披露」（`made_with_ai`）「内容地点」「共同作者」相互独立、并存不互斥。
   - 接纳 `@` 提及查询：`mention()`（`business_discovery` 按精确用户名查询，空结果/个人号/Business Manager 受限情形返回空列表）与 `mentionFormat` 输出 `@handle`；社交评论侧的提及/讨论处理维持定制路径不回退。
   - 音量 0 按上游收紧并保留定制选择器重构（`D16` 确认保留 `useAudioPreview`/`useProviderAudioSearch`）：`audio_volume` 的 DTO `@Min(1)`、滑块 `min={1}`（仅音频滑块；`video_volume` 的 `min={0}` 不动）、`handleErrors` 对 `2207099` 返回明确的 `bad-body` 提示。
   - blocked media 日志（`igLogRecentMediaMatch`，仅记录不改判）接纳，但按 `S-F-10` 脱敏：`igLogRecentMediaMatch` 与 `mention` 的 `catch` 不得打印带 `access_token` 的完整异常对象/URL，仅记录剔除令牌后的错误信息。

6. **Q6 — TikTok Business：`user.insights` 必选化（用户修正）与照片草稿配乐**
   - **按上游必选口径**（用户覆盖推荐案）：`user.insights` 加入必选 `scopes`（`generateAuthUrl` 经 `this.scopes` 自动请求），并声明 `features: [{ key: 'account_insights', title: 'Account insights', scopes: ['user.insights'], pages: ['analytics'] }]`。连带后果如实接受：`authenticate()` 的 `checkScopes(this.scopes, scope)` 强校验下，TikTok App 未获批 `user.insights` 将阻断新连接；存量缺该 scope 的渠道经票 05 体系在分析页显示「重新授权」提示。本地注释「该 scope 未被请求」同步改写。
   - 接纳照片草稿配乐：草稿（`isDraft`）恒定随机选曲并写入 `music_sound_info`（TikTok 拒绝无配乐照片草稿），非草稿维持「随机配乐胜过显式选曲」的既有优先级；保留定制 `prepareTikTokPhotos = true`（替代上游 `convertToJPEG`）及评论/私信/提及的条件 scope 追加逻辑不变。

7. **Q7 — Telegram 共享队列与 `/connect@<bot>`（`S-F-6` 执行侧）**
   - 接纳上游 `/^\/connect(?:@\w+)? (\w+)$/` 正则与「首个发话聊天保留配对词」的共享队列匹配（所有对话读同一批 updates、消费后删除），但实现按票 05 定稿**嫁接进 `TelegramPairingRepository`**，不在 `telegram.provider.ts` 裸写 `ioRedis`；保留 `HEAD` 一次性 `pending`/`claim`（绑定 `callbackState` 防重放）、`getBotLinks` 与脱敏 `no match` 日志（不打印他人消息原文）。

8. **Q8 — Reddit 增量与 `S-F-10` 脱敏（`reddit.provider.ts`、`reddit.dto.ts`、`reddit.provider.tsx`）**
   - 接纳上游全部稳定性与安全修复：`history` scope 进必选 `scopes` 并声明 `features: [{ key: 'media_post_links', scopes: ['history'], pages: ['calendar'] }]`（`authenticate` 返回授予 scopes）、图/视频帖无单帖 ID 时返回 `note`（触发 Q1 通知）、`uploadFileToReddit` 改 `application/x-www-form-urlencoded` + `URLSearchParams` 修复租约拦截、拒绝在 `self`/`link` 类型 subreddit 附带媒体、`handleErrors()` 剥离 `<script>/<style>` 与 HTML 标签并截断 2000 字符且日志附脱敏 `url`（遇 `blocked by network security` 返回 `retry`）；`linkPreviewUrl`/`RedditLinkPreview` 与票 07 链接预览总体裁决联动。
   - 冲突处保留我方 `getMediaFilename(path)` 与 `hasExtension(..., 'mp4')`（避免 Azure SAS URL 带 query 时 `filepath`/`mimetype` 算错），不采上游 `path.split('/').pop()!` 的直写。

9. **Q9 — X、YouTube、LinkedIn / LinkedIn Page、Facebook 增量及跨票自动合并项**
   - **X（`x.provider.ts`）**：完整保留定制 `uploadImage()`（`isPublishImageProcessingEnabled()`、`sharp` 校验、文章拒 GIF）与 `stripLinks`（X 文章豁免），接纳上游默认关闭的 `X_OAUTH_VERSION === '2'` 开关（OAuth 2.0 `oauth2:` 前缀、`refreshRepeat`、文章发布防重复草稿）及媒体上传 5xx 重试；默认不设 `X_OAUTH_VERSION`，维持 OAuth 1.0a 现状。
   - **YouTube（`youtube.provider.ts`）**：保留定制 `hasExtension`、`this.mediaSize` 复用、`content-range` 校验与分析窗口修正，接纳上游 `youtubeSignupRequired`/`authenticatedUserAccountSuspended` 清晰报错及缩略图失败的流日志防护（`typeof data?.pipe === 'function'`，`S-F-10`）。
   - **LinkedIn Page（`linkedin.page.provider.ts`）**：直接接纳上游对 `urn:li:ugcPost:` 前缀改发 `ugcPosts=List(...)`（修复统计 0 数据）。
   - **Facebook / LinkedIn 链接预览（`facebook.provider.ts`、`linkedin.provider.ts`、`linkedin.dto.ts`、`linkedin.provider.tsx`、`posts.service.ts`）**：保留双方全部定制（Facebook 全量定制；LinkedIn 视频分片上传与经 `readOrFetch` 的 `prepareMediaBuffer`），接纳上游 `autoLinkPreview = true`、`buildArticle()`（抓标题/摘要/缩略图，失败安全降级无图卡片）、`LinkedinDto.url` 的 `http(s)` 校验与前端输入框、`posts.service.ts` 按组织开关（默认 `false`）自动补首条链接；最终启停口径与票 07 一致。
   - **`posts.controller.ts` 与 `separate.posts.dto.ts`**：保留定制 `validatePosts`/`createPost`/`changeDate` 浏览器渠道门禁与公开批注 `S-V7`，接纳上游限流 `GET /posts/link-preview`（SSRF 审查归票 07）与 `/separate-posts` 的 AI 套餐守卫 + `SeparatePostsDto`（`S-27-5`/`S-27-6`，主审归票 08）。
   - **`social.abstract.ts`**：保留定制 `BadBody(..., outcome)` 与 `fetch(..., { retry?: false })`，接纳上游 `NotEnoughScopes` 增 `returnURL?`（归票 05 `S-F-4`）与 `handleErrors` 传 `stripQuery(url)`（`S-F-10` 去 query 防令牌进日志）。

### 路径归属核对（供实施阶段与票 10 对账）

- **主归 28 路径全部落定**：`posts.controller.ts`（Q9）、`posts.service.ts`（Q1/Q2/Q3/Q9）、`posts.repository.ts`（Q1/Q3）、`post.workflow.v1.1.3.ts`（Q1）、`post.activity.ts`（Q1）、`workflows/index.ts`（Q1）、`get.posts.dto.ts`（Q3）、`separate.posts.dto.ts`（Q9）、`update.post.date.dto.ts`（Q2）、`social.abstract.ts`（Q9）、`social.integrations.interface.ts`（Q1）、`public.integrations.controller.ts`（Q2/Q3）、`instagram.collaborators.tsx`/`instagram.audio.tsx`/`instagram.dto.ts`/`instagram.provider.ts`（Q5）、`tiktok.business.provider.ts`（Q6）、`telegram.provider.ts`（Q7）、`reddit.provider.ts`/`reddit.dto.ts`/`reddit.provider.tsx`（Q8）、`x.provider.ts`/`youtube.provider.ts`/`linkedin.provider.ts`/`linkedin.page.provider.ts`/`linkedin.dto.ts`/`linkedin.provider.tsx`/`facebook.provider.ts`（Q9），及仅上游新增的 `post.date.tool.ts`（Q4）、`posts.list.tool.ts` 增量（Q4）。
- **交叉路径**：`calendar.tsx`（`post.note` 蓝标归票 05、`z-[16]` 归票 05）、`schema.prisma`（`Post.note` 写入侧归本票、字段与 `autoLinkPreview` 落地归票 09）、`facebook.dto.ts`/`facebook.provider.tsx`/`facebook.preview.tsx`/`linkedin.preview.tsx`/`reddit.provider.tsx` 链接预览渲染（归票 07）、`integration.schedule.post.ts` 等 MCP 工具注册（归票 08）、`telegram-pairing.repository.ts`（归票 05 Q6、本票 Q7 执行 Provider 侧）。
- **安全门禁衔接票 10**：`S-F-7`（需库：双组织 + 浏览器渠道种子，含 `sau` 锁 `409` 与组织隔离）、`S-F-10`（离线：provider 单测 + spy 日志，断言无 `access_token`/流对象落盘）；Q6 必选 `user.insights` 的「App 未获批阻断新连接」须在实施阶段做 TikTok 应用权限核对，属外部待验项。
