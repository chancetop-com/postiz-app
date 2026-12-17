# 07 媒体与附件契约：各平台收发能力细则（官方一手文档核查）

- 票据：`.scratch/direct-message-management/issues/07-media-attachment-contract.md`
- 范围：Meta Messenger Platform（Send API / Attachment Upload / Templates / Webhooks）与 TikTok Business Messaging API（v1.3）。只引用官方一手文档；官方未明示项单列 Unconfirmed（共 14 项），不推测填空。
- 查阅日期：2026-12-15。引用中的短引为官方原文片段，URL 见文末来源清单。

## 结论

1. **Meta 可发**：文本（≤2000 字符）、图片/GIF、视频、音频、文件、贴纸、按钮与多类模板卡（Button/Generic/Media/Product 等）；发送路径有「URL 附件」「本地文件 filedata」「Attachment Upload 预上传 attachment_id」三条，图片 URL 上传 ≤8MB、其余 ≤25MB。**Meta 可收**：Webhook 直接给 `attachments[].payload.url`，类型含 image/audio/video/file/sticker/reel 等。
2. **TikTok 可发**：仅文本（≤6000 字符）、图片（JPG/PNG ≤3MB，先 upload 拿 media_id）、SHARE_POST（仅自己帖子）、TEMPLATE 问答卡、SENDER_ACTION；**无视频/音频/文件/GIF/贴纸发送端点**，界面应禁用这些入口。文本与图片不能同条发送。
3. **TikTok 图片收发是条件能力**：发图/收图仅当「双方国家均支持图片附件」时可用，须用 capabilities 端点按会话查 `IMAGE_SEND`；`false` 时该会话图片方向应禁用（该布尔同时覆盖发与收，官方未拆分，见 U-T2）。入站图片/视频只给 `media_id`，必须调 download 端点换 24 小时有效的 `download_url`（带 `x-user` 头）才能落盘。
4. **落盘原则**：两平台的临时 ID/URL 都会过期（Meta attachment_id 90 天、TikTok media_id 30 天、TikTok download_url 24 小时、贴纸 URL 30 天），Postiz 侧必须在有效期内下载并转存自有存储，不能把平台 URL/ID 当永久引用；入站体积/格式上限官方多未明示（见 Unconfirmed），落盘须按未知大小流式处理并自设上限。

## 平台 × 方向矩阵

### 发送方向（本系统 → 平台 → 用户）

