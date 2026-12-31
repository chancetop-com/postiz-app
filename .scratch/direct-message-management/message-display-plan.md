# 私信显示补全与客户评价

**2026-12-31 · 原型 A 已实现并通过本地回归 · 待真实渠道验收和发布**

Postiz 基线 `e7500a445`，Meta Graph API v27.0。本文补充[私信管理规格](spec.md)，作为本期开发与验收范围。[覆盖核查](research/08-message-display-coverage.md)保留完整调查结果，本文末尾暂缓的项目不进入本期交付。

[开发与审查记录](message-display-review.md) · [交互预览和 API 计算器](prototype/message-display.html) · [权限与提审手册](permission-requests.md) · [真实渠道验收手册](manual-verification.md)

## 先看结论

交付第 1～4 阶段，以及 **Facebook Messenger 对单条客服回复的好评或差评**。已有内容能识别的直接展示，编辑和撤回同步到原文、引用和会话列表。客户评价只附在对应的商户回复下。普通表情、满意度问卷和店铺评分各自独立。

| 需要确认的事项 | 本期结论 |
| --- | --- |
| 应用级订阅 | 按 12 月 31 日最后提供的字段清单，Meta 第 1～4 阶段所需字段均已开启。加入客户评价后，只有 Facebook Page 的 `response_feedback` 显示为 `Unsubscribed`。若已补开，保持即可。 |
| 新权限和审核 | [Messenger 订阅要求][messenger]列出 `pages_messaging` 与 `pages_manage_metadata`。未找到单条评价专属的新 OAuth 权限要求，不重复申请现有权限。上次权限表仍显示审核中，账号安装、客户授权及真实投递尚未验收。 |
| 额外 API | 日常展示以每条消息 **新增 0 次平台详情查询** 为目标。复用现有回补和订阅检查。首次补订阅、额外重试及媒体换址单独计量。 |
| 操作边界 | 第 1～4 阶段和 Messenger 单条回复评价已在本地实现。未更改平台开关、账号授权或线上数据，尚未发布。 |

## 1. 三个平台的订阅及权限

应用后台选择接收哪些事件，渠道账号安装决定具体账号订阅了哪些字段，权限和审核决定能否为该商户接收和处理。三项分别验证。以下记录来自应用后台和用户提供的配置快照，没有用真实客户账号验证收发。

| 渠道 | 应用级现状与本期目标 | 账号端实现和待验收项 |
| --- | --- | --- |
| Facebook Page | 原有 10 项已开，含 `message_edits`。客户评价增加 [`response_feedback`][page]，目标共 11 项。 | 把编辑和评价纳入可选安装字段。对已授权 Page 合并更新 `subscribed_apps` 并回读，分别记录结果。用测试 Page 确认原生评价入口、回调内容和可见范围。 |
| Instagram 经 Facebook 登录 | 已有 `message_edit`。通用 Instagram 页未提供单独评价开关。 | 沿用关联 Page 订阅路径，按 Page 支持的字段名安装。单独验证 IG 编辑的映射和投递，不照抄 IG 字段名，不把 FB 编辑回调当成 IG 验证结果。 |
| Instagram 直连 | 直连产品页已开 `message_edit`，无单独评价开关。 | 在直连账号订阅列表补入 `message_edit` 并回读。两个 IG 入口均从 `messages` 处理 `is_deleted`，各做一次撤回验证。 |
| TikTok Business | 沿用应用级 [`DIRECT_MESSAGE`][tt]。本期没有已确认的单条客服评价事件，不新增评价订阅。 | 在 `im_receive_msg`、`im_send_msg` 之外识别 `im_mark_read_msg` 和 `im_referral_msg`。商业后台准入、账号有效授权及实际订阅仍待核实。 |

### 配置对照

