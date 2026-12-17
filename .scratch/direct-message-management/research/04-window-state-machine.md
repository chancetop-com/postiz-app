# 04 窗口状态机精确规则调研（Meta 与 TikTok）

> 决策票：`.scratch/direct-message-management/issues/04-window-state-machine.md`
> 方法：只查官方一手文档（Meta `developers.facebook.com`、TikTok `business-api.tiktok.com`）。二手来源仅作检索线索，不作定论。
> 标注约定：【官方明示】= 官方页原文可引；【本地推导】= 由官方表述推得、官方未直说；【存疑】= 官方未明示或官方自相矛盾，见文末清单。

## 结论

- Meta 是**单一时长窗**模型：消息级不计数、不限条数，窗按「用户动作」滑动开启——绝大多数动作开 24 小时窗，Click-to-Messenger/Click-to-Direct 广告后首条消息开「最长 7 天」窗（起算点是首条消息时间，不是点击时间）；标准窗外靠 Message Tags（其中 `HUMAN_AGENT` 给人工 7 天、明文禁自动化）；评论转私信（Private Replies）是独立的「每评论 1 条、评论后 7 天内」例外通道，用户回消息后才进入普通 24 小时窗。【官方明示】
- TikTok 是**条数配额**模型（仅 non-mutual follow 会话）：商家不可先发；首窗用户首条消息后 48 小时内最多 10 条；用户回复商家消息后开启「48 小时不限量」窗；静默超 48 小时后最多再发 3 条，直至用户再次回复。【官方明示，limits 页】但 TikTok 自己的 Send 页写「用户再发一条 → 再得 10 条」，与 limits 页「不限量」冲突，属官方自相矛盾，本地拦截须取保守值并待澄清。【存疑】

---

## Meta 状态转移表

### 前提：窗的粒度与续窗通则

| 项 | 规则 | 依据 |
| --- | --- | --- |
| 窗的归属 | 会话（thread/PSID）级、随最后一次合格用户动作滑动，不是每条消息各带到期时间的消息级模型 | 【本地推导】官方多处以「last user message / last message from the user」为锚表述，如 Lead Ads 页「The standard messaging window applies from the time of the person's last message」 |
| 商家发送是否续窗 | 不续。官方 FAQ：「The 24 hour standard messaging window will open **only** if the user interacts with the opt-in message. The behavior is consistent with interactions with other elements」——只有用户互动重开窗 | 【官方明示】FAQ 页；商家发送不续窗为【本地推导】（官方未见商家发送续窗的表述） |
| 窗内条数/内容 | 窗内不限条数（官方未设条数上限的表述）、可含促销内容 | 【官方明示】「Messages sent within the standard messaging window may contain promotional content」；「不限条数」属未明示上限【存疑-弱】 |
| 窗外发送 | 标准窗外不得用 RESPONSE/UPDATE 发；只能走 Message Tags（须匹配批准用途、非促销）、Sponsored Messages、One-Time Notification 等 | 【官方明示】「Tagged Message – … must be sent outside the standard messaging window … contains non-promotional content」；「Message Tags may not be used to send promotional content」 |

### 状态转移