| 平台 | 类型 | 限制 | 发送路径 |
|---|---|---|---|
| Meta | 文本 | UTF-8，<2000 字符 [M1] | `POST /{PAGE_ID}/messages`，`message.text` |
| Meta | 图片 / GIF | URL 方式图片 ≤8MB；多图 `attachments` 数组仅 image 类型、一次 ≤30 张 [M2][M3] | `message.attachment{type:image, payload:{url}}`；GIF 同样以 image 附件发送（指南示例为 GIF/图片）[M2] |
| Meta | 视频 | ≤25MB；URL 拉取超时 75 秒 [M3] | 同上，`type:video`，音频/视频/文件「from a URL will use the same format」[M2] |
| Meta | 音频 | ≤25MB；`Content-Type` 须为 audio 类型（如 `audio/mp3`）[M3] | 同上，`type:audio` |
| Meta | 文件 | ≤25MB（其余类型上限；编码后计量）[M3] | 同上，`type:file` |
| Meta | 贴纸 | 仅公开免费第一方目录内贴纸 + 点赞贴纸（ID `369239263222822` 常驻可用）[M4] | `message.sticker_id`（非 attachment 对象） |
| Meta | 模板卡 Button | 文本 ≤640 字符；按钮 1–3 个 [M5] | `attachment{type:template, payload:{template_type:button}}` |
| Meta | 模板卡 Generic | 标题/副标题各 ≤80 字符；每 element ≤3 按钮；轮播 ≤10 个 element；模板内 GIF 不动图 [M6] | `template_type:generic`，`elements[]` |
| Meta | 模板卡 Media | 仅 image/video（GIF 加入后可播放动图）；最多 1 个 element、≤3 按钮；**只接受 Facebook URL 或 attachment_id 外部 URL 不行** [M7] | `template_type:media`，外部资源须先 Attachment Upload 拿 attachment_id |
| Meta | 模板卡 Product | 商品须为同 Page 目录所有；轮播 ≤10 个；图/标题/价格自动拉目录 [M8] | `template_type:product`，`elements[].id = product_id` |
| Meta | 模板总览 | 官方模板页尚列 Receipt、Coupon、Customer Feedback、Image Grid、Utility Messaging、Structured Information 等（本票只细化票面点名的 Generic/Button/Product/Media）[M9] | 均为 `type:template` + 对应 `template_type` |
| Meta | 预上传复用 | attachment_id 仅原 Page 可复用；**ID 90 天过期**，过期须重新上传；已发送进会话的附件不过期（用户删除除外）[M3] | `POST /{PAGE_ID}/message_attachments`（URL 或 filedata）→ attachment_id；或发送时 `payload.is_reusable:true` 一步保存 |
| TikTok | 文本 | ≤6000 字符（含空格与 emoji）；48 小时内最多回复 10 条（收到新消息重置窗口）[T1] | `POST /open_api/v1.3/business/message/send/`，`message_type:TEXT`，`text.body` |
| TikTok | 图片 | JPG/PNG、≤3MB；`media_type` 仅 `IMAGE`；media_id 有效期 30 天，过期重传；**不能与文本同条** [T2][T1] | 先 `POST /business/message/media/upload/`（multipart）拿 `media_id`，再 send `message_type:IMAGE, image:{media_id}` |
| TikTok | SHARE_POST 分享帖子 | 仅能分享自己的帖子（"Currently, you can only share your posts"）[T1] | send `message_type:SHARE_POST`，`share_post.item_id`（用 `/business/video/list/` 取自己帖子 ID） |
| TikTok | 模板卡 QA_BUTTON_CARD | 标题 ≤40 字符；按钮 1–3 个，按钮标题 ≤20 字符；点击即以用户身份发出按钮文本作答 [T1] | send `message_type:TEMPLATE, template:{type:QA_BUTTON_CARD}`，按钮 `type:REPLY` |
| TikTok | 模板卡 QA_LINK_CARD | 标题 ≤40 字符；按钮 1–3 个，链接文本 ≤40 字符 [T1] | 同上，`type:QA_LINK_CARD` |
| TikTok | SENDER_ACTION | `TYPING`（输入中，5 秒自动消失）/ `MARK_READ`；该类型返回 message_id 为空串，因为不产生实际消息 [T1] | send `message_type:SENDER_ACTION` |
| TikTok | 视频 / 音频 / 文件 / GIF / 贴纸发送 | **无端点**：官方 Business Messaging 端点全集只有 send / conversation list / content list / media upload / media download / capabilities 等，media upload 亦只支持 IMAGE [T3][T2] | 界面禁用（见结论 2） |

### 接收方向（用户 → 平台 → 本系统）