- **Facebook Page** 保留 `feed`、`mention`、`messages`、`message_echoes`、`message_edits`、`message_reactions`、`message_reads`、`message_deliveries`、`messaging_postbacks`、`messaging_referrals`。客户评价另需 `response_feedback`。不要用 `ratings`、`product_review` 或 `messaging_feedback` 代替。
- **两个 Instagram 入口** 共同用到 `comments`、`messages`、`message_edit`、`message_reactions`、`messaging_postbacks`、`messaging_referral`、`messaging_seen`。通用入口另保留 `mentions`。通用入口需要 8 项，直连需要 7 项。已开启的直播评论、快拍分析等无关字段不计入目标，不自动退订其他功能的字段。
- **Instagram 的评价边界**。[官方字段表][ig-fields]仅在 Instagram Messaging API（Messenger Platform）列列出 `response_feedback`。不能据此认定项目的两种 IG 登录都能收到。没有独立开关或真实事件证据时，本期不承诺 IG 评价，不把普通点赞转成好评。
- **权限快照**。上次 Meta 后台中 `pages_messaging`、`pages_manage_metadata`、`instagram_manage_messages`、`instagram_business_manage_messages` 均为标准访问，申请状态为 `Pending App Review`。对外开放前核实适用的高级访问和每个渠道实际授权。仅在确认已有授权缺失或失效时引导对应渠道重新授权。TikTok 依照[商业准入核查指南](tiktok-application-status-check-guide.md)检查，普通开发者后台的发布权限不能证明商业私信可用。
- **安装与失败处理**。按[各登录方式的订阅流程][ig-setup]读取原字段。仅在有缺项时写入完整并集并回读。同一 Page 上的 Facebook 与 IG 安装须互相保留字段。读取不完整不写入。新增字段被拒绝时记录具体缺项，保留原有基础私信、评论和发布能力，避免每条消息重复安装。`ready` 只说明基础连接可用，不能替代编辑和评价的逐项核对。

## 2. 修改范围

| 阶段 | 已发现的问题 | 交付行为 |
| --- | --- | --- |
| 1 · 消息识别 | 预约、IG 通用媒体和 TikTok 两种实时问答会变成“不支持”，带正文时附件可能消失。 | 预约显示申请、确认、拒绝、取消及平台返回的时间和时区。IG `media` 先核验格式，再复用图片、视频、音频或文件组件。TikTok 按钮问答和文字问答兼容实时嵌套及历史扁平格式，只有确认匹配时才标出选择。 |
| 2 · 编辑与撤回 | 同一编号已有正文时重放不会覆盖旧内容，撤回后引用和摘要可能残留。 | Facebook 和 IG 按原消息 ID 与可信编辑顺序更新原气泡，标记“已编辑”。IG 收到明确撤回时隐藏旧文及附件，更新引用、摘要、搜索与其他已打开页面。旧回调、缓存和历史回补不能恢复已撤回内容。 |
| 3 · 卡片与附件 | 分享卡重复、只有链接的模板不可用、多卡信息不完整，部分 TXT、CSV 文件无法识别。 | 对同一分享去重，合并帖子、Reels、媒体模板的标题、封面、合法链接和按钮。图文和多附件按序保留，缺哪一项只提示该项。补齐可用文件名、TXT/CSV 校验、贴纸和 GIF 预览、引用自己、媒体摘要、表情增删及快拍过期状态。 |
| 4 · 来源与回执 | 已读和送达范围不完整，广告、店铺、短链、按钮及平台自动消息缺上下文。 | 按 ID 或明确时间范围更新状态，送达不推断已读。展示已返回的来源、快速回复、按钮回传、命令、问答选择及平台自动消息标记。只在普通消息自带人工服务提示时向团队展示，不接管会话。 |
| 客户评价 · Messenger | 单条回复的正负反馈目前没有归档或展示。 | 匹配原回复，显示“客户评价 · 有帮助”或“客户评价 · 没有帮助”。不发问卷，不新增客户消息，不发送任何自动回复。 |

**一致性要求**

1. 同一消息在商户工作区、渠道及本次绑定、私信会话内匹配。实时推送、发出回显、原生端发出和历史回补不重复生成气泡。缺少可靠标识时不按相似正文或最近时间猜测目标。
2. 区分三种更新。常规补全仅补缺项，明确的编辑事件可以更新已有正文，明确撤回优先于两者。按 [IG 事件示例][ig-example]处理 `mid`、`num_edit` 和 `is_deleted`。历史取不到消息、附件过期或分享失效均不能推断整条消息被撤回。
3. 有正文就保留正文。对未知格式、链接过期、附件不可用、平台限制分别提示。缺少可验证的目标时不生成链接。快拍不另存媒体，不补抓私密或阅后即焚内容。文件保留来源、格式、大小和访问控制校验。
4. 单独来源通知、评价和回执只更新对应状态，不新增未读、不刷新回复窗口、不触发评论规则或私信自动化。已有合格按钮回传的业务规则不变。记录匿名类型和处理结果，日志不记录正文、账号标识、媒体地址或凭证。