| 当前状态 | 触发事件（用户动作） | 新状态 / 可发范围 | 起算点与时长 | 依据 |
| --- | --- | --- | --- | --- |
| 无窗（会话不存在或窗已过期） | 用户发消息给 Page / IG 专业号 | 标准窗开启：可发 RESPONSE/UPDATE（含促销） | 动作时间起 24 小时 | 【官方明示】「A person sends a message to your Page or Instagram Professional account」列为开窗动作；「For most user actions, it lasts 24 hours」 |
| 无窗/任意 | 用户点 Get Started 等 CTA 按钮 | 标准窗开启（24 小时） | 点击时间起 24 小时 | 【官方明示】「A person clicks a call-to-action button like Get Started within a conversation」 |
| 无窗/任意 | 经插件发消息（Send to Messenger / Checkbox）、点带 ref 的 m.me、ig.me 链接进已有会话、点帖子链接、反应（react）、在帖子上评论、发表 visitor post | 标准窗开启（24 小时）；其中 m.me 官方明说「reset the 24-hour standard messaging window」 | 动作时间起 24 小时（滑动重置） | 【官方明示】开窗动作清单（Send 页 9 项）与 m.me 页原文 |
| 标准窗内 | 用户再发任意消息/动作 | 标准窗滑动续期：自新动作重新计 24 小时 | 以最后一次用户动作时间为锚 | 【本地推导】由「last message」锚点表述 + m.me「reset」原文推得 |
| 无窗（广告点击仅发生、未发消息） | 用户点 Click-to-Messenger / Click-to-Direct 广告 | **不开窗**（点击本身不算）；须等首条消息 | — | 【官方明示】开窗动作定义为「clicks … ad **and then sends their first message**」 |
| 无窗 | 用户在广告点击后发出首条消息 | 广告窗开启：可发范围同标准窗 | **该首条消息时间起、最长 7 天**（不是点击时间） | 【官方明示】「the window may last up to 7 days from that message」；changelog（2026-09-28）「The up to 7-day period starts when the person sends their first message after clicking the ad. Conversations started through other entry points remain within a 24-hour window」 |
| 广告窗内 | 用户后续再发消息 | 【存疑】官方未明示广告窗内后续消息是否滑动续 24 小时、或是否整体以首条消息 +7 天为硬顶。本地推导取二者最大值：`max(首条广告后消息+7天, 最后用户消息+24小时)`，待产品确认 | 见左 | 【本地推导】由开窗动作按类型分别计时的表述合成，官方无直说 |
| 标准窗已过期（≤7 天内） | 人工坐席用 `HUMAN_AGENT` 标签回消息 | 可在窗外发该条（非促销、须与用户问题相关） | 自用户最后一条消息或 thread 内动作起 7 天 | 【官方明示】Features 页「extends the 24-hour response window to 7 days (since the last message or in-thread action from the user)」；Send API Reference「Messages can be sent within 7 days of the person's message」 |
| 标准窗已过期 | 自动化流程用 `HUMAN_AGENT` 标签发 | **禁止** | — | 【官方明示】Send API Reference HUMAN_AGENT 的 Disallowed Usages：「Automated messages」「Content unrelated to user inquiry」；且须 App Review 通过 Human Agent 权限 |
| 无窗（从未在 thread 内互动、或窗外） | 商家对用户在 Page 帖子/广告帖/评论下发评论、私信贴（visitor post）用 Private Reply 发第 1 条 | 例外通道发送成功（单条，自动附原帖/评论链接）；**此时不自动进入普通标准窗续聊** | 评论/帖子创建后 7 天内 | 【官方明示】Private Replies 页：「Only one message can be sent to the person who commented」「The message must be sent within 7 days from when the post or comment was created」「Only when a person responds to the private message can you continue the conversation within the 24-hour messaging window」 |
| Private Reply 已发、用户尚未回复 | 商家再发第二条 Private Reply | **禁止**（每评论/每帖仅 1 条） | — | 【官方明示】同上「Only one message can be sent」；Policy 页「allows the Page to send a single message as a reply」 |
| Private Reply 已发 | 用户回复该私信 | 进入普通标准窗：可按标准窗规则续聊 | 回复时间起 24 小时 | 【官方明示】「Only when a person responds to the private message can you continue the conversation within the 24-hour messaging window」 |
| 任意 | 用户评论（本人尚未被 Private Reply） | 【存疑】Send 页又把「comments on a post」列为开窗动作，与上行「回复后才进 24 小时窗」表述有张力。本地按 Private Reply 规则收敛：评论本身只产生 1 条 Private Reply 配额，不直接给普通窗群发权 | 7 天（Private Reply 口径） | 【官方明示并存疑】两页原文并存，见存疑清单第 4 项 |

### 与广告窗易混淆项（官方另一套机制）