| 平台 | 类型 | 限制 / 表示 | 接收路径 |
|---|---|---|---|
| Meta | 文本 | `message.text` + `mid` [M10] | Webhook `messages` 字段：`messaging[].message` |
| Meta | 图片（含 GIF）/ 音频 / 视频 / 文件 | `attachments[].type: image/audio/video/file`，`payload.url` 直给附件 URL；image 类型含 GIF（旧版口径 including gif）[M10] | 同上，`message.attachments[]`；URL 有效期官方未明示（U-M2） |
| Meta | 贴纸 | 新类型 `sticker` 带 `payload.sticker_id` + `url`；官方写明过渡期至 2026-08-30 期间同时发 `sticker` 与 `image` 两条，之后只发 `sticker` [M10][M4] | 同上；处理须兼容双发去重 |
| Meta | Reel / 帖子分享 / 预约等 | `reel/ig_reel`（带 `reel_video_id`）、`post/ig_post`（带 `id/title`）、`appointment_booking`、`fallback`（用户分享链接生成；不支持的分享可能发无 payload 的 fallback）[M10] | 同上；fallback 须兜底展示为链接/占位 |
| Meta | 模板相关入站 | 用户可分享 Page 商品进会话（`type:template` + `payload.product.elements`，需 `catalog_management` 权限才有商品详情）[M10] | 同上 |
| TikTok | 文本 | `text.body`；emoji 文本亦以 TEXT 返回（如 👍👍 示例）[T4] | Webhook（小写 type）与 `GET /business/message/content/list/`（大写 message_type）两条路径 |
| TikTok | 图片 | 只返回 `image.media_id`，无 URL；须用 media_id + message_id + conversation_id 调 download 换 URL [T4][T5] | Webhook `type:image`；或 content/list `message_type:IMAGE` |
| TikTok | 视频 | 只返回 `video.media_id`，同样走 download 端点（`media_type:VIDEO`）[T4][T5] | Webhook `type:video`；或 content/list `message_type:VIDEO` |
| TikTok | 分享帖子 SHARE_POST | 返回 `share_post.embed_url` 可嵌入链接；帖子隐私为 Friends/Only you 时该链接不可见 [T4] | 同上 |
| TikTok | 模板卡 TEMPLATE | 返回卡片 type/title/buttons 详情 [T4] | 同上 |
| TikTok | 贴纸 STICKER | 返回 `sticker.url`，有效期 30 天，过期时间含在 URL 的 `x-expires` 参数（秒级时间戳）[T4] | 同上 |
| TikTok | 表情 EMOJI | 返回 `emoji.url`，官方明示「The URL will not expire」永不过期 [T4] | 同上 |
| TikTok | 反应 reaction | content/list 的 `reactions[]`：`EMOJI`（文本）或 `AI_EMOJI`（`ai_emoji_url` 有效期 30 天，同样以 `x-expires` 标注）[T4] | content/list；Webhook 类型为 `reaction` [T6] |
| TikTok | 列表上限 | content/list 每次返回会话最近 20 条消息 [T4] | `GET /business/message/content/list/?conversation_id=...` |

## TikTok 图片能力检查语义（capabilities 端点）

- **端点**：`GET /open_api/v1.3/business/message/capabilities/get/`，参数 `business_id`、`capability_types`，响应 `data.capability_infos[].capability_result` 为布尔 [T7]。
- **查图片须带会话**：`capability_types` 含 `IMAGE_SEND` 时，`conversation_id` 与 `conversation_type` 必填；会话类型只有 `STRANGER`（用户已发消息但商家尚未接受/回复）与 `SINGLE`（商家此前已回复过的一对一会话）两种 [T7]。
- **语义合并发与收**：官方对 `IMAGE_SEND` 的定义是「The Business Account can send images and/or receive images in the specified conversation」——一个布尔同时覆盖发图与收图，**不拆方向** [T7]。因此 `false` 应理解为「该会话图片收发整体不可用」，界面禁用发图入口；但无法从响应区分是发送被禁还是接收被禁（U-T2）。
- **底层条件是国家对**：发送页与指南均写明「Sending and receiving image attachments via API are only available when both the sender and receiver are in countries that support image attachments in direct messages. Image sharing is not available in all markets.」即只有发送方与接收方国家都支持图片附件时才可用；支持国家清单官方未给出（U-T1）[T1][T8]。
- **调用时机**：upload 页与 send 页都提示先用该端点查询「TikTok account can send a media attachment to a conversation」再上传/发送；建议实现为：打开会话或点发图前按 conversation_id 查询，`false` 则禁用图片发送并提示该会话不支持图片（检查结果有效期官方未明示，见 U-T7）[T2][T1]。

