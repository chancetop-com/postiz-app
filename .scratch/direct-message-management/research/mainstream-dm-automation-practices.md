# 主流产品私信/会话自动化触发语义核查

> 供决策票「私信自动化语义（欢迎语/关键词）」06 对照主流做法使用。2026-12-16 子 agent 按 research 方法核查，只引各厂商官方帮助中心/开发者文档；无官方记载处明确标注，不用第三方博客定论。

## 产品 × 维度矩阵

| 维度 | ManyChat | Meta Business Suite | Sprout Social | Buffer | Intercom | Zendesk |
|---|---|---|---|---|---|---|
| 欢迎语 | ✓ 仅一次（删会话重来） | ✓ Instant reply 首次消息问候 | △ Bot：有过会话不再发 | — 无 DM 自动化 | ✓ 新会话打开前/首条消息（每新会话一次） | △ 无欢迎概念（Ticket Is Created） |
| 关键词模式 | ✓ is/contains/full word/begins with，不分大小写；评论触发可排除词 | △ contains 但大小写敏感、须精确匹配、≤5 词/条 | △ Bot 仅 exact 不分大小写；Rules 布尔/Lucene | — | ✓ is/contains/does-not-contain＋AND/OR | ✓ contains at least one/none 等，不分大小写 |
| 多规则同命中 | ✓ 按列表序只触发一条 | ✓ 预设模板优先于自定义关键词、只发一条 | — 未见优先级说明（一 profile 一个活跃 bot） | — | ✓ 客户面仅最高优先级一条（列表拖拽序） | ✓ 全部按排序顺序执行（工单场景，前者动作影响后者） |
| 人工接管 | ✓ 开始人工回复自动暂停 30 分钟；Pause 动作 30min~forever | — 人工回复是否暂停未见记载；开 Business Agent 暂停既有自动化 | △ 可人工回复，bot 是否停未见记载 | △ 全人工 | ✓ 队友 open/改派/评论中断客户面 workflow | — 无自动暂停，靠条件排除 |
| 频控 | △ Default Reply 可限每条/每 24h 一次；Sequence 不重发 | — 未见每联系人上限 | △ Rules≤1000 活跃等数量限额，无回复频控 | — | △ any-message 无内置冷却，官方建议 tag 防重 | — 未见每联系人上限 |
| 变体/序列 | ✓ Flow 多步序列；Randomizer 随机分流（默认同一联系人固定首次分配） | △ 模板单条固定消息 | △ 对话地图多层固定内容 | △ Saved replies 手动 | ✓ 多步 workflow＋Wait | △ 单触发器多动作、本身无延时序列 |
| 退订 | ✓ 系统词 Start/Subscribe 订阅、Stop/Unsubscribe 退订（SMS 强制） | — 未见 STOP 语义 | — 仅 Restart 重发欢迎语 | — | — 未见会话内 STOP | — 未见关键词退订 |
| 原生并存 | ✓ Meta Conversation Routing 按入口路由防双发 | （平台方）开 Business Agent 暂停既有自动化 | ✓ 明示原生＋bot 双发，要求关原生自动回复 | — | △ Fin Deploy 优先于自建 workflow | 不适用 |

Buffer：在官方帮助中心检索范围内未见 DM 自动回复/欢迎语/关键词自动化（Saved replies 为手动模板）。否定结论限于检索范围。

## 分产品要点（官方短引）

### ManyChat
- 欢迎语：「sent only once … when they click Get Started … won't be triggered again during the same conversation. The only way … is if the user deletes the conversation」；TikTok 版在首条消息前出现、删聊天记录重现。未见静默 X 天重发。
- 关键词：「Message is」「contains（子串，like 命中 dislike）」「full word」「begins with」，不分大小写；DM 触发未见排除选项，评论触发有 Exclude words。每规则上限 10 关键词。
- 多命中：「trigger the automated response for the keyword that appears higher on the list, ignoring the second one」——手动列表序首个。
- 人工接管：开始在聊天窗人工回复即自动暂停 30 分钟（期间关键词也不触发）；另有 Pause all automations 动作 30 分钟~forever 可手动 Resume。在途 flow 发到最近断点（Delay/Smart Delay）才停（片段存疑，见存疑 3）。
- 频控：Default Reply 可设每条或同用户每 24h 一次；Sequence 不向已订阅联系人重发。未见全局每联系人上限数字。
- 退订：系统词 Start/Subscribe（opt-in）、Stop/Unsubscribe（opt-out），SMS 渠道强制生效。
- 并存：Meta Conversation Routing 按入口分发给唯一 app 防重复回复。

