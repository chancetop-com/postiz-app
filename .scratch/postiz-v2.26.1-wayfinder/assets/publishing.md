# Azure 附件、历史排期和发布结果的合并依据

对照的三个修订是定制 main `8ee3daf4`、官方 v2.26.0 `132859f3` 和官方 v2.26.1 `12e34e52`。下文的“上游新增”均以两个官方标签为准。源码链接指向工作树，复核历史版本可用 `git show <修订>:<仓库内路径>`。运行记录在末节。

## 同一条排期的附件怎样到达渠道

| 环节 | 官方 API 渠道 | SAU 浏览器渠道 |
| --- | --- | --- |
| 草稿与归属 | 网页直传凭据和确认使用已登录组织。公开 API 的 multipart 和 URL 导入使用 API key 所属组织。已确认 Azure 源站 URL 可匿名读，草稿保存媒体 ID、持久路径、封面、替代文字及渠道设置。 | 支持不完整草稿，保存共享编辑内容及每个选中账号是否覆写。正式排期在写一批帖子之前逐渠道校验。桌面任务要求有效绑定，主媒体必须能以 ID 在当前组织未删除媒体中查得，取数据库路径。独立封面查同组织记录，视频的已存缩略图还需匹配原值及该组织的 Azure 上传前缀。 |
| 更换附件 | 上游新增 `PUT /public/v1/posts/:id/attachments` 与 MCP `postAttachmentsTool`。整组替换未发布主帖，`[]` 清空并仍须通过该状态及渠道的校验。评论附件、帖子 ID、日期和渠道设置应保留。普通 API 拒绝评论 ID、已完成帖和已过期的 QUEUE。 | 上游没有 SAU。main 的 `updateBrowserSettings` 在事务内检查锁、状态、组织、更新时间和工作流 ID，只写 settings。照搬该早返回会让附件接口报告成功却没有写 image。需要把附件写入同一锁定边界，复核前端重开后该账号仍显示新附件，共享内容及其他账号不被覆盖。 |
| 发布时读取 | 以 V112 为例，工作流睡眠后用组织和帖子 ID 重新取主帖及评论，再将每条的 `settings`、`image` 交给 activity。处理完成的媒体可更新为最新路径。URL 拉取渠道使用持久地址，字节上传渠道从该地址读取。TikTok 可按组织另存 JPEG 发布副本。 | 预下载和上传时间按 occurrence 保存，已有记录缺少 timing 时按原定到期时刻上传。默认到点交接，配置超前量后可提前准备。授权上传的事务会重读素材、顺序、封面、设置和绑定，只有媒体 ID、角色和版本化 URL 与桌面准备清单一致才上锁。清单变更可重新准备；取消、改期、撤销绑定的旧任务不能再启动。 |

**附件接口的三个验收点**

1. 对有循环周期的 QUEUE 主帖仅替换附件。上游 `updateUnpublishedPost` 用 `type: 'update'` 调 `createPost` 时没有传 `inter`，仓储用 `inter ? +inter : null` 写回 `intervalInDays`。因此本次虽保留 workflow 身份，后续重复可能消失。候选应以改动前后的原周期、精确到毫秒的日期、批次、评论、自动化关联和下一次执行为断言。时间另需注意上游重组日期只格式化到秒。
2. MCP 的 `toMedia` 接收 URL，`postAttachmentsTool` 给每个条目临时生成 ID。普通 API 也支持已上传媒体的 URL 形态。对 SAU 应将可核实的当前组织媒体映射到真实 ID，保留顺序和封面，对无法解析的项给出错误。候选要演示同一个已预下载任务在换图后得到新清单，上传锁取得后修改被拒，工作流 ID 及次数可核对。
3. 组织媒体记录与匿名 Blob 读链接有各自的边界。main 与上游的普通 API 发布准备中，`PostsService.updateMedia` 补全库记录调用只按 ID 查找的 `getMediaById`，不能据此证明普通 API 的记录归属。适配新入口时，查库补全须按当前组织及有效记录约束，验证已获准的外部 URL 仍按既有渠道约定处理。SAU 的组织、媒体和缩略图检查已有独立路径。