## 接收媒体落盘注意事项（Postiz 侧实现含义，与官方事实分开标注）

以下第一组为官方事实-derived 约束，第二组为本系统应做的防御性处理（非官方原文）：

**官方约束（决定落盘时序）：**

- TikTok 图片/视频：Webhook 与消息列表只给 `media_id`，必须调 `POST /business/message/media/download/`（参数含 `conversation_id/message_id/media_id/media_type`）换 `download_url`，**该 URL 有效期 24 小时**，过期重调；下载时须带请求头 `x-user = {Access-Token}` [T5]。→ 落盘必须在入站事件处理链内同步完成下载，不能只存 media_id 等日后补拉。
- TikTok 贴纸 URL 30 天失效（以 `x-expires` 为准）、AI 表情 URL 30 天失效、emoji URL 不过期 [T4]。→ 贴纸类亦应在入站后及时转存，不可长期热链。
- TikTok 出站图片 media_id 30 天失效，复用同图须重传 [T2]；Meta attachment_id 90 天失效 [M3]。→ 商户素材库须存原图文件本身，不可只存平台 ID 反复引用。
- Meta 入站 `payload.url` 已是可直接下载的 URL（本文档未载明有效期，U-M2），但同一文档承诺「Attachments in message threads never expire」仅指 Meta 会话内展示，不等于该 CDN URL 永久有效 [M3][M10]。→ 仍应入站即下载转存。
- Meta 出站 URL 拉取：视频 75 秒、其他类型 10 秒超时，URL 须为有效 SSL 且响应足够快，否则报 2018008/2018294 [M3]。→ 出站优先走 Attachment Upload（filedata 本地文件或预上传），避免依赖慢的第三方图床 URL。
- Meta 图片 URL 上传硬上限 8MB 与「其余 25MB」并存，界面校验须按类型分别限：image 8MB、video/audio/file 25MB [M3]。

**防御性处理（官方未明示入站格式/体积，见 U-M5/U-T3，故须自设）：**

- 入站下载一律流式写入自有存储并设本系统硬上限（远大于已知出站上限），不预设平台格式；用实际响应 Content-Type/文件头探测真实类型，以 `media_type`/`attachments.type` 仅作提示。
- TikTok 入站视频/图片可能较大（上限未明示），下载在后台任务执行并保留 24 小时 URL 失效后的重拉入口：若首次下载失败且 URL 未过期可重试，过期则重新调 download 端点换新 URL（需保留 media_id/message_id/conversation_id 三元组）。
- 图片出站前按平台规则预检：TikTok 仅 JPG/PNG ≤3MB（GIF/HEIC/WebP 须转码或拒绝）、Meta image ≤8MB；文本计数按平台规则（Meta UTF-8 ≤2000、TikTok ≤6000 含 emoji）。

## Unconfirmed 清单（官方未明示，不推测）

Meta（5 项）：

- **U-M1 图片/文件modifier/模板消息的限流桶归属**：限流页只明示 Send API 两桶——文本/链接/反应/贴纸 300 次/秒/Page、含音频或视频 10 次/秒/Page；图片、文件、模板消息落哪桶未写明。这确认了票面示例「Meta 图片限流桶」问题目前无官方答案 [M11]。
- **U-M2 入站附件 `payload.url` 有效期与鉴权**：messages Webhook 参考页只给 `url` 字段，未载明过期时间或是否需要token。Overview 页提到的 privacy-aware CDN URL「content deleted or expired 后停止返回」是 Instagram 富媒体语境，不等于 Messenger 入站 URL 的有效期承诺。
- **U-M3 Messenger 各附件类型支持的编解码/容器格式清单**：Saving assets 页仅给出大小上限与音频 Content-Type 条件。Instagram Attachment Upload 页另有格式表（audio: aac/m4a/wav/mp4 等、image: png/jpeg/gif、video: mp4/ogg/avi/mov/webm、file: pdf），但该页标题与适用范围为 Instagram Messaging，**不可外推到 Messenger**，故 Messenger 格式清单仍属未明示。
- **U-M4 普通 image 附件发送 GIF 的动图行为**：发送指南以图片方式发 GIF 为例、Media 模板明示 GIF 可播放动画、Generic 模板明示 GIF 不动图；但普通 attachment 发 GIF 在客户端是否动图播放，无一页明示。
- **U-M5 入站媒体体积/格式上限，以及多图 `attachments` 数组的混用规则**：入站参考页未给大小/格式上限；多图数组官方只给了全 `url` 示例，每项能否改用 attachment_id 或 `is_reusable` 未载明。

