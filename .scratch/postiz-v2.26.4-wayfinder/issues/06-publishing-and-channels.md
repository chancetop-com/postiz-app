# 裁决发布与社交渠道

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Blocked by: 01, 02, 03

## Question

裁决发布与渠道层的上游增量（安全与非安全一并）与定制发布行为的冲突面，逐渠道对比同一输入在两版的结果：

- Facebook：上游 provider 大改（`b17e2f17a` 视频 AI 标签等）与定制 AI 披露、共同作者、内容地点、手动 Page ID 录入、Location 查找指引的叠加；视频与 Story 的 AI 标签发送路径以哪套为准。
- Instagram：上游 2207032 重试与 publish probe（`fa8c47c88`）、图片/音频改动，与定制手动 Facebook Page ID、共同作者邀请（`f937f05e7`）、Story AI 输入的兼容；重试不得与定制幂等/去重语义冲突。
- X：文章链接与内嵌图片（`cc0fa12b1`）与链接损坏修复（`b84d72c3a`，触及 short-linking）、定制链接处理规则的先后关系。
- GMB：上游定位日志与 location picker 地址展示（`f1d789285` 等）与定制 GMB 地点行为。
- Telegram：官方 bot 直连链接（`a3c2b83eb`）与定制 Telegram provider/connect 流程。
- 通用渠道行为：需重连渠道隐藏与 `refreshNeeded` 类型（`de3ad6034`/`d95880c8f`）、已停帖子展示重连原因（`bfad81eb8`）、对已删除渠道拒绝建帖（`e00e53770`）与定制断开/隐藏 YouTube·LinkedIn（`0c1674430`）、排队帖重排、SAU 锁定的兼容。
- 附带采用项：OpenAI 图片模型名变更（`c94eee8c5`）、音乐选择器 UX（`0191be3cf`）是否原样采用，定制生成媒体计费（[02 定制盘点](02-custom-feature-inventory.md)）是否受影响。

HITL 会话：grilling + domain-modeling；按地图三档规则裁决，渠道真实发布类验收标注外部待验。

## Answer

前提（已与用户确认）：本票各条的问题根源都在上游 v2.26.2 内容基线（B），定制是在基线上的 graft 落点；裁决以「采用上游修复、落到定制对应入口」为基准，仅保留有代码证据的定制有意设计契约。

### Q1 Facebook AI 标签：普通视频采用上游等待+编辑路径（用户选 A）

- 根源：B 版 DTO 明示 `made_with_ai` 仅 text/link/photo，视频/Story 被丢弃。定制现状（普通视频在 `/videos` 创建请求带 `is_ai_generated=true` 后直接完成）与上游修复实测结论冲突：该参数在创建时被受理但不显示标签，只有视频处理就绪后编辑其关联 Page post 才显示。
- 定案：普通视频删除创建参数，改为 pending 等待——`checkPostStatus` 轮询处理状态（上限 7 分钟），就绪后经关联 Page post 的 post_id 发送 AI 编辑；该等待/编辑 graft 进定制 `finalizeVideo` pending 结构，与共同作者邀请（一次一个目标）、地点编辑串行共存。AI 等待超时/处理错误/编辑失败：帖子照常完成、不带标签、只记警告日志，绝不让帖子失败或重发视频；共同作者/地点步骤失败保留定制 `PublishedWithError` 语义。存量在途 pending（无 `madeWithAi`/`started` 字段）按无 AI 处理。DTO `made_with_ai` 说明文案实施时按最终路径改写。
- 覆盖范围：graft 落点在 `postNonStory`/`finalizeVideo`，不按字符串门控，故 `post_type=video` 与含视频的 Feed 帖（`post_type=post`/未填且首媒体为 mp4，同走 `/videos`）一并覆盖。
- 其他视频形态不是同一问题：Reel（`post_type=reel`）参数在 `/video_reels` finish 发布调用上带，Story 视频在 `video_stories` finish 发布调用上带，Story 照片用 Story post id 后置编辑——均非「创建带参」机理，保留定制路径；其中 Reel 路径上游无实测背书（B 版无 Reel 类型），列为外部待验，若实测不显示再按同一等待+编辑模式追加 graft。Instagram AI 参数在不可见 container 上、由 `media_publish` 发布，B 版即如此且增量未改，不扩范围。
- 验收：离线断言创建（无 AI 参数）→ pending 等待 → 编辑关联 Page post → 共同作者/地点顺序与失败语义；真实 Facebook Page 显示效果外部待验。pendingData 形状变更须过票 10 的 Temporal 历史回放。

### Q2 Instagram 2207032：采用上游重试+probe，收尾 graft 至定制 unconfirmed 契约（用户按推荐）

- 根源：B 版 container 创建与 `media_publish` 遇 2207032 首次失败即抛错。采用上游两项动作：container 创建仅对 `Failed to create media` 最多重试 3 次、间隔 5 秒（每次复用同一组参数——共同作者、AI 披露、地点、音频、手动 Facebook Page ID 的 `graph.facebook.com` 类型均不变）；`media_publish` 绝不由 transport 重发。
- 发布 probe 收尾 graft：Story 循环遇 2207032 先 probe，container 为 `PUBLISHED` 则跳过该项继续（与定制恢复语义一致）；单帖/轮播已发布走定制 `publishedWithoutMediaId()` 的 unconfirmed 警告（不采上游以 container id 冒充 media id、账号主页冒充 permalink 的 completed 回执）；未发布照常抛原错。既有 2207051 probe 与 pending 防重发布结构（check 见 `PUBLISHED` 即停、Story 跳过已发项）不变。
- 验收：离线桩断言创建重试次数/参数一致、publish 不重发、probe 三分支结果；真实 Instagram 发布外部待验。