- **Thread Control（会话路由/接管时长）≠ 标准消息窗**。【官方明示】Lead Ads 页：「the designated app's default thread-control duration automatically matches the standard messaging window for that conversation - up to 7 days from the person's first message after clicking the ad」，且可用模板字段 `receiving_app_control_expiration` 在 1–7 天之间覆盖，非法值回落自动默认；Conversation Routing 页另有 `extend_thread_control` 最长 7 天。本地模型若做多应用接管需单独建模，不可与发送窗合并。【存疑】2025 年 changelog 曾写「extendable up to 30 days」（thread control 口径），与 2026 年页面的 1–7 天表述不一致，可能为已收紧或不同口径，勿直接引用 30 天。

### 广告窗起算的可观测性

- 【官方明示】订阅 `messages` + `messaging_referrals` 后，广告进线消息可带 referral：`message.referral.source = "ADS"`，含 `ad_id`、`ads_context_data`（ad_title、post_id、photo_url、video_url、product_id、flow_id）；独立 `messaging_referrals` 事件同样带 `source: "ADS"`、`type: "OPEN_THREAD"`。
- 【存疑】同一 messages webhook 页的属性表又写「`referral` payload is only provided when the user sends a message from the Shops product detail page」，与同页广告示例冲突。广告来源字段应视为**可观测但不保证**：本地必须以「首条消息时间」为窗锚（该时间总能从消息 webhook 取得），ad referral 仅作来源标记与广告窗资格的增强信号，缺失时按普通 24 小时窗保守处理（窗外发送会被平台以错误码 `10 / 2534022`「This message is sent outside of allowed window」拒绝）。
- Welcome message flows（广告点击后欢迎流，由 Meta 投放侧发送，API 仅管理 flow 配置）不属于商家 Send API 窗口配额；其 flow_id 会出现在上述 referral 上下文中。【官方明示】

---

## TikTok 三段状态转移表（Business Messaging API）

适用范围（先决条件）：【官方明示】限额页标题与引言限定于「a TikTok account's **non-mutual follow** conversations handled via the Business Messaging API」。商家禁止主动发起：Manage 页「You are prohibited from initiating a conversation or messaging any TikTok user who has not started a conversation with you」。互关（mutual follow）会话是否完全豁免，官方未直说【存疑】。

| 段 | 进入条件 | 商家可发 | 时长 | 依据（limits 页原文） |
| --- | --- | --- | --- | --- |
| 初始窗 Initial 48-hour window | 收到用户**首条**消息 | 最多 **10 条** | 首条消息后 48 小时内 | 【官方明示】「After receiving the first message from a TikTok user, TikTok account can send up to 10 messages within the next 48 hours」 |
| 活跃窗 Active conversation window | 用户**回复了商家的消息**（reply to the account's message） | **不限条数** | 用户**每次最后回复后** 48 小时内滚动 | 【官方明示】「If the TikTok user replies to the TikTok account's message, a new interaction window starts. Within 48 hours after each last reply from the TikTok user, the TikTok account can send an unlimited number of messages to that user」 |
| 静默限额 Inactive conversation limit | 距用户最后回复已超 48 小时 | 最多再发 **3 条**（additional），发满后须等用户再次回复 | 限制持续至用户再次回复（非每 48 小时刷新 3 条，见计数节） | 【官方明示】「If more than 48 hours have passed since the TikTok user's last reply, the TikTok account is limited to sending a maximum of three additional messages. This restriction remains in effect until the TikTok user responds again」 |
| 任意段 | 用户再次回复 | 回到活跃窗不限量 48 小时 | 每次回复滚动 48 小时 | 【官方明示】示例流程：「TikTok user replies again → Unlimited messaging window reopens for 48 hours, and additional three more messages after 48 hours until the TikTok user replies again」 |

示例流程（官方原文链）：首条消息 → 48 小时内最多 10 条 → 用户回复 → 48 小时不限量 → 静默超 48 小时 → 最多再 3 条 → 用户再回复 → 不限量窗重开。【官方明示】