## 3. 客户评价怎么显示

[Messenger 更新说明][changelog]将对商户回复的正负反馈定义为独立事件。标记在原回复下方，使用图标和文字，商户无需进入新会话。以下行为是本期设计，具体载荷键名、可用值、事件顺序和客户端按钮表现以上线前授权测试为准。

| 收到的情况 | 处理结果 |
| --- | --- |
| 对话人对“今天下午三点后可以到店取花”给出好评或差评 | 同一条商户发出的回复下只显示一个与反馈相符的标记。保留原有发送和送达状态。 |
| 对话人点了普通表情 | 仍按表情回应处理。表情可以和评价并存，不相互替换。 |
| 重复、迟到或相互冲突的评价 | 相同事件幂等。能确定先后时以最新有效反馈为准，不能确定时不盲目覆盖。 |
| 评价先到、原回复未归档 | 有明确目标时等待回显或既有同步精确匹配。没有可靠目标时跳过展示，只计匿名诊断。不得挂在最近一条消息上或为此逐条请求平台。 |
| 目标不可见、跨工作区、解绑或数据删除 | 不显示越权数据。待匹配及已关联信息遵守同一访问控制、隔离和删除规则。 |

评价不写入会话摘要，不改变会话排序、已读状态或回复资格。接入时先在授权测试环境确认 Messenger 客户端是否新增评价入口，再决定对哪些主页启用。若暂不可用，其他四个阶段仍可独立验收。

## 4. 额外 API 请求怎么算

只统计相对当前实现多出的平台出站 HTTP 请求。Webhook 推送属于入站，预览加载、文件下载流量和存储单独计量。平台内部额度计算可能与 HTTP 次数不同。

| 操作 | 预计增量 | 控制办法 |
| --- | --- | --- |
| 识别消息、编辑撤回、回执、来源、评价 | 每条 +0 | 只解析推送和本地已授权记录。新增识别的 Facebook 入站消息不触发额外姓名或头像查询。 |
| 现有账号检查中补订阅 | 已满足 +0，缺字段且首次成功时每个目标通常 +2 | 原流程已有一次读取。缺项时增加一次合并写入和一次回读。同一轮补编辑与评价只写一次。独立发起检查须另计首次读取及其他鉴权请求。 |
| 既有历史回补 | 同一次请求成功时 +0 | 只选择该入口已确认支持的字段。不增加轮询、全量扫描或按消息查询。字段拒绝、批量缺项后的新增重试和降级单查须单列。 |
| 新增媒体转存 | Meta 已有可用 URL 时 +0 次 Graph 查询。TikTok 每个新转存的图片或视频通常 +1 次换址 | 复用既有媒体流程，不重复下载相同附件。换址后的文件请求另计。 |

假设 100 个已连接的目标都缺字段，复用例行读取且合并安装首次成功，预计额外 **200 次**。之后收到 10 万条可在本地处理的事件，目标仍为 **0 次新增详情查询**。若需另外核对 100 个账号的订阅，单独读取另加 100 次。上述是对现有逻辑的模拟计数，未测量生产用量。

### 实现入口