TikTok（7 项）：

- **U-T1 支持图片附件的国家/地区清单**：文档只说「both the sender and receiver are in countries that support image attachments」、且「not available in all markets」，未给清单页。
- **U-T2 `IMAGE_SEND = false` 的原因与方向拆分**：响应只有单个布尔，且定义为 send and/or receive，故无法区分是国家不支持、发送被禁还是接收被禁，错误原因码官方未定义细分。
- **U-T3 入站图片/视频的原始格式、体积、分辨率上限**：download 端点只区分 `media_type:IMAGE|VIDEO`，未载明任何上限；落盘须按未知处理。
- **U-T4 download 的 `x-user` 头是否适用于视频**：下载页 Note 原文为「When downloading the image through the URL, you must include a header」只提图片，而端点同时支持 VIDEO；视频下载是否同样要求该头未明示（稳妥做法是两种都带，但此为实现选择而非官方明示）。
- **U-T5 `OTHER` 与 `reaction` 枚举差异**：content/list 的 message_type 含 `OTHER` 而 Webhook 的 type 含 `reaction`、无 `OTHER`；且引用消息为 OTHER 时官方明示「you won't be able to retrieve the content of the reply itself through API」。OTHER 覆盖哪些内容、Webhook reaction 的完整字段以哪页为准，未统一说明。
- **U-T6 音频/文件/GIF 入站归类**：两个枚举页均无 AUDIO/FILE 类型，GIF 是否归入 IMAGE 未明示；「无枚举」本身不能证明平台永不产生这类消息，故只记为未明示。
- **U-T7 capabilities 结果有效期与复查时机；图片消息是否计入发送配额**：官方未说明 capability 结果可缓存多久、何时须复查（如 STRANGER 转 SINGLE 后），也未说明 IMAGE/TEMPLATE 消息是否计入「48 小时内 10 条」窗口与 media/upload 本身的限流。

合计 Unconfirmed：**12 项**（Meta 5 + TikTok 7）。

## 来源清单（全部为官方一手文档）

Meta（developers.facebook.com）：