### 与 Send 页的官方冲突（必须决策，见存疑清单第 1 项）

- 【官方明示】Send 页 Note 写：「You can send up to 10 messages within a 48-hour period after receiving a message from a TikTok user. For example, if you receive message A …, If the same user sends message B later, a new 48-hour window begins, **allowing you to send another 10 messages** to the user」——即该页口径是「每收到一条用户消息，重置为再得 10 条」。
- 【存疑/官方自相矛盾】这与 limits 页「用户回复后不限量」不能同时字面为真。一种可能的调和【本地推导】：Send 页的 B 若是用户回复商家消息之前的追加消息（仍处初始阶段），适用「再 10 条」；而 limits 页的「不限量」以用户回复商家消息为触发。但 Send 页并未写此限定，属猜测。
- 本地拦截建议【本地推导】：在官方澄清前取保守交集——**每个用户消息周期最多 10 条**（不利用「不限量」），除非产品明确接受按 limits 页口径放行。该取舍直接影响自动化发送上限，需在「私信自动化语义」票中定案。

### Comment-to-Message（direct_reply）——商家主动发的第一条例外通道

触发前置（账号级）：【官方明示】须先通过 `/business/message/direct_reply/update/` 启用，且仅限注册地为 US、Vietnam、Indonesia、Thailand 的账号；账号主须年满 18；须为 Verified Business Account 或「Advanced Access 且近 7 天有 TikTok Messaging Ads 历史」；账号消息权限「Potential connections」与「Other on TikTok」须设为 "Requests"（Enable 页 Before you start）。

每条可回复评论的五条件（缺一不可，Send 页原文）：【官方明示】

1. 评论必须是该账号视频下的一级评论（first-level comment）；
2. 回复须在评论发布后 **48 小时内**送出；
3. 该评论尚未以任何方式被 DM 回复过（TikTok App 内或 API 均算）；
4. 评论者在过去 24 小时内与该账号没有 DM 来往；
5. 评论者年满 18 岁。

另：【官方明示】`comment_id` 须来自 TikTok 判定为 high-intent（强购买/咨询意图）的评论，经 webhook 事件 `im_receive_high_intent_comment` 推送（内容含 `comment_id`、`is_follower` 等）；发送时带 `direct_reply: {reply_type: "COMMENT_REPLY", comment_reply: {comment_id}}`，且不得同时带 `recipient_type/recipient`；`reply_type` 仅 `COMMENT_REPLY`。
【存疑】direct_reply 送出后会话按哪一段计配额（是否直接进入初始窗 10 条、抑或该首条即占用 1 条），官方未明示，见存疑清单。

### 其他官方能力位（与窗口正交）

- 【官方明示】`/business/message/capabilities/get/` 可查 `IMAGE_SEND` 与 `FOLLOW_WELCOME`：后者为关注自动欢迎语（auto_message 配置，非手动冷发）；会话类型 `STRANGER`（用户已发、商家未回复）与 `SINGLE`（商家已回复过）由调用方传入。FOLLOW_WELCOME 是与「禁止主动发起会话」并存的系统自动消息例外，本地建模时应与手动发送配额分开。

---

## 计数与续窗口径细节

### Meta

- 续窗锚：合格用户动作时间；商家发送、商家已读、投递/已读回执均不续窗。【官方明示】开窗动作清单 + FAQ「only if the user interacts」；【本地推导】其余不续窗为排除法结论。
- 计数：标准窗与广告窗均无条数计数概念；Private Replies 按「post/comment」计数，每锚点 1 条上限，计数键 = 被回复对象 ID（`post_id`/`comment_id`），不是按会话总计。【官方明示】
- Human Agent 计数：无条数上限表述（官方未明示），约束在用途（人工、与咨询相关、非促销、App Review 权限）与 7 天期限，而非条数。【官方明示】用途禁止项见状态表。
- 失败重试不产生窗状态变化；窗过期后 RESPONSE 发送由平台错误码拦截（`10/2534022`），本地应前置拦截而非依赖平台拒绝。【官方明示】错误码表。

