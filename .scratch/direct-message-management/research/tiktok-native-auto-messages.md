# TikTok Business Messaging 原生自动消息事实核查（v1.3 官方一手文档）

> 供决策票「私信自动化语义（欢迎语/关键词）」06 平台差异矩阵使用。2026-12-16 子 agent 核查，只查官方一手文档；引文均为官方原文短引。端点集：`/business/message/auto_message/{create,update,status/update,get,delete,sort}/` 六端点，均为单条/单类型粒度（create 一次一条；status/update 按类型整类开关，参数仅 `business_id`+`auto_message_type`+`operation_status`）。共同门槛：Advanced Access 或 VBA、账号主 ≥18 岁、scope `Business Messaging > Auto Message Setting`；创建后审核 `audit_status` REVIEWING→APPROVED/REJECTED，REVIEWING 期间不可更新。管理总页明示 API 管理的四类恰为 WELCOME_MESSAGE / SUGGESTED_QUESTION / CHAT_PROMPT / FOLLOW_WELCOME（不含关键词）。

## 1. WELCOME_MESSAGE（欢迎语）

- 触发：「automatically sent to a user when they start a direct message conversation with you」；产品帮助页：「greet people when they start a chat … for the first time」。时序（首条消息前/后、是否每会话一次还是账号维度终身一次）官方未定死，存疑。
- 形态：纯文本一条，`welcome_message.content` 上限 250 字符，支持 `\n`；无链接/图片/按钮。每账号至多 1 条。
- API 可配：create/update（需 `auto_message_id`）/get/status 整类开关齐全；**不可删除**，只能 status/update 关闭（delete 页明示）。

## 2. SUGGESTED_QUESTION（建议问题）

- 触发：非事件触发，会话开始展示预置问题，用户点选才发答案（«displayed at the beginning of a chat. When the user selects a suggested question, the user will automatically receive the corresponding preset answer»）。
- 形态：一问一答纯文本：问题 ≤80 字符、答案 ≤200 字符；每账号至多 3 条，重复问题不支持；create/update 一次一条；可单条 delete；整类 DISABLE 时全部关。

## 3. CHAT_PROMPT（聊天提示按钮）

- 触发：常驻输入框上方的交互按钮（«displayed above the input box. When users tap a chat prompt, the system will automatically generate a corresponding question»），生成的是**用户侧入站问题**，商家不发消息、不产生配额。
- 形态：按钮标题 ≤18 字符 + 生成问题 ≤150 字符；每账号至多 6 条，sort 端点可定序（首个 ID 首位显示）；部分 VBA 默认开启。

## 4. FOLLOW_WELCOME（关注欢迎语）

- 触发：关注事件，与会话无关（«automatically sent to a user when they follow you … once a day and may be briefly delayed»，「once a day」粒度未定义）。每账号至多 1 条定制消息。无 follow webhook 事件，我方**不可自建等效**（收不到触发通知，且禁主动发起会话、无 conversation_id）。
- 形态：纯文本 ≤500 字符（`{s_nickname}` 占位符）+ 可选 interaction（NONE/QUICK_REPLY≤20字符/QUICK_ACTION，SHOP 或 JOIN_GROUP 有额外资格门槛）；不可删除只能整类关；`audit_status` 仅 APPROVED；额外门槛 VBA 或近 7 天有 Messaging Ads 历史的 Advanced Access。
- 能力位：`capabilities/get` 的 `FOLLOW_WELCOME` 为**账号级**资格位（查它不需会话参数；会话参数只在 IMAGE_SEND 时必传），与 STRANGER/SINGLE 无关；get 响应有 `button_options[]` 逐项 ENABLE/NO_PERMISSION/NO_DATA。

## 5. Keyword reply（关键词回复）：产品层有、API 无配置端点，但发送可观测

- 产品层（TikTok App Business Suite / Business Center）：关键词（≤40 字符）精确命中触发自动回复（≤500 字符），需送审。
- API 无：v1.3 端点总表 Business Messaging 类无 keyword 端点，`auto_message_type` 枚举四类无关键词项，全文 `AUTO_REPLY` 仅作消息标记出现。
- 可观测：webhook `im_send_msg`/`im_receive_msg` 与 content/list 的 `auto_message_type` 枚举含 `AUTO_REPLY`（2025-09-12 起），平台侧发出的关键词回复可事后识别打标；但配置（关键词表/开关）API 不可读写、无法预先关闭。

## 6. 双发冲突与对账

- **配额计数**：原生自动消息（WELCOME/SUGGESTED 答案/AUTO_REPLY/FOLLOW_WELCOME）是否计入三段窗口（初始 10 条/静默 3 条）或开启窗口，官方全文无声明，存疑不填空。仅确认我方经 `/business/message/send/` 的发送受约束。
- **双发**：WELCOME 原生与我方自建触发点几乎重合，两侧同开用户收两条，无官方去重；唯一确定性防双发是 status/update 关原生（二选一）。关键词回复自建同理：原生可能已发、我方无法预知，只能事后识别。SUGGESTED 可整类关原生；CHAT_PROMPT 不发消息无双发，但也无自建等效（输入框上方常驻按钮形态 send/webhook 生成不了）；FOLLOW_WELCOME 无自建路径。
- **对账**：`im_auto_message_config_update`（创建/删除/更新/启停后 5 分钟内触发，API 与 App/Business Center 配置都通知，须 `message.list.read` 授权）载荷含类型专属全文对象（welcome 正文 / suggested 问答 / chat_prompt 标题+内容），可对 WELCOME/SUGGESTED/CHAT_PROMPT 逐条重建配置；但其 `auto_message_type` 枚举**只有这三类，无 FOLLOW_WELCOME、无 AUTO_REPLY**。后者须轮询 get/capabilities（FOLLOW_WELCOME）、关键词配置无任何对账通道。WELCOME 更新事件怪异：一次更新可收 DELETE 旧 + CREATE 新（欢迎语本身不可删）+ audit 事件至多 3 个。

## 7. 存疑清单（官方未明示）

1. 原生自动消息是否计入/开启窗口配额（同 §6）。
2. WELCOME 触发时序与「first time」口径（每会话一次 vs 账号维度）、STRANGER 会话是否发。
3. FOLLOW_WELCOME 在 API 侧不可观测（不在 config_update 枚举、不在消息 `auto_message_type` 枚举、无 follow 事件），发出消息如何识别未说明。
4. AUTO_REPLY 规则细节（数量上限、exact 是整条相等还是词形匹配、多关键词对一回复与否）API 文档层全缺。
5. config_update 在 ENABLE/DISABLE/DELETE 时是否仍带全文对象未明示；get 方法口径不一致（表 POST、示例 GET+query）；审核时长两页不一致（「a few seconds to 2-3 hours」vs「1-5 days」）。
6. SUGGESTED 展示消失时机、CHAT_PROMPT 是否每会话常驻、哪些 VBA 默认开启 chat prompt，均未定义。
7. 注意 `/creative/auto_message/*` 是广告账户素材库，与账号级 auto_message 是两套系统，勿混淆。

来源：manage-automatic-messages / create-an-automatic-message / get-the-automatic-messages / delete-the-automatic-message / manage-suggested-questions / manage-chat-prompts / manage-the-new-follower-message / check-the-capability / messaging-limits / subscribe-to-business-messaging-webhook-events / api-reference（均为 business-api.tiktok.com 门户 v1.3）；产品层 ads.tiktok.com 官方帮助页（自动消息配置、Keyword reply 设置路径）。