### Q3 需重连渠道过滤：原样采用上游一行条件（用户确认按推荐）

- `refreshNeeded` 不删除：`Integration.refreshNeeded` 列（`schema.prisma:448`）、后端置位/返回、日历菜单的重连入口与「新建帖」隐藏（`menu.tsx`）全部不变；上游 `d95880c8f` 的类型声明在 HEAD 已具备（`calendar.context.tsx:45-47`），no-op 核对即可。
- 唯一变更：`picks.socials.component.tsx` 新选分支过滤加 `!refreshNeeded`；既有帖分支（`exising.integration`/siblings）一字不动，故编辑既有帖、排队重排、SAU 锁定后编辑/改期不受影响；已排队帖子不变，发布仍停在重连并显示下方原因文案。前端落点呈现归 08，本项定渠道行为边界。
- 验收：离线渲染断言——新建态需重连渠道不出现、编辑既有帖时仍出现；唯一渠道需重连时选择器为空、须先从日历菜单重连（上游原文代价，已确认接受）。

### 已按三档规则采用项（上游修复默认采用，graft 到定制入口）

- **Facebook 其余**：手动 Page ID 录入、Location 查找指引（未找到/无权限/失败均引导手动输入）、共同作者搜索与邀请、内容地点字段为定制实现且上游未动，全保留；Story AI 保留定制双路（视频 Story finish 带参、照片 Story 后置编辑+`PublishedWithError`），不换上游发布带参。
- **X 与链接**：接口 `stripLinks` 扩大为 `(settings?)`；`XProvider.stripLinks(settings)` 对 article 返回 false，tweet 仍受 `STRIP_LINKS_FROM_X_POSTS` 控制；`posts.service` 保存时传 `post.settings`，顺序为「`removeLinks` 决定是否跳过短链转换 → 再剥链接」；短链服务排除 `<img src>` 的 URL 不改写（ask 与转换两处）；统一 URL 模式 `strip.links`（含尾标点去除、非拉丁字母、配对括号、possessive 处理）与 `strip.html.validation` 的 `convertToAscii` 保留标签/链接字符整包采用（后者自动合并、呈现归 08）；LinkedIn 评论与页面 auto-plug 评论改纯文本 `post.message`/`fields.post`，主帖仍走 `fixText`。定制 X 文章内嵌图片上传、封面、图片处理逻辑不变。
- **GMB**：上游三处失败日志采用（accounts/locations 非 200、location 未找到）；定制地址拼装（addressLines+locality+行政区+邮编）、视频媒体校验、已选地点复核（`Invalid Google Business location`/「地点已变更请重选」）保留。
- **Telegram**：采用 `TelegramProvider.getBotLinks()`（`getMe` 用户名生成 Channel/Group 直连链接 + QR，`qrcode` 根依赖已存在）与新端点 `GET /integrations/telegram/links`、前端三方式选择（QR/打开链接/按准确用户名搜索并警示第三方 bot）+「已加 bot 继续」+ 60 秒提示 + 返回链接，链接加载失败回退旧流程；`getBotId` 无匹配日志采用。定制配对语义（`TelegramPairingRepository.pending/claim/remember` 的 Redis NX 与 callback state 绑定）不变，`/connect <word>` 流程不变。
- **通用渠道**：`curatedError` 新增三类文案采用（`Refresh channel needed`、`Channel disabled`、workflow `refresh_token` 失败均给出带平台与渠道名的固定文本，含 Instagram 190/460 会话失效改写）；已删渠道拒绝建帖 graft 至定制唯一门禁 `postingIntegration` 补 `deletedAt` 检查（覆盖 `mapTypeToPost`/`validatePosts`/浏览器改期断言路径），明确不改 `postableChannel`/`officialChannel` 全局定义（其缺 `deletedAt:null` 为定制抽象现状，扩大改动会波及列表/发布路径）；`no.auth.integrations.controller` 上游日志 hunk 适配采用（连接失效/拒绝/`migrateIntegration` 失败只记日志后抛原错，不记录 token/state，Connect Link 语义归 05）。`posts.controller` 的评论组织隔离属 05 票、不在本票结论内。
- **附带项**：OpenAI 生图模型改 `gpt-image-2.6-sunburst` 整包采用（`openai.service` 为 onlyU、HEAD 未改，参数与 b64 响应不变）；`MediaService.generateImage` 的 `useCredit` 预留/失败退款外层与 agent/autopost 不计积分路径不变，故定制生成媒体计费不受影响。音乐选择器采用上游两文件（Instagram 音频已选试听再查、TikTok 搜索行 play/plus 分离、Instagram 预览失败捕获），图标 union 归 08，无计费影响。
- **SAU/排队重排**：上游未触 `changeDate`、帖子仓储与 `browserLocked`，维持现状；Q3 的既有帖分支豁免保证锁定帖编辑/重排入口不变。

### 外部待验（离线桩不能替代，实施阶段逐项实测）

真实 Facebook 普通视频/Reel 的 AI 标签显示、真实 Instagram 2207032 发布恢复、真实 X 文章链接与内嵌图片、真实 Telegram 经直连链接加 bot 并完成配对、真实 LinkedIn 评论纯文本。