### TikTok

- 计数粒度：【官方明示】limits 页以「to that user / to the user」表述、Send 端点以 `recipient = conversation_id` 发送，故配额按**会话（conversation）× 用户**计。【本地推导】同一用户多会话是否共享配额，官方未明示【存疑】。
- 计数对象：【本地推导】TEXT / IMAGE / SHARE_POST / TEMPLATE 四类成功送出的消息各计 1 条——limits 页只说「messages」未区分类型；Send 页明示「A message cannot consist of both text and image simultaneously」，即图文必分两条、各自计数。SENDER_ACTION 【官方明示】「no actual message is sent」（message_id 返回空串），故【本地推导】不计数。
- 初始窗 10 条的重置：【官方明示】Send 页口径为每收到用户消息重置 10 条；limits 页口径为首条后进入初始窗、用户回复商家消息后转不限量。两口径取舍见冲突节与存疑清单。
- 静默 3 条的口径：【官方明示】表述为「maximum of three additional messages … until the TikTok user responds again」；【本地推导】应理解为**每次静默期总计 3 条**（耗尽后阻塞直至用户回复），而非每满 48 小时再刷新 3 条。若官方本意为后者，文案未予支持。
- 活跃窗「不限量」的时长锚：【官方明示】「Within 48 hours after **each last reply**」——用户每回复一次，48 小时从该次回复重新计时（滑动），商家发送不拉长该窗。
- 失败发送不计数（平台未受理即未送出）：【本地推导】，官方未直说；本地计数应在平台返回成功后递增。
- direct_reply 计数：【存疑】该首条 DM 是否占用其后会话初始窗额度，官方未明示。

---

## 本地需保存字段建议（供数据模型票引用；均为【本地推导】设计建议）

### 两平台通用

- `platform`、`account_id`（Page/IG 或 TikTok business_id）、`conversation_key`（Meta: PSID/IGSID + Page；TikTok: conversation_id）、`user_key`。
- `last_user_action_at`、`last_user_action_type`（message/postback/referral/reaction/comment…）、`window_opened_by`（standard/ad/human_agent/private_reply/direct_reply）、`window_expires_at`（派生值，须可由锚点+时长重算）。
- `first_user_message_at`（TikTok 初始窗与 Meta 广告窗均需）、`first_inbound_source`（referral.source、ad_id、post_id、comment_id 等原始载荷存档）。
- `outbound_count_in_window`、`outbound_count_since_last_user_reply`、计数重置事件日志（inbound 到达、successful send、platform reject 分别记账）、`blocked_reason`（窗外/条数耗尽/缺权限/条件不满足）。
- `pending_exception_quota`：Meta Private Reply 按 comment/post 的已用标记（`private_reply_used_for_comment_id`）；TikTok direct_reply 按 comment_id 的已用/已过期标记。

### Meta 专有

- `ad_first_message_at` 与 `ad_referral`（source/ad_id/ads_context_data 原样）——广告窗资格证据；缺失时降级 24 小时窗。
- `human_agent_eligible_until`（= 最后用户消息/动作 +7 天）、`human_agent_permission_granted`（账号级 App Review 结果）、发送标签记录（每条出站的 `messaging_type` + `tag`），自动化拦截须查此二字段。
- `comment_anchor_id`、`comment_created_at`、`private_reply_sent_at`（评论后 7 天上限校验）。

### TikTok 专有