证据见[公开 API](../../../apps/backend/src/public-api/routes/v1/public.integrations.controller.ts)、[帖子服务](../../../libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts)、[帖子仓储](../../../libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts)、[媒体仓储](../../../libraries/nestjs-libraries/src/database/prisma/media/media.repository.ts)、[桌面清单](../../../libraries/nestjs-libraries/src/database/prisma/browser-publishing/browser-publish-content.ts)、[开始上传的事务](../../../libraries/nestjs-libraries/src/database/prisma/browser-publishing/browser-occurrence.repository.ts)和[编辑器还原共享内容](../../../apps/frontend/src/components/new-launch/add.edit.modal.tsx)。上游新增的工具在 `12e34e52:libraries/nestjs-libraries/src/chat/tools/post.attachments.tool.ts`。

## 有历史设置或媒体 ID 的渠道

| 渠道及在途边界 | 两版处理和候选验收依据 |
| --- | --- |
| Instagram，Facebook Login | main 的地点选择使用有位置数据的 Facebook Page，ID 按字符串保留。单图和 Reel 传 `location_id`，轮播子项不传，父容器才传。Story、Standalone 均不发送。无效地点的确定拒绝给出可读错误。两个官方标签均无这套位置字段。升级前子容器已经创建的轮播还在 Temporal `pendingData` 中保存 `locationId`、`isAiGenerated`；上游 finalize 读取 `madeWithAi`。要从这个中点续跑，核对原子容器 ID、父容器唯一一次创建、位置及 AI 声明。新旧 AI 字段的产品语义由[历史排期与 Instagram AI 字段兼容](../issues/10-instagram-ai-compatibility.md)决定。[地点出站用例](../../../tests/instagram-location.test.ts) · [API 校验用例](../../../tests/publish-options-public-api.test.ts) |
| TikTok Business，发送到收件箱 | main 视频草稿的 `post_info` 仅 `upload_to_draft: true`；照片草稿保留标题、说明、`is_draft`，要求披露时顶层发 `is_ai_generated: true`，两种草稿均不发地点或品牌标志。上游草稿请求仍附品牌字段，视频还可附说明；新版规则另说明视频不会在收件箱保留说明。以 main 已定字段及废弃字段约定验收，不把发送请求视为平台保留字段的证明。两端拿到 `share_id` 后沿该 ID 查询，`SEND_TO_USER_INBOX` 视为交付完成，记录 `releaseId=missing` 和带 ID 的收件箱链接，工作流通用成功通知可能显示“已发布”。当原链接解析后来遇到 `FAILED` 且没有公开 ID，上游增加日志，仍返回收件箱，未产生重新上传或第二次失败通知。首次交付即收到 `FAILED` 属于明确失败。真实账号是否保留照片草稿的 AI 标记尚未验证。[出站载荷](../../../tests/tiktok-ai-disclosure.test.ts) · [Azure 拉取与状态回执](../../../tests/tiktok-azure-publish.test.ts) |
| Mastodon 默认及自建实例，尚未取得媒体 ID | v2.26.0 直接用 v1。main 与 v2.26.1 都优先 v2。实例在上传时回 422、v1 可受理同一文件时，main 仅上传一次后报错；v2.26.1 重新读素材并向 v1 上传成功。main 仅在 v2 回 404 时走此兼容分支，上游收到有 HTTP 响应的错误时除 429 均可走 v1。已有 media ID 的轮询是另一阶段，不应重复上传。这不等于已产生两条社媒帖子。采用哪些回退条件见[决定 Mastodon 拒绝媒体后何时再传一次](../issues/19-mastodon-media-fallback.md)。[历史媒体及回复用例](../../../tests/azure-channel-attachments.test.ts) |
| YouTube 封面、Pinterest 替代文字 | main 用原会话和 Azure Range 续传，取到视频 ID 后设置封面；上游的新式 pending 路径先保留视频 ID，等待 processingDetails 或最多十分钟后再传封面。旧阻塞 `post` 直接循环调用 finalize，不经过相同的状态检查。分别测旧活动、已取得视频 ID、旧 pendingData 没有 `processingSince`、封面被拒仍保留已发布 ID。Pinterest 上游将最多 500 字符的媒体 alt 放进 pendingData 再传 `alt_text`；旧 pendingData 缺字段仍应发布。两处都沿用已取得的上传标识。[原有 YouTube／Pinterest 用例](../../../tests/azure-youtube-reddit-pinterest.test.ts) |