### Meta Business Suite（原生）
- Instant Reply：「Reply with a greeting when someone messages you for the first time」；Away 按排班生效且与 Instant Reply 互斥。
- 关键词：≤5 词/条、大小写敏感、须精确匹配、同词只能属一条自定义规则；FAQ 至多 5 问（另一页写 4，两页口径不一存疑）。
- 多命中：预设模板（Away）优先于自定义关键词只发一条；开 Business Agent 暂停既有自动化。人工回复后是否暂停未见记载。
- 模板回复单条固定。未见 STOP 退订语义。

### Sprout Social（两套分清）
- Automated Rules 是收件箱分流（标签/关单/隐藏/提醒），不发 DM；发消息的是 Bot Builder。
- 欢迎语：X 上有过私信不再发，关键词或删 DM 历史可重发；Bot 关键词命令 exact-only、不分大小写。
- 人工回复：bot 活跃时仍可人工回复，bot 是否随之停未见官方记载。
- 并存（最直接）：「users receive two auto-responses: one from the native platform and another from the Sprout Bot. To avoid this, disable native auto-responders when using a Sprout chatbot」，并给出 FB/IG/X/WhatsApp 各自关原生的路径。TikTok bot 未见官方记载（Bot 支持 X/FB/IG/WhatsApp）。

### Intercom（Workflows）
- 欢迎：opens new conversation（输入前）与 sends first message（每新会话一次）两档触发器。
- 关键词：is（精确）/contains/does-not-contain，AND/OR 分支；大小写文档未明示。
- 多命中：客户面「Customers only experience the first customer facing Workflow they match」，列表自上而下拖拽定序；后台 workflow 可并行全跑。
- 人工接管：队友 open/re-assign/comment 中断并结束客户面 workflow；后台 workflow 不中断。
- 频控：any-message 无内置冷却，官方防重法是打 tag＋条件查无此 tag 实现每会话一次；静默恢复用 Unresponsive 触发器（30 秒~14 天）。

### Zendesk（Triggers）
- 无欢迎概念（Ticket Is Created 等价）；Comment 条件 contains at least one/none、contains string，不分大小写，无 regex/starts-with/word 记载。
- 全部活跃触发器按手动排序顺序执行，前者动作影响后者——工单内通知场景，与「只发一条客户面回复」不同模型。
- 无人工自动暂停、无每联系人上限；closed 后不跑。

## 存疑项
1. Meta FAQ 题目数两页不一致（5 vs 4），疑不同入口上限不同。
2. Meta「contains」与「match exactly」表述张力，子串还是整词包含须实测。
3. ManyChat 30 分钟暂停是否随每次人工消息重置、时长可否在设置改，官方页片段未给全；在途 flow「发到断点停」为搜索片段，建议复核原文。
4. ManyChat Stop 在 DM 渠道作用域（停全部 automation 还是仅订阅类）官方未逐项写清。
5. Intercom「分配是否中断 workflow」两页口径冲突，须实测或复核 Assign 页。
6. Sprout 与 Meta 人工回复后台自动化是否续跑下一条入站，均未见官方说明。
7. Buffer 否定结论限于官方帮助中心检索范围。

来源 URL 见各产品帮助页原文（help.manychat.com、facebook.com/business/help、support.sproutsocial.com、support.buffer.com、intercom.com/help、support.zendesk.com/developer.zendesk.com），完整短引在核查原文中。