- `follow_relation`（mutual / non-mutual，及观测时间）——限额是否生效的先决字段；官方无现成查询端点字段可直接读，须自入站/资料接口推导并留存证据。
- `stage`（initial/active/inactive/direct_reply_pending）、`initial_window_started_at`、`last_user_reply_at`、`inactive_additional_sent_count`（静默期 3 条计数）、`cycle_outbound_count`（保守口径下每用户周期计数）。
- `comment_to_message_enabled`（账号级开关快照）、`high_intent_comment_id`、`comment_posted_at`、`comment_dm_replied`（跨渠道，含 App 内不可观测项——本地只能记 API 侧已发，App 内已回复为不可观测，须依赖平台在 48 小时条件③上拒绝）、`user_age_over_18`（commenter，来自平台判定，本地多半不可得，置 unknown 并依赖平台校验）。
- `conversation_type`（STRANGER/SINGLE，本地按「商家是否已回复过」推导）、`image_send_capable`（capabilities 查询缓存及查询时间）。

### 只能本地推导、官方不可直接观测的状态

- Meta 广告窗资格与到期（referral 可能缺失，见上）；Meta 标准窗精确到期以平台错误码为准时可能与本地计算存在时钟偏差，须预留安全边际（如提前数分钟关闭本地窗）。
- TikTok 非互关判定、静默 3 条的平台端真实计数、App 内已 DM 回复事实、用户年龄——本地均为近似，只能以平台拒绝为最终裁决并回滚计数。

---

## 查不到 / 官方自相矛盾项清单

1. 【官方自相矛盾】TikTok 初始/活跃窗口径：limits 页「用户回复商家消息后 48 小时不限量」vs Send 页「用户再发一条 → 再得 10 条」。本地保守取每周期 10 条，待官方澄清或产品定案。
2. 【未明示】TikTok 互关（mutual follow）会话是否完全不受三段限额约束；限额页仅声明适用于 non-mutual，未声明互关规则。
3. 【未明示】TikTok 配额粒度是否跨同一用户多会话共享；静默 3 条是否为「每静默期总计」（本调研推导为总计）；direct_reply 首条是否占后续会话额度；失败/被拒发送是否计数（官方均未直说）。
4. 【官方表述张力】Meta 评论既被 Send 页列为开窗动作，又被 Private Replies 页限定为「回复私信后才可在 24 小时窗续聊」；评论本身是否开普通窗、窗内可用何种 `messaging_type`，官方未统一说明。
5. 【官方表述张力】Meta messages webhook 页同页内广告 referral 示例与「referral payload is only provided when … Shops product detail page」属性说明冲突；广告 referral 是否稳定可得存疑。
6. 【未明示】Meta 广告窗（最长 7 天）内用户后续消息的续窗/硬顶口径；「may last up to 7 days」中「may」的决定因素（是否含模板 1–7 天覆盖）官方未在标准窗章节说明。
7. 【未明示】Meta 标准窗/广告窗是否绝对不限条数（官方无条数上限表述，但亦无「unlimited」明示）；平台另有全局速率限制，与窗口配额无关，不应混同。
8. 【易混淆/口径漂移】Meta thread-control 的 1–7 天（2026 页面）与 2025 changelog「up to 30 days」；以及 `receiving_app_control_expiration` 对 thread control 而非消息窗的作用，引用时须区分。
9. 【未明示】Meta `human_agent` 的 7 天在商家用标签发出消息后是否以商家发送为新锚（官方锚点均为用户侧时间，本调研推导不续窗，未获明示确认）。
10. 【未明示】TikTok Comment-to-Message 中「过去 24 小时无 DM 来往」的判定窗口与「已 DM 回复」的跨渠道事实，API 侧不可观测细节官方未展开；且该功能仅四国注册账号可用，其余市场账号连开关都无法启用。

---

## 来源清单（官方一手；短引即正文所引）

### Meta

- Messenger Platform Policy（标准窗定义、Message Tags、Private Replies）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/policy
  - 「For most user actions, it lasts 24 hours. When the user action is a person sending their first message after clicking a Click-to-Messenger or Click-to-Direct ad, the window may last up to 7 days from that message」
- Send a message（开窗动作清单、messaging_type、tags 禁促销）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages
  - 「The following user actions open the standard messaging window: A person sends a message … A person comments on a post …」