TikTok 普通版沿用 Azure `PULL_FROM_URL`；前缀被拒返回平台原因，一次已受理的请求沿原 publish ID 查询。剪辑、旁白幻灯片的**生成**与已保存的成片能否读取是不同的检查，生成问题已有[决定 Azure 商户升级后如何生成旁白幻灯片](../issues/11-azure-narrated-slides.md)。其他渠道的文件/URL 传输沿用[35 个渠道的矩阵](../../azure-blob-storage/issues/04-platform-scope.md#各渠道的改动与验收)。

## 结果不确定时谁能再发

工作流登记文件需要合并两侧导出。保留定制的 `browserPostWorkflow`、`browserPublicationNotificationWorkflow` 和摘要通知，再加入上游的 `automation.workflow`、`automation.cleanup.workflow`。浏览器旧历史依赖 `browser-media-preparation-v1`、`browser-poll-cadence-v2` 分支及无 timing 的旧记录；跨轮询批次 `continueAsNew` 仍查询同一发生次。已有 [工作流登记](../../../apps/orchestrator/src/workflows/index.ts) 和[排期测试](../../../tests/browser-media-schedule.test.ts)可据以核对。

**普通 API 发布。** 两个官方标签对 `post-workflows/` 没有增量；main 保留 V101–V112 类型以及旧重复帖子派生的对应版本。V101–V105 走阻塞的 `postSocial`；支持 pending 的较新工作流从 `postSocialPending` 开始，平台已受理后按原标识轮询，需要时 finalize。上游在共享发布 activity 里加未完成选页的检查，影响 Facebook、Facebook Login 的 Instagram、Google Business Profile 和 LinkedIn Page 的旧排期与新排期；LinkedIn 另识别合法的同 ID 页面。合并时在 main 现有解密、心跳和调用链上接入，并保留浏览器个人资料交接。历史类型、活动名与 `pendingData` 都是兼容面。[历史工作流登记测试](../../../tests/temporal-continuity.test.ts) · [当前发布活动](../../../apps/orchestrator/src/activities/post.activity.ts)

V112 平台明确拒绝会记 ERROR 并发失败通知；已受理但轮询无定论会记 ERROR 并提醒先查平台。上游日历在 ERROR 时把两种未确认错误翻译成“先查账号再重发”，重新成功后隐藏旧错误。普通成功会写 release ID 和 URL，再发站内通知及按偏好投递的邮件，后续可发 webhook。确定发布后的通知失败不会触发工作流再次发帖。此链没有 SAU 的人工复核锁。上一轮隔离演练实际观察过两类重复：成功写回和错误写回都永久失败，遗留 QUEUE 被补偿扫描再次派发；平台已受理 finalize，但 worker 在首个心跳抵达之前死亡，恢复时再次 finalize。此次没有测量现网发生率。应独立记录平台接受次数和本地最终状态。[V112](../../../apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.2.ts) · [原故障演练](../../postiz-v2.26.0-implementation/issues/13-delivery-fault-recovery.md)

用户主动再次排期还有独立差异。对已 PUBLISHED 的普通渠道帖，`PUT /posts/:id/date` 显式选 `action=schedule`、省略 `republish`，main 和 v2.26.0 拒绝，v2.26.1 清除 release 资料并重新排入 QUEUE。复用帖子 ID 以 `type=now/schedule` 保存也有相同差异。上游创建请求仍接受并忽略 `republish` 字段，普通日期变更默认使用 `update`。main 的浏览器仓储还有事务内二次检查，改期会分配新的 occurrence。处理方式见[决定已发布帖子再次排期时是否需要显式确认](../issues/16-published-post-reschedule.md)。

**SAU 浏览器发布。** Gateway 按发生次的 workflow ID 保存认领及回执。交接响应丢失时先读同一笔；未认领且超过原截止期才可记 `timed_out`。已启动但可能已提交或最终结果逾期，记 `needs_review`、帖子 ERROR、锁继续持有，发组织站内通知及按失败偏好的邮件。复核先查迟到的确定回执，仍未定才由有权限的成员或运维在原发生次登记已发／失败、人员与时间；人工判定后，后到回执不能覆盖。未确认期间不会据此另发。确定的正式成功写 PUBLISHED，且成功的循环帖按同一 Post ID 新建下一发生次。仅准备成功回到 DRAFT。正式成功／失败／认领超时有终态通知；成功附可用链接、进入组织摘要并可发 webhook，失败走失败邮件偏好，仅准备不发正式结果通知。[桌面工作流](../../../apps/orchestrator/src/workflows/browser-post.workflow.ts) · [结果与复核](../../../libraries/nestjs-libraries/src/database/prisma/browser-publishing/browser-publishing.service.ts) · [通知事务](../../../libraries/nestjs-libraries/src/database/prisma/browser-publishing/publication-notice.ts) · [浏览器发布约定](../../../docs/browser-publishing.md)

## 证据与候选复验

| 证据 | 本轮结果 | 实施时需要补齐 |
| --- | --- | --- |
| 从固定 main 导出的源码和测试，使用该 SHA 检出的既有依赖，以 pnpm 执行 | 7 个文件共 142 通过、2 跳过。Instagram 地点 27、TikTok AI／地点 20、浏览器通知 4、浏览器排期 4、Temporal 登记／活动契约 52、TikTok Azure 24、Azure 公开 API 上传 11。Azure 测试使用本机模拟 Blob 和 Nest HTTP 服务；上述运行均未向真实平台发帖。 | 跳过的是需要 Temporal 服务的通知回放及需单独开启的 1 GiB MP4 边界。其余结果只代表选定 main。测试入口见[Azure 公开上传](../../../tests/azure-public-api-upload.test.ts)、[通知](../../../tests/browser-notification-workflow.test.ts)、[排期](../../../tests/browser-media-schedule.test.ts)。 |
| Mastodon 两端发布器差异实验 | 在临时目录分别取 M/U 的 `mastodon.provider.ts`，共用固定 main 依赖。以 stub fetch 对两端的 `postPending` 各执行一次，相同素材、v2 回 422、v1 回 media ID。两项断言通过。M 读取 1 次，POST v2 后报错；U 读取 2 次，依次 POST v2/v1 后返回原 v1 media ID。 | 依[媒体回退取舍](../issues/19-mastodon-media-fallback.md)对主帖、回复、404、422、429、取 ID 后查询分别断言请求次数、最终状态及提示。 |
| 最终合并 SHA | 新增附件端点和工具、普通渠道库记录归属、Azure 无盘部署、真实 Gateway／桌面、历史 Temporal 回放及第三方平台结果在候选上均待实测。 | 从旧库复制隔离样本，分别选旧草稿、已预下载、已交接、等待平台及复核中的帖子，用同一 workflow ID、事件序列、媒体摘要、平台提交计数、通知记录和日历状态逐项对照。运行 [SAU HTTP 示踪](../../../tests/browser-publishing-http.test.ts)、`pnpm test:replay` 和[放行票](../issues/08-acceptance.md)规定的候选检查；真实渠道验证按用户授权安排。 |