| 工作 | 代码 |
| --- | --- |
| 应用字段、账号安装与回读 | [Facebook 共用安装逻辑](../../libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts#L2779) · [Page 字段选择](../../libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts#L2998) · [两个 IG 入口](../../libraries/nestjs-libraries/src/integrations/social/instagram.messaging.ts#L6) |
| 消息、评价及回执分流 | [Meta 接收器](../../libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts#L3148) · [Meta 回执](../../libraries/nestjs-libraries/src/integrations/social/meta.receipts.ts) · [TikTok 事件](../../libraries/nestjs-libraries/src/integrations/social/tiktok.messaging.ts) · [内容解析](../../libraries/nestjs-libraries/src/integrations/social/direct-message-content.ts#L529) |
| 归档、合并和额外调用 | [归档](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/direct-message.repository.ts) · [同一消息合并](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/message.context.ts) · [资料查询条件](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/direct-message.service.ts#L350) · [Meta 回补](../../libraries/nestjs-libraries/src/integrations/social/meta.recovery.ts) · [TikTok 回补](../../libraries/nestjs-libraries/src/integrations/social/tiktok.recovery.ts) |
| 界面 | [原型 A 卡片与状态](../../apps/frontend/src/components/direct-messages/message.context.tsx) · [会话抽屉](../../apps/frontend/src/components/direct-messages/conversation.drawer.tsx) · [引用和卡片](../../apps/frontend/src/components/direct-messages/rich.content.tsx) · [附件](../../apps/frontend/src/components/direct-messages/message.attachments.tsx) |

## 5. 验收与发布

解析、归档、展示和订阅降级已通过[本地回归](message-display-review.md)。发布时需同步 Prisma 客户端和数据库结构。以下清单留给授权渠道的产品验收，模拟事件通过不代表真实投递通过。

- [ ] **消息内容**。Messenger 预约单发和带文字、IG 两种登录的通用媒体、TikTok 两种问答的收发方向和历史格式均能显示。未知附件不影响同条正文和其他附件。
- [ ] **变更顺序**。模拟原文 A、编辑 B、重放 A、撤回、历史重放 B。编辑后只见 B，IG 撤回后在抽屉、其他已开页面、摘要、引用及附件访问中均不再暴露旧数据。
- [ ] **卡片与文件**。实时与历史两种顺序下同一帖子只显示一次。只有合法链接的卡片可用。过期媒体、损坏文件、TXT、CSV、PDF 分别展示正确结果。
- [ ] **状态与来源**。送达 ID 与时间范围不漏算，未覆盖的消息不误标已读。来源通知不伪造客户发言。平台自动消息只加来源标识。
- [ ] **客户评价**。用 Messenger 测试好评、差评、普通表情、重复推送、评价先到和无权访问。验证原回复仅保留一个有效评价，未读数、排序、摘要、发送次数不变。
- [ ] **订阅与费用**。分别记录四条连接路径的应用字段、账号有效订阅、授权和匿名测试结果。对照新旧实现的出站请求数。可选字段拒绝时验证基础私信、评论、提及和发布不受影响。遇到异常先停用该扩展，回退时只移除本次新增且未被其他渠道使用的订阅。
- [ ] **上线记录**。按[现有验证手册](manual-verification.md)记录测试时间、渠道别名、事件类型、结果、请求差额和未验证项。缺授权则标为未验证，不宣称已覆盖。

## 6. 暂缓清单

- 满意度问卷、额外征评、即时表单、收货资料及表单答案查询。本期不新增 `messaging_feedback`、`messaging_in_thread_lead_form_submit`、`messaging_customer_information`。
- Facebook 原生商品目录卡片的完整回显详情和客户购物车。不申请 `catalog_management`，不新增 `send_cart`。
- 多客服应用交接、备用通道、控制权切换及专门的只读接待流程。不新增 `messaging_handovers`、`messaging_handover`、`standby`。
- TikTok 欧洲精简通知 `im_receive_msg_eu` 及其触发的额外同步。保留已有历史回补。
- 其他平台的单条评价、自建私信自动化、快拍链接贴纸留存、收据、优惠券及图片网格专用渲染。未取得真实可用字段时不推断内容。

[messenger]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks
[page]: https://developers.facebook.com/docs/graph-api/reference/page/subscribed_apps
[ig-fields]: https://developers.facebook.com/documentation/instagram-platform/webhooks/fields
[ig-setup]: https://developers.facebook.com/documentation/instagram-platform/webhooks/setup
[ig-example]: https://developers.facebook.com/documentation/instagram-platform/webhooks/examples
[changelog]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/changelog
[tt]: https://business-api.tiktok.com/portal/docs/subscribe-to-business-messaging-webhook-events-via-webhooks-api/v1.3