- Send API Reference（HUMAN_AGENT 用途/禁用项、24 小时前提、错误前提）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/reference/send-api
  - 「HUMAN_AGENT … Messages can be sent within 7 days of the person's message」；Disallowed：「Automated messages」
- Human Agent（功能页，7 天锚点与人工定位）：https://developers.facebook.com/documentation/development/features-reference/human-agent
  - 「extends the 24-hour response window to 7 days (since the last message or in-thread action from the user)」
- Private Replies（每评论 1 条、7 天、回复后才进窗）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/discovery/private-replies
  - 「Only one message can be sent to the person who commented」「must be sent within 7 days from when the post or comment was created」「Only when a person responds to the private message can you continue the conversation within the 24-hour messaging window」
- Changelog（2026-09-28 广告窗文档化、起算点）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/changelog
  - 「The up to 7-day period starts when the person sends their first message after clicking the ad」
- Lead Generation Ads（thread-control 与标准窗区分、1–7 天覆盖、last message 锚）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversation-routing/messenger-lead-ads
  - 「The standard messaging window applies from the time of the person's last message」
- Webhooks：messages 与 messaging_referrals（广告 referral 载荷）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messages 、https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messaging_referrals
  - `source: "ADS"`、`ad_id`、`ads_context_data`
- m.me Links（重置 24 小时窗明文）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/discovery/m-me-links
  - 「This action will reset the 24-hour standard messaging window」
- FAQ（窗仅由用户互动重开）：https://developers.facebook.com/docs/messenger-platform/faq
  - 「The 24 hour standard messaging window will open only if the user interacts with the opt-in message」
- Welcome Message Flows（广告欢迎流与 referral flow_id）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/ads/ads-welcome-message-flows
- Error Codes（窗外发送错误码校准）：https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes
  - 「10 – 2534022 … Apps can only send a message to a customer within 24 hours of receiving the customer's message」

### TikTok

- Messaging limits for TikTok Business Messaging API（三段限额全文，本调研主依据）：https://business-api.tiktok.com/portal/docs/messaging-limits-for-business-messaging-api/v1.3
  - 「After receiving the first message … up to 10 messages within the next 48 hours」「can send an unlimited number of messages」「limited to sending a maximum of three additional messages」
- Send a message to a conversation（10 条口径、message_type 枚举、direct_reply 五条件）：https://business-api.tiktok.com/portal/docs/send-a-message-to-a-conversation/v1.3
  - 「allowing you to send another 10 messages to the user」「to send a comment reply, ensure that all the following conditions are all met」；SENDER_ACTION「no actual message is sent」
- Manage direct messages（禁止商家先发、non-mutual 适用范围）：https://business-api.tiktok.com/portal/docs/manage-direct-messages-for-a-business-account/v1.3
  - 「You are prohibited from initiating a conversation or messaging any TikTok user who has not started a conversation with you」
- Enable or disable Comment-to-Message（账号资格、四国、Requests 设置）：https://business-api.tiktok.com/portal/docs/enable-or-disable-comment-to-message-for-a-business-account/v1.3
  - 「only available for TikTok accounts registered in the US, Vietnam, Indonesia, and Thailand」
- Webhooks（`im_receive_high_intent_comment` 事件与字段）：https://business-api.tiktok.com/portal/docs/subscribe-to-business-messaging-webhook-events-via-webhooks-api/v1.3
- Check the capability（IMAGE_SEND / FOLLOW_WELCOME、STRANGER/SINGLE）：https://business-api.tiktok.com/portal/docs/check-the-capability-of-a-business-account-for-a-conversation/v1.3
- Manage the new follower message（FOLLOW_WELCOME 自动欢迎语）：https://business-api.tiktok.com/portal/docs/manage-the-new-follower-message-for-a-tiktok-account/v1.3

> 注：TikTok 文档站为客户端渲染，上述短引经官方页全文索引核对；如需在规格票中复引，请以链接现行版本为准，版本锚为 v1.3。
