# 平台对私信自动化的硬要求（Meta / TikTok 官方口径）

> 供决策票「私信自动化语义（欢迎语/关键词）」06 标注平台强制项使用。2026-12-16 子 agent 只读核查官方一手文档（Meta developers.facebook.com、TikTok business-api.tiktok.com v1.3、ads.tiktok.com 帮助页）；Meta Send API Reference 页抓取失败处已在存疑单列。每条给 URL + 短引。

## Meta（Facebook Page / Instagram Messaging）

### 发送前提与窗口
- 对话必须用户发起：「To send messages to a person … the conversation must be initiated by that person.」欢迎/关键词只能挂用户入站之后，无入站冷启动自动私信不合规。
- 标准窗内 RESPONSE 才可自动发（含促销）：「must be sent during the standard messaging window」；窗「for most user actions, it lasts 24 hours」，广告首条「may last up to 7 days from that message」。超窗通道是封闭集合（Tags 非促销、Utility 模板、Marketing Messages 需订阅、One-Time Notification IG 不可用、Private Replies 评论后 7 日单条）——普通窗内自动回复超窗不得硬发 RESPONSE/UPDATE 续发。
- `human_agent` 仅人工：「can use the human_agent tag to respond … **manually** outside the 24-hour window」，Allowed usage 仅人工支持场景。自动化不得借此把窗延长到 7 天（独立直述禁句未抓到，见存疑 1）。
- Message Tags 不得促销：「Message Tags may not be used to send promotional content」；误用可被限制账号发送能力（Developer Policies §5.6.2.c 另禁 Tags 发促销/问卷/投票）。2026-04-27 起旧 Tags（CONFIRMED_EVENT_UPDATE/ACCOUNT_UPDATE/POST_PURCHASE_UPDATE）报错废弃。
- IG 结构要求：「Apps that use the Instagram Messaging APIs **must have an escalation path to a human agent**.」纯自动 IG 产品必须内置人工交接（自有收件箱或 Conversation Routing 即此路径）。

### 披露义务
- 「When required by applicable law, automated chat experiences must disclose … **at the beginning of any conversation …, after a significant lapse of time, or when a chat moves from human interaction to automated experience**」（特别提示 CA/德国用户，示例文案 I'm the [Page Name] bot）。三个时点都要预留披露文案位，仅设置页声明不满足。

### 退订义务
- Developer Policies §5.2.b：须提供合法充分的 opt-out 途径并「**Immediately respect all requests**」；平台不代收（Marketing Messages 用平台不可改的退订链接且不发 opt-out webhook）。普通窗内自动回复的退出信号须产品自理，无官方 STOP 词表。

### 频次与响应时效
- Send API：300 calls/sec/Page 或 IG 账号；Messenger 滚动口径 24h 调用数 = 200 × Engaged Users；Private Replies 750 calls/hour/Page；超高量（>40/s 等）停发至回落，IG 收发逾 72,000 条同样停发。限流对象是 API 调用，产品须按账号/线程排队节流并设熔断。
- 反垃圾：以极高频率运行 bot 属 spam，负反馈过多可被限功能/限流/摘除——不得设计每消息必回＋多条连发的轰炸形态，须单线程频控。
- 响应义务：「Automated bots must respond to **any and all input** from the user … within **30 seconds**（Get Started 按钮除外）」。自动化执行时延须 <30s；是否要求默认回复（Default Reply）见存疑与产品决策。

### 欢迎语口径与提审
- Welcome Screen/Greeting（点击前展示）与 welcome message（Get Started postback 到达后自建发送）是两层；官方主路径即「webhook 到达后 send an initial welcome message」，**无必须用平台原生欢迎内容的要求**。App Review 清单明示须在 postback 事件时发简短欢迎语。
- 广告 Welcome Message Flows 是独立命名空间（按广告注册 flow 绑定投放），与普通自建欢迎勿混用；首期不接（Not yet specified 主页入口项）。
- `pages_messaging` 提审须录屏实测发送闭环；Human Agent 为 Feature 级单独 App Review＋BV；逐条文案无 Meta 预审（模板类除外）。

## TikTok Business Messaging（v1.3）

- 资格：Advanced Access 或 VBA＋户主≥18＋数据安全审查；产品须做 entitlement/能力位门控（05 票渠道能力态承接）。
- 禁主动发起：「You are prohibited from initiating a conversation or messaging any TikTok user who has not started a conversation with you.」与 Meta 同源。
- 三段配额（non-mutual）：初始 48h 至多 10 条、用户回复后 48h 不限量（limits 页）但 Send 页简化为每用户消息重置「再得 10 条」（官方两页冲突沿用 04 票存疑，本地保守每周期 10 条）、静默超 48h 至多再 3 条。原生自动消息是否计入/开启配额官方未明示。
- 披露与 STOP：所查官方文档**未见**机器人披露义务与 STOP/opt-out 词表要求——我方披露句预置与 STOP 均为产品自定（Meta 义务驱动），不得向商家宣称平台强制。
- 限速：Business Messaging API 端点 10 QPS，自动发送须排队节流。
- 原生数量上限：WELCOME_MESSAGE 每账号至多 1 条、SUGGESTED_QUESTION 至多 3、CHAT_PROMPT 至多 6；FOLLOW_WELCOME 每日一次型触发。
- 原生欢迎：用户开聊时平台代发（250 字、首次开启有默认文案）；广告欢迎库与账号欢迎是两个命名空间。
- 审核状态机：REVIEWING（数秒~2-3 小时，API 页）→APPROVED/REJECTED（帮助页称 1-5 工作日，两口径不一致）；审核期不可更新；「创建≠生效」——`operation_status` ENABLE/DISABLE 独立于创建，我方开关卡须把 audit_status 与 operation_status 分开呈现。
- 关键词回复:create/get/update/status 枚举均只有四类，API 无创建入口，仅产品层 UI 可建、回读以 AUTO_REPLY 标记（与 Q8 既有事实一致）。

## 存疑清单
1. Meta「HUMAN_AGENT 不得用于自动化」独立直述禁句未取得（仅 manually/Allowed usage 限定＋Send API Reference 抓取失败）；结论以人工限定＋Allowed usage 为据。
2. 2026-04-27 后现行 Message Tags 完整清单未完整取得（确认三旧标签废弃＋HUMAN_AGENT 存续）。
3. IG 侧 Get Started/greeting 官方口径未确认（已抓以 Messenger 为主）。
4. 无「每账号每小时自动回复上限」官方明示；只有 API 速率、200×Engaged Users、单线程节流与高量封顶。
5. 「30 秒内响应 any and all input」的适用面（是否要求无命中.default 回复、有 bot 在场才适用）官方原文未限定，产品决策时按体验与审慎口径定。
6. Sponsored Messages 在 policy overview 仍列超窗通道，但 Marketing FAQ 称 2024-07-31 已废弃——以弃用为准待复核。
7. TikTok：原生自动消息是否计入 10/3 配额、互关会话是否适用三段、auto_message 审核细则/驳回原因、原生与自建双发协调规则，均未明示。
