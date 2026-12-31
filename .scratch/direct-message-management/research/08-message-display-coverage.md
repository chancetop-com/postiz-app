# 08 私信中哪些内容没有显示

核查日期为 2026-12-31。仓库基线为 `e7500a445`，Meta 版本取自 `S/facebook.provider.ts:89` 的 Graph API v27.0。范围包括 Facebook Page、Instagram 经 Facebook Login 关联 Page、Instagram Login 直连和 TikTok Business。以下结论来自平台一手文档、本地源码与虚构数据的离线验证，不包含真实用户消息、线上投递统计或生产权限核查。

## 结论与优先级

**按截图的紫色样式判断，它对应发出方向的一种兜底状态。** [对话气泡](../../../apps/frontend/src/components/direct-messages/conversation.drawer.tsx#L282-L315) 在没有正文、普通附件、快拍和卡片，且类型为 `unsupported` 时才显示这句方括号提示。它与“卡片不可用”“附件已过期”及“整条事件被跳过”是不同路径。发出方向也可能是从原生应用或其他工具同步回来的消息。现有 `directMessageFallback` 只在 Meta 入站记录结构，无法单凭这张截图判定原始类型。见 `S/facebook.provider.ts:3161–3185`、`S/direct-message-content.ts:384–442`、`S/tiktok.messaging.ts:126–200`。

| 顺序 | 优先处理的用户影响 | 已核对依据 |
|---|---|---|
| 1 | 消息被撤回或编辑后仍出现旧内容，或订单整条缺失。同步处理原消息、引用和会话摘要。 | [IG 事件][IE]、[Messenger 编辑][EDIT]、[购物车][CART]，见第 2 节 |
| 2 | 正常回调却显示“不支持”。优先兼容 Messenger 预约、Instagram 通用媒体和 TikTok 两种实时问答卡。 | [Messenger 回显][ME]、[IG 附件][IE]、[TikTok 回调][TW]，见第 2、5 节 |
| 3 | 已有数据未展示。补全历史字段、商品信息、混合附件和模板，同时保留明确的隐私限制。 | [Graph 消息字段][G]、[商品卡片][MM]，见第 3、6 节 |
| 4 | 完善来源、已读和人工交接等会话状态，按业务需要另行接入反馈与表单。 | [Meta 订阅][MW]、[TikTok 回调][TW]，见第 3、5 节 |

核查以平台当前公开的消息、回显与历史接口为边界。第 6 节列出逐项比对和未证实项。表中没有把发送模板目录直接当作接收枚举，也没有把原生应用里的所有行为都当作开放 API 必须提供的内容。

## 如何分辨问题

- **完全跳过**表示事件没有进入消息归档，通常连占位都没有。**不支持**表示归档保留了事件，抽屉可以提示去原应用查看。**部分显示**包括正文在、附件缺失，或能看到分享卡片却没有图、链接或上下文。**旧内容**表示编辑或删除后旧副本仍可能可见。对应分支见 `S/facebook.provider.ts:3101–3185`、`S/direct-message-content.ts:320–382,445–541`、`D/message.context.ts:76–135`、`U/conversation.drawer.tsx:260–315`。
- **有条件**表示文档要求特定订阅、权限、会话路由或字段才会出现。文档列出字段并不说明该账号已授权，能发送某种模板也不能证明回显或历史会返回完整的发送体。以下分别标注可证实的入口。
- 源码路径均相对于仓库根。下文 `S/` 指 `libraries/nestjs-libraries/src/integrations/social/`，`D/` 指 `libraries/nestjs-libraries/src/database/prisma/direct-messages/`，`U/` 指 `apps/frontend/src/components/direct-messages/`。行号指向核查版本。

## 1. 四个连接入口

| 连接 | 接收和发出回显 | 历史回补与边界 |
|---|---|---|
| Facebook Page | [Messenger 订阅表][MW]将接收和回显分为 `messages` 与 `message_echoes`。Postiz 要求 `messages`、`messaging_postbacks`，回显、反应、已读、送达、来源取与应用已订阅字段的交集。因此显示 ready 仍可能缺回显。见 `S/facebook.provider.ts:2948–2980,3072–3074,3101–3172`。 | [会话接口][MC]的详情只覆盖最近 20 条。Postiz 先取 ID，再批量或逐条查详情，按发件人是否为本账号重建方向。见 `S/meta.recovery.ts:40–79,200–274`。 |
| Instagram 经 Facebook Login 关联 Page | 使用 [Instagram Messaging][IW]，收到 `message.is_echo` 即按发出处理。安装时把 Instagram 的来源、已读等字段映射为 Page 字段，仍只以消息和 postback 为必需。见 `S/instagram.messaging.ts:6–25,86–139`、`S/instagram.provider.ts:2153–2167`。 | 走 `graph.facebook.com`，验证关联关系后以 Page 查 Instagram 会话。[会话接口][MC]提示 Requests 超过 30 天无活动的会话不可见。见 `S/meta.recovery.ts:46–53,134–155,200–274`。 |
| Instagram Login 直连 | 复用上行解析器。直接安装 `messages`、postback、来源、反应和已读。代码注释称不接受独立回显字段，[字段矩阵][IF]却为此列出 `message_echoes`，[示例][IE]又有 `messages` 中的 `is_echo`。可以确认收到标志后会处理，无法据此判定直连一定漏发或独立订阅一定可装。见 `S/instagram.standalone.provider.ts:391–405`、`S/instagram.messaging.ts:146–188`。 | 走 `graph.instagram.com`。与上一行共用解析器。[IG 会话接口][IC]也有 Requests 30 天限制及详情最近 20 条限制。旧 ID 的“已删除”错误不能直接认定用户撤回。见 `S/meta.recovery.ts:46–79,109–130,152–155,200–274`。 |
| TikTok Business | [Webhook][TW]对应 `im_receive_msg` 与 `im_send_msg`，从序列化的 `content` 读取，账户角色、方向、标识未通过校验会跳过单项。见 `S/tiktok.business.provider.ts:539,559`、`S/tiktok.messaging.ts:97–200`。 | [历史消息][TH]和 Webhook 共用内容适配器。源码扫描 SINGLE、STRANGER，按更新时间过滤 90 天、按扫描计数限制 100 条会话，单会话排序后取最近 20 条。[会话列表][T3]也明确了 90 天、最多 100 个会话。此处每会话 20 条是本地代码所取的上限。见 `S/tiktok.recovery.ts:36–53,99–190`。 |

## 2. Meta 已提供但应用未展示的内容和变更

| 场景和官方依据 | 当前行为与证据 |
|---|---|
| **Messenger 预约**。据[更新日志][ML] 2026-03-03、[入站][MM]和[回显][ME]，申请、确认、拒绝或取消可以出现于接收、发出回显和会话历史。字段包括 `booking_id`、`status`、`start_time`、`end_time`、`timezone`。 | **不支持或只留正文**。`appointment_booking` 没有卡片或媒体分支，回补选字段也没有预约详情。即使有时间和时区，抽屉也收不到。见 `S/direct-message-content.ts:156–263,320–381`、`S/meta.media.ts:112–146`、`S/meta.recovery.ts:55–79`。 |
| **Messenger 购物车和订单**。[send_cart][CART] 给的是 `order.products[]` 和可选 `order.note`，包含品名、SKU、币种、单价、数量及买家备注。 | **完全跳过**。此独立订阅不在 Page 安装列表。即使收到样例，入口只会找 `item.message` 等现有字段，不读取同级 `order`。不能把支持商品卡片当作支持购物车。见 `S/facebook.provider.ts:2948–2961,3112–3163`、`S/meta.postback.ts:27–58`。 |
| **编辑**。Messenger 订阅名为 [message_edits][EDIT]，Instagram 两登录按[更新日志][IL]和[样例][IE]为 `message_edit`，事件体均给 `message_edit.mid/text/num_edit`。IG [字段矩阵][IF]没有同步列出这一行，因此每种连接上的实际安装结果仍待专门核验。 | **可能显示旧内容**。订阅列表和事件解析均未接编辑。相同平台 ID 的回补只会填空白正文，不会覆盖旧正文，因而不能依靠重同步自动修正。见 `S/facebook.provider.ts:2948–2961,3112–3163`、`S/instagram.messaging.ts:6–25,176–183`、`D/direct-message.repository.ts:1198–1201`、`D/message.context.ts:114`。 |
| **Instagram 撤回或删除**。[样例][IE]及[IG Messaging][IW]列出消息级 `mid + is_deleted`。 | **可能仍看到旧正文、附件和引用**。仅含这两个字段时消息入口返回空，没有按原 mid 更新或隐藏。代码中的 `is_deleted` 检查针对附件或分享对象，不能覆盖整条删除。见 `S/direct-message-content.ts:320–381`、`S/meta.media.ts:79–86,112–122`、`D/message.context.ts:28–65,78–135`、`D/direct-message.repository.ts:173–194`。不外推为 Messenger 同样有删除通知。 |
| **Instagram 通用媒体**。[样例][IE]明确把 `media` 和 `image/video/file/audio` 分列，载荷可有 `payload.url`。 | **不支持或附件静默缺失**。`media` 在普通附件白名单和卡片分支之外。有文字或其他可识别附件时，连“不支持”提示都可能没有。文档没有规定它一定是图片。见 `S/meta.media.ts:112–146`、`S/direct-message-content.ts:156–263,320–381,399–408`、`U/conversation.drawer.tsx:282–313`。 |
| **Instagram 限时动态链接贴纸**。[2025-12-12 更新][IL]明确在 `reply_to.story` 增加 `link_sticker_url`。 | **部分显示**。只保留 Story 的 ID、媒体 URL 和类别，画面可预览却没有贴纸目的地址。普通 Story 提及、回复、分享已有展示。[已验收的范围](../../direct-message-management-implementation/issues/18-rich-message-context.md#L14) 只保留 Story ID 和媒体 URL，[集成测试](../../../tests/direct-message-rich.test.ts#L101-L125) 明确排除贴纸链接。这是有意限制，若要改变应先确认使用范围，仍须避免缓存 Story 媒体。见 `S/meta.media.ts:62–76`、`S/direct-message-content.ts:367–381`、`U/rich.content.tsx:59–143`。 |
| **多应用会话的 standby**。[Messenger][ST]说明非当前控制者的备用通道也能带消息、回执及按钮事件，[回显示例 2][ME]直接用 `entry.standby[]`，[IG 字段表][IF]与[IG 文档][IW]也列有该事件。 | **有条件地完全跳过**。未主动订阅，消息迭代器只展开 `entry.messaging` 和有限的字段变更。若业务确有多应用路由，普通文本、媒体或回显也可能整个漏掉。被动收到内容不赋予回复权。见 `S/meta.postback.ts:27–58`、`S/facebook.provider.ts:2948–2961,3106–3114`、`S/instagram.messaging.ts:6–25`。 |
| **Meta Business Agent 交接通知**。[Messenger][MM]和[两种 IG 登录][IE]均指出符合条件时有 `message.admin_text`，可另带 `handoff_reason`。可无 mid、正文。Meta 不保存 admin_text，见 [IG 交接说明][IW]。 | **单独到达则跳过，随正文到达则仅留正文**。例如请求人工、购买意图可能在原文档有结构化原因。属于商家侧提示，不能伪作客户发言。见 `S/direct-message-content.ts:320–381`、`D/conversation.projection.ts:44–81`。 |

## 3. 有框架支持但信息仍会损失

| 场景和官方依据 | 展示与缺口 |
|---|---|
| **帖子、Reel 与分享**。[Messenger 更新日志][ML] 2026-03-26 指出 Webhook 和历史都可能包含标题、类型、URL、ID。IG 已逐步从 `share` 迁移为 `ig_post`，[IG 文档][IW]也明确存在只给媒体 URL 的分享。 | `share/post/ig_post/reel/ig_reel` 均有卡片。公开永久链接、标题或描述可显示。只有临时 CDN URL 时，卡片拒绝使用该地址，普通附件解析也不取分享的 `payload.url`，无标题时落到“私密、已删除或不可用”。这个提示不能证明真的私密。回补 `shares` 请求 `name/description/link/type/url/id`，未显式请求 `title`，也未保留分享 ID 或 `reel_video_id` 供展示。具体 Graph 字段选择仍需按对象核实。见 `S/direct-message-content.ts:88–93,156–160,237–262,284–318`、`S/meta.media.ts:112–146`、`S/meta.recovery.ts:55–79`、`U/rich.content.tsx:284–339`。 |
| **引用、回复自己**。[Messenger 回显][ME]有 `reply_to.mid/is_self_reply`，[更新日志][ML] 分别于 2025-10-06 和 2025-12-19 说明 Messenger 和 Instagram 会话 API 也可返回 `reply_to`。 | 实时会保留 mid 或 id，但丢失是否回复自己。回补未请求 `reply_to`，历史首见的回复可能完全没有引用。若已拿到原 ID，按同组织、渠道及会话取原文 180 字，查不到则显示引用不可用，纯媒体仅通用标签。未验证每个 Graph 主机都能选用相同字段。见 `S/direct-message-content.ts:376–380`、`S/meta.recovery.ts:55–79`、`D/direct-message.repository.ts:173–194,236–241`、`U/rich.content.tsx:227–273`。 |
| **广告、商品来源和深链**。[消息][MM]、[来源][REF]、[Instagram][IW]列出 Shops 的 `referral.product.id`、广告素材上下文、短链和 IG 引荐。 | 广告提取只接受有效的 ADS 来源和数字字符串 ad_id。同一有效广告来源随文字进入解析器时保留广告 ID，随 unsupported 进入时不保留。能归因的会话及消息有标记，素材标题、图/视频、商品 ID、非广告短链上下文未传入消息详情。单独来源事件也不等同一条客户发言。见 `S/meta.postback.ts:11–19,83–103`、`S/facebook.provider.ts:3142–3161,3236–3251`、`D/ad.attribution.ts:26–36,49–75,90–103`、`U/conversation.drawer.tsx:238–252`。 |
| **模板与商品**。[回显][ME]有 button、商品和只含 `media_type/attachment_id` 的媒体元素。商品细节要求 catalog_management。[模板目录][TM]另列收据、优惠券、图片网格、问卷、实用消息和结构化信息等发送能力。 | 通用卡片能读标题、副标题、合规图片、默认链接及最多 3 个按钮，最多 10 张。商品 SKU、产品 ID、媒体附件 ID 不转化为可见内容，只有 ID 的媒体元素即使进入卡片解析也显示不可用。非网页动作只显示按钮文案。没有独立收据、网格、优惠券等专用渲染。缺乏完整回显证据时只能列为条件缺口。见 `S/direct-message-content.ts:109–192,317`、`U/rich.content.tsx:284–368`。 |
| **问卷、回复评价与即时表单**。[满意度问卷][FBK] 的 `messaging_feedback` 可携分数和 `follow_up.payload` 自由文本。[回复评价][RESP] 在 `response_feedback` 给好评/差评和 mid，订阅还会改变用户可见的反馈选项。[即时表单][FORM] 的 `messaging_in_thread_lead_form_submit` 示例只给 `form.id`。 | 前两者有顾客反馈，最后一种只能证明提交。均不在 Page 私信订阅和归档解析分支。IG [字段表][IF]仅在 Messenger Platform 对应列列出回复评价，未核实载荷是否同构。见 `S/facebook.provider.ts:2948–2961,3112–3163`、`S/meta.postback.ts:27–58`。 |
| **收货信息表单**。[结构化信息模板][SHIP] 明确另有 `messaging_customer_information` 订阅，提交后含分屏的字段和值。 | 当前未接入。与只通知表单 ID 的即时表单不同，确实可能携带敏感个人资料，应单独评估权限和最少展示范围。见 `S/facebook.provider.ts:2948–2961,3112–3163`、`S/meta.postback.ts:27–58`。 |
| **正文和多附件混排**。[IG 示例][IE]允许多项附件。 | `metaMessageContent` 在可识别部分保留正文和文件，但未知附件、无可用 URL 的附件没有逐项占位。整条已有正文或有效附件时诊断也可能不触发。识别出 Story 时所有普通附件都被排除，后续补出 Story 还会移除旧预览。此处实际是否有独立附件与 Story 并存尚未证实。见 `S/meta.media.ts:100–147`、`S/direct-message-content.ts:320–381,399–408`、`D/direct-message.repository.ts:1185–1197,1351–1372`。 |
| **历史先到、回显后到或相反** | 同 ID 可补空正文、Story、引用、贴纸、自动消息标记及特定分享卡片。已有多卡部分可用时不会逐张补，单张普通模板也不会像分享一样合并缺失标题和 URL。旧 Sticker URL 非空不会被新 URL 替换，已有附件一般仅补尺寸、动图标志和预览。见 `D/message.context.ts:26–67,78–135`、`D/direct-message.repository.ts:274–307,1185–1228`。 |
| **历史卡片、快拍与反应**。[Graph Message][G] 列出商品 `shares.data[].template.payload.product.elements.data`、快拍 `link`、通用模板 `cta` 及图像字段（文档拼作 `medial_url`），还可返回 `reactions`。 | 当前回补未选嵌套商品详情和 reactions，解析器不展开分享对象中的 template，已有商品解析器偏向 Webhook 的 title/subtitle。快拍只读 url，只有 link 的样本留下 ID 而无预览。普通模板读取 image_url、buttons、default_action，不读上述 cta。Meta 路径无法靠目前这次历史读取补齐漏掉的反应。各字段能否在具体账号、主机、版本同时请求仍需验证。见 `S/meta.recovery.ts:55–79,248–264`、`S/meta.media.ts:62–76`、`S/direct-message-content.ts:122–192,284–318`。 |
| **只有跳转地址的卡片**。样本中的 default_action 为合法 HTTPS 网页。 | 解析保留了 url，却因没有标题、副标题、封面和按钮把卡片标为 unavailable，实际组件没有生成链接。见 `S/direct-message-content.ts:134–153`、`U/rich.content.tsx:284–331`。 |
| **手动发商品与平台直接回显**。[回显][ME] 可携名称、价格文案与商品图。 | [手动快照](../../../libraries/nestjs-libraries/src/database/prisma/direct-messages/template.snapshot.ts#L67-L77) 将商品 ID 当标题。样本中同一份有详情的回显直接呈现名称、金额和图，先有快照再合并却只剩 ID。发送确认合并主要迁移媒体和反应，普通商品卡没有按商品 ID 合并详情。见 `D/manual.reply.repository.ts:145–216`、`D/message.context.ts:28–66`、`tests/direct-message-templates.test.ts:674–705`。 |
| **过渡期重复帖**。[Instagram 更新日志][IG-POST] 记录同一帖子同时下发旧 share 和新 ig_post 的过渡格式。 | 将同一标题和链接同时传给这两个类型时出现两张分享卡。现有去重针对贴纸及受限分享，未合并这一对公开卡。只表明此形式可复现，不代表当前账号仍收到双发。见 `S/direct-message-content.ts:265–317`、`U/rich.content.tsx:284–368`。 |
| **Messenger 命令**。[消息示例][MM] 允许正文附带 `commands[].name`。 | 给标准 `entry.messaging` 放入带一个命令的文字，归档事件有正文，未保留命令名称。没有正文或附件的单独命令样本不入库，未证实平台会单发。见 `S/facebook.provider.ts:3161–3251`、`S/direct-message-content.ts:320–381`。 |
| **送达和已读的时间范围**。[Messenger 送达][MD] 可以同时携带 `mids` 和 `watermark`，后者给出覆盖范围。[已读][MR] 另有自己的范围。 | 同一有效时间戳，单给 watermark 时会生成范围事件，增加一个只含一个 ID 的 mids 数组时只生成该 ID 的事件，给空数组时没有事件。若 ID 列表覆盖不全，历史消息可能缺送达状态。空数组是否实际发送未证实。不要从送达推断已读。见 `S/meta.receipts.ts:5–43`、`D/receipt.repository.ts:21–88`。 |

## 4. 已覆盖能力和容易误报的边界

- **基本媒体**。[Messenger][MM]与[回显][ME]的文本、图片、音频、视频、文件、贴纸均有路径。图片兼容 GIF、旧贴纸双发及新版 sticker。仅受信任的地址可用。合规 Meta CDN 非文件类可按 remote 渲染，其他内容另走附件处理。不能把所有媒体都描述成已永久转存。文件回补虽请求 name，展示的文件名按 MIME 合成。见 `S/meta.media.ts:4–52,88–201`、`S/meta.recovery.ts:69–79`、`D/direct-message.repository.ts:245–269,1373–1387`、`D/media.filename.ts:3–7`、`U/message.attachments.tsx:529–561,673–726`。
- **IG 阅后即焚与 GIF/贴纸**。[IG Messaging][IW]指出消失媒体受限，ephemeral 示例无 URL。该页对 GIF/贴纸的限制与其示例及[IG 示例][IE]把它们列入 image 的描述有差异。只能确认收到可用 image 时有展示路径，不能保证每个发送动作都有 Webhook。Story 资源失效有独立提示。见 `S/meta.media.ts:112–146`、`U/rich.content.tsx:59–143`。
- **交互和回执**。[快速回复][MM]、[postback][PB]有文本或动作标签。只有 payload 无标题时不会把机器值当正文。[反应][MREA]和已读、送达附着原消息，不产生新气泡。对两种 Meta 对象，带 emoji 的 react 和不带 emoji 的 unreact 均能处理。只带名称而无 emoji 的 react 样本被过滤，未证实平台会这样下发。IG 文档指出反应没有回显。见 `S/meta.postback.ts:21–23,61–103`、`S/direct.reactions.ts:21–50`、`S/meta.receipts.ts:5–43`、`D/direct-message.repository.ts:1112–1119`、`U/conversation.drawer.tsx:238–252,425–462`、[IG Messaging][IW]。账户绑定、游戏分数、营销授权、政策、模板状态、会话控制变更等见[订阅表][MW]，不按缺失私信正文统计。
- **历史空壳与隐私过滤**。[Messenger][MM]允许没有载荷的 fallback。[IG 示例][IE]允许 is_unsupported。无参与人的历史空壳不能推断对话人。明确私密或删除的分享不应以别的 URL 重开。见 `S/meta.recovery.ts:225–245`、`S/direct-message-content.ts:223–258,282–317,337–361`、`D/message.context.ts:28–52`。
- **列表预览**。列表优先用 180 字正文，否则按类型显示，Reel、位置、链接、模板会归成普通卡片。抽屉才读取详细图文。列表只显示“消息卡片”不能证明详情缺失。见 `D/conversation.projection.ts:34–36,69–73`、`U/conversations.tsx:37–69`、`U/rich.content.tsx:230–238,284–368`。

## 5. TikTok Business 实时与历史格式的差异

本轮读取了 TikTok 官方动态页面渲染出的字段表。下表以 [实时事件][TW]、[消息历史][TH]、[会话列表][T3] 为准。表中“实时两向”指 `im_send_msg` 和 `im_receive_msg`。用虚构载荷调用了 [TikTok 接收器][T-code] 和 [内容解析器][T-normalize]，并用内存响应执行了 [历史拉取函数][T-recovery]。投递次数、真实账号权限、下载成功率不在这些离线观察中。

| 官方实时类型 [实时文档][TW] | 官方历史类型 [历史文档][TH] | 实际处理与显示 |
| --- | --- | --- |
| `text` | `TEXT` | 两向和历史都读出 `text.body`。空正文被跳过。常规引用可读取 `referenced_message_info.referenced_message_id`。 |
| `image`、`video` | `IMAGE`、`VIDEO` | 两向和历史都用 `media_id` 创建附件引用。缺失或非法时仍尝试保留说明文字。无说明就可能显示截图提示。 |
| `share_post` | `SHARE_POST` | 允许的 TikTok `embed_url` 形成分享卡。只有 `video_id`、缺合法链接或明确受限时不能据此生成可访问的公开链接。 |
| `emoji`、`sticker` | `EMOJI`、`STICKER` | 都归为贴纸，支持的 TikTok CDN 地址可进入图片组件。无可用地址时退回标签或编号。已保存的旧地址不会被新的非空地址替换，见 [消息合并][T-merge]。 |
| `template` | `TEMPLATE` | **两种实时问答卡在两个方向都被归为 unsupported**。两种历史卡都能读出问题和选项，按同一消息重放能把 unsupported 更新为 template。详情见下文。 |
| `reaction` | 依附消息的 `reactions[]` | 实时两向的普通表情、AI 表情各自添加和移除共 8 组样本均产生对应操作。历史反应需要父消息先被解析，显示在其气泡上。见 [反应解析][T-react]。 |
| 无同名枚举 | `OTHER` | 归入 unsupported。历史文档说明引用相关的 OTHER 可能没有可读取的回复正文。不能从 OTHER 反推音频、文件等具体原生类型。 |

**问答卡的可复现差异**。实时载荷里外层 `type=template`，内层 `template.type` 为 `qa_button_card` 或 `qa_link_card`。正文在 `template.elements[0].title`，选项在 `elements[0].buttons[].text`。历史格式把内层类型改为大写，问题和按钮放到 `template.title`、`template.buttons[].title`。当前 [解析分支][T-normalize] 仅把外层类型转成大写，内层只接受历史枚举，而且未展开 elements。仅修正大小写时页面会从“不支持”变为“卡片不可用”，仍然没有问题和选项。[实时文档][TW] · [历史文档][TH] · [模板解析][T-card]

| 官方事件或附带信息 | 接收情况与应有边界 |
| --- | --- |
| `im_receive_msg_eu` | 欧洲经济区、瑞士、英国发件人的精简事件。官方内容表只有收件方信息和时间，没有发件人、会话 ID、消息 ID 或正文。当前 [事件白名单][T-code] 不处理它。若用通知触发授权同步，需要单独核实能否读到该会话，不能凭它伪造消息或对话人。[实时文档][TW] |
| `im_mark_read_msg` | 普通用户将会话标记为已读时的独立通知。`read.last_read_timestamp` 指最后一条已读消息的发送时间（毫秒），要与 `conversation_id` 配对。本地样本进入收件器得到 0 条。现有 `read_receipt`、`delivery_receipt` 是另一种内层分支，不能覆盖该外层事件。应按已读范围更新状态，不能新增一条对话气泡。[实时文档][TW] · [回执处理][T-receipt] · [状态显示][T-status] |
| `im_referral_msg` | 进入会话的来源通知。官方事件说明限定点击广告，`referral.source` 字段表又列出 `ad` 和 `short_link`，尚不能保证短链实际下发。当前无对应收件分支，样本为 0 条。来源上下文应与用户实际发送的私信区分，不能把预填文字当成用户已发消息。[实时文档][TW] · [接收器][T-code] |
| `reply_source_payload`、`message_tag.source` | 问答选项触发的文字本身可见，但无选项来源标识。来源对象内的按钮自定义 ID 与消息来源渠道均未映射进展示对象。不要把 `reply_source_msg_id` 未经核实直接当作原问题 ID。普通引用和自动消息标签另有处理。实时事件文档也提示非文本回复可能读不到回复本身。[实时文档][TW] · [历史文档][TH] · [内容解析][T-normalize] |
| `im_auto_message_config_update`、`im_auto_message_audit_update` | 前者是配置变化，后者是审核状态。均不进入私信时间线。实际发送的自动消息另读 `auto_message_type`，支持 WELCOME_MESSAGE、SUGGESTED_QUESTION 和 AUTO_REPLY。[实时文档][TW] · [内容解析][T-normalize] |
| `im_receive_high_intent_comment` | 由 [独立评论处理函数][T-comment] 提取评论证据，不产生普通私信。把这类事件归为丢失的私信会高估缺口。[实时文档][TW] |

**文档能确认的边界**。两种小写问答卡已获一手资料确认。TikTok 实时和历史的顶层枚举均未列出独立的音频、普通文件或 GIF 类型，故不能把它们算成三种平台已提供而本项目漏接的类型，也不能推断所有原生发送都不可用。是否实际下发以及归入哪一类需要授权样本。[实时文档][TW] · [历史文档][TH]

## 6. 核对清单、复现与剩余边界

### 枚举是否有漏查

下表的分数只表示逐项比对的数量，包含“未支持”和“按设计跳过”。同一消息可触发不同处理结果，不能把各行相加作为缺失类型总数。

| 对照表 | 已核对 | 结果 |
|---|---|---|
| [归档消息类型](../../../libraries/nestjs-libraries/src/database/prisma/schema.prisma#L2234-L2246) | 11/11 | 将 Prisma 枚举与接收器样本输出逐项比对，没有剩余项。覆盖 text、image、video、audio、file、sticker、template、sharedPost、sharedContent、postback、unsupported。后者是兜底分类。Story 以独立字段补充，列表还可用 story 作为预览类型。见 `S/direct-message-content.ts:15–57`。 |
| [附件类型](../../../libraries/nestjs-libraries/src/database/prisma/schema.prisma#L2477-L2482) | 4/4 | image、video、audio、file 都能产出附件记录。链接、位置、帖子、Reel、模板、商品、问答归入展示卡片。解析出附件引用不代表文件可下载。 |
| [Messenger 消息附件字段表][MM] | 11/11 | image、audio、video、file、sticker、reel、ig_reel、post、ig_post、fallback 均有处理分支。appointment_booking 缺专用解析。另测文档例子中的 template 及普通文字。空 fallback 得不可用的链接卡，与截图不同。 |
| [Instagram 消息附件字段表][IE] | 12/12 | 去重后为 media、audio、file、image、video、share、ig_post、story_mention、ig_reel、reel、story、ig_story。video 在文档重复一次。除了 media，其他 11 项在构造的带可用字段样本中均有路径。另测 ephemeral 和 is_unsupported。两种登录共用消息解析，订阅分开核对。 |
| [TikTok 实时事件与内层类型][TW] | 8/8、8/8 | 外层 2 种消息事件和 6 种独立事件分别送入接收器。内层 text、image、video、share_post、emoji、sticker、template、reaction 分别测收、发。两种问答模板各自失败，反应单独处理。 |
| [TikTok 历史类型][TH] | 8/8 | TEXT、IMAGE、VIDEO、SHARE_POST、EMOJI、STICKER、TEMPLATE、OTHER 都送入模拟响应的历史读取器。两种问答都读到问题和选项。OTHER 的示例没有可展示内容。 |

### 离线复现

使用仓库当前依赖，未连接生产数据库、调用用户账号或读取真实私信。Meta 用 `FacebookProvider.metaDirectMessageEvents` 输入标准消息和不同外层结构。TikTok 用 `tiktokMessageEvents` 和 `tiktokRecovery(...).messages(...)`，后者用内存数据替代网络。合并使用 `missingContext`。这些是本地函数与组件验证，不能代替平台真实投递、下载和归档事务测试。

**最短复现样本**。以下为内容解析函数的参数，省略平台信封，全部使用虚构值。可对照 [Meta 与 TikTok 内容解析器](../../../libraries/nestjs-libraries/src/integrations/social/direct-message-content.ts#L320-L541) 和[对话组件](../../../apps/frontend/src/components/direct-messages/conversation.drawer.tsx#L260-L315)。

```ts
const booking = { type: 'appointment_booking', payload: {
  booking_id: 'demo', status: 'confirmed', start_time: 1739612400,
  end_time: 1739616000, timezone: 'Asia/Shanghai'
} }
metaMessageContent({ attachments: [booking] }, 'page')                // unsupported
metaMessageContent({ text: 'hello', attachments: [booking] }, 'page') // text，只剩 hello
metaMessageContent({ attachments: [{
  type: 'media', payload: { url: 'https://scontent.cdninstagram.com/item.jpg' }
}] }, 'instagram')                                                   // unsupported

const live = { type: 'qa_button_card', elements: [
  { title: 'Which?', buttons: [{ type: 'REPLY', text: 'Tea' }] }
] }
const history = { type: 'QA_BUTTON_CARD', title: 'Which?',
  buttons: [{ type: 'REPLY', title: 'Tea' }] }
tiktokMessageContent({ template: live }, 'template')                 // unsupported
tiktokMessageContent({ template: history }, 'TEMPLATE')              // template，Which? / Tea
```

**32 个界面样本**。前一轮 20 个，本轮补测 12 个。用内存加载的测试片段在 jsdom 中打开真实抽屉组件，检查消息节点数量并逐项断言文本片段、图片和链接数。部分样本直接构造展示对象以隔离前端，统一使用测试抽屉，未为每种登录方式重复真实浏览器操作。下表按观察结果合并列出，样本没有写入常规测试集。入口见 [UI 测试](../../../tests/direct-message-rich-ui.test.tsx)、[消息正文](../../../apps/frontend/src/components/direct-messages/conversation.drawer.tsx#L238-L315)、[卡片和引用](../../../apps/frontend/src/components/direct-messages/rich.content.tsx#L225-L368)。

| 样本 | 可见结果 |
|---|---|
| 预约回显、带文字的预约、图片加预约、IG media | 第一和第四项出现截图提示。带文字时仅文字，有图片时只看到附件等待状态。 |
| 两种 TikTok 实时卡、两种历史卡、仅将实时内层枚举改成大写 | 实时均不支持。历史均展示问题和选项。仅改大小写得到不可用卡片。 |
| TikTok 无有效媒体 ID 的图片加文字、无 ID 的视频、OTHER、选项触发的回复、合法域名贴纸 | 依次为只显示说明、提示不支持、提示不支持、仅回复正文、一个图片节点。 |
| 同一商品直接回显与本地手动快照后合并、只有媒体 ID 的模板、只有默认跳转的模板 | 直接回显有 Flowers、$15 和图。先有快照时只显示 710。后两种模板均不可用，无可点击链接。 |
| IG 单条分享、同内容 share 与 ig_post 并存、带文字的失效分享、失效分享加过期附件 | 依次有一个链接、两个链接、保留文字与不可用卡、同时显示卡片不可用与附件过期。 |
| 引用无正文的图片、贴纸、模板，只有 ID 的 Story，贴纸加过期附件 | 前三者均为通用媒体引用。Story 不可用。贴纸编号与附件过期提示同时出现。 |
| 只有 payload 的 postback、同时含广告与快速回复标记 | 前者显示按钮已选择及消息不可用，不显示机器值。后者只显示广告标记，标签组件按优先级选一项。 |
| 仅有 GIF 预览地址、假设的 ig_sticker 仅带 URL 或额外带 sticker_id | 前两者不支持，最后一项有编号无图。**这三项是边界构造**，其中 ig_sticker 未出现在上述官方枚举，不计为已证实的独立漏接类型。 |

**9 组合并对照**。单张公开分享补标题、补链接、unsupported 补成正文、unsupported 补成问答卡共 4 组有更新。商品快照后补详情、普通模板后补图和按钮、多卡中只补一张、贴纸 URL 更新、Story URL 更新共 5 组未更新。另对两种实时问答各自重放同一消息的历史格式，均能补成问答卡。证据见 [合并函数](../../../libraries/nestjs-libraries/src/database/prisma/direct-messages/message.context.ts#L26-L135)。这些是单函数样本，不说明每条线上消息都会被扫描、匹配或允许刷新。不得据此重开受限分享或过期快拍。

**文件下载与名称**。对 [storePrivateMedia](../../../libraries/nestjs-libraries/src/upload/direct-message.stream.ts#L6-L47) 使用内存写入器，简单的 `text/plain` 与 `text/csv` 样本均因类型识别失败被拒绝。带 PDF 文件头的对照样本通过并生成 `attachment.pdf`。这说明能接收 file 消息和能处理每种文件格式是两件事。类型识别、响应类型一致性和 100 MiB 大小限制仍应保留。见[文件识别](../../../libraries/nestjs-libraries/src/upload/custom.upload.validation.ts#L61-L92)、[命名](../../../libraries/nestjs-libraries/src/database/prisma/direct-messages/media.filename.ts#L3-L7)、`D/direct-message.repository.ts:1374–1388`。

**回归测试**。现有 6 个 Vitest 文件共 179 项通过。包括 [内容](../../../tests/direct-message-content.test.ts)、[富消息](../../../tests/direct-message-rich-ui.test.tsx)、[反应](../../../tests/direct-message-reactions-ui.test.tsx)、[媒体查看器](../../../tests/direct-message-media-viewer.test.tsx)、[实时更新](../../../tests/direct-message-live.test.tsx)、[工作区](../../../tests/direct-message-workspace.test.tsx)。补测时将 32 个样本作为一个临时用例加入，合计 180 项通过。通过既有测试不表示新发现的缺口已修复。

### 仍需真实连接确认的部分

1. **截图对应的具体原始类型**。相同提示可以由多个平台和多种解析结果触发。入站 IG media 单独存在时产生一条结构日志，附上文字或作为回显时没有该日志。TikTok 接收器也不调用此 Meta 日志。见 `S/facebook.provider.ts:3180–3185`、`S/direct-message-content.ts:399–442`、`S/tiktok.messaging.ts:126–200`。后续诊断宜只统计平台、方向、入口、声明类型、字段是否存在和结果，排除正文、链接、标识、令牌和表单值。
2. **是否真的发出通知**。在四类授权测试连接中分别对照原生应用发送、客户发来、平台回显和历史补录，核对应用及账号的实际订阅、地区限制、主机版本和历史窗口。重点验证 IG 两种登录的回显与编辑、Messenger 订单和多应用路由、TikTok 欧洲精简通知后的历史可见性。仅有发送模板目录不能证明接收格式。
3. **回补能否纠正用户所见**。用同一测试消息分别验证先回显、先历史、重复事件、编辑、删除、媒体失效。对照抽屉、会话列表、引用和读送达状态，检查是否出现重复、误归因、旧正文残留或隐私内容重新出现。历史窗口外的空结果本身无法证明没有投递。
4. **非标准外层包装**。本地 `entry.messaging` 的文字和反应正常，改成 `entry.changes[].field=messages` 或 `message_reactions` 时均无事件。postback 与已读的对应字段包装可识别。只有明确收到这种格式时才应把前两种计入真实漏接。与文档明确给出的 `entry.standby` 分开判断。见 `S/meta.postback.ts:27–58`、[Messenger 回显][ME]、[IG 样例][IE]。

核查至此，在表列版本与字段清单内没有未归类的枚举。实际账号是否存在文档未列的变体、原生端未开放的内容或未投递的事件，无法由本地代码和虚构样本排除。

[MM]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messages
[ME]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/message-echoes
[MW]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks
[MC]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations
[ML]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/changelog
[CART]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/send_cart
[EDIT]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/message-edits
[ST]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/standby
[REF]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messaging_referrals
[PB]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messaging_postbacks
[TM]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/templates
[FBK]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/templates/customer-feedback-template
[RESP]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/response_feedback
[FORM]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/templates/instant-form-template
[SHIP]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/templates/structured-information-template
[IW]: https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks
[IF]: https://developers.facebook.com/documentation/instagram-platform/webhooks/fields
[IE]: https://developers.facebook.com/documentation/instagram-platform/webhooks/examples
[IL]: https://developers.facebook.com/documentation/instagram-platform/changelog
[IC]: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/conversations-api
[TW]: https://business-api.tiktok.com/portal/docs/subscribe-to-business-messaging-webhook-events-via-webhooks-api/v1.3
[TH]: https://business-api.tiktok.com/portal/docs/get-a-list-of-messages/v1.3
[G]: https://developers.facebook.com/docs/graph-api/reference/message
[IG-POST]: https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog
[T3]: https://business-api.tiktok.com/portal/docs/get-a-list-of-conversations/v1.3
[T-code]: ../../../libraries/nestjs-libraries/src/integrations/social/tiktok.messaging.ts#L97-L201
[T-normalize]: ../../../libraries/nestjs-libraries/src/integrations/social/direct-message-content.ts#L444-L540
[T-recovery]: ../../../libraries/nestjs-libraries/src/integrations/social/tiktok.recovery.ts#L136-L194
[T-merge]: ../../../libraries/nestjs-libraries/src/database/prisma/direct-messages/message.context.ts#L78-L135
[T-react]: ../../../libraries/nestjs-libraries/src/integrations/social/direct.reactions.ts#L52-L121
[T-card]: ../../../libraries/nestjs-libraries/src/integrations/social/direct-message-content.ts#L122-L154
[T-receipt]: ../../../libraries/nestjs-libraries/src/database/prisma/direct-messages/receipt.repository.ts#L21-L57
[T-status]: ../../../apps/frontend/src/components/direct-messages/reply.composer.tsx#L487-L515
[T-comment]: ../../../libraries/nestjs-libraries/src/integrations/social/tiktok.messaging.ts#L203-L246
[MREA]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/message-reactions.md
[MR]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/message-reads.md
[MD]: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/message-deliveries.md