- [M1] Send API 参考（schema 页）：`text` 为「UTF-8, max 2000 characters」— https://developers.facebook.com/documentation/business-messaging/messenger-platform/reference/messenger-platform-send-api
- [M2] Send a message（content types 与 media attachment）：内容类型含 Audio/Buttons/Files/Menus/GIFs/Images/Stickers/Templates/Text/Videos；「The only media type allowed is an image, and it is limited to 30 images at once」；「Sending audio, video, or a file from a URL will use the same format」— https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages
- [M3] Saving assets（含 Send API 保存与 Attachment Upload API 用法）：「Attachment IDs expire after 90 days」；图片 URL 上传 8MB、其余 25MB；视频拉取超时 75 秒、其余 10 秒；音频 Content-Type 须为 audio 类型 — https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/saving-assets
- [M4] Sticker API：仅公开免费第一方贴纸可发；点赞贴纸 ID `369239263222822`；Webhook 中 sticker 类型与过渡期双发说明 — https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/sticker-api
- [M5] Button template：「UTF-8-encoded text of up to 640 characters」；按钮 1–3 个 — https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/template/button
- [M6] Generic template：title/subtitle 各 80 字符上限；元素至多 10 个；「GIFs are supported but are not animated」— https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/template/generic
- [M7] Media template：「only supports sending images and video」；「does not allow any external URL, only Facebook URLs」；外部资源须先 Attachment Upload — https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/template/media
- [M8] Product template：仅支持同 Page 的 product_ids；轮播至多 10 个 — https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/template/product
- [M9] Message Templates 总览：模板类型全集与选用表 — https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/templates
- [M10] messages Webhook Event Reference：入站附件类型全集（含 sticker 过渡期至 2026-08-30 双发、fallback、product 分享）与 `payload.url` 字段 — https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messages
- [M11] Messenger Platform rate limits：「300 calls per second … for messages that contain text, links, reactions, and stickers」与「10 calls per second … for messages that contain audio or video content」，未提图片/文件/模板桶 — https://developers.facebook.com/documentation/business-messaging/messenger-platform/overview/rate-limiting

TikTok（business-api.tiktok.com，v1.3）：

- [T1] Send a message to a conversation：文本 6000 字符上限（含空格与 emoji）、「A message cannot consist of both text and image simultaneously」、48 小时 10 条窗口、SHARE_POST 仅自己帖子、TEMPLATE 两类型与全部长度/数量限制、SENDER_ACTION 语义与空 message_id — https://business-api.tiktok.com/portal/docs/send-a-message-to-a-conversation/v1.3
- [T2] Upload an image：「File size limit: 3MB」「Supported image file format: JPG and PNG」「Currently, we only support `IMAGE`」；media_id「Validity period: 30 days」— https://business-api.tiktok.com/portal/docs/upload-an-image/v1.3
- [T3] Business Messaging API reference（端点全集）：Direct messages 仅列 send/conversation list/content list/upload/download/capabilities 等端点 — https://business-api.tiktok.com/portal/docs/business-messaging/v1.3
- [T4] Get a list of messages：message_type 全枚举（TEXT/IMAGE/SHARE_POST/VIDEO/EMOJI/STICKER/TEMPLATE/OTHER）、最近 20 条上限、贴纸 URL 30 天与 `x-expires`、emoji URL 不过期、image/video 只给 media_id 并指向 download 端点、OTHER 引用内容不可取 — https://business-api.tiktok.com/portal/docs/get-a-list-of-messages/v1.3
- [T5] Download an image or a video from a message：`media_type` 可选 IMAGE/VIDEO；「download_url … It is valid for 24 hours」；下载须带 `x-user = {Access-Token}` 头 — https://business-api.tiktok.com/portal/docs/download-an-image-or-a-video-from-a-message/v1.3
- [T6] Subscribe to Business Messaging Webhook events via Webhooks API：Webhook 小写 type 枚举（含 reaction）、image/video 的 media_id 与 download 指引、贴纸/emoji URL 有效期 — https://business-api.tiktok.com/portal/docs/subscribe-to-business-messaging-webhook-events-via-webhooks-api/v1.3
- [T7] Check the capability of a TikTok account：`IMAGE_SEND` 定义为「can send images and/or receive images in the specified conversation」；查图片须带 `conversation_id` 与 `conversation_type`（STRANGER/SINGLE）；响应为单个布尔 `capability_result` — https://business-api.tiktok.com/portal/docs/check-the-capability-of-a-business-account-for-a-conversation/v1.3
- [T8] Manage direct messages for a TikTok account：发图两步（upload → media_id → send）、media_id 30 天、「only available when both the sender and receiver are in countries that support image attachments」、下载图片用 media/download 返回 download_url — https://business-api.tiktok.com/portal/docs/manage-direct-messages-for-a-business-account/v1.3
